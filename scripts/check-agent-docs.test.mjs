import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { BLOCK_WORD_LIMIT, BUDGETS, CELL_WORD_LIMIT, checkAgentDocs, DOC_LINE_LIMIT, docWarnings, longBlocks, proseWarnings, slug } from './check-agent-docs.mjs'

function repo(files) {
  const root = mkdtempSync(join(tmpdir(), 'admitto-agent-docs-'))
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true })
    writeFileSync(join(root, name), content)
  }
  return root
}

function check(files) {
  const root = repo(files)
  try {
    return checkAgentDocs(root)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

const good = {
  'AGENTS.md': '# Rules\n\nSee [loading](standards/admin-spa/loading.md#the-standard) and [index](standards/README.md).\n',
  'CLAUDE.md': '@AGENTS.md\n',
  'standards/README.md': '# Standards\n\n- [admin](admin-spa/README.md)\n',
  'standards/admin-spa/README.md': '# Admin\n\n- [loading](loading.md)\n',
  'standards/admin-spa/loading.md': '# Loading\n\n## The standard\n\ntext\n',
}

test('a consistent set passes', () => {
  assert.deepEqual(check(good), [])
})

test('slug follows GitHub heading anchors', () => {
  assert.equal(slug('Admin SPA feedback (toast vs inline)'), 'admin-spa-feedback-toast-vs-inline')
  assert.equal(slug('Use `Button loading`'), 'use-button-loading')
})

test('an oversized root file is reported', () => {
  const problems = check({ ...good, 'AGENTS.md': good['AGENTS.md'] + 'x'.repeat(BUDGETS.root) })
  assert.equal(problems.length, 1)
  assert.match(problems[0], new RegExp(`AGENTS\\.md is \\d+ bytes, over its ${BUDGETS.root} byte budget`))
})

test('a nested AGENTS.md has the smaller budget', () => {
  const problems = check({ ...good, 'apps/admin/AGENTS.md': 'x'.repeat(BUDGETS.nested + 1) })
  assert.match(problems.join('\n'), /apps\/admin\/AGENTS\.md is/)
})

test('a broken file link and a broken anchor are reported', () => {
  const problems = check({ ...good, 'AGENTS.md': '[a](standards/missing.md) [b](standards/README.md#nope)\n' })
  assert.equal(problems.length, 2)
  assert.match(problems[0], /does not resolve/)
  assert.match(problems[1], /heading that does not exist/)
})

test('links inside code spans and fences, and external links, are ignored', () => {
  const text = '`[x](nope.md)`\n\n```\n[y](nope.md)\n```\n\n[z](https://example.com/a.md)\n[idx](standards/README.md)\n'
  assert.deepEqual(check({ ...good, 'AGENTS.md': text }), [])
})

test('a standards file that no index lists is reported', () => {
  const problems = check({ ...good, 'standards/orphan.md': '# Orphan\n' })
  assert.deepEqual(problems, ['standards/orphan.md is not listed in standards/README.md.'])
})

test('closing hashes of a heading are not part of its anchor, a hash in the word is', () => {
  const files = {
    ...good,
    'AGENTS.md': '[a](standards/README.md#standards) [b](standards/README.md#about-c)\n',
    'standards/README.md': '# Standards ##\n\n## About C#\n\n- [admin](admin-spa/README.md)\n',
  }
  assert.deepEqual(check(files), [])
})

test('the editor rule files are checked too', () => {
  const problems = check({
    ...good,
    '.cursor/rules/x.mdc': '---\nalwaysApply: false\n---\n[a](../../standards/gone.md)\n',
    '.claude/rules/y.md': '[b](../../standards/README.md)\n',
  })
  assert.deepEqual(problems, ['.cursor/rules/x.mdc: link to ../../standards/gone.md does not resolve.'])
})

test('a skill file is checked too', () => {
  const problems = check({
    ...good,
    '.claude/skills/s/SKILL.md': '[a](../../../standards/gone.md) and [b](../../../standards/README.md)\n',
  })
  assert.deepEqual(problems, ['.claude/skills/s/SKILL.md: link to ../../../standards/gone.md does not resolve.'])
})

test('a sub-index that the main index does not link is reported, and so are its pages', () => {
  const problems = check({
    ...good,
    'standards/new-area/README.md': '# New area\n\n- [a](a.md)\n',
    'standards/new-area/a.md': '# A\n',
  })
  assert.deepEqual(problems, [
    'standards/new-area/README.md is not listed in standards/README.md.',
    'standards/new-area/a.md is not listed in standards/README.md.',
  ])
})

test('a docs page over the line limit warns and never fails the check', () => {
  const root = repo({ ...good, 'docs/dev/long.md': 'line\n'.repeat(DOC_LINE_LIMIT + 1), 'docs/dev/short.md': 'line\n' })
  try {
    assert.deepEqual(checkAgentDocs(root), [])
    const warnings = docWarnings(root)
    assert.equal(warnings.length, 1)
    assert.match(warnings[0], /^docs\/dev\/long\.md is \d+ lines/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a repository without docs has no warnings', () => {
  const root = repo(good)
  try {
    assert.deepEqual(docWarnings(root), [])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

const words = (n) => Array.from({ length: n }, () => 'word').join(' ')

test('a paragraph, a list item and a table cell over the limit are found, short ones are not', () => {
  const text = [
    '# Title',
    '',
    words(BLOCK_WORD_LIMIT + 1),
    '',
    `- ${words(BLOCK_WORD_LIMIT + 1)}`,
    `- ${words(BLOCK_WORD_LIMIT)}`,
    '',
    `| a | ${words(CELL_WORD_LIMIT + 1)} |`,
    '| - | - |',
    '',
    '```',
    words(BLOCK_WORD_LIMIT + 50),
    '```',
  ].join('\n')
  assert.deepEqual(
    longBlocks(text).map(({ line, kind }) => [line, kind]),
    [[3, 'block'], [5, 'block'], [8, 'cell']],
  )
})

test('a list item keeps its continuation lines and a blank line ends it', () => {
  const half = words(Math.ceil(BLOCK_WORD_LIMIT / 2) + 1)
  assert.equal(longBlocks(`- ${half}\n  ${half}\n`).length, 1)
  assert.equal(longBlocks(`- ${half}\n\n  ${half}\n`).length, 0)
})

test('proseWarnings names the page, skips the CHANGELOG, and never fails the check', () => {
  const root = repo({ ...good, 'docs/dev/wall.md': `${words(BLOCK_WORD_LIMIT + 1)}\n`, 'CHANGELOG.md': `${words(BLOCK_WORD_LIMIT + 1)}\n`, 'docs/dev/fine.md': 'short\n' })
  try {
    assert.deepEqual(checkAgentDocs(root), [])
    const warnings = proseWarnings(root)
    assert.equal(warnings.length, 1)
    assert.match(warnings[0], /^docs\/dev\/wall\.md: 1 paragraphs or list items over \d+ words \(first at line 1\)/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
