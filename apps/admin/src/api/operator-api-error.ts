import {
  CONTACT_PHONE_MAX_DIGITS,
  CONTACT_PHONE_MIN_DIGITS,
  REGISTRATION_PASSWORD_MAX,
  REGISTRATION_PASSWORD_MIN,
  SSO_QUESTION_CLAIMS_MAX,
} from "@admitto/shared";
import { ApiError } from "./client.js";

const MACHINE_CODE = /^[a-z][a-z0-9_]*$/;

/** Shared by the API error map below and the key contact form, so the same rule reads the same in
 * both places. The digit range comes from the rule itself, so the message cannot drift from it. */
export const INVALID_EMAIL_MESSAGE = "Enter a valid email address.";
export const CONTACT_PHONE_ERROR = `Enter a valid phone number: digits only, between ${CONTACT_PHONE_MIN_DIGITS} and ${CONTACT_PHONE_MAX_DIGITS} in total.`;

/** Known API error codes and operator-safe literals mapped to UI copy. Exported only for the
 * coverage guard in operator-api-error.coverage.test.ts, which checks every snake_case error
 * code the server can emit has an entry here (or explicit inline handling). Not meant as a
 * general-purpose lookup elsewhere; call operatorApiErrorMessage()/hasApiErrorCode() instead. */
