import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "../../src");
const read = (file: string) => readFileSync(join(SRC, file), "utf8").replaceAll(/\/\*[\s\S]*?\*\//g, "");
const mailWrite = read("communication/write/mail-write.css");
const staff = read("staff.css");
const communication = read("communication/communication.css");
const shell = readFileSync(join(SRC, "../../../packages/ui/src/styles/shell.css"), "utf8").replaceAll(/\/\*[\s\S]*?\*\//g, "");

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

describe("The settings of a block (mail-write.css)", () => {
  it("keeps a block with its settings open framed, and its head shown, also when the focus has gone to the Insert variable menu", () => {
    expect(declared(mailWrite, ".mail-block.has-settings")).toContain("box-shadow: var(--ring)");
    expect(declared(mailWrite, ".mail-block.has-settings > .mail-block__head")).toContain("visibility: visible");
  });

  it("draws the window of the gear above the page, shown while the head it stands in is hidden, and leaves its height to the hook", () => {
    const panel = declared(mailWrite, ".mail-block__panel");
    expect(panel).toContain("z-index: var(--z-dropdown)");
    expect(panel).toContain("visibility: visible");
    expect(panel).toContain("pointer-events: auto");
    expect(panel).toContain("width: 20rem");
    expect(panel).toContain("max-width: calc(100vw - 2 * var(--space-4))");
    expect(panel).not.toContain("max-height");
  });

  it("has no fields under a block any more, where selecting it used to push what stood below it down", () => {
    expect(mailWrite).not.toContain("mail-block__fields");
  });
});

describe("The row that adds a block (mail-write.css)", () => {
  it("is a grid of four dashed tiles, two across on a phone, as tall as a control", () => {
    expect(declared(mailWrite, ".mail-write__add-tiles")).toContain("grid-template-columns: repeat(4, minmax(0, 1fr))");
    expect(mailWrite).toMatch(/@media \(max-width: 640px\) \{\s*\.mail-write__add-tiles \{\s*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);\s*\}\s*\}/);
    const tile = declared(mailWrite, ".mail-write__add-tile");
    expect(tile).toContain("border: var(--border-width) dashed var(--border-strong)");
    expect(tile).toContain("min-height: var(--control-h)");
  });

  it("turns a tile blue under the pointer and under the keyboard focus, like the other places that add something", () => {
    const hover = rules(mailWrite).find((rule) => rule.selectors.includes(".mail-write__add-tile:hover"));
    expect(hover?.selectors).toEqual([".mail-write__add-tile:hover", ".mail-write__add-tile:focus-visible"]);
    expect(hover?.body).toContain("border-color: var(--primary)");
    expect(hover?.body).toContain("background: var(--primary-tint)");
  });
});

describe("The preview of a draft that has an error (communication.css)", () => {
  it("dims all of it but the toolbar, which says why", () => {
    expect(declared(communication, ".communication-templates-preview--stale .communication-mail-client > :not(.communication-mail-client__toolbar)")).toContain("opacity: 0.45");
  });
});

describe("The preview at the width of a phone (communication.css)", () => {
  it("is 375px wide and never wider than the column", () => {
    const phone = declared(communication, ".communication-preview-frame--phone");
    expect(phone).toContain("width: 375px");
    expect(phone).toContain("max-width: 100%");
  });

  it("is centred at every width, so that widening it again grows from the middle (`auto` cannot be eased, a phone-only margin jumps)", () => {
    expect(declared(communication, ".communication-preview-frame")).toContain("margin-inline: auto");
    expect(declared(communication, ".communication-preview-frame--phone")).not.toContain("margin-inline");
  });

  it("changes its width by a transition", () => {
    // In the block that applies unless the person asked for less motion.
    expect(communication).toMatch(/\.communication-preview-frame \{\s*transition:\s*width var\(--dur-slow\)/);
  });
});

describe("The scroll of a page (shell.css)", () => {
  it("does not anchor, so that a block opening above the visible part and closing again leaves the page where it was", () => {
    expect(declared(shell, ".main-scroll")).toContain("overflow-anchor: none");
  });
});

describe("The panels that open from a button (floating-panel-motion.css)", () => {
  const sheet = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../src/components/floating-panel-motion.css"), "utf8");

  it("ease in, each by its own class, and not under reduced motion", () => {
    expect(sheet).toContain("@media (prefers-reduced-motion: no-preference)");
    for (const panel of [".mail-block__panel", ".insert-variable__panel", ".more-actions-menu__panel", ".communication-filters-menu__panel"]) {
      expect(sheet).toContain(panel);
    }
    expect(sheet).toContain("animation: floating-panel-in");
  });
});

describe("The Delivery log table on a tablet (delivery-log-table.css)", () => {
  const sheet = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../src/communication/delivery-log-table.css"), "utf8");

  it("slides sideways inside its box, which the shared box would otherwise clip", () => {
    // The shared scroll-table rules (components/scroll-table.css) slide the box; the table is as wide as its columns below 1024px.
    expect(sheet).toMatch(/\.item-table\.delivery-log-box \.table \{\s*min-width: 54\.5rem;/);
  });
});
