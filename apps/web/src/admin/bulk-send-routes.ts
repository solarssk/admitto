import type { Context } from "hono";
import type { Prisma, PrismaClient } from "@admitto/db";
import { z } from "zod";
import { EMAIL_DELIVERY_SUCCESS_STATUSES } from "@admitto/db";
import { enabledWalletPlatforms } from "@admitto/shared";
import {
  cancelBulkSendBatch,
  sendTicketEmails,
  type MailDeliveryDeps,
  type SendTicketEmailsResult,
} from "@admitto/mail-delivery";
import { isSystemTemplateName, resolveTemplateById, TemplateNotFoundError } from "@admitto/mail-templates";
import { mailTransportSetupErrorResponse } from "./mail-settings-shared.js";
import {
  assertTicketTypeInCatalog,
  loadEventTicketTypes,
  UnknownTicketTypeError,
  writeBulkActionLog,
} from "@admitto/tickets";
import { adminAuditFromContext, assertEventManageAccess, requireEventId, resolveClientTimezone, resolveMailInstanceBaseUrl } from "./admin-helpers.js";
import { buildWalletLifecycleFilter } from "./wallet-lifecycle-filter.js";

export const BULK_SEND_LIMIT = 500;

const RSVP_STATUSES = ["none", "confirmed", "declined", "tentative", "cancelled"] as const;
const WALLET_LIFECYCLE_STATUSES = ["active", "removed", "never_installed"] as const;

const bulkSendFilterSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("all") }).strict(),
  z.object({ type: z.literal("ticket_type"), value: z.string().trim().min(1).max(100) }).strict(),
  z.object({ type: z.literal("rsvp_status"), value: z.enum(RSVP_STATUSES) }).strict(),
  z.object({ type: z.literal("no_delivery") }).strict(),
  z.object({ type: z.literal("wallet_status"), value: z.enum(WALLET_LIFECYCLE_STATUSES) }).strict(),
  z
    .object({
      type: z.literal("attendee_ids"),
      ids: z.array(z.string().trim().min(1)).min(1).max(BULK_SEND_LIMIT),
    })
    .strict(),
]);

const bulkSendBodySchema = z
  .object({
    // Omitted -> the built-in default ("ticket") template, same fallback sendTicketEmails
    // already gives the simpler bulk-resend endpoint when it doesn't pass a templateId at all.
    templateId: z.string().trim().min(1).optional(),
    filter: bulkSendFilterSchema,
    dryRun: z.boolean().optional(),
  })
  .strict();

export type BulkSendFilter = z.infer<typeof bulkSendFilterSchema>;

/** How to interpret `no_delivery` when selecting attendees. */
export type BulkSendNoDeliveryScope =
  | { mode: "initial_ticket" }
  | { mode: "template"; templateId: string };

const ACTIVE_DELIVERY_STATUSES = [...EMAIL_DELIVERY_SUCCESS_STATUSES, "queued"];

function noDeliveryDeliveryWhere(
  scope: BulkSendNoDeliveryScope,
): Prisma.EmailDeliveryWhereInput {
  const statusClause: Prisma.EmailDeliveryWhereInput = {
    status: { in: ACTIVE_DELIVERY_STATUSES },
  };

  if (scope.mode === "initial_ticket") {
    return { AND: [statusClause, { purpose: "initial" }] };
  }
  return { AND: [statusClause, { template_id: scope.templateId }] };
}

async function getBulkSendTemplateName(
  db: PrismaClient,
  templateId: string,
): Promise<string | undefined> {
  const row = await db.mailTemplate.findUnique({
    where: { id: templateId },
    select: { name: true },
  });
  return row?.name;
}

export async function resolveBulkSendNoDeliveryScope(
  db: PrismaClient,
  templateId: string,
): Promise<BulkSendNoDeliveryScope> {
  const name = await getBulkSendTemplateName(db, templateId);
  if (name === "ticket") {
    return { mode: "initial_ticket" };
  }
  return { mode: "template", templateId };
}

export type BulkSendDryRunDto = { recipientCount: number };

