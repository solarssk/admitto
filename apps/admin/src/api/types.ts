import type {
  CustomDomainCheckResult,
  CustomDomainStatus,
  DeliveryDto,
  EventCustomFieldRules,
  EventCustomFieldType,
  EventWalletReportsResponse as EventWalletReportsDto,
  GuestFooter,
  HealthOverallStatus,
  HealthRowStatus,
} from "@admitto/shared";
import type { EventLocationInput } from "@admitto/location";
import type { LogoCropMeta, LogoPersistenceDto } from "@admitto/mail-templates";
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/browser";

// DeliveryDto is also used locally below (AttendeeDetailDto.deliveries, the deliveries-list
// response's items) so this file still needs its own bound import above - DeliveryDetailDto
// isn't used locally, only re-exported, so it's not repeated in that import (Sonar S1128).
export type { DeliveryDetailDto, DeliveryDto, HealthOverallStatus, HealthRowStatus } from "@admitto/shared";
export type { EventSettingsDto, EventType, LogoCropMeta, LogoPersistenceDto } from "@admitto/mail-templates";

export type MailerProvider = "smtp" | "graph" | "powerautomate" | "export_only";
export type PreferredTimeFormat = "12h" | "24h";

export interface MailerStatus {
  configured: boolean;
  provider: MailerProvider | null;
}

export interface AuthUser {
  id: string;
  email: string;
  display_name: string | null;
  preferred_locale?: string | null;
  preferred_time_format?: PreferredTimeFormat | null;
  is_active: boolean;
  created_at: string;
  mailer_status?: MailerStatus | null;
}

export interface RoleAssignment {
  role: string;
  scope_type: string;
  scope_id: string | null;
}

export interface MeResponse {
  user: AuthUser;
  assignments: RoleAssignment[];
  device_label?: string | null;
  session_active: boolean;
  mailer_status?: MailerStatus | null;
  setup_complete?: boolean;
}

export interface EventDto {
  id: string;
  title: string;
  slug: string;
  date: string;
  timezone: string;
  /** Display-only 24h "HH:MM" shown on tickets/wallet passes; independently optional. */
  event_hours_start: string | null;
  event_hours_end: string | null;
  location: string | null;
  /** True when EventLocation has both latitude and longitude. */
  has_coordinates?: boolean;
  /**
   * Same-origin list preview path (`/m/{id}.png?v=…&context=list`) when maps are enabled
   * and a pin exists; null otherwise (show the card placeholder — do not request `/m/`).
   */
  map_preview_path?: string | null;
  /**
   * Plain-text map credit for the card strip when `map_preview_path` is set (from
   * `MAP_TILE_ATTRIBUTION` / default OSM). List PNGs omit burn-in so the pin stays centered.
   */
  map_attribution?: string | null;
  /**
   * Event-day forecast when weather is enabled and the event has a pin.
   * Provider may be MET Norway or Open-Meteo (see attribution fields).
   * Omitted when weather is disabled or there are no coordinates.
   * `past` means the event day is over, never an error. It carries the last forecast saved for
   * the event (temperatures, code, attribution) when there is one, otherwise only the status.
   */
  weather?: {
    status: "ok" | "too_far" | "unavailable" | "past";
    temp_c?: number;
    temp_min_c?: number;
    weather_code?: number;
    opens_in_days?: number;
    horizon_days?: number;
    attribution?: string;
    attribution_url?: string;
  } | null;
  organization_id: string;
  attendee_count?: number;
  /** Registration limit set on the Settings tab; null/undefined means unlimited or unknown. */
  capacity?: number | null;
  /** Active (non-revoked/cancelled) attendee count against `capacity` - only set on the
   * single-event fetch (GET /api/admin/events/:eventId), not the picker list. */
  active_attendee_count?: number;
  /** Seats held against `capacity` (what "full" and "over the limit" compare against); same
   * single-event-fetch scope as `active_attendee_count`. */
  seats_in_use?: number;
  archived_at: string | null;
  created_at?: string;
  created_by_display_name?: string | null;
  created_by_email?: string | null;
  created_by_timezone?: string | null;
  archived_by_display_name?: string | null;
  archived_by_email?: string | null;
  archived_by_timezone?: string | null;
  wallet_enabled: boolean;
  wallet_apple_enabled: boolean;
  wallet_google_enabled: boolean;
  wallet_samsung_enabled: boolean;
  /** True once the event has both a wallet template and a decryptable provider API key - distinct
   * from the wallet_*_enabled toggles above (which can be on with nothing configured yet). Gates
   * admin actions that would otherwise deterministically 409 wallet_not_configured. */
  wallet_configured: boolean;
}

/** GET /api/checkin/events' own event shape - EventDto minus the wallet platform toggles, which
 * the server deliberately omits from that response (security review: an operator has no
 * legitimate need to see which wallet platforms an admin enabled for an event). A full EventDto
 * still structurally satisfies this type, so shared display components (EventCard) can accept
 * either without a cast. */
export type CheckInEventDto = Omit<
  EventDto,
  "wallet_enabled" | "wallet_apple_enabled" | "wallet_google_enabled" | "wallet_samsung_enabled" | "wallet_configured"
>;

export interface CreateEventBody {
  title: string;
  date: string;
  timezone: string;
  /** Display-only 24h "HH:MM" shown on tickets/wallet passes; independently optional. */
  event_hours_start?: string;
  event_hours_end?: string;
  /** Short display name, e.g. "National Stadium" - free text, or picked from a geocoding
   * suggestion alongside the fields below. */
  venue_name?: string;
  formatted_address?: string;
  latitude?: number;
  longitude?: number;
  geocoding_provider?: string;
  address_components?: AddressComponentsDto | null;
}

/** One uploaded font file for a specific weight+style within a custom font family - a real
 * family needs one of these per weight/style it has for the browser to render a true bold/
 * italic instead of a synthesized (faked) one. */
export interface BrandingFontVariantDto {
  weight: number;
  style: "normal" | "italic";
  url: string;
}

/** A saved custom font family - a name plus every weight/style file uploaded for it, kept as a
 * library so switching back to a previously-uploaded family doesn't need re-uploading. */
export interface BrandingCustomFontFamilyDto {
  name: string;
  variants: BrandingFontVariantDto[];
}

export interface BrandingThemeDto {
  primary?: string;
  /** The active pick for the public ticket page - falls back to primary when unset so a single
   * global colour remains the default until someone overrides it. */
  ticket_primary?: string;
  /** The active pick for the admin staff SPA - either a built-in name (e.g. "Manrope") or one of
   * custom_font_families[].name. */
  font_family_name?: string;
  /** The active pick for the public ticket page - same rules as font_family_name, falls back to
   * it when unset so a single global font remains the default until someone overrides it. */
  ticket_font_family_name?: string;
  /** The registration form's own colour and font: each falls back to the ticket page's pick, then the admin's. */
  registration_primary?: string;
  registration_font_family_name?: string;
  custom_font_families?: BrandingCustomFontFamilyDto[];
}

export interface ThemeResponse {
  theme: BrandingThemeDto;
  vars: Record<string, string>;
}

export type CheckInStatus =
  | "VALID"
  | "ALREADY_CHECKED_IN"
  | "REVOKED"
  | "INVALID"
  | "PREVIEW";

export interface AttendeeCardItemDto {
  key: string;
  label: string;
  /** Admin-configured item description (Requirements page), capped at 500 chars server-side. */
  description?: string | null;
  icon: string | null;
  state: string;
  actions: string[];
  detail?: string | null;
}

export interface AttendeeCardDto {
  id: string;
  name: string;
  company: string | null;
  department: string | null;
  ticket_type: string | null;
  check_in_status: "not_admitted" | "admitted";
  admitted_at: string | null;
  items: AttendeeCardItemDto[];
  notes: { body: string; author_display: string; created_at: string }[];
  /** True when the pass itself isn't admittable (cancelled/revoked). */
  blocked: boolean;
}

export interface LookupAttendeeResult {
  id: string;
  name: string;
  ticket_type: string | null;
  company: string | null;
  department: string | null;
  check_in_status: "not_admitted" | "admitted";
}

export interface CheckInScanResponse {
  status: CheckInStatus;
  confirmed: boolean;
  card?: AttendeeCardDto;
  attendeeId?: string;
  admittedAt?: string;
}

export interface CheckInHistoryEntry {
  id: string;
  event_id: string;
  attendee_id: string;
  status: string;
  checked_in_at: string;
  checked_in_by: string | null;
  device_id: string | null;
  source: string | null;
  attendee: {
    name: string;
    ticket_type: string | null;
    company?: string | null;
    department?: string | null;
  };
}

export interface CheckInStatsResponse {
  admitted_count: number;
  total_count: number;
}

export type RsvpStatus = "none" | "confirmed" | "declined" | "tentative" | "cancelled";

import type {
  AttendeeStatus,
  EmailDeliveryStatus,
  LegalDocumentKind,
  RegistrationAccessMethod,
  RegistrationMailTemplateName,
  RegistrationMode,
  RegistrationStatus,
} from "@admitto/db/status";
import type { WalletPassApiFields } from "@admitto/db/wallet-pass-fields";

/** See WalletPassApiFields - shared with apps/web's own mirror of this same wire shape
 * (attendees-api-routes.ts) so the two don't drift out of sync by hand. */
export type WalletPassActionDto = WalletPassApiFields;

export interface AttendeeRowDto {
  id: string;
  /** Set once the attendee's personal data has been erased (name and email are placeholders). The
   * server always sends it; optional here so existing fixtures keep their shape. */
  erased_at?: string | null;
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
  /** Whether that last mail, when it failed, is still to be retried. */
  last_mail_retryable: boolean | null;
  rsvp_status: RsvpStatus;
  /** Whether this attendee currently has at least one issued/returned item hand-out — lets the
   * bulk "Revoke items" action report how many of the selection it would actually affect. */
  has_issued_items: boolean;
  /** Same registration-status fields as WalletPassActionDto, shown compactly in the Wallet
   * column - null when no WalletPass row exists yet for this attendee. */
  wallet_status: Pick<
    WalletPassActionDto,
    | "apple_active_registrations"
    | "apple_inactive_registrations"
    | "google_active_registrations"
    | "google_inactive_registrations"
    | "samsung_active_registrations"
    | "samsung_inactive_registrations"
    | "provider_removed_at"
  > | null;
}

/** Redacted rendered message for the "View sent message" preview — the recipient's real QR
 * code/ticket link are never included, by design (see communication-api-routes.ts). */
export interface RenderedDeliveryDto {
  subject: string | null;
  html: string | null;
}

export interface AttendeeActionLogEntryDto {
  id: string;
  action_type: string;
  actor_display: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
  /** Acting admin's IANA timezone at write time, when known. */
  client_timezone: string | null;
}

export interface AttendeeDetailItemDto {
  key: string;
  label: string;
  icon: string | null;
  state: string;
}

export type NoteAuthorRole = "superadmin" | "admin" | "operator" | null;

export interface AttendeeNoteDto {
  id: string;
  body: string;
  author_display: string;
  author_user_id: string;
  author_role: NoteAuthorRole;
  created_at: string;
}

/** Who erased an attendee's personal data and how, as the central audit log has it (the erased person is not in it). */
export interface AttendeeErasureDto {
  /** The staff member, as they were when they did it. Null when the entry kept no identity. */
  by: { display_name: string | null; email: string | null } | null;
  /** Through the staff API (the admin screens use it) or the emergency command line. */
  via: "admin" | "cli";
  /** The zone the staff member was in, in which the Activity log tells their times. */
  timezone: string | null;
  /** Where from: only a Superadmin gets it, as the audit log it comes from is theirs. */
  ip: string | null;
  location: IpLocationDto | null;
}

/** The person a guest brings, as the attendee's page shows and edits them (`PATCH` and `DELETE .../attendees/:id/companion`). */
export interface AttendeeCompanionDto {
  slot: number;
  name: string;
  /** The answers to the event's questions about a companion, key to text; null when there are none. */
  custom_data: Record<string, string> | null;
}

