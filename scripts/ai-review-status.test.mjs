import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  CREDENTIAL, STATUS_MARKER, buildFacts, createApi, describeShape, diffCoverage, diffSections, findComment, githubRequest,
  renderStatus, reviewTimedOut, runCli, summarizeExecution, upsertComment,
} from './ai-review-status.mjs'

const workspace = '/home/runner/work/project/project'
const head = 'a'.repeat(40)
const base = 'b'.repeat(40)
const numbered = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => `${from + i}\ttext`).join('\n')
const read = (id, input, content, extra = {}) => [
  { type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Read', input }] } },
  { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content, ...extra }] } },
]
const diffText = [
  'EXCLUDED FROM THIS REVIEW (lockfiles; covered by dependency-review and Snyk): package-lock.json', '',
  'diff --git a/src/a.ts b/src/a.ts', ...Array.from({ length: 40 }, (_, i) => `+a ${i}`), '',
  'diff --git a/src/b.ts b/src/b.ts', ...Array.from({ length: 60 }, (_, i) => `+b ${i}`), '',
  'diff --git a/img/x.png b/img/x.png', 'UNAVAILABLE: GitHub returned no patch for this file', '',
].join('\n')
// 4 and 42 are the first lines of the two sections: the EXCLUDED line and a blank one come first.
// A log of the shape summarizeExecution returns, for the tests that build one by hand.
const logOf = (over = {}) => ({ model: 'm', otherModels: [], offeredExtra: [], turns: 1, durationMs: 1000, opened: [], outside: 0, ranges: [], results: 1,
  unmatched: 0, unmeasured: 0, tools: [], otherTools: [], unmeasurable: false, ...over })
const facts = (over = {}) => ({
  state: 'approved', detail: '', timeoutMinutes: 15, now: Date.UTC(2026, 9, 7, 14, 3), trigger: 'pull_request_target',
  server: 'https://github.com', repository: 'maintainer/project', number: '7', head, base, baseRef: 'main',
  runId: 123, attempt: 1, prRuns: 2, dayRuns: 11, perPrLimit: 6, dailyLimit: 80,
  files: { count: 16, additions: 640, deletions: 210, excluded: ['package-lock.json'] }, ...over,
})

test('the execution log gives the model, the turns and what the reviewer read, from its tool calls', () => {
  const events = [
    { type: 'system', subtype: 'init', model: 'claude-test-model' },
    ...read('t1', { file_path: `${workspace}/.ai-review/pr.diff`, limit: 30 }, numbered(1, 30)),
    ...read('t2', { file_path: '.ai-review/pr.diff', offset: 31 }, numbered(31, 50)),
    ...read('t3', { file_path: `${workspace}/AGENTS.md` }, numbered(1, 5)),
    ...read('t4', { file_path: `${workspace}/AGENTS.md` }, numbered(1, 5)),
    ...read('t5', { file_path: `${workspace}/.ai-review/pr-notes.md` }, numbered(1, 2)),
    ...read('t6', { file_path: '/etc/passwd' }, numbered(1, 2)),
    ...read('t7', { file_path: `${workspace}/missing.ts` }, 'File does not exist', { is_error: true }),
    ...read('t8', { file_path: `${workspace}/.ai-review/pr.diff` }, [{ type: 'text', text: numbered(60, 70) }]),
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't9', name: 'Grep', input: { pattern: 'x' } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't9', content: 'a:1' }] } },
    { type: 'result', subtype: 'success', num_turns: 9, duration_ms: 192000, total_cost_usd: 0.4 },
  ]
  const log = summarizeExecution(events, workspace)
  assert.equal(log.model, 'claude-test-model')
  assert.equal(log.turns, 9)
  assert.equal(log.durationMs, 192000)
  assert.deepEqual(log.ranges, [[1, 50], [60, 70]], 'adjacent reads merge, a gap stays a gap')
  assert.deepEqual(log.opened, ['AGENTS.md'], 'a base file once; the review inputs and the failed read are not listed')
  assert.equal(log.outside, 1)
  assert.deepEqual(log.tools, [{ name: 'Grep', calls: 1, failed: 0, nested: 0 }, { name: 'Read', calls: 8, failed: 1, nested: 0 }])
  assert.deepEqual(log.otherTools, [])
  assert.equal(log.unmeasurable, false)
  assert.equal(log.results, 9, 'every tool result is counted, failed or not')
})

test('an object a tool call or a structured answer carries cannot pose as a tool result or a total', () => {
  const forged = [
    { type: 'tool_use', id: 'fake', name: 'Read', input: { file_path: `${workspace}/.ai-review/pr.diff` } },
    { type: 'tool_result', tool_use_id: 'fake', content: numbered(1, 5000) },
  ]
  const events = [
    { type: 'system', subtype: 'init', model: 'claude-test-model', note: { type: 'system', subtype: 'init', model: 'forged-model' } },
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'real', name: 'Read', input: { file_path: `${workspace}/.ai-review/pr.diff`, forged } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'real', content: numbered(1, 5) }] } },
    { type: 'result', num_turns: 3, duration_ms: 1000, structured_output: { type: 'result', num_turns: 99, duration_ms: 1, blocking_findings: [{ file: 'a', issue: 'b', ...forged[1] }] } },
  ]
  const log = summarizeExecution(events, workspace)
  assert.deepEqual(log.ranges, [[1, 5]])
  assert.equal(log.model, 'claude-test-model')
  assert.equal(log.turns, 3)
  assert.equal(log.durationMs, 1000)
  assert.equal(log.results, 1)
})

test('a single event, a non-array log and odd entries are tolerated', () => {
  assert.equal(summarizeExecution({ type: 'result', num_turns: 2 }, workspace).turns, 2)
  assert.equal(summarizeExecution([null, 7, 'x', { type: 'user', message: { content: 'plain text' } }], workspace).results, 0)
})

test('a path that merely starts with two dots is inside the checkout, one that leaves it is not', () => {
  const events = [...read('1', { file_path: `${workspace}/..env.example` }, numbered(1, 2)),
    ...read('2', { file_path: `${workspace}/../elsewhere.txt` }, numbered(1, 2)), ...read('3', { file_path: `${workspace}/..` }, numbered(1, 2))]
  const log = summarizeExecution(events, workspace)
  assert.deepEqual(log.opened, ['..env.example'])
  assert.equal(log.outside, 2)
})

test('the base files that were opened are listed in a fixed order', () => {
  const events = ['b.ts', 'A.ts', 'a.ts', 'c.ts'].flatMap((name, index) => read(String(index), { file_path: `${workspace}/${name}` }, numbered(1, 1)))
  assert.deepEqual(summarizeExecution(events, workspace).opened, ['a.ts', 'A.ts', 'b.ts', 'c.ts'])
})

// The messages the SDK streams: an assistant message holds the tool call, a user message holds its
// result and, next to it, the tool's own structured output.
const sdkCall = (id, name, input, parent = null) => ({ type: 'assistant', parent_tool_use_id: parent,
  message: { content: [{ type: 'tool_use', id, name, input }] } })
const sdkResult = (id, content, structured, extra = {}) => ({ type: 'user', parent_tool_use_id: null,
  message: { content: [{ type: 'tool_result', tool_use_id: id, content, ...extra }] }, tool_use_result: structured })
const diffFile = `${workspace}/.ai-review/pr.diff`

test('a Read is measured from the tool\'s structured result, even when the text has no line numbers', () => {
  const events = [sdkCall('a', 'Read', { file_path: diffFile }),
    sdkResult('a', 'plain text without any numbers', { type: 'text', file: { filePath: diffFile, startLine: 1, numLines: 600, totalLines: 1500, truncatedByTokenCap: true } }),
    sdkCall('b', 'Read', { file_path: diffFile, offset: 601, limit: 500 }),
    sdkResult('b', 'still no numbers', { type: 'text', file: { startLine: 601, numLines: 500, totalLines: 1500 } })]
  const log = summarizeExecution(events, workspace)
  assert.deepEqual(log.ranges, [[1, 1100]], 'a file cut to its first page is counted as the page it was')
  assert.equal(log.unmeasured, 0)
  assert.equal(log.unmeasurable, false)
  const camel = summarizeExecution([sdkCall('c', 'Read', { file_path: diffFile }),
    { ...sdkResult('c', 'x', undefined), toolUseResult: { type: 'text', file: { startLine: 5, numLines: 3, totalLines: 9 } } }], workspace)
  assert.deepEqual(camel.ranges, [[5, 7]], 'the transcript spelling of the field is understood too')
})

