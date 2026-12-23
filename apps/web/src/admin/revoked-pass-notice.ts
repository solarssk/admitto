import type { Context } from "hono";
import type { PrismaClient } from "@admitto/db";
import { queueRevokedPassNotices } from "@admitto/mail-delivery";
import { recordSystemLog } from "@admitto/shared/system-log";
import { resolveInstanceBaseUrl } from "../instance-base-url.js";
import { adminAuditFromContext } from "./admin-helpers.js";

/** What the staff member who ticked "Tell the guest by email" is told about one revoked pass. */
export type GuestNoticeOutcome = "queued" | "not_queued";

export interface GuestNoticeCounts {
  queued: number;
  /** Asked for and not queued: erased or restored meanwhile, a delivery that failed, or the event's mail could not be set up (below). */
  notQueued: number;
}

/** A failure is recorded as a fixed category with ids and counts only. The error is not logged: its text can carry an address or a name. */
function recordNoticeFailure(eventId: string, attendeeCount: number, actorUserId: string | undefined): void {
  recordSystemLog({
    level: "error",
    source: "admin",
    message: "revoked_pass_notice_failed",
    fields: { eventId, attendeeCount, errorKind: "unexpected", actorUserId },
  });
}

/**
 * Queues the notice that a pass was revoked for each attendee whose pass the request has just revoked, when the staff member chose to tell
 * the guest ("Tell the guest by email", off by default, D-B8). It never throws: the revoke is done and stands, and the caller says how many
 * notices were not queued. A notice that is queued is sent by the worker, so "queued" is all this can say. When one attendee's own delivery
 * fails the others are still queued and counted, and the failure is recorded.
 */
export async function queueGuestRevokedNotices(
  c: Context,
  db: PrismaClient,
  eventId: string,
  attendeeIds: readonly string[],
): Promise<GuestNoticeCounts> {
  if (attendeeIds.length === 0) return { queued: 0, notQueued: 0 };
  const audit = adminAuditFromContext(c);
  try {
    const baseUrl = await resolveInstanceBaseUrl(db, process.env);
    const result = await queueRevokedPassNotices(
      eventId,
      { attendeeIds, baseUrl, timezone: audit.timezone, actorUserId: audit.operator, sessionId: audit.sessionId },
      db,
    );
    const failed = result.skipped.filter((entry) => entry.reason === "failed").length;
    if (failed > 0) recordNoticeFailure(eventId, failed, audit.operator);
    return { queued: result.queued.length, notQueued: attendeeIds.length - result.queued.length };
  } catch {
    recordNoticeFailure(eventId, attendeeIds.length, audit.operator);
    return { queued: 0, notQueued: attendeeIds.length };
  }
}

/**
 * The outcome for the one attendee a PATCH changed, or `undefined` when there is nothing to say: the staff member did not tick the box, or
 * the request did not revoke the pass (a restore tells nobody, and a pass that was revoked already is not revoked again).
 */
export async function guestNoticeOutcome(
  c: Context,
  db: PrismaClient,
  eventId: string,
  attendeeId: string,
  statusChange: string | undefined,
  asked: boolean | undefined,
): Promise<GuestNoticeOutcome | undefined> {
  if (statusChange !== "revoked" || asked !== true) return undefined;
  const { queued } = await queueGuestRevokedNotices(c, db, eventId, [attendeeId]);
  return queued === 1 ? "queued" : "not_queued";
}

/** The answer of the PATCH: the detail, and the outcome of the notice when there is one. The key is left out otherwise, so the answer
 * stays as it was for every request that did not ask. */
export function withGuestNotice<T extends object>(dto: T, outcome: GuestNoticeOutcome | undefined): T | (T & { guest_notice: GuestNoticeOutcome }) {
  return outcome ? { ...dto, guest_notice: outcome } : dto;
}
