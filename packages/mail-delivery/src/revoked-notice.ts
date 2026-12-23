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
 * - It is queued only for an attendee who is not erased and whose pass is revoked now, read again here, so a restore that came in
 *   between is respected. A mail that already left cannot be recalled.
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
import { createResendDelivery } from "./claim.js";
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

/** Why an attendee got no notice. The ids that are not of this event are not reported: they are not this event's to mail. */
export type RevokedNoticeSkip = "not_revoked" | "erased";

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

/**
 * Queues the notice for each of these attendees (one delivery each, sent by the worker), in one pass that reads the event, its
 * contact and the template once. Throws when the event's mail is not set up or the template cannot be rendered, before any
 * delivery is queued; the caller says so to the staff member. A delivery that is queued stays queued.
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
  const { provider } = await resolveMailConfig(eventId, prisma, env);
  const batchId = randomUUID();

  for (const attendee of attendees) {
    if (attendee.erased_at !== null) {
      result.skipped.push({ attendeeId: attendee.id, reason: "erased" });
      continue;
    }
    if (attendee.status !== "revoked") {
      result.skipped.push({ attendeeId: attendee.id, reason: "not_revoked" });
      continue;
    }
    const rendered = renderRevokedPassNotice(facts, template, attendee.email);
    // The built-in default has no row to take a label from: the log still names the mail, and a delivery with a label and no template
    // row is not offered a "Resend", which would send the ticket in its place.
    const created = await createResendDelivery( // NOSONAR - attendees are queued one at a time on purpose, in order
      {
        organizationId: facts.organizationId,
        eventId,
        attendeeId: attendee.id,
        batchId,
        templateId: template.templateId,
        templateLabel: template.templateLabel ?? systemTemplateLabel(REVOKED_NOTICE_TEMPLATE_NAME),
        hasWalletCta: false,
        provider,
        recipientEmail: attendee.email,
        renderedSubject: rendered.subject,
        renderedHtml: rendered.html,
        timezone: options.timezone,
        actorUserId: options.actorUserId,
        sessionId: options.sessionId,
      },
      prisma,
    );
    // Null: the attendee was erased after the read above, and nothing was created.
    if (created) result.queued.push(attendee.id);
    else result.skipped.push({ attendeeId: attendee.id, reason: "erased" });
  }
  return result;
}