test('a Read that cannot be measured is said to be unmeasurable, never counted as zero lines read', () => {
  const log = summarizeExecution([sdkCall('a', 'Read', { file_path: diffFile }), sdkResult('a', 'no numbers at all', undefined)], workspace)
  assert.deepEqual(log.ranges, [])
  assert.equal(log.unmeasured, 1)
  assert.equal(log.unmeasurable, true)
  const two = summarizeExecution([{ type: 'assistant', message: { content: [
    { type: 'tool_use', id: 'x', name: 'Read', input: { file_path: diffFile } }, { type: 'tool_use', id: 'y', name: 'Read', input: { file_path: diffFile, offset: 50 } }] } },
  { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'x', content: numbered(1, 3) }, { type: 'tool_result', tool_use_id: 'y', content: numbered(50, 52) }] },
    tool_use_result: { type: 'text', file: { startLine: 999, numLines: 999, totalLines: 999 } } }], workspace)
  assert.deepEqual(two.ranges, [[1, 3], [50, 52]], 'one structured result for two tool results belongs to neither')
})

test('lines of the diff that a content search printed are counted, and a search that cannot be measured is flagged', () => {
  const grep = (id, input, content, structured) => [sdkCall(id, 'Grep', input), sdkResult(id, content, structured)]
  const single = summarizeExecution(grep('a', { pattern: 'x', path: '.ai-review/pr.diff', output_mode: 'content' }, '7:+a\n8-ctx\n--\n20:+b'), workspace)
  assert.deepEqual(single.ranges, [[7, 8], [20, 20]])
  const structured = summarizeExecution(grep('b', { pattern: 'x', path: diffFile, output_mode: 'content' }, 'ignored', { mode: 'content', content: '3:+c' }), workspace)
  assert.deepEqual(structured.ranges, [[3, 3]])
  const named = summarizeExecution(grep('c', { pattern: 'x', output_mode: 'content' },
    `.ai-review/pr.diff:11:+x\n./.ai-review/pr.diff-12-ctx\n${diffFile}:13:+y\nsrc/other.ts:99:+z`), workspace)
  assert.deepEqual(named.ranges, [[11, 13]], 'only the diff\'s lines count when the search covered more')
  assert.deepEqual(summarizeExecution(grep('d', { pattern: 'x', path: '.ai-review/pr.diff' }, '.ai-review/pr.diff'), workspace).ranges, [], 'a list of files shows no lines')
  const blind = summarizeExecution(grep('e', { pattern: 'x', path: '.ai-review/pr.diff', output_mode: 'content', '-n': false }, '+some text\n+more'), workspace)
  assert.equal(blind.unmeasurable, true)
  assert.equal(summarizeExecution(grep('f', { pattern: 'x', path: 'src', output_mode: 'content' }, 'a.ts:1:x'), workspace).unmeasurable, false)
})

test('tools are counted by name, with failures, and calls inside a subagent are kept apart', () => {
  const events = [sdkCall('r1', 'Read', { file_path: diffFile }), sdkResult('r1', numbered(1, 5), { file: { startLine: 1, numLines: 5, totalLines: 5 } }),
    sdkCall('r2', 'Read', { file_path: `${workspace}/missing.ts` }), sdkResult('r2', 'does not exist', undefined, { is_error: true }),
    sdkCall('ag', 'Agent', { prompt: 'look' }),
    sdkCall('n1', 'Bash', { command: 'cat x' }, 'ag'), { ...sdkResult('n1', 'out', undefined), parent_tool_use_id: 'ag' },
    sdkCall('n2', 'Read', { file_path: diffFile }, 'ag'), { ...sdkResult('n2', numbered(1, 400), { file: { startLine: 1, numLines: 400, totalLines: 400 } }), parent_tool_use_id: 'ag' },
    sdkResult('ag', 'the subagent report', undefined),
    sdkResult('ghost', 'a result nobody asked for', undefined)]
  const log = summarizeExecution(events, workspace)
  assert.deepEqual(log.tools.map(({ name, calls, failed, nested }) => [name, calls, failed, nested]),
    [['Agent', 1, 0, 0], ['Bash', 1, 0, 1], ['Read', 3, 1, 1]])
  assert.deepEqual(log.otherTools.map((tool) => tool.name), ['Agent', 'Bash'])
  assert.deepEqual(log.ranges, [[1, 5]], 'what the subagent read is not what the reviewer was shown')
  assert.equal(log.unmeasurable, true)
  assert.equal(log.unmatched, 1)
  const again = summarizeExecution([sdkCall('d', 'Read', { file_path: diffFile }), sdkCall('d', 'Read', { file_path: diffFile })], workspace)
  assert.equal(again.tools[0].calls, 1, 'the same tool call is not counted twice')
  assert.equal(summarizeExecution([{ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'z', input: {} }] } }], workspace).tools[0].name, 'unknown')
})