export interface AttendeeDetailDto {
  id: string;
  /** Set once the attendee's personal data has been erased: the page is read-only. */
  erased_at?: string | null;
  /** Who erased them and how. Null for everyone else, and for an erasure the audit log has no entry of; optional here so
   * existing fixtures keep their shape. */
  erasure?: AttendeeErasureDto | null;
  /** True for an erased attendee whose wallet pass still has to be deleted at the provider;
   * repeating the erasure is the retry. The server always sends it; optional here so existing
   * fixtures keep their shape. */
  wallet_pass_delete_pending?: boolean;
  name: string;
  first_name: string | null;
  last_name: string | null;
  email: string;
  company: string | null;
  department: string | null;
  ticket_type: string | null;
  status: AttendeeStatus;
  check_in_status: "admitted" | "not_admitted";
  created_at: string;
  admitted_at: string | null;
  /** Acting admin's IANA timezone at attendee-creation time, when known (manual add / import). */
  client_timezone: string | null;
  updated_at: string;
  rsvp_status: RsvpStatus;
  rsvp_source: string | null;
  rsvp_updated_at: string | null;
  wallet_pass: WalletPassActionDto | null;
  /** On-demand wallet install links (same routes the ticket page's own buttons use) - available
   * whether or not wallet_pass exists yet, null when wallet isn't configured for this event. */
  wallet_apple_link: string | null;
  wallet_google_link: string | null;
  /** The event's current wallet_field_mapping - null/empty means no custom PassCreator
   * placeholder is sent at all. Narrows the wallet-push notice below to only a changed field that
   * actually reaches an already-issued pass. */
  wallet_field_mapping: Record<string, string> | null;
  custom_data: unknown;
  /** The person the guest brings, or null (none, or the attendee is erased). The server always sends it; optional here so
   * existing fixtures keep their shape. */
  companion?: AttendeeCompanionDto | null;
  deliveries: DeliveryDto[];
  action_log: AttendeeActionLogEntryDto[];
  action_log_total: number;
  action_log_page: number;
  action_log_page_size: number;
  /** action_type of the oldest log entry across all pages (drives "how was this attendee added"). */
  action_log_first_action_type: string | null;
  /** Cursor to pass back when requesting later pages, so entries added meanwhile can't shift them. */
  action_log_snapshot: string | null;
  event_items: AttendeeDetailItemDto[];
  notes_total: number;
  notes: AttendeeNoteDto[];
  notes_page_size: number;
  notes_page: number;
}

export interface AttendeesListResponse {
  items: AttendeeRowDto[];
  total: number;
  /** Erased attendees of the event, hidden from the list unless asked for (event-wide). */
  erased_count?: number;
  page: number;
  pageSize: number;
}

/** Whitelisted sortable columns, mirroring ATTENDEE_SORT_COLUMNS in packages/tickets. */
export type AttendeeSortBy = "name" | "ticket_type" | "company" | "rsvp_status" | "status" | "admitted_at";
export type AttendeeSortDir = "asc" | "desc";

/** Latest-delivery mail filter buckets — mirrors ATTENDEE_MAIL_STATUS_FILTERS server-side. */
export type AttendeeMailStatusFilter = "not_sent" | "sent" | "pending" | "failed";

export interface AttendeesListParams {
  page?: number;
  pageSize?: number;
  q?: string;
  status?: "all" | "admitted" | "not_admitted";
  ticket_type?: string[];
  rsvp_status?: RsvpStatus[];
  mail_status?: AttendeeMailStatusFilter[];
  /** One `cf_<source_field>` query param key per active custom-field filter, its values sent as
   * repeated occurrences of that key (one per selected value for select/boolean, a single-element
   * array for `text`) rather than comma-joined - a select option is free admin-typed text and can
   * itself contain a comma, which a joined value would then need an escape scheme to split back
   * apart; a repeated param sidesteps that entirely (see attendeesListQuery's own `.append()`).
   * The caller (AttendeesPage) builds this from the event's own EventCustomField list, so this
   * type doesn't need to know the field-type branching itself. */
  customFieldParams?: Record<string, string[]>;
  /** Also list the attendees whose personal data has been erased (hidden by default). */
  includeErased?: boolean;
  sortBy?: AttendeeSortBy;
  sortDir?: AttendeeSortDir;
}

/** What the erase endpoints answer (counts only): see attendee-erase-routes.ts. */
export interface EraseAttendeesResponse {
  /** Erased by this request. */
  erased: number;
  /** Already erased before: nothing was touched, but their wallet pass was tried again. */
  already_erased: number;
  /** Ids that match no attendee of this event. */
  not_found: number;
  /** Erased attendees of this request whose wallet pass is still not deleted at the provider. */
  wallet_pending: number;
  /** Attendees whose pass was deleted at the provider by this request (or by one running at the same moment):
   * a pass that never reached the provider, or was removed before, is not among them. */
  wallet_removed_ids: string[];
}

/** What the remove endpoints answer (counts only): see attendee-remove-routes.ts. */
export interface RemoveAttendeesResponse {
  /** Deleted by this request. */
  removed: number;
  /** Ids that match no attendee of the event (or that a request running at the same moment deleted first). */
  not_found: number;
}

export interface UpdateAttendeePatch {
  first_name?: string;
  last_name?: string;
  email?: string;
  company?: string | null;
  department?: string | null;
  ticket_type?: string | null;
  custom_data_fields?: Record<string, string | null>;
  rsvp_status?: RsvpStatus;
  status?: "registered" | "revoked";
  /** Read only together with `status: "revoked"`: mail the guest that the pass was revoked. Off when left out. */
  notify_guest?: boolean;
  expected_updated_at?: string;
}

/** The answer to a patch of an attendee: the detail, and, when the patch revoked the pass and asked for the notice, what became of it. */
export type UpdateAttendeeResponse = AttendeeDetailDto & {
  /** `queued`: the guest gets the email within a minute or so. `not_queued`: the pass is revoked, but the email could not be queued. */
  guest_notice?: "queued" | "not_queued";
};

export interface EventFullErrorBody {
  code: "event_full";
  error: string;
  capacity: number;
  current: number;
  incoming?: number;
  projected?: number;
}

export interface ResendTicketBody {
  to?: string;
  /** Resend this specific template instead of the event's current default - the Delivery log
   * row's "Resend" passes the row's own template_id so it resends what actually bounced/failed. */
  templateId?: string;
}

export interface DismissBounceResponse {
  email_bounce_dismissed_at: string;
}

export interface ImportInvalidRow {
  rowIndex: number;
  reason: string;
}

/** One valid CSV row in the import preview sample (mirrors web ImportSampleRow). */
export interface ImportSampleRow {
  rowIndex: number;
  name: string;
  email: string;
  ticket_type: string;
  company: string;
  department: string;
  external_uuid: string;
  custom_data: Record<string, string>;
}

export interface ImportPreviewResponse {
  importId: string;
  parse: {
    validCount: number;
    /** Capped server-side; invalidCount is the true total. */
    invalidRows: ImportInvalidRow[];
    invalidCount: number;
    warnings: string[];
  };
  summary: {
    toCreate: number;
    toUpdate: number;
    toSkip: number;
    /** Capped server-side; toSkip above is the true total. */
    skipped: ImportSkippedRow[];
  };
  sampleRows: ImportSampleRow[];
  attributeFieldLabels: Array<{ source_field: string; label: string }>;
}

export interface ImportSkippedRow {
  email: string;
  reason: string;
}

export interface ImportCommitResponse {
  importId: string;
  toCreate: number;
  toUpdate: number;
  toSkip: number;
  created: number;
  updated: number;
  /** Capped server-side; skippedCount is the true committed total when present. */
  skipped: ImportSkippedRow[];
  /** Uncapped committed skip total (preferred over skipped.length). */
  skippedCount?: number;
  /** Rows dropped by the commit-time re-parse before ever reaching the write step (e.g. a ticket
   * type deleted from the catalog between preview and commit) - absent from created/updated/skipped.
   * Capped server-side; invalidCount is the true total. */
  invalidRows: ImportInvalidRow[];
  invalidCount: number;
}

/** 202 enqueue response from POST …/import/commit. */
export interface ImportCommitQueuedResponse {
  jobId: string;
  status: "pending";
  importId: string;
}

/** Poll payload from GET …/import/jobs/:jobId. */
export interface ImportJobStatusResponse {
  jobId: string;
  status: "pending" | "running" | "succeeded" | "failed";
  importId: string | null;
  error: string | null;
  result: ImportCommitResponse | null;
  /** ISO time the job row was created (client poll deadline while pending). */
  created_at: string;
  /** ISO time the worker claimed the job, if any (poll deadline while running). */
  started_at: string | null;
}

/** Bulk ticket send queue summary from POST .../attendees/bulk-resend. */
export interface BulkResendResponse {
  /** Batch id for status polling when rows were queued. */
  batchId: string | null;
  /** Delivery rows left in `queued` for the worker to drain. */
  queued: number;
  skipped: number;
  /** Always 0 at enqueue time; terminal failures appear on status poll. */
  failed: number;
}

/** Bulk manual check-in summary from POST .../attendees/bulk-checkin. */
export interface BulkCheckInResponse {
  checkedIn: number;
  alreadyCheckedIn: number;
  /** Pass revoked / cancelled attendee - not admittable. */
  revoked: number;
  /** Id no longer valid for this event by the time the check-in ran. */
  invalid: number;
  /** admitAttendee threw for this id (unexpected, e.g. a data-consistency guard) - safe to retry. */
  errored: number;
}

/** Bulk revoke-items summary from POST .../attendees/bulk-revoke-items. */
export interface BulkRevokeItemsResponse {
  /** Individual item hand-outs reset back to pending, across the whole selection. */
  revokedCount: number;
}

/** Bulk revoke-check-in summary from POST .../attendees/bulk-revoke-checkin. */
export interface BulkRevokeCheckInResponse {
  revoked: number;
  /** Wasn't currently checked in (or lost a concurrent race) - nothing to revoke. */
  notAdmitted: number;
  /** Attendee's pass is already revoked/cancelled, blocking the item-reset cascade. */
  blocked: number;
  /** revokeCheckInMutation threw for this id (unexpected) - safe to retry. */
  errored: number;
}

/** Bulk revoke-pass summary from POST .../attendees/bulk-revoke-pass. */
export interface BulkRevokePassResponse {
  revoked: number;
  /** Already revoked or cancelled - nothing to revoke, left untouched. */
  skipped: number;
  /** revokeOneAttendeePass threw for this id (unexpected) - safe to retry. */
  errored: number;
  /** Only when the request asked to tell the guests: how many notices were queued, and how many revoked passes got none. */
  notified?: number;
  notice_failed?: number;
}

/** Bulk wallet-void summary from POST .../attendees/bulk-wallet-void. */
export interface BulkWalletVoidResponse {
  voided: number;
  /** No WalletPass row, or already voided - nothing to void, left untouched. */
  skipped: number;
  errored: number;
}

/** Bulk wallet-reissue summary from POST .../attendees/bulk-wallet-reissue. */
export interface BulkWalletReissueResponse {
  reissued: number;
  /** No WalletPass row, or no resolvable ticket to rebuild from - left untouched. */
  skipped: number;
  errored: number;
}

/** Bulk wallet-delete summary from POST .../attendees/bulk-wallet-delete. */
export interface BulkWalletDeleteResponse {
  deleted: number;
  /** No WalletPass row - nothing to delete, left untouched. */
  skipped: number;
  errored: number;
}

/** Bulk wallet-remove summary from POST .../attendees/bulk-wallet-remove. */
export interface BulkWalletRemoveResponse {
  removed: number;
  /** No WalletPass row, not voided/expired, provider doesn't support remote delete, or already
   * removed - left untouched. */
  skipped: number;
  errored: number;
}

/** Bulk wallet-refresh-status summary from POST .../attendees/bulk-wallet-refresh-status. */
export interface BulkWalletRefreshStatusResponse {
  refreshed: number;
  /** No WalletPass row, or no known device-registration id to check - left untouched. */
  skipped: number;
  errored: number;
}

/** Admin SPA DTOs for event item configuration (mirror of web API).
 * `content_fields` references EventCustomField rows by source_field (see below) - it does not
 * embed field definitions. */
