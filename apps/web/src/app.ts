import { walletFailureCode } from "@admitto/wallet";
import { Hono, type Context, type Next } from "hono";
import { HTTPException } from "hono/http-exception";
import { readFile } from "node:fs/promises";
import { join, extname } from "node:path";
import { bodyLimit } from "hono/body-limit";
import { routePath } from "hono/route";
import { Prisma, prisma as defaultPrisma, type PrismaClient, type AttendeeStatus } from "@admitto/db";
import { recordTicketViewed } from "@admitto/mail-delivery";
import type { MailDeliveryDeps } from "@admitto/mail-delivery";
import {
  WalletProviderError,
  resolveWalletProvider,
  acquireWalletTemplateLock,
  type WalletPassInput,
  type WalletPassProvider,
  type WalletPassResult,
  type WalletProviderErrorCode,
} from "@admitto/wallet";
import type { GeocodingProvider } from "@admitto/location";
import { getBrandingTheme, SESSION_STAGE, sweepExpiredOidcAuthStates } from "@admitto/auth";
import {
  resolveTicket,
  generateQrPng,
  buildQrPayload,
  isAdmittable,
  hashToken,
  resolveTicketPageDisplay,
  buildWalletPassInput,
  resolveWalletCustomFieldPlaceholders,
  isAttendeeGone,
  lockAttendeeRow,
} from "@admitto/tickets";
import {
  getTicketPageSecurityHeaders,
  renderTicket,
  renderNotFound,
  renderRevoked,
  renderServerError,
  resolveDisplayToken,
} from "./ticket-page.js";
import { EventStaticMapService } from "./maps/event-static-map-service.js";
import { resolveGeocodingConfig, resolveMapTileConfig, setMapsConfigCache } from "./maps/config.js";
import { startMapsConfigInvalidationSubscriber } from "./maps/maps-config-invalidate.js";
import {
  builtInMapsConfig,
  refreshMapsConfigCache,
} from "./maps/maps-org-settings.js";
import { createWeatherServiceFromDb } from "./weather/weather-org-settings.js";
import {
  parseEventIdFromStaticMapFilename,
  staticMapCacheControl,
  staticMapFailureStatus,
} from "./maps/static-map-route.js";
import {
  handleGetAdmittoLogo,
  handleGetAdmittoLogoPng,
  handleGetAdmittoMark,
  handleGetAppleWalletBadge,
  handleGetAppleWalletBadgePng,
  handleGetGoogleWalletBadge,
  handleGetGoogleWalletBadgePng,
  handleGetNotificationBadgeError,
  handleGetNotificationBadgeInfo,
  handleGetNotificationBadgeWarn,
  handleGetSamsungWalletBadge,
  handleGetSamsungWalletBadgePng,
} from "./wallet-badges.js";
import { handlePassCreatorWebhook } from "./wallet-webhook.js";
import {
  resolveCheckinToken,
  resolveAllowCheckinBearer,
  validateCheckinBootConfig,
  resolveOpsHealthTokenOption,
  validateOpsHealthBootConfig,
  validateRedisBootConfig,
  validateEncryptionKeyBootConfig,
  validateTrustedProxyCidrsBootConfig,
} from "./config.js";
import { resolveInstanceBaseUrl } from "./instance-base-url.js";
import {
  handleGetAppleTouchIcon,
  handleGetAppleTouchIconPrecomposed,
  handleGetFavicon32Png,
  handleGetFaviconIco,
  handleGetFaviconSvg,
} from "./favicon.js";
import { handleGetRobotsTxt } from "./robots.js";
import { handleGetChangePasswordWellKnown } from "./well-known.js";
import {
  createCheckinPreAuth,
  createCheckinSessionCsrfGuard,
  createCheckinEventScope,
  createCheckinStreamRevalidator,
  parseScanBodyMiddleware,
  eventIdFromScanBody,
  eventIdFromHistoryQuery,
  type CheckinGateConfig,
} from "./checkin-gate.js";
import { findAttendeeForEventRoute } from "./attendee-lookup.js";
import {
  createRateLimitStore,
  createPublicRateLimitMiddleware,
  type RateLimitStore,
} from "./rate-limit/index.js";
import {
  createHealthzRateLimitMiddleware,
  rateLimit,
} from "./rate-limit/policies.js";
import { skipBulkSendRateLimitForDryRun } from "./rate-limit/skip-bulk-send-dry-run.js";
import { skipWalletMessageRateLimitForDryRun } from "./rate-limit/skip-wallet-message-rate-limit-for-dry-run.js";
import { createRequireSession, createRequirePartialSession } from "./auth-middleware.js";
import { createLoginRateLimitMiddleware } from "./auth/login-rate-limit.js";
import {
  createAccountMfaEnrollRateLimitMiddleware,
  createMfaEnrollRateLimitMiddleware,
} from "./auth/mfa-rate-limit.js";
import { rejectCrossSiteRead, requireSameOriginRead } from "./auth/cross-site-read-guard.js";
import { createCrossSitePostGuard } from "./auth/same-origin-post.js";
import { createCheckinStreamConcurrencyLimit } from "./checkin-stream-limit.js";
import { handleLogin, handleLogout, handleMe, handlePostSessionDeviceLabel, handleMfaVerify, handlePostMfaWebauthnBegin, handlePostMfaWebauthnVerify, handlePostMfaRememberDevice, handlePostMfaWebauthnEnrollBegin, handlePostMfaWebauthnEnrollFinish, handleTotpEnroll, handleTotpConfirm, handleTotpBackupCodesComplete, handlePostPasskeyLoginBegin, handlePostPasskeyLoginFinish } from "./auth/routes.js";
import {
  handleGetMfaEnroll,
  handleGetMfaEnrollBackupCodes,
  handleGetMfaEnrollMethod,
  handleGetMfaEnrollWebauthn,
  handleGetMfaVerify,
  handlePostMfaEnroll,
  handlePostMfaEnrollBackupCodes,
  handlePostMfaEnrollDownloadCodes,
  handlePostMfaEnrollStart,
  handlePostMfaVerify,
} from "./auth/mfa-html-routes.js";
import {
  handleGetLogin,
  handlePostLogin,
  handlePostLogout,
} from "./auth/html-routes.js";
import { handleOidcStart, handleOidcCallback } from "./auth/oidc-routes.js";
import { handleGetOidcLink, handlePostOidcLink } from "./auth/oidc-link-routes.js";
import { createAdminAccessMiddleware } from "./auth/admin-access-middleware.js";
import { createStaffAdminGate } from "./auth/staff-admin-gate.js";
import { createCheckInPanelCapabilityGuard } from "./auth/checkin-panel-gate.js";
import { handleCreateEvent, handleGetAdminEvent, handleGetAdminEvents } from "./admin/admin-api-routes.js";
import {
  handlePostArchiveEvent,
  handlePostUnarchiveEvent,
  withEventArchiveGuard,
} from "./admin/event-archiving.js";
import { handleDeleteEvent } from "./admin/event-deletion.js";
import { handleRevokeAllCheckIns, handleRevokeAllItems } from "./admin/event-revoke-routes.js";
import {
  handleGetEventSettings,
  handlePatchEvent,
  handleExportEventPii,
  handlePostEventWalletTest,
} from "./admin/event-settings-routes.js";
import {
  handleListEventAttendees,
  handleCreateEventAttendee,
  handleGetEventAttendee,
  handlePatchEventAttendee,
  handleBulkCheckInEventAttendees,
  handleBulkRevokeAttendeeItems,
  handleBulkRevokeCheckInEventAttendees,
  handleBulkRevokeAttendeePass,
  handleBulkVoidAttendeeWalletPass,
  handleBulkReissueAttendeeWalletPass,
  handleBulkDeleteAttendeeWalletPass,
  handleBulkRemoveAttendeeWalletPass,
  handleBulkRefreshAttendeeWalletStatus,
  handleBulkTicketTypeEventAttendees,
  handleBulkRsvpEventAttendees,
  handleBulkSetAttendeeField,
  handleResendEventAttendeeTicket,
  handleGetAttendeeTicketLink,
  handleDismissAttendeeBounce,
  handleBulkResendTickets,
  handleExportAttendees,
  handleGetExportJob,
  handleDownloadExportJob,
  handleExportSelectedAttendees,
  handleRevokeAttendeeCheckIn,
  handleRevokeAttendeeItem,
  handleVoidAttendeeWalletPass,
  handleRestoreAttendeeWalletPass,
  handleReissueAttendeeWalletPass,
  handleRefreshAttendeeWalletStatus,
  handleDeleteAttendeeWalletPass,
  handleRemoveAttendeeWalletPass,
  handleAddAttendeeNote,
  handlePatchAttendeeNote,
  handleDeleteAttendeeNote,
} from "./admin/attendees-api-routes.js";
import { MAX_COMPANION_BODY_BYTES, handleDeleteAttendeeCompanion, handlePatchAttendeeCompanion } from "./admin/attendee-companion-routes.js";
import { handleRevealAttendeeAnswers, handleRevealRegistrationAnswers } from "./admin/sensitive-reveal-routes.js";
import { handleBulkEraseEventAttendees, handleEraseEventAttendee } from "./admin/attendee-erase-routes.js";
import {
  handleDeleteEventRegistrations,
  handleDeleteEventRegistrationsByFilter,
} from "./admin/registration-delete-routes.js";
import { handleBulkRemoveEventAttendees, handleRemoveEventAttendee } from "./admin/attendee-remove-routes.js";
import {
  handleGetWalletPushJob,
  handleGetWalletPushHistory,
  handleTriggerEventWideWalletPush,
} from "./admin/wallet-push-routes.js";
import {
  handleTriggerEventWideWalletRefreshStatus,
  handleGetWalletRefreshStatusJob,
} from "./admin/wallet-refresh-status-routes.js";
import {
  handleGetWalletCleanupJob,
  handleTriggerEventWideWalletRemoveInactive,
  handleTriggerEventWideWalletVoidActive,
} from "./admin/wallet-cleanup-routes.js";
import {
  handleWalletMessageSend,
  handleGetWalletMessageJob,
  handleGetWalletMessageHistory,
  handleSearchWalletMessageAttendees,
  WALLET_MESSAGE_SEND_BODY_MAX_BYTES,
} from "./admin/wallet-message-routes.js";
import { handleImportPreview, handleImportCommit, handleGetImportJob, handleGetImportTemplate, handleGetImportHistory, MAX_IMPORT_BODY_BYTES } from "./admin/import-api-routes.js";
import {
  handleListEventItems,
  handleCreateEventItem,
  handlePatchEventItem,
  handleDeleteEventItem,
  handleGetEventOpsConfig,
  handlePatchEventOpsConfig,
} from "./admin/event-items-api-routes.js";
import {
  handleGetReports,
  handleExportReports,
  handleGetWalletReports,
  handleGetCustomFieldReports,
  handleGetMailReports,
} from "./admin/reports-routes.js";
import { handleGetEventOverview } from "./admin/overview-routes.js";
import {
  handlePatchEventNote,
  handleCreateContact,
  handleUpdateContact,
  handleDeleteContact,
  handleCreateResource,
  handleUpdateResource,
  handleDeleteResource,
} from "./admin/event-context-routes.js";
import {
  handleDeleteUpload,
  handlePostEventBrandingUpload,
  handlePostThemeFontUpload,
  handlePostUpload,
} from "./admin/uploads-api-routes.js";
import {
  handleListEventImageAssets,
  handleCreateEventImageAsset,
  handleUpdateEventImageAsset,
  handleDeleteEventImageAsset,
} from "./admin/event-image-assets-routes.js";
import {
  handleListEventCustomFields,
  handleCreateEventCustomField,
  handleAddSuggestedEventCustomFields,
  handlePatchEventCustomField,
  handleReorderEventCustomFields,
  handleDeleteEventCustomField,
  handleGetEventCustomFieldOptionUsage,
} from "./admin/event-custom-fields-routes.js";
import {
  handleListLegalDocuments,
  handleGetLegalDocument,
  handlePutLegalDocument,
  handlePublishLegalDocument,
  handleUnpublishLegalDocument,
  handleDeleteLegalDocument,
  handlePreviewLegalHtml,
  handleGetLegalDraft,
  handlePutLegalDraft,
  handleDeleteLegalDraft,
} from "./admin/legal-documents-routes.js";
import {
  handleCountEventRegistrations,
  handleGetEventRegistration,
  handleListEventRegistrations,
} from "./admin/registrations-api-routes.js";
import {
  handleAcceptEventRegistrations,
  handleRejectEventRegistrations,
  handleRetryEventRegistrationMails,
} from "./admin/registration-decisions-routes.js";
import {
  MAX_REGISTRATION_PASSWORD_BODY_BYTES,
  handleDeleteRegistrationPassword,
  handlePutRegistrationPassword,
} from "./admin/registration-password-routes.js";
import {
  MAX_CUSTOM_DOMAIN_BODY_BYTES,
  handleGetEventCustomDomain,
  handlePutEventCustomDomain,
} from "./admin/event-custom-domain-routes.js";
import { handleCheckEventCustomDomain, type CustomDomainCheckDeps } from "./admin/event-custom-domain-check-routes.js";
import {
  MAX_REGISTRATION_SETTINGS_BODY_BYTES,
  handleGetEventRegistrationSettings,
  handlePutEventRegistrationSettings,
} from "./admin/event-registration-settings-routes.js";
import { MAX_LEGAL_BODY_BYTES } from "./legal/legal-documents.js";
import { loadPublishedLegalPage, respondLegalPage } from "./legal/legal-page.js";
import { respondRegistrationNotFound } from "./registration-page-security.js";
import { handleGetRegistrationForm } from "./registration/form-routes.js";
import {
  handleGetConfirmation,
  handlePostConfirmation,
  registrationConfirmGuards,
  type RegistrationConfirmDeps,
} from "./registration/confirm-route.js";
import { registrationSubmitGuards } from "./registration/submit-guards.js";
import { handlePostRegistration, type RegistrationSubmitDeps } from "./registration/submit-route.js";
import { handleSsoCallback, handleSsoStart } from "./registration/sso-routes.js";
import { GUEST_SSO_CALLBACK_PATH } from "./registration/sso-session.js";
import {
  configuredInstanceHostname,
  createGuestHostResolver,
  resolveInstanceHostname,
  type GuestHostCacheOptions,
} from "./guest-host/guest-host.js";
import {
  createGuestHostMiddleware,
  handleDomainCheck,
  hstsForError,
  isOtherEventOnGuestHost,
} from "./guest-host/guest-host-middleware.js";
import { DOMAIN_CHECK_PATH } from "./guest-host/guest-paths.js";
import {
  handleListEventTicketTypes,
  handleCreateEventTicketType,
  handlePatchEventTicketType,
  handleDeleteEventTicketType,
  handleCheckinTicketTypes,
} from "./admin/ticket-types-routes.js";
import { resolveUploadDir } from "./admin/branding-upload.js";
import {
  handleGetEventTemplate,
  handlePutEventTemplate,
  handlePreviewEventTemplate,
  handleTestSendEventTemplate,
  handleTestSendEventTemplateById,
  handleGetSystemTemplate,
  handlePutSystemTemplate,
  handlePreviewSystemTemplate,
  handleTestSendSystemTemplate,
  handleListEventDeliveries,
  handleGetEventDelivery,
  handleGetRenderedEventDelivery,
  handleExportEventDeliveries,
  handleListEventTemplates,
  handleGetEventTemplateById,
  handlePutEventTemplateById,
  handlePatchEventTemplateMetadata,
  handleCreateEventTemplate,
  handleDeleteEventTemplate,
  handlePreviewEventTemplateById,
  MAX_TEMPLATE_BODY_BYTES,
  MAX_TEMPLATE_TEST_SEND_BODY_BYTES,
  MAX_TEMPLATE_METADATA_BODY_BYTES,
} from "./admin/communication-api-routes.js";
import { handleBulkSend, handleBulkSendCancel, handleBulkSendStatus } from "./admin/bulk-send-routes.js";
import { handleEventStream } from "./admin/checkin-stream-routes.js";
import {
  handleGetCheckinEvents,
  handleCheckinScan,
  handleCheckinLookup,
  handleGetAttendeeCard,
  handleCheckinAdmit,
  handleCheckinItemAction,
  handleCheckinNote,
  handleCheckinUndo,
  handleCheckinStats,
  handleCheckinOpsConfig,
  handleCheckinHistory,
  eventIdFromCheckinBody,
} from "./admin/checkin-api-routes.js";
import { handleGetStaffTheme, handlePutStaffTheme } from "./admin/staff-api-routes.js";
import {
  handleGetMailSettings,
  handlePutMailSettings,
  handlePostMailSettingsTest,
  handlePostMailSettingsProbe,
  MAX_MAIL_SETTINGS_BODY_BYTES,
} from "./admin/mail-settings-routes.js";
import {
  handleGetEventMailSettings,
  handlePutEventMailSettings,
  handleDeleteEventMailSettings,
  handlePostEventMailSettingsTest,
  handlePostEventMailSettingsProbe,
} from "./admin/event-mail-settings-routes.js";
import type { MailSmtpProbeDeps } from "./admin/mail-settings-shared.js";
import {
  handleGetEventBounceIngestSettings,
  handlePutEventBounceIngestSettings,
  handlePostEventBounceIngestSettingsTest,
  handlePostEventBounceIngestSettingsRun,
} from "./admin/event-bounce-ingest-settings-routes.js";
import { handleGetEventLocation, handlePutEventLocation } from "./admin/event-location-routes.js";
import {
  handlePostGeocodingReverse,
  handlePostGeocodingSearch,
  handlePostGeocodingTimezone,
} from "./admin/geocoding-routes.js";
import { handleGetMapsConfig } from "./admin/maps-config-routes.js";
import {
  handleGetExternalServices,
  handlePutWeatherSettings,
  handlePutMapsSettings,
  handlePostWeatherTest,
  handlePostMapsTest,
} from "./admin/external-services-routes.js";
import {
  handleDeleteRegistrationTurnstile,
  handleGetRegistrationSsoProvider,
  handleGetRegistrationTurnstile,
  handlePutRegistrationTurnstile,
  handlePostRegistrationTurnstileTest,
} from "./admin/registration-settings-routes.js";
import {
  handleGetNotificationSettings,
  handlePutNotificationSettings,
  handlePostNotificationSettingsTest,
} from "./admin/notification-settings-routes.js";
import { buildGeocodingUserAgent } from "./maps/user-agent.js";
import { NominatimProvider } from "./maps/nominatim-provider.js";
import { createGeocodingCache } from "./maps/geocoding-cache.js";
import { GeocodingService } from "./maps/geocoding-service.js";
import { handleGetSetupChecks } from "./admin/setup-checks-routes.js";
import {
  handleAdminHealth,
} from "./admin/health-check-routes.js";
import { handlePostSetupComplete } from "./admin/setup-complete-routes.js";
import {
  handleGetSetupOrgBranding,
  handlePatchSetupOrgBranding,
} from "./admin/setup-org-branding-routes.js";
import {
  handleGetSetupSupportContact,
  handlePatchSetupSupportContact,
} from "./admin/setup-support-contact-routes.js";
import { handleGetSetup, handlePostSetup, resolveStaffEntryPath } from "./setup-routes.js";
import {
  handleGetSessions,
  handleRevokeSession,
  handleUpdateSessionDeviceLabel,
  handleRevokeAllOperatorSessions,
} from "./admin/sessions-routes.js";
import { handleExportAuditLog, handleGetAuditLog } from "./admin/audit-routes.js";
import { handleExportSecurityAuditLog, handleGetSecurityAuditLog } from "./admin/security-audit-routes.js";
import { handleGetSystemLogs } from "./admin/system-log-routes.js";
import {
  handleGetOrganizations,
  handleGetUsers,
  handleGetUserStats,
  handlePostUser,
  handlePatchUser,
  handleDeleteUser,
  handlePostUserRole,
  handleDeleteUserRole,
  handlePostResetUserMfa,
  handleDeleteUserExternalIdentity,
  handlePostResetUserPassword,
  handlePostRevokeUserSessions,
} from "./admin/users-routes.js";
import { handleGetRoleAssignments } from "./admin/role-assignments-routes.js";
import {
  handleGetChangePassword,
  handlePostChangePassword,
} from "./auth/change-password-routes.js";
import {
  handleGetAccount,
  handlePatchAccountProfile,
  handlePatchAccountPassword,
  handleDeleteAccountExternalIdentity,
  handleGetAccountSessions,
  handleDeleteAccountSession,
  handleDeleteAccountTrustedDevices,
  handlePostMfaEnroll as handlePostAccountMfaEnroll,
  handleDeleteMfaEnroll as handleDeleteAccountMfaEnroll,
  handlePostMfaConfirm as handlePostAccountMfaConfirm,
  handlePostMfaReset as handlePostAccountMfaReset,
  handlePostAccountWebauthnRegisterBegin,
  handlePostAccountWebauthnRegisterFinish,
  handlePostAccountWebauthnAssertBegin,
  handleGetAccountWebauthnCredentials,
  handleDeleteAccountWebauthnCredential,
  handleDeleteAccountTotp,
  handleGetAccountBackupCodesStatus,
  handlePostAccountRegenerateBackupCodes,
  MAX_WEBAUTHN_BODY_BYTES,
} from "./admin/account-routes.js";
import {
  handleGetAccountNotificationPreferences,
  handlePatchAccountNotificationPreference,
  handleGetAccountNotifications,
  handleGetAccountNotificationsUnreadCount,
  handlePatchAccountNotificationRead,
  handlePostAccountNotificationsMarkAllRead,
  handlePostAccountNotificationsClearAll,
} from "./admin/account-notifications-routes.js";
import {
  handleGetSystemSettings,
  handlePatchSystemSettings,
} from "./admin/system-settings-routes.js";
import { handlePostClientError } from "./admin/client-error-routes.js";
import { createStaffSpaHandlers } from "./staff-spa.js";
import { serveFontsourceFonts, serveTablerIcons } from "./vendor-assets.js";
import {
  handleApiListProviders,
  handleApiGetProvider,
  handleApiCreateProvider,
  handleApiUpdateProvider,
  handleApiToggleProvider,
  handleApiDiscoverProvider,
  handleApiDiscoverProviderPreview,
  handleApiTestProviderDraft,
  handleApiTestProvider,
  handleApiGetCfAccess,
  handleApiUpdateCfAccess,
  handleApiTestCfAccess,
} from "./admin/identity-api-routes.js";
import { resolveLogoutBaseUrl } from "./admin/oidc-redirect-uri.js";
import { applyBaselineSecurityHeaders } from "./security-headers.js";
import { rejectNulInRequestTarget, requestRejectionForError } from "./malformed-input.js";
import { isSecureRequest } from "./is-secure-request.js";
import { createRequestLogMiddleware, resolveLogHttpRequests } from "./request-log.js";
import { resolvePostLoginRedirectForUser } from "./auth/post-login-redirect.js";
import { handleReadyz } from "./ops/readyz.js";
import { handleOpsSystemLogIngest } from "./ops/system-log-ingest.js";
import { emitSystemLog, recordSystemLog } from "@admitto/shared/system-log";
import { eventEndsAtLocal, eventEndsAtUtc, isWalletAddClosed } from "@admitto/shared";

