import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "../../src");
const read = (file: string) => readFileSync(join(SRC, file), "utf8").replaceAll(/\/\*[\s\S]*?\*\//g, "");
const mailWrite = read("communication/write/mail-write.css");
const staff = read("staff.css");

/** Every rule of a style sheet, also those inside an `@media` block. A comma inside parentheses (`:has(a, b)`) does not end a selector. */
function rules(css: string): { selectors: string[]; body: string }[] {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
    selectors: m[1]!.split(/,(?![^(]*\))/).map((s) => s.trim().replaceAll(/\s+/g, " ")),
    body: m[2]!.replaceAll(/\s+/g, " ").trim(),
  }));
}

/** What the first rule that has `selector` among its selectors declares. */
function declared(css: string, selector: string): string {
  const found = rules(css).find((r) => r.selectors.includes(selector));
  expect(found, `no rule for ${selector}`).toBeDefined();
  return found!.body;
}

/** jsdom does no layout and reads no style sheet, so these cannot be seen in a behavioural test. They were measured in Chrome (the
 * header switch 28px tall, the toolbar on one row from a card about 600px wide, the block frame with the Insert variable menu open)
 * and are pinned here so that a later edit cannot quietly undo them. */
describe("The small Segmented toggle (staff.css)", () => {
  it("is as tall as the small buttons beside it in a card header, with nothing under it, and its buttons take that height from it", () => {
    const toggle = declared(staff, ".seg-control--sm");
    expect(toggle).toContain("height: var(--control-h-sm)");
    expect(toggle).toContain("margin-bottom: 0");

    const button = declared(staff, ".seg-control--sm .seg-btn");
    expect(button).toContain("display: inline-flex");
    expect(button).toContain("align-items: center");
    // No vertical padding: the padding of .seg-btn alone makes the toggle 34px tall.
    expect(button).toContain("padding: 0 var(--space-2)");
  });

  it("comes after the base rule, which has the same weight and would otherwise bring its margin back", () => {
    expect(staff.indexOf(".seg-control--sm {")).toBeGreaterThan(staff.indexOf(".seg-control {"));
  });
});

describe("The bar of the Write view (mail-write.css)", () => {
  it("is a row of buttons that wraps, with the Insert variable button at the right end of whichever row it lands on", () => {
    expect(declared(mailWrite, ".mail-write__bar")).toContain("flex-wrap: wrap");
    expect(declared(mailWrite, ".mail-write__end")).toContain("margin-inline-start: auto");
    // The end used to wrap together with the last group, which put the three block buttons on a row of their own.
    expect(mailWrite).not.toContain("mail-write__tail");
  });

  it("leaves the room on both sides of a rule to the gap of the bar, and widens that gap on a phone, where the rules are not drawn", () => {
    expect(declared(mailWrite, ".mail-write__bar .rt-toolbar__rule")).toContain("margin-inline: 0");
    expect(mailWrite).toMatch(/@media \(max-width: 640px\) \{\s*\.mail-write__bar \{\s*column-gap: var\(--space-3\);\s*\}\s*\}/);
  });
});

describe("The frame of the selected block (mail-write.css)", () => {
  // The Insert variable button and its menu are inside `.mail-write` (the end of the bar), so `.mail-write:focus-within` was true while the
  // menu was open, and the block the caret starts in (the first one, a title) was framed with its tag for a variable that goes elsewhere.
  const EDITOR_HAS_FOCUS = ".mail-write:has(.mail-write__surface:focus-within, .mail-write__group:focus-within, .rt-link-form:focus-within)";

  it("is drawn only while the focus is in the writing surface, on a button of the toolbar or in the link form, and not for the end of the bar", () => {
    const selectors = rules(mailWrite)
      .flatMap((rule) => rule.selectors)
      .filter((selector) => selector.includes(".mail-block") && selector.includes("focus-within"));
    expect(selectors).toEqual([`${EDITOR_HAS_FOCUS} .mail-block.is-selected`, `${EDITOR_HAS_FOCUS} .mail-block.is-selected > .mail-block__head`]);
  });

  it("gives the block the focus ring and shows its tag, in those two rules", () => {
    expect(declared(mailWrite, `${EDITOR_HAS_FOCUS} .mail-block.is-selected`)).toContain("box-shadow: var(--ring)");
    expect(declared(mailWrite, `${EDITOR_HAS_FOCUS} .mail-block.is-selected > .mail-block__head`)).toContain("visibility: visible");
  });
});
