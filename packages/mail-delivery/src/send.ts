import { randomUUID } from "node:crypto";
import { EMAIL_DELIVERY_SUCCESS_STATUSES, type PrismaClient } from "@admitto/db";
import { decryptFromString } from "@admitto/crypto";
import {
  buildEventLocationTemplateVars,
  extractPlaceholderNames,
  extractPlaceholderNamesFromHtml,
  renderTemplateTrustedForStorage,
  resolveBrandingFromEvent,
  resolveEventImageAssetVars,
  resolveTemplateForEvent,
  resolveTemplateById,
  type BrandingUrls,
  type EventImageAssetPlaceholders,
  type ResolvedTemplate,
} from "@admitto/mail-templates";
import {
  createMailer,
  sendBatch,
  type ExportSink,
  type MailerAdapter,
  type MailMessage,
} from "@admitto/mailer";
import { resolveMailConfig } from "@admitto/mailer-config";
import { resolveGuestOrigin } from "@admitto/shared";
import { formatDate, formatEventHoursRangeText } from "@admitto/shared/region-date-format";
import { issueTicket, loadEventTicketTypes, parseTicketAddressComponents } from "@admitto/tickets";
import { resolveBaseUrl } from "./baseUrl.js";
import { claimInitialDelivery, createResendDelivery, type ClaimInitialInput } from "./claim.js";
import { materializeForTransport } from "./inline-qr.js";
import { snapshotUnusableUpdate } from "./snapshot-unusable.js";
import {
  GUEST_DOMAIN_SELECT,
  buildAttendeeMailLinks,
  type AttendeeLinkInput,
  type AttendeeMailLinks,
  type EventLinkInput,
} from "./links.js";
import { mapSendResultToDelivery, type DeliveryStatusUpdate } from "./mapSendResult.js";
import { splitDisplayName } from "./name.js";
import { sanitizeDeliveryError } from "./sanitizeError.js";
import { withDeliveryOwnership } from "./ownership.js";
import { readDeliveriesBeforeSend } from "./sendable.js";
import type { SendTicketEmailsResult } from "./types.js";

/** Options for `sendTicketEmails()` batch send. */
export interface SendTicketEmailsOptions {
  attendeeIds?: string[];
  /** MailTemplate row id; falls back to event/org ticket template when omitted. */
  templateId?: string;
  purpose?: "initial" | "resend";
  /**
   * A send that nobody asked for by hand (the registration mail drain handing a ticket over). An initial send to an
   * attendee whose ticket is out already is skipped (`already_sent`), never turned into a resend: that fallback is for an
   * explicit action of staff only.
   */
  automated?: boolean;
  /** Override delivery recipient for a single-attendee resend (does not mutate Attendee.email). */
  recipientEmail?: string;
  /** Resolved public instance URL (env BASE_URL or DB instance_url). */
  baseUrl?: string;
  /** Triggering admin's IANA timezone at send time, when known. */
  timezone?: string;
  /** Triggering admin's user id and session id at send time, when known. */
  actorUserId?: string;
  sessionId?: string;
  /**
   * When true, deliver via the provider in-process (legacy/tests).
   * Default false: claim+render only; Admitto worker drains `queued` rows.
   */
  deliverImmediately?: boolean;
}

/** Optional test hooks for `sendTicketEmails()` (e.g. export_only sink). */
export interface MailDeliveryDeps {
  exportSink?: ExportSink;
}

interface PendingSend {
  deliveryId: string;
  queuedAt: Date;
  attendeeId: string;
  to: string;
  frozenSubject: string;
  frozenHtml: string;
  links: AttendeeMailLinks;
  idempotencyKey: string;
  incrementAttempts?: boolean;
}

function deliveryUpdateFromBatchError(err: unknown): DeliveryStatusUpdate {
  const now = new Date();
  const message = err instanceof Error ? err.message : String(err);
  return {
    status: "failed",
    retryable: true,
    error: sanitizeDeliveryError(message),
    attempted_at: now,
    failed_at: now,
  };
}

