// Guards the files that steer coding agents (AGENTS.md, CLAUDE.md, nested AGENTS.md, standards/).
// They grow by accretion, and an oversized root file is silently truncated by some tools (Codex
// stops at 32 KiB), so the size budgets here are what keeps the always-loaded part complete.
// Dependency-free on purpose: the wiki-docs CI job runs it without `npm ci`.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

export const BUDGETS = {
  root: 20_000, // AGENTS.md. With one nested file in the chain it must stay under Codex's 32 KiB.
  nested: 10_000, // apps/*/AGENTS.md, packages/*/AGENTS.md
  claude: 4_000, // every CLAUDE.md
  standard: 24_000, // each file under standards/
};

// A docs page over this many lines only warns: one topic per page, and a longer page is easier to split than to read.
export const DOC_LINE_LIMIT = 400;

// A paragraph or a list item over this many words, or a table cell over the second limit, only warns: it is a wall of text
// for a reader and for an agent, and splitting it into a list, a table or two sentences is cheap.
export const BLOCK_WORD_LIMIT = 80;
export const CELL_WORD_LIMIT = 60;

const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", "coverage"]);

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

export function slug(heading) {
  return heading
    .trim()
    .toLowerCase()
    .replaceAll(/[`*_~]/g, "")
    .replaceAll(/[^\p{L}\p{N}\s-]/gu, "")
    .replaceAll(/\s/g, "-");
}

const posix = (path) => path.replaceAll("\\", "/");

// "## Title ##": the closing hashes are not part of the heading (CommonMark), but "## C#" keeps its #.
function withoutClosingHashes(heading) {
  const text = heading.trimEnd();
  let end = text.length;
  while (end > 0 && text[end - 1] === "#") end--;
  return end > 0 && end < text.length && text[end - 1] === " " ? text.slice(0, end).trimEnd() : text;
}

// The text of an ATX heading ("## Title"), or null when the line is not one. No regex: whitespace
// around a "(.*)" is what makes a pattern backtrack.
function headingTitle(line) {
  let level = 0;
  while (line[level] === "#") level++;
  const next = line[level];
  if (level < 1 || level > 6 || (next !== " " && next !== "\t")) return null;
  return line.slice(level).trim();
}

function anchorsOf(text) {
  const seen = new Map();
  const set = new Set();
  let fenced = false;
  for (const line of text.split("\n")) {
    if (/^\s*```/.test(line)) fenced = !fenced;
    const title = fenced ? null : headingTitle(line);
    if (title === null) continue;
    const base = slug(withoutClosingHashes(title));
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    set.add(n === 0 ? base : `${base}-${n}`);
  }
  return set;
}

function linksOf(text) {
  const links = [];
  let fenced = false;
  for (const line of text.split("\n")) {
    if (/^\s*```/.test(line)) fenced = !fenced;
    if (fenced) continue;
    const bare = line.replaceAll(/`[^`]*`/g, "");
    for (const m of bare.matchAll(/\]\(([^)\s]+)\)/g)) links.push(m[1]);
  }
  return links;
}

function budgetOf(file) {
  if (file === "AGENTS.md") return BUDGETS.root;
  if (file.endsWith("CLAUDE.md")) return BUDGETS.claude;
  if (file.startsWith("standards/")) return BUDGETS.standard;
  return BUDGETS.nested;
}

function checkSizes(root, steering) {
  const problems = [];
  for (const f of steering) {
    const size = statSync(join(root, f)).size;
    const budget = budgetOf(f);
    if (size > budget) {
      problems.push(`${f} is ${size} bytes, over its ${budget} byte budget. Move detail into a standards/ file and keep a one-line rule plus a link here.`);
    }
  }
  return problems;
}

function checkLinks(root, steering) {
  const problems = [];
  const anchorCache = new Map();
  const anchors = (path) => {
    if (!anchorCache.has(path)) anchorCache.set(path, anchorsOf(readFileSync(path, "utf8")));
    return anchorCache.get(path);
  };
  for (const f of steering) {
    for (const href of linksOf(readFileSync(join(root, f), "utf8"))) {
      if (/^[a-z][a-z0-9+.-]*:/i.test(href)) continue; // https:, mailto:
      const [target, hash] = href.split("#");
      const path = target ? resolve(root, dirname(f), target) : join(root, f);
      if (!existsSync(path)) problems.push(`${f}: link to ${href} does not resolve.`);
      else if (hash && path.endsWith(".md") && !anchors(path).has(hash)) {
        problems.push(`${f}: link to ${href} points at a heading that does not exist.`);
      }
    }
  }
  return problems;
}

function linkedFiles(root, indexFile) {
  const dir = dirname(indexFile);
  return new Set(
    linksOf(readFileSync(indexFile, "utf8")).map((h) => posix(relative(root, resolve(dir, h.split("#")[0])))),
  );
}

