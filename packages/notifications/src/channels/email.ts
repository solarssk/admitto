import type { PrismaClient } from "@admitto/db";
import {
  buildSystemEmailHtml,
  buildSystemEmailSubject,
  EMAIL_ASSET_VERSION,
  resolvePublicBaseUrl,
} from "@admitto/mail-templates";
import {
  closeMailer,
  createMailer,
  type ExportSink,
  type MailerAdapter,
  type MailMessage,
  type SendResult,
} from "@admitto/mailer";
import { resolveMailConfigForOrg } from "@admitto/mailer-config";
import { clientSafeDeliveryError, prepareSystemMailPictures } from "@admitto/mail-delivery";
import { awaitWithAbortSignal } from "@admitto/shared/ssrf-guard";
import type { NotificationChannel, NotificationSendResult } from "../channel.js";
import type { DispatchedNotification } from "../types.js";
import { getNotificationTypeDef } from "../registry.js";
import { buildNotificationEmailBodyHtml } from "./emailContent.js";

const NOTIFICATION_EMAIL_TITLE = "Admitto system notification";

// Never Prisma.TransactionClient - see the Db comment in ../dispatcher.ts.
type Db = PrismaClient;

// /admin/settings?tab=notifications (org-wide webhook/email config) is superadmin-only, but
// org-staff recipients also include plain admins (audience.ts's resolveOrgStaff) - /account is
// reachable by anyone with a staff session. A personal, per-recipient notification preferences
// section there is planned (PR4, not built yet); this CTA already points at its future home.
const NOTIFICATION_CTA_PATH = "/account";
const GENERIC_SEND_FAILED = "Send failed.";

/**
 * Bounds the ENTIRE send attempt - mail config resolution, createMailer() (SmtpAdapter resolves
 * and pins its destination host at construction time via resolveSafeMailDestination, not lazily
 * at send time), template compilation, and the actual per-recipient sends - same value/pattern as
 * WebhookChannel's WEBHOOK_SEND_TIMEOUT_MS. packages/mailer's Graph/Power Automate adapters put no
 * bound on their own outbound sendMail call (only Graph's token fetch has a timeout) and SMTP's
 * destination resolution has none either, so without covering the whole sequence a stall in any
 * one of these steps could hang this channel - and therefore dispatcher.ts's notify() as a whole
 * (its audit-log write and throttle keep/release decision both wait on every channel settling) -
 * indefinitely.
 *
 * IMPORTANT residual gap: this only bounds how long THIS CHANNEL waits - it does not cancel the
 * underlying HTTP request. awaitWithAbortSignal races a promise, it doesn't abort it, and
 * MailerAdapter.send()'s own signature takes no AbortSignal to pass through even if it did. If the
 * timeout fires while a provider is mid-response, that request keeps running in the background and
 * may still succeed (or fail) after this method has already returned a timeout failure and
 * dispatcher.ts has released the throttle claim for a retry - a real, currently-accepted risk of a
 * duplicate (not missed) delivery, deliberately favored over the alternative of silently
 * suppressing a genuinely-failed retry for the rest of the throttle window. Fully closing this
 * requires packages/mailer's own adapters to apply their own internal timeout directly to their
 * outbound fetch (tracked as separate follow-up work, out of this package's scope).
 */
export const EMAIL_SEND_TIMEOUT_MS = 15_000;

/** Matches packages/mailer's own sendBatch default ("gentle on connectors") - not reusing
 * sendBatch itself here since it has no try/catch around adapter.send(), so one recipient's
 * MailDestinationError rethrow would fail its internal Promise.all and discard every other
 * recipient's already-settled result, reintroducing the exact bug allSettled below exists to
 * avoid. */
export const EMAIL_SEND_CONCURRENCY = 3;

/** Bounded-concurrency fan-out for per-recipient sends, in Promise.allSettled's own result shape
 * (so the caller's existing result-processing loop needs no changes). Sending every recipient at
 * once is real, not just theoretical, provider risk beyond the obvious rate-limit burst: Graph's
 * token cache (packages/mailer/src/adapters/graph.ts) is a plain `this.token` field with no
 * in-flight-request de-duplication, so N fully-concurrent sends before the first one resolves
 * means N concurrent OAuth token requests, not one reused token. */
