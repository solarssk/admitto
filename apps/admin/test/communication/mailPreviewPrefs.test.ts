// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { resetMailPreviewPrefs, setMailPreviewPrefs } from "../../src/communication/mailPreviewPrefs.js";

describe("the choice of a mail preview", () => {
  afterEach(() => resetMailPreviewPrefs());

  it("is kept in the browser, so the next preview starts as the last one ended", () => {
    setMailPreviewPrefs({ device: "phone" });
    setMailPreviewPrefs({ scheme: "dark" });
    expect(JSON.parse(localStorage.getItem("admitto_mail_preview") ?? "{}")).toEqual({ device: "phone", scheme: "dark" });
  });

  it("forgets the choice when it is reset", () => {
    setMailPreviewPrefs({ device: "phone" });
    resetMailPreviewPrefs();
    expect(localStorage.getItem("admitto_mail_preview")).toBeNull();
  });
});
