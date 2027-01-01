import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@admitto/db/client";
import type { ScopeType } from "@admitto/db";
import { resolveInstanceOrganizationId } from "@admitto/db/instance-org";
import { parseUserAgentSafe, redactEmail, toDatabaseJson } from "@admitto/shared";
import { recordSystemLog } from "@admitto/shared/system-log";
import { notify } from "@admitto/notifications";
import { AUTH_METHOD } from "./constants.js";

export { redactEmail };

type Db = PrismaClient | Prisma.TransactionClient;

/** True for a plain `PrismaClient`, false for a `Prisma.TransactionClient` - the two share almost
 * every model delegate, but only the top-level client exposes its own `$transaction` (a tx
 * callback's client can't itself start a nested transaction). Used by `dispatchSecurityNotification`
 * below since narrowing this module's shared `Db` union to `PrismaClient` would otherwise cascade
 * into every caller's own `Db`-typed signature (privileged-login-alert.ts, login.ts) well beyond
 * what this change needs to touch - a runtime check here is more surgical than a type-level one. */
function isPlainPrismaClient(db: Db): db is PrismaClient {
  return typeof (db as Partial<PrismaClient>).$transaction === "function";
}

/**
 * Resolves the instance organization and dispatches a real alert (webhook/email/in-app, per
 * Organisation Settings → Notifications) for one of this module's security events - on top of the
 * durable `SecurityAuditLog` row `writeSecurityAuditLog` already writes unconditionally. Never
 * throws: `notify()` itself never throws (packages/notifications/src/dispatcher.ts), but resolving
 * the instance organization can (unseeded instance, misconfigured INSTANCE_ORG_ID) - a failure
 * here must not break the caller's own flow (login, MFA CLI commands) or the audit write above,
 * which already happened. Silently skips (logging why) when `db` is a transaction client: notify()
 * does irreversible external I/O and must never run inside one still-open transaction (see the Db
 * comment in packages/notifications/src/dispatcher.ts) - every real call site here already passes
 * a plain PrismaClient today, so this is a defensive backstop, not an expected path.
 *
 * Call sites below are a deliberate MIX of awaited and fire-and-forget, per how each one is
 * actually reached:
 * - `logRepeatedFailedLogins` and `logAuthSettingsChanged` fire this WITHOUT awaiting it (`void
 *   dispatchSecurityNotification(...)`): both are reached from an HTTP request handler with a
 *   long-running server process behind it, so a background dispatch can safely finish after the
 *   response is sent. A configured email/webhook delivery can take up to 15 seconds (this repo's
 *   own mail-transport timeout), and awaiting it here would make that latency part of the
 *   caller's own response - on the failed-login path specifically, that turns "did this 5th
 *   wrong-password attempt hit a privileged account with a channel configured" into a timing
 *   side-channel an unauthenticated caller could use to enumerate privileged accounts, defeating
 *   the same enumeration-safety property `login.ts`'s failure path was already built to protect
 *   (bot review finding, P1).
 * - `logMfaBreakGlass` AWAITS it instead: its only real caller, `logMfaBreakGlassCli`, runs
 *   inside a one-shot CLI process (`packages/auth/src/cli.ts`, `apps/cli/src/index.ts`) that
 *   calls `prisma.$disconnect()` immediately after its command handler returns, then exits - a
 *   fire-and-forget dispatch here would race that disconnect and could be cut off mid-flight
 *   (bot review finding, P1). There's no enumeration-timing concern to trade off on this path
 *   (the caller is a trusted local operator running an authenticated CLI command, not an
 *   unauthenticated HTTP client), and the command's own useful work already blocks the terminal
 *   for as long as the whole invocation takes.
 * The durable `SecurityAuditLog` write above is unaffected either way - it always completes, and
 * completes first, before this fires.
 */
async function dispatchSecurityNotification(
  db: Db,
  type: string,
  event: {
    title: string;
    body: string;
    dedupeKey: string;
    metadata?: Record<string, unknown>;
    /** Required for a self-audience type (e.g. account.auth_factor.changed) - ignored otherwise.
     * See NotificationEvent.targetUserId's own doc comment in packages/notifications. */
    targetUserId?: string;
    /** A user_id to drop from an org-staff type's candidates - only meaningful there, ignored for
     * "self". See NotificationEvent.excludeUserId's own doc comment in packages/notifications. */
    excludeUserId?: string;
    /** Overrides the notification's organization instead of resolving the instance default -
     * needed when the underlying event concerns a SPECIFIC organization that may not be the
     * instance default (e.g. auth.role.elevated's organization-scoped grants), so the org-staff
     * audience resolves to that organization's own admins, not an unrelated one's (bot review
     * finding, PR #1312). Omit to keep the previous, always-resolve-the-instance-default
     * behavior every other call site in this module still relies on. */
    organizationId?: string;
  },
): Promise<void> {
  if (!isPlainPrismaClient(db)) {
    console.error(
      JSON.stringify({
        event: "auth.notify_dispatch_skipped_transaction_client",
        target_event: type,
        ts: new Date().toISOString(),
      }),
    );
    return;
  }
  try {
    const organizationId = event.organizationId ?? (await resolveInstanceOrganizationId(db));
    await notify(db, type, { ...event, organizationId });
  } catch (err) {
    console.error(
      JSON.stringify({
        event: "auth.notify_dispatch_failed",
        target_event: type,
        error: err instanceof Error ? err.message : String(err),
        ts: new Date().toISOString(),
      }),
    );
  }
}

/**
 * ASVS V6.3.7 / NIST SP 800-63-4 §4.1.2.1-§4.5 self-audience receipt, for auth-factor changes
 * reached from outside apps/web (which has its own equivalent, apps/web/src/admin/
 * notify-auth-factor-changed.ts, for the same notification type) - packages/auth cannot depend on
 * apps/web, so this is a small, deliberate duplicate rather than a shared cross-package helper,
 * same reasoning as this file's own resolveInstanceOrganizationId import (packages/auth has its
 * own copy of that too, not apps/web's). Used by the CLI break-glass MFA reset commands
 * (packages/auth/src/cli.ts, apps/cli/src/commands/auth.ts) - resetUserMfa() there bypasses every
 * HTTP route apps/web wires this notification into, so the target account would otherwise never
 * learn their own MFA was reset via that path (bot review finding, PR #1308).
 */
export async function notifyOwnAuthFactorChanged(
  db: Db,
  userId: string,
  title: string,
  body: string,
): Promise<void> {
  await dispatchSecurityNotification(db, "account.auth_factor.changed", {
    title,
    body,
    targetUserId: userId,
    dedupeKey: userId,
  });
}

/**
 * Emit `account.mfa.code_reused` and dispatch a real alert to the account owner when a
 * cryptographically valid TOTP code is submitted again after it was already used to complete
 * MFA (CWE-287; closest current ASVS analog is V6.3.5 - the 4.0.3-era OTP-replay-specific V2.8.5
 * was retired in 5.0 as "insufficient impact" for its own line item). The code itself was
 * genuine, so a replay specifically (as opposed to an ordinary wrong guess) is a sign it may
 * have been seen or intercepted by someone else,
 * distinct from `auth.mfa.repeated_failures`'s own brute-force-guessing streak (see
 * `completeMfaInTransaction` in login.ts, the only real caller - a replayed code never counts
 * toward that streak). Fixed title/body: unlike `notifyOwnAuthFactorChanged`, there is only one
 * real trigger for this, not many call sites each needing their own wording.
 */
