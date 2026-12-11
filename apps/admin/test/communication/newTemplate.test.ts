// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { NEW_TEMPLATE_BODY_MJML } from "@admitto/mail-templates/newTemplate";
import { mailDocToMjml, parseMailMjml } from "../../src/communication/mailDoc.js";

describe("the starting text of a new template", () => {
  it("opens in Write and is exactly what Write writes back, so the two frames cannot drift apart", () => {
    const parsed = parseMailMjml(NEW_TEMPLATE_BODY_MJML);

    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(mailDocToMjml(parsed.doc)).toBe(NEW_TEMPLATE_BODY_MJML);
  });
});
