import type { Context } from "hono";
import { z } from "zod";
import { Prisma, type PrismaClient } from "@admitto/db";
import { canManageEvent, canManageInstance, type ActorContext } from "@admitto/auth";
import { IllegalItemTransitionError, writeActionLog, writeAdminAuditLog, type OpsAuditContext } from "@admitto/tickets";
import { emitSystemLog, recordSystemLog } from "@admitto/shared/system-log";
import { resolveClientIp } from "../rate-limit/client-ip.js";
import { parseOptionalClientTimezone } from "./timezone.js";
import {
  InstanceUrlRequiredError,
  resolveInstanceBaseUrl,
} from "../instance-base-url.js";
import { attachmentContentDisposition } from "./content-disposition.js";

/** Carries an intentional HTTP response through a database transaction, which can only abort by
 * rejecting with an Error. Route handlers unwrap it at their transaction boundary. */
export class TransactionResponseError extends Error {
  constructor(readonly response: Response) {
    super("Transaction aborted with an HTTP response");
    this.name = "TransactionResponseError";
  }
}

/** Resolve mail/preview base URL or return 422 when unset in production. */
export async function resolveMailInstanceBaseUrl(
  c: Context,
  db: PrismaClient,
  env: NodeJS.ProcessEnv = process.env,
  injectedBaseUrl?: string,
): Promise<string | Response> {
  try {
    return await resolveInstanceBaseUrl(db, env, injectedBaseUrl);
  } catch (err) {
    if (err instanceof InstanceUrlRequiredError) {
      return c.json({ error: "instance_url_required" }, 422);
    }
    throw err;
  }
}

/** Attendee counts for a set of events, keyed by event id — shared by the admin and
 * check-in events-list endpoints, which both attach `attendee_count` to their DTOs. */
export async function countAttendeesByEvent(
  db: PrismaClient,
  eventIds: string[],
): Promise<Map<string, number>> {
  const counts = await db.attendee.groupBy({
    by: ["event_id"],
    where: { event_id: { in: eventIds } },
    _count: { _all: true },
  });
  return new Map(counts.map((row) => [row.event_id, row._count._all]));
}

/** Per-value attendee counts for one event custom field, keyed by the raw `custom_data` string
 * value (e.g. "Men's M" -> 3). `custom_data` is an unindexed Json column and Prisma's `groupBy`
 * can't group on a JSON path, so this groups in raw SQL instead - `sourceField` binds as an
 * ordinary parameter to the `->>'key'` operator's value position, not as an identifier, so this
 * carries no injection risk regardless of the field's own slug validation. */
export async function countAttendeesByCustomFieldValue(
  db: PrismaClient,
  eventId: string,
  sourceField: string,
  recipient: "guest" | "companion" = "guest",
): Promise<Map<string, number>> {
  // A question about the companion is answered in the companion's own record, so its answers are counted there (one per companion).
  const rows = await db.$queryRaw<{ value: string; count: number }[]>(
    recipient === "companion"
      ? Prisma.sql`
          SELECT companion.custom_data->>${sourceField} AS value, COUNT(*)::int AS count
          FROM "AttendeeCompanion" AS companion
          JOIN "Attendee" AS attendee ON attendee.id = companion.attendee_id
          WHERE attendee.event_id = ${eventId} AND companion.custom_data->>${sourceField} IS NOT NULL
          GROUP BY value
        `
      : Prisma.sql`
          SELECT custom_data->>${sourceField} AS value, COUNT(*)::int AS count
          FROM "Attendee"
          WHERE event_id = ${eventId} AND custom_data->>${sourceField} IS NOT NULL
          GROUP BY value
        `,
  );
  return new Map(rows.map((row) => [row.value, row.count]));
}

/** Count of attendees with any (non-null) value for one event custom field - a plain COUNT, not
 * grouped like countAttendeesByCustomFieldValue above, since a `text` field's free-form values
 * don't bucket meaningfully and a full per-value GROUP BY would be wasted work just to sum it back
 * down to one number. */
export async function countAttendeesWithCustomFieldAnswered(
  db: PrismaClient,
  eventId: string,
  sourceField: string,
): Promise<number> {
  const rows = await db.$queryRaw<{ count: number }[]>(Prisma.sql`
    SELECT COUNT(*)::int AS count
    FROM "Attendee"
    WHERE event_id = ${eventId} AND custom_data->>${sourceField} IS NOT NULL
  `);
  return rows[0]?.count ?? 0;
}

/** Return 403 when the session user cannot manage the event; otherwise null. */
export async function assertEventManageAccess(
  c: Context,
  db: PrismaClient,
  eventId: string,
): Promise<Response | null> {
  const auth = c.get("auth");
  if (!(await canManageEvent(db, auth.userId, eventId))) {
    return c.json({ error: "forbidden" }, 403);
  }
  return null;
}