function resolvePlaintextToken(
  attendee: { id: string; token_enc: string | null },
  issueResult: Awaited<ReturnType<typeof issueTicket>>,
): string | undefined {
  if (issueResult.mode === "agency") return undefined;
  if (issueResult.status === "issued") return issueResult.token;
  if (issueResult.status === "already_issued") {
    if (!attendee.token_enc) {
      throw new Error(`Attendee ${attendee.id} is issued but token_enc is missing`);
    }
    return decryptFromString(attendee.token_enc);
  }
  return undefined;
}

/** Resolves an attendee's ticket_type catalog key to its display label - fails open to the raw
 * key if the catalog lookup doesn't have it (deleted/renamed type), "General" when unset. Same
 * fallback precedent as buildWalletPassInput's ticketTypeLabel. Exported (not re-exported from
 * index.ts) so its raw-key fallback - unreachable through sendTicketEmails' normal DB-constrained
 * flow, since Attendee.ticket_type is FK-restricted to an existing TicketType.key - can still be
 * unit tested directly, same pattern as deliverPendingBatch. */
export function resolveTicketTypeLabel(
  ticketType: string | null,
  ticketTypeLabels: ReadonlyMap<string, string>,
): string {
  if (!ticketType) return "General";
  return ticketTypeLabels.get(ticketType) ?? ticketType;
}

async function materializePendingMessage(item: PendingSend, mailer: MailerAdapter): Promise<MailMessage | null> {
  const rendered = await materializeForTransport(
    { subject: item.frozenSubject, html: item.frozenHtml },
    item.links,
    mailer.capabilities,
  );
  if (!rendered) return null;
  return {
    to: item.to,
    subject: rendered.subject,
    html: rendered.html,
    ...(rendered.inlineImages ? { inlineImages: rendered.inlineImages } : {}),
    idempotencyKey: item.idempotencyKey,
  };
}

/** Attendee fields needed to process a single ticket-email send. */
interface AttendeeForSend extends AttendeeLinkInput {
  name: string;
  first_name: string | null;
  last_name: string | null;
  email: string;
  token_enc: string | null;
  ticket_type: string | null;
}

/** Event fields needed to process a single ticket-email send. */
interface EventForSend extends EventLinkInput {
  id: string;
  title: string;
  date: Date;
  timezone: string;
  event_hours_start: string | null;
  event_hours_end: string | null;
  location_details?: {
    venue_name: string | null;
    formatted_address: string | null;
    address_components?: unknown;
    latitude: number | null;
    longitude: number | null;
    map_zoom?: number | null;
    directions_text: string | null;
    accessibility_text: string | null;
    google_maps_url_override?: string | null;
    apple_maps_url_override?: string | null;
  } | null;
  organization_id: string;
}

type AttendeeSendOutcome =
  | { kind: "skip"; attendeeId: string; reason: string }
  | { kind: "pending"; pending: PendingSend };

interface ProcessAttendeeForSendInput {
  attendee: AttendeeForSend;
  event: EventForSend;
  resolvedTemplate: ResolvedTemplate;
  hasWalletCta: boolean;
  branding: BrandingUrls;
  customAssets: EventImageAssetPlaceholders;
  ticketTypeLabels: ReadonlyMap<string, string>;
  baseUrl: string;
  env: NodeJS.ProcessEnv;
  purpose: "initial" | "resend";
  /** This attendee's initial delivery had already completed when the request began. */
  completedBeforeRequest: boolean;
  options: SendTicketEmailsOptions;
  batchId: string;
  provider: string;
  prisma: PrismaClient;
}

const WALLET_CTA_PLACEHOLDERS = new Set(["apple_wallet_url", "google_wallet_url"]);

/** Whether a resolved template's subject or body references either wallet-add-link placeholder
 * - see EmailDelivery.had_wallet_cta's own doc comment (schema.prisma) for why this is checked
 * against the template's raw text rather than any per-template "purpose"/category. Same
 * whitelisted-token extraction every other placeholder consumer uses, not a bare substring
 * search, so this can't be fooled by unrelated text that merely mentions the token name. The body
 * uses extractPlaceholderNamesFromHtml, not extractPlaceholderNames, so a token sitting inside an
 * HTML/Outlook conditional comment doesn't count - a template save already rejects that
 * combination (assertRenderableCompiledHtml), but this stays correct even for a row that predates
 * that check. Subjects have no HTML markup to comment out, so extractPlaceholderNames (plain text
 * scan) is enough there. */