export interface EventItemConfigDto {
  content_fields?: string[];
  requires_return?: boolean;
  issue_on_checkin?: boolean;
  /** Who is offered the item: every attendee (`all`, also when absent) or only the guests who bring a companion. */
  audience?: "all" | "with_companion";
}

export interface EventItemDto {
  id: string;
  key: string;
  label: string;
  description: string | null;
  type: string;
  enabled: boolean;
  icon: string | null;
  config: EventItemConfigDto | null;
}

export interface EventItemsListResponse {
  items: EventItemDto[];
}

/** A named branding image asset, usable as `{{token}}` in email templates. */
export interface EventImageAssetDto {
  id: string;
  token: string;
  filename: string;
  url: string;
  /** Full pre-crop file for re-Edit; null for assets created before this field existed. */
  original_url: string | null;
  /** Last crop framing applied - null if there's nothing to restore. */
  crop: LogoCropMeta | null;
  size_bytes: number;
  mime_type: string;
  created_at: string;
}

export interface EventImageAssetsListResponse {
  items: EventImageAssetDto[];
}

// The answer types of a custom field and its format rules come from @admitto/shared, the one list the
// API, the import and the registration form read too.
export type { EventCustomFieldRules, EventCustomFieldType };

/** Whose answer a question asks for (`EventCustomField.applies_to`). */
export type EventCustomFieldRecipient = "guest" | "companion";

/** A definition in the event's custom attendee data field registry (dietary, shirt size, ...) -
 * the single source of truth for a field; EventItem.config.content_fields only references these
 * by source_field. */
export interface EventCustomFieldDto {
  id: string;
  source_field: string;
  label: string;
  description: string | null;
  type: EventCustomFieldType;
  required: boolean;
  /** Whether the public registration form asks guests this question. */
  show_on_form: boolean;
  /** Whose answer the question asks for: the guest's own, or the person the guest brings. The server always sends it; absent
   * reads as the guest's, as it does there, and keeps the shape of existing fixtures. */
  applies_to?: EventCustomFieldRecipient;
  /** True for a sensitive question (D-E6): its answers are not in a list, filter, export, report or the import preview, and the
   * attendee's page shows no stored answer. The wallet pass, operator card, items and mail are not covered yet (117d). The server
   * always sends it; absent reads as false. */
  sensitive?: boolean;
  /** Position among the event's fields, from 0; null = not placed yet (listed last). The list
   * endpoint already returns the fields in order, so a screen has no need to sort by this. */
  display_order: number | null;
  options: string[] | null;
  /** Format rules of a text, long text or phone field; null = none. */
  rules: EventCustomFieldRules | null;
  created_at: string;
}

export interface EventCustomFieldsListResponse {
  items: EventCustomFieldDto[];
}

/** How many attendees currently have each option value of a select-type EventCustomField,
 * keyed by the option's own text - a value with no attendees is simply absent, not present
 * with a 0. */
export interface EventCustomFieldOptionUsageResponse {
  counts: Record<string, number>;
  /** True for a sensitive question: how many gave each answer is not told, and `counts` is empty. */
  hidden?: boolean;
}

export interface CreateEventCustomFieldBody {
  source_field: string;
  label: string;
  description?: string;
  type?: EventCustomFieldType;
  required?: boolean;
  /** Left out = off. The Registration page sends true for the fields it creates. */
  show_on_form?: boolean;
  /** Left out = the guest's own question. */
  applies_to?: EventCustomFieldRecipient;
  /** Left out = not sensitive. */
  sensitive?: boolean;
  options?: string[];
  /** Only for a text, long text or phone field; left out or null = none. */
  rules?: EventCustomFieldRules | null;
}

/** What the administrator's "Show" answers (D-E6): the answers to the questions that are sensitive now and have a value, by `source_field`
 * (`guest`: the person's own; for a request or an attendee the guest's), and for each companion that has one the answers by slot. A
 * question with no answer has no key and a companion with none is not in the list, so a screen never assumes an entry is there. */
export interface SensitiveRevealDto {
  guest: Record<string, string>;
  companions: { slot: number; answers: Record<string, string> }[];
}

/** What adding the suggested questions answers: the keys it created, in the order it created them, and those it left out (`exists`: the
 * event has a field under that key already; `condition`: it depends on a field that cannot be what it depends on). Mirrors
 * `AddSuggestedFieldsDto` of the server. */
export interface AddSuggestedFieldsResponse {
  added: string[];
  skipped: { source_field: string; reason: "exists" | "condition" }[];
}

/** `source_field` is immutable after create - see EventCustomFieldDto. */
export interface UpdateEventCustomFieldPatch {
  label?: string;
  /** null clears a previous description; omit to leave it untouched. */
  description?: string | null;
  type?: EventCustomFieldType;
  required?: boolean;
  show_on_form?: boolean;
  /** Left out = unchanged. A question that others wait for cannot move to the other recipient (409 `field_controls_others`),
   * nor can one that waits for a question of the first (422 `invalid_show_when`). */
  applies_to?: EventCustomFieldRecipient;
  /** Left out = unchanged. */
  sensitive?: boolean;
  /** null clears a previous select's options; omit to leave options untouched. */
  options?: string[] | null;
  /** null clears the rules (send it when the field becomes a type that takes none); omit to leave
   * them untouched; an object replaces them. */
  rules?: EventCustomFieldRules | null;
}

/** The 8 curated colors a ticket type may use - kept in sync by hand with
 * packages/tickets/src/ticket-types.ts's TICKET_TYPE_COLOR_KEYS and
 * packages/ui/src/components/TicketTypeBadge.tsx's TICKET_TYPE_COLORS. */
export type TicketTypeColor = "gray" | "blue" | "green" | "yellow" | "red" | "azure" | "teal" | "purple";

/** A per-event ticket type (batch 04 / #351) - the single source of truth for a type's label and
 * color; `key` is immutable after create. */
export interface TicketTypeDto {
  id: string;
  key: string;
  label: string;
  color: TicketTypeColor;
  sort_order: number;
  attendee_count: number;
  created_at: string;
}

export interface TicketTypesListResponse {
  items: TicketTypeDto[];
}

export interface CreateTicketTypeBody {
  label: string;
  color?: TicketTypeColor;
}

/** `key` is immutable after create - see TicketTypeDto. */
export interface UpdateTicketTypePatch {
  label?: string;
  color?: TicketTypeColor;
}

export interface CreateEventItemBody {
  key: string;
  label: string;
  description?: string;
  icon?: string;
  config?: EventItemConfigDto;
}

export interface UpdateEventItemPatch {
  label?: string;
  description?: string | null;
  enabled?: boolean;
  icon?: string | null;
  config?: EventItemConfigDto;
}

export interface OpsConfigDto {
  require_confirm_on_scan: boolean;
  badge_at_entry: boolean;
  allow_manual_lookup: boolean;
  auto_advance_on_valid: boolean;
}

export interface UpdateOpsConfigPatch {
  require_confirm_on_scan?: boolean;
  badge_at_entry?: boolean;
  allow_manual_lookup?: boolean;
  auto_advance_on_valid?: boolean;
}

/** Admin SPA DTOs for event mail template editing and delivery log (mirror of web API). */
export interface EventTemplateDto {
  subject_template: string;
  body_template: string;
  source: "event" | "organization" | "builtin";
  allowed_placeholders: string[];
  required_url_placeholders: string[];
  /** Subset of `allowed_placeholders` that render as an image — the editor inserts a ready
   * `<img>`/`<mj-image>` element for these instead of a bare `{{name}}` token. */
  image_placeholders: string[];
  /** Resolved `{{logo_url}}` / `{{header_image_url}}` (event → organization → empty) - the same
   * values a real send would use, for the placeholder-chip hover preview. Empty string means
   * nothing is configured at either scope. */
  logo_url: string;
  header_image_url: string;
}

/** What the editor opens a registration mail with (GET .../system-templates/:name): its source, and which text it is -
 * the event's own, the organization's, or the built-in default. */
export type EventTemplateSourceDto = Pick<
  EventTemplateDto,
  "subject_template" | "body_template" | "source"
>;

export interface SaveTemplateBody {
  subject_template: string;
  body_template: string;
}

/** Identity-only edit for PATCH .../templates/:id - label/icon/description, no content.
 * `null` (icon/description only) clears the field back to its picker-side default. */
export interface UpdateTemplateMetadataBody {
  label?: string;
  icon?: string | null;
  description?: string | null;
}

export interface PreviewTemplateResponse {
  subject: string;
  html: string;
}

export interface TestSendBody {
  to: string;
}

/** Event/ticket template test-send — communication-api-routes.ts never reports a
 * provider for this endpoint, unlike the mail-transport test-send below. */
export type TemplateTestSendResponse =
  | { status: "sent" }
  | { status: "failed"; error: string };

/** Instance Settings -> Mail transport test-send — mail-settings-routes.ts always
 * includes the provider on success (see the route's own `satisfies` clause). */
export type MailBounceProbeDto = {
  status: "ok" | "timeout" | "failed";
  message: string;
  smtpCode?: string | null;
};

export type MailTransportTestSendResponse =
  | {
      status: "sent";
      provider: MailProvider;
      providerMessageId?: string;
      bounceProbe?: MailBounceProbeDto;
    }
  | {
      status: "failed";
      error: string;
      provider?: MailProvider;
      retryable?: boolean;
      bounceProbe?: MailBounceProbeDto;
    };

/** Multi-template list item from GET .../templates. */
export interface MailTemplateListItem {
  id: string;
  name: string;
  label: string;
  icon: string | null;
  description: string | null;
  subject_template: string;
  updated_at: string;
  /** Registration system template: editable, but never offered for bulk send. */
  is_system?: boolean;
}

/** Full template row from GET .../templates/:id. */
export interface MailTemplateDetail extends MailTemplateListItem {
  body_template: string;
  /** Present on API responses; admin editor does not consume compiled output. */
  compiled_html_template?: string;
}

/** Same three buckets as the Wallets reports `wallet_lifecycle` card. */
export type WalletLifecycleStatus = "active" | "removed" | "never_installed";

/** Audience filter for POST `/api/admin/events/:eventId/send`. */
export type BulkSendFilter =
  | { type: "all" }
  | { type: "ticket_type"; value: string }
  | { type: "rsvp_status"; value: RsvpStatus }
  | { type: "no_delivery" }
  | { type: "wallet_status"; value: WalletLifecycleStatus }
  | { type: "attendee_ids"; ids: string[] };

/** Request body for bulk mail send (dry-run or queue). Omitted templateId -> the
 * built-in default ("ticket") template, same fallback the simpler bulk-resend
 * endpoint already gets. */
export interface BulkSendBody {
  templateId?: string;
  filter: BulkSendFilter;
  dryRun?: boolean;
}

/** Dry-run response with the resolved recipient count only. */
export interface BulkSendDryRunResponse {
  recipientCount: number;
}

/** Queue response after POST `/send` with `dryRun: false`. */
export interface BulkSendQueuedResponse {
  batchId: string | null;
  queued: number;
  skipped: number;
  failed: number;
}

/** Batch progress from GET `/send/:batchId/status`. */
export interface BulkSendStatusResponse {
  batchId: string;
  total: number;
  queued: number;
  sent: number;
  failed: number;
  cancelled: number;
}

/** Response from POST `/send/:batchId/cancel`. */
export interface BulkSendCancelResponse {
  batchId: string;
  cancelled: number;
}

/** Audience filter for POST `/api/admin/events/:eventId/wallet-message/send` - narrower than
 * mail's BulkSendFilter, since every branch is already scoped server-side to attendees with an
 * active wallet pass ("all" means all such attendees, not literally everyone on the event). */
export type WalletMessageFilter =
  | { type: "all" }
  | { type: "ticket_type"; value: string }
  | { type: "attendee_ids"; ids: string[] };

export interface WalletMessageSendBody {
  filter: WalletMessageFilter;
  text: string;
  dryRun?: boolean;
}

export interface WalletMessageDryRunResponse {
  recipientCount: number;
}

export interface WalletMessageQueuedResponse {
  jobId: string | null;
  recipientCount: number;
}

