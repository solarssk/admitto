/**
 * The notice that a pass was revoked: the mail staff can send, when they revoke a pass, to the guest it belonged to.
 *
 * It is an ordinary delivery (`EmailDelivery`, purpose `resend`, the system template `ticket-revoked`), not a registration mail,
 * because a guest who was imported or added by hand has no registration and the revoke dialog offers the notice for every attendee.
 * The ticket drain sends it, with the same last check that waits for an erasure that is still open, and the delivery log and the Mail
 * column of the attendee list show it like any other mail.
 *
 * - It names no one. The three name placeholders render empty, because anyone can type any name for an address nobody confirmed, and
 *   the template editor refuses them (`disallowedPlaceholdersForTemplate`).
 * - It carries no ticket, QR or wallet link: the pass does not work any more, and a guest who was never issued a ticket has none to give.
 * - It is queued only for an attendee who is not erased and whose pass is revoked when the delivery is created: the status is read under
 *   the attendee's row lock, so a restore that came in meanwhile is respected. A mail that already left cannot be recalled.
 * - One attendee's failure does not stop the others: it is reported as `failed`, and what was queued before it stays queued and is counted.
 *
 * Nothing in here logs: the caller counts, and no address or name leaves this module.
 */
import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@admitto/db";
import {
  REVOKED_NOTICE_TEMPLATE_NAME,
  renderTemplate,
  resolveTemplateForEvent,
  systemTemplateLabel,
  type RenderedTemplate,
  type ResolvedTemplate,
} from "@admitto/mail-templates";
import { resolveMailConfig } from "@admitto/mailer-config";
import { resolveBaseUrl } from "./baseUrl.js";
import { createResendDelivery, type ClaimInitialInput } from "./claim.js";
import { loadEventMailFacts, type EventMailFacts } from "./registration-mail-render.js";

export interface QueueRevokedPassNoticesOptions {
  /** Attendees of the event whose pass was just revoked. */
  attendeeIds: readonly string[];
  /** Resolved public instance URL (env BASE_URL or DB instance_url). */
  baseUrl?: string;
  /** Who asked, when known: the three values the delivery log shows for any send. */
  timezone?: string;
  actorUserId?: string;
  sessionId?: string;
}

/**
 * Why an attendee got no notice. `erased` also stands for an attendee who was removed from the event meanwhile: they are gone for the
 * notice as well. `failed` is an error of this attendee's own delivery. The ids that are not of this event are not reported: they are
 * not this event's to mail.
 */
export type RevokedNoticeSkip = "not_revoked" | "erased" | "failed";

export interface QueueRevokedPassNoticesResult {
  /** The attendees whose notice is queued (the worker sends it within a tick). */
  queued: string[];
  skipped: { attendeeId: string; reason: RevokedNoticeSkip }[];
}

/** Renders the notice for one address from the template as it is now. Pure: no database, no network. */
export function renderRevokedPassNotice(
  facts: EventMailFacts,
  template: ResolvedTemplate,
  email: string,
): RenderedTemplate {
  return renderTemplate(
    { subject: template.subjectTemplate, compiledHtml: template.compiledHtmlTemplate },
    { ...facts.vars, email, first_name: "", last_name: "", full_name: "", confirm_url: "" },
    { baseUrl: facts.guestOrigin, customAssetPlaceholders: facts.assetNames },
  );
}

/** What the notices of one call share: read once, not for each attendee. */
interface SharedNoticeInput {
  eventId: string;
  facts: EventMailFacts;
  template: ResolvedTemplate;
  provider: string;
  batchId: string;
  options: QueueRevokedPassNoticesOptions;
}

/** Why a delivery that was not created was not: the attendee as they are now (a removed one is gone, like an erased one). */
async function whyNotQueued(prisma: PrismaClient, attendeeId: string): Promise<RevokedNoticeSkip> {
  const now = await prisma.attendee.findUnique({ where: { id: attendeeId }, select: { erased_at: true } });
  return now === null || now.erased_at !== null ? "erased" : "not_revoked";
}

/** Queues the notice for one attendee who looked revoked and not erased when the call read them, or says why not. */
async function queueNoticeFor(
  shared: SharedNoticeInput,
  attendee: { id: string; email: string },
  prisma: PrismaClient,
): Promise<"queued" | RevokedNoticeSkip> {
  const { eventId, facts, template, options } = shared;
  const rendered = renderRevokedPassNotice(facts, template, attendee.email);
  const input: ClaimInitialInput = {
    organizationId: facts.organizationId,
    eventId,
    attendeeId: attendee.id,
    batchId: shared.batchId,
    templateId: template.templateId,
    // The built-in default has no row to take a label from: the log still names the mail, and a delivery with a label and no template
    // row is not offered a "Resend", which would send the ticket in its place.
    templateLabel: template.templateLabel ?? systemTemplateLabel(REVOKED_NOTICE_TEMPLATE_NAME),
    hasWalletCta: false,
    provider: shared.provider,
    recipientEmail: attendee.email,
    renderedSubject: rendered.subject,
    renderedHtml: rendered.html,
    timezone: options.timezone,
    actorUserId: options.actorUserId,
    sessionId: options.sessionId,
  };
  const created = await createResendDelivery(input, prisma, "revoked");
  return created ? "queued" : whyNotQueued(prisma, attendee.id);
}

/**
 * Queues the notice for each of these attendees (one delivery each, sent by the worker), in one pass that reads the event, its
 * contact and the template once. Throws, before any delivery is queued, when the event's mail is not set up or the template cannot be
 * rendered; the caller says so to the staff member. After that nothing throws for one attendee: it is `failed` in the result, the others
 * go on, and a delivery that is queued stays queued.
 */
export async function queueRevokedPassNotices(
  eventId: string,
  options: QueueRevokedPassNoticesOptions,
  prisma: PrismaClient,
  env: NodeJS.ProcessEnv = process.env,
): Promise<QueueRevokedPassNoticesResult> {
  const result: QueueRevokedPassNoticesResult = { queued: [], skipped: [] };
  if (options.attendeeIds.length === 0) return result;

  const attendees = await prisma.attendee.findMany({
    where: { event_id: eventId, id: { in: [...options.attendeeIds] } },
    select: { id: true, email: true, status: true, erased_at: true },
    orderBy: { id: "asc" },
  });
  const facts = await loadEventMailFacts(prisma, eventId, options.baseUrl ?? resolveBaseUrl(env), env);
  const template = await resolveTemplateForEvent(
    { id: eventId, organization_id: facts.organizationId },
    prisma,
    REVOKED_NOTICE_TEMPLATE_NAME,
  );
  // A template that cannot be rendered fails here, before anything is queued, and not once for each attendee.
  renderRevokedPassNotice(facts, template, "guest@example.com");
  const { provider } = await resolveMailConfig(eventId, prisma, env);
  const shared: SharedNoticeInput = { eventId, facts, template, provider, batchId: randomUUID(), options };

  for (const attendee of attendees) {
    let outcome: "queued" | RevokedNoticeSkip;
    if (attendee.erased_at !== null) outcome = "erased";
    else if (attendee.status !== "revoked") outcome = "not_revoked";
    else {
      try {
        outcome = await queueNoticeFor(shared, attendee, prisma); // NOSONAR - attendees are queued one at a time on purpose, in order
      } catch {
        outcome = "failed";
      }
    }
    if (outcome === "queued") result.queued.push(attendee.id);
    else result.skipped.push({ attendeeId: attendee.id, reason: outcome });
  }
  return result;
}