function templateHasWalletCta(resolvedTemplate: ResolvedTemplate): boolean {
  return (
    extractPlaceholderNames(resolvedTemplate.subjectTemplate).some((name) => WALLET_CTA_PLACEHOLDERS.has(name)) ||
    extractPlaceholderNamesFromHtml(resolvedTemplate.compiledHtmlTemplate).some((name) => WALLET_CTA_PLACEHOLDERS.has(name))
  );
}

/**
 * Process a single attendee: issue the ticket, build links/rendered content, and claim/create
 * the delivery row. Returns a skip outcome (batch continues without this attendee) or a pending
 * send to hand to `deliverPendingBatch`.
 */
async function processAttendeeForSend({
  attendee,
  event,
  resolvedTemplate,
  hasWalletCta,
  branding,
  customAssets,
  ticketTypeLabels,
  baseUrl,
  env,
  purpose,
  completedBeforeRequest,
  options,
  batchId,
  provider,
  prisma,
}: ProcessAttendeeForSendInput): Promise<AttendeeSendOutcome> {
  const issueResult = await issueTicket(attendee.id, prisma, baseUrl);

  if (issueResult.status === "not_issuable") {
    return { kind: "skip", attendeeId: attendee.id, reason: issueResult.reason };
  }

  let plaintextToken: string | undefined;
  try {
    plaintextToken = resolvePlaintextToken(attendee, issueResult);
  } catch (err) {
    return {
      kind: "skip",
      attendeeId: attendee.id,
      reason: err instanceof Error ? err.message : "token_unavailable",
    };
  }

  let links: AttendeeMailLinks;
  try {
    links = buildAttendeeMailLinks(attendee, event, baseUrl, plaintextToken);
  } catch (err) {
    return {
      kind: "skip",
      attendeeId: attendee.id,
      reason: err instanceof Error ? err.message : "link_build_failed",
    };
  }

  // Real fields once the attendee has been through import/manual add/edit post-migration;
  // un-migrated attendees (both still null) fall back to splitting the combined name.
  const { first_name, last_name } =
    attendee.first_name !== null || attendee.last_name !== null
      ? { first_name: attendee.first_name ?? "", last_name: attendee.last_name ?? "" }
      : splitDisplayName(attendee.name);
  // The map image and the branding images are fetched by the guest's mail client from the address the guest is sent to
  // (the event's own, once verified; `/m`, `/uploads` and `/assets` are served there), so the panel's address does not reach the mail.
  const guestOrigin = resolveGuestOrigin(event, baseUrl);
  const locationVars = buildEventLocationTemplateVars(
    event.id,
    event.location_details,
    guestOrigin,
    env,
  );
  const country =
    parseTicketAddressComponents(event.location_details?.address_components)?.country ?? null;
  const eventHours = formatEventHoursRangeText(
    event.event_hours_start,
    event.event_hours_end,
    country,
    event.timezone,
    event.date,
  );

  const rendered = renderTemplateTrustedForStorage(
    {
      subject: resolvedTemplate.subjectTemplate,
      compiledHtml: resolvedTemplate.compiledHtmlTemplate,
    },
    {
      first_name,
      last_name,
      full_name: attendee.name,
      email: attendee.email,
      event_name: event.title,
      event_date: formatDate(event.date, country),
      event_hours: eventHours,
      ticket_type: resolveTicketTypeLabel(attendee.ticket_type, ticketTypeLabels),
      ...locationVars,
      logo_url: branding.logo_url,
      header_image_url: branding.header_image_url,
      // apple_wallet_url/google_wallet_url are deferred (STORAGE_DEFERRED_LINK_PLACEHOLDERS),
      // same as ticket_url/qr_image_url - materialized later from `links` at actual delivery.
      download_page_url: "",
      ...customAssets.vars,
    },
    { baseUrl: guestOrigin, customAssetPlaceholders: customAssets.names },
  );

  const claimInput: ClaimInitialInput = {
    organizationId: event.organization_id,
    eventId: event.id,
    attendeeId: attendee.id,
    batchId,
    templateId: resolvedTemplate.templateId,
    templateLabel: resolvedTemplate.templateLabel,
    hasWalletCta,
    provider,
    recipientEmail:
      purpose === "resend" && options.recipientEmail ? options.recipientEmail : attendee.email,
    renderedSubject: rendered.subject,
    renderedHtml: rendered.html,
    timezone: options.timezone,
    actorUserId: options.actorUserId,
    sessionId: options.sessionId,
  };

  return claimOrResendPending(attendee.id, purpose, claimInput, links, prisma, completedBeforeRequest);
}

