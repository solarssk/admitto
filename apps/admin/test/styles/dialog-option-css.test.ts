import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * A choice inside a confirm dialog (components/DialogOption.tsx) keeps its explanation under the text of the tick's label, and every such choice
 * has the same look. The explanation is indented by the width of the box and the gap that packages/ui gives `.at-check`, so these tests read
 * both files: a change of the tick in the design system must move the indent with it, not leave the explanation under the box.
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const strip = (css: string) => css.replaceAll(/\/\*[\s\S]*?\*\//g, "");
const option = strip(readFileSync(join(HERE, "../../src/components/dialog-option.css"), "utf8"));
const ui = strip(readFileSync(join(HERE, "../../../../packages/ui/src/styles/components.css"), "utf8"));

/** The declarations of the rule whose selector is exactly `selector`. */
function ruleBody(css: string, selector: string): string {
  const escaped = selector.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
  const match = new RegExp(String.raw`(?:^|\})\s*${escaped}\s*\{([^}]*)\}`).exec(css);
  expect(match, `no rule for ${selector}`).not.toBeNull();
  return match![1]!;
}

describe("the choice in a dialog", () => {
  it("indents its explanation by the box of the tick and its gap, as the design system draws them", () => {
    expect(ruleBody(ui, ".at-check")).toMatch(/gap:\s*var\(--space-2\)/);
    expect(ruleBody(ui, ".at-check__box")).toMatch(/width:\s*1rem/);
    expect(ruleBody(option, ".dialog-option__hint")).toMatch(/padding-left:\s*calc\(1rem \+ var\(--space-2\)\)/);
  });

  it("is one grey outlined block that keeps the tick and its explanation a --space-1 apart, in tokens only", () => {
    const block = ruleBody(option, ".dialog-option");
    expect(block).toMatch(/flex-direction:\s*column/);
    expect(block).toMatch(/gap:\s*var\(--space-1\)/);
    expect(block).toMatch(/padding:\s*var\(--space-3\)/);
    expect(block).toMatch(/background:\s*var\(--surface-muted\)/);
    expect(block).toMatch(/border:\s*var\(--border-width\) solid var\(--border\)/);
    expect(block).toMatch(/border-radius:\s*var\(--radius\)/);
    expect(option).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\d+px/);
  });

  it("shows that the choice is on in the colour of the tick", () => {
    const on = ruleBody(option, ".dialog-option:has(input:checked)");
    expect(on).toMatch(/border-color:\s*var\(--primary\)/);
    expect(on).toMatch(/background:\s*var\(--primary-tint\)/);
  });

  it("sets the explanation in the small secondary type, like the other hints of a dialog", () => {
    const hint = ruleBody(option, ".dialog-option__hint");
    expect(hint).toMatch(/font-size:\s*var\(--fs-sm\)/);
    expect(hint).toMatch(/color:\s*var\(--text-secondary\)/);
    expect(hint).toMatch(/line-height:\s*var\(--lh-normal\)/);
    expect(hint).toMatch(/margin:\s*0/);
  });
});