export async function notifyTotpCodeReused(db: Db, userId: string): Promise<void> {
  await dispatchSecurityNotification(db, "account.mfa.code_reused", {
    title: "A two-factor code was reused",
    body: "Someone tried to sign in using one of your two-factor codes after it had already been used. If this wasn't you, your code may have been seen by someone else - check your account and consider setting up a new authenticator app.",
    targetUserId: userId,
    dedupeKey: userId,
  });
}

type UserIdentitySnapshot = { email: string; display_name: string | null };

/** Resolve staff email/display_name at audit write time (immutable snapshot columns). */
async function resolveUserIdentitySnapshot(
  db: Db,
  userId: string | null | undefined,
): Promise<UserIdentitySnapshot | null> {
  if (!userId) return null;
  try {
    return await db.user.findUnique({
      where: { id: userId },
      select: { email: true, display_name: true },
    });
  } catch {
    return null;
  }
}

/** The 16 auth/security event types persisted to the durable `SecurityAuditLog` table (issue
 * #473), in addition to the stdout/ring-buffer emit every event in this module already gets.
 * Deliberately narrower than this module's full event surface: `auth.rate_limit.exceeded` (11
 * call sites spanning login, MFA, OIDC, admin imports, check-in — an infra/throttle signal better
 * served by metrics/alerting than a queryable per-row table) and `auth.settings.changed` (already
 * durable via `AdminAuditLog`, see identity-api-routes.ts) stay stdout/ring-buffer only. */
export type SecurityAuditEventType =
  | "auth.login.success"
  | "auth.login.fail"
  | "auth.login.repeated_failures"
  | "auth.login.new_country"
  | "auth.mfa.success"
  | "auth.mfa.fail"
  | "auth.mfa.break_glass"
  | "auth.superadmin.bootstrap"
  | "auth.mfa.recovery_consumed"
  | "auth.mfa.repeated_failures"
  | "auth.logout"
  | "auth.oidc.success"
  | "auth.oidc.superadmin_revoke_blocked"
  | "auth.access.denied"
  | "auth.trusted_device.created"
  | "auth.trusted_device.used";

/**
 * Persist a security/auth event to the durable `SecurityAuditLog` table (issue #473). Never
 * throws: unlike `writeAdminAuditLog` (a deliberate admin mutation, audited inside the same
 * transaction it mutates in — a write failure there rolls back the change too), these calls are
 * bolted onto existing login/MFA/CLI flows that must keep working even if the audit table is
 * briefly unavailable, so a persistence failure here only logs an error to stdout.
 */
async function writeSecurityAuditLog(
  db: Db,
  fields: {
    event_type: SecurityAuditEventType;
    user_id?: string | null;
    ip?: string | null;
    /** Actor's IANA timezone at write time — null when unknown (bots, older clients, CLI). */
    actor_timezone?: string | null;
    // Every one of this module's 11 callers always supplies a metadata object - non-optional
    // here rather than a defensive `?? undefined` fallback for a shape nothing ever passes.
    metadata: Record<string, unknown>;
  },
): Promise<void> {
  try {
    const snapshot = await resolveUserIdentitySnapshot(db, fields.user_id);
    await db.securityAuditLog.create({
      data: {
        event_type: fields.event_type,
        user_id: fields.user_id ?? null,
        user_email: snapshot?.email ?? null,
        user_display_name: snapshot?.display_name ?? null,
        ip: fields.ip ?? null,
        actor_timezone: fields.actor_timezone ?? null,
        // The values come from whoever made the request (an attempted email, a request path), and
        // JSON in Postgres rejects U+0000 and lone surrogates - which would drop the whole row.
        metadata: toDatabaseJson(fields.metadata) as Prisma.InputJsonValue,
      },
    });
  } catch (err) {
    console.error(
      JSON.stringify({
        event: "auth.security_audit_log.write_failed",
        target_event: fields.event_type,
        error: err instanceof Error ? err.message : String(err),
        ts: new Date().toISOString(),
      }),
    );
  }
}

/** Short SHA-256 fingerprint for IDs in audit logs (no raw UUIDs). */
export function fingerprint(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 12);
}

/** Human-identifiable label for a notification title/body: display name when the account has one,
 * else its real email, else `fallback`. Unmasked - these alerts exist specifically so a Superadmin
 * can tell which account an incident concerns, delivered only to the organization's own configured
 * webhook/email destinations (never a third party the org didn't choose), so redacting the one
 * piece of information every one of these alerts is actually FOR would defeat their purpose (see
 * `dispatcher.ts`'s own `buildDispatchedNotification` doc comment for why notify() no longer runs
 * this kind of content through an email-redacting sanitizer at all). `userId` is optional because
 * `logMfaBreakGlass` doesn't always have a resolved id for its target (see that call site). */
async function resolveAccountLabel(
  db: Db,
  userId: string | null | undefined,
  fallbackEmail: string | undefined,
  fallback: string,
): Promise<string> {
  const identity = userId ? await resolveUserIdentitySnapshot(db, userId) : null;
  return identity?.display_name ?? identity?.email ?? fallbackEmail ?? fallback;
}

/** The time of an alert as a reader sees it: UTC with the date, the way the new-country login alert has always written it. */
function alertTime(at: Date = new Date()): string {
  return `${at.toISOString().slice(0, 19).replace("T", " ")} UTC`;
}

/** Where an admin change was made from, as the route knows it: the session the actor made it with, how that session was authenticated, and the address of
 * the request. All optional: a caller without them (the CLI, a sync with no human) gets an alert with fewer rows. */
export interface ActorContext {
  sessionId?: string | null;
  /** `cloudflare-access` when the request was let in by Cloudflare Access and has no session row of its own. */
  source?: "session" | "cloudflare-access";
  ip?: string | null;
}

/** What the alert about an admin change says of who made it, as the text a reader sees: these keys are also what the webhook channels print. */
interface ActorFacts {
  actor?: string;
  signed_in_with?: string;
  ip?: string;
}

/** How the session was signed in, in words: single sign-on with the provider's name, or the local account. A local session does not keep whether the first step
 * was the password or a passkey, so it says both rather than guess. Nothing when the session is not the actor's or is gone. */
async function resolveSignInLabel(db: Db, userId: string, sessionId: string): Promise<string | undefined> {
  try {
    const session = await db.session.findFirst({
      where: { id: sessionId, user_id: userId },
      select: { auth_method: true, oidc_provider: { select: { display_name: true } } },
    });
    if (!session) return undefined;
    if (session.auth_method !== AUTH_METHOD.OIDC) return "Password or passkey";
    const provider = session.oidc_provider?.display_name?.trim();
    return provider ? `Single sign-on (${provider})` : "Single sign-on";
  } catch {
    return undefined;
  }
}

/**
 * Who made an admin change and how, for the alert about it ("Made by", "Signed in with", "IP address"): the account with its address, the way the session was
 * signed in, and the address of the request. A fact that cannot be read is left out, never guessed: an alert with fewer rows is better than one that names the
 * wrong account, and a failed lookup must not stop the alert.
 */