/**
 * The attendees (of `attendeeIds`, or of the whole event when omitted) whose initial delivery
 * is in a success status at the moment this runs. `sendTicketEmails` reads it once, before it
 * awaits anything else, so "completed before this request began" is a snapshot of the request's
 * start. Asked again per attendee while the batch is worked through, a delivery that another
 * request completes in the meantime (a second send finishing, the worker draining a queued row)
 * would look like an earlier send being repeated on purpose and go out a second time as a
 * resend, instead of being skipped as the concurrent duplicate it is.
 */
async function loadAttendeesWithCompletedInitial(
  prisma: PrismaClient,
  eventId: string,
  attendeeIds: string[] | undefined,
): Promise<ReadonlySet<string>> {
  const rows = await prisma.emailDelivery.findMany({
    where: {
      event_id: eventId,
      purpose: "initial",
      status: { in: [...EMAIL_DELIVERY_SUCCESS_STATUSES] },
      ...(attendeeIds ? { attendee_id: { in: attendeeIds } } : {}),
    },
    select: { attendee_id: true },
  });
  return new Set(rows.map((row) => row.attendee_id));
}

/**
 * purpose:"resend" always creates a new resend row. purpose:"initial" claims the atomic
 * (attendee, event) slot - except for an attendee whose initial delivery had already completed
 * before the request began (`completedBeforeRequest`): an explicit send action (checkbox
 * selection) against them is an implicit resend, not a silent no-op. A true in-flight duplicate,
 * or one that another request completed after this one began, is still skipped by the claim.
 */
async function claimOrResendPending(
  attendeeId: string,
  purpose: "initial" | "resend",
  claimInput: ClaimInitialInput,
  links: AttendeeMailLinks,
  prisma: PrismaClient,
  completedBeforeRequest: boolean,
): Promise<AttendeeSendOutcome> {
  if (purpose !== "initial" || completedBeforeRequest) {
    const pending = await createResendPending(attendeeId, claimInput, links, prisma);
    return pending ? { kind: "pending", pending } : { kind: "skip", attendeeId, reason: "erased" };
  }

  const claim = await claimInitialDelivery(claimInput, prisma);
  if (claim.action === "skip") {
    return { kind: "skip", attendeeId, reason: claim.reason };
  }
  return {
    kind: "pending",
    pending: {
      deliveryId: claim.deliveryId,
      queuedAt: claim.queuedAt,
      attendeeId,
      to: claim.message.to,
      frozenSubject: claim.message.subject,
      frozenHtml: claim.message.html,
      links,
      idempotencyKey: `${attendeeId}:initial`,
      incrementAttempts: claim.action === "retry_existing",
    },
  };
}

async function createResendPending(
  attendeeId: string,
  claimInput: ClaimInitialInput,
  links: AttendeeMailLinks,
  prisma: PrismaClient,
): Promise<PendingSend | null> {
  const created = await createResendDelivery(claimInput, prisma);
  // Null: the attendee was erased after this send began.
  if (!created) return null;
  return {
    deliveryId: created.deliveryId,
    queuedAt: created.queuedAt,
    attendeeId,
    to: created.message.to,
    frozenSubject: created.message.subject,
    frozenHtml: created.message.html,
    links,
    idempotencyKey: `${attendeeId}:resend:${created.deliveryId}`,
  };
}

/**
 * True when `err` is a mail destination SSRF/DNS failure that API routes map to 422.
 * Duck-types on name/code so Vitest dual-package class identity does not drop the rethrow.
 */
function isMailDestinationFailure(err: unknown): boolean {
  if (!(err instanceof Error) || err.name !== "MailDestinationError" || !("code" in err)) {
    return false;
  }
  const code = err.code;
  return typeof code === "string" && code.startsWith("mail_destination_");
}

