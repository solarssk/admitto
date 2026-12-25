// @vitest-environment node
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { useMailPreviewPrefs } from "../../src/communication/mailPreviewPrefs.js";

describe("the choice of a mail preview, where there is no browser", () => {
  it("starts on desktop and light when the page is rendered without a window", () => {
    function Probe() {
      const prefs = useMailPreviewPrefs();
      return createElement("span", null, `${prefs.device}/${prefs.scheme}`);
    }
    expect(typeof window).toBe("undefined");
    expect(renderToString(createElement(Probe))).toContain("desktop/light");
  });
});
