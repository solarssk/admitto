import assert from 'node:assert/strict'
import test from 'node:test'
import { BODY_WORD_LIMIT, changelogLinesAdded, checkPullRequest, REQUIRED_SECTIONS, run, unreleasedRange, warnPullRequest } from './check-pr-ready.mjs'

const body = REQUIRED_SECTIONS.map((s) => `## ${s}\n\ntext\n`).join('\n')
const ready = {
  title: 'feat(admin): show a thing',
  body,
  author: 'solarssk',
  labels: ['type: feature', 'area: admin'],
  assignees: ['solarssk'],
  milestone: 'v0.8.0',
  openMilestones: 1,
  changelogAdded: 1,
}
const check = (change) => checkPullRequest({ ...ready, ...change })

test('a complete pull request is ready', () => {
  assert.deepEqual(check({}), [])
})

test('every missing body section is named', () => {
  const problems = check({ body: '## Description\n\nonly this\n' })
  assert.equal(problems.length, REQUIRED_SECTIONS.length - 1)
  assert.match(problems[0], /How to test/)
})

test('a feat, fix or security title needs a CHANGELOG line, a chore does not', () => {
  for (const title of ['feat: a', 'fix(db): b', 'security(auth)!: c']) {
    assert.equal(check({ title, changelogAdded: 0 }).length, 1, title)
  }
  for (const title of ['chore(ci): a', 'docs: b', 'test(admin): c', 'refactor: d']) {
    assert.deepEqual(check({ title, changelogAdded: 0 }), [], title)
  }
})

test('exactly one type label and at least one area label (both spellings)', () => {
  assert.equal(check({ labels: ['area: admin'] }).length, 1)
  assert.equal(check({ labels: ['type: bug', 'type: chore', 'area: admin'] }).length, 1)
  assert.equal(check({ labels: ['type: bug'] }).length, 1)
  assert.deepEqual(check({ labels: ['type: bug', 'area:admin', 'prio: low'] }), [])
})

test('an assignee is required, a milestone only while one is open', () => {
  assert.equal(check({ assignees: [] }).length, 1)
  assert.equal(check({ milestone: null }).length, 1)
  assert.deepEqual(check({ milestone: null, openMilestones: 0 }), [])
})

test('dependency bots and release commits are skipped', () => {
  assert.deepEqual(checkPullRequest({ ...ready, author: 'dependabot[bot]', body: '', labels: [], assignees: [] }), [])
  assert.deepEqual(checkPullRequest({ ...ready, title: 'release: v0.9.0', body: '', labels: [] }), [])
})

const changelog = ['# Changelog', '', '## [Unreleased]', '', '### Added', '', '- Add a thing', '', '## [1.0.0] - 2026-01-01', '', '- Old thing'].join('\n')

test('finds the lines of the Unreleased section', () => {
  assert.deepEqual(unreleasedRange(changelog), { first: 3, last: 8 })
  assert.deepEqual(unreleasedRange('## [Unreleased]\n- a'), { first: 1, last: 2 })
  assert.equal(unreleasedRange('## [1.0.0]\n- a'), null)
})

test('counts only bullets a patch adds under Unreleased', () => {
  const unreleased = ['@@ -5,2 +5,3 @@', ' ### Added', ' ', '+- Add a thing', '+', '-- removed'].join('\n')
  const older = ['@@ -9,1 +9,2 @@', ' ', '+- Old again'].join('\n')
  assert.equal(changelogLinesAdded(unreleased, unreleasedRange(changelog)), 1)
  assert.equal(changelogLinesAdded(older, unreleasedRange(changelog)), 0)
  assert.equal(changelogLinesAdded(unreleased, null), 0)
  assert.equal(changelogLinesAdded('', unreleasedRange(changelog)), 0)
})

test('a bot is skipped whether it is named by gh or by the REST API', () => {
  for (const author of ['app/dependabot', 'app/renovate', 'dependabot[bot]']) {
    assert.deepEqual(checkPullRequest({ ...ready, author, body: '', labels: [], assignees: [] }), [], author)
  }
})