/**
 * Send the batched messages via the mailer and persist per-attendee delivery outcomes.
 * Returns the number of messages accepted by the provider (0 when the whole batch send throws).
 * Exported for unit tests of destination-error rethrow behaviour.
 */
async function sendOwnedPending(
  item: PendingSend, message: MailMessage, prisma: PrismaClient, mailer: MailerAdapter, assertOwned: () => Promise<void>,
) {
  const fresh = (await readDeliveriesBeforeSend(prisma, [item])).get(item.deliveryId);
  if (fresh?.status !== "queued" || !fresh.recipient_email || !fresh.snapshotReady ||
    fresh.queued_at.getTime() !== item.queuedAt.getTime()) return undefined;
  const where = { id: item.deliveryId, queued_at: item.queuedAt, attempts: fresh.attempts, recipient_email: { not: null }, rendered_subject: { not: null }, rendered_html: { not: null } };
  try {
    await assertOwned();
    const sent = await mailer.send(message);
    await assertOwned();
    await prisma.emailDelivery.updateMany({
      where, data: { ...mapSendResultToDelivery(sent), provider: sent.provider,
        ...(item.incrementAttempts ? { attempts: { increment: 1 } } : {}) },
    });
    return sent;
  } catch (err) {
    await assertOwned();
    await prisma.emailDelivery.updateMany({
      where: { ...where, status: { not: "cancelled" } },
      data: { ...deliveryUpdateFromBatchError(err),
        ...(item.incrementAttempts ? { attempts: { increment: 1 } } : {}) },
    });
    if (isMailDestinationFailure(err)) throw err;
    return undefined;
  }
}

async function failQueuedPending(item: PendingSend, prisma: PrismaClient, err: unknown, owned: () => Promise<void>) {
  await failQueuedPendingWith(item, prisma, deliveryUpdateFromBatchError(err), owned);
}

async function failQueuedPendingWith(item: PendingSend, prisma: PrismaClient, update: DeliveryStatusUpdate, owned: () => Promise<void>) {
  const fresh = (await readDeliveriesBeforeSend(prisma, [item])).get(item.deliveryId);
  if (fresh?.status !== "queued" || !fresh.recipient_email || !fresh.snapshotReady || fresh.queued_at.getTime() !== item.queuedAt.getTime()) return;
  await owned();
  await prisma.emailDelivery.updateMany({
    where: { id: item.deliveryId, status: "queued", queued_at: item.queuedAt, attempts: fresh.attempts, recipient_email: { not: null }, rendered_subject: { not: null }, rendered_html: { not: null } },
    data: { ...update, ...(item.incrementAttempts ? { attempts: { increment: 1 } } : {}) },
  });
}

export async function deliverPendingBatch(mailer: MailerAdapter, pending: PendingSend[], prisma: PrismaClient): Promise<number> {
  // A stored message the renderer now refuses fails on its own, for good; it must not stop the
  // others in the batch.
  const messages: MailMessage[] = [];
  const sendable: PendingSend[] = [];
  for (const item of pending) {
    const message = await materializePendingMessage(item, mailer); // NOSONAR - one message after the other: each may draw its picture
    if (message) {
      messages.push(message);
      sendable.push(item);
    } else {
      await withDeliveryOwnership(item.deliveryId, (owned) => failQueuedPendingWith(item, prisma, snapshotUnusableUpdate(), owned)); // NOSONAR - failed rows are handled sequentially
    }
  }
  if (messages.length === 0) return 0;
  const byMessage = new Map(messages.map((message, index) => [message, sendable.at(index)!]));
  const ownedMailer: MailerAdapter = {
    ...mailer,
    send: async (message) => {
      const item = byMessage.get(message);
      if (!item) throw new Error("Missing pending delivery identity");
      const result = await withDeliveryOwnership(item.deliveryId, (owned) => sendOwnedPending(item, message, prisma, mailer, owned));
      // A skipped contender is not a provider failure and never updates the delivery.
      return result ?? { status: "rejected", provider: mailer.provider };
    },
  };
  try {
    return (await sendBatch(ownedMailer, messages)).sent;
  } catch (err) {
    for (const item of sendable) {
      await withDeliveryOwnership(item.deliveryId, (owned) => failQueuedPending(item, prisma, err, owned)); // NOSONAR - failed rows are handled sequentially
    }
    if (isMailDestinationFailure(err)) throw err;
    return 0;
  }
}