export interface WalletMessageJobStatusResponse {
  jobId: string;
  status: "pending" | "running" | "succeeded" | "failed";
  error: string | null;
  progressTotal: number | null;
  progressDone: number | null;
  sent: number | null;
  skipped: number | null;
  errored: number | null;
  created_at: string;
  started_at: string | null;
}

export interface WalletMessageHistoryItem {
  id: string;
  created_at: string;
  sent: number;
  skipped: number;
  errored: number;
  status: "succeeded" | "failed";
  error: string | null;
}

export interface WalletMessageHistoryResponse {
  items: WalletMessageHistoryItem[];
}

/** Row shape returned by the wallet-message-scoped attendee search - a subset of AttendeeRowDto,
 * matching what apps/web's handleSearchWalletMessageAttendees actually returns. */
export interface WalletMessageAttendeeDto {
  id: string;
  name: string;
  email: string;
}

export interface WalletMessageAttendeeSearchResponse {
  items: WalletMessageAttendeeDto[];
}

export type MailFieldSource = "env" | "db" | "default";

export interface MailPlainFieldDto<T = string | number | boolean | null> {
  value: T;
  source: MailFieldSource;
  locked: boolean;
}

export interface MailSecretFieldDto {
  set: boolean;
  masked: "••••" | null;
  source: MailFieldSource;
  locked: boolean;
}

export type MailProvider = "smtp" | "graph" | "powerautomate" | "export_only";

export interface MailSettingsFieldsDto {
  provider: MailPlainFieldDto<MailProvider | null>;
  fromAddress: MailPlainFieldDto<string | null>;
  fromName: MailPlainFieldDto<string | null>;
  replyTo: MailPlainFieldDto<string | null>;
  envelopeFrom: MailPlainFieldDto<string | null>;
  allowedFromDomain: MailPlainFieldDto<string | null>;
  host: MailPlainFieldDto<string | null>;
  port: MailPlainFieldDto<number | null>;
  secure: MailPlainFieldDto<boolean | null>;
  user: MailPlainFieldDto<string | null>;
  requireTls: MailPlainFieldDto<boolean | null>;
  tlsRejectUnauthorized: MailPlainFieldDto<boolean | null>;
  heloName: MailPlainFieldDto<string | null>;
  pool: MailPlainFieldDto<boolean | null>;
  maxConnections: MailPlainFieldDto<number | null>;
  maxMessages: MailPlainFieldDto<number | null>;
  rateLimitPerMinute: MailPlainFieldDto<number | null>;
  connectionTimeout: MailPlainFieldDto<number | null>;
  greetingTimeout: MailPlainFieldDto<number | null>;
  socketTimeout: MailPlainFieldDto<number | null>;
  smtpPassword: MailSecretFieldDto;
  mailbox: MailPlainFieldDto<string | null>;
  tenantId: MailPlainFieldDto<string | null>;
  clientId: MailPlainFieldDto<string | null>;
  saveToSentItems: MailPlainFieldDto<boolean | null>;
  graphClientSecret: MailSecretFieldDto;
  powerAutomateUrl: MailSecretFieldDto;
  powerAutomateKey: MailSecretFieldDto;
}

export interface MailSettingsResponse {
  organizationId: string;
  isProduction: boolean;
  fields: MailSettingsFieldsDto;
}

/** Event-scoped mail transport (#511) — fields are the *effective* (resolved) values,
 * inherited from the organization when hasEventOverride is false. */
export interface EventMailSettingsResponse {
  eventId: string;
  organizationId: string;
  isProduction: boolean;
  hasEventOverride: boolean;
  /** Deliveries still marked retryable after failing — not time-windowed, so nonzero can mean
   * "weeks-old and unresolved," not "just happened" (see the route's own comment). */
  failedDeliveries: number;
  fields: MailSettingsFieldsDto;
}

/** Event-scoped IMAP bounce / NDR ingest settings (ADR 0039). */
export interface EventBounceIngestLastRunDto {
  at: string;
  ok: boolean;
  messagesSeen: number;
  bouncesApplied: number;
  softBouncesLogged: number;
  unparsed: number;
  noMatchingDelivery: number;
  errors: number;
  connectFailed: boolean;
}

export interface EventBounceIngestSettingsResponse {
  eventId: string;
  organizationId: string;
  configured: boolean;
  enabled: boolean;
  imap_host: string | null;
  imap_port: number | null;
  imap_username: string | null;
  imap_password: {
    set: boolean;
    masked: "••••" | null;
    from_smtp?: boolean;
  };
  reuse_smtp_credentials: boolean;
  smtp_reuse_available: boolean;
  folders: string[];
  poll_interval_minutes: number;
  /** Null until bounce-ingest records a run (not updated by Test connection). */
  lastRun: EventBounceIngestLastRunDto | null;
  /** Newest-first recent automatic checks (capped server-side). */
  recentRuns?: EventBounceIngestLastRunDto[];
}

export interface SaveEventBounceIngestSettingsBody {
  imap_host?: string;
  imap_port?: number | null;
  imap_username?: string;
  imap_password?: string;
  clear_imap_password?: boolean;
  reuse_smtp_credentials?: boolean;
  folders?: string[];
  poll_interval_minutes?: number | null;
  enabled?: boolean;
}

/** Shared shape for every "test this connection" endpoint (bounce ingest, SMTP probe, Wallet,
 * external services) - named for the response contract, not any one caller's domain. */
export interface ConnectionTestResponse {
  ok: boolean;
  message?: string;
  error?: string;
}

export interface BounceIngestRunResponse {
  ok: boolean;
  lastRun: EventBounceIngestLastRunDto | null;
  recentRuns?: EventBounceIngestLastRunDto[];
  message: string;
  error?: string;
}

/** SMTP connection probe (nodemailer verify, no send) — org or event dedicated SMTP. */
export type MailSmtpProbeResponse = ConnectionTestResponse;

/** Wallet "Test connection" probe — adds the per-pass-expiration capability gate (plan v4.2 step
 * 6) the Wallet tab's "Pass expiration" field needs before it can offer "Expire when the event
 * ends": undefined on a failed probe (`ok: false`), otherwise whether the template's own
 * PassCreator "Different for each pass" setting is on. */
export type WalletConnectionTestResponse = ConnectionTestResponse & {
  perPassExpirationReady?: boolean;
};

export interface SaveMailSettingsBody {
  /** Omit = unchanged; `""` clears stored provider (Not configured). */
  provider?: MailProvider | "";
  fromAddress?: string;
  fromName?: string;
  replyTo?: string;
  envelopeFrom?: string;
  allowedFromDomain?: string;
  host?: string;
  port?: number | null;
  secure?: boolean;
  user?: string;
  requireTls?: boolean;
  tlsRejectUnauthorized?: boolean;
  heloName?: string;
  pool?: boolean;
  maxConnections?: number | null;
  maxMessages?: number | null;
  rateLimitPerMinute?: number | null;
  connectionTimeout?: number | null;
  greetingTimeout?: number | null;
  socketTimeout?: number | null;
  smtpPassword?: string;
  mailbox?: string;
  tenantId?: string;
  clientId?: string;
  saveToSentItems?: boolean;
  graphClientSecret?: string;
  powerAutomateUrl?: string;
  powerAutomateKey?: string;
}

export interface EventDeliveriesListParams {
  page?: number;
  pageSize?: number;
  status?: "all" | "queued" | "accepted" | "sent" | "delivered" | "failed" | "bounced" | "rejected" | "cancelled";
  purpose?: "all" | "initial" | "resend";
  /** Case-insensitive match against attendee name/email. */
  search?: string;
  /** Filter to a specific custom template id, or the literal string "default" for deliveries
   * sent with the built-in template (`template_id` is null). */
  templateId?: string;
}

export interface EventDeliveriesListResponse {
  items: DeliveryDto[];
  total: number;
  page: number;
  pageSize: number;
}

/** Event Settings "Location" tab — venue name, full address, coordinates, and directions/
 * accessibility notes for an event's venue. The single source of truth for an event's
 * location (no separate Basic Information field). */
export interface AddressComponentsDto {
  object_name: string | null;
  street: string | null;
  postcode: string | null;
  city: string | null;
  region: string | null;
  country: string | null;
}

/** Event Settings "Location" tab — full address, map coordinates/zoom, and directions/
 * accessibility notes for an event's venue. The single source of truth for an event's
 * location (no separate Basic Information field). */
export interface EventLocationDto {
  /** Short display name (e.g. "National Stadium") - the single source of truth for an
   * event's location, replacing the old Basic Information "Location" field. */
  venue_name: string | null;
  formatted_address: string | null;
  latitude: number | null;
  longitude: number | null;
  map_zoom: number;
  directions_text: string | null;
  accessibility_text: string | null;
  /** e.g. "nominatim" once set via a geocoding search result; null after a manual pin drag,
   * a manually typed coordinate, or "Clear map location" — see event-location-routes.ts. */
  geocoding_provider: string | null;
  geocoded_at: string | null;
  address_components: AddressComponentsDto | null;
  /** Manual Google Maps deep link when the pin-built URL is wrong; null = build from coords. */
  google_maps_url_override: string | null;
  /** Manual Apple Maps deep link when the pin-built URL is wrong; null = build from coords. */
  apple_maps_url_override: string | null;
  /** Venue identifiers/opening times exposed as Wallet field-mapping placeholders - only reach a
   * pass once an admin maps them in Event Settings -> Wallet. */
  venue_room: string | null;
  venue_entrance: string | null;
  venue_entrance_door: string | null;
  venue_entrance_gate: string | null;
  venue_entrance_portal: string | null;
  venue_phone_number: string | null;
  /** Apple Maps' own place identifier - admin-entered, cannot be derived automatically. */
  venue_place_id: string | null;
  /** Access-point opening times, "HH:MM" wall-clock strings tied to the event's single date. */
  venue_open_time: string | null;
  venue_close_time: string | null;
  doors_open_time: string | null;
  gates_open_time: string | null;
  box_office_open_time: string | null;
  parking_lots_open_time: string | null;
  fan_zone_open_time: string | null;
}

export interface SaveEventLocationBody
  extends Pick<
    EventLocationInput,
    | "google_maps_url_override"
    | "apple_maps_url_override"
    | "venue_room"
    | "venue_entrance"
    | "venue_entrance_door"
    | "venue_entrance_gate"
    | "venue_entrance_portal"
    | "venue_phone_number"
    | "venue_place_id"
    | "venue_open_time"
    | "venue_close_time"
    | "doors_open_time"
    | "gates_open_time"
    | "box_office_open_time"
    | "parking_lots_open_time"
    | "fan_zone_open_time"
  > {
  /** Omit = unchanged; `null` (or "" for text fields) clears it. */
  venue_name?: string | null;
  formatted_address?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  map_zoom?: number | null;
  directions_text?: string | null;
  accessibility_text?: string | null;
  address_components?: AddressComponentsDto | null;
  /** Only meaningful alongside a latitude/longitude change for stamping a provider; send `null`
   * without a coordinate change to clear stale Verified provenance (e.g. free-text venue rename).
   * Omit for a manual pin move so the server clears provenance via the coordinate-change path. */
  geocoding_provider?: string | null;
}

export interface GeocodingResultDto {
  /** Localized place/POI name (e.g. "Mossgate Congress Centre") when the match is a named
   * venue rather than a bare address - absent for plain street-address matches. */
  name?: string;
  formatted_address: string;
  latitude: number;
  longitude: number;
  provider: string;
  components?: AddressComponentsDto;
}

export interface GeocodingSearchResponse {
  results: GeocodingResultDto[];
  /** False when the organisation has no Support contact configured — Nominatim's usage policy
   * asks for an identifiable contact; search still works, the UI just shows a hint. */
  contact_configured: boolean;
}

export interface GeocodingReverseResponse {
  /** Null when the coordinate has no OSM coverage. */
  result: GeocodingResultDto | null;
  contact_configured: boolean;
}

export interface GeocodingTimezoneResponse {
  /** Primary IANA timezone for the pin, or null when geo-tz has no match. */
  timezone: string | null;
}

export interface MapTileConfigDto {
  enabled: boolean;
  tile_url: string;
  attribution: string;
  max_zoom: number;
  /** Same flag as GeocodingSearchResponse.contact_configured — loaded with the map config
   * so the Location tab can show the Support-contact notice before any search runs. */
  contact_configured: boolean;
}