async function resolveActorFacts(
  db: Db,
  actorUserId: string | undefined,
  context: ActorContext | undefined,
): Promise<ActorFacts> {
  const identity = await resolveUserIdentitySnapshot(db, actorUserId);
  let signedInWith: string | undefined;
  if (context?.source === "cloudflare-access") signedInWith = "Cloudflare Access";
  else if (actorUserId && context?.sessionId) signedInWith = await resolveSignInLabel(db, actorUserId, context.sessionId);
  const ip = context?.ip && context.ip !== "unknown" ? context.ip : undefined;
  return {
    ...(identity ? { actor: identity.display_name ? `${identity.display_name} (${identity.email})` : identity.email } : {}),
    ...(signedInWith ? { signed_in_with: signedInWith } : {}),
    ...(ip ? { ip } : {}),
  };
}

// Events naming an outright failure, rejection, or blocked action get "warn" in the live
// System logs tail; everything else (successful logins, logouts, routine settings changes)
// is "info". auth.mfa.break_glass is a sensitive emergency-bypass action, not a substring
// match below, so it's listed explicitly alongside the pattern-matched ones.
const WARN_EVENTS = new Set(["auth.mfa.break_glass"]);
function systemLogLevelFor(event: string): "info" | "warn" {
  if (WARN_EVENTS.has(event) || /fail|denied|exceeded|blocked/.test(event)) return "warn";
  return "info";
}

/**
 * Emit a structured audit event to stdout (container log collectors add transport metadata),
 * and record the same event into the System logs live-tail buffer under the "security" source
 * — this is the single place every auth/security event in this module already flows through,
 * so hooking in here covers logins, MFA, rate-limit blocks, and OIDC events without a separate
 * call at each site. `opts.quiet` skips the stdout JSON only, for callers whose "log collector"
 * is a human at an interactive terminal rather than a container log aggregator (the break-glass
 * CLI commands) — the System logs buffer entry still happens either way.
 */
export function emitAuditEvent(event: string, fields: Record<string, unknown>, opts?: { quiet?: boolean }): void {
  const { event: _ignoredEvent, ts: _ignoredTs, ...safeFields } = fields;
  if (!opts?.quiet) {
    console.info(JSON.stringify({ ...safeFields, ts: new Date().toISOString(), event }));
  }
  recordSystemLog({ level: systemLogLevelFor(event), source: "security", message: event, fields: safeFields });
}

/** Context for structured login audit events (email is redacted in logs). */
export interface LoginAuditContext {
  email: string;
  ip?: string;
  userAgent?: string;
  /** Browser IANA timezone when captured (HTML form / header); omit when unknown. */
  timezone?: string | null;
}

/** Context for MFA completion audit events. */
export interface MfaAuditContext {
  userId: string;
  sessionId?: string;
  ip?: string;
  userAgent?: string;
  /** Browser IANA timezone when captured; omit when unknown. Was missing entirely on this
   * context (unlike LoginAuditContext), so every MFA-family SecurityAuditLog row always fell
   * back to the viewer's-own-timezone icon in Security logs, regardless of how fresh the row
   * was — not a legacy-data fallback, a genuine gap in what this context could carry. */
  timezone?: string | null;
}

/** MFA verification method recorded in `auth.mfa.success`. */
export type MfaMethod = "totp" | "backup" | "emergency" | "webauthn";

/** Rate-limit bucket identifiers for `auth.rate_limit.exceeded` audit events. */
export type RateLimitScope =
  | "login_ip"
  | "login_email"
  | "mfa_verify"
  | "mfa_enroll"
  | "oidc_auth"
  | "oidc_link_stepup"
  | "account_ip"
  | "account_password_check"
  | "public"
  | "readyz"
  | "healthz"
  | "ops-system-logs"
  | "admin_import_preview"
  | "admin_import_commit"
  | "admin_import_job_status"
  | "admin_wallet_push_job_status"
  | "admin_wallet_refresh_status_job_status"
  | "admin_wallet_cleanup_job_status"
  | "admin_wallet_message_job_status"
  | "admin_wallet_message_send"
  | "admin_template_preview"
  | "admin_oidc_provider_ops"
  | "admin_attendees_search"
  | "admin_mail_transport_test"
  | "admin_health_live"
  | "admin_event_mail_transport_test"
  | "admin_export_pii"
  | "checkin_scan"
  | "admin_resend_bulk"
  | "admin_resend"
  | "admin_export"
  | "admin_attendee_patch"
  | "admin_sensitive_reveal"
  | "admin_user_revoke_sessions"
  | "admin_wallet_action"
  | "admin_wallet_action_bulk"
  | "admin_attendee_bulk_mutation"
  | "checkin_stream"
  | "checkin_history"
  | "admin_geocoding_search"
  | "admin_geocoding_timezone"
  | "wallet_webhook"
  | "admin_test_send"
  | "admin_mail_test_recipient"
  | "admin_mail_diagnostics"
  | "admin_event_mail_diagnostics"
  | "admin_weather_test"
  | "admin_legal_draft"
  | "admin_domain_check"
  | "admin_notification_settings_test"
  | "passkey_login_ip"
  | "admin_bulk_send_cancel"
  | "account_notifications_poll"
  | "registration";

/** Emit `auth.login.success` as JSON to stdout (no password/token fields) and persist a durable
 * `SecurityAuditLog` row. Full email, not redacted - staff/operator sign-in is exactly the
 * internal accountability case this log exists for, matching the already-unredacted actor
 * identification in the per-org Audit log (`AdminAuditLog`, resolved via `actor_email` in
 * audit-routes.ts). */
export async function logLoginSuccess(
  db: Db,
  ctx: LoginAuditContext & { userId: string; method?: "manual" | "passkey" },
): Promise<void> {
  const method = ctx.method ?? "manual";
  emitAuditEvent("auth.login.success", {
    email: ctx.email,
    ip: ctx.ip ?? null,
    userAgent: ctx.userAgent ?? null,
    method,
  });
  await writeSecurityAuditLog(db, {
    event_type: "auth.login.success",
    user_id: ctx.userId,
    ip: ctx.ip ?? null,
    actor_timezone: ctx.timezone ?? null,
    metadata: { userAgent: ctx.userAgent ?? null, method },
  });
}

/** Why a login attempt was rejected, recorded in `auth.login.fail`'s `reason` field so an
 * investigator can tell a bad password apart from a correct password against a deactivated
 * account (the latter has no session-granting outcome either way, but is a distinct signal -
 * e.g. a breached credential still being probed after offboarding). Never shown to the caller,
 * which always sees the same generic failure regardless of reason. */
export type LoginFailureReason = "invalid_credentials" | "inactive";

/** Emit `auth.login.fail` as JSON to stdout and persist a durable `SecurityAuditLog` row.
 * `user_id: null` - the login attempt failed, so this never resolves against (or reveals whether
 * there is) a real account; the write path itself doesn't check account existence, avoiding a
 * behavioral side channel. Split redaction: stdout / System-log still emit `redactEmail` (failed
 * attempt is unauthenticated input; container logs may be forwarded under an operator-controlled
 * retention policy - see DATA-PROTECTION.md). The durable superadmin-only `SecurityAuditLog` row
 * stores the full attempted email in `metadata.email` so investigations can attribute
 * brute-force/credential-stuffing to a specific address (OWASP Logging Cheat Sheet; PO decision
 * reversing PR #593's more conservative durable-row call). */
