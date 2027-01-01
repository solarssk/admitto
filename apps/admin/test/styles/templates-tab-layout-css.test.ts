import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "../../src/communication");
const read = (file: string) => readFileSync(join(SRC, file), "utf8").replaceAll(/\/\*[\s\S]*?\*\//g, "");
const communication = read("communication.css");
const menu = read("insert-variable-menu.css");

/** Every rule of a style sheet, also those inside an `@media` block: the selector list and what is declared. */
function rules(css: string): { selectors: string[]; body: string }[] {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
    selectors: m[1]!.split(",").map((s) => s.trim()),
    body: m[2]!,
  }));
}

/** What sits between the braces of the `@media` block with exactly this query. */
function mediaBlock(css: string, query: string): string {
  const from = css.indexOf(query);
  expect(from, `no ${query} block`).toBeGreaterThanOrEqual(0);
  const open = css.indexOf("{", from);
  let depth = 1;
  let end = open + 1;
  while (depth > 0 && end < css.length) {
    if (css[end] === "{") depth++;
    else if (css[end] === "}") depth--;
    end++;
  }
  return css.slice(open + 1, end - 1);
}

/** The declarations of the first rule whose selector list is exactly `selector`. */
function declarations(css: string, selector: string): string {
  const found = rules(css).find((r) => r.selectors.length === 1 && r.selectors[0] === selector);
  expect(found, `no rule for ${selector}`).toBeDefined();
  return found!.body;
}

/** jsdom does no layout, so these cannot be measured in a behavioural test (checked in Chrome at 1280, 1920, 2560 and 390px wide).
 * They are the rules the Templates tab's split and the Insert variable menu rest on, pinned so that a later edit cannot quietly undo
 * them. */
describe("The Templates tab keeps the page width of every other page and keeps its preview in view (communication.css)", () => {
  // The shell gives every page one container (`.content`, --container-max). A page that lifted that cap was the only one to stretch
  // across the screen, and the title and tabs of the Communication page jumped by hundreds of pixels when the tab was changed.
  it("leaves the width of the page to the shell: no rule here styles `.content`", () => {
    for (const { selectors, body } of rules(communication)) {
      for (const selector of selectors) expect(selector, body).not.toMatch(/(?:^|[\s>+~])\.content(?![\w-])/);
    }
    expect(communication).not.toMatch(/--container-max/);
  });

  it("scopes the side by side split and the sticky preview to the tab, because the Wallets tab and the loading skeleton share the split", () => {
    for (const { selectors, body } of rules(communication)) {
      if (!/position:\s*sticky|1\.15fr/.test(body)) continue;
      for (const selector of selectors) expect(selector, body).toMatch(/^\.communication-templates-tab /);
    }
  });

  it("sticks the preview only while it sits beside the editor, not when the two are stacked", () => {
    // The base rule stacks the split from 960px down, so the side by side part lives in one `min-width: 961px` block.
    const wide = mediaBlock(communication, "@media (min-width: 961px)");
    expect(wide).toMatch(/position:\s*sticky/);
    expect(wide).toMatch(/align-items:\s*start/);
    expect(communication.replace(wide, "")).not.toMatch(/position:\s*sticky/);
  });

  // The shared editor rule caps every code editor at 70vh. On a screen lower than about 690px that is less than the 30rem the
  // Templates editor starts from, so the editor opened at 420px on a 600px screen and could not be dragged taller.
  it("never caps the editor under the 30rem that its height starts from", () => {
    const editor = declarations(communication, ".communication-templates-tab .communication-code-editor .cm-editor");
    expect(editor).toMatch(/height:\s*clamp\(30rem,/);
    expect(editor).toMatch(/max-height:\s*max\(70vh,\s*30rem\)/);
  });
});

describe("The bounce notice keeps the same step from the tab strip and from the panel (communication.css)", () => {
  // The tab strip pulls its gap with the next block in to --space-3 (shell.css). A notice that is a child of `.screen`, whose gap is
  // 18px, sat 12px under the strip and 18px above the panel: in a stack of its own it keeps --space-3 from both.
  it("spaces the notice and the panels by --space-3, in a column of their own", () => {
    const stack = declarations(communication, ".communication-panels");
    expect(stack).toMatch(/display:\s*flex/);
    expect(stack).toMatch(/flex-direction:\s*column/);
    expect(stack).toMatch(/gap:\s*var\(--space-3\)/);
  });
});

describe("The Insert variable panel scrolls itself and keeps its search box and footer in view (insert-variable-menu.css)", () => {
  // useDropdownMenu caps the height of the panel to the room on the screen, and decides whether a cap is needed from the panel's own
  // `scrollHeight`. A cap of its own in CSS, or a flex column with a scrolling list inside, makes it measure one height and apply
  // another: the panel opened 98px above its button.
  it("has no height cap of its own and is not a flex or grid box", () => {
    const panel = declarations(menu, ".insert-variable__panel");
    expect(panel).not.toMatch(/max-height|(?:^|[\s;])height:/);
    expect(panel).not.toMatch(/display:\s*(?:flex|grid)/);
    expect(panel).toMatch(/overflow-y:\s*auto/);
  });

  it("sticks the search box to the top and the footer to the bottom of the scrolling panel", () => {
    expect(declarations(menu, ".insert-variable__search")).toMatch(/position:\s*sticky[\s\S]*top:\s*0/);
    expect(declarations(menu, ".insert-variable__foot")).toMatch(/position:\s*sticky[\s\S]*bottom:\s*0/);
  });

  it("gives the stuck parts a background, or the list would show through them", () => {
    for (const selector of [".insert-variable__search", ".insert-variable__foot"]) {
      expect(declarations(menu, selector), selector).toMatch(/background:\s*var\(--surface-card\)/);
    }
  });
});
