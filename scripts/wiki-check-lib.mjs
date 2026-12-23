// Helpers of scripts/check-wiki-docs.mjs that have tests of their own (scripts/wiki-check-lib.test.mjs).
// Dependency-free on purpose: the wiki-docs CI job runs the check without `npm ci`.

/**
 * The stage headings of a workflow page, in order. Each is a "## " heading that starts with its icon; the table in
 * standards/docs-and-wiki.md lists the same icons, and a test keeps the two in step. The icons are written as code
 * points because two of them end in the invisible variation selector U+FE0F.
 */
export const STAGE_HEADINGS = [
  { icon: "\u{1F3AF}", title: "What this page helps you do" }, // 🎯
  { icon: "\u2705", title: "Before you start" }, // ✅
  { icon: "\u{1FA9C}", title: "Steps" }, // 🪜
  { icon: "\u{1F389}", title: "Expected result" }, // 🎉
  { icon: "\u2696\uFE0F", title: "Important decisions" }, // ⚖️
  { icon: "\u{1F504}", title: "What changes after this action" }, // 🔄
  { icon: "\u{1F6E0}\uFE0F", title: "Common problems" }, // 🛠️
  { icon: "\u{1F517}", title: "Related pages" }, // 🔗
];

/** The text of the "## " headings of a page, as written, outside fenced code. */
export function secondLevelHeadings(text) {
  let fenced = false;
  const headings = [];
  for (const line of text.split("\n")) {
    if (line.trimStart().startsWith("```")) fenced = !fenced;
    else if (!fenced && line.startsWith("## ")) headings.push(line.slice(3).trim());
  }
  return headings;
}

/** The stage headings that a page lacks. A heading without its icon, or with another one, counts as lacking. */
export function missingStageHeadings(text) {
  const present = new Set(secondLevelHeadings(text));
  return STAGE_HEADINGS.filter(({ icon, title }) => !present.has(`${icon} ${title}`));
}
