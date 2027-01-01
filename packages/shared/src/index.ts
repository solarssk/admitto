export { splitCsvLine } from "./csvUtils.js";
export {
  ATTENDEE_REMOVAL_REASONS,
  ATTENDEE_REMOVAL_REASON_LABELS,
  type AttendeeRemovalReason,
} from "./attendeeRemovalReasons.js";
export { ATTENDEE_COMPANY_DEPARTMENT_MAX_LENGTH } from "./attendeeFieldLimits.js";
export { redactEmail } from "./redact.js";
export { toDatabaseJson, toDatabaseText } from "./databaseText.js";
export { CONTACT_EMAIL_MAX_LENGTH } from "./contactEmail.js";
export { isDateAnswer, isDateTimeAnswer } from "./calendarDay.js";
export {
  SSO_CLAIM_NAME_MAX,
  SSO_CLAIM_VALUE_MAX,
  SSO_CLAIM_VALUES_MAX,
  ssoClaimNameProblem,
  ssoClaimValueProblem,
  type SsoClaimNameProblem,
  type SsoClaimValueProblem,
} from "./ssoClaim.js";
export {
  SSO_EXTRA_CLAIMS_MAX,
  SSO_EXTRA_CLAIM_LABEL_MAX,
  SSO_FORM_FIELDS,
  SSO_QUESTION_CLAIMS_MAX,
  isSsoQuestionField,
  parseSsoExtraClaims,
  sourceFieldOfSsoQuestion,
  ssoExtraClaimProblems,
  ssoFormClaimsOf,
  ssoQuestionField,
  type SsoExtraClaim,
  type SsoExtraClaimProblem,
  type SsoFormClaim,
  type SsoFormClaimProvider,
  type SsoFormField,
  type SsoQuestionField,
} from "./ssoFormClaims.js";
export {
  CUSTOM_DOMAIN_CHECK_RESULTS,
  CUSTOM_DOMAIN_MAX,
  CUSTOM_DOMAIN_STATUSES,
  DOMAIN_CHECK_PATH,
  parseCustomDomain,
  statusOfCheckResult,
  type CustomDomainCheckResult,
  type CustomDomainParse,
  type CustomDomainProblem,
  type CustomDomainStatus,
} from "./customDomain.js";
export { customGuestOrigin, resolveGuestOrigin, type GuestDomain, type GuestOriginEvent } from "./guestOrigin.js";
export {
  REGISTRATION_PASSWORD_MAX,
  REGISTRATION_PASSWORD_MIN,
  registrationPasswordLength,
} from "./registrationPassword.js";
export {
  CONTACT_PHONE_MAX_DIGITS,
  CONTACT_PHONE_MAX_LENGTH,
  CONTACT_PHONE_MIN_DIGITS,
  isValidContactPhone,
  sanitizeContactPhoneInput,
} from "./contactPhone.js";
export {
  EVENT_CUSTOM_FIELD_EXAMPLE_MAX,
  EVENT_CUSTOM_FIELD_LONG_TEXT_MAX,
  EVENT_CUSTOM_FIELD_SUGGESTION_MAX,
  EVENT_CUSTOM_FIELD_SUGGESTIONS_MAX,
  EVENT_CUSTOM_FIELD_TEXT_MAX,
  EVENT_CUSTOM_FIELD_TYPES,
  GUEST_FORM_ICONS,
  guestFormDrawsIcon,
  hasForbiddenSuggestionCharacter,
  isFreeInputCustomFieldType,
  isQuestionShown,
  eventCustomFieldRulesMaxLength,
  MAX_CUSTOM_FIELDS_PER_EVENT,
  suggestionKey,
  type EventCustomFieldRules,
  type EventCustomFieldType,
  type GuestFormIcon,
  type ShowWhen,
} from "./customFieldTypes.js";
export {
  acceptsCondition,
  controlsOtherFields,
  dependentsOf,
  findShowWhenProblem,
  type ConditionField,
  type ShowWhenProblem,
} from "./customFieldConditions.js";
export {
  SUGGESTED_EVENT_FIELDS,
  planSuggestedFields,
  type SuggestedEventField,
  type SuggestedFieldsPlan,
} from "./suggestedEventFields.js";
export { parseUserAgent, parseUserAgentSafe, parseUserAgentWithVersion } from "./parseUserAgent.js";
export { NO_COMPRESSION_HEADERS } from "./noCompressionHeaders.js";
export type { DeliveryDetailDto, DeliveryDto } from "./deliveryDto.js";
export type { EventWalletReportsResponse } from "./eventWalletReportsDto.js";
export type { EventCustomFieldReportsResponse } from "./eventCustomFieldReportsDto.js";
export type { EventMailReportsResponse } from "./eventMailReportsDto.js";
export { CUSTOM_FIELD_NOT_ANSWERED_KEY } from "./eventCustomFieldReportsDto.js";
export {
  enabledWalletPlatforms,
  type EnabledWalletPlatforms,
  type EventWalletToggles,
} from "./walletPlatforms.js";
export {
  WALLET_RELEVANT_EVENT_FIELDS,
  WALLET_RELEVANT_ATTENDEE_FIELDS,
  WALLET_RELEVANT_LOCATION_FIELDS,
} from "./walletPushRelevantFields.js";
export type { HealthOverallStatus, HealthRowStatus } from "./healthStatus.js";
export {
  SUPPORTED_LOCALE_TAGS,
  isSupportedLocale,
  sanitizePreferredLocale,
  type SupportedLocale,
} from "./supportedLocales.js";
export {
  PREFERRED_TIME_FORMATS,
  isPreferredTimeFormat,
  sanitizePreferredTimeFormat,
  type PreferredTimeFormat,
} from "./preferredTimeFormat.js";
export { zonedWallClockToUtcIso } from "./zonedWallClock.js";
export {
  eventEndsAtUtc,
  eventEndsAtLocal,
  eventDayWindow,
  isWalletAddClosed,
  EVENT_DAY_GRACE_LOCAL_TIME,
  type EventDayWindow,
  type EventEndInput,
} from "./eventEnd.js";
export { MAIL_PROVIDER_LABELS, type MailProviderId } from "./mailProviderLabels.js";
export {
  celsiusToFahrenheit,
  formatTempChip,
  formatTempDual,
  formatTempForUnit,
  formatTempRangeDual,
  formatTempRangeForUnit,
  roundTemp,
  tempUnitFromTimeZone,
  type TempUnit,
} from "./weatherTemp.js";

// Node-only SSRF guard (imports node:net/node:dns) deliberately NOT re-exported here —
// this barrel is also consumed by the browser (apps/admin), and even an unused re-export
// pulls the module's top-level `new BlockList()` side effect into the browser bundle,
// where node:net is externalized to an empty shim and crashes on load. Import it from
// "@admitto/shared/ssrf-guard" instead (server-only code: @admitto/auth, @admitto/mailer).

export {
  DEFAULT_GUEST_FOOTER,
  DEFAULT_GUEST_FOOTER_TEXT,
  GUEST_FOOTER_TEXT_MAX,
  GUEST_FOOTER_VARIABLES,
  composeContactLine,
  contactLineAsText,
  guestFooterTextProblem,
  normalizeGuestFooterText,
  parseGuestFooter,
  resolveGuestFooter,
  type ContactLinePiece,
  type ContactLineValues,
  type GuestFooter,
  type GuestFooterTextProblem,
  type GuestFooterVariable,
} from "./guestFooter.js";