async function sendAllSettledBounded(
  mailer: MailerAdapter,
  messages: MailMessage[],
  concurrency: number,
): Promise<Array<PromiseSettledResult<SendResult>>> {
  const results = new Map<number, PromiseSettledResult<SendResult>>();
  let next = 0;
  async function worker(): Promise<void> {
    for (let index = next++; index < messages.length; index = next++) {
      const message = messages.at(index)!;
      try {
        results.set(index, { status: "fulfilled", value: await mailer.send(message) }); // NOSONAR - worker pool: a worker takes its next item only after finishing the current one
      } catch (reason) {
        results.set(index, { status: "rejected", reason });
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, messages.length) }, worker));
  return Array.from({ length: messages.length }, (_, index) => results.get(index)!);
}

export interface EmailChannelOptions {
  /**
   * Whether to also send to NotificationSettings.extra_email_recipients for this org. Only true
   * for org-staff-audience types - never for a self-audience personal receipt (e.g. "your
   * password changed"), which must not leak to a shared team distro list. Set by dispatcher.ts
   * per notify() call, based on the resolved NotificationTypeDef.audience.
   */
  includeExtraRecipients?: boolean;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  /** Passed straight through to createMailer() - required when the org's provider is
   * export_only (dev/test only, see MailTransportCard's own copy); without it createMailer()
   * throws its own internal "requires exportSink in createMailer deps" guard, which every OTHER
   * mail-sending call site in the repo (drain.ts, retry.ts, testSend.ts, send.ts,
   * transportTest.ts) already avoids by passing this same dependency through. */
  exportSink?: ExportSink;
}

/** Own-property lookups only: indexing a plain object would also answer for inherited names such
 * as "constructor", and is what security/detect-object-injection flags. */
function labelMap(labels: Record<string, string>): ReadonlyMap<string, string> {
  return new Map(Object.entries(labels));
}

const ROLE_LABEL = labelMap({
  admin: "Administrator",
  superadmin: "Superadmin",
});

const AUTH_SETTINGS_RESOURCE_LABEL = labelMap({
  oidc_provider: "Single sign-on provider",
  cf_access: "Cloudflare Access",
});

const AUTH_SETTINGS_ACTION_LABEL = labelMap({
  create: "Created",
  update: "Updated",
  enable: "Enabled",
  disable: "Disabled",
  discover: "Configuration refreshed",
});

const BREAK_GLASS_ACTION_LABEL = labelMap({
  reset_mfa: "Two-factor authentication reset",
  generate_emergency_recovery: "Emergency recovery code generated",
});

function metadataValue(metadata: Record<string, unknown>, key: string): unknown {
  return Object.getOwnPropertyDescriptor(metadata, key)?.value;
}

