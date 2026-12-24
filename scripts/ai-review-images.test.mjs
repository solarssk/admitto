import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { crc32 as referenceCrc32, deflateSync } from 'node:zlib'
import { MAX_BYTES, MAX_IMAGES, SCREENSHOT_PATH, checkScreenshots, crc32, screenshotProblem } from './ai-review-images.mjs'

// Every picture here is built from bytes, so no binary file sits in the repository (the review of the
// pull request that adds this test would otherwise see a file it cannot read). The checksums come from
// zlib, not from the code under test.
const SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex')

function chunk(type, data = Buffer.alloc(0)) {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(referenceCrc32(body))
  return Buffer.concat([length, body, checksum])
}

function header(width, height, { depth = 8, color = 3, method = 0, filtering = 0, interlace = 0 } = {}) {
  const data = Buffer.alloc(13)
  data.writeUInt32BE(width, 0)
  data.writeUInt32BE(height, 4)
  data[8] = depth
  data[9] = color
  data[10] = method
  data[11] = filtering
  data[12] = interlace
  return chunk('IHDR', data)
}

// Rows of a picture: a filter byte, then `bytes` of pixels. The filter bytes are taken in turn from `filters`.
const rowsOf = (height, bytes, filters = [0]) => Buffer.concat(Array.from({ length: height }, (_, row) => Buffer.concat([Buffer.from([filters[row % filters.length]]), Buffer.alloc(bytes, 3)])))

// An 8 bit palette picture, like the screenshots (`palette: null` leaves the palette out). `before` goes in front of the image data and `after` behind the end.
function png({ width = 6, height = 4, head, palette = Buffer.alloc(9, 7), before = [], pixels, after = Buffer.alloc(0), end = true } = {}) {
  const rows = pixels ?? rowsOf(height, width, [2])
  return Buffer.concat([SIGNATURE, header(width, height, head), ...(palette ? [chunk('PLTE', palette)] : []), ...before, chunk('IDAT', deflateSync(rows)), ...(end ? [chunk('IEND')] : []), after])
}

const good = png()

test('crc32 gives the checksum that PNG chunks carry', () => {
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926)
  const noise = Buffer.from(Array.from({ length: 5000 }, (_, i) => (i * 7919 + (i >> 3) * 31) & 0xff))
  assert.equal(crc32(noise), referenceCrc32(noise))
})

test('a PNG of the shape the Wiki screenshots have is accepted', () => {
  assert.equal(screenshotProblem(good), null)
  const extras = [chunk('tRNS', Buffer.from([0, 255])), chunk('pHYs', Buffer.alloc(9)), chunk('sRGB', Buffer.from([0])), chunk('gAMA', Buffer.alloc(4))]
  assert.equal(screenshotProblem(png({ before: extras })), null)
  assert.equal(screenshotProblem(png({ head: { color: 6 }, palette: null, pixels: rowsOf(4, 24) })), null, 'a colour picture with an alpha channel')
  assert.equal(screenshotProblem(png({ head: { depth: 4 }, pixels: rowsOf(4, 3) })), null, 'a 4 bit palette: two pixels to a byte')
  const stream = deflateSync(rowsOf(4, 6))
  const split = Buffer.concat([SIGNATURE, header(6, 4), chunk('PLTE', Buffer.alloc(9)), chunk('IDAT', stream.subarray(0, 5)), chunk('IDAT', stream.subarray(5)), chunk('IEND')])
  assert.equal(screenshotProblem(split), null, 'the image data may come in several chunks')
})

test('a picture of every colour type and bit depth that PNG defines is accepted, with the rows its header promises', () => {
  for (const [color, channels, depths] of [[0, 1, [1, 2, 4, 8, 16]], [2, 3, [8, 16]], [3, 1, [1, 2, 4, 8]], [4, 2, [8, 16]], [6, 4, [8, 16]]]) {
    for (const depth of depths) {
      const bytes = png({ head: { color, depth }, palette: color === 3 ? Buffer.alloc(3) : null, pixels: rowsOf(4, Math.ceil((6 * channels * depth) / 8)) })
      assert.equal(screenshotProblem(bytes), null, `colour type ${color}, bit depth ${depth}`)
    }
  }
})

