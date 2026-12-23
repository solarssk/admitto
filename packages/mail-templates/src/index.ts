export { resolvePublicBaseUrl } from "./baseUrl.js";
export {
  escapeHtmlText,
  escapeHtmlAttribute,
  validateHttpUrl,
  validateBrandingUrl,
  resolveBrandingAssetUrlForRender,
  formatInvalidUrlMessage,
  InvalidHttpUrlError,
} from "./escape.js";
export type { UrlValidationContext } from "./escape.js";
export {
  ALLOWED_PLACEHOLDERS,
  URL_PLACEHOLDERS,
  REQUIRED_URL_PLACEHOLDERS,
  WALLET_PLACEHOLDERS,
  IMAGE_PLACEHOLDERS,
  extractPlaceholderNames,
  extractPlaceholderTokens,
  extractPlaceholderNamesFromHtml,
  findUnknownPlaceholders,
  findUnquotedAttributePlaceholders,
  findPlaceholdersInHtmlComments,
} from "./placeholders.js";
export {
  UnknownPlaceholdersError,
  MissingRequiredPlaceholderError,
  PlaceholderInHtmlCommentError,
  UnquotedAttributePlaceholderError,
  MjmlCompileError,
} from "./errors.js";
export type { MjmlRawError } from "./errors.js";
export { friendlyMjmlErrorMessage } from "./mjmlErrorMessages.js";
export { compileTemplate } from "./compile.js";
export {
  absolutizeEmailShellLogo,
  EMAIL_ASSET_VERSION,
  resolveBundledEmailAssetUrl,
  resolveEmailShellHeaderLogo,
  buildSystemEmailHtml,
  buildSystemEmailSubject,
  buildEmailStatusBadgeHtml,
  buildEmailStatusBadgeImageHtml,
  buildEmailBoxedSectionHtml,
  buildBulletproofButtonHtml,
} from "./emailShell.js";
export type { EmailShellLogoKind, EmailShellHeaderLogo, EmailShellParams } from "./emailShell.js";
export {
  renderTemplate,
  renderTemplateTrusted,
  renderTemplateTrustedForStorage,
  materializeStoredDeliveryMessage,
  TICKET_QR_CID,
  TICKET_QR_CID_URL,
  stripEmptyUrlAttributes,
  absolutizeBundledTicketAssetUrls,
  STORAGE_DEFERRED_LINK_PLACEHOLDERS,
  holdsDeferredLinkPlaceholder,
} from "./render.js";
export {
  validateTemplate,
  assertValidTemplate,
  assertRenderableCompiledHtml,
  findMissingRequiredPlaceholders,
} from "./validate.js";
export { NEW_TEMPLATE_SUBJECT, NEW_TEMPLATE_BODY_MJML } from "./newTemplate.js";
export {
  DEFAULT_SUBJECT_TEMPLATE,
  DEFAULT_BODY_MJML,
  getBuiltinTemplate,
  getBuiltinTemplateSource,
  defaultTemplateLabel,
  UnknownBuiltinTemplateError,
} from "./defaultTemplate.js";
export type { BuiltinTemplateSource } from "./defaultTemplate.js";
export {
  SYSTEM_TEMPLATE_NAMES,
  REVOKED_NOTICE_TEMPLATE_NAME,
  SYSTEM_TEMPLATE_FORBIDDEN_PLACEHOLDERS,
  isSystemTemplateName,
  isReservedTemplateName,
  systemTemplateLabel,
  disallowedPlaceholdersForTemplate,
  requiredPlaceholdersForTemplate,
} from "./systemTemplates.js";
export type { SystemTemplateName } from "./systemTemplates.js";
export { resolveEventContactVars } from "./contactVars.js";
export type { ContactTemplateVars } from "./contactVars.js";
export {
  DEFAULT_TEMPLATE_NAME,
  resolveTemplate,
  resolveTemplateForEvent,
  resolveTemplateById,
  createMailTemplate,
  setMailTemplate,
  updateMailTemplateMetadata,
  TemplateNotFoundError,
} from "./mailTemplate.js";
export type { CreatedMailTemplateRow, MailTemplateMetadataRow } from "./mailTemplate.js";
export {
  resolveBranding,
  resolveBrandingFromEvent,
  setBranding,
  resolveEventImageAssetVars,
  enforceLogoPersistenceForDisplayChange,
} from "./branding.js";
export { parseLogoCrop, logoCropFromDb } from "./logo-crop.js";
export type { LogoCropMeta, LogoPersistenceDto } from "./logo-crop.js";
export type { EventSettingsDto, EventType } from "./event-settings-dto.js";
export {
  previewTemplate,
  DEFAULT_SAMPLE_VARS,
  buildBaseTemplateVars,
  sanitizeSampleLinksForTestSend,
} from "./preview.js";
export type { PreviewTemplateOptions } from "./preview.js";
export { buildEventLocationTemplateVars } from "./locationVars.js";
export type { EventLocationForTemplateVars } from "./locationVars.js";
export { formatEventDate, resolvePreviewEventTimeZone } from "./formatEventDate.js";
export type {
  TemplateScope,
  TemplateScopeType,
  TemplateSource,
  ResolvedTemplate,
  TemplateVars,
  RenderedTemplate,
  BrandingUrls,
  SetMailTemplateInput,
  UpdateMailTemplateMetadataInput,
} from "./types.js";
export type { SetBrandingInput, BrandingUpdateData, EventImageAssetPlaceholders } from "./branding.js";
export type { RenderTemplateInput, RenderOptions } from "./render.js";
export type { TemplateSourceInput } from "./validate.js";
