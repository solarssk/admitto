import { describe, expect, it } from "vitest";
import { MAX_INLINE_IMAGES, MAX_INLINE_IMAGE_BYTES, validateMailMessage } from "../src/validation.js";
import { PNG_BYTES, TICKET_QR_IMAGE } from "./inlineImageFixture.js";

describe("validateMailMessage", () => {
  const valid = { to: "jan@example.com", subject: "Hi", html: "<p>x</p>" };

  it("accepts a minimal valid message", () => {
    expect(validateMailMessage(valid)).toBeUndefined();
  });

  it("rejects multiple to recipients", () => {
    expect(validateMailMessage({ ...valid, to: "a@example.com, b@example.com" })).toMatch(/exactly one/);
  });

  it("rejects invalid to address", () => {
    expect(validateMailMessage({ ...valid, to: "not-an-email" })).toMatch(/valid email/);
  });

  it("rejects a malformed single to address that the RFC parser still recognizes", () => {
    expect(validateMailMessage({ ...valid, to: "not-an-email@example" })).toMatch(/valid email/);
  });

  it("rejects CRLF in subject", () => {
    expect(validateMailMessage({ ...valid, subject: "Hi\r\nBcc: evil@example.com" })).toMatch(/subject/);
  });

  it.each([
    ["to", { ...valid, to: "jan@example.com\nBcc: evil@example.com" }],
    ["cc", { ...valid, cc: "audit@example.com\r\nBcc: evil@example.com" }],
    ["replyTo", { ...valid, replyTo: "reply@example.com\0Bcc: evil@example.com" }],
  ])("rejects control characters in %s", (_field, message) => {
    expect(validateMailMessage(message)).toMatch(/must not contain control characters/);
  });

  it("accepts RFC5322 cc and validates each address", () => {
    expect(
      validateMailMessage({
        ...valid,
        cc: '"Audit, Team" <audit@example.com>, ops@example.com',
      }),
    ).toBeUndefined();
  });

  it("rejects empty and invalid cc lists", () => {
    expect(validateMailMessage({ ...valid, cc: " , " })).toMatch(/at least one email/);
    expect(validateMailMessage({ ...valid, cc: "audit@example.com, not-an-email@example" })).toMatch(
      /invalid email address: not-an-email@example/,
    );
  });

  it("validates replyTo as one optional email address", () => {
    expect(validateMailMessage({ ...valid, replyTo: "replies@example.com" })).toBeUndefined();
    expect(validateMailMessage({ ...valid, replyTo: "a@example.com, b@example.com" })).toMatch(
      /replyTo must be a valid email address/,
    );
    expect(validateMailMessage({ ...valid, replyTo: "not-an-email" })).toMatch(
      /replyTo must be a valid email address/,
    );
  });

  describe("inline images", () => {
    const image = TICKET_QR_IMAGE;

    it("accepts a few small PNG images with plain ids, and a message with none", () => {
      expect(validateMailMessage({ ...valid, inlineImages: [image] })).toBeUndefined();
      expect(validateMailMessage({ ...valid, inlineImages: [] })).toBeUndefined();
      expect(validateMailMessage({ ...valid, inlineImages: [image, { ...image, contentId: "logo-2" }] })).toBeUndefined();
    });

    it.each(["Ticket-QR", "ticket_qr", "-qr", "qr code", "qr@x", "", "a".repeat(41), "qr\r\nBcc: x"])("rejects the id %j", (contentId) => {
      expect(validateMailMessage({ ...valid, inlineImages: [{ ...image, contentId }] })).toMatch(/contentId must be lower-case/);
    });

    it("rejects a repeated id, too many images, another type, an empty or a large image, and bytes that are not a PNG", () => {
      expect(validateMailMessage({ ...valid, inlineImages: [image, image] })).toMatch(/unique/);
      const many = Array.from({ length: MAX_INLINE_IMAGES + 1 }, (_, index) => ({ ...image, contentId: `qr-${index}` }));
      expect(validateMailMessage({ ...valid, inlineImages: many })).toMatch(/not hold more than/);
      expect(validateMailMessage({ ...valid, inlineImages: [{ ...image, contentType: "image/jpeg" as "image/png" }] })).toMatch(/image\/png/);
      expect(validateMailMessage({ ...valid, inlineImages: [{ ...image, content: Buffer.alloc(0) }] })).toMatch(/between 1 and/);
      expect(validateMailMessage({ ...valid, inlineImages: [{ ...image, content: Buffer.concat([PNG_BYTES, Buffer.alloc(MAX_INLINE_IMAGE_BYTES)]) }] })).toMatch(/between 1 and/);
      expect(validateMailMessage({ ...valid, inlineImages: [{ ...image, content: Buffer.from("<svg onload=alert(1)>") }] })).toMatch(/must be a PNG/);
    });

    it("refuses pictures for a transport that cannot carry them, and only then", () => {
      const message = { ...valid, inlineImages: [image] };
      expect(validateMailMessage(message, { supportsInlineImages: false })).toBe("this transport cannot carry inline images");
      expect(validateMailMessage(message, { supportsInlineImages: true })).toBeUndefined();
      expect(validateMailMessage(valid, { supportsInlineImages: false })).toBeUndefined();
      expect(validateMailMessage({ ...valid, inlineImages: [] }, { supportsInlineImages: false })).toBeUndefined();
    });
  });
});