export async function logLoginFailure(
  db: Db,
  ctx: LoginAuditContext,
  reason: LoginFailureReason,
): Promise<void> {
  emitAuditEvent("auth.login.fail", {
    email: redactEmail(ctx.email),
    reason,
    ip: ctx.ip ?? null,
    userAgent: ctx.userAgent ?? null,
  });
  await writeSecurityAuditLog(db, {
    event_type: "auth.login.fail",
    user_id: null,
    ip: ctx.ip ?? null,
    actor_timezone: ctx.timezone ?? null,
    metadata: { email: ctx.email, reason, userAgent: ctx.userAgent ?? null },
  });
}

/** Human-readable verb phrase for each real `ctx.action` value the break-glass CLI commands pass
 * (`packages/auth/src/cli.ts`, `apps/cli/src/commands/auth.ts`) - used only in the notification
 * body below, not the stdout/SecurityAuditLog shape. Neither operation is the target account
 * *signing in* - both are an operator with server/CLI access acting ON that account - so the
 * alert text must say that plainly instead of implying a bypassed sign-in (bot review finding: a
 * misleading "signed in using..." wording could trigger an incorrect account-compromise response
 * for what's actually an administrative CLI action). Falls back to a generic phrasing including
 * the raw action for any value this map doesn't recognize (defensive, not expected in practice -
 * `ctx.action` is a plain `string`, not a literal union, precisely so this file doesn't need
 * updating every time a new break-glass CLI command is added). */
const BREAK_GLASS_ACTION_VERB: Record<string, string> = {
  reset_mfa: "reset two-factor authentication for",
  generate_emergency_recovery: "generated an emergency recovery code for",
};

/** Emit `auth.mfa.break_glass` audit (no codes/secrets) and persist a durable `SecurityAuditLog`
 * row. `userId` is the target superadmin resolved by `verifyTargetUserPassword` at every call
 * site; kept optional here since the stdout/ring-buffer emit above doesn't require it. Unlike
 * `logLoginSuccess`/`logOidcLoginSuccess` (where the email belongs to the person authenticating,
 * i.e. the accountable actor), `email` here identifies the *target* of an operator-run CLI
 * command - already resolvable via `user_id` in the admin panel's user join - so it's kept in the
 * ephemeral stdout emit only, not durably persisted (CodeRabbit PR #611). `ctx.quiet` (set by the
 * break-glass CLI commands themselves) skips that stdout JSON, since those commands print their
 * own human-readable result line right after and an operator's terminal isn't a log collector;
 * the durable row below is unaffected either way. */
export async function logMfaBreakGlass(
  db: Db,
  ctx: { action: string; email: string; userId?: string; ip?: string; quiet?: boolean },
): Promise<void> {
  emitAuditEvent(
    "auth.mfa.break_glass",
    { action: ctx.action, email: ctx.email, ip: ctx.ip ?? null },
    { quiet: ctx.quiet },
  );
  await writeSecurityAuditLog(db, {
    event_type: "auth.mfa.break_glass",
    user_id: ctx.userId ?? null,
    ip: ctx.ip ?? null,
    metadata: { action: ctx.action },
  });
  const actionVerb = BREAK_GLASS_ACTION_VERB[ctx.action] ?? `used the emergency bypass (${ctx.action}) on`;
  const targetLabel = await resolveAccountLabel(db, ctx.userId, ctx.email, ctx.email);
  await dispatchSecurityNotification(db, "auth.mfa.break_glass", {
    title: "Emergency two-factor bypass used",
    body: `An operator ${actionVerb} ${targetLabel} using the emergency two-factor bypass.`,
    dedupeKey: ctx.userId ?? ctx.email,
    metadata: { action: ctx.action },
  });
}

/** `logMfaBreakGlass` for the break-glass CLI commands specifically (`reset-mfa`,
 * `generate-emergency-recovery`, in both `packages/auth/src/cli.ts` and `apps/cli/src/commands/
 * auth.ts`). Always quiet - unlike `logMfaBreakGlass` itself, this wrapper's `ctx` has no `quiet`
 * field to set, so a future break-glass call site can't reintroduce the raw-JSON-on-terminal bug
 * by simply forgetting to pass `quiet: true`; every CLI command gets the right behavior by
 * construction instead of by convention. */
export async function logMfaBreakGlassCli(
  db: Db,
  ctx: { action: string; email: string; userId?: string; ip?: string },
): Promise<void> {
  await logMfaBreakGlass(db, { ...ctx, quiet: true });
}

/** Emit `auth.superadmin.bootstrap` (no codes/secrets) and persist a durable `SecurityAuditLog`
 * row when the break-glass CLI mints a new superadmin (`bootstrap-superadmin`, both
 * `packages/auth/src/cli.ts` and `apps/cli/src/commands/auth.ts`). Kept as its own event type
 * rather than folded into `auth.mfa.break_glass` like this CLI's other commands
 * (`reset-mfa`/`generate-emergency-recovery` genuinely are MFA break-glass actions) - minting a
 * brand-new privileged account is a materially different, more significant action, and Recent
 * Activity's UI (`AuditLogPanel.tsx`) labels/filters purely off `event_type`; sharing the MFA
 * type would show account creation as "2FA break-glass override" and obscure it in that view.
 * Called from inside `bootstrapSuperadmin`'s own transaction so account creation and its audit
 * record commit or roll back together - never a persisted superadmin with no audit trail. Writes
 * the `SecurityAuditLog` row directly rather than through `writeSecurityAuditLog`, which swallows
 * persistence errors by design (correct for its other, best-effort login/MFA callers, but wrong
 * here: a swallowed error would let this transaction commit the new superadmin with no audit
 * record at all, exactly what this function exists to prevent) - a failure here must propagate
 * and roll back the whole transaction instead. */
export async function logSuperadminBootstrapCli(
  db: Db,
  ctx: { email: string; userId: string },
): Promise<void> {
  emitAuditEvent("auth.superadmin.bootstrap", { email: ctx.email }, { quiet: true });
  await db.securityAuditLog.create({
    data: {
      event_type: "auth.superadmin.bootstrap",
      user_id: ctx.userId,
      user_email: ctx.email,
      user_display_name: null,
      ip: null,
      actor_timezone: null,
      metadata: {},
    },
  });
}

/** Emit `auth.mfa.success` after TOTP or recovery code verification and persist a durable
 * `SecurityAuditLog` row (raw `user_id`, not the stdout fingerprint - a durable row needs to be
 * genuinely queryable/joinable to the User table). */
export async function logMfaSuccess(db: Db, ctx: MfaAuditContext, method: MfaMethod): Promise<void> {
  emitAuditEvent("auth.mfa.success", {
    user_fingerprint: fingerprint(ctx.userId),
    session_fingerprint: ctx.sessionId ? fingerprint(ctx.sessionId) : null,
    method,
    ip: ctx.ip ?? null,
    userAgent: ctx.userAgent ?? null,
  });
  await writeSecurityAuditLog(db, {
    event_type: "auth.mfa.success",
    user_id: ctx.userId,
    ip: ctx.ip ?? null,
    actor_timezone: ctx.timezone ?? null,
    metadata: { sessionId: ctx.sessionId ?? null, method, userAgent: ctx.userAgent ?? null },
  });
}

