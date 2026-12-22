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
 *
 * The QR code of a ticket mail is a link to our server by default. A transport that can carry a picture inside a message (`supportsInlineImages`: SMTP
 * and Graph) gets the code drawn here instead and named in the HTML by its content id, so it shows when the server is down and when the reader's mail client
 * blocks remote pictures. The link stays for the other transports, for a template that does not show the code as an image, and when the picture cannot
 * be drawn: a guest never gets a mail with a broken code for that reason.
 */
export async function materializeForTransport(
  frozen: { subject: string; html: string },
  links: AttendeeMailLinks,
  capabilities: Pick<EmailProviderCapabilities, "supportsInlineImages"> | undefined,
): Promise<TransportMessage | null> {
  if (capabilities?.supportsInlineImages !== true) return tryMaterializeStoredMessage(frozen, links);
  const inline = tryMaterializeStoredMessage(frozen, links, { inlineQr: true });
  if (!inline || !inline.html.includes(TICKET_QR_CID_URL)) return inline;
  try {
    const content = await generateQrPng(links.qr_payload);
    return { ...inline, inlineImages: [{ contentId: TICKET_QR_CID, contentType: "image/png", content }] };
  } catch {
    return tryMaterializeStoredMessage(frozen, links);
  }
}
