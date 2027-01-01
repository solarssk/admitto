import { walletFailureCode } from "@admitto/wallet";
import type { Context } from "hono";
import { Prisma } from "@admitto/db";
import type { PrismaClient } from "@admitto/db";
import { z } from "zod";
import {
  ATTENDEE_COMPANY_DEPARTMENT_MAX_LENGTH,
  EVENT_CUSTOM_FIELD_LONG_TEXT_MAX,
  WALLET_RELEVANT_ATTENDEE_FIELDS,
  eventEndsAtUtc,
  isWalletAddClosed,
  type EventEndInput,
} from "@admitto/shared";
import { emitSystemLog, recordSystemLog } from "@admitto/shared/system-log";
import {
  listDeliveries,
  resendTicketEmail,
  resolveAttendeeMailLinks,
  sendTicketEmails,
  toDeliveryDto,
  type DeliveryDto,
  type MailDeliveryDeps,
} from "@admitto/mail-delivery";
import { TemplateNotFoundError } from "@admitto/mail-templates";
import type { AttendeeStatus, WalletPassStatus } from "@admitto/db/status";
import type { WalletPassApiFields } from "@admitto/db/wallet-pass-fields";
import { decryptFromString } from "@admitto/crypto";
import {
  WalletProviderError,
  resolveConfiguredWalletProvider,
  resolveWalletProvider,
  WalletStatusCheckInconclusiveError,
  ATTENDEE_FIELD_PLACEHOLDERS,
  isWalletFieldMappingRelevant,
  type WalletPassProvider,
} from "@admitto/wallet";
import {
  eventCustomFieldOrderBy,
  loadEventCustomDataFields,
  buildCustomDataFromInput,
  validateCustomDataPatch,
  assertCustomDataMeetsRequirements,
  customDataValue,
  parseCustomData,
  loadSensitiveCustomFields,
  redactSensitiveCustomData,
  withoutBlankSensitiveEntries,
  type SensitivityField,
  writeActionLog,
  writeActionLogMany,
  writeAdminAuditLog,
  writeBulkActionLog,
  type EventItemContent,
  ATTENDEE_EXPORT_RSVP_STATUSES,
  ATTENDEE_MAIL_STATUS_FILTERS,
  ATTENDEE_SORT_COLUMNS,
  EXPORT_ROW_CAP,
  isExportInvalidated,
  safeExportJobError,
  countFilteredAttendees,
  findFilteredAttendeesForList,
  findSelectedAttendeesForExport,
  isAdmittable,
  admitAttendee,
  revokeCheckIn,
  revokeCheckInMutation,
  revokeItemState,
  revokeItemsForAttendees,
  getAttendeeCard,
  UndoNotAllowedError,
  addAttendeeNote,
  updateAttendeeNote,
  deleteAttendeeNote,
  NoteTooLongError,
  NoteNotFoundError,
  AttendeeNotFoundError,
  NoteForbiddenError,
  type OpsAuditContext,
  ADMITTABLE_STATUS_LIST,
  IllegalItemTransitionError,
  attendeeIsLive,
  lockAttendeeRow,
  isErasedPlaceholderEmail,
  lockAttendeesForUpdate,
  loadEventTicketTypes,
  parseWalletFieldMapping,
  resolveTicket,
  assertTicketTypeInCatalog,
  UnknownTicketTypeError,
  acquireEventTicketTypesLock,
  REVOCABLE_ITEM_STATES,
  filterItemsForAttendee,
  type AdmitResult,
  type AttendeeCustomFieldFilter,
  type AttendeeMailStatusFilter,
  type AttendeeSortBy,
  type AttendeeSortDir,
  type ExportAttendeeSqlRow,
  type LiveWalletStatusRefreshOutcome,
  buildAttendeesExportArtifact,
  resolveTicketPageDisplay,
  buildWalletPassInput,
  resolveWalletCustomFieldPlaceholders,
  reissueOneWalletPass,
  removeOneWalletPassFromProvider,
  type RemoveWalletPassOutcome,
  voidOneWalletPassAtProvider,
  refreshWalletPassStatusUnlessErased,
  resolveEventWalletProvider,
  issueTicket,
  createUnderAttendeeJobQueueLock,
  passIsStillToDelete,
  PASS_ROW_STILL_AT_PROVIDER,
  deletePassesUnder,
  reservedPassId,
  walletUserProvidedId,
  type RemoveAttendeesResult,
  type RemoveUntrackedWalletTarget,
} from "@admitto/tickets";
import { canManageInstance } from "@admitto/auth";
import { InstanceUrlRequiredError, resolveInstanceBaseUrl } from "../instance-base-url.js";
import {
  adminAuditFromContext,
  assertEventManageAccess,
  itemTransitionErrorResponse,
  logTicketLinkRetrieved,
  positiveIntQuery,
  requireEventId,
  resolveClientTimezone,
  resolveMailInstanceBaseUrl,
  TransactionResponseError,
} from "./admin-helpers.js";
import { loadAttendeeErasureRecordForViewer, type AttendeeErasureRecord } from "./attendee-erasure-record.js";
import { loadEventAdminJob } from "./admin-job-http.js";
import { enqueueWalletPushJob } from "./wallet-push-routes.js";
import { mailTransportSetupErrorResponse } from "./mail-settings-shared.js";
import { guestNoticeOutcome, queueGuestRevokedNotices, withGuestNotice } from "./revoked-pass-notice.js";
import {
  assertEventCapacityForIncoming,
  acquireEventCapacityLock,
  countSeatsOfAttendee,
  isCapacityReactivation,
  runEventCapacityTransaction,
} from "./event-capacity.js";
import { attachmentContentDisposition } from "./content-disposition.js";
import { randomUUID } from "node:crypto";
import { optimisticAttendeeUpdate, StaleWriteError, isStaleWrite } from "./optimistic-update.js";
import { assertTemplateForEvent, resolveBulkSendAttendeeIds, BULK_SEND_LIMIT } from "./bulk-send-routes.js";
import { publishActivityChanged } from "./checkin-sse-publish.js";

const ATTENDEE_DETAIL_SELECT = {
  id: true,
  erased_at: true,
  name: true,
  first_name: true,
  last_name: true,
  email: true,
  company: true,
  department: true,
  ticket_type: true,
  status: true,
  admitted_at: true,
  custom_data: true,
  created_at: true,
  client_timezone: true,
  updated_at: true,
  rsvp_status: true,
  rsvp_updated_at: true,
  rsvp_source: true,
  wallet_pass: {
    select: {
      status: true,
      issued_at: true,
      voided_at: true,
      apple_url: true,
      android_url: true,
      last_synced_at: true,
      last_error_code: true,
      apple_active_registrations: true,
      apple_inactive_registrations: true,
      google_active_registrations: true,
      google_inactive_registrations: true,
      samsung_active_registrations: true,
      samsung_inactive_registrations: true,
      first_downloaded_at: true,
      registration_checked_at: true,
      first_confirmed_at: true,
      user_agent: true,
      user_agent_captured_at: true,
      provider_removed_at: true,
      // Never sent to the client: only tell buildAttendeeDetailDto whether an erased attendee's
      // pass is still to be deleted at the provider (wallet_pass_delete_pending).
      provider_pass_id: true,
      user_provided_id: true,
      left_behind_pass_id: true,
    },
  },
} as const;

const RSVP_STATUSES = ATTENDEE_EXPORT_RSVP_STATUSES;
type RsvpStatus = (typeof RSVP_STATUSES)[number];
const rsvpStatusSchema = z.enum(RSVP_STATUSES);

/** An attendee's email: a valid address, in lower case like the import and the registration form store
 * it (the unique index on (event, email) tells apart only the same spelling), that is not in the
 * namespace reserved for the placeholders of erased attendees (see isErasedPlaceholderEmail). */
const attendeeEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email()
  .max(254)
  .refine((value) => !isErasedPlaceholderEmail(value), "reserved address");

/** The most one custom_data value may hold in a staff request: what the longest type takes, a long text
 * of 1000 characters at up to two UTF-16 units each. How much a given field takes is decided against
 * the event's own fields (validateCustomDataPatch and buildCustomDataFromInput in @admitto/tickets):
 * 100 characters for every type but long text. */
const CUSTOM_DATA_VALUE_REQUEST_MAX = EVENT_CUSTOM_FIELD_LONG_TEXT_MAX * 2;

const patchAttendeeFieldsSchema = z
  .object({
    first_name: z.string().trim().min(1).max(100).optional(),
    last_name: z.string().trim().min(1).max(100).optional(),
    email: attendeeEmailSchema.optional(),
    company: z.string().trim().max(ATTENDEE_COMPANY_DEPARTMENT_MAX_LENGTH).optional().nullable(),
    department: z.string().trim().max(ATTENDEE_COMPANY_DEPARTMENT_MAX_LENGTH).optional().nullable(),
    ticket_type: z.string().trim().max(100).optional().nullable(),
    custom_data_fields: z
      .record(
        z
          .string()
          .trim()
          .min(1)
          .max(60)
          .regex(/^[a-z0-9_]+$/),
        z.string().trim().max(CUSTOM_DATA_VALUE_REQUEST_MAX).nullable(),
      )
      .optional(),
    rsvp_status: rsvpStatusSchema.optional(),
    status: z.enum(["registered", "revoked"]).optional(),
  })
  .strict();

const patchAttendeeSchema = patchAttendeeFieldsSchema.extend({
  // Optional at parse time; required in handler when computePatchChanges finds a real delta (no-op exempt).
  expected_updated_at: z.string().datetime({ offset: true }).optional(),
  // "Tell the guest by email" of the Revoke pass dialog: read only when this request revokes the pass, off when left out (D-B8).
  notify_guest: z.boolean().optional(),
});

const resendBodySchema = z
  .object({
    to: z.string().trim().email().optional(),
    // Resend this specific template instead of the event's current default - used by the
    // Delivery log row's "Resend", which resends what actually bounced/failed, not whatever
    // template is active today.
    templateId: z.string().trim().min(1).optional(),
  })
  .strict();

/** Empty or whitespace-only POST body parses as `{}`; malformed JSON returns 400. */
async function parseOptionalJsonBody(c: Context): Promise<unknown> {
  try {
    const text = await c.req.text();
    if (!text.trim()) return {};
    return JSON.parse(text);
  } catch {
    return c.json({ error: "invalid json" }, 400);
  }
}

/** Hard cap on attendees in one bulk-resend to avoid request timeout. */
const BULK_RESEND_LIMIT = BULK_SEND_LIMIT;

const bulkResendBodySchema = z
  .object({
    target: z.enum(["unsent", "all"]).default("unsent"),
  })
  .strict();

export type BulkResendDto = {
  /** Batch id for GET .../send/status/:batchId polling (null when nothing queued). */
  batchId: string | null;
  /** Delivery rows left in `queued` for the worker to drain. */
  queued: number;
  skipped: number;
  /** Always 0 at enqueue time; terminal failures appear on status poll. */
  failed: number;
};

const customDataFieldValueSchema = z.string().trim().max(CUSTOM_DATA_VALUE_REQUEST_MAX).nullable();

const customDataFieldsRecordSchema = z.record(
  z
    .string()
    .trim()
    .min(1)
    .max(60)
    .regex(/^[a-z0-9_]+$/),
  customDataFieldValueSchema,
);

const createAttendeeSchema = z
  .object({
    email: attendeeEmailSchema,
    first_name: z.string().trim().min(1).max(100),
    last_name: z.string().trim().min(1).max(100),
    company: z.string().trim().max(ATTENDEE_COMPANY_DEPARTMENT_MAX_LENGTH).optional(),
    department: z.string().trim().max(ATTENDEE_COMPANY_DEPARTMENT_MAX_LENGTH).optional(),
    ticket_type: z.string().trim().max(100).optional(),
    custom_data: customDataFieldsRecordSchema.optional(),
  })
  .strict();

/** Append bulk audit row after a successful filtered or explicit-selection export (no raw
 * search term, no attendee ids — `selected_count` is how many ids the operator requested,
 * while `count` above it is how many rows actually exported). */
async function auditAttendeesExported(
  db: PrismaClient,
  c: Context,
  eventId: string,
  format: "xlsx" | "csv" | "pdf",
  count: number,
  filters:
    | { status: string; ticket_type?: string; mail_status?: string; has_query: boolean }
    | { selected_count: number },
): Promise<void> {
  await db.$transaction(async (tx) => {
    await writeBulkActionLog(tx, {
      event_id: eventId,
      action_type: "attendees_exported",
      audit: adminAuditFromContext(c),
      metadata: {
        format,
        count,
        filters:
          "selected_count" in filters
            ? { selected_count: filters.selected_count }
            : {
                status: filters.status,
                ticket_type: filters.ticket_type ?? null,
                mail_status: filters.mail_status ?? null,
                has_query: filters.has_query,
              },
      },
    });
  });
}

export type AttendeeRowDto = {
  id: string;
  /** Set once the attendee's personal data has been erased (see AttendeeDetailDto). */
  erased_at: string | null;
  name: string;
  email: string;
  company: string | null;
  department: string | null;
  ticket_type: string | null;
  status: AttendeeStatus;
  check_in_status: "admitted" | "not_admitted";
  admitted_at: string | null;
  updated_at: string;
  last_mail_status: string | null;
  /** Whether that last mail, when it failed, is still to be retried (an erasure cancels such a mail, so the
   * list can show that at once). Null when there is no mail or the column was never set. */
  last_mail_retryable: boolean | null;
  rsvp_status: RsvpStatus;
  /** Whether this attendee currently has at least one issued/returned item hand-out — lets the
   * Attendees list's bulk "Revoke items" action report how many of the selection it would
   * actually affect, not just the raw selection size. */
  has_issued_items: boolean;
  /** Same registration-status fields as WalletPassActionDto, shown compactly in the list's
   * Wallet column - null when no WalletPass row exists yet for this attendee (wallet not
   * configured for the event, or the attendee hasn't added it). */
  wallet_status: Pick<
    WalletPassActionDto,
    | "apple_active_registrations"
    | "apple_inactive_registrations"
    | "google_active_registrations"
    | "google_inactive_registrations"
    | "provider_removed_at"
  > | null;
};

export type AttendeeActionLogEntryDto = {
  id: string;
  action_type: string;
  actor_display: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
  /** Acting admin's IANA timezone at write time, when known. */
  client_timezone: string | null;
};

export type AttendeeDetailItemDto = {
  key: string;
  label: string;
  icon: string | null;
  state: string;
};

/** A note author's effective role in this event's context, resolved the same way the Users page
 * shows role badges (see resolveNoteAuthorRoles) - null when the author has no role assignment
 * left (e.g. removed from staff since writing the note). */
export type NoteAuthorRole = "superadmin" | "admin" | "operator" | null;

export type AttendeeNoteDto = {
  id: string;
  body: string;
  author_display: string;
  /** Raw author id (not PII beyond what author_display already reveals) - the frontend compares
   * this against the signed-in user's own id to show Edit/Delete on their own notes. */
  author_user_id: string;
  author_role: NoteAuthorRole;
  created_at: string;
};

/** The person a guest brings, as the staff page shows and edits them (D-E5): a third party whose data is the guest's to
 * give and the organiser's to correct, and to remove. `custom_data` holds the answers to the event's questions about a
 * companion, key to text; null when there are none. */
export type AttendeeCompanionDto = {
  slot: number;
  name: string;
  custom_data: Record<string, string> | null;
};

export type AttendeeDetailDto = {
  id: string;
  /** Set once the attendee's personal data has been erased: the name and email are placeholders and
   * the page is read-only. */
  erased_at: string | null;
  /** Who erased them and how, read from the central audit log, for the page of an erased attendee:
   * null for everyone else, and for an erasure that left no entry naming them. */
  erasure: AttendeeErasureRecord | null;
  name: string;
  first_name: string | null;
  last_name: string | null;
  email: string;
  company: string | null;
  department: string | null;
  ticket_type: string | null;
  status: AttendeeStatus;
  check_in_status: "admitted" | "not_admitted";
  admitted_at: string | null;
  created_at: string;
  /** Acting admin's IANA timezone at attendee-creation time, when known (manual add / import). */
  client_timezone: string | null;
  updated_at: string;
  rsvp_status: RsvpStatus;
  rsvp_updated_at: string | null;
  rsvp_source: string | null;
  wallet_pass: WalletPassActionDto | null;
  /** True for an erased attendee whose pass still has to be deleted at the wallet provider (the
   * provider was unreachable, or no connection was set up when the erasure ran): repeating the
   * erasure request is the retry. Also true when the row holds only the id reserved for a pass that
   * may exist at the provider (a request that could not record it). False for everyone else, and for
   * a pass that never reached the provider. */
  wallet_pass_delete_pending: boolean;
  /** Same on-demand /t/.../wallet/:platform redirect routes the ticket page's own buttons and
   * ticket emails use (create-or-reuse the pass, then 302 to the provider) - null when wallet
   * isn't configured/enabled for this event or platform, or the instance URL isn't set yet. Works
   * whether or not wallet_pass exists yet, unlike wallet_pass's own apple_url/android_url (only
   * populated after a pass has actually been created) - PO review, 2026-08-13. */
  wallet_apple_link: string | null;
  wallet_google_link: string | null;
  /** The event's current wallet_field_mapping (Event.wallet_field_mapping, parsed) - null/empty
   * means no custom PassCreator placeholder is sent at all. Lets the admin UI narrow its
   * wallet-push notice to only a changed field that actually reaches an already-issued pass
   * (isWalletFieldMappingRelevant, @admitto/wallet/passcreator-mapper). */
  wallet_field_mapping: Record<string, string> | null;
  custom_data: unknown;
  /** The companion the guest brings, or null: none, or the attendee is erased (the row stays with a placeholder, which
   * the page never shows). */
  companion: AttendeeCompanionDto | null;
  deliveries: DeliveryDto[];
  action_log: AttendeeActionLogEntryDto[];
  event_items: AttendeeDetailItemDto[];
  notes: AttendeeNoteDto[];
  notes_total: number;
  notes_page: number;
  notes_page_size: number;
  action_log_total: number;
  action_log_page: number;
  action_log_page_size: number;
  /** action_type of this attendee's oldest log entry across all pages - the detail page reads
   * "how was this attendee added" off it, which the paginated action_log window can't provide. */
  action_log_first_action_type: string | null;
  /** Cursor for the newest entry the pages were counted against; pass it back as activity_snapshot
   * when requesting pages after the first, so entries added meanwhile can't shift the page
   * boundaries. Null when the attendee has no log entries. */
  action_log_snapshot: string | null;
};

/** Read-only event-day item summary for the attendee detail page — same source data as the
 * check-in AttendeeCardDto (enabled EventItems that apply to the attendee + this attendee's
 * AttendeeItemState rows), but without getAttendeeCard's ensureAttendeeItemStates write-on-read
 * side effect: a plain detail view has no reason to create pending-state rows the operator card
 * would lazily backfill.
 * Deliberately doesn't surface each item's configured content_fields (e.g. shirt size) inline -
 * with several fields configured that reads as clutter next to the item name and duplicates the
 * Additional information card, which already lists every custom_data field on its own (PO review). */
async function loadAttendeeItemsSummary(
  db: PrismaClient,
  eventId: string,
  attendeeId: string,
): Promise<AttendeeDetailItemDto[]> {
  const enabled = await db.eventItem.findMany({
    where: { event_id: eventId, enabled: true },
    orderBy: { key: "asc" },
  });
  const items = await filterItemsForAttendee(db, attendeeId, enabled);
  if (items.length === 0) return [];

  const states = await db.attendeeItemState.findMany({
    where: { attendee_id: attendeeId, event_item_id: { in: items.map((item) => item.id) } },
  });
  const stateByItem = new Map(states.map((s) => [s.event_item_id, s.state]));

  return items.map((item) => ({
    key: item.key,
    label: item.label,
    icon: item.icon,
    state: stateByItem.get(item.id) ?? "pending",
  }));
}

/** Map admitted_at to API check-in status for list/detail DTOs. */
function checkInStatus(admittedAt: Date | null): "admitted" | "not_admitted" {
  return admittedAt ? "admitted" : "not_admitted";
}

/** Resolve company/department from custom_data with legacy column fallback (operator parity). */
function resolveCompanyDepartment(attendee: {
  custom_data: unknown;
  company: string | null;
  department: string | null;
}): { company: string | null; department: string | null } {
  const cd = parseCustomData(attendee.custom_data);
  return {
    company: cd.company ?? attendee.company,
    department: cd.department ?? attendee.department,
  };
}

/** Clone custom_data JSON for partial updates without dropping unknown keys. */
function cloneCustomData(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    return { ...(raw as Record<string, unknown>) };
  }
  return {};
}

/** Require `:id` attendee route param or return 400. */
function requireAttendeeId(c: Context): string | Response {
  const id = c.req.param("id");
  if (!id) return c.json({ error: "id required" }, 400);
  return id;
}

function requireNoteId(c: Context): string {
  // `noteId` is a required segment on both registered note-mutation routes.
  return c.req.param("noteId")!;
}

async function requireNoteBody(c: Context): Promise<string | Response> {
  const body: unknown = await c.req.json().catch(() => null);
  const noteBody = body && typeof body === "object" ? (body as Record<string, unknown>).body : undefined;
  if (typeof noteBody !== "string" || !noteBody.trim()) {
    return c.json({ error: "body required" }, 400);
  }
  return noteBody;
}

/** Load attendee scoped to event; null when missing or cross-event (caller returns 403). */
async function loadAttendeeInEvent(
  db: PrismaClient,
  eventId: string,
  attendeeId: string,
) {
  const row = await db.attendee.findUnique({
    where: { id: attendeeId },
    select: { ...ATTENDEE_DETAIL_SELECT, event_id: true },
  });
  if (row?.event_id !== eventId) return null;
  return row;
}

export type ManagedEventAttendee = {
  attendee: NonNullable<Awaited<ReturnType<typeof loadAttendeeInEvent>>>;
  attendeeId: string;
  eventId: string;
};

/** Resolve, authorize, and load an attendee scoped to the requested event. */
export async function requireManagedEventAttendee(
  c: Context,
  db: PrismaClient,
): Promise<ManagedEventAttendee | Response> {
  const eventIdOrRes = requireEventId(c);
  if (eventIdOrRes instanceof Response) return eventIdOrRes;
  const eventId = eventIdOrRes;
  const attendeeIdOrRes = requireAttendeeId(c);
  if (attendeeIdOrRes instanceof Response) return attendeeIdOrRes;
  const attendeeId = attendeeIdOrRes;

  const forbidden = await assertEventManageAccess(c, db, eventId);
  if (forbidden) return forbidden;

  const attendee = await loadAttendeeInEvent(db, eventId, attendeeId);
  if (!attendee) return c.json({ error: "forbidden" }, 403);
  // An erased attendee's page is read-only: nothing here edits, sends to, or adds to them.
  if (attendee.erased_at) return c.json({ error: "attendee_erased" }, 409);

  return { attendee, attendeeId, eventId };
}

/** Comma-separated values (a multi-select filter) validated against a fixed allowed set —
 * unknown tokens are dropped rather than rejecting the whole param, same tolerance the old
 * single-value parse gave an unrecognized value (silently falls back to "no filter" for that
 * token instead of erroring the request). */
function parseCommaSeparatedEnum<T extends string>(raw: string | undefined, allowed: readonly T[]): T[] {
  if (!raw) return [];
  const seen = new Set<T>();
  for (const token of raw.split(",")) {
    const trimmed = token.trim();
    if ((allowed as readonly string[]).includes(trimmed)) seen.add(trimmed as T);
  }
  return [...seen];
}

/** Same shape for `ticket_type`, which has no fixed enum (any event-defined ticket type key). */
function parseCommaSeparatedTicketTypes(raw: string | undefined): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  for (const token of raw.split(",")) {
    const trimmed = token.trim().slice(0, 100);
    if (trimmed) seen.add(trimmed);
  }
  return [...seen];
}

/** Reads every `cf_<source_field>` query param and matches it against the event's own custom
 * field registry - `source_field` and `type` both come from the DB, never from the query string,
 * so a filter can never be built against an unrelated custom_data key or the wrong control type
 * for that field. An unrecognized `cf_*` param (a deleted/renamed field, or a stale bookmark)
 * is silently ignored, same tolerance parseCommaSeparatedEnum already gives an unknown token.
 * `select`/`boolean` read every *repeated* `cf_<source_field>` occurrence (`getAll`, one per
 * selected value) rather than one comma-joined value like ticket_type/rsvp_status/mail_status -
 * those are fixed enum/slug values that can never contain a comma by construction, but a select
 * option is free admin-typed text (up to 60 chars, no character restriction) and can contain one;
 * a repeated query param sidesteps that ambiguity entirely instead of needing an escape scheme
 * (`URLSearchParams` percent-decodes each occurrence independently, so a comma inside one value
 * survives intact - see the admin client's own `customFieldParams` builder, which `append()`s one
 * occurrence per selected value). Values are further restricted to that field's own configured
 * options (or exactly "true"/"false") - not for SQL safety (already parameterized), but because
 * `redactAttendeeListFiltersForStorage` keeps select/boolean filter values verbatim in stored job
 * metadata on the assumption they can only ever be one of a field's fixed, non-free-text options;
 * an unvalidated value would let arbitrary text ride through that redaction. */
/** A `select` field's own configured options, or the fixed true/false pair for `boolean` -
 * whatever a submitted value is checked against in parseOneCustomFieldFilter. */
function allowedCustomFieldValues(field: { type: string; options: Prisma.JsonValue }): Set<string> {
  if (field.type === "boolean") return new Set(["true", "false"]);
  if (!Array.isArray(field.options)) return new Set();
  return new Set(field.options.filter((o): o is string => typeof o === "string"));
}

/** The types filtered by the text they contain (a contains match): every type that is free input. */
const TEXT_FILTER_FIELD_TYPES = new Set(["text", "long_text", "date", "datetime", "phone"]);

/** One field's own `cf_<source_field>` value(s), or `null` when the field has no active filter -
 * see parseCustomFieldFilters's own doc comment for the validation this applies. */
function parseOneCustomFieldFilter(
  searchParams: URLSearchParams,
  field: { source_field: string; type: string; options: Prisma.JsonValue },
): AttendeeCustomFieldFilter | null {
  const key = `cf_${field.source_field}`;
  if (TEXT_FILTER_FIELD_TYPES.has(field.type)) {
    const raw = searchParams.get(key)?.trim();
    // A phone number is stored as an optional + and its digits, so what is looked for is cut down to that too.
    const text = field.type === "phone" ? raw?.replaceAll(/[^\d+]/g, "") : raw;
    return text ? { source_field: field.source_field, type: "text", text: text.slice(0, 200) } : null;
  }
  if (field.type !== "select" && field.type !== "boolean") return null;
  const allowed = allowedCustomFieldValues(field);
  const values = [
    ...new Set(searchParams.getAll(key).map((v) => v.trim()).filter((v) => v && allowed.has(v))),
  ];
  return values.length > 0 ? { source_field: field.source_field, type: field.type, values } : null;
}

function parseCustomFieldFilters(
  c: Context,
  fields: readonly { source_field: string; type: string; options: Prisma.JsonValue }[],
): AttendeeCustomFieldFilter[] {
  const searchParams = new URL(c.req.url).searchParams;
  return fields
    .map((field) => parseOneCustomFieldFilter(searchParams, field))
    .filter((filter): filter is AttendeeCustomFieldFilter => filter !== null);
}

/** Parse and clamp list query params (`page`, `pageSize`, `q`, `status`, `ticket_type`, `mail_status`,
 * `cf_*`, `sortBy`, `sortDir`). Async since custom-field params need the event's own field registry
 * to validate `source_field`/`type` against. */
