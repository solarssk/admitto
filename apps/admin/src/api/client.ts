import type { SystemTemplateName } from "@admitto/mail-templates/systemTemplates";
import type {
  AddSuggestedFieldsResponse,
  SensitiveRevealDto,
  AttendeeCardDto,
  AttendeeDetailDto,
  AttendeeMailStatusFilter,
  AttendeesListParams,
  AttendeesListResponse,
  BrandingThemeDto,
  CheckInHistoryEntry,
  CheckInScanResponse,
  CheckInStatsResponse,
  CreateEventBody,
  CustomDomainDto,
  DeliveryDto,
  CheckInEventDto,
  EventDto,
  EventSettingsDto,
  EventType,
  LogoCropMeta,
  LookupAttendeeResult,
  MeResponse,
  ResendTicketBody,
  DismissBounceResponse,
  EraseAttendeesResponse,
  RemoveAttendeesResponse,
  ThemeResponse,
  UpdateAttendeePatch,
  UpdateAttendeeResponse,
  ImportPreviewResponse,
  ImportCommitQueuedResponse,
  ImportJobStatusResponse,
  BulkResendResponse,
  BulkCheckInResponse,
  BulkRevokeItemsResponse,
  BulkRevokeCheckInResponse,
  BulkRevokePassResponse,
  BulkWalletVoidResponse,
  BulkWalletReissueResponse,
  BulkWalletDeleteResponse,
  BulkWalletRemoveResponse,
  BulkWalletRefreshStatusResponse,
  WalletPassActionDto,
  EventItemDto,
  EventItemsListResponse,
  CreateEventItemBody,
  UpdateEventItemPatch,
  OpsConfigDto,
  UpdateOpsConfigPatch,
  EventTemplateDto,
  EventTemplateSourceDto,
  SaveTemplateBody,
  UpdateTemplateMetadataBody,
  PreviewTemplateResponse,
  MailTemplateListItem,
  MailTemplateDetail,
  BulkSendBody,
  BulkSendCancelResponse,
  BulkSendDryRunResponse,
  BulkSendQueuedResponse,
  BulkSendStatusResponse,
  WalletMessageSendBody,
  WalletMessageDryRunResponse,
  WalletMessageQueuedResponse,
  WalletMessageJobStatusResponse,
  WalletMessageHistoryResponse,
  WalletMessageAttendeeSearchResponse,
  RsvpStatus,
  TestSendBody,
  TemplateTestSendResponse,
  MailTransportTestSendResponse,
  MailSettingsResponse,
  EventMailSettingsResponse,
  EventBounceIngestSettingsResponse,
  SaveEventBounceIngestSettingsBody,
  ConnectionTestResponse,
  WalletConnectionTestResponse,
  BounceIngestRunResponse,
  MailSmtpProbeResponse,
  SaveMailSettingsBody,
  EventDeliveriesListParams,
  EventDeliveriesListResponse,
  EventLocationDto,
  SaveEventLocationBody,
  GeocodingSearchResponse,
  GeocodingReverseResponse,
  GeocodingTimezoneResponse,
  MapTileConfigDto,
  ExternalServicesResponse,
  WeatherConnectionTestBody,
  MapsConnectionTestBody,
  ExternalServicesConnectionTestResponse,
  SaveWeatherSettingsBody,
  SaveMapsSettingsBody,
  RegistrationTurnstileDto,
  SaveRegistrationTurnstileBody,
  RegistrationReturnAddressesDto,
  LegalDocumentDraftDto,
  LegalDocumentDto,
  LegalDocumentsListResponse,
  LegalDocumentWithContentDto,
  LegalHtmlPreviewDto,
  SaveLegalDocumentBody,
  SaveLegalDraftBody,
  AcceptRegistrationsDto,
  DeleteRegistrationsByFilterBody,
  DeleteRegistrationsDto,
  RegistrationCountsDto,
  RegistrationDetailDto,
  RegistrationListDto,
  RegistrationListParams,
  RegistrationSettingsDto,
  RejectRegistrationsDto,
  RetryRegistrationMailsDto,
  SaveRegistrationSettingsBody,
  NotificationSettingsResponse,
  SaveNotificationSettingsBody,
  NotificationSettingsTestResponse,
  PersonalNotificationPreferencesResponse,
  PatchNotificationPreferenceBody,
  NotificationsListResponse,
  DeliveryDetailDto,
  RenderedDeliveryDto,
  SessionsResponse,
  SystemSettingsDto,
  PatchSystemSettingsBody,
  UserListResponse,
  UserStatsDto,
  CreateAdminUserBody,
  PatchAdminUserBody,
  GrantUserRoleBody,
  ResetUserPasswordBody,
  UnlinkUserExternalIdentityBody,
  UserListItemDto,
  RoleAssignmentsListResponse,
  SetupChecksResponse,
  HealthReportDto,
  SetupOrgBrandingDto,
  PatchSetupOrgBrandingBody,
  SetupSupportContactDto,
  PatchSetupSupportContactBody,
  AuditLogResponse,
  SecurityAuditLogResponse,
  SystemLogResponse,
  EventOverviewDto,
  EventContactDto,
  EventResourceDto,
  EventReportsResponse,
  EventWalletReportsResponse,
  EventCustomFieldReportsResponse,
  EventMailReportsResponse,
  AccountDto,
  PatchAccountProfileBody,
  PatchAccountPasswordBody,
  PatchAccountPasswordResponse,
  DeleteAccountExternalIdentityBody,
  MfaEnrollResponse,
  ConfirmMfaTotpBody,
  ResetMfaBody,
  ResetMfaResponse,
  WebauthnRegisterBeginBody,
  WebauthnRegisterBeginResponse,
  WebauthnRegisterFinishBody,
  WebauthnRegisterFinishResponse,
  WebauthnCredentialsResponse,
  WebauthnAssertBeginResponse,
  StepUpProofBody,
  BackupCodesStatusResponse,
  RegenerateBackupCodesResponse,
  IdentityProvidersListResponse,
  ToggleProviderResponse,
  CfAccessSummaryDto,
  ProviderDetailDto,
  ProviderRequestBody,
  ProviderTestDraftBody,
  DiscoverPreviewResponse,
  DiscoverResponse,
  TestResponse,
  CfAccessUpdateBody,
  CfAccessTestResult,
  EventImageAssetDto,
  EventImageAssetsListResponse,
  EventCustomFieldDto,
  EventCustomFieldsListResponse,
  EventCustomFieldOptionUsageResponse,
  CreateEventCustomFieldBody,
  UpdateEventCustomFieldPatch,
  TicketTypeDto,
  TicketTypesListResponse,
  CreateTicketTypeBody,
  UpdateTicketTypePatch,
} from "./types.js";
import type { AttendeeRemovalReason } from "@admitto/shared";
import { sleepWithAbort } from "../lib/sleep-with-abort.js";

export type EventFullMeta = {
  /** Event capacity limit when a 409 `event_full` response includes structured metadata. */
  capacity: number;
  /** Active attendee count at the time of the capacity check. */
  current: number;
  /** The seats the request needs: the new rows an import would add, or the attendee and each companion being restored. */
  incoming?: number;
  /** The seats in use if the request went through (an import commit, or the restore of an attendee with companions). */
  projected?: number;
};

/** A Zod `.flatten()` payload the server attaches to some 400 `validation_failed` responses. */
export type ZodFlattenedDetails = {
  formErrors?: unknown;
  fieldErrors?: Record<string, unknown>;
};

/** What a 409 `not_enough_seats` says: the seats that are free and the seats the guests need (a companion takes one too). People are not seats. */
export type NotEnoughSeatsMeta = {
  free: number;
  needed: number;
};

/** Thrown when an admin API request fails; may include structured `event_full` metadata on 409,
 * a `field` slug on 400s where the server identified which field caused the error (see
 * docs/dev/error-and-notice-copy.md rule 2), `details` (a Zod `.flatten()` payload) on some
 * 400s carrying per-field validation reasons that would otherwise be computed server-side and
 * then discarded, or the free and needed `seats` of a 409 `not_enough_seats`. */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code?: string,
    public readonly eventFull?: EventFullMeta,
    public readonly field?: string,
    public readonly details?: ZodFlattenedDetails,
    public readonly seats?: NotEnoughSeatsMeta,
    /** The keys of what registration still needs, from a 409 `registration_not_ready`. */
    public readonly blockers?: readonly string[],
  ) {
    super(message);
    this.name = "ApiError";
  }
}

type ApiErrorBody = {
  error?: unknown;
  detail?: unknown;
  code?: unknown;
  field?: unknown;
  details?: ZodFlattenedDetails;
  capacity?: number;
  current?: number;
  incoming?: number;
  projected?: number;
  free?: unknown;
  needed?: unknown;
  blockers?: unknown;
};

/** Coerce an API error JSON field to a trimmed string when present. */
function stringField(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
}

/** Human-readable message from a failed API JSON body. */
function messageFromApiErrorBody(body: ApiErrorBody): string | undefined {
  return stringField(body.detail) ?? stringField(body.error) ?? stringField(body.code);
}

/** Machine-readable error code from a failed API JSON body. */
function apiErrorCodeFromBody(body: ApiErrorBody): string | undefined {
  return stringField(body.code) ?? stringField(body.error);
}

/** Parse structured capacity fields from a 409 `event_full` API error body. */
function eventFullFromBody(body: ApiErrorBody): EventFullMeta | undefined {
  if (apiErrorCodeFromBody(body) !== "event_full" || body.capacity == null || body.current == null) {
    return undefined;
  }
  return {
    capacity: body.capacity,
    current: body.current,
    incoming: body.incoming,
    projected: body.projected,
  };
}

/** A whole number of seats from an API error body field; anything else (missing, negative, fractional, text) is not one. */
function seatCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : undefined;
}

/** Parse the seats of a 409 `not_enough_seats` body: both numbers, or none (a half answer says nothing worth showing). */
function seatsFromBody(body: ApiErrorBody): NotEnoughSeatsMeta | undefined {
  if (apiErrorCodeFromBody(body) !== "not_enough_seats") return undefined;
  const free = seatCount(body.free);
  const needed = seatCount(body.needed);
  return free === undefined || needed === undefined ? undefined : { free, needed };
}

/** The keys of a 409 `registration_not_ready` body: the strings that are in `blockers`, or none when it is not a list of them. */
function blockersFromBody(body: ApiErrorBody): readonly string[] | undefined {
  if (apiErrorCodeFromBody(body) !== "registration_not_ready" || !Array.isArray(body.blockers)) return undefined;
  return body.blockers.filter((key): key is string => typeof key === "string");
}

async function parseJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let message = res.statusText || `HTTP ${res.status}`;
    let code: string | undefined;
    let eventFull: EventFullMeta | undefined;
    let field: string | undefined;
    let details: ZodFlattenedDetails | undefined;
    let seats: NotEnoughSeatsMeta | undefined;
    let blockers: readonly string[] | undefined;
    try {
      const body = (await res.json()) as ApiErrorBody;
      message = messageFromApiErrorBody(body) ?? message;
      code = apiErrorCodeFromBody(body);
      eventFull = eventFullFromBody(body);
      field = stringField(body.field);
      details = body.details && typeof body.details === "object" ? body.details : undefined;
      seats = seatsFromBody(body);
      blockers = blockersFromBody(body);
    } catch {
      /* ignore */
    }
    throw new ApiError(res.status, message, code, eventFull, field, details, seats, blockers);
  }
  return (await res.json()) as T;
}

/** A call that answers 204 with no body when it works: a failure is read like any other, and nothing is read from a success. */
async function parseNoContent(res: Response): Promise<void> {
  if (!res.ok) await parseJson<never>(res);
}

function jsonPostInit(body: unknown): RequestInit {
  return {
    method: "POST",
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      Origin: window.location.origin,
      "X-Client-Timezone": Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
    body: JSON.stringify(body),
  };
}

function jsonDeleteInit(body?: unknown): RequestInit {
  return {
    method: "DELETE",
    credentials: "same-origin",
    headers: {
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      Origin: window.location.origin,
      "X-Client-Timezone": Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  };
}

function jsonPatchInit(body: unknown): RequestInit {
  return {
    method: "PATCH",
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      Origin: window.location.origin,
      "X-Client-Timezone": Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
    body: JSON.stringify(body),
  };
}

function jsonPutInit(body: unknown): RequestInit {
  return {
    method: "PUT",
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      Origin: window.location.origin,
      "X-Client-Timezone": Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
    body: JSON.stringify(body),
  };
}

function isAdminAppPath(): boolean {
  const path = window.location.pathname;
  return path === "/admin" || path.startsWith("/admin/");
}

/** Build a same-origin multipart request (browser sets Content-Type boundary). */
function multipartRequestInit(
  method: "POST" | "PATCH",
  formData: FormData,
  signal?: AbortSignal,
): RequestInit {
  return {
    method,
    credentials: "same-origin",
    headers: {
      Origin: window.location.origin,
      "X-Client-Timezone": Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
    body: formData,
    signal,
  };
}

function multipartPostInit(formData: FormData, signal?: AbortSignal): RequestInit {
  return multipartRequestInit("POST", formData, signal);
}

function multipartPatchInit(formData: FormData, signal?: AbortSignal): RequestInit {
  return multipartRequestInit("PATCH", formData, signal);
}

/** Build multipart form fields for an attendee import upload. */
function importFormData(file: File, overwrite: boolean): FormData {
  const fd = new FormData();
  fd.append("file", file);
  if (overwrite) fd.append("overwrite", "true");
  return fd;
}

/** Dry-run an attendee file import and return preview counts (no DB writes). */
export async function previewImport(
  eventId: string,
  file: File,
  overwrite: boolean,
  signal?: AbortSignal,
): Promise<ImportPreviewResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/import/preview`,
    multipartPostInit(importFormData(file, overwrite), signal),
  );
  return parseJson<ImportPreviewResponse>(res);
}

export interface ImportHistoryEntry {
  id: string;
  created_at: string;
  filename: string | null;
  created: number;
  updated: number;
  skipped: number;
  /** Terminal AdminJob status (succeeded imports and failed/reclaimed jobs). */
  status: "succeeded" | "failed";
  error: string | null;
  /** IANA zone of the browser that queued the import, when captured; missing shows the time in UTC. */
  client_timezone?: string | null;
}

/** Recent import jobs for the event (newest first), including failed/reclaimed. */
export async function fetchImportHistory(
  eventId: string,
  signal?: AbortSignal,
): Promise<ImportHistoryEntry[]> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/import/history`,
    { credentials: "same-origin", signal },
  );
  const body = await parseJson<{ items: ImportHistoryEntry[] }>(res);
  return body.items;
}

/** Queue an attendee file import for the Admitto worker (202). Poll with fetchImportJobStatus. */
export async function commitImport(
  eventId: string,
  file: File,
  overwrite: boolean,
  /** When true, appends `?force=1` for superadmin capacity override (audited server-side). */
  options?: { force?: boolean; signal?: AbortSignal },
): Promise<ImportCommitQueuedResponse> {
  const forceQuery = options?.force ? "?force=1" : "";
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/import/commit${forceQuery}`,
    multipartPostInit(importFormData(file, overwrite), options?.signal),
  );
  return parseJson<ImportCommitQueuedResponse>(res);
}

/** Poll async import job status. */
export async function fetchImportJobStatus(
  eventId: string,
  jobId: string,
  signal?: AbortSignal,
): Promise<ImportJobStatusResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/import/jobs/${encodeURIComponent(jobId)}`,
    { credentials: "same-origin", signal },
  );
  return parseJson<ImportJobStatusResponse>(res);
}

/** Upload a branding image (superadmin); returns public `/uploads/...` URL. */
export async function uploadFile(formData: FormData): Promise<{ url: string }> {
  const res = await fetch("/api/admin/uploads", multipartPostInit(formData));
  return parseJson<{ url: string }>(res);
}

/**
 * Best-effort delete of a managed `/uploads/…` file. Failures are swallowed so cancel/replace
 * UX is never blocked by disk cleanup.
 */
export async function deleteUploadedFile(url: string): Promise<void> {
  if (!url.startsWith("/uploads/")) return;
  try {
    await fetch("/api/admin/uploads", {
      method: "DELETE",
      credentials: "same-origin",
      headers: {
        Origin: window.location.origin,
        "Content-Type": "application/json",
        "X-Client-Timezone": Intl.DateTimeFormat().resolvedOptions().timeZone,
      },
      body: JSON.stringify({ url }),
    });
  } catch {
    /* ignore */
  }
}

/** Upload a custom brand font (superadmin); returns public `/uploads/...` URL. */
export async function uploadThemeFont(formData: FormData): Promise<{ url: string }> {
  const res = await fetch("/api/admin/theme-font-upload", multipartPostInit(formData));
  return parseJson<{ url: string }>(res);
}

export async function fetchMe(signal?: AbortSignal): Promise<MeResponse> {
  const url = isAdminAppPath() ? "/api/admin/me" : "/api/auth/me";
  const res = await fetch(url, { credentials: "same-origin", signal });
  return parseJson<MeResponse>(res);
}

/** Set optional device label on the current operator session (post-login step). */
export async function submitSessionDeviceLabel(deviceLabel: string): Promise<{ device_label: string | null }> {
  const res = await fetch("/api/auth/session/device-label", jsonPostInit({ device_label: deviceLabel }));
  return parseJson<{ device_label: string | null }>(res);
}

/**
 * Ends the signed-in session. Resolves to the identity provider's end-session URL when the session
 * came from single sign-on (the browser has to go there itself to end the provider's own session
 * too), or null for any other session.
 */