/** Why an MFA completion attempt failed, recorded in `auth.mfa.fail`'s `reason` field: a wrong
 * TOTP/recovery code, a cryptographically valid TOTP code that had already been used
 * (`totp_replay`, see `completeMfaInTransaction`'s own doc comment), a recovery
 * code that matched but lost a race to consume its row, a rejected WebAuthn assertion, or a
 * code/assertion that verified correctly but session promotion failed afterward (e.g. the partial
 * session expired or was concurrently revoked between verification and promotion - the
 * transaction rolls back in that last case, see `completeMfaInTransaction`/
 * `completeMfaWithWebauthnInTransaction`, so this is what makes the outcome reconstructable after
 * the fact instead of leaving a silent, unaudited failure). */
export type MfaFailureReason =
  | "invalid_code"
  | "totp_replay"
  | "recovery_consume_conflict"
  | "invalid_webauthn"
  | "session_not_promoted";

/** Emit `auth.mfa.fail` after a failed MFA completion attempt and persist a durable
 * `SecurityAuditLog` row (raw `user_id` - see logMfaSuccess). `method` is only known for
 * `session_not_promoted` (the code itself verified correctly); omitted otherwise. */
export async function logMfaFailure(
  db: Db,
  ctx: MfaAuditContext,
  reason: MfaFailureReason,
  method?: MfaMethod,
): Promise<void> {
  emitAuditEvent("auth.mfa.fail", {
    user_fingerprint: fingerprint(ctx.userId),
    session_fingerprint: ctx.sessionId ? fingerprint(ctx.sessionId) : null,
    reason,
    method: method ?? null,
    ip: ctx.ip ?? null,
    userAgent: ctx.userAgent ?? null,
  });
  await writeSecurityAuditLog(db, {
    event_type: "auth.mfa.fail",
    user_id: ctx.userId,
    ip: ctx.ip ?? null,
    actor_timezone: ctx.timezone ?? null,
    metadata: { sessionId: ctx.sessionId ?? null, reason, method: method ?? null, userAgent: ctx.userAgent ?? null },
  });
}

/** Emit `auth.mfa.recovery_consumed` when a backup or emergency code is used and persist a
 * durable `SecurityAuditLog` row. */
export async function logMfaRecoveryConsumed(
  db: Db,
  ctx: MfaAuditContext,
  method: "backup" | "emergency",
): Promise<void> {
  emitAuditEvent("auth.mfa.recovery_consumed", {
    user_fingerprint: fingerprint(ctx.userId),
    session_fingerprint: ctx.sessionId ? fingerprint(ctx.sessionId) : null,
    method,
    ip: ctx.ip ?? null,
  });
  await writeSecurityAuditLog(db, {
    event_type: "auth.mfa.recovery_consumed",
    user_id: ctx.userId,
    ip: ctx.ip ?? null,
    actor_timezone: ctx.timezone ?? null,
    metadata: { method, sessionId: ctx.sessionId ?? null },
  });
}

/** Emit `auth.logout` when a session is revoked at sign-out and persist a durable
 * `SecurityAuditLog` row. */
export async function logLogout(
  db: Db,
  ctx: { userId: string; sessionId: string; ip?: string },
): Promise<void> {
  emitAuditEvent("auth.logout", {
    user_fingerprint: fingerprint(ctx.userId),
    session_fingerprint: fingerprint(ctx.sessionId),
    ip: ctx.ip ?? null,
  });
  await writeSecurityAuditLog(db, {
    event_type: "auth.logout",
    user_id: ctx.userId,
    ip: ctx.ip ?? null,
    metadata: { sessionId: ctx.sessionId },
  });
}

/** Emit `auth.rate_limit.exceeded` when a throttle bucket is full. */
export function logRateLimitExceeded(input: {
  scope: RateLimitScope;
  ip?: string;
  keyHint?: string;
}): void {
  emitAuditEvent("auth.rate_limit.exceeded", {
    scope: input.scope,
    ip: input.ip ?? null,
    key_hint: input.keyHint ?? null,
  });
}

/** Emit `auth.oidc.superadmin_revoke_blocked` when OIDC sync would remove the last active
 * instance superadmin, and persist a durable `SecurityAuditLog` row. */
export async function logOidcSuperadminRevokeBlocked(
  db: Db,
  input: {
    providerId: string;
    userId: string;
  },
): Promise<void> {
  emitAuditEvent("auth.oidc.superadmin_revoke_blocked", {
    provider_id: input.providerId,
    user_fingerprint: fingerprint(input.userId),
  });
  await writeSecurityAuditLog(db, {
    event_type: "auth.oidc.superadmin_revoke_blocked",
    user_id: input.userId,
    metadata: { providerId: input.providerId },
  });
}

/** Emit `auth.oidc.success` after OIDC callback creates a full session, and persist a durable
 * `SecurityAuditLog` row. */
export async function logOidcLoginSuccess(
  db: Db,
  input: {
    providerId: string;
    userId: string;
    subject?: string;
    ip?: string;
    /** Browser IANA timezone captured at OIDC /start (carried via OidcAuthState). */
    timezone?: string | null;
  },
): Promise<void> {
  emitAuditEvent("auth.oidc.success", {
    provider_id: input.providerId,
    user_fingerprint: fingerprint(input.userId),
    subject_fingerprint: input.subject ? fingerprint(input.subject) : null,
    ip: input.ip ?? null,
  });
  await writeSecurityAuditLog(db, {
    event_type: "auth.oidc.success",
    user_id: input.userId,
    ip: input.ip ?? null,
    actor_timezone: input.timezone ?? null,
    metadata: { providerId: input.providerId, subject: input.subject ?? null },
  });
}

/** Longest request path an `auth.access.denied` event keeps. The route fixes only the start of a
 * path; the rest is whatever the caller sent, so it is cut instead of stored in full. */
const ACCESS_DENIED_PATH_MAX_LENGTH = 200;

/** Emit `auth.access.denied` for session-based 403 on protected admin paths, and persist a
 * durable `SecurityAuditLog` row (`user_id: null` when the request had no resolvable session). */
export async function logAccessDenied(
  db: Db,
  input: {
    path: string;
    reason: string;
    authSource?: string;
    userId?: string;
    ip?: string;
  },
): Promise<void> {
  const path = input.path.slice(0, ACCESS_DENIED_PATH_MAX_LENGTH);
  emitAuditEvent("auth.access.denied", {
    path,
    reason: input.reason,
    auth_source: input.authSource ?? null,
    user_fingerprint: input.userId ? fingerprint(input.userId) : null,
    ip: input.ip ?? null,
  });
  await writeSecurityAuditLog(db, {
    event_type: "auth.access.denied",
    user_id: input.userId ?? null,
    ip: input.ip ?? null,
    metadata: { path, reason: input.reason, authSource: input.authSource ?? null },
  });
}

