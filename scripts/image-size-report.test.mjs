import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const script = fileURLToPath(new URL('./image-size-report.sh', import.meta.url))

// A stand-in for `docker`: `run` prints what FAKE_LEFTOVERS holds, `image inspect` prints FAKE_SIZE, `save` prints some bytes.
const FAKE_DOCKER = `#!/usr/bin/env bash
case "$1" in
  run) printf '%s' "$FAKE_LEFTOVERS" ;;
  image) echo "$FAKE_SIZE" ;;
  save) head -c 4096 /dev/zero ;;
esac
`

function run({ leftovers = '', size = 1_000_000_000, baselines, budget, platform = 'linux/amd64' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'admitto-image-size-'))
  try {
    const docker = join(dir, 'docker')
    writeFileSync(docker, FAKE_DOCKER)
    chmodSync(docker, 0o755)
    const baselineFile = join(dir, 'baseline.json')
    if (baselines !== undefined) {
      writeFileSync(baselineFile, JSON.stringify({ version: 1, ...(budget ? { budget_percent: budget } : {}), baselines }))
    }
    const summary = join(dir, 'summary.md')
    writeFileSync(summary, '')
    const result = spawnSync('bash', [script], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${dir}:${process.env.PATH}`,
        IMAGE_REF: 'ghcr.io/example/admitto@sha256:abc',
        PLATFORM: platform,
        BASELINE_FILE: baselineFile,
        GITHUB_STEP_SUMMARY: summary,
        FAKE_LEFTOVERS: leftovers,
        FAKE_SIZE: String(size),
      },
    })
    return { ...result, summary: readFileSync(summary, 'utf8') }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('an image with GeoIP build leftovers fails and names them', () => {
  const result = run({ leftovers: '/app/node_modules/ip-location-api/tmp\n/app/x/GeoLite2-City-Locations-en.csv\n' })
  assert.equal(result.status, 1, result.stdout + result.stderr)
  assert.match(result.stdout, /::error::.*leftovers.*ip-location-api\/tmp.*GeoLite2-City-Locations-en\.csv/)
})

test('a clean image with no baseline reports both sizes and says there is nothing to compare with', () => {
  const result = run({ size: 1_048_576 })
  assert.equal(result.status, 0, result.stdout + result.stderr)
  assert.match(result.summary, /Image size, linux\/amd64/)
  assert.match(result.summary, /Unpacked.*\| 1048576 \| 1\.0 \|/)
  assert.match(result.summary, /Compressed.*\| 53 \| 0.0 \|/)
  assert.match(result.summary, /No baseline is set for linux\/amd64/)
  assert.doesNotMatch(result.stdout, /::warning::/)
})

test('growth within the budget is quiet', () => {
  const result = run({ size: 1_050_000_000, baselines: { 'linux/amd64': { unpacked_bytes: 1_000_000_000 } } })
  assert.equal(result.status, 0, result.stdout + result.stderr)
  assert.match(result.summary, /Baseline for linux\/amd64: 1000000000 bytes, budget 10%/)
  assert.doesNotMatch(result.stdout, /::warning::/)
})

test('growth past the budget is a warning, not a failure', () => {
  const result = run({ size: 1_200_000_000, baselines: { 'linux/amd64': { unpacked_bytes: 1_000_000_000 } } })
  assert.equal(result.status, 0, result.stdout + result.stderr)
  assert.match(result.stdout, /::warning::The linux\/amd64 image is 1200000000 bytes unpacked, more than 10% over its baseline of 1000000000 bytes/)
})

test('a platform is compared only with its own baseline, and the budget can be set', () => {
  const baselines = { 'linux/amd64': { unpacked_bytes: 100 } }
  const other = run({ size: 1_200_000_000, platform: 'linux/arm64', baselines })
  assert.equal(other.status, 0)
  assert.doesNotMatch(other.stdout, /::warning::/)
  assert.match(other.summary, /No baseline is set for linux\/arm64/)

  const tight = run({ size: 1_030_000_000, baselines: { 'linux/amd64': { unpacked_bytes: 1_000_000_000 } }, budget: 2 })
  assert.match(tight.stdout, /::warning::.*more than 2% over/)
})

test('a baseline file that is not JSON is the same as none', () => {
  const dir = mkdtempSync(join(tmpdir(), 'admitto-image-size-bad-'))
  try {
    const docker = join(dir, 'docker')
    writeFileSync(docker, FAKE_DOCKER)
    chmodSync(docker, 0o755)
    const bad = join(dir, 'baseline.json')
    writeFileSync(bad, '{not json')
    const summary = join(dir, 'summary.md')
    writeFileSync(summary, '')
    const result = spawnSync('bash', [script], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, IMAGE_REF: 'x', PLATFORM: 'linux/amd64', BASELINE_FILE: bad, GITHUB_STEP_SUMMARY: summary, FAKE_LEFTOVERS: '', FAKE_SIZE: '5' },
    })
    assert.equal(result.status, 0, result.stdout + result.stderr)
    assert.match(readFileSync(summary, 'utf8'), /No baseline is set/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