const refusals = [
  ['a JPEG with the name of a PNG', Buffer.from('ffd8ffe000104a46494600010100000100010000ffdb', 'hex'), /^is not a PNG file$/],
  ['an empty file', Buffer.alloc(0), /^is not a PNG file$/],
  ['nothing but the signature', SIGNATURE, /^does not start with its header$/],
  ['a header that is not first', Buffer.concat([SIGNATURE, chunk('PLTE', Buffer.alloc(9)), header(6, 4), chunk('IEND')]), /^does not start with its header$/],
  ['a wrong checksum in the image data', Buffer.from(good).fill(0xee, good.indexOf('IDAT') + 4, good.indexOf('IDAT') + 5), /^has a wrong checksum in a chunk of type IDAT$/],
  ['a text chunk', png({ before: [chunk('tEXt', Buffer.from('Comment\0hidden'))] }), /^has a chunk of type tEXt, which a screenshot does not need$/],
  ['an EXIF chunk', png({ before: [chunk('eXIf', Buffer.alloc(8))] }), /chunk of type eXIf/],
  ['a private chunk', png({ before: [chunk('prVt', Buffer.alloc(8))] }), /chunk of type prVt/],
  ['a chunk whose type is not letters', png({ before: [chunk('\u0001\u0002\u0003\u0004')] }), /^has a chunk of type unknown, which/],
  ['a pHYs chunk that carries a tenth byte', png({ before: [chunk('pHYs', Buffer.alloc(10))] }), /^has a chunk of the wrong size \(pHYs\)$/],
  ['a palette that is not whole colours', png({ palette: Buffer.alloc(10) }), /^has a chunk of the wrong size \(PLTE\)$/],
  ['a palette of 257 colours', png({ palette: Buffer.alloc(771) }), /\(PLTE\)$/],
  ['a palette with no colour', png({ palette: Buffer.alloc(0) }), /\(PLTE\)$/],
  ['two palettes', png({ before: [chunk('PLTE', Buffer.alloc(9))] }), /^has two PLTE chunks$/],
  ['no image data', Buffer.concat([SIGNATURE, header(6, 4), chunk('PLTE', Buffer.alloc(9)), chunk('IEND')]), /^has no image data$/],
  ['no IEND chunk', png({ end: false }), /^does not end with an IEND chunk$/],
  ['bytes after IEND', png({ after: Buffer.from('MZ-not-part-of-a-picture') }), /^has bytes after its IEND chunk$/],
  ['a second picture after IEND', png({ after: good }), /^has bytes after its IEND chunk$/],
  ['more than 200 KB', Buffer.concat([good, Buffer.alloc(MAX_BYTES)]), /^is \d+ bytes, more than the 204800 allowed$/],
  ['a picture 1801 px wide', png({ width: 1801, pixels: Buffer.alloc(1) }), /^is wider than 1800 px$/],
  ['a picture 6001 px tall', png({ height: 6001, pixels: Buffer.alloc(1) }), /^is taller than 6000 px$/],
  ['a picture with no pixels', png({ width: 0, pixels: Buffer.alloc(1) }), /^has no pixels$/],
  ['an interlaced picture', png({ head: { interlace: 1 } }), /^is interlaced or has a header that PNG does not define$/],
  ['a colour type that does not exist', png({ head: { color: 5 } }), /^is interlaced or has a header that PNG does not define$/],
  ['a bit depth that does not exist', png({ head: { depth: 3 } }), /header that PNG does not define/],
  ['a bit depth that the colour type does not have (a palette at 16 bit)', png({ head: { depth: 16 } }), /header that PNG does not define/],
  ['a bit depth that the colour type does not have (RGB at 4 bit)', png({ head: { color: 2, depth: 4 }, palette: null }), /header that PNG does not define/],
  ['a compression method that does not exist', png({ head: { method: 1 } }), /header that PNG does not define/],
  ['a filter method that does not exist', png({ head: { filtering: 1 } }), /header that PNG does not define/],
  ['a header of 14 bytes', Buffer.concat([SIGNATURE, chunk('IHDR', Buffer.alloc(14)), chunk('PLTE', Buffer.alloc(9)), chunk('IDAT', deflateSync(rowsOf(4, 6))), chunk('IEND')]), /^has a chunk of the wrong size \(IHDR\)$/],
  ['an IEND chunk with a payload', Buffer.concat([good.subarray(0, -12), chunk('IEND', Buffer.alloc(50))]), /^has a chunk of the wrong size \(IEND\)$/],
  ['a gAMA chunk of five bytes', png({ before: [chunk('gAMA', Buffer.alloc(5))] }), /\(gAMA\)$/],
  ['an sRGB chunk of two bytes', png({ before: [chunk('sRGB', Buffer.alloc(2))] }), /\(sRGB\)$/],
  ['an empty tRNS chunk', png({ before: [chunk('tRNS')] }), /\(tRNS\)$/],
  ['a tRNS chunk of 257 bytes', png({ before: [chunk('tRNS', Buffer.alloc(257))] }), /\(tRNS\)$/],
  ['a palette picture with no palette', png({ palette: null }), /^has no palette$/],
  ['a chunk after the image data', Buffer.concat([SIGNATURE, header(6, 4), chunk('PLTE', Buffer.alloc(9)), chunk('IDAT', deflateSync(rowsOf(4, 6))), chunk('pHYs', Buffer.alloc(9)), chunk('IEND')]), /^has a pHYs chunk after its image data$/],
  ['image data in two parts with a chunk between them', (() => { const z = deflateSync(rowsOf(4, 6)); return Buffer.concat([SIGNATURE, header(6, 4), chunk('PLTE', Buffer.alloc(9)), chunk('IDAT', z.subarray(0, 5)), chunk('pHYs', Buffer.alloc(9)), chunk('IDAT', z.subarray(5)), chunk('IEND')]) })(), /after its image data$/],
  ['a filter byte that the format does not define', png({ pixels: rowsOf(4, 6, [0, 0, 5, 0]) }), /^has image data that does not match the size of the picture$/],
  ['filter bytes of 255 on every row', png({ pixels: rowsOf(4, 6, [255]) }), /does not match the size of the picture/],
  ['too few rows of pixels', png({ pixels: rowsOf(4, 6).subarray(1) }), /^has image data that does not match the size of the picture$/],
  ['too many rows of pixels', png({ pixels: Buffer.concat([rowsOf(4, 6), Buffer.from([0])]) }), /^has image data that does not match the size of the picture$/],
  ['image data that is not a zlib stream', Buffer.concat([SIGNATURE, header(6, 4), chunk('PLTE', Buffer.alloc(9)), chunk('IDAT', Buffer.from('any bytes at all')), chunk('IEND')]), /does not match the size of the picture/],
  ['bytes after the end of the zlib stream', Buffer.concat([SIGNATURE, header(6, 4), chunk('PLTE', Buffer.alloc(9)), chunk('IDAT', Buffer.concat([deflateSync(rowsOf(4, 6)), Buffer.from('smuggled')])), chunk('IEND')]), /does not match the size of the picture/],
]