export async function signOut(signal?: AbortSignal): Promise<string | null> {
  const res = await fetch("/api/auth/logout", { ...jsonPostInit({}), signal });
  const body = await parseJson<{ end_session_url?: unknown }>(res);
  return typeof body.end_session_url === "string" ? body.end_session_url : null;
}

/** Load admin picker events; pass includeArchived to list archived rows. */
export async function fetchAdminEvents(
  opts?: { includeArchived?: boolean; signal?: AbortSignal },
): Promise<EventDto[]> {
  const params = opts?.includeArchived ? "?includeArchived=true" : "";
  const res = await fetch(`/api/admin/events${params}`, {
    credentials: "same-origin",
    signal: opts?.signal,
  });
  const data = await parseJson<{ events: EventDto[] }>(res);
  return data.events;
}

/** Load one event for a deep-linked admin route, including archived events. */
export async function fetchAdminEvent(eventId: string, signal?: AbortSignal): Promise<EventDto> {
  const res = await fetch(`/api/admin/events/${encodeURIComponent(eventId)}`, {
    credentials: "same-origin",
    signal,
  });
  const data = await parseJson<{ event: EventDto }>(res);
  return data.event;
}

/** Create a new event (superadmin or org admin). */
export async function createEvent(body: CreateEventBody): Promise<EventDto> {
  const res = await fetch("/api/admin/events", jsonPostInit(body));
  const data = await parseJson<{ event: EventDto }>(res);
  return data.event;
}

/** Archive an event (superadmin-only POST). */
export async function archiveEvent(eventId: string): Promise<void> {
  const res = await fetch(`/api/admin/events/${eventId}/archive`, jsonPostInit({}));
  await parseJson(res);
}

/** Restore an archived event to active (superadmin-only POST). */
export async function unarchiveEvent(eventId: string): Promise<void> {
  const res = await fetch(`/api/admin/events/${eventId}/unarchive`, jsonPostInit({}));
  await parseJson(res);
}

/** Permanently delete an event (superadmin-only DELETE). Only never-used events qualify. */
export async function deleteEvent(eventId: string): Promise<void> {
  const res = await fetch(`/api/admin/events/${encodeURIComponent(eventId)}`, jsonDeleteInit());
  await parseJson(res);
}

/** Revoke every currently-admitted attendee's check-in for the event (superadmin-only, blocked on archived events). */
export async function revokeAllCheckIns(eventId: string): Promise<{ revokedCount: number }> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/revoke-all-checkins`,
    jsonPostInit({}),
  );
  return parseJson<{ revokedCount: number }>(res);
}

/** Reset every issued/returned item hand-out back to pending for the event (superadmin-only, blocked on archived events). */
export async function revokeAllItemsIssued(eventId: string): Promise<{ revokedCount: number }> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/revoke-all-items`,
    jsonPostInit({}),
  );
  return parseJson<{ revokedCount: number }>(res);
}

/** Load event settings for the settings page. */
export async function fetchEventSettings(
  eventId: string,
  signal?: AbortSignal,
): Promise<EventSettingsDto> {
  const res = await fetch(`/api/admin/events/${encodeURIComponent(eventId)}/settings`, {
    credentials: "same-origin",
    signal,
  });
  return parseJson<EventSettingsDto>(res);
}

/** Patch basic event fields (title, date, capacity, branding overrides). */
export async function patchEvent(
  eventId: string,
  body: Partial<{
    title: string;
    date: string;
    timezone: string;
    event_hours_start: string | null;
    event_hours_end: string | null;
    event_type: EventType | null;
    wallet_enabled: boolean;
    wallet_template_id: string | null;
    wallet_api_key: string | null;
    wallet_apple_enabled: boolean;
    wallet_google_enabled: boolean;
    wallet_samsung_enabled: boolean;
    wallet_field_mapping: Record<string, string> | null;
    wallet_expiration_mode: "none" | "event_end";
    location: string | null;
    capacity: number | null;
    logo_url: string | null;
    logo_original_url: string | null;
    logo_crop: LogoCropMeta | null;
    header_image_url: string | null;
  }>,
): Promise<{ event: EventSettingsDto }> {
  const res = await fetch(`/api/admin/events/${encodeURIComponent(eventId)}`, jsonPatchInit(body));
  return parseJson<{ event: EventSettingsDto }>(res);
}

/** Upload an event-scoped branding image (logo or header); returns public `/uploads/...` URL. */
export async function uploadEventBrandingFile(
  eventId: string,
  formData: FormData,
): Promise<{ url: string }> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/branding-upload`,
    multipartPostInit(formData),
  );
  return parseJson<{ url: string }>(res);
}

/** List named branding image assets for an event (the {{token}} asset library). */
export async function fetchEventImageAssets(
  eventId: string,
  signal?: AbortSignal,
): Promise<EventImageAssetDto[]> {
  const res = await fetch(`/api/admin/events/${encodeURIComponent(eventId)}/image-assets`, {
    credentials: "same-origin",
    cache: "no-store",
    signal,
  });
  const data = await parseJson<EventImageAssetsListResponse>(res);
  return data.items;
}

/** Upload a new named branding image asset (file + display name); server slugifies the token.
 * `original` is the pre-crop file's already-uploaded `/uploads/…` URL plus the crop framing
 * applied to produce `file` - stored so the gallery's Edit button can later re-open the crop
 * modal on the true original instead of the already-cropped output. */
export async function createEventImageAsset(
  eventId: string,
  file: File,
  name: string,
  original?: { url: string; crop: LogoCropMeta },
): Promise<EventImageAssetDto> {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("name", name);
  if (original) {
    fd.append("original_url", original.url);
    fd.append("crop", JSON.stringify(original.crop));
  }
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/image-assets`,
    multipartPostInit(fd),
  );
  return parseJson<EventImageAssetDto>(res);
}

/** Re-crop an already-uploaded image asset in place - `token`/`filename`/`original_url` are
 * unchanged; only the cropped `file` and its crop framing are replaced. */
export async function updateEventImageAsset(
  eventId: string,
  assetId: string,
  file: File,
  crop: LogoCropMeta,
): Promise<EventImageAssetDto> {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("crop", JSON.stringify(crop));
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/image-assets/${encodeURIComponent(assetId)}`,
    multipartPatchInit(fd),
  );
  return parseJson<EventImageAssetDto>(res);
}

/** Delete a named branding image asset. Rejected with 409 asset_in_use while one of the event's
 * saved email templates still references the asset's {{token}} — remove it from the template first. */
export async function deleteEventImageAsset(eventId: string, assetId: string): Promise<void> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/image-assets/${encodeURIComponent(assetId)}`,
    jsonDeleteInit(),
  );
  await parseJson<{ ok: boolean }>(res);
}

/** List an event's custom attendee data field registry (dietary, shirt size, ...). */
export async function fetchEventCustomFields(
  eventId: string,
  signal?: AbortSignal,
): Promise<EventCustomFieldDto[]> {
  const res = await fetch(`/api/admin/events/${encodeURIComponent(eventId)}/custom-fields`, {
    credentials: "same-origin",
    signal,
  });
  const data = await parseJson<EventCustomFieldsListResponse>(res);
  return data.items;
}

/** Define a new custom attendee data field for an event; throws ApiError on validation/conflict. */
export async function createEventCustomField(
  eventId: string,
  body: CreateEventCustomFieldBody,
): Promise<EventCustomFieldDto> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/custom-fields`,
    jsonPostInit(body),
  );
  return parseJson<EventCustomFieldDto>(res);
}

/** Adds the suggested questions (parking, travel, accommodation) that the event does not have yet, all or none: 201 with the keys it
 * added, or 200 with none when they are all there already. Throws ApiError, 422 `field_limit_reached` when they do not all fit. */
export async function addSuggestedEventCustomFields(eventId: string): Promise<AddSuggestedFieldsResponse> {
  const res = await fetch(`/api/admin/events/${encodeURIComponent(eventId)}/custom-fields/suggested`, jsonPostInit({}));
  return parseJson<AddSuggestedFieldsResponse>(res);
}

/** Update a custom field's label/type/required/options. source_field is immutable after create. */
export async function updateEventCustomField(
  eventId: string,
  fieldId: string,
  patch: UpdateEventCustomFieldPatch,
): Promise<EventCustomFieldDto> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/custom-fields/${encodeURIComponent(fieldId)}`,
    jsonPatchInit(patch),
  );
  return parseJson<EventCustomFieldDto>(res);
}

/** Puts an event's custom fields in a new order: `ids` are the ids of ALL the event's fields, each once, in the order
 * they should appear, and the answer is the fields in that order. Rejected with 409 `stale_write` when the event has
 * other fields now (one was added or deleted since the list was read): read the list again. */
export async function reorderEventCustomFields(
  eventId: string,
  ids: readonly string[],
): Promise<EventCustomFieldDto[]> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/custom-fields/order`,
    jsonPutInit({ ids }),
  );
  const data = await parseJson<EventCustomFieldsListResponse>(res);
  return data.items;
}

/** How many attendees currently have each option value of a select-type custom field - fetched
 * on demand when the edit modal opens, not part of the list/create/patch responses above. */
export async function fetchEventCustomFieldOptionUsage(
  eventId: string,
  fieldId: string,
  signal?: AbortSignal,
): Promise<Record<string, number>> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/custom-fields/${encodeURIComponent(fieldId)}/option-usage`,
    { credentials: "same-origin", signal },
  );
  const data = await parseJson<EventCustomFieldOptionUsageResponse>(res);
  return data.counts;
}

/** Delete a custom field. Rejected with 409 field_in_use while an event item still shows it as an
 * operator hint — remove it from the item first. */
export async function deleteEventCustomField(eventId: string, fieldId: string): Promise<void> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/custom-fields/${encodeURIComponent(fieldId)}`,
    jsonDeleteInit(),
  );
  await parseJson<{ ok: boolean }>(res);
}

/** Download PII export CSV (superadmin only). Caller handles blob save. */
export async function exportEventPii(eventId: string, signal?: AbortSignal): Promise<Response> {
  const res = await fetch(`/api/admin/events/${encodeURIComponent(eventId)}/export-pii`, {
    credentials: "same-origin",
    signal,
  });
  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      const body = (await res.json()) as ApiErrorBody;
      message = messageFromApiErrorBody(body) ?? message;
    } catch {
      /* ignore */
    }
    throw new ApiError(res.status, message);
  }
  return res;
}

/** Load operator check-in events; pass includeAttendeeCount when the caller renders counts
 *  (an extra aggregate query server-side — the sidebar and scan page do not need it). */
export async function fetchCheckInEvents(
  opts?: { includeAttendeeCount?: boolean; signal?: AbortSignal },
): Promise<CheckInEventDto[]> {
  const params = opts?.includeAttendeeCount ? "?includeAttendeeCount=true" : "";
  const res = await fetch(`/api/checkin/events${params}`, {
    credentials: "same-origin",
    signal: opts?.signal,
  });
  const data = await parseJson<{ events: CheckInEventDto[] }>(res);
  return data.events;
}

/** Load instance branding theme for the staff or admin SPA. */
export async function fetchStaffTheme(signal?: AbortSignal): Promise<ThemeResponse> {
  const url = isAdminAppPath() ? "/api/admin/theme" : "/api/staff/theme";
  const res = await fetch(url, { credentials: "same-origin", signal });
  return parseJson<ThemeResponse>(res);
}

/** Persist instance branding theme (superadmin-only PUT). */
export async function saveStaffTheme(body: BrandingThemeDto): Promise<ThemeResponse> {
  const url = isAdminAppPath() ? "/api/admin/theme" : "/api/staff/theme";
  const res = await fetch(url, jsonPutInit(body));
  return parseJson<ThemeResponse>(res);
}

export async function submitCheckInScan(
  eventId: string,
  scanned: string,
  deviceId?: string,
): Promise<CheckInScanResponse> {
  const res = await fetch("/api/checkin/scan", jsonPostInit({ eventId, scanned, deviceId }));
  return parseJson<CheckInScanResponse>(res);
}

export async function lookupCheckInAttendees(
  eventId: string,
  q: string,
): Promise<LookupAttendeeResult[]> {
  const res = await fetch("/api/checkin/lookup", jsonPostInit({ eventId, q }));
  const data = await parseJson<{ results: LookupAttendeeResult[] }>(res);
  return data.results;
}

export async function fetchAttendeeCard(
  eventId: string,
  attendeeId: string,
): Promise<AttendeeCardDto> {
  const res = await fetch(
    `/api/checkin/attendees/${encodeURIComponent(attendeeId)}?eventId=${encodeURIComponent(eventId)}`,
    { credentials: "same-origin" },
  );
  const data = await parseJson<{ card: AttendeeCardDto }>(res);
  return data.card;
}

export async function submitCheckInAdmit(
  eventId: string,
  attendeeId: string,
  deviceId?: string,
  method: "scan" | "manual" = "manual",
): Promise<CheckInScanResponse> {
  const res = await fetch(
    "/api/checkin/admit",
    jsonPostInit({ eventId, attendeeId, deviceId, method }),
  );
  return parseJson<CheckInScanResponse>(res);
}

export async function submitItemAction(
  eventId: string,
  attendeeId: string,
  itemKey: string,
  targetState: string,
  deviceId?: string,
): Promise<{ state: string; card: AttendeeCardDto }> {
  const res = await fetch(
    `/api/checkin/items/${encodeURIComponent(itemKey)}`,
    jsonPostInit({ eventId, attendeeId, targetState, deviceId }),
  );
  return parseJson<{ state: string; card: AttendeeCardDto }>(res);
}

export async function submitAttendeeNote(
  eventId: string,
  attendeeId: string,
  body: string,
  deviceId?: string,
): Promise<{ card: AttendeeCardDto }> {
  const res = await fetch("/api/checkin/notes", jsonPostInit({ eventId, attendeeId, body, deviceId }));
  return parseJson<{ card: AttendeeCardDto }>(res);
}

/** Admin/superadmin-only: reset a handed-out item back to "pending" so it can be issued again. */
export async function revokeItemState(
  eventId: string,
  attendeeId: string,
  itemKey: string,
): Promise<{ card: AttendeeCardDto }> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/attendees/${encodeURIComponent(attendeeId)}/items/${encodeURIComponent(itemKey)}/revoke`,
    jsonPostInit({}),
  );
  return parseJson<{ card: AttendeeCardDto }>(res);
}

export async function undoLastCheckIn(
  eventId: string,
  deviceId?: string,
): Promise<{ card: AttendeeCardDto }> {
  const res = await fetch("/api/checkin/undo", jsonPostInit({ eventId, deviceId }));
  return parseJson<{ card: AttendeeCardDto }>(res);
}

/** Admin/superadmin-only: reverse this attendee's current admission regardless of who checked them in or when. */
export async function revokeAttendeeCheckIn(
  eventId: string,
  attendeeId: string,
): Promise<{ card: AttendeeCardDto }> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/attendees/${encodeURIComponent(attendeeId)}/revoke-checkin`,
    jsonPostInit({}),
  );
  return parseJson<{ card: AttendeeCardDto }>(res);
}

/** Admin/superadmin-only: void the attendee's wallet pass at the provider (e.g. PassCreator) -
 * the pass stays installed on the attendee's phone but shows as voided/invalid there. */
export async function voidWalletPass(eventId: string, attendeeId: string): Promise<WalletPassActionDto> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/attendees/${encodeURIComponent(attendeeId)}/wallet/void`,
    jsonPostInit({}),
  );
  return parseJson<WalletPassActionDto>(res);
}

/** Admin/superadmin-only: reverse a previous void, restoring the wallet pass to active. */
export async function restoreWalletPass(eventId: string, attendeeId: string): Promise<WalletPassActionDto> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/attendees/${encodeURIComponent(attendeeId)}/wallet/restore`,
    jsonPostInit({}),
  );
  return parseJson<WalletPassActionDto>(res);
}

/** Admin/superadmin-only: push the attendee's current name/ticket type/event details to the
 * already-issued wallet pass, e.g. after a ticket type change or a corrected name. */
export async function reissueWalletPass(eventId: string, attendeeId: string): Promise<WalletPassActionDto> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/attendees/${encodeURIComponent(attendeeId)}/wallet/reissue`,
    jsonPostInit({}),
  );
  return parseJson<WalletPassActionDto>(res);
}

/** Admin/superadmin-only: pulls the attendee's current device-registration status directly from
 * the provider (a read, not a push - the opposite direction from reissue above), instead of
 * waiting for the periodic background sync to get to this one row. */
export async function refreshWalletPassStatus(eventId: string, attendeeId: string): Promise<WalletPassActionDto> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/attendees/${encodeURIComponent(attendeeId)}/wallet/refresh-status`,
    jsonPostInit({}),
  );
  return parseJson<WalletPassActionDto>(res);
}

/** Admin/superadmin-only: permanently removes the pass at the provider, distinct from void (the
 * pass disappears entirely instead of staying installed but marked invalid). Irreversible. */
export async function deleteWalletPass(eventId: string, attendeeId: string): Promise<{ deleted: boolean }> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/attendees/${encodeURIComponent(attendeeId)}/wallet/delete`,
    jsonPostInit({}),
  );
  return parseJson<{ deleted: boolean }>(res);
}

/** Admin/superadmin-only: permanently removes a voided/expired pass at the provider while keeping
 * the local WalletPass row and its history (Reports, registration counts) - unlike deleteWalletPass
 * above, which wipes the row. This is what stops the provider counting the pass towards its own
 * registration plan. Irreversible. */
