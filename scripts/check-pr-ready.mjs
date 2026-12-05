// Checks that a pull request is ready for review: body sections, a CHANGELOG line for a feature, fix or security
// change, labels, assignee and milestone. Reads the pull request with `gh`, so it runs the same in CI and on a laptop
// (`npm run pr:check`, optionally with a number). Whether the documentation impact line is right is the job of
// check-pr-docs-impact.mjs; this script only checks the rest.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const REQUIRED_SECTIONS = ["Description", "How to test", "What stays / known limitations", "Documentation impact", "Checklist"];

const CHANGELOG_TYPES = /^(feat|fix|security)(\([^)]*\))?!?:/;
const BOTS = new Set(["dependabot[bot]", "renovate[bot]"]);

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

/** Runs `gh`. It is found on PATH on purpose: it lives in different places on a laptop and on a runner, and only fixed arguments reach it. */
function runGh(args) {
  // NOSONAR - gh is looked up on PATH by design, see the comment above.
  return execFileSync("gh", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

/** The number of bullets a patch of CHANGELOG.md adds. */
export function changelogLinesAdded(patch) {
  return patch.split("\n").filter((line) => /^\+- \S/.test(line)).length;
}

/** Reads one pull request (the one of the current branch when `number` is undefined) with the given `gh` runner. */
export function load(number, gh) {
  const ref = number === undefined ? [] : [number];
  const pr = JSON.parse(gh(["pr", "view", ...ref, "--json", "number,title,body,author,labels,assignees,milestone"]));
  const openMilestones = Number(gh(["api", "repos/{owner}/{repo}/milestones?state=open", "--jq", "length"]));
  // The bullets this pull request adds to CHANGELOG.md come from the files API, because `gh pr diff` refuses a pull request of over 300 files.
  const patch = gh(["api", `repos/{owner}/{repo}/pulls/${pr.number}/files`, "--paginate", "--jq", '.[] | select(.filename == "CHANGELOG.md") | .patch // ""']);
  return {
    number: pr.number,
    title: pr.title,
    body: pr.body ?? "",
    author: pr.author?.login ?? "",
    labels: pr.labels.map((l) => l.name),
    assignees: pr.assignees.map((a) => a.login),
    milestone: pr.milestone?.title ?? null,
    openMilestones,
    changelogAdded: changelogLinesAdded(patch),
  };
}

/** Checks one pull request and reports on `out`/`err`; returns the exit code. */
export function run(number, gh, out = console.log, err = console.error) {
  if (number !== undefined && !/^\d+$/.test(number)) {
    err("pr:check: the argument is a pull request number.");
    return 2;
  }
  let pr;
  try {
    pr = load(number, gh);
  } catch (error) {
    // No pull request for this branch yet: there is nothing to check.
    if (number === undefined) {
      out("pr:check: no pull request for this branch; nothing to check.");
      return 0;
    }
    throw error;
  }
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
  process.exit(run(process.argv[2], runGh));
}
