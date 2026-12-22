import type { InlineImage } from "../src/types.js";

/** The signature of a PNG file and a few bytes more: what the mailer checks of a picture, not a picture that can be drawn. */
export const PNG_BYTES = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("test image bytes")]);

/** The QR code of a ticket as a mail carries it, and the HTML that shows it by its content id. */
export const TICKET_QR_IMAGE: InlineImage = { contentId: "ticket-qr", contentType: "image/png", content: PNG_BYTES };
export const TICKET_QR_HTML = '<img src="cid:ticket-qr">';
