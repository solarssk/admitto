import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * The buttons of the rows of the app are the normal size on a wide screen and the small one on a phone (the rows of the Danger zone do it in
 * `event-settings-page.css`). A row that opens a window or another page and keeps its button at the right on a phone (`settings-row--go`: the Company
 * SSO rows, the event password, the Open of the Form card) does it in the one place of `staff.css`, so the markup never repeats `size="sm"` for it.
 */
const HERE = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(HERE, "../../src/staff.css"), "utf8").replaceAll(/\/\*[\s\S]*?\*\//g, "");

describe("the button of a row that goes elsewhere", () => {
  it("is made small inside the phone media query, and only there", () => {
    const rule = ".settings-row--go .at-btn {";
    const at = css.indexOf(rule);
    expect(at, "no rule for the button of a row that goes elsewhere").toBeGreaterThan(-1);
    expect(css.indexOf(rule, at + 1), "the rule stands once").toBe(-1);
    const before = css.slice(0, at);
    const media = before.slice(before.lastIndexOf("@media"));
    expect(media).toMatch(/^@media \(max-width: 640px\)/);
    // The media block is still open where the rule stands: no closing brace at the start of a line between them.
    expect(media).not.toMatch(/\n\}\n/);
    const body = css.slice(at + rule.length, css.indexOf("}", at));
    expect(body).toMatch(/height:\s*var\(--control-h-sm\)/);
    expect(body).toMatch(/font-size:\s*var\(--fs-sm\)/);
  });
});