async function parseListQuery(
  c: Context,
  db: PrismaClient,
  eventId: string,
): Promise<{
  page: number;
  pageSize: number;
  q?: string;
  status: "all" | "admitted" | "not_admitted";
  ticket_type: string[];
  rsvp_status: RsvpStatus[];
  mail_status: AttendeeMailStatusFilter[];
  customFields: AttendeeCustomFieldFilter[];
  includeErased: boolean;
  sortBy: AttendeeSortBy;
  sortDir: AttendeeSortDir;
}> {
  const page = positiveIntQuery(c.req.query("page"), 1);
  const pageSize = positiveIntQuery(c.req.query("pageSize"), 25, 100);
  const qRaw = c.req.query("q")?.trim();
  const q = qRaw || undefined;
  const statusRaw = c.req.query("status") ?? "all";
  const status =
    statusRaw === "admitted" || statusRaw === "not_admitted" ? statusRaw : "all";
  const ticket_type = parseCommaSeparatedTicketTypes(c.req.query("ticket_type"));
  const rsvp_status = parseCommaSeparatedEnum(c.req.query("rsvp_status"), RSVP_STATUSES);
  const mail_status = parseCommaSeparatedEnum(c.req.query("mail_status"), ATTENDEE_MAIL_STATUS_FILTERS);
  // The attendee's own fields: a question about a companion is answered into the companion's row, which no filter reads.
  const customFieldDefs = await db.eventCustomField.findMany({
    // Not a sensitive one: a filter on its answers would tell who gave which (D-E6).
    where: { event_id: eventId, applies_to: "guest", sensitive: false },
    select: { source_field: true, type: true, options: true },
    orderBy: eventCustomFieldOrderBy(),
  });
  const customFields = parseCustomFieldFilters(c, customFieldDefs);
  const sortByRaw = c.req.query("sortBy");
  const sortBy = ATTENDEE_SORT_COLUMNS.includes(sortByRaw as AttendeeSortBy)
    ? (sortByRaw as AttendeeSortBy)
    : "name";
  const sortDirRaw = c.req.query("sortDir");
  const sortDir: AttendeeSortDir = sortDirRaw === "desc" ? "desc" : "asc";
  const includeErased = ["1", "true"].includes(c.req.query("include_erased") ?? "");
  return { page, pageSize, q, status, ticket_type, rsvp_status, mail_status, customFields, includeErased, sortBy, sortDir };
}

type LastMail = { status: string; retryable: boolean | null };

/** Latest email delivery per attendee id (one entry per id): its status, and whether a failed one is still to
 * be retried. Tiebreak on `id` desc
 * after `created_at` desc, not just created_at — two deliveries for the same attendee can
 * share a millisecond timestamp (e.g. a resend queued in the same request), and without a
 * deterministic tiebreak here this could disagree with attendeeMailStatusSql's `mail_status`
 * filter (packages/tickets/attendees-list-filters.ts), which already tiebreaks the same way
 * specifically so the Mail column badge and the filter always agree on "latest" (code
 * review). */
async function lastMailByAttendee(
  db: PrismaClient,
  attendeeIds: string[],
): Promise<Map<string, LastMail>> {
  if (attendeeIds.length === 0) return new Map();

  const deliveries = await db.emailDelivery.findMany({
    where: { attendee_id: { in: attendeeIds } },
    select: { attendee_id: true, status: true, retryable: true },
    orderBy: [{ created_at: "desc" }, { id: "desc" }],
  });

  const map = new Map<string, LastMail>();
  for (const row of deliveries) {
    if (!map.has(row.attendee_id)) {
      map.set(row.attendee_id, { status: row.status, retryable: row.retryable });
    }
  }
  return map;
}

/** Attendee ids (within the given set) that currently have at least one issued/returned item
 * hand-out — backs the Attendees list's `has_issued_items` row field. */
async function issuedItemsAttendeeIds(db: PrismaClient, attendeeIds: string[]): Promise<Set<string>> {
  if (attendeeIds.length === 0) return new Set();

  const states = await db.attendeeItemState.findMany({
    where: { attendee_id: { in: attendeeIds }, state: { in: REVOCABLE_ITEM_STATES } },
    select: { attendee_id: true },
    distinct: ["attendee_id"],
  });
  return new Set(states.map((s) => s.attendee_id));
}

type AttendeeWalletStatus = Pick<
  WalletPassActionDto,
  | "apple_active_registrations"
  | "apple_inactive_registrations"
  | "google_active_registrations"
  | "google_inactive_registrations"
  | "samsung_active_registrations"
  | "samsung_inactive_registrations"
  | "provider_removed_at"
>;

/** Registration status per attendee (within the given set) that has a WalletPass row at all -
 * backs the Attendees list's Wallet column. Attendees with no row (wallet never created for
 * them) are simply absent from the returned map. */
async function walletStatusByAttendee(
  db: PrismaClient,
  attendeeIds: string[],
): Promise<Map<string, AttendeeWalletStatus>> {
  if (attendeeIds.length === 0) return new Map();

  const rows = await db.walletPass.findMany({
    where: { attendee_id: { in: attendeeIds } },
    select: {
      attendee_id: true,
      apple_active_registrations: true,
      apple_inactive_registrations: true,
      google_active_registrations: true,
      google_inactive_registrations: true,
      samsung_active_registrations: true,
      samsung_inactive_registrations: true,
      provider_removed_at: true,
    },
  });
  return new Map(
    rows.map((row) => [
      row.attendee_id,
      {
        apple_active_registrations: row.apple_active_registrations,
        apple_inactive_registrations: row.apple_inactive_registrations,
        google_active_registrations: row.google_active_registrations,
        google_inactive_registrations: row.google_inactive_registrations,
        samsung_active_registrations: row.samsung_active_registrations,
        samsung_inactive_registrations: row.samsung_inactive_registrations,
        provider_removed_at: row.provider_removed_at ? row.provider_removed_at.toISOString() : null,
      },
    ]),
  );
}

/** Last-resort fallback for activity log when a human actor has neither a display_name nor an
 * email on record - should be unreachable in practice (email is required to sign in), kept only
 * as a defensive backstop. The actor's email is shown first when display_name is unset, same as
 * the Notes tab and the topbar account menu (PO report: a generic role-shaped label like this
 * was harder to identify the actual person from than their email would be). */
const ACTION_LOG_ACTOR_FALLBACK = "Staff member";

/** Page size for the detail page's notes list. The check-in card remains deliberately smaller
 * (CARD_NOTES_LIMIT = 5) for the operator scan flow; this endpoint exposes the full history
 * through explicit pages without an unbounded query. */
const ATTENDEE_NOTES_PAGE_SIZE = 50;
const ATTENDEE_NOTES_MAX_PAGE = 10_000;
const NOTE_AUTHOR_FALLBACK = "Staff member";

/** Activity log tab page sizes (newest first, explicit pages like notes); the first is the default.
 * A requested size outside this list falls back to the default rather than being trusted. */
const ATTENDEE_ACTIVITY_PAGE_SIZES = [25, 10, 50, 100] as const;
const ATTENDEE_ACTIVITY_DEFAULT_PAGE_SIZE = ATTENDEE_ACTIVITY_PAGE_SIZES[0];
const ATTENDEE_ACTIVITY_MAX_PAGE = 10_000;

type ActivitySnapshot = { createdAt: Date; id: string };

function formatActivitySnapshot(snapshot: ActivitySnapshot): string {
  return `${snapshot.createdAt.toISOString()}|${snapshot.id}`;
}

/** Parses an activity_snapshot cursor; anything malformed is ignored (paged live) rather than trusted. */
function parseActivitySnapshot(raw: string | undefined): ActivitySnapshot | null {
  const separator = raw?.indexOf("|") ?? -1;
  if (!raw || separator < 1) return null;
  const createdAt = new Date(raw.slice(0, separator));
  const id = raw.slice(separator + 1);
  return Number.isNaN(createdAt.getTime()) || id === "" ? null : { createdAt, id };
}

async function loadAttendeeActionLogEntries(
  db: PrismaClient,
  attendeeId: string,
  page: number,
  pageSize: number,
  snapshot: ActivitySnapshot | null,
): Promise<{
  items: AttendeeActionLogEntryDto[];
  total: number;
  firstActionType: string | null;
  snapshot: string | null;
}> {
  // Fix the boundary first (the caller's snapshot, else the newest entry right now) and only then read
  // everything bounded by it, so the page, the total and the cursor handed back all describe the same
  // set of rows even if a colleague appends an entry mid-request - no transaction needed.
  const boundary =
    snapshot ??
    (await db.attendeeActionLog
      .findFirst({
        where: { attendee_id: attendeeId },
        orderBy: [{ created_at: "desc" }, { id: "desc" }],
        select: { id: true, created_at: true },
      })
      .then((newest) => (newest ? { createdAt: newest.created_at, id: newest.id } : null)));
  // Only entries not newer than the boundary count. Matches the (created_at desc, id desc) ordering below.
  const where = boundary
    ? {
        attendee_id: attendeeId,
        OR: [
          { created_at: { lt: boundary.createdAt } },
          { created_at: boundary.createdAt, id: { lte: boundary.id } },
        ],
      }
    : { attendee_id: attendeeId };
  // id breaks created_at ties so a row can't repeat or vanish across page boundaries.
  const [logs, total, oldest] = await Promise.all([
    db.attendeeActionLog.findMany({
      where,
      orderBy: [{ created_at: "desc" }, { id: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        action_type: true,
        actor_user_id: true,
        metadata: true,
        created_at: true,
        client_timezone: true,
      },
    }),
    db.attendeeActionLog.count({ where }),
    db.attendeeActionLog.findFirst({
      where,
      orderBy: [{ created_at: "asc" }, { id: "asc" }],
      select: { action_type: true },
    }),
  ]);
  const firstActionType = oldest?.action_type ?? null;
  const snapshotToken = boundary ? formatActivitySnapshot(boundary) : null;

  const actorIds = [
    ...new Set(logs.map((log) => log.actor_user_id).filter((id): id is string => id != null)),
  ];
  const users =
    actorIds.length > 0
      ? await db.user.findMany({
          where: { id: { in: actorIds } },
          select: { id: true, display_name: true, email: true },
        })
      : [];
  const userById = new Map(users.map((user) => [user.id, user]));

  const items = logs.map((log) => {
    const actor = log.actor_user_id ? userById.get(log.actor_user_id) : undefined;
    return {
      id: log.id,
      action_type: log.action_type,
      actor_display: log.actor_user_id
        ? (actor?.display_name ?? actor?.email ?? ACTION_LOG_ACTOR_FALLBACK)
        : "System",
      metadata:
        log.metadata && typeof log.metadata === "object" && !Array.isArray(log.metadata)
          ? (log.metadata)
          : null,
      created_at: log.created_at.toISOString(),
      client_timezone: log.client_timezone,
    };
  });
  return { items, total, firstActionType, snapshot: snapshotToken };
}

/** Resolves each given user's effective role *in this event's context* - instance-wide
 * superadmin outranks an org admin (matching this event's organization), which outranks an
 * event-scoped operator (matching this event) - null when none apply. Same scope-per-role model
 * ADR 0010 assumes elsewhere (canManageEvent/canManageInstance): in practice a RoleAssignment row
 * only ever pairs superadmin with instance scope, admin with organization scope, and operator
 * with event scope, so a single query for "any row that could plausibly apply here" is enough. */
async function resolveNoteAuthorRoles(
  db: PrismaClient,
  eventId: string,
  organizationId: string,
  userIds: string[],
): Promise<Map<string, NoteAuthorRole>> {
  const roles = new Map<string, NoteAuthorRole>(userIds.map((id) => [id, null]));

  const assignments = await db.roleAssignment.findMany({
    where: {
      user_id: { in: userIds },
      OR: [
        { scope_type: "instance" },
        { scope_type: "organization", scope_id: organizationId },
        { scope_type: "event", scope_id: eventId },
      ],
    },
    select: { user_id: true, role: true },
  });

  const rolesByUser = new Map<string, Set<string>>();
  for (const a of assignments) {
    const set = rolesByUser.get(a.user_id) ?? new Set<string>();
    set.add(a.role);
    rolesByUser.set(a.user_id, set);
  }

  for (const id of userIds) {
    const userRoles = rolesByUser.get(id);
    if (!userRoles) continue;
    // Apply low to high so a broader role replaces a narrower one when a user has both.
    for (const role of ["operator", "admin", "superadmin"] as const) {
      if (userRoles.has(role)) roles.set(id, role);
    }
  }
  return roles;
}

/** Loads notes for the detail page's Notes tab — same AttendeeNote rows the check-in card
 * reads (attendee-card.ts), newest first, just without that card's small CARD_NOTES_LIMIT.
 * author_user_id is always a real staff User.id (admin session or check-in operator token),
 * so this resolves it the same way loadAttendeeActionLogEntries resolves actor_user_id. Also
 * resolves each author's role (see resolveNoteAuthorRoles) so the UI can show who added a note
 * in terms of their actual staff role, not just their name - distinguishes an operator's
 * check-in note from an admin's own. */
async function loadAttendeeNotes(
  db: PrismaClient,
  eventId: string,
  attendeeId: string,
  page: number,
): Promise<{ items: AttendeeNoteDto[]; total: number }> {
  const where = { attendee_id: attendeeId, event_id: eventId };
  const [notes, total] = await Promise.all([
    db.attendeeNote.findMany({
      where,
      orderBy: { created_at: "desc" },
      skip: (page - 1) * ATTENDEE_NOTES_PAGE_SIZE,
      take: ATTENDEE_NOTES_PAGE_SIZE,
      select: { id: true, body: true, author_user_id: true, created_at: true },
    }),
    db.attendeeNote.count({ where }),
  ]);
  if (notes.length === 0) return { items: [], total };

  const authorIds = [...new Set(notes.map((note) => note.author_user_id))];
  const authorsPromise = db.user.findMany({
    where: { id: { in: authorIds } },
    select: { id: true, display_name: true, email: true },
  });
  const rolesPromise = db.event
    .findUniqueOrThrow({ where: { id: eventId }, select: { organization_id: true } })
    .then((event) => resolveNoteAuthorRoles(db, eventId, event.organization_id, authorIds));
  const [authors, rolesByAuthor] = await Promise.all([authorsPromise, rolesPromise]);
  const authorById = new Map(authors.map((author) => [author.id, author]));

  return {
    items: notes.map((note) => ({
      id: note.id,
      body: note.body,
      author_display:
        authorById.get(note.author_user_id)?.display_name ??
        authorById.get(note.author_user_id)?.email ??
        NOTE_AUTHOR_FALLBACK,
      author_user_id: note.author_user_id,
      author_role: rolesByAuthor.get(note.author_user_id) ?? null,
      created_at: note.created_at.toISOString(),
    })),
    total,
  };
}

/** Serialize a list row with derived check-in and last-mail status. */
function serializeAttendeeRow(
  row: {
    id: string;
    erased_at: Date | null;
    name: string;
    email: string;
    company: string | null;
    department: string | null;
    custom_data: unknown;
    ticket_type: string | null;
    status: string;
    admitted_at: Date | null;
    updated_at: Date;
    rsvp_status: string;
  },
  lastMail: Map<string, LastMail>,
  issuedItems: Set<string>,
  walletStatus: Map<string, AttendeeWalletStatus>,
): AttendeeRowDto {
  const { company, department } = resolveCompanyDepartment(row);
  return {
    id: row.id,
    erased_at: row.erased_at ? row.erased_at.toISOString() : null,
    name: row.name,
    email: row.email,
    company,
    department,
    ticket_type: row.ticket_type,
    status: row.status as AttendeeStatus,
    check_in_status: checkInStatus(row.admitted_at),
    admitted_at: row.admitted_at ? row.admitted_at.toISOString() : null,
    updated_at: row.updated_at.toISOString(),
    last_mail_status: lastMail.get(row.id)?.status ?? null,
    last_mail_retryable: lastMail.get(row.id)?.retryable ?? null,
    rsvp_status: row.rsvp_status as RsvpStatus,
    has_issued_items: issuedItems.has(row.id),
    wallet_status: walletStatus.get(row.id) ?? null,
  };
}

/** Same on-demand wallet routes the ticket page's own buttons and ticket emails use
 * (buildAttendeeMailLinks) - works whether or not a WalletPass row exists yet, unlike
 * wallet_pass.apple_url/android_url which are only populated after a pass has actually been
 * created (PO review, 2026-08-13: admin had no way to copy a wallet link for an attendee who
 * hadn't added their pass yet). Read-only - deliberately does NOT call issueTicket() here even
 * though this is the same idempotent call handleGetAttendeeTicketLink makes, because this
 * resolver runs on every attendee-detail GET (security review, 2026-08-24): GET has no CSRF
 * guard by design (app.ts's route registration), so minting a token as a side effect of it would
 * let a cross-site top-level navigation to this URL silently issue a ticket for an attendee who
 * never had one. Ticket issuance happens at attendee creation (handleCreateEventAttendee) and via
 * the explicit, CSRF-protected ticket-link/resend actions instead - by the time any of those has
 * run once, the token already exists and this function picks it up as a plain read. Null for
 * either platform when wallet isn't configured/enabled for this event, the instance URL isn't set
 * yet, or the attendee has no token yet (never created via the flows above, or an agency import
 * missing public_ref) - never a hard failure, since these links are a convenience on top of the
 * rest of the attendee detail page, not a requirement of it. */
async function resolveAttendeeWalletLinksForDto(
  db: PrismaClient,
  attendeeId: string,
): Promise<{ apple: string | null; google: string | null }> {
  try {
    const baseUrl = await resolveInstanceBaseUrl(db, process.env);
    const links = await resolveAttendeeMailLinks(attendeeId, db, baseUrl);
    return { apple: links.apple_wallet_url || null, google: links.google_wallet_url || null };
  } catch (err) {
    if (err instanceof InstanceUrlRequiredError) return { apple: null, google: null };
    // "Not issued yet" is the expected shape for an attendee with no ticket sent - not a real
    // failure, so it must not be logged as one (same distinction as handleGetAttendeeTicketLink).
    const notIssued =
      err instanceof Error &&
      (err.message.includes("missing token_enc") || err.message.includes("missing public_ref"));
    if (!notIssued) console.error("resolveAttendeeWalletLinksForDto failed:", err);
    return { apple: null, google: null };
  }
}

/** The answers of a companion as the page reads them: the entries that are text, key to text; null when there are none. */
function companionAnswers(raw: Prisma.JsonValue): Record<string, string> | null {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const answers: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string") answers[key] = value;
  }
  return Object.keys(answers).length > 0 ? answers : null;
}

/** The companion of an attendee, or null for one who has none or was erased: an erased attendee's page is read-only and
 * shows nothing of the person they brought, whose row stays only to keep the seat. The attendee's state is judged in the
 * same read, so a page built from a row that was read before an erasure still shows nothing of the person. */
async function loadAttendeeCompanion(
  db: PrismaClient,
  attendeeId: string,
  sensitive: readonly SensitivityField[],
): Promise<AttendeeCompanionDto | null> {
  const row = await db.attendeeCompanion.findFirst({
    where: { attendee_id: attendeeId, attendee: { erased_at: null } },
    orderBy: { slot: "asc" },
  });
  // The answers to sensitive questions are not in the page (D-E6): the field is, the value is not.
  return row
    ? { slot: row.slot, name: row.name, custom_data: companionAnswers(redactSensitiveCustomData(row.custom_data, sensitive)) }
    : null;
}

/** Build attendee detail DTO including delivery log and activity. */
export async function buildAttendeeDetailDto(
  db: PrismaClient,
  eventId: string,
  row: {
    id: string;
    erased_at: Date | null;
    name: string;
    first_name: string | null;
    last_name: string | null;
    email: string;
    company: string | null;
    department: string | null;
    ticket_type: string | null;
    status: string;
    admitted_at: Date | null;
    custom_data: unknown;
    created_at: Date;
    client_timezone: string | null;
    updated_at: Date;
    rsvp_status: string;
    rsvp_updated_at: Date | null;
    rsvp_source: string | null;
    wallet_pass: WalletPassRow | null;
  },
  notesPage = 1,
  activityPage = 1,
  activityPageSize: number = ATTENDEE_ACTIVITY_DEFAULT_PAGE_SIZE,
  activitySnapshot: ActivitySnapshot | null = null,
): Promise<AttendeeDetailDto> {
  const [deliveriesResult, actionLog, event_items, notes, walletLinks, event, sensitive] = await Promise.all([
    listDeliveries({ eventId, filters: { attendeeId: row.id } }, db),
    loadAttendeeActionLogEntries(db, row.id, activityPage, activityPageSize, activitySnapshot),
    loadAttendeeItemsSummary(db, eventId, row.id),
    loadAttendeeNotes(db, eventId, row.id, notesPage),
    resolveAttendeeWalletLinksForDto(db, row.id),
    db.event.findUnique({ where: { id: eventId }, select: { wallet_field_mapping: true } }),
    loadSensitiveCustomFields(db, eventId),
  ]);
  const companion = await loadAttendeeCompanion(db, row.id, sensitive);
  const { company, department } = resolveCompanyDepartment(row);

  return {
    id: row.id,
    erased_at: row.erased_at ? row.erased_at.toISOString() : null,
    erasure: null,
    name: row.name,
    first_name: row.first_name,
    last_name: row.last_name,
    email: row.email,
    company,
    department,
    ticket_type: row.ticket_type,
    status: row.status as AttendeeStatus,
    check_in_status: checkInStatus(row.admitted_at),
    admitted_at: row.admitted_at ? row.admitted_at.toISOString() : null,
    created_at: row.created_at.toISOString(),
    client_timezone: row.client_timezone,
    updated_at: row.updated_at.toISOString(),
    rsvp_status: row.rsvp_status as RsvpStatus,
    rsvp_updated_at: row.rsvp_updated_at ? row.rsvp_updated_at.toISOString() : null,
    rsvp_source: row.rsvp_source,
    wallet_pass: row.wallet_pass ? serializeWalletPassAction(row.wallet_pass) : null,
    wallet_pass_delete_pending:
      row.erased_at !== null && row.wallet_pass !== null && passIsStillToDelete(row.wallet_pass),
    wallet_apple_link: walletLinks.apple,
    wallet_google_link: walletLinks.google,
    wallet_field_mapping: parseWalletFieldMapping(event?.wallet_field_mapping),
    custom_data: redactSensitiveCustomData(row.custom_data ?? null, sensitive),
    companion,
    deliveries: deliveriesResult.items.map(toDeliveryDto),
    action_log: actionLog.items,
    action_log_total: actionLog.total,
    action_log_page: activityPage,
    action_log_page_size: activityPageSize,
    action_log_first_action_type: actionLog.firstActionType,
    action_log_snapshot: actionLog.snapshot,
    event_items,
    notes: notes.items,
    notes_total: notes.total,
    notes_page: notesPage,
    notes_page_size: ATTENDEE_NOTES_PAGE_SIZE,
  };
}

/** GET /api/admin/events/:eventId/attendees */
export async function handleListEventAttendees(c: Context, db: PrismaClient): Promise<Response> {
  const eventIdOrRes = requireEventId(c);
  if (eventIdOrRes instanceof Response) return eventIdOrRes;
  const eventId = eventIdOrRes;
  const forbidden = await assertEventManageAccess(c, db, eventId);
  if (forbidden) return forbidden;

  const {
    page,
    pageSize,
    q,
    status,
    ticket_type,
    rsvp_status,
    mail_status,
    customFields,
    includeErased,
    sortBy,
    sortDir,
  } = await parseListQuery(c, db, eventId);

  const filterParams = { q, status, ticket_type, rsvp_status, mail_status, customFields, includeErased };

  // erased_count is event-wide (not narrowed by the filters): the list shows "N erased people are
  // hidden" however it is filtered.
  const [total, rows, erasedCount] = await Promise.all([
    countFilteredAttendees(db, eventId, filterParams),
    findFilteredAttendeesForList(db, eventId, filterParams, page, pageSize, sortBy, sortDir),
    db.attendee.count({ where: { event_id: eventId, erased_at: { not: null } } }),
  ]);

  const attendeeIds = rows.map((r) => r.id);
  const [lastMail, issuedItems, walletStatus] = await Promise.all([
    lastMailByAttendee(db, attendeeIds),
    issuedItemsAttendeeIds(db, attendeeIds),
    walletStatusByAttendee(db, attendeeIds),
  ]);

  c.header("Cache-Control", "no-store");
  return c.json({
    items: rows.map((r) => serializeAttendeeRow(r, lastMail, issuedItems, walletStatus)),
    total,
    erased_count: erasedCount,
    page,
    pageSize,
  });
}

type ExportFormat = "xlsx" | "csv" | "pdf";

/** Shared by the filtered (GET) and explicit-selection (POST) export handlers: builds the
 * sanitized export rows, writes the bulk-action audit entry, and returns the file response for
 * whichever format was requested. */
async function buildExportFileResponse(
  db: PrismaClient,
  c: Context,
  eventId: string,
  rows: ExportAttendeeSqlRow[],
  format: ExportFormat,
  event: { title: string; date: Date; timezone: string },
  auditFilters:
    | { status: string; ticket_type?: string; mail_status?: string; has_query: boolean }
    | { selected_count: number },
): Promise<Response> {
  let artifact;
  try {
    artifact = await buildAttendeesExportArtifact(db, eventId, rows, format, event);
  } catch (err) {
    return c.json(customDataErrorPayload(err), 400);
  }

  await auditAttendeesExported(db, c, eventId, format, artifact.rowCount, auditFilters);
  return new Response(new Uint8Array(artifact.bytes), {
    headers: {
      "Content-Type": artifact.contentType,
      "Content-Disposition": attachmentContentDisposition(artifact.filename),
      "Cache-Control": "no-store",
      "Pragma": "no-cache",
    },
  });
}

/** GET /api/admin/events/:eventId/attendees/export — enqueue filtered export (202). */
export async function handleExportAttendees(c: Context, db: PrismaClient): Promise<Response> {
  const eventIdOrRes = requireEventId(c);
  if (eventIdOrRes instanceof Response) return eventIdOrRes;
  const eventId = eventIdOrRes;
  const forbidden = await assertEventManageAccess(c, db, eventId);
  if (forbidden) return forbidden;

  const formatRaw = c.req.query("format");
  if (formatRaw !== "xlsx" && formatRaw !== "csv" && formatRaw !== "pdf") {
    return c.json({ error: "format must be xlsx, csv, or pdf" }, 400);
  }
  const format = formatRaw;

  const { q, status, ticket_type, rsvp_status, mail_status, customFields } = await parseListQuery(c, db, eventId);
  const filterParams = { q, status, ticket_type, rsvp_status, mail_status, customFields };

  const event = await db.event.findUnique({
    where: { id: eventId },
    select: { title: true, date: true, timezone: true, organization_id: true },
  });
  if (!event) {
    return c.json({ error: "not_found" }, 404);
  }

  const total = await countFilteredAttendees(db, eventId, filterParams);
  if (total > EXPORT_ROW_CAP) {
    return c.json({ error: "export_too_large", count: total, cap: EXPORT_ROW_CAP }, 400);
  }

  const audit = adminAuditFromContext(c);
  // Under the queue lock of the event: while an erasure or a removal is open the job waits for it, so it reads
  // the list as it is afterwards, and one that is committed before it is stopped by it (stopOpenAttendeeJobs).
  const job = await createUnderAttendeeJobQueueLock(db, eventId, (tx) =>
    tx.adminJob.create({
      data: {
        type: "export",
        status: "pending",
        organization_id: event.organization_id,
        event_id: eventId,
        actor_user_id: audit.operator ?? null,
        session_id: audit.sessionId ?? null,
        client_timezone: resolveClientTimezone(c),
        result_json: {
          request: {
            kind: "attendees_filtered",
            format,
            filters: filterParams,
          },
        },
      },
    }),
  );

  return c.json({ jobId: job.id, status: "pending", format, rowCount: total }, 202);
}

/** GET /api/admin/events/:eventId/export/jobs/:jobId */
export async function handleGetExportJob(c: Context, db: PrismaClient): Promise<Response> {
  const loaded = await loadEventAdminJob(c, db, "export");
  if (loaded instanceof Response) return loaded;
  const { job } = loaded;

  c.header("Cache-Control", "no-store");
  return c.json({
    jobId: job.id,
    status: job.status,
    error: job.status === "failed" ? safeExportJobError(job.error) : null,
    filename: job.filename,
    rowCount: job.created_count,
    created_at: job.created_at.toISOString(),
    started_at: job.started_at ? job.started_at.toISOString() : null,
  });
}

