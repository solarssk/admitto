// Decides which files without a patch of a pull request count as readable for the AI review.
//
// GitHub sends no patch for a PNG, so the diff builder marks it UNAVAILABLE and the review can never
// approve the pull request. A screenshot is let through here when its bytes pass `screenshotProblem`.
// The path only picks the files to look at, the bytes decide, so a pull request cannot hide a file by
// choosing its name. What a picture shows is not checked: the approval says so.
//
// GitHub sends no patch for a renamed file that did not change, and counts no changed lines for a binary
// file that did, and it reports no file mode, so "renamed, 0 changes" proves nothing. A rename counts as
// unchanged only when the head commit has, at the new path, the very entry (file mode and blob) that the
// base commit has at the old one (`unchangedRenames`).
import { execFile } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { inflateSync } from 'node:zlib'

export const SCREENSHOT_PATH = /^docs\/wiki\/assets\/[a-z0-9][a-z0-9-]*\.png$/
export const MAX_BYTES = 200 * 1024
export const MAX_WIDTH = 1800
export const MAX_HEIGHT = 6000
export const MAX_IMAGES = 30

const SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex')
const BLOB_TOO_BIG = 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
const BLOB_ID = /^[0-9a-f]{40}$/
// One record of `git ls-tree -z`: "<mode> <type> <blob id>", a tab, then the path (which may hold any character).
const TREE_ENTRY = /^(\d+) \w+ ([0-9a-f]{40})\t(.*)$/s

// The chunks a screenshot may have, each with the least and the most data it may carry. A text, EXIF or
// private chunk, or a known chunk with extra data, could hold any bytes that a picture does not need.
// The image data (IDAT) is checked as a whole in `pixelsProblem`.
const CHUNK_SIZES = new Map([
  ['IHDR', [13, 13]], ['PLTE', [3, 768]], ['tRNS', [1, 256]], ['pHYs', [9, 9]], ['sRGB', [1, 1]], ['gAMA', [4, 4]], ['IEND', [0, 0]],
])
// A colour type with its number of channels and the bit depths that the format allows for it.
const COLOR_TYPES = new Map([[0, [1, [1, 2, 4, 8, 16]]], [2, [3, [8, 16]]], [3, [1, [1, 2, 4, 8]]], [4, [2, [8, 16]]], [6, [4, [8, 16]]]])

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let value = n
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
  return value >>> 0
})