test('the status says which tools were used and warns when they were not the three on offer', () => {
  const events = [sdkCall('ag', 'Agent', { prompt: 'look' }), sdkResult('ag', 'report', undefined),
    sdkCall('r', 'Read', { file_path: `${workspace}/AGENTS.md` }), sdkResult('r', numbered(1, 4), { file: { startLine: 1, numLines: 4, totalLines: 4 } })]
  const log = summarizeExecution(events, workspace)
  const coverage = { ...diffCoverage(diffSections(diffText), log.ranges), atLeast: log.unmeasurable }
  const body = renderStatus(facts({ log, coverage }))
  assert.match(body, /\| \*\*Tools\*\* \| `Agent` 1, `Read` 1 \|/)
  assert.match(body, /\| \*\*Coverage\*\* \| saw at least 0 of 102 diff lines \(0%\), 0 of 2 files in full; 1 base-branch file opened \|/)
  assert.match(body, /⚠️ The reviewer used tools beyond Read, Grep and Glob \(`Agent` 1\)\. The workflow offers only those three/)
  assert.match(body, /⚠️ The reviewer's own reads cover 0 of 102 diff lines\. The rest may have been seen through the other tools/)
  assert.match(body, /<summary>2 files not covered by its own reads<\/summary>/)
  const sub = summarizeExecution([sdkCall('r', 'Read', { file_path: diffFile }, 'ag'), { ...sdkResult('r', numbered(1, 3), undefined), parent_tool_use_id: 'ag' }], workspace)
  assert.match(renderStatus(facts({ log: sub })), /\| \*\*Tools\*\* \| `Read` 1; 1 call ran inside a subagent \|/)
  assert.doesNotMatch(renderStatus(facts({ log: logOf() })), /Tools/, 'no tool calls, no row')
})

test('the table header has names, not an empty bar', () => {
  assert.match(renderStatus(facts({ log: logOf() })), /\n\| Item \| Detail \|\n\|:--\|:--\|\n/)
})

test('an approval that rests on a partly seen diff says so, and a complete one does not', () => {
  const partial = { ...diffCoverage(diffSections(diffText), [[1, 70]]), atLeast: false }
  const approved = renderStatus(facts({ log: logOf({ ranges: [[1, 70]] }), coverage: partial }))
  assert.match(approved, /⚠️ The reviewer saw 67 of 102 diff lines \(65%\), so this approval says little about the 1 file it did not read in full\. Review it yourself\./)
  const none = { ...diffCoverage(diffSections(diffText), []), atLeast: false }
  assert.match(renderStatus(facts({ log: logOf(), coverage: none })), /saw 0 of 102 diff lines \(0%\), so this approval says little about the 2 files it did not read in full\. Review them yourself\./)
  const full = { ...diffCoverage(diffSections(diffText), [[1, 200]]), atLeast: false }
  assert.doesNotMatch(renderStatus(facts({ log: logOf(), coverage: full })), /so this approval says little/)
  assert.doesNotMatch(renderStatus(facts({ state: 'findings', log: logOf(), coverage: partial })), /so this approval says little/, 'a review that found something needs no such warning')
  assert.doesNotMatch(renderStatus(facts({ log: logOf(), coverage: 'unknown' })), /so this approval says little/)
})

test('buildFacts marks a coverage as "at least" when the reviewer used something it cannot be measured through', () => withWorkspace((dir) => {
  writeFileSync(join(dir, '.ai-review/pr.diff'), diffText)
  const eventsOf = (name) => [sdkCall('t', name, name === 'Read' ? { file_path: join(dir, '.ai-review/pr.diff') } : {}),
    sdkResult('t', numbered(1, 10), name === 'Read' ? { file: { startLine: 1, numLines: 10, totalLines: 108 } } : undefined)]
  for (const [name, atLeast] of [['Read', false], ['Agent', true]]) {
    writeFileSync(join(dir, 'log.json'), JSON.stringify(eventsOf(name)))
    const result = buildFacts(runnerEnv(dir, { STATUS_STATE: 'approved', CLAUDE_EXECUTION_FILE: join(dir, 'log.json') }), 0)
    assert.equal(result.coverage.atLeast, atLeast, name)
  }
}))

test('a helper model that billed tokens is named next to the main one', () => {
  const events = [{ type: 'system', subtype: 'init', model: 'claude-main' },
    { type: 'result', num_turns: 3, modelUsage: { 'claude-main': { inputTokens: 5 }, 'claude-helper': { inputTokens: 2 }, 'claude-a-helper': {} } }]
  const log = summarizeExecution(events, workspace)
  assert.deepEqual(log.otherModels, ['claude-a-helper', 'claude-helper'])
  assert.match(renderStatus(facts({ log })), /\| \*\*Reviewer\*\* \| Claude, `claude-main`, also `claude-a-helper`, `claude-helper`, 3 turns \|/)
  const alone = summarizeExecution([events[0], { type: 'result', modelUsage: { 'claude-main': {} } }], workspace)
  assert.deepEqual(alone.otherModels, [])
  assert.doesNotMatch(renderStatus(facts({ log: alone })), /also/)
  assert.deepEqual(summarizeExecution([{ type: 'result', modelUsage: 'odd' }], workspace).otherModels, [])
})

test('a log whose tool results match no tool call says that instead of claiming there were none', () => {
  const log = summarizeExecution([sdkResult('x', 'orphan', undefined), sdkResult('y', 'orphan', undefined)], workspace)
  assert.equal(log.results, 0)
  assert.equal(log.unmatched, 2)
  assert.match(renderStatus(facts({ log, coverage: 'unknown' })), /\| \*\*Coverage\*\* \| not available, 2 tool results in the execution log could not be matched to a tool call \|/)
  assert.match(renderStatus(facts({ log: logOf({ results: 0 }), coverage: 'unknown' })), /not available, the execution log has no tool results/)
})

test('a result with no call behind it makes the figure a minimum even when other results matched', () => {
  const events = [sdkCall('a', 'Read', { file_path: diffFile }), sdkResult('a', 'plain', { file: { startLine: 1, numLines: 10, totalLines: 108 } }),
    sdkResult('ghost', 'a result nobody asked for', undefined)]
  const log = summarizeExecution(events, workspace)
  assert.equal(log.results, 1)
  assert.equal(log.unmatched, 1)
  assert.equal(log.unmeasurable, true)
  const coverage = { ...diffCoverage(diffSections(diffText), log.ranges), atLeast: log.unmeasurable }
  assert.match(renderStatus(facts({ log, coverage })), /saw at least 8 of 102 diff lines/)
  assert.equal(summarizeExecution(events.slice(0, 2), workspace).unmeasurable, false, 'the same log without the orphan is exact')
})

test('the tool that carries the structured answer is listed but is not a tool beyond the three', () => {
  const events = [sdkCall('r', 'Read', { file_path: diffFile }), sdkResult('r', numbered(1, 5), { file: { startLine: 1, numLines: 5, totalLines: 5 } }),
    sdkCall('s', 'StructuredOutput', { verdict: 'approve' }), sdkResult('s', 'Structured output provided successfully', undefined)]
  const log = summarizeExecution(events, workspace)
  assert.deepEqual(log.otherTools, [])
  assert.equal(log.unmeasurable, false)
  const body = renderStatus(facts({ log }))
  assert.match(body, /\| \*\*Tools\*\* \| `Read` 1, `StructuredOutput` 1 \|/)
  assert.doesNotMatch(body, /beyond Read, Grep and Glob/)
})

test('a session that was offered more than the three tools is warned about, one that was not is not', () => {
  const init = (tools) => ({ type: 'system', subtype: 'init', model: 'm', tools })
  const wide = summarizeExecution([init(['Task', 'Read', 'Bash', 'Grep', 'Glob', 'StructuredOutput', 'Task', 7])], workspace)
  assert.deepEqual(wide.offeredExtra, ['Bash', 'Task'], 'sorted, once each, only names')
  assert.match(renderStatus(facts({ log: wide })), /⚠️ The reviewer's session was offered tools beyond Read, Grep and Glob \(`Bash`, `Task`\)\. The workflow is meant to allow only those three, so check the tool flags of the model step in ai-review\.yml\./)
  const narrow = summarizeExecution([init(['Glob', 'Grep', 'Read', 'StructuredOutput'])], workspace)
  assert.deepEqual(narrow.offeredExtra, [])
  assert.doesNotMatch(renderStatus(facts({ log: narrow })), /was offered tools/)
  assert.deepEqual(summarizeExecution([{ type: 'system', subtype: 'init', model: 'm' }], workspace).offeredExtra, [], 'a log without the list says nothing')
  const many = summarizeExecution([init(Array.from({ length: 10 }, (_, i) => `Tool${i}`))], workspace)
  assert.match(renderStatus(facts({ log: many })), /\(`Tool0`, .*`Tool7`, and 2 more\)/)
  assert.doesNotMatch(renderStatus(facts({ state: 'failed', detail: 'timeout', log: narrow })), /was offered tools/)
})

test('a session that did not run in dontAsk mode is warned about, one that did is not', () => {
  const init = (permissionMode) => ({ type: 'system', subtype: 'init', model: 'm', ...(permissionMode ? { permissionMode } : {}) })
  const loose = summarizeExecution([init('default')], workspace)
  assert.equal(loose.permissionMode, 'default')
  assert.match(renderStatus(facts({ log: loose })), /⚠️ The reviewer's session ran in permission mode `default`, not `dontAsk`, so a read outside the checkout was not refused outright\. Check the permission flag of the model step in ai-review\.yml\./)
  assert.doesNotMatch(renderStatus(facts({ log: summarizeExecution([init('dontAsk')], workspace) })), /permission mode/)
  assert.doesNotMatch(renderStatus(facts({ log: summarizeExecution([init(null)], workspace) })), /permission mode/, 'a log without the mode says nothing')
  assert.match(renderStatus(facts({ log: summarizeExecution([init('`x`|y')], workspace) })), /permission mode `x  y`, not/, 'the mode is shown as clean text')
})

test('the shape of the log is described without any of its content', () => {
  const secret = 'a-secret-that-must-never-be-printed'
  const events = [
    { type: 'system', subtype: 'init', model: 'm', permissionMode: 'dontAsk', tools: ['Read', 'Grep', 'Glob', 'Bash', 'Read', 'mcp__server__tool', `${secret} and spaces`, 7],
      mcp_servers: [{ name: 'server', status: 'connected' }, { name: `${secret} and spaces`, status: '::error::x' }, null] },
    { type: 'assistant', message: { content: [{ type: 'text', text: secret }, { type: 'tool_use', id: 'a', name: 'Read', input: { file_path: secret } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'a', content: secret }] }, tool_use_result: { file: {} } },
    { type: 'assistant', parent_tool_use_id: 'ag', message: { content: [{ type: 'tool_use', id: 'b', name: 'Read', input: {} }] } },
    { type: 'user', parent_tool_use_id: 'ag', message: { content: [{ type: 'tool_result', tool_use_id: 'b', content: 'x' }] } },
    { type: 'user', message: { content: 'a plain text message' } },
    { type: 'x'.repeat(60), subtype: '::error::injected', message: { content: [{ type: '::warning::x' }, null] } },
    { type: 'result', subtype: 'success' }, null, 'odd',
  ]
  const lines = describeShape(events)
  assert.equal(lines[0], 'events: ?/? 1, assistant 2, result/success 1, system/init 1, user 3')
  assert.equal(lines[1], 'content blocks: ? 2, text 1, tool_result 2, tool_use 2')
  assert.equal(lines[2], "events with a tool result: 2, of which with the tool's structured answer: 1")
  assert.equal(lines[3], 'events that belong to a subagent: 2')
  assert.equal(lines[4], 'tools offered at the start: ?, Bash, Glob, Grep, mcp__server__tool, Read')
  assert.equal(lines[5], 'permission mode at the start: dontAsk')
  assert.equal(lines[6], 'mcp servers at the start: ?/?, ?/?, server/connected')
  assert.doesNotMatch(lines.join('\n'), /secret|::error|::warning|spaces|plain text/)
  assert.deepEqual(describeShape([]).slice(-3), ['tools offered at the start: not in the log', 'permission mode at the start: not in the log', 'mcp servers at the start: not in the log'])
  assert.equal(describeShape([{ type: 'system', subtype: 'init', mcp_servers: [] }]).at(-1), 'mcp servers at the start: none')
  assert.equal(describeShape({ type: 'result' })[0], 'events: result 1')
  assert.equal(describeShape('odd')[0], 'events: none')
  const many = describeShape([{ type: 'system', subtype: 'init', tools: Array.from({ length: 45 }, (_, i) => `tool${i}`) }]).at(-3)
  assert.match(many, /^tools offered at the start: tool0, tool1, .* and 5 more$/)
  assert.equal(describeShape(Array.from({ length: 30 }, (_, i) => ({ type: `kind${i}` })))[0].split(', ').length, 20, 'at most twenty kinds are listed')
})

test('the model is taken from an assistant message when the log has no init event', () => {
  const log = summarizeExecution([{ type: 'assistant', message: { model: 'claude-other', content: [] } }], workspace)
  assert.equal(log.model, 'claude-other')
  assert.equal(log.turns, null)
  assert.deepEqual(log.ranges, [])
})

test('a Read result in the older arrow format and one without numbers are both understood', () => {
  const events = [
    ...read('a', { file_path: `${workspace}/.ai-review/pr.diff` }, '    10→x\n    11→y'),
    ...read('b', { file_path: `${workspace}/.ai-review/pr.diff` }, 'File content exceeds the maximum'),
  ]
  assert.deepEqual(summarizeExecution(events, workspace).ranges, [[10, 11]])
})

test('a header without a new file name is not a section', () => {
  assert.deepEqual(diffSections('diff --git a/x\n+1\ndiff --git a/y b/y\n+2\n').map(({ file }) => file), ['y'])
})

test('the diff is cut into file sections, and a patch line can never fake a header', () => {
  const sections = diffSections(`${diffText}\n+diff --git a/fake b/fake\n`)
  assert.deepEqual(sections.map(({ file, start, end, unavailable }) => [file, start, end, unavailable]), [
    ['src/a.ts', 3, 43, false], ['src/b.ts', 45, 105, false], ['img/x.png', 107, 110, true],
  ], 'the fake header is a line of the last section, so there are still three sections')
})

test('coverage counts the lines read per file and leaves a file without a patch out', () => {
  const coverage = diffCoverage(diffSections(diffText), [[1, 43], [45, 60]])
  assert.deepEqual(coverage.files.map(({ file, covered, total }) => [file, covered, total]),
    [['src/a.ts', 41, 41], ['src/b.ts', 16, 61]])
  assert.equal(coverage.total, 102)
  assert.equal(coverage.covered, 57)
  assert.equal(coverage.complete, 1)
})

test('a step that ran out of time is told from a plain failure', () => {
  const run = { outcome: 'failure', startedAt: 1000, timeoutMinutes: 15 }
  assert.equal(reviewTimedOut({ ...run, now: 1000 + 900 }), true)
  assert.equal(reviewTimedOut({ ...run, now: 1000 + 120 }), false)
  assert.equal(reviewTimedOut({ ...run, now: 5000, outcome: 'success' }), false)
  assert.equal(reviewTimedOut({ ...run, now: 5000, outcome: 'skipped' }), false)
  assert.equal(reviewTimedOut({ ...run, now: 5000, startedAt: null }), false)
})

test('every state renders its heading, the marker, the commit and no em dash', () => {
  const states = ['reviewing', 'approved', 'findings', 'docs-only', 'too-large', 'unreadable', 'budget', 'no-provider',
    'codex-clean', 'codex-findings', 'failed', 'codex-error', 'withheld', 'stale', 'cancelled']
  for (const state of states) {
    const body = renderStatus(facts({ state, findingCount: 1, findingFiles: ['src/a.ts'], codexResultId: '9', codexResultKind: 'review' }))
    assert.ok(body.startsWith(`${STATUS_MARKER}\n## `), state)
    assert.match(body, /\[`aaaaaaa`\]\(https:\/\/github\.com\/maintainer\/project\/commit\/a{40}\)/, state)
    assert.doesNotMatch(body, /—|–/, `${state} must not use dashes of the long kind`)
  }
  assert.match(renderStatus(facts({ state: 'nonsense' })), /state this comment does not know/)
})

test('the table carries commit, size, reviewer, coverage, run and budget', () => {
  const log = summarizeExecution([{ type: 'system', subtype: 'init', model: 'claude-test-model' },
    ...read('1', { file_path: `${workspace}/.ai-review/pr.diff` }, numbered(1, 70)),
    ...read('2', { file_path: `${workspace}/AGENTS.md` }, numbered(1, 3)),
    { type: 'result', num_turns: 9, duration_ms: 192000 }], workspace)
  const body = renderStatus(facts({ log, coverage: diffCoverage(diffSections(diffText), log.ranges) }))
  assert.match(body, /\| \*\*Commit\*\* \| .* on `main` \(`bbbbbbb`\)/)
  assert.match(body, /\| \*\*Changes\*\* \| 16 files, \+640 -210; lockfiles left out: `package-lock\.json` \|/)
  assert.match(body, /\| \*\*Reviewer\*\* \| Claude, `claude-test-model`, 9 turns, 3 min 12 s \|/)
  assert.match(body, /\| \*\*Coverage\*\* \| saw 67 of 102 diff lines \(65%\), 1 of 2 files in full; 1 base-branch file opened \|/)
  assert.match(body, /\| \*\*Tools\*\* \| `Read` 2 \|/)
  assert.match(body, /\| \*\*Run\*\* \| \[run 123\]\(https:\/\/github\.com\/maintainer\/project\/actions\/runs\/123\), attempt 1 \|/)
  assert.match(body, /\| \*\*Budget\*\* \| earlier attempts: this PR 2 of 6, today 11 of 80 \|/)
  assert.match(body, /<summary>1 file not read in full<\/summary>\n\n- `src\/b\.ts` \(42% read\)/)
  assert.match(body, /<summary>Base-branch files the reviewer opened \(1\)<\/summary>\n\n- `AGENTS\.md`/)
  assert.match(body, /Updated 2026-10-07 14:03 UTC/)
})

test('a manual re-run is not counted, and a missing log shows no coverage', () => {
  const body = renderStatus(facts({ attempt: 2, state: 'docs-only' }))
  assert.match(body, /not counted, this is a manual re-run/)
  assert.doesNotMatch(body, /Coverage/)
  assert.match(body, /Reviewer\*\* \| none, approved by a path rule/)
  assert.match(renderStatus(facts({ log: logOf(), coverage: 'unknown' })), /not available, the execution log has no tool results/)
})

test('screenshots are named in the changes row and in the documentation-only outcome, and only when there are some', () => {
  const shots = (screenshots, over = {}, removedScreenshots = 0) => facts({ files: { count: 16, additions: 640, deletions: 210, excluded: [], screenshots, removedScreenshots }, ...over })
  assert.match(renderStatus(shots(3)), /\| \*\*Changes\*\* \| 16 files, \+640 -210; 3 screenshots checked for format and size only \|/)
  assert.match(renderStatus(shots(1)), /; 1 screenshot checked for format and size only \|/)
  assert.match(renderStatus(shots(2, { state: 'docs-only' })), /Every changed file is documentation \(Markdown under `docs\/` or `CHANGELOG\.md`\) or a Wiki screenshot, so no model reviewed it\./)
  assert.match(renderStatus(shots(0, { state: 'docs-only' }, 2)), /\) or a Wiki screenshot, so no model reviewed it\./, 'a change that only removes screenshots')
  assert.doesNotMatch(renderStatus(shots(0, { state: 'docs-only' }, 2)), /checked for format and size only/)
  for (const state of ['docs-only', 'approved']) {
    assert.doesNotMatch(renderStatus(shots(0, { state })), /screenshot/i)
    assert.doesNotMatch(renderStatus(facts({ state })), /screenshot/i, 'facts from before the image check existed')
  }
})

test('every failure says what happened and what to do about it', () => {
  const text = (over) => renderStatus(facts(over))
  assert.match(text({ state: 'failed', detail: 'timeout' }), /did not finish within 15 minutes and was stopped.*earlier approval of this commit was withdrawn.*comment `\/ai-review`/s)
  assert.match(text({ state: 'failed', detail: 'missing_execution_file' }), /CI problem and not a quota or login problem.*open the run log/s)
  assert.match(text({ state: 'failed', detail: 'publication_error' }), /could not be published because a GitHub request failed, so this run posted nothing new/)
  assert.doesNotMatch(text({ state: 'failed', detail: 'publication_error' }), /withdrawn/, 'an approval may still stand after a failed call')
  assert.match(text({ state: 'no-provider', claudeReason: 'usage_limit', codexReason: 'trigger_not_configured' }),
    /usage limit.*a new token does not reset it.*Then comment `\/ai-review`/s)
  assert.match(text({ state: 'no-provider', claudeReason: 'authentication' }), /claude setup-token.*CLAUDE_CODE_OAUTH_TOKEN/s)
  assert.match(text({ state: 'no-provider', claudeReason: 'not_configured' }), /add the `CLAUDE_CODE_OAUTH_TOKEN` secret/)
  assert.match(text({ state: 'no-provider', claudeReason: 'account_on_hold' }), /Resolve it in the Claude account/)
  assert.match(text({ state: 'no-provider', claudeReason: 'overloaded' }), /service problem.*within minutes/s)
  assert.match(text({ state: 'budget', detail: 'this PR has used its 6 automated review attempts' }),
    /used up \(this PR has used its 6.*review the diff yourself.*bypasses the budget/s)
  assert.match(text({ state: 'codex-error', claudeReason: 'rate_limit', codexReason: 'connector_setup_or_api_error' }), /Codex fallback failed \(`connector_setup_or_api_error`\).*Wait until the limit resets/s)
  assert.match(text({ state: 'withheld' }), /looked like it contained a credential.*open the run log/s)
  assert.match(text({ state: 'cancelled' }), /cancelled with `\/ai-review cancel`/)
  assert.match(text({ state: 'too-large' }), /Split the PR/)
  assert.match(text({ state: 'unreadable' }), /no readable diff/)
  assert.match(text({ state: 'stale' }), /changed while this review ran/)
})

test('a reason code and a budget sentence are shown inside a clean span or as clean text', () => {
  const body = renderStatus(facts({ state: 'failed', detail: 'odd`reason|x' }))
  assert.match(body, /\(`odd reason x`\)/)
  assert.match(renderStatus(facts({ state: 'no-provider', claudeReason: 'usage_limit', codexReason: 'trigger_not_configured' })),
    /Claude unavailable \(`usage_limit`\); Codex fallback: `trigger_not_configured`/)
  assert.match(renderStatus(facts({ state: 'budget', detail: 'used `up` | now' })), /\(used up now\)/)
})

test('the Codex fallback links to its result', () => {
  const body = renderStatus(facts({ state: 'codex-clean', claudeReason: 'usage_limit', codexResultId: '42', codexResultKind: 'comment' }))
  assert.match(body, /\(https:\/\/github\.com\/maintainer\/project\/pull\/7#issuecomment-42\)/)
  assert.match(renderStatus(facts({ state: 'codex-findings', claudeReason: 'usage_limit', codexResultId: '42', codexResultKind: 'review' })), /#pullrequestreview-42/)
  assert.match(renderStatus(facts({ state: 'codex-findings', codexResultId: 'x' })), /the connector result/)
})

test('a pull request that is reviewed by dispatch is told to dispatch again, not to comment', () => {
  const body = renderStatus(facts({ state: 'failed', detail: 'timeout', trigger: 'workflow_dispatch' }))
  assert.match(body, /\*\*What to do:\*\* start \*\*Actions, AI review, Run workflow\*\* with this PR number\./)
  assert.doesNotMatch(body, /`\/ai-review`/)
})

test('text that came from a tool call is shown only inside a clean code span', () => {
  const log = logOf({ model: 'm|odel`', opened: ['a`b|c\nd.ts', `${'x'.repeat(150)}.ts`], outside: 2 })
  const body = renderStatus(facts({ log }))
  assert.match(body, /- `a b c d\.ts`/)
  assert.match(body, /`x{99}…`/)
  assert.match(body, /`m odel`/)
  assert.match(body, /opened 2 paths outside the repository checkout/)
  const many = renderStatus(facts({ log: { ...log, opened: Array.from({ length: 25 }, (_, i) => `f${i}.ts`) } }))
  assert.match(many, /and 5 more/)
  const partial = diffCoverage(Array.from({ length: 20 }, (_, i) => ({ file: `p${i}.ts`, start: i * 10 + 1, end: i * 10 + 5 })), [])
  assert.match(renderStatus(facts({ log, coverage: partial })), /and 5 more/)
})

test('something that looks like a credential is never posted, and never changes what the review decided', () => {
  const secret = `ghp_${'a'.repeat(30)}`
  const body = renderStatus(facts({ log: logOf({ opened: [secret] }) }))
  assert.doesNotMatch(body, /ghp_/)
  assert.match(body, /## ✅ AI review: approved/, 'the review was posted as an approval: the status must not say otherwise')
  assert.match(body, /Some details were left out because they looked like a credential\./)
  assert.doesNotMatch(body, /nothing approved|withdrawn/)
  const branch = renderStatus(facts({ baseRef: secret }))
  assert.doesNotMatch(branch, /ghp_/)
  assert.match(branch, /on base `bbbbbbb`/, 'the branch name is dropped, the rest of the commit cell stays')
  const worst = renderStatus(facts({ repository: `maintainer/${secret}` }))
  assert.doesNotMatch(worst, /ghp_/)
  assert.match(worst, /## ✅ AI review: approved\n\nThe details of this status looked like they contained a credential, so they were not posted\. The review itself is unaffected/)
  assert.doesNotMatch(worst, /nothing approved/)
  assert.match(renderStatus(facts({ state: 'findings', baseRef: secret })), /## 💬 AI review: comments, not approved/)
})

test('the credential pattern is the one the review step applies to the review body', () => {
  assert.equal(CREDENTIAL.source, /grep -Eq '([^']+)' "\$BODY"/.exec(workflow)[1])
})

function fakeRequest(comments) {
  const calls = []
  const request = async (token, method, path, body) => {
    calls.push({ token, method, path, body })
    if (method === 'GET' && path.startsWith('/repos/maintainer/project/issues/7/comments')) {
      const page = Number(/[?&]page=(\d+)/.exec(path)[1])
      return comments.slice((page - 1) * 100, page * 100)
    }
    return { id: 99, html_url: 'https://example.test/c/99' }
  }
  return { request, calls }
}

test('the status comment is created once and then edited in place', async () => {
  const target = { repository: 'maintainer/project', number: '7', marker: STATUS_MARKER, body: 'new' }
  const bot = { id: 5, user: { login: 'github-actions[bot]' }, body: `${STATUS_MARKER}\nold` }
  const fresh = fakeRequest([{ id: 1, user: { login: 'github-actions[bot]' }, body: 'another comment' },
    { id: 2, user: { login: 'someone' }, body: `${STATUS_MARKER} pasted by a person` }])
  await upsertComment(createApi('t', fresh.request), target)
  assert.deepEqual(fresh.calls.at(-1), { token: 't', method: 'POST', path: '/repos/maintainer/project/issues/7/comments', body: { body: 'new' } })
  const existing = fakeRequest([bot])
  await upsertComment(createApi('t', existing.request), target)
  assert.deepEqual(existing.calls.at(-1), { token: 't', method: 'PATCH', path: '/repos/maintainer/project/issues/comments/5', body: { body: 'new' } })
  assert.equal((await findComment(createApi('t', existing.request), target)).id, 5)
  const before = existing.calls.length
  assert.equal((await findComment(createApi('t', existing.request), { ...target, comments: [bot] })).id, 5)
  assert.equal(existing.calls.length, before, 'a list that the caller already has is not fetched again')
})

test('the comment list is read page by page and a bad answer is an error', async () => {
  const filler = Array.from({ length: 100 }, (_, i) => ({ id: i + 10, user: { login: 'someone' }, body: 'x' }))
  const paged = fakeRequest([...filler, { id: 500, user: { login: 'github-actions[bot]' }, body: STATUS_MARKER }])
  const found = await findComment(createApi('t', paged.request), { repository: 'maintainer/project', number: '7', marker: STATUS_MARKER })
  assert.equal(found.id, 500)
  assert.equal(paged.calls.length, 2)
  await assert.rejects(createApi('t', async () => ({ not: 'a list' })).list('/x'), /is not a list/)
  await assert.rejects(createApi('t', async () => filler).list('/x'), /longer than 20 pages/)
  await assert.rejects(findComment(createApi('t', paged.request), { repository: 'bad repo', number: '7', marker: 'm' }), /Invalid pull request reference/)
  await assert.rejects(findComment(createApi('t', paged.request), { repository: 'maintainer/project', number: '0', marker: 'm' }), /Invalid/)
})

test('the real request sends the token, tolerates an empty answer and names a failure', async () => {
  const original = globalThis.fetch
  const sent = []
  try {
    globalThis.fetch = async (url, options) => {
      sent.push([url, options.method, options.headers.Authorization, options.body])
      return { ok: true, text: async () => '{"id":2}' }
    }
    assert.deepEqual(await githubRequest('tok', 'POST', '/repos/o/r/issues/1/comments', { body: 'x' }), { id: 2 })
    assert.deepEqual(sent[0], ['https://api.github.com/repos/o/r/issues/1/comments', 'POST', 'Bearer tok', '{"body":"x"}'])
    globalThis.fetch = async () => ({ ok: true, text: async () => '' })
    assert.deepEqual(await githubRequest('tok', 'POST', '/repos/o/r/actions/runs/1/rerun'), {})
    globalThis.fetch = async () => ({ ok: false, status: 403 })
    await assert.rejects(githubRequest('tok', 'GET', '/repos/o/r/pulls/1'),
      (error) => error.status === 403 && /GitHub GET \/repos\/o\/r\/pulls\/1 failed with 403/.test(error.message))
  } finally {
    globalThis.fetch = original
  }
})

async function withWorkspace(callback) {
  const dir = mkdtempSync(join(tmpdir(), 'ai-review-status-'))
  try {
    mkdirSync(join(dir, '.ai-review'))
    return await callback(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function runnerEnv(dir, over = {}) {
  return { GITHUB_WORKSPACE: dir, GITHUB_REPOSITORY: 'maintainer/project', GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '1',
    PR_NUMBER: '7', HEAD_SHA: head, BASE_SHA: base, BASE_REF: 'main', EVENT_NAME: 'pull_request_target',
    PR_RUNS: '2', DAY_RUNS: '11', PER_PR_LIMIT: '6', DAILY_LIMIT: '80', GITHUB_OUTPUT: join(dir, 'output'), ...over }
}

test('the facts are read from the files the workflow leaves in the workspace', () => withWorkspace((dir) => {
  writeFileSync(join(dir, '.ai-review/files.json'), JSON.stringify([{ filename: 'a', additions: 3, deletions: 1 }, { filename: 'b', additions: 2 }]))
  writeFileSync(join(dir, '.ai-review/pr.diff'), diffText)
  writeFileSync(join(dir, 'log.json'), JSON.stringify([{ type: 'system', subtype: 'init', model: 'm' },
    ...read('1', { file_path: `${dir}/.ai-review/pr.diff` }, numbered(1, 50)), { type: 'result', num_turns: 2 }]))
  const result = buildFacts(runnerEnv(dir, { STATUS_STATE: 'findings', CLAUDE_EXECUTION_FILE: join(dir, 'log.json'),
    STRUCTURED: JSON.stringify({ blocking_findings: [{ file: 'a.ts', issue: 'x' }, { file: 'a.ts', issue: 'y' }, { file: 'b.ts', issue: 'z' }] }) }), 0)
  assert.deepEqual(result.files, { count: 2, additions: 5, deletions: 1, excluded: ['package-lock.json'], screenshots: 0, removedScreenshots: 0 })
  assert.equal(result.log.model, 'm')
  assert.equal(result.coverage.covered, 41 + 6)
  assert.equal(result.findingCount, 3)
  assert.deepEqual(result.findingFiles, ['a.ts', 'b.ts'])
  assert.equal(result.runId, 123)
  assert.equal(result.prRuns, 2)
}))

test('the screenshots counted come from the result of the image check, and are 0 when that is missing or odd', () => withWorkspace((dir) => {
  writeFileSync(join(dir, '.ai-review/files.json'), JSON.stringify([{ filename: 'docs/wiki/assets/a-1.png' }]))
  const counts = () => { const { screenshots, removedScreenshots } = buildFacts(runnerEnv(dir, { STATUS_STATE: 'approved' }), 0).files; return [screenshots, removedScreenshots] }
  assert.deepEqual(counts(), [0, 0], 'no result file')
  for (const [content, expected] of [[{ accepted: ['docs/wiki/assets/a-1.png'], checked: 3, removed: 2 }, [3, 2]], [{ checked: '3', removed: null }, [0, 0]], [{ checked: -1.5 }, [0, 0]], [{ removed: 4 }, [0, 4]], ['not json{', [0, 0]], ['null', [0, 0]]]) {
    writeFileSync(join(dir, '.ai-review/images.json'), typeof content === 'string' ? content : JSON.stringify(content))
    assert.deepEqual(counts(), expected, JSON.stringify(content))
  }
}))

test('missing, unreadable or odd inputs give a smaller comment, never an error', () => withWorkspace((dir) => {
  writeFileSync(join(dir, 'broken.json'), '{not json')
  const result = buildFacts(runnerEnv(dir, { STATUS_STATE: 'failed', CLAUDE_EXECUTION_FILE: join(dir, 'broken.json'), STRUCTURED: 'nope', PR_RUNS: '', GITHUB_RUN_ID: 'x' }), 0)
  assert.equal(result.files, null)
  assert.equal(result.log, null)
  assert.equal(result.coverage, null)
  assert.equal(result.findingCount, 0)
  assert.equal(result.prRuns, null)
  assert.equal(result.runId, null)
  assert.equal(buildFacts(runnerEnv(dir, { STATUS_STATE: 'failed', CLAUDE_EXECUTION_FILE: join(dir, 'absent.json') }), 0).log, null)
  assert.equal(buildFacts(runnerEnv(dir, { STATUS_STATE: 'failed', STRUCTURED: '{"verdict":"approve"}' }), 0).findingCount, 0)
}))

test('a log with tool calls but no tool results does not claim the diff was unread', () => withWorkspace((dir) => {
  writeFileSync(join(dir, '.ai-review/pr.diff'), diffText)
  writeFileSync(join(dir, 'log.json'), JSON.stringify([{ type: 'assistant', message: { content: [{ type: 'tool_use', id: '1', name: 'Read', input: {} }] } }]))
  assert.equal(buildFacts(runnerEnv(dir, { STATUS_STATE: 'approved', CLAUDE_EXECUTION_FILE: join(dir, 'log.json') }), 0).coverage, 'unknown')
}))

test('a failed review that took as long as the step limit is reported as a timeout', () => withWorkspace((dir) => {
  const env = runnerEnv(dir, { STATUS_STATE: 'failed', STATUS_DETAIL: 'missing_execution_file', REVIEW_OUTCOME: 'failure', REVIEW_STARTED: '1000', REVIEW_TIMEOUT_MINUTES: '15' })
  assert.equal(buildFacts(env, (1000 + 900) * 1000).detail, 'timeout')
  assert.equal(buildFacts(env, (1000 + 60) * 1000).detail, 'missing_execution_file')
  assert.equal(buildFacts({ ...env, STATUS_DETAIL: 'publication_error' }, (1000 + 900) * 1000).detail, 'publication_error')
  assert.equal(buildFacts({ ...env, STATUS_STATE: 'approved' }, (1000 + 900) * 1000).detail, 'missing_execution_file')
}))

test('start writes the start time and posts the reviewing comment; final posts the result', () => withWorkspace(async (dir) => {
  const posted = []
  const api = { list: async () => [], post: async (path, body) => { posted.push([path, body.body]); return {} }, patch: async () => ({}) }
  assert.equal(await runCli('start', runnerEnv(dir), api, 5000 * 1000), 0)
  assert.equal(readFileSync(join(dir, 'output'), 'utf8'), 'started=5000\n')
  assert.match(posted[0][1], /AI review: reviewing/)
  assert.equal(await runCli('final', runnerEnv(dir, { STATUS_STATE: 'approved' }), api, 0), 0)
  assert.match(posted[1][1], /AI review: approved/)
  assert.equal(posted[1][0], '/repos/maintainer/project/issues/7/comments')
}))

test('the final report prints the shape of the log to the job log, the start report does not, and a credential-like name is held back', () => withWorkspace(async (dir) => {
  const api = { list: async () => [], post: async () => ({}) }
  const output = async (mode, events, over = {}) => {
    if (events) writeFileSync(join(dir, 'log.json'), JSON.stringify(events))
    const lines = []
    const original = console.log
    console.log = (line) => lines.push(line)
    try {
      await runCli(mode, runnerEnv(dir, { STATUS_STATE: 'approved', ...(events ? { CLAUDE_EXECUTION_FILE: join(dir, 'log.json') } : {}), ...over }), api, 0)
    } finally {
      console.log = original
    }
    return lines
  }
  const events = [{ type: 'system', subtype: 'init', tools: ['Read'], permissionMode: 'dontAsk', mcp_servers: [] }, { type: 'result', subtype: 'success' }]
  const final = await output('final', events)
  assert.equal(final[0], '::group::AI review execution log shape (structure only, no content)')
  assert.equal(final[1], 'events: result/success 1, system/init 1')
  assert.equal(final[5], 'tools offered at the start: Read')
  assert.equal(final[6], 'permission mode at the start: dontAsk')
  assert.equal(final[7], 'mcp servers at the start: none')
  assert.equal(final[8], '::endgroup::')
  assert.match(final[9], /^AI review status comment updated: approved$/)
  assert.deepEqual(await output('start', events), ['AI review status comment updated: reviewing'], 'the start report has no execution log yet')
  assert.deepEqual(await output('final', null), ['AI review status comment updated: approved'], 'no log, no shape')
  const held = await output('final', [{ type: 'sk-ant-api03-must-never-be-printed' }])
  assert.deepEqual(held, ['The execution log shape looked like it contained a credential, so it was not printed.', 'AI review status comment updated: approved'])
}))

test('a start time that cannot be recorded is a warning, and the comment is still posted', () => withWorkspace(async (dir) => {
  const posted = []
  const api = { list: async () => [], post: async (path, body) => { posted.push(body.body); return {} } }
  const lines = []
  const original = console.log
  console.log = (line) => lines.push(line)
  try {
    assert.equal(await runCli('start', runnerEnv(dir, { GITHUB_OUTPUT: dir }), api, 5000 * 1000), 0, 'the output path is a directory')
  } finally {
    console.log = original
  }
  assert.match(lines[0], /^::warning::AI review start time was not recorded: EISDIR/)
  assert.match(posted[0], /AI review: reviewing/)
}))

test('a status update that hangs gives up at its deadline and still succeeds', () => withWorkspace(async (dir) => {
  const hanging = { list: () => new Promise(() => {}) }
  const lines = []
  const original = console.log
  console.log = (line) => lines.push(line)
  try {
    assert.equal(await runCli('final', runnerEnv(dir, { STATUS_STATE: 'approved' }), hanging, 0, 20), 0)
  } finally {
    console.log = original
  }
  assert.match(lines[0], /^::warning::AI review status comment was not updated: took longer than 0\.02 seconds/)
}))

test('a status comment that cannot be posted is a warning and never a failure', () => withWorkspace(async (dir) => {
  const broken = { list: async () => { throw new Error('GitHub down') } }
  const lines = []
  const original = console.log
  console.log = (line) => lines.push(line)
  try {
    assert.equal(await runCli('final', runnerEnv(dir, { STATUS_STATE: 'approved' }), broken, 0), 0)
    assert.equal(await runCli('sideways', runnerEnv(dir), broken, 0), 0)
  } finally {
    console.log = original
  }
  assert.match(lines[0], /^::warning::AI review status comment was not updated: GitHub down/)
  assert.match(lines[1], /Unknown mode sideways/)
}))

test('run as a program, the status script finishes cleanly even when it cannot post', () => {
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('./ai-review-status.mjs', import.meta.url)), 'final'], {
    encoding: 'utf8', env: { PATH: process.env.PATH, STATUS_STATE: 'approved', GITHUB_REPOSITORY: 'not a repository', PR_NUMBER: '1', GH_TOKEN: 'x' } })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /::warning::AI review status comment was not updated: Invalid pull request reference/)
})

// The submit step of the live workflow, run for real under bash with `gh` and `node` stubbed, so
// every way out of it can be checked: which state it reports, whether it reviews, and in what order.
const workflow = readFileSync(new URL('../.github/workflows/ai-review.yml', import.meta.url), 'utf8')
const submitScript = workflow.split('      - name: Submit the review\n')[1].split('        run: |\n')[1]
  .split('\n').map((line) => line.replace(/^ {10}/, '')).join('\n')

// The workflow defines every one of these, empty when its step did not set it, and the script runs
// under `set -u`, so the stand-in must define them all as well.
const unset = Object.fromEntries(['TOO_LARGE', 'UNAVAILABLE', 'DOCS_ONLY', 'IMAGES', 'BUDGET_EXHAUSTED', 'BUDGET_REASON', 'CLAUDE_STATUS',
  'CLAUDE_REASON', 'CODEX_STATUS', 'CODEX_REASON', 'CODEX_RESULT_ID', 'CODEX_RESULT_KIND', 'CODEX_OUTCOME', 'STRUCTURED'].map((name) => [name, '']))

function submit(env = {}, { live = head, postFails = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ai-review-submit-'))
  try {
    const log = join(dir, 'log')
    const pr = { number: 7, state: 'open', draft: false, user: { login: 'maintainer' }, head: { sha: live, repo: { full_name: 'maintainer/project' } },
      base: { sha: base, ref: 'main', repo: { full_name: 'maintainer/project' } } }
    writeFileSync(join(dir, 'gh'), `#!/bin/sh
echo "gh $*" >> "$LOG"
case "$*" in
  *"-X POST"*) [ -n "$POST_FAILS" ] && exit 1; exit 0;;
  *"/reviews --paginate"*) exit 0;;
  *) printf '%s' "$PR_JSON";;
esac
`, { mode: 0o755 })
    writeFileSync(join(dir, 'node'), '#!/bin/sh\necho "status ${STATUS_STATE}|${STATUS_DETAIL}" >> "$LOG"\n', { mode: 0o755 })
    const result = spawnSync('bash', ['-c', submitScript], { encoding: 'utf8', env: { PATH: `${dir}:${process.env.PATH}`, LOG: log,
      RUNNER_TEMP: dir, GITHUB_STEP_SUMMARY: join(dir, 'summary'), GITHUB_REPOSITORY: 'maintainer/project', GITHUB_REPOSITORY_OWNER: 'maintainer',
      PR_NUMBER: '7', HEAD_SHA: head, BASE_SHA: base, BASE_REF: 'main', EVENT_NAME: 'pull_request_target', DEFAULT_BRANCH: 'main',
      PR_JSON: JSON.stringify(pr), POST_FAILS: postFails ? '1' : '', ...unset, ...env } })
    const lines = readFileSync(log, 'utf8').split('\n').filter(Boolean)
    const review = existsSync(join(dir, 'review.md')) ? readFileSync(join(dir, 'review.md'), 'utf8') : ''
    return { status: result.status, stderr: result.stderr, lines, statuses: lines.filter((l) => l.startsWith('status ')).map((l) => l.slice(7)),
      posted: lines.filter((l) => l.includes('-X POST')).map((l) => /event=(\w+)/.exec(l)[1]), dismissed: lines.some((l) => l.includes('/reviews --paginate')), review }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const approve = JSON.stringify({ verdict: 'approve', summary: 'Looks fine.', blocking_findings: [] })
const withFindings = JSON.stringify({ verdict: 'comment', summary: 'One problem.', blocking_findings: [{ file: 'a.ts', issue: 'Broken.' }] })

test('submit: a clean review is posted first, then the status says approved', () => {
  const result = submit({ CLAUDE_STATUS: 'reviewed', STRUCTURED: approve })
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(result.posted, ['APPROVE'])
  assert.deepEqual(result.statuses, ['approved|'])
  assert.ok(result.lines.findIndex((l) => l.includes('-X POST')) < result.lines.findIndex((l) => l.startsWith('status ')), 'post, then report')
  assert.match(result.review, /^\*\*AI review\*\* of `aaaaaaa` \(automated, second identity; the maintainer merges\)\. Model, coverage and run details are in the AI review status comment\.\n\nLooks fine\./)
})

test('submit: findings are a comment, an earlier approval is withdrawn, the status says findings', () => {
  const result = submit({ CLAUDE_STATUS: 'reviewed', STRUCTURED: withFindings })
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(result.posted, ['COMMENT'])
  assert.deepEqual(result.statuses, ['findings|'])
  assert.equal(result.dismissed, true)
})

test('submit: documentation, size, budget and unreadable files each report their own state', () => {
  assert.deepEqual(submit({ DOCS_ONLY: 'true' }).statuses, ['docs-only|'])
  assert.deepEqual(submit({ DOCS_ONLY: 'true' }).posted, ['APPROVE'])
  assert.deepEqual(submit({ TOO_LARGE: 'true' }).statuses, ['too-large|'])
  assert.deepEqual(submit({ TOO_LARGE: 'true' }).posted, ['COMMENT'])
  const budget = submit({ BUDGET_EXHAUSTED: 'true', BUDGET_REASON: 'this PR has used its 6 automated review attempts' })
  assert.deepEqual(budget.statuses, ['budget|this PR has used its 6 automated review attempts'])
  assert.deepEqual(budget.posted, ['APPROVE'])
  const unreadable = submit({ CLAUDE_STATUS: 'reviewed', STRUCTURED: approve, UNAVAILABLE: 'true' })
  assert.deepEqual(unreadable.statuses, ['unreadable|'])
  assert.deepEqual(unreadable.posted, ['COMMENT'], 'a file nobody could read is never approved')
})

test('submit: next to an unreadable file the model review stays, behind the refusal', () => {
  const refusal = '**No approval:** at least one changed file has no readable diff. The maintainer must review it manually.'
  const kept = submit({ CLAUDE_STATUS: 'reviewed', STRUCTURED: withFindings, UNAVAILABLE: 'true' })
  assert.deepEqual(kept.posted, ['COMMENT'])
  assert.equal(kept.dismissed, true, 'an earlier approval is withdrawn')
  assert.ok(kept.review.startsWith(`${refusal} The review below covers the readable files only.\n\n**AI review** of `), 'the refusal is read first')
  assert.match(kept.review, /One problem\.\n\n\*\*Blocking findings\*\*\n- `a\.ts`: Broken\./, 'the findings are not thrown away')
  assert.match(submit({ CLAUDE_STATUS: 'reviewed', STRUCTURED: approve, UNAVAILABLE: 'true' }).review, /Looks fine\./)
  // These texts approve, or say nothing about the code, so beside a refusal they would only mislead.
  for (const env of [{ BUDGET_EXHAUSTED: 'true', BUDGET_REASON: 'spent' }, { DOCS_ONLY: 'true' }, { TOO_LARGE: 'true' }, { CLAUDE_STATUS: 'unavailable' }]) {
    const replaced = submit({ ...env, UNAVAILABLE: 'true' })
    assert.equal(replaced.review, `${refusal}\n`)
    assert.deepEqual(replaced.posted, ['COMMENT'])
  }
})

test('submit: a provider outage reports no-provider, or the Codex result when there is one', () => {
  assert.deepEqual(submit({ CLAUDE_STATUS: 'unavailable', CLAUDE_REASON: 'usage_limit' }).statuses, ['no-provider|'])
  const clean = submit({ CLAUDE_STATUS: 'unavailable', CODEX_STATUS: 'clean', CODEX_RESULT_ID: '5', CODEX_RESULT_KIND: 'comment' })
  assert.deepEqual(clean.statuses, ['codex-clean|'])
  assert.deepEqual(clean.posted, ['APPROVE'])
  const findings = submit({ CLAUDE_STATUS: 'unavailable', CODEX_STATUS: 'findings', CODEX_RESULT_ID: '5', CODEX_RESULT_KIND: 'review' })
  assert.deepEqual(findings.statuses, ['codex-findings|'])
  assert.deepEqual(findings.posted, ['COMMENT'])
})

test('submit: screenshots are named in a path-rule approval and in a model review, and nowhere else', () => {
  assert.match(submit({ DOCS_ONLY: 'true' }).review, /^\*\*Approved by a path rule, not by a model review\.\*\* Every file in this change is documentation \(Markdown under docs\/ or CHANGELOG\.md\), so no AI review was run\./)
  const path = submit({ DOCS_ONLY: 'true', IMAGES: '3' })
  assert.deepEqual(path.posted, ['APPROVE'])
  assert.match(path.review, /is documentation \(Markdown under docs\/ or CHANGELOG\.md\) or a Wiki screenshot \(a PNG under docs\/wiki\/assets\/ that a script checked for format and size, or that the change removes; nobody looked at what it shows\), so no AI review was run\./)
  const reviewed = submit({ CLAUDE_STATUS: 'reviewed', STRUCTURED: approve, IMAGES: '3' })
  assert.deepEqual(reviewed.posted, ['APPROVE'])
  assert.match(reviewed.review, /^\*\*AI review\*\* of `aaaaaaa` [^\n]*\n\nWiki screenshots in this change: 3\. A script checked the format and size of each one that is added or changed; nobody looked at what they show\.\n\nLooks fine\./)
  assert.doesNotMatch(submit({ CLAUDE_STATUS: 'reviewed', STRUCTURED: approve, IMAGES: '0' }).review, /screenshot/i)
  assert.doesNotMatch(submit({ BUDGET_EXHAUSTED: 'true', BUDGET_REASON: 'spent', IMAGES: '3' }).review, /screenshot/i, 'a policy approval says no AI review ran')
})

test('submit: a failure reports its reason, withdraws the approval, posts nothing and fails the step', () => {
  const failed = submit({ CLAUDE_STATUS: 'error', CLAUDE_REASON: 'missing_execution_file' })
  assert.equal(failed.status, 1)
  assert.deepEqual(failed.statuses, ['failed|missing_execution_file'], 'reported once, not again by the trap')
  assert.deepEqual(failed.posted, [])
  assert.equal(failed.dismissed, true)
  const codex = submit({ CLAUDE_STATUS: 'unavailable', CODEX_STATUS: 'error' })
  assert.equal(codex.status, 1)
  assert.deepEqual(codex.statuses, ['codex-error|'])
  const secret = submit({ CLAUDE_STATUS: 'reviewed', STRUCTURED: JSON.stringify({ verdict: 'approve', summary: `token ghp_${'a'.repeat(30)}`, blocking_findings: [] }) })
  assert.equal(secret.status, 1)
  assert.deepEqual(secret.statuses, ['withheld|'])
  assert.deepEqual(secret.posted, [])
})

test('submit: a pull request that moved on is reported as superseded and nothing is posted', () => {
  const result = submit({ CLAUDE_STATUS: 'reviewed', STRUCTURED: approve }, { live: 'c'.repeat(40) })
  assert.equal(result.status, 0)
  assert.deepEqual(result.statuses, ['stale|'])
  assert.deepEqual(result.posted, [])
})

test('submit: a GitHub call that fails after the verdict is caught and reported once', () => {
  const result = submit({ CLAUDE_STATUS: 'reviewed', STRUCTURED: approve }, { postFails: true })
  assert.notEqual(result.status, 0)
  assert.deepEqual(result.statuses, ['failed|publication_error'])
})

test('every way out of the submit step goes through the status report', () => {
  const lines = submitScript.split('\n')
  lines.forEach((line, index) => {
    if (/^\s*exit [01]$/.test(line)) assert.match(lines[index - 1], /publish_status|dismiss_bot_approvals|^\s*fi$/, `line ${index + 1}`)
    if (/^\s*exit 1$/.test(line)) assert.match(lines.slice(index - 3, index).join('\n'), /publish_status/, `exit 1 at line ${index + 1}`)
  })
  assert.equal((submitScript.match(/^\s*exit 0$/gm) ?? []).length, 2)
  assert.match(submitScript, /^trap 'rc=\$\?; \[ "\$rc" -eq 0 \] \|\| \[ "\$rc" -gt 128 \] \|\| \[ -n "\$STATUS_DONE" \] \|\| publish_status failed publication_error' EXIT$/m)
})

test('the exit trap reports a failure, but neither a clean exit, a report already made nor a cancelled run', () => {
  const trap = submitScript.split('\n').find((line) => line.startsWith('trap '))
  const outcome = (body, done = '') => spawnSync('bash', ['-c', `STATUS_DONE='${done}'; publish_status() { echo "reported $1 $2"; }; ${trap}; ${body}`], { encoding: 'utf8' })
  assert.match(outcome('exit 1').stdout, /reported failed publication_error/)
  assert.match(outcome('exit 3').stdout, /reported failed publication_error/)
  assert.equal(outcome('exit 0').stdout, '')
  assert.equal(outcome('exit 1', '1').stdout, '', 'already reported')
  assert.equal(outcome('kill -TERM $$').stdout, '', 'a cancelled run is not a failure to report')
  assert.equal(outcome('kill -INT $$').stdout, '')
})

test('the live workflow reports the start, bounds the model step and keeps one timeout number', () => {
  const order = ['name: Check the Claude credential', 'name: Report that the review started', 'name: Review the diff', 'name: Classify Claude outcome', 'name: Submit the review']
    .map((name) => workflow.indexOf(name))
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'the steps run in this order')
  assert.ok(order.every((index) => index > 0))
  assert.match(workflow, /run: node scripts\/ai-review-status\.mjs start/)
  assert.match(workflow, /STATUS_STATE="\$1" STATUS_DETAIL="\$\{2:-\}" node scripts\/ai-review-status\.mjs final/)
  const limits = [...workflow.matchAll(/^\s+(?:timeout-minutes|REVIEW_TIMEOUT_MINUTES): (\d+)$/gm)].map((match) => match[1])
  assert.equal(limits.filter((limit) => limit === '15').length, 3, 'the model step and the two status steps')
  assert.deepEqual(limits.filter((limit) => limit !== '15').sort(), ['10', '2', '30'], 'the diff step is bounded at 10 minutes, the start step at 2, the job at 30')
  assert.ok(workflow.indexOf('timeout-minutes: 15') > workflow.indexOf('name: Review the diff'))
  assert.match(workflow, /echo "pr_runs=\$\{PR_RUNS\}" >> "\$GITHUB_OUTPUT"/)
})

test('the status, command and image scripts are wired into script coverage', () => {
  const ci = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8')
  assert.match(ci, /--test-coverage-include=scripts\/ai-review-status\.mjs/)
  assert.match(ci, /--test-coverage-include=scripts\/ai-review-command\.mjs/)
  assert.match(ci, /--test-coverage-include=scripts\/ai-review-images\.mjs/)
  const sonar = readFileSync(new URL('../sonar-project.properties', import.meta.url), 'utf8')
  for (const file of ['scripts/ai-review-status.test.mjs', 'scripts/ai-review-command.test.mjs', 'scripts/ai-review-images.test.mjs']) {
    assert.equal(sonar.split(file).length - 1, 2, `${file} is a Sonar test and a Sonar exclusion`)
  }
})