/** GET /api/admin/events/:eventId/export/jobs/:jobId/download */
export async function handleDownloadExportJob(c: Context, db: PrismaClient): Promise<Response> {
  const loaded = await loadEventAdminJob(c, db, "export");
  if (loaded instanceof Response) return loaded;
  const { job } = loaded;
  c.header("Cache-Control", "no-store");
  if (job.status !== "succeeded" || !job.storage_key || isExportInvalidated(job.result_json)) {
    return c.json({ error: "not_ready" }, 404);
  }

  const { getDefaultStorage, StoragePathError } = await import("@admitto/storage");
  let bytes: Buffer;
  try {
    bytes = await getDefaultStorage().get(job.storage_key);
  } catch (err) {
    // The file was deleted after this request read the job (an erasure, the retention run, an event
    // deletion): the same answer as a job whose file is already gone.
    if (err instanceof StoragePathError && err.message === "not_found") return c.json({ error: "not_ready" }, 404);
    throw err;
  }
  // Storage IO can overlap an erasure. Do not serve a snapshot invalidated while the file was read.
  const current = await db.adminJob.findUnique({ where: { id: job.id }, select: { result_json: true, storage_key: true } });
  if (!current || current.storage_key !== job.storage_key || isExportInvalidated(current.result_json)) {
    return c.json({ error: "not_ready" }, 404);
  }
  const meta =
    job.result_json && typeof job.result_json === "object" && !Array.isArray(job.result_json)
      ? (job.result_json as Record<string, unknown>)
      : {};
  const contentType =
    typeof meta.contentType === "string" ? meta.contentType : "application/octet-stream";
  const filename = job.filename ?? "export.bin";

  return new Response(bytes, {
    headers: {
      "Content-Type": contentType,
      "Content-Disposition": attachmentContentDisposition(filename),
      "Cache-Control": "no-store",
      Pragma: "no-cache",
    },
  });
}

const exportSelectedBodySchema = z
  .object({
    attendee_ids: z.array(z.string().max(128)).min(1).max(BULK_SEND_LIMIT),
    format: z.enum(["xlsx", "csv", "pdf"]),
  })
  .strict();

/** POST /api/admin/events/:eventId/attendees/export-selected — CSV/XLSX/PDF of an explicit
 * subset of attendees (the bulk bar's "Export selected"), bypassing list filters entirely. A
 * POST with the ids in the JSON body, not a GET with them in the query string (Codex review,
 * #520): the default reverse-proxy access log records the full request URI, and this app's own
 * access log deliberately excludes query strings for exactly this reason (deploy/README.md) —
 * a GET here would have quietly reopened that same PII-adjacent leak one layer down. Capped at
 * the same BULK_SEND_LIMIT as every other bulk action now that the ids aren't URL-length
 * constrained. Ids that don't belong to this event are silently ignored (findSelectedAttendeesForExport),
 * same convention as bulk remove/check-in. */
export async function handleExportSelectedAttendees(c: Context, db: PrismaClient): Promise<Response> {
  const eventIdOrRes = requireEventId(c);
  if (eventIdOrRes instanceof Response) return eventIdOrRes;
  const eventId = eventIdOrRes;
  const forbidden = await assertEventManageAccess(c, db, eventId);
  if (forbidden) return forbidden;

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid json" }, 400);
  }
  const parsed = exportSelectedBodySchema.safeParse(body);
  if (!parsed.success) return c.json({ error: "validation_failed" }, 400);
  const { attendee_ids: attendeeIds, format } = parsed.data;

  const event = await db.event.findUnique({
    where: { id: eventId },
    select: { title: true, date: true, timezone: true },
  });
  if (!event) {
    return c.json({ error: "not_found" }, 404);
  }

  const rows = await findSelectedAttendeesForExport(db, eventId, attendeeIds);
  return buildExportFileResponse(db, c, eventId, rows, format, event, {
    selected_count: attendeeIds.length,
  });
}

/** GET /api/admin/events/:eventId/attendees/:id */
export async function handleGetEventAttendee(c: Context, db: PrismaClient): Promise<Response> {
  const eventIdOrRes = requireEventId(c);
  if (eventIdOrRes instanceof Response) return eventIdOrRes;
  const eventId = eventIdOrRes;
  const attendeeIdOrRes = requireAttendeeId(c);
  if (attendeeIdOrRes instanceof Response) return attendeeIdOrRes;
  const attendeeId = attendeeIdOrRes;

  const forbidden = await assertEventManageAccess(c, db, eventId);
  if (forbidden) return forbidden;

  const row = await loadAttendeeInEvent(db, eventId, attendeeId);
  if (!row) return c.json({ error: "forbidden" }, 403);

  const notesPage = positiveIntQuery(c.req.query("notes_page"), 1, ATTENDEE_NOTES_MAX_PAGE);
  const activityPage = positiveIntQuery(
    c.req.query("activity_page"),
    1,
    ATTENDEE_ACTIVITY_MAX_PAGE,
  );
  const requestedSize = positiveIntQuery(
    c.req.query("activity_page_size"),
    ATTENDEE_ACTIVITY_DEFAULT_PAGE_SIZE,
    Math.max(...ATTENDEE_ACTIVITY_PAGE_SIZES),
  );
  const activityPageSize = (ATTENDEE_ACTIVITY_PAGE_SIZES as readonly number[]).includes(requestedSize)
    ? requestedSize
    : ATTENDEE_ACTIVITY_DEFAULT_PAGE_SIZE;
  const activitySnapshot = parseActivitySnapshot(c.req.query("activity_snapshot"));
  const dto = await buildAttendeeDetailDto(
    db,
    eventId,
    row,
    notesPage,
    activityPage,
    activityPageSize,
    activitySnapshot,
  );
  const erasure = await loadAttendeeErasureRecordForViewer(c, db, { eventId, attendeeId: row.id, erasedAt: row.erased_at });
  c.header("Cache-Control", "no-store");
  return c.json({ ...dto, erasure });
}

type PatchInput = z.infer<typeof patchAttendeeFieldsSchema>;

/** Fields whose before/after value is recorded verbatim in AttendeeActionLog.metadata -
 * see DATA-PROTECTION.md's "Admin audit trail" section for the full reasoning: this is a
 * deliberate accountability record (GDPR Art. 5(2)), not a routine log line, admin-only, and
 * cascade-deletes with the attendee (Prisma `onDelete: Cascade`) so erasure already covers it.
 * Deliberately excludes `name` and every custom_data field (dietary, accessibility, emergency
 * contact, and other free-text attributes an event might collect) - those can hold
 * special-category data (GDPR Art. 9) a guest typed into a form field, which this fixed list
 * is not meant to capture; an edit to any of those still shows only the field name (#364). */
const LOGGED_VALUE_FIELDS = new Set(["email", "company", "department", "ticket_type"]);

/** Diff a mirrored company/department field against custom_data and the legacy column, for
 * `computePatchChanges` below — pushes to `fields`/`valueChanges` (via `logValue`) and touches
 * custom_data only when the value actually changed. */
function applyMirroredScalarPatchField(
  field: "company" | "department",
  current: string | null,
  next: string | null | undefined,
  data: Prisma.AttendeeUncheckedUpdateInput,
  touchCustomData: () => Record<string, unknown>,
  fields: string[],
  logValue: (field: string, from: string | null, to: string | null) => void,
): void {
  if (next === undefined || next === current) return;
  if (field === "company") data.company = next;
  else data.department = next;
  const raw = touchCustomData();
  if (next === null || next === "") delete raw[field];
  else raw[field] = next;
  fields.push(field);
  logValue(field, current, next);
}

/** Diff each `custom_data_fields` entry in a PATCH against current custom_data, for
 * `computePatchChanges` below — mutates `fields` and lazily touches custom_data only for entries
 * that actually changed. */
function applyCustomDataFieldPatches(
  existingCustomData: unknown,
  patchFields: Record<string, string | null>,
  touchCustomData: () => Record<string, unknown>,
  fields: string[],
): void {
  for (const [sourceField, next] of Object.entries(patchFields)) {
    const current = customDataValue(existingCustomData, sourceField);
    const normalizedNext = next === null || next === "" ? null : next;
    if (normalizedNext === current) continue;
    const raw = touchCustomData();
    if (normalizedNext === null) {
      delete raw[sourceField];
    } else {
      raw[sourceField] = normalizedNext;
    }
    fields.push(sourceField);
  }
}

/** Diff first_name/last_name against existing values and rebuild `name` from the pair, for
 * `computePatchChanges` below — mutates `data`/`fields` only when a component actually changed
 * (SonarCloud S3776: keeps this out of computePatchChanges's cognitive-complexity count). */
function applyNamePatchFields(
  existing: { first_name: string | null; last_name: string | null },
  patch: { first_name?: string; last_name?: string },
  data: Prisma.AttendeeUncheckedUpdateInput,
  fields: string[],
): void {
  if (patch.first_name === undefined && patch.last_name === undefined) return;
  const nextFirstName = patch.first_name ?? existing.first_name;
  const nextLastName = patch.last_name ?? existing.last_name;
  const firstNameChanged = nextFirstName !== existing.first_name;
  const lastNameChanged = nextLastName !== existing.last_name;
  if (!firstNameChanged && !lastNameChanged) return;
  data.first_name = nextFirstName;
  data.last_name = nextLastName;
  data.name = [nextFirstName, nextLastName].filter(Boolean).join(" ");
  if (firstNameChanged) fields.push("first_name");
  if (lastNameChanged) fields.push("last_name");
}

/** Compute Prisma update payload, changed field names, and before/after values (for
 * LOGGED_VALUE_FIELDS only) from a PATCH body. */
function computePatchChanges(
  existing: {
    name: string;
    first_name: string | null;
    last_name: string | null;
    email: string;
    company: string | null;
    department: string | null;
    ticket_type: string | null;
    custom_data: unknown;
  },
  patch: PatchInput,
): {
  data: Prisma.AttendeeUncheckedUpdateInput;
  fields: string[];
  valueChanges: Record<string, { from: string | null; to: string | null }>;
} | null {
  const fields: string[] = [];
  const valueChanges: Record<string, { from: string | null; to: string | null }> = {};
  const logValue = (field: string, from: string | null, to: string | null) => {
    if (LOGGED_VALUE_FIELDS.has(field)) valueChanges[field] = { from, to };
  };
  // Unchecked: ticket_type is now also a scalar FK column for the (event_id, ticket_type)
  // relation to TicketType, so Prisma's relation-aware AttendeeUpdateInput no longer exposes it
  // as a plain settable field - this function only ever sets raw scalar columns directly (never
  // touches the relation object itself), matching the Unchecked variant's intended use.
  const data: Prisma.AttendeeUncheckedUpdateInput = {};
  const resolved = resolveCompanyDepartment(existing);
  let customData: Record<string, unknown> | null = null;

  const touchCustomData = (): Record<string, unknown> => {
    customData ??= cloneCustomData(existing.custom_data);
    return customData;
  };

  applyNamePatchFields(existing, patch, data, fields);
  if (patch.email !== undefined && patch.email !== existing.email) {
    data.email = patch.email;
    fields.push("email");
    logValue("email", existing.email, patch.email);
  }
  applyMirroredScalarPatchField(
    "company",
    resolved.company,
    patch.company,
    data,
    touchCustomData,
    fields,
    logValue,
  );
  applyMirroredScalarPatchField(
    "department",
    resolved.department,
    patch.department,
    data,
    touchCustomData,
    fields,
    logValue,
  );
  if (patch.ticket_type !== undefined && patch.ticket_type !== existing.ticket_type) {
    data.ticket_type = patch.ticket_type;
    fields.push("ticket_type");
    logValue("ticket_type", existing.ticket_type, patch.ticket_type);
  }
  if (patch.custom_data_fields) {
    applyCustomDataFieldPatches(existing.custom_data, patch.custom_data_fields, touchCustomData, fields);
  }

  if (customData) {
    data.custom_data = customData;
  }

  if (fields.length === 0) return null;
  return { data, fields, valueChanges };
}


function computeRsvpChange(
  existingRsvp: string,
  patchRsvp: RsvpStatus | undefined,
): { data: Prisma.AttendeeUpdateInput; from: RsvpStatus; to: RsvpStatus } | null {
  if (patchRsvp === undefined || patchRsvp === existingRsvp) return null;
  return {
    data: {
      rsvp_status: patchRsvp,
      rsvp_updated_at: new Date(),
      rsvp_source: "admin",
    },
    from: existingRsvp as RsvpStatus,
    to: patchRsvp,
  };
}

/** Turns a thrown `<code>:<field_slug>` from packages/tickets custom-data validation into a JSON
 * error payload, keeping the field slug so the client can render a per-field message instead of a
 * blob (docs/dev/error-and-notice-copy.md rule 2). `invalid_custom_data_value` keeps the existing
 * `validation_failed` wire code for compatibility, only the field slug is new. */
/** The only error messages packages/tickets/src/validate-custom-data.ts actually throws, all in
 * `<code>:<field_slug>` form. Anything else caught here (a DB error from loadEventCustomDataFields,
 * an export failure, ...) must never be parsed for a field - its message can contain a colon for
 * unrelated reasons (a host:port, a stack frame) and isn't safe to echo into the response body. */
const CUSTOM_DATA_ERROR_CODES = new Set([
  "unknown_custom_data_field",
  "required_custom_data_field_missing",
  "invalid_custom_data_value",
  "validation_failed",
]);

function customDataErrorPayload(err: unknown): { error: string; field?: string } {
  const message = err instanceof Error ? err.message : "";
  const separator = message.indexOf(":");
  const code = separator === -1 ? message : message.slice(0, separator);
  if (!CUSTOM_DATA_ERROR_CODES.has(code)) {
    return { error: "validation_failed" };
  }
  const field = separator === -1 ? undefined : message.slice(separator + 1) || undefined;
  if (code === "unknown_custom_data_field" || code === "required_custom_data_field_missing") {
    return field ? { error: code, field } : { error: code };
  }
  return field ? { error: "validation_failed", field } : { error: "validation_failed" };
}

/** Validates ticket_type against the event's live catalog (batch 04 / #351) - shared by create
 * and patch. An empty/falsy value (including "" once normalized by the caller) is treated as "no
 * type" rather than an invalid catalog value. Accepts `tx` as well as the bare client so callers
 * can run this inside the same transaction that holds acquireEventTicketTypesLock (TOCTOU fix,
 * code review) - validating on the bare `db` before a transaction opened let a concurrent
 * ticket-type DELETE's in-use recheck pass (it couldn't see this write yet) and remove the type
 * this row was about to reference. */
async function validateTicketTypeCatalog(
  db: PrismaClient | Prisma.TransactionClient,
  eventId: string,
  ticketType: string | null | undefined,
): Promise<{ error: string } | null> {
  if (!ticketType) return null;
  try {
    assertTicketTypeInCatalog(await loadEventTicketTypes(db, eventId), ticketType);
    return null;
  } catch (err) {
    if (err instanceof UnknownTicketTypeError) return { error: "unknown_ticket_type" };
    throw err;
  }
}

/** Parses and validates the required `expected_updated_at` CAS token — extracted guard clause
 * from `handlePatchEventAttendee`. */
function parseExpectedUpdatedAt(raw: string | undefined): Date | { error: string } {
  if (!raw) return { error: "validation_failed" };
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return { error: "validation_failed" };
  return parsed;
}

type PatchAttendeeStatusChange = "registered" | "revoked" | undefined;

function computeStatusChange(
  existingStatus: string,
  patchStatus: PatchAttendeeStatusChange,
): PatchAttendeeStatusChange {
  if (patchStatus === undefined || patchStatus === existingStatus) return undefined;
  return patchStatus;
}

/** Validates `profilePatch.custom_data_fields` against the event's configured fields and
 * normalizes an explicit "" ticket_type to null (clears the type instead of silently bypassing
 * catalog validation, CodeRabbit review) — extracted guard clause from
 * `handlePatchEventAttendee`. Mutates `profilePatch` in place; returns an error payload for the
 * caller to respond with, or null. The actual catalog-membership check (batch 04 / #351) happens
 * inside the PATCH transaction, under the same advisory lock ticket-type DELETE uses (TOCTOU
 * fix, code review) - see the comment there. */
async function validateAndNormalizeProfilePatch(
  existing: { custom_data: unknown; first_name: string | null; last_name: string | null },
  profilePatch: Omit<PatchInput, "rsvp_status" | "status">,
  loadAllowedFieldsOnce: () => Promise<EventItemContent[]>,
): Promise<{ error: string; field?: string } | null> {
  // A legacy attendee (both split fields still null, pre-dating this migration) only has its
  // full name in `name`. Patching just one of first_name/last_name would derive the other half
  // from null and silently drop the rest of the name from `name` (Codex review, PR790) - require
  // both together until the record has been migrated to real split fields.
  const suppliesFirstName = profilePatch.first_name !== undefined;
  const suppliesLastName = profilePatch.last_name !== undefined;
  if (
    suppliesFirstName !== suppliesLastName &&
    (existing.first_name === null || existing.last_name === null)
  ) {
    return { error: "legacy_name_requires_both_fields" };
  }

  if (profilePatch.custom_data_fields) {
    try {
      const allowedFields = await loadAllowedFieldsOnce();
      // A sensitive answer is write-only (D-E6): the page never shows the stored one, so an emptied box is "unchanged", not "clear".
      profilePatch.custom_data_fields = validateCustomDataPatch(
        allowedFields,
        existing.custom_data,
        withoutBlankSensitiveEntries(allowedFields, profilePatch.custom_data_fields),
      );
    } catch (err) {
      return customDataErrorPayload(err);
    }
  }

  if (profilePatch.ticket_type === "") {
    profilePatch.ticket_type = null;
  }

  return null;
}

/** When profile fields or RSVP status changed, re-validates the resulting custom_data against
 * the event's required-field configuration — extracted guard clause from
 * `handlePatchEventAttendee`. No-ops when neither changed, or when the event has no configured
 * fields at all. */
async function assertPatchCustomDataRequirements(
  existing: { custom_data: unknown },
  profileChanges: ReturnType<typeof computePatchChanges>,
  rsvpChange: ReturnType<typeof computeRsvpChange>,
  loadAllowedFieldsOnce: () => Promise<EventItemContent[]>,
): Promise<{ error: string; field?: string } | null> {
  if (!profileChanges && !rsvpChange) return null;

  let fields: EventItemContent[];
  try {
    fields = await loadAllowedFieldsOnce();
  } catch (err) {
    return customDataErrorPayload(err);
  }
  if (fields.length === 0) return null;

  try {
    const nextCustomData =
      profileChanges?.data.custom_data !== undefined
        ? profileChanges.data.custom_data
        : existing.custom_data;
    assertCustomDataMeetsRequirements(fields, nextCustomData);
    return null;
  } catch (err) {
    return customDataErrorPayload(err);
  }
}

/** Merges the resolved profile/RSVP/status changes into a single Prisma update payload. */
function buildPatchUpdateData(
  profileChanges: ReturnType<typeof computePatchChanges>,
  rsvpChange: ReturnType<typeof computeRsvpChange>,
  statusChange: PatchAttendeeStatusChange,
): Prisma.AttendeeUpdateInput {
  return {
    ...profileChanges?.data,
    ...rsvpChange?.data,
    ...(statusChange !== undefined ? { status: statusChange } : {}),
  };
}

/** Catalog membership check (batch 04 / #351), re-validated here (not on the bare `db` before
 * the transaction opened) and locked against a concurrent ticket-type DELETE (TOCTOU fix, code
 * review) - same rationale as handleCreateEventAttendee. Only taken when ticket_type is actually
 * changing to a new, non-empty value: computePatchChanges already excludes it from `fields` when
 * the patch leaves it untouched or resubmits the same value, and clearing it to null can't
 * orphan a reference, so neither case needs the lock. Throws a TransactionResponseError for the
 * transaction's catch to surface. */
async function guardPatchTicketTypeChange(
  c: Context,
  tx: Prisma.TransactionClient,
  eventId: string,
  profileChanges: ReturnType<typeof computePatchChanges>,
  nextTicketType: string | null | undefined,
): Promise<void> {
  if (!profileChanges?.fields.includes("ticket_type") || !nextTicketType) return;
  await acquireEventTicketTypesLock(tx, eventId);
  const ticketTypeError = await validateTicketTypeCatalog(tx, eventId, nextTicketType);
  if (ticketTypeError) throw new TransactionResponseError(c.json(ticketTypeError, 400));
}

/** Whether an attendee of the event (other than `exceptAttendeeId`) holds this address in any letters.
 * The unique index tells apart only the same spelling, and an address saved before addresses were
 * lower-cased can still have capitals. The address is compared as text, the way the admission of a
 * registration compares it (`lower(btrim(email))`), not as a pattern: a case-insensitive Prisma
 * `equals` is an ILIKE on PostgreSQL, where an `_` in the address stands for any character. */