/** The CRC-32 that every PNG chunk ends with. Written out because `zlib.crc32` is missing in older Node. */
export function crc32(bytes) {
  let crc = 0xffffffff
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

// A chunk type comes from the file, so it is shown only when it is four letters.
const nameOf = (type) => (/^[A-Za-z]{4}$/.test(type) ? type : 'unknown')

function readChunks(png) {
  const chunks = []
  let offset = SIGNATURE.length
  while (offset < png.length) {
    if (offset + 12 > png.length) return { problem: 'is cut off' }
    const length = png.readUInt32BE(offset)
    const type = png.toString('latin1', offset + 4, offset + 8)
    const end = offset + 12 + length
    if (end > png.length) return { problem: 'is cut off' }
    if (png.readUInt32BE(end - 4) !== crc32(png.subarray(offset + 4, end - 4))) return { problem: `has a wrong checksum in a chunk of type ${nameOf(type)}` }
    chunks.push({ type, data: png.subarray(offset + 8, end - 4) })
    offset = end
    if (type === 'IEND') break
  }
  return offset < png.length ? { problem: 'has bytes after its IEND chunk' } : { chunks }
}

function chunkSizeProblem(type, data) {
  const sizes = CHUNK_SIZES.get(type)
  if (!sizes) return type === 'IDAT' ? null : `has a chunk of type ${nameOf(type)}, which a screenshot does not need`
  const whole = type !== 'PLTE' || data.length % 3 === 0 // a palette is made of whole colours
  return whole && data.length >= sizes[0] && data.length <= sizes[1] ? null : `has a chunk of the wrong size (${type})`
}

// After the first IDAT only more IDAT and the IEND may follow, and a picture with a palette needs its palette.
function orderProblem(chunks) {
  const first = chunks.findIndex(({ type }) => type === 'IDAT')
  if (first === -1) return 'has no image data'
  const late = chunks.slice(first).find(({ type }) => type !== 'IDAT' && type !== 'IEND')
  if (late) return `has a ${late.type} chunk after its image data`
  return chunks[0].data[9] === 3 && !chunks.some(({ type }) => type === 'PLTE') ? 'has no palette' : null
}

function chunksProblem(chunks) {
  if (chunks[0]?.type !== 'IHDR') return 'does not start with its header'
  if (chunks.at(-1).type !== 'IEND') return 'does not end with an IEND chunk'
  const seen = new Set()
  for (const { type, data } of chunks) {
    const problem = chunkSizeProblem(type, data)
    if (problem) return problem
    if (type !== 'IDAT' && seen.has(type)) return `has two ${type} chunks`
    seen.add(type)
  }
  return orderProblem(chunks)
}

function readHeader(ihdr) {
  return { width: ihdr.readUInt32BE(0), height: ihdr.readUInt32BE(4), depth: ihdr[8], color: ihdr[9], compression: ihdr[10], filter: ihdr[11], interlace: ihdr[12] }
}

function headerProblem({ width, height, depth, color, compression, filter, interlace }) {
  if (width < 1 || height < 1) return 'has no pixels'
  if (width > MAX_WIDTH) return `is wider than ${MAX_WIDTH} px`
  if (height > MAX_HEIGHT) return `is taller than ${MAX_HEIGHT} px`
  const plain = COLOR_TYPES.get(color)?.[1].includes(depth) && compression === 0 && filter === 0 && interlace === 0
  return plain ? null : 'is interlaced or has a header that PNG does not define'
}

// The image data must be one complete zlib stream that unpacks to exactly the rows the header promises,
// each row starting with a filter byte that the format defines (0 to 4). Otherwise a file could be a PNG
// in shape and carry any bytes in its image data. The cap on the output keeps a hostile stream from
// filling the runner's memory; without it the answer is the same, only later.
function pixelsProblem({ width, height, depth, color }, chunks) {
  const stride = Math.ceil((width * COLOR_TYPES.get(color)[0] * depth) / 8) + 1
  const expected = height * stride
  const stream = Buffer.concat(chunks.filter(({ type }) => type === 'IDAT').map(({ data }) => data))
  const wrong = 'has image data that does not match the size of the picture'
  try {
    const { buffer, engine } = inflateSync(stream, { info: true, maxOutputLength: expected })
    const filters = Array.from({ length: height }, (_, row) => buffer[row * stride])
    return buffer.length === expected && engine.bytesWritten === stream.length && filters.every((kind) => kind <= 4) ? null : wrong
  } catch {
    return wrong
  }
}

/** Why a file is not an acceptable screenshot (a sentence that continues "it"), or null when it is one. */
export function screenshotProblem(png) {
  if (png.length > MAX_BYTES) return `is ${png.length} bytes, more than the ${MAX_BYTES} allowed`
  if (!png.subarray(0, SIGNATURE.length).equals(SIGNATURE)) return 'is not a PNG file'
  const { chunks, problem } = readChunks(png)
  const listed = problem ?? chunksProblem(chunks)
  if (listed) return listed
  const header = readHeader(chunks[0].data)
  return headerProblem(header) ?? pixelsProblem(header, chunks)
}

async function blobProblem(sha, fetchBlob) {
  if (!BLOB_ID.test(sha ?? '')) return 'has no blob id'
  let bytes
  try {
    bytes = await fetchBlob(sha)
  } catch (error) {
    return error?.code === BLOB_TOO_BIG ? `is larger than ${MAX_BYTES} bytes` : 'could not be fetched'
  }
  return screenshotProblem(bytes)
}

/**
 * The renamed files that GitHub sent no patch for and that did not change: the head commit has, at the new
 * path, the very entry (file mode and blob id) that the base commit has at the old path. `readTrees()`
 * resolves to `{ base, head }`, a Map from each path of the two commits to "<mode> <blob id>", and is called
 * once, only when a rename needs it. A path that is missing on either side counts as changed.
 */
async function unchangedRenames(files, readTrees) {
  const renamed = files.filter(({ status, patch }) => status === 'renamed' && patch === undefined)
  if (renamed.length === 0) return []
  const { base, head } = await readTrees()
  return renamed.filter(({ filename, previous_filename: was }) => base.has(was) && base.get(was) === head.get(filename)).map(({ filename }) => filename)
}

/**
 * `files` is the answer of the "list pull request files" API, `fetchBlob(sha)` resolves to the bytes of a
 * file and `readTrees()` to the files of the two commits (see `unchangedRenames`). Returns the names that
 * count as readable (`accepted`), how many were opened (`checked`), how many were removed (`removed`: nothing
 * is left to hide, so they are accepted unopened), the renamed files that did not change (`unchanged`) and
 * why the others were refused. Only a file with no patch is looked at: one that has a patch is a text, and
 * the reviewer reads it. A renamed screenshot is opened like a new one, unless it did not change.
 */
export async function checkScreenshots(files, fetchBlob, readTrees = async () => ({ base: new Map(), head: new Map() })) {
  const unchanged = await unchangedRenames(files, readTrees)
  const same = new Set(unchanged)
  const screenshots = files.filter(({ filename, patch }) => patch === undefined && SCREENSHOT_PATH.test(filename))
  const removed = screenshots.filter(({ status }) => status === 'removed').map(({ filename }) => filename)
  const accepted = [...removed]
  const opening = screenshots.filter(({ status, filename }) => status === 'added' || status === 'modified' || (status === 'renamed' && !same.has(filename)))
  const refused = []
  for (const [index, { filename, sha }] of opening.entries()) {
    const problem = index < MAX_IMAGES ? await blobProblem(sha, fetchBlob) : `is one of more than ${MAX_IMAGES} screenshots in this pull request`
    if (problem) refused.push({ filename, reason: problem })
    else accepted.push(filename)
  }
  return { accepted, checked: opening.length - refused.length, removed: removed.length, unchanged, refused }
}

const run = promisify(execFile)

// The raw bytes of a blob. One byte more than the limit is read, so a larger file is refused and never cut.
const fetchWithGh = (repository) => async (sha) => (await run('gh', ['api', '-H', 'Accept: application/vnd.github.raw+json', `repos/${repository}/git/blobs/${sha}`],
  { encoding: 'buffer', maxBuffer: MAX_BYTES + 1, timeout: 30_000 })).stdout

// The entry ("<mode> <blob id>") of every file in the checked-out base commit, by path. A path from the pull
// request never reaches git: it is only looked up in this list. When git fails, no rename can be shown to be unchanged.
async function readBaseTree() {
  try {
    const { stdout } = await run('git', ['ls-tree', '-r', '-z', '--full-tree', 'HEAD'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 60_000 })
    const entries = new Map()
    for (const record of stdout.split('\0')) {
      const found = TREE_ENTRY.exec(record)
      if (found) entries.set(found[3], `${found[1]} ${found[2]}`)
    }
    return entries
  } catch {
    console.log('The files of the base commit could not be read, so a renamed file stays unreadable.')
    return new Map()
  }
}

// The same for the head commit, through the API: the workflow does not check out the pull request. A list that
// GitHub cut short would hide files, so it counts as unreadable too.
async function readHeadTree(repository, headSha) {
  try {
    if (!BLOB_ID.test(headSha ?? '')) throw new Error('no head commit')
    const { stdout } = await run('gh', ['api', `repos/${repository}/git/trees/${headSha}?recursive=1`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 60_000 })
    const { tree, truncated } = JSON.parse(stdout)
    if (truncated) throw new Error('cut short')
    return new Map(tree.filter(({ type }) => type !== 'tree').map(({ path, mode, sha }) => [path, `${mode} ${sha}`]))
  } catch {
    console.log('The files of the head commit could not be read, so a renamed file stays unreadable.')
    return new Map()
  }
}

async function main(args, env) {
  const [filesPath, resultPath] = args
  if (!filesPath || !resultPath || !/^[\w.-]+\/[\w.-]+$/.test(env.GITHUB_REPOSITORY ?? '')) {
    console.error('Usage: GITHUB_REPOSITORY=owner/name HEAD_SHA=<head commit> node scripts/ai-review-images.mjs <files.json> <result.json>')
    return 1
  }
  const readTrees = async () => {
    const [base, head] = await Promise.all([readBaseTree(), readHeadTree(env.GITHUB_REPOSITORY, env.HEAD_SHA)])
    return { base, head }
  }
  const { accepted, checked, removed, unchanged, refused } = await checkScreenshots(JSON.parse(readFileSync(filesPath, 'utf8')), fetchWithGh(env.GITHUB_REPOSITORY), readTrees)
  writeFileSync(resultPath, JSON.stringify({ accepted, checked, removed, unchanged }))
  for (const { filename, reason } of refused) console.log(`Screenshot ${filename} is not accepted: it ${reason}.`)
  if (checked > 0) console.log(`${checked} screenshot${checked === 1 ? '' : 's'} passed the format and size check.`)
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main(process.argv.slice(2), process.env)