export const CODE_MESSAGES: Record<string, string> = {
  // The answer of the guest route to a password that does not open the event. A guest's page words it itself; it is mapped
  // here so that nothing that reads this map is left with a bare code.
  access_denied: "The event password did not work.",
  access_method_superadmin_only: "Only a superadmin can change the access method.",
  bot_protection_superadmin_only: "Only a superadmin can change the bot protection of an event.",
  actor_mfa_required:
    "You need a confirmed authenticator app, passkey, or security key on your own account before you can reset another superadmin's two-factor or password, or revoke their sessions. If you signed in through single sign-on and have no local password, you can't set one up yourself here - ask another superadmin who already has one confirmed to do this instead.",
  api_key_required:
    "API key is required for the Open-Meteo customer API (customer-api.open-meteo.com).",
  invalid_base_url: "Weather base URL must be a valid public http(s) URL.",
  invalid_geocoding_base_url: "Geocoding base URL must be a valid public http(s) URL.",
  invalid_webhook_url:
    "That webhook URL is not allowed. Check it's a valid HTTPS URL and not pointing at a private or local network address.",
  invalid_notification_type: "That notification type can't be changed here.",
  invalid_channel: "That channel isn't available for this notification type.",
  url_host_blocked:
    "That URL must not point at a private or local network address.",
  url_host_unresolved: "Could not resolve that hostname. Check the URL and try again.",
  "hostname must not resolve to a private or link-local address":
    "That URL must not point at a private or local network address.",
  already_assigned: "This role assignment already exists.",
  already_enrolled: "Two-factor authentication is already enabled.",
  authentication_required: "Your session has expired. Sign in again.",
  body_required: "Request body is required.",
  bulk_send_rate_limited: "Bulk sends are limited to 3 requests every 10 minutes. Try again later.",
  cannot_change_own_role: "You cannot change your own role. Ask another superadmin.",
  cannot_deactivate_self: "You cannot deactivate your own account.",
  cannot_delete_self: "You cannot delete your own account.",
  cannot_remove_own_role: "You cannot remove your own role assignment. Ask another superadmin.",
  cannot_reset_mfa_sso_managed:
    "This account is managed by an identity provider. Unlink it first to reset local two-factor authentication.",
  cannot_reset_password_sso_managed:
    "This account is managed by an identity provider. Unlink it first to reset its local password.",
  cannot_unlink_own_sso: "You cannot unlink SSO from your own account. Ask another superadmin.",
  cannot_revoke_current: "You cannot revoke your current session.",
  cannot_revoke_own_session: "You cannot revoke your current session.",
  challenge_expired: "This passkey/security key setup request expired. Start again.",
  companion_not_found: "This guest has no companion any more. Reload the page.",
  consent_not_published:
    "One of the extra consents you chose is not published for this event. Publish its text first, or leave it out.",
  content_field_in_use: "This field is already shown on another item. Uncheck it there first.",
  custom_domain_invalid:
    "This is not an address guests can use. Enter a bare host name such as events.example.com: no https://, port or path, no IP address, and not the address of this instance.",
  custom_domain_not_set: "This event has no own address to check. Enter one first.",
  custom_domain_taken: "Another event already uses this address. One address belongs to one event.",
  delivery_not_created: "Could not create the delivery.",
  delivery_not_found: "Delivery not found.",
  domain_check_rate_limited: "Too many checks right now. Wait a minute and try again.",
  duplicate_issuer: "An identity provider with this issuer already exists.",
  discovery_failed:
    "Could not fetch OIDC discovery from the issuer URL. Check the URL is reachable and exposes .well-known/openid-configuration.",
  email_conflict: "That email is already in use.",
  email_taken: "A user with this email already exists.",
  empty_file: "The file is empty.",
  asset_in_use:
    "This image is still used in this event's email template. Remove it from the template first.",
  asset_limit_reached: "This event has reached its image asset limit.",
  event_archived: "This event is archived.",
  event_full: "Event is at capacity.",
  export_too_large: "Export is too large. Narrow filters or export in parts.",
  field_controls_others:
    "Other fields depend on this one. Remove their condition first.",
  field_in_use:
    "An item on the Event items page still uses this field. Remove the field from that item first.",
  field_in_wallet_mapping:
    "This field is mapped onto the wallet pass. Remove it from the field mapping in Event Settings, Wallet, first.",
  field_limit_reached: "This event has reached its custom field limit.",
  file_required: "Choose a file to upload.",
  file_too_large: "File exceeds the 2 MB limit.",
  forbidden: "You do not have access.",
  full: "This event is full.",
  geocoding_rate_limited: "Too many address lookups right now. Wait a moment and try again.",
  geocoding_unavailable: "Address lookup is temporarily unavailable. Try again shortly.",
  guest_footer_forbidden_character: "The contact line has a character that cannot be shown. Remove it and try again.",
  guest_footer_too_long: "The contact line is too long. Use 160 characters or fewer.",
  guest_footer_unknown_variable: "The contact line uses a variable that does not exist. Use {contact_name}, {contact_email} or {organisation}.",
  health_live_rate_limited: "Too many live checks right now. Wait a moment and try again.",
  idle_timeout_exceeds_absolute_lifetime:
    "Inactivity timeout cannot be longer than the maximum session lifetime.",
  incomplete_transport: "Fill in all required fields for this mail transport before saving.",
  internal_error: "Something went wrong. Try again. If it keeps happening, check System logs.",
  invalid_email: INVALID_EMAIL_MESSAGE,
  invalid_field_rules:
    "These rules do not fit the field. Length, digits-only and example rules fit text, long text and phone fields, suggestions and a company account claim fit text fields only, and a length cannot be longer than the field allows.",
  invalid_phone: CONTACT_PHONE_ERROR,
  invalid_show_when:
    "This condition cannot be kept. It must point at another yes/no or select field of this event that has no condition of its own, and name an answer that field can have. A field that other fields depend on cannot have a condition itself.",
  invalid_form_data: "Could not read the upload. Try again.",
  invalid_image: "That file is not a valid image. Try another PNG, JPG, or WebP.",
  invalid_code: "Invalid authenticator code.",
  invalid_totp: "Invalid authenticator or backup code.",
  invalid_issuer:
    "Issuer URL must use HTTPS and must not target a private address unless listed in SSO_PRIVATE_DESTINATION_ALLOWLIST. http://localhost or http://127.0.0.1 is allowed in development only.",
  invalid_json: "Invalid request.",
  invalid_team_domain: "Enter a valid HTTPS Cloudflare Access team URL.",
  invalid_name: "Enter an image name with at least one letter (80 characters max).",
  invalid_token: "Name must start with a letter and contain only lowercase letters, numbers, and underscores.",
  upload_storage_unavailable:
    "File uploads are not available on this server. Ask a superadmin to check File storage under Settings → System health.",
  instance_url_required:
    "Set the Instance URL in Settings → General before sending ticket emails.",
  "invalid file content": "The file could not be read. Check that it is a valid CSV or XLSX.",
  item_in_use: "This item is in use and cannot be changed.",
  last_superadmin: "Cannot remove or deactivate the last superadmin.",
  legacy_name_requires_both_fields:
    "This attendee doesn't have separate first and last names yet. Set both fields together.",
  legal_document_empty:
    "There is no text left to save once unsupported formatting is removed. Write some text before saving.",
  legal_document_in_use:
    "Registration is on for this event and needs this text. Turn registration off first, then withdraw or delete it.",
  legal_document_limit_reached: "This event has reached its limit of extra consents.",
  legal_draft_conflict: "Someone else changed the autosaved copy of this text. Choose which version to keep.",
  legal_document_unsupported:
    "This text has a structure that cannot be saved safely. Simplify its formatting, or paste it as plain text.",
  legal_documents_missing:
    "Registration needs a published privacy notice, published event terms and every extra consent you chose. Publish the missing texts first.",
  managed_by_idp: "This role is managed by an identity provider and cannot be removed.",
  mfa_recent_required: "Confirm your sign-in again to remember this device.",
  manual_lookup_disabled: "Manual lookup is disabled for this event. Use QR scan only.",
  mail_not_configured:
    "Mail transport isn't configured for this event or organization. Set it up in Instance Settings → Mail (or this event's Mailing settings) before sending.",
  mail_destination_blocked:
    "The mail destination host resolves to a private address. Add it to MAIL_PRIVATE_DESTINATION_ALLOWLIST (app and worker), or use a public destination. Local labs can set ALLOW_PRIVATE_MAIL_DESTINATIONS=true when NODE_ENV is not production.",
  mail_destination_unresolved:
    "Could not resolve the mail destination hostname. Check Mail settings.",
  mail_secret_decryption_failed:
    "Stored mail credentials could not be decrypted. Re-enter the password or secret in Mail settings and save.",
  mappings_required: "Role mappings are required before enabling this provider.",
  no_local_password: "Password is managed by your identity provider.",
  not_admitted: "This attendee isn't currently checked in.",
  not_enough_seats:
    "There are not enough free seats for everyone selected. Select fewer guests, or raise the event's capacity first.",
  not_found: "The requested item was not found.",
  password_change_required:
    "You must change your password before continuing. Update it in Account or go to /change-password.",
  password_superadmin_only: "Only a superadmin can set the event password.",
  password_too_common: "This password is too common or predictable. Choose a different one.",
  registration_count_changed:
    "The list changed since you looked at it, so nothing was deleted. Reload the list and check what is selected.",
  registration_not_ready:
    "Registration needs something that is not set up yet. Set up what the list marks as missing, then try again.",
  registration_password_length: `The event password needs ${REGISTRATION_PASSWORD_MIN} to ${REGISTRATION_PASSWORD_MAX} characters.`,
  registration_selection_changed:
    "The list changed since you looked at it, so nothing was deleted. Reload the list and check what is selected.",
  required_custom_data_field_missing: "A required custom field is missing.",
  required_field_not_on_form:
    "A required field must also be on the registration form, or guests cannot answer it. Turn it on for the form, or make the field optional.",
  reserved_token: "This name is already used as a built-in placeholder. Choose a different name.",
  resend_skipped: "Ticket email was not sent.",
  save_failed: "Save failed. Try again.",
  "server error": "Something went wrong. Try again.",
  sensitive_content_field: "A sensitive field is never shown on an item. Uncheck it.",
  sensitive_reveal_limit: "You have shown many sensitive answers in a short time. Wait a moment and try again.",
  sensitive_wallet_field: "A sensitive field is never put on a wallet pass. Remove its row from the field mapping.",
  setup_not_ready: "Complete the setup steps before finishing.",
  // The answer of the guest route to a company SSO that is gone or never was. A guest's page handles it itself (it
  // reloads to its sign-in); it is mapped here so that nothing that reads this map is left with a bare code.
  sign_in_required: "The sign-in has run out. Sign in again.",
  show_when_not_on_form:
    "A field with a condition can be on the registration form only when the field it depends on is on the form too.",
  source_field_conflict: "A custom field with this key already exists for this event.",
  sso_claim_needs_sso:
    "The restriction to one company works with Company SSO only. Choose Company SSO under Access method, or leave the restriction out.",
  sso_claim_superadmin_only: "Only a superadmin can change the restriction to one company.",
  sso_field_claim_needs_sso: "Details from the company account work with Company SSO only. Choose Company SSO under Access method first.",
  sso_field_claim_not_available: "The identity provider does not list one of these claims. Choose again.",
  sso_provider_changed: "The identity provider of this event was changed meanwhile. Reload the page and check the restriction.",
  sso_provider_needs_sso: "Choose Company SSO first.",
  sso_provider_not_available: "This identity provider is not available. Choose another one.",
  sso_provider_superadmin_only: "Only a superadmin can change the identity provider.",
  sso_claim_not_for_companion:
    "A companion has no company account, so a question about a companion cannot be filled from one. Reload the page, then clear the claim or make the question about the guest.",
  sso_claim_not_for_sensitive:
    "The guest always types a sensitive answer, so a sensitive question cannot be filled from the company account. Reload the page, then clear the claim or turn off Sensitive.",
  sso_question_limit_reached: `At most ${SSO_QUESTION_CLAIMS_MAX} questions of an event can be filled from the company account. Stop filling another one first.`,
  source_provider_unavailable:
    "Select an enabled direct OIDC identity provider before enabling Cloudflare Access.",
  stale_write: "Someone else changed this record. Reload and try again.",
  system_template_locked: "A system email keeps its name, icon and description.",
  system_template_not_sendable: "This is a system email and cannot be sent in bulk.",
  template_in_use: "This template already has deliveries and cannot be deleted.",
  template_limit_reached: "Template limit reached for this event.",
  template_name_conflict: "A template with this name already exists.",
  template_not_found: "Template not found.",
  template_required: "Ticket template cannot be deleted.",
  template_validation_failed: "Fix template validation errors and try again.",
  ticket_not_issued: "This attendee can't be issued a ticket right now (cancelled, revoked, or missing an import reference).",
  team_domain_required: "Enter the Cloudflare Access team URL before testing the connection.",
  toggle_race: "Provider state changed. Reload and try again.",
  token_conflict: "This token is already used by another asset in this event.",
  too_many_attendees: "Too many attendees selected.",
  too_many_rows: "File exceeds the 50 000 row limit. Split the file and import in parts.",
  too_many_accepted:
    "Too many accepted guests are selected to delete at once while wallet passes are in use. Select fewer accepted guests and try again.",
  too_many_registrations:
    "Too many registrations match to delete them at once. Narrow the filter, or select fewer, and try again.",
  too_many_streams: "Too many live connections. Try again shortly.",
  "too many requests": "Too many requests. Wait a moment and try again.",
  totp_required: "Enter your authenticator app code to continue.",
  try_again: "Try again in a moment.",
  unauthorized: "Your session has expired. Sign in again.",
  unknown_content_field: "That field no longer exists. Reload and try again.",
  unknown_custom_data_field: "Unknown custom field.",
  unsupported_file_type: "Unsupported file type. Upload a PNG, JPG, or WebP image.",
  unsupported_media_type: "The request was not in a format the server accepts. Reload the page and try again.",
  "unsupported file type": "Unsupported file type. Upload a .csv or .xlsx file.",
  "unsupported file encoding":
    "This file is saved in a format Admitto cannot read, for example Unicode Text. Save it again as CSV UTF-8 and upload it.",
  validation_failed: "Check the form and try again.",
  verification_failed: "Could not verify the passkey/security key. Try again.",
  webauthn_disabled: "Passkeys and security keys are turned off for this instance. Ask an administrator to enable them.",
  wrong_password: "Current password is incorrect.",
  "file too large": "File exceeds the 5 MB limit. Split the file and import in parts.",
  "Note too long": "This note is too long. Shorten it and try again.",
  already_initialized: "This instance is already set up. Sign in instead.",
  "assetId required": "Image asset ID is missing from the request.",
  "attendeeId required": "Attendee ID is missing from the request.",
  attendee_not_issued: "This attendee hasn't been issued a ticket yet.",
  attendee_erased: "This person's data has been erased, so nothing here can be changed.",
  // Shared by save actions (event settings, branding) and destructive ones (archive, unarchive,
  // delete) alike - "save" framing would mislead on the latter, so this stays action-neutral.
  audit_failed: "This action could not be completed. Try again.",
  badge_item_inactive: 'Enable the badge item (or turn on "Issue on check-in") before badging at entry.',
  "body required": "Enter a note before saving.",
  bounce_probe_unavailable:
    "Could not set up the bounce-detection test. Check your mail settings and try again.",
  bulk_wallet_action_in_progress: "A wallet action is already running for this attendee. Wait for it to finish.",
  "credential id required": "Passkey/security key ID is missing from the request.",
  current_password_required: "Enter your current password to unlink single sign-on.",
  default_item: "The badge item can't be deleted. Disable it instead.",
  "deliveryId required": "Delivery ID is missing from the request.",
  device_label_too_long: "Device label is too long.",
  "empty file": "The file is empty.",
  "eventId required": "Event ID is missing from the request.",
  event_not_found: "Event not found.",
  "export_only is not allowed in production": "Export-only mail mode isn't allowed on a production instance.",
  "fieldId required": "Field ID is missing from the request.",
  "file required": "Choose a file to upload.",
  "format must be csv": "Export format must be CSV.",
  "format must be csv or pdf": "Export format must be CSV or PDF.",
  "format must be xlsx, csv, or pdf": "Export format must be XLSX, CSV, or PDF.",
  "id required": "ID is missing from the request.",
  insufficient_verification:
    "This account has no password or confirmed two-factor method to verify with. Ask a superadmin for help.",
  "invalid JSON": "Invalid request.",
  "invalid body": "Check the form and try again.",
  "invalid form data": "Could not read the upload. Try again.",
  "invalid json": "Invalid request.",
  invalid_body: "Could not read the request. Try again.",
  invalid_crop: "Crop settings are invalid. Adjust the crop and try again.",
  invalid_device_label: "Device label must be text.",
  invalid_event_id: "Invalid event ID.",
  invalid_org_id: "Invalid organization ID.",
  invalid_original_url: "The original image address is not valid. Upload the image again and try again.",
  invalid_request: "Check the form and try again.",
  invalid_tile_url: "That map tile URL isn't valid. Check the format and try again.",
  invalid_type: 'Type must be "link" or "file".',
  invalid_upload_url: "That upload URL isn't valid.",
  invalid_url: "Enter a valid web address, starting with http:// or https://.",
  invalid_webauthn: "Could not verify the passkey/security key. Try again.",
  "itemId required": "Item ID is missing from the request.",
  "itemKey required": "Item key is missing from the request.",
  key_conflict: "That key is already in use. Try again.",
  label_conflict: "A ticket type with this name already exists.",
  "managed by environment": "This setting is controlled by an environment variable and can't be changed here.",
  missing_param: "Required information is missing from the request.",
  name_required: "Name is required.",
  no_credentials: "No passkey or security key is registered for this account.",
  no_wallet_pass: "This attendee has no wallet pass to act on.",
  "not found": "The requested item was not found.",
  not_a_select_field: "This field isn't a select-type field.",
  not_ready: "Export isn't ready yet. Try again in a moment.",
  "org_name required": "Organization name is required.",
  passkey_login_disabled: "Passkey sign-in is turned off for this instance.",
  "passwords do not match": "New password and confirmation don't match.",
  persisted_branding_url: "This file is still used as a logo, image, or font. Remove it there first.",
  persisted_image_asset: "This file is still used in this event's image library. Remove it there first.",
  provider_managed_roles_exist:
    "Some of your roles are managed by an identity provider. Ask an administrator to remove them first.",
  provider_not_available:
    "That identity provider is not available for guests. Choose one that exists and is turned on in the identity providers.",
  "q required": "Enter a search term.",
  reuse_smtp_unavailable:
    "This event's mail transport isn't SMTP, so its credentials can't be reused for bounce detection.",
  "scanned required": "No QR code or barcode was scanned.",
  "session id required": "Session ID is missing from the request.",
  session_not_editable: "This session can no longer be edited.",
  slug_taken: "An event with this URL slug already exists.",
  "targetState required": "Target state is missing from the request.",
  title_required: "Title is required.",
  "too many rows": "File exceeds the row limit. Split the file and import in parts.",
  "typeId required": "Ticket type ID is missing from the request.",
  type_in_use: "This ticket type is still assigned to attendees and can't be deleted.",
  type_limit_reached: "This event has reached its ticket type limit.",
  unknown_ticket_type: "That ticket type no longer exists in this event's catalog.",
  url_required: "URL is required.",
  "user id required": "User ID is missing from the request.",
  validation_error: "Check the form and try again.",
  wallet_expiration_mode_locked:
    "Can't be turned off once wallet passes have been issued for this event - PassCreator has no live-verified way to clear an already-sent expiration date.",
  wallet_expiration_mode_not_supported:
    "This template doesn't support a per-pass expiration date. Check its PassCreator template settings ('Different for each pass' under Expiration), then Test connection again.",
  wallet_expiration_mode_requires_template:
    "Set a Template ID and API key before turning this on - they're needed to confirm the template supports per-pass expiration.",
  wallet_not_configured: "Wallet isn't configured for this event.",
  wallet_pass_changed: "This wallet pass changed while updating. Reload and try again.",
  wallet_pass_inactive: "This wallet pass is no longer active, so there is nothing to refresh.",
  wallet_pass_not_refreshable:
    "This wallet pass was never registered with the provider, so its status can't be refreshed.",
  wallet_pass_not_removable: "This wallet pass isn't voided or expired, so it can't be removed from the provider.",
  wallet_pass_removed: "This wallet pass has already been removed from the provider.",
  wallet_provider_duplicate: "The wallet provider already has a matching pass. Refresh and try again.",
  wallet_provider_not_found: "The wallet provider couldn't find this pass. It may have been removed there.",
  wallet_provider_rate_limited: "The wallet provider is rate-limiting requests. Wait a moment and try again.",
  wallet_provider_rejected: "The wallet provider rejected this request. Try again, or check the wallet configuration.",
  wallet_provider_remove_unsupported: "The wallet provider doesn't support removing a pass remotely.",
  wallet_provider_timeout: "The wallet provider didn't respond in time. Try again.",
  wallet_provider_unauthorized: "The wallet provider rejected the configured API key. Check the wallet configuration.",
  wallet_restore_closed: "This event is over, so a voided wallet pass can no longer be restored.",
  wallet_restore_expired: "This wallet pass has already reached its expiration date, so it can no longer be restored.",
  wallet_push_already_running: "A push is already running for this event. Try again once it finishes.",
  wallet_cleanup_already_running: "A wallet clean-up job is already running for this event. Try again once it finishes.",
  wallet_status_check_inconclusive: "Could not confirm the wallet pass status. Try again shortly.",
  wallet_key_verification_failed:
    "This API key can't reach the event's currently configured Template ID, so it wasn't saved. If you're rotating a compromised key, make sure the new key belongs to the same PassCreator account - use Test connection to see the exact reason PassCreator gave.",
  wallet_template_locked:
    "Can't change the Template ID once wallet passes have been issued for this event - the wallet provider can't move an existing pass to a different template. Voiding a pass doesn't clear this; use each attendee's Delete wallet pass action first if you need to switch templates.",
  already_archived: "This event is already archived.",
  cf_access_jwt_invalid: "Cloudflare Access could not verify this request.",
  cf_access_no_admin_access: "Cloudflare Access is not granting you admin access. Check your Access policy.",
  event_not_deletable:
    "This event still has attendees, items, or other data attached, and can't be deleted. Remove that data first, or archive the event instead.",
  invalid_jwt: "Cloudflare Access token is invalid.",
  not_archived: "This event isn't archived.",
  not_deletable:
    "This event still has attendees, items, or other data attached, and can't be deleted. Remove that data first, or archive the event instead.",
  password_mismatch: "Passwords don't match.",
  password_too_short: "Password is too short.",
  resend_global_limit: "Too many ticket resends right now. Wait a moment and try again.",
  support_contact_required: "A support contact is required before this weather provider can be used. Set one in Settings.",
};