for (const [name, bytes, expected] of refusals) {
  test(`a screenshot is refused for ${name}`, () => {
    assert.match(screenshotProblem(bytes) ?? 'accepted', expected)
  })
}

test('a PNG that is cut anywhere, or changed in any one byte, is refused', () => {
  for (let length = 0; length < good.length; length++) assert.notEqual(screenshotProblem(good.subarray(0, length)), null, `cut after ${length} bytes`)
  for (const mask of [0x01, 0x80, 0xff]) {
    for (let index = 0; index < good.length; index++) {
      const changed = Buffer.from(good)
      changed[index] ^= mask
      assert.notEqual(screenshotProblem(changed), null, `byte ${index} changed by ${mask}`)
    }
  }
})

test('only a lower case file name straight under docs/wiki/assets/ is looked at', () => {
  for (const path of ['docs/wiki/assets/a.png', 'docs/wiki/assets/event-overview-and-settings-1-overview.png', 'docs/wiki/assets/0-a.png']) assert.match(path, SCREENSHOT_PATH, path)
  const elsewhere = ['docs/wiki/assets/A.png', 'docs/wiki/assets/a.PNG', 'docs/wiki/assets/a.png.exe', 'docs/wiki/assets/sub/a.png', 'docs/wiki/assets/../a.png', 'docs/wiki/assets/.png',
    'docs/wiki/assets/-a.png', 'docs/wiki/assets/a b.png', 'docs/wiki/assets/a.png\n', 'docs/wiki/asset/a.png', 'x/docs/wiki/assets/a.png', 'apps/web/src/assets/logo.png',
    'docs/wiki/assets/a.jpg', 'docs/wiki/assets/a.svg', 'docs/wiki/assets/a.png/b']
  for (const path of elsewhere) assert.doesNotMatch(path, SCREENSHOT_PATH, JSON.stringify(path))
})