/** Organisation Settings → External services (ADR 0040). */
export type WeatherProviderId = "openmeteo" | "metno";

export interface ExternalServicesWeatherDto {
  enabled: boolean;
  provider: WeatherProviderId;
  base_url: string;
  api_key: { configured: boolean; source: "organization" | "none" };
  attribution: string;
  attribution_url: string;
  commercial_notice: string;
  horizon_days: number;
  contact_configured: boolean;
}

export interface ExternalServicesMapsDto {
  enabled: boolean;
  tile_url: string;
  attribution: string;
  max_zoom: number;
  geocoding_provider: string;
  geocoding_base_url: string;
}

export interface ExternalServicesResponse {
  weather: ExternalServicesWeatherDto;
  maps: ExternalServicesMapsDto;
}

export interface SaveWeatherSettingsBody {
  enabled?: boolean;
  provider?: WeatherProviderId;
  baseUrl?: string | null;
  apiKey?: string | null;
}

/** GET /api/admin/registration/turnstile: the Cloudflare Turnstile keys of guest registration. The
 * secret key is write-only, so only whether one is saved comes back. `ready` means both keys are
 * saved and readable, `incomplete` that one is missing, `unreadable` that a saved secret cannot be
 * decrypted (the ENCRYPTION_KEY changed). */
export type RegistrationTurnstileStatus = "ready" | "incomplete" | "unreadable";

export interface RegistrationTurnstileDto {
  site_key: string | null;
  secret_set: boolean;
  status: RegistrationTurnstileStatus;
  bot_protection: RegistrationBotProtection;
}

/** Whether the guest form has a bot check at all: `required` (the default; the link and the password need the keys) or `not_used`
 * (for an organisation that runs the form inside its own network or without Cloudflare). Only a superadmin sets it. */
export type RegistrationBotProtection = "required" | "not_used";

/** `null` clears a key, a string sets it, leaving a key out keeps it; `bot_protection` changes the mode. */
export interface SaveRegistrationTurnstileBody {
  site_key?: string | null;
  secret_key?: string | null;
  bot_protection?: RegistrationBotProtection;
}

/** GET /api/admin/registration/sso-provider: the addresses an identity provider must list as allowed redirects for the guests' company
 * SSO. `redirect_uri` is the instance's, built from the address of the instance; null while the instance has none. Which provider an
 * event uses is the event's own setting (`RegistrationSettingsDto`). Superadmin only. */
export interface RegistrationReturnAddressesDto {
  redirect_uri: string | null;
  /** Every return address to list at the provider: the instance's first, then one for each event with an own address of its own that
   * uses the company SSO, verified or not (`verified` says which). */
  redirect_uris: RegistrationRedirectUriDto[];
}

/** One return address of the company SSO. */
export interface RegistrationRedirectUriDto {
  uri: string;
  host: "instance" | "event_domain";
  verified: boolean;
}

/** One legal text of an event (`/api/admin/events/:eventId/legal-documents`): the privacy notice, the event
 * terms or an extra consent. `ref` names it in the address (`privacy-notice`, `event-terms`, `consent-<key>`). */
export interface LegalDocumentDto {
  id: string;
  ref: string;
  kind: LegalDocumentKind;
  /** The consent key; null for the privacy notice and the terms. */
  key: string | null;
  title: string;
  published: boolean;
  published_at: string | null;
  updated_at: string;
  /** When the title or the text last changed; publishing and withdrawing do not move it. A draft is compared with it. */
  content_updated_at: string;
  /** The page a guest reads. It answers 404 until the text is published. */
  public_path: string;
  /** True for the privacy notice, the terms and a consent the event asks for. */
  required: boolean;
}

/** One text with its cleaned HTML, which can differ from what was sent. */
export interface LegalDocumentWithContentDto extends LegalDocumentDto {
  content_html: string;
}

/** The limits an editor keeps to, from the server. */
export interface LegalDocumentLimitsDto {
  title_chars: number;
  content_chars: number;
  consents: number;
}

/** A text that registration still needs published before it can be turned on. */
export interface LegalDocumentMissingDto {
  ref: string;
  kind: LegalDocumentKind;
  key: string | null;
}

/** GET /api/admin/events/:eventId/legal-documents */
export interface LegalDocumentsListResponse {
  items: LegalDocumentDto[];
  missing: LegalDocumentMissingDto[];
  limits: LegalDocumentLimitsDto;
}

/** PUT /api/admin/events/:eventId/legal-documents/:ref */
/** What cleaning takes out of a pasted text, per kind; the server's `describeLegalHtmlLoss`. */
export type LegalHtmlLossKind = "tables" | "images" | "embedded_content" | "formatting" | "links";

export interface LegalHtmlLossDto {
  kind: LegalHtmlLossKind;
  count: number;
}

/** The cleaned HTML of a pasted text and what was removed from it; nothing is stored. */
export interface LegalHtmlPreviewDto {
  content_html: string;
  removed: LegalHtmlLossDto[];
}

export interface SaveLegalDocumentBody {
  title: string;
  content_html: string;
}

/** The autosaved copy of a text that is being written, kept on the server (`…/legal-documents/:ref/draft`). */
export interface LegalDocumentDraftDto {
  ref: string;
  title: string;
  /** The cleaned HTML; may be blank. */
  content_html: string;
  /** `content_updated_at` of the saved text the draft was written over; null for a text not saved yet. */
  base_content_at: string | null;
  updated_at: string;
  /** True when the caller wrote the last change; false when another member of the staff did. */
  by_me: boolean;
  /** Who wrote the last change; null when that account is gone. */
  by_name: string | null;
  /** The IANA zone of the writer's browser, null when it was not sent. */
  time_zone: string | null;
  /** Counts the writes of the copy; the next write sends it back as `base_revision`. */
  revision: number;
  /** Identifies the copy itself: a copy deleted and written anew has another one. */
  draft_id: string;
}

export interface SaveLegalDraftBody extends SaveLegalDocumentBody {
  base_content_at: string | null;
  /** The `revision` of the copy this editor last saw; null when it saw none. A newer copy answers a conflict. */
  base_revision: number | null;
  /** The `draft_id` of that copy; null when it saw none. */
  base_draft_id: string | null;
  /** Set on the write sent as the page closes. */
  leave?: boolean;
  /** Names this open editor (one per tab); `leave` is honoured only after this editor's own writes. */
  editor_id?: string;
}

/** The mail a request was last queued, as a row of the request list shows it (`last_mail`). */
export interface RegistrationMailBriefDto {
  template_name: RegistrationMailTemplateName;
  status: EmailDeliveryStatus;
  /** True while the worker still tries a failed mail again by itself. */
  retryable: boolean | null;
  /** True when staff may send it again. */
  can_retry: boolean;
}

/** One guest's request to join an event (`GET /api/admin/events/:eventId/registrations`). Without the answers and the companions. */
/** What a request says of its guest and where it stands: the head the list and the full record have in common. */
export interface RegistrationHeadDto {
  id: string;
  first_name: string;
  last_name: string;
  email: string;
  company: string | null;
  department: string | null;
  status: RegistrationStatus;
  created_at: string;
}

export interface RegistrationListItemDto extends RegistrationHeadDto {
  /** The people the guest brings; each takes a seat. */
  companions_count: number;
  /** The IANA time zone of the guest's browser, for the guest's own clock under the time of the request; null when the event did not keep it. */
  time_zone: string | null;
  /** The mail queued last for this request; null when none was queued. */
  last_mail: RegistrationMailBriefDto | null;
}

/** GET /api/admin/events/:eventId/registrations: one page of the requests, oldest first, and how many match in all. */
export interface RegistrationListDto {
  items: RegistrationListItemDto[];
  /** The requests that match the filter, over all pages. */
  total: number;
  page: number;
  pageSize: number;
  /** The name of the requests a filter selects over all pages, which deleting by filter sends back; null without a filter, and for a filter that selects more than one deletion may take. */
  selection_digest: string | null;
}

/** GET /api/admin/events/:eventId/registrations/counts: what the tab, its filter and the Overview show. */
export interface RegistrationCountsDto {
  /** The event's registration mode; null while registration is off. */
  mode: RegistrationMode | null;
  by_status: Record<RegistrationStatus, number>;
  /** Requests that wait for a decision. The waiting list is counted apart. */
  needs_decision: number;
  /** When the oldest of them came in (ISO), or null when none waits. */
  oldest_waiting_at: string | null;
}

/** The checks that decide whether an event may have registration on. The server holds the list (`READINESS_KEYS` in
 * `apps/web/src/registration/readiness.ts`), and a test keeps the words of each key (`registration/accessReadiness.ts`) equal to it. */
export type RegistrationReadinessKey =
  | "access_method"
  | "bot_protection"
  | "bot_protection_not_used"
  | "identity_provider"
  | "password"
  | "legal_documents"
  | "form_questions"
  | "required_fields"
  | "mail_provider"
  | "instance_url"
  | "event_not_archived"
  | "event_not_ended";

/** One check: a fixed key and whether it is met. Never a sentence, so the words are the screen's own. */
export interface RegistrationReadinessCheckDto {
  key: RegistrationReadinessKey;
  ok: boolean;
}

/** A question the guest form asks (the ones the organiser wrote), as the form draws it. */
export interface RegistrationPublicFieldDto {
  key: string;
  label: string;
  type: EventCustomFieldType;
  required: boolean;
}

/**
 * GET and PUT /api/admin/events/:eventId/registration/settings: how guests may register for the event, with whether it is ready
 * for registration to be on. `password_set` says whether an event password is stored and nothing else: the password is never
 * sent back, not even its length. `guest_url` is null while the instance has no address.
 */
export interface RegistrationSettingsDto {
  /** Null while registration is off. */
  mode: RegistrationMode | null;
  /** None or one way in. The server may hold a way this screen does not offer; it counts as no choice. */
  access_methods: RegistrationAccessMethod[];
  /** `not_used` when a superadmin switched the bot check off for the organisation, so the link and password forms have none. */
  bot_protection: "required" | "not_used";
  waitlist_enabled: boolean;
  verify_email: boolean;
  max_companions: number;
  ask_company: boolean;
  ask_department: boolean;
  consent_keys: string[];
  /** The bot check of the link and password forms of this event, on by default; it counts only while `bot_protection` is `required`. Only a
   * superadmin changes it. */
  bot_protection_enabled: boolean;
  /** A new request keeps where it came from: the guest's time zone, the approximate place of the IP address and the address itself. */
  keep_origin: boolean;
  /** An accepted guest gets the ticket in the mail that accepts them (on), or an acceptance mail now and the ticket later (off). */
  ticket_with_acceptance: boolean;
  /** The company SSO only: the one claim of the identity provider's token that a guest must hold (for example `tid`), or
   * null for no restriction. Sent and saved together with `sso_claim_values`. */
  sso_claim_name: string | null;
  /** The values of that claim that may register, exactly as the provider sends them. Empty for no restriction. */
  sso_claim_values: string[];
  /** The company SSO only: the id of the identity provider guests of this event sign in with, or null while none is chosen
   * (and always null for another way in). */
  sso_provider_id: string | null;
  /** The company SSO only: for each field of the form that can take its value from the company account, the claim of the provider it is
   * filled from, or null when the guest types it. Always null for another way in. */
  sso_first_name_claim: string | null;
  sso_last_name_claim: string | null;
  sso_company_claim: string | null;
  sso_department_claim: string | null;
  /** The provider the event chose, with its name, kind and state; null while none is chosen. A provider that was deleted
   * (or is not an OIDC one) has no name and no kind. */
  sso_provider: EventSsoProviderDto | null;
  /** What an event may choose for the company SSO: the enabled OIDC providers. Id, name and kind only. */
  sso_providers: Array<{ id: string; display_name: string; kind: "entra" | "google" | "generic" }>;
  password_set: boolean;
  guest_url: string | null;
  /** The host name of this instance (where an own address is pointed), or null while it has no address. */
  instance_host: string | null;
  /** The event's own address for guests and how it stands; null while the event has none. A superadmin sets it (`CustomDomainDto`). */
  own_address: RegistrationOwnAddressDto | null;
  readiness: RegistrationReadinessCheckDto[];
  public_fields: RegistrationPublicFieldDto[];
  /** The footer of this event's guest pages and registration mails: its own, or null while it follows the organisation's (`organisation_footer`). */
  guest_footer: GuestFooter | null;
  /** What the organisation says at the bottom of the guest pages, which the event follows while `guest_footer` is null. Read only here. */
  organisation_footer: GuestFooter;
  /** The name of the organisation: what a footer text may call {organisation}. */
  organisation_name: string;
}