function checkIndex(root, steering) {
  const pages = steering.filter((f) => f.startsWith("standards/"));
  if (pages.length === 0) return [];
  const index = join(root, "standards/README.md");
  if (!existsSync(index)) return ["standards/README.md (the index) is missing."];
  const top = linkedFiles(root, index);
  // A sub-index (standards/admin-spa/README.md) may list the files of its own folder.
  const sub = new Map();
  const listedBySubIndex = (f) => {
    const subIndex = `${dirname(f)}/README.md`;
    if (dirname(f) === "standards" || !top.has(subIndex)) return false;
    if (!sub.has(subIndex)) sub.set(subIndex, linkedFiles(root, join(root, subIndex)));
    return sub.get(subIndex).has(f);
  };
  return pages
    .filter((f) => f !== "standards/README.md" && !top.has(f) && !listedBySubIndex(f))
    .map((f) => `${f} is not listed in standards/README.md.`);
}

export function checkAgentDocs(root) {
  const files = walk(root).map((f) => posix(relative(root, f)));
  const steering = files.filter(
    (f) =>
      /(^|\/)(AGENTS|CLAUDE)\.md$/.test(f) ||
      (f.startsWith("standards/") && f.endsWith(".md")) ||
      /^\.(claude|cursor)\/rules\/[^/]+\.(md|mdc)$/.test(f) ||
      /^\.claude\/skills\/[^/]+\/SKILL\.md$/.test(f),
  );
  return [...checkSizes(root, steering), ...checkLinks(root, steering), ...checkIndex(root, steering)];
}

/** The Markdown pages under docs/ that are longer than DOC_LINE_LIMIT. They warn and never fail the check. */
export function docWarnings(root) {
  const docs = join(root, "docs");
  if (!existsSync(docs)) return [];
  return walk(docs)
    .filter((f) => f.endsWith(".md"))
    .map((f) => ({ file: posix(relative(root, f)), lines: readFileSync(f, "utf8").split("\n").length }))
    .filter(({ lines }) => lines > DOC_LINE_LIMIT)
    .map(({ file, lines }) => `${file} is ${lines} lines, over ${DOC_LINE_LIMIT}: split it by topic.`);
}

const wordsIn = (text) => text.split(/\s+/).filter(Boolean).length;
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s/;

/** The paragraphs and list items over BLOCK_WORD_LIMIT words and the table cells over CELL_WORD_LIMIT, with their 1-based start line. */
export function longBlocks(text) {
  const found = [];
  let fenced = false;
  let block = null;
  const close = () => {
    if (block && wordsIn(block.text) > BLOCK_WORD_LIMIT) found.push({ line: block.line, words: wordsIn(block.text), kind: "block" });
    block = null;
  };
  text.split("\n").forEach((raw, index) => {
    const line = index + 1;
    if (/^\s*```/.test(raw)) {
      close();
      fenced = !fenced;
      return;
    }
    if (fenced || raw.trim() === "" || /^\s*#{1,6}\s/.test(raw)) return close();
    if (raw.trimStart().startsWith("|")) {
      close();
      for (const cell of raw.split("|")) if (wordsIn(cell) > CELL_WORD_LIMIT) found.push({ line, words: wordsIn(cell), kind: "cell" });
      return;
    }
    if (LIST_ITEM.test(raw)) close();
    if (block === null) block = { line, text: raw.replace(LIST_ITEM, "") };
    else block.text += ` ${raw}`;
  });
  close();
  return found;
}

/** One line per page that has walls of text. Reads docs/, standards/, deploy/ and the top-level pages; warns and never fails. */
export function proseWarnings(root) {
  const skip = new Set(["CHANGELOG.md", "THIRD-PARTY-NOTICES.md"]);
  const roots = ["docs", "standards", "deploy"].map((d) => join(root, d)).filter((d) => existsSync(d));
  const top = readdirSync(root).filter((f) => f.endsWith(".md") && !skip.has(f)).map((f) => join(root, f));
  return [...roots.flatMap((d) => walk(d)), ...top]
    .filter((f) => f.endsWith(".md"))
    .map((f) => ({ file: posix(relative(root, f)), found: longBlocks(readFileSync(f, "utf8")) }))
    .filter(({ found }) => found.length > 0)
    .map(({ file, found }) => {
      const blocks = found.filter((b) => b.kind === "block").length;
      const cells = found.length - blocks;
      const parts = [blocks > 0 && `${blocks} paragraphs or list items over ${BLOCK_WORD_LIMIT} words`, cells > 0 && `${cells} table cells over ${CELL_WORD_LIMIT} words`];
      return `${file}: ${parts.filter(Boolean).join(", ")} (first at line ${found[0].line}): split into sentences, a list or a table.`;
    });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const root = resolve(import.meta.dirname, "..");
  for (const warning of [...docWarnings(root), ...proseWarnings(root)]) console.log(`check-agent-docs: warning: ${warning}`);
  const problems = checkAgentDocs(root);
  if (problems.length) {
    console.error(problems.map((p) => `check-agent-docs: ${p}`).join("\n"));
    process.exit(1);
  }
  console.log("check-agent-docs: agent instruction files are within budget and every link resolves.");
}
