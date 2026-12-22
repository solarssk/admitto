import { TICKET_QR_CID, TICKET_QR_CID_URL } from "@admitto/mail-templates";
import type { EmailProviderCapabilities, InlineImage } from "@admitto/mailer";
import { generateQrPng } from "@admitto/tickets";
import type { AttendeeMailLinks } from "./links.js";
import { tryMaterializeStoredMessage } from "./snapshot-unusable.js";

/** A ticket message ready for a transport: the subject and HTML, and the pictures that travel inside it (none for a transport that cannot carry them). */
export interface TransportMessage {
  subject: string;
  html: string;
  inlineImages?: InlineImage[];
}

/**
 * The stored message with its links filled in, for the transport that will send it, or `null` when the renderer refuses the stored text.
 * The stored text is checked as it always was (the links of the message, as an address); `withInlineQr` then puts the QR code inside it
 * where the transport can carry it.
 */
export async function materializeForTransport(
  frozen: { subject: string; html: string },
  links: AttendeeMailLinks,
  capabilities: Pick<EmailProviderCapabilities, "supportsInlineImages"> | undefined,
): Promise<TransportMessage | null> {
  const plain = tryMaterializeStoredMessage(frozen, links);
  return plain && (await withInlineQr(plain, frozen, links, capabilities));
}

/**
 * `plain`, the stored message with its links filled in, as a message for the transport that will send it.
 *
 * The QR code of a ticket mail is a link to our server by default. A transport that can carry a picture inside a message (`supportsInlineImages`: SMTP
 * and Graph) gets the code drawn here instead and named in the HTML by its content id, so it shows when the server is down and when the reader's mail client
 * blocks remote pictures. `plain` is what it falls back to, and what the other transports get as it is: for a template that does not show the code as an
 * image, when the picture cannot be drawn, and for an agency attendee (`qr_payload` is null: the agency's identifier does not go inside a mail, see
 * `AttendeeMailLinks`). A guest never gets a mail with a broken code for that reason, and this cannot refuse a message that `plain` is.
 */
export async function withInlineQr(
  plain: TransportMessage,
  frozen: { subject: string; html: string },
  links: AttendeeMailLinks,
  capabilities: Pick<EmailProviderCapabilities, "supportsInlineImages"> | undefined,
): Promise<TransportMessage> {
  const payload = links.qr_payload;
  if (capabilities?.supportsInlineImages !== true || payload === null) return plain;
  const inline = tryMaterializeStoredMessage(frozen, links, { inlineQr: true });
  if (!inline?.html.includes(TICKET_QR_CID_URL)) return plain;
  try {
    const content = await generateQrPng(payload);
    return { ...inline, inlineImages: [{ contentId: TICKET_QR_CID, contentType: "image/png", content }] };
  } catch {
    return plain;
  }
}
