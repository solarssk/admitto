import { MAX_INLINE_IMAGE_BYTES, validateMailMessage } from "@admitto/mailer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EMAIL_PICTURES_BASE64 } from "../src/email-pictures.generated.js";
import {
  prepareSystemMailPictures,
  setMailUploadReader,
  SYSTEM_BADGE_CID,
  SYSTEM_LOGO_CID,
  UPLOAD_READ_DEADLINE_MS,
} from "../src/system-mail-pictures.js";

const ENV = { NODE_ENV: "test", BASE_URL: "https://tickets.example.com" };
const INLINE = { supportsInlineImages: true };
const LINKS_ONLY = { supportsInlineImages: false };
const UPLOAD = "/uploads/default/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("logo")]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("logo")]);
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.from([4, 0, 0, 0]), Buffer.from("WEBPVP8 ")]);

afterEach(() => {
  setMailUploadReader(null);
});

/** The mailer accepts these pictures with a transport that carries them: what it checks before it sends. */
function mailerAccepts(inlineImages: readonly { contentId: string }[]): string | undefined {
  return validateMailMessage(
    { to: "a@example.com", subject: "s", html: "<p>x</p>", inlineImages: inlineImages as never },
    INLINE,
  );
}

describe("prepareSystemMailPictures", () => {
  describe("for a transport that cannot carry pictures", () => {
    it("keeps the links, as they always were, and attaches nothing", async () => {
      const pictures = await prepareSystemMailPictures({ brandingLogoUrl: null, severity: "warn", capabilities: LINKS_ONLY, env: ENV });
      expect(pictures.logo?.url).toMatch(/^https:\/\/tickets\.example\.com\/assets\/admitto-logo\.png\?v=/);
      expect(pictures.logo?.kind).toBe("admitto");
      expect(pictures.badgeUrl).toBeUndefined();
      expect(pictures.inlineImages).toEqual([]);
    });

    it("keeps the link of an uploaded logo and never reads the file", async () => {
      const reader = vi.fn(async () => PNG);
      setMailUploadReader(reader);
      const pictures = await prepareSystemMailPictures({ brandingLogoUrl: `${UPLOAD}.png`, capabilities: LINKS_ONLY, env: ENV });
      expect(pictures.logo).toEqual({ url: `https://tickets.example.com${UPLOAD}.png`, kind: "branding" });
      expect(reader).not.toHaveBeenCalled();
    });

    it("keeps the links where the transport says nothing about pictures (a test double)", async () => {
      const pictures = await prepareSystemMailPictures({ brandingLogoUrl: null, severity: "info", capabilities: undefined, env: ENV });
      expect(pictures.logo?.url).toMatch(/^https:/);
      expect(pictures.inlineImages).toEqual([]);
    });
  });

  describe("for a transport that carries pictures", () => {
    it("puts the Admitto logo and the badge inside the mail when the org has no logo, and the mailer takes them", async () => {
      const pictures = await prepareSystemMailPictures({ brandingLogoUrl: null, severity: "error", capabilities: INLINE, env: ENV });
      expect(pictures.logo).toEqual({ url: `cid:${SYSTEM_LOGO_CID}`, kind: "admitto" });
      expect(pictures.badgeUrl).toBe(`cid:${SYSTEM_BADGE_CID}`);
      expect(pictures.inlineImages.map((image) => image.contentId)).toEqual([SYSTEM_LOGO_CID, SYSTEM_BADGE_CID]);
      expect(pictures.inlineImages[0]!.content.equals(Buffer.from(EMAIL_PICTURES_BASE64["admitto-logo"], "base64"))).toBe(true);
      expect(pictures.inlineImages[1]!.content.equals(Buffer.from(EMAIL_PICTURES_BASE64["notification-badge-error"], "base64"))).toBe(true);
      expect(mailerAccepts(pictures.inlineImages)).toBeUndefined();
    });

    it.each(["info", "warn", "error"] as const)("sends the %s badge, and only that one", async (severity) => {
      const pictures = await prepareSystemMailPictures({ brandingLogoUrl: null, severity, capabilities: INLINE, env: ENV });
      const badge = pictures.inlineImages.find((image) => image.contentId === SYSTEM_BADGE_CID)!;
      expect(badge.content.equals(Buffer.from(EMAIL_PICTURES_BASE64[`notification-badge-${severity}`], "base64"))).toBe(true);
      expect(pictures.inlineImages).toHaveLength(2);
    });

    it("sends no badge for a mail that has none", async () => {
      const pictures = await prepareSystemMailPictures({ brandingLogoUrl: "", capabilities: INLINE, env: ENV });
      expect(pictures.badgeUrl).toBeUndefined();
      expect(pictures.inlineImages.map((image) => image.contentId)).toEqual([SYSTEM_LOGO_CID]);
    });

    it("needs no BASE_URL for a picture that travels inside the mail", async () => {
      const pictures = await prepareSystemMailPictures({ brandingLogoUrl: null, severity: "info", capabilities: INLINE, env: {} });
      expect(pictures.logo?.url).toBe(`cid:${SYSTEM_LOGO_CID}`);
    });

    it("treats a stored logo that is no valid address as no logo, like the link logic does", async () => {
      const pictures = await prepareSystemMailPictures({ brandingLogoUrl: "javascript:alert(1)", capabilities: INLINE, env: ENV });
      expect(pictures.logo).toEqual({ url: `cid:${SYSTEM_LOGO_CID}`, kind: "admitto" });
    });

    it.each([
      ["png", PNG, "image/png"],
      ["jpg", JPEG, "image/jpeg"],
      ["jpeg", JPEG, "image/jpeg"],
      ["webp", WEBP, "image/webp"],
    ] as const)("puts an uploaded .%s logo inside the mail, read by its key", async (extension, bytes, contentType) => {
      const reader = vi.fn(async () => bytes);
      setMailUploadReader(reader);
      const pictures = await prepareSystemMailPictures({ brandingLogoUrl: `${UPLOAD}.${extension}`, capabilities: INLINE, env: ENV });
      expect(reader).toHaveBeenCalledWith(`default/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.${extension}`);
      expect(pictures.logo).toEqual({ url: `cid:${SYSTEM_LOGO_CID}`, kind: "branding" });
      expect(pictures.inlineImages).toEqual([{ contentId: SYSTEM_LOGO_CID, contentType, content: bytes }]);
      expect(mailerAccepts(pictures.inlineImages)).toBeUndefined();
    });

    it("keeps the link of an uploaded logo when no reader is set, the file cannot be read, or the bytes are not the picture", async () => {
      const link = { url: `https://tickets.example.com${UPLOAD}.png`, kind: "branding" };
      expect((await prepareSystemMailPictures({ brandingLogoUrl: `${UPLOAD}.png`, capabilities: INLINE, env: ENV })).logo).toEqual(link);

      setMailUploadReader(async () => {
        throw new Error("ENOENT");
      });
      expect((await prepareSystemMailPictures({ brandingLogoUrl: `${UPLOAD}.png`, capabilities: INLINE, env: ENV })).logo).toEqual(link);

      setMailUploadReader(async () => Buffer.from("<svg onload=alert(1)>"));
      const notAPicture = await prepareSystemMailPictures({ brandingLogoUrl: `${UPLOAD}.png`, capabilities: INLINE, env: ENV });
      expect(notAPicture.logo).toEqual(link);
      expect(notAPicture.inlineImages).toEqual([]);

      setMailUploadReader(async () => JPEG);
      expect((await prepareSystemMailPictures({ brandingLogoUrl: `${UPLOAD}.png`, capabilities: INLINE, env: ENV })).logo).toEqual(link);

      setMailUploadReader(async () => Buffer.alloc(0));
      expect((await prepareSystemMailPictures({ brandingLogoUrl: `${UPLOAD}.png`, capabilities: INLINE, env: ENV })).logo).toEqual(link);
    });

    it("keeps the link of a logo that is too large to send inside a mail, but still sends the badge inside", async () => {
      setMailUploadReader(async () => Buffer.concat([PNG, Buffer.alloc(MAX_INLINE_IMAGE_BYTES)]));
      const pictures = await prepareSystemMailPictures({ brandingLogoUrl: `${UPLOAD}.png`, severity: "warn", capabilities: INLINE, env: ENV });
      expect(pictures.logo?.url).toBe(`https://tickets.example.com${UPLOAD}.png`);
      expect(pictures.inlineImages.map((image) => image.contentId)).toEqual([SYSTEM_BADGE_CID]);
    });

    it("keeps the link, and sends the badge, when the file of an uploaded logo does not come in time", async () => {
      vi.useFakeTimers();
      try {
        let failLate: (error: Error) => void = () => undefined;
        setMailUploadReader(
          () =>
            new Promise<Buffer>((_resolve, reject) => {
              failLate = reject;
            }),
        );
        const waiting = prepareSystemMailPictures({ brandingLogoUrl: `${UPLOAD}.png`, severity: "warn", capabilities: INLINE, env: ENV });
        await vi.advanceTimersByTimeAsync(UPLOAD_READ_DEADLINE_MS - 1);
        expect(vi.getTimerCount()).toBe(1);
        await vi.advanceTimersByTimeAsync(1);
        const pictures = await waiting;
        expect(pictures.logo).toEqual({ url: `https://tickets.example.com${UPLOAD}.png`, kind: "branding" });
        expect(pictures.inlineImages.map((image) => image.contentId)).toEqual([SYSTEM_BADGE_CID]);
        // The read that answers after the mail left: nothing is thrown at nobody (the run fails on an unhandled rejection).
        failLate(new Error("too late"));
        await vi.advanceTimersByTimeAsync(1);
      } finally {
        vi.useRealTimers();
      }
    });

    it("clears its timer when the file of an uploaded logo comes in time", async () => {
      vi.useFakeTimers();
      try {
        setMailUploadReader(async () => PNG);
        const pictures = await prepareSystemMailPictures({ brandingLogoUrl: `${UPLOAD}.png`, capabilities: INLINE, env: ENV });
        expect(pictures.logo).toEqual({ url: `cid:${SYSTEM_LOGO_CID}`, kind: "branding" });
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });

    it("keeps the link of a logo at another address: it is public, and this server does not fetch it", async () => {
      const reader = vi.fn(async () => PNG);
      setMailUploadReader(reader);
      const pictures = await prepareSystemMailPictures({ brandingLogoUrl: "https://cdn.example.com/logo.png", capabilities: INLINE, env: ENV });
      expect(pictures.logo).toEqual({ url: "https://cdn.example.com/logo.png", kind: "branding" });
      expect(pictures.inlineImages).toEqual([]);
      expect(reader).not.toHaveBeenCalled();
    });
  });
});