async function attendeeAddressIsTaken(
  client: Prisma.TransactionClient,
  eventId: string,
  address: string,
  exceptAttendeeId?: string,
): Promise<boolean> {
  const except = exceptAttendeeId === undefined ? Prisma.empty : Prisma.sql`AND "id" <> ${exceptAttendeeId}`;
  const rows = await client.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Attendee"
    WHERE "event_id" = ${eventId} AND lower(btrim("email")) = lower(btrim(${address}::text)) ${except}
    LIMIT 1
  `;
  return rows.length > 0;
}

/** A changed address must not be another attendee's address in other letters, which the create route
 * refuses the same way. Throws a TransactionResponseError for the transaction's catch to surface as
 * the same 409 the unique index gives for the same spelling. */
async function guardPatchEmailChange(
  c: Context,
  tx: Prisma.TransactionClient,
  eventId: string,
  attendeeId: string,
  profileChanges: ReturnType<typeof computePatchChanges>,
  nextEmail: string | undefined,
): Promise<void> {
  if (!profileChanges?.fields.includes("email") || nextEmail === undefined) return;
  if (await attendeeAddressIsTaken(tx, eventId, nextEmail, attendeeId)) {
    throw new TransactionResponseError(c.json({ error: "email_conflict" }, 409));
  }
}

/** Re-checks event capacity when a PATCH restores a previously non-admittable attendee to an
 * admittable status (capacity_reactivation), under the same advisory lock the create/check-in
 * paths use — returns the forced-admit detail for the audit log, or undefined when nothing
 * needed forcing (or no restore happened at all). The attendee takes a seat again and so does each of
 * their companions (a companion holds a seat only while the attendee is active), counted under the lock.
 * Throws a TransactionResponseError carrying the capacity response for the transaction's catch to surface. */
async function guardPatchCapacityRestore(
  c: Context,
  tx: Prisma.TransactionClient,
  eventId: string,
  attendeeId: string,
  existingStatus: string,
  statusChange: PatchAttendeeStatusChange,
): Promise<{ forced: true; capacity: number; current: number } | undefined> {
  if (!isCapacityReactivation(existingStatus, statusChange)) return undefined;
  await acquireEventCapacityLock(tx, eventId);
  const seatsNeeded = await countSeatsOfAttendee(tx, attendeeId);
  const capacityResult = await assertEventCapacityForIncoming(c, tx, eventId, seatsNeeded, { restoring: true });
  if (capacityResult instanceof Response) throw new TransactionResponseError(capacityResult);
  if (capacityResult && "forced" in capacityResult) return capacityResult;
  return undefined;
}

/** Any transition to a non-admittable status must not leave a stale admission behind —
 * restoring the pass later would otherwise resurrect a "checked in" state from before the
 * revoke without a new scan ever happening (PO review). isAdmittable() rather than a literal
 * "revoked" check so this still holds if the status enum this route accepts ever widens to
 * include "cancelled" (already a first-class AttendeeStatus, just not settable here yet).
 * `existingAdmittedAt` was read before the transaction started, so a concurrent request
 * (operator undo, another admin's revoke-check-in) may have already cleared it —
 * revokeCheckInMutation throws in that case; that's fine, there's nothing left to revoke, but it
 * must not abort the status change itself (bugbot). Uses the mutation-only helper (not
 * revokeCheckInTx) since this side-effect path builds its own response DTO and would otherwise
 * pay for an unused AttendeeCardDto build (event items, item states, notes, authors). Mutates
 * `result.row` in place so the caller's response DTO reflects the fresh admitted_at/updated_at. */
async function clearAdmissionOnNonAdmittableTransition(
  c: Context,
  tx: Prisma.TransactionClient,
  eventId: string,
  attendeeId: string,
  statusChange: PatchAttendeeStatusChange,
  existingAdmittedAt: Date | null,
  result: { row: { admitted_at: Date | null; updated_at: Date } },
): Promise<void> {
  if (statusChange === undefined || isAdmittable(statusChange) || !existingAdmittedAt) return;
  try {
    await revokeCheckInMutation({ eventId, attendeeId, audit: adminAuditFromContext(c) }, tx);
    // result.row was read before the clear above, and the mutation's own attendee update bumps
    // updated_at again (Attendee.updated_at is @updatedAt) — re-read both so the response DTO's
    // expected_updated_at stays valid for the client's next edit.
    const fresh = await tx.attendee.findUniqueOrThrow({
      where: { id: attendeeId },
      select: { admitted_at: true, updated_at: true },
    });
    result.row.admitted_at = fresh.admitted_at;
    result.row.updated_at = fresh.updated_at;
  } catch (err) {
    if (!(err instanceof UndoNotAllowedError)) throw err;
  }
}

/** Core PATCH transaction body: re-validates ticket_type/capacity under their advisory locks,
 * applies the CAS update, clears a stale admission on a non-admittable transition, and writes
 * one action-log entry per kind of change that actually happened. Extracted out of
 * `handlePatchEventAttendee` (as a plain named function, not an inline callback) so its own
 * Cognitive Complexity stays within limits. */
async function runPatchAttendeeTransaction(
  tx: Prisma.TransactionClient,
  ctx: {
    c: Context;
    eventId: string;
    attendeeId: string;
    existing: { status: string; admitted_at: Date | null };
    profileChanges: ReturnType<typeof computePatchChanges>;
    profilePatchEmail: string | undefined;
    profilePatchTicketType: string | null | undefined;
    rsvpChange: ReturnType<typeof computeRsvpChange>;
    statusChange: PatchAttendeeStatusChange;
    expectedUpdatedAt: Date;
    updateData: Prisma.AttendeeUpdateInput;
  },
): Promise<Prisma.AttendeeGetPayload<{ select: typeof ATTENDEE_DETAIL_SELECT }>> {
  const {
    c,
    eventId,
    attendeeId,
    existing,
    profileChanges,
    profilePatchEmail,
    profilePatchTicketType,
    rsvpChange,
    statusChange,
    expectedUpdatedAt,
    updateData,
  } = ctx;

  await guardPatchEmailChange(c, tx, eventId, attendeeId, profileChanges, profilePatchEmail);
  await guardPatchTicketTypeChange(c, tx, eventId, profileChanges, profilePatchTicketType);

  const restoreCapacityForced = await guardPatchCapacityRestore(
    c,
    tx,
    eventId,
    attendeeId,
    existing.status,
    statusChange,
  );

  const result = await optimisticAttendeeUpdate(tx, {
    id: attendeeId,
    expectedUpdatedAt,
    data: updateData,
    select: ATTENDEE_DETAIL_SELECT,
  });

  if (isStaleWrite(result)) throw new StaleWriteError();

  await clearAdmissionOnNonAdmittableTransition(
    c,
    tx,
    eventId,
    attendeeId,
    statusChange,
    existing.admitted_at,
    result,
  );

  if (rsvpChange) {
    await writeActionLog(tx, {
      event_id: eventId,
      attendee_id: attendeeId,
      action_type: "rsvp_status_changed",
      audit: adminAuditFromContext(c),
      metadata: {
        from: rsvpChange.from,
        to: rsvpChange.to,
        source: "admin",
      },
    });
  }

  if (profileChanges) {
    await writeActionLog(tx, {
      event_id: eventId,
      attendee_id: attendeeId,
      action_type: "attendee_edited",
      audit: adminAuditFromContext(c),
      metadata: { fields: profileChanges.fields, field_changes: profileChanges.valueChanges },
    });
  }

  if (statusChange !== undefined) {
    await writeActionLog(tx, {
      event_id: eventId,
      attendee_id: attendeeId,
      action_type: statusChange === "revoked" ? "pass_revoked" : "pass_restored",
      audit: adminAuditFromContext(c),
      metadata: {
        previous_status: existing.status,
        ...(restoreCapacityForced
          ? {
              forced: true,
              capacity: restoreCapacityForced.capacity,
              current: restoreCapacityForced.current,
            }
          : {}),
      },
    });
  }

  return result.row;
}

/** Maps a thrown error from the PATCH transaction to its HTTP response — extracted from
 * `handlePatchEventAttendee`'s catch block. */
function patchAttendeeErrorResponse(c: Context, err: unknown): Response {
  if (err instanceof TransactionResponseError) return err.response;
  if (err instanceof StaleWriteError) {
    return c.json({ error: "stale_write" }, 409);
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    return c.json({ error: "email_conflict" }, 409);
  }
  console.error("handlePatchEventAttendee failed:", err);
  return c.json({ error: "server error" }, 500);
}

/** PATCH /api/admin/events/:eventId/attendees/:id */
export async function handlePatchEventAttendee(c: Context, db: PrismaClient): Promise<Response> {
  const attendeeContextOrRes = await requireManagedEventAttendee(c, db);
  if (attendeeContextOrRes instanceof Response) return attendeeContextOrRes;
  const { attendee: existing, attendeeId, eventId } = attendeeContextOrRes;

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid json" }, 400);
  }

  const parsed = patchAttendeeSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "validation_failed" }, 400);
  }

  const {
    expected_updated_at: expectedUpdatedAtRaw,
    rsvp_status: patchRsvp,
    status: patchStatus,
    notify_guest: notifyGuest,
    ...profilePatch
  } = parsed.data;

  let allowedFields: EventItemContent[] | undefined;
  async function loadAllowedFieldsOnce(): Promise<EventItemContent[]> {
    allowedFields ??= await loadEventCustomDataFields(db, eventId);
    return allowedFields;
  }

  const profilePatchError = await validateAndNormalizeProfilePatch(existing, profilePatch, loadAllowedFieldsOnce);
  if (profilePatchError) return c.json(profilePatchError, 400);

  const profileChanges = computePatchChanges(existing, profilePatch);
  const rsvpChange = computeRsvpChange(existing.rsvp_status, patchRsvp);
  const statusChange = computeStatusChange(existing.status, patchStatus);

  if (!profileChanges && !rsvpChange && !statusChange) {
    const dto = await buildAttendeeDetailDto(db, eventId, existing);
    return c.json(dto);
  }

  const requirementsError = await assertPatchCustomDataRequirements(
    existing,
    profileChanges,
    rsvpChange,
    loadAllowedFieldsOnce,
  );
  if (requirementsError) return c.json(requirementsError, 400);

  const expectedUpdatedAtResult = parseExpectedUpdatedAt(expectedUpdatedAtRaw);
  if (!(expectedUpdatedAtResult instanceof Date)) return c.json(expectedUpdatedAtResult, 400);
  const expectedUpdatedAt = expectedUpdatedAtResult;

  const updateData = buildPatchUpdateData(profileChanges, rsvpChange, statusChange);

  try {
    const operation = (tx: Prisma.TransactionClient) => runPatchAttendeeTransaction(tx, {
      c,
      eventId,
      attendeeId,
      existing,
      profileChanges,
      profilePatchEmail: profilePatch.email,
      profilePatchTicketType: profilePatch.ticket_type,
      rsvpChange,
      statusChange,
      expectedUpdatedAt,
      updateData,
    });
    const updated = isCapacityReactivation(existing.status, statusChange)
      ? await runEventCapacityTransaction(db, eventId, (tx) =>
        guardPatchTicketTypeChange(c, tx, eventId, profileChanges, profilePatch.ticket_type), operation)
      : await db.$transaction(operation);

    // Queued as soon as the status is saved, before anything about the wallet pass: nothing that goes wrong after the save may cost the
    // guest the email staff asked for. It is before the answer is built too, so the delivery shows in the history the answer carries.
    // The pass is revoked whatever comes of it.
    const guestNotice = await guestNoticeOutcome(c, db, eventId, attendeeId, statusChange, notifyGuest);

    let walletPass = updated.wallet_pass;
    let walletPassMaybeStale = false;
    if (statusChange !== undefined) {
      await syncWalletPassOnStatusChangeBestEffort(db, eventId, attendeeId, statusChange);
      walletPassMaybeStale = true;
    }
    if (profileChanges?.fields.some((field) => WALLET_RELEVANT_ATTENDEE_FIELD_SET.has(field))) {
      await pushWalletUpdateOnAttendeeChangeBestEffort(
        db,
        c,
        eventId,
        attendeeId,
        profileChanges.fields,
        statusChange === "revoked",
      );
      walletPassMaybeStale = true;
    }
    if (walletPassMaybeStale) {
      // Either cascade above runs after `updated` was already selected inside the transaction,
      // and may have just changed the pass's status/last_synced_at/urls - re-read it fresh rather
      // than serializing the pre-cascade snapshot below, or the response (and whatever
      // setDetail(response) installs client-side) shows stale wallet data until a manual reload
      // (CodeRabbit review, extended to the field-change push above).
      walletPass = await db.walletPass.findUnique({
        where: { attendee_id: attendeeId },
        select: ATTENDEE_DETAIL_SELECT.wallet_pass.select,
      });
    }

    const dto = await buildAttendeeDetailDto(db, eventId, { ...updated, wallet_pass: walletPass });
    return c.json(withGuestNotice(dto, guestNotice));
  } catch (err) {
    return patchAttendeeErrorResponse(c, err);
  }
}

/** Writes the central admin audit row (Instance Settings → Audit log) for an attendee lifecycle
 * event - factors out the actor/session/ip/timezone boilerplate shared by every call site below
 * (SonarCloud duplication). See the note on attendee_erased below for why these events need a
 * record outside the attendee's own (deletable) AttendeeActionLog trail. */
export async function writeAttendeeLifecycleAuditLog(
  tx: Prisma.TransactionClient,
  c: Context,
  audit: OpsAuditContext,
  organizationId: string | null,
  actionType: string,
  metadata: Record<string, unknown>,
): Promise<void> {
  await writeAdminAuditLog(tx, {
    organizationId,
    actorUserId: audit.operator ?? c.get("auth").userId,
    sessionId: audit.sessionId,
    ip: audit.ip,
    timezone: audit.timezone,
    actionType,
    metadata,
  });
}

/** A wallet pass at the provider: whose it is and the provider's id for it. */
export type ProviderPassTarget = { attendeeId: string; providerPassId: string };

/** The wallet provider an event's passes are deleted at: resolved from the event's credentials alone, never gated on
 * its wallet_enabled toggle (see deleteProviderPassesBestEffort). Null when the event is gone or has no credentials
 * that can be used. */
async function resolveEventProviderForDelete(db: PrismaClient, eventId: string): Promise<WalletPassProvider | null> {
  const event = await db.event.findUnique({
    where: { id: eventId },
    select: {
      wallet_template_id: true,
      wallet_api_key_enc: true,
      wallet_field_mapping: true,
    },
  });
  if (!event) return null;
  return resolveConfiguredWalletProvider({
    walletTemplateId: event.wallet_template_id,
    walletApiKeyEnc: event.wallet_api_key_enc,
    walletFieldMapping: parseWalletFieldMapping(event.wallet_field_mapping),
  });
}

/** Deletes the given passes at the event's wallet provider (e.g. PassCreator), best effort, and
 * returns the provider ids it deleted. An external network call has no place inside a Prisma
 * transaction, so callers run it before or after theirs; a provider failure here is logged (ids
 * only) and never thrown, same posture as the other best-effort external calls in this file.
 * No-op when the event's credentials are unconfigured - but NOT gated on the event's
 * wallet_enabled toggle, unlike every other resolveWalletProvider call site: that flag only
 * governs whether new passes get issued, and erasure must still delete whatever already exists at
 * the provider even after issuance has since been turned off (CodeRabbit review - the local
 * WalletPass row's provider_pass_id, the only way to ever reach it again, is gone the moment the
 * caller's own transaction removes the row, permanently orphaning attendee PII there, GDPR).
 * Hence resolveConfiguredWalletProvider, which resolves from the event's credentials alone. */
export async function deleteProviderPassesBestEffort(
  db: PrismaClient,
  eventId: string,
  targets: readonly ProviderPassTarget[],
): Promise<Set<string>> {
  const deleted = new Set<string>();
  if (targets.length === 0) return deleted;
  const provider = await resolveEventProviderForDelete(db, eventId);
  if (!provider) return deleted;

  for (const batch of chunk([...targets], BULK_CHECKIN_CONCURRENCY)) {
    const settled = await Promise.allSettled(batch.map((pass) => provider.deletePass(pass.providerPassId))); // NOSONAR - batches run one after another on purpose: concurrency is capped by BULK_CHECKIN_CONCURRENCY
    for (const [index, outcome] of settled.entries()) {
      if (outcome.status === "fulfilled") {
        deleted.add(batch[index]!.providerPassId);
        continue;
      }
      console.error("wallet pass delete (erasure) failed:", { reason: walletFailureCode(outcome.reason) });
      recordSystemLog({
        level: "error",
        source: "admin",
        message: "wallet_pass_erasure_delete_failed",
        fields: { eventId, attendeeId: batch[index]!.attendeeId },
      });
    }
  }
  return deleted;
}

/** Best-effort GDPR erasure of the given attendees' wallet passes at the provider. Runs ahead of
 * the DB transaction below - an external network call has no place inside a Prisma transaction -
 * and never blocks attendee erasure: a provider failure here is logged and local erasure
 * proceeds regardless (see deleteProviderPassesBestEffort). The `attendee: { event_id: eventId }`
 * relation filter keeps this correctly scoped even before the caller's own event-ownership check
 * has run - an id belonging to a different event simply matches no row. A pass PR 3's "Remove
 * from provider" already removed has nothing left to delete at the provider and is left out, as
 * is a row with no provider_pass_id yet. Returns the provider ids it deleted. */
export async function deleteWalletPassesBestEffort(
  db: PrismaClient,
  eventId: string,
  attendeeIds: readonly string[],
): Promise<Set<string>> {
  const passes = await db.walletPass.findMany({
    where: {
      attendee_id: { in: attendeeIds as string[] },
      provider_pass_id: { not: null },
      provider_removed_at: null,
      attendee: { event_id: eventId },
    },
    select: { attendee_id: true, provider_pass_id: true },
  });
  return deleteProviderPassesBestEffort(
    db,
    eventId,
    passes.map((pass) => ({ attendeeId: pass.attendee_id, providerPassId: pass.provider_pass_id! })),
  );
}

/** What deleting passes by the id reserved for them came to. */
export type UntrackedDeleteOutcome = {
  /** The ids the provider answered for: every pass under the id was deleted, and there is none left. Keyed by the id,
   * not by the attendee, like the provider ids of deleteWalletPassesBestEffort: a row whose reserved id was rewritten
   * after the answer (a creating request wrote the current one) holds another id, and is asked about again. */
  answered: Set<string>;
  /** The ids it could not answer for, each with its attendee and the failure code. Also keyed by the id: the id a
   * failed delete asked about may no longer be on the row when the removal commits, and is still asked about. */
  failed: Map<string, UntrackedFailure>;
};

/** An id the provider could not answer for: the attendee it belongs to, and why. */
export type UntrackedFailure = { attendeeId: string; code: string };

const noUntrackedOutcome = (): UntrackedDeleteOutcome => ({ answered: new Set(), failed: new Map() });

/** Asks the provider to delete each pass by the id reserved for it, in batches of BULK_CHECKIN_CONCURRENCY, one batch
 * after the other (the cap of deleteProviderPassesBestEffort, so a bulk removal makes no more calls at a time than it
 * did). More than one pass can sit under one id (two creations at once can both succeed), so each id is asked about
 * until the provider has none (deletePassesUnder, the loop of the erasure's follow-up): an id with no pass costs one call,
 * one pass three. A provider failure never throws and is not logged here: it lands in `failed`, and the caller says what
 * is still there, once (see reportUntrackedDeleteFailures). */
export async function deleteUntrackedPassesAtProvider(
  provider: WalletPassProvider,
  targets: readonly RemoveUntrackedWalletTarget[],
): Promise<UntrackedDeleteOutcome> {
  const outcome = noUntrackedOutcome();
  for (const batch of chunk([...targets], BULK_CHECKIN_CONCURRENCY)) {
    const settled = await Promise.allSettled(batch.map((pass) => deletePassesUnder(provider, pass.userProvidedId))); // NOSONAR - batches run one after another on purpose: concurrency is capped by BULK_CHECKIN_CONCURRENCY
    for (const [index, result] of settled.entries()) {
      const { attendeeId, userProvidedId } = batch[index]!;
      if (result.status === "fulfilled") outcome.answered.add(userProvidedId);
      else outcome.failed.set(userProvidedId, { attendeeId, code: walletFailureCode(result.reason) });
    }
  }
  return outcome;
}

/** deleteUntrackedPassesAtProvider at the event's own provider, best effort like deleteProviderPassesBestEffort: no
 * call, and nothing answered or failed, when there is nothing to delete or the event has no credentials to use. */
export async function deleteUntrackedProviderPassesBestEffort(
  db: PrismaClient,
  eventId: string,
  targets: readonly RemoveUntrackedWalletTarget[],
): Promise<UntrackedDeleteOutcome> {
  if (targets.length === 0) return noUntrackedOutcome();
  const provider = await resolveEventProviderForDelete(db, eventId);
  if (!provider) return noUntrackedOutcome();
  return deleteUntrackedPassesAtProvider(provider, targets);
}

/** The passes of the given attendees that the provider may hold although their rows have no provider id, deleted at
 * the provider by the id reserved for them (see PASS_ROW_STILL_AT_PROVIDER: a row with only that id, or a failed
 * creation with no id), before the removal's transaction takes the rows away. deleteWalletPassesBestEffort does the
 * rows that have the provider's id. An attendee with no such row costs no provider call. The same relation filter as
 * there keeps it scoped to the event. */
export async function deleteUntrackedWalletPassesBestEffort(
  db: PrismaClient,
  eventId: string,
  attendeeIds: readonly string[],
): Promise<UntrackedDeleteOutcome> {
  const passes = await db.walletPass.findMany({
    where: {
      AND: [PASS_ROW_STILL_AT_PROVIDER, { provider_pass_id: null }],
      attendee_id: { in: attendeeIds as string[] },
      attendee: { event_id: eventId },
    },
    select: { attendee_id: true, user_provided_id: true },
  });
  return deleteUntrackedProviderPassesBestEffort(
    db,
    eventId,
    passes.map((pass) => ({ attendeeId: pass.attendee_id, userProvidedId: reservedPassId(eventId, pass) })),
  );
}

/** One line for a whole removal, however many passes are still at the provider (a bulk removal carries up to 100
 * attendees when the event has wallet credentials, and a line for each would push the rest out of the System logs). A
 * removed attendee leaves no row, so this line is the only record of whose pass stands: every id is named, and the pass
 * is found at the provider by its User provided ID, `admitto:<event id>:<attendee id>` (or the id in `reservedIds`, for
 * a row that held another). Ids and failure codes only. */
function reportUntrackedDeleteFailures(eventId: string, failed: ReadonlyMap<string, UntrackedFailure>): void {
  if (failed.size === 0) return;
  // An attendee is named once, whichever of their ids failed, but every failure code is kept: the ids of one attendee
  // can fail for different reasons, and this line is the record of why.
  const attendeeIds = [...new Set([...failed.values()].map(({ attendeeId }) => attendeeId))];
  const codes = [...new Set([...failed.values()].map(({ code }) => code))];
  // The attendee ids give the usual id, `admitto:<event id>:<attendee id>`. An id that a row held and that is not that one
  // is the only way to find its pass once the row is gone, so it is named too.
  const otherIds = [...failed.entries()]
    .filter(([id, { attendeeId }]) => id !== walletUserProvidedId(eventId, attendeeId))
    .map(([id]) => id);
  emitSystemLog("admin", "error", "wallet_pass_erasure_delete_failed", {
    eventId,
    failed: attendeeIds.length,
    codes: codes.join(","),
    attendeeIds: attendeeIds.join(","),
    ...(otherIds.length > 0 ? { reservedIds: otherIds.join(",") } : {}),
  });
}

/** After a removal has committed: asks the provider again for the ids it has not answered for, and says in one line which
 * are still at the provider after that. Those are the ids `removeAttendees` read off the rows it deleted that the first
 * delete did not answer for (it failed, or the id was reserved or rewritten after that delete had read the rows), and
 * the ids the first delete failed for that a creating request has since replaced on a row this removal deleted (the
 * pass under the old id is still the person's). An id of an attendee this removal did not delete (a request running at
 * the same moment removed them) is that request's. Never throws: the removal is done, and a failure here only leaves
 * passes at the provider. */
export async function deleteUntrackedPassesAfterRemoval(
  db: PrismaClient,
  eventId: string,
  removal: Pick<RemoveAttendeesResult, "removedIds" | "untrackedWalletTargets">,
  before: UntrackedDeleteOutcome,
): Promise<void> {
  const retry = new Map<string, RemoveUntrackedWalletTarget>();
  for (const target of removal.untrackedWalletTargets) {
    if (!before.answered.has(target.userProvidedId)) retry.set(target.userProvidedId, target);
  }
  // The attendees this removal deleted, whatever their rows had become by then: a row that a creating request has since
  // given a provider id of its own is no longer one of the untracked targets, and the id the first delete failed for is
  // still asked about.
  const removedAttendees = new Set(removal.removedIds);
  for (const [userProvidedId, { attendeeId }] of before.failed) {
    if (removedAttendees.has(attendeeId)) retry.set(userProvidedId, { attendeeId, userProvidedId });
  }
  const leftover = [...retry.values()];
  let failed: ReadonlyMap<string, UntrackedFailure>;
  try {
    failed = (await deleteUntrackedProviderPassesBestEffort(db, eventId, leftover)).failed;
  } catch (err) {
    const code = walletFailureCode(err);
    failed = new Map(leftover.map((target) => [target.userProvidedId, { attendeeId: target.attendeeId, code }]));
  }
  reportUntrackedDeleteFailures(eventId, failed);
}

/** isWalletAddClosed for an event row as Prisma returns it. */
function isEventWalletAddClosed(event: {
  date: Date;
  event_hours_start: string | null;
  event_hours_end: string | null;
  timezone: string;
  archived_at: Date | null;
}): boolean {
  return isWalletAddClosed({
    date: event.date,
    eventHoursStart: event.event_hours_start,
    eventHoursEnd: event.event_hours_end,
    timezone: event.timezone,
    archivedAt: event.archived_at,
  });
}

/** Best-effort void/restore of an attendee's wallet pass at the provider to match a revoke/
 * restore of their Admitto pass status - previously these could drift apart (revoking someone's
 * pass on our side left their wallet pass showing as valid, PO review 2026-08-13). No-op when
 * wallet isn't configured, the attendee has no WalletPass row, or the pass is already in the
 * target state (a bulk selection can include attendees a previous action already touched). Runs
 * after the caller's own DB transaction has committed - an external network call has no place
 * inside one, same posture as deleteWalletPassesBestEffort above. Never throws, the reads before
 * the provider included: the status is saved by then, and a wallet lookup that fails must not turn
 * the revoke into an error answer or cost the guest the email staff asked for. */
async function syncWalletPassOnStatusChangeBestEffort(
  db: PrismaClient,
  eventId: string,
  attendeeId: string,
  statusChange: "revoked" | "registered",
): Promise<void> {
  try {
    await syncWalletPassOnStatusChange(db, eventId, attendeeId, statusChange);
  } catch (err) {
    console.error(`wallet pass ${statusChange} cascade failed:`, { reason: walletFailureCode(err) });
    recordSystemLog({
      level: "error",
      source: "admin",
      message: "wallet_pass_status_cascade_failed",
      fields: { eventId, attendeeId, statusChange },
    });
  }
}

/** The reads and the provider command of syncWalletPassOnStatusChangeBestEffort, which catches what they throw. */
async function syncWalletPassOnStatusChange(
  db: PrismaClient,
  eventId: string,
  attendeeId: string,
  statusChange: "revoked" | "registered",
): Promise<void> {
  const [event, walletPass] = await Promise.all([
    db.event.findUnique({
      where: { id: eventId },
      select: {
        wallet_enabled: true,
        wallet_template_id: true,
        wallet_api_key_enc: true,
        date: true,
        event_hours_start: true,
        event_hours_end: true,
        timezone: true,
        archived_at: true,
      },
    }),
    db.walletPass.findUnique({
      where: { attendee_id: attendeeId },
      select: {
        provider_pass_id: true,
        status: true,
        provider_removed_at: true,
        expires_at: true,
        attendee: { select: { erased_at: true } },
      },
    }),
  ]);
  if (!event || !walletPass?.provider_pass_id) return;
  // The pass of an erased attendee is deleted at the provider by the erasure, never voided or
  // restored: a restore would make a pass valid again that is about to go.
  if (walletPass.attendee.erased_at) return;
  // Nothing left at the provider to void or restore for a removed pass.
  if (walletPass.provider_removed_at) return;
  // Same rule as the Restore route: a pass is never made valid again once the event is over, or
  // once its own canonical expiry (plan v4.2 step 6) has passed.
  if (statusChange === "registered" && isEventWalletAddClosed(event)) return;
  if (statusChange === "registered" && walletPass.expires_at && walletPass.expires_at.getTime() <= Date.now()) return;
  if (statusChange === "revoked" && walletPass.status !== "active") return;
  if (statusChange === "registered" && walletPass.status !== "voided") return;

  const provider = resolveWalletProvider({
    walletEnabled: event.wallet_enabled,
    walletTemplateId: event.wallet_template_id,
    walletApiKeyEnc: event.wallet_api_key_enc,
    walletFieldMapping: null,
  });
  if (!provider) return;

  await commandWalletPassStatusCascade(db, attendeeId, walletPass.provider_pass_id, provider, statusChange);
}

/** The provider command of syncWalletPassOnStatusChangeBestEffort and the write back of its result.
 * The reads before it were plain queries, which do not wait for an erasure that is still open and
 * show the attendee as they were before it began, so the last check before the provider is called
 * takes the attendee's row lock, like the wallet routes do (`requireAttendeeStillLive`). The result
 * is written back under that lock and only onto a pass that is still there: an erasure that
 * committed while the provider call was in flight has already cleared the row's links, and the
 * outcome (attendee erased, pass removed meanwhile) is not an error here. */
async function commandWalletPassStatusCascade(
  db: PrismaClient,
  attendeeId: string,
  providerPassId: string,
  provider: WalletPassProvider,
  statusChange: "revoked" | "registered",
): Promise<void> {
  if (!(await attendeeIsLive(db, attendeeId))) return;

  if (statusChange === "revoked") {
    await provider.voidPass(providerPassId);
  } else {
    await provider.restorePass(providerPassId);
  }
  const data: Prisma.WalletPassUpdateManyMutationInput =
    statusChange === "revoked"
      ? { status: "voided", voided_at: new Date(), provider_commanded_at: new Date(), last_error_code: null }
      : { status: "active", voided_at: null, provider_commanded_at: new Date(), last_error_code: null };
  await db.$transaction((tx) => updateWalletPassUnlessRemoved(tx, attendeeId, data));
}

/** Set form of the shared WALLET_RELEVANT_ATTENDEE_FIELDS list (packages/shared), for the O(1)
 * `.has()` lookup below - only these are worth an automatic push to an already-issued pass; a
 * patch that touches only, say, custom_data or RSVP never reaches
 * pushWalletUpdateOnAttendeeChangeBestEffort below. */
const WALLET_RELEVANT_ATTENDEE_FIELD_SET: ReadonlySet<string> = new Set(WALLET_RELEVANT_ATTENDEE_FIELDS);

/** Best-effort: pushes the attendee's current name/ticket type/event details to their
 * already-issued *active* wallet pass whenever a save changes one of
 * WALLET_RELEVANT_ATTENDEE_FIELD_SET above - the attendee-scoped counterpart of
 * event-settings-routes.ts's own pushWalletUpdatesBestEffort for the event's basic fields. A
 * single attendee is one PassCreator call, cheap enough to push synchronously rather than through
 * the wallet_push job system built for the event-wide/bulk triggers. Only an *active* pass is
 * pushed - a voided one shows its void state regardless, so refreshing its content isn't useful
 * background work (same reasoning as the event-wide push's own status: "active" filter). Runs
 * after the caller's own DB transaction has committed, same posture as
 * syncWalletPassOnStatusChangeBestEffort above.
 *
 * `justVoidedThisRequest` overrides the active-only gate: when the very same PATCH also set
 * status: revoked, syncWalletPassOnStatusChangeBestEffort above already flipped the pass to
 * voided before this function re-reads it, so the plain active check would silently drop the
 * content change instead of just skipping a no-op push. updatePass only ever touches content,
 * never the voided flag (see reissueOneWalletPass), so pushing here is safe and keeps the pass
 * accurate for whenever it's later restored, rather than leaving stale name/company/etc. behind
 * for a status-only restore to (not) fix (bot review, Codex).
 *
 * Self-gates on `changedFields` (bot review) rather than trusting the caller to have already
 * filtered - the call site below also checks this first to skip the call (and the response's
 * wallet_pass re-read) entirely on a no-op-for-wallet-purposes patch, but a future caller must
 * not be able to reintroduce an unconditional push just by skipping that pre-check. Everything
 * after the guard, including the two lookups the reissue itself depends on, is inside the
 * try/catch - a transient DB error here must be swallowed the same as a PassCreator failure,
 * never surfaced as a 500 for an attendee edit that already committed (bot review). */
async function pushWalletUpdateOnAttendeeChangeBestEffort(
  db: PrismaClient,
  c: Context,
  eventId: string,
  attendeeId: string,
  changedFields: readonly string[],
  justVoidedThisRequest: boolean,
): Promise<void> {
  if (!changedFields.some((field) => WALLET_RELEVANT_ATTENDEE_FIELD_SET.has(field))) return;

  try {
    const [event, walletPass] = await Promise.all([
      db.event.findUnique({
        where: { id: eventId },
        select: {
          wallet_enabled: true,
          wallet_template_id: true,
          wallet_api_key_enc: true,
          wallet_field_mapping: true,
        },
      }),
      db.walletPass.findUnique({
        where: { attendee_id: attendeeId },
        select: { provider_pass_id: true, status: true, provider_removed_at: true },
      }),
    ]);
    if (!event || !walletPass?.provider_pass_id) return;
    // A pass removed at the provider no longer exists there: nothing to update, and the
    // "just voided by this request" override below must not reach it either.
    if (walletPass.provider_removed_at) return;
    if (walletPass.status !== "active" && !justVoidedThisRequest) return;

    const walletFieldMapping = parseWalletFieldMapping(event.wallet_field_mapping);
    // Only worth reissuing when at least one of the actually-changed fields reaches the pass -
    // same reasoning as event-settings-routes.ts's own walletRelevantEventFieldsChanged. An
    // attendee field with no template Additional Property pointed at it (e.g. `department` on a
    // template that doesn't map it) cannot change any issued pass.
    if (!changedFields.some((field) => isWalletFieldMappingRelevant(field, ATTENDEE_FIELD_PLACEHOLDERS, walletFieldMapping))) {
      return;
    }

    const provider = resolveWalletProvider({
      walletEnabled: event.wallet_enabled,
      walletTemplateId: event.wallet_template_id,
      walletApiKeyEnc: event.wallet_api_key_enc,
      walletFieldMapping,
    });
    if (!provider) return;

    await reissueOneWalletPass(
      db,
      eventId,
      { attendeeId, providerPassId: walletPass.provider_pass_id },
      provider,
      adminAuditFromContext(c),
    );
  } catch (err) {
    console.error("wallet attendee-change push failed:", { reason: walletFailureCode(err) });
    recordSystemLog({
      level: "error",
      source: "admin",
      message: "wallet_attendee_change_push_failed",
      fields: { eventId, attendeeId },
    });
  }
}

/** One row's computed bulk write, shared by every "assign one field to every selected
 * attendee" endpoint below: the value this row held for the field being changed *before* this
 * request — the per-row CAS key `applyBulkAttendeeChanges` re-validates at write time, so a
 * concurrent edit (e.g. the single-attendee PATCH) that changes it first isn't silently
 * clobbered and doesn't get a log entry recording a "from" value the row no longer actually
 * held (code review, PR #569) — and the audit-log metadata to record for it. `null` means the
 * row is already at the target value. */
type BulkFieldChange = { oldValue: string | null; metadata: Record<string, unknown> };

function computeTicketTypeChange(existingTicketType: string | null, target: string): BulkFieldChange | null {
  if (existingTicketType === target) return null;
  return {
    oldValue: existingTicketType,
    metadata: { fields: ["ticket_type"], field_changes: { ticket_type: { from: existingTicketType, to: target } } },
  };
}

/** Diffs already-fetched owned rows against a target, writes only the ones that actually
 * change, logs one entry per changed row, and reports updated/already-set/conflict counts for
 * the bulk bar's toast — the part of a "plain bulk field write" endpoint that's genuinely
 * identical regardless of which field is being assigned (bot review: bulk-ticket-type and
 * bulk-rsvp had independently duplicated this whole tail end). The write itself is a single
 * per-row-conditional `UPDATE ... FROM (VALUES ...)` statement, not a blanket `id IN (...)`
 * updateMany: one round trip regardless of selection size (up to BULK_SEND_LIMIT), keyed on
 * each row's own `oldValue` above, so a row a concurrent write changes in the window between
 * the caller's findMany and this statement is left untouched instead of overwritten (code
 * review, PR #569) — mirrors removeAttendees's DELETE ... RETURNING (packages/tickets) for
 * the same "report exactly which rows this statement actually touched" reason. Each caller still
 * does its own findMany (own select) and any pre-transaction validation/locking (e.g. the
 * ticket-type catalog lock) before calling this, and supplies the SET clause and target column
 * for its own field (`write` below) since those genuinely differ per caller. */
async function applyBulkAttendeeChanges<Row extends { id: string }>(
  tx: Prisma.TransactionClient,
  eventId: string,
  owned: Row[],
  computeChange: (row: Row) => BulkFieldChange | null,
  actionType: string,
  audit: OpsAuditContext,
  write: {
    /** Quoted column identifier the per-row CAS re-validates, e.g. `Prisma.raw('"ticket_type"')`. */
    column: Prisma.Sql;
    setClause: Prisma.Sql;
  },
): Promise<{ updatedCount: number; alreadySetCount: number; conflictCount: number; updatedIds: string[] }> {
  const changes: Array<{ id: string; oldValue: string | null; metadata: Record<string, unknown> }> = [];
  for (const row of owned) {
    const change = computeChange(row);
    if (change) changes.push({ id: row.id, oldValue: change.oldValue, metadata: change.metadata });
  }
  if (changes.length === 0) {
    return { updatedCount: 0, alreadySetCount: owned.length, conflictCount: 0, updatedIds: [] };
  }

  // The rows are locked in id order first (lockAttendeesForUpdate orders them in SQL), like an
  // erasure does: the UPDATE below locks them in plan order, and two statements locking the same
  // people in different orders can deadlock.
  await lockAttendeesForUpdate(tx, eventId, changes.map((x) => x.id));
  const values = Prisma.join(changes.map((x) => Prisma.sql`(${x.id}::text, ${x.oldValue}::text)`));
  // IS NOT DISTINCT FROM (not =) — a null-safe equality that correlates a NULL oldValue
  // correctly (a plain `=` never matches NULL = NULL) and behaves identically to `=` for a
  // non-nullable column, so there's no separate flag to get wrong per caller (bot review: a
  // caller could otherwise pass the wrong nullability for its own column and silently miscount).
  const updated = await tx.$queryRaw<{ id: string }[]>`
    UPDATE "Attendee" AS t
    SET ${write.setClause}
    FROM (VALUES ${values}) AS v(id, old_value)
    WHERE t.id = v.id AND t.event_id = ${eventId} AND t.erased_at IS NULL AND t.${write.column} IS NOT DISTINCT FROM v.old_value
    RETURNING t.id
  `;
  const updatedIds = new Set(updated.map((r) => r.id));
  const succeeded = changes.filter((x) => updatedIds.has(x.id));

  // Only for rows the CAS above actually touched — a row that lost the race never got this
  // write, so logging it here would fabricate a "from" value the row didn't hold at write time.
  if (succeeded.length > 0) {
    await writeActionLogMany(tx, {
      event_id: eventId,
      action_type: actionType,
      audit,
      entries: succeeded.map((x) => ({ attendee_id: x.id, metadata: x.metadata })),
    });
  }

  return {
    updatedCount: succeeded.length,
    alreadySetCount: owned.length - changes.length,
    conflictCount: changes.length - succeeded.length,
    updatedIds: succeeded.map((x) => x.id),
  };
}

const bulkTicketTypeBodySchema = z
  .object({
    attendeeIds: z.array(z.string().max(128)).min(1).max(BULK_SEND_LIMIT),
    ticket_type: z.string().trim().min(1).max(100),
  })
  .strict();

/** POST /api/admin/events/:eventId/attendees/bulk-ticket-type — assign one catalog ticket type
 * to every selected attendee at once, from the Attendees list's row-selection bulk bar. No
 * expected_updated_at from the client (unlike the single-attendee PATCH) — the list reloads
 * after the action and re-applying the same type is harmless — but `applyBulkAttendeeChanges`'s
 * write is still a per-row CAS on the exact ticket_type value read below, not a blanket write:
 * see its own doc comment. Ids that don't belong to this event are silently ignored, matching
 * bulk remove/check-in. Catalog membership is validated once inside the transaction, under the
 * same advisory lock ticket-type DELETE takes (TOCTOU — same rationale as the single-attendee
 * PATCH), so the picked type can't be deleted out from under the write between the picker
 * opening and submit. Rows that already have the target type are left untouched (no updated_at
 * bump, no log entry) and reported back as alreadySetCount; rows that lost the race against a
 * concurrent write are also left untouched and reported back as conflictCount, both for the
 * toast breakdown. */
export async function handleBulkTicketTypeEventAttendees(
  c: Context,
  db: PrismaClient,
): Promise<Response> {
  const eventIdOrRes = requireEventId(c);
  if (eventIdOrRes instanceof Response) return eventIdOrRes;
  const eventId = eventIdOrRes;

  const forbidden = await assertEventManageAccess(c, db, eventId);
  if (forbidden) return forbidden;

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid json" }, 400);
  }
  const parsed = bulkTicketTypeBodySchema.safeParse(body);
  if (!parsed.success) return c.json({ error: "validation_failed" }, 400);
  const { attendeeIds, ticket_type } = parsed.data;

  try {
    const { updatedIds, ...counts } = await db.$transaction(async (tx) => {
      await acquireEventTicketTypesLock(tx, eventId);
      const ticketTypeError = await validateTicketTypeCatalog(tx, eventId, ticket_type);
      if (ticketTypeError) throw new TransactionResponseError(c.json(ticketTypeError, 400));

      const owned = await tx.attendee.findMany({
        where: { id: { in: attendeeIds }, event_id: eventId, erased_at: null },
        select: { id: true, ticket_type: true },
      });
      return applyBulkAttendeeChanges(
        tx,
        eventId,
        owned,
        (a) => computeTicketTypeChange(a.ticket_type, ticket_type),
        "attendee_edited",
        adminAuditFromContext(c),
        {
          column: Prisma.raw('"ticket_type"'),
          setClause: Prisma.sql`ticket_type = ${ticket_type}, updated_at = NOW()`,
        },
      );
    });

    // Best-effort - ticket_type is wallet-content-relevant (ticketTypeLabel) whenever the event's
    // wallet_field_mapping actually points a PassCreator field at it (isWalletFieldMappingRelevant
    // - a template with no field mapped to ticket_type never renders it, so enqueueing there would
    // be a no-op push); any row this write actually changed is a candidate once that's true -
    // enqueueWalletPushJob itself re-checks which ones still have an active WalletPass and no-ops
    // entirely when none do. Outside the transaction above: job creation doesn't need atomicity
    // with the ticket_type write, and an event lookup failure here must not roll back a change
    // that already committed. Caught separately from the transaction (bot review): the ticket_type
    // write already succeeded at this point, so a transient failure here must still report that
    // success, not a blanket 500 - a 500 would make the operator retry, find every row already at
    // the target type (zero updatedIds on the retry), and silently never get a replacement wallet
    // push queued.
    let walletPushJobId: string | null = null;
    try {
      const event = await db.event.findUnique({
        where: { id: eventId },
        select: { organization_id: true, wallet_field_mapping: true },
      });
      if (
        event &&
        isWalletFieldMappingRelevant("ticket_type", ATTENDEE_FIELD_PLACEHOLDERS, parseWalletFieldMapping(event.wallet_field_mapping))
      ) {
        walletPushJobId = await enqueueWalletPushJob(db, c, eventId, event.organization_id, updatedIds);
      }
    } catch (enqueueErr) {
      console.error("handleBulkTicketTypeEventAttendees: wallet push enqueue failed:", enqueueErr);
    }

    return c.json({ ...counts, walletPushJobId });
  } catch (err) {
    if (err instanceof TransactionResponseError) return err.response;
    console.error("handleBulkTicketTypeEventAttendees failed:", err);
    return c.json({ error: "server error" }, 500);
  }
}

const bulkRsvpBodySchema = z
  .object({
    attendeeIds: z.array(z.string().max(128)).min(1).max(BULK_SEND_LIMIT),
    rsvp_status: rsvpStatusSchema,
  })
  .strict();

/** POST /api/admin/events/:eventId/attendees/bulk-rsvp — set the attendance (RSVP) status for
 * every selected attendee at once, from the Attendees list's row-selection bulk bar. Same
 * per-row-CAS write shape as bulk-ticket-type above (see `applyBulkAttendeeChanges`'s doc
 * comment for the full rationale), minus the catalog/advisory-lock step — RSVP status is a
 * fixed enum, not a per-event catalog, so there's nothing that can be deleted out from under the
 * write. Ids that don't belong to this event are silently ignored, matching every other bulk
 * action. Rows already at the target status are left untouched (no rsvp_updated_at bump, no log
 * entry) and reported back as alreadySetCount; rows that lost the race against a concurrent
 * write are also left untouched and reported back as conflictCount, both for the toast
 * breakdown. */
export async function handleBulkRsvpEventAttendees(
  c: Context,
  db: PrismaClient,
): Promise<Response> {
  const eventIdOrRes = requireEventId(c);
  if (eventIdOrRes instanceof Response) return eventIdOrRes;
  const eventId = eventIdOrRes;

  const forbidden = await assertEventManageAccess(c, db, eventId);
  if (forbidden) return forbidden;

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid json" }, 400);
  }
  const parsed = bulkRsvpBodySchema.safeParse(body);
  if (!parsed.success) return c.json({ error: "validation_failed" }, 400);
  const { attendeeIds, rsvp_status } = parsed.data;

  try {
    // updatedIds isn't part of the RSVP response - rsvp_status has no wallet relevance, unlike
    // ticket_type's bulk sibling below, which does forward it (to enqueue a wallet_push job).
    const { updatedIds: _updatedIds, ...counts } = await db.$transaction(async (tx) => {
      const owned = await tx.attendee.findMany({
        where: { id: { in: attendeeIds }, event_id: eventId, erased_at: null },
        select: { id: true, rsvp_status: true },
      });
      // Reuses computeRsvpChange - the same "is this actually a change, what's the from/to for
      // the log entry" logic the single-attendee PATCH path uses - so the two paths can't
      // silently diverge (e.g. if rsvp_source is later derived per-actor there). Its own
      // `.data` isn't used here - the write below sets rsvp_updated_at/rsvp_source itself.
      return applyBulkAttendeeChanges(
        tx,
        eventId,
        owned,
        (a) => {
          const change = computeRsvpChange(a.rsvp_status, rsvp_status);
          return change && { oldValue: change.from, metadata: { from: change.from, to: change.to, source: "admin" } };
        },
        "rsvp_status_changed",
        adminAuditFromContext(c),
        {
          column: Prisma.raw('"rsvp_status"'),
          setClause: Prisma.sql`rsvp_status = ${rsvp_status}, rsvp_updated_at = NOW(), rsvp_source = 'admin', updated_at = NOW()`,
        },
      );
    });

    return c.json(counts);
  } catch (err) {
    if (err instanceof Response) return err;
    console.error("handleBulkRsvpEventAttendees failed:", err);
    recordBulkAttendeeActionFailure(c, eventId, "rsvp", { attendeeCount: attendeeIds.length });
    return c.json({ error: "server error" }, 500);
  }
}

const bulkSetFieldBodySchema = z
  .object({
    attendeeIds: z.array(z.string().max(128)).min(1).max(BULK_SEND_LIMIT),
    field: z.enum(["company", "department"]),
    // Same shape as the single-attendee PATCH's own company/department fields (line ~142) -
    // trimmed, capped at the same length, and nullable so a caller could in principle clear the field. The
    // frontend dialog itself only offers setting a non-empty value (PO ask was "set", not
    // "clear") - null stays accepted here so the endpoint's contract doesn't silently diverge
    // from the single-attendee PATCH it mirrors.
    value: z.string().trim().max(ATTENDEE_COMPANY_DEPARTMENT_MAX_LENGTH).nullable(),
  })
  .strict();

/** One selected attendee's computed bulk company/department write - mirrors
 * applyMirroredScalarPatchField's own custom_data handling (used by the single-attendee PATCH,
 * see computePatchChanges above) so the two paths can't silently diverge on how company/department
 * are mirrored into custom_data. `customData` is always populated when a change is returned -
 * applyMirroredScalarPatchField touches it unconditionally whenever the field itself changes (its
 * own `next === current` short-circuit already handled by the early return below). */
function computeBulkFieldChange(
  row: { id: string; company: string | null; department: string | null; custom_data: unknown },
  field: "company" | "department",
  target: string | null,
): { to: string | null; from: string | null; customData: Record<string, unknown> } | null {
  const resolved = resolveCompanyDepartment(row);
  const current = field === "company" ? resolved.company : resolved.department;
  if (current === target) return null;

  const data: Prisma.AttendeeUncheckedUpdateInput = {};
  const fields: string[] = [];
  let from: string | null = null;
  let to: string | null = null;
  let customData: Record<string, unknown> | null = null;
  const touchCustomData = (): Record<string, unknown> => {
    customData ??= cloneCustomData(row.custom_data);
    return customData;
  };
  applyMirroredScalarPatchField(
    field,
    current,
    target,
    data,
    touchCustomData,
    fields,
    (_f, logFrom, logTo) => {
      from = logFrom;
      to = logTo;
    },
  );
  // Non-null assertion, not a `?? {}` fallback: applyMirroredScalarPatchField always calls
  // touchCustomData() once next !== current, and the early return above already guarantees that
  // (target !== current, so next can never equal current inside the call) - a fallback here would
  // be dead code for a state this function can't actually reach.
  return { to, from, customData: customData! };
}

/** company/department's own quoted column identifier for the batched UPDATE below - the only
 * per-field difference in an otherwise field-agnostic write. */
function bulkSetFieldColumn(field: "company" | "department"): Prisma.Sql {
  return field === "company" ? Prisma.raw('"company"') : Prisma.raw('"department"');
}

/** POST /api/admin/events/:eventId/attendees/bulk-set-field - set one profile field (company or
 * department) to the same value for every selected attendee at once, from the Attendees list's
 * row-selection bulk bar. Ids that don't belong to this event are silently ignored, same as every
 * other bulk action. Rows already at the target value are left untouched (no updated_at bump, no
 * log entry) and reported back as alreadySetCount; rows that lost the race against a concurrent
 * write are also left untouched and reported back as conflictCount.
 *
 * One conditional `UPDATE ... FROM (VALUES ...)` statement, not a per-row loop of individual
 * updateMany calls (bot review: up to BULK_SEND_LIMIT sequential round trips inside one
 * transaction held every earlier row's locks until the last one finished) - same shape as
 * applyBulkAttendeeChanges's own single-batched-UPDATE above, just carrying each row's own
 * custom_data JSON (cast via ::jsonb on a stringified parameter, the standard raw-SQL approach for
 * a per-row JSON payload the Prisma template-tag driver doesn't serialize for you) instead of one
 * shared SET clause for the whole selection - that's the one reason this couldn't just call
 * applyBulkAttendeeChanges directly.
 *
 * The per-row CAS is keyed on the whole row's `updated_at` (read alongside company/department/
 * custom_data below, in the same transaction), not just the target field's own prior value like
 * applyBulkAttendeeChanges's sibling bulk endpoints use - those only ever overwrite the one scalar
 * column they read, so a stale read of that column is the only thing that can go stale. This
 * endpoint's write also replaces the *entire* custom_data object with a clone taken at read time,
 * so a concurrent edit to some other custom-data key (e.g. the single-attendee PATCH editing a
 * custom field this bulk action never touches) between this findMany and the write below would
 * otherwise be silently reverted even though the two writes touch different keys - the row's own
 * updated_at is bumped by any such write, so keying the CAS on it (ADR 0028's same invariant, used
 * via optimisticAttendeeUpdate for the single-attendee PATCH) catches that case too (bot review). */
export async function handleBulkSetAttendeeField(c: Context, db: PrismaClient): Promise<Response> {
  const eventIdOrRes = requireEventId(c);
  if (eventIdOrRes instanceof Response) return eventIdOrRes;
  const eventId = eventIdOrRes;

  const forbidden = await assertEventManageAccess(c, db, eventId);
  if (forbidden) return forbidden;

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid json" }, 400);
  }
  const parsed = bulkSetFieldBodySchema.safeParse(body);
  if (!parsed.success) return c.json({ error: "validation_failed" }, 400);
  const { attendeeIds, field, value } = parsed.data;
  const target = value === "" ? null : value;

  try {
    const { updatedIds, ...counts } = await db.$transaction(async (tx) => {
      const owned = await tx.attendee.findMany({
        where: { id: { in: attendeeIds }, event_id: eventId, erased_at: null },
        select: { id: true, company: true, department: true, custom_data: true, updated_at: true },
      });

      const changes: Array<{
        id: string;
        to: string | null;
        from: string | null;
        customData: Record<string, unknown>;
        expectedUpdatedAt: Date;
      }> = [];
      for (const row of owned) {
        const change = computeBulkFieldChange(row, field, target);
        if (change) changes.push({ id: row.id, ...change, expectedUpdatedAt: row.updated_at });
      }

      if (changes.length === 0) {
        return { updatedCount: 0, alreadySetCount: owned.length, conflictCount: 0, updatedIds: [] as string[] };
      }

      const column = bulkSetFieldColumn(field);
      // Locked in id order first (see applyBulkAttendeeChanges).
      await lockAttendeesForUpdate(tx, eventId, changes.map((x) => x.id));
      const values = Prisma.join(
        changes.map(
          (x) =>
            Prisma.sql`(${x.id}::text, ${x.to}::text, ${JSON.stringify(x.customData)}::jsonb, ${x.expectedUpdatedAt}::timestamp)`,
        ),
      );
      const updated = await tx.$queryRaw<{ id: string }[]>`
        UPDATE "Attendee" AS t
        SET ${column} = v.new_value, custom_data = v.new_custom_data, updated_at = NOW()
        FROM (VALUES ${values}) AS v(id, new_value, new_custom_data, expected_updated_at)
        WHERE t.id = v.id AND t.event_id = ${eventId} AND t.erased_at IS NULL AND t.updated_at = v.expected_updated_at
        RETURNING t.id
      `;
      const updatedIdSet = new Set(updated.map((r) => r.id));
      const succeeded = changes.filter((x) => updatedIdSet.has(x.id));

      // Only for rows the CAS above actually touched - a row that lost the race never got this
      // write, so logging it here would fabricate a "from" value the row didn't hold at write
      // time (same reasoning as applyBulkAttendeeChanges's own log-only-succeeded above).
      if (succeeded.length > 0) {
        await writeActionLogMany(tx, {
          event_id: eventId,
          action_type: "attendee_edited",
          audit: adminAuditFromContext(c),
          entries: succeeded.map((x) => ({
            attendee_id: x.id,
            metadata: { fields: [field], field_changes: { [field]: { from: x.from, to: x.to } } },
          })),
        });
      }

      return {
        updatedCount: succeeded.length,
        alreadySetCount: owned.length - changes.length,
        conflictCount: changes.length - succeeded.length,
        updatedIds: succeeded.map((x) => x.id),
      };
    });

    // Best-effort, outside the transaction - company/department are both wallet-content-relevant
    // (WALLET_RELEVANT_ATTENDEE_FIELD_SET) whenever the event's wallet_field_mapping actually
    // points a PassCreator field at the one being bulk-set (isWalletFieldMappingRelevant); any row
    // this write actually changed is a candidate once that's true - enqueueWalletPushJob itself
    // re-checks which ones still have an active WalletPass and no-ops entirely when none do. Same
    // reasoning as handleBulkTicketTypeEventAttendees's own enqueue (bot review): job creation
    // doesn't need atomicity with the field write, and a transient failure here must not turn an
    // already-committed change into a 500 the operator would retry into a no-op (every row already
    // at the target value on the retry).
    let walletPushJobId: string | null = null;
    if (updatedIds.length > 0) {
      try {
        const event = await db.event.findUnique({
          where: { id: eventId },
          select: { organization_id: true, wallet_field_mapping: true },
        });
        if (
          event &&
          isWalletFieldMappingRelevant(field, ATTENDEE_FIELD_PLACEHOLDERS, parseWalletFieldMapping(event.wallet_field_mapping))
        ) {
          walletPushJobId = await enqueueWalletPushJob(db, c, eventId, event.organization_id, updatedIds);
        }
      } catch (enqueueErr) {
        console.error("handleBulkSetAttendeeField: wallet push enqueue failed:", enqueueErr);
      }
    }

    return c.json({ ...counts, walletPushJobId });
  } catch (err) {
    if (err instanceof Response) return err;
    console.error("handleBulkSetAttendeeField failed:", err);
    recordBulkAttendeeActionFailure(c, eventId, "set_field", { attendeeCount: attendeeIds.length });
    return c.json({ error: "server error" }, 500);
  }
}

const bulkCheckInAttendeesBodySchema = z
  .object({
    attendeeIds: z.array(z.string().max(128)).min(1).max(BULK_SEND_LIMIT),
  })
  .strict();

/**
 * How many attendees' own per-attendee transactions run concurrently within one chunk of a bulk
 * check-in *or* its bulk-revoke-checkin sibling below (shared, despite the name — the two bound
 * the same shape of per-attendee transaction fan-out, so a throughput change to one is a
 * throughput change to both; tune deliberately). Each attendee still gets its own
 * `admitAttendee`/`revokeCheckInMutation` transaction (unchanged); this only bounds how many of
 * those are in flight at once, matching `packages/tickets/src/bulk-revoke.ts`'s
 * BULK_REVOKE_CONCURRENCY for the same shape of per-attendee transaction fan-out.
 */
const BULK_CHECKIN_CONCURRENCY = 10;

type BulkAttendeeAction =
  | "rsvp"
  | "checkin"
  | "revoke_checkin"
  | "revoke_items"
  | "revoke_pass"
  | "wallet_void"
  | "wallet_reissue"
  | "wallet_delete"
  | "wallet_remove"
  | "wallet_refresh_status"
  | "set_field";
type BulkFailureTarget = { attendeeId: string } | { attendeeCount: number };

/** Record a bounded failure signal for a staff-triggered bulk operation. The selected attendee
 * remains referable by its internal id, but arbitrary exception text and attendee PII do not. */
function recordBulkAttendeeActionFailure(
  c: Context,
  eventId: string,
  action: BulkAttendeeAction,
  target: BulkFailureTarget,
): void {
  const { userId: actorUserId, userEmail: actorEmail } = c.get("auth");
  recordSystemLog({
    level: "error",
    source: "admin",
    message: action === "rsvp" ? "bulk_rsvp_failed" : "bulk_attendee_action_failed",
    fields: {
      eventId,
      ...target,
      action,
      errorKind: "unexpected",
      actorUserId,
      ...(actorEmail ? { actorEmail } : {}),
    },
  });
}

/** Split an array into fixed-size chunks (last chunk may be smaller) — same helper as
 * `packages/tickets/src/bulk-revoke.ts`'s local `chunk`, duplicated here rather than shared
 * since it's a trivial, dependency-free six-liner and this file is in a different package. */
function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

/** Maps each admitAttendee outcome to its bulk check-in response counter. `satisfies` keeps the
 * map exhaustive: adding a new AdmitResult status fails the build here instead of silently
 * falling through. */
const BULK_CHECKIN_STATUS_COUNTER = {
  VALID: "checkedIn",
  ALREADY_CHECKED_IN: "alreadyCheckedIn",
  REVOKED: "revoked",
  INVALID: "invalid",
} as const satisfies Record<
  AdmitResult["status"],
  "checkedIn" | "alreadyCheckedIn" | "revoked" | "invalid"
>;

/** POST /api/admin/events/:eventId/attendees/bulk-checkin — manual check-in for a selection of
 * attendees at once, from the Attendees list's row-selection bulk bar. Reuses `admitAttendee`
 * (the same single-use CAS path scan check-in already goes through, ADR 0010 §4) once per
 * selected id rather than a bespoke bulk update, so every existing guarantee — CAS, per-attendee
 * AttendeeActionLog write, badge issuance — applies unchanged; ids that don't belong to this
 * event are silently ignored, same convention as bulk-remove. Attendees are processed in
 * bounded-concurrency chunks (BULK_CHECKIN_CONCURRENCY) rather than fully serially, for
 * throughput on large selections, while each attendee keeps its own independent CAS transaction —
 * same shape as `revokeAllCheckInsForEvent`. Uses Promise.allSettled (not Promise.all) per chunk:
 * admitAttendee has no analogous "expected race" exception to catch-and-skip like bulk-revoke's
 * UndoNotAllowedError (it already reports a losing race as ALREADY_CHECKED_IN/REVOKED via its
 * return value, not a throw), so any throw here represents a genuine, unexpected per-attendee
 * failure rather than a routine race — but discarding an entire chunk's already-committed
 * siblings over one such failure (Promise.all's behavior) would silently under-report a mostly-
 * successful bulk operation. Settling lets every attendee's own transaction outcome be counted
 * regardless of its neighbors. */
export async function handleBulkCheckInEventAttendees(c: Context, db: PrismaClient): Promise<Response> {
  const eventIdOrRes = requireEventId(c);
  if (eventIdOrRes instanceof Response) return eventIdOrRes;
  const eventId = eventIdOrRes;

  const forbidden = await assertEventManageAccess(c, db, eventId);
  if (forbidden) return forbidden;

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid json" }, 400);
  }
  const parsed = bulkCheckInAttendeesBodySchema.safeParse(body);
  if (!parsed.success) return c.json({ error: "validation_failed" }, 400);

  const counts = { checkedIn: 0, alreadyCheckedIn: 0, revoked: 0, invalid: 0, errored: 0 };
  try {
    const owned = await db.attendee.findMany({
      where: { id: { in: parsed.data.attendeeIds }, event_id: eventId },
      select: { id: true },
    });

    const audit = adminAuditFromContext(c);
    for (const batch of chunk(owned, BULK_CHECKIN_CONCURRENCY)) {
      const settled = await Promise.allSettled( // NOSONAR - batches run one after another on purpose: concurrency is capped by BULK_CHECKIN_CONCURRENCY
        batch.map(({ id }) => admitAttendee({ attendeeId: id, eventId, method: "manual", audit }, db)),
      );
      for (const [index, outcome] of settled.entries()) {
        if (outcome.status === "rejected") {
          console.error("bulk check-in: admitAttendee failed:", outcome.reason);
          recordBulkAttendeeActionFailure(c, eventId, "checkin", {
            attendeeId: batch[index]!.id,
          });
          counts.errored += 1;
          continue;
        }
        counts[BULK_CHECKIN_STATUS_COUNTER[outcome.value.status]] += 1;
      }
    }

    return c.json(counts);
  } catch (err) {
    console.error("bulk check-in failed:", err);
    recordBulkAttendeeActionFailure(c, eventId, "checkin", {
      attendeeCount: parsed.data.attendeeIds.length,
    });
    return c.json({ error: "server error" }, 500);
  }
}

const bulkRevokeCheckInAttendeesBodySchema = z
  .object({
    attendeeIds: z.array(z.string().max(128)).min(1).max(BULK_SEND_LIMIT),
  })
  .strict();

const bulkRevokePassAttendeesBodySchema = z
  .object({
    attendeeIds: z.array(z.string().max(128)).min(1).max(BULK_SEND_LIMIT),
    // "Tell the guest by email" of the dialog: each guest whose pass this request revokes gets the notice. Off when left out (D-B8).
    notify: z.boolean().optional(),
  })
  .strict();

type BulkRevokeCheckInCounts = {
  revoked: number;
  notAdmitted: number;
  blocked: number;
  errored: number;
};

/** Account for each settled revoke independently so one unexpected failure does not hide the
 * result of its neighbours in the same chunk. Kept outside the request handler to keep the
 * handler focused on request-level failures such as the initial owned-attendee lookup. */
function tallyBulkRevokeCheckInOutcomes(
  c: Context,
  eventId: string,
  batch: ReadonlyArray<{ id: string }>,
  settled: ReadonlyArray<PromiseSettledResult<unknown>>,
  counts: BulkRevokeCheckInCounts,
): void {
  for (const [index, outcome] of settled.entries()) {
    if (outcome.status === "fulfilled") {
      counts.revoked += 1;
      continue;
    }
    if (outcome.reason instanceof UndoNotAllowedError) {
      counts.notAdmitted += 1;
    } else if (outcome.reason instanceof IllegalItemTransitionError) {
      counts.blocked += 1;
    } else {
      console.error("bulk revoke check-in: revokeCheckInMutation failed:", outcome.reason);
      recordBulkAttendeeActionFailure(c, eventId, "revoke_checkin", {
        attendeeId: batch[index]!.id,
      });
      counts.errored += 1;
    }
  }
}

/** POST /api/admin/events/:eventId/attendees/bulk-revoke-checkin — undo check-in for a selection
 * of attendees at once, from the Attendees list's row-selection bulk bar. Mirrors bulk-checkin's
 * shape (owned-id lookup, chunked Promise.allSettled, per-attendee independent transaction) but
 * calls `revokeCheckInMutation` directly rather than `revokeCheckIn` — a bulk response only needs
 * counts, not each attendee's full AttendeeCardDto, so this skips the per-attendee
 * getAttendeeCard query that `revokeCheckIn`/`revokeCheckInTx` would otherwise pay for
 * needlessly. `resetItems: true` matches the single-attendee "Revoke check-in" action (not the
 * pass-status-change path's resetItems: false), so a bulk revoke also clears handed-out items,
 * same as revoking one attendee at a time.
 *
 * `UndoNotAllowedError` (not currently admitted, or lost a concurrent race) and
 * `IllegalItemTransitionError` (pass already revoked/cancelled, so the item-reset cascade
 * refuses) are both routine, expected per-attendee outcomes for a bulk selection that may mix
 * already-clean attendees in with ones to revoke — counted, not treated as failures. Only a
 * genuinely unexpected throw counts as `errored`. */
export async function handleBulkRevokeCheckInEventAttendees(c: Context, db: PrismaClient): Promise<Response> {
  const eventIdOrRes = requireEventId(c);
  if (eventIdOrRes instanceof Response) return eventIdOrRes;
  const eventId = eventIdOrRes;

  const forbidden = await assertEventManageAccess(c, db, eventId);
  if (forbidden) return forbidden;

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid json" }, 400);
  }
  const parsed = bulkRevokeCheckInAttendeesBodySchema.safeParse(body);
  if (!parsed.success) return c.json({ error: "validation_failed" }, 400);

  const counts: BulkRevokeCheckInCounts = { revoked: 0, notAdmitted: 0, blocked: 0, errored: 0 };
  try {
    const owned = await db.attendee.findMany({
      where: { id: { in: parsed.data.attendeeIds }, event_id: eventId },
      select: { id: true },
    });

    const audit = adminAuditFromContext(c);
    for (const batch of chunk(owned, BULK_CHECKIN_CONCURRENCY)) {
      const settled = await Promise.allSettled( // NOSONAR - batches run one after another on purpose: concurrency is capped by BULK_CHECKIN_CONCURRENCY
        batch.map(({ id }) =>
          db.$transaction((tx) =>
            revokeCheckInMutation({ eventId, attendeeId: id, audit, resetItems: true }, tx),
          ),
        ),
      );
      tallyBulkRevokeCheckInOutcomes(c, eventId, batch, settled, counts);
    }

    return c.json(counts);
  } catch (err) {
    console.error("bulk revoke check-in failed:", err);
    recordBulkAttendeeActionFailure(c, eventId, "revoke_checkin", {
      attendeeCount: parsed.data.attendeeIds.length,
    });
    return c.json({ error: "server error" }, 500);
  }
}

const bulkRevokeItemsAttendeesBodySchema = z
  .object({
    attendeeIds: z.array(z.string().max(128)).min(1).max(BULK_SEND_LIMIT),
  })
  .strict();

/** POST /api/admin/events/:eventId/attendees/bulk-revoke-items — reset every issued/returned
 * item hand-out back to "pending" for a selection of attendees at once, from the Attendees
 * list's row-selection bulk bar. Independent of check-in status, like its Danger Zone sibling
 * (event-wide "Revoke all items issued") — this is the same per-attendee reset scoped to an
 * explicit selection instead of the whole event; `revokeItemsForAttendees` already owns the
 * id-scoping, chunking, and per-attendee blocked-pass tolerance, so this handler is just
 * validation + the call. Regular admin (not superadmin-only, unlike the Danger Zone version),
 * matching the other bulk-selection actions in this file. */
export async function handleBulkRevokeAttendeeItems(c: Context, db: PrismaClient): Promise<Response> {
  const eventIdOrRes = requireEventId(c);
  if (eventIdOrRes instanceof Response) return eventIdOrRes;
  const eventId = eventIdOrRes;

  const forbidden = await assertEventManageAccess(c, db, eventId);
  if (forbidden) return forbidden;

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid json" }, 400);
  }
  const parsed = bulkRevokeItemsAttendeesBodySchema.safeParse(body);
  if (!parsed.success) return c.json({ error: "validation_failed" }, 400);

  try {
    const revokedCount = await revokeItemsForAttendees(db, {
      eventId,
      attendeeIds: parsed.data.attendeeIds,
      audit: adminAuditFromContext(c),
    });

    return c.json({ revokedCount });
  } catch (err) {
    console.error("bulk revoke items: revokeItemsForAttendees failed:", err);
    recordBulkAttendeeActionFailure(c, eventId, "revoke_items", {
      attendeeCount: parsed.data.attendeeIds.length,
    });
    return c.json({ error: "server error" }, 500);
  }
}

/** Account for each settled pass revoke on its own, as `tallyBulkRevokeCheckInOutcomes` does above: one unexpected failure does not hide the
 * result of its neighbours in the same chunk. The ids of the passes that were revoked are collected, for the notice to their guests. */
function tallyBulkRevokePassOutcomes(
  c: Context,
  eventId: string,
  batch: ReadonlyArray<{ id: string }>,
  settled: ReadonlyArray<PromiseSettledResult<"revoked" | "skipped">>,
  counts: { revoked: number; skipped: number; errored: number },
  revokedIds: string[],
): void {
  for (const [index, outcome] of settled.entries()) {
    const { id } = batch[index]!;
    if (outcome.status === "rejected") {
      console.error("bulk revoke pass: revokeOneAttendeePass failed:", outcome.reason);
      recordBulkAttendeeActionFailure(c, eventId, "revoke_pass", { attendeeId: id });
      counts.errored += 1;
      continue;
    }
    counts[outcome.value] += 1;
    if (outcome.value === "revoked") revokedIds.push(id);
  }
}

/** Revokes a single attendee's pass (status -> revoked), same effect as the single-attendee
 * PATCH's status-change branch but scoped to just that transition - no profile/RSVP fields, no
 * expected_updated_at optimistic-concurrency check (a bulk selection doesn't carry a per-row
 * version to compare against, so a plain CAS on status is the concurrency guard instead: only
 * attendees still in an admittable status get flipped - `ADMITTABLE_STATUS_LIST` rather than a
 * literal ["revoked","cancelled"] exclusion, so this stays correct if the status enum this route
 * accepts ever widens, matching the single-attendee PATCH handler's own isAdmittable() guard).
 * Skips (does not touch) an attendee whose status is already "revoked" or "cancelled" - matches
 * the single-attendee "Revoke pass" row button, which is hidden (not just disabled) in both
 * those cases, so a bulk selection that happens to include one is simply left alone rather than
 * treated as a failure.
 *
 * Mirrors the single-attendee route's cascade: an admitted attendee whose pass is revoked must
 * not keep a stale admission (restoring the pass later would otherwise resurrect a "checked in"
 * state without a new scan). Always attempts `revokeCheckInMutation` rather than gating on a
 * pre-batch `admitted_at` snapshot (code review) - attendeeIds can be up to BULK_SEND_LIMIT,
 * processed in sequential chunks, so a snapshot read before the batch started could be stale by
 * the time this specific attendee's own transaction runs (e.g. an operator scans them in mid-
 * batch); `revokeCheckInMutation` re-reads `admitted_at` fresh inside this same transaction and
 * throws `UndoNotAllowedError` (caught below, not a failure) if there's genuinely nothing to
 * clear. `resetItems` defaults to false - handed-out items stay handed out when only the pass is
 * revoked, same as the single-attendee path; only the explicit "Revoke check-in" action clears
 * items. */
async function revokeOneAttendeePass(
  eventId: string,
  attendeeId: string,
  previousStatus: AttendeeStatus,
  audit: OpsAuditContext,
  db: PrismaClient,
): Promise<"revoked" | "skipped"> {
  const result = await db.$transaction(async (tx) => {
    const updated = await tx.attendee.updateMany({
      where: { id: attendeeId, event_id: eventId, erased_at: null, status: { in: ADMITTABLE_STATUS_LIST } },
      data: { status: "revoked" },
    });
    if (updated.count === 0) return "skipped";

    try {
      await revokeCheckInMutation({ eventId, attendeeId, audit }, tx);
    } catch (err) {
      if (!(err instanceof UndoNotAllowedError)) throw err;
    }

    await writeActionLog(tx, {
      event_id: eventId,
      attendee_id: attendeeId,
      action_type: "pass_revoked",
      audit,
      metadata: { previous_status: previousStatus },
    });

    return "revoked";
  });
  if (result === "revoked") {
    await syncWalletPassOnStatusChangeBestEffort(db, eventId, attendeeId, "revoked");
  }
  return result;
}

/** POST /api/admin/events/:eventId/attendees/bulk-revoke-pass — revoke the pass for a selection
 * of attendees at once, from the Attendees list's row-selection bulk bar. Same
 * owned-id/chunked-Promise.allSettled shape as the sibling bulk endpoints in this file. */
export async function handleBulkRevokeAttendeePass(c: Context, db: PrismaClient): Promise<Response> {
  const eventIdOrRes = requireEventId(c);
  if (eventIdOrRes instanceof Response) return eventIdOrRes;
  const eventId = eventIdOrRes;

  const forbidden = await assertEventManageAccess(c, db, eventId);
  if (forbidden) return forbidden;

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid json" }, 400);
  }
  const parsed = bulkRevokePassAttendeesBodySchema.safeParse(body);
  if (!parsed.success) return c.json({ error: "validation_failed" }, 400);

  if (!(await assertWalletBulkSelectionWithinLimit(db, eventId, parsed.data.attendeeIds))) {
    return c.json({ error: "validation_failed" }, 400);
  }

  const counts = { revoked: 0, skipped: 0, errored: 0 };
  const revokedIds: string[] = [];
  try {
    const owned = await db.attendee.findMany({
      where: { id: { in: parsed.data.attendeeIds }, event_id: eventId },
      select: { id: true, status: true },
    });

    const audit = adminAuditFromContext(c);
    for (const batch of chunk(owned, BULK_CHECKIN_CONCURRENCY)) {
      const settled = await Promise.allSettled( // NOSONAR - batches run one after another on purpose: concurrency is capped by BULK_CHECKIN_CONCURRENCY
        batch.map((a) =>
          revokeOneAttendeePass(eventId, a.id, a.status as AttendeeStatus, audit, db),
        ),
      );
      tallyBulkRevokePassOutcomes(c, eventId, batch, settled, counts, revokedIds);
    }

    if (parsed.data.notify !== true) return c.json(counts);
    // One pass for the whole selection: the event, its contact and the template are read once, not per attendee.
    const { queued, notQueued } = await queueGuestRevokedNotices(c, db, eventId, revokedIds);
    return c.json({ ...counts, notified: queued, notice_failed: notQueued });
  } catch (err) {
    console.error("bulk revoke pass failed:", err);
    recordBulkAttendeeActionFailure(c, eventId, "revoke_pass", {
      attendeeCount: parsed.data.attendeeIds.length,
    });
    return c.json({ error: "server error" }, 500);
  }
}

/** Deliberately smaller than BULK_SEND_LIMIT (500) used by every other bulk-attendee route.
 * The 3 dedicated wallet-bulk routes below always call PassCreator once per selected attendee,
 * and every outbound PassCreator call is now paced (packages/wallet/src/passcreator-client.ts,
 * ~150ms minimum spacing) to stay under PassCreator's own rate limit - a full BULK_SEND_LIMIT
 * request would take upwards of 75 seconds to complete, longer than nginx's default 60s
 * proxy_read_timeout on the documented deployment (deploy/nginx/default.conf), returning a 504
 * to the admin while the request keeps mutating data server-side (bot review, PR #1064 round 3).
 * 100 targets keeps a full request comfortably under that timeout (~15s of pacing alone) even
 * before deploy/nginx/default.conf's own proxy_read_timeout bump (defense in depth, not the
 * primary fix - the "Portainer/NAS without compose nginx" topology has no nginx layer to bump at
 * all). An admin selecting more than 100 attendees for one of these actions submits it in more
 * than one batch. bulk-remove, bulk-erase and bulk-revoke-pass only call PassCreator per attendee when the
 * event has wallet configured (see assertWalletBulkSelectionWithinLimit below) - same profile as
 * these 3 routes once that's true, so they're held to the same cap conditionally rather than
 * unconditionally, to avoid capping the common non-wallet case down from 500 for no reason. */
export const WALLET_BULK_SEND_LIMIT = 100;

const bulkWalletAttendeesBodySchema = z
  .object({
    attendeeIds: z.array(z.string().max(128)).min(1).max(WALLET_BULK_SEND_LIMIT),
  })
  .strict();

/** bulk-remove, bulk-erase and bulk-revoke-pass keep the general BULK_SEND_LIMIT (500) in their own body
 * schema, unlike the 3 dedicated wallet-bulk routes above, since all of them are pure DB operations for
 * the common case of an event with no wallet configured. Once the target event does have wallet
 * configured, deleteWalletPassesBestEffort / syncWalletPassOnStatusChangeBestEffort call
 * PassCreator once per selected attendee that has a pass - exactly the same fan-out the 3
 * dedicated routes are capped at 100 for - so a selection over that size is only rejected once
 * the event is confirmed to have wallet configured (own re-audit after PR #1064 round 3, found
 * before any bot flagged it: the round-3 fix capped the 3 dedicated routes but missed that these
 * share the identical worst case whenever most/all of a large selection has a wallet pass). */
export async function assertWalletBulkSelectionWithinLimit(
  db: PrismaClient,
  eventId: string,
  attendeeIds: readonly string[],
): Promise<boolean> {
  if (attendeeIds.length <= WALLET_BULK_SEND_LIMIT) return true;
  const event = await db.event.findUnique({
    where: { id: eventId },
    select: { wallet_template_id: true, wallet_api_key_enc: true },
  });
  return !(event?.wallet_template_id && event?.wallet_api_key_enc);
}

/** Attendees (within the given, event-owned set) that have a WalletPass row with a known
 * provider_pass_id - the ones a bulk wallet action can actually touch. Attendees missing from
 * the returned array (never created a pass) count as skipped by the caller. */
async function loadBulkWalletTargets(
  db: PrismaClient,
  eventId: string,
  attendeeIds: string[],
): Promise<
  {
    attendeeId: string;
    providerPassId: string;
    status: string;
    userProvidedId: string | null;
    providerCommandedAt: Date | null;
    providerRemovedAt: Date | null;
  }[]
> {
  const rows = await db.walletPass.findMany({
    where: {
      attendee_id: { in: attendeeIds },
      provider_pass_id: { not: null },
      // Erased attendees fall into the "skipped" count: their pass is the erasure's to delete.
      attendee: { event_id: eventId, erased_at: null },
    },
    select: {
      attendee_id: true,
      provider_pass_id: true,
      status: true,
      user_provided_id: true,
      provider_commanded_at: true,
      provider_removed_at: true,
    },
  });
  return rows.map((row) => ({
    attendeeId: row.attendee_id,
    providerPassId: row.provider_pass_id!,
    status: row.status,
    userProvidedId: row.user_provided_id,
    providerCommandedAt: row.provider_commanded_at,
    providerRemovedAt: row.provider_removed_at,
  }));
}

/** Pulls one selected attendee's current device-registration status from the provider, via the
 * same shared refreshOneWalletPassStatus (packages/wallet/src/refresh-wallet-pass-status.ts) the
 * single-attendee "Refresh status" route uses. Attendees with no resolvable userProvidedId (never
 * registered a device) count as skipped, same convention as void/reissue/delete above; so does a
 * pass that is not active (voided/expired/removed: nothing left to read) and a CAS "conflict"
 * (pass changed mid-loop) - nothing to report to the operator beyond "already handled". A
 * "suppressed" outcome (the provider reported voided, but the read fell inside the post-command
 * consistency window) still wrote the registration counts and counts as refreshed - only the
 * webhook path needs to treat that one differently (Codex review, 2026-09-27). An attendee who is
 * erased, or being erased, counts as skipped without a provider read (the last check is the
 * shared refreshWalletPassStatusUnlessErased). Read-only at the provider - no writeActionLog
 * entry, matching the single-attendee route's own behavior. */
async function refreshOneWalletStatusForBulk(
  db: PrismaClient,
  _eventId: string,
  target: { attendeeId: string; providerPassId: string; userProvidedId: string | null },
  provider: WalletPassProvider,
  _audit: OpsAuditContext,
): Promise<"refreshed" | "skipped"> {
  if (!target.userProvidedId) return "skipped";
  const outcome = await refreshWalletPassStatusUnlessErased(
    db,
    { attendeeId: target.attendeeId, providerPassId: target.providerPassId, userProvidedId: target.userProvidedId },
    provider,
  );
  // "suppressed" still wrote the registration counts, exactly like "refreshed" - only the
  // lifecycle transition was held back (a real void inside the post-command consistency window
  // stays retryable for the webhook, but a manual bulk refresh has nothing further to report
  // here). Only "inactive", "conflict" and "erased" are genuinely nothing-to-do.
  return outcome === "refreshed" || outcome === "suppressed" ? "refreshed" : "skipped";
}

/** Caps concurrent in-flight bulk-wallet requests to 1 per user+event. admin:wallet-action-bulk
 * (policies.ts) bounds how many of these requests can *start* in a 10-minute window, but not how
 * many run *at once* - and every outbound PassCreator call from any of them shares one
 * process-wide (Redis-coordinated cross-process) pace gate
 * (packages/wallet/src/passcreator-client.ts), so N genuinely concurrent 100-attendee requests
 * queue N x 100 calls onto that single ~150ms-spaced stream: the last request in that queue can
 * take N x ~15s to respond. At the current 10/10min ceiling that can exceed both the bundled
 * nginx's 180s proxy_read_timeout and, comfortably, a plain 60s default on deployments without
 * it - the client sees a timeout while the mutations keep running server-side (bot review on
 * PR #1081, round 2). This is a process-local, best-effort second layer, not a replacement for
 * admin:wallet-action-bulk's own (Redis-backed, account-wide) budget: the *normal* workflow this
 * limit was raised for - submit a batch, wait for the response, submit the next - is unaffected,
 * since each request's slot is freed before the next one in that workflow ever starts. */
const inFlightBulkWalletActions = new Set<string>();

function acquireBulkWalletActionSlot(key: string): boolean {
  if (inFlightBulkWalletActions.has(key)) return false;
  inFlightBulkWalletActions.add(key);
  return true;
}

function releaseBulkWalletActionSlot(key: string): void {
  inFlightBulkWalletActions.delete(key);
}

/** Shared "parse body -> resolve provider -> load targets -> chunked Promise.allSettled -> tally
 * counts" skeleton for the three bulk wallet-lifecycle routes below (void/reissue/delete) - they
 * differed only in which per-attendee function to call and which literal action/log strings to
 * use (SonarCloud duplication). `successKey` seeds the counts object and is also the literal
 * value each per-attendee function returns on success, so `counts[outcome.value] += 1` below
 * always lands on an existing key whether that value is `successKey` or the shared "skipped". */
async function runBulkWalletAction<K extends string>(
  c: Context,
  db: PrismaClient,
  successKey: K,
  action: "wallet_void" | "wallet_reissue" | "wallet_delete" | "wallet_refresh_status" | "wallet_remove",
  perAttendee: (
    db: PrismaClient,
    eventId: string,
    target: {
      attendeeId: string;
      providerPassId: string;
      status: string;
      userProvidedId: string | null;
      providerCommandedAt: Date | null;
      providerRemovedAt: Date | null;
    },
    provider: WalletPassProvider,
    audit: OpsAuditContext,
  ) => Promise<K | "skipped">,
  providerOptions: { ignoreWalletEnabled?: boolean } = {},
): Promise<Response> {
  const eventIdOrRes = requireEventId(c);
  if (eventIdOrRes instanceof Response) return eventIdOrRes;
  const eventId = eventIdOrRes;

  const forbidden = await assertEventManageAccess(c, db, eventId);
  if (forbidden) return forbidden;

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid json" }, 400);
  }
  const parsed = bulkWalletAttendeesBodySchema.safeParse(body);
  if (!parsed.success) return c.json({ error: "validation_failed" }, 400);

  const label = action.slice("wallet_".length);
  const counts = { [successKey]: 0, skipped: 0, errored: 0 } as Record<K | "skipped" | "errored", number>;

  const concurrencyKey = `${c.get("auth").userId}:${eventId}`;
  if (!acquireBulkWalletActionSlot(concurrencyKey)) {
    return c.json({ error: "bulk_wallet_action_in_progress" }, 429);
  }
  try {
    const provider = await resolveEventWalletProvider(db, eventId, providerOptions);
    if (!provider) return c.json({ error: "wallet_not_configured" }, 409);

    const targets = await loadBulkWalletTargets(db, eventId, parsed.data.attendeeIds);
    counts.skipped = parsed.data.attendeeIds.length - targets.length;

    const audit = adminAuditFromContext(c);
    for (const batch of chunk(targets, BULK_CHECKIN_CONCURRENCY)) {
      const settled = await Promise.allSettled( // NOSONAR - batches run one after another on purpose: concurrency is capped by BULK_CHECKIN_CONCURRENCY
        batch.map((target) => perAttendee(db, eventId, target, provider, audit)),
      );
      for (const [index, outcome] of settled.entries()) {
        if (outcome.status === "rejected") {
          console.error(`bulk wallet ${label}: failed:`, { reason: walletFailureCode(outcome.reason) });
          recordBulkAttendeeActionFailure(c, eventId, action, {
            attendeeId: batch[index]!.attendeeId,
          });
          counts.errored += 1;
          continue;
        }
        counts[outcome.value] += 1;
      }
    }

    return c.json(counts);
  } catch (err) {
    console.error(`bulk wallet ${label} failed:`, { reason: walletFailureCode(err) });
    recordBulkAttendeeActionFailure(c, eventId, action, {
      attendeeCount: parsed.data.attendeeIds.length,
    });
    return c.json({ error: "server error" }, 500);
  } finally {
    releaseBulkWalletActionSlot(concurrencyKey);
  }
}

/** POST /api/admin/events/:eventId/attendees/bulk-wallet-void - void the wallet pass for a
 * selection of attendees at once, from the Attendees list's row-selection bulk bar. Same
 * owned-id/chunked-Promise.allSettled shape as the sibling bulk endpoints in this file; attendees
 * with no WalletPass row, or whose pass is already voided, count as skipped rather than errored. */
export async function handleBulkVoidAttendeeWalletPass(c: Context, db: PrismaClient): Promise<Response> {
  return runBulkWalletAction(c, db, "voided", "wallet_void", voidOneWalletPassAtProvider, { ignoreWalletEnabled: true });
}

/** POST /api/admin/events/:eventId/attendees/bulk-wallet-reissue - push each selected attendee's
 * current name/ticket type/event details to their already-issued wallet pass at once, e.g. after
 * an Event Settings change. Same owned-id/chunked-Promise.allSettled shape as the sibling bulk
 * endpoints; attendees with no WalletPass row or no resolvable ticket count as skipped. */
export async function handleBulkReissueAttendeeWalletPass(c: Context, db: PrismaClient): Promise<Response> {
  return runBulkWalletAction(c, db, "reissued", "wallet_reissue", reissueOneWalletPass);
}

/** POST /api/admin/events/:eventId/attendees/bulk-wallet-refresh-status - pull the current
 * device-registration status from the provider for a selection of attendees at once, from the
 * Attendees list's row-selection bulk bar. Same owned-id/chunked-Promise.allSettled shape as the
 * sibling bulk endpoints; attendees with no WalletPass row, or no known userProvidedId (never
 * registered a device), count as skipped. */
export async function handleBulkRefreshAttendeeWalletStatus(c: Context, db: PrismaClient): Promise<Response> {
  return runBulkWalletAction(c, db, "refreshed", "wallet_refresh_status", refreshOneWalletStatusForBulk, {
    ignoreWalletEnabled: true,
  });
}

/** Deletes the attendee's WalletPass row, so that they read as never having added a pass. A row that records a pass
 * left behind in an account the event no longer uses (`left_behind_pass_id`) is replaced by one that holds only that
 * mark: erasing the person later has to find it, and the follow-up keeps the row open until a person has dealt with
 * that pass. */
async function deleteWalletPassRow(tx: Prisma.TransactionClient, attendeeId: string): Promise<void> {
  const { left_behind_pass_id } = await tx.walletPass.delete({
    where: { attendee_id: attendeeId },
    select: { left_behind_pass_id: true },
  });
  if (left_behind_pass_id === null) return;
  await tx.walletPass.create({ data: { attendee_id: attendeeId, provider: "passcreator", status: "pending", left_behind_pass_id } });
}

/** Permanently removes one attendee's wallet pass at the provider and deletes the WalletPass row,
 * same core logic as handleDeleteAttendeeWalletPass's single-attendee path - the attendee reads as
 * never having added a pass afterward. */
async function deleteOneWalletPass(
  db: PrismaClient,
  eventId: string,
  target: { attendeeId: string; providerPassId: string; providerRemovedAt: Date | null },
  provider: WalletPassProvider,
  audit: OpsAuditContext,
): Promise<"deleted" | "skipped"> {
  // The target list was loaded earlier with a plain query: an attendee erased since is left alone,
  // and the check is repeated under the row lock before the provider is called.
  if (!(await attendeeIsLive(db, target.attendeeId))) return "skipped";
  // Already removed (PR 3's own "Remove from provider", possibly by another request in this
  // same selection) - nothing left to call deletePass for.
  if (!target.providerRemovedAt) {
    await provider.deletePass(target.providerPassId);
  }
  const deleted = await db.$transaction(async (tx) => {
    // An erasure keeps the row (see handleDeleteAttendeeWalletPass).
    const locked = await lockAttendeeRow(tx, target.attendeeId);
    if (!locked || locked.erased) return false;
    await deleteWalletPassRow(tx, target.attendeeId);
    await writeActionLog(tx, {
      event_id: eventId,
      attendee_id: target.attendeeId,
      action_type: "wallet_pass_deleted",
      audit,
      metadata: { bulk: true },
    });
    return true;
  });
  return deleted ? "deleted" : "skipped";
}

/** POST /api/admin/events/:eventId/attendees/bulk-wallet-delete - permanently remove the wallet
 * pass for a selection of attendees at once, from the Attendees list's row-selection bulk bar.
 * Same owned-id/chunked-Promise.allSettled shape as the sibling bulk endpoints; attendees with no
 * WalletPass row count as skipped rather than errored. Irreversible, gated behind its own confirm
 * dialog on the frontend. */
export async function handleBulkDeleteAttendeeWalletPass(c: Context, db: PrismaClient): Promise<Response> {
  return runBulkWalletAction(c, db, "deleted", "wallet_delete", deleteOneWalletPass, { ignoreWalletEnabled: true });
}

/** Removes one selected attendee's wallet pass at the provider while keeping the local row and its
 * history - same removeOneWalletPassFromProvider (packages/tickets) the single-attendee "Remove
 * from provider" route uses. Not voided/expired, or the provider doesn't support remote
 * deletion, count as skipped. */
async function removeOneWalletPassForBulk(
  db: PrismaClient,
  eventId: string,
  target: {
    attendeeId: string;
    providerPassId: string;
    status: string;
    userProvidedId: string | null;
    providerCommandedAt: Date | null;
    providerRemovedAt: Date | null;
  },
  provider: WalletPassProvider,
  audit: OpsAuditContext,
): Promise<"removed" | "skipped"> {
  if (target.status !== "voided" && target.status !== "expired") return "skipped";
  if (!provider.capabilities.remoteDelete) return "skipped";
  const outcome = await removeOneWalletPassFromProvider(
    db,
    eventId,
    {
      attendeeId: target.attendeeId,
      providerPassId: target.providerPassId,
      userProvidedId: target.userProvidedId,
      status: target.status,
      providerCommandedAt: target.providerCommandedAt,
      providerRemovedAt: target.providerRemovedAt,
    },
    provider,
    audit,
    { bulk: true },
  );
  return outcome === "removed" ? "removed" : "skipped";
}

/** POST /api/admin/events/:eventId/attendees/bulk-wallet-remove - permanently remove the wallet
 * pass at the provider for a selection of attendees at once, keeping the local row and its history
 * (distinct from bulk-wallet-delete above, which wipes the row). Attendees with no pass, a pass
 * that isn't voided/expired, or one already removed count as skipped. */
export async function handleBulkRemoveAttendeeWalletPass(c: Context, db: PrismaClient): Promise<Response> {
  return runBulkWalletAction(c, db, "removed", "wallet_remove", removeOneWalletPassForBulk, {
    ignoreWalletEnabled: true,
  });
}

/** POST /api/admin/events/:eventId/attendees — manual attendee create (admin/superadmin). */
export async function handleCreateEventAttendee(c: Context, db: PrismaClient): Promise<Response> {
  const eventIdOrRes = requireEventId(c);
  if (eventIdOrRes instanceof Response) return eventIdOrRes;
  const eventId = eventIdOrRes;

  const forbidden = await assertEventManageAccess(c, db, eventId);
  if (forbidden) return forbidden;

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid json" }, 400);
  }

  const parsed = createAttendeeSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "validation_failed" }, 400);
  }

  const { email, first_name, last_name, company, department, ticket_type, custom_data } = parsed.data;
  const name = [first_name, last_name].filter(Boolean).join(" ");

  if (await attendeeAddressIsTaken(db, eventId, email)) {
    return c.json(
      { code: "email_taken", error: "This email is already registered for this event." },
      409,
    );
  }

  let allowedFields: EventItemContent[];
  try {
    allowedFields = await loadEventCustomDataFields(db, eventId);
  } catch (err) {
    return c.json(customDataErrorPayload(err), 400);
  }
  let customData: Prisma.InputJsonValue | undefined;
  try {
    const built = buildCustomDataFromInput(allowedFields, custom_data);
    customData = built;
  } catch (err) {
    return c.json(customDataErrorPayload(err), 400);
  }

  try {
    const created = await runEventCapacityTransaction(db, eventId, async (tx) => {
      // Catalog membership check (batch 04 / #351) - moved inside the transaction and locked
      // against a concurrent ticket-type DELETE (TOCTOU fix, code review): validating on the bare
      // `db` before this transaction opened let a concurrent delete's in-use recheck pass (it
      // couldn't see this uncommitted row) and remove the type this attendee is about to
      // reference. Only taken when a type is actually being set, so attendees that don't
      // reference one at all never pay for the lock.
      if (ticket_type) {
        await acquireEventTicketTypesLock(tx, eventId);
        const ticketTypeError = await validateTicketTypeCatalog(tx, eventId, ticket_type);
        if (ticketTypeError) throw new TransactionResponseError(c.json(ticketTypeError, 400));
      }

    }, async (tx) => {
      const capacityResult = await assertEventCapacityForIncoming(c, tx, eventId, 1);
      if (capacityResult instanceof Response) throw new TransactionResponseError(capacityResult);
      const capacityForced =
        capacityResult && "forced" in capacityResult ? capacityResult : undefined;

      const row = await tx.attendee.create({
        data: {
          id: randomUUID(),
          event_id: eventId,
          email,
          name,
          first_name,
          last_name,
          company: company?.trim() ? company.trim() : null,
          department: department?.trim() ? department.trim() : null,
          ticket_type: ticket_type?.trim() ? ticket_type.trim() : null,
          ...(customData !== undefined ? { custom_data: customData } : {}),
          rsvp_status: "none",
          rsvp_source: "admin",
          client_timezone: resolveClientTimezone(c),
        },
        select: ATTENDEE_DETAIL_SELECT,
      });

      const audit = adminAuditFromContext(c);
      await writeActionLog(tx, {
        event_id: eventId,
        attendee_id: row.id,
        action_type: "attendee_created_manual",
        audit,
        ...(capacityForced
          ? {
              metadata: {
                forced: true,
                capacity: capacityForced.capacity,
                current: capacityForced.current,
              },
            }
          : {}),
      });
      // Also written to the central admin audit log (Instance Settings → Audit log) - see
      // the matching note on attendee_erased above for why attendee lifecycle events need a
      // record outside the attendee's own (deletable) AttendeeActionLog trail.
      const event = await tx.event.findUnique({ where: { id: eventId }, select: { organization_id: true, title: true } });
      await writeAttendeeLifecycleAuditLog(tx, c, audit, event?.organization_id ?? null, "attendee_created_manual", {
        event_id: eventId,
        event_title: event?.title,
        attendee_id: row.id,
        attendee_name: row.name,
        attendee_email: row.email,
      });

      return row;
    });

    publishActivityChanged(eventId);
    // Issue the ticket now, inside this explicit and already-audited create action, so the
    // ticket/wallet links are usable immediately - e.g. handed to the attendee through a channel
    // outside Admitto's own mailer - instead of only after a ticket email has been sent. Kept
    // best-effort: BASE_URL not being configured yet (or any other issuance hiccup) must not fail
    // attendee creation, since the link can still be minted later via ticket-link/resend the same
    // way an imported attendee's can. `created` is re-read after either "issued" or
    // "already_issued" (bot review) - issueTicket bumps the row's `updated_at` whenever *any*
    // caller actually mints it, and "already_issued" means a concurrent request (e.g. another
    // admin reacting to the just-published activity update and requesting this same attendee's
    // ticket link) won that mint a moment before this call. Without the refresh, the stale
    // pre-mint value in `created` would ship as this response's `updated_at`, failing the very
    // next optimistic-concurrency PATCH the admin makes against it.
    let dtoSourceRow = created;
    try {
      const baseUrl = await resolveInstanceBaseUrl(db, process.env);
      const issueResult = await issueTicket(created.id, db, baseUrl);
      if (issueResult.status === "issued" || issueResult.status === "already_issued") {
        dtoSourceRow = await db.attendee.findUniqueOrThrow({
          where: { id: created.id },
          select: ATTENDEE_DETAIL_SELECT,
        });
      }
    } catch {
      // Swallowed - see comment above.
    }
    const dto = await buildAttendeeDetailDto(db, eventId, dtoSourceRow);
    return c.json(dto, 201);
  } catch (err) {
    if (err instanceof TransactionResponseError) return err.response;
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return c.json(
        { code: "email_taken", error: "This email is already registered for this event." },
        409,
      );
    }
    console.error("handleCreateEventAttendee failed:", err);
    return c.json({ error: "server error" }, 500);
  }
}

/**
 * The template that a single resend names, when it names one (the Delivery log's row-level "Resend" sends the template that bounced). A delivery
 * of a system mail, the notice that a pass was revoked, is in the log, so its row can be asked to be sent again: refused like a bulk send of
 * one, because it would send the ticket or the notice to a guest it was never meant for. Null when there is nothing to refuse.
 */
function refusedResendTemplate(db: PrismaClient, eventId: string, templateId: string | undefined): Promise<Response | null> {
  return templateId ? assertTemplateForEvent(db, eventId, templateId) : Promise.resolve(null);
}

/** POST /api/admin/events/:eventId/attendees/:id/resend */
export async function handleResendEventAttendeeTicket(
  c: Context,
  db: PrismaClient,
  mailDeps: MailDeliveryDeps = {},
  injectedBaseUrl?: string,
): Promise<Response> {
  const attendeeContextOrRes = await requireManagedEventAttendee(c, db);
  if (attendeeContextOrRes instanceof Response) return attendeeContextOrRes;
  const { attendee: existing, attendeeId, eventId } = attendeeContextOrRes;

  let body: unknown;
  const parsedBody = await parseOptionalJsonBody(c);
  if (parsedBody instanceof Response) return parsedBody;
  body = parsedBody;

  const parsed = resendBodySchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "validation_failed" }, 400);
  }

  const refusedTemplate = await refusedResendTemplate(db, eventId, parsed.data.templateId);
  if (refusedTemplate) return refusedTemplate;

  const to = parsed.data.to;
  const alternate = Boolean(to && to !== existing.email);

  // SECURITY NOTE (ADR 0021): `to` is validated as email format only — no domain allowlist.
  // Per-attendee and global-per-user rate limits apply. All resends are audit-logged.
  // A domain allowlist per org/event is planned for v0.5 (see follow-up task).
  // Rationale: admins legitimately resend to corporate relay addresses outside the registrant's
  // personal domain; a hardcoded allowlist would break that use-case without org configuration.
  const baseUrlOrRes = await resolveMailInstanceBaseUrl(c, db, process.env, injectedBaseUrl);
  if (baseUrlOrRes instanceof Response) return baseUrlOrRes;
  const resendAudit = adminAuditFromContext(c);
  let sendResult;
  try {
    sendResult = await resendTicketEmail(attendeeId, db, process.env, mailDeps, {
      to,
      templateId: parsed.data.templateId,
      baseUrl: baseUrlOrRes,
      timezone: resolveClientTimezone(c) ?? undefined,
      actorUserId: resendAudit.operator,
      sessionId: resendAudit.sessionId,
    });
  } catch (err) {
    if (err instanceof TemplateNotFoundError) {
      return c.json({ error: "template_not_found" }, 404);
    }
    const mailErr = mailTransportSetupErrorResponse(c, err);
    if (mailErr) return mailErr;
    throw err;
  }

  const skipped = sendResult.skipped.find((s) => s.attendeeId === attendeeId);
  if (skipped) {
    return c.json({ error: "resend_skipped", reason: skipped.reason }, 422);
  }

  const created = sendResult.deliveries.find((d) => d.attendeeId === attendeeId);
  if (!created) {
    return c.json({ error: "delivery_not_created" }, 500);
  }

  const deliveryRow = await db.emailDelivery.findUnique({
    where: { id: created.deliveryId },
  });

  if (!deliveryRow || deliveryRow.event_id !== eventId) {
    return c.json({ error: "delivery_not_found" }, 500);
  }

  const { items: deliveries } = await listDeliveries(
    { eventId, filters: { attendeeId } },
    db,
  );
  const latest = deliveries.find((d) => d.id === created.deliveryId);
  if (!latest) {
    return c.json({ error: "delivery_not_found" }, 500);
  }

  await db.$transaction(async (tx) => {
    await writeActionLog(tx, {
      event_id: eventId,
      attendee_id: attendeeId,
      action_type: "ticket_resent",
      audit: resendAudit,
      metadata: { alternate },
    });
  });

  return c.json(toDeliveryDto(latest));
}

/**
 * POST /api/admin/events/:eventId/attendees/:id/ticket-link
 * Returns the attendee's ticket URL for an authorised admin to copy and hand to the attendee
 * directly through a channel outside Admitto's own mailer - same authorisation model as resend.
 * Issues the ticket on demand (idempotent, ADR 0001: "issuance is independent of any carrier")
 * when this is the first link ever requested for the attendee, so the admin doesn't have to send
 * a ticket email first just to get a link. The raw token is decrypted only in the point of use
 * (resolveAttendeeMailLinks), never returned as an attendee DTO field.
 */
export async function handleGetAttendeeTicketLink(
  c: Context,
  db: PrismaClient,
  injectedBaseUrl?: string,
): Promise<Response> {
  const attendeeContextOrRes = await requireManagedEventAttendee(c, db);
  if (attendeeContextOrRes instanceof Response) return attendeeContextOrRes;
  const { attendeeId, eventId } = attendeeContextOrRes;

  const baseUrlOrRes = await resolveMailInstanceBaseUrl(c, db, process.env, injectedBaseUrl);
  if (baseUrlOrRes instanceof Response) return baseUrlOrRes;

  // The attendee above came from a plain read, which does not wait for an erasure that is still
  // open: an issued ticket would be resolved from the token as it was before. This check takes the
  // attendee's row lock first, so that erasure finishes and the operator gets attendee_erased.
  const erased = await requireAttendeeStillLive(c, db, attendeeId);
  if (erased) return erased;

  let ticketUrl: string;
  try {
    // Check status before trusting any pre-existing token: a cancelled/revoked attendee who
    // was issued a ticket before being cancelled must not still hand out a working link here
    // (security review, 2026-08-24) - issueTicket's own status check runs before its token_hash
    // check, so this catches that case even though resolveAttendeeMailLinks below would not.
    const issueResult = await issueTicket(attendeeId, db, baseUrlOrRes);
    if (issueResult.status === "not_issuable") {
      return c.json({ error: "ticket_not_issued" }, 422);
    }
    ticketUrl = (await resolveAttendeeMailLinks(attendeeId, db, baseUrlOrRes)).ticket_url;
  } catch (err) {
    // Only the specific "nothing to build a link from yet" shape is a real 422 - a decryption
    // failure or a DB error hitting this same call is a genuine server error and must not be
    // reported to the admin as "this attendee just hasn't been sent a ticket".
    const notIssued =
      err instanceof Error &&
      (err.message.includes("missing token_enc") || err.message.includes("missing public_ref"));
    if (!notIssued) throw err;
    return c.json({ error: "ticket_not_issued" }, 422);
  }

  // Logged under the attendee's lock: an erasure that committed since the check above is seen here,
  // and the link, which it has just invalidated, is not handed out.
  if (!(await logTicketLinkRetrieved(c, db, eventId, attendeeId))) return c.json({ error: "attendee_erased" }, 409);

  return c.json({ url: ticketUrl });
}

/**
 * POST /api/admin/events/:eventId/attendees/:id/dismiss-bounce
 * Acknowledges the Communication bounce notifier for this attendee (Delivery log row menu),
 * without resending anything. No "is this attendee actually bounced" guard - the UI only ever
 * shows this action for a bounced row, and the write is idempotent and harmless outside that
 * case (nothing else reads it besides the bounced-count query, which already compares the
 * timestamp against the attendee's latest delivery).
 */
export async function handleDismissAttendeeBounce(c: Context, db: PrismaClient): Promise<Response> {
  const attendeeContextOrRes = await requireManagedEventAttendee(c, db);
  if (attendeeContextOrRes instanceof Response) return attendeeContextOrRes;
  const { attendeeId, eventId } = attendeeContextOrRes;

  const dismissedAt = new Date();
  const dismissed = await db.$transaction(async (tx) => {
    // erased_at: an attendee erased since the check above is refused, not written to.
    const { count } = await tx.attendee.updateMany({
      where: { id: attendeeId, event_id: eventId, erased_at: null },
      data: { email_bounce_dismissed_at: dismissedAt },
    });
    if (count === 0) return false;
    await writeActionLog(tx, {
      event_id: eventId,
      attendee_id: attendeeId,
      action_type: "bounce_dismissed",
      audit: adminAuditFromContext(c),
      metadata: {},
    });
    return true;
  });
  if (!dismissed) return c.json({ error: "attendee_erased" }, 409);

  return c.json({ email_bounce_dismissed_at: dismissedAt.toISOString() });
}

/**
 * POST /api/admin/events/:eventId/attendees/:id/revoke-checkin
 * Admin/superadmin only (assertEventManageAccess) — reverses this attendee's
 * current admission regardless of who checked them in or when, distinct from
 * the operator-facing device-scoped "undo my last scan" on the check-in page.
 */
export async function handleRevokeAttendeeCheckIn(c: Context, db: PrismaClient): Promise<Response> {
  const eventIdOrRes = requireEventId(c);
  if (eventIdOrRes instanceof Response) return eventIdOrRes;
  const eventId = eventIdOrRes;
  const attendeeIdOrRes = requireAttendeeId(c);
  if (attendeeIdOrRes instanceof Response) return attendeeIdOrRes;
  const attendeeId = attendeeIdOrRes;

  const forbidden = await assertEventManageAccess(c, db, eventId);
  if (forbidden) return forbidden;

  const existing = await loadAttendeeInEvent(db, eventId, attendeeId);
  if (!existing) return c.json({ error: "forbidden" }, 403);
  // An erased attendee's admission is part of the final counts: it is not revoked afterwards.
  if (existing.erased_at) return c.json({ error: "attendee_erased" }, 409);

  try {
    const result = await revokeCheckIn(
      { eventId, attendeeId, audit: adminAuditFromContext(c) },
      db,
    );
    return c.json(result);
  } catch (err) {
    if (err instanceof UndoNotAllowedError) {
      // Distinct messages for "genuinely not admitted" vs "lost a
      // concurrent-revoke race" (review finding) — matches the sibling
      // handleCheckinUndo's err.message passthrough for the same error type.
      return c.json({ error: err.message }, 409);
    }
    // Erased between the check above and the revoke (the domain function refuses it under a lock).
    const erased = attendeeErasedAnswer(c, err);
    if (erased) return erased;
    // revokeCheckIn cascades into the same item-reset path as handleRevokeAttendeeItem
    // (resetItems: true), which can throw IllegalItemTransitionError for a blocked pass —
    // reuse the same 409 mapping instead of falling through to a raw 500.
    return itemTransitionErrorResponse(c, err, "handleRevokeAttendeeCheckIn");
  }
}

// Shared with apps/admin's own DTO of the same name (single source of truth in @admitto/db) so
// the two don't drift out of sync by hand.
type WalletPassActionDto = WalletPassApiFields;

// Shared by buildAttendeeDetailDto's row param and serializeWalletPassAction below - both
// independently needed this exact shape (a WalletPass row as read straight off Prisma), and
// keeping two inline copies in sync had already started drifting into new-code duplication.
type WalletPassRow = {
  status: string;
  issued_at: Date | null;
  voided_at: Date | null;
  apple_url: string | null;
  android_url: string | null;
  last_synced_at: Date | null;
  last_error_code: string | null;
  apple_active_registrations: number | null;
  apple_inactive_registrations: number | null;
  google_active_registrations: number | null;
  google_inactive_registrations: number | null;
  samsung_active_registrations: number | null;
  samsung_inactive_registrations: number | null;
  first_downloaded_at: string | null;
  registration_checked_at: Date | null;
  first_confirmed_at: Date | null;
  user_agent: string | null;
  user_agent_captured_at: Date | null;
  provider_removed_at: Date | null;
  provider_pass_id: string | null;
  user_provided_id: string | null;
  left_behind_pass_id: string | null;
};

function serializeWalletPassAction(pass: WalletPassRow): WalletPassActionDto {
  return {
    status: pass.status as WalletPassStatus,
    issued_at: pass.issued_at ? pass.issued_at.toISOString() : null,
    voided_at: pass.voided_at ? pass.voided_at.toISOString() : null,
    apple_url: pass.apple_url,
    android_url: pass.android_url,
    last_synced_at: pass.last_synced_at ? pass.last_synced_at.toISOString() : null,
    last_error_code: pass.last_error_code,
    apple_active_registrations: pass.apple_active_registrations,
    apple_inactive_registrations: pass.apple_inactive_registrations,
    google_active_registrations: pass.google_active_registrations,
    google_inactive_registrations: pass.google_inactive_registrations,
    samsung_active_registrations: pass.samsung_active_registrations,
    samsung_inactive_registrations: pass.samsung_inactive_registrations,
    first_downloaded_at: pass.first_downloaded_at,
    registration_checked_at: pass.registration_checked_at ? pass.registration_checked_at.toISOString() : null,
    first_confirmed_at: pass.first_confirmed_at ? pass.first_confirmed_at.toISOString() : null,
    user_agent: pass.user_agent,
    user_agent_captured_at: pass.user_agent_captured_at ? pass.user_agent_captured_at.toISOString() : null,
    provider_removed_at: pass.provider_removed_at ? pass.provider_removed_at.toISOString() : null,
  };
}

/** A provider call failed (network, auth, rejected by PassCreator, ...) - surface the machine
 * code, same convention as the rest of the admin API (AGENTS.md "Admin API errors in the UI"),
 * for the frontend to map through operatorApiErrorMessage rather than showing a raw message. */
function walletProviderErrorResponse(c: Context, err: unknown, logContext: string): Response {
  const code = err instanceof WalletProviderError ? err.code : "wallet_provider_rejected";
  console.error(`${logContext} failed:`, { reason: walletFailureCode(err) });
  return c.json({ error: code }, 502);
}

/** Shared preamble for the wallet lifecycle actions below (void/restore/reissue/refresh/delete):
 * validates params/access, loads the attendee's existing WalletPass id and the event's configured
 * provider. Every action requires an already-issued pass (created by the on-demand "Add to
 * Wallet" flow) - there is nothing to void/restore/reissue otherwise.
 *
 * `ignoreWalletEnabled` resolves the provider from the event's credentials alone, without the
 * wallet master switch - for read-only actions (Refresh status) that must keep working once the
 * feature is switched off. */
async function loadWalletActionContext(
  c: Context,
  db: PrismaClient,
  eventId: string,
  options: { ignoreWalletEnabled?: boolean } = {},
): Promise<
  | Response
  | {
      attendeeId: string;
      qrPayload: string | null;
      externalUuid: string | null;
      tokenEnc: string | null;
      providerPassId: string;
      previousStatus: string;
      userProvidedId: string | null;
      providerCommandedAt: Date | null;
      providerRemovedAt: Date | null;
      /** Canonical expiry (plan v4.2 step 6) - null unless Event.wallet_expiration_mode was
       * "event_end" when this pass was last issued/reissued. Restore's own gate below refuses once
       * this has passed, the same way it already refuses once the event itself is over. */
      expiresAt: Date | null;
      /** When the event is over, and whether it is archived (isWalletAddClosed) - what the Restore
       * gate needs. */
      eventEnd: EventEndInput & { archivedAt: Date | null };
      provider: WalletPassProvider;
    }
> {
  const attendeeIdOrRes = requireAttendeeId(c);
  if (attendeeIdOrRes instanceof Response) return attendeeIdOrRes;
  const attendeeId = attendeeIdOrRes;

  const forbidden = await assertEventManageAccess(c, db, eventId);
  if (forbidden) return forbidden;

  const [attendee, event] = await Promise.all([
    db.attendee.findUnique({
      where: { id: attendeeId },
      select: {
        event_id: true,
        erased_at: true,
        qr_payload: true,
        external_uuid: true,
        token_enc: true,
        wallet_pass: {
          select: {
            provider_pass_id: true,
            status: true,
            user_provided_id: true,
            provider_commanded_at: true,
            provider_removed_at: true,
            expires_at: true,
          },
        },
      },
    }),
    db.event.findUnique({
      where: { id: eventId },
      select: {
        wallet_enabled: true,
        wallet_template_id: true,
        wallet_api_key_enc: true,
        wallet_field_mapping: true,
        date: true,
        event_hours_start: true,
        event_hours_end: true,
        timezone: true,
        archived_at: true,
      },
    }),
  ]);
  if (attendee?.event_id !== eventId) return c.json({ error: "forbidden" }, 403);
  if (!event) return c.json({ error: "forbidden" }, 403);
  // An erased attendee's pass is deleted at the provider by the erasure itself, not by an admin
  // action: voiding, restoring or refreshing it would only touch a pass that is about to go.
  if (attendee.erased_at) return c.json({ error: "attendee_erased" }, 409);
  if (!attendee.wallet_pass?.provider_pass_id) return c.json({ error: "no_wallet_pass" }, 404);

  const providerConfig = {
    walletTemplateId: event.wallet_template_id,
    walletApiKeyEnc: event.wallet_api_key_enc,
    walletFieldMapping: parseWalletFieldMapping(event.wallet_field_mapping),
  };
  const provider = options.ignoreWalletEnabled
    ? resolveConfiguredWalletProvider(providerConfig)
    : resolveWalletProvider({ ...providerConfig, walletEnabled: event.wallet_enabled });
  if (!provider) return c.json({ error: "wallet_not_configured" }, 409);

  return {
    attendeeId,
    qrPayload: attendee.qr_payload,
    externalUuid: attendee.external_uuid,
    tokenEnc: attendee.token_enc,
    providerPassId: attendee.wallet_pass.provider_pass_id,
    previousStatus: attendee.wallet_pass.status,
    userProvidedId: attendee.wallet_pass.user_provided_id,
    providerCommandedAt: attendee.wallet_pass.provider_commanded_at,
    providerRemovedAt: attendee.wallet_pass.provider_removed_at,
    expiresAt: attendee.wallet_pass.expires_at,
    eventEnd: {
      date: event.date,
      eventHoursStart: event.event_hours_start,
      eventHoursEnd: event.event_hours_end,
      timezone: event.timezone,
      archivedAt: event.archived_at,
    },
    provider,
  };
}

/** What a write to the WalletPass row can end in besides the updated row: the attendee was erased
 * (the route then answers 409 `attendee_erased`) or the pass was removed at the provider (409
 * `wallet_pass_removed`). The strings are the error codes the API answers with. */
type WalletPassWriteRefusal = "attendee_erased" | "wallet_pass_removed";

/** Applies a validity change to the WalletPass row only while it has not been removed at the
 * provider, in the same statement (`provider_removed_at: null` in the where clause). The routes
 * that call this read the row before their provider call, so a Remove that completed in between
 * would otherwise be overwritten with an `active`/`voided` status on a pass that no longer exists
 * at the provider. Returns the updated row, or why nothing was written. */
async function updateWalletPassUnlessRemoved(
  tx: Prisma.TransactionClient,
  attendeeId: string,
  data: Prisma.WalletPassUpdateManyMutationInput,
): Promise<Prisma.WalletPassGetPayload<object> | WalletPassWriteRefusal> {
  // Attendee row first, like an erasure (no deadlock over the pass row); an attendee erased since
  // the route read the pass gets nothing written.
  const locked = await lockAttendeeRow(tx, attendeeId);
  if (!locked || locked.erased) return "attendee_erased";
  const { count } = await tx.walletPass.updateMany({
    where: { attendee_id: attendeeId, provider_removed_at: null },
    data,
  });
  if (count === 0) return "wallet_pass_removed";
  return tx.walletPass.findUniqueOrThrow({ where: { attendee_id: attendeeId } });
}

/** What void, restore and reissue do after the provider has answered: the change to the pass row
 * (see updateWalletPassUnlessRemoved) and its entry in the attendee's activity log, in one
 * transaction, so a refused write leaves no entry behind. Returns the updated row, or why nothing
 * was written (the route answers 409 with that code). */
function updateWalletPassAndLog(
  db: PrismaClient,
  c: Context,
  eventId: string,
  ctx: { attendeeId: string; previousStatus: string },
  actionType: "wallet_pass_voided" | "wallet_pass_restored" | "wallet_pass_reissued",
  data: Prisma.WalletPassUpdateManyMutationInput,
): Promise<Prisma.WalletPassGetPayload<object> | WalletPassWriteRefusal> {
  return db.$transaction(async (tx) => {
    const row = await updateWalletPassUnlessRemoved(tx, ctx.attendeeId, data);
    if (typeof row !== "string") {
      await writeActionLog(tx, {
        event_id: eventId,
        attendee_id: ctx.attendeeId,
        action_type: actionType,
        audit: adminAuditFromContext(c),
        metadata: { previous_status: ctx.previousStatus },
      });
    }
    return row;
  });
}

/** The last check before a call that changes a pass at the provider (void, restore, push the
 * content, delete): the context the route loaded was read with a plain query, which does not wait
 * for an erasure that is still open. This takes the attendee's row lock in a short transaction, so
 * that erasure finishes first and the route answers 409 `attendee_erased` before the provider is
 * called, instead of after. */
async function requireAttendeeStillLive(c: Context, db: PrismaClient, attendeeId: string): Promise<Response | null> {
  return (await attendeeIsLive(db, attendeeId)) ? null : c.json({ error: "attendee_erased" }, 409);
}

/** `409 attendee_erased` for a domain error that says the attendee was erased between the route's
 * plain read and the function's own lock (an item or check-in revoke, a note edit or delete), or
 * null for any other error. Without it the words of the domain error would reach the client in
 * place of the code the admin app maps to its own message. */
function attendeeErasedAnswer(c: Context, err: unknown): Response | null {
  const erased = (err instanceof IllegalItemTransitionError || err instanceof NoteNotFoundError) && err.erased;
  return erased ? c.json({ error: "attendee_erased" }, 409) : null;
}

/** A pass Admitto has removed from the provider (PR 3) can no longer be void/restore/push'd -
 * there is nothing left there to command. Shared by the three single-attendee actions below that
 * still need this rejected explicitly (Refresh reads `providerRemovedAt` itself and Delete/Remove
 * treat it as their own success/no-op case, so neither calls this). */
function requireNotRemoved(c: Context, ctx: { providerRemovedAt: Date | null }): Response | null {
  if (!ctx.providerRemovedAt) return null;
  return c.json({ error: "wallet_pass_removed" }, 409);
}

/** POST /api/admin/events/:eventId/attendees/:id/wallet/void - read-only-adjacent: it never
 * refreshes content or reactivates anything, only marks the pass invalid at the provider, so it
 * works on an archived event and with the event's Wallet switch off, same as Refresh status
 * (`ignoreWalletEnabled`, no `guardArchivedEvent` in app.ts) - an operator winding down an ended
 * event needs to be able to void passes there. */
export async function handleVoidAttendeeWalletPass(c: Context, db: PrismaClient): Promise<Response> {
  const eventIdOrRes = requireEventId(c);
  if (eventIdOrRes instanceof Response) return eventIdOrRes;
  const eventId = eventIdOrRes;

  const ctx = await loadWalletActionContext(c, db, eventId, { ignoreWalletEnabled: true });
  if (ctx instanceof Response) return ctx;
  const removed = requireNotRemoved(c, ctx);
  if (removed) return removed;

  const erased = await requireAttendeeStillLive(c, db, ctx.attendeeId);
  if (erased) return erased;

  try {
    await ctx.provider.voidPass(ctx.providerPassId);
  } catch (err) {
    return walletProviderErrorResponse(c, err, "handleVoidAttendeeWalletPass");
  }

  const updated = await updateWalletPassAndLog(db, c, eventId, ctx, "wallet_pass_voided", {
    status: "voided",
    voided_at: new Date(),
    provider_commanded_at: new Date(),
    last_error_code: null,
  });
  if (typeof updated === "string") return c.json({ error: updated }, 409);
  return c.json(serializeWalletPassAction(updated));
}

/** POST /api/admin/events/:eventId/attendees/:id/wallet/restore - 409 once the event is over or archived
 * (`wallet_restore_closed`), and 409 `wallet_pass_removed` for a pass removed at the provider. */
export async function handleRestoreAttendeeWalletPass(c: Context, db: PrismaClient): Promise<Response> {
  const eventIdOrRes = requireEventId(c);
  if (eventIdOrRes instanceof Response) return eventIdOrRes;
  const eventId = eventIdOrRes;

  const ctx = await loadWalletActionContext(c, db, eventId);
  if (ctx instanceof Response) return ctx;
  const removed = requireNotRemoved(c, ctx);
  if (removed) return removed;
  // The server decides, whatever the UI showed: once the event is over (or archived) nothing may
  // make a pass valid again.
  if (isWalletAddClosed(ctx.eventEnd)) return c.json({ error: "wallet_restore_closed" }, 409);
  // Canonical expiry (plan v4.2 step 6) outranks a manual Restore too - once Admitto's own
  // expires_at has passed, the pass is done the same way it's done once the event itself is over,
  // regardless of what the provider itself would say about it.
  if (ctx.expiresAt && ctx.expiresAt.getTime() <= Date.now()) {
    return c.json({ error: "wallet_restore_expired" }, 409);
  }

  const erased = await requireAttendeeStillLive(c, db, ctx.attendeeId);
  if (erased) return erased;

  try {
    await ctx.provider.restorePass(ctx.providerPassId);
  } catch (err) {
    return walletProviderErrorResponse(c, err, "handleRestoreAttendeeWalletPass");
  }

  const updated = await updateWalletPassAndLog(db, c, eventId, ctx, "wallet_pass_restored", {
    status: "active",
    voided_at: null,
    provider_commanded_at: new Date(),
    last_error_code: null,
  });
  if (typeof updated === "string") return c.json({ error: updated }, 409);
  return c.json(serializeWalletPassAction(updated));
}

/**
 * POST /api/admin/events/:eventId/attendees/:id/wallet/reissue - pushes the attendee's current
 * name/ticket type/event details to the provider via updatePass (PATCH, not delete+recreate,
 * which trips a known PassCreator 402 bug). The barcode value is recovered from the attendee's
 * own existing identifier (agency qr_payload/external_uuid, or the decrypted internal token) and
 * reused as-is - reissue must never mint a new one, or the pass's barcode stops matching the
 * attendee's actual ticket.
 */
export async function handleReissueAttendeeWalletPass(c: Context, db: PrismaClient): Promise<Response> {
  const eventIdOrRes = requireEventId(c);
  if (eventIdOrRes instanceof Response) return eventIdOrRes;
  const eventId = eventIdOrRes;

  const ctx = await loadWalletActionContext(c, db, eventId);
  if (ctx instanceof Response) return ctx;
  const removed = requireNotRemoved(c, ctx);
  if (removed) return removed;

  let scanned: string | null = ctx.qrPayload ?? ctx.externalUuid;
  if (!scanned && ctx.tokenEnc) {
    try {
      scanned = decryptFromString(ctx.tokenEnc);
    } catch (err) {
      // A malformed token_enc, or one written under an ENCRYPTION_KEY version no longer
      // available, must not escape as a bare 500 - same machine-readable response as the
      // "nothing to build a barcode from" case right below.
      console.error("handleReissueAttendeeWalletPass token decrypt failed:", { reason: walletFailureCode(err) });
      return c.json({ error: "attendee_not_issued" }, 409);
    }
  }
  if (!scanned) return c.json({ error: "attendee_not_issued" }, 409);

  const resolved = await resolveTicket(scanned, db, { eventId });
  if (!resolved) return c.json({ error: "attendee_not_issued" }, 409);

  const display = await resolveTicketPageDisplay(db, resolved);
  const customFieldPlaceholders = await resolveWalletCustomFieldPlaceholders(
    db,
    eventId,
    display.attendee.custom_data,
    display.event.walletFieldMapping,
  );
  const input = buildWalletPassInput(display, scanned, customFieldPlaceholders);

  // The content above was read with plain queries: the last check before it leaves.
  const erased = await requireAttendeeStillLive(c, db, ctx.attendeeId);
  if (erased) return erased;

  let result;
  try {
    result = await ctx.provider.updatePass(ctx.providerPassId, input);
  } catch (err) {
    // Conditional like every write on this path: a removal that landed during the provider call
    // freezes the row, so the error code is not recorded onto it.
    await db.walletPass.updateMany({
      where: { attendee_id: ctx.attendeeId, provider_removed_at: null },
      data: { last_error_code: err instanceof WalletProviderError ? err.code : "wallet_provider_rejected" },
    });
    return walletProviderErrorResponse(c, err, "handleReissueAttendeeWalletPass");
  }

  // updatePass only patches the provider's content, never its voided flag (that's Restore's job, a
  // separate explicit action) - status/voided_at are deliberately left untouched here so an
  // already-voided pass stays voided instead of falsely reporting "active" while the installed pass
  // is still invalid at the provider, which would also hide the Restore action.
  const updated = await updateWalletPassAndLog(db, c, eventId, ctx, "wallet_pass_reissued", {
    download_url: result.downloadUrl,
    apple_url: result.appleUrl,
    android_url: result.androidUrl,
    last_error_code: null,
    last_synced_at: new Date(),
    // Kept in sync with the same expirationDate input just pushed above - see
    // reissue-wallet-pass.ts's own reissueOneWalletPass (the bulk/background counterpart of this
    // single-attendee action) for why this doesn't also bump provider_commanded_at (bot review:
    // this route duplicated that function's provider push but had drifted from its expires_at
    // write).
    expires_at: display.event.walletExpirationMode === "event_end" ? eventEndsAtUtc(display.event) : null,
  });
  if (typeof updated === "string") return c.json({ error: updated }, 409);
  return c.json(serializeWalletPassAction(updated));
}

/**
 * POST /api/admin/events/:eventId/attendees/:id/wallet/refresh-status - pulls this attendee's
 * current device-registration status directly from the provider (a read, not a push - the
 * opposite direction from reissue above), instead of waiting for the periodic wallet_sync worker
 * job to get to this row (up to WALLET_SYNC_STALE_MS old, and capped at
 * WALLET_SYNC_BATCH_LIMIT rows per tick system-wide - packages/wallet/src/registration-sync.ts).
 * For an operator staring at one specific attendee who Passcreator's own dashboard already shows
 * as registered while Admitto still doesn't, this is the immediate fix. Read-only at the
 * provider - no writeActionLog entry, matching the periodic sync's own behavior (a status pull
 * isn't an operator action on the pass the way void/restore/reissue/delete are).
 */
export async function handleRefreshAttendeeWalletStatus(c: Context, db: PrismaClient): Promise<Response> {
  const eventIdOrRes = requireEventId(c);
  if (eventIdOrRes instanceof Response) return eventIdOrRes;
  const eventId = eventIdOrRes;

  const ctx = await loadWalletActionContext(c, db, eventId, { ignoreWalletEnabled: true });
  if (ctx instanceof Response) return ctx;
  if (!ctx.userProvidedId) return c.json({ error: "wallet_pass_not_refreshable" }, 409);

  let outcome: LiveWalletStatusRefreshOutcome;
  try {
    outcome = await refreshWalletPassStatusUnlessErased(
      db,
      { attendeeId: ctx.attendeeId, providerPassId: ctx.providerPassId, userProvidedId: ctx.userProvidedId },
      ctx.provider,
    );
  } catch (err) {
    if (err instanceof WalletStatusCheckInconclusiveError) {
      // Still no match after refreshOneWalletPassStatus's own retry - genuinely gone at the
      // provider (deleted out of band) or longer-than-usual index lag. Treating this as a
      // successful check would silently clear every previously-known registration count, so
      // report the check itself as failed instead (bot review).
      return c.json({ error: "wallet_status_check_inconclusive" }, 502);
    }
    return walletProviderErrorResponse(c, err, "handleRefreshAttendeeWalletStatus");
  }
  // The context above is a plain read; the last check inside the refresh waited for an erasure that
  // was still open and nothing was read from the provider.
  if (outcome === "erased") return c.json({ error: "attendee_erased" }, 409);
  if (outcome === "inactive") return c.json({ error: "wallet_pass_inactive" }, 409);
  if (outcome === "conflict") return c.json({ error: "wallet_pass_changed" }, 409);

  const updated = await db.walletPass.findUniqueOrThrow({ where: { attendee_id: ctx.attendeeId } });
  return c.json(serializeWalletPassAction(updated));
}

/**
 * POST /api/admin/events/:eventId/attendees/:id/wallet/delete - permanently removes the pass at
 * the provider (skipped if PR 3's own "Remove from provider" already did, no point calling an
 * idempotent method twice), distinct from void (which leaves the pass installed but marked
 * invalid). The WalletPass row itself is deleted rather than updated, so the attendee reads as
 * never having added a pass - a later "Add to Wallet" click creates a fresh one (deleteWalletPassRow says what a row that
 * carries the left-behind mark leaves). Irreversible; the
 * frontend gates this behind its own confirm dialog. Works on an archived event and with the
 * event's Wallet switch off, same as Void and Remove - deleting the local record is exactly the
 * kind of wind-down an operator needs after an event has ended.
 */
export async function handleDeleteAttendeeWalletPass(c: Context, db: PrismaClient): Promise<Response> {
  const eventIdOrRes = requireEventId(c);
  if (eventIdOrRes instanceof Response) return eventIdOrRes;
  const eventId = eventIdOrRes;

  const ctx = await loadWalletActionContext(c, db, eventId, { ignoreWalletEnabled: true });
  if (ctx instanceof Response) return ctx;

  const erased = await requireAttendeeStillLive(c, db, ctx.attendeeId);
  if (erased) return erased;

  if (!ctx.providerRemovedAt) {
    try {
      await ctx.provider.deletePass(ctx.providerPassId);
    } catch (err) {
      return walletProviderErrorResponse(c, err, "handleDeleteAttendeeWalletPass");
    }
  }

  const deleted = await db.$transaction(async (tx) => {
    // An erasure keeps this row on purpose (historical wallet counts, and the provider ids it still
    // has to delete): an attendee erased since the check above leaves it alone.
    const locked = await lockAttendeeRow(tx, ctx.attendeeId);
    if (!locked || locked.erased) return false;
    await deleteWalletPassRow(tx, ctx.attendeeId);
    await writeActionLog(tx, {
      event_id: eventId,
      attendee_id: ctx.attendeeId,
      action_type: "wallet_pass_deleted",
      audit: adminAuditFromContext(c),
      metadata: { previous_status: ctx.previousStatus },
    });
    return true;
  });
  if (!deleted) return c.json({ error: "attendee_erased" }, 409);
  return c.json({ deleted: true });
}

/**
 * POST /api/admin/events/:eventId/attendees/:id/wallet/remove - permanently removes the pass at
 * the provider while keeping the local WalletPass row and its history (registration counts,
 * Reports), unlike Delete above which wipes the row itself. This is what actually stops
 * PassCreator counting a voided/expired pass towards its own registration plan - Void alone does
 * not. Only meaningful for a voided or expired pass; the caller's own more general 409s (no pass,
 * wallet not configured) still apply via loadWalletActionContext. Works on an archived event and
 * with the event's Wallet switch off, same as Void and Delete.
 */
export async function handleRemoveAttendeeWalletPass(c: Context, db: PrismaClient): Promise<Response> {
  const eventIdOrRes = requireEventId(c);
  if (eventIdOrRes instanceof Response) return eventIdOrRes;
  const eventId = eventIdOrRes;

  const ctx = await loadWalletActionContext(c, db, eventId, { ignoreWalletEnabled: true });
  if (ctx instanceof Response) return ctx;

  if (ctx.previousStatus !== "voided" && ctx.previousStatus !== "expired") {
    return c.json({ error: "wallet_pass_not_removable" }, 409);
  }
  if (!ctx.provider.capabilities.remoteDelete) {
    return c.json({ error: "wallet_provider_remove_unsupported" }, 409);
  }

  let outcome: RemoveWalletPassOutcome;
  try {
    outcome = await removeOneWalletPassFromProvider(
      db,
      eventId,
      {
        attendeeId: ctx.attendeeId,
        providerPassId: ctx.providerPassId,
        userProvidedId: ctx.userProvidedId,
        status: ctx.previousStatus,
        providerCommandedAt: ctx.providerCommandedAt,
        providerRemovedAt: ctx.providerRemovedAt,
      },
      ctx.provider,
      adminAuditFromContext(c),
    );
  } catch (err) {
    return walletProviderErrorResponse(c, err, "handleRemoveAttendeeWalletPass");
  }
  // The pass was deleted at the provider but the row could not be stamped: erased in between
  // (GDPR), or deleted and re-added as a different pass. Nothing left here to report as removed.
  if (outcome === "not_found") return c.json({ error: "no_wallet_pass" }, 404);
  if (outcome === "changed") return c.json({ error: "wallet_pass_changed" }, 409);

  const updated = await db.walletPass.findUniqueOrThrow({ where: { attendee_id: ctx.attendeeId } });
  return c.json(serializeWalletPassAction(updated));
}

/**
 * POST /api/admin/events/:eventId/attendees/:id/items/:itemKey/revoke
 * Admin/superadmin only (assertEventManageAccess) — resets an already-handed-out
 * item back to "pending" so it can be issued again ("cofnąć to że się to
 * wydało"). A privileged corrective action, deliberately outside the operator's
 * forward-only item state machine. Returns the refreshed AttendeeCardDto so the
 * caller can replace its local card state, matching the sibling item-action and
 * revoke-checkin endpoints.
 */
export async function handleRevokeAttendeeItem(c: Context, db: PrismaClient): Promise<Response> {
  const eventIdOrRes = requireEventId(c);
  if (eventIdOrRes instanceof Response) return eventIdOrRes;
  const eventId = eventIdOrRes;
  const attendeeIdOrRes = requireAttendeeId(c);
  if (attendeeIdOrRes instanceof Response) return attendeeIdOrRes;
  const attendeeId = attendeeIdOrRes;
  const itemKey = c.req.param("itemKey");
  if (!itemKey) return c.json({ error: "itemKey required" }, 400);

  const forbidden = await assertEventManageAccess(c, db, eventId);
  if (forbidden) return forbidden;

  const existing = await loadAttendeeInEvent(db, eventId, attendeeId);
  if (!existing) return c.json({ error: "forbidden" }, 403);
  if (existing.erased_at) return c.json({ error: "attendee_erased" }, 409);

  try {
    await revokeItemState({ attendeeId, eventId, itemKey, audit: adminAuditFromContext(c) }, db);
    publishActivityChanged(eventId);
    const card = await getAttendeeCard(eventId, attendeeId, db);
    return c.json({ card });
  } catch (err) {
    // Erased between the check above and the revoke (the domain function refuses it under a lock).
    const erased = attendeeErasedAnswer(c, err);
    if (erased) return erased;
    // e.g. unknown/disabled item key, blocked pass — mirrors the operator item-action route.
    return itemTransitionErrorResponse(c, err, "handleRevokeAttendeeItem");
  }
}

/**
 * POST /api/admin/events/:eventId/attendees/:id/notes
 * Admin/superadmin only (assertEventManageAccess) — adds a note shown on the attendee detail
 * page's Notes tab. Shares the same AttendeeNote model and addAttendeeNote() domain function
 * as the check-in operator note composer (POST /api/checkin/notes): a note added here also
 * appears on the check-in card, and vice versa.
 */
export async function handleAddAttendeeNote(c: Context, db: PrismaClient): Promise<Response> {
  const attendeeContextOrRes = await requireManagedEventAttendee(c, db);
  if (attendeeContextOrRes instanceof Response) return attendeeContextOrRes;
  const { attendee: existing, attendeeId, eventId } = attendeeContextOrRes;

  const noteBodyOrRes = await requireNoteBody(c);
  if (noteBodyOrRes instanceof Response) return noteBodyOrRes;
  const noteBody = noteBodyOrRes;

  try {
    await addAttendeeNote(
      { attendeeId, eventId, body: noteBody, audit: adminAuditFromContext(c) },
      db,
    );
  } catch (err) {
    if (err instanceof NoteTooLongError) return c.json({ error: "Note too long" }, 400);
    // Erased between the check above and the write (the domain function refuses it under a lock).
    if (err instanceof AttendeeNotFoundError) return c.json({ error: "attendee_erased" }, 409);
    console.error("handleAddAttendeeNote failed:", err);
    return c.json({ error: "server error" }, 500);
  }

  const dto = await buildAttendeeDetailDto(db, eventId, existing);
  return c.json(dto);
}

/** The answer for a failed note edit or delete. The attendee may have been erased between the
 * route's check and the domain function's lock: an erasure deletes the notes, so the note is gone
 * for that reason, not because the id is wrong. */
function noteMutationErrorResponse(c: Context, err: unknown, logLabel: string): Response {
  const erased = attendeeErasedAnswer(c, err);
  if (erased) return erased;
  if (err instanceof NoteNotFoundError) return c.json({ error: "not found" }, 404);
  if (err instanceof NoteForbiddenError) return c.json({ error: "forbidden" }, 403);
  console.error(`${logLabel} failed:`, err);
  return c.json({ error: "server error" }, 500);
}

/**
 * PATCH /api/admin/events/:eventId/attendees/:id/notes/:noteId
 * Admin/superadmin only (assertEventManageAccess), and only the note's own author may edit it,
 * regardless of role — updateAttendeeNote() enforces this authoritatively even though the
 * frontend already hides Edit on notes the signed-in user didn't write.
 */
export async function handlePatchAttendeeNote(c: Context, db: PrismaClient): Promise<Response> {
  const attendeeContextOrRes = await requireManagedEventAttendee(c, db);
  if (attendeeContextOrRes instanceof Response) return attendeeContextOrRes;
  const { attendee: existing, attendeeId, eventId } = attendeeContextOrRes;

  const noteIdOrRes = requireNoteId(c);
  const noteId = noteIdOrRes;

  const noteBodyOrRes = await requireNoteBody(c);
  if (noteBodyOrRes instanceof Response) return noteBodyOrRes;
  const noteBody = noteBodyOrRes;

  try {
    await updateAttendeeNote(
      { attendeeId, eventId, noteId, body: noteBody, audit: adminAuditFromContext(c) },
      db,
    );
  } catch (err) {
    if (err instanceof NoteTooLongError) return c.json({ error: "Note too long" }, 400);
    return noteMutationErrorResponse(c, err, "handlePatchAttendeeNote");
  }

  const dto = await buildAttendeeDetailDto(db, eventId, existing);
  return c.json(dto);
}

/** Resolve whether the actor may delete a note they did not author. Own-note deletion remains
 * the domain function's responsibility; this only grants the elevated paths: superadmin for any
 * author, or an event's admin for a current event-scoped operator author. */
async function canDeleteAnyAttendeeNote(
  db: PrismaClient,
  eventId: string,
  attendeeId: string,
  noteId: string,
  actorUserId: string,
): Promise<boolean> {
  if (await canManageInstance(db, actorUserId)) return true;

  const note = await db.attendeeNote.findFirst({
    where: { id: noteId, attendee_id: attendeeId, event_id: eventId },
    select: { author_user_id: true },
  });
  if (!note || note.author_user_id === actorUserId) return false;

  const event = await db.event.findUniqueOrThrow({
    where: { id: eventId },
    select: { organization_id: true },
  });
  const roles = await resolveNoteAuthorRoles(db, eventId, event.organization_id, [
    note.author_user_id,
  ]);
  return roles.get(note.author_user_id) === "operator";
}

/**
 * DELETE /api/admin/events/:eventId/attendees/:id/notes/:noteId
 * Admin/superadmin only (assertEventManageAccess). Within that: a superadmin may delete any
 * note; a plain (org-scoped) admin may delete their own note or one written by an operator, but
 * not another admin's or a superadmin's — resolved here via resolveNoteAuthorRoles before
 * calling deleteAttendeeNote(), which re-checks authoritatively (own note is always allowed
 * regardless of canDeleteAnyNote).
 */
export async function handleDeleteAttendeeNote(c: Context, db: PrismaClient): Promise<Response> {
  const attendeeContextOrRes = await requireManagedEventAttendee(c, db);
  if (attendeeContextOrRes instanceof Response) return attendeeContextOrRes;
  const { attendee: existing, attendeeId, eventId } = attendeeContextOrRes;

  const noteIdOrRes = requireNoteId(c);
  const noteId = noteIdOrRes;

  const auth = c.get("auth");
  const canDeleteAnyNote = await canDeleteAnyAttendeeNote(
    db,
    eventId,
    attendeeId,
    noteId,
    auth.userId,
  );

  try {
    await deleteAttendeeNote(
      { attendeeId, eventId, noteId, canDeleteAnyNote, audit: adminAuditFromContext(c) },
      db,
    );
  } catch (err) {
    return noteMutationErrorResponse(c, err, "handleDeleteAttendeeNote");
  }

  const dto = await buildAttendeeDetailDto(db, eventId, existing);
  return c.json(dto);
}

/** Best-effort bulk send audit — must not fail the HTTP response after mail is queued. */
async function auditBulkTicketSend(
  db: PrismaClient,
  c: Context,
  eventId: string,
  metadata: { target: "unsent" | "all"; queued: number; skipped: number; failed: number },
): Promise<void> {
  try {
    await writeBulkActionLog(db, {
      event_id: eventId,
      action_type: "mail_bulk_resend",
      audit: adminAuditFromContext(c),
      metadata,
    });
  } catch (err) {
    console.error("bulk resend audit log failed:", err);
  }
}

/**
 * Queue ticket emails for many attendees in one batch.
 *
 * `target: "unsent"` selects attendees without accepted/sent/delivered/queued delivery
 * and sends via `purpose: "initial"` (atomic claim). `target: "all"` resends to every
 * attendee up to {@link BULK_RESEND_LIMIT}. Audit metadata is counts only (no PII).
 */
export async function handleBulkResendTickets(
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

  let body: unknown;
  const parsedBody = await parseOptionalJsonBody(c);
  if (parsedBody instanceof Response) return parsedBody;
  body = parsedBody;

  const parsed = bulkResendBodySchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "validation_failed" }, 400);
  }

  const target = parsed.data.target;
  const filter =
    target === "unsent" ? ({ type: "no_delivery" } as const) : ({ type: "all" } as const);
  const noDeliveryScope = target === "unsent" ? ({ mode: "initial_ticket" } as const) : undefined;
  const { ids, overLimit } = await resolveBulkSendAttendeeIds(
    db,
    eventId,
    filter,
    noDeliveryScope,
  );

  if (overLimit) {
    return c.json({ error: "too_many_attendees", limit: BULK_RESEND_LIMIT }, 400);
  }

  if (ids.length === 0) {
    await auditBulkTicketSend(db, c, eventId, { target, queued: 0, skipped: 0, failed: 0 });
    return c.json({ batchId: null, queued: 0, skipped: 0, failed: 0 } satisfies BulkResendDto);
  }

  const attendeeIds = ids;
  const mailPurpose = target === "unsent" ? "initial" : "resend";
  const baseUrlOrRes = await resolveMailInstanceBaseUrl(c, db, process.env, injectedBaseUrl);
  if (baseUrlOrRes instanceof Response) return baseUrlOrRes;
  const audit = adminAuditFromContext(c);
  let sendResult;
  try {
    sendResult = await sendTicketEmails(
      eventId,
      {
        attendeeIds,
        purpose: mailPurpose,
        baseUrl: baseUrlOrRes,
        timezone: resolveClientTimezone(c) ?? undefined,
        actorUserId: audit.operator,
        sessionId: audit.sessionId,
      },
      db,
      process.env,
      mailDeps,
    );
  } catch (err) {
    const mailErr = mailTransportSetupErrorResponse(c, err);
    if (mailErr) return mailErr;
    throw err;
  }

  const skipped = sendResult.skipped.length;
  const queued = sendResult.queued;
  const failed = 0;

  await auditBulkTicketSend(db, c, eventId, { target, queued, skipped, failed });

  return c.json({
    batchId: queued > 0 ? sendResult.batchId : null,
    queued,
    skipped,
    failed,
  } satisfies BulkResendDto);
}