type TrustedDeviceEventType = "auth.trusted_device.created" | "auth.trusted_device.used";

/** Shared shape of both trusted-device events - only `event_type` differs between "a device was
 * remembered" and "a remembered device's cookie was used to skip MFA". */
async function logTrustedDeviceEvent(
  db: Db,
  eventType: TrustedDeviceEventType,
  ctx: MfaAuditContext,
): Promise<void> {
  emitAuditEvent(eventType, {
    user_fingerprint: fingerprint(ctx.userId),
    session_fingerprint: ctx.sessionId ? fingerprint(ctx.sessionId) : null,
    ip: ctx.ip ?? null,
    userAgent: ctx.userAgent ?? null,
  });
  await writeSecurityAuditLog(db, {
    event_type: eventType,
    user_id: ctx.userId,
    ip: ctx.ip ?? null,
    actor_timezone: ctx.timezone ?? null,
    metadata: { sessionId: ctx.sessionId ?? null, userAgent: ctx.userAgent ?? null },
  });
}

/** Emit `auth.trusted_device.created` when MFA completion remembers a device (skips MFA on
 * future logins on that device for its configured lifetime, see `trusted_device_days`), and
 * persist a durable `SecurityAuditLog` row (P0 security review — this was the one MFA outcome
 * with no audit trail). */
export async function logTrustedDeviceCreated(db: Db, ctx: MfaAuditContext): Promise<void> {
  await logTrustedDeviceEvent(db, "auth.trusted_device.created", ctx);
}

/** Emit `auth.trusted_device.used` when a "remember this device" cookie skips the MFA step on
 * login, and persist a durable `SecurityAuditLog` row. Without this, a trusted-device MFA skip
 * was indistinguishable from an ordinary password-only login in every audit trail (the row this
 * function reads from is only ever written at *creation* time, by `logTrustedDeviceCreated`) -
 * the one remaining gap once `validateTrustedDevice` stopped requiring the request's IP to match
 * (see that function's own doc comment), so a stolen password + stolen cookie pair used from a
 * different network now leaves a queryable trace even though it's no longer blocked outright. */
export async function logTrustedDeviceUsed(db: Db, ctx: MfaAuditContext): Promise<void> {
  await logTrustedDeviceEvent(db, "auth.trusted_device.used", ctx);
}

/** Emit `auth.login.repeated_failures` once consecutive failed attempts against a single
 * admin/superadmin account cross `PRIVILEGED_LOGIN_FAILURE_ALERT_THRESHOLD`, and persist a
 * durable `SecurityAuditLog` row (P0 security review). Deliberately breaks from
 * `logLoginFailure`'s enumeration-safe `user_id: null` / redacted-email shape: this event only
 * ever fires for a real, elevated-role account after repeated failures, so identifying *which*
 * privileged account is under attack is the entire point — a superadmin reviewing the audit log
 * needs to know that, qualitatively different from the routine per-attempt failure log that must
 * never reveal whether an arbitrary email belongs to a real user. */
export async function logRepeatedFailedLogins(
  db: Db,
  ctx: { userId: string; email: string; ip?: string; streak: number },
): Promise<void> {
  emitAuditEvent("auth.login.repeated_failures", {
    email: ctx.email,
    streak: ctx.streak,
    ip: ctx.ip ?? null,
  });
  await writeSecurityAuditLog(db, {
    event_type: "auth.login.repeated_failures",
    user_id: ctx.userId,
    ip: ctx.ip ?? null,
    metadata: { streak: ctx.streak },
  });
  // ctx.email directly, not resolveAccountLabel's display-name lookup: this fires on the
  // enumeration-timing-sensitive failed-login path (see dispatchSecurityNotification's own doc
  // comment on why this call is fire-and-forget) - an extra awaited DB query here to prefer a
  // display name would add that same latency back for exactly the account this function only
  // ever runs for (a real, elevated-role account), the same class of side channel PR3a's original
  // review already fixed. writeSecurityAuditLog above already looked this account up regardless.
  void dispatchSecurityNotification(db, "auth.login.repeated_failures", {
    title: "Repeated failed sign-in attempts",
    body: `${ctx.streak} consecutive failed sign-in attempts on ${ctx.email}.`,
    dedupeKey: ctx.userId,
    metadata: { streak: ctx.streak },
  });
}

/** Emit `auth.mfa.repeated_failures` once consecutive failed MFA verification attempts against a
 * single admin/superadmin account's session cross `PRIVILEGED_LOGIN_FAILURE_ALERT_THRESHOLD`, and
 * persist a durable `SecurityAuditLog` row. Counterpart to `logRepeatedFailedLogins` for the MFA
 * step: the password-failure streak resets on password success (before MFA is attempted), so an
 * attacker who already has a valid password for a privileged account could otherwise grind
 * unlimited MFA-code guesses without ever tripping that alert. Same enumeration-unsafe shape as
 * `logRepeatedFailedLogins` (real `email`, not redacted) - this only ever fires for a real,
 * elevated-role account already past password verification. */
export async function logRepeatedFailedMfaAttempts(
  db: Db,
  ctx: { userId: string; email: string; ip?: string; streak: number },
): Promise<void> {
  emitAuditEvent("auth.mfa.repeated_failures", {
    email: ctx.email,
    streak: ctx.streak,
    ip: ctx.ip ?? null,
  });
  await writeSecurityAuditLog(db, {
    event_type: "auth.mfa.repeated_failures",
    user_id: ctx.userId,
    ip: ctx.ip ?? null,
    metadata: { streak: ctx.streak },
  });
}

/** Superadmin identity settings resources tracked in `auth.settings.changed`. */
export type AuthSettingsResource = "oidc_provider" | "cf_access";

/** What the sentence of the alert calls the thing that changed: "Jane Admin updated the single sign-on provider "Authentik"." */
const AUTH_SETTINGS_RESOURCE_PHRASE: Record<AuthSettingsResource, string> = {
  oidc_provider: "the single sign-on provider",
  cf_access: "the Cloudflare Access settings",
};

/** The verb of that sentence for each action a call site passes; any other action reads "changed". */
const AUTH_SETTINGS_ACTION_VERB = new Map<string, string>([
  ["create", "created"],
  ["update", "updated"],
  ["enable", "enabled"],
  ["disable", "disabled"],
  ["discover", "refreshed the configuration of"],
]);

/** Emit `auth.settings.changed` when superadmin mutates identity-provider configuration, and
 * dispatch a real alert - `db` is new (this function previously took none); every one of its 5
 * call sites in apps/web/src/admin/identity-api-routes.ts already has a plain PrismaClient in
 * scope right next to the existing writeAdminAuditLogBestEffort call. Still stdout/ring-buffer
 * only for `SecurityAuditLog` purposes (unchanged - "already durable via AdminAuditLog", see the
 * module doc comment above), the alert dispatch is the only thing that was missing.
 *
 * `targetId` is the target row's raw database id - correct for a durable audit column (immutable,
 * stable even if the row is later renamed), but meaningless to a Superadmin reading the delivered
 * alert: there's no "look up this id" affordance anywhere in the admin UI. `targetLabel` is the
 * same target's human-readable name at the moment of the change (e.g. an OIDC provider's own
 * `display_name`) - optional because not every resource has one (`cf_access` is a single
 * org-wide setting, not a named row) - included in the body/metadata alongside, never instead of,
 * `targetId`. */
