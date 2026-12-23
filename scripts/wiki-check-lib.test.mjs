import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { STAGE_HEADINGS, decodedFragment, githubAnchor, missingStageHeadings, pageAnchors, secondLevelHeadings } from "./wiki-check-lib.mjs";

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

test("GitHub makes the anchor of a plain heading from its lower case words", () => {
  assert.equal(githubAnchor("Common problems"), "common-problems");
  assert.equal(githubAnchor("What this page helps you do"), "what-this-page-helps-you-do");
  assert.equal(githubAnchor("Step 2: send it (now), or `later`"), "step-2-send-it-now-or-later");
  assert.equal(githubAnchor("The [Import File Reference](42-Import-File-Reference) page"), "the-import-file-reference-page");
  assert.equal(githubAnchor("my_name and non-stop"), "my_name-and-non-stop");
  assert.equal(githubAnchor("An open [bracket and a [link](42-Page) and [two](a) [more](b)"), "an-open-bracket-and-a-link-and-two-more");
  assert.equal(githubAnchor("Unfinished [link](address"), "unfinished-linkaddress");
});

test("an icon in front of a heading leaves a hyphen in front of its anchor", () => {
  assert.equal(githubAnchor("\u{1FA9C} Steps"), "-steps");
  assert.equal(githubAnchor("\u{1F3AF} What this page helps you do"), "-what-this-page-helps-you-do");
});

test("an icon that ends in the variation selector leaves that character in front of the anchor", () => {
  assert.equal(githubAnchor("\u2696\uFE0F Important decisions"), "\uFE0F-important-decisions");
  assert.equal(encodeURIComponent(githubAnchor("\u{1F6E0}\uFE0F Common problems")), "%EF%B8%8F-common-problems");
});

test("a link fragment is compared decoded and in lower case", () => {
  assert.equal(decodedFragment("%EF%B8%8F-Common-Problems"), "\uFE0F-common-problems");
  assert.equal(decodedFragment("100%"), "100%");
});

test("a page has one anchor for each heading, outside code, and a repeated heading gets a number", () => {
  const page = "# Title\n\n## Steps\n\n```md\n## Not a heading\n```\n\n### Steps\n\n## Steps\n\ntext # not a heading\n";
  assert.deepEqual([...pageAnchors(page)], ["title", "steps", "steps-1", "steps-2"]);
});

// The checks below run the real script on a copy of the Wiki, with one change each.
const roots = [];
function checkWithChange(change) {
  const root = mkdtempSync(join(tmpdir(), "wiki-check-"));
  roots.push(root);
  mkdirSync(join(root, "scripts"));
  for (const name of ["check-wiki-docs.mjs", "wiki-check-lib.mjs"]) cpSync(new URL(name, import.meta.url), join(root, "scripts", name));
  cpSync(new URL("../docs/wiki", import.meta.url), join(root, "docs", "wiki"), { recursive: true });
  change?.(join(root, "docs", "wiki"));
  try {
    return { ok: true, output: execFileSync(process.execPath, [join(root, "scripts", "check-wiki-docs.mjs")], { encoding: "utf8", stdio: "pipe" }) };
  } catch (error) {
    return { ok: false, output: String(error.stderr) };
  }
}
after(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));

test("the Wiki check passes on the Wiki as it is", () => {
  const result = checkWithChange();
  assert.equal(result.ok, true, result.output);
});

// Any two numbered pages will do for the links, and the first workflow page of the script for the stage headings.
const numberedPages = (wiki) => readdirSync(wiki).filter((name) => /^\d\d-.+\.md$/.test(name)).sort();
const firstWorkflowPage = /const workflowPages = new Set\(\[\s*"([^"]+)"/.exec(readFileSync(new URL("check-wiki-docs.mjs", import.meta.url), "utf8"))[1];

test("the Wiki check fails a link to a heading that does not exist, in the page and in another page", () => {
  let first;
  let second;
  const result = checkWithChange((wiki) => {
    [first, second] = numberedPages(wiki);
    const path = join(wiki, first);
    writeFileSync(path, `${readFileSync(path, "utf8")}\n[a](#no-such-heading) [b](${second.slice(0, -3)}#no-such-heading)\n`);
  });
  assert.equal(result.ok, false);
  assert.ok(result.output.includes(`${first} links to a missing heading: #no-such-heading`), result.output);
  assert.ok(result.output.includes(`${first} links to a missing heading: ${second.slice(0, -3)}#no-such-heading`), result.output);
});

test("the Wiki check fails a workflow page whose stage heading has lost its icon", () => {
  const stage = STAGE_HEADINGS[2];
  const result = checkWithChange((wiki) => {
    const path = join(wiki, firstWorkflowPage);
    writeFileSync(path, readFileSync(path, "utf8").replace(`## ${stage.icon} ${stage.title}`, `## ${stage.title}`));
  });
  assert.equal(result.ok, false);
  assert.ok(result.output.includes(`${firstWorkflowPage} is missing the "${stage.icon} ${stage.title}" section`), result.output);
});
