import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const script = fileURLToPath(new URL('./wait-for-release-ci.sh', import.meta.url))

// The mock gh answers with MOCK_CI_RESULT and writes the arguments it was called with to a file,
// so a test can check which CI run the script asked for.
function runWithCiResult(result, extraEnv = {}) {
  const bin = mkdtempSync(join(tmpdir(), 'admitto-release-ci-'))
  try {
    const mockGh = join(bin, 'gh')
    const ghArgs = join(bin, 'gh-args.txt')
    writeFileSync(mockGh, '#!/bin/sh\nprintf "%s\\n" "$*" >> "$MOCK_GH_ARGS"\nprintf "%s\\n" "$MOCK_CI_RESULT"\n')
    chmodSync(mockGh, 0o755)
    const run = spawnSync('bash', [script], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${bin}${delimiter}${process.env.PATH}`,
        GITHUB_REPOSITORY: 'solarssk/admitto',
        GITHUB_SHA: 'a'.repeat(40),
        CI_WAIT_ATTEMPTS: '2',
        CI_WAIT_INTERVAL: '0',
        MOCK_CI_RESULT: result,
        MOCK_GH_ARGS: ghArgs,
        ...extraEnv,
      },
    })
    return { ...run, ghCalls: existsSync(ghArgs) ? readFileSync(ghArgs, 'utf8') : '' }
  } finally {
    rmSync(bin, { recursive: true, force: true })
  }
}

test('release waits for a successful CI result', () => {
  const result = runWithCiResult('success')
  assert.equal(result.status, 0, result.stdout + result.stderr)
})

test('release refuses a failed CI result', () => {
  const result = runWithCiResult('failure')
  assert.equal(result.status, 1)
  assert.match(result.stderr, /refusing to create a release tag/)
})

test('release fails closed when CI never completes', () => {
  const result = runWithCiResult('pending')
  assert.equal(result.status, 1)
  assert.match(result.stderr, /Timed out waiting for CI/)
})

test('a stable release waits for the CI run of the push', () => {
  const result = runWithCiResult('success')
  assert.equal(result.status, 0, result.stdout + result.stderr)
  assert.match(result.ghCalls, /event=push&/)
  assert.match(result.ghCalls, /\.event == "push"/)
})

test('a pre-release waits for the CI run of the pull request', () => {
  const result = runWithCiResult('success', { CI_EVENT: 'pull_request' })
  assert.equal(result.status, 0, result.stdout + result.stderr)
  assert.match(result.ghCalls, /event=pull_request&/)
  assert.match(result.ghCalls, /\.event == "pull_request"/)
  assert.doesNotMatch(result.ghCalls, /event=push/)
})

test('a pre-release still refuses a failed CI run of the pull request', () => {
  const result = runWithCiResult('failure', { CI_EVENT: 'pull_request' })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /refusing to create a release tag/)
})

test('an unknown CI event is refused before anything is asked', () => {
  const result = runWithCiResult('success', { CI_EVENT: 'schedule' })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /CI_EVENT must be push or pull_request/)
  assert.equal(result.ghCalls, '')
})
