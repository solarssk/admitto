import assert from 'node:assert/strict'
import test from 'node:test'
import { changelogLinesAdded, checkPullRequest, REQUIRED_SECTIONS, run } from './check-pr-ready.mjs'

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

test('counts only bullets added by a CHANGELOG.md patch', () => {
  const patch = ['@@ -1,3 +1,5 @@', '+- Add a thing', '+', ' - old', '-- removed', '+- Fix a thing', '+## [1.0.0]'].join('\n')
  assert.equal(changelogLinesAdded(patch), 2)
  assert.equal(changelogLinesAdded(''), 0)
})

function fakeGh(pr, { milestones = 1, patch = '+- Add a thing' } = {}) {
  return (args) => {
    if (args[0] === 'pr') return JSON.stringify({ number: 7, title: ready.title, body, author: { login: 'solarssk' }, labels: [{ name: 'type: feature' }, { name: 'area: admin' }], assignees: [{ login: 'solarssk' }], milestone: { title: 'v0.8.0' }, baseRefName: 'main', ...pr })
    if (args[1].includes('milestones')) return String(milestones)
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
  const git = (args) => { calls.push(args); return '+- Add a thing' }
  assert.equal(run(undefined, fakeGh({}, { patch: '' }), git, quiet, quiet), 0)
  assert.deepEqual(calls, [['diff', 'origin/main...HEAD', '--', 'CHANGELOG.md']])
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