/** Injectable dependencies for `createApp()` (tests and custom deploy wiring). */
export interface CreateAppOptions {
  prisma?: PrismaClient;
  baseUrl?: string;
  checkinToken?: string | null;
  allowCheckinBearer?: boolean;
  skipCheckinBootValidation?: boolean;
  rateLimitStore?: RateLimitStore;
  adminDistRoot?: string;
  mailDeliveryDeps?: MailDeliveryDeps;
  /** Test-only injection for SMTP connection probe (nodemailer verify). */
  mailProbeDeps?: MailSmtpProbeDeps;
  /** Test-only injection point — bypasses the real Nominatim HTTP adapter. */
  geocodingProvider?: GeocodingProvider;
  /** Test-only injection point - static map PNG resolver for `/m/:eventId.png`. */
  eventStaticMapService?: Pick<EventStaticMapService, "getForEvent">;
  /** Test-only injection point — bypasses PassCreator env config / real HTTP for wallet routes. */
  walletPassProvider?: WalletPassProvider;
  opsHealthToken?: string | null;
  /** JSON access log per request (defaults to `LOG_HTTP_REQUESTS` env). */
  logHttpRequests?: boolean;
  /** Test-only injection points of `POST /r/:slug`: the transport of the bot challenge, the wait for a lock and the
   * floor of time of an answer. */
  registrationSubmit?: Pick<RegistrationSubmitDeps, "challenge" | "placement" | "pace">;
  /** Test-only injection point of `POST /r/:slug/confirm/:token`: the wait for a lock and the places among the writes. */
  registrationConfirm?: Pick<RegistrationConfirmDeps, "placement">;
  /** Test-only injection point of the memory of the events' own addresses (clock, lifetimes, size); see guest-host/guest-host.ts. */
  guestHosts?: GuestHostCacheOptions;
  /** Test-only injection point of the check of an event's own address (`POST .../custom-domain/check`): the lookup and the pinned request. */
  domainCheck?: NonNullable<CustomDomainCheckDeps["probe"]>;
}

/**
 * Liveness/readiness probe for Docker and reverse proxies.
 * Runs `SELECT 1` against Postgres; no auth; does not expose app version or secrets.
 */
async function handleHealthz(c: Context, db: PrismaClient) {
  applyBaselineSecurityHeaders((name, value) => c.header(name, value));
  try {
    await db.$queryRaw(Prisma.sql`SELECT 1`);
    return c.json({ status: "ok" }, 200);
  } catch {
    return c.json({ status: "unavailable" }, 503);
  }
}

function htmlWithSecurityHeaders(
  c: Context,
  html: string,
  status: 200 | 404 | 410 | 500,
  theme?: Awaited<ReturnType<typeof getBrandingTheme>> | null,
  logoUrl?: string | null,
) {
  for (const [name, value] of Object.entries(
    getTicketPageSecurityHeaders(theme, logoUrl, isSecureRequest(c)),
  )) {
    c.header(name, value);
  }
  return c.html(html, status);
}

/** Shared internal-token-vs-agency-payload branching for the ticket page and the wallet redirect
 * handler - split out of both callers to keep their own cognitive complexity under the SonarCloud
 * threshold (S3776), same reasoning as createApp's own markFailed extraction. Module scope (not a
 * createApp closure) since it captures nothing from there - SonarCloud S7721. `onMissing` builds
 * each caller's own error response (a redirect for the wallet handler, a rendered error page for
 * the ticket page). */
function resolveQrPayloadOrRespond(
  resolved: NonNullable<Awaited<ReturnType<typeof resolveTicket>>>,
  internalToken: string | undefined,
  logContext: string,
  onMissing: () => Response | Promise<Response>,
): string | Response | Promise<Response> {
  const { attendee } = resolved;
  if (resolved.mode === "internal") {
    if (!internalToken) {
      console.error(`Internal attendee ${attendee.id} missing token for ${logContext}`);
      return onMissing();
    }
    return buildQrPayload("internal", { token: internalToken });
  }
  const agencyPayload = attendee.qr_payload ?? attendee.external_uuid;
  if (!agencyPayload) {
    console.error(`Agency attendee ${attendee.id} has neither qr_payload nor external_uuid`);
    return onMissing();
  }
  return buildQrPayload("agency", { agencyPayload });
}

/** Marker `handleWalletRedirect`'s creation path returns for "nothing to hand out, and that is not
 * an error" - a redirect back to the ticket page without the retry notice. */
const WALLET_PASS_UNAVAILABLE = "unavailable" as const;

/** How long a short transaction of the wallet flow may take when it has to wait for an erasure of
 * the same attendee. Prisma's default of 5 s is not enough: a statement blocked on the row lock
 * keeps waiting for the erasure to end (it is not cut off at 5 s), but the transaction has expired
 * by then and its commit fails, so the work is lost. An erasure's own transaction may take 60 s
 * (attendee-erase-routes.ts); a single statement is cut by the database's statement timeout. */
const ERASURE_WAIT_TX_TIMEOUT_MS = 65_000;

/** What the on-demand wallet flow resolves to: the install links, "unavailable" (a quiet redirect
 * back to the ticket page) or null (a failure, redirected with a retry notice). */
type WalletPassUrls = { apple_url: string | null; android_url: string | null };
type WalletPassUrlsOutcome = WalletPassUrls | typeof WALLET_PASS_UNAVAILABLE | null;

/** A pass Admitto will never hand out (again) through the public Add to Wallet tap: voided and
 * expired are not revived from here (Restore is an explicit staff action, expiry is permanent), and
 * a pass removed at the provider no longer exists there. */
function isWalletPassUnavailable(
  pass: { status: string; provider_removed_at: Date | null } | null | undefined,
): boolean {
  if (!pass) return false;
  return pass.provider_removed_at !== null || pass.status === "voided" || pass.status === "expired";
}

/** Which Add to Wallet buttons the ticket page offers: the configured platforms, minus everything
 * once the event is over or archived, or once this attendee's pass can no longer be added
 * (voided, expired or removed). The pass is only looked up when a button would otherwise show, and
 * a failed lookup keeps the buttons (the route itself re-checks). Module scope, like
 * computeWalletPlatformVisibility, to keep renderTicketPage's cognitive complexity down. */
async function resolveWalletOffer(
  db: PrismaClient,
  event: Parameters<typeof computeWalletPlatformVisibility>[0] & Parameters<typeof isWalletAddClosed>[0],
  attendeeId: string,
  hasInjectedWalletProvider: boolean,
): Promise<{ apple: boolean; google: boolean; samsung: boolean }> {
  const visible = computeWalletPlatformVisibility(event, hasInjectedWalletProvider);
  const none = { apple: false, google: false, samsung: false };
  if (!visible.apple && !visible.google && !visible.samsung) return none;
  if (isWalletAddClosed(event)) return none;
  try {
    const pass = await db.walletPass.findUnique({
      where: { attendee_id: attendeeId },
      select: { status: true, provider_removed_at: true },
    });
    return isWalletPassUnavailable(pass) ? none : visible;
  } catch (err) {
    console.error("walletPass lookup (ticket page) failed:", { reason: walletFailureCode(err) });
    return visible;
  }
}

// No template or API key configured for this event yet (Event settings -> Wallet) - the
// /wallet/:platform routes would only redirect back with walletError=1 (resolveWalletProvider
// returns null without both), so don't offer them. The master switch and each platform's own
// toggle independently gate visibility too. `hasInjectedWalletProvider` is the same test-only
// injection escape hatch resolveWalletProvider itself checks first. Split out of
// renderTicketPage (inside createApp) to keep that function's own cognitive complexity under
// Sonar's threshold (S3776) - pure, no closure state needed, so it lives at module scope rather
// than being recreated on every createApp() call (SonarCloud S7721).
function computeWalletPlatformVisibility(
  event: {
    walletEnabled: boolean;
    walletTemplateId: string | null;
    walletApiKeyEnc: string | null;
    walletAppleEnabled: boolean;
    walletGoogleEnabled: boolean;
    walletSamsungEnabled: boolean;
  },
  hasInjectedWalletProvider: boolean,
): { apple: boolean; google: boolean; samsung: boolean } {
  const walletConfigured =
    event.walletEnabled &&
    event.walletTemplateId !== null &&
    (hasInjectedWalletProvider || event.walletApiKeyEnc !== null);
  return {
    apple: walletConfigured && event.walletAppleEnabled,
    google: walletConfigured && event.walletGoogleEnabled,
    // Inert badge only - no createPass route exists for Samsung yet (PassCreator has no API
    // support), see TicketPageOptions.walletSamsungBadge's own doc comment.
    samsung: walletConfigured && event.walletSamsungEnabled,
  };
}

