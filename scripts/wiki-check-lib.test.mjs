import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { STAGE_HEADINGS, missingStageHeadings, secondLevelHeadings } from "./wiki-check-lib.mjs";

const fullPage = `# Page\n\n${STAGE_HEADINGS.map(({ icon, title }) => `## ${icon} ${title}\n\ntext\n`).join("\n")}`;

test("a page with every stage heading and its icon lacks none", () => {
  assert.deepEqual(missingStageHeadings(fullPage), []);
});

test("a stage heading without its icon counts as lacking", () => {
  const page = fullPage.replace("## \u{1FA9C} Steps", "## Steps");
  assert.deepEqual(missingStageHeadings(page).map(({ title }) => title), ["Steps"]);
});

test("a stage heading with the icon of another stage counts as lacking", () => {
  const page = fullPage.replace("\u{1F517} Related pages", "\u2705 Related pages");
  assert.deepEqual(missingStageHeadings(page).map(({ title }) => title), ["Related pages"]);
});

test("a page with no stage heading lacks all eight, in order", () => {
  assert.deepEqual(missingStageHeadings("# Page\n\n## Something else\n"), STAGE_HEADINGS);
});

test("only second level headings outside fenced code count", () => {
  const page = "# Title\n\n### \u{1FA9C} Steps\n\n```md\n## \u{1FA9C} Steps\n```\n\n## Common problems\n";
  assert.deepEqual(secondLevelHeadings(page), ["Common problems"]);
  assert.equal(missingStageHeadings(page).some(({ title }) => title === "Steps"), true);
});

test("the icons are the eight different ones that the Wiki standard lists, in the same order", () => {
  const standard = readFileSync(new URL("../standards/docs-and-wiki.md", import.meta.url), "utf8");
  const rows = [...standard.matchAll(/^\| (\S+) \| `(.+)` \|$/gmu)].map((match) => ({ icon: match[1], title: match[2] }));
  assert.deepEqual(rows, STAGE_HEADINGS);
  assert.equal(new Set(STAGE_HEADINGS.map(({ icon }) => icon)).size, STAGE_HEADINGS.length);
});