export type BulkSendQueuedDto = {
  batchId: string | null;
  queued: number;
  skipped: number;
  failed: number;
};

export type BulkSendStatusDto = {
  batchId: string;
  total: number;
  queued: number;
  sent: number;
  failed: number;
  cancelled: number;
};

export type BulkSendCancelDto = {
  batchId: string;
  cancelled: number;
};

/** Resolve event/org ticket MailTemplate id when persisted; undefined for built-in fallback. */
export async function resolveDefaultTicketTemplateId(
  db: PrismaClient,
  eventId: string,
): Promise<string | undefined> {
  const event = await db.event.findUniqueOrThrow({
    where: { id: eventId },
    select: { organization_id: true },
  });

  const eventRow = await db.mailTemplate.findUnique({
    where: {
      scope_type_scope_id_name: { scope_type: "event", scope_id: eventId, name: "ticket" },
    },
    select: { id: true },
  });
  if (eventRow) return eventRow.id;

  const orgRow = await db.mailTemplate.findUnique({
    where: {
      scope_type_scope_id_name: {
        scope_type: "organization",
        scope_id: event.organization_id,
        name: "ticket",
      },
    },
    select: { id: true },
  });
  return orgRow?.id;
}

export async function resolveBulkSendAttendeeIds(
  db: PrismaClient,
  eventId: string,
  filter: BulkSendFilter,
  noDeliveryScope?: BulkSendNoDeliveryScope,
): Promise<{ ids: string[]; overLimit: boolean }> {
  // Audiences leave erased attendees out: nothing can be sent to them, and an erased person
  // with no delivery would otherwise match "not yet emailed" and be skipped on every pass. An
  // explicit selection keeps its ids, so a stale one is reported as skipped.
  const baseWhere: Prisma.AttendeeWhereInput =
    filter.type === "attendee_ids" ? { event_id: eventId } : { event_id: eventId, erased_at: null };

  let where: Prisma.AttendeeWhereInput = baseWhere;

  switch (filter.type) {
    case "all":
      break;
    case "ticket_type":
      where = { ...baseWhere, ticket_type: filter.value };
      break;
    case "rsvp_status":
      where = { ...baseWhere, rsvp_status: filter.value };
      break;
    case "no_delivery":
      where = {
        ...baseWhere,
        email_deliveries: {
          none: noDeliveryDeliveryWhere(
            noDeliveryScope ?? { mode: "initial_ticket" },
          ),
        },
      };
      break;
    case "wallet_status": {
      const event = await db.event.findUniqueOrThrow({
        where: { id: eventId },
        select: {
          wallet_enabled: true,
          wallet_apple_enabled: true,
          wallet_google_enabled: true,
          wallet_samsung_enabled: true,
        },
      });
      where = {
        ...baseWhere,
        ...buildWalletLifecycleFilter(filter.value, enabledWalletPlatforms(event)),
      };
      break;
    }
    case "attendee_ids":
      where = { ...baseWhere, id: { in: filter.ids } };
      break;
  }

  const rows = await db.attendee.findMany({
    where,
    select: { id: true },
    take: BULK_SEND_LIMIT + 1,
  });

  if (rows.length > BULK_SEND_LIMIT) {
    return { ids: [], overLimit: true };
  }

  return { ids: rows.map((r) => r.id), overLimit: false };
}

/** Initial claim is only for ticket template unsent sends; custom templates use resend. */
export async function resolveBulkSendPurpose(
  db: PrismaClient,
  filter: BulkSendFilter,
  templateId: string,
): Promise<"initial" | "resend"> {
  if (filter.type !== "no_delivery") {
    return "resend";
  }

  const name = await getBulkSendTemplateName(db, templateId);

  return name === "ticket" ? "initial" : "resend";
}

/** The template of a send must be one of this event's, and not a system mail. 404 `template_not_found`, 422 `system_template_not_sendable`,
 * or null when it can be sent. A client value, so the picker hiding a row is not a guard. Shared by the bulk send and the single resend. */