/** Build the Admitto Hono app (public tickets, auth, check-in API, operator HTML). */
export function createApp(options: CreateAppOptions = {}) {
  const db = options.prisma ?? defaultPrisma;
  const mailInjectedBaseUrl = options.baseUrl;
  const allowCheckinBearer = options.allowCheckinBearer ?? resolveAllowCheckinBearer();
  const checkinToken =
    options.checkinToken !== undefined ? options.checkinToken : resolveCheckinToken();

  if (!options.skipCheckinBootValidation) {
    validateCheckinBootConfig({
      ...process.env,
      ALLOW_CHECKIN_BEARER: allowCheckinBearer ? "true" : "",
      CHECKIN_OPERATOR_TOKEN: checkinToken ?? "",
    });
    validateOpsHealthBootConfig(process.env);
    validateRedisBootConfig(process.env);
    validateEncryptionKeyBootConfig(process.env);
    validateTrustedProxyCidrsBootConfig(process.env);
  }

  const checkinGateConfig: CheckinGateConfig = {
    allowBearer: allowCheckinBearer,
    operatorToken: checkinToken,
  };
  const checkinAuthDeps = { prisma: db, config: checkinGateConfig };
  const mailDeliveryDeps = options.mailDeliveryDeps ?? {};
  const mailProbeDeps = options.mailProbeDeps ?? {};
  const geocodingProvider: GeocodingProvider =
    options.geocodingProvider ??
    new NominatimProvider({
      baseUrl: () => resolveGeocodingConfig().baseUrl,
      timeoutMs: () => resolveGeocodingConfig().timeoutMs,
      buildUserAgent: () => buildGeocodingUserAgent(db),
    });
  const geocodingService = new GeocodingService(
    geocodingProvider,
    createGeocodingCache(),
    () => resolveGeocodingConfig().baseUrl,
  );
  const eventStaticMapService = options.eventStaticMapService ?? new EventStaticMapService();

  // UI maps settings into the sync cache used by list cards / static maps / health.
  void refreshMapsConfigCache(db).catch((err) => {
    console.error("maps config cache refresh failed:", err);
    setMapsConfigCache(builtInMapsConfig());
  });
  // Other instances that save maps settings publish on Redis; mark this process stale.
  startMapsConfigInvalidationSubscriber();

  const app = new Hono();
  // Catch route errors once with enough request context in System logs. Keep raw exception
  // diagnostics on stderr. Live-tail gets error class/code only - never stack, Prisma detail,
  // or concrete request paths beyond the matched route template.
  app.onError((err, c) => {
    // The application owns HSTS (D-L3, nginx adds none): an answer written here has none from a route, and a failed lookup of the host
    // throws before the middleware can set it.
    const hsts = hstsForError(c);
    if (hsts !== null) c.header("Strict-Transport-Security", hsts);
    if (err instanceof HTTPException) return err.getResponse();

    // Hono only invokes onError for Error instances (non-Error throws bypass it).
    const errorName = err.name;
    const errorCode =
      "code" in err && typeof err.code === "string" ? err.code : undefined;
    const logFields = {
      method: c.req.method,
      path: routePath(c) || "/[unmatched]",
      error_name: errorName,
      ...(errorCode ? { error_code: errorCode } : {}),
    };
    // A database error the request itself caused (a missing record, a value Postgres refuses to
    // store) is the caller's mistake, not an outage: a 4xx, logged as a warning.
    const rejection = requestRejectionForError(err);
    if (rejection) {
      emitSystemLog("api", "warn", "request_rejected", logFields);
      return c.json({ error: rejection.error }, rejection.status);
    }

    console.error("unhandled_exception:", err);
    emitSystemLog("api", "error", "unhandled_exception", logFields);
    return c.json({ error: "internal_error" }, 500);
  });
  // First middleware so the access log also covers 404s and rate-limited requests.
  if (options.logHttpRequests ?? resolveLogHttpRequests()) {
    app.use("*", createRequestLogMiddleware());
  }
  // Routing by host (D-C6, 119b): before every other middleware and route, so that on the verified own address of an event nothing
  // but the guest's side of that event exists (a hidden path gets the one public 404, with none of the headers below), and the
  // kind of host is known to the handlers that must keep one address to one event. What it lets through is guest-host/guest-paths.ts.
  const readInstanceHostname = () => resolveInstanceHostname(() => resolveInstanceBaseUrl(db, process.env, mailInjectedBaseUrl));
  const guestHosts = createGuestHostResolver(db, readInstanceHostname, options.guestHosts);
  app.use(
    "*",
    createGuestHostMiddleware({
      resolver: guestHosts,
      configuredInstanceHostname: () => configuredInstanceHostname(mailInjectedBaseUrl),
    }),
  );
  // Applied after next() so it lands on responses handlers build via c.json()/c.body()
  // AND ones that return a bare `new Response(...)` (e.g. CSV/PDF/XLSX exports) — Hono only
  // merges pre-next() c.header() calls into responses built through its own c.json()/c.body().
  // Staff API answers are per user and carry personal data, and check-in tablets are shared
  // devices, so no browser or proxy may keep them. A handler that sets its own Cache-Control keeps
  // it (the live check-in stream sends no-cache).
  app.use("/api/*", async (c, next) => {
    await next();
    applyBaselineSecurityHeaders((name, value) => c.header(name, value));
    if (!c.res.headers.has("Cache-Control")) c.header("Cache-Control", "no-store");
  });
  // After the header middleware above, so its 400 still gets those headers on /api.
  app.use("*", rejectNulInRequestTarget);
  // Only the admin app itself reads the staff API; one of its GET routes starts a job (rejectCrossSiteRead).
  app.use("/api/admin/*", rejectCrossSiteRead);
  const rateLimitStore = options.rateLimitStore ?? createRateLimitStore();
  const opsHealthToken = resolveOpsHealthTokenOption(options.opsHealthToken);
  const readyzRateLimit = rateLimit(rateLimitStore, "ops:readyz");
  const opsSystemLogRateLimit = rateLimit(rateLimitStore, "ops:system-logs");
  const walletWebhookRateLimit = rateLimit(rateLimitStore, "wallet:webhook");
  const healthzRateLimit = createHealthzRateLimitMiddleware(rateLimitStore);
  const publicRateLimit = createPublicRateLimitMiddleware(rateLimitStore);
  const loginRateLimitJson = createLoginRateLimitMiddleware(rateLimitStore, { format: "json" });
  const loginRateLimitHtml = createLoginRateLimitMiddleware(rateLimitStore, { format: "text" });
  // Own buckets, not loginRateLimitJson - a passkey-login round trip has no session and no
  // email to also throttle per-account against. Begin and finish each get their own bucket
  // (see policies.ts's "auth:passkey-login-begin-ip" / "-finish-ip") rather than sharing one -
  // a shared bucket meant every successful sign-in spent 2 of its 10 hits, and a cancelled or
  // retried ceremony spent more, so a handful of staff signing in behind the same office/VPN/NAT
  // address within a minute could lock everyone else out even with every ceremony succeeding.
  const passkeyLoginBeginRateLimitJson = createLoginRateLimitMiddleware(rateLimitStore, {
    format: "json",
    policyKey: "auth:passkey-login-begin-ip",
  });
  const passkeyLoginFinishRateLimitJson = createLoginRateLimitMiddleware(rateLimitStore, {
    format: "json",
    policyKey: "auth:passkey-login-finish-ip",
  });
  const accountIpRateLimit = rateLimit(rateLimitStore, "auth:account-ip");
  const oidcAuthRateLimit = rateLimit(rateLimitStore, "auth:oidc");
  const mfaEnrollRateLimitJson = createMfaEnrollRateLimitMiddleware(rateLimitStore, { format: "json" });
  const mfaEnrollRateLimitHtml = createMfaEnrollRateLimitMiddleware(rateLimitStore, { format: "text" });
  const htmlPostCsrf = createCrossSitePostGuard({ format: "text" });
  const jsonPostCsrf = createCrossSitePostGuard({ format: "json" });
  const resolveStaffEntry = () => resolveStaffEntryPath(db);
  const requireSession = createRequireSession(db);
  const requireSessionHtml = createRequireSession(db, { resolveRedirectTo: resolveStaffEntry });
  const requirePartialSession = createRequirePartialSession(db);
  const requirePartialSessionHtml = createRequirePartialSession(db, {
    resolveRedirectTo: resolveStaffEntry,
  });
  // Forced password change is its own constrained stage; only sessions in that
  // stage may reach `/change-password`, and full sessions never can (IAM-001).
  const requireChangePasswordSession = createRequirePartialSession(db, {
    resolveRedirectTo: resolveStaffEntry,
    allowedStages: [SESSION_STAGE.CHANGE_PASSWORD_REQUIRED],
  });
  const requireAdminAccess = createAdminAccessMiddleware(db);
  const staffAdminGate = createStaffAdminGate(db);
  /** Middleware: event manage access, then archived read-only guard, then route handler. */
  const guardArchivedEvent = (handler: (c: Context) => Response | Promise<Response>) =>
    withEventArchiveGuard(db, handler);
  const adminResendRateLimit = rateLimit(rateLimitStore, "admin:resend");
  const adminBulkResendRateLimit = rateLimit(rateLimitStore, "admin:resend-bulk");
  const adminPiiExportRateLimit = rateLimit(rateLimitStore, "admin:export-pii");
  const adminExportRateLimit = rateLimit(rateLimitStore, "admin:export");
  const adminCommunicationRateLimit = rateLimit(rateLimitStore, "admin:test-send");
  const adminMailSettingsRateLimit = rateLimit(rateLimitStore, "admin:mail-transport-test");
  const adminEventMailSettingsRateLimit = rateLimit(rateLimitStore, "admin:event-mail-transport-test");
  const adminMailDiagnosticsRateLimit = rateLimit(rateLimitStore, "admin:mail-diagnostics");
  const adminWeatherTestRateLimit = rateLimit(rateLimitStore, "admin:weather-test");
  const adminNotificationSettingsTestRateLimit = rateLimit(rateLimitStore, "admin:notification-settings-test");
  const adminEventMailDiagnosticsRateLimit = rateLimit(rateLimitStore, "admin:event-mail-diagnostics");
  const adminHealthLiveRateLimit = rateLimit(rateLimitStore, "admin:health-live");
  const adminDomainCheckRateLimit = rateLimit(rateLimitStore, "admin:domain-check");
  const accountNotificationsPollRateLimit = rateLimit(rateLimitStore, "account:notifications-poll");
  const adminImportPreviewRateLimit = rateLimit(rateLimitStore, "admin:import-preview");
  const adminAttendeesSearchRateLimit = rateLimit(rateLimitStore, "admin:attendees-search");
  const adminGeocodingSearchRateLimit = rateLimit(rateLimitStore, "admin:geocoding-search");
  const adminGeocodingTimezoneRateLimit = rateLimit(rateLimitStore, "admin:geocoding-timezone");
  const adminLegalDraftRateLimit = rateLimit(rateLimitStore, "admin:legal-draft");
  const adminImportCommitRateLimit = rateLimit(rateLimitStore, "admin:import-commit");
  const adminImportJobStatusRateLimit = rateLimit(rateLimitStore, "admin:import-job-status");
  const adminWalletPushJobStatusRateLimit = rateLimit(rateLimitStore, "admin:wallet-push-job-status");
  const adminWalletRefreshStatusJobStatusRateLimit = rateLimit(
    rateLimitStore,
    "admin:wallet-refresh-status-job-status",
  );
  const adminWalletCleanupJobStatusRateLimit = rateLimit(rateLimitStore, "admin:wallet-cleanup-job-status");
  const adminWalletMessageJobStatusRateLimit = rateLimit(rateLimitStore, "admin:wallet-message-job-status");
  const adminWalletMessageSendRateLimit = rateLimit(rateLimitStore, "admin:wallet-message-send");
  const adminAttendeePatchRateLimit = rateLimit(rateLimitStore, "admin:attendee-patch");
  const adminSensitiveRevealRateLimit = rateLimit(rateLimitStore, "admin:sensitive-reveal");
  const adminUserRevokeSessionsRateLimit = rateLimit(rateLimitStore, "admin:user-revoke-sessions");
  const adminWalletActionRateLimit = rateLimit(rateLimitStore, "admin:wallet-action");
  const adminWalletActionBulkRateLimit = rateLimit(rateLimitStore, "admin:wallet-action-bulk");
  const adminAttendeeBulkMutationRateLimit = rateLimit(rateLimitStore, "admin:attendee-bulk-mutation");
  const adminBulkSendCancelRateLimit = rateLimit(rateLimitStore, "admin:bulk-send-cancel");
  const adminClientErrorRateLimit = rateLimit(rateLimitStore, "admin:client-error");
  /** Wraps a wallet limiter so a route only spends that budget when the event actually has wallet
   * configured - unlike the explicit bulk-wallet-void/reissue/delete routes (always a wallet action
   * by definition), bulk-revoke-pass / erase / remove are general-purpose mutations that only
   * *sometimes* cascade into PassCreator calls (deleteWalletPassesBestEffort /
   * syncWalletPassOnStatusChangeBestEffort / deleteErasedWalletPasses), and were charging the
   * strict wallet budget even for an event with wallet disabled entirely (bot review, PR #1064
   * round 3). Checks only the event's wallet config, not whether the specific selected attendees
   * have a wallet pass - the cheaper of the two checks the finding named, and still closes the
   * common case (wallet not configured for this event at all). */
  function ifWalletConfigured(limiter: (c: Context, next: Next) => Promise<Response | void>) {
    return async (c: Context, next: Next): Promise<Response | void> => {
      const eventId = c.req.param("eventId");
      const event = eventId
        ? await db.event.findUnique({
            where: { id: eventId },
            select: { wallet_template_id: true, wallet_api_key_enc: true },
          })
        : null;
      // Same "is wallet actually usable for this event" check resolveWalletProvider itself makes
      // (packages/wallet/src/resolve-provider.ts) - deliberately not also checking the org/event's
      // own wallet_enabled toggle, since that governs whether *new* passes get issued, not whether
      // an existing pass can still be voided/restored/deleted (same reasoning already applied to
      // deleteWalletPassesBestEffort's own erasure path).
      const walletConfigured = Boolean(event?.wallet_template_id && event?.wallet_api_key_enc);
      if (!walletConfigured) {
        await next();
        return;
      }
      return limiter(c, next);
    };
  }
  /** For a route that can make one provider call per selected attendee (bulk-revoke-pass, bulk-erase,
   * bulk-remove). */
  const walletActionBulkRateLimitIfWalletConfigured = ifWalletConfigured(adminWalletActionBulkRateLimit);
  /** For a route that can make one provider call for the one attendee it acts on (erase, remove). */
  const walletActionRateLimitIfWalletConfigured = ifWalletConfigured(adminWalletActionRateLimit);
  const adminTemplatePreviewRateLimit = rateLimit(rateLimitStore, "admin:template-preview");
  const adminAuthProviderOpsRateLimit = rateLimit(rateLimitStore, "admin:oidc-provider-ops");
  const checkinScanRateLimit = rateLimit(rateLimitStore, "checkin:scan");
  const checkinHistoryRateLimit = rateLimit(rateLimitStore, "checkin:history");
  const checkinStreamRateLimit = rateLimit(rateLimitStore, "checkin:stream");
  const importBodyLimit = bodyLimit({
    maxSize: MAX_IMPORT_BODY_BYTES,
    onError: (c) => c.json({ error: "file too large" }, 400),
  });
  const templateBodyLimit = bodyLimit({
    maxSize: MAX_TEMPLATE_BODY_BYTES,
    onError: (c) => c.json({ error: "template too large" }, 400),
  });
  const legalDocumentBodyLimit = bodyLimit({
    maxSize: MAX_LEGAL_BODY_BYTES,
    onError: (c) => c.json({ error: "request too large" }, 400),
  });
  const registrationPasswordBodyLimit = bodyLimit({
    maxSize: MAX_REGISTRATION_PASSWORD_BODY_BYTES,
    onError: (c) => c.json({ error: "request too large" }, 400),
  });
  const customDomainBodyLimit = bodyLimit({
    maxSize: MAX_CUSTOM_DOMAIN_BODY_BYTES,
    onError: (c) => c.json({ error: "request too large" }, 400),
  });
  const registrationSettingsBodyLimit = bodyLimit({
    maxSize: MAX_REGISTRATION_SETTINGS_BODY_BYTES,
    onError: (c) => c.json({ error: "request too large" }, 400),
  });
  const companionBodyLimit = bodyLimit({
    maxSize: MAX_COMPANION_BODY_BYTES,
    onError: (c) => c.json({ error: "request too large" }, 400),
  });
  const templateTestSendBodyLimit = bodyLimit({
    maxSize: MAX_TEMPLATE_TEST_SEND_BODY_BYTES,
    onError: (c) => c.json({ error: "request too large" }, 400),
  });
  const templateMetadataBodyLimit = bodyLimit({
    maxSize: MAX_TEMPLATE_METADATA_BODY_BYTES,
    onError: (c) => c.json({ error: "request too large" }, 400),
  });
  const mailSettingsBodyLimit = bodyLimit({
    maxSize: MAX_MAIL_SETTINGS_BODY_BYTES,
    onError: (c) => c.json({ error: "request too large" }, 400),
  });
  const walletMessageBodyLimit = bodyLimit({
    maxSize: WALLET_MESSAGE_SEND_BODY_MAX_BYTES,
    onError: (c) => c.json({ error: "request too large" }, 400),
  });
  const uploadBodyLimit = bodyLimit({
    maxSize: Math.ceil(2.1 * 1024 * 1024),
    onError: (c) => c.json({ error: "file too large" }, 413),
  });
  // Font files run larger than the branding-image cap above (MAX_FONT_UPLOAD_BYTES, branding-upload.ts).
  const fontUploadBodyLimit = bodyLimit({
    maxSize: Math.ceil(5.1 * 1024 * 1024),
    onError: (c) => c.json({ error: "file too large" }, 413),
  });
  // Every route that can carry a WebAuthn ceremony response (registration, assertion, or a
  // step-up proof on an account-security action) - bounds the decode/CBOR-parse/crypto-verify
  // work `@simplewebauthn/server` does on the body, and rejects an oversized request before it's
  // ever buffered/parsed, not just once the zod schema's own `.max()` calls see it.
  const webauthnBodyLimit = bodyLimit({
    maxSize: MAX_WEBAUTHN_BODY_BYTES,
    onError: (c) => c.json({ error: "request too large" }, 400),
  });
  // Every bulk-attendee route whose body is just an attendeeIds array (up to BULK_SEND_LIMIT =
  // 500 UUID-length ids, each now capped at 128 chars in its own zod schema) - a few hundred KB
  // is generous headroom for that shape while still rejecting a grossly oversized body before
  // it's ever buffered/parsed, same rationale as webauthnBodyLimit above.
  const bulkAttendeeIdsBodyLimit = bodyLimit({
    maxSize: Math.ceil(0.5 * 1024 * 1024),
    onError: (c) => c.json({ error: "request too large" }, 400),
  });
  // Pre-authentication routes (login, setup, and every step reachable with only a password: MFA code
  // entry and enrollment, the forced password change) carry a handful of short fields.
  // Without a cap the body is buffered whole before any credential check, and the Origin-header
  // CSRF guard is satisfied by an attacker-chosen header, so size has to be bounded here. Where a
  // route has an IP rate limiter it runs first: a chunked body is read up to the cap before the
  // 413, so a limiter placed after this one would never see those requests.
  const preAuthBodyLimit = bodyLimit({
    maxSize: 16 * 1024,
    onError: (c) => c.json({ error: "request too large" }, 413),
  });
  // Wallet provider webhooks are parsed before the signature can be checked, so cap the body first.
  const walletWebhookBodyLimit = bodyLimit({
    maxSize: 64 * 1024,
    onError: (c) => c.json({ error: "request too large" }, 413),
  });
  const checkInPanelGuard = createCheckInPanelCapabilityGuard(db);
  const checkinStreamRevalidator = createCheckinStreamRevalidator(checkinAuthDeps);
  const staffSpa = createStaffSpaHandlers({ distRoot: options.adminDistRoot, db });

  void sweepExpiredOidcAuthStates(db).catch((err) => {
    console.error("OidcAuthState sweep failed:", err);
  });

  async function loadOptionalBrandingTheme() {
    try {
      return await getBrandingTheme(db);
    } catch {
      return null;
    }
  }

  /** Branded public HTML 404/500. Theme load is optional: skip on global misses (no DB flood). */
  async function renderPublicHtmlError(
    c: Context,
    status: 404 | 500,
    options: { loadTheme?: boolean } = {},
  ) {
    const theme = options.loadTheme === false ? null : await loadOptionalBrandingTheme();
    const html = status === 404 ? renderNotFound(theme) : renderServerError(theme);
    return htmlWithSecurityHeaders(c, html, status, theme);
  }

  /** Per-attendee in-flight lock for the wallet pass creation below - two near-simultaneous first
   * clicks for the same attendee (e.g. a work computer and a phone, both before either has
   * written a WalletPass row yet) would otherwise both reach createPass concurrently.
   * PassCreator's enforceUniqueUserProvidedId isn't strongly consistent under real concurrency
   * either (same class of lag as its search index - see recoverDuplicatePass above), so both
   * calls can succeed and mint two separate passes; markActive's upsert then silently discards
   * whichever DB write loses the race, leaving the other one orphaned at the provider forever -
   * invisible to every future push/void, since nothing here ever learns its id (observed live
   * 2026-08-25). One lock per running `app` instance is enough for this app's actual deployment
   * topology (a single `app` container - deploy/README.md), not a distributed one.
   */
  const walletCreateLocks = new Map<string, Promise<WalletPassUrlsOutcome>>();

  /**
   * On-demand wallet pass: creates (once) or reuses the attendee's WalletPass, then 302s to the
   * provider URL. Never a bare 500 - failures redirect back to the ticket page with a retry
   * notice (ADR 0041 §3b).
   */
  async function handleWalletRedirect(
    c: Context,
    resolved: NonNullable<Awaited<ReturnType<typeof resolveTicket>>>,
    platform: "apple" | "google",
    backHref: string,
    internalToken?: string,
  ): Promise<Response> {
    const { attendee, event } = resolved;

    if (!isAdmittable(attendee.status as AttendeeStatus)) {
      return c.redirect(backHref, 302);
    }
    // Over or archived: nothing to hand out, and no error - the ticket page has already dropped
    // the buttons, this covers an old link (mail, bookmark).
    if (isWalletAddClosed(event)) {
      return c.redirect(backHref, 302);
    }
    const platformEnabled =
      event.walletEnabled &&
      (platform === "apple" ? event.walletAppleEnabled : event.walletGoogleEnabled);
    if (!platformEnabled) {
      return c.redirect(backHref, 302);
    }
    const walletProvider = resolveWalletProvider(event, options.walletPassProvider);
    if (!walletProvider) {
      return c.redirect(`${backHref}?walletError=1`, 302);
    }
    const provider: WalletPassProvider = walletProvider;

    // Same QR payload the attendee's own ticket page encodes - the wallet pass's barcode must
    // match it exactly, or scanning the wallet pass at check-in won't resolve to this attendee.
    const qrPayloadResult = await resolveQrPayloadOrRespond(resolved, internalToken, "wallet QR", () =>
      c.redirect(`${backHref}?walletError=1`, 302),
    );
    if (typeof qrPayloadResult !== "string") return qrPayloadResult;
    // Narrowed local: a nested function declaration below (resolvePassUrls) doesn't inherit the
    // typeof-narrowing above on the outer closure variable (see AGENTS.md's React-state note for
    // the same TypeScript limitation) - capture it as a definitely-string const instead.
    const qrPayload: string = qrPayloadResult;

    let existing: Awaited<ReturnType<typeof db.walletPass.findUnique>>;
    try {
      existing = await db.walletPass.findUnique({ where: { attendee_id: attendee.id } });
    } catch (err) {
      console.error("walletPass lookup failed:", { reason: walletFailureCode(err) });
      recordSystemLog({
        level: "error",
        source: "api",
        message: "wallet_pass_lookup_failed",
        fields: { eventId: event.id, attendeeId: attendee.id },
      });
      return c.redirect(`${backHref}?walletError=1`, 302);
    }
    if (isWalletPassUnavailable(existing)) return c.redirect(backHref, 302);

    /** Returns null (after logging) instead of throwing - a database error here must still land
     * on the retry redirect below, not escape to app.onError as a bare JSON 500. Also guards
     * against a narrow but real race with Event Settings' wallet-credential change guard
     * (event-settings-routes.ts's guardWalletCredentialChange/guardWalletTemplateChangeInTx): that
     * guard checks "has any pass been issued yet" before letting an admin change the event's
     * Template ID, but `provider` above was already resolved from the event snapshot
     * `resolveTicket` read at the top of this request - an admin's Template ID change landing
     * between that snapshot and this function's own write would otherwise let a pass just created
     * under the *old* template persist as "active" under a template Admitto no longer records
     * using anywhere, permanently orphaning it (sync, void/restore, push would all target the
     * wrong template from then on - CodeRabbit review). The recheck below and the upsert that
     * follows it run inside one transaction, under the same per-event advisory lock the admin
     * guard's own transaction takes (acquireWalletTemplateLock) - without that, the recheck and
     * the upsert are still two separate, unsynchronized statements, and an admin's change landing
     * in the gap between them reopens the exact same race one layer down (CodeRabbit review). A
     * mismatch means saving this pass as active would already be too late, so it's marked failed
     * instead - the attendee's next tap re-resolves the event fresh and creates a new pass under
     * the now-current template instead of silently keeping the stale one. */
    async function markActive(
      userProvidedId: string,
      result: WalletPassResult,
      expirationDateSent: string | undefined,
    ): Promise<WalletPassUrlsOutcome> {
      let templateChanged = false;
      let expirationChanged = false;
      let attendeeGone = false;
      let expiresAt: Date | null = null;
      try {
        await db.$transaction(async (tx) => {
          // The attendee row first, before the event-wide advisory lock: waiting behind a running
          // erasure while holding that lock would stall every other first-time pass of the event.
          // The pass was just created at the provider with this attendee's data. If an erasure
          // committed meanwhile, or the attendee was removed (no row left), no install links are
          // saved (see deleteOrphanPassOfGoneAttendee).
          if (isAttendeeGone(await lockAttendeeRow(tx, attendee.id))) {
            attendeeGone = true;
            return;
          }
          await acquireWalletTemplateLock(tx, event.id);
          const currentEvent = await tx.event.findUnique({
            where: { id: event.id },
            select: {
              wallet_template_id: true,
              wallet_expiration_mode: true,
              date: true,
              event_hours_start: true,
              event_hours_end: true,
              timezone: true,
            },
          });
          if (currentEvent?.wallet_template_id !== event.walletTemplateId) {
            templateChanged = true;
            return;
          }
          // Admitto's own canonical value, never re-derived from anything the provider reports
          // back (plan v4.2 step 6) - null when the event's wallet_expiration_mode is "none", so
          // a pass from an event that has never turned this on gets no expires_at at all. Read
          // under the same lock/recheck as wallet_template_id above, not the outer `event`
          // snapshot resolveTicket took at the top of the request: an admin's settings save
          // enabling/disabling this mode, or - independent of the mode itself - rescheduling the
          // event's own date/hours/timezone while wallet_expiration_mode stays "event_end"
          // throughout, can both land during the provider round-trip this function is called
          // after, and the snapshot would otherwise silently win either race (CodeRabbit review:
          // the mode-only check below used to miss a same-mode reschedule entirely).
          const freshEventEnd = {
            date: currentEvent.date,
            eventHoursStart: currentEvent.event_hours_start,
            eventHoursEnd: currentEvent.event_hours_end,
            timezone: currentEvent.timezone,
          };
          const freshLocal = currentEvent.wallet_expiration_mode === "event_end" ? eventEndsAtLocal(freshEventEnd) : null;
          const freshExpirationDate = freshLocal ? `${freshLocal.day} ${freshLocal.time}` : undefined;
          expiresAt = freshLocal ? eventEndsAtUtc(freshEventEnd) : null;
          // The provider call already happened (createOrRecoverPass, before this transaction) with
          // whatever expirationDate the *stale* snapshot computed - unlike wallet_template_id,
          // there's no way to undo that call. Comparing the exact string (not just "was one sent
          // at all") catches a same-mode reschedule too, not only a mode flip. Detecting a
          // mismatch here and refusing to persist "active" (same recovery as templateChanged: mark
          // failed, let the next tap create a fresh pass with a consistent createPass call) is
          // still worth it, because the dangerous direction (a provider-side expirationDate now
          // stale) has no confirmed way to be cleared later - see guardWalletExpirationModeChange's
          // own doc comment.
          if (expirationDateSent !== freshExpirationDate) {
            expirationChanged = true;
            return;
          }
          await tx.walletPass.upsert({
            where: { attendee_id: attendee.id },
            create: {
              attendee_id: attendee.id,
              provider: "passcreator",
              provider_pass_id: result.providerPassId,
              user_provided_id: userProvidedId,
              download_url: result.downloadUrl,
              apple_url: result.appleUrl,
              android_url: result.androidUrl,
              status: "active",
              issued_at: new Date(),
              expires_at: expiresAt,
            },
            update: {
              provider: "passcreator",
              provider_pass_id: result.providerPassId,
              user_provided_id: userProvidedId,
              download_url: result.downloadUrl,
              apple_url: result.appleUrl,
              android_url: result.androidUrl,
              status: "active",
              last_error_code: null,
              issued_at: new Date(),
              expires_at: expiresAt,
            },
          });
        }, { timeout: ERASURE_WAIT_TX_TIMEOUT_MS });
      } catch (err) {
        console.error("walletPass upsert (active) failed:", { reason: walletFailureCode(err) });
        recordSystemLog({
          level: "error",
          source: "api",
          message: "wallet_pass_upsert_failed",
          fields: { eventId: event.id, attendeeId: attendee.id, providerPassId: result.providerPassId },
        });
        // The new pass must not stay at the provider with nothing tracking it if the attendee was
        // erased or removed meanwhile. Whatever made the save fail, the erasure or removal may
        // still be open: the check takes the attendee's row lock, so it waits for it and sees its
        // result.
        if (await isAttendeeGoneNow()) {
          await deleteOrphanPassOfGoneAttendee(userProvidedId, result.providerPassId);
          return WALLET_PASS_UNAVAILABLE;
        }
        return null;
      }
      if (attendeeGone) {
        await deleteOrphanPassOfGoneAttendee(userProvidedId, result.providerPassId);
        return WALLET_PASS_UNAVAILABLE;
      }
      if (templateChanged) return dropPassMadeUnderChangedCredentials(result.providerPassId);
      if (expirationChanged) {
        recordSystemLog({
          level: "error",
          source: "api",
          message: "wallet_pass_expiration_changed_mid_issuance",
          fields: { eventId: event.id, attendeeId: attendee.id },
        });
        return markFailed("wallet_expiration_changed");
      }
      return { apple_url: result.appleUrl, android_url: result.androidUrl };
    }

    /** True when the attendee has been erased or removed, read under their row lock: an erasure or
     * removal that is still open is waited for, where a plain read would show the attendee as they
     * were before it began. Best effort: a failed read counts as "still there". */
    async function isAttendeeGoneNow(): Promise<boolean> {
      try {
        const locked = await db.$transaction((tx) => lockAttendeeRow(tx, attendee.id), {
          timeout: ERASURE_WAIT_TX_TIMEOUT_MS,
        });
        return isAttendeeGone(locked);
      } catch {
        return false;
      }
    }

    /**
     * Writes the id the new pass will have at the provider (`user_provided_id`) onto the attendee's pass row before
     * the provider is called, creating the row as "pending" when there is none. A row that holds that id and not the
     * provider's is what tells an erasure, and its follow-up (deleteErasedWalletPasses), that a pass may exist which
     * this request never managed to record: the save below failed, the event's template changed meanwhile, the
     * process died. Written first because after the provider call the database may be the thing that is failing.
     * Taken under the attendee's row lock, so it waits for an erasure that is still open and sends nothing to the
     * provider for an attendee who is erased or removed. Returns `checkedAt`, the moment the attendee was read as still
     * there under that lock, to go on, "unavailable" for an attendee who is gone, null when the row could not be written
     * (nothing is sent then either).
     * The call that follows is given `checkedAt`: createPass sends nothing later than CREATE_PASS_DEADLINE_MS after it
     * and drops the call instead, however long this process was paused since. That is what makes the follow-up's
     * 10-minute window safe: an erasure can only come after this transaction, so a creation cannot outlive it.
     */
    async function reservePassId(
      userProvidedId: string,
    ): Promise<{ checkedAt: number } | typeof WALLET_PASS_UNAVAILABLE | null> {
      try {
        const checkedAt = await db.$transaction(
          async (tx) => {
            if (isAttendeeGone(await lockAttendeeRow(tx, attendee.id))) return null;
            const readAt = Date.now();
            await tx.walletPass.upsert({
              where: { attendee_id: attendee.id },
              create: { attendee_id: attendee.id, provider: "passcreator", user_provided_id: userProvidedId, status: "pending" },
              update: { user_provided_id: userProvidedId },
            });
            return readAt;
          },
          { timeout: ERASURE_WAIT_TX_TIMEOUT_MS },
        );
        return checkedAt === null ? WALLET_PASS_UNAVAILABLE : { checkedAt };
      } catch (err) {
        console.error("walletPass upsert (reserve id) failed:", { reason: walletFailureCode(err) });
        recordSystemLog({
          level: "error",
          source: "api",
          message: "wallet_pass_upsert_failed",
          fields: { eventId: event.id, attendeeId: attendee.id },
        });
        return null;
      }
    }

    /** For a pass just created at the provider for an attendee who has been erased or removed in
     * the meantime: records only the provider's ids (no install links), so the pass stays findable
     * as "still to delete at the provider" (an erased attendee's pass with provider ids and no
     * provider_removed_at), then deletes it there. The row is not marked removed: another creation
     * of the same attendee (a tap that was given up on, or a second instance) may still be on its way
     * to the provider, and only the erasure's follow-up settles a row (deleteErasedWalletPasses: it
     * deletes by the provider's id again, which is idempotent, asks for the reserved id and marks the
     * row removed once no creation can still land). A row that already holds
     * another pass keeps its ids. A removed attendee has no row to keep the ids on (the insert
     * fails on its foreign key, P2003) and nobody to look for them later: the pass is only
     * deleted at the provider. Best effort and never throws: a failed delete leaves an erased
     * attendee's row for the erasure's own retry, and a removed one's pass at the provider. When the event's
     * Template ID or API key is not the one this request made the pass under any more, the pass may be in another
     * PassCreator account, which that retry would not ask: the row then keeps the mark that says so
     * (rememberLeftBehindPass). */
    async function deleteOrphanPassOfGoneAttendee(userProvidedId: string, providerPassId: string): Promise<void> {
      try {
        try {
          await db.walletPass.create({
            data: {
              attendee_id: attendee.id,
              provider: "passcreator",
              provider_pass_id: providerPassId,
              user_provided_id: userProvidedId,
              status: "active",
              issued_at: new Date(),
            },
          });
        } catch (createErr) {
          const code = createErr instanceof Prisma.PrismaClientKnownRequestError ? createErr.code : null;
          if (code === "P2002") {
            // A row exists already (reservePassId's, or a failed attempt): give it the ids if it has none. It may
            // have been marked removed meanwhile: the erasure's follow-up asked the provider for the reserved id
            // before this pass existed and found none. It exists now, so it is still to be deleted.
            await db.walletPass.updateMany({
              where: { attendee_id: attendee.id, provider_pass_id: null },
              data: { provider_pass_id: providerPassId, user_provided_id: userProvidedId, provider_removed_at: null },
            });
          } else if (code !== "P2003") {
            throw createErr;
          }
        }
        await provider.deletePass(providerPassId);
      } catch (err) {
        console.error("wallet pass delete (erased attendee) failed:", { reason: walletFailureCode(err) });
        recordSystemLog({
          level: "error",
          source: "api",
          message: "wallet_pass_erased_delete_failed",
          fields: { eventId: event.id, attendeeId: attendee.id, providerPassId },
        });
        if (await credentialsChangedMeanwhile()) await rememberLeftBehindPass(providerPassId);
      }
    }

    /** markActive's answer to a pass made under a Template ID the event no longer has: an admin changed it (and may
     * have replaced the API key with one of another PassCreator account) while this request was creating the pass.
     * The pass is not kept. This request still holds the client it made the pass with, so it deletes the pass there at
     * once, which an erasure's follow-up could not do: it asks the account the event uses now. Nothing is recorded when
     * that works (the row stays as reservePassId left it, and the attendee's next tap makes a pass under the current
     * template). When it does not, the pass may be left in the old account and the row says so, so that the follow-up
     * does not take "no pass" from the new account for an answer (deleteErasedWalletPasses): the id of the pass goes into
     * `left_behind_pass_id`, which nothing else writes, and the usual failure ("wallet_credential_changed") is recorded as
     * well, for the attendee's page. Never throws. */
    async function dropPassMadeUnderChangedCredentials(providerPassId: string): Promise<null> {
      recordSystemLog({
        level: "error",
        source: "api",
        message: "wallet_pass_template_changed_mid_issuance",
        fields: { eventId: event.id, attendeeId: attendee.id },
      });
      try {
        await provider.deletePass(providerPassId);
        return null;
      } catch (err) {
        console.error("PassCreator deletePass (credentials changed mid-issuance) failed:", { reason: walletFailureCode(err) });
        // To stdout as well as to the System logs: the pass id may be on no row (rememberLeftBehindPass can fail too).
        emitSystemLog("api", "error", "wallet_pass_changed_credentials_delete_failed", {
          eventId: event.id,
          attendeeId: attendee.id,
          providerPassId,
        });
        await rememberLeftBehindPass(providerPassId);
        return markFailed("wallet_credential_changed");
      }
    }

    /** Whether the event's Template ID or API key is not the one this request made its pass under any more, read now
     * without the lock markActive takes: then the pass may be in another PassCreator account. The settings guard checks a
     * new key against the template only once a pass is issued, and an attendee erased while the first pass is made is
     * exactly when none is. A key that was only rotated within the same account reads as a change too, and so does a read
     * that fails: that only keeps a row open that a person then has to look at. */
    async function credentialsChangedMeanwhile(): Promise<boolean> {
      try {
        const current = await db.event.findUnique({
          where: { id: event.id },
          select: { wallet_template_id: true, wallet_api_key_enc: true },
        });
        return current?.wallet_template_id !== event.walletTemplateId || current.wallet_api_key_enc !== event.walletApiKeyEnc;
      } catch {
        return true;
      }
    }

    /** Writes the id of the pass that could not be deleted under the old credentials on the attendee's row, in the column
     * that no other write touches: a later creation under the new credentials clears `last_error_code`, and this stays, so
     * that an erasure's follow-up still knows a pass may be left in the old account. Not under the attendee's row lock: it
     * also has to be written for an attendee who was erased meanwhile (deleteOrphanPassOfGoneAttendee), whose row the
     * erasure keeps. A removed attendee has no row, and nobody to look the pass up for. Best effort and never throws. */
    async function rememberLeftBehindPass(providerPassId: string): Promise<void> {
      try {
        await db.walletPass.updateMany({ where: { attendee_id: attendee.id }, data: { left_behind_pass_id: providerPassId } });
      } catch (err) {
        console.error("walletPass update (left-behind pass) failed:", { reason: walletFailureCode(err) });
        // The pass id is on no row now, so this line is the only record of it: stdout as well as the System logs.
        emitSystemLog("api", "error", "wallet_pass_left_behind_not_recorded", {
          eventId: event.id,
          attendeeId: attendee.id,
          providerPassId,
        });
      }
    }

    /** Marks the pass "failed" after an unrecoverable createPass error - split out of
     * createOrRecoverPass to keep its cognitive complexity under the SonarCloud threshold
     * (S3776). Never throws: a DB error here must still land on the retry redirect below.
     * "wallet_credential_changed"/"wallet_expiration_changed" (markActive's own mid-request
     * Template ID / expiration race guards above) are not real WalletProviderErrorCodes -
     * PassCreator never rejected anything, Admitto is the one refusing to keep this result - but
     * they're stored in the same last_error_code column and shown the same way, so accepting them
     * here avoids a second, near-identical write path.
     *
     * walletCreateLocks (above) only serializes calls within this one `app` instance - a second,
     * horizontally-scaled instance racing the same attendee can still reach this function after
     * this instance's own markActive already committed "active" (recoverDuplicatePass's retry is
     * "in practice", not a guarantee - see its own doc comment). The write below is therefore
     * conditional on the row not already being "active", the same "don't let the loser clobber
     * the winner" shape as createOrRecoverPass's own duplicate recovery and the conditional
     * updateMany in void-wallet-pass-at-provider.ts / remove-wallet-pass-from-provider.ts - a
     * plain upsert here would otherwise overwrite a winner's row with status "failed" while
     * leaving its issued_at set, a combination no other write path in this codebase produces
     * (bot review, PR #1478). */
    async function markFailed(
      code: WalletProviderErrorCode | "wallet_credential_changed" | "wallet_expiration_changed",
    ): Promise<null> {
      try {
        await db.$transaction(async (tx) => {
          // No failure is recorded for an attendee erased or removed meanwhile. For an erased one the id that
          // reservePassId wrote stays on the row, which is what the erasure's follow-up looks the pass up by.
          if (isAttendeeGone(await lockAttendeeRow(tx, attendee.id))) return;
          const { count } = await tx.walletPass.updateMany({
            where: { attendee_id: attendee.id, status: { not: "active" } },
            data: { status: "failed", last_error_code: code },
          });
          // No row matched: either none exists yet (create it), or a concurrent instance's
          // markActive already holds "active" (the row exists but the guard above correctly
          // skipped it). The two are told apart by looking for the row, then inserting: a
          // unique-constraint violation (a concurrent insert) aborts this transaction and is
          // swallowed below - the same losing-write-becomes-a-no-op pattern already used for
          // P2002 elsewhere in this file (e.g. wallet-push-routes.ts).
          if (count === 0 && !(await tx.walletPass.findUnique({ where: { attendee_id: attendee.id }, select: { id: true } }))) {
            await tx.walletPass.create({ data: { attendee_id: attendee.id, status: "failed", last_error_code: code } });
          }
        });
      } catch (upsertErr) {
        // A unique violation is a concurrent insert that won: nothing to record.
        if (!(upsertErr instanceof Prisma.PrismaClientKnownRequestError && upsertErr.code === "P2002")) {
          console.error("walletPass upsert (failed) failed:", { reason: walletFailureCode(upsertErr) });
          recordSystemLog({
            level: "error",
            source: "api",
            message: "wallet_pass_upsert_failed",
            fields: { eventId: event.id, attendeeId: attendee.id },
          });
        }
      }
      return null;
    }

    /** PassCreator's createPass duplicate-rejection and its own search index can briefly
     * disagree: a search right after a "duplicate" rejection sometimes finds nothing yet even
     * though the winning pass genuinely exists there (search-index lag, not a real
     * inconsistency - observed live 2026-08-25, an attendee's pass sat "failed" locally despite
     * Passcreator's own dashboard already showing it added). One retry after a short delay
     * covers that lag in practice; still falling through to markFailed below if it doesn't. */
    async function recoverDuplicatePass(userProvidedId: string): Promise<WalletPassResult | null> {
      // Only a resolved "no match yet" is worth retrying - that's the search-index-lag case this
      // exists for. A thrown lookup (auth failure, or its own 15s HTTP timeout -
      // PassCreatorClient's REQUEST_TIMEOUT_MS) is a real failure that one more identical call a
      // second later won't fix; retrying it anyway would double the attendee's wait for the
      // eventual failure redirect for no benefit (bot review).
      let first: WalletPassResult | null;
      try {
        first = await provider.findByUserProvidedId(userProvidedId);
      } catch {
        return null;
      }
      if (first) return first;
      await new Promise((resolve) => setTimeout(resolve, 1000));
      return provider.findByUserProvidedId(userProvidedId).catch(() => null);
    }

    /**
     * A concurrent request for the same attendee can win the race and create the pass first -
     * PassCreator then rejects this one as a duplicate on the shared userProvidedId. Recovers the
     * winner's pass instead of overwriting its "active" row with "failed" (which would otherwise
     * make every later click retry forever against an already-existing pass). Returns null (after
     * marking the pass failed and logging) when creation could not be recovered.
     */
    async function createOrRecoverPass(
      input: WalletPassInput,
      checkedAt: number,
    ): Promise<WalletPassUrlsOutcome> {
      try {
        const result = await provider.createPass(input, { checkedAt });
        // markActive compares input.expirationDate (exact string, or undefined) against the
        // event's *fresh* row to detect a settings save - the mode itself, or the event's own
        // date/hours/timezone while the mode stays "event_end" throughout - landing mid-request
        // (plan v4.2 step 6, CodeRabbit review).
        return await markActive(input.userProvidedId, result, input.expirationDate);
      } catch (err) {
        const code = err instanceof WalletProviderError ? err.code : "wallet_provider_rejected";
        const recovered =
          code === "wallet_provider_duplicate" ? await recoverDuplicatePass(input.userProvidedId) : null;
        if (recovered) {
          // recoverDuplicatePass is a lookup (findByUserProvidedId), not a push - its result is
          // whatever content the *winning* concurrent request's own createPass call happened to
          // send, which markActive's own mismatch check below can't see (it only knows this
          // request's own input.expirationDate, not what's actually on the recovered pass).
          // Pushing this request's own fresh input via updatePass reconciles the recovered pass to
          // a known, current state before markActive ever runs - closes the case where a retry
          // recovers an earlier attempt's own now-orphaned pass, left behind with a stale
          // expirationDate by exactly the race markActive's check exists to catch on a fresh
          // create (CodeRabbit review). Falls through to markFailed on its own failure, same as
          // any other unrecoverable createPass error - a reconcile Admitto can't confirm must not
          // be treated as a successful activation.
          try {
            // The same deadline as the creation that was rejected: this call carries the person's data too, and comes after
            // two searches and a pause, which can be long.
            const reconciled = await provider.updatePass(recovered.providerPassId, input, { checkedAt });
            return await markActive(input.userProvidedId, reconciled, input.expirationDate);
          } catch (reconcileErr) {
            console.error("PassCreator updatePass (duplicate recovery reconcile) failed:", { reason: walletFailureCode(reconcileErr) });
            recordSystemLog({
              level: "error",
              source: "api",
              message: "wallet_pass_recovery_reconcile_failed",
              fields: { eventId: event.id, attendeeId: attendee.id },
            });
            return markFailed(code);
          }
        }

        console.error("PassCreator createPass failed:", { reason: walletFailureCode(err) });
        recordSystemLog({
          level: "error",
          source: "api",
          message: "wallet_pass_create_failed",
          fields: { eventId: event.id, attendeeId: attendee.id, errorCode: code },
        });
        return markFailed(code);
      }
    }

    /** Dispatches on the existing WalletPass row's status - split out of the main handler body to
     * keep its cognitive complexity under the SonarCloud threshold (S3776). Returns null (after
     * the callee's own logging) when none of the three paths could produce a usable URL. */
    async function resolvePassUrls(): Promise<WalletPassUrlsOutcome> {
      // Voided, expired and removed passes are answered before this point (see the early exit right
      // after the lookup above): a tap never restores or re-creates one. Only an active pass is
      // handed out as is; anything else (no row, pending, failed) creates below.
      if (existing?.status === "active") {
        return { apple_url: existing.apple_url, android_url: existing.android_url };
      }

      // Checked and set with no `await` between them - a second concurrent call for the same
      // attendee.id is guaranteed to see the first's promise already registered here, however
      // close together the two requests actually are (see walletCreateLocks' own doc comment).
      const inFlight = walletCreateLocks.get(attendee.id);
      if (inFlight) return inFlight;

      const created = (async () => {
        // A second request can read "no pass" just before the first request commits, then reach
        // this point after the first lock has settled and been removed. Re-read under this new
        // creation attempt so that stale lookup cannot call the provider a second time.
        let latest: Awaited<ReturnType<typeof db.walletPass.findUnique>>;
        try {
          latest = await db.walletPass.findUnique({ where: { attendee_id: attendee.id } });
        } catch (err) {
          console.error("walletPass recheck failed:", { reason: walletFailureCode(err) });
          recordSystemLog({
            level: "error",
            source: "api",
            message: "wallet_pass_lookup_failed",
            fields: { eventId: event.id, attendeeId: attendee.id },
          });
          return null;
        }
        // Same rules as the early exits above, re-checked because another request may have voided,
        // expired or removed the pass since that read, and the event may have ended while this
        // request waited for its turn (isWalletAddClosed reads the clock again).
        if (isWalletPassUnavailable(latest) || isWalletAddClosed(event)) return WALLET_PASS_UNAVAILABLE;
        if (latest?.status === "active") {
          return { apple_url: latest.apple_url, android_url: latest.android_url };
        }
        // The ticket was resolved at the top of the request: an attendee erased since must not
        // have their data sent to the provider. (markActive's lock is the guard that closes the
        // race; this keeps the common case from reaching the provider at all.)
        const stillThere = await db.attendee.findUnique({
          where: { id: attendee.id },
          select: { erased_at: true },
        });
        if (!stillThere || stillThere.erased_at) return WALLET_PASS_UNAVAILABLE;
        const display = await resolveTicketPageDisplay(db, resolved);
        const customFieldPlaceholders = await resolveWalletCustomFieldPlaceholders(
          db,
          event.id,
          display.attendee.custom_data,
          display.event.walletFieldMapping,
        );
        const input = buildWalletPassInput(display, qrPayload, customFieldPlaceholders);
        const reserved = await reservePassId(input.userProvidedId);
        if (reserved === null || reserved === WALLET_PASS_UNAVAILABLE) return reserved;
        return createOrRecoverPass(input, reserved.checkedAt);
      })().finally(() => {
        walletCreateLocks.delete(attendee.id);
      });
      walletCreateLocks.set(attendee.id, created);
      return created;
    }

    const providerUrls = await resolvePassUrls();
    if (providerUrls === WALLET_PASS_UNAVAILABLE) return c.redirect(backHref, 302);
    if (!providerUrls) return c.redirect(`${backHref}?walletError=1`, 302);

    const url = platform === "apple" ? providerUrls.apple_url : providerUrls.android_url;
    if (!url) {
      return c.redirect(`${backHref}?walletError=1`, 302);
    }

    // Best-effort device capture: this is Admitto's own hop before the attendee's browser ever
    // reaches PassCreator's URL, so it's the only place Admitto can see the real request
    // User-Agent (PassCreator's own "Pass Activity" log isn't exposed via their API - see
    // WalletPass.user_agent's own doc comment). A DB error in the write itself must never block
    // the redirect the attendee is actually waiting on (the write shares a transaction with the
    // last erased check, see checkAndCaptureDevice below).
    //
    // Only writes while first_confirmed_at is still null - deliberately narrower than "capture
    // until we have something, then freeze" (an earlier version of this used
    // OR(user_agent: null, first_confirmed_at: null) specifically to backfill a pass confirmed
    // before this column existed, but that reopened the exact hole this whole design exists to
    // close: a corporate mail scanner - Safe Links, Proofpoint, etc. - can hit this same redirect
    // before the attendee ever opens the email, and for an already-confirmed legacy row there is
    // no unconfirmed grace window left for a later real click to overwrite it in, so the scanner's
    // hit would win permanently - bot review). A pass first confirmed after this shipped still
    // gets it exactly right: every click before its own confirmation (bot pre-fetch or real click,
    // in either order) is fair game to overwrite, and only the value present at confirmation time
    // freezes. A pass that was already confirmed before this column existed has no such window
    // left to safely observe, so it never gets a captured device via this path - "unknown" here,
    // not "attribute it to whoever happens to hit the link next."

    /** The last step before the redirect, under the attendee's row lock. Returns the response to
     * send instead of the redirect to the pass, or null to go on:
     * - the attendee is erased or removed: back to the ticket page, nothing recorded (the erasure
     *   clears the device and this must not bring it back);
     * - it could not be established whether they are (the lock gave up waiting behind an
     *   erasure): the same retry notice as any other failure of this route, because redirecting
     *   would hand a pass to someone who may have been erased.
     * The device write failing on its own stays harmless: the visitor still gets the pass. */
    async function checkAndCaptureDevice(userAgent: string | null): Promise<Response | null> {
      let erased: boolean;
      try {
        erased = await db.$transaction(async (tx) => {
          if (isAttendeeGone(await lockAttendeeRow(tx, attendee.id))) return true;
          await tx.walletPass.updateMany({
            where: { attendee_id: attendee.id, first_confirmed_at: null },
            data: { user_agent: userAgent, user_agent_captured_at: new Date() },
          });
          return false;
        });
      } catch (err) {
        console.error("walletPass update (user_agent) failed:", { reason: walletFailureCode(err) });
        // Either the write failed or the wait for the lock gave up, and which is not known: ask
        // again for the lock alone. That is the answer the redirect needs, and it fails closed.
        try {
          erased = isAttendeeGone(await db.$transaction((tx) => lockAttendeeRow(tx, attendee.id)));
        } catch (checkErr) {
          console.error("wallet redirect erased check failed:", { reason: walletFailureCode(checkErr) });
          recordSystemLog({
            level: "error",
            source: "api",
            message: "wallet_redirect_check_failed",
            fields: { eventId: event.id, attendeeId: attendee.id },
          });
          return c.redirect(`${backHref}?walletError=1`, 302);
        }
      }
      return erased ? c.redirect(backHref, 302) : null;
    }

    // This transaction is also the last check before the redirect, whichever way the URL was
    // obtained (a stored active pass, one created just now, one another request is creating): the
    // attendee's row lock makes an erasure that is still open finish first, and a visitor whose
    // attendee has been erased since the request began is sent back instead of to the pass. The
    // erasure clears the stored links, but this request may already hold them.
    const stop = await checkAndCaptureDevice(c.req.header("user-agent") ?? null);
    if (stop) return stop;

    return c.redirect(url, 302);
  }

  async function renderTicketPage(
    c: Context,
    resolved: NonNullable<Awaited<ReturnType<typeof resolveTicket>>>,
    internalToken?: string,
    route = "/t/:token",
    agencyPublicRef?: string,
  ) {
    const { attendee, event } = resolved;

    if (!isAdmittable(attendee.status as AttendeeStatus)) {
      const reason: "revoked" | "cancelled" =
        attendee.status === "cancelled" ? "cancelled" : "revoked";
      let theme;
      try {
        theme = await getBrandingTheme(db);
      } catch {
        theme = null;
      }
      const resolvedForDisplay = await resolveTicketPageDisplay(db, resolved);
      return htmlWithSecurityHeaders(
        c,
        renderRevoked(resolvedForDisplay, theme, reason),
        410,
        theme,
        resolvedForDisplay.event.logoUrl,
      );
    }

    const qrPayload = await resolveQrPayloadOrRespond(resolved, internalToken, "ticket page QR", () =>
      renderPublicHtmlError(c, 500),
    );
    if (typeof qrPayload !== "string") return qrPayload;

    let qrDataUrl: string;
    try {
      const qrPng = await generateQrPng(qrPayload);
      qrDataUrl = `data:image/png;base64,${qrPng.toString("base64")}`;
    } catch (err) {
      console.error("generateQrPng failed:", err);
      recordSystemLog({
        level: "error",
        source: "api",
        message: "qr_png_generation_failed",
        fields: { route },
      });
      return renderPublicHtmlError(c, 500);
    }

    try {
      await recordTicketViewed(attendee.id, event.id, db);
    } catch (err) {
      console.error("recordTicketViewed failed:", err);
    }

    const theme = await loadOptionalBrandingTheme();

    const resolvedForDisplay = await resolveTicketPageDisplay(db, resolved);
    const displayToken = resolveDisplayToken(internalToken, agencyPublicRef);

    const mapTiles = resolveMapTileConfig();
    let weather = null;
    try {
      const weatherService = await createWeatherServiceFromDb(db);
      weather = await weatherService.summarize({
        latitude: resolvedForDisplay.event.latitude,
        longitude: resolvedForDisplay.event.longitude,
        date: resolvedForDisplay.event.date,
        timezone: resolvedForDisplay.event.timezone || "UTC",
      });
    } catch (err) {
      console.error("weather summarize failed for ticket page:", err);
      weather = null;
    }
    const walletBase =
      route === "/t/:eventSlug/a/:ref"
        ? `/t/${resolvedForDisplay.event.slug}/a/${agencyPublicRef}`
        : `/t/${internalToken}`;
    const walletVisible = await resolveWalletOffer(
      db,
      resolvedForDisplay.event,
      attendee.id,
      options.walletPassProvider !== undefined,
    );
    return htmlWithSecurityHeaders(
      c,
      renderTicket(resolvedForDisplay, qrDataUrl, theme, {
        displayToken,
        staticMapEnabled: mapTiles.enabled,
        weather,
        ...(walletVisible.apple ? { walletAppleHref: `${walletBase}/wallet/apple` } : {}),
        ...(walletVisible.google ? { walletGoogleHref: `${walletBase}/wallet/google` } : {}),
        ...(walletVisible.samsung ? { walletSamsungBadge: true } : {}),
        walletError: c.req.query("walletError") === "1",
      }),
      200,
      theme,
      resolvedForDisplay.event.logoUrl,
    );
  }

  app.get("/healthz", healthzRateLimit, (c) => handleHealthz(c, db));
  app.get("/robots.txt", handleGetRobotsTxt);
  app.get("/.well-known/change-password", (c) => handleGetChangePasswordWellKnown(c, db));
  // The proof an own address of an event gives that it reaches this instance (D-C6, 119b). Answers on any host that is an address
  // that is set, verified or not; elsewhere it is the 404 of a path that is not there.
  app.get(DOMAIN_CHECK_PATH, publicRateLimit, (c) => handleDomainCheck(c));
  app.get("/favicon.svg", handleGetFaviconSvg);
  app.get("/favicon-32.png", handleGetFavicon32Png);
  app.get("/favicon.ico", handleGetFaviconIco);
  app.get("/apple-touch-icon.png", handleGetAppleTouchIcon);
  app.get("/apple-touch-icon-precomposed.png", handleGetAppleTouchIconPrecomposed);
  app.get("/assets/admitto-mark.svg", handleGetAdmittoMark);
  app.get("/assets/admitto-logo.svg", handleGetAdmittoLogo);
  app.get("/assets/admitto-logo.png", handleGetAdmittoLogoPng);
  app.get("/assets/apple-wallet-badge.svg", handleGetAppleWalletBadge);
  app.get("/assets/google-wallet-badge.svg", handleGetGoogleWalletBadge);
  app.get("/assets/samsung-wallet-badge.svg", handleGetSamsungWalletBadge);
  app.get("/assets/apple-wallet-badge.png", handleGetAppleWalletBadgePng);
  app.get("/assets/google-wallet-badge.png", handleGetGoogleWalletBadgePng);
  app.get("/assets/samsung-wallet-badge.png", handleGetSamsungWalletBadgePng);
  app.get("/assets/notification-badge-info.png", handleGetNotificationBadgeInfo);
  app.get("/assets/notification-badge-warn.png", handleGetNotificationBadgeWarn);
  app.get("/assets/notification-badge-error.png", handleGetNotificationBadgeError);
  app.get("/readyz", readyzRateLimit, (c) =>
    handleReadyz(c, {
      db,
      rateLimitStore,
      opsHealthToken,
      env: process.env,
    }),
  );
  app.post("/api/ops/system-logs", opsSystemLogRateLimit, (c) =>
    handleOpsSystemLogIngest(c, { opsHealthToken }),
  );

  app.post("/api/auth/login", jsonPostCsrf, loginRateLimitJson, preAuthBodyLimit, (c) =>
    handleLogin(c, db, rateLimitStore),
  );
  app.post("/api/auth/logout", jsonPostCsrf, async (c) =>
    handleLogout(c, db, await resolveLogoutBaseUrl(db, mailInjectedBaseUrl)),
  );
  app.get("/api/auth/me", requireSession, (c) => handleMe(c, db));
  app.post("/api/auth/session/device-label", jsonPostCsrf, requireSession, (c) =>
    handlePostSessionDeviceLabel(c, db),
  );

  app.get("/api/admin/me", staffAdminGate, (c) =>
    handleMe(c, db, { includeMailerStatus: true, includeSetupComplete: true }),
  );
  app.get("/api/admin/events", staffAdminGate, (c) => handleGetAdminEvents(c, db));
  app.get("/api/admin/events/:eventId", staffAdminGate, (c) => handleGetAdminEvent(c, db));
  app.post("/api/admin/events", jsonPostCsrf, staffAdminGate, (c) => handleCreateEvent(c, db));
  app.post("/api/admin/events/:eventId/archive", jsonPostCsrf, staffAdminGate, (c) =>
    handlePostArchiveEvent(c, db),
  );
  app.post("/api/admin/events/:eventId/unarchive", jsonPostCsrf, staffAdminGate, (c) =>
    handlePostUnarchiveEvent(c, db),
  );
  // Delete is intentionally not wrapped in guardArchivedEvent: it does NOT require the
  // event to be archived (isEventDeletable in event-deletion.ts checks remaining content
  // signals only, never archived_at), so gating it behind "already archived" would be
  // the opposite of that guard's "block mutations on archived events" purpose.
  app.delete("/api/admin/events/:eventId", jsonPostCsrf, staffAdminGate, (c) =>
    handleDeleteEvent(c, db),
  );
  // PATCH /events/:eventId is the bare event id (no trailing segment). Hono matches the
  // full path, so this does not shadow /attendees/:id, /items/:itemId, or /ops-config.
  app.get("/api/admin/events/:eventId/settings", staffAdminGate, (c) => handleGetEventSettings(c, db));
  app.patch(
    "/api/admin/events/:eventId",
    jsonPostCsrf,
    staffAdminGate,
    guardArchivedEvent((c) => handlePatchEvent(c, db)),
  );
  app.post(
    "/api/admin/events/:eventId/wallet/test",
    jsonPostCsrf,
    staffAdminGate,
    guardArchivedEvent((c) => handlePostEventWalletTest(c, db)),
  );
  app.get("/api/admin/events/:eventId/mail-settings", staffAdminGate, (c) =>
    handleGetEventMailSettings(c, db),
  );
  app.put(
    "/api/admin/events/:eventId/mail-settings",
    mailSettingsBodyLimit,
    jsonPostCsrf,
    staffAdminGate,
    guardArchivedEvent((c) => handlePutEventMailSettings(c, db)),
  );
  app.delete(
    "/api/admin/events/:eventId/mail-settings",
    jsonPostCsrf,
    staffAdminGate,
    guardArchivedEvent((c) => handleDeleteEventMailSettings(c, db)),
  );
  app.post(
    "/api/admin/events/:eventId/mail-settings/test",
    jsonPostCsrf,
    staffAdminGate,
    adminEventMailSettingsRateLimit,
    guardArchivedEvent((c) => handlePostEventMailSettingsTest(c, db, rateLimitStore, mailDeliveryDeps)),
  );
  app.post(
    "/api/admin/events/:eventId/mail-settings/probe",
    jsonPostCsrf,
    staffAdminGate,
    adminEventMailDiagnosticsRateLimit,
    guardArchivedEvent((c) => handlePostEventMailSettingsProbe(c, db, mailProbeDeps)),
  );
  app.get("/api/admin/events/:eventId/bounce-ingest-settings", staffAdminGate, (c) =>
    handleGetEventBounceIngestSettings(c, db),
  );
  app.put(
    "/api/admin/events/:eventId/bounce-ingest-settings",
    mailSettingsBodyLimit,
    jsonPostCsrf,
    staffAdminGate,
    guardArchivedEvent((c) => handlePutEventBounceIngestSettings(c, db)),
  );
  app.post(
    "/api/admin/events/:eventId/bounce-ingest-settings/test",
    jsonPostCsrf,
    staffAdminGate,
    adminEventMailDiagnosticsRateLimit,
    guardArchivedEvent((c) => handlePostEventBounceIngestSettingsTest(c, db)),
  );
  app.post(
    "/api/admin/events/:eventId/bounce-ingest-settings/run",
    jsonPostCsrf,
    staffAdminGate,
    adminEventMailDiagnosticsRateLimit,
    guardArchivedEvent((c) => handlePostEventBounceIngestSettingsRun(c, db)),
  );
  app.get("/api/admin/events/:eventId/location", staffAdminGate, (c) => handleGetEventLocation(c, db));
  app.put(
    "/api/admin/events/:eventId/location",
    jsonPostCsrf,
    staffAdminGate,
    guardArchivedEvent((c) => handlePutEventLocation(c, db)),
  );
  app.post(
    "/api/admin/geocoding/search",
    jsonPostCsrf,
    staffAdminGate,
    adminGeocodingSearchRateLimit,
    (c) => handlePostGeocodingSearch(c, db, geocodingService),
  );
  // Shares the same per-user API rate limit as search. Nominatim's ≤1 req/s Usage Policy is
  // enforced inside NominatimProvider around real upstream calls (not on Redis cache hits).
  app.post(
    "/api/admin/geocoding/reverse",
    jsonPostCsrf,
    staffAdminGate,
    adminGeocodingSearchRateLimit,
    (c) => handlePostGeocodingReverse(c, db, geocodingService),
  );
  // Offline geo-tz lookup (no Nominatim) — does not share the Nominatim 1 req/s budget.
  app.post(
    "/api/admin/geocoding/timezone",
    jsonPostCsrf,
    staffAdminGate,
    adminGeocodingTimezoneRateLimit,
    (c) => handlePostGeocodingTimezone(c),
  );
  app.get("/api/admin/maps/config", staffAdminGate, (c) => handleGetMapsConfig(c, db));
  app.get("/api/admin/external-services", staffAdminGate, (c) => handleGetExternalServices(c, db));
  app.put(
    "/api/admin/external-services/weather",
    mailSettingsBodyLimit,
    jsonPostCsrf,
    staffAdminGate,
    (c) => handlePutWeatherSettings(c, db),
  );
  app.put(
    "/api/admin/external-services/maps",
    mailSettingsBodyLimit,
    jsonPostCsrf,
    staffAdminGate,
    (c) => handlePutMapsSettings(c, db),
  );
  app.post(
    "/api/admin/external-services/weather/test",
    mailSettingsBodyLimit,
    jsonPostCsrf,
    staffAdminGate,
    adminWeatherTestRateLimit,
    (c) => handlePostWeatherTest(c, db),
  );
  app.post(
    "/api/admin/external-services/maps/test",
    mailSettingsBodyLimit,
    jsonPostCsrf,
    staffAdminGate,
    (c) => handlePostMapsTest(c, db),
  );
  // Guest registration instance settings: the Turnstile keys and the access methods. Superadmin
  // only; the handlers check the role themselves, the gate only proves a staff session.
  app.get("/api/admin/registration/turnstile", staffAdminGate, (c) =>
    handleGetRegistrationTurnstile(c, db),
  );
  app.put(
    "/api/admin/registration/turnstile",
    mailSettingsBodyLimit,
    jsonPostCsrf,
    staffAdminGate,
    (c) => handlePutRegistrationTurnstile(c, db),
  );
  app.post(
    "/api/admin/registration/turnstile/test",
    mailSettingsBodyLimit,
    jsonPostCsrf,
    staffAdminGate,
    (c) => handlePostRegistrationTurnstileTest(c, db),
  );
  app.delete("/api/admin/registration/turnstile", jsonPostCsrf, staffAdminGate, (c) =>
    handleDeleteRegistrationTurnstile(c, db),
  );
  app.get("/api/admin/registration/sso-provider", staffAdminGate, (c) =>
    handleGetRegistrationSsoProvider(c, db, oidcPublicBaseUrl),
  );
  app.get("/api/admin/notification-settings", staffAdminGate, (c) =>
    handleGetNotificationSettings(c, db),
  );
  app.put(
    "/api/admin/notification-settings",
    mailSettingsBodyLimit,
    jsonPostCsrf,
    staffAdminGate,
    (c) => handlePutNotificationSettings(c, db),
  );
  app.post(
    "/api/admin/notification-settings/test",
    mailSettingsBodyLimit,
    jsonPostCsrf,
    staffAdminGate,
    adminNotificationSettingsTestRateLimit,
    (c) => handlePostNotificationSettingsTest(c, db, rateLimitStore, mailDeliveryDeps),
  );
  app.post(
    "/api/admin/events/:eventId/branding-upload",
    jsonPostCsrf,
    staffAdminGate,
    uploadBodyLimit,
    guardArchivedEvent((c) => handlePostEventBrandingUpload(c, db)),
  );
  app.get("/api/admin/events/:eventId/image-assets", staffAdminGate, (c) =>
    handleListEventImageAssets(c, db),
  );
  app.post(
    "/api/admin/events/:eventId/image-assets",
    jsonPostCsrf,
    staffAdminGate,
    uploadBodyLimit,
    guardArchivedEvent((c) => handleCreateEventImageAsset(c, db)),
  );
  app.patch(
    "/api/admin/events/:eventId/image-assets/:assetId",
    jsonPostCsrf,
    staffAdminGate,
    uploadBodyLimit,
    guardArchivedEvent((c) => handleUpdateEventImageAsset(c, db)),
  );
  app.delete(
    "/api/admin/events/:eventId/image-assets/:assetId",
    jsonPostCsrf,
    staffAdminGate,
    guardArchivedEvent((c) => handleDeleteEventImageAsset(c, db)),
  );
  app.get("/api/admin/events/:eventId/custom-fields", staffAdminGate, (c) =>
    handleListEventCustomFields(c, db),
  );
  app.get(
    "/api/admin/events/:eventId/custom-fields/:fieldId/option-usage",
    staffAdminGate,
    (c) => handleGetEventCustomFieldOptionUsage(c, db),
  );
  app.post(
    "/api/admin/events/:eventId/custom-fields",
    jsonPostCsrf,
    staffAdminGate,
    guardArchivedEvent((c) => handleCreateEventCustomField(c, db)),
  );
  app.post(
    "/api/admin/events/:eventId/custom-fields/suggested",
    jsonPostCsrf,
    staffAdminGate,
    guardArchivedEvent((c) => handleAddSuggestedEventCustomFields(c, db)),
  );
  app.put(
    "/api/admin/events/:eventId/custom-fields/order",
    jsonPostCsrf,
    staffAdminGate,
    guardArchivedEvent((c) => handleReorderEventCustomFields(c, db)),
  );
  app.patch(
    "/api/admin/events/:eventId/custom-fields/:fieldId",
    jsonPostCsrf,
    staffAdminGate,
    guardArchivedEvent((c) => handlePatchEventCustomField(c, db)),
  );
  app.delete(
    "/api/admin/events/:eventId/custom-fields/:fieldId",
    jsonPostCsrf,
    staffAdminGate,
    guardArchivedEvent((c) => handleDeleteEventCustomField(c, db)),
  );
  app.post("/api/admin/events/:eventId/legal-html/preview", jsonPostCsrf, staffAdminGate, legalDocumentBodyLimit, (c) =>
    handlePreviewLegalHtml(c, db),
  );
  app.get("/api/admin/events/:eventId/legal-documents", staffAdminGate, (c) => handleListLegalDocuments(c, db));
  app.get("/api/admin/events/:eventId/legal-documents/:ref", staffAdminGate, (c) => handleGetLegalDocument(c, db));
  app.put(
    "/api/admin/events/:eventId/legal-documents/:ref",
    jsonPostCsrf,
    staffAdminGate,
    legalDocumentBodyLimit,
    guardArchivedEvent((c) => handlePutLegalDocument(c, db)),
  );
  app.get("/api/admin/events/:eventId/legal-documents/:ref/draft", staffAdminGate, (c) => handleGetLegalDraft(c, db));
  app.put(
    "/api/admin/events/:eventId/legal-documents/:ref/draft",
    jsonPostCsrf,
    staffAdminGate,
    adminLegalDraftRateLimit,
    legalDocumentBodyLimit,
    guardArchivedEvent((c) => handlePutLegalDraft(c, db)),
  );
  app.delete(
    "/api/admin/events/:eventId/legal-documents/:ref/draft",
    jsonPostCsrf,
    staffAdminGate,
    guardArchivedEvent((c) => handleDeleteLegalDraft(c, db)),
  );
  app.post(
    "/api/admin/events/:eventId/legal-documents/:ref/publish",
    jsonPostCsrf,
    staffAdminGate,
    guardArchivedEvent((c) => handlePublishLegalDocument(c, db)),
  );
  app.post(
    "/api/admin/events/:eventId/legal-documents/:ref/unpublish",
    jsonPostCsrf,
    staffAdminGate,
    guardArchivedEvent((c) => handleUnpublishLegalDocument(c, db)),
  );
  app.delete(
    "/api/admin/events/:eventId/legal-documents/:ref",
    jsonPostCsrf,
    staffAdminGate,
    guardArchivedEvent((c) => handleDeleteLegalDocument(c, db)),
  );
  // Guest registrations of an event, read only (the decisions and the deletion are other routes).
  // The list shares the attendee search budget: it is the same kind of search over an event's people.
  // `counts` is registered before `:id`, which would otherwise take it for an id.
  app.get("/api/admin/events/:eventId/registrations", staffAdminGate, adminAttendeesSearchRateLimit, (c) =>
    handleListEventRegistrations(c, db),
  );
  app.get("/api/admin/events/:eventId/registrations/counts", staffAdminGate, (c) =>
    handleCountEventRegistrations(c, db),
  );
  app.get("/api/admin/events/:eventId/registrations/:id", staffAdminGate, (c) =>
    handleGetEventRegistration(c, db),
  );
  // The deliberate "Show" of the answers to sensitive questions (D-E6): one registration or one attendee at a time, with its
  // companion. A read that is audited, so a POST behind the cross-site check, with its own budget per user; not behind
  // guardArchivedEvent, because reading an archived event is allowed. The route checks on its own that the caller manages
  // the event (an administrator of its organisation or a superadmin, never an operator).
  app.post(
    "/api/admin/events/:eventId/registrations/:id/reveal",
    jsonPostCsrf,
    staffAdminGate,
    adminSensitiveRevealRateLimit,
    (c) => handleRevealRegistrationAnswers(c, db),
  );
  app.post(
    "/api/admin/events/:eventId/attendees/:id/reveal-sensitive",
    jsonPostCsrf,
    staffAdminGate,
    adminSensitiveRevealRateLimit,
    (c) => handleRevealAttendeeAnswers(c, db),
  );
  // Decisions on guest registrations: accept, reject, send a failed mail again. One registration is a list of one.
  // The chain of the bulk attendee routes: CSRF, staff gate, body cap, the shared bulk-mutation budget, and the
  // archived-event guard (an archived event is read-only: nothing is decided in it).
  app.post(
    "/api/admin/events/:eventId/registrations/accept",
    jsonPostCsrf,
    staffAdminGate,
    bulkAttendeeIdsBodyLimit,
    adminAttendeeBulkMutationRateLimit,
    guardArchivedEvent((c) => handleAcceptEventRegistrations(c, db)),
  );
  app.post(
    "/api/admin/events/:eventId/registrations/reject",
    jsonPostCsrf,
    staffAdminGate,
    bulkAttendeeIdsBodyLimit,
    adminAttendeeBulkMutationRateLimit,
    guardArchivedEvent((c) => handleRejectEventRegistrations(c, db)),
  );
  app.post(
    "/api/admin/events/:eventId/registrations/retry-mail",
    jsonPostCsrf,
    staffAdminGate,
    bulkAttendeeIdsBodyLimit,
    adminAttendeeBulkMutationRateLimit,
    guardArchivedEvent((c) => handleRetryEventRegistrationMails(c, db)),
  );
  // The shared password of an event whose way in is the password (111): set or changed with a PUT, switched off with a
  // DELETE. Write only: no route reads it back. The chain of the other settings of an event, and a small body cap.
  app.put(
    "/api/admin/events/:eventId/registration/password",
    jsonPostCsrf,
    staffAdminGate,
    registrationPasswordBodyLimit,
    guardArchivedEvent((c) => handlePutRegistrationPassword(c, db)),
  );
  app.delete(
    "/api/admin/events/:eventId/registration/password",
    jsonPostCsrf,
    staffAdminGate,
    guardArchivedEvent((c) => handleDeleteRegistrationPassword(c, db)),
  );
  // The registration settings of an event with the readiness of the event (99a): read by an admin of the event, and saved
  // with the chain of the other settings of an event and a small body cap. Turning registration on, or changing its way in
  // or its consents while it is on, waits for the event to be ready; turning it off never does.
  app.get("/api/admin/events/:eventId/registration/settings", staffAdminGate, (c) =>
    handleGetEventRegistrationSettings(c, db),
  );
  app.put(
    "/api/admin/events/:eventId/registration/settings",
    jsonPostCsrf,
    staffAdminGate,
    registrationSettingsBodyLimit,
    guardArchivedEvent((c) => handlePutEventRegistrationSettings(c, db)),
  );
  // The event's own address for guests (D-C6, 119a): SUPERADMIN ONLY, on both routes (the handlers check the role themselves; the gate
  // only proves a staff session). The PUT has the chain of the other settings of an event and a small body cap.
  app.get("/api/admin/events/:eventId/registration/custom-domain", staffAdminGate, (c) =>
    handleGetEventCustomDomain(c, db),
  );
  app.put(
    "/api/admin/events/:eventId/registration/custom-domain",
    jsonPostCsrf,
    staffAdminGate,
    customDomainBodyLimit,
    guardArchivedEvent((c) => handlePutEventCustomDomain(c, db, oidcPublicBaseUrl, () => guestHosts.clear())),
  );
  // "Check now" for that address (PR 120): superadmin only (the handler checks), limited per user, because the server makes a real
  // request to the host a person typed. No body is read. The first success verifies the address, so the memory of the hosts is cleared.
  app.post(
    "/api/admin/events/:eventId/registration/custom-domain/check",
    jsonPostCsrf,
    staffAdminGate,
    adminDomainCheckRateLimit,
    guardArchivedEvent((c) =>
      handleCheckEventCustomDomain(c, db, {
        instanceHostname: readInstanceHostname,
        onChecked: () => guestHosts.clear(),
        probe: options.domainCheck,
      }),
    ),
  );
  app.get("/api/admin/events/:eventId/export-pii", staffAdminGate, adminPiiExportRateLimit, (c) =>
    handleExportEventPii(c, db),
  );
  app.get("/api/admin/events/:eventId/ticket-types", staffAdminGate, (c) =>
    handleListEventTicketTypes(c, db),
  );
  app.post(
    "/api/admin/events/:eventId/ticket-types",
    jsonPostCsrf,
    staffAdminGate,
    guardArchivedEvent((c) => handleCreateEventTicketType(c, db)),
  );
  app.patch(
    "/api/admin/events/:eventId/ticket-types/:typeId",
    jsonPostCsrf,
    staffAdminGate,
    guardArchivedEvent((c) => handlePatchEventTicketType(c, db)),
  );
  app.delete(
    "/api/admin/events/:eventId/ticket-types/:typeId",
    jsonPostCsrf,
    staffAdminGate,
    guardArchivedEvent((c) => handleDeleteEventTicketType(c, db)),
  );
  app.get("/api/admin/events/:eventId/attendees/export", requireSameOriginRead, staffAdminGate, adminExportRateLimit, (c) =>
    handleExportAttendees(c, db),
  );
  app.get("/api/admin/events/:eventId/export/jobs/:jobId", staffAdminGate, (c) =>
    handleGetExportJob(c, db),
  );
  app.get("/api/admin/events/:eventId/export/jobs/:jobId/download", staffAdminGate, (c) =>
    handleDownloadExportJob(c, db),
  );
  app.get(
    "/api/admin/events/:eventId/wallet-push/jobs/:jobId",
    staffAdminGate,
    adminWalletPushJobStatusRateLimit,
    (c) => handleGetWalletPushJob(c, db),
  );
  app.get("/api/admin/events/:eventId/wallet-push/history", staffAdminGate, (c) =>
    handleGetWalletPushHistory(c, db),
  );
  app.post(
    "/api/admin/events/:eventId/wallet-push",
    jsonPostCsrf,
    staffAdminGate,
    adminWalletActionBulkRateLimit,
    guardArchivedEvent((c) => handleTriggerEventWideWalletPush(c, db)),
  );
  app.post(
    "/api/admin/events/:eventId/wallet-refresh-status",
    jsonPostCsrf,
    staffAdminGate,
    adminWalletActionBulkRateLimit,
    // No guardArchivedEvent, same reasoning as bulk-wallet-refresh-status above.
    (c) => handleTriggerEventWideWalletRefreshStatus(c, db),
  );
  app.get(
    "/api/admin/events/:eventId/wallet-refresh-status/jobs/:jobId",
    staffAdminGate,
    adminWalletRefreshStatusJobStatusRateLimit,
    (c) => handleGetWalletRefreshStatusJob(c, db),
  );
  app.post(
    "/api/admin/events/:eventId/wallet-void-active",
    jsonPostCsrf,
    staffAdminGate,
    adminWalletActionBulkRateLimit,
    // No guardArchivedEvent: voiding passes is what an operator does once an event has ended.
    (c) => handleTriggerEventWideWalletVoidActive(c, db),
  );
  app.post(
    "/api/admin/events/:eventId/wallet-remove-inactive",
    jsonPostCsrf,
    staffAdminGate,
    adminWalletActionBulkRateLimit,
    // No guardArchivedEvent, same reasoning as wallet-void-active above.
    (c) => handleTriggerEventWideWalletRemoveInactive(c, db),
  );
  app.get(
    "/api/admin/events/:eventId/wallet-cleanup/jobs/:jobId",
    staffAdminGate,
    adminWalletCleanupJobStatusRateLimit,
    (c) => handleGetWalletCleanupJob(c, db),
  );
  app.post(
    "/api/admin/events/:eventId/wallet-message/send",
    jsonPostCsrf,
    staffAdminGate,
    walletMessageBodyLimit,
    skipWalletMessageRateLimitForDryRun,
    adminWalletMessageSendRateLimit,
    guardArchivedEvent((c) => handleWalletMessageSend(c, db)),
  );
  app.get(
    "/api/admin/events/:eventId/wallet-message/jobs/:jobId",
    staffAdminGate,
    adminWalletMessageJobStatusRateLimit,
    (c) => handleGetWalletMessageJob(c, db),
  );
  app.get("/api/admin/events/:eventId/wallet-message/history", staffAdminGate, (c) =>
    handleGetWalletMessageHistory(c, db),
  );
  app.get(
    "/api/admin/events/:eventId/wallet-message/attendees",
    staffAdminGate,
    adminAttendeesSearchRateLimit,
    (c) => handleSearchWalletMessageAttendees(c, db),
  );
  app.post(
    "/api/admin/events/:eventId/attendees/export-selected",
    jsonPostCsrf,
    staffAdminGate,
    bulkAttendeeIdsBodyLimit,
    adminExportRateLimit,
    (c) => handleExportSelectedAttendees(c, db),
  );
  app.get(
    "/api/admin/events/:eventId/attendees",
    staffAdminGate,
    adminAttendeesSearchRateLimit,
    (c) => handleListEventAttendees(c, db),
  );
  app.post(
    "/api/admin/events/:eventId/attendees",
    jsonPostCsrf,
    staffAdminGate,
    guardArchivedEvent((c) => handleCreateEventAttendee(c, db)),
  );
  app.post(
    "/api/admin/events/:eventId/attendees/bulk-resend",
    jsonPostCsrf,
    staffAdminGate,
    adminBulkResendRateLimit,
    guardArchivedEvent((c) => handleBulkResendTickets(c, db, mailDeliveryDeps, mailInjectedBaseUrl)),
  );
  app.get("/api/admin/events/:eventId/attendees/:id", staffAdminGate, (c) =>
    handleGetEventAttendee(c, db),
  );
  app.patch(
    "/api/admin/events/:eventId/attendees/:id",
    jsonPostCsrf,
    staffAdminGate,
    adminAttendeePatchRateLimit,
    guardArchivedEvent((c) => handlePatchEventAttendee(c, db)),
  );
  // The guest's companion (D-E5): staff correct their name and answers, or remove them (the seat is free again and the
  // person's data goes, the copy in the registration included). Behind guardArchivedEvent, which also checks that the
  // caller manages the event; the attendee's budget of edits is the same as for the attendee's own.
  app.patch(
    "/api/admin/events/:eventId/attendees/:id/companion",
    jsonPostCsrf,
    staffAdminGate,
    adminAttendeePatchRateLimit,
    companionBodyLimit,
    guardArchivedEvent((c) => handlePatchAttendeeCompanion(c, db)),
  );
  app.delete(
    "/api/admin/events/:eventId/attendees/:id/companion",
    jsonPostCsrf,
    staffAdminGate,
    adminAttendeePatchRateLimit,
    guardArchivedEvent((c) => handleDeleteAttendeeCompanion(c, db)),
  );
  // Erase personal data (anonymise in place, Reports keep their numbers). Not behind
  // guardArchivedEvent: a privacy request is still valid after the event has ended.
  app.post(
    "/api/admin/events/:eventId/attendees/:id/erase",
    jsonPostCsrf,
    staffAdminGate,
    adminAttendeeBulkMutationRateLimit,
    // The pass of the erased attendee is deleted at the provider after the commit: the same budget
    // as every other single-attendee wallet action, spent only when the event has wallet configured.
    walletActionRateLimitIfWalletConfigured,
    (c) => handleEraseEventAttendee(c, db),
  );
  app.post(
    "/api/admin/events/:eventId/attendees/bulk-erase",
    jsonPostCsrf,
    staffAdminGate,
    bulkAttendeeIdsBodyLimit,
    adminAttendeeBulkMutationRateLimit,
    // The pass of each erased attendee is deleted at the provider after the commit.
    walletActionBulkRateLimitIfWalletConfigured,
    (c) => handleBulkEraseEventAttendees(c, db),
  );
  // Delete guest registrations, one by one, by selection or by filter. An accepted registration is an attendee, and
  // deleting it erases them, so this is an erasure too: not behind guardArchivedEvent (a privacy request is still valid
  // after the event has ended), the budgets of bulk-erase, and the pass of each erased attendee is deleted at the provider
  // after the commit. The route checks on its own that the caller manages the event.
  app.post(
    "/api/admin/events/:eventId/registrations/delete",
    jsonPostCsrf,
    staffAdminGate,
    bulkAttendeeIdsBodyLimit,
    adminAttendeeBulkMutationRateLimit,
    walletActionBulkRateLimitIfWalletConfigured,
    (c) => handleDeleteEventRegistrations(c, db),
  );
  app.post(
    "/api/admin/events/:eventId/registrations/delete-by-filter",
    jsonPostCsrf,
    staffAdminGate,
    bulkAttendeeIdsBodyLimit,
    adminAttendeeBulkMutationRateLimit,
    walletActionBulkRateLimitIfWalletConfigured,
    (c) => handleDeleteEventRegistrationsByFilter(c, db),
  );
  // Remove from event (the hard delete, for mistakes, with a reason from a fixed list). Behind
  // guardArchivedEvent: the numbers of an archived event are final. The pass of each removed attendee
  // is deleted at the provider before the rows go.
  app.post(
    "/api/admin/events/:eventId/attendees/:id/remove",
    jsonPostCsrf,
    staffAdminGate,
    // This route reads a body (the reason), unlike erase: the same cap as the bulk routes.
    bulkAttendeeIdsBodyLimit,
    adminAttendeeBulkMutationRateLimit,
    walletActionRateLimitIfWalletConfigured,
    guardArchivedEvent((c) => handleRemoveEventAttendee(c, db)),
  );
  app.post(
    "/api/admin/events/:eventId/attendees/bulk-remove",
    jsonPostCsrf,
    staffAdminGate,
    bulkAttendeeIdsBodyLimit,
    adminAttendeeBulkMutationRateLimit,
    walletActionBulkRateLimitIfWalletConfigured,
    guardArchivedEvent((c) => handleBulkRemoveEventAttendees(c, db)),
  );
  app.post(
    "/api/admin/events/:eventId/attendees/bulk-checkin",
    jsonPostCsrf,
    staffAdminGate,
    bulkAttendeeIdsBodyLimit,
    adminAttendeeBulkMutationRateLimit,
    guardArchivedEvent((c) => handleBulkCheckInEventAttendees(c, db)),
  );
  app.post(
    "/api/admin/events/:eventId/attendees/bulk-revoke-checkin",
    jsonPostCsrf,
    staffAdminGate,
    bulkAttendeeIdsBodyLimit,
    adminAttendeeBulkMutationRateLimit,
    guardArchivedEvent((c) => handleBulkRevokeCheckInEventAttendees(c, db)),
  );
  app.post(
    "/api/admin/events/:eventId/attendees/bulk-revoke-items",
    jsonPostCsrf,
    staffAdminGate,
    bulkAttendeeIdsBodyLimit,
    adminAttendeeBulkMutationRateLimit,
    guardArchivedEvent((c) => handleBulkRevokeAttendeeItems(c, db)),
  );
  app.post(
    "/api/admin/events/:eventId/attendees/bulk-revoke-pass",
    jsonPostCsrf,
    staffAdminGate,
    bulkAttendeeIdsBodyLimit,
    adminAttendeeBulkMutationRateLimit,
    // Also shares the wallet-action-bulk budget, but only when this event has wallet configured:
    // revokeOneAttendeePass (inside the handler, via syncWalletPassOnStatusChangeBestEffort) calls
    // PassCreator once per selected attendee that has an active wallet pass, which can't happen at
    // all for a non-wallet event.
    walletActionBulkRateLimitIfWalletConfigured,
    guardArchivedEvent((c) => handleBulkRevokeAttendeePass(c, db)),
  );
  app.post(
    "/api/admin/events/:eventId/attendees/bulk-wallet-void",
    jsonPostCsrf,
    staffAdminGate,
    bulkAttendeeIdsBodyLimit,
    adminWalletActionBulkRateLimit,
    // No guardArchivedEvent: Void is archive/switched-off-exempt (business rules table) - an
    // operator must be able to void passes for an event that has already ended or been archived,
    // on whichever provider is still configured (ignoreWalletEnabled inside the handler).
    (c) => handleBulkVoidAttendeeWalletPass(c, db),
  );
  app.post(
    "/api/admin/events/:eventId/attendees/bulk-wallet-reissue",
    jsonPostCsrf,
    staffAdminGate,
    bulkAttendeeIdsBodyLimit,
    adminWalletActionBulkRateLimit,
    guardArchivedEvent((c) => handleBulkReissueAttendeeWalletPass(c, db)),
  );
  app.post(
    "/api/admin/events/:eventId/attendees/bulk-wallet-delete",
    jsonPostCsrf,
    staffAdminGate,
    bulkAttendeeIdsBodyLimit,
    adminWalletActionBulkRateLimit,
    // No guardArchivedEvent: Delete/reset is archive/switched-off-exempt, same reasoning as
    // bulk-wallet-void above.
    (c) => handleBulkDeleteAttendeeWalletPass(c, db),
  );
  app.post(
    "/api/admin/events/:eventId/attendees/bulk-wallet-remove",
    jsonPostCsrf,
    staffAdminGate,
    bulkAttendeeIdsBodyLimit,
    adminWalletActionBulkRateLimit,
    // No guardArchivedEvent: Remove from provider is archive/switched-off-exempt, same
    // reasoning as bulk-wallet-void above - this is the action that lets an operator stop
    // the provider counting these passes against the account's plan after an event has ended.
    (c) => handleBulkRemoveAttendeeWalletPass(c, db),
  );
  app.post(
    "/api/admin/events/:eventId/attendees/bulk-wallet-refresh-status",
    jsonPostCsrf,
    staffAdminGate,
    bulkAttendeeIdsBodyLimit,
    adminWalletActionBulkRateLimit,
    // No guardArchivedEvent: reading what the provider says about existing passes changes nothing
    // and is exactly what an operator does after an event has ended (the handler still checks
    // event manage access itself).
    (c) => handleBulkRefreshAttendeeWalletStatus(c, db),
  );
  app.post(
    "/api/admin/events/:eventId/attendees/bulk-ticket-type",
    jsonPostCsrf,
    staffAdminGate,
    bulkAttendeeIdsBodyLimit,
    adminAttendeeBulkMutationRateLimit,
    guardArchivedEvent((c) => handleBulkTicketTypeEventAttendees(c, db)),
  );
  app.post(
    "/api/admin/events/:eventId/attendees/bulk-rsvp",
    jsonPostCsrf,
    staffAdminGate,
    bulkAttendeeIdsBodyLimit,
    adminAttendeeBulkMutationRateLimit,
    guardArchivedEvent((c) => handleBulkRsvpEventAttendees(c, db)),
  );
  app.post(
    "/api/admin/events/:eventId/attendees/bulk-set-field",
    jsonPostCsrf,
    staffAdminGate,
    bulkAttendeeIdsBodyLimit,
    adminAttendeeBulkMutationRateLimit,
    guardArchivedEvent((c) => handleBulkSetAttendeeField(c, db)),
  );
  app.post(
    "/api/admin/events/:eventId/attendees/:id/resend",
    jsonPostCsrf,
    staffAdminGate,
    adminResendRateLimit,
    guardArchivedEvent((c) => handleResendEventAttendeeTicket(c, db, mailDeliveryDeps, mailInjectedBaseUrl)),
  );
  app.post(
    "/api/admin/events/:eventId/attendees/:id/ticket-link",
    jsonPostCsrf,
    staffAdminGate,
    (c) => handleGetAttendeeTicketLink(c, db, mailInjectedBaseUrl),
  );
  app.post(
    "/api/admin/events/:eventId/attendees/:id/dismiss-bounce",
    jsonPostCsrf,
    staffAdminGate,
    guardArchivedEvent((c) => handleDismissAttendeeBounce(c, db)),
  );
  app.post(
    "/api/admin/events/:eventId/attendees/:id/revoke-checkin",
    jsonPostCsrf,
    staffAdminGate,
    guardArchivedEvent((c) => handleRevokeAttendeeCheckIn(c, db)),
  );
  app.post(
    "/api/admin/events/:eventId/attendees/:id/wallet/void",
    jsonPostCsrf,
    staffAdminGate,
    adminWalletActionRateLimit,
    // No guardArchivedEvent: Void is archive/switched-off-exempt, same reasoning as
    // bulk-wallet-void above.
    (c) => handleVoidAttendeeWalletPass(c, db),
  );
  app.post(
    "/api/admin/events/:eventId/attendees/:id/wallet/restore",
    jsonPostCsrf,
    staffAdminGate,
    adminWalletActionRateLimit,
    guardArchivedEvent((c) => handleRestoreAttendeeWalletPass(c, db)),
  );
  app.post(
    "/api/admin/events/:eventId/attendees/:id/wallet/reissue",
    jsonPostCsrf,
    staffAdminGate,
    adminWalletActionRateLimit,
    guardArchivedEvent((c) => handleReissueAttendeeWalletPass(c, db)),
  );
  app.post(
    "/api/admin/events/:eventId/attendees/:id/wallet/refresh-status",
    jsonPostCsrf,
    staffAdminGate,
    adminWalletActionRateLimit,
    // No guardArchivedEvent, same reasoning as bulk-wallet-refresh-status above.
    (c) => handleRefreshAttendeeWalletStatus(c, db),
  );
  app.post(
    "/api/admin/events/:eventId/attendees/:id/wallet/delete",
    jsonPostCsrf,
    staffAdminGate,
    adminWalletActionRateLimit,
    // No guardArchivedEvent: Delete/reset is archive/switched-off-exempt, same reasoning as
    // bulk-wallet-void above.
    (c) => handleDeleteAttendeeWalletPass(c, db),
  );
  app.post(
    "/api/admin/events/:eventId/attendees/:id/wallet/remove",
    jsonPostCsrf,
    staffAdminGate,
    adminWalletActionRateLimit,
    // No guardArchivedEvent: Remove from provider is archive/switched-off-exempt, same
    // reasoning as bulk-wallet-remove above.
    (c) => handleRemoveAttendeeWalletPass(c, db),
  );
  app.post(
    "/api/admin/events/:eventId/attendees/:id/items/:itemKey/revoke",
    jsonPostCsrf,
    staffAdminGate,
    guardArchivedEvent((c) => handleRevokeAttendeeItem(c, db)),
  );
  app.post(
    "/api/admin/events/:eventId/attendees/:id/notes",
    jsonPostCsrf,
    staffAdminGate,
    guardArchivedEvent((c) => handleAddAttendeeNote(c, db)),
  );
  app.patch(
    "/api/admin/events/:eventId/attendees/:id/notes/:noteId",
    jsonPostCsrf,
    staffAdminGate,
    guardArchivedEvent((c) => handlePatchAttendeeNote(c, db)),
  );
  app.delete(
    "/api/admin/events/:eventId/attendees/:id/notes/:noteId",
    jsonPostCsrf,
    staffAdminGate,
    guardArchivedEvent((c) => handleDeleteAttendeeNote(c, db)),
  );
  app.get("/api/admin/events/:eventId/template", staffAdminGate, (c) =>
    handleGetEventTemplate(c, db),
  );
  app.put("/api/admin/events/:eventId/template", jsonPostCsrf, staffAdminGate, templateBodyLimit, guardArchivedEvent((c) =>
    handlePutEventTemplate(c, db),
  ));
  // No guardArchivedEvent on either preview route: a preview renders the draft with sample data and
  // saves nothing, and the Communication page of an archived event previews its templates as soon
  // as it opens, so blocking it left that page with an error toast and an empty preview.
  app.post("/api/admin/events/:eventId/template/preview", jsonPostCsrf, staffAdminGate, adminTemplatePreviewRateLimit, templateBodyLimit, (c) =>
    handlePreviewEventTemplate(c, db, mailInjectedBaseUrl),
  );
  app.post(
    "/api/admin/events/:eventId/template/test-send",
    jsonPostCsrf,
    staffAdminGate,
    templateTestSendBodyLimit,
    adminCommunicationRateLimit,
    guardArchivedEvent((c) =>
      handleTestSendEventTemplate(c, db, rateLimitStore, mailDeliveryDeps, mailInjectedBaseUrl),
    ),
  );
  app.get("/api/admin/events/:eventId/templates", staffAdminGate, (c) =>
    handleListEventTemplates(c, db),
  );
  app.get("/api/admin/events/:eventId/templates/:templateId", staffAdminGate, (c) =>
    handleGetEventTemplateById(c, db),
  );
  app.put(
    "/api/admin/events/:eventId/templates/:templateId",
    jsonPostCsrf,
    staffAdminGate,
    templateBodyLimit,
    guardArchivedEvent((c) => handlePutEventTemplateById(c, db)),
  );
  app.patch(
    "/api/admin/events/:eventId/templates/:templateId",
    jsonPostCsrf,
    staffAdminGate,
    templateMetadataBodyLimit,
    guardArchivedEvent((c) => handlePatchEventTemplateMetadata(c, db)),
  );
  app.post(
    "/api/admin/events/:eventId/templates",
    jsonPostCsrf,
    staffAdminGate,
    templateBodyLimit,
    guardArchivedEvent((c) => handleCreateEventTemplate(c, db)),
  );
  app.delete(
    "/api/admin/events/:eventId/templates/:templateId",
    jsonPostCsrf,
    staffAdminGate,
    guardArchivedEvent((c) => handleDeleteEventTemplate(c, db)),
  );
  app.post(
    "/api/admin/events/:eventId/templates/:templateId/preview",
    jsonPostCsrf,
    staffAdminGate,
    adminTemplatePreviewRateLimit,
    templateBodyLimit,
    (c) => handlePreviewEventTemplateById(c, db, mailInjectedBaseUrl),
  );
  app.post(
    "/api/admin/events/:eventId/templates/:templateId/test-send",
    jsonPostCsrf,
    staffAdminGate,
    templateTestSendBodyLimit,
    adminCommunicationRateLimit,
    guardArchivedEvent((c) =>
      handleTestSendEventTemplateById(c, db, rateLimitStore, mailDeliveryDeps, mailInjectedBaseUrl),
    ),
  );
  // The registration mails, by name: the same four actions as the ticket template's own routes above, for a mail
  // that has no row of its own yet (the editor opens the built-in default). Once a mail has a row, the by-id routes
  // above serve it. Same chains, limits and archive rules as their counterparts.
  app.get("/api/admin/events/:eventId/system-templates/:name", staffAdminGate, (c) =>
    handleGetSystemTemplate(c, db),
  );
  app.put(
    "/api/admin/events/:eventId/system-templates/:name",
    jsonPostCsrf,
    staffAdminGate,
    templateBodyLimit,
    guardArchivedEvent((c) => handlePutSystemTemplate(c, db)),
  );
  app.post(
    "/api/admin/events/:eventId/system-templates/:name/preview",
    jsonPostCsrf,
    staffAdminGate,
    adminTemplatePreviewRateLimit,
    templateBodyLimit,
    (c) => handlePreviewSystemTemplate(c, db, mailInjectedBaseUrl),
  );
  app.post(
    "/api/admin/events/:eventId/system-templates/:name/test-send",
    jsonPostCsrf,
    staffAdminGate,
    templateTestSendBodyLimit,
    adminCommunicationRateLimit,
    guardArchivedEvent((c) =>
      handleTestSendSystemTemplate(c, db, rateLimitStore, mailDeliveryDeps, mailInjectedBaseUrl),
    ),
  );
  app.post(
    "/api/admin/events/:eventId/send",
    jsonPostCsrf,
    staffAdminGate,
    skipBulkSendRateLimitForDryRun,
    adminBulkResendRateLimit,
    guardArchivedEvent((c) => handleBulkSend(c, db, mailDeliveryDeps, mailInjectedBaseUrl)),
  );
  app.get("/api/admin/events/:eventId/send/status/:batchId", staffAdminGate, (c) =>
    handleBulkSendStatus(c, db),
  );
  // No guardArchivedEvent - unlike starting a send, stopping one should still work if the event
  // was archived while a batch was mid-drain.
  app.post(
    "/api/admin/events/:eventId/send/:batchId/cancel",
    jsonPostCsrf,
    staffAdminGate,
    adminBulkSendCancelRateLimit,
    (c) => handleBulkSendCancel(c, db),
  );
  app.get("/api/admin/events/:eventId/deliveries", staffAdminGate, (c) =>
    handleListEventDeliveries(c, db),
  );
  app.get("/api/admin/events/:eventId/deliveries/export", staffAdminGate, adminExportRateLimit, (c) =>
    handleExportEventDeliveries(c, db),
  );
  app.get("/api/admin/events/:eventId/deliveries/:deliveryId", staffAdminGate, (c) =>
    handleGetEventDelivery(c, db),
  );
  app.get("/api/admin/events/:eventId/deliveries/:deliveryId/rendered", staffAdminGate, (c) =>
    handleGetRenderedEventDelivery(c, db, mailInjectedBaseUrl),
  );
  app.get("/api/admin/events/:eventId/import/template", staffAdminGate, (c) =>
    handleGetImportTemplate(c, db),
  );
  app.get("/api/admin/events/:eventId/import/history", staffAdminGate, (c) =>
    handleGetImportHistory(c, db),
  );
  app.post("/api/admin/events/:eventId/import/preview", jsonPostCsrf, staffAdminGate, adminImportPreviewRateLimit, importBodyLimit, guardArchivedEvent((c) =>
    handleImportPreview(c, db),
  ));
  app.post("/api/admin/events/:eventId/import/commit", jsonPostCsrf, staffAdminGate, adminImportCommitRateLimit, importBodyLimit, guardArchivedEvent((c) =>
    handleImportCommit(c, db),
  ));
  app.get(
    "/api/admin/events/:eventId/import/jobs/:jobId",
    staffAdminGate,
    adminImportJobStatusRateLimit,
    (c) => handleGetImportJob(c, db),
  );
  app.get("/api/admin/events/:eventId/items", staffAdminGate, (c) => handleListEventItems(c, db));
  app.post("/api/admin/events/:eventId/items", jsonPostCsrf, staffAdminGate, guardArchivedEvent((c) =>
    handleCreateEventItem(c, db),
  ));
  app.patch("/api/admin/events/:eventId/items/:itemId", jsonPostCsrf, staffAdminGate, guardArchivedEvent((c) =>
    handlePatchEventItem(c, db),
  ));
  app.delete("/api/admin/events/:eventId/items/:itemId", jsonPostCsrf, staffAdminGate, guardArchivedEvent((c) =>
    handleDeleteEventItem(c, db),
  ));
  app.get("/api/admin/events/:eventId/ops-config", staffAdminGate, (c) => handleGetEventOpsConfig(c, db));
  app.patch("/api/admin/events/:eventId/ops-config", jsonPostCsrf, staffAdminGate, guardArchivedEvent((c) =>
    handlePatchEventOpsConfig(c, db),
  ));
  app.get("/api/admin/events/:eventId/overview", staffAdminGate, (c) =>
    handleGetEventOverview(c, db),
  );
  app.patch("/api/admin/events/:eventId/note", jsonPostCsrf, staffAdminGate, guardArchivedEvent((c) =>
    handlePatchEventNote(c, db),
  ));
  app.post("/api/admin/events/:eventId/contacts", jsonPostCsrf, staffAdminGate, guardArchivedEvent((c) =>
    handleCreateContact(c, db),
  ));
  app.put("/api/admin/events/:eventId/contacts/:contactId", jsonPostCsrf, staffAdminGate, guardArchivedEvent((c) =>
    handleUpdateContact(c, db),
  ));
  app.delete("/api/admin/events/:eventId/contacts/:contactId", jsonPostCsrf, staffAdminGate, guardArchivedEvent((c) =>
    handleDeleteContact(c, db),
  ));
  app.post("/api/admin/events/:eventId/resources", jsonPostCsrf, staffAdminGate, guardArchivedEvent((c) =>
    handleCreateResource(c, db),
  ));
  app.put("/api/admin/events/:eventId/resources/:resourceId", jsonPostCsrf, staffAdminGate, guardArchivedEvent((c) =>
    handleUpdateResource(c, db),
  ));
  app.delete("/api/admin/events/:eventId/resources/:resourceId", jsonPostCsrf, staffAdminGate, guardArchivedEvent((c) =>
    handleDeleteResource(c, db),
  ));
  app.get("/api/admin/events/:eventId/reports", staffAdminGate, (c) => handleGetReports(c, db));
  app.get("/api/admin/events/:eventId/reports/export", staffAdminGate, adminExportRateLimit, (c) =>
    handleExportReports(c, db),
  );
  app.get("/api/admin/events/:eventId/reports/wallets", staffAdminGate, (c) =>
    handleGetWalletReports(c, db),
  );
  app.get("/api/admin/events/:eventId/reports/custom-fields", staffAdminGate, (c) =>
    handleGetCustomFieldReports(c, db),
  );
  app.get("/api/admin/events/:eventId/reports/mail", staffAdminGate, (c) =>
    handleGetMailReports(c, db),
  );
  app.get("/api/admin/theme", staffAdminGate, (c) => handleGetStaffTheme(c, db));
  app.put("/api/admin/theme", jsonPostCsrf, staffAdminGate, (c) => handlePutStaffTheme(c, db));
  app.get("/api/admin/mail-settings", staffAdminGate, (c) => handleGetMailSettings(c, db));
  app.put("/api/admin/mail-settings", mailSettingsBodyLimit, jsonPostCsrf, staffAdminGate, (c) =>
    handlePutMailSettings(c, db),
  );
  app.post(
    "/api/admin/mail-settings/test",
    jsonPostCsrf,
    staffAdminGate,
    adminMailSettingsRateLimit,
    (c) => handlePostMailSettingsTest(c, db, rateLimitStore, mailDeliveryDeps),
  );
  app.post(
    "/api/admin/mail-settings/probe",
    jsonPostCsrf,
    staffAdminGate,
    adminMailDiagnosticsRateLimit,
    (c) => handlePostMailSettingsProbe(c, db, mailProbeDeps),
  );
  app.get("/api/admin/setup/checks", staffAdminGate, (c) =>
    handleGetSetupChecks(c, db, rateLimitStore, mailInjectedBaseUrl),
  );
  const adminHealthOpts = {
    geocodingProvider,
    injectedBaseUrl: mailInjectedBaseUrl,
    adminDistRoot: options.adminDistRoot,
  };
  app.get("/api/admin/health", staffAdminGate, (c) =>
    handleAdminHealth(c, db, rateLimitStore, adminHealthOpts),
  );
  app.post(
    "/api/admin/health/live",
    jsonPostCsrf,
    staffAdminGate,
    adminHealthLiveRateLimit,
    (c) => handleAdminHealth(c, db, rateLimitStore, { ...adminHealthOpts, live: true }),
  );
  app.get("/api/admin/setup/org-branding", staffAdminGate, (c) => handleGetSetupOrgBranding(c, db));
  app.patch("/api/admin/setup/org-branding", jsonPostCsrf, staffAdminGate, (c) =>
    handlePatchSetupOrgBranding(c, db),
  );
  app.get("/api/admin/setup/support-contact", staffAdminGate, (c) =>
    handleGetSetupSupportContact(c, db),
  );
  app.patch("/api/admin/setup/support-contact", jsonPostCsrf, staffAdminGate, (c) =>
    handlePatchSetupSupportContact(c, db),
  );
  app.post("/api/admin/setup/complete", jsonPostCsrf, staffAdminGate, (c) =>
    handlePostSetupComplete(c, db, rateLimitStore, mailInjectedBaseUrl),
  );
  app.get("/api/admin/audit-log", staffAdminGate, (c) => handleGetAuditLog(c, db));
  app.get("/api/admin/audit-log/export", staffAdminGate, adminExportRateLimit, (c) => handleExportAuditLog(c, db));
  app.get("/api/admin/security-audit-log", staffAdminGate, (c) => handleGetSecurityAuditLog(c, db));
  app.get("/api/admin/security-audit-log/export", staffAdminGate, adminExportRateLimit, (c) =>
    handleExportSecurityAuditLog(c, db),
  );
  app.get("/api/admin/system-logs", staffAdminGate, (c) => handleGetSystemLogs(c, db));
  app.get("/api/admin/sessions", staffAdminGate, (c) => handleGetSessions(c, db));
  app.post("/api/admin/sessions/:id/revoke", jsonPostCsrf, staffAdminGate, (c) =>
    handleRevokeSession(c, db),
  );
  app.post("/api/admin/sessions/:id/device-label", jsonPostCsrf, staffAdminGate, (c) =>
    handleUpdateSessionDeviceLabel(c, db),
  );
  app.post(
    "/api/admin/events/:eventId/revoke-all-operator-sessions",
    jsonPostCsrf,
    staffAdminGate,
    (c) => handleRevokeAllOperatorSessions(c, db),
  );
  app.post(
    "/api/admin/events/:eventId/revoke-all-checkins",
    jsonPostCsrf,
    staffAdminGate,
    (c) => handleRevokeAllCheckIns(c, db),
  );
  app.post(
    "/api/admin/events/:eventId/revoke-all-items",
    jsonPostCsrf,
    staffAdminGate,
    (c) => handleRevokeAllItems(c, db),
  );
  app.get("/api/admin/organizations", staffAdminGate, (c) => handleGetOrganizations(c, db));
  app.get("/api/admin/users", staffAdminGate, (c) => handleGetUsers(c, db));
  app.get("/api/admin/users/stats", staffAdminGate, (c) => handleGetUserStats(c, db));
  app.post("/api/admin/users", jsonPostCsrf, staffAdminGate, (c) => handlePostUser(c, db));
  app.patch("/api/admin/users/:id", jsonPostCsrf, staffAdminGate, (c) => handlePatchUser(c, db));
  app.delete("/api/admin/users/:id", jsonPostCsrf, staffAdminGate, (c) => handleDeleteUser(c, db));
  app.post("/api/admin/users/:id/roles", jsonPostCsrf, staffAdminGate, (c) =>
    handlePostUserRole(c, db),
  );
  app.delete("/api/admin/users/:id/roles/:assignmentId", jsonPostCsrf, staffAdminGate, (c) =>
    handleDeleteUserRole(c, db),
  );
  app.post("/api/admin/users/:id/reset-2fa", jsonPostCsrf, staffAdminGate, (c) =>
    handlePostResetUserMfa(c, db, rateLimitStore, mailInjectedBaseUrl),
  );
  app.delete("/api/admin/users/:id/external-identity", jsonPostCsrf, staffAdminGate, (c) =>
    handleDeleteUserExternalIdentity(c, db),
  );
  app.post("/api/admin/users/:id/reset-password", jsonPostCsrf, staffAdminGate, (c) =>
    handlePostResetUserPassword(c, db, rateLimitStore, mailInjectedBaseUrl),
  );
  app.post(
    "/api/admin/users/:id/revoke-sessions",
    jsonPostCsrf,
    staffAdminGate,
    adminUserRevokeSessionsRateLimit,
    (c) => handlePostRevokeUserSessions(c, db, rateLimitStore, mailInjectedBaseUrl),
  );
  app.get("/api/admin/role-assignments", staffAdminGate, (c) => handleGetRoleAssignments(c, db));
  app.get("/api/admin/system-settings", staffAdminGate, (c) => handleGetSystemSettings(c, db));
  app.patch("/api/admin/system-settings", jsonPostCsrf, staffAdminGate, (c) =>
    handlePatchSystemSettings(c, db),
  );
  // requireSession, not staffAdminGate: the staff SPA bundle (and this reporting call) also
  // runs on /operator and /account, whose sessions fail the admin-panel check - gating this
  // log-only endpoint on admin access would 403 every report from those surfaces and write a
  // spurious access-denied row to the security audit log for each one.
  app.post(
    "/api/admin/client-errors",
    jsonPostCsrf,
    requireSession,
    adminClientErrorRateLimit,
    (c) => handlePostClientError(c),
  );
  app.post("/api/admin/uploads", jsonPostCsrf, staffAdminGate, uploadBodyLimit, (c) =>
    handlePostUpload(c, db),
  );
  app.delete("/api/admin/uploads", jsonPostCsrf, staffAdminGate, (c) => handleDeleteUpload(c, db));
  app.post(
    "/api/admin/theme-font-upload",
    jsonPostCsrf,
    staffAdminGate,
    fontUploadBodyLimit,
    (c) => handlePostThemeFontUpload(c, db),
  );

  // Own auth:account-ip bucket for the whole group (see policies.ts) - kept separate from
  // auth:login-ip so consuming one never throttles the other, and applied once here rather than
  // per-route so it automatically covers any future /api/account/* endpoint too.
  app.use("/api/account/*", accountIpRateLimit);
  app.get("/api/account", requireSession, (c) => handleGetAccount(c, db));
  app.patch("/api/account/profile", jsonPostCsrf, requireSession, (c) =>
    handlePatchAccountProfile(c, db),
  );
  app.patch("/api/account/password", jsonPostCsrf, webauthnBodyLimit, requireSession, (c) =>
    handlePatchAccountPassword(c, db, rateLimitStore, mailInjectedBaseUrl),
  );
  app.delete("/api/account/external-identity", jsonPostCsrf, webauthnBodyLimit, requireSession, (c) =>
    handleDeleteAccountExternalIdentity(c, db, rateLimitStore, mailInjectedBaseUrl),
  );
  app.get("/api/account/sessions", requireSession, (c) => handleGetAccountSessions(c, db));
  app.delete("/api/account/sessions/:sessionId", jsonPostCsrf, requireSession, (c) =>
    handleDeleteAccountSession(c, db),
  );
  app.get("/api/account/notifications/preferences", requireSession, (c) =>
    handleGetAccountNotificationPreferences(c, db),
  );
  app.patch("/api/account/notifications/preferences", jsonPostCsrf, requireSession, (c) =>
    handlePatchAccountNotificationPreference(c, db),
  );
  app.get(
    "/api/account/notifications/unread-count",
    requireSession,
    accountNotificationsPollRateLimit,
    (c) => handleGetAccountNotificationsUnreadCount(c, db),
  );
  app.get("/api/account/notifications", requireSession, (c) => handleGetAccountNotifications(c, db));
  app.patch("/api/account/notifications/:id/read", jsonPostCsrf, requireSession, (c) =>
    handlePatchAccountNotificationRead(c, db),
  );
  app.post("/api/account/notifications/mark-all-read", jsonPostCsrf, requireSession, (c) =>
    handlePostAccountNotificationsMarkAllRead(c, db),
  );
  app.post("/api/account/notifications/clear-all", jsonPostCsrf, requireSession, (c) =>
    handlePostAccountNotificationsClearAll(c, db),
  );
  app.delete("/api/account/mfa/trusted-devices", jsonPostCsrf, requireSession, (c) =>
    handleDeleteAccountTrustedDevices(c, db),
  );
  app.post(
    "/api/account/mfa/totp/enroll",
    jsonPostCsrf,
    requireSession,
    createAccountMfaEnrollRateLimitMiddleware(rateLimitStore),
    (c) => handlePostAccountMfaEnroll(c, db),
  );
  app.delete("/api/account/mfa/totp/enroll", jsonPostCsrf, requireSession, (c) =>
    handleDeleteAccountMfaEnroll(c, db),
  );
  app.post("/api/account/mfa/totp/confirm", jsonPostCsrf, webauthnBodyLimit, requireSession, (c) =>
    handlePostAccountMfaConfirm(c, db, rateLimitStore, mailInjectedBaseUrl),
  );
  app.post("/api/account/mfa/reset", jsonPostCsrf, webauthnBodyLimit, requireSession, (c) =>
    handlePostAccountMfaReset(c, db, rateLimitStore, mailInjectedBaseUrl),
  );
  app.get("/api/account/mfa/webauthn", requireSession, (c) =>
    handleGetAccountWebauthnCredentials(c, db),
  );
  app.post(
    "/api/account/mfa/webauthn/register/begin",
    jsonPostCsrf,
    requireSession,
    createAccountMfaEnrollRateLimitMiddleware(rateLimitStore),
    (c) => handlePostAccountWebauthnRegisterBegin(c, db, mailInjectedBaseUrl),
  );
  app.post(
    "/api/account/mfa/webauthn/register/finish",
    jsonPostCsrf,
    webauthnBodyLimit,
    requireSession,
    createAccountMfaEnrollRateLimitMiddleware(rateLimitStore),
    (c) => handlePostAccountWebauthnRegisterFinish(c, db, rateLimitStore, mailInjectedBaseUrl),
  );
  app.post(
    "/api/account/mfa/webauthn/assert/begin",
    jsonPostCsrf,
    requireSession,
    createAccountMfaEnrollRateLimitMiddleware(rateLimitStore),
    (c) => handlePostAccountWebauthnAssertBegin(c, db, mailInjectedBaseUrl),
  );
  app.delete(
    "/api/account/mfa/webauthn/:credentialId",
    jsonPostCsrf,
    webauthnBodyLimit,
    requireSession,
    (c) => handleDeleteAccountWebauthnCredential(c, db, rateLimitStore, mailInjectedBaseUrl),
  );
  app.delete("/api/account/mfa/totp", jsonPostCsrf, loginRateLimitJson, webauthnBodyLimit, requireSession, (c) =>
    handleDeleteAccountTotp(c, db, rateLimitStore, mailInjectedBaseUrl),
  );
  app.get("/api/account/mfa/backup-codes", requireSession, (c) =>
    handleGetAccountBackupCodesStatus(c, db),
  );
  app.post(
    "/api/account/mfa/backup-codes/regenerate",
    jsonPostCsrf,
    loginRateLimitJson,
    webauthnBodyLimit,
    requireSession,
    (c) => handlePostAccountRegenerateBackupCodes(c, db, rateLimitStore, mailInjectedBaseUrl),
  );

  app.get("/api/checkin/events", requireSession, (c) => handleGetCheckinEvents(c, db));
  app.get("/api/staff/theme", requireSession, (c) => handleGetStaffTheme(c, db));
  app.put("/api/staff/theme", jsonPostCsrf, requireSession, (c) => handlePutStaffTheme(c, db));

  app.post("/api/auth/mfa/verify", preAuthBodyLimit, jsonPostCsrf, requirePartialSession, (c) =>
    handleMfaVerify(c, db, rateLimitStore),
  );
  app.post("/api/auth/mfa/webauthn/begin", jsonPostCsrf, loginRateLimitJson, requirePartialSession, preAuthBodyLimit, (c) =>
    handlePostMfaWebauthnBegin(c, db, mailInjectedBaseUrl),
  );
  app.post("/api/auth/mfa/webauthn/verify", jsonPostCsrf, webauthnBodyLimit, requirePartialSession, (c) =>
    handlePostMfaWebauthnVerify(c, db, rateLimitStore, mailInjectedBaseUrl),
  );
  app.post("/api/auth/mfa/remember-device", jsonPostCsrf, requireSession, (c) =>
    handlePostMfaRememberDevice(c, db),
  );
  // No requirePartialSession/requireSession here - a discoverable-credential passkey login is
  // the sole first factor, there is no session (partial or otherwise) until it succeeds.
  app.post("/api/auth/login/webauthn/begin", jsonPostCsrf, passkeyLoginBeginRateLimitJson, (c) =>
    handlePostPasskeyLoginBegin(c, db, mailInjectedBaseUrl),
  );
  app.post(
    "/api/auth/login/webauthn/finish",
    jsonPostCsrf,
    passkeyLoginFinishRateLimitJson,
    webauthnBodyLimit,
    (c) => handlePostPasskeyLoginFinish(c, db, mailInjectedBaseUrl),
  );
  app.post(
    "/api/auth/mfa/webauthn/register/begin",
    jsonPostCsrf,
    requirePartialSession,
    mfaEnrollRateLimitJson,
    preAuthBodyLimit,
    (c) => handlePostMfaWebauthnEnrollBegin(c, db, mailInjectedBaseUrl),
  );
  app.post(
    "/api/auth/mfa/webauthn/register/finish",
    jsonPostCsrf,
    webauthnBodyLimit,
    requirePartialSession,
    mfaEnrollRateLimitJson,
    (c) => handlePostMfaWebauthnEnrollFinish(c, db, mailInjectedBaseUrl),
  );
  app.post("/api/auth/mfa/totp/enroll", jsonPostCsrf, requirePartialSession, mfaEnrollRateLimitJson, preAuthBodyLimit, (c) =>
    handleTotpEnroll(c, db),
  );
  app.post("/api/auth/mfa/totp/confirm", preAuthBodyLimit, jsonPostCsrf, requirePartialSession, (c) =>
    handleTotpConfirm(c, db, rateLimitStore),
  );
  app.post("/api/auth/mfa/totp/backup-codes/complete", preAuthBodyLimit, jsonPostCsrf, requirePartialSession, (c) =>
    handleTotpBackupCodesComplete(c, db),
  );

  // OIDC redirect_uri must match what the SPA shows (Instance URL / BASE_URL), not the
  // boot-only resolveBaseUrl() that skips DB instance_url in development.
  function oidcPublicBaseUrl(): Promise<string> {
    return resolveInstanceBaseUrl(db, process.env, mailInjectedBaseUrl);
  }


  app.get("/api/auth/oidc/:providerId/start", oidcAuthRateLimit, async (c) =>
    handleOidcStart(c, db, await oidcPublicBaseUrl()),
  );
  app.get("/api/auth/oidc/:providerId/callback", oidcAuthRateLimit, async (c) =>
    handleOidcCallback(c, db, await oidcPublicBaseUrl()),
  );

  app.get("/account/oidc/:providerId/link", requireSessionHtml, (c) => handleGetOidcLink(c, db));
  app.post("/account/oidc/:providerId/link", htmlPostCsrf, loginRateLimitHtml, requireSessionHtml, async (c) =>
    handlePostOidcLink(c, db, await oidcPublicBaseUrl(), rateLimitStore),
  );

  app.get("/", requireSessionHtml, async (c) => {
    const auth = c.get("auth");
    const landing = await resolvePostLoginRedirectForUser(db, auth.userId);
    return c.redirect(landing, 302);
  });

  // Identity providers + Cloudflare Access JSON API for the SPA Settings → Identity section (#266).
  // Uses requireAdminAccess (superadmin via canManageInstance) to gate the editor.
  app.get("/api/admin/identity/providers", requireAdminAccess, (c) => handleApiListProviders(c, db));
  app.post(
    "/api/admin/identity/providers",
    jsonPostCsrf,
    requireAdminAccess,
    adminAuthProviderOpsRateLimit,
    (c) => handleApiCreateProvider(c, db, mailInjectedBaseUrl),
  );
  app.post(
    "/api/admin/identity/providers/test",
    jsonPostCsrf,
    requireAdminAccess,
    adminAuthProviderOpsRateLimit,
    (c) => handleApiTestProviderDraft(c),
  );
  app.post(
    "/api/admin/identity/providers/discover-preview",
    jsonPostCsrf,
    requireAdminAccess,
    adminAuthProviderOpsRateLimit,
    (c) => handleApiDiscoverProviderPreview(c),
  );
  app.get("/api/admin/identity/providers/:id", requireAdminAccess, (c) =>
    handleApiGetProvider(c, db, mailInjectedBaseUrl),
  );
  app.put("/api/admin/identity/providers/:id", jsonPostCsrf, requireAdminAccess, (c) =>
    handleApiUpdateProvider(c, db, mailInjectedBaseUrl),
  );
  app.post("/api/admin/identity/providers/:id/toggle", jsonPostCsrf, requireAdminAccess, (c) =>
    handleApiToggleProvider(c, db),
  );
  app.post(
    "/api/admin/identity/providers/:id/discover",
    jsonPostCsrf,
    requireAdminAccess,
    adminAuthProviderOpsRateLimit,
    (c) => handleApiDiscoverProvider(c, db, mailInjectedBaseUrl),
  );
  app.post(
    "/api/admin/identity/providers/:id/test",
    jsonPostCsrf,
    requireAdminAccess,
    adminAuthProviderOpsRateLimit,
    (c) => handleApiTestProvider(c, db),
  );
  app.get("/api/admin/identity/cf-access", requireAdminAccess, (c) => handleApiGetCfAccess(c, db));
  app.put("/api/admin/identity/cf-access", jsonPostCsrf, requireAdminAccess, (c) =>
    handleApiUpdateCfAccess(c, db),
  );
  app.post(
    "/api/admin/identity/cf-access/test",
    jsonPostCsrf,
    requireAdminAccess,
    adminAuthProviderOpsRateLimit,
    (c) => handleApiTestCfAccess(c, db),
  );

  app.get("/setup", (c) => handleGetSetup(c, db));
  app.post("/setup", htmlPostCsrf, loginRateLimitHtml, preAuthBodyLimit, (c) => handlePostSetup(c, db));
  app.get("/login", (c) => handleGetLogin(c, db));
  app.post("/login", htmlPostCsrf, loginRateLimitHtml, preAuthBodyLimit, (c) => handlePostLogin(c, db, rateLimitStore));
  app.get("/mfa/verify", requirePartialSessionHtml, (c) => handleGetMfaVerify(c, db));
  app.post("/mfa/verify", preAuthBodyLimit, htmlPostCsrf, requirePartialSessionHtml, (c) =>
    handlePostMfaVerify(c, db, rateLimitStore),
  );
  app.get("/mfa/enroll", requirePartialSessionHtml, (c) => handleGetMfaEnroll(c, db));
  app.get("/mfa/enroll/method", requirePartialSessionHtml, (c) => handleGetMfaEnrollMethod(c, db));
  app.get("/mfa/enroll/webauthn", requirePartialSessionHtml, (c) => handleGetMfaEnrollWebauthn(c, db));
  app.post("/mfa/enroll/start", htmlPostCsrf, requirePartialSessionHtml, mfaEnrollRateLimitHtml, preAuthBodyLimit, (c) =>
    handlePostMfaEnrollStart(c, db),
  );
  app.post("/mfa/enroll", preAuthBodyLimit, htmlPostCsrf, requirePartialSessionHtml, (c) =>
    handlePostMfaEnroll(c, db, rateLimitStore),
  );
  app.get("/mfa/enroll/backup-codes", requirePartialSessionHtml, (c) =>
    handleGetMfaEnrollBackupCodes(c, db),
  );
  app.post("/mfa/enroll/backup-codes", preAuthBodyLimit, htmlPostCsrf, requirePartialSessionHtml, (c) =>
    handlePostMfaEnrollBackupCodes(c, db),
  );
  app.post("/mfa/enroll/download-codes", preAuthBodyLimit, htmlPostCsrf, requirePartialSessionHtml, (c) =>
    handlePostMfaEnrollDownloadCodes(c, db),
  );
  app.post("/logout", htmlPostCsrf, async (c) =>
    handlePostLogout(c, db, await resolveLogoutBaseUrl(db, mailInjectedBaseUrl)),
  );
  app.get("/change-password", requireChangePasswordSession, (c) => handleGetChangePassword(c, db));
  app.post("/change-password", preAuthBodyLimit, htmlPostCsrf, requireChangePasswordSession, (c) =>
    handlePostChangePassword(c, db),
  );

  app.get("/assets/*", staffSpa.serveAsset);
  app.get("/uploads/*", async (c) => {
    const uploadDir = resolveUploadDir();
    const relPath = c.req.path.slice("/uploads/".length);
    if (relPath.includes("..") || relPath.startsWith("/")) {
      return c.notFound();
    }
    const filePath = join(uploadDir, relPath);
    let buf: Buffer;
    try {
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- path joined from trusted repo root or upload dir
      buf = await readFile(filePath);
    } catch {
      return c.notFound();
    }
    const ext = extname(filePath).toLowerCase();
    const contentTypeMap: Record<string, string> = {
      ".png": "image/png",
      ".jpg": "image/jpeg",
      ".jpeg": "image/jpeg",
      ".webp": "image/webp",
      ".woff2": "font/woff2",
      ".woff": "font/woff",
      ".ttf": "font/ttf",
      ".otf": "font/otf",
    };
    // Public /uploads is for branding assets only. Export/import artifacts (csv/xlsx/pdf)
    // must go through authenticated admin download routes, not UUID obscurity.
    const ct = contentTypeMap[ext];
    if (!ct) {
      return c.notFound();
    }
    c.header("Content-Type", ct);
    c.header("Cache-Control", "public, max-age=86400");
    c.header("X-Content-Type-Options", "nosniff");
    c.header("X-Robots-Tag", "noindex, nofollow");
    return c.body(new Uint8Array(buf));
  });
  app.get("/vendor/tabler-icons/*", serveTablerIcons);
  app.get("/vendor/fontsource/*", serveFontsourceFonts);
  app.get("/admin", staffAdminGate, staffSpa.serveSpaIndex);
  app.get("/admin/*", staffAdminGate, staffSpa.serveSpaIndex);
  app.get("/account", requireSessionHtml, staffSpa.serveSpaIndex);
  app.get("/operator", requireSessionHtml, checkInPanelGuard, staffSpa.serveSpaIndex);
  app.get("/operator/*", requireSessionHtml, checkInPanelGuard, staffSpa.serveSpaIndex);

  app.use("/t/*", publicRateLimit);
  app.use("/q/*", publicRateLimit);
  app.use("/m/*", publicRateLimit);
  // Legal texts of an event, read by a guest before registering. The same per-IP bucket as the
  // registration form's page: one visitor, one budget for reading.
  app.use("/legal/*", rateLimit(rateLimitStore, "registration:page"));

  // Public static map PNG for tickets / mail {{event_map_url}} - event-scoped, no token
  // (venue coordinates are intended for attendees). Filename is "{eventId}.png".
  app.get("/m/:filename", async (c) => {
    const eventId = parseEventIdFromStaticMapFilename(c.req.param("filename"));
    // On the own address of an event, the map of another event is not there (one address, one event).
    if (!eventId || isOtherEventOnGuestHost(c, eventId)) {
      return c.body(null, 404);
    }
    // Events list cards request a wider preview; tickets/mail omit the query (default +1).
    const context = c.req.query("context");
    const result = await eventStaticMapService.getForEvent(
      db,
      eventId,
      context === "list" ? { listPreview: true } : {},
    );
    if (!result.ok) {
      return c.body(null, staticMapFailureStatus(result.reason));
    }
    c.header("Content-Type", "image/png");
    // Placeholders use a short max-age so a tile CDN recovery is visible within minutes.
    c.header("Cache-Control", staticMapCacheControl(result.placeholder));
    c.header("X-Content-Type-Options", "nosniff");
    c.header("X-Robots-Tag", "noindex, nofollow");
    return c.body(new Uint8Array(result.png), 200);
  });

  // The guest registration form of an event (D-C2: the public link, or the password of the event, both with the
  // Turnstile challenge). Silent until an event turns registration on: an unknown slug, registration off, an archived
  // event, the company sign-in (118), a password that is not set and an event that is not ready all answer one 404, byte
  // for byte. Its own budget per visitor (`registration:page`), shared with /legal. POST /r/:slug is 95c.
  app.get("/r/:slug", rateLimit(rateLimitStore, "registration:page"), (c) =>
    handleGetRegistrationForm(c, {
      db,
      loadTheme: loadOptionalBrandingTheme,
      serverError: (ctx) => renderPublicHtmlError(ctx, 500),
    }),
  );
  // The same form, sent (95c): the cross-site check, the limiter per IP and the body cap come first, then the route
  // checks the bot challenge before it writes anything. One answer for every address (D-B14); its order and its
  // answers are in registration/submit-route.ts. The event is looked up by the rules of the page above, so the
  // 404 here is the one 404 of the registration routes.
  app.post(
    "/r/:slug",
    ...registrationSubmitGuards(rateLimitStore),
    (c) =>
      handlePostRegistration(c, {
        db,
        store: rateLimitStore,
        injectedBaseUrl: mailInjectedBaseUrl,
        ...options.registrationSubmit,
      }),
  );

  // The company sign-in of a guest (118, D-C4): start sends the guest to the identity provider chosen for guests, callback
  // takes them back and gives them a signed cookie that lets them fill in the form. It creates no account or session of
  // staff. Both have the budget `registration:sso` per client address; the order and the answers are in
  // registration/sso-routes.ts. An event that is not open with the company sign-in is the one 404. The callback is ONE
  // address for the instance, outside `/r/`, so it is entered at the provider once and can never be an event's page.
  const registrationSso = { db, baseUrl: oidcPublicBaseUrl };
  app.get("/r/:slug/sso/start", rateLimit(rateLimitStore, "registration:sso"), (c) => handleSsoStart(c, registrationSso));
  app.get(GUEST_SSO_CALLBACK_PATH, rateLimit(rateLimitStore, "registration:sso"), (c) => handleSsoCallback(c, registrationSso));

  // The link in the confirmation mail of a registration (110, D-C5). The token is the credential: one whose signature does
  // not match is the one 404 before anything is read. GET shows a page with a button and changes nothing (mail scanners
  // follow links); POST, the button, confirms. Its own budget per visitor (`registration:confirm`). The order and the
  // answers are in registration/confirm-route.ts.
  const registrationConfirm: RegistrationConfirmDeps = {
    db,
    loadTheme: loadOptionalBrandingTheme,
    serverError: (ctx) => renderPublicHtmlError(ctx, 500),
    ...options.registrationConfirm,
  };
  app.get("/r/:slug/confirm/:token", rateLimit(rateLimitStore, "registration:confirm"), (c) =>
    handleGetConfirmation(c, registrationConfirm),
  );
  app.post("/r/:slug/confirm/:token", ...registrationConfirmGuards(rateLimitStore), (c) =>
    handlePostConfirmation(c, registrationConfirm),
  );

  // A published legal text. Anything else (no such event, no such text, a draft, a ref that is not
  // one) is the same 404, byte for byte, so the response does not say which events exist or what
  // they have written. No cookie is read or set; the headers are the ticket page's zero-script ones.
  app.get("/legal/:eventSlug/:ref", async (c) => {
    let page;
    try {
      page = await loadPublishedLegalPage(db, c.req.param("eventSlug"), c.req.param("ref"));
    } catch (err) {
      console.error("loadPublishedLegalPage failed:", { reason: err instanceof Error ? err.name : "unknown" });
      recordSystemLog({
        level: "error",
        source: "api",
        message: "legal_page_failed",
        fields: { route: "/legal/:eventSlug/:ref" },
      });
      return renderPublicHtmlError(c, 500);
    }
    if (!page) return respondRegistrationNotFound(c);
    return respondLegalPage(c, page, await loadOptionalBrandingTheme());
  });

  /**
   * Mode A ticket lookup shared by the ticket page and the on-demand wallet routes below - a
   * genuine database error becomes a logged 500 (Response), matching the Mode B agency route's
   * own error handling; an unresolved token still becomes plain `null` for the caller to turn
   * into a 404.
   */
  async function resolveTicketOrError(
    c: Context,
    token: string,
    route: string,
  ): Promise<Awaited<ReturnType<typeof resolveTicket>> | Response> {
    try {
      const resolved = await resolveTicket(token, db);
      // On the own address of an event, a ticket of another event is the same 404 as a token that is not one (one address, one event).
      return resolved && isOtherEventOnGuestHost(c, resolved.event.id) ? null : resolved;
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientInitializationError ||
        err instanceof Prisma.PrismaClientKnownRequestError ||
        err instanceof Prisma.PrismaClientUnknownRequestError
      ) {
        console.error("resolveTicket database error:", err);
        recordSystemLog({
          level: "error",
          source: "api",
          message: "ticket_resolution_failed",
          fields: { route, errorKind: "database" },
        });
      } else {
        console.error("resolveTicket unexpected error:", err);
        recordSystemLog({
          level: "error",
          source: "api",
          message: "ticket_resolution_failed",
          fields: { route, errorKind: "unexpected" },
        });
      }
      return renderPublicHtmlError(c, 500);
    }
  }

  // Mode B ticket page — must be registered before /t/:token
  app.get("/t/:eventSlug/a/:ref", async (c) => {
    const { eventSlug, ref } = c.req.param();
    let resolved;
    try {
      resolved = await findAttendeeForEventRoute(eventSlug, ref, db);
    } catch (err) {
      console.error("findAttendeeForEventRoute error:", err);
      recordSystemLog({
        level: "error",
        source: "api",
        message: "ticket_agency_lookup_failed",
        fields: { route: "/t/:eventSlug/a/:ref" },
      });
      return renderPublicHtmlError(c, 500);
    }
    if (resolved?.mode !== "agency") {
      return renderPublicHtmlError(c, 404);
    }
    return renderTicketPage(c, resolved, undefined, "/t/:eventSlug/a/:ref", ref);
  });

  // Mode A ticket page
  app.get("/t/:token", async (c) => {
    const token = c.req.param("token");
    const resolved = await resolveTicketOrError(c, token, "/t/:token");
    if (resolved instanceof Response) return resolved;
    if (!resolved) {
      return renderPublicHtmlError(c, 404);
    }
    return renderTicketPage(c, resolved, token);
  });

  // On-demand wallet pass — Mode A (own ticket page, script-src 'none' so this is a plain <a href> nav)
  for (const platform of ["apple", "google"] as const) {
    app.get(`/t/:token/wallet/${platform}`, async (c) => {
      const token = c.req.param("token");
      const resolved = await resolveTicketOrError(c, token, "/t/:token/wallet/:platform");
      if (resolved instanceof Response) return resolved;
      if (!resolved) return renderPublicHtmlError(c, 404);
      return handleWalletRedirect(c, resolved, platform, `/t/${token}`, token);
    });
  }

  // On-demand wallet pass — Mode B (agency ticket page)
  for (const platform of ["apple", "google"] as const) {
    app.get(`/t/:eventSlug/a/:ref/wallet/${platform}`, async (c) => {
      const { eventSlug, ref } = c.req.param();
      let resolved;
      try {
        resolved = await findAttendeeForEventRoute(eventSlug, ref, db);
      } catch (err) {
        console.error("findAttendeeForEventRoute error:", err);
        recordSystemLog({
          level: "error",
          source: "api",
          message: "ticket_agency_lookup_failed",
          fields: { route: "/t/:eventSlug/a/:ref/wallet/:platform" },
        });
        return renderPublicHtmlError(c, 500);
      }
      if (resolved?.mode !== "agency") return renderPublicHtmlError(c, 404);
      return handleWalletRedirect(c, resolved, platform, `/t/${eventSlug}/a/${ref}`);
    });
  }

  // PassCreator webhook deliveries (registration events: pushnotification_registered,
  // pushnotification_unregistered - first_pushnotification_registered has its own route below)
  // - never a browser navigation.
  app.post("/api/wallet/webhook/passcreator/:eventId", walletWebhookRateLimit, walletWebhookBodyLimit, (c) =>
    handlePassCreatorWebhook(c, db, rateLimitStore, options.walletPassProvider),
  );
  // pass_voided gets its own target URL (subscribeWalletWebhooksBestEffort) since PassCreator's
  // payload never names which event fired - see handlePassCreatorWebhook's doc comment.
  app.post("/api/wallet/webhook/passcreator/:eventId/voided", walletWebhookRateLimit, walletWebhookBodyLimit, (c) =>
    handlePassCreatorWebhook(c, db, rateLimitStore, options.walletPassProvider, true),
  );
  // first_pushnotification_registered gets its own target URL too, same reason as pass_voided
  // above - stamps WalletPass.first_confirmed_at (applyFirstConfirmedAt) the first time a pass is
  // actually added to a wallet app.
  app.post("/api/wallet/webhook/passcreator/:eventId/first-confirmed", walletWebhookRateLimit, walletWebhookBodyLimit, (c) =>
    handlePassCreatorWebhook(c, db, rateLimitStore, options.walletPassProvider, false, true),
  );

  // Mode B hosted QR — filename param is "{public_ref}.png"
  app.get("/q/:eventSlug/a/:filename", async (c) => {
    const { eventSlug, filename } = c.req.param();
    if (!filename.endsWith(".png")) {
      return c.body(null, 404);
    }
    const publicRef = filename.slice(0, -4);
    let resolved;
    try {
      resolved = await findAttendeeForEventRoute(eventSlug, publicRef, db);
    } catch (err) {
      console.error("findAttendeeForEventRoute error:", err);
      recordSystemLog({
        level: "error",
        source: "api",
        message: "ticket_agency_lookup_failed",
        fields: { route: "/q/:eventSlug/a/:filename" },
      });
      return c.body(null, 500);
    }
    if (resolved?.mode !== "agency") {
      return c.body(null, 404);
    }
    const agencyPayload = resolved.attendee.qr_payload ?? resolved.attendee.external_uuid;
    if (!agencyPayload) {
      return c.body(null, 404);
    }
    try {
      const png = await generateQrPng(buildQrPayload("agency", { agencyPayload }));
      c.header("Content-Type", "image/png");
      c.header("Cache-Control", "private, max-age=300");
      c.header("X-Robots-Tag", "noindex, nofollow");
      return c.body(new Uint8Array(png), 200);
    } catch {
      emitSystemLog("api", "error", "qr_png_generation_failed", {
        route: "/q/:eventSlug/a/:filename",
      });
      return c.body(null, 500);
    }
  });

  // Mode A hosted QR — filename param is "{token}.png"
  app.get("/q/:filename", async (c) => {
    const filename = c.req.param("filename");
    if (!filename.endsWith(".png")) {
      return c.body(null, 404);
    }
    const token = filename.slice(0, -4);
    const tokenHash = hashToken(token);
    let attendee;
    try {
      attendee = await db.attendee.findUnique({
        where: { token_hash: tokenHash },
        include: { event: true },
      });
    } catch (err) {
      console.error("attendee lookup error:", err);
      recordSystemLog({
        level: "error",
        source: "api",
        message: "ticket_qr_attendee_lookup_failed",
        fields: { route: "/q/:filename" },
      });
      return c.body(null, 500);
    }
    if (!attendee || isOtherEventOnGuestHost(c, attendee.event_id)) {
      return c.body(null, 404);
    }
    try {
      const png = await generateQrPng(
        buildQrPayload("internal", { token }),
      );
      c.header("Content-Type", "image/png");
      c.header("Cache-Control", "private, max-age=300");
      c.header("X-Robots-Tag", "noindex, nofollow");
      return c.body(new Uint8Array(png), 200);
    } catch {
      emitSystemLog("api", "error", "qr_png_generation_failed", {
        route: "/q/:filename",
      });
      return c.body(null, 500);
    }
  });

  app.post(
    "/api/checkin/scan",
    createCheckinPreAuth(checkinAuthDeps),
    createCheckinSessionCsrfGuard(),
    checkinScanRateLimit,
    parseScanBodyMiddleware,
    createCheckinEventScope(checkinAuthDeps, eventIdFromScanBody),
    (c) => handleCheckinScan(c, db),
  );

  app.post(
    "/api/checkin/lookup",
    createCheckinPreAuth(checkinAuthDeps),
    createCheckinSessionCsrfGuard(),
    checkinScanRateLimit,
    parseScanBodyMiddleware,
    createCheckinEventScope(checkinAuthDeps, eventIdFromCheckinBody),
    (c) => handleCheckinLookup(c, db),
  );

  app.get(
    "/api/checkin/attendees/:attendeeId",
    createCheckinPreAuth(checkinAuthDeps),
    checkinHistoryRateLimit,
    createCheckinEventScope(checkinAuthDeps, (c) => c.req.query("eventId") || undefined),
    (c) => handleGetAttendeeCard(c, db),
  );

  app.post(
    "/api/checkin/admit",
    createCheckinPreAuth(checkinAuthDeps),
    createCheckinSessionCsrfGuard(),
    checkinScanRateLimit,
    parseScanBodyMiddleware,
    createCheckinEventScope(checkinAuthDeps, eventIdFromCheckinBody),
    (c) => handleCheckinAdmit(c, db),
  );

  app.post(
    "/api/checkin/items/:itemKey",
    createCheckinPreAuth(checkinAuthDeps),
    createCheckinSessionCsrfGuard(),
    checkinScanRateLimit,
    parseScanBodyMiddleware,
    createCheckinEventScope(checkinAuthDeps, eventIdFromCheckinBody),
    (c) => handleCheckinItemAction(c, db),
  );

  app.post(
    "/api/checkin/notes",
    createCheckinPreAuth(checkinAuthDeps),
    createCheckinSessionCsrfGuard(),
    checkinScanRateLimit,
    parseScanBodyMiddleware,
    createCheckinEventScope(checkinAuthDeps, eventIdFromCheckinBody),
    (c) => handleCheckinNote(c, db),
  );

  app.post(
    "/api/checkin/undo",
    createCheckinPreAuth(checkinAuthDeps),
    createCheckinSessionCsrfGuard(),
    checkinScanRateLimit,
    parseScanBodyMiddleware,
    createCheckinEventScope(checkinAuthDeps, eventIdFromCheckinBody),
    (c) => handleCheckinUndo(c, db),
  );

  app.get(
    "/api/checkin/ops-config",
    createCheckinPreAuth(checkinAuthDeps),
    checkinHistoryRateLimit,
    createCheckinEventScope(checkinAuthDeps, eventIdFromHistoryQuery),
    (c) => handleCheckinOpsConfig(c, db),
  );

  app.get(
    "/api/checkin/stats",
    createCheckinPreAuth(checkinAuthDeps),
    checkinHistoryRateLimit,
    createCheckinEventScope(checkinAuthDeps, eventIdFromHistoryQuery),
    (c) => handleCheckinStats(c, db),
  );

  app.get(
    "/api/checkin/ticket-types",
    createCheckinPreAuth(checkinAuthDeps),
    checkinHistoryRateLimit,
    createCheckinEventScope(checkinAuthDeps, eventIdFromHistoryQuery),
    (c) => handleCheckinTicketTypes(c, db),
  );

  app.get(
    "/api/checkin/events/:eventId/stream",
    createCheckinPreAuth(checkinAuthDeps),
    checkinStreamRateLimit,
    createCheckinEventScope(checkinAuthDeps, (c) => c.req.param("eventId")),
    createCheckinStreamConcurrencyLimit(),
    (c) => handleEventStream(c, () => checkinStreamRevalidator(c, c.req.param("eventId") ?? "")),
  );

  app.get(
    "/api/checkin/history",
    createCheckinPreAuth(checkinAuthDeps),
    checkinHistoryRateLimit,
    createCheckinEventScope(checkinAuthDeps, eventIdFromHistoryQuery),
    (c) => handleCheckinHistory(c, db),
  );

  // Global HTML 404 for unknown browser URLs. API stays JSON; map/QR/uploads/assets stay empty.
  // Do not load branding theme here: unmatched paths are unauthenticated and not rate-limited.
  app.notFound(async (c) => {
    const path = c.req.path;
    if (path === "/api" || path.startsWith("/api/")) {
      return c.json({ error: "not_found" }, 404);
    }
    if (
      path === "/m" ||
      path.startsWith("/m/") ||
      path === "/q" ||
      path.startsWith("/q/") ||
      path === "/uploads" ||
      path.startsWith("/uploads/") ||
      path === "/assets" ||
      path.startsWith("/assets/") ||
      path === "/vendor" ||
      path.startsWith("/vendor/") ||
      path === "/favicon.ico" ||
      path.startsWith("/favicon.")
    ) {
      return c.body(null, 404);
    }
    return renderPublicHtmlError(c, 404, { loadTheme: false });
  });

  return app;
}