/** The identity provider an event chose for the company SSO. `state`: `ready` (enabled), `disabled` (switched off: the form stays
 * closed) or `missing` (deleted, or not an OIDC provider: no name, no kind). */
export interface EventSsoProviderDto {
  id: string;
  state: "ready" | "disabled" | "missing";
  display_name: string | null;
  kind: "entra" | "google" | "generic" | null;
  /** The claims the event may fill the fields of its form from: the provider's claims for a person's name, then its extra claims. */
  claims: EventSsoClaimDto[];
}

/** A claim an event may fill a field of its form from: its name in the token, the name a person reads, and where it comes from. */
export interface EventSsoClaimDto {
  claim: string;
  label: string;
  kind: "standard" | "extra";
}

/** How the event's own address for guests stands, for every administrator of the event to read. `verified`: a check found it
 * working once, so guests' links use it; a later failure only warns (`status` `failing`). `check_result` is why, null before the
 * first check. */
export interface RegistrationOwnAddressDto {
  domain: string;
  status: CustomDomainStatus;
  check_result: CustomDomainCheckResult | null;
  verified: boolean;
  /** When the last check ran (UTC instant), null before the first. */
  checked_at: string | null;
}

/** GET and PUT /api/admin/events/:eventId/registration/custom-domain, and POST .../custom-domain/check: the address and what the last
 * check found. Superadmin only. */
export interface CustomDomainDto {
  custom_domain: string | null;
  custom_domain_status: CustomDomainStatus;
  custom_domain_check_result: CustomDomainCheckResult | null;
  custom_domain_verified_at: string | null;
  custom_domain_checked_at: string | null;
}

/** PUT of the settings: a part of them, and only the part that changed. An unknown key is refused (400). */
export interface SaveRegistrationSettingsBody {
  mode?: RegistrationMode | null;
  access_methods?: Array<"link" | "password" | "sso">;
  waitlist_enabled?: boolean;
  verify_email?: boolean;
  max_companions?: number;
  ask_company?: boolean;
  ask_department?: boolean;
  consent_keys?: string[];
  /** A superadmin only (403 `bot_protection_superadmin_only`). */
  bot_protection_enabled?: boolean;
  keep_origin?: boolean;
  ticket_with_acceptance?: boolean;
  /** The footer of this event's guest pages and registration mails, or `null` to follow the organisation's. A text that breaks the rules is a 422
   * (`guest_footer_too_long`, `guest_footer_unknown_variable`, `guest_footer_forbidden_character`). Any administrator of the event may change it. */
  guest_footer?: GuestFooter | null;
  /** Sent together with `sso_claim_values`: both set, or `null` and `[]` to remove the restriction. A restriction for an event
   * whose way in is not the company SSO is refused (422 `sso_claim_needs_sso`). Only a superadmin may change it (403
   * `sso_claim_superadmin_only`). */
  sso_claim_name?: string | null;
  sso_claim_values?: string[];
  /** The company SSO only: the id of an enabled identity provider, or `null` to remove the choice. Refused for another way in
   * (422 `sso_provider_needs_sso`) and for a provider that is unknown, off or not OIDC (422 `sso_provider_not_available`). Only a
   * superadmin may change it (403 `sso_provider_superadmin_only`), and only a superadmin changes `access_methods` (403
   * `access_method_superadmin_only`); a value sent as it already is, is no change. */
  sso_provider_id?: string | null;
  /** The company SSO only: the claim of the provider a field of the form is filled from, or `null` for none (the guest types it). A new claim
   * must be one the event's provider lists (422 `sso_field_claim_not_available`), and is refused for another way in (422
   * `sso_field_claim_needs_sso`). The administrator of the event picks them. */
  sso_first_name_claim?: string | null;
  sso_last_name_claim?: string | null;
  sso_company_claim?: string | null;
  sso_department_claim?: string | null;
  /** The provider the screen showed (`sso_provider_id` of the settings it read). When it differs from the one stored, nothing is saved
   * (409 `sso_provider_changed`); left out, no check is made. */
  expected_sso_provider_id?: string | null;
}

/** What the request list is asked for; a left-out filter selects every request. */
export interface RegistrationListParams {
  status?: RegistrationStatus;
  /** One of REGISTRATION_AGE_OPTIONS: only requests made more than this long ago. */
  olderThan?: string;
  /** Words of a name or an address. */
  q?: string;
  page: number;
  pageSize: number;
}

/** One email of a request's history, as the detail lists it. */
export interface RegistrationMailDto extends RegistrationMailBriefDto {
  id: string;
  attempts: number;
  queued_at: string;
  attempted_at: string | null;
  sent_at: string | null;
  /** A short code for why the email did not go out, never the text of an exception. */
  error_code: string | null;
  /** The sentence the worker stored for that code. */
  error: string | null;
}

/** The person a guest brings: a name and their answers. */
export interface RegistrationCompanionDto {
  name: string;
  custom_data: Record<string, unknown> | null;
}

/** Where a request came from (`keep_origin` of the event). Personal data of the guest. */
export interface RegistrationOriginDto {
  /** The address the request came from. */
  ip: string | null;
  /** The IANA time zone of the guest's browser. */
  time_zone: string | null;
  /** The ISO country code of the address. */
  country: string | null;
  /** The region of the address, when the GeoIP data of the instance carries one. */
  region: string | null;
}

/** GET /api/admin/events/:eventId/registrations/:id: one request in full. */
export interface RegistrationDetailDto extends RegistrationHeadDto {
  /** The answers as they were stored, by the key of the field they answer. */
  custom_data: Record<string, unknown> | null;
  companions: RegistrationCompanionDto[];
  email_verified_at: string | null;
  /** Set while the request waits for the guest to confirm the address. */
  confirm_expires_at: string | null;
  /** When the terms were accepted. */
  accepted_at: string | null;
  /** The key of each extra consent to the time it was given. */
  consents: Record<string, string>;
  decided_at: string | null;
  /** The staff member who decided; null for an automatic decision or none yet. */
  decided_by: { id: string; name: string } | null;
  locale: string | null;
  /** Where the request came from, as far as the event kept it: every part is null when it was not kept or not known. */
  origin: RegistrationOriginDto;
  /** The attendee this request was accepted as; null for any other state. */
  attendee_id: string | null;
  /** Oldest first. */
  mails: RegistrationMailDto[];
}

/** What became of one request of an acceptance. `accepted` carries the new attendee. */
export type AcceptRegistrationResultDto =
  | { id: string; outcome: "accepted"; attendee_id: string }
  | { id: string; outcome: "already_decided" | "awaiting_email" | "already_attendee" | "gone" };

/** POST .../registrations/accept */
export interface AcceptRegistrationsDto {
  results: AcceptRegistrationResultDto[];
}

/** POST .../registrations/reject */
export interface RejectRegistrationsDto {
  results: { id: string; outcome: "rejected" | "already_decided" | "awaiting_email" | "gone" }[];
}

/** POST .../registrations/retry-mail */
export interface RetryRegistrationMailsDto {
  results: { id: string; outcome: "retried" | "not_retryable" | "gone" }[];
}

export type DeleteRegistrationResultDto =
  | { id: string; outcome: "deleted"; attendee_id?: string }
  | { id: string; outcome: "gone" };

/** POST .../registrations/delete and .../registrations/delete-by-filter */
export interface DeleteRegistrationsDto {
  results: DeleteRegistrationResultDto[];
  deleted: number;
  /** The accepted requests among them: their attendees were erased too. */
  attendees_erased: number;
  /** Erased attendees whose wallet pass is still to be deleted at the provider. */
  wallet_pending: number;
}

/** What deleting everything a filter selects sends: the filter of the list, its `total` and its `selection_digest`. */
export interface DeleteRegistrationsByFilterBody {
  status?: RegistrationStatus;
  olderThan?: string;
  q?: string;
  /** The `total` the list showed for the filter. */
  expected: number;
  /** The `selection_digest` the list gave for the filter. */
  selectionDigest: string;
}

export interface SaveMapsSettingsBody {
  enabled?: boolean;
  tileUrl?: string | null;
  attribution?: string | null;
  maxZoom?: number | null;
  geocodingProvider?: string | null;
  geocodingBaseUrl?: string | null;
}

/** POST /api/admin/external-services/weather/test (draft, no persist). */
export interface WeatherConnectionTestBody {
  provider: WeatherProviderId;
  baseUrl?: string;
  apiKey?: string;
  clearApiKey?: boolean;
}

/** POST /api/admin/external-services/maps/test (draft, no persist). */
export interface MapsConnectionTestBody {
  geocodingBaseUrl: string;
}

export type ExternalServicesConnectionTestResponse = ConnectionTestResponse & {
  latency_ms?: number;
};

export type NotificationWebhookKind = "discord" | "slack" | "generic";

export type NotificationChannelKind = "webhook" | "email" | "in_app";

export interface NotificationTypeDto {
  id: string;
  label: string;
  default_severity: string;
  available_channels: NotificationChannelKind[];
}

export interface NotificationEmailRecipientDto {
  email: string;
  description: string;
  /** Server-resolved write-time snapshot - never sent back by the client. null only for
   * legacy/corrupt data that predates these fields. */
  added_at: string | null;
  added_by_email: string | null;
  added_by_display_name: string | null;
  /** Acting admin's IANA timezone at the moment this recipient was added, when known - null for
   * legacy data or when the browser didn't report one. */
  added_by_timezone: string | null;
}

export interface NotificationSettingsResponse {
  webhook: { set: boolean; kind: NotificationWebhookKind };
  extra_email_recipients: NotificationEmailRecipientDto[];
  /** notification_type -> channels this organization has turned off for that type. Omitted type
   * or empty array = fully enabled on every channel. */
  disabled_channels: Record<string, NotificationChannelKind[]>;
  notification_types: NotificationTypeDto[];
}

export interface SaveNotificationSettingsBody {
  /** Omit to keep; empty string clears the stored webhook URL. */
  webhookUrl?: string;
  webhookKind?: NotificationWebhookKind;
  /** Whole-list replace. added_at/added_by are always server-resolved - only email+description
   * are read from this. */
  extraEmailRecipients?: Array<{ email: string; description?: string }>;
  disabledChannels?: Record<string, NotificationChannelKind[]>;
}

export interface NotificationSettingsTestChannelResult {
  ok: boolean;
  error?: string;
  /** True when this particular test click didn't exercise this channel at all (e.g. a
   * recipient row's own "Send test to X" never touches the shared webhook or in-app). */
  skipped?: boolean;
}

export interface NotificationSettingsTestResponse {
  webhook: NotificationSettingsTestChannelResult;
  email: NotificationSettingsTestChannelResult;
  in_app: NotificationSettingsTestChannelResult;
}

/** Personal (per-account) notification preferences - unlike NotificationChannelKind above, never
 * includes "webhook": it's a team-wide destination configured once per organization, not
 * personalized per user. */
export type PersonalNotificationChannelKind = "email" | "in_app";

export interface PersonalNotificationTypeDto {
  id: string;
  label: string;
  default_severity: string;
  available_channels: PersonalNotificationChannelKind[];
  /** Only keys present in available_channels are set. */
  channels: Partial<Record<PersonalNotificationChannelKind, boolean>>;
}

export interface PersonalNotificationPreferencesResponse {
  notification_types: PersonalNotificationTypeDto[];
}

export interface PatchNotificationPreferenceBody {
  notification_type: string;
  channel: PersonalNotificationChannelKind;
  enabled: boolean;
}

/** One row of the details of a message, built on the server from the same rules as the notification email. */
export interface NotificationDetailDto {
  label: string;
  value: string;
}

