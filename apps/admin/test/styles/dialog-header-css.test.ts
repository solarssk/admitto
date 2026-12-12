import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * The header of an admin dialog is one component (components/DialogHeader.tsx): the same icon chip, title, description and spacing in
 * every dialog. These tests keep it that way: the header's own CSS, the shells that carry it (24px padding, no border), and no dialog
 * writing its own title or description class again (standards/admin-spa/patterns.md, "Dialogs").
 */

const SRC = join(dirname(fileURLToPath(import.meta.url)), "../../src");
const read = (path: string) => readFileSync(join(SRC, path), "utf8").replaceAll(/\/\*[\s\S]*?\*\//g, "");

/** The declarations of the rule whose selector is exactly `selector`. */
function ruleBody(css: string, selector: string): string {
  const match = new RegExp(String.raw`(?:^|\})\s*${selector.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)}\s*\{([^}]*)\}`).exec(css);
  expect(match, `no rule for ${selector}`).not.toBeNull();
  return match![1];
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

describe("the dialog header", () => {
  const css = read("components/dialog-header.css");

  it("sets the description in the small muted type, 4px under the title", () => {
    const description = ruleBody(css, ".dialog-header__description");
    expect(description).toMatch(/font-size:\s*var\(--fs-sm\)/);
    expect(description).toMatch(/color:\s*var\(--text-muted\)/);
    expect(description).toMatch(/line-height:\s*var\(--lh-normal\)/);
    expect(ruleBody(css, ".dialog-header__text")).toMatch(/gap:\s*var\(--space-1\)/);
  });

  it("puts the icon in one round 32px chip and lets a long title or address wrap", () => {
    const icon = ruleBody(css, ".dialog-header__icon");
    expect(icon).toMatch(/width:\s*32px/);
    expect(icon).toMatch(/border-radius:\s*50%/);
    expect(icon).toMatch(/background:\s*var\(--primary-tint\)/);
    expect(ruleBody(css, ".dialog-header__title")).toMatch(/overflow-wrap:\s*anywhere/);
    expect(ruleBody(css, ".dialog-header__description")).toMatch(/overflow-wrap:\s*anywhere/);
  });
});

describe("the dialog shells", () => {
  const shells: ReadonlyArray<[string, string, string]> = [
    ["attendees/add-attendee-modal.css", ".add-attendee-modal__panel", ".add-attendee-modal__scroll"],
    ["requirements/requirements.css", ".event-item-modal__panel", ".event-item-modal__scroll"],
    ["communication/delivery-modals.css", ".delivery-modal__panel", ".delivery-modal__scroll"],
    ["staff.css", ".identity-modal__panel", ".identity-modal__scroll"],
    ["pages/users-page.css", ".users-modal__panel", ".users-modal__panel"],
  ];

  it.each(shells)("%s has no border on its panel and 24px inside it", (file, panel, scroll) => {
    const css = read(file);
    expect(ruleBody(css, panel), `${panel} has a border`).not.toMatch(/(^|[\s;])border:/);
    expect(ruleBody(css, scroll), `${scroll} padding`).toMatch(/padding:\s*var\(--space-5\)/);
  });
});

describe("no dialog writes its own header", () => {
  it("has no dialog or modal title or description class outside DialogHeader", () => {
    const offenders: string[] = [];
    const pattern = /className=["'`{][^"'`}]*\b[\w-]*(?:modal|dialog)__(?:title|subtitle)\b/;
    for (const file of walk(SRC).filter((f) => f.endsWith(".tsx"))) {
      if (file.endsWith("DialogHeader.tsx")) continue;
      if (pattern.test(readFileSync(file, "utf8"))) offenders.push(relative(SRC, file));
    }
    expect(offenders, "use <DialogHeader> from components/DialogHeader.tsx").toEqual([]);
  });
});
