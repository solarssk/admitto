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
  const headings = new Set([...pr.body.matchAll(/^## (.+?)\s*$/gm)].map((m) => m[1]));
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

function gh(args) {
  return execFileSync("gh", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

/** The number of bullets a patch of CHANGELOG.md adds. */
export function changelogLinesAdded(patch) {
  return patch.split("\n").filter((line) => /^\+- \S/.test(line)).length;
}

/** The bullets this pull request adds to CHANGELOG.md; read from the files API, because `gh pr diff` refuses a pull request of over 300 files. */
function changelogAdded(number) {
  const patch = gh(["api", `repos/{owner}/{repo}/pulls/${number}/files`, "--paginate", "--jq", '.[] | select(.filename == "CHANGELOG.md") | .patch // ""']);
  return changelogLinesAdded(patch);
}

function load(number) {
  const ref = number === undefined ? [] : [String(number)];
  const pr = JSON.parse(
    gh(["pr", "view", ...ref, "--json", "number,title,body,author,labels,assignees,milestone"]),
  );
  const openMilestones = Number(gh(["api", "repos/{owner}/{repo}/milestones?state=open", "--jq", "length"]));
  return {
    number: pr.number,
    title: pr.title,
    body: pr.body ?? "",
    author: pr.author?.login ?? "",
    labels: pr.labels.map((l) => l.name),
    assignees: pr.assignees.map((a) => a.login),
    milestone: pr.milestone?.title ?? null,
    openMilestones,
    changelogAdded: changelogAdded(pr.number),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const number = process.argv[2];
  let pr;
  try {
    pr = load(number);
  } catch (error) {
    // No pull request for this branch yet (or no gh): there is nothing to check.
    if (number === undefined) {
      console.log("pr:check: no pull request for this branch; nothing to check.");
      process.exit(0);
    }
    throw error;
  }
  const problems = checkPullRequest(pr);
  if (problems.length === 0) {
    console.log(`pr:check: #${pr.number} is ready for review.`);
  } else {
    console.error(`pr:check: #${pr.number} is not ready for review:`);
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(1);
  }
}