export async function assertTemplateForEvent(
  db: PrismaClient,
  eventId: string,
  templateId: string,
): Promise<Response | null> {
  try {
    await resolveTemplateById(templateId, eventId, db);
    // A registration-* system mail answers one guest's registration; it is never a mass mailing.
    // The templateId is a client value, so the picker hiding the row is not a guard.
    const name = await getBulkSendTemplateName(db, templateId);
    if (name !== undefined && isSystemTemplateName(name)) {
      return new Response(JSON.stringify({ error: "system_template_not_sendable" }), {
        status: 422,
        headers: { "Content-Type": "application/json" },
      });
    }
    return null;
  } catch (err) {
    if (err instanceof TemplateNotFoundError) {
      return new Response(JSON.stringify({ error: "template_not_found" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    }
    throw err;
  }
}

async function assertTicketTypeFilterValid(
  c: Context,
  db: PrismaClient,
  eventId: string,
  filter: BulkSendFilter,
): Promise<Response | null> {
  if (filter.type !== "ticket_type") return null;

  try {
    assertTicketTypeInCatalog(await loadEventTicketTypes(db, eventId), filter.value);
    return null;
  } catch (err) {
    if (err instanceof UnknownTicketTypeError) {
      return c.json({ error: "unknown_ticket_type" }, 400);
    }
    throw err;
  }
}

/**
 * attendee_ids shares the no_delivery branch's purpose logic (not its noDeliveryScope,
 * which attendee_ids doesn't use) - without this, every checkbox-selection send was
 * recorded as "resend" regardless of template, routing through createResendDelivery's
 * unconditional insert instead of claimInitialDelivery's atomic (attendee, event) dedup.
 * A ticket-template send to attendees who'd never received one still queued fine (no
 * existing row to collide with), but re-selecting an overlapping group, or later running
 * "Everyone undelivered" (whose own no_delivery exclusion only matches purpose:"initial"
 * rows - see noDeliveryDeliveryWhere above), would double-send instead of being skipped.
 */
async function resolveNoDeliveryScopeAndPurpose(
  db: PrismaClient,
  filter: BulkSendFilter,
  templateId: string | undefined,
): Promise<{
  purpose: "initial" | "resend";
  noDeliveryScope: BulkSendNoDeliveryScope | undefined;
}> {
  if (filter.type !== "no_delivery" && filter.type !== "attendee_ids") {
    return { purpose: "resend", noDeliveryScope: undefined };
  }

  if (!templateId) {
    // No templateId -> built-in default template, which is always the "ticket" slot.
    return {
      purpose: "initial",
      noDeliveryScope: filter.type === "no_delivery" ? { mode: "initial_ticket" } : undefined,
    };
  }

  const templateName = await getBulkSendTemplateName(db, templateId);
  const isTicket = templateName === "ticket";
  let noDeliveryScope: BulkSendNoDeliveryScope | undefined;
  if (filter.type === "no_delivery") {
    noDeliveryScope = isTicket
      ? { mode: "initial_ticket" }
      : { mode: "template", templateId };
  }

  return { purpose: isTicket ? "initial" : "resend", noDeliveryScope };
}

async function respondEmptyBulkSend(
  db: PrismaClient,
  c: Context,
  eventId: string,
  templateId: string | undefined,
  filterType: string,
): Promise<Response> {
  await auditBulkSend(db, c, eventId, {
    templateId,
    filterType,
    queued: 0,
    skipped: 0,
    failed: 0,
    batchId: null,
  });
  return c.json({
    batchId: null,
    queued: 0,
    skipped: 0,
    failed: 0,
  } satisfies BulkSendQueuedDto);
}

type SendBulkEmailsOptions = {
  c: Context;
  db: PrismaClient;
  eventId: string;
  ids: string[];
  templateId: string | undefined;
  purpose: "initial" | "resend";
  baseUrl: string;
  mailDeps: MailDeliveryDeps;
};

async function sendBulkEmailsOrError({
  c,
  db,
  eventId,
  ids,
  templateId,
  purpose,
  baseUrl,
  mailDeps,
}: SendBulkEmailsOptions): Promise<Response | SendTicketEmailsResult> {
  const audit = adminAuditFromContext(c);
  try {
    return await sendTicketEmails(
      eventId,
      {
        attendeeIds: ids,
        templateId,
        purpose,
        baseUrl,
        timezone: resolveClientTimezone(c) ?? undefined,
        actorUserId: audit.operator,
        sessionId: audit.sessionId,
      },
      db,
      process.env,
      mailDeps,
    );
  } catch (err) {
    if (err instanceof TemplateNotFoundError) {
      return c.json({ error: "template_not_found" }, 404);
    }
    const mailErr = mailTransportSetupErrorResponse(c, err);
    if (mailErr) return mailErr;
    throw err;
  }
}

/** POST /api/admin/events/:eventId/send */
export async function handleBulkSend(
  c: Context,
  db: PrismaClient,
  mailDeps: MailDeliveryDeps = {},
  injectedBaseUrl?: string,
): Promise<Response> {
  const eventIdOrRes = requireEventId(c);
  if (eventIdOrRes instanceof Response) return eventIdOrRes;
  const eventId = eventIdOrRes;

  const forbidden = await assertEventManageAccess(c, db, eventId);
  if (forbidden) return forbidden;

  let body: z.infer<typeof bulkSendBodySchema>;
  try {
    body = bulkSendBodySchema.parse(await c.req.json());
  } catch {
    return c.json({ error: "validation_failed" }, 400);
  }

  const templateError = body.templateId
    ? await assertTemplateForEvent(db, eventId, body.templateId)
    : null;
  if (templateError) return templateError;

  const ticketTypeError = await assertTicketTypeFilterValid(c, db, eventId, body.filter);
  if (ticketTypeError) return ticketTypeError;

  const { purpose, noDeliveryScope } = await resolveNoDeliveryScopeAndPurpose(
    db,
    body.filter,
    body.templateId,
  );

  const { ids, overLimit } = await resolveBulkSendAttendeeIds(
    db,
    eventId,
    body.filter,
    noDeliveryScope,
  );
  if (overLimit) {
    return c.json({ error: "too_many_attendees", limit: BULK_SEND_LIMIT }, 400);
  }

  if (body.dryRun) {
    return c.json({ recipientCount: ids.length } satisfies BulkSendDryRunDto);
  }

  if (ids.length === 0) {
    return respondEmptyBulkSend(db, c, eventId, body.templateId, body.filter.type);
  }

  const baseUrlOrRes = await resolveMailInstanceBaseUrl(c, db, process.env, injectedBaseUrl);
  if (baseUrlOrRes instanceof Response) return baseUrlOrRes;

  const sendResultOrRes = await sendBulkEmailsOrError({
    c,
    db,
    eventId,
    ids,
    templateId: body.templateId,
    purpose,
    baseUrl: baseUrlOrRes,
    mailDeps,
  });
  if (sendResultOrRes instanceof Response) return sendResultOrRes;
  const sendResult = sendResultOrRes;

  const skipped = sendResult.skipped.length;
  const queued = sendResult.queued;
  const failed = 0;

  await auditBulkSend(db, c, eventId, {
    // The actually-resolved template (event override -> org override -> builtin default), not
    // just what the caller passed - omitting templateId doesn't necessarily mean the builtin
    // default was used, and EmailDelivery.template_id already records the resolved value per row.
    templateId: sendResult.resolvedTemplateId,
    filterType: body.filter.type,
    queued,
    skipped,
    failed,
    batchId: sendResult.batchId,
  });

  return c.json({
    batchId: sendResult.batchId,
    queued,
    skipped,
    failed,
  } satisfies BulkSendQueuedDto);
}

/** GET /api/admin/events/:eventId/send/status/:batchId */
export async function handleBulkSendStatus(c: Context, db: PrismaClient): Promise<Response> {
  const eventIdOrRes = requireEventId(c);
  if (eventIdOrRes instanceof Response) return eventIdOrRes;
  const eventId = eventIdOrRes;

  const forbidden = await assertEventManageAccess(c, db, eventId);
  if (forbidden) return forbidden;

  const batchId = c.req.param("batchId")?.trim();
  if (!batchId) return c.json({ error: "batchId required" }, 400);

  const rows = await db.emailDelivery.findMany({
    where: { event_id: eventId, batch_id: batchId },
    select: { status: true },
  });

  if (rows.length === 0) {
    return c.json({ error: "not_found" }, 404);
  }

  let queued = 0;
  let sent = 0;
  let failed = 0;
  let cancelled = 0;

  for (const row of rows) {
    if (row.status === "queued") queued += 1;
    else if (EMAIL_DELIVERY_SUCCESS_STATUSES.includes(row.status as (typeof EMAIL_DELIVERY_SUCCESS_STATUSES)[number])) {
      sent += 1;
    } else if (row.status === "failed" || row.status === "bounced" || row.status === "rejected") {
      failed += 1;
    } else if (row.status === "cancelled") {
      cancelled += 1;
    }
  }

  return c.json({
    batchId,
    total: rows.length,
    queued,
    sent,
    failed,
    cancelled,
  } satisfies BulkSendStatusDto);
}

/** POST /api/admin/events/:eventId/send/:batchId/cancel
 *
 * Stops a still-draining bulk-send batch. Guarded so cancelling twice, or cancelling after the
 * batch already finished, is a harmless no-op (cancelled: 0) rather than an error - the operator
 * doesn't need to know the exact moment the last row left "queued" for this to be safe to click. */
export async function handleBulkSendCancel(c: Context, db: PrismaClient): Promise<Response> {
  const eventIdOrRes = requireEventId(c);
  if (eventIdOrRes instanceof Response) return eventIdOrRes;
  const eventId = eventIdOrRes;

  const forbidden = await assertEventManageAccess(c, db, eventId);
  if (forbidden) return forbidden;

  const batchId = c.req.param("batchId")?.trim();
  if (!batchId) return c.json({ error: "batchId required" }, 400);

  const exists = await db.emailDelivery.findFirst({
    where: { event_id: eventId, batch_id: batchId },
    select: { id: true },
  });
  if (!exists) {
    return c.json({ error: "not_found" }, 404);
  }

  const { cancelled } = await cancelBulkSendBatch(db, eventId, batchId);

  try {
    await writeBulkActionLog(db, {
      event_id: eventId,
      action_type: "mail_bulk_send_cancelled",
      audit: adminAuditFromContext(c),
      metadata: { batch_id: batchId, cancelled },
    });
  } catch (err) {
    console.error("bulk send cancel audit log failed:", err);
  }

  return c.json({ batchId, cancelled } satisfies BulkSendCancelDto);
}

async function auditBulkSend(
  db: PrismaClient,
  c: Context,
  eventId: string,
  meta: {
    templateId: string | undefined;
    filterType: string;
    queued: number;
    skipped: number;
    failed: number;
    /** Null for the zero-recipient case (respondEmptyBulkSend) - no batch was ever created,
     * so there's nothing for a later mail_bulk_send_cancelled entry to join back to. */
    batchId: string | null;
  },
): Promise<void> {
  try {
    await writeBulkActionLog(db, {
      event_id: eventId,
      action_type: "mail_bulk_resend",
      audit: adminAuditFromContext(c),
      metadata: {
        // null, not omitted - explicit signal the resolved template was the built-in default
        // (packages/mail-templates/src/defaultTemplate.ts), same convention EmailDelivery.template_id
        // already uses. meta.templateId is the *resolved* template id (see handleBulkSend), not
        // simply whatever the caller passed - those differ whenever templateId was omitted and
        // the event/org override resolved instead of the true built-in default.
        template_id: meta.templateId ?? null,
        filter: meta.filterType,
        queued: meta.queued,
        skipped: meta.skipped,
        failed: meta.failed,
        // Lets an auditor join this row to a later mail_bulk_send_cancelled entry for the same
        // batch (see handleBulkSendCancel) - without it there's no way to tell which send a
        // stop applied to beyond loose timestamp/operator proximity.
        batch_id: meta.batchId,
      },
    });
  } catch (err) {
    console.error("bulk send audit log failed:", err);
  }
}