export async function removeWalletPassFromProvider(eventId: string, attendeeId: string): Promise<WalletPassActionDto> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/attendees/${encodeURIComponent(attendeeId)}/wallet/remove`,
    jsonPostInit({}),
  );
  return parseJson<WalletPassActionDto>(res);
}

/** Add a note on the attendee detail page's Notes tab — shares the same AttendeeNote model
 * as the check-in operator note composer (submitAttendeeNote), so a note added here also
 * shows up on the check-in card, and vice versa. Returns the refreshed detail DTO so the
 * caller can replace its whole local `detail` state, matching updateAttendee's convention. */
export async function addAttendeeNote(
  eventId: string,
  attendeeId: string,
  body: string,
): Promise<AttendeeDetailDto> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/attendees/${encodeURIComponent(attendeeId)}/notes`,
    jsonPostInit({ body }),
  );
  return parseJson<AttendeeDetailDto>(res);
}

/** Edit a note the signed-in user authored. Server re-enforces own-note-only regardless of
 * what the UI shows. Returns the refreshed detail DTO, matching addAttendeeNote's convention. */
export async function updateAttendeeNote(
  eventId: string,
  attendeeId: string,
  noteId: string,
  body: string,
): Promise<AttendeeDetailDto> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/attendees/${encodeURIComponent(attendeeId)}/notes/${encodeURIComponent(noteId)}`,
    jsonPatchInit({ body }),
  );
  return parseJson<AttendeeDetailDto>(res);
}

/** Delete a note. Server enforces who may delete which notes (own note; admins may also delete
 * operator-authored notes; superadmins may delete any note). Returns the refreshed detail DTO. */
export async function deleteAttendeeNote(
  eventId: string,
  attendeeId: string,
  noteId: string,
): Promise<AttendeeDetailDto> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/attendees/${encodeURIComponent(attendeeId)}/notes/${encodeURIComponent(noteId)}`,
    jsonDeleteInit(),
  );
  return parseJson<AttendeeDetailDto>(res);
}

/** Corrects the name and the answers of the person the guest brings (D-E5). The body is the whole companion as the form shows it:
 * an answer to a question about the companion that is left out is cleared. An answer to a question that is not asked of the
 * companion any more stays, and a question about the guest is not one of them. 404 `companion_not_found` for a guest who brings
 * nobody (it never adds one), 409 `attendee_erased`, 403 `event_archived`, 400 `validation_failed` for a name or an answer the
 * registration form would refuse too. Returns the refreshed detail DTO, matching addAttendeeNote's convention. */
export async function updateAttendeeCompanion(
  eventId: string,
  attendeeId: string,
  body: { name: string; custom_data?: Record<string, string> },
): Promise<AttendeeDetailDto> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/attendees/${encodeURIComponent(attendeeId)}/companion`,
    jsonPatchInit(body),
  );
  return parseJson<AttendeeDetailDto>(res);
}

/** The administrator's "Show" of an attendee (D-E6): the answers to the sensitive questions of the guest and the companion, written to the
 * audit log as one entry without the answers. 403 `forbidden` (an operator), 409 `attendee_erased`, 429 `sensitive_reveal_limit`. */
export async function revealAttendeeSensitive(eventId: string, attendeeId: string): Promise<SensitiveRevealDto> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/attendees/${encodeURIComponent(attendeeId)}/reveal-sensitive`,
    jsonPostInit({}),
  );
  return parseJson<SensitiveRevealDto>(res);
}

/** The administrator's "Show" of a registration request: same answer and audit entry as `revealAttendeeSensitive`. 404 `not_found` for a
 * request that is gone, plus the same refusals. */
export async function revealRegistrationSensitive(eventId: string, registrationId: string): Promise<SensitiveRevealDto> {
  const res = await fetch(registrationsUrl(eventId, `/${encodeURIComponent(registrationId)}/reveal`), jsonPostInit({}));
  return parseJson<SensitiveRevealDto>(res);
}

/** Removes the person the guest brings: their name and answers, the copy in the guest's registration, and the seat. Returns the
 * refreshed detail DTO. 404 `companion_not_found` when there is nobody to remove, 409 `attendee_erased`, 403 `event_archived`. */
export async function removeAttendeeCompanion(eventId: string, attendeeId: string): Promise<AttendeeDetailDto> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/attendees/${encodeURIComponent(attendeeId)}/companion`,
    jsonDeleteInit(),
  );
  return parseJson<AttendeeDetailDto>(res);
}

export async function fetchCheckInHistory(
  eventId: string,
  limit = 8,
  signal?: AbortSignal,
): Promise<CheckInHistoryEntry[]> {
  const res = await fetch(
    `/api/checkin/history?eventId=${encodeURIComponent(eventId)}&limit=${limit}`,
    { credentials: "same-origin", signal },
  );
  return parseJson<CheckInHistoryEntry[]>(res);
}

export async function fetchCheckInStats(eventId: string, signal?: AbortSignal): Promise<CheckInStatsResponse> {
  const res = await fetch(`/api/checkin/stats?eventId=${encodeURIComponent(eventId)}`, {
    credentials: "same-origin",
    signal,
  });
  return parseJson<CheckInStatsResponse>(res);
}

export async function fetchCheckInOpsConfig(eventId: string): Promise<OpsConfigDto> {
  const res = await fetch(
    `/api/checkin/ops-config?eventId=${encodeURIComponent(eventId)}`,
    { credentials: "same-origin" },
  );
  return parseJson<OpsConfigDto>(res);
}

/** Appends one query-param occurrence per custom-field filter value (see AttendeesListParams'
 * own `customFieldParams` doc comment for why repeated params, not one comma-joined value) -
 * shared by attendeesListQuery and buildAttendeesExportSearchParams below. */
function appendCustomFieldParams(target: URLSearchParams, customFieldParams: Record<string, string[]> | undefined): void {
  for (const [key, values] of Object.entries(customFieldParams ?? {})) {
    for (const value of values) {
      if (value) target.append(key, value);
    }
  }
}

function attendeesListQuery(eventId: string, params: AttendeesListParams = {}): string {
  const q = new URLSearchParams();
  if (params.page != null) q.set("page", String(params.page));
  if (params.pageSize != null) q.set("pageSize", String(params.pageSize));
  if (params.q) q.set("q", params.q);
  if (params.status && params.status !== "all") q.set("status", params.status);
  if (params.ticket_type?.length) q.set("ticket_type", params.ticket_type.join(","));
  if (params.rsvp_status?.length) q.set("rsvp_status", params.rsvp_status.join(","));
  if (params.mail_status?.length) q.set("mail_status", params.mail_status.join(","));
  appendCustomFieldParams(q, params.customFieldParams);
  if (params.includeErased) q.set("include_erased", "1");
  if (params.sortBy && params.sortBy !== "name") q.set("sortBy", params.sortBy);
  if (params.sortDir && params.sortDir !== "asc") q.set("sortDir", params.sortDir);
  const qs = q.toString();
  const queryPart = qs ? `?${qs}` : "";
  return `/api/admin/events/${encodeURIComponent(eventId)}/attendees${queryPart}`;
}

export async function fetchEventAttendees(
  eventId: string,
  params: AttendeesListParams = {},
  signal?: AbortSignal,
): Promise<AttendeesListResponse> {
  const res = await fetch(attendeesListQuery(eventId, params), {
    credentials: "same-origin",
    signal,
  });
  return parseJson<AttendeesListResponse>(res);
}

export async function fetchAttendeeDetail(
  eventId: string,
  attendeeId: string,
  signal?: AbortSignal,
  notesPage = 1,
  activityPage = 1,
  activityPageSize?: number,
  activitySnapshot?: string | null,
): Promise<AttendeeDetailDto> {
  const params = new URLSearchParams();
  if (notesPage > 1) params.set("notes_page", String(notesPage));
  if (activityPage > 1) params.set("activity_page", String(activityPage));
  if (activityPageSize !== undefined) params.set("activity_page_size", String(activityPageSize));
  if (activitySnapshot) params.set("activity_snapshot", activitySnapshot);
  const query = params.size > 0 ? `?${params.toString()}` : "";
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/attendees/${encodeURIComponent(attendeeId)}${query}`,
    { credentials: "same-origin", signal },
  );
  return parseJson<AttendeeDetailDto>(res);
}


export async function createAttendee(
  eventId: string,
  body: {
    email: string;
    first_name: string;
    last_name: string;
    company?: string;
    department?: string;
    ticket_type?: string;
    custom_data?: Record<string, unknown>;
  },
): Promise<AttendeeDetailDto> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/attendees`,
    jsonPostInit(body),
  );
  return parseJson<AttendeeDetailDto>(res);
}

/** Patch attendee profile, RSVP, or pass status; optional `force` bypasses capacity on restore. */
export async function updateAttendee(
  eventId: string,
  attendeeId: string,
  patch: UpdateAttendeePatch,
  options?: { force?: boolean },
): Promise<UpdateAttendeeResponse> {
  const forceQuery = options?.force ? "?force=1" : "";
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/attendees/${encodeURIComponent(attendeeId)}${forceQuery}`,
    jsonPatchInit(patch),
  );
  return parseJson<UpdateAttendeeResponse>(res);
}

/** Remove one attendee from the event for good (the hard delete, for a duplicate, a test person
 * or a mistake): the record goes with its deliveries, wallet pass and check-ins, and Reports
 * change with it. The reason is a code from a fixed list, saved in the audit log with the id and
 * nothing else. Irreversible, and refused on an archived event; see docs/dev/attendee-erasure.md. */
export async function removeAttendee(
  eventId: string,
  attendeeId: string,
  reason: AttendeeRemovalReason,
): Promise<RemoveAttendeesResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/attendees/${encodeURIComponent(attendeeId)}/remove`,
    jsonPostInit({ reason }),
  );
  return parseJson<RemoveAttendeesResponse>(res);
}

/** Remove a selection from the event at once, from the Attendees list's row-selection bar. Same
 * effect as `removeAttendee` once per id. */
export async function bulkRemoveAttendees(
  eventId: string,
  attendeeIds: string[],
  reason: AttendeeRemovalReason,
): Promise<RemoveAttendeesResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/attendees/bulk-remove`,
    jsonPostInit({ attendeeIds, reason }),
  );
  return parseJson<RemoveAttendeesResponse>(res);
}

/** Erase one attendee's personal data (the privacy-request action): the record stays as an
 * anonymous entry, so Reports keep their numbers. Irreversible. Repeating it for an attendee that
 * is already erased changes nothing and simply tries the wallet pass delete again, which is the
 * "try again" of `wallet_pending`. */
export async function eraseAttendee(eventId: string, attendeeId: string): Promise<EraseAttendeesResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/attendees/${encodeURIComponent(attendeeId)}/erase`,
    jsonPostInit({}),
  );
  return parseJson<EraseAttendeesResponse>(res);
}

/** Erase the personal data of a selection at once, from the Attendees list's row-selection bar.
 * Same effect as `eraseAttendee` once per id. */
export async function bulkEraseAttendees(
  eventId: string,
  attendeeIds: string[],
): Promise<EraseAttendeesResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/attendees/bulk-erase`,
    jsonPostInit({ attendeeIds }),
  );
  return parseJson<EraseAttendeesResponse>(res);
}

export interface BulkTicketTypeResponse {
  updatedCount: number;
  alreadySetCount: number;
  /** Rows skipped because a concurrent write changed them between the server's read and its
   * per-row CAS write (e.g. another admin's single-attendee edit) - left untouched rather than
   * silently overwritten. */
  conflictCount: number;
}

/** ticket_type is always wallet-content-relevant, so a successful bulk change enqueues a
 * wallet_push job for whichever rows actually changed - null when nothing changed (job would
 * have been a no-op). Not part of BulkTicketTypeResponse itself: bulk RSVP reuses that type via
 * BulkRsvpResponse below and has no wallet relevance. */
export interface BulkTicketTypeResult extends BulkTicketTypeResponse {
  walletPushJobId: string | null;
}

/** Assign one catalog ticket type to every selected attendee. Ids outside the event are
 * silently ignored server-side; rows already carrying the type are counted separately. */
export async function bulkChangeTicketType(
  eventId: string,
  attendeeIds: string[],
  ticketType: string,
): Promise<BulkTicketTypeResult> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/attendees/bulk-ticket-type`,
    jsonPostInit({ attendeeIds, ticket_type: ticketType }),
  );
  return parseJson<BulkTicketTypeResult>(res);
}

export interface WalletPushJobStatusResponse {
  jobId: string;
  status: "pending" | "running" | "succeeded" | "failed";
  error: string | null;
  progressTotal: number | null;
  progressDone: number | null;
  reissued: number | null;
  skipped: number | null;
  errored: number | null;
}

/** Poll async wallet_push job status - enqueued by bulkChangeTicketType above. */
export async function fetchWalletPushJobStatus(
  eventId: string,
  jobId: string,
  signal?: AbortSignal,
): Promise<WalletPushJobStatusResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/wallet-push/jobs/${encodeURIComponent(jobId)}`,
    { credentials: "same-origin", signal },
  );
  return parseJson<WalletPushJobStatusResponse>(res);
}

/** Admin/superadmin-only: manually push the latest name/ticket type/event details to every
 * already-issued active wallet pass under the event at once, from the Attendees header's "More
 * actions" menu - same async job fetchWalletPushJobStatus above already polls, just enqueued by
 * an explicit click instead of a wallet-relevant settings/location save. */
export async function triggerEventWideWalletPush(eventId: string): Promise<{ jobId: string }> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/wallet-push`,
    jsonPostInit({}),
  );
  return parseJson<{ jobId: string }>(res);
}

/** Admin/superadmin-only: manually pull the current device-registration status from the provider
 * for every wallet pass under the event at once (including a voided one - voiding doesn't
 * unregister the device), from the Attendees header's "More actions" menu. */
export async function triggerEventWideWalletRefreshStatus(eventId: string): Promise<{ jobId: string }> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/wallet-refresh-status`,
    jsonPostInit({}),
  );
  return parseJson<{ jobId: string }>(res);
}

export interface WalletRefreshStatusJobStatusResponse {
  jobId: string;
  status: "pending" | "running" | "succeeded" | "failed";
  error: string | null;
  progressTotal: number | null;
  progressDone: number | null;
  refreshed: number | null;
  skipped: number | null;
  errored: number | null;
}

/** Poll async wallet_refresh_status job status - enqueued by triggerEventWideWalletRefreshStatus
 * above. */
export async function fetchWalletRefreshStatusJobStatus(
  eventId: string,
  jobId: string,
  signal?: AbortSignal,
): Promise<WalletRefreshStatusJobStatusResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/wallet-refresh-status/jobs/${encodeURIComponent(jobId)}`,
    { credentials: "same-origin", signal },
  );
  return parseJson<WalletRefreshStatusJobStatusResponse>(res);
}

/** Event managers: void every active wallet pass of the event in the background (a selection on
 * the Attendees list is capped at 100 attendees, this is not), from the Attendees header's "More
 * actions" menu. Works on an archived event and with the Wallet switch off. */
export async function triggerEventWideWalletVoidActive(eventId: string): Promise<{ jobId: string }> {
  const res = await fetch(`/api/admin/events/${encodeURIComponent(eventId)}/wallet-void-active`, jsonPostInit({}));
  return parseJson<{ jobId: string }>(res);
}

/** Event managers: remove every voided or expired wallet pass of the event that is past its grace period
 * and still at the provider, in the background - same "keep the local record and Reports history"
 * behaviour as the single/bulk "Remove from provider" actions, from the Attendees header's "More
 * actions" menu. Works on an archived event and with the Wallet switch off. */
export async function triggerEventWideWalletRemoveInactive(eventId: string): Promise<{ jobId: string }> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/wallet-remove-inactive`,
    jsonPostInit({}),
  );
  return parseJson<{ jobId: string }>(res);
}

/** Lifecycle of an AdminJob as the status routes report it. */
export type AdminJobStatus = "pending" | "running" | "succeeded" | "failed";

export interface WalletCleanupJobStatusResponse {
  jobId: string;
  type: "wallet_void_active" | "wallet_remove_inactive";
  status: AdminJobStatus;
  error: string | null;
  progressTotal: number | null;
  progressDone: number | null;
  done: number | null;
  skipped: number | null;
  errored: number | null;
  /** How many voided/expired passes (wallet_remove_inactive only) exist but have not yet passed
   * their own 24-hour grace period - null for wallet_void_active, which has no such gate. */
  pendingGraceCount: number | null;
}

/** Poll an event-wide wallet clean-up job (currently wallet_void_active), enqueued by
 * triggerEventWideWalletVoidActive above. */
export async function fetchWalletCleanupJobStatus(
  eventId: string,
  jobId: string,
  signal?: AbortSignal,
): Promise<WalletCleanupJobStatusResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/wallet-cleanup/jobs/${encodeURIComponent(jobId)}`,
    { credentials: "same-origin", signal },
  );
  return parseJson<WalletCleanupJobStatusResponse>(res);
}

/** Which attendees a wallet_push job actually targeted - `null` for a job that predates this
 * field, or whose stored request wasn't recognized. */
export type WalletPushHistoryScope =
  | { kind: "attendee_ids"; count: number }
  | { kind: "event_wide"; reason: "location" | "settings" | "manual" | null };

export interface WalletPushHistoryEntry {
  id: string;
  created_at: string;
  client_timezone: string | null;
  reissued: number;
  skipped: number;
  errored: number;
  status: "succeeded" | "failed";
  error: string | null;
  scope: WalletPushHistoryScope | null;
}

export interface WalletPushHistoryPage {
  items: WalletPushHistoryEntry[];
  total: number;
}

/** Paginated terminal wallet_push jobs for the event (newest first) - the async job system's own
 * triggers only (currently: bulk ticket type change, or a wallet-relevant settings/location
 * save). Single-attendee field edits push directly and synchronously (see
 * handlePatchEventAttendee), so they never appear here. */
export async function fetchWalletPushHistory(
  eventId: string,
  page: number,
  pageSize: number,
  signal?: AbortSignal,
): Promise<WalletPushHistoryPage> {
  const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/wallet-push/history?${params.toString()}`,
    { credentials: "same-origin", signal },
  );
  const body = await parseJson<{ items: WalletPushHistoryEntry[]; total: number }>(res);
  return { items: body.items, total: body.total };
}