export interface NotificationDto {
  id: string;
  organization_name: string | null;
  notification_type: string;
  severity: string;
  title: string;
  body: string;
  /** Who made the change, how they signed in and from where, and what changed. Empty for a message with nothing more to say. */
  details: NotificationDetailDto[];
  created_at: string;
  read_at: string | null;
}

export interface NotificationsListResponse {
  notifications: NotificationDto[];
  unread_count: number;
}

export type SessionRole = "superadmin" | "admin" | "operator";
export type SettingSource = "env" | "db" | "default";

export type IpLocationKind = "internal" | "resolved" | "unknown";

/** Mirrors IpLocation from apps/web/src/rate-limit/ip-location.ts. */
export interface IpLocationDto {
  kind: IpLocationKind;
  countryCode?: string;
  /** City name, when the configured dataset resolves one (ILA_FIELDS=country,city) - absent for
   * a country-only lookup result, or when the dataset has no city entry for this specific IP. */
  city?: string;
}

export interface SessionListDto {
  id: string;
  userId: string;
  userEmail: string;
  userDisplayName: string | null;
  role: SessionRole;
  deviceLabel: string | null;
  ip: string | null;
  country: IpLocationDto;
  userAgent: string | null;
  loginAt: string;
  lastSeenAt: string;
  expiresAt: string;
  authMethod: string;
  stage: string;
  /** Signer's IANA timezone at login — null for older sessions / non-browser captures. */
  timezone: string | null;
  isCurrent: boolean;
}

export interface SessionsResponse {
  sessions: SessionListDto[];
}

export interface SecuritySettingField<T> {
  value: T;
  source: SettingSource;
}

export interface SystemSettingsDto {
  session_ttl_ms: SecuritySettingField<number>;
  operator_session_ttl_ms: SecuritySettingField<number>;
  session_idle_timeout_ms: SecuritySettingField<number>;
  operator_session_idle_timeout_ms: SecuritySettingField<number>;
  trusted_device_days: SecuritySettingField<number>;
  operator_event_day_sessions: SecuritySettingField<boolean>;
  mfa_required_roles: SecuritySettingField<string[]>;
  instance_url: SecuritySettingField<string | null>;
  csp_trusted_origins: SecuritySettingField<string[]>;
  webauthn_enabled: SecuritySettingField<boolean>;
  passkey_login_enabled: SecuritySettingField<boolean>;
  passkey_conditional_ui_enabled: SecuritySettingField<boolean>;
}

export interface PatchSystemSettingsBody {
  session_ttl_ms?: number | null;
  operator_session_ttl_ms?: number | null;
  session_idle_timeout_ms?: number | null;
  operator_session_idle_timeout_ms?: number | null;
  trusted_device_days?: number | null;
  operator_event_day_sessions?: boolean | null;
  mfa_required_roles?: string[] | null;
  instance_url?: string | null;
  csp_trusted_origins?: string[] | null;
  webauthn_enabled?: boolean | null;
  passkey_login_enabled?: boolean | null;
  passkey_conditional_ui_enabled?: boolean | null;
}

export interface RoleAssignmentDto {
  id: string;
  role: string;
  scope_type: string;
  scope_id: string | null;
  is_oidc: boolean;
}

export interface UserIdentityDto {
  id: string;
  provider_display_name: string;
  provider_type: string;
}

export interface UserListItemDto {
  id: string;
  email: string;
  display_name: string | null;
  phone_country_code: string | null;
  phone_number: string | null;
  is_active: boolean;
  must_change_password: boolean;
  created_at: string;
  last_login_at: string | null;
  active_sessions_count: number;
  has_mfa: boolean;
  has_sso: boolean;
  /** Every identity provider this user is linked to (SSO/OIDC and Cloudflare Access alike —
   * both are ExternalIdentity rows, distinguished only by their provider's own type). Empty
   * when has_sso is false. */
  external_identities: UserIdentityDto[];
  roles: RoleAssignmentDto[];
}

export interface UserListResponse {
  users: UserListItemDto[];
  total: number;
  page: number;
  pageSize: number;
}

/** Instance-wide counts for the Users & roles KPI tiles (GET /api/admin/users/stats). */
export interface UserStatsDto {
  total: number;
  active: number;
  /** Users with a local password and a confirmed MFA method — two-factor coverage is only
   * meaningful for accounts that have a password login path to protect. Compare against
   * `password_users`, not `total` or `total - sso` (a hybrid password+SSO account still has a
   * password to protect, so it's included in both this and `password_users`, unlike `sso`). */
  mfa: number;
  /** Users with a local password set - the denominator for the two-factor coverage KPI. */
  password_users: number;
  sso: number;
  active_sessions: number;
  active_sessions_users: number;
}

export interface CreateAdminUserBody {
  email: string;
  password: string;
  display_name?: string | null;
  phone_country_code?: string | null;
  phone_number?: string | null;
  must_change_password?: boolean;
}

export interface PatchAdminUserBody {
  is_active?: boolean;
  display_name?: string | null;
  email?: string;
  phone_country_code?: string | null;
  phone_number?: string | null;
}

export interface GrantUserRoleBody {
  role: string;
  scope_type: string;
  scope_id?: string | null;
}

export interface ResetUserPasswordBody {
  new_password: string;
  /** Actor's own TOTP/recovery code - required by the server only when resetting another
   * superadmin's password (see actorMustStepUpForReset in apps/web/src/admin/users-routes.ts). */
  code?: string;
}

export interface UnlinkUserExternalIdentityBody {
  new_password: string;
}

export interface RoleAssignmentListItemDto {
  id: string;
  user_id: string;
  user_email: string;
  user_display_name: string | null;
  role: string;
  scope_type: string;
  scope_id: string | null;
  is_oidc: boolean;
  granted_at: string;
  event: {
    id: string;
    title: string;
    slug: string;
    organization_id: string;
  } | null;
  organization: {
    id: string;
    name: string;
  } | null;
}

export interface RoleAssignmentsListResponse {
  assignments: RoleAssignmentListItemDto[];
  total: number;
  page: number;
  pageSize: number;
}

export type SetupCheckKey = "database" | "redis" | "encryption" | "base_url";

export interface SetupCheckResult {
  ok: boolean;
  detail: string;
  warn?: boolean;
  /** Only set by the `database` check — distinguishes a connection failure from "connected
   * but can't confirm migrations are current" (see SystemStatus.tsx's PLAIN_DETAIL). */
  reason?: "unreachable" | "migrations_pending" | "base_url_env_unset";
}

export interface SetupChecksResponse {
  checks: Record<SetupCheckKey, SetupCheckResult>;
  /** Background worker heartbeat — a sibling of `checks`, not a wizard-gating key (see
   * `SetupCheckKey`'s scope), shown only on the topbar pill (SystemStatus.tsx). */
  worker: SetupCheckResult;
}

export type HealthDetailDto = { key: string; value: string };

export type HealthCheckRowDto = {
  id: string;
  label: string;
  status: HealthRowStatus;
  summary: string;
  details: HealthDetailDto[];
};

export type HealthGroupDto = {
  id: "core" | "external";
  label: string;
  subtitle: string;
  status: HealthOverallStatus;
  checks: HealthCheckRowDto[];
};

/** GET /api/admin/health and POST /api/admin/health/live payload. */
export type HealthReportDto = {
  generated_at: string;
  version: string;
  commit: string;
  overall: HealthOverallStatus;
  groups: HealthGroupDto[];
};

export type SetupOrgBrandingDto = {
  org_name: string | null;
  /** What the guest pages and the registration mails say at the bottom: its own text (null is the default sentence, "" no line) and the Powered by switch. */
  guest_footer: GuestFooter;
} & LogoPersistenceDto;

export type PatchSetupOrgBrandingBody = {
  org_name?: string;
  guest_footer?: GuestFooter;
} & Partial<LogoPersistenceDto>;

export interface SetupSupportContactDto {
  support_contact_name: string | null;
  support_contact_email: string | null;
}

export interface PatchSetupSupportContactBody {
  support_contact_name?: string;
  support_contact_email?: string;
}

/** One row from GET /api/admin/audit-log. */
export interface AuditLogEntryDto {
  id: string;
  action_type: string;
  actor_user_id: string;
  actor_email: string | null;
  actor_display_name: string | null;
  actor_timezone: string | null;
  ip: string | null;
  country: IpLocationDto;
  metadata: Record<string, unknown> | null;
  created_at: string;
}

/** Paginated admin audit log list response. */
export interface AuditLogResponse {
  entries: AuditLogEntryDto[];
  total: number;
  page: number;
  pageSize: number;
}

/** One row from GET /api/admin/security-audit-log — durable auth/security event trail (issue
 * #473), distinct from AuditLogEntryDto's admin mutations above. No org scoping (instance-wide
 * auth events); `user_id`/`user_email`/`user_display_name` are all null for enumeration-safe
 * rows (failed logins, access-denied with no session). */
export interface SecurityAuditLogEntryDto {
  id: string;
  event_type: string;
  user_id: string | null;
  user_email: string | null;
  user_display_name: string | null;
  ip: string | null;
  country: IpLocationDto;
  /** Actor's IANA timezone at the event — null for older rows, bots, or non-browser captures. */
  actor_timezone: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
}

/** Paginated security audit log list response. */
export interface SecurityAuditLogResponse {
  entries: SecurityAuditLogEntryDto[];
  total: number;
  page: number;
  pageSize: number;
}

/** One row from GET /api/admin/system-logs. */
export interface SystemLogEntryDto {
  id: number;
  ts: string;
  level: "info" | "warn" | "error";
  source: "api" | "db" | "cache" | "mail" | "admin" | "security" | "worker" | "wallet" | "external";
  message: string;
  fields?: Record<string, unknown>;
}

/** Live-tail response for the System logs panel - not paginated like the audit log; `cursor`
 * is the buffer's high-water mark, pass it back as `since` on the next poll. */
export interface SystemLogResponse {
  entries: SystemLogEntryDto[];
  cursor: number;
}

export interface AccountRoleDto {
  id: string;
  role: string;
  scope_type: string;
  scope_id: string | null;
  scope_label: string | null;
  is_oidc: boolean;
}

/** "platform" = passkey (Touch ID/Windows Hello/password manager); "cross-platform" = security
 * key (USB/NFC/BLE FIDO2 device) - mirrors packages/auth's WebauthnAttachment. */
export type WebauthnAttachment = "platform" | "cross-platform";

export interface AccountMfaMethodDto {
  type: string;
  confirmed: boolean;
  last_used_at: string | null;
  /** WebAuthn-only fields (see handleGetAccount) - absent on totp/recovery rows, since only
   * webauthn can have several rows that need telling apart. */
  id?: string;
  label?: string | null;
  attachment?: WebauthnAttachment;
  /** The actual WebAuthn credential ID (base64url) - distinct from `id` (this row's own
   * UserMfaMethod primary key, used to target removal). Needed for the WebAuthn Signal API,
   * which the browser/authenticator can only match against the credential ID it actually issued. */
  credential_id?: string | null;
}

export interface AccountExternalIdentityDto {
  id: string;
  provider_id: string;
  provider_display_name: string;
  provider_type: "oidc" | "cloudflare_access";
  linked_at: string;
}

export interface AccountAvailableIdentityProviderDto {
  id: string;
  display_name: string;
}

export interface AccountDto {
  id: string;
  email: string;
  display_name: string | null;
  preferred_locale: string | null;
  preferred_time_format: PreferredTimeFormat | null;
  is_active: boolean;
  must_change_password: boolean;
  has_local_password: boolean;
  phone_country_code: string | null;
  phone_number: string | null;
  roles: AccountRoleDto[];
  mfa_methods: AccountMfaMethodDto[];
  external_identities: AccountExternalIdentityDto[];
  available_identity_providers: AccountAvailableIdentityProviderDto[];
  webauthn_enabled: boolean;
  trusted_devices_count: number;
}

export interface PatchAccountProfileBody {
  display_name?: string;
  preferred_locale?: string | null;
  preferred_time_format?: PreferredTimeFormat | null;
  phone_country_code?: string | null;
  phone_number?: string | null;
}