/** Client-supplied IANA timezone (X-Client-Timezone header), validated - null when missing or
 * not a real timezone. Best-effort audit metadata: never blocks the request either way. */
export function resolveClientTimezone(c: Context): string | null {
  return parseOptionalClientTimezone(c.req.header("x-client-timezone"));
}

/** Build ops audit context from the authenticated admin request. */
export function adminAuditFromContext(c: Context): OpsAuditContext {
  const auth = c.get("auth");
  return {
    operator: auth.userId,
    sessionId: auth.sessionId,
    ip: resolveClientIp(c),
    timezone: resolveClientTimezone(c) ?? undefined,
  };
}

/** Where an admin change was made from, for the alert about it ("Made by", "Signed in with", "IP address"): the session, how the request was let in, and its address. */
export function actorContextFromRequest(c: Context): ActorContext {
  const auth = c.get("auth");
  return { sessionId: auth.sessionId ?? null, source: auth.authSource, ip: resolveClientIp(c) };
}

/** Best-effort actor email for System-logs enrichment - the session/auth context only ever
 * carries a userId, so a raw admin action (session revoke, event archive/delete) previously
 * logged an unreadable actorUserId with no way to tell which person did it without a DB lookup.
 * Full email, not redacted - internal staff accountability, matching the per-org Audit log's
 * own already-unredacted actor identification (see `actor_email` in audit-routes.ts). Null if
 * the user row is gone (should not happen for an authenticated actor, but must not throw either
 * way). */
export async function resolveActorEmailForLog(
  db: PrismaClient | Prisma.TransactionClient,
  userId: string,
): Promise<string | null> {
  try {
    const user = await db.user.findUnique({ where: { id: userId }, select: { email: true } });
    return user?.email ?? null;
  } catch {
    return null;
  }
}

export type UserDisplayRow = { id: string; email: string; display_name: string | null };

/** Batch-resolve user ids to their current email/display_name - an id with no matching row (a
 * deleted user) is simply absent from the result; callers decide the fallback label. Shared by
 * every admin route that displays "who did this" for a batch of rows (audit log, reports),
 * so they never drift on how an actor/operator is resolved. */
export async function resolveUserDisplayMap(
  db: PrismaClient,
  userIds: string[],
): Promise<Record<string, UserDisplayRow>> {
  const ids = [...new Set(userIds)];
  const users =
    ids.length > 0
      ? await db.user.findMany({
          where: { id: { in: ids } },
          select: { id: true, email: true, display_name: true },
        })
      : [];
  const map = Object.create(null) as Record<string, UserDisplayRow>;
  for (const u of users) map[u.id] = u;
  return map;
}

/** Self-audits a CSV export action into AdminAuditLog and the System-logs Admin source - shared
 * tail of handleExportAuditLog/handleExportSecurityAuditLog (audit-routes.ts/
 * security-audit-routes.ts), which otherwise duplicated this write+emit pair verbatim aside from
 * the action type and organization scoping. */
export async function selfAuditCsvExport(
  db: PrismaClient,
  c: Context,
  params: { organizationId: string; actionType: string; rowCount: number },
): Promise<void> {
  const audit = adminAuditFromContext(c);
  const actorUserId = audit.operator ?? c.get("auth").userId;
  await writeAdminAuditLog(db, {
    organizationId: params.organizationId,
    actorUserId,
    sessionId: audit.sessionId,
    ip: audit.ip,
    timezone: audit.timezone,
    actionType: params.actionType,
    metadata: { rowCount: params.rowCount },
  });
  emitSystemLog("admin", "info", params.actionType, {
    rowCount: params.rowCount,
    actorUserId,
    actorEmail: await resolveActorEmailForLog(db, actorUserId),
    ip: audit.ip,
  });
}

/** CSV file response with a UTF-8 BOM (Excel needs it to detect encoding - actor display names
 * and JSON `details` values can carry non-ASCII text) and the standard no-cache/attachment
 * headers - shared by every admin CSV export route. */
export function csvExportResponse(csv: string, filenamePrefix: string): Response {
  const timestamp = new Date().toISOString().slice(0, 10);
  const bom = "\uFEFF";
  return new Response(bom + csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": attachmentContentDisposition(`${filenamePrefix}-${timestamp}.csv`),
      "Cache-Control": "no-store",
      "Pragma": "no-cache",
    },
  });
}

/** Require `:eventId` route param or return 400. */
export function requireEventId(c: Context): string | Response {
  const eventId = c.req.param("eventId");
  if (!eventId) return c.json({ error: "eventId required" }, 400);
  return eventId;
}