/** Same shape as BulkTicketTypeResponse - one type for both structurally identical bulk
 * "assign a value to every selected attendee" endpoints. */
export type BulkRsvpResponse = BulkTicketTypeResponse;

/** Set the attendance (RSVP) status for every selected attendee at once. Ids outside the event
 * are silently ignored server-side; rows already at the target status are counted separately. */
export async function bulkChangeRsvpStatus(
  eventId: string,
  attendeeIds: string[],
  rsvpStatus: RsvpStatus,
): Promise<BulkRsvpResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/attendees/bulk-rsvp`,
    jsonPostInit({ attendeeIds, rsvp_status: rsvpStatus }),
  );
  return parseJson<BulkRsvpResponse>(res);
}

export type BulkSetFieldResponse = BulkTicketTypeResponse;

/** company/department are both wallet-content-relevant, so a successful bulk change enqueues a
 * wallet_push job for whichever rows actually changed - null when nothing changed (job would
 * have been a no-op). Same shape as BulkTicketTypeResult above. */
export interface BulkSetFieldResult extends BulkSetFieldResponse {
  walletPushJobId: string | null;
}

/** Set one profile field (company or department) to the same value for every selected attendee
 * at once. Ids outside the event are silently ignored server-side; rows already carrying the
 * value are counted separately. */
export async function bulkSetAttendeeField(
  eventId: string,
  attendeeIds: string[],
  field: "company" | "department",
  value: string,
): Promise<BulkSetFieldResult> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/attendees/bulk-set-field`,
    jsonPostInit({ attendeeIds, field, value }),
  );
  return parseJson<BulkSetFieldResult>(res);
}

/** Manually check in a selection of attendees at once (no QR scan), from the Attendees list's
 * row-selection bulk bar. Same single-use CAS admission path as scan check-in. */
export async function bulkCheckInAttendees(
  eventId: string,
  attendeeIds: string[],
): Promise<BulkCheckInResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/attendees/bulk-checkin`,
    jsonPostInit({ attendeeIds }),
  );
  return parseJson<BulkCheckInResponse>(res);
}

export async function bulkRevokeItems(
  eventId: string,
  attendeeIds: string[],
): Promise<BulkRevokeItemsResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/attendees/bulk-revoke-items`,
    jsonPostInit({ attendeeIds }),
  );
  return parseJson<BulkRevokeItemsResponse>(res);
}

export async function bulkRevokeCheckIn(
  eventId: string,
  attendeeIds: string[],
): Promise<BulkRevokeCheckInResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/attendees/bulk-revoke-checkin`,
    jsonPostInit({ attendeeIds }),
  );
  return parseJson<BulkRevokeCheckInResponse>(res);
}

/** `notify` mails each guest whose pass is revoked (the dialog's "Tell the guests by email"); off when left out. */
export async function bulkRevokePass(
  eventId: string,
  attendeeIds: string[],
  options?: { notify?: boolean },
): Promise<BulkRevokePassResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/attendees/bulk-revoke-pass`,
    jsonPostInit(options?.notify ? { attendeeIds, notify: true } : { attendeeIds }),
  );
  return parseJson<BulkRevokePassResponse>(res);
}

/** Admin/superadmin-only: void the wallet pass for every selected attendee that has one at the
 * provider (e.g. PassCreator) - already-voided passes and attendees with no pass are skipped. */
export async function bulkVoidWalletPass(
  eventId: string,
  attendeeIds: string[],
): Promise<BulkWalletVoidResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/attendees/bulk-wallet-void`,
    jsonPostInit({ attendeeIds }),
  );
  return parseJson<BulkWalletVoidResponse>(res);
}

/** Admin/superadmin-only: push each selected attendee's current name/ticket type/event details
 * to their already-issued wallet pass at once, e.g. after an Event Settings change. */
export async function bulkReissueWalletPass(
  eventId: string,
  attendeeIds: string[],
): Promise<BulkWalletReissueResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/attendees/bulk-wallet-reissue`,
    jsonPostInit({ attendeeIds }),
  );
  return parseJson<BulkWalletReissueResponse>(res);
}

/** Admin/superadmin-only: permanently remove the wallet pass for every selected attendee that has
 * one at the provider - irreversible, gated behind its own confirm dialog. Attendees with no pass
 * are skipped. */
export async function bulkDeleteWalletPass(
  eventId: string,
  attendeeIds: string[],
): Promise<BulkWalletDeleteResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/attendees/bulk-wallet-delete`,
    jsonPostInit({ attendeeIds }),
  );
  return parseJson<BulkWalletDeleteResponse>(res);
}

/** Admin/superadmin-only: permanently remove the wallet pass at the provider for every selected
 * attendee whose pass is voided or expired, keeping the local row and its history - unlike
 * bulkDeleteWalletPass above, which wipes the row. Irreversible, gated behind its own confirm
 * dialog. Attendees with no pass, an active pass, or an already-removed pass are skipped. */
export async function bulkRemoveWalletPass(
  eventId: string,
  attendeeIds: string[],
): Promise<BulkWalletRemoveResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/attendees/bulk-wallet-remove`,
    jsonPostInit({ attendeeIds }),
  );
  return parseJson<BulkWalletRemoveResponse>(res);
}

/** Admin/superadmin-only: pull the current device-registration status from the provider for every
 * selected attendee's wallet pass at once. Attendees with no pass, or no known
 * device-registration id, are skipped. */
export async function bulkRefreshWalletStatus(
  eventId: string,
  attendeeIds: string[],
): Promise<BulkWalletRefreshStatusResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/attendees/bulk-wallet-refresh-status`,
    jsonPostInit({ attendeeIds }),
  );
  return parseJson<BulkWalletRefreshStatusResponse>(res);
}

export async function resendTicket(
  eventId: string,
  attendeeId: string,
  body: ResendTicketBody = {},
): Promise<DeliveryDto> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/attendees/${encodeURIComponent(attendeeId)}/resend`,
    jsonPostInit(body),
  );
  return parseJson<DeliveryDto>(res);
}

/** Admin/superadmin-only: retrieve the attendee's ticket URL to copy and hand to them directly -
 * issues the ticket on demand if it hasn't been issued yet (rejects with `ticket_not_issued` only
 * for a cancelled/revoked attendee, which can never be issued one). */
export async function fetchTicketLink(eventId: string, attendeeId: string): Promise<{ url: string }> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/attendees/${encodeURIComponent(attendeeId)}/ticket-link`,
    jsonPostInit({}),
  );
  return parseJson<{ url: string }>(res);
}

export async function dismissBounce(
  eventId: string,
  attendeeId: string,
): Promise<DismissBounceResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/attendees/${encodeURIComponent(attendeeId)}/dismiss-bounce`,
    jsonPostInit({}),
  );
  return parseJson<DismissBounceResponse>(res);
}

/** Queue ticket emails for many attendees (undelivered or all). */
export async function bulkResendTickets(
  eventId: string,
  target: "unsent" | "all",
): Promise<BulkResendResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/attendees/bulk-resend`,
    jsonPostInit({ target }),
  );
  return parseJson<BulkResendResponse>(res);
}

/** Fetch all event items — the Requirements admin screen's catalog, and the Attendees list's
 * bulk "Revoke items" gate (which item is configured doesn't matter there, only whether any
 * are). */
export async function fetchEventItems(
  eventId: string,
  signal?: AbortSignal,
): Promise<EventItemDto[]> {
  const res = await fetch(`/api/admin/events/${encodeURIComponent(eventId)}/items`, {
    credentials: "same-origin",
    signal,
  });
  const data = await parseJson<EventItemsListResponse>(res);
  return data.items;
}

/** Create a custom event item (key must be unique per event). */
export async function createEventItem(
  eventId: string,
  body: CreateEventItemBody,
): Promise<EventItemDto> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/items`,
    jsonPostInit(body),
  );
  return parseJson<EventItemDto>(res);
}

/** Update label, enabled flag, or config for an existing event item. */
export async function updateEventItem(
  eventId: string,
  itemId: string,
  patch: UpdateEventItemPatch,
): Promise<EventItemDto> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/items/${encodeURIComponent(itemId)}`,
    jsonPatchInit(patch),
  );
  return parseJson<EventItemDto>(res);
}

/** Delete an unused custom event item; throws ApiError 409 when blocked. */
export async function deleteEventItem(eventId: string, itemId: string): Promise<void> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/items/${encodeURIComponent(itemId)}`,
    jsonDeleteInit(),
  );
  await parseJson<{ ok: boolean }>(res);
}

/** Load parsed operational settings for an event (`ops_config`). */
export async function fetchOpsConfig(eventId: string, signal?: AbortSignal): Promise<OpsConfigDto> {
  const res = await fetch(`/api/admin/events/${encodeURIComponent(eventId)}/ops-config`, {
    credentials: "same-origin",
    signal,
  });
  return parseJson<OpsConfigDto>(res);
}

/** Patch operational settings (`badge_at_entry`, `require_confirm_on_scan`). */
export async function updateOpsConfig(
  eventId: string,
  patch: UpdateOpsConfigPatch,
): Promise<OpsConfigDto> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/ops-config`,
    jsonPatchInit(patch),
  );
  return parseJson<OpsConfigDto>(res);
}

/** Thrown when save/preview returns `template_validation_failed` with an error list. */
export class TemplateValidationError extends Error {
  constructor(public readonly errors: string[]) {
    super("template_validation_failed");
    this.name = "TemplateValidationError";
  }
}

/** Parse template save/preview JSON; maps validation errors to `TemplateValidationError`. */
async function parseTemplateActionJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    try {
      const body = (await res.json()) as { error?: unknown; errors?: string[] };
      if (body.errors?.length) {
        throw new TemplateValidationError(body.errors);
      }
      const errorCode = stringField(body.error);
      throw new ApiError(
        res.status,
        messageFromApiErrorBody(body) ?? errorCode ?? res.statusText,
        errorCode,
      );
    } catch (err) {
      if (err instanceof TemplateValidationError || err instanceof ApiError) throw err;
      throw new ApiError(res.status, res.statusText);
    }
  }
  return (await res.json()) as T;
}

/** Load editable mail template for an event (event → org → builtin). */
export async function fetchEventTemplate(
  eventId: string,
  signal?: AbortSignal,
): Promise<EventTemplateDto> {
  const res = await fetch(`/api/admin/events/${encodeURIComponent(eventId)}/template`, {
    credentials: "same-origin",
    signal,
  });
  return parseJson<EventTemplateDto>(res);
}

/** Save and compile an event-scoped mail template. */
export async function saveEventTemplate(
  eventId: string,
  body: SaveTemplateBody,
): Promise<void> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/template`,
    jsonPutInit(body),
  );
  await parseTemplateActionJson<{ ok: boolean }>(res);
}

/** Render a draft template with sample data (no DB write). */
export async function previewEventTemplate(
  eventId: string,
  body: SaveTemplateBody,
): Promise<PreviewTemplateResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/template/preview`,
    jsonPostInit(body),
  );
  return parseTemplateActionJson<PreviewTemplateResponse>(res);
}

/** Send a one-off test mail for the current event template. */
export async function testSendEventTemplate(
  eventId: string,
  body: TestSendBody,
): Promise<TemplateTestSendResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/template/test-send`,
    jsonPostInit(body),
  );
  return parseJson<TemplateTestSendResponse>(res);
}

/** List event-scoped mail templates. */
export async function fetchEventTemplates(
  eventId: string,
  signal?: AbortSignal,
): Promise<MailTemplateListItem[]> {
  const res = await fetch(`/api/admin/events/${encodeURIComponent(eventId)}/templates`, {
    credentials: "same-origin",
    signal,
  });
  const body = await parseJson<{ items: MailTemplateListItem[] }>(res);
  return body.items;
}

/** Load one event mail template by id. */
export async function fetchEventTemplateById(
  eventId: string,
  templateId: string,
  signal?: AbortSignal,
): Promise<MailTemplateDetail> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/templates/${encodeURIComponent(templateId)}`,
    { credentials: "same-origin", signal },
  );
  return parseJson<MailTemplateDetail>(res);
}

/** Save an event-scoped mail template by id. */
export async function saveEventTemplateById(
  eventId: string,
  templateId: string,
  body: SaveTemplateBody,
): Promise<MailTemplateDetail> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/templates/${encodeURIComponent(templateId)}`,
    jsonPutInit(body),
  );
  return parseTemplateActionJson<MailTemplateDetail>(res);
}

/** Update an event-scoped mail template's identity fields (label/icon/description) only. */
export async function updateEventTemplateMetadata(
  eventId: string,
  templateId: string,
  body: UpdateTemplateMetadataBody,
): Promise<MailTemplateListItem> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/templates/${encodeURIComponent(templateId)}`,
    jsonPatchInit(body),
  );
  return parseJson<MailTemplateListItem>(res);
}

/** Create a new event-scoped mail template. */
export async function createEventTemplate(
  eventId: string,
  body: { label: string; subject_template?: string; body_template?: string },
): Promise<MailTemplateDetail> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/templates`,
    jsonPostInit(body),
  );
  return parseTemplateActionJson<MailTemplateDetail>(res);
}

/** Delete an event-scoped mail template. */
export async function deleteEventTemplate(eventId: string, templateId: string): Promise<void> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/templates/${encodeURIComponent(templateId)}`,
    jsonDeleteInit(),
  );
  await parseJson<{ ok: boolean }>(res);
}

/** Render a draft template by id with sample data (no DB write). */
export async function previewEventTemplateById(
  eventId: string,
  templateId: string,
  body: SaveTemplateBody,
): Promise<PreviewTemplateResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/templates/${encodeURIComponent(templateId)}/preview`,
    jsonPostInit(body),
  );
  return parseTemplateActionJson<PreviewTemplateResponse>(res);
}

/** Send a test mail for a specific event template. */
export async function testSendEventTemplateById(
  eventId: string,
  templateId: string,
  body: TestSendBody,
): Promise<TemplateTestSendResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/templates/${encodeURIComponent(templateId)}/test-send`,
    jsonPostInit(body),
  );
  return parseJson<TemplateTestSendResponse>(res);
}

/** What the editor opens a registration mail with: the event's own text, else the organization's, else the built-in default. */
export async function fetchEventSystemTemplate(
  eventId: string,
  name: SystemTemplateName,
  signal?: AbortSignal,
): Promise<EventTemplateSourceDto> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/system-templates/${encodeURIComponent(name)}`,
    { credentials: "same-origin", signal },
  );
  return parseJson<EventTemplateSourceDto>(res);
}

/** Save the event's own text of a registration mail. The first save of a mail that runs on the default creates its row. */
export async function saveEventSystemTemplate(
  eventId: string,
  name: SystemTemplateName,
  body: SaveTemplateBody,
): Promise<MailTemplateDetail> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/system-templates/${encodeURIComponent(name)}`,
    jsonPutInit(body),
  );
  return parseTemplateActionJson<MailTemplateDetail>(res);
}

/** Render a draft of a registration mail with sample data (no DB write). */
export async function previewEventSystemTemplate(
  eventId: string,
  name: SystemTemplateName,
  body: SaveTemplateBody,
): Promise<PreviewTemplateResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/system-templates/${encodeURIComponent(name)}/preview`,
    jsonPostInit(body),
  );
  return parseTemplateActionJson<PreviewTemplateResponse>(res);
}

/** Send a test mail of a registration mail as the event has it now (its own text, else the default). */
export async function testSendEventSystemTemplate(
  eventId: string,
  name: SystemTemplateName,
  body: TestSendBody,
): Promise<TemplateTestSendResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/system-templates/${encodeURIComponent(name)}/test-send`,
    jsonPostInit(body),
  );
  return parseJson<TemplateTestSendResponse>(res);
}

/** Queue or dry-run a bulk send for selected attendees. */
export async function sendEventBulk(
  eventId: string,
  body: BulkSendBody & { dryRun: true },
): Promise<BulkSendDryRunResponse>;
export async function sendEventBulk(
  eventId: string,
  body: Omit<BulkSendBody, "dryRun"> & { dryRun?: false },
): Promise<BulkSendQueuedResponse>;
export async function sendEventBulk(
  eventId: string,
  body: BulkSendBody,
): Promise<BulkSendDryRunResponse | BulkSendQueuedResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/send`,
    jsonPostInit(body),
  );
  return parseJson<BulkSendDryRunResponse | BulkSendQueuedResponse>(res);
}

/** Poll bulk send batch progress. */
export async function fetchBulkSendStatus(
  eventId: string,
  batchId: string,
  signal?: AbortSignal,
): Promise<BulkSendStatusResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/send/status/${encodeURIComponent(batchId)}`,
    { credentials: "same-origin", signal },
  );
  return parseJson<BulkSendStatusResponse>(res);
}

/** Stop a still-draining bulk send batch. Rows not yet actually sent are marked cancelled;
 * see packages/mail-delivery/src/cancel.ts for exactly how "still draining" is defined. */
export async function cancelBulkSend(
  eventId: string,
  batchId: string,
): Promise<BulkSendCancelResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/send/${encodeURIComponent(batchId)}/cancel`,
    jsonPostInit({}),
  );
  return parseJson<BulkSendCancelResponse>(res);
}