/** A step-up proof: a TOTP/recovery code, or a signed WebAuthn assertion - mirrors the backend's
 * own `stepUpProofFields` (account-routes.ts). Callers set at most one of the two. */
export interface StepUpProofBody {
  code?: string;
  webauthn?: { response: AuthenticationResponseJSON };
}

export interface PatchAccountPasswordBody extends StepUpProofBody {
  current_password: string;
  new_password: string;
  new_password_confirm: string;
}

export interface DeleteAccountExternalIdentityBody extends StepUpProofBody {
  new_password: string;
  current_password?: string;
}

export interface PatchAccountPasswordResponse {
  sessions_revoked: number;
}

export interface MfaEnrollResponse {
  otpauthUri: string;
  backupCodes: string[];
  backupCodesAlreadyShown: boolean;
}

export interface ConfirmMfaTotpBody {
  code: string;
  /** Proof from an existing method, required when the account already has one. */
  step_up?: StepUpProofBody;
}

export interface ResetMfaBody extends StepUpProofBody {
  password: string;
}

export interface ResetMfaResponse {
  ok: true;
  sessions_revoked: number;
}

export interface WebauthnRegisterBeginBody {
  attachment: WebauthnAttachment;
}

export interface WebauthnRegisterBeginResponse {
  options: PublicKeyCredentialCreationOptionsJSON;
}

export interface WebauthnRegisterFinishBody {
  attachment: WebauthnAttachment;
  label?: string;
  response: RegistrationResponseJSON;
  /** Proof from an existing method, required when the account already has one. */
  step_up?: StepUpProofBody;
}

export interface WebauthnRegisterFinishResponse {
  ok: true;
  id: string;
  backupCodes: string[];
}

/** One row from GET /api/account/mfa/webauthn - not currently consumed by the UI (which derives
 * the same data from AccountDto.mfa_methods, already loaded via loadAccount()), kept for API
 * completeness alongside the other three webauthn client functions. */
export interface WebauthnCredentialDto {
  id: string;
  label: string | null;
  attachment: WebauthnAttachment;
  confirmedAt: string | null;
  lastUsedAt: string | null;
}

export interface WebauthnCredentialsResponse {
  credentials: WebauthnCredentialDto[];
}

export interface WebauthnAssertBeginResponse {
  options: PublicKeyCredentialRequestOptionsJSON;
}

/** GET /api/account/mfa/backup-codes response - status of the current backup-code batch. Codes
 * themselves are never retrievable after initial display (only an argon2id hash is stored), so
 * this is the only account-level view of the batch other than regenerating it outright. */
export interface BackupCodesStatusResponse {
  total: number;
  remaining: number;
}

export interface RegenerateBackupCodesResponse {
  ok: true;
  codes: string[];
}

export interface EventContactDto {
  id: string;
  name: string;
  role: string | null;
  phone: string | null;
  email: string | null;
  note: string | null;
  sort_order: number;
}

export interface EventResourceDto {
  id: string;
  title: string;
  type: "link" | "file";
  url: string;
  description: string | null;
  sort_order: number;
}

export interface EventRecentActivityEntry {
  id: string;
  type:
    | "checkin"
    | "mail_bounced"
    | "mail_failed"
    | "mail_resent"
    | "import"
    | "attendee_added"
    | "item_issued"
    | "item_returned"
    | "item_revoked";
  tone: "ok" | "warn" | "error" | "info" | "muted";
  attendee_name?: string | null;
  /** Links the entry to the attendee's detail view; null for entries with no single attendee
   * (import batches). */
  attendee_id: string | null;
  message: string;
  occurred_at: string;
  /** IANA zone the acting admin's browser reported at write time, when captured. A missing zone
   * shows the time in UTC (formatActorTime). */
  actor_timezone?: string | null;
}

export interface EventOverviewDto {
  event: {
    id: string;
    title: string;
    slug: string;
    date: string;
    timezone: string;
    location: string | null;
    capacity: number | null;
    archived_at: string | null;
    organization_id: string;
    pinned_note: string | null;
  };
  attendee_count: number;
  /** Seats the event holds, which is what its limit is compared with; `attendee_count` is the number of heads. */
  seats_in_use: number;
  admitted_count: number;
  /** Companions let in with their guests; the people on site are `admitted_count` plus this. */
  companions_admitted: number;
  email_sent: number;
  email_failed: number;
  email_bounced: number;
  email_queued: number;
  requirements_count: number;
  checkin_staff_count: number;
  attendees_with_ticket: number;
  last_check_in_at: string | null;
  busiest_hour: { hour: string; count: number } | null;
  /** Active attendees whose wallet pass was ever confirmed installed; null when the event offers no wallet platform. */
  wallet_installed: number | null;
  recent_activity: EventRecentActivityEntry[];
  contacts: EventContactDto[];
  resources: EventResourceDto[];
}

export interface EventReportsResponse {
  timezone: string;
  event: {
    id: string;
    title: string;
    date: string;
    capacity: number | null;
  };
  summary: {
    total_attendees: number;
    admitted: number;
    no_shows: number;
    admission_rate_pct: number;
    peak_hour: string | null;
    peak_hour_count: number;
    /** Companions let in with their guests; the people on site are `admitted` plus this. */
    companions_admitted: number;
  };
  by_hour: Array<{ hour: string; count: number }>;
  /** One row per configured ticket type (catalog order), plus a trailing `key: null` "(none)"
   * row when any attendee has no type set (batch 04 / #387). */
  by_ticket_type: Array<{
    key: string | null;
    type: string;
    color: TicketTypeColor;
    total: number;
    admitted: number;
    admission_pct: number;
  }>;
  admission_log: Array<{
    attendee_id: string;
    name: string;
    email: string;
    ticket_type: string | null;
    admitted_at: string;
    /** Attendee.admitted_by, resolved - null covers the legacy/emergency bearer check-in path or
     * a row written outside the normal admit write path. */
    operator_user_id: string | null;
    operator_display_name: string | null;
    operator_email: string | null;
    /** Session.device_label at check-in time - secondary to operator_*, since it's a
     * self-declared, optional session attribute (an admin-role check-in never sets one). */
    device_id: string | null;
    items: string[];
  }>;
  admission_log_truncated: boolean;
  admission_log_total: number;
  /** Only buckets with at least one admitted attendee - zero-fill the full RsvpStatus set from
   * RSVP_LABELS' own order when rendering. `status` is a free-form String column server-side
   * (see reports-routes.ts), not narrowed to RsvpStatus - a value outside the 5 known statuses
   * is possible (legacy/orphaned data) and the renderer buckets those separately. */
  by_rsvp_status: Array<{ status: string; count: number }>;
  by_checkin_method: Array<{ method: "scan" | "manual"; count: number }>;
  /** Sorted by count descending server-side (a ranked leaderboard, not a fixed-order status set
   * like the two breakdowns above). */
  by_operator: Array<{
    operator_user_id: string | null;
    operator_display_name: string | null;
    operator_email: string | null;
    count: number;
  }>;
}

/** Mirrors `@admitto/shared`'s `EventWalletReportsResponse` except `by_ticket_type[].color` is
 * narrowed to `TicketTypeColor` for the frontend's own swatch lookup (the backend only knows it
 * as a plain string). Derived so the two can't drift. */
export interface EventWalletReportsResponse extends Omit<EventWalletReportsDto, "by_ticket_type"> {
  by_ticket_type: Array<Omit<EventWalletReportsDto["by_ticket_type"][number], "color"> & { color: TicketTypeColor }>;
}

export type { EventCustomFieldReportsResponse } from "@admitto/shared";
export type { EventMailReportsResponse } from "@admitto/shared";

// --- Identity providers & Cloudflare Access (SPA Settings → Identity, #266) ---

export interface IdentityProviderListItem {
  id: string;
  display_name: string;
  issuer: string;
  enabled: boolean;
}

export interface IdentityProvidersListResponse {
  providers: IdentityProviderListItem[];
}

export interface ToggleProviderResponse {
  id: string;
  enabled: boolean;
}

export interface CfAccessEnvLocks {
  enabled: boolean;
  teamDomain: boolean;
  audience: boolean;
  protectedPrefixes: boolean;
  sourceProviderId: boolean;
}

export interface CfAccessSourceProvider {
  id: string;
  displayName: string;
  enabled: boolean;
}

export interface CfAccessSummaryDto {
  enabled: boolean;
  teamDomain: string;
  audience: string[];
  protectedPrefixes: string[];
  sourceProviderId: string;
  sourceProviders: CfAccessSourceProvider[];
  locks: CfAccessEnvLocks;
}

// --- Identity provider editor (SPA Settings → Identity, #266 slice 3) ---

export interface ProviderMappingDto {
  group: string;
  role: string;
  scope_type: string;
  scope_id: string;
}

/** An extra claim of a provider: its name in the ID token and the name a person reads. */
export interface ProviderExtraClaimDto {
  claim: string;
  label: string;
}

export interface ProviderDetailDto {
  id: string;
  provider_type: string;
  display_name: string;
  issuer: string;
  client_id: string;
  has_client_secret: boolean;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  userinfo_endpoint: string | null;
  claim_email: string;
  claim_name: string;
  claim_groups: string;
  claim_given_name: string;
  claim_family_name: string;
  claim_phone: string;
  /** The claims an event's guest form may fill a field from, besides the ones above. */
  extra_claims: ProviderExtraClaimDto[];
  enabled: boolean;
  login_button_label: string | null;
  mappings: ProviderMappingDto[];
  /** Exact callback to register at the IdP; null when Instance URL / BASE_URL is unresolved. */
  redirect_uri: string | null;
}

/** Request body for POST/PUT /api/admin/identity/providers[/:id].
 * `mappings` is required (replace-all). `client_secret` omitted preserves the
 * stored secret on update. `login_button_label` omitted preserves; null/"" clears. */
export interface ProviderRequestBody {
  display_name: string;
  issuer: string;
  client_id: string;
  client_secret?: string;
  authorization_endpoint?: string;
  token_endpoint?: string;
  jwks_uri?: string;
  userinfo_endpoint?: string;
  claim_email?: string;
  claim_name?: string;
  claim_groups?: string;
  claim_given_name?: string;
  claim_family_name?: string;
  claim_phone?: string;
  /** Replace-all like `mappings`; omitted keeps the stored list. */
  extra_claims?: ProviderExtraClaimDto[];
  enabled?: boolean;
  login_button_label?: string | null;
  /** Mapping shape mirrors `ProviderMappingDto` except `scope_id` is nullable on
   * the request (instance scope sends null). Derived so the two can't drift. */
  mappings: Array<Omit<ProviderMappingDto, "scope_id"> & { scope_id: string | null }>;
}

/** Discover autofill result (POST /api/admin/identity/providers/:id/discover). */
export interface DiscoverEndpointsDto {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  userinfo_endpoint: string | null;
}

export interface DiscoverResponse {
  ok: true;
  endpoints: DiscoverEndpointsDto;
  provider: ProviderDetailDto | null;
}

/** Discover preview result (POST /api/admin/identity/providers/discover-preview). */
export interface DiscoverPreviewResponse {
  ok: true;
  endpoints: DiscoverEndpointsDto;
}

/** Draft body for POST /api/admin/identity/providers/test (stateless probe). */
export interface ProviderTestDraftBody {
  issuer: string;
  authorization_endpoint?: string;
  token_endpoint?: string;
  jwks_uri?: string;
  userinfo_endpoint?: string;
}

/** Test connection result (POST /api/admin/identity/providers/:id/test). */
export interface TestResponse {
  ok: boolean;
  error?: string;
}

// --- Cloudflare Access editor (SPA Settings → Identity, #266 slice 4) ---

/** PUT /api/admin/identity/cf-access body. Every field optional (patch semantics):
 *  the server keeps the stored value for any omitted field, and overrides with the
 *  env-locked value for any locked field. Arrays accept a comma-separated string too. */
export interface CfAccessUpdateBody {
  enabled?: boolean;
  teamDomain?: string;
  audience?: string[] | string;
  protectedPrefixes?: string[] | string;
  sourceProviderId?: string;
}

/** POST /api/admin/identity/cf-access/test result. */
export interface CfAccessTestResult {
  ok: boolean;
  error?: string;
}