/** Longest keys first so substring fallback prefers specific codes over shorter ones. */
const CODE_MESSAGE_ENTRIES = Object.entries(CODE_MESSAGES).sort((a, b) => b[0].length - a[0].length);

function normalizedCode(err: ApiError): string | undefined {
  const fromField = err.code?.trim();
  if (fromField) return fromField;
  const fromMessage = err.message.trim();
  if (fromMessage && MACHINE_CODE.test(fromMessage)) return fromMessage;
  return undefined;
}

/** Machine-readable API error code when present. */
export function apiErrorCode(err: unknown): string | undefined {
  return err instanceof ApiError ? normalizedCode(err) : undefined;
}

/** Whether an API failure matches a known machine-readable code. */
export function hasApiErrorCode(err: unknown, code: string): boolean {
  if (!(err instanceof ApiError)) return false;
  const needle = code.trim();
  if (!needle) return false;
  return normalizedCode(err) === needle;
}

function messageForKnownCode(err: ApiError): string | undefined {
  const code = normalizedCode(err);
  if (code && CODE_MESSAGES[code]) return CODE_MESSAGES[code];

  for (const [key, copy] of CODE_MESSAGE_ENTRIES) {
    if (err.message.includes(key)) return copy;
  }
  return undefined;
}

function isOperatorSafeDetail(detail: string): boolean {
  if (detail.length > 200) return false;
  if (/at\s+\S+\s+\(/.test(detail)) return false;
  if (/at\s+[^\s]+\s*:\d+/.test(detail)) return false;
  if (/[/\\](?:src|node_modules|packages|apps)[/\\]/.test(detail)) return false;
  if (/^[A-Za-z]:\\/.test(detail)) return false;
  if (/\b(?:SELECT|INSERT|UPDATE|DELETE|syntax error)\b/i.test(detail)) return false;
  if (
    /\b(?:prisma|postgres|sequelize|mysql|mongodb|redis|sqlite|knex|typeorm|ECONNREFUSED)\b/i.test(
      detail,
    )
  ) {
    return false;
  }
  if (/\b(?:Traceback|Exception in thread)\b/i.test(detail)) return false;
  return true;
}

function statusFallback(err: ApiError, fallback: string): string {
  const code = normalizedCode(err);
  if (code && CODE_MESSAGES[code]) return CODE_MESSAGES[code];
  if (err.status === 401) {
    if (!code || code === "unauthorized" || code === "authentication_required") {
      return CODE_MESSAGES.unauthorized ?? fallback;
    }
    return fallback;
  }
  if (err.status === 403) {
    if (!code || code === "forbidden") {
      return CODE_MESSAGES.forbidden ?? fallback;
    }
    return fallback;
  }
  return fallback;
}

/** A Zod `.flatten()` field message is already written to be operator-safe (the schema's own
 * `.min()`/`.refine()` text), and names the actual field - shown ahead of the generic
 * `validation_failed` mapping whenever the server computed something more specific than
 * "Check the form and try again." `details` is parsed off any error body regardless of status or
 * code (client.ts's parseJson), so a response that isn't actually the server's Zod-validation
 * shape must not get a free pass around the same checks every other server detail goes through -
 * restricted to exactly the 400/validation_failed shape the server sends this on, and the joined
 * message still has to pass isOperatorSafeDetail (per-field text is safe by construction, but
 * several joined together could still exceed the length cap). */
function zodDetailMessage(err: ApiError): string | undefined {
  if (err.status !== 400 || normalizedCode(err) !== "validation_failed") return undefined;
  const fieldErrors = err.details?.fieldErrors;
  if (!fieldErrors) return undefined;
  const messages = Object.values(fieldErrors)
    .flatMap((value): unknown[] => (Array.isArray(value) ? value : []))
    .filter((message): message is string => typeof message === "string" && message.trim().length > 0);
  if (messages.length === 0) return undefined;
  const joined = messages.join(" ");
  return isOperatorSafeDetail(joined) ? joined : undefined;
}

/**
 * Operator-safe text for toasts and inline errors.
 * Unknown server detail is logged and replaced with `fallback`.
 */
export function operatorApiErrorMessage(err: unknown, fallback: string): string {
  if (!(err instanceof ApiError)) return fallback;

  const fieldDetail = zodDetailMessage(err);
  if (fieldDetail) return fieldDetail;

  const mapped = messageForKnownCode(err);
  if (mapped) return mapped;

  const detail = err.message.trim();
  if (detail && !MACHINE_CODE.test(detail) && isOperatorSafeDetail(detail)) {
    return detail;
  }

  if (import.meta.env.DEV) {
    console.warn("[api] suppressed server error detail", {
      status: err.status,
      code: err.code,
      message: err.message,
    });
  }

  return statusFallback(err, fallback);
}