/** Queue or dry-run a wallet message send for selected attendees (see BulkSendFilter's
 * counterpart WalletMessageFilter - only "all"/"ticket_type"/"attendee_ids", server-scoped to
 * attendees with an active wallet pass). */
export async function sendWalletMessage(
  eventId: string,
  body: WalletMessageSendBody & { dryRun: true },
): Promise<WalletMessageDryRunResponse>;
export async function sendWalletMessage(
  eventId: string,
  body: Omit<WalletMessageSendBody, "dryRun"> & { dryRun?: false },
): Promise<WalletMessageQueuedResponse>;
export async function sendWalletMessage(
  eventId: string,
  body: WalletMessageSendBody,
): Promise<WalletMessageDryRunResponse | WalletMessageQueuedResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/wallet-message/send`,
    jsonPostInit(body),
  );
  return parseJson<WalletMessageDryRunResponse | WalletMessageQueuedResponse>(res);
}

/** Poll async wallet_message job status - enqueued by sendWalletMessage above. */
export async function fetchWalletMessageJob(
  eventId: string,
  jobId: string,
  signal?: AbortSignal,
): Promise<WalletMessageJobStatusResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/wallet-message/jobs/${encodeURIComponent(jobId)}`,
    { credentials: "same-origin", signal },
  );
  return parseJson<WalletMessageJobStatusResponse>(res);
}

/** Recent terminal wallet_message sends for this event. */
export async function fetchWalletMessageHistory(
  eventId: string,
  signal?: AbortSignal,
): Promise<WalletMessageHistoryResponse> {
  const res = await fetch(`/api/admin/events/${encodeURIComponent(eventId)}/wallet-message/history`, {
    credentials: "same-origin",
    signal,
  });
  return parseJson<WalletMessageHistoryResponse>(res);
}

/** Type-to-search attendees who currently have an active wallet pass - the search function the
 * Wallets tab's AttendeePicker instance uses instead of the general fetchEventAttendees. */
export async function fetchWalletMessageAttendees(
  eventId: string,
  params: { q: string; pageSize: number },
  signal?: AbortSignal,
): Promise<WalletMessageAttendeeSearchResponse> {
  const query = new URLSearchParams({ q: params.q, pageSize: String(params.pageSize) });
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/wallet-message/attendees?${query.toString()}`,
    { credentials: "same-origin", signal },
  );
  return parseJson<WalletMessageAttendeeSearchResponse>(res);
}

/** Build query string for paginated event delivery log requests. */
function deliveriesListQuery(eventId: string, params: EventDeliveriesListParams = {}): string {
  const q = deliveriesFilterQuery(params);
  if (params.page != null) q.set("page", String(params.page));
  if (params.pageSize != null) q.set("pageSize", String(params.pageSize));
  const qs = q.toString();
  const queryPart = qs ? `?${qs}` : "";
  return `/api/admin/events/${encodeURIComponent(eventId)}/deliveries${queryPart}`;
}

/** Filter-only query params shared by the list and export requests. */
function deliveriesFilterQuery(params: EventDeliveriesListParams): URLSearchParams {
  const q = new URLSearchParams();
  if (params.status && params.status !== "all") q.set("status", params.status);
  if (params.purpose && params.purpose !== "all") q.set("purpose", params.purpose);
  if (params.search) q.set("search", params.search);
  if (params.templateId && params.templateId !== "all") q.set("templateId", params.templateId);
  return q;
}

/** Fetch paginated email delivery rows for an event (no rendered HTML). */
export async function fetchEventDeliveries(
  eventId: string,
  params: EventDeliveriesListParams = {},
  signal?: AbortSignal,
): Promise<EventDeliveriesListResponse> {
  const res = await fetch(deliveriesListQuery(eventId, params), {
    credentials: "same-origin",
    signal,
  });
  return parseJson<EventDeliveriesListResponse>(res);
}

/** Fetch one delivery's full detail plus its attendee's whole delivery timeline, for the "View
 * delivery details" modal. */
export async function fetchEventDelivery(
  eventId: string,
  deliveryId: string,
  signal?: AbortSignal,
): Promise<DeliveryDetailDto> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/deliveries/${encodeURIComponent(deliveryId)}`,
    { credentials: "same-origin", signal },
  );
  return parseJson<DeliveryDetailDto>(res);
}

/** Fetch a delivery's redacted rendered message for the "View sent message" preview — the
 * recipient's real QR code / ticket link are never included, by design (see
 * communication-api-routes.ts handleGetRenderedEventDelivery). `subject`/`html` are null when the
 * retention window already cleared the stored snapshot. A GET request, so it needs its own
 * X-Client-Timezone header (the shared jsonPostInit-style helpers only cover mutation verbs) -
 * this endpoint self-audits a "ticket_link_retrieved" write and that row should show the
 * operator's local time too. */
export async function fetchRenderedDelivery(
  eventId: string,
  deliveryId: string,
  signal?: AbortSignal,
): Promise<RenderedDeliveryDto> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/deliveries/${encodeURIComponent(deliveryId)}/rendered`,
    {
      credentials: "same-origin",
      headers: { "X-Client-Timezone": Intl.DateTimeFormat().resolvedOptions().timeZone },
      signal,
    },
  );
  return parseJson<RenderedDeliveryDto>(res);
}

/** Export the (filtered) event delivery log as CSV — same filters as fetchEventDeliveries, but
 * every matching row, not just the current page. */
export async function exportDeliveryLog(
  eventId: string,
  params: EventDeliveriesListParams = {},
  signal?: AbortSignal,
): Promise<void> {
  const q = deliveriesFilterQuery(params);
  q.set("format", "csv");
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/deliveries/export?${q.toString()}`,
    { credentials: "same-origin", signal },
  );
  await downloadExportResponse(res, "delivery-log.csv");
}


/** Fetch distinct ticket types for an event (for the filter dropdown). */
/** List an event's ticket-type catalog (label/color, each with a live attendee count) — the
 * single source of truth consumed by the add/edit attendee form, filters, bulk-send, import,
 * and Reports alike (batch 04 / #351). */
/** Reads the admin route under `/admin` (staffAdminGate), the check-in route everywhere else
 * (`/operator`) - check-in operators often lack admin-panel access and would 403 on the admin
 * route, leaving every ticket-type badge on the check-in surface stuck in gray (Codex review,
 * batch 04 / #351). Same branch shape as fetchStaffTheme/saveStaffTheme above. */
export async function fetchTicketTypes(
  eventId: string,
  signal?: AbortSignal,
): Promise<TicketTypeDto[]> {
  const url = isAdminAppPath()
    ? `/api/admin/events/${encodeURIComponent(eventId)}/ticket-types`
    : `/api/checkin/ticket-types?eventId=${encodeURIComponent(eventId)}`;
  const res = await fetch(url, { credentials: "same-origin", signal });
  const data = await parseJson<TicketTypesListResponse>(res);
  return data.items;
}

/** Define a new ticket type for an event; throws ApiError on validation/limit. */
export async function createTicketType(
  eventId: string,
  body: CreateTicketTypeBody,
): Promise<TicketTypeDto> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/ticket-types`,
    jsonPostInit(body),
  );
  return parseJson<TicketTypeDto>(res);
}

/** Update a ticket type's label/color. `key` is immutable after create. */
export async function updateTicketType(
  eventId: string,
  typeId: string,
  patch: UpdateTicketTypePatch,
): Promise<TicketTypeDto> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/ticket-types/${encodeURIComponent(typeId)}`,
    jsonPatchInit(patch),
  );
  return parseJson<TicketTypeDto>(res);
}

/** Delete a ticket type. Rejected with 409 type_in_use while an attendee still has this type. */
export async function deleteTicketType(eventId: string, typeId: string): Promise<void> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/ticket-types/${encodeURIComponent(typeId)}`,
    jsonDeleteInit(),
  );
  await parseJson<{ ok: boolean }>(res);
}

type AttendeeExportFormat = "xlsx" | "csv" | "pdf";

/** Shared by every export entry point: validates the response, then triggers the browser
 * download from the returned blob. `fallbackFilename` is only used if the server response is
 * somehow missing its Content-Disposition header. */
export async function downloadExportResponse(res: Response, fallbackFilename: string): Promise<void> {
  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      const body = (await res.json()) as ApiErrorBody;
      message = messageFromApiErrorBody(body) ?? message;
    } catch {
      /* ignore */
    }
    throw new ApiError(res.status, message);
  }

  const blob = await res.blob();
  const disposition = res.headers.get("Content-Disposition") ?? "";
  const match = /filename="([^"]+)"/.exec(disposition);
  const filename = match?.[1] ?? fallbackFilename;

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** Filtered export (header "Export" menu) — enqueue + poll + download. */
function buildAttendeesExportSearchParams(
  format: AttendeeExportFormat,
  params: {
    q?: string;
    status?: string;
    ticket_type?: string[];
    rsvp_status?: RsvpStatus[];
    mail_status?: AttendeeMailStatusFilter[];
    customFieldParams?: Record<string, string[]>;
  },
): URLSearchParams {
  const urlParams = new URLSearchParams({ format });
  if (params.q) urlParams.set("q", params.q);
  if (params.status && params.status !== "all") urlParams.set("status", params.status);
  if (params.ticket_type?.length) urlParams.set("ticket_type", params.ticket_type.join(","));
  if (params.rsvp_status?.length) urlParams.set("rsvp_status", params.rsvp_status.join(","));
  if (params.mail_status?.length) urlParams.set("mail_status", params.mail_status.join(","));
  appendCustomFieldParams(urlParams, params.customFieldParams);
  return urlParams;
}

async function sleepExportPoll(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal) await sleepWithAbort(ms, signal);
  else await new Promise<void>((resolve) => setTimeout(resolve, ms));
}

async function pollExportJobUntilReady(
  eventId: string,
  jobId: string,
  format: AttendeeExportFormat,
  signal?: AbortSignal,
): Promise<void> {
  /** Keep aligned with `DEFAULT_EXPORT_JOB_STALE_RUNNING_MS` / reclaim (running only). */
  const staleMs = 15 * 60 * 1000;
  /** Safety cap so a long live backlog cannot loop forever (≈5h at 5s). */
  const maxAttempts = 3600;
  const intervalMs = 5000;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const statusRes = await fetch(
      `/api/admin/events/${encodeURIComponent(eventId)}/export/jobs/${encodeURIComponent(jobId)}`,
      { credentials: "same-origin", signal },
    );
    const status = await parseJson<{
      status: string;
      error: string | null;
      filename: string | null;
      started_at?: string | null;
    }>(statusRes);
    if (status.status === "succeeded") {
      const downloadRes = await fetch(
        `/api/admin/events/${encodeURIComponent(eventId)}/export/jobs/${encodeURIComponent(jobId)}/download`,
        { credentials: "same-origin", signal },
      );
      await downloadExportResponse(downloadRes, status.filename ?? `attendees.${format}`);
      return;
    }
    if (status.status === "failed") {
      // 422: application failure (not transport). Avoids the global "server unavailable" banner.
      throw new ApiError(422, status.error || "Export failed.");
    }
    // Only apply the stale window once the worker has claimed the job. Pure `pending`
    // can wait in a live backlog longer than the running threshold (matches import poll
    // and server reclaim: pending fail only when heartbeat is stale).
    const startedRaw = status.started_at;
    if (startedRaw) {
      const started = Date.parse(startedRaw);
      if (Number.isFinite(started) && Date.now() - started >= staleMs) {
        throw new ApiError(408, "Export is still running. Keep the worker running and try again.");
      }
    }
    if (attempt < maxAttempts - 1) await sleepExportPoll(intervalMs, signal); // NOSONAR - polling: each check waits for the previous one and the interval
  }
  throw new ApiError(408, "Export is still running. Keep the worker running and try again.");
}

export async function exportAttendees(
  eventId: string,
  params: {
    q?: string;
    status?: string;
    ticket_type?: string[];
    rsvp_status?: RsvpStatus[];
    mail_status?: AttendeeMailStatusFilter[];
    customFieldParams?: Record<string, string[]>;
  },
  format: AttendeeExportFormat,
  signal?: AbortSignal,
): Promise<void> {
  const urlParams = buildAttendeesExportSearchParams(format, params);
  const enqueueRes = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/attendees/export?${urlParams.toString()}`,
    { credentials: "same-origin", signal },
  );
  const queued = await parseJson<{ jobId: string }>(enqueueRes);
  await pollExportJobUntilReady(eventId, queued.jobId, format, signal);
}

/** Explicit-selection export (bulk bar's "Export selected") — a POST with the ids in the JSON
 * body, not a GET with them in the query string: the default reverse-proxy access log records
 * the full request URI, and this app's own access log deliberately excludes query strings for
 * exactly this reason (Codex review, #520). */
export async function exportSelectedAttendees(
  eventId: string,
  attendeeIds: string[],
  format: AttendeeExportFormat,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch(`/api/admin/events/${encodeURIComponent(eventId)}/attendees/export-selected`, {
    ...jsonPostInit({ attendee_ids: attendeeIds, format }),
    signal,
  });
  await downloadExportResponse(res, `attendees.${format}`);
}

/** Load instance mail transport settings (superadmin). */
export async function fetchMailSettings(signal?: AbortSignal): Promise<MailSettingsResponse> {
  const res = await fetch("/api/admin/mail-settings", { credentials: "same-origin", signal });
  return parseJson<MailSettingsResponse>(res);
}

/** Save instance mail transport settings (superadmin). */
export async function saveMailSettings(body: SaveMailSettingsBody): Promise<MailSettingsResponse> {
  const res = await fetch("/api/admin/mail-settings", jsonPutInit(body));
  return parseJson<MailSettingsResponse>(res);
}

/** Send a transport-level test email (superadmin). */
export async function sendMailTransportTest(to: string): Promise<MailTransportTestSendResponse> {
  const res = await fetch("/api/admin/mail-settings/test", jsonPostInit({ to }));
  return parseJson<MailTransportTestSendResponse>(res);
}

/** Probe saved org SMTP credentials without sending mail (superadmin). */
export async function probeMailSmtpConnection(): Promise<MailSmtpProbeResponse> {
  const res = await fetch("/api/admin/mail-settings/probe", jsonPostInit({}));
  return parseJson<MailSmtpProbeResponse>(res);
}

/** Load an event's dedicated mail transport override, or its inherited (effective) org
 * values plus hasEventOverride:false when it has none. */
export async function fetchEventMailSettings(
  eventId: string,
  signal?: AbortSignal,
): Promise<EventMailSettingsResponse> {
  const res = await fetch(`/api/admin/events/${encodeURIComponent(eventId)}/mail-settings`, {
    credentials: "same-origin",
    signal,
  });
  return parseJson<EventMailSettingsResponse>(res);
}

/** Create or update an event's dedicated mail transport override. */
export async function saveEventMailSettings(
  eventId: string,
  body: SaveMailSettingsBody,
): Promise<EventMailSettingsResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/mail-settings`,
    jsonPutInit(body),
  );
  return parseJson<EventMailSettingsResponse>(res);
}

/** Remove an event's dedicated mail transport override, reverting it to inherit the org's. */
export async function clearEventMailSettings(eventId: string): Promise<EventMailSettingsResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/mail-settings`,
    jsonDeleteInit(),
  );
  return parseJson<EventMailSettingsResponse>(res);
}

/** Send a transport-level test email using whatever transport actually resolves for this
 * event (dedicated override or inherited org transport). Optional verifyBounce waits for
 * bounce ingest to mark a probe delivery (up to ~90s). */
export async function sendEventMailTransportTest(
  eventId: string,
  to: string,
  opts?: { verifyBounce?: boolean },
): Promise<MailTransportTestSendResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/mail-settings/test`,
    jsonPostInit({ to, ...(opts?.verifyBounce ? { verifyBounce: true } : {}) }),
  );
  return parseJson<MailTransportTestSendResponse>(res);
}

/** Probe saved dedicated-event SMTP credentials without sending mail (superadmin). */
export async function probeEventMailSmtpConnection(
  eventId: string,
): Promise<MailSmtpProbeResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/mail-settings/probe`,
    jsonPostInit({}),
  );
  return parseJson<MailSmtpProbeResponse>(res);
}

export async function fetchEventBounceIngestSettings(
  eventId: string,
  signal?: AbortSignal,
): Promise<EventBounceIngestSettingsResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/bounce-ingest-settings`,
    { credentials: "same-origin", signal },
  );
  return parseJson<EventBounceIngestSettingsResponse>(res);
}

export async function saveEventBounceIngestSettings(
  eventId: string,
  body: SaveEventBounceIngestSettingsBody,
): Promise<EventBounceIngestSettingsResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/bounce-ingest-settings`,
    jsonPutInit(body),
  );
  return parseJson<EventBounceIngestSettingsResponse>(res);
}

export async function testEventBounceIngestConnection(
  eventId: string,
): Promise<ConnectionTestResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/bounce-ingest-settings/test`,
    jsonPostInit({}),
  );
  return parseJson<ConnectionTestResponse>(res);
}

export async function runEventBounceIngestCheck(
  eventId: string,
): Promise<BounceIngestRunResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/bounce-ingest-settings/run`,
    jsonPostInit({}),
  );
  return parseJson<BounceIngestRunResponse>(res);
}

/** Load an event's Location tab data, or the stable empty DTO when nothing has been saved yet. */
export async function fetchEventLocation(
  eventId: string,
  signal?: AbortSignal,
): Promise<EventLocationDto> {
  const res = await fetch(`/api/admin/events/${encodeURIComponent(eventId)}/location`, {
    credentials: "same-origin",
    signal,
  });
  return parseJson<EventLocationDto>(res);
}