export async function logAuthSettingsChanged(
  db: PrismaClient,
  input: {
    actorUserId: string;
    resource: AuthSettingsResource;
    action: string;
    targetId?: string;
    targetLabel?: string;
    /** The session and the request address of the actor, for the "Made by", "Signed in with" and "IP address" rows of the alert. */
    context?: ActorContext;
  },
): Promise<void> {
  // The time of the change is taken here, before the lookups below, so a slow read does not move it later.
  const at = new Date();
  emitAuditEvent("auth.settings.changed", {
    actor_fingerprint: fingerprint(input.actorUserId),
    resource: input.resource,
    action: input.action,
    target_id: input.targetId ?? null,
  });
  const actorLabel = await resolveAccountLabel(db, input.actorUserId, undefined, "An admin");
  const actorFacts = await resolveActorFacts(db, input.actorUserId, input.context);
  const verb = AUTH_SETTINGS_ACTION_VERB.get(input.action) ?? "changed";
  const targetSuffix = input.targetLabel ? ` "${input.targetLabel}"` : "";
  void dispatchSecurityNotification(db, "auth.settings.changed", {
    title: "Login or security settings changed",
    body: `${actorLabel} ${verb} ${AUTH_SETTINGS_RESOURCE_PHRASE[input.resource]}${targetSuffix}.`,
    dedupeKey: input.actorUserId,
    metadata: {
      resource: input.resource,
      action: input.action,
      target_id: input.targetId ?? null,
      target_label: input.targetLabel ?? null,
      time: alertTime(at),
      ...actorFacts,
    },
  });
}

const ELEVATED_ROLE_LABEL: Record<"admin" | "superadmin", string> = {
  admin: "administrator",
  superadmin: "superadmin",
};

/**
 * Emit `auth.role.elevated` and dispatch a real alert to the rest of the admin team whenever a
 * user is granted the "admin" or "superadmin" role - NIST SP 800-53 rev5 AC-2(1) (account managers
 * are notified on a privilege modification), applied to the one privilege change that matters most
 * for detecting an account takeover: someone gaining elevated access. Only "admin"/"superadmin" are
 * accepted here, never "operator" - those accounts are short-lived and supervised in person
 * (project_operator_no_mfa_by_design's already-established, lower-risk scope decision).
 *
 * `actorUserId` is optional: most callers are a human admin (`assertRoleGrantAllowed` already
 * requires them to be a superadmin for either accepted role, via `users-routes.ts`'s
 * `handlePostUserRole`), but a grant can also be created with no human actor at all - an OIDC or
 * Cloudflare Access group-role sync (`applyOidcGroupRoleMappings`) creates a `RoleAssignment`
 * directly from the identity provider's own group claims the moment a mapped user logs in, and
 * that path is arguably the one most likely to change access without an admin actively watching
 * (bot review finding, PR #1312) - omitting `actorUserId` there attributes the grant to the sync
 * itself instead of guessing at a human actor that doesn't exist.
 *
 * Deliberately no new `SecurityAuditLog` row (same reasoning as `logAuthSettingsChanged`, which
 * this function otherwise mirrors closely): the grant is already durable via `AdminAuditLog`
 * (`users-routes.ts`'s `role_granted`/`role_changed` write) or `OidcRoleGrant` (the IdP-sync path)
 * - this only adds the alert dispatch that was missing.
 *
 * `db` accepts the same `Db` union every read in this module does (label lookups are safe inside
 * an open transaction), but should be called with a plain `PrismaClient` AFTER the granting
 * transaction has committed wherever one is available - `dispatchSecurityNotification` itself
 * no-ops (with a log, not a throw) if given a transaction client instead, the same graceful
 * fallback `notifyOwnAuthFactorChanged` already relies on for a caller that might itself be
 * invoked from inside another caller's still-open transaction (see
 * `resolveCfAccessIdentityUncached`'s own doc comment). The caller decides WHETHER a grant counts
 * as a genuine elevation (e.g. a superadmin-to-admin type switch is a demotion, not this) - this
 * function unconditionally dispatches once called, same as every other `logXxx` in this module.
 */
export async function logRoleElevated(
  db: Db,
  input: {
    actorUserId?: string;
    targetUserId: string;
    role: "admin" | "superadmin";
    scopeType: ScopeType;
    scopeId: string | null;
    /** The session and the request address of the actor, for the "Made by", "Signed in with" and "IP address" rows of the alert. */
    context?: ActorContext;
  },
): Promise<void> {
  // The time of the grant is taken here, before the lookups below, so a slow read does not move it later.
  const at = new Date();
  const actorLabel = input.actorUserId
    ? await resolveAccountLabel(db, input.actorUserId, undefined, "An admin")
    : "Automatic single sign-on sync";
  const targetLabel = await resolveAccountLabel(db, input.targetUserId, undefined, "An account");
  // A human actor is named with the address, as for a settings change; a grant with none is the sync itself, with no sign-in and no address to give.
  const actorFacts: ActorFacts = input.actorUserId
    ? await resolveActorFacts(db, input.actorUserId, input.context)
    : { actor: "Automatic single sign-on sync" };
  // Organization-scoped grants must notify THAT organization's own admin staff, not necessarily
  // the instance default dispatchSecurityNotification would otherwise resolve - on a
  // multi-organization instance the affected organization's admins could otherwise miss this
  // alert entirely while an unrelated organization's admins receive it instead (bot review
  // finding, PR #1312). A superadmin grant has no single owning organization (instance-scoped by
  // definition), so that case keeps the instance-default fallback.
  const organizationId =
    input.scopeType === "organization" && input.scopeId
      ? input.scopeId
      : undefined;
  void dispatchSecurityNotification(db, "auth.role.elevated", {
    organizationId,
    title: "Admin role granted",
    body: `${actorLabel} granted ${targetLabel} the ${ELEVATED_ROLE_LABEL[input.role]} role.`,
    dedupeKey: input.targetUserId,
    // The grant has already committed by the time this dispatches, so the newly-elevated
    // account itself can now genuinely match resolveOrgStaff (an instance-scoped superadmin
    // grant, or an org-scoped admin grant for the same organization this notification targets) -
    // without this, the account would receive the alert meant for "the rest of the admin team"
    // about its own promotion (bot review finding, PR #1312). Safe to pass unconditionally: it
    // only narrows the org-staff candidate list if the target is actually present in it, and has
    // no effect on the team webhook (channel.ts, audience-independent).
    excludeUserId: input.targetUserId,
    metadata: {
      actor_user_id: input.actorUserId ?? null,
      target_user_id: input.targetUserId,
      role: input.role,
      scope_type: input.scopeType,
      scope_id: input.scopeId,
      time: alertTime(at),
      ...actorFacts,
    },
  });
}

