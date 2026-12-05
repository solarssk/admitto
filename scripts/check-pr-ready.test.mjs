import assert from 'node:assert/strict'
import test from 'node:test'
import { changelogLinesAdded, checkPullRequest, REQUIRED_SECTIONS } from './check-pr-ready.mjs'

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