/** Save (partial patch) an event's Location tab data. */
export async function saveEventLocation(
  eventId: string,
  body: SaveEventLocationBody,
): Promise<EventLocationDto> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/location`,
    jsonPutInit(body),
  );
  return parseJson<EventLocationDto>(res);
}

/** Search for an address via the server's geocoding provider (Nominatim by default). Not
 * event-scoped — any event's Location tab can call it. */
export async function searchGeocoding(query: string): Promise<GeocodingSearchResponse> {
  const res = await fetch("/api/admin/geocoding/search", jsonPostInit({ query }));
  return parseJson<GeocodingSearchResponse>(res);
}

/** Resolve an address for a map pin click/drag via the server's geocoding provider. */
export async function reverseGeocoding(
  latitude: number,
  longitude: number,
): Promise<GeocodingReverseResponse> {
  const res = await fetch("/api/admin/geocoding/reverse", jsonPostInit({ latitude, longitude }));
  return parseJson<GeocodingReverseResponse>(res);
}

/** Resolve the IANA timezone for a map pin (server-side geo-tz — not available in the SPA). */
export async function fetchTimezoneForCoordinates(
  latitude: number,
  longitude: number,
  signal?: AbortSignal,
): Promise<GeocodingTimezoneResponse> {
  const res = await fetch("/api/admin/geocoding/timezone", {
    ...jsonPostInit({ latitude, longitude }),
    signal,
  });
  return parseJson<GeocodingTimezoneResponse>(res);
}

/** Deployment-level map tile config (tile server URL, attribution, max zoom) for the
 * Location tab's Leaflet map. */
export async function fetchMapTileConfig(signal?: AbortSignal): Promise<MapTileConfigDto> {
  const res = await fetch("/api/admin/maps/config", { credentials: "same-origin", signal });
  return parseJson<MapTileConfigDto>(res);
}

export async function fetchExternalServices(
  signal?: AbortSignal,
): Promise<ExternalServicesResponse> {
  const res = await fetch("/api/admin/external-services", {
    credentials: "same-origin",
    signal,
  });
  return parseJson<ExternalServicesResponse>(res);
}

export async function saveWeatherSettings(
  body: SaveWeatherSettingsBody,
): Promise<ExternalServicesResponse["weather"]> {
  const res = await fetch("/api/admin/external-services/weather", jsonPutInit(body));
  const data = await parseJson<{ weather: ExternalServicesResponse["weather"] }>(res);
  return data.weather;
}

export async function saveMapsSettings(
  body: SaveMapsSettingsBody,
): Promise<ExternalServicesResponse["maps"]> {
  const res = await fetch("/api/admin/external-services/maps", jsonPutInit(body));
  const data = await parseJson<{ maps: ExternalServicesResponse["maps"] }>(res);
  return data.maps;
}

export async function fetchRegistrationTurnstile(signal?: AbortSignal): Promise<RegistrationTurnstileDto> {
  const res = await fetch("/api/admin/registration/turnstile", { credentials: "same-origin", signal });
  return parseJson<RegistrationTurnstileDto>(res);
}

export async function saveRegistrationTurnstile(body: SaveRegistrationTurnstileBody): Promise<RegistrationTurnstileDto> {
  const res = await fetch("/api/admin/registration/turnstile", jsonPutInit(body));
  return parseJson<RegistrationTurnstileDto>(res);
}

/** Asks Cloudflare whether it knows a secret key: the typed one, or the saved one when left out. Superadmin only. Nothing is saved. */
export async function testRegistrationTurnstile(body: { secret_key?: string }): Promise<ConnectionTestResponse> {
  const res = await fetch("/api/admin/registration/turnstile/test", jsonPostInit(body));
  return parseJson<ConnectionTestResponse>(res);
}

/** The addresses to list at the identity provider for the guests' company SSO. Superadmin only. */
export async function fetchRegistrationReturnAddresses(signal?: AbortSignal): Promise<RegistrationReturnAddressesDto> {
  const res = await fetch("/api/admin/registration/sso-provider", { credentials: "same-origin", signal });
  return parseJson<RegistrationReturnAddressesDto>(res);
}

function legalDocumentsUrl(eventId: string, ref?: string): string {
  const base = `/api/admin/events/${encodeURIComponent(eventId)}/legal-documents`;
  return ref === undefined ? base : `${base}/${encodeURIComponent(ref)}`;
}

/** The legal texts of an event, without their HTML, with what registration still lacks and the limits an editor keeps to. */
export async function fetchLegalDocuments(eventId: string, signal?: AbortSignal): Promise<LegalDocumentsListResponse> {
  const res = await fetch(legalDocumentsUrl(eventId), { credentials: "same-origin", signal });
  return parseJson<LegalDocumentsListResponse>(res);
}

/** One legal text with its cleaned HTML. 404 `not_found` for a text that has not been written. */
export async function fetchLegalDocument(eventId: string, ref: string, signal?: AbortSignal): Promise<LegalDocumentWithContentDto> {
  const res = await fetch(legalDocumentsUrl(eventId, ref), { credentials: "same-origin", signal });
  return parseJson<LegalDocumentWithContentDto>(res);
}

/** Creates the text or replaces it; its publication is not touched, so a published text changes on its public page at once.
 * The answer carries the HTML as it was cleaned, which can differ from `content_html`. */
export async function saveLegalDocument(
  eventId: string,
  ref: string,
  body: SaveLegalDocumentBody,
): Promise<LegalDocumentWithContentDto> {
  const res = await fetch(legalDocumentsUrl(eventId, ref), jsonPutInit(body));
  return parseJson<LegalDocumentWithContentDto>(res);
}

/** The autosaved copy of a text, or null when there is none (404 `not_found`). Works for a text that is not saved yet. */
export async function fetchLegalDraft(eventId: string, ref: string, signal?: AbortSignal): Promise<LegalDocumentDraftDto | null> {
  const res = await fetch(`${legalDocumentsUrl(eventId, ref)}/draft`, { credentials: "same-origin", signal });
  if (res.status === 404) return null;
  return parseJson<LegalDocumentDraftDto>(res);
}

/** The write of the autosaved copy was refused because someone else wrote it meanwhile: `draft` is their copy. */
export class LegalDraftConflictError extends Error {
  constructor(public readonly draft: LegalDocumentDraftDto) {
    super("legal_draft_conflict");
    this.name = "LegalDraftConflictError";
  }
}

/**
 * Creates or replaces the autosaved copy of a text. The HTML is cleaned like a save, but may be blank. A copy that is newer than
 * `base_revision` is not replaced: that is a LegalDraftConflictError carrying it.
 */
export async function saveLegalDraft(eventId: string, ref: string, body: SaveLegalDraftBody): Promise<LegalDocumentDraftDto> {
  const res = await fetch(`${legalDocumentsUrl(eventId, ref)}/draft`, jsonPutInit(body));
  if (res.status === 409) {
    const answer = (await res.clone().json().catch(() => null)) as { error?: string; draft?: LegalDocumentDraftDto } | null;
    if (answer?.error === "legal_draft_conflict" && answer.draft) throw new LegalDraftConflictError(answer.draft);
  }
  return parseJson<LegalDocumentDraftDto>(res);
}

/**
 * The same write, sent as the page is being left: `keepalive` lets it finish after the page is gone, and nothing waits for it. The browser
 * allows about 64 KB for such a request, so a longer text is not sent and its copy keeps what the last autosave wrote.
 */
export function saveLegalDraftOnLeave(eventId: string, ref: string, body: SaveLegalDraftBody): void {
  fetch(`${legalDocumentsUrl(eventId, ref)}/draft`, { ...jsonPutInit(body), keepalive: true }).catch(() => undefined);
}

/** Removes the autosaved copy of a text. Idempotent. */
export async function deleteLegalDraft(eventId: string, ref: string): Promise<void> {
  const res = await fetch(`${legalDocumentsUrl(eventId, ref)}/draft`, jsonDeleteInit());
  await parseJson<{ ok: boolean }>(res);
}

/** Cleans pasted HTML with the server's cleaner, as a save does, and says what was removed. Stores nothing. */
export async function previewLegalHtml(eventId: string, contentHtml: string, signal?: AbortSignal): Promise<LegalHtmlPreviewDto> {
  const res = await fetch(`/api/admin/events/${encodeURIComponent(eventId)}/legal-html/preview`, { ...jsonPostInit({ content_html: contentHtml }), signal });
  return parseJson<LegalHtmlPreviewDto>(res);
}

/** Makes the saved text readable on its public page. Idempotent. */
export async function publishLegalDocument(eventId: string, ref: string): Promise<LegalDocumentDto> {
  const res = await fetch(`${legalDocumentsUrl(eventId, ref)}/publish`, jsonPostInit({}));
  return parseJson<LegalDocumentDto>(res);
}

/** Takes the text off its public page. Idempotent. 409 `legal_document_in_use` while registration is on and needs it. */
export async function unpublishLegalDocument(eventId: string, ref: string): Promise<LegalDocumentDto> {
  const res = await fetch(`${legalDocumentsUrl(eventId, ref)}/unpublish`, jsonPostInit({}));
  return parseJson<LegalDocumentDto>(res);
}

/** Deletes the text. 409 `legal_document_in_use` while registration is on and needs it. */
export async function deleteLegalDocument(eventId: string, ref: string): Promise<void> {
  const res = await fetch(legalDocumentsUrl(eventId, ref), jsonDeleteInit());
  await parseJson<{ ok: boolean }>(res);
}

function registrationsUrl(eventId: string, suffix = ""): string {
  return `/api/admin/events/${encodeURIComponent(eventId)}/registrations${suffix}`;
}

/**
 * One page of the guest requests of an event, oldest first, with how many match in all. A left-out filter selects every
 * request. 400 `validation_failed` for a search text the server cannot search for, 403 for someone who does not manage the event.
 */
export async function fetchRegistrations(
  eventId: string,
  params: RegistrationListParams,
  signal?: AbortSignal,
): Promise<RegistrationListDto> {
  const query = new URLSearchParams({ page: String(params.page), pageSize: String(params.pageSize) });
  if (params.status) query.set("status", params.status);
  if (params.olderThan) query.set("older_than", params.olderThan);
  if (params.q) query.set("q", params.q);
  const res = await fetch(`${registrationsUrl(eventId)}?${query.toString()}`, { credentials: "same-origin", signal });
  return parseJson<RegistrationListDto>(res);
}

/** How many requests an event has in each state, and the registration mode (null while registration is off). */
export async function fetchRegistrationCounts(eventId: string, signal?: AbortSignal): Promise<RegistrationCountsDto> {
  const res = await fetch(registrationsUrl(eventId, "/counts"), { credentials: "same-origin", signal });
  return parseJson<RegistrationCountsDto>(res);
}

/** One request in full: its answers, consents, companions and the history of the emails it was sent. 404 for a request of another event or one that is gone. */
export async function fetchRegistration(eventId: string, id: string, signal?: AbortSignal): Promise<RegistrationDetailDto> {
  const res = await fetch(registrationsUrl(eventId, `/${encodeURIComponent(id)}`), { credentials: "same-origin", signal });
  return parseJson<RegistrationDetailDto>(res);
}

/**
 * Accepts requests (up to 500): each becomes an attendee with a ticket. One answer per id. 409 `not_enough_seats` (with `seats`: the
 * free seats and the seats the guests need) when they do not all fit, and then nobody is accepted. 403 `event_archived` on an archived event.
 */
export async function acceptRegistrations(eventId: string, ids: string[]): Promise<AcceptRegistrationsDto> {
  const res = await fetch(registrationsUrl(eventId, "/accept"), jsonPostInit({ ids }));
  return parseJson<AcceptRegistrationsDto>(res);
}

/** Rejects requests (up to 500). The guests are emailed only with `notify`. 403 `event_archived` on an archived event. */
export async function rejectRegistrations(eventId: string, ids: string[], notify: boolean): Promise<RejectRegistrationsDto> {
  const res = await fetch(registrationsUrl(eventId, "/reject"), jsonPostInit({ ids, notify }));
  return parseJson<RejectRegistrationsDto>(res);
}

/** Sends again the last email of each request whose email failed for good (up to 500). 403 `event_archived` on an archived event. */
export async function retryRegistrationMails(eventId: string, ids: string[]): Promise<RetryRegistrationMailsDto> {
  const res = await fetch(registrationsUrl(eventId, "/retry-mail"), jsonPostInit({ ids }));
  return parseJson<RetryRegistrationMailsDto>(res);
}

/** Deletes requests (up to 500) in any state. An accepted one erases its attendee too. An archived event can be cleared. Irreversible. */
export async function deleteRegistrations(eventId: string, ids: string[]): Promise<DeleteRegistrationsDto> {
  const res = await fetch(registrationsUrl(eventId, "/delete"), jsonPostInit({ ids }));
  return parseJson<DeleteRegistrationsDto>(res);
}

/**
 * Deletes everything a filter of the list selects, when it is still exactly what the list showed: 409 `registration_count_changed` or
 * `registration_selection_changed` (nothing is deleted) when it is not, 422 `too_many_registrations` or `too_many_accepted` above the caps.
 * The filter is the list's own (at least one of state, age and search), with its `total` and its `selection_digest`. Irreversible.
 */
export async function deleteRegistrationsByFilter(eventId: string, body: DeleteRegistrationsByFilterBody): Promise<DeleteRegistrationsDto> {
  // A part of the filter that is not set is left out of the JSON, as `undefined` always is.
  const res = await fetch(
    registrationsUrl(eventId, "/delete-by-filter"),
    jsonPostInit({ status: body.status, older_than: body.olderThan, q: body.q, expected: body.expected, selection_digest: body.selectionDigest }),
  );
  return parseJson<DeleteRegistrationsDto>(res);
}

function eventRegistrationUrl(eventId: string, part: "settings" | "password"): string {
  return `/api/admin/events/${encodeURIComponent(eventId)}/registration/${part}`;
}

/** How guests may register for an event, with whether it is ready for registration to be on. 403 for someone who does not manage the event. */
export async function fetchRegistrationSettings(eventId: string, signal?: AbortSignal): Promise<RegistrationSettingsDto> {
  const res = await fetch(eventRegistrationUrl(eventId, "settings"), { credentials: "same-origin", signal });
  return parseJson<RegistrationSettingsDto>(res);
}

/**
 * Saves the settings that `patch` holds and no others, and answers like the read. 409 `registration_not_ready` (with the `blockers`) when
 * the change turns registration on, or changes the way in or the consents of an event that has it on, and the event is not ready;
 * 422 `consent_not_published` for a consent the event has not published; 403 `event_archived` on an archived event.
 */
export async function saveRegistrationSettings(eventId: string, patch: SaveRegistrationSettingsBody): Promise<RegistrationSettingsDto> {
  const res = await fetch(eventRegistrationUrl(eventId, "settings"), jsonPutInit(patch));
  return parseJson<RegistrationSettingsDto>(res);
}

/** Sets the password of the event, or changes it. It goes in the body of the request only, and is never read back. 400 `registration_password_length`. */
export async function setRegistrationPassword(eventId: string, password: string): Promise<void> {
  await parseNoContent(await fetch(eventRegistrationUrl(eventId, "password"), jsonPutInit({ password })));
}

/** Removes the password: guests cannot open the form until a new one is set. */
export async function clearRegistrationPassword(eventId: string): Promise<void> {
  await parseNoContent(await fetch(eventRegistrationUrl(eventId, "password"), jsonDeleteInit()));
}

function customDomainUrl(eventId: string, check = false): string {
  return `/api/admin/events/${encodeURIComponent(eventId)}/registration/custom-domain${check ? "/check" : ""}`;
}

/**
 * Sets the event's own address for guests, or removes it (`null`). Superadmin only. 422 `custom_domain_invalid` for a value that is no
 * address a guest can use, 409 `custom_domain_taken` when another event has it. A change of the address takes back what was found.
 */
export async function saveCustomDomain(eventId: string, customDomain: string | null): Promise<CustomDomainDto> {
  const res = await fetch(customDomainUrl(eventId), jsonPutInit({ custom_domain: customDomain }));
  return parseJson<CustomDomainDto>(res);
}

/**
 * Asks the event's own address for its proof now and answers what was found (the first success turns the address on for the guests'
 * links). Superadmin only; 409 `custom_domain_not_set`; 429 `domain_check_rate_limited` after five a minute.
 */
export async function checkCustomDomain(eventId: string): Promise<CustomDomainDto> {
  const res = await fetch(customDomainUrl(eventId, true), jsonPostInit({}));
  return parseJson<CustomDomainDto>(res);
}

/** Probe weather provider from a draft (no persist). */
export async function testWeatherConnection(
  body: WeatherConnectionTestBody,
): Promise<ExternalServicesConnectionTestResponse> {
  const res = await fetch("/api/admin/external-services/weather/test", jsonPostInit(body));
  return parseJson<ExternalServicesConnectionTestResponse>(res);
}

/** Probe Nominatim from a draft geocoding base URL (no persist). */
export async function testMapsConnection(
  body: MapsConnectionTestBody,
): Promise<ExternalServicesConnectionTestResponse> {
  const res = await fetch("/api/admin/external-services/maps/test", jsonPostInit(body));
  return parseJson<ExternalServicesConnectionTestResponse>(res);
}

export async function fetchNotificationSettings(
  signal?: AbortSignal,
): Promise<NotificationSettingsResponse> {
  const res = await fetch("/api/admin/notification-settings", {
    credentials: "same-origin",
    signal,
  });
  return parseJson<NotificationSettingsResponse>(res);
}

export async function saveNotificationSettings(
  body: SaveNotificationSettingsBody,
): Promise<NotificationSettingsResponse> {
  const res = await fetch("/api/admin/notification-settings", jsonPutInit(body));
  return parseJson<NotificationSettingsResponse>(res);
}

/** Fires webhook/email/in-app against the already-saved settings (server rejects while there are
 * unsaved changes it can't see - the panel disables the button client-side too). `testEmail`
 * overrides only the email leg's target address; omit it to test against the requesting
 * superadmin's own account instead. */
export async function testNotificationSettings(
  testEmail?: string,
): Promise<NotificationSettingsTestResponse> {
  const res = await fetch(
    "/api/admin/notification-settings/test",
    jsonPostInit(testEmail ? { testEmail } : {}),
  );
  return parseJson<NotificationSettingsTestResponse>(res);
}

/** Probe an event's PassCreator API key + Template ID from a draft body (no persist). Empty/
 * omitted apiKey falls back to the event's already-saved key. */
export async function testWalletConnection(
  eventId: string,
  body: { apiKey?: string; templateId: string },
): Promise<WalletConnectionTestResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/wallet/test`,
    jsonPostInit(body),
  );
  return parseJson<WalletConnectionTestResponse>(res);
}