/** Full English country name for a notification's human-facing title/body/metadata (e.g. "IN" ->
 * "India") - the raw ISO code stays exact/machine-queryable everywhere else (writeSecurityAuditLog's
 * own metadata below, the throttle dedupeKey, resolveIpLocation's own return value), only the text
 * a person reads gets the friendly form. Fixed "en" locale: unlike apps/admin's own
 * countryDisplayName (GeoCell.tsx), which reads the viewing admin's preferred locale, notification
 * content has no per-recipient locale to read (it's composed once, before audience resolution, and
 * may go to several recipients at once) - matches every other notification type's copy, which is
 * fixed English throughout (see registry.ts's own doc comment). Falls back to the raw code on an
 * unresolvable/malformed input, same as GeoCell.tsx's own fallback. */
function countryDisplayName(countryCode: string): string {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(countryCode.toUpperCase()) ?? countryCode;
  } catch {
    return countryCode;
  }
}

/**
 * Record and alert on a successful admin/superadmin login from a country not seen among that
 * account's recent successful logins - the decision of WHETHER a login qualifies (role gate,
 * geolocation, history comparison) lives in `new-country-login.ts`'s `checkNewCountryLogin`, the
 * only caller of this function; this is just the shared "write the audit row, dispatch the
 * alert" tail every other event type in this module also goes through. Takes no `email`: unlike
 * `logRepeatedFailedLogins`/`logMfaBreakGlass` (always reached from a flow that already has the
 * typed-in login email on hand), this function's two real callers are `finalizeLoginSession`
 * (password/passkey) AND `finalizeOidcLogin` (OIDC callback, apps/web/src/auth/oidc-routes.ts) -
 * the latter never has a plaintext email available (only OIDC claims, not persisted here), so
 * this resolves the account's own identity snapshot itself, the same way `logAuthSettingsChanged`
 * resolves its actor label. Fire-and-forget on the notify() dispatch (`void`, not `await`) for
 * the same reason as `logRepeatedFailedLogins` and `logAuthSettingsChanged`: this runs on a
 * successful login's own response path, and a configured email/webhook delivery can take up to
 * 15 seconds - a legitimate admin logging in from a new city on a business trip shouldn't have
 * their login hang on that.
 */
export async function logLoginNewCountry(
  db: Db,
  ctx: { userId: string; ip?: string; userAgent?: string; countryCode: string; city?: string },
): Promise<void> {
  const identity = await resolveUserIdentitySnapshot(db, ctx.userId);
  emitAuditEvent("auth.login.new_country", {
    email: identity?.email ?? null,
    country: ctx.countryCode,
    ip: ctx.ip ?? null,
  });
  await writeSecurityAuditLog(db, {
    event_type: "auth.login.new_country",
    user_id: ctx.userId,
    ip: ctx.ip ?? null,
    // country stays the raw ISO code here too (see countryDisplayName's own doc comment) - city,
    // unlike country, has no code-vs-name ambiguity, so it's stored as-is when the dataset
    // resolved one (ILA_FIELDS=country,city).
    metadata: { country: ctx.countryCode, ...(ctx.city ? { city: ctx.city } : {}) },
  });
  const accountLabel = identity?.display_name ?? identity?.email ?? "An admin account";
  const countryName = countryDisplayName(ctx.countryCode);
  // "Mumbai, India" when the dataset resolved a city for this specific IP, else just "India" -
  // matches apps/admin's own GeoCell.tsx convention (locationLabel there) so an admin sees the
  // same phrasing in the notification as in Logs & Audit.
  const locationLabel = ctx.city ? `${ctx.city}, ${countryName}` : countryName;
  // `device` reuses the same isomorphic parser apps/admin's Sessions list already shows this
  // exact string as ("Chrome / Windows") - see parseUserAgentSafe's own doc comment. The "safe"
  // variant specifically (not parseUserAgent): this value reaches a Slack/Discord/generic webhook
  // message a third party sees as if Admitto wrote it, and checkNewCountryLogin fires at
  // first-factor login success, before MFA - an attacker with a stolen password but no second
  // factor still controls the User-Agent header that produces it. parseUserAgent's own raw-slice
  // fallback for an unrecognized UA would otherwise let arbitrary header bytes (Slack mrkdwn
  // injection, e.g. `<!channel>`) through unescaped (bot review finding); a fixed "Unrecognized
  // device" label can't carry attacker-chosen content no matter what the header says.
  const device = parseUserAgentSafe(ctx.userAgent ?? null) ?? "Unrecognized device";
  const ip = ctx.ip ?? "Unknown";
  const time = alertTime();
  // Baked directly into `body`, not just `metadata`, so every channel carries the full detail -
  // not every channel renders metadata (webhook.ts's Slack payload is title/body text only; the
  // in-app inbox's own read path (inbox.ts) never selects metadata off the stored row at all), so
  // a reader relying on either would otherwise still see only the country name, too sparse to
  // judge whether a login was really them (bot review finding: device/IP/time were only reaching
  // the email and Discord channels, which DO render metadata - webhook.ts's buildMetadataFields
  // and buildMetadataLine in channels/email.ts). IP/time trail after the actionable facts (who,
  // where, what device - self gets the "secure your account" call to action right after those)
  // since the in-app bell dropdown clips a notification's body to 2 lines
  // (.notif-bell__row-body, staff.css) - if anything gets visually clipped there, it's the
  // lower-priority audit-trail detail, not the at-a-glance signal. metadata below still carries
  // the same fields as structured data for the channels that use it (email's "Details" box,
  // Discord's embed fields). `city: undefined` (not a placeholder string) when the dataset
  // resolved a country but no city for this specific IP - every metadata renderer in this
  // codebase already drops undefined/null/empty values, so an unresolved city is cleanly
  // omitted instead of cluttering the alert with a fake "city: Unknown" line.
  const notificationMetadata = { country: countryName, city: ctx.city, device, ip, time };
  void dispatchSecurityNotification(db, "auth.login.new_country", {
    title: "Admin login from a new country",
    body: `${accountLabel} signed in from ${locationLabel} using ${device}, not seen in this account's recent successful logins. (IP ${ip} at ${time})`,
    // Composite, not just userId: the same admin logging in from two different new countries
    // within the 15-minute throttle window is two distinct signals worth two alerts, not one
    // suppressed by the other - see checkNewCountryLogin's own doc comment.
    dedupeKey: `${ctx.userId}:${ctx.countryCode}`,
    // The account owner already gets their own personalized account.login.new_location alert
    // below - without this, an owner who is themselves an active admin/superadmin (guaranteed by
    // checkNewCountryLogin's own hasElevatedRole gate) would also appear in this org-staff
    // dispatch's candidate list and get a second email/in-app alert about the same login (bot
    // review finding, PR #1309). The rest of the admin team, and the team webhook, are unaffected.
    excludeUserId: ctx.userId,
    metadata: notificationMetadata,
  });
  // ASVS V6.3.5 self-audience counterpart to the org-staff alert above: the account OWNER, not
  // just the rest of the admin team, learns their own account signed in somewhere new (PR5c,
  // notifications-module-foundation plan's Luka A).
  void dispatchSecurityNotification(db, "account.login.new_location", {
    title: "You signed in from a new location",
    body: `Your account signed in from ${locationLabel} using ${device}. If this wasn't you, secure your account immediately. (IP ${ip} at ${time})`,
    dedupeKey: `${ctx.userId}:${ctx.countryCode}`,
    targetUserId: ctx.userId,
    metadata: notificationMetadata,
  });
}
