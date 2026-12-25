import { generateQrPng } from "@admitto/tickets";
import { describe, expect, it, vi } from "vitest";
import { materializeForTransport, withInlineQr } from "../src/inline-qr.js";

// The real drawing is the tickets package's; a test replaces it only to make it fail.
vi.mock("@admitto/tickets", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@admitto/tickets")>();
  return { ...actual, generateQrPng: vi.fn(actual.generateQrPng) };
});

const LINKS = {
  ticket_url: "https://tickets.example.com/t/tok-123",
  qr_image_url: "https://tickets.example.com/q/tok-123.png",
  qr_payload: "tok-123",
  apple_wallet_url: "",
  google_wallet_url: "",
};
const FROZEN = { subject: "Your ticket", html: '<a href="{{ticket_url}}">Open</a><img src="{{qr_image_url}}" alt="QR">' };
const CAN = { supportsInlineImages: true };
const CANNOT = { supportsInlineImages: false };
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** The message keeps the link of the picture, as it is for a transport that cannot carry one, and carries no picture. */
function expectLinkKept(message: Awaited<ReturnType<typeof materializeForTransport>>): void {
  expect(message?.html).toContain('<img src="https://tickets.example.com/q/tok-123.png" alt="QR">');
  expect(message?.inlineImages).toBeUndefined();
}

describe("materializeForTransport", () => {
  it("sends the QR code inside the message to a transport that can carry it: the content id in the HTML, the picture of the same payload beside it", async () => {
    const message = await materializeForTransport(FROZEN, LINKS, CAN);
    expect(message?.html).toContain('<img src="cid:ticket-qr" alt="QR">');
    expect(message?.html).not.toContain("/q/tok-123.png");
    expect(message?.html).toContain('href="https://tickets.example.com/t/tok-123"');
    expect(message?.inlineImages).toHaveLength(1);
    const [image] = message!.inlineImages!;
    expect(image).toMatchObject({ contentId: "ticket-qr", contentType: "image/png" });
    expect(image!.content.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);
    // The picture is the one the /q/ route draws for that payload.
    const actual = await vi.importActual<typeof import("@admitto/tickets")>("@admitto/tickets");
    expect(image!.content.equals(await actual.generateQrPng("tok-123"))).toBe(true);
  });

  it("keeps the link for a transport that cannot carry it, and when nobody says what the transport can do", async () => {
    for (const capabilities of [CANNOT, undefined]) {
      expectLinkKept(await materializeForTransport(FROZEN, LINKS, capabilities));
    }
  });

  it("attaches nothing when the template does not show the code as an image, and keeps a link to the picture as it is", async () => {
    const noImage = await materializeForTransport({ subject: "S", html: '<a href="{{ticket_url}}">Open</a>' }, LINKS, CAN);
    expect(noImage?.inlineImages).toBeUndefined();
    const onlyLink = await materializeForTransport({ subject: "S", html: '<a href="{{qr_image_url}}">The code</a>' }, LINKS, CAN);
    expect(onlyLink?.html).toContain('href="https://tickets.example.com/q/tok-123.png"');
    expect(onlyLink?.inlineImages).toBeUndefined();
  });

  it("is null for a stored text the renderer refuses, whatever the transport", async () => {
    const refused = { subject: "S", html: "<a href={{ticket_url}}>Open</a>" };
    expect(await materializeForTransport(refused, LINKS, CAN)).toBeNull();
    expect(await materializeForTransport(refused, LINKS, CANNOT)).toBeNull();
  });

  it("puts the picture of an agency attendee inside the mail too: the same rule for every attendee, drawn from the agency's own payload", async () => {
    const agency = { ...LINKS, qr_payload: "AGENCY-QR-001", qr_image_url: "https://tickets.example.com/q/summer/a/ref-1.png" };
    const message = await materializeForTransport(FROZEN, agency, CAN);
    expect(message?.html).toContain('<img src="cid:ticket-qr" alt="QR">');
    expect(message?.inlineImages).toHaveLength(1);
    const actual = await vi.importActual<typeof import("@admitto/tickets")>("@admitto/tickets");
    expect(message!.inlineImages![0]!.content.equals(await actual.generateQrPng("AGENCY-QR-001"))).toBe(true);
  });

  it("hands back the very message it was given when the transport cannot carry the picture, or does not say", async () => {
    const plain = { subject: "Your ticket", html: '<img src="https://tickets.example.com/q/tok-123.png" alt="QR">' };
    expect(await withInlineQr(plain, FROZEN, LINKS, CANNOT)).toBe(plain);
    expect(await withInlineQr(plain, FROZEN, LINKS, undefined)).toBe(plain);
  });

  it("falls back to the link when the picture cannot be drawn: no mail goes out with a broken code for that reason", async () => {
    vi.mocked(generateQrPng).mockRejectedValueOnce(new Error("no canvas"));
    expectLinkKept(await materializeForTransport(FROZEN, LINKS, CAN));
  });
});
