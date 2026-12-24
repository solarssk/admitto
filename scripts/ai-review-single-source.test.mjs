import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const repoFile = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url))
const read = (path) => readFileSync(repoFile(path), 'utf8')

const live = read('.github/workflows/ai-review.yml')
const backtest = read('.github/workflows/ai-review-backtest.yml')

const hasJq = spawnSync('jq', ['--version']).status === 0

function jq(args, input) {
  const result = spawnSync('jq', args, { input: JSON.stringify(input), encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  return result.stdout
}

test('the live review reads its prompt, schema and diff builder from .github/ai-review', () => {
  // The backtest measures these same files, so an inline copy in the live workflow would make a
  // backtest of the "live" variant test something other than what actually runs.
  assert.match(live, /\.github\/ai-review\/prompt-live\.md/)
  assert.match(live, /\.github\/ai-review\/schema-live\.json/)
  assert.match(live, /\.github\/ai-review\/build-diff\.jq/)
  assert.match(live, /\.github\/ai-review\/docs-only\.jq/)
  assert.match(live, /\.github\/ai-review\/count-attempts\.jq/)
  assert.doesNotMatch(live, /prompt: \|/, 'the reviewer prompt must not be inlined in the workflow')
  assert.doesNotMatch(live, /--json-schema '\{/, 'the output schema must not be inlined in the workflow')
})

test('the live review and the backtest confine the session in the same way, not only pre-approve tools', () => {
  // --allowedTools only pre-approves; each flag below closes a different way out of the session
  // (checked against the CLI build the pinned action bundles, see lesson 7 in docs/dev/ai-review-lessons.md).
  const confinement = (text) => text.match(/^ +--(?:tools|permission-mode|allowedTools|disallowedTools|strict-mcp-config)\b.*$/gm).map((line) => line.trim())
  assert.deepEqual(confinement(live), [
    '--tools "Read,Grep,Glob"', // only the three read tools exist: no subagent, shell, file writes or web access
    '--permission-mode dontAsk', // what is not pre-approved is refused outright, never decided by a classifier
    '--allowedTools "Read(./**)"', // reads are pre-approved inside the checkout only, so the process environment is out of reach
    '--disallowedTools "mcp__*"', // no MCP tool, whichever server the action, the repository or the runner would add
    '--strict-mcp-config', // no MCP server from the repository or the runner is started either
  ])
  assert.deepEqual(confinement(backtest), confinement(live), 'the backtest must measure the session that runs live')
})

test('the backtest can replay exactly the live variant', () => {
  assert.match(backtest, /options:\n\s+- live\n/)
  assert.match(backtest, /default: live/)
})

test('the live prompt and schema are usable', () => {
  const prompt = read('.github/ai-review/prompt-live.md')
  assert.match(prompt, /\.ai-review\/pr\.diff/)
  assert.match(prompt, /\.ai-review\/pr-notes\.md/)
  const schema = JSON.parse(read('.github/ai-review/schema-live.json'))
  assert.deepEqual(schema.required, ['verdict', 'summary', 'blocking_findings'])
  assert.deepEqual(schema.properties.verdict.enum, ['approve', 'comment'])
})

test('the live prompt sends the reviewer to the rules of the area, not only to the root AGENTS.md', () => {
  // Without these lines a change to the staff app or to attendee erasure would be reviewed without
  // the rules that live outside the root AGENTS.md (apps/admin/AGENTS.md, standards/, docs/dev).
  const prompt = read('.github/ai-review/prompt-live.md').replace(/\s+/g, ' ')
  assert.match(prompt, /Read `AGENTS\.md` first/)
  assert.match(prompt, /the `AGENTS\.md` of each folder the diff changes/, 'the nested AGENTS.md of the changed folders')
  assert.match(prompt, /every file that the "Where to read next" table of `AGENTS\.md` names/, 'the whole routing table, not only standards/')
  assert.match(prompt, /docs\/dev\/attendee-erasure\.md/, 'the attendee erasure rules')
  assert.match(prompt, /follow it to the pages for the part the diff touches/, 'index pages are followed to their leaves')
  assert.match(prompt, /read from the base branch/, 'the rule files come from the base branch, never from the pull request')
})

test('count-attempts.jq counts a cancelled run once it lived past the debounce wait', { skip: !hasJq }, () => {
  const filter = repoFile('.github/ai-review/count-attempts.jq')
  // gh run list returns timestamps without milliseconds, e.g. 2026-09-30T10:00:00Z
  const at = (secondsAfterStart) =>
    new Date(Date.parse('2026-09-30T10:00:00Z') + secondsAfterStart * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z')
  const run = (databaseId, status, conclusion, lifetimeSeconds) => ({
    databaseId,
    status,
    conclusion,
    createdAt: at(-5),
    startedAt: at(0),
    updatedAt: at(lifetimeSeconds),
  })
  const runs = [
    run(1, 'completed', 'success', 200),
    run(2, 'completed', 'failure', 200),
    run(3, 'completed', 'timed_out', 1200),
    run(4, 'completed', 'cancelled', 200), // cancelled while the reviewer was running: cost tokens
    run(5, 'completed', 'cancelled', 30), // cancelled during the debounce wait: free
    run(9, 'completed', 'cancelled', 75), // 15 s past the wait: checkout and diff preparation are quick, so the reviewer may have started
    run(6, 'in_progress', null, 10),
    run(7, 'queued', null, 0),
    run(8, 'completed', 'skipped', 1),
    run(99, 'completed', 'success', 200), // this run itself
  ]
  const out = jq(['--argjson', 'self', '99', '--argjson', 'settle', '60', '-f', filter], runs)
  assert.equal(Number(out), 7) // 1, 2, 3, 4, 6, 7, 9
})

test('the live review waits and counts against one debounce number', () => {
  // A cancelled run counts once it lived longer than the wait, so the wait and the count must read
  // the same value; a second literal for either would let them drift apart.
  assert.match(live, /DEBOUNCE_SECONDS: \d+/)
  assert.match(live, /sleep "\$DEBOUNCE_SECONDS"/)
  assert.equal((live.match(/--argjson settle "\$DEBOUNCE_SECONDS"/g) ?? []).length, 2)
  assert.doesNotMatch(live, /--argjson settle \d/)
  assert.doesNotMatch(live, /sleep \d/)
})

test('build-diff.jq leaves lockfiles out by name and marks a file without a patch', { skip: !hasJq }, () => {
  const filter = repoFile('.github/ai-review/build-diff.jq')
  const out = jq(['-r', '--argjson', 'unchanged', '["docs/new.md"]', '-f', filter], [
    { filename: 'package-lock.json', patch: '@@ x' },
    { filename: 'apps/a.ts', patch: '@@ -1 +1 @@\n-a\n+b' },
    { filename: 'img/x.png' },
    { filename: 'docs/new.md', previous_filename: 'docs/old.md', status: 'renamed', changes: 0 },
  ])
  assert.match(out, /^EXCLUDED FROM THIS REVIEW .*package-lock\.json/)
  assert.doesNotMatch(out, /diff --git a\/package-lock\.json/)
  assert.match(out, /diff --git a\/apps\/a\.ts b\/apps\/a\.ts\n@@ -1 \+1 @@/)
  assert.match(out, /diff --git a\/img\/x\.png b\/img\/x\.png\nUNAVAILABLE:/)
  // A pure rename has no patch because nothing changed; it must not read as an unreviewable file.
  assert.match(out, /diff --git a\/docs\/old\.md b\/docs\/new\.md\n\(renamed without content changes\)/)
})

test('build-diff.jq shows a rename as unchanged only when the content check says so, whatever GitHub counts', { skip: !hasJq }, () => {
  const filter = repoFile('.github/ai-review/build-diff.jq')
  const files = [
    { filename: 'docs/b.md', previous_filename: 'docs/a.md', status: 'renamed', additions: 0, deletions: 0, changes: 0 },
    { filename: 'assets/b.bin', previous_filename: 'assets/a.bin', status: 'renamed', additions: 0, deletions: 0, changes: 0 },
    { filename: 'assets/c.bin', previous_filename: 'assets/x.bin', status: 'modified', changes: 0 },
    { filename: 'assets/d.bin', previous_filename: 'assets/y.bin', status: 'renamed', changes: 2, patch: '@@ -1 +1 @@\n-a\n+b' },
  ]
  const out = jq(['-r', '--argjson', 'unchanged', JSON.stringify(['docs/b.md', 'assets/c.bin', 'assets/d.bin']), '-f', filter], files)
  assert.match(out, /diff --git a\/docs\/a\.md b\/docs\/b\.md\n\(renamed without content changes\)\n/)
  assert.match(out, /diff --git a\/assets\/a\.bin b\/assets\/b\.bin\nUNAVAILABLE:/, 'GitHub counts no changed lines for a binary file, so "0 changes" proves nothing')
  assert.match(out, /b\/assets\/c\.bin\nUNAVAILABLE:/, 'only a rename can be shown as unchanged')
  assert.match(out, /b\/assets\/d\.bin\n@@ -1 \+1 @@\n/, 'a patch is shown as it is')
  // Without the list, as in the backtest, no rename is trusted.
  assert.match(jq(['-r', '-f', filter], files), /b\/docs\/b\.md\nUNAVAILABLE:/)
})

test('build-diff.jq notes a screenshot that was checked, and keeps every other file without a patch unreadable', { skip: !hasJq }, () => {
  const filter = repoFile('.github/ai-review/build-diff.jq')
  const files = [
    { filename: 'docs/wiki/assets/a-1.png', status: 'added' },
    { filename: 'docs/wiki/assets/b-1.png', status: 'removed' },
    { filename: 'docs/wiki/assets/c-1.png', status: 'added' },
    { filename: 'docs/wiki/assets/d-1.png', status: 'modified', patch: '@@ -1 +1 @@\n-a\n+b' },
  ]
  const out = jq(['-r', '--argjson', 'images', JSON.stringify(['docs/wiki/assets/a-1.png', 'docs/wiki/assets/b-1.png']), '-f', filter], files)
  assert.match(out, /b\/docs\/wiki\/assets\/a-1\.png\n\(screenshot PNG: a script checked its format and size, nobody looked at the picture\)\n/)
  assert.match(out, /b\/docs\/wiki\/assets\/b-1\.png\n\(screenshot removed\)\n/)
  assert.match(out, /b\/docs\/wiki\/assets\/c-1\.png\nUNAVAILABLE:/, 'a screenshot the check did not accept is still unreadable')
  assert.match(out, /b\/docs\/wiki\/assets\/d-1\.png\n@@ -1 \+1 @@/, 'a patch is shown as it is')
  // The backtest runs the same filter with no list at all.
  assert.match(jq(['-r', '-f', filter], files), /b\/docs\/wiki\/assets\/a-1\.png\nUNAVAILABLE:/)
})

test('docs-only.jq lets documentation and checked screenshots through, and nothing else', { skip: !hasJq }, () => {
  const filter = repoFile('.github/ai-review/docs-only.jq')
  const shots = ['docs/wiki/assets/a-1.png', 'docs/wiki/assets/b-1.png']
  const docsOnly = (names, images = shots) => JSON.parse(jq(['--argjson', 'images', JSON.stringify(images), '-f', filter],
    names.map((name) => (typeof name === 'string' ? { filename: name } : name))))
  assert.equal(docsOnly(['docs/wiki/Home.md', 'docs/dev/ai-review.md', 'CHANGELOG.md']), true)
  assert.equal(docsOnly(['docs/wiki/Home.md', 'docs/wiki/assets/a-1.png']), true, 'documentation with a checked screenshot')
  assert.equal(docsOnly(shots), true, 'screenshots alone')
  assert.equal(docsOnly([]), false, 'a change with no file is not documentation')
  assert.equal(docsOnly(['docs/wiki/Home.md', 'docs/wiki/assets/a-1.png'], []), false, 'a screenshot the check did not accept')
  assert.equal(docsOnly(['docs/wiki/assets/c-1.png']), false, 'another screenshot than the accepted ones')
  assert.equal(docsOnly(['docs/wiki/assets/a-1.png.exe', 'docs/wiki/assets/a-1.png ']), false, 'a name is matched whole')
  for (const name of ['apps/web/src/a.ts', '.github/workflows/ai-review.yml', 'README.md', 'AGENTS.md', 'docs/dev/AGENTS.md', 'docs/CLAUDE.md', 'docs/wiki/page.mdx']) {
    assert.equal(docsOnly(['docs/wiki/Home.md', name]), false, name)
  }
  const moved = { filename: 'docs/wiki/assets/a-1.png', previous_filename: 'docs/wiki/assets/old-1.png', status: 'renamed' }
  assert.equal(docsOnly([moved]), false, 'the old name of a renamed file counts too')
  assert.equal(docsOnly([moved], [...shots, 'docs/wiki/assets/old-1.png']), true)
  assert.equal(docsOnly([{ filename: 'docs/new.md', previous_filename: 'src/old.ts', status: 'renamed' }]), false, 'a code file renamed into docs/')
})