/**
 * Issue / claim ticket emails for an event (initial or resend).
 * By default only enqueues `EmailDelivery` rows (`queued`); the Admitto worker drains them.
 * Skips individual attendees on not_issuable, token/link build errors, or an in-flight duplicate
 * — does not abort the batch. purpose:"initial" against an attendee who already had a successful
 * ticket when the request began falls back to a resend rather than skipping, since that only
 * happens on an explicit send action (e.g. checkbox selection), not an automated send (`automated`
 * skips such an attendee instead). A ticket
 * that another request completes after this one began is a concurrent duplicate and is skipped.
 */
export async function sendTicketEmails(
  eventId: string,
  options: SendTicketEmailsOptions,
  prisma: PrismaClient,
  env: NodeJS.ProcessEnv = process.env,
  deps: MailDeliveryDeps = {},
): Promise<SendTicketEmailsResult> {
  const purpose = options.purpose ?? "initial";
  const baseUrl = options.baseUrl ?? resolveBaseUrl(env);
  const batchId = randomUUID();
  const deliverImmediately = options.deliverImmediately === true;

  if (options.recipientEmail && options.attendeeIds?.length !== 1) {
    throw new Error("recipientEmail requires exactly one attendeeId");
  }

  // The first await on purpose (see loadAttendeesWithCompletedInitial); only an explicit initial send needs it.
  const completedBeforeRequest =
    purpose === "initial" && options.automated !== true
      ? await loadAttendeesWithCompletedInitial(prisma, eventId, options.attendeeIds)
      : new Set<string>();

  const event = await prisma.event.findUniqueOrThrow({
    where: { id: eventId },
    include: { organization: true, location_details: true, registration_settings: { select: GUEST_DOMAIN_SELECT } },
  });

  const mailConfig = await resolveMailConfig(eventId, prisma, env);
  let resolvedTemplate;
  if (options.templateId) {
    resolvedTemplate = await resolveTemplateById(options.templateId, eventId, prisma);
  } else {
    resolvedTemplate = await resolveTemplateForEvent(event, prisma);
  }
  const hasWalletCta = templateHasWalletCta(resolvedTemplate);
  const branding = resolveBrandingFromEvent(event);
  const customAssets = await resolveEventImageAssetVars(eventId, prisma);
  const ticketTypeLabels = new Map(
    (await loadEventTicketTypes(prisma, eventId)).map((t) => [t.key, t.label]),
  );

  const attendees = await prisma.attendee.findMany({
    where: {
      event_id: eventId,
      ...(options.attendeeIds ? { id: { in: options.attendeeIds } } : {}),
    },
  });

  // Provider is needed for claim `provider` snapshot even when we only enqueue.
  const mailer = await createMailer(mailConfig, { exportSink: deps.exportSink });
  const pending: PendingSend[] = [];
  const skipped: SendTicketEmailsResult["skipped"] = [];
  let sentCount = 0;

  try {
    for (const attendee of attendees) {
      const outcome = await processAttendeeForSend({ // NOSONAR - attendees are processed one at a time on purpose, in order
        attendee,
        event,
        resolvedTemplate,
        hasWalletCta,
        branding,
        customAssets,
        ticketTypeLabels,
        baseUrl,
        env,
        purpose,
        completedBeforeRequest: completedBeforeRequest.has(attendee.id),
        options,
        batchId,
        provider: mailer.provider,
        prisma,
      });
      if (outcome.kind === "skip") {
        skipped.push({ attendeeId: outcome.attendeeId, reason: outcome.reason });
      } else {
        pending.push(outcome.pending);
      }
    }

    if (deliverImmediately && pending.length > 0) {
      sentCount = await deliverPendingBatch(mailer, pending, prisma);
    }
  } finally {
    await mailer.close();
  }

  const queuedCount = deliverImmediately ? sentCount : pending.length;

  return {
    batchId,
    queued: queuedCount,
    sent: sentCount,
    skipped,
    deliveries: pending.map((item) => ({
      attendeeId: item.attendeeId,
      deliveryId: item.deliveryId,
    })),
    resolvedTemplateId: resolvedTemplate.templateId,
  };
}