export async function fetchSessions(
  role?: string,
  signal?: AbortSignal,
): Promise<SessionsResponse> {
  const q = role && role !== "all" ? `?role=${encodeURIComponent(role)}` : "";
  const res = await fetch(`/api/admin/sessions${q}`, { credentials: "same-origin", signal });
  return parseJson<SessionsResponse>(res);
}

export async function revokeSessionById(sessionId: string): Promise<void> {
  const res = await fetch(`/api/admin/sessions/${sessionId}/revoke`, jsonPostInit({}));
  await parseJson<unknown>(res);
}

export async function updateSessionDeviceLabel(
  sessionId: string,
  deviceLabel: string | null,
): Promise<{ deviceLabel: string | null }> {
  const res = await fetch(
    `/api/admin/sessions/${sessionId}/device-label`,
    jsonPostInit({ deviceLabel }),
  );
  return parseJson(res);
}

export async function revokeAllOperatorSessions(
  eventId: string,
): Promise<{ revokedCount: number }> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/revoke-all-operator-sessions`,
    jsonPostInit({}),
  );
  return parseJson<{ revokedCount: number }>(res);
}

export async function fetchSecuritySettings(signal?: AbortSignal): Promise<SystemSettingsDto> {
  const res = await fetch("/api/admin/system-settings", { credentials: "same-origin", signal });
  return parseJson<SystemSettingsDto>(res);
}

export async function patchSecuritySettings(
  body: PatchSystemSettingsBody,
): Promise<SystemSettingsDto> {
  const res = await fetch("/api/admin/system-settings", jsonPatchInit(body));
  return parseJson<SystemSettingsDto>(res);
}

function usersListQuery(
  params: {
    q?: string;
    page?: number;
    pageSize?: number;
    organizationId?: string;
    role?: string;
    status?: string;
  } = {},
): string {
  const q = new URLSearchParams();
  if (params.q) q.set("q", params.q);
  if (params.page != null) q.set("page", String(params.page));
  if (params.pageSize != null) q.set("pageSize", String(params.pageSize));
  if (params.organizationId) q.set("organizationId", params.organizationId);
  if (params.role && params.role !== "all") q.set("role", params.role);
  if (params.status && params.status !== "all") q.set("status", params.status);
  const qs = q.toString();
  const queryPart = qs ? `?${qs}` : "";
  return `/api/admin/users${queryPart}`;
}

export async function fetchAdminOrganizations(signal?: AbortSignal): Promise<
  Array<{ id: string; name: string }>
> {
  const res = await fetch("/api/admin/organizations", { credentials: "same-origin", signal });
  const data = await parseJson<{ organizations: Array<{ id: string; name: string }> }>(res);
  return data.organizations;
}

export async function fetchAdminUsers(
  params: {
    q?: string;
    page?: number;
    pageSize?: number;
    organizationId?: string;
    role?: string;
    status?: string;
  } = {},
  signal?: AbortSignal,
): Promise<UserListResponse> {
  const res = await fetch(usersListQuery(params), { credentials: "same-origin", signal });
  return parseJson<UserListResponse>(res);
}

/** Instance-wide counts for the Users & roles KPI tiles — separate from the paginated list,
 * which is capped at 50 rows/page and would undercount past that many users. */
export async function fetchUserStats(signal?: AbortSignal): Promise<UserStatsDto> {
  const res = await fetch("/api/admin/users/stats", { credentials: "same-origin", signal });
  return parseJson<UserStatsDto>(res);
}

export async function createAdminUser(body: CreateAdminUserBody): Promise<{ user: UserListItemDto }> {
  const res = await fetch("/api/admin/users", jsonPostInit(body));
  return parseJson<{ user: UserListItemDto }>(res);
}

export async function patchAdminUser(
  id: string,
  body: PatchAdminUserBody,
): Promise<{ user: UserListItemDto }> {
  const res = await fetch(`/api/admin/users/${encodeURIComponent(id)}`, jsonPatchInit(body));
  return parseJson<{ user: UserListItemDto }>(res);
}

export async function deleteAdminUser(id: string): Promise<void> {
  const res = await fetch(`/api/admin/users/${encodeURIComponent(id)}`, jsonDeleteInit());
  await parseJson(res);
}

export async function grantUserRole(
  id: string,
  body: GrantUserRoleBody,
): Promise<{ assignment: { id: string; role: string; scope_type: string; scope_id: string | null } }> {
  const res = await fetch(`/api/admin/users/${encodeURIComponent(id)}/roles`, jsonPostInit(body));
  return parseJson(res);
}

export async function revokeUserRole(id: string, assignmentId: string): Promise<void> {
  const res = await fetch(
    `/api/admin/users/${encodeURIComponent(id)}/roles/${encodeURIComponent(assignmentId)}`,
    jsonDeleteInit(),
  );
  if (!res.ok) {
    let message = res.statusText || `HTTP ${res.status}`;
    try {
      const body = (await res.json()) as ApiErrorBody;
      message = messageFromApiErrorBody(body) ?? message;
    } catch {
      /* ignore */
    }
    throw new ApiError(res.status, message);
  }
}

export async function resetUserMfa(id: string, proof?: StepUpProofBody): Promise<{ ok: boolean }> {
  const res = await fetch(
    `/api/admin/users/${encodeURIComponent(id)}/reset-2fa`,
    jsonPostInit(proof ?? {}),
  );
  return parseJson<{ ok: boolean }>(res);
}

export async function unlinkUserExternalIdentity(
  id: string,
  body: UnlinkUserExternalIdentityBody,
): Promise<{ ok: boolean }> {
  const res = await fetch(
    `/api/admin/users/${encodeURIComponent(id)}/external-identity`,
    jsonDeleteInit(body),
  );
  return parseJson<{ ok: boolean }>(res);
}

export async function resetUserPassword(
  id: string,
  body: ResetUserPasswordBody,
): Promise<{ ok: boolean }> {
  const res = await fetch(
    `/api/admin/users/${encodeURIComponent(id)}/reset-password`,
    jsonPostInit(body),
  );
  return parseJson<{ ok: boolean }>(res);
}

export async function revokeUserSessions(
  id: string,
  proof?: StepUpProofBody,
): Promise<{ ok: boolean; sessionsRevoked: number }> {
  const res = await fetch(
    `/api/admin/users/${encodeURIComponent(id)}/revoke-sessions`,
    jsonPostInit(proof ?? {}),
  );
  return parseJson<{ ok: boolean; sessionsRevoked: number }>(res);
}

export async function fetchRoleAssignments(
  params: { q?: string; eventId?: string; page?: number; pageSize?: number } = {},
  signal?: AbortSignal,
): Promise<RoleAssignmentsListResponse> {
  const search = new URLSearchParams();
  if (params.q) search.set("q", params.q);
  if (params.eventId) search.set("eventId", params.eventId);
  if (params.page != null) search.set("page", String(params.page));
  if (params.pageSize != null) search.set("pageSize", String(params.pageSize));
  const qs = search.toString();
  const queryPart = qs ? `?${qs}` : "";
  const res = await fetch(`/api/admin/role-assignments${queryPart}`, {
    credentials: "same-origin",
    signal,
  });
  return parseJson<RoleAssignmentsListResponse>(res);
}

/** Load system readiness checks for first-run wizard step 1 (superadmin). */
export async function fetchSetupChecks(signal?: AbortSignal): Promise<SetupChecksResponse> {
  const res = await fetch("/api/admin/setup/checks", { credentials: "same-origin", signal });
  return parseJson<SetupChecksResponse>(res);
}

/** Settings → Health check passive report (superadmin). */
export async function fetchAdminHealth(signal?: AbortSignal): Promise<HealthReportDto> {
  const res = await fetch("/api/admin/health", { credentials: "same-origin", signal });
  return parseJson<HealthReportDto>(res);
}

/** Settings → Health check with on-demand live probes (Nominatim / OIDC). */
export async function runAdminHealthLive(): Promise<HealthReportDto> {
  const res = await fetch("/api/admin/health/live", jsonPostInit({}));
  return parseJson<HealthReportDto>(res);
}

/** Load instance organisation name and logo URL — setup wizard branding step and Settings → General. */
export async function fetchOrgBranding(signal?: AbortSignal): Promise<SetupOrgBrandingDto> {
  const res = await fetch("/api/admin/setup/org-branding", { credentials: "same-origin", signal });
  return parseJson<SetupOrgBrandingDto>(res);
}

/** Save organisation name and HTTPS logo URL — setup wizard branding step and Settings → General. */
export async function patchOrgBranding(
  body: PatchSetupOrgBrandingBody,
): Promise<SetupOrgBrandingDto> {
  const res = await fetch("/api/admin/setup/org-branding", jsonPatchInit(body));
  return parseJson<SetupOrgBrandingDto>(res);
}

/** Load the support-contact identity fields — Settings → General. */
export async function fetchSupportContact(signal?: AbortSignal): Promise<SetupSupportContactDto> {
  const res = await fetch("/api/admin/setup/support-contact", { credentials: "same-origin", signal });
  return parseJson<SetupSupportContactDto>(res);
}

/** Save the support-contact identity fields — Settings → General. */
export async function patchSupportContact(
  body: PatchSetupSupportContactBody,
): Promise<SetupSupportContactDto> {
  const res = await fetch("/api/admin/setup/support-contact", jsonPatchInit(body));
  return parseJson<SetupSupportContactDto>(res);
}

/** Mark first-run onboarding wizard complete (superadmin, POST setup/complete). */
export async function completeSetup(): Promise<{ setup_complete: boolean }> {
  const res = await fetch("/api/admin/setup/complete", jsonPostInit({}));
  return parseJson<{ setup_complete: boolean }>(res);
}

type AuditLogFilterParams = {
  actionType?: string;
  eventId?: string;
  search?: string;
  start?: string;
  end?: string;
};

function auditLogQuery(params: AuditLogFilterParams): URLSearchParams {
  const q = new URLSearchParams();
  if (params.actionType) q.set("action_type", params.actionType);
  if (params.eventId) q.set("event_id", params.eventId);
  if (params.search) q.set("search", params.search);
  if (params.start) q.set("start", params.start);
  if (params.end) q.set("end", params.end);
  return q;
}

/** Load paginated instance admin audit log (superadmin). Pass ISO instants for date bounds (local-day from UI). */
export async function fetchAuditLog(
  params: AuditLogFilterParams & { page?: number; pageSize?: number },
  signal?: AbortSignal,
): Promise<AuditLogResponse> {
  const q = auditLogQuery(params);
  if (params.page != null) q.set("page", String(params.page));
  if (params.pageSize != null) q.set("pageSize", String(params.pageSize));
  const qs = q.toString();
  const queryPart = qs ? `?${qs}` : "";
  const res = await fetch(`/api/admin/audit-log${queryPart}`, {
    credentials: "same-origin",
    signal,
  });
  return parseJson<AuditLogResponse>(res);
}

/** Export the (filtered) instance admin audit log as CSV — same filters as fetchAuditLog, but
 * every matching row, not just the current page. A GET request, so it needs its own
 * X-Client-Timezone header (the shared jsonPostInit-style helpers only cover mutation verbs) -
 * this endpoint self-audits a write and that row should show the operator's local time too. */
export async function exportAuditLog(params: AuditLogFilterParams, signal?: AbortSignal): Promise<void> {
  const q = auditLogQuery(params);
  q.set("format", "csv");
  const res = await fetch(`/api/admin/audit-log/export?${q.toString()}`, {
    credentials: "same-origin",
    headers: { "X-Client-Timezone": Intl.DateTimeFormat().resolvedOptions().timeZone },
    signal,
  });
  await downloadExportResponse(res, "audit-log.csv");
}

export type SecurityAuditLogFilterParams = {
  eventType?: string;
  /** Exact user id - preferred over `search` whenever the caller already knows it (e.g. the Edit
   * user modal's Recent logins), since `search` matches email/display name by substring and can
   * cross-match a second account. */
  userId?: string;
  search?: string;
  start?: string;
  end?: string;
};

function securityAuditLogQuery(params: SecurityAuditLogFilterParams): URLSearchParams {
  const q = new URLSearchParams();
  if (params.eventType) q.set("event_type", params.eventType);
  if (params.userId) q.set("user_id", params.userId);
  if (params.search) q.set("search", params.search);
  if (params.start) q.set("start", params.start);
  if (params.end) q.set("end", params.end);
  return q;
}

/** Load paginated durable auth/security event trail (superadmin, issue #473). Deliberately
 * narrower than fetchAuditLog: no organization scoping (the underlying table has none). Same
 * event-type/search/date-range filter shape as fetchAuditLog so the admin UI can present both as
 * one toggled view (see AuditLogPanel.tsx). */
export async function fetchSecurityAuditLog(
  params: SecurityAuditLogFilterParams & { page?: number; pageSize?: number },
  signal?: AbortSignal,
): Promise<SecurityAuditLogResponse> {
  const q = securityAuditLogQuery(params);
  if (params.page != null) q.set("page", String(params.page));
  if (params.pageSize != null) q.set("pageSize", String(params.pageSize));
  const qs = q.toString();
  const queryPart = qs ? `?${qs}` : "";
  const res = await fetch(`/api/admin/security-audit-log${queryPart}`, {
    credentials: "same-origin",
    signal,
  });
  return parseJson<SecurityAuditLogResponse>(res);
}

/** Export the (filtered) security audit log as CSV — same filters as fetchSecurityAuditLog, but
 * every matching row, not just the current page. Mirrors exportAuditLog, including the
 * X-Client-Timezone header (this endpoint self-audits a write into the admin audit log, and that
 * row should show the operator's local time too). */
export async function exportSecurityAuditLog(
  params: SecurityAuditLogFilterParams,
  signal?: AbortSignal,
): Promise<void> {
  const q = securityAuditLogQuery(params);
  q.set("format", "csv");
  const res = await fetch(`/api/admin/security-audit-log/export?${q.toString()}`, {
    credentials: "same-origin",
    headers: { "X-Client-Timezone": Intl.DateTimeFormat().resolvedOptions().timeZone },
    signal,
  });
  await downloadExportResponse(res, "security-audit-log.csv");
}

export type SystemLogFilterParams = {
  since?: number;
  level?: string;
  source?: string;
  search?: string;
};

/** Live-tail query against the in-memory system-log buffer (superadmin). Pass the previous
 * response's `cursor` back as `since` to fetch only newer entries. */
export async function fetchSystemLogs(
  params: SystemLogFilterParams,
  signal?: AbortSignal,
): Promise<SystemLogResponse> {
  const q = new URLSearchParams();
  if (params.since != null) q.set("since", String(params.since));
  if (params.level) q.set("level", params.level);
  if (params.source) q.set("source", params.source);
  if (params.search) q.set("search", params.search);
  const qs = q.toString();
  const queryPart = qs ? `?${qs}` : "";
  const res = await fetch(`/api/admin/system-logs${queryPart}`, {
    credentials: "same-origin",
    signal,
  });
  return parseJson<SystemLogResponse>(res);
}

export async function fetchAccount(signal?: AbortSignal): Promise<AccountDto> {
  const res = await fetch("/api/account", { credentials: "same-origin", signal });
  return parseJson<AccountDto>(res);
}

export async function patchAccountProfile(body: PatchAccountProfileBody): Promise<{
  display_name: string | null;
  preferred_locale: string | null;
  preferred_time_format: "12h" | "24h" | null;
  phone_country_code: string | null;
  phone_number: string | null;
}> {
  const res = await fetch("/api/account/profile", jsonPatchInit(body));
  return parseJson<{
    display_name: string | null;
    preferred_locale: string | null;
    preferred_time_format: "12h" | "24h" | null;
    phone_country_code: string | null;
    phone_number: string | null;
  }>(res);
}

export async function patchAccountPassword(body: PatchAccountPasswordBody): Promise<PatchAccountPasswordResponse> {
  const res = await fetch("/api/account/password", jsonPatchInit(body));
  return parseJson<PatchAccountPasswordResponse>(res);
}

export async function unlinkAccountExternalIdentity(
  body: DeleteAccountExternalIdentityBody,
): Promise<{ ok: boolean }> {
  const res = await fetch("/api/account/external-identity", jsonDeleteInit(body));
  return parseJson<{ ok: boolean }>(res);
}

export async function fetchAccountSessions(signal?: AbortSignal): Promise<SessionsResponse> {
  const res = await fetch("/api/account/sessions", { credentials: "same-origin", signal });
  return parseJson<SessionsResponse>(res);
}

export async function deleteAccountSession(sessionId: string): Promise<void> {
  const res = await fetch(`/api/account/sessions/${encodeURIComponent(sessionId)}`, jsonDeleteInit());
  await parseJson<unknown>(res);
}

export async function fetchAccountNotificationPreferences(
  signal?: AbortSignal,
): Promise<PersonalNotificationPreferencesResponse> {
  const res = await fetch("/api/account/notifications/preferences", { credentials: "same-origin", signal });
  return parseJson<PersonalNotificationPreferencesResponse>(res);
}

export async function patchAccountNotificationPreference(
  body: PatchNotificationPreferenceBody,
): Promise<PersonalNotificationPreferencesResponse> {
  const res = await fetch("/api/account/notifications/preferences", jsonPatchInit(body));
  return parseJson<PersonalNotificationPreferencesResponse>(res);
}

export async function fetchAccountNotifications(signal?: AbortSignal): Promise<NotificationsListResponse> {
  const res = await fetch("/api/account/notifications", { credentials: "same-origin", signal });
  return parseJson<NotificationsListResponse>(res);
}

export async function fetchAccountNotificationsUnreadCount(
  signal?: AbortSignal,
): Promise<{ unread_count: number }> {
  const res = await fetch("/api/account/notifications/unread-count", { credentials: "same-origin", signal });
  return parseJson<{ unread_count: number }>(res);
}

export async function markAccountNotificationRead(id: string): Promise<{ unread_count: number }> {
  const res = await fetch(
    `/api/account/notifications/${encodeURIComponent(id)}/read`,
    jsonPatchInit({}),
  );
  return parseJson<{ unread_count: number }>(res);
}

export async function markAllAccountNotificationsRead(): Promise<{
  updated_count: number;
  unread_count: number;
}> {
  const res = await fetch("/api/account/notifications/mark-all-read", jsonPostInit({}));
  return parseJson<{ updated_count: number; unread_count: number }>(res);
}

export async function clearAllAccountNotifications(): Promise<{
  cleared_count: number;
  unread_count: number;
}> {
  const res = await fetch("/api/account/notifications/clear-all", jsonPostInit({}));
  return parseJson<{ cleared_count: number; unread_count: number }>(res);
}

export async function forgetAllTrustedDevices(): Promise<{ devices_revoked: number }> {
  const res = await fetch("/api/account/mfa/trusted-devices", jsonDeleteInit());
  return parseJson<{ devices_revoked: number }>(res);
}

export async function enrollMfaTotp(): Promise<MfaEnrollResponse> {
  const res = await fetch("/api/account/mfa/totp/enroll", jsonPostInit({}));
  return parseJson<MfaEnrollResponse>(res);
}

export async function cancelMfaEnroll(): Promise<void> {
  const res = await fetch("/api/account/mfa/totp/enroll", jsonDeleteInit());
  await parseJson<unknown>(res);
}

export async function confirmMfaTotp(body: ConfirmMfaTotpBody): Promise<{ ok: true }> {
  const res = await fetch("/api/account/mfa/totp/confirm", jsonPostInit(body));
  return parseJson<{ ok: true }>(res);
}

export async function resetMfa(body: ResetMfaBody): Promise<ResetMfaResponse> {
  const res = await fetch("/api/account/mfa/reset", jsonPostInit(body));
  return parseJson<ResetMfaResponse>(res);
}

export async function beginWebauthnRegistration(body: WebauthnRegisterBeginBody): Promise<WebauthnRegisterBeginResponse> {
  const res = await fetch("/api/account/mfa/webauthn/register/begin", jsonPostInit(body));
  return parseJson<WebauthnRegisterBeginResponse>(res);
}

export async function finishWebauthnRegistration(body: WebauthnRegisterFinishBody): Promise<WebauthnRegisterFinishResponse> {
  const res = await fetch("/api/account/mfa/webauthn/register/finish", jsonPostInit(body));
  return parseJson<WebauthnRegisterFinishResponse>(res);
}

export async function fetchWebauthnCredentials(signal?: AbortSignal): Promise<WebauthnCredentialsResponse> {
  const res = await fetch("/api/account/mfa/webauthn", { credentials: "same-origin", signal });
  return parseJson<WebauthnCredentialsResponse>(res);
}

/** Starts a WebAuthn step-up ceremony against the caller's own registered credentials - the
 * `options` are passed to `startAuthentication()`, and the resulting assertion becomes the
 * `webauthn` field of the `proof` passed to whichever step-up-gated call below is being made. */
export async function beginWebauthnAssertion(): Promise<WebauthnAssertBeginResponse> {
  const res = await fetch("/api/account/mfa/webauthn/assert/begin", jsonPostInit({}));
  return parseJson<WebauthnAssertBeginResponse>(res);
}

export async function deleteWebauthnCredential(credentialId: string, proof?: StepUpProofBody): Promise<{ ok: true }> {
  const res = await fetch(`/api/account/mfa/webauthn/${encodeURIComponent(credentialId)}`, jsonDeleteInit(proof));
  return parseJson<{ ok: true }>(res);
}

/** Removes only the TOTP row(s) - WebAuthn credentials and backup codes are untouched. */
export async function deleteAccountTotp(proof?: StepUpProofBody): Promise<{ ok: true }> {
  const res = await fetch("/api/account/mfa/totp", jsonDeleteInit(proof));
  return parseJson<{ ok: true }>(res);
}

export async function fetchBackupCodesStatus(signal?: AbortSignal): Promise<BackupCodesStatusResponse> {
  const res = await fetch("/api/account/mfa/backup-codes", { credentials: "same-origin", signal });
  return parseJson<BackupCodesStatusResponse>(res);
}

/** Invalidates the current backup-code batch and mints a fresh set, returned once as plaintext. */
export async function regenerateBackupCodes(proof?: StepUpProofBody): Promise<RegenerateBackupCodesResponse> {
  const res = await fetch("/api/account/mfa/backup-codes/regenerate", jsonPostInit(proof ?? {}));
  return parseJson<RegenerateBackupCodesResponse>(res);
}

/** Load aggregated admission report for an event. */
export async function fetchEventOverview(
  eventId: string,
  signal?: AbortSignal,
): Promise<EventOverviewDto> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/overview`,
    { credentials: "same-origin", signal },
  );
  return parseJson<EventOverviewDto>(res);
}