function stringMetadata(metadata: Record<string, unknown>, key: string): string | undefined {
  const value = metadataValue(metadata, key);
  return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

function numberMetadata(metadata: Record<string, unknown>, key: string): number | undefined {
  const value = metadataValue(metadata, key);
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function textLine(prefix: string, value: string | undefined): string | undefined {
  return value === undefined ? undefined : `${prefix}: ${value}`;
}

/** "Prefix: Label" when `key` has a designed label, otherwise nothing (never the raw key). */
function labelLine(
  prefix: string,
  labels: ReadonlyMap<string, string>,
  key: string | undefined,
): string | undefined {
  return textLine(prefix, key === undefined ? undefined : labels.get(key));
}

function roleScopeLine(
  scopeType: string | undefined,
  organizationName: string | null | undefined,
): string | undefined {
  if (scopeType === "instance") return "Scope: Entire Admitto instance";
  if (scopeType !== "organization") return undefined;
  return `Scope: ${organizationName || "This organisation"}`;
}

function locationLabel(country: string | undefined, city: string | undefined): string | undefined {
  if (country === undefined) return undefined;
  return city === undefined ? country : `${city}, ${country}`;
}

function definedLines(lines: Array<string | undefined>): string[] {
  return lines.filter((line): line is string => line !== undefined);
}

function failedSignInDetails(metadata: Record<string, unknown>): string[] {
  const streak = numberMetadata(metadata, "streak");
  return streak === undefined ? [] : [`Failed sign-in attempts: ${streak}`];
}

function settingsChangedDetails(metadata: Record<string, unknown>): string[] {
  return definedLines([
    labelLine("Changed", AUTH_SETTINGS_RESOURCE_LABEL, stringMetadata(metadata, "resource")),
    labelLine("Action", AUTH_SETTINGS_ACTION_LABEL, stringMetadata(metadata, "action")),
    textLine("Provider", stringMetadata(metadata, "target_label")),
  ]);
}

function roleElevatedDetails(
  metadata: Record<string, unknown>,
  organizationName: string | null | undefined,
): string[] {
  return definedLines([
    labelLine("Role", ROLE_LABEL, stringMetadata(metadata, "role")),
    roleScopeLine(stringMetadata(metadata, "scope_type"), organizationName),
  ]);
}

function signInLocationDetails(metadata: Record<string, unknown>): string[] {
  const location = locationLabel(stringMetadata(metadata, "country"), stringMetadata(metadata, "city"));
  return definedLines([
    textLine("Location", location),
    textLine("Device", stringMetadata(metadata, "device")),
    textLine("IP address", stringMetadata(metadata, "ip")),
    textLine("Time", stringMetadata(metadata, "time")),
  ]);
}

/**
 * The notification body is the account of what happened; this box adds only useful, human-facing
 * context. In particular, never dump the event metadata here: fields such as actor_user_id,
 * target_user_id and scope_id are durable audit references, not something an email recipient can
 * identify or act on. Unknown types deliberately get no details until their own reader-facing
 * labels have been designed.
 */
export function buildNotificationEmailDetails(
  event: DispatchedNotification,
  organizationName: string | null | undefined,
): string[] {
  const metadata = event.metadata ?? {};

  switch (event.type) {
    case "auth.login.repeated_failures":
      return failedSignInDetails(metadata);
    case "auth.mfa.break_glass":
      return definedLines([labelLine("Action", BREAK_GLASS_ACTION_LABEL, stringMetadata(metadata, "action"))]);
    case "auth.settings.changed":
      return settingsChangedDetails(metadata);
    case "auth.role.elevated":
      return roleElevatedDetails(metadata, organizationName);
    case "auth.login.new_country":
    case "account.login.new_location":
      return signInLocationDetails(metadata);
    default:
      return [];
  }
}

/** extra_email_recipients entries are {email, description, added_at, added_by_*} objects
 * (settings.ts's NotificationEmailRecipient) - only the address is relevant to actually sending
 * mail, so this pulls just that out rather than importing settings.ts's own normalizer here. */
async function resolveExtraRecipients(db: Db, organizationId: string): Promise<string[]> {
  const settings = await db.notificationSettings.findUnique({
    where: { scope_type_scope_id: { scope_type: "organization", scope_id: organizationId } },
    select: { extra_email_recipients: true },
  });
  const raw = settings?.extra_email_recipients;
  if (!Array.isArray(raw)) return [];
  const addresses: string[] = [];
  for (const entry of raw) {
    // Accepts both the schema-documented plain string[] shape (packages/db/prisma/schema.prisma's
    // own comment on this column) and the richer {email, description, ...} object shape a later
    // PR in this stack writes (adds a per-recipient description/audit trail) - a reader that only
    // accepted one shape would silently drop every recipient if the other shape is what's
    // actually persisted (review finding).
    const email = typeof entry === "string" ? entry : (entry as Record<string, unknown> | null)?.email;
    if (typeof email === "string" && email.trim().length > 0) addresses.push(email);
  }
  return addresses;
}

/**
 * Email delivery for the notification module. Every registered type renders through the same
 * shared system-email shell as the mail transport test (@admitto/mail-templates's
 * buildSystemEmailHtml, ADR 0044 §7) - no per-type visual design. One message per resolved
 * address (mailer contract is one-recipient-per-message).
 */
export class EmailChannel implements NotificationChannel {
  readonly channel = "email" as const;

  constructor(
    private readonly db: Db,
    private readonly options: EmailChannelOptions = {},
  ) {}

  async send(
    event: DispatchedNotification,
    recipientUserIds: string[],
  ): Promise<NotificationSendResult> {
    try {
      // One deadline for the whole attempt (see EMAIL_SEND_TIMEOUT_MS's own doc comment for why
      // every step below needs to be inside it, not just the final send) - awaitWithAbortSignal
      // races sendInternal rather than cancelling it, so a losing sendInternal keeps running in
      // the background (including its own closeMailer cleanup) rather than being abandoned mid
      // resource-allocation.
      return await awaitWithAbortSignal(
        this.sendInternal(event, recipientUserIds),
        AbortSignal.timeout(this.options.timeoutMs ?? EMAIL_SEND_TIMEOUT_MS),
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return { ok: false, error: clientSafeDeliveryError(message) };
    }
  }

  /**
   * One-off send to a single, caller-supplied address - the Organisation Settings → Notifications
   * "Send test" action's "test email address" override. Deliberately bypasses recipientUserIds/
   * includeExtraRecipients entirely (never cc's the real team distro for a personal test) and
   * shares every other step (mail config, template, timeout, error sanitizing) with send() via
   * sendToAddressesInternal, so this stays a thin variant rather than a parallel implementation.
   */
  async sendToAddress(event: DispatchedNotification, address: string): Promise<NotificationSendResult> {
    try {
      return await awaitWithAbortSignal(
        // unmaskInLogs: false - a caller-supplied test address, not a verified Admitto staff
        // account (same reasoning as extra_email_recipients in sendInternal above).
        this.sendToAddressesInternal(event, [{ email: address, unmaskInLogs: false }]),
        AbortSignal.timeout(this.options.timeoutMs ?? EMAIL_SEND_TIMEOUT_MS),
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return { ok: false, error: clientSafeDeliveryError(message) };
    }
  }

  private async sendInternal(
    event: DispatchedNotification,
    recipientUserIds: string[],
  ): Promise<NotificationSendResult> {
    const [users, extraRecipients] = await Promise.all([
      recipientUserIds.length > 0
        ? this.db.user.findMany({
            where: { id: { in: recipientUserIds } },
            select: { email: true },
          })
        : Promise.resolve([]),
      this.options.includeExtraRecipients
        ? resolveExtraRecipients(this.db, event.organizationId)
        : Promise.resolve([]),
    ]);

    // unmaskInLogs only for a resolved User row's own email - extra_email_recipients is an
    // admin-typed, arbitrary address list (a vendor, a personal inbox, anything), not a verified
    // Admitto staff account, so it gets the same default-redacted treatment as any other
    // externally-supplied address (bot review finding, P2). A staff match wins on collision (the
    // Map write order below: users first, extras only added via `??=`-style guard) - if the same
    // address is both a real user's own email and separately listed as an extra recipient, it's
    // still that same real, already-identifiable staff account either way.
    const recipients = new Map<string, boolean>();
    for (const u of users) recipients.set(u.email, true);
    for (const email of extraRecipients) if (!recipients.has(email)) recipients.set(email, false);
    if (recipients.size === 0) return { ok: true, noop: true };
    return this.sendToAddressesInternal(
      event,
      [...recipients].map(([email, unmaskInLogs]) => ({ email, unmaskInLogs })),
    );
  }

  private async sendToAddressesInternal(
    event: DispatchedNotification,
    addresses: Array<{ email: string; unmaskInLogs: boolean }>,
  ): Promise<NotificationSendResult> {
    const [mailConfig, org] = await Promise.all([
      resolveMailConfigForOrg(event.organizationId, this.db, this.options.env),
      this.db.organization.findUnique({
        where: { id: event.organizationId },
        select: { name: true, logo_url: true },
      }),
    ]);
    const mailer = await createMailer(mailConfig, { exportSink: this.options.exportSink });

    try {
      const baseUrl = resolvePublicBaseUrl(this.options.env);
      // The logo and the badge travel inside the mail for a transport that can carry them (SMTP, Graph), so they show when this server is not on the internet.
      const pictures = await prepareSystemMailPictures({
        brandingLogoUrl: org?.logo_url,
        severity: event.severity,
        capabilities: mailer.capabilities,
        env: this.options.env,
      });
      const headerLogo = pictures.logo;
      // The org-staff footer/CTA copy below assumed every recipient held the admin/superadmin
      // role and could turn this alert off from /account - true for the 4 original org-staff
      // types, false for a self-audience type like account.auth_factor.changed, which reaches
      // ANY active user (including an Operator, or a user with no role assignment at all - see
      // resolveSelf's own doc comment in audience.ts) and is deliberately not user-configurable.
      // Keyed off the registry's own audience/userConfigurable flags, not a hardcoded type
      // string, so this stays correct for any future type with the same shape (bot review
      // finding, PR #1304).
      const typeDef = getNotificationTypeDef(event.type);
      const footerText =
        typeDef?.audience === "self"
          ? "Automated system notification from Admitto - sent because this concerns your own account."
          : "Automated system notification from Admitto - sent because your account has the admin or superadmin role on this instance.";
      const ctaLabel = typeDef?.userConfigurable === false ? "Review your account" : "Manage notifications";
      const bodyHtml = buildNotificationEmailBodyHtml({
        severity: event.severity,
        title: event.title,
        body: event.body,
        metadataLines: buildNotificationEmailDetails(event, org?.name),
        ctaUrl: `${baseUrl}${NOTIFICATION_CTA_PATH}`,
        ctaLabel,
        badgeImageUrl: pictures.badgeUrl ?? `${baseUrl}/assets/notification-badge-${event.severity}.png?v=${EMAIL_ASSET_VERSION}`,
      });
      const html = buildSystemEmailHtml({
        titleText: NOTIFICATION_EMAIL_TITLE,
        logoUrl: headerLogo?.url ?? null,
        logoKind: headerLogo?.kind,
        altFallbackName: org?.name ?? undefined,
        bodyHtml,
        footerText,
      });

      // Org name prefix, not "Admitto" - a self-hosted instance's own admins already know who's
      // sending; what they need at a glance in their inbox is which organization the alert
      // concerns (PO report). Same shared builder/fallback-to-"Admitto" precedence as
      // mail-delivery's transport test subject - see buildSystemEmailSubject's own doc comment.
      const subject = buildSystemEmailSubject(org?.name?.trim() || "Admitto", event.title);
      const messages: MailMessage[] = addresses.map(({ email, unmaskInLogs }) => ({
        to: email,
        subject,
        html,
        // Only for a verified Admitto staff account's own email (a resolved User row) - already
        // fully visible to any Superadmin reading this log via the rest of the admin panel, so
        // masking it added no real privacy protection (see MailMessage's own doc comment for the
        // fuller GDPR reasoning) while making it impossible to verify a security alert actually
        // reached the right person from the System logs view alone. extra_email_recipients and
        // sendToAddress's caller-supplied test address are NOT staff accounts - could be any
        // external address an admin typed in - and stay masked by default (bot review finding).
        logRecipientUnmasked: unmaskInLogs,
        // Never inherit the org's configured Reply-To (meant for attendee-facing correspondence)
        // - a self-audience alert sent to the account it concerns would otherwise end up with
        // Reply-To == To, a pattern spam filters commonly flag on its own, and nobody is meant to
        // reply to an automated system notice anyway. See MailMessage.suppressReplyTo's own doc
        // comment (PO report: a real "you signed in from a new location" alert landed in Spam).
        suppressReplyTo: true,
        ...(pictures.inlineImages.length > 0 ? { inlineImages: pictures.inlineImages } : {}),
      }));

      // Bounded concurrency (EMAIL_SEND_CONCURRENCY), Promise.allSettled result shape: SmtpAdapter
      // (and Power Automate) deliberately rethrow MailDestinationError for an SSRF-blocked/
      // DNS-rebound destination (so ticket send/resend can map it to a distinct HTTP status) - a
      // genuine exception to the MailerAdapter contract's "does not throw" rule, so a fail-fast
      // Promise.all would let one recipient's throw discard every OTHER recipient's already-
      // settled result; sendAllSettledBounded's own try/catch keeps every outcome regardless. No
      // timeout race here - the whole method is already bounded by send()'s single outer deadline
      // (see EMAIL_SEND_TIMEOUT_MS).
      const settled = await sendAllSettledBounded(mailer, messages, EMAIL_SEND_CONCURRENCY);

      let failedCount = 0;
      let firstErrorDetail: string | undefined;
      for (const outcome of settled) {
        if (outcome.status === "rejected") {
          failedCount++;
          const message = outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason);
          firstErrorDetail ??= clientSafeDeliveryError(message);
        } else if (outcome.value.status === "failed" || outcome.value.status === "rejected") {
          failedCount++;
          firstErrorDetail ??= clientSafeDeliveryError(outcome.value.error);
        }
      }

      if (failedCount === 0) return { ok: true };
      if (failedCount === settled.length) {
        // Nobody got it - a clean failure, no partial delivery to protect from a re-send.
        return { ok: false, error: firstErrorDetail ?? GENERIC_SEND_FAILED };
      }
      // Some (not all) addresses failed - still a real, partial delivery. `ok: true` so
      // dispatcher.ts keeps the throttle claim (the recipients who already got it must not be
      // re-sent to on the next occurrence), `error` set so the incomplete delivery is still
      // recorded in the audit trail rather than silently looking like a clean success. Recipient
      // counts only, never addresses, in the message (AGENTS.md "no PII in logs").
      return {
        ok: true,
        error: `${failedCount}/${settled.length} recipients failed: ${firstErrorDetail ?? GENERIC_SEND_FAILED}`,
      };
    } finally {
      await closeMailer(mailer);
    }
  }
}
