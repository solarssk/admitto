import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EMAIL_PICTURES_BASE64 } from "../src/email-pictures.generated.js";

const ASSETS = new URL("../../../apps/web/src/assets/", import.meta.url);

describe("the bundled pictures of the system mails", () => {
  it.each(Object.keys(EMAIL_PICTURES_BASE64))(
    "%s is the file in apps/web/src/assets (run scripts/generate-email-pictures.mjs after the PNG files are drawn again)",
    (name) => {
      const file = readFileSync(new URL(`${name}.png`, ASSETS));
      const bundled = Buffer.from(EMAIL_PICTURES_BASE64[name as keyof typeof EMAIL_PICTURES_BASE64], "base64");
      expect(bundled.equals(file)).toBe(true);
    },
  );

  it("are PNG files that a mail can carry", () => {
    for (const base64 of Object.values(EMAIL_PICTURES_BASE64)) {
      const bytes = Buffer.from(base64, "base64");
      expect(bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true);
      expect(bytes.length).toBeLessThan(64 * 1024);
    }
  });
});
