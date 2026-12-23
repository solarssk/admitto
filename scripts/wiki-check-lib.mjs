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

/**
 * The anchor that GitHub makes from a heading: the plain text in lower case, with nothing left but letters, marks, digits,
 * underscores, hyphens and spaces, and a hyphen for each space. An icon is dropped and leaves a hyphen in front, so
 * "🪜 Steps" is "-steps". An icon that ends in the invisible variation selector keeps it: "🛠️ Common problems" is
 * "\uFE0F-common-problems", and a link to it writes that character as %EF%B8%8F.
 */
export function githubAnchor(heading) {
  return withoutLinkAddresses(heading)
    .replaceAll(/[`*~]/g, "")
    .trim()
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "")
    .replaceAll(" ", "-");
}

/** The anchors of a page, outside fenced code. A heading that repeats an earlier one gets -1, -2 and so on, as on GitHub. */
export function pageAnchors(text) {
  const seen = new Map();
  const anchors = new Set();
  let fenced = false;
  for (const line of text.split("\n")) {
    if (line.trimStart().startsWith("```")) {
      fenced = !fenced;
      continue;
    }
    const level = line.length - line.replace(/^#+/, "").length;
    if (fenced || level < 1 || level > 6 || line[level] !== " ") continue;
    const base = githubAnchor(line.slice(level + 1));
    const earlier = seen.get(base) ?? 0;
    seen.set(base, earlier + 1);
    anchors.add(earlier === 0 ? base : `${base}-${earlier}`);
  }
  return anchors;
}

/** The text of a link fragment as GitHub compares it: percent signs decoded, in lower case. */
export function decodedFragment(fragment) {
  try {
    return decodeURIComponent(fragment).toLowerCase();
  } catch {
    return fragment.toLowerCase();
  }
}

/** The text with each Markdown link "[label](address)" reduced to its label. No regular expression: a pattern for this backtracks. */
function withoutLinkAddresses(text) {
  let result = "";
  let index = 0;
  while (index < text.length) {
    if (text[index] === "[") {
      const labelEnd = text.indexOf("]", index + 1);
      const addressEnd = labelEnd !== -1 && text[labelEnd + 1] === "(" ? text.indexOf(")", labelEnd + 2) : -1;
      if (addressEnd !== -1) {
        result += text.slice(index + 1, labelEnd);
        index = addressEnd + 1;
        continue;
      }
    }
    result += text[index];
    index += 1;
  }
  return result;
}

/** The page text without fenced code and inline code, so a sample `<img>` in a code span is not read as a picture. */
export function withoutCode(text) {
  let fenced = false;
  const kept = [];
  for (const line of text.split("\n")) {
    if (line.trimStart().startsWith("```")) {
      fenced = !fenced;
    } else if (!fenced) {
      kept.push(line.split("`").filter((_, index) => index % 2 === 0).join(" "));
    }
  }
  return kept.join("\n");
}

/** The `<img>` tags of a page, for pictures that set their own width: `{ target, isImage, alternativeText }`, like a Markdown image. */
export function* htmlImages(prose) {
  const text = withoutCode(prose);
  let searchFrom = 0;
  while (searchFrom < text.length) {
    const tagStart = text.indexOf("<img", searchFrom);
    if (tagStart === -1) return;
    const tagEnd = text.indexOf(">", tagStart);
    if (tagEnd === -1) return;
    const tag = text.slice(tagStart, tagEnd + 1);
    yield { target: tagAttribute(tag, "src"), isImage: true, alternativeText: tagAttribute(tag, "alt") };
    searchFrom = tagEnd + 1;
  }
}

function tagAttribute(tag, name) {
  const marker = ` ${name}="`;
  const markerStart = tag.indexOf(marker);
  if (markerStart === -1) return "";
  const valueStart = markerStart + marker.length;
  const valueEnd = tag.indexOf('"', valueStart);
  return valueEnd === -1 ? "" : tag.slice(valueStart, valueEnd);
}
