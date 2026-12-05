import assert from 'node:assert/strict'
import test from 'node:test'
import { isGitPush } from './is-git-push.mjs'

test('recognises every form of git push', () => {
  for (const command of [
    'git push',
    '  git push origin main',
    'git -C . push',
    'git -C "my dir" push -u origin b',
    "git -C 'my dir' push",
    'git -c user.name=x push',
    'npm test && git push',
    'npm test; git push',
    'echo hi\ngit push',
    'git push; echo done',
    'git -C . push; echo done',
    'git push|cat',
    '(git push)',
  ]) assert.equal(isGitPush(command), true, command)
})

test('leaves other commands alone', () => {
  for (const command of ['git status', 'git pull', 'git push-all', 'git pushx', 'echo git push', 'gh pr create', 'npm run push', '']) {
    assert.equal(isGitPush(command), false, command)
  }
})
