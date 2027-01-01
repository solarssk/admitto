import { z } from "zod";
import { parseAddressList } from "./senderUtils.js";
import type { EmailProviderCapabilities, InlineImage, MailMessage } from "./types.js";

/** Disallow SMTP/header injection via control characters. */
export const NO_CONTROL_CHARS_RE = /[\r\n\0]/;

const emailSchema = z.string().email();

export function hasControlChars(value: string): boolean {
  return NO_CONTROL_CHARS_RE.test(value);
}

/** Reject control characters (CR/LF/NUL) in any of the header-bound fields. */
function validateNoControlChars(message: MailMessage): string | undefined {
  if (hasControlChars(message.subject)) {
    return "subject must not contain control characters (CR/LF/NUL)";
  }
  if (hasControlChars(message.to)) {
    return "to must not contain control characters (CR/LF/NUL)";
  }
  if (message.cc && hasControlChars(message.cc)) {
    return "cc must not contain control characters (CR/LF/NUL)";
  }
  if (message.replyTo && hasControlChars(message.replyTo)) {
    return "replyTo must not contain control characters (CR/LF/NUL)";
  }
  return undefined;
}

/** Validate that `to` resolves to exactly one well-formed email address. */
function validateToAddress(message: MailMessage): string | undefined {
  const toAddresses = parseAddressList(message.to);
  if (toAddresses.length === 0) {
    return "to must be a valid email address";
  }
  if (toAddresses.length !== 1) {
    return "to must resolve to exactly one recipient email address";
  }
  if (!emailSchema.safeParse(toAddresses[0]).success) {
    return "to must be a valid email address";
  }
  return undefined;
}

/** Validate optional `cc`: when present, every address must be well-formed. */
function validateCcAddresses(message: MailMessage): string | undefined {
  if (!message.cc) {
    return undefined;
  }
  const ccAddresses = parseAddressList(message.cc);
  if (ccAddresses.length === 0) {
    return "cc must contain at least one email address when set";
  }
  for (const address of ccAddresses) {
    if (!emailSchema.safeParse(address).success) {
      return `cc contains invalid email address: ${address}`;
    }
  }
  return undefined;
}

/** Validate optional `replyTo`: when present, must resolve to one well-formed address. */
function validateReplyToAddress(message: MailMessage): string | undefined {
  const replyTo = message.replyTo?.trim();
  if (!replyTo) {
    return undefined;
  }
  const replyAddresses = parseAddressList(replyTo);
  if (replyAddresses.length !== 1 || !emailSchema.safeParse(replyAddresses[0]).success) {
    return "replyTo must be a valid email address";
  }
  return undefined;
}

/** How many pictures a message may carry inside it, and how large each may be (a ticket QR code is about 1 to 2 KB). */
export const MAX_INLINE_IMAGES = 4;
export const MAX_INLINE_IMAGE_BYTES = 256 * 1024;
const INLINE_IMAGE_ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_SIGNATURE = Buffer.from([0xff, 0xd8, 0xff]);
const IMAGE_TYPE_LABEL: ReadonlyMap<string, string> = new Map([
  ["image/png", "PNG"],
  ["image/jpeg", "JPEG"],
  ["image/webp", "WebP"],
]);

/** Whether the bytes start the way a file of this type does: a PNG's eight bytes, a JPEG's three, a WebP's RIFF container with "WEBP" at its eighth byte. */
export function startsLikeInlineImage(type: InlineImage["contentType"], bytes: Buffer): boolean {
  switch (type) {
    case "image/png":
      return bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE);
    case "image/jpeg":
      return bytes.subarray(0, JPEG_SIGNATURE.length).equals(JPEG_SIGNATURE);
    case "image/webp":
      return bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP";
    default:
      return false;
  }
}

/** What is wrong with one picture, or undefined: its type, its size, and whether its bytes are what the type says. */
function inlineImageProblem(image: InlineImage): string | undefined {
  if (image.contentType !== "image/png" && image.contentType !== "image/jpeg" && image.contentType !== "image/webp") {
    return "inlineImages contentType must be image/png, image/jpeg or image/webp";
  }
  if (image.content.length === 0 || image.content.length > MAX_INLINE_IMAGE_BYTES) {
    return `inlineImages content must be between 1 and ${MAX_INLINE_IMAGE_BYTES} bytes`;
  }
  return startsLikeInlineImage(image.contentType, image.content) ? undefined : `inlineImages content must be a ${IMAGE_TYPE_LABEL.get(image.contentType)} image`;
}

/**
 * Validate the pictures that travel inside the message: the transport can carry them, and there are a few, each with a plain id, a PNG, JPEG or WebP
 * that is what it says it is, and small. A transport that cannot carry them refuses the message instead of sending it with a broken picture; the caller
 * decides from `capabilities.supportsInlineImages` and keeps the link of the picture for such a transport.
 */
function validateInlineImages(message: MailMessage, capabilities?: Pick<EmailProviderCapabilities, "supportsInlineImages">): string | undefined {
  const images = message.inlineImages;
  if (!images || images.length === 0) {
    return undefined;
  }
  if (capabilities && !capabilities.supportsInlineImages) {
    return "this transport cannot carry inline images";
  }
  if (images.length > MAX_INLINE_IMAGES) {
    return `inlineImages must not hold more than ${MAX_INLINE_IMAGES} images`;
  }
  const seen = new Set<string>();
  for (const image of images) {
    if (!INLINE_IMAGE_ID_RE.test(image.contentId)) {
      return "inlineImages contentId must be lower-case letters, digits and hyphens, up to 40 characters";
    }
    if (seen.has(image.contentId)) {
      return "inlineImages contentId must be unique";
    }
    seen.add(image.contentId);
    const problem = inlineImageProblem(image);
    if (problem) return problem;
  }
  return undefined;
}

/**
 * Validate outbound message fields before handing to a transport.
 * Returns a human-readable error or undefined when valid. `capabilities`: those of the transport the message goes to; without
 * them the message is checked for what it is and not for what the transport can carry.
 */
export function validateMailMessage(message: MailMessage, capabilities?: Pick<EmailProviderCapabilities, "supportsInlineImages">): string | undefined {
  return (
    validateNoControlChars(message) ??
    validateToAddress(message) ??
    validateCcAddresses(message) ??
    validateReplyToAddress(message) ??
    validateInlineImages(message, capabilities)
  );
}