const sha = (n) => `${'0'.repeat(39)}${n}`
const file = (filename, status, id, extra = {}) => ({ filename, status, sha: id, additions: 0, deletions: 0, changes: 0, ...extra })
const blobs = (entries, calls = []) => async (id) => {
  calls.push(id)
  if (!entries.has(id)) throw new Error('no such blob')
  return entries.get(id)
}

test('checkScreenshots accepts what the bytes allow and says why it refuses the rest', async () => {
  const calls = []
  const store = new Map([[sha(1), good], [sha(2), good], [sha(3), Buffer.from('not a picture')], [sha(4), png({ before: [chunk('tEXt', Buffer.from('a\0b'))] })]])
  const result = await checkScreenshots([
    file('docs/wiki/assets/new-1.png', 'added', sha(1)),
    file('docs/wiki/assets/changed-1.png', 'modified', sha(2)),
    file('docs/wiki/assets/gone-1.png', 'removed', sha(9)),
    file('docs/wiki/assets/fake-1.png', 'added', sha(3)),
    file('docs/wiki/assets/text-1.png', 'added', sha(4)),
    file('docs/wiki/assets/lost-1.png', 'added', sha(5)),
    file('docs/wiki/assets/nowhere-1.png', 'added', 'not-a-blob-id'),
    file('docs/wiki/assets/moved-1.png', 'renamed', sha(1), { previous_filename: 'docs/wiki/assets/old-1.png' }),
    file('apps/web/src/assets/logo.png', 'added', sha(1)),
    file('docs/wiki/assets/sub/deep-1.png', 'added', sha(1)),
    file('docs/wiki/assets/odd-1.png', 'added', sha(1), { patch: '@@ -0,0 +1 @@\n+text' }),
    file('docs/wiki/Home.md', 'modified', sha(1), { patch: '@@ -1 +1 @@' }),
  ], blobs(store, calls))
  assert.deepEqual(result.accepted.sort(), ['docs/wiki/assets/changed-1.png', 'docs/wiki/assets/gone-1.png', 'docs/wiki/assets/new-1.png'])
  assert.equal(result.checked, 2, 'a removed screenshot is accepted without being opened')
  assert.equal(result.removed, 1)
  assert.deepEqual(calls, [sha(1), sha(2), sha(3), sha(4), sha(5)], 'only an added or modified screenshot with no patch is fetched')
  assert.deepEqual(result.refused, [
    { filename: 'docs/wiki/assets/fake-1.png', reason: 'is not a PNG file' },
    { filename: 'docs/wiki/assets/text-1.png', reason: 'has a chunk of type tEXt, which a screenshot does not need' },
    { filename: 'docs/wiki/assets/lost-1.png', reason: 'could not be fetched' },
    { filename: 'docs/wiki/assets/nowhere-1.png', reason: 'has no blob id' },
  ])
})