export async function patchEventNote(eventId: string, note: string | null): Promise<void> {
  const res = await fetch(`/api/admin/events/${encodeURIComponent(eventId)}/note`, {
    method: "PATCH",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ note }),
  });
  await parseJson(res);
}

export async function createEventContact(
  eventId: string,
  data: { name: string; role?: string | null; phone?: string | null; email?: string | null; note?: string | null },
): Promise<EventContactDto> {
  const res = await fetch(`/api/admin/events/${encodeURIComponent(eventId)}/contacts`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  return parseJson<EventContactDto>(res);
}

export async function updateEventContact(
  eventId: string,
  contactId: string,
  data: { name?: string; role?: string | null; phone?: string | null; email?: string | null; note?: string | null },
): Promise<EventContactDto> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/contacts/${encodeURIComponent(contactId)}`,
    {
      method: "PUT",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    },
  );
  return parseJson<EventContactDto>(res);
}

export async function deleteEventContact(eventId: string, contactId: string): Promise<void> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/contacts/${encodeURIComponent(contactId)}`,
    { method: "DELETE", credentials: "same-origin" },
  );
  await parseJson(res);
}

export async function createEventResource(
  eventId: string,
  data: { title: string; type?: "link" | "file"; url: string; description?: string | null },
): Promise<EventResourceDto> {
  const res = await fetch(`/api/admin/events/${encodeURIComponent(eventId)}/resources`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  return parseJson<EventResourceDto>(res);
}

export async function updateEventResource(
  eventId: string,
  resourceId: string,
  data: { title?: string; type?: "link" | "file"; url?: string; description?: string | null },
): Promise<EventResourceDto> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/resources/${encodeURIComponent(resourceId)}`,
    {
      method: "PUT",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    },
  );
  return parseJson<EventResourceDto>(res);
}

export async function deleteEventResource(eventId: string, resourceId: string): Promise<void> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/resources/${encodeURIComponent(resourceId)}`,
    { method: "DELETE", credentials: "same-origin" },
  );
  await parseJson(res);
}

export async function fetchEventReports(
  eventId: string,
  signal?: AbortSignal,
): Promise<EventReportsResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/reports`,
    { credentials: "same-origin", signal },
  );
  return parseJson<EventReportsResponse>(res);
}

/** Fetch a CSV/PDF export URL, then hand the response to downloadExportResponse (the same
 * validate-then-save helper delivery-log/attendees/audit-log exports already use) - shared by
 * exportEventReportsCsv and exportEventWalletReportsCsv, which otherwise only differ in the
 * request URL and fallback filename (SonarCloud flagged the near-identical bodies as new-code
 * duplication on PR #1126; an earlier fix for that re-duplicated downloadExportResponse's own
 * body instead of reusing it). */
async function downloadExportBlob(url: string, fallbackFilename: string, signal?: AbortSignal): Promise<void> {
  const res = await fetch(url, { credentials: "same-origin", signal });
  await downloadExportResponse(res, fallbackFilename);
}

/** Download admission log CSV export and trigger browser save. */
export async function exportEventReportsCsv(eventId: string, signal?: AbortSignal): Promise<void> {
  return downloadExportBlob(
    `/api/admin/events/${encodeURIComponent(eventId)}/reports/export?format=csv`,
    "admissions.csv",
    signal,
  );
}

/** Same-origin URL for printable HTML report (open in new tab for Save as PDF). */
export function eventReportsPrintUrl(eventId: string): string {
  return `/api/admin/events/${encodeURIComponent(eventId)}/reports/export?format=pdf`;
}

export async function fetchEventWalletReports(
  eventId: string,
  signal?: AbortSignal,
): Promise<EventWalletReportsResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/reports/wallets`,
    { credentials: "same-origin", signal },
  );
  return parseJson<EventWalletReportsResponse>(res);
}

/** Download the wallets CSV export (one row per attendee) and trigger browser save - same
 * fetch-blob-then-anchor-click pattern as exportEventReportsCsv above, `report=wallets` is the
 * only difference in the request itself. */
export async function exportEventWalletReportsCsv(eventId: string, signal?: AbortSignal): Promise<void> {
  return downloadExportBlob(
    `/api/admin/events/${encodeURIComponent(eventId)}/reports/export?format=csv&report=wallets`,
    "wallets.csv",
    signal,
  );
}

/** Same-origin URL for the wallets printable HTML report (open in new tab for Save as PDF). */
export function eventWalletReportsPrintUrl(eventId: string): string {
  return `/api/admin/events/${encodeURIComponent(eventId)}/reports/export?format=pdf&report=wallets`;
}

export async function fetchEventCustomFieldReports(
  eventId: string,
  signal?: AbortSignal,
): Promise<EventCustomFieldReportsResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/reports/custom-fields`,
    { credentials: "same-origin", signal },
  );
  return parseJson<EventCustomFieldReportsResponse>(res);
}

export async function fetchEventMailReports(
  eventId: string,
  signal?: AbortSignal,
): Promise<EventMailReportsResponse> {
  const res = await fetch(
    `/api/admin/events/${encodeURIComponent(eventId)}/reports/mail`,
    { credentials: "same-origin", signal },
  );
  return parseJson<EventMailReportsResponse>(res);
}

/** Download the Mail tab's CSV export (one row per attendee) and trigger browser save - same
 * fetch-blob-then-anchor-click pattern as exportEventWalletReportsCsv above, `report=mail` is the
 * only difference in the request itself. */
export async function exportEventMailReportsCsv(eventId: string, signal?: AbortSignal): Promise<void> {
  return downloadExportBlob(
    `/api/admin/events/${encodeURIComponent(eventId)}/reports/export?format=csv&report=mail`,
    "mail.csv",
    signal,
  );
}

/** Same-origin URL for the Mail tab's printable HTML report (open in new tab for Save as PDF). */
export function eventMailReportsPrintUrl(eventId: string): string {
  return `/api/admin/events/${encodeURIComponent(eventId)}/reports/export?format=pdf&report=mail`;
}

/** Download the Custom fields tab's CSV export (one row per attendee) and trigger browser save -
 * same fetch-blob-then-anchor-click pattern as exportEventWalletReportsCsv above, `report=
 * customfields` is the only difference in the request itself. */
export async function exportEventCustomFieldReportsCsv(eventId: string, signal?: AbortSignal): Promise<void> {
  return downloadExportBlob(
    `/api/admin/events/${encodeURIComponent(eventId)}/reports/export?format=csv&report=customfields`,
    "custom-fields.csv",
    signal,
  );
}

/** Same-origin URL for the Custom fields tab's printable HTML report (open in new tab for Save as
 * PDF). */
export function eventCustomFieldReportsPrintUrl(eventId: string): string {
  return `/api/admin/events/${encodeURIComponent(eventId)}/reports/export?format=pdf&report=customfields`;
}

// --- Identity providers & Cloudflare Access (SPA Settings → Identity, #266) ---

/** List configured OIDC identity providers (superadmin). */
export async function fetchIdentityProviders(
  signal?: AbortSignal,
): Promise<IdentityProvidersListResponse> {
  const res = await fetch("/api/admin/identity/providers", { credentials: "same-origin", signal });
  return parseJson<IdentityProvidersListResponse>(res);
}

/** Load Cloudflare Access config + env locks for the Identity overview summary card. */
export async function fetchCfAccessSummary(
  signal?: AbortSignal,
): Promise<CfAccessSummaryDto> {
  const res = await fetch("/api/admin/identity/cf-access", { credentials: "same-origin", signal });
  return parseJson<CfAccessSummaryDto>(res);
}

/** Toggle an OIDC provider's enabled flag (superadmin). Returns the new enabled state. */
export async function toggleIdentityProvider(providerId: string): Promise<ToggleProviderResponse> {
  const res = await fetch(
    `/api/admin/identity/providers/${encodeURIComponent(providerId)}/toggle`,
    jsonPostInit({}),
  );
  return parseJson<ToggleProviderResponse>(res);
}

/** Load one OIDC provider with mappings for the SPA editor (superadmin). */
export async function fetchIdentityProvider(
  providerId: string,
  signal?: AbortSignal,
): Promise<ProviderDetailDto> {
  const res = await fetch(`/api/admin/identity/providers/${encodeURIComponent(providerId)}`, {
    credentials: "same-origin",
    signal,
  });
  return parseJson<ProviderDetailDto>(res);
}

/** Create a new OIDC identity provider (superadmin). Returns the saved provider. */
export async function createIdentityProvider(body: ProviderRequestBody): Promise<ProviderDetailDto> {
  const res = await fetch("/api/admin/identity/providers", jsonPostInit(body));
  return parseJson<ProviderDetailDto>(res);
}

/** Update an existing OIDC provider (full-form PUT, mappings replace-all). */
export async function updateIdentityProvider(
  providerId: string,
  body: ProviderRequestBody,
): Promise<ProviderDetailDto> {
  const res = await fetch(
    `/api/admin/identity/providers/${encodeURIComponent(providerId)}`,
    jsonPutInit(body),
  );
  return parseJson<ProviderDetailDto>(res);
}

/** Discover OIDC endpoints from the issuer's `.well-known/openid-configuration`
 *  and persist them on the provider (edit mode only; superadmin). */
export async function discoverIdentityProvider(
  providerId: string,
): Promise<DiscoverResponse> {
  const res = await fetch(
    `/api/admin/identity/providers/${encodeURIComponent(providerId)}/discover`,
    jsonPostInit({}),
  );
  return parseJson<DiscoverResponse>(res);
}

/** Probe the provider's authorization/token/JWKS endpoints (edit mode only). */
export async function testIdentityProvider(providerId: string): Promise<TestResponse> {
  const res = await fetch(
    `/api/admin/identity/providers/${encodeURIComponent(providerId)}/test`,
    jsonPostInit({}),
  );
  return parseJson<TestResponse>(res);
}

/** Probe OIDC endpoints from a draft body without persisting a provider (create + edit). */
export async function testIdentityProviderDraft(body: ProviderTestDraftBody): Promise<TestResponse> {
  const res = await fetch("/api/admin/identity/providers/test", jsonPostInit(body));
  return parseJson<TestResponse>(res);
}

/** Discover OIDC endpoints from an issuer without persisting (create mode autofill). */
export async function discoverIdentityProviderPreview(issuer: string): Promise<DiscoverPreviewResponse> {
  const res = await fetch(
    "/api/admin/identity/providers/discover-preview",
    jsonPostInit({ issuer }),
  );
  return parseJson<DiscoverPreviewResponse>(res);
}

/** Save Cloudflare Access config (superadmin). Patch semantics: omitted fields keep
 *  the stored value, env-locked fields are overridden server-side. Returns the full
 *  refreshed config + locks. */
export async function updateCfAccess(body: CfAccessUpdateBody): Promise<CfAccessSummaryDto> {
  const res = await fetch("/api/admin/identity/cf-access", jsonPutInit(body));
  return parseJson<CfAccessSummaryDto>(res);
}

/** Probe the Cloudflare Access team domain's JWKS endpoint. Sends the draft team
 *  domain when provided so the operator can test before saving; otherwise the server
 *  tests the stored value. */
export async function testCfAccess(teamDomain?: string): Promise<CfAccessTestResult> {
  const res = await fetch(
    "/api/admin/identity/cf-access/test",
    jsonPostInit(teamDomain === undefined ? {} : { teamDomain }),
  );
  return parseJson<CfAccessTestResult>(res);
}