/** Return 403 when the session user is not a superadmin; otherwise null. */
export async function requireSuperadmin(c: Context, db: PrismaClient): Promise<Response | null> {
  const auth = c.get("auth");
  if (!(await canManageInstance(db, auth.userId))) {
    return c.json({ error: "forbidden" }, 403);
  }
  return null;
}

/** Require authenticated actor for audit writes; 401 when session has no user id. */
export function requireAuditActor(c: Context): (OpsAuditContext & { operator: string }) | Response {
  const audit = adminAuditFromContext(c);
  if (!audit.operator) {
    return c.json({ error: "unauthorized" }, 401);
  }
  return { ...audit, operator: audit.operator };
}

/** Parse a positive integer query param with safe fallback and optional upper bound. */
export function positiveIntQuery(
  raw: string | undefined,
  fallback: number,
  max?: number,
): number {
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < 1) return fallback;
  return max !== undefined ? Math.min(n, max) : n;
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** Reject impossible calendar dates such as 2026-02-30. Shared by every admin route that
 * accepts a `YYYY-MM-DD` query date bound (audit-routes.ts, security-audit-routes.ts). */
export function isValidCalendarDate(value: string): boolean {
  const parts = value.split("-").map(Number);
  if (parts.length !== 3) return false;
  const [year, month, day] = parts as [number, number, number];
  if (!year || !month || !day) return false;
  const parsed = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

/** Parse date-only values at UTC noon to avoid locale off-by-one in date pickers. */
export function parseEventDateInput(date: string): Date {
  return new Date(date.includes("T") ? date : `${date}T12:00:00.000Z`);
}

/** Display-only 24h "HH:MM" for Event.event_hours_start/end - shared by create and patch. */
export const eventHoursField = z
  .string()
  .trim()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Event hours: use 24h HH:MM")
  .nullish();

/**
 * Parse a query date bound. Date-only values (`YYYY-MM-DD`) use UTC day bounds:
 * start → 00:00:00.000, end → 23:59:59.999 (inclusive through the selected day).
 * Full ISO instants (with `T`) are used as-is - the UI sends local-day bounds this way.
 * Invalid calendar dates and unparseable values are ignored (returns undefined).
 */
export function parseDateBound(raw: string | undefined, bound: "start" | "end"): Date | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (DATE_ONLY.test(trimmed)) {
    if (!isValidCalendarDate(trimmed)) return undefined;
    const [year, month, day] = trimmed.split("-").map(Number) as [number, number, number];
    if (bound === "start") return new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));
    return new Date(Date.UTC(year, month - 1, day, 23, 59, 59, 999));
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return undefined;
  return parsed;
}

/**
 * Acquires a Postgres advisory lock scoped to one event, held for the rest of the current
 * transaction. Serializes permanent event deletion against writes to polymorphic event-scoped
 * rows without an Event foreign key (MailSettings and MailTemplate). Whichever transaction
 * starts first blocks the other until it commits, so a write can never recreate an orphaned
 * scoped row for an event a concurrent delete just removed. Call at the very start of both
 * transactions, before any other read.
 */
export async function lockEventForScopedWrite(
  tx: Prisma.TransactionClient,
  eventId: string,
): Promise<void> {
  // Keep the established key so rolling app instances still synchronize while a release is
  // deployed, even though the lock now protects more than MailSettings.
  const lockKey = `event-mail-settings:${eventId}`;
  await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);
}

/**
 * Records that an admin retrieved an attendee's ticket link (the copy-link action, the sent-message
 * preview), and says whether the link may go out: false, with nothing written, when the attendee is
 * erased. writeActionLog takes the attendee's row lock first, so this is the last check before the
 * response: an erasure that was still open when the link was put together is waited for here, where
 * the plain reads before it showed the attendee as they were.
 */
export function logTicketLinkRetrieved(
  c: Context,
  db: PrismaClient,
  eventId: string,
  attendeeId: string,
): Promise<boolean> {
  return db.$transaction((tx) =>
    writeActionLog(tx, {
      event_id: eventId,
      attendee_id: attendeeId,
      action_type: "ticket_link_retrieved",
      audit: adminAuditFromContext(c),
    }),
  );
}

/** Shared error shape for a failed item-state transition/revoke (operator and admin routes). */
export function itemTransitionErrorResponse(c: Context, err: unknown, logLabel: string): Response {
  if (err instanceof IllegalItemTransitionError) {
    return c.json({ error: err.message }, 409);
  }
  console.error(`${logLabel} failed:`, err);
  recordSystemLog({
    level: "error",
    source: "api",
    message: `${logLabel}_failed`,
  });
  return c.json({ error: "server error" }, 500);
}