test('a blob that is too big to read is refused, never cut and then judged', async () => {
  const tooBig = async () => { throw Object.assign(new Error('maxBuffer length exceeded'), { code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' }) }
  const result = await checkScreenshots([file('docs/wiki/assets/huge-1.png', 'added', sha(1))], tooBig)
  assert.deepEqual(result, { accepted: [], checked: 0, removed: 0, refused: [{ filename: 'docs/wiki/assets/huge-1.png', reason: 'is larger than 204800 bytes' }] })
})

test('a pull request with more than 30 screenshots gets 30 of them opened', async () => {
  const calls = []
  const files = Array.from({ length: MAX_IMAGES + 2 }, (_, i) => file(`docs/wiki/assets/page-${i}.png`, 'added', sha(1)))
  const result = await checkScreenshots(files, blobs(new Map([[sha(1), good]]), calls))
  assert.equal(calls.length, MAX_IMAGES)
  assert.equal(result.accepted.length, MAX_IMAGES)
  assert.equal(result.checked, MAX_IMAGES)
  assert.deepEqual(result.refused.map(({ reason }) => reason), Array(2).fill('is one of more than 30 screenshots in this pull request'))
})

// The program, with `gh` replaced by a shell script that serves blobs from files named after their id.
function runProgram(files, args = null, env = {}, { blobSizes = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ai-review-images-'))
  try {
    writeFileSync(join(dir, `${'a'.repeat(40)}.blob`), good)
    for (const [id, size] of Object.entries(blobSizes)) writeFileSync(join(dir, `${id}.blob`), Buffer.alloc(size, 1))
    writeFileSync(join(dir, 'gh'), '#!/bin/sh\necho "gh $*" >> "$DIR/log"\nblob="$DIR/${4##*/}.blob"\n[ -f "$blob" ] || exit 1\ncat "$blob"\n', { mode: 0o755 })
    writeFileSync(join(dir, 'files.json'), JSON.stringify(files))
    const script = fileURLToPath(new URL('./ai-review-images.mjs', import.meta.url))
    const result = spawnSync(process.execPath, [script, ...(args ?? [join(dir, 'files.json'), join(dir, 'result.json')])], {
      encoding: 'utf8', env: { PATH: `${dir}:${process.env.PATH}`, DIR: dir, GITHUB_REPOSITORY: 'maintainer/project', ...env } })
    const read = (name) => { try { return readFileSync(join(dir, name), 'utf8') } catch { return null } }
    return { status: result.status, stdout: result.stdout, stderr: result.stderr, result: JSON.parse(read('result.json') ?? 'null'), log: read('log') }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('run as a program, it asks gh for the raw bytes of each blob and writes the result', () => {
  const big = 'b'.repeat(40)
  const run = runProgram([
    file('docs/wiki/assets/ok-1.png', 'added', 'a'.repeat(40)),
    file('docs/wiki/assets/gone-1.png', 'removed', 'e'.repeat(40)),
    file('docs/wiki/assets/missing-1.png', 'added', 'c'.repeat(40)),
    file('docs/wiki/assets/big-1.png', 'modified', big),
    file('docs/wiki/Home.md', 'modified', 'd'.repeat(40), { patch: '@@' }),
  ], null, {}, { blobSizes: { [big]: MAX_BYTES + 2 } })
  assert.equal(run.status, 0, run.stderr)
  assert.deepEqual(run.result, { accepted: ['docs/wiki/assets/gone-1.png', 'docs/wiki/assets/ok-1.png'], checked: 1, removed: 1 })
  assert.match(run.stdout, /Screenshot docs\/wiki\/assets\/missing-1\.png is not accepted: it could not be fetched\./)
  assert.match(run.stdout, /Screenshot docs\/wiki\/assets\/big-1\.png is not accepted: it is larger than 204800 bytes\./)
  assert.match(run.stdout, /1 screenshot passed the format and size check\./)
  assert.match(run.log, new RegExp(`^gh api -H Accept: application/vnd\\.github\\.raw\\+json repos/maintainer/project/git/blobs/${'a'.repeat(40)}$`, 'm'))
  assert.equal(run.log.split('\n').filter(Boolean).length, 3, 'one call per screenshot, none for the Markdown file')
})

// The "Fetch the PR diff" step of the live workflow, run for real under bash on copies of the repository's
// own scripts and jq files, with `gh` replaced by a script that serves a fixed list of files and blobs.
const workflow = readFileSync(new URL('../.github/workflows/ai-review.yml', import.meta.url), 'utf8')
const diffStep = workflow.split('      - name: Fetch the PR diff\n')[1].split('        run: |\n')[1].split('\n')
  .reduce((lines, line) => (lines.done || (line !== '' && !line.startsWith('          ')) ? { ...lines, done: true } : { ...lines, text: [...lines.text, line.slice(10)] }), { text: [], done: false })
  .text.join('\n')
const hasJq = spawnSync('jq', ['--version']).status === 0

function runDiffStep(files, blobs = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ai-review-diff-step-'))
  try {
    for (const folder of ['bin', 'blobs', 'scripts', '.github/ai-review']) mkdirSync(join(dir, folder), { recursive: true })
    for (const path of ['scripts/ai-review-images.mjs', '.github/ai-review/docs-only.jq', '.github/ai-review/build-diff.jq']) cpSync(fileURLToPath(new URL(`../${path}`, import.meta.url)), join(dir, path))
    for (const [id, bytes] of Object.entries(blobs)) writeFileSync(join(dir, 'blobs', id), bytes)
    writeFileSync(join(dir, 'files.json'), JSON.stringify(files))
    writeFileSync(join(dir, 'bin/gh'), '#!/bin/sh\ncase "$*" in\n  *"/pulls/7/files"*) jq -c ".[]" "$DIR/files.json";;\n  *"git/blobs/"*) [ -f "$DIR/blobs/${4##*/}" ] && cat "$DIR/blobs/${4##*/}" || exit 1;;\n  "pr view"*) printf "A description";;\n  *) echo "unexpected gh call: $*" >&2; exit 1;;\nesac\n', { mode: 0o755 })
    const result = spawnSync('bash', ['-c', diffStep], { cwd: dir, encoding: 'utf8',
      env: { PATH: `${join(dir, 'bin')}:${process.env.PATH}`, DIR: dir, GITHUB_REPOSITORY: 'maintainer/project', GITHUB_OUTPUT: join(dir, 'output'), PR_NUMBER: '7', GH_TOKEN: 'x' } })
    const outputs = Object.fromEntries(readFileSync(join(dir, 'output'), 'utf8').split('\n').filter(Boolean).map((line) => line.split(/=(.*)/s).slice(0, 2)))
    return { status: result.status, stderr: result.stderr, stdout: result.stdout, outputs, diff: readFileSync(join(dir, '.ai-review/pr.diff'), 'utf8') }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const text = (filename, status = 'modified') => file(filename, status, sha(7), { patch: '@@ -1 +1 @@\n-a\n+b', additions: 1, deletions: 1, changes: 2 })
const shot = (name, id = 'a'.repeat(40)) => file(`docs/wiki/assets/${name}.png`, 'added', id)

test('the diff step approves a Wiki change with checked screenshots by path, and a change with code through the model', { skip: !hasJq }, () => {
  const wiki = runDiffStep([text('docs/wiki/05-Create-an-Event.md'), text('CHANGELOG.md'), shot('create-an-event-1-dialog'), file('docs/wiki/assets/old-1.png', 'removed', sha(3))], { ['a'.repeat(40)]: good })
  assert.equal(wiki.status, 0, wiki.stderr)
  assert.match(wiki.stdout, /1 screenshot passed the format and size check\./)
  assert.deepEqual(wiki.outputs, { images: '2', docs_only: 'true' }, 'the screenshots of the change: one checked and one removed')
  assert.match(wiki.diff, /b\/docs\/wiki\/assets\/old-1\.png\n\(screenshot removed\)\n/)
  assert.match(wiki.diff, /b\/docs\/wiki\/assets\/create-an-event-1-dialog\.png\n\(screenshot PNG: a script checked its format and size/)
  assert.doesNotMatch(wiki.diff, /UNAVAILABLE/)
  const removal = runDiffStep([text('docs/wiki/Home.md'), file('docs/wiki/assets/old-1.png', 'removed', sha(3))])
  assert.deepEqual(removal.outputs, { images: '1', docs_only: 'true' }, 'a change that only removes a screenshot still names it')
  const mixed = runDiffStep([text('apps/web/src/a.ts'), shot('create-an-event-1-dialog')], { ['a'.repeat(40)]: good })
  assert.deepEqual(mixed.outputs, { images: '1', docs_only: 'false' }, 'code still goes to the model, and its screenshot is not unreadable')
})

test('the diff step is stopped after ten minutes, so a hanging GitHub call fails the review instead of holding it', () => {
  assert.match(workflow, /- name: Fetch the PR diff\n {8}id: diff\n {8}timeout-minutes: 10\n/)
})

test('the diff step keeps every screenshot the check does not accept unreadable', { skip: !hasJq }, () => {
  const blobsOf = { ['a'.repeat(40)]: good, ['b'.repeat(40)]: Buffer.from('<script>alert(1)</script>') }
  for (const [name, files] of [
    ['a file that is not a PNG', [text('docs/wiki/Home.md'), shot('fake-1', 'b'.repeat(40))]],
    ['a blob that cannot be fetched', [text('docs/wiki/Home.md'), shot('lost-1', 'c'.repeat(40))]],
    ['a PNG outside docs/wiki/assets/', [text('docs/wiki/Home.md'), file('apps/web/src/assets/logo.png', 'added', 'a'.repeat(40))]],
    ['a PNG in a sub-folder', [text('docs/wiki/Home.md'), file('docs/wiki/assets/sub/a-1.png', 'added', 'a'.repeat(40))]],
    ['a screenshot with upper case letters in its name', [text('docs/wiki/Home.md'), file('docs/wiki/assets/Event-1.png', 'added', 'a'.repeat(40))]],
  ]) {
    const run = runDiffStep(files, blobsOf)
    assert.equal(run.status, 0, `${name}: ${run.stderr}`)
    assert.equal(run.outputs.unavailable, 'true', name)
    assert.equal(run.outputs.docs_only, 'false', name)
    assert.match(run.diff, /UNAVAILABLE/, name)
  }
  const fake = runDiffStep([shot('fake-1', 'b'.repeat(40))], blobsOf)
  assert.match(fake.stdout, /Screenshot docs\/wiki\/assets\/fake-1\.png is not accepted: it is not a PNG file\./)
})

test('run as a program with nothing to look at, it writes an empty result and says nothing', () => {
  const run = runProgram([file('apps/web/src/a.ts', 'modified', 'a'.repeat(40), { patch: '@@' })])
  assert.equal(run.status, 0, run.stderr)
  assert.deepEqual(run.result, { accepted: [], checked: 0, removed: 0 })
  assert.equal(run.stdout, '')
  assert.equal(run.log, null, 'gh is not called')
})

test('run as a program, it refuses a call it does not understand', () => {
  for (const [args, env] of [[[], {}], [['only-one-argument'], {}], [null, { GITHUB_REPOSITORY: 'not a repository' }]]) {
    const run = runProgram([], args, env)
    assert.equal(run.status, 1)
    assert.match(run.stderr, /^Usage: /)
    assert.equal(run.result, null)
  }
})
