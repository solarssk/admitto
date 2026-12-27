import {
  resolveEmailShellHeaderLogo,
  validateBrandingUrl,
  type EmailShellHeaderLogo,
  type EmailShellLogoKind,
} from "@admitto/mail-templates";
import { MAX_INLINE_IMAGE_BYTES, startsLikeInlineImage, type EmailProviderCapabilities, type InlineImage } from "@admitto/mailer";
import { EMAIL_PICTURES_BASE64 } from "./email-pictures.generated.js";

/** The content ids the HTML of a system mail names its pictures by. */
export const SYSTEM_LOGO_CID = "system-logo";
export const SYSTEM_BADGE_CID = "system-badge";

export type SystemMailSeverity = "info" | "warn" | "error";

/**
 * How this process reads a branding upload, by its key under the upload root. The process gives it (`setMailUploadReader`), because `@admitto/storage`
 * cannot be imported here: it reaches this package through `@admitto/auth`. Without one, an uploaded logo stays a link.
 */
export type MailUploadReader = (key: string) => Promise<Buffer>;

let uploadReader: MailUploadReader | null = null;

export function setMailUploadReader(reader: MailUploadReader | null): void {
  uploadReader = reader;
}

export interface SystemMailPictures {
  /** The header logo as the shell takes it: a `cid:` address when the picture travels inside the mail, else its link. Null: no logo, the shell shows the word. */
  logo: EmailShellHeaderLogo | null;
  /** The address of the severity badge when it travels inside the mail. Left out when it does not: the caller keeps its link. */
  badgeUrl?: string;
  /** The pictures to send with the message (none for a transport that cannot carry them). */
  inlineImages: InlineImage[];
}

/** The type of a validated upload path: `validateBrandingUrl` lets through no other extension than png, jpg, jpeg and webp. */
function uploadContentType(path: string): InlineImage["contentType"] {
  const lower = path.toLowerCase();
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  return lower.endsWith(".webp") ? "image/webp" : "image/png";
}

/** The stored branding logo, as the link logic reads it: "" for none, and for one that is not a valid address. */
function storedBrandingLogo(value: string | null | undefined): string {
  const raw = value?.trim() ?? "";
  if (raw === "") return "";
  try {
    return validateBrandingUrl("logo_url", raw);
  } catch {
    return "";
  }
}

/**
 * How long a mail waits for the file of an uploaded logo. The logo is optional and the wait comes out of the time a security alert has to be
 * delivered (EMAIL_SEND_TIMEOUT_MS, 15 s), so it is short: a file on this server reads in milliseconds, and a read that stalls (a storage over the
 * network) must not hold the mail. The link goes instead.
 */
export const UPLOAD_READ_DEADLINE_MS = 1_000;

/** `work`, or a rejection once `ms` have passed. The timer is cleared when `work` settles first, and a later answer of `work` is already handled by the race. */
function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error("upload read timed out")), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** An uploaded logo as a picture for the message, or null when it cannot be read in time, is too large, or is not the picture its name says: a mail does not fail for its logo. */
async function readUploadedLogo(path: string): Promise<InlineImage | null> {
  const contentType = uploadContentType(path);
  if (!uploadReader) return null;
  try {
    const content = await withDeadline(uploadReader(path.slice("/uploads/".length)), UPLOAD_READ_DEADLINE_MS);
    const usable = content.length > 0 && content.length <= MAX_INLINE_IMAGE_BYTES && startsLikeInlineImage(contentType, content);
    return usable ? { contentId: SYSTEM_LOGO_CID, contentType, content } : null;
  } catch {
    return null;
  }
}

function bundledPicture(contentId: string, base64: string): InlineImage {
  return { contentId, contentType: "image/png", content: Buffer.from(base64, "base64") };
}

function bundledBadge(severity: SystemMailSeverity): InlineImage {
  switch (severity) {
    case "info":
      return bundledPicture(SYSTEM_BADGE_CID, EMAIL_PICTURES_BASE64["notification-badge-info"]);
    case "warn":
      return bundledPicture(SYSTEM_BADGE_CID, EMAIL_PICTURES_BASE64["notification-badge-warn"]);
    default:
      return bundledPicture(SYSTEM_BADGE_CID, EMAIL_PICTURES_BASE64["notification-badge-error"]);
  }
}

/** The picture of the header logo that can travel inside the mail: the Admitto logo when there is no branding logo, or the uploaded one. Null for a logo at somebody else's address, which keeps its link. */
async function headerLogoPicture(brandingLogoUrl: string | null | undefined): Promise<{ image: InlineImage; kind: EmailShellLogoKind } | null> {
  const branding = storedBrandingLogo(brandingLogoUrl);
  if (branding === "") return { image: bundledPicture(SYSTEM_LOGO_CID, EMAIL_PICTURES_BASE64["admitto-logo"]), kind: "admitto" };
  if (!branding.startsWith("/uploads/")) return null;
  const image = await readUploadedLogo(branding);
  return image && { image, kind: "branding" };
}

/**
 * The pictures of a system mail (the mail notifications, the transport test and the bounce probe), for the transport that will send it.
 *
 * The header logo and the severity badge are links to this server by default, which a mail client cannot open when the server is not on the
 * internet. A transport that can carry a picture inside a message (`supportsInlineImages`: SMTP and Graph) gets them inside it, named by their content
 * ids, as the ticket QR code does. The links stay for the others, for a logo at somebody else's address, and for an uploaded logo that cannot be read.
 */
export async function prepareSystemMailPictures(params: {
  brandingLogoUrl: string | null | undefined;
  /** Notification mails only: the severity of the badge. */
  severity?: SystemMailSeverity;
  /** Those of the transport that will send the message. Without them (a test double) the links stay. */
  capabilities: Pick<EmailProviderCapabilities, "supportsInlineImages"> | undefined;
  env?: NodeJS.ProcessEnv;
}): Promise<SystemMailPictures> {
  const link = resolveEmailShellHeaderLogo(params.brandingLogoUrl, params.env);
  if (params.capabilities?.supportsInlineImages !== true) return { logo: link, inlineImages: [] };

  const inlineImages: InlineImage[] = [];
  let logo = link;
  const picture = await headerLogoPicture(params.brandingLogoUrl);
  if (picture) {
    inlineImages.push(picture.image);
    logo = { url: `cid:${SYSTEM_LOGO_CID}`, kind: picture.kind };
  }
  let badgeUrl: string | undefined;
  if (params.severity) {
    inlineImages.push(bundledBadge(params.severity));
    badgeUrl = `cid:${SYSTEM_BADGE_CID}`;
  }
  return { logo, badgeUrl, inlineImages };
}