function fakeGh(pr, { milestones = 1, patch = '@@ -6,0 +7,1 @@\n+- Add a thing' } = {}) {
  return (args) => {
    if (args[0] === 'pr') return JSON.stringify({ number: 7, headRefOid: 'abc', title: ready.title, body, author: { login: 'solarssk' }, labels: [{ name: 'type: feature' }, { name: 'area: admin' }], assignees: [{ login: 'solarssk' }], milestone: { title: 'v0.8.0' }, baseRefName: 'main', ...pr })
    if (args[1].includes('milestones')) return String(milestones)
    if (args[1].includes('contents')) return changelog
    return patch
  }
}
const noGit = () => { throw new Error('git was not expected') }
const quiet = () => {}

test('run reports a ready pull request and returns 0', () => {
  const lines = []
  assert.equal(run('7', fakeGh({}), noGit, (l) => lines.push(l)), 0)
  assert.match(lines[0], /#7 is ready/)
})

test('run lists what is missing and returns 1', () => {
  const lines = []
  assert.equal(run('7', fakeGh({ assignees: [], milestone: null }), noGit, quiet, (l) => lines.push(l)), 1)
  assert.match(lines.join('\n'), /no assignee[\s\S]*no milestone/)
})

test('run reads the CHANGELOG patch of a feature from the files API', () => {
  assert.equal(run('7', fakeGh({}, { patch: '' }), noGit, quiet, quiet), 1)
})

test('without a number the CHANGELOG bullet is read from the local diff, so an unpushed bullet counts', () => {
  const calls = []
  const git = (args) => { calls.push(args); return args[0] === 'diff' ? '@@ -6,0 +7,1 @@\n+- Add a thing' : changelog }
  assert.equal(run(undefined, fakeGh({}, { patch: '' }), git, quiet, quiet), 0)
  assert.deepEqual(calls, [['diff', 'origin/main...HEAD', '--', 'CHANGELOG.md'], ['show', 'HEAD:CHANGELOG.md']])
})

test('run passes a branch with no pull request', () => {
  const missing = () => { throw Object.assign(new Error('failed'), { stderr: 'no pull requests found for branch "x"' }) }
  const lines = []
  assert.equal(run(undefined, missing, noGit, (l) => lines.push(l)), 0)
  assert.match(lines[0], /nothing to check/)
})

test('run does not take another failure for a missing pull request', () => {
  const offline = () => { throw Object.assign(new Error('failed'), { stderr: 'error connecting to api.github.com' }) }
  for (const number of [undefined, '7']) {
    const errors = []
    assert.equal(run(number, offline, noGit, quiet, (l) => errors.push(l)), 3)
    assert.match(errors[0], /could not read the pull request.*api\.github\.com/)
  }
})

test('run refuses an argument that is not a number', () => {
  const errors = []
  assert.equal(run('7 --repo x', fakeGh({}), noGit, quiet, (l) => errors.push(l)), 2)
  assert.equal(errors.length, 1)
})

test('a long body only warns, and a release or a bot is not warned', () => {
  const long = `${body} ${'word '.repeat(BODY_WORD_LIMIT)}`
  assert.equal(warnPullRequest({ ...ready, body }).length, 0)
  assert.equal(warnPullRequest({ ...ready, body: long }).length, 1)
  assert.equal(warnPullRequest({ ...ready, body: long, title: 'release: v0.9.0' }).length, 0)
  assert.equal(warnPullRequest({ ...ready, body: long, author: 'app/dependabot' }).length, 0)
  assert.deepEqual(check({ body: long }), [])
})

test('run prints the warning and still returns 0 for a ready pull request', () => {
  const lines = []
  const long = `${body} ${'word '.repeat(BODY_WORD_LIMIT)}`
  assert.equal(run('7', fakeGh({ body: long }), noGit, (l) => lines.push(l)), 0)
  assert.match(lines[0], /warning: the body is \d+ words/)
  assert.match(lines[1], /is ready for review/)
})
