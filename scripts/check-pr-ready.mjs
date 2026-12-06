// Checks that a pull request is ready for review: body sections, a CHANGELOG line for a feature, fix or security
// change, labels, assignee and milestone. Reads the pull request with `gh`, so it runs the same in CI and on a laptop
// (`npm run pr:check`, optionally with a number). Whether the documentation impact line is right is the job of
// check-pr-docs-impact.mjs; this script only checks the rest.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const REQUIRED_SECTIONS = ["Description", "How to test", "What stays / known limitations", "Documentation impact", "Checklist"];

// A body over this many words only warns: the description is read by a person, and one that long hides what matters.
export const BODY_WORD_LIMIT = 800;

const CHANGELOG_TYPES = /^(feat|fix|security)(\([^)]*\))?!?:/;
// `gh pr view` names a GitHub App `app/<name>`, the REST API `<name>[bot]`.
const BOTS = new Set(["dependabot[bot]", "renovate[bot]", "app/dependabot", "app/renovate"]);

/**
 * @param {{title: string, body: string, author: string, labels: string[], assignees: string[], milestone: string | null,
 *   openMilestones: number, changelogAdded: number}} pr
 * @returns {string[]} what is missing, one sentence each; empty when the pull request is ready
 */
export function checkPullRequest(pr) {
  if (BOTS.has(pr.author) || pr.title.startsWith("release:")) return [];
  const problems = [];
  const headings = new Set(pr.body.split("\n").filter((line) => line.startsWith("## ")).map((line) => line.slice(3).trim()));
  for (const section of REQUIRED_SECTIONS) {
    if (!headings.has(section)) problems.push(`the body has no "## ${section}" section (see .github/pull_request_template.md)`);
  }
  if (CHANGELOG_TYPES.test(pr.title) && pr.changelogAdded === 0) {
    problems.push("a feat, fix or security change adds a bullet under [Unreleased] in CHANGELOG.md");
  }
  const types = pr.labels.filter((l) => /^type:\s*\S/.test(l));
  if (types.length !== 1) problems.push(`it has ${types.length} "type:" labels, it needs exactly one`);
  if (!pr.labels.some((l) => /^area:\s*\S/.test(l))) problems.push('it has no "area:" label');
  if (pr.assignees.length === 0) problems.push("it has no assignee");
  if (pr.milestone === null && pr.openMilestones > 0) problems.push("it has no milestone, and an open milestone exists");
  return problems;
}

/** What is worth a second look but does not block the pull request, one sentence each. */
export function warnPullRequest(pr) {
  if (BOTS.has(pr.author) || pr.title.startsWith("release:")) return [];
  const words = pr.body.split(/\s+/).filter(Boolean).length;
  if (words <= BODY_WORD_LIMIT) return [];
  return [`the body is ${words} words, over ${BODY_WORD_LIMIT}: say less here and keep the detail in the code and the docs`];
}

/** Runs `gh`. It is found on PATH on purpose: it lives in different places on a laptop and on a runner, and only fixed arguments reach it. */
function runGh(args) {
  return execFileSync("gh", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }); // NOSONAR - gh is looked up on PATH by design, see the comment above
}

/** Runs `git`, found on PATH like `gh`. */
function runGit(args) {
  return execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }); // NOSONAR - git is looked up on PATH by design, see the comment above
}

/** The first and last line of the `[Unreleased]` section of a CHANGELOG.md, 1-based; null when it has none. */
export function unreleasedRange(content) {
  const lines = content.split("\n");
  const start = lines.findIndex((line) => line.startsWith("## [Unreleased]"));
  if (start === -1) return null;
  const next = lines.findIndex((line, i) => i > start && line.startsWith("## ["));
  return { first: start + 1, last: next === -1 ? lines.length : next };
}

/** The number of bullets a patch of CHANGELOG.md adds inside `range` (the lines of `[Unreleased]` in the new file). */
export function changelogLinesAdded(patch, range) {
  if (range === null) return 0;
  let line = 0;
  let added = 0;
  for (const text of patch.split("\n")) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(text);
    if (hunk) {
      line = Number(hunk[1]);
    } else if (text.startsWith("-")) {
      continue;
    } else if (text.startsWith("+") || text.startsWith(" ")) {
      if (text.startsWith("+- ") && /\S/.test(text.slice(3)) && line >= range.first && line <= range.last) added += 1;
      line += 1;
    }
  }
  return added;
}

/**
 * Reads one pull request with the given `gh` runner. Without a number it is the pull request of the current branch, and the
 * CHANGELOG bullets come from the local diff against its base (`git`), so a bullet that is committed but not pushed yet counts.
 */
export function load(number, gh, git) {
  const ref = number === undefined ? [] : [number];
  const pr = JSON.parse(gh(["pr", "view", ...ref, "--json", "number,title,body,author,labels,assignees,milestone,baseRefName,headRefOid"]));
  const openMilestones = Number(gh(["api", "repos/{owner}/{repo}/milestones?state=open", "--jq", "length"]));
  // The bullets this pull request adds to CHANGELOG.md come from the files API, because `gh pr diff` refuses a pull request of over 300 files.
  const local = number === undefined;
  const patch = local
    ? git(["diff", `origin/${pr.baseRefName}...HEAD`, "--", "CHANGELOG.md"])
    : gh(["api", `repos/{owner}/{repo}/pulls/${pr.number}/files`, "--paginate", "--jq", '.[] | select(.filename == "CHANGELOG.md") | .patch // ""']);
  // Only a bullet under [Unreleased] counts, so the section is looked up in the CHANGELOG as the pull request leaves it.
  let changelog = "";
  if (patch.trim() !== "") {
    changelog = local
      ? git(["show", "HEAD:CHANGELOG.md"])
      : gh(["api", `repos/{owner}/{repo}/contents/CHANGELOG.md?ref=${pr.headRefOid}`, "-H", "Accept: application/vnd.github.raw"]);
  }
  return {
    number: pr.number,
    title: pr.title,
    body: pr.body ?? "",
    author: pr.author?.login ?? "",
    labels: pr.labels.map((l) => l.name),
    assignees: pr.assignees.map((a) => a.login),
    milestone: pr.milestone?.title ?? null,
    openMilestones,
    changelogAdded: changelogLinesAdded(patch, unreleasedRange(changelog)),
  };
}

/** Checks one pull request and reports on `out`/`err`; returns the exit code: 0 ready, 1 not ready, 2 a bad argument, 3 it could not be read. */
export function run(number, gh, git, out = console.log, err = console.error) {
  if (number !== undefined && !/^\d+$/.test(number)) {
    err("pr:check: the argument is a pull request number.");
    return 2;
  }
  let pr;
  try {
    pr = load(number, gh, git);
  } catch (error) {
    const reason = String(error.stderr || error.message);
    // No pull request for this branch yet: there is nothing to check. Any other failure (no login, no network) is not that.
    if (number === undefined && /no pull requests found/i.test(reason)) {
      out("pr:check: no pull request for this branch; nothing to check.");
      return 0;
    }
    err(`pr:check: could not read the pull request, so it was not checked: ${reason.trim().split("\n")[0]}`);
    return 3;
  }
  for (const warning of warnPullRequest(pr)) out(`pr:check: warning: ${warning}`);
  const problems = checkPullRequest(pr);
  if (problems.length === 0) {
    out(`pr:check: #${pr.number} is ready for review.`);
    return 0;
  }
  err(`pr:check: #${pr.number} is not ready for review:`);
  for (const problem of problems) err(`  - ${problem}`);
  return 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(run(process.argv[2], runGh, runGit));
}
