export { sendTicketEmails } from "./send.js";
export type { SendTicketEmailsOptions, MailDeliveryDeps } from "./send.js";
export { drainPendingDeliveries, DEFAULT_MAIL_DRAIN_LIMIT } from "./drain.js";
export type {
  DrainPendingDeliveriesOptions,
  DrainPendingDeliveriesResult,
} from "./drain.js";
export { queueRevokedPassNotices, renderRevokedPassNotice } from "./revoked-notice.js";
export type {
  QueueRevokedPassNoticesOptions,
  QueueRevokedPassNoticesResult,
  RevokedNoticeSkip,
} from "./revoked-notice.js";
export { drainRegistrationMails, DEFAULT_REGISTRATION_MAIL_DRAIN_LIMIT } from "./registration-mail-drain.js";
export type {
  DrainRegistrationMailsOptions,
  DrainRegistrationMailsResult,
} from "./registration-mail-drain.js";
export { sweepExpiredRegistrations, REGISTRATION_EXPIRY_BATCH_SIZE } from "./registration-mail-sweep.js";
export { sweepRegistrationSsoStates, SSO_STATE_SWEEP_BATCH_SIZE } from "./registration-sso-sweep.js";
export {
  checkEventDomain,
  probeEventDomain,
  readDomainCheckState,
  recordDomainCheck,
  refreshEventDomains,
  DOMAIN_CHECK_MAX_BODY_BYTES,
  DOMAIN_CHECK_REFRESH_MS,
  DOMAIN_CHECK_SWEEP_BATCH,
  DOMAIN_CHECK_TIMEOUT_MS,
} from "./event-domain-check.js";
export type { DomainCheckDeps, DomainCheckState, RecordedCheck, RefreshEventDomainsResult } from "./event-domain-check.js";
export type { SweepRegistrationSsoStatesResult } from "./registration-sso-sweep.js";
export type { SweepExpiredRegistrationsResult } from "./registration-mail-sweep.js";
export { cancelBulkSendBatch } from "./cancel.js";
export type { CancelBulkSendBatchResult } from "./cancel.js";
export {
  MAX_MAIL_DRAIN_ATTEMPTS,
  MAIL_DRAIN_BACKOFF_BASE_MS,
  MAIL_DRAIN_BACKOFF_CAP_MS,
  mailDrainRetryBackoffMs,
  isMailDrainRetryDue,
} from "./drain-retry.js";
export {
  prepareSystemMailPictures,
  setMailUploadReader,
  SYSTEM_BADGE_CID,
  SYSTEM_LOGO_CID,
} from "./system-mail-pictures.js";
export type { MailUploadReader, SystemMailPictures, SystemMailSeverity } from "./system-mail-pictures.js";
export { sendTestEmail } from "./testSend.js";
export type { SendTestEmailParams, SendTestEmailOptions } from "./testSend.js";
export {
  sendTransportTestEmail,
  sendEventTransportTestEmail,
  buildTransportTestMessage,
  buildEventTransportTestMessage,
  absolutizeTransportTestLogo,
  resolveTransportTestHeaderLogo,
  transportTestFieldsFromConfig,
} from "./transportTest.js";
export type {
  SendTransportTestEmailParams,
  SendEventTransportTestEmailParams,
  TransportTestMessageContext,
  TransportTestLogoKind,
} from "./transportTest.js";
export {
  runEventBounceProbe,
  BounceProbeSetupError,
  BOUNCE_PROBE_TIMEOUT_MS,
  BOUNCE_PROBE_POLL_MS,
} from "./bounceProbe.js";
export type { BounceProbeResult, BounceProbeStatus, RunEventBounceProbeParams } from "./bounceProbe.js";
export {
  getMailConfigDescription,
  serializeConfigDescriptionForCli,
} from "./configDescribe.js";
export type { CliConfigDescriptor, SecretPresenceField } from "./configDescribe.js";
export { listDeliveries, countDeliveries, getDeliveryWithTimeline, getRenderedDelivery } from "./listDeliveries.js";
export type {
  DeliveryLogEntry,
  ListDeliveriesParams,
  ListDeliveriesResult,
  DeliveryDetailEntry,
  DeliveryTimelineResult,
} from "./listDeliveries.js";
export { toDeliveryDto, toDeliveryDetailDto } from "./toDeliveryDto.js";
export type { DeliveryDto, DeliveryDetailDto } from "./toDeliveryDto.js";
export { resendTicketEmail } from "./resend.js";
export type { ResendTicketEmailOptions } from "./resend.js";
export { retryDelivery } from "./retry.js";
export { tryMaterializeStoredMessage } from "./snapshot-unusable.js";
export { recordTicketViewed } from "./viewed.js";
export { buildAttendeeMailLinks, buildConfirmUrl, resolveAttendeeMailLinks, resolveLinksForStoredMessage } from "./links.js";
export type { AttendeeMailLinks, AttendeeLinkInput, EventLinkInput } from "./links.js";
export { mapSendResultToDelivery } from "./mapSendResult.js";
export type { DeliveryStatusUpdate } from "./mapSendResult.js";
export {
  sanitizeDeliveryError,
  clientSafeDeliveryError,
  transportTestErrorForAdmin,
  imapTestErrorForAdmin,
  GENERIC_SEND_FAILED_MESSAGE,
} from "./sanitizeError.js";
export { claimInitialDelivery, createResendDelivery } from "./claim.js";
export type { ClaimResult, FrozenMessage } from "./claim.js";
export { resolveBaseUrl } from "./baseUrl.js";
export type { SendTicketEmailsResult } from "./types.js";
export {
  nullifyDeliverySnapshots,
  resolveDeliverySnapshotRetentionDays,
} from "./retention.js";
export type {
  NullifyDeliverySnapshotOptions,
  NullifyDeliverySnapshotResult,
} from "./retention.js";
export {
  ingestBounces,
  testBounceImapConnection,
  parseBounceLines,
  parseRfc3464DsnBlocks,
  findDeliveryForBounce,
  applyBounceResult,
  parseFolders,
  DEFAULT_BOUNCE_FOLDERS,
  LOOKBACK_DAYS,
  resolveImapConnectConfig,
  ImapInboundProvider,
  persistBounceIngestLastRun,
  serializeBounceIngestLastRun,
  evaluateBounceIngestHealth,
  isBounceIngestDue,
  bounceIngestStaleMsForPoll,
  bounceIngestStaleMsFromIntervalSeconds,
  bounceIngestStaleMsForEvent,
  parseBounceIngestTickSeconds,
  assertValidBounceIngestTickSecondsEnv,
  workerHeartbeatStaleMs,
  listBounceIngestRecentRuns,
  pruneBounceIngestRunHistory,
  BOUNCE_INGEST_RUN_HISTORY_LIMIT,
  reportBounceIngestSystemLog,
  bounceIngestSystemLogEnv,
  BOUNCE_INGEST_STALE_MS,
} from "./bounceIngest/index.js";
export type {
  InboundMessage,
  InboundMailProvider,
  ParsedBounceLine,
  IngestSummary,
  ImapConnectConfig,
  IngestBouncesOptions,
  BounceIngestLastRunDto,
  BounceIngestLastRunSummary,
  BounceIngestHealthInput,
  BounceIngestHealthResult,
  ReportBounceIngestSystemLogOptions,
} from "./bounceIngest/index.js";
