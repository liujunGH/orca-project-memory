import { assert, test } from 'orca/testing'
import * as core from '../scripts/pmem-core.mjs'

const FIXTURES: Record<string, string> = {
  valid:
    '---\nid: "note_aaaaaaaaaaaa"\ntitle: "Valid Note"\ncategory: "convention"\ndescription: "Valid description"\nupdated: "2026-01-01T00:00:00.000Z"\nsource: "auto"\n---\n\n# Valid Note\n\n[Current Memory]\nWhy:\nWhy valid\n\nHow to apply:\nHow valid\n',
  missingCategory:
    '---\nid: "note_bbbbbbbbbbbb"\ntitle: "No Category"\ndescription: "Missing category"\nupdated: "2026-01-02T00:00:00.000Z"\n---\n\n# No Category\n\n[Current Memory]\nWhy:\nWhy\n\nHow to apply:\nHow\n',
  invalidCategory:
    '---\nid: "note_cccccccccccc"\ntitle: "Bad Category"\ncategory: "bogus"\ndescription: "Invalid category"\nupdated: "2026-01-03T00:00:00.000Z"\n---\n\n# Bad Category\n\n[Current Memory]\nWhy:\nWhy\n\nHow to apply:\nHow\n',
  spacedCategory:
    '---\nid: "note_dddddddddddd"\ntitle: "Spaced Category"\ncategory: " convention "\ndescription: "Spaces around category"\nupdated: "2026-01-04T00:00:00.000Z"\n---\n\n# Spaced Category\n\n[Current Memory]\nWhy:\nWhy\n\nHow to apply:\nHow\n',
  missingId:
    '---\ntitle: "No Id"\ncategory: "reference"\ndescription: "Missing id"\nupdated: "2026-01-05T00:00:00.000Z"\n---\n\n# No Id\n\n[Current Memory]\nWhy:\nWhy\n\nHow to apply:\nHow\n',
  missingTitle:
    '---\nid: "note_eeeeeeeeeeee"\ncategory: "reference"\ndescription: "Missing title"\nupdated: "2026-01-06T00:00:00.000Z"\n---\n\n[Current Memory]\nWhy:\nWhy\n\nHow to apply:\nHow\n',
  headingTitle:
    '---\nid: "note_ffffffffffff"\ncategory: "reference"\ndescription: "Heading title"\nupdated: "2026-01-07T00:00:00.000Z"\n---\n\n# Heading Title\n\n[Current Memory]\nWhy:\nWhy\n\nHow to apply:\nHow\n',
  missingUpdated:
    '---\nid: "note_111111111111"\ntitle: "No Updated"\ncategory: "reference"\ndescription: "Missing updated"\n---\n\n# No Updated\n\n[Current Memory]\nWhy:\nWhy\n\nHow to apply:\nHow\n',
  missingHow:
    '---\nid: "note_222222222222"\ntitle: "No How"\ncategory: "reference"\ndescription: "Missing how"\nupdated: "2026-01-08T00:00:00.000Z"\n---\n\n# No How\n\n[Current Memory]\nWhy:\nOnly why\n',
  crlf: '---\r\nid: "note_333333333333"\r\ntitle: "CRLF Note"\r\ncategory: "temp"\r\ndescription: "CRLF description"\r\nupdated: "2026-01-09T00:00:00.000Z"\r\nexpiresAt: "2999-01-01T00:00:00.000Z"\r\n---\r\n\r\n# CRLF Note\r\n\r\n[Current Memory]\r\nWhy:\r\nCRLF why\r\n\r\nHow to apply:\r\nCRLF how\r\n',
  bom: '\uFEFF---\nid: "note_444444444444"\ntitle: "BOM Note"\ncategory: "reference"\ndescription: "Starts with BOM"\nupdated: "2026-01-10T00:00:00.000Z"\n---\n\n# BOM Note\n\n[Current Memory]\nWhy:\nBOM why\n\nHow to apply:\nBOM how\n',
  noFrontmatter: '# Plain Heading\n\nSome text without frontmatter.\n',
  unclosedFrontmatter:
    '---\nid: "note_555555555555"\ntitle: "Unclosed"\ncategory: "reference"\ndescription: "No closing fence"\nupdated: "2026-01-11T00:00:00.000Z"\n',
  brokenQuoteTitle:
    '---\nid: "note_666666666666"\ntitle: "Broken Quote\ncategory: "reference"\ndescription: "Unterminated quote"\nupdated: "2026-01-12T00:00:00.000Z"\n---\n\n# Broken Quote\n\n[Current Memory]\nWhy:\nWhy\n\nHow to apply:\nHow\n',
  multilineQuotedTitle:
    '---\nid: "note_777777777777"\ntitle: "Line1\\nLine2"\ncategory: "reference"\ndescription: "Escaped newline title"\nupdated: "2026-01-13T00:00:00.000Z"\n---\n\n# Line1\n\n[Current Memory]\nWhy:\nWhy\n\nHow to apply:\nHow\n',
  historyFour:
    '---\nid: "note_888888888888"\ntitle: "Many History"\ncategory: "reference"\ndescription: "Four history entries"\nupdated: "2026-01-14T00:00:00.000Z"\n---\n\n# Many History\n\n[Current Memory]\nWhy:\nCurrent why\n\nHow to apply:\nCurrent how\n\n[Memory History]\n### 2026-01-10T00:00:00.000Z\nWhy:\nH4\n\nHow to apply:\nH4 how\n\n### 2026-01-11T00:00:00.000Z\nWhy:\nH3\n\nHow to apply:\nH3 how\n\n### 2026-01-12T00:00:00.000Z\nWhy:\nH2\n\nHow to apply:\nH2 how\n\n### 2026-01-13T00:00:00.000Z\nWhy:\nH1\n\nHow to apply:\nH1 how\n',
  invalidExpires:
    '---\nid: "note_999999999999"\ntitle: "Bad Expiry"\ncategory: "temp"\ndescription: "Invalid expiry date"\nupdated: "2026-01-15T00:00:00.000Z"\nexpiresAt: "not-a-date"\n---\n\n# Bad Expiry\n\n[Current Memory]\nWhy:\nWhy\n\nHow to apply:\nHow\n',
  nullExpires:
    '---\nid: "note_aaaaaaaaaaab"\ntitle: "Null Expiry"\ncategory: "temp"\ndescription: "Literal null expiry"\nupdated: "2026-01-16T00:00:00.000Z"\nexpiresAt: "null"\n---\n\n# Null Expiry\n\n[Current Memory]\nWhy:\nWhy\n\nHow to apply:\nHow\n'
}

// Golden results captured from the pre-refactor store.parseNoteFileFull and CLI parseTopic so the
// shared core stays byte-for-byte compatible on malformed inputs.
const GOLDEN: Record<
  string,
  {
    strict: boolean
    title: string
    category: string
    expiresAt: string | null
    historyCount?: number
    why?: string
    metaCategory?: string
    strictExpiresAt?: string | null
    metaExpiresAt?: string | null
    description?: string
    updated?: string
  }
> = {
  valid: { strict: true, title: 'Valid Note', category: 'convention', expiresAt: null, historyCount: 0, why: 'Why valid', description: 'Valid description', updated: '2026-01-01T00:00:00.000Z' },
  missingCategory: { strict: false, title: 'No Category', category: 'reference', expiresAt: null, description: 'Missing category', updated: '2026-01-02T00:00:00.000Z' },
  invalidCategory: { strict: false, title: 'Bad Category', category: 'bogus', expiresAt: null },
  spacedCategory: { strict: true, title: 'Spaced Category', category: 'convention', expiresAt: null, historyCount: 0, why: 'Why', metaCategory: ' convention ' },
  missingId: { strict: false, title: 'No Id', category: 'reference', expiresAt: null },
  missingTitle: { strict: false, title: 'missing-title', category: 'reference', expiresAt: null },
  headingTitle: { strict: false, title: 'Heading Title', category: 'reference', expiresAt: null },
  missingUpdated: { strict: false, title: 'No Updated', category: 'reference', expiresAt: null },
  missingHow: { strict: false, title: 'No How', category: 'reference', expiresAt: null },
  crlf: { strict: true, title: 'CRLF Note', category: 'temp', expiresAt: '2999-01-01T00:00:00.000Z', historyCount: 0, why: 'CRLF why', description: 'CRLF description', updated: '2026-01-09T00:00:00.000Z' },
  bom: { strict: false, title: 'BOM Note', category: 'reference', expiresAt: null },
  noFrontmatter: { strict: false, title: 'Plain Heading', category: 'reference', expiresAt: null },
  unclosedFrontmatter: { strict: false, title: 'Unclosed', category: 'reference', expiresAt: null },
  brokenQuoteTitle: { strict: true, title: '"Broken Quote', category: 'reference', expiresAt: null, historyCount: 0, why: 'Why' },
  multilineQuotedTitle: { strict: true, title: 'Line1\nLine2', category: 'reference', expiresAt: null, historyCount: 0, why: 'Why' },
  historyFour: { strict: true, title: 'Many History', category: 'reference', expiresAt: null, historyCount: 4, why: 'Current why', description: 'Four history entries', updated: '2026-01-14T00:00:00.000Z' },
  invalidExpires: { strict: true, title: 'Bad Expiry', category: 'temp', expiresAt: 'not-a-date', strictExpiresAt: null, historyCount: 0, why: 'Why' },
  nullExpires: { strict: true, title: 'Null Expiry', category: 'temp', expiresAt: null, historyCount: 0, why: 'Why' }
}

function slugFor(name: string): string {
  return name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)
}

test('strict core parser matches legacy store semantics across malformed fixtures', () => {
  for (const [name, raw] of Object.entries(FIXTURES)) {
    const expected = GOLDEN[name]
    const slug = slugFor(name)
    const meta = core.parseTopicMeta(raw, slug)
    const parsed = core.parseNoteForStore(raw, slug)
    assert.equal(meta.strictOk, expected.strict, `${name}: strictOk`)
    assert.equal(Boolean(parsed), expected.strict, `${name}: parseNoteForStore nullability`)
    if (parsed) {
      assert.equal(parsed.note.title, expected.title, `${name}: strict title`)
      assert.equal(parsed.note.category, expected.category, `${name}: strict category`)
      assert.equal(
        parsed.note.expiresAt,
        expected.strictExpiresAt !== undefined ? expected.strictExpiresAt : expected.expiresAt,
        `${name}: strict expiresAt`
      )
      assert.equal(parsed.history.length, expected.historyCount, `${name}: history length`)
      assert.equal(parsed.note.historyCount, expected.historyCount, `${name}: historyCount`)
      assert.equal(parsed.note.why, expected.why, `${name}: why`)
      if (expected.description !== undefined) {
        assert.equal(parsed.note.description, expected.description, `${name}: strict description`)
      }
      if (expected.updated !== undefined) {
        assert.equal(parsed.note.updated, expected.updated, `${name}: strict updated`)
      }
      assert.equal(parsed.note.slug, slug)
      assert.equal(parsed.note.content, raw)
    }
  }
  // Spaced category parses strictly as trimmed "convention" while lenient meta keeps the raw value.
  const spacedStrict = core.parseNoteForStore(FIXTURES.spacedCategory, 'spaced-category')
  assert.equal(spacedStrict?.note.category, 'convention')
  assert.equal(core.parseTopicMeta(FIXTURES.spacedCategory, 'spaced-category').category, ' convention ')
  // Invalid date in strict parser becomes null, lenient keeps the raw string; neither is expired.
  assert.equal(core.parseTopicMeta(FIXTURES.invalidExpires, 'x').expiresAt, 'not-a-date')
  assert.equal(core.isExpiredNote(core.parseTopicMeta(FIXTURES.invalidExpires, 'x'), Date.now()), false)
})

test('lenient meta matches legacy CLI parseTopic and renderIndex behavior', () => {
  for (const [name, raw] of Object.entries(FIXTURES)) {
    const expected = GOLDEN[name]
    const meta = core.parseTopicMeta(raw, slugFor(name))
    assert.equal(meta.title, expected.title, `${name}: title`)
    assert.equal(meta.category, expected.metaCategory ?? expected.category, `${name}: category`)
    assert.equal(
      meta.expiresAt,
      expected.metaExpiresAt !== undefined ? expected.metaExpiresAt : expected.expiresAt,
      `${name}: expiresAt`
    )
    if (expected.description !== undefined) {
      assert.equal(meta.description, expected.description, `${name}: meta description`)
    }
    if (expected.updated !== undefined) {
      assert.equal(meta.updated, expected.updated, `${name}: meta updated`)
    }
  }
  // Missing category defaults to reference and lands in the reference bucket.
  const missing = core.parseTopicMeta(FIXTURES.missingCategory, 'missing-category')
  const valid = core.parseTopicMeta(FIXTURES.valid, 'valid-note')
  const index = core.renderIndex([valid, missing], 0)
  assert.equal(
    index,
    [
      '<!-- project-memory:index:start (auto-generated; do not edit; edit topics/<slug>.md instead) -->',
      '',
      '# Project Memory Index',
      '',
      '## [reference]',
      '- **No Category** — `missing-category` — Missing category',
      '',
      '## [convention]',
      '- **Valid Note** — `valid-note` — Valid description',
      '',
      '<!-- project-memory:index:end -->',
      ''
    ].join('\n')
  )
  // Invalid / untrimmed categories fall outside every bucket just like the legacy CLI renderIndex,
  // so they contribute nothing to the index total.
  const invalid = core.parseTopicMeta(FIXTURES.invalidCategory, 'invalid-category')
  const spaced = core.parseTopicMeta(FIXTURES.spacedCategory, 'spaced-category')
  const isolated = core.renderIndex([invalid, spaced], 0)
  assert.equal(isolated, core.renderIndex([], 0))
  assert.ok(isolated.includes('_No memories yet._'))
  // Yet the lenient records themselves still exist for search/read.
  assert.equal(invalid.category, 'bogus')
  assert.equal(spaced.category, ' convention ')
})

test('parseTopicFull separates current body from history body and parses history', () => {
  const full = core.parseTopicFull(FIXTURES.historyFour, 'history-four')
  assert.equal(full.why, 'Current why')
  assert.equal(full.how, 'Current how')
  assert.equal(full.history.length, 4)
  assert.equal(full.history[0].updated, '2026-01-10T00:00:00.000Z')
  assert.equal(full.history[3].why, 'H1')
  assert.equal(full.currentBody.includes('Current why'), true)
  assert.equal(full.currentBody.includes('[Memory History]'), false)
  assert.equal(full.currentBody.includes('H4'), false)
  assert.equal(full.fullBody.includes('[Memory History]'), true)
  assert.equal(full.fullBody.includes('H4'), true)
  assert.equal(full.historyBody.includes('H4'), true)
  assert.equal(full.historyBody.includes('Current why'), false)

  const noHistory = core.parseTopicFull(FIXTURES.valid, 'valid-note')
  assert.equal(noHistory.currentBody, noHistory.fullBody)
  assert.equal(noHistory.historyBody, '')
  assert.equal(noHistory.fullBody.startsWith('# Valid Note'), true)
  assert.equal(noHistory.source, 'auto')
  // CRLF bodies are normalized the same way as legacy stripTopicFrontmatter.
  const crlf = core.parseTopicFull(FIXTURES.crlf, 'crlf')
  assert.equal(crlf.fullBody.includes('\r'), false)
  assert.equal(crlf.fullBody.startsWith('# CRLF Note'), true)
})

test('scoring respects weights, matchedTerms bonus and OR semantics', () => {
  const note = {
    slug: 'alpha-beta',
    title: 'Alpha gamma',
    category: 'reference',
    description: 'delta summary',
    why: 'epsilon reason',
    how: 'zeta steps'
  }
  assert.equal(core.scoreNote(note, 'omega body', ['alpha']), 12 + 10 + 2)
  assert.equal(core.scoreNote(note, 'omega body', ['beta']), 10 + 2)
  assert.equal(core.scoreNote(note, 'omega body', ['delta']), 6 + 2)
  assert.equal(core.scoreNote(note, 'omega body', ['reference']), 4 + 2)
  assert.equal(core.scoreNote(note, 'omega body', ['epsilon']), 3 + 2)
  assert.equal(core.scoreNote(note, 'omega body', ['zeta']), 3 + 2)
  assert.equal(core.scoreNote(note, 'omega body', ['omega']), 1 + 2)
  // Same term in multiple fields accumulates; multiple terms add matchedTerms * 2 each.
  assert.equal(core.scoreNote(note, 'alpha alpha', ['alpha']), 12 + 10 + 1 + 2)
  assert.equal(core.scoreNote(note, 'nothing here', ['missing']), 0)
  assert.equal(core.scoreNote(note, 'ALPHA', ['alpha']), 12 + 10 + 1 + 2)
  // OR semantics: case-insensitive term list matches either term.
  assert.equal(core.scoreNote(note, 'nothing', ['alpha', 'gamma', 'missing']), 12 + 10 + 12 + 4)
})

test('searchNotes handles history matching, snippets, expiry, category and limits', () => {
  const entries = [
    core.parseTopicFull(
      '---\nid: "n1"\ntitle: "Ledger"\ncategory: "reference"\ndescription: "rollover notes"\nupdated: "2026-01-01T00:00:00.000Z"\n---\n\n# Ledger\n\n[Current Memory]\nWhy:\nModern guard\n\nHow to apply:\nNew steps\n\n[Memory History]\n### 2025-01-01T00:00:00.000Z\nWhy:\nLegacy quasar guard\n\nHow to apply:\nOld steps\n',
      'ledger'
    ),
    core.parseTopicFull(
      '---\nid: "n2"\ntitle: "Quasar scheduler"\ncategory: "convention"\ndescription: "current quasar"\nupdated: "2026-01-02T00:00:00.000Z"\n---\n\n# Quasar scheduler\n\n[Current Memory]\nWhy:\nCurrent quasar rule\n\nHow to apply:\nUse quasar\n',
      'scheduler'
    ),
    core.parseTopicFull(
      '---\nid: "n3"\ntitle: "Expired temp"\ncategory: "temp"\ndescription: "quasar temp"\nupdated: "2026-01-03T00:00:00.000Z"\nexpiresAt: "2020-01-01T00:00:00.000Z"\n---\n\n# Expired temp\n\n[Current Memory]\nWhy:\nquasar temp why\n\nHow to apply:\nquasar temp how\n',
      'expired-temp'
    )
  ]
  const nowMs = Date.parse('2026-06-01T00:00:00.000Z')
  const def = core.searchNotes(entries, { query: 'quasar', nowMs })
  assert.deepEqual(def.results.map((r) => r.slug), ['scheduler'])
  assert.equal(def.total, 1)
  assert.equal(def.expiredHidden, 1)
  assert.equal('matchedIn' in def.results[0], false)
  assert.equal(def.results[0].snippet, 'current quasar')

  const withHistory = core.searchNotes(entries, {
    query: 'quasar',
    includeHistory: true,
    nowMs
  })
  assert.deepEqual(
    withHistory.results.map((r) => [r.slug, r.matchedIn]),
    [
      ['scheduler', 'current'],
      ['ledger', 'history']
    ]
  )
  assert.equal(withHistory.expiredHidden, 1)
  assert.match(withHistory.results[1].snippet, /Legacy quasar guard/)

  const withExpired = core.searchNotes(entries, {
    query: 'quasar',
    includeHistory: true,
    includeExpired: true,
    nowMs
  })
  assert.deepEqual(withExpired.results.map((r) => r.slug).sort(), [
    'expired-temp',
    'ledger',
    'scheduler'
  ])
  assert.equal(withExpired.expiredHidden, 0)

  const hiddenOutsideCategory = core.searchNotes(entries, {
    query: 'quasar',
    category: 'reference',
    nowMs
  })
  assert.deepEqual(hiddenOutsideCategory.results, [])
  assert.equal(hiddenOutsideCategory.expiredHidden, 0)

  // Limit truncates results but keeps total and expiredHidden from the full scan.
  const limited = core.searchNotes(entries, {
    query: 'quasar',
    includeExpired: true,
    limit: 1,
    nowMs
  })
  assert.equal(limited.results.length, 1)
  assert.equal(limited.total, 2)
  assert.equal(limited.expiredHidden, 0)

  // Empty / whitespace query yields an empty result.
  assert.deepEqual(core.searchNotes(entries, { query: '   ', nowMs }), {
    results: [],
    total: 0,
    expiredHidden: 0
  })
})

test('renderPromptBlock filters expired notes and enforces injection budgets', () => {
  const nowMs = Date.parse('2026-06-01T00:00:00.000Z')
  const notes = [
    core.parseTopicMeta(FIXTURES.valid, 'valid-note'),
    core.parseTopicMeta(FIXTURES.crlf, 'crlf'),
    core.parseTopicMeta(FIXTURES.invalidCategory, 'invalid-category')
  ]
  const args = {
    name: 'Demo & <Tools>',
    projectPath: '/tmp/demo "path"',
    cliPath: '/tmp/root/bin/pmem.mjs',
    language: 'en' as const,
    notes,
    maxNotes: 0,
    nowMs
  }
  const block = core.renderPromptBlock(args)
  assert.ok(
    block.startsWith(
      `<project-memory-index project="Demo &amp; &lt;Tools&gt;" path="/tmp/demo &quot;path&quot;" notes="3">\n`
    )
  )
  assert.ok(block.includes('## [convention]'))
  assert.ok(block.includes('## [temp]'))
  assert.ok(block.includes('- **CRLF Note** — `crlf` — CRLF description — expiresAt: 2999-01-01T00:00:00.000Z'))
  assert.equal(block.includes('WARNING:'), false)
  assert.ok(block.includes('## Check before starting'))
  assert.ok(block.endsWith('</project-memory-index>'))
  assert.equal(block.includes('<!-- project-memory:index:start'), false)

  // Shrinking the line budget truncates and appends the warning with exact counts.
  const lineCapped = core.renderPromptBlock({ ...args, maxLines: 5 })
  assert.ok(lineCapped.includes('> WARNING: This index has 3 memories; only the first 1 are loaded due to the prompt budget (2 omitted).'))
  assert.ok(lineCapped.includes('## Check before starting'))
  assert.equal(lineCapped.endsWith('</project-memory-index>'), true)

  // Character budget cuts at a line boundary.
  const charCapped = core.renderPromptBlock({ ...args, maxChars: 80 })
  assert.ok(charCapped.includes('(3 omitted)'))
  assert.equal(charCapped.split('\n')[1], '# Project Memory Index')
  const lineCappedZh = core.renderPromptBlock({ ...args, language: 'zh-CN', maxLines: 4 })
  assert.ok(lineCappedZh.includes('> 提示：索引共 3 条，受注入预算限制仅载入前 1 条（其余 2 条未显示）'))

  // Empty / all-expired notes use the localized placeholder and notes="0".
  const placeholderEn = core.renderPromptBlock({ ...args, notes: [] })
  assert.ok(placeholderEn.includes('\n(no memories yet)\n'))
  const placeholderZh = core.renderPromptBlock({ ...args, notes: [notes[1]], nowMs: Date.parse('2999-02-01T00:00:00.000Z'), language: 'zh-CN' })
  assert.ok(placeholderZh.includes('\n（暂无记忆）\n'))
  assert.match(placeholderZh.split('\n')[0], /notes="0"/)
})

test('renderActiveIndex excludes expired notes and renderTopic matches store markdown format', () => {
  const expired = core.parseTopicMeta(FIXTURES.invalidExpires, 'bad-expiry')
  // Invalid date never expires.
  assert.equal(core.isExpiredNote(expired, Date.now()), false)
  const active = core.parseTopicMeta(FIXTURES.valid, 'valid-note')
  const future = core.parseTopicMeta(FIXTURES.crlf, 'crlf')
  const nowMs = Date.parse('2026-06-01T00:00:00.000Z')
  const rendered = core.renderActiveIndex([active, future], 0, nowMs)
  assert.ok(rendered.includes('`valid-note`'))
  assert.ok(rendered.includes('`crlf`'))
  const renderedLater = core.renderActiveIndex([active, future], 0, Date.parse('2999-02-01T00:00:00.000Z'))
  assert.equal(renderedLater.includes('`crlf`'), false)
  assert.ok(renderedLater.includes('`valid-note`'))

  // maxNotes overflow note is unchanged and small limits clamp to the 20 minimum.
  const many = Array.from({ length: 21 }, (_, i) => ({
    ...active,
    slug: `note-${String(i).padStart(2, '0')}`
  }))
  assert.equal(core.renderIndex(many, 20).includes('Showing 20 of 21'), true)
  assert.equal(core.renderIndex(many, 1).includes('Showing 20 of 21'), true)
  assert.equal(core.renderIndex(many, 0).includes('Showing'), false)

  const markdown = core.renderTopic({
    id: 'note_1234567890ab',
    title: 'Round trip "note"',
    category: 'convention',
    description: 'Desc',
    updated: '2026-01-01T00:00:00.000Z',
    expiresAt: null,
    source: 'manual',
    why: 'Why text\nsecond line',
    how: 'How text',
    history: [{ updated: '2025-01-01T00:00:00.000Z', why: 'Old why', how: 'Old how' }]
  })
  const parsed = core.parseNoteForStore(markdown, 'round-trip')
  assert.ok(parsed)
  assert.equal(parsed?.note.title, 'Round trip "note"')
  assert.equal(parsed?.note.why, 'Why text\nsecond line')
  assert.equal(parsed?.note.historyCount, 1)
  assert.equal(parsed?.history[0].why, 'Old why')
})

test('searchNotes treats [Memory History] marker matches as history hits, accepts streams and normalizes limit', () => {
  const markerOnly = core.parseTopicFull(
    '---\nid: "n1"\ntitle: "Marker A"\ncategory: "reference"\ndescription: "plain description"\nupdated: "2026-01-01T00:00:00.000Z"\n---\n\n# Marker A\n\n[Current Memory]\nWhy:\nFresh why\n\nHow to apply:\nFresh how\n\n[Memory History]\n### 2025-01-01T00:00:00.000Z\nWhy:\nOld why\n\nHow to apply:\nOld how\n',
    'marker-a'
  )
  const bothNote = core.parseTopicFull(
    '---\nid: "n2"\ntitle: "Current aware"\ncategory: "reference"\ndescription: "plain description"\nupdated: "2026-01-02T00:00:00.000Z"\n---\n\n# Current aware\n\n[Current Memory]\nWhy:\nHistory aware why\n\nHow to apply:\nUse history\n\n[Memory History]\n### 2025-01-02T00:00:00.000Z\nWhy:\nOld why\n\nHow to apply:\nOld how\n',
    'both-b'
  )
  const markerResults = core.searchNotes([markerOnly, bothNote], {
    query: 'history',
    includeHistory: true
  })
  const bySlug = new Map(markerResults.results.map((r) => [r.slug, r]))
  assert.equal(bySlug.get('marker-a')?.matchedIn, 'history')
  assert.match(bySlug.get('marker-a')?.snippet ?? '', /history/i)
  assert.equal(bySlug.get('both-b')?.matchedIn, 'both')
  assert.match(bySlug.get('both-b')?.snippet ?? '', /history/i)
  // Without --include-history the marker itself is not searched in current content.
  const defaultMarker = core.searchNotes([markerOnly], { query: 'history' })
  assert.deepEqual(defaultMarker.results, [])

  // Streaming iterables produce byte-identical results to arrays.
  function* stream(items: core.TopicFull[]): Generator<core.TopicFull> {
    for (const item of items) yield item
  }
  const opts = { query: 'history', includeHistory: true, limit: Infinity }
  assert.deepEqual(core.searchNotes(stream([markerOnly, bothNote]), opts), core.searchNotes([markerOnly, bothNote], opts))
  assert.deepEqual(core.searchNotes({} as any, { query: 'history' }), {
    results: [],
    total: 0,
    expiredHidden: 0
  })

  // Limit normalization: default 10 for missing/invalid/non-positive values, Infinity keeps all.
  const many = Array.from({ length: 12 }, (_, i) =>
    core.parseTopicFull(
      `---\nid: "m${i}"\ntitle: "Needle ${i}"\ncategory: "reference"\ndescription: "needle ${i}"\nupdated: "2026-01-${String(i + 1).padStart(2, '0')}T00:00:00.000Z"\n---\n\n# Needle ${i}\n\n[Current Memory]\nWhy:\nneedle why ${i}\n\nHow to apply:\nneedle how ${i}\n`,
      `needle-${String(i).padStart(2, '0')}`
    )
  )
  for (const badLimit of [undefined, 0, -1, Number.NaN, 2.5, '5' as any]) {
    const result = core.searchNotes(many, { query: 'needle', limit: badLimit })
    assert.equal(result.results.length, 10, `limit=${String(badLimit)}`)
    assert.equal(result.total, 12)
  }
  assert.equal(core.searchNotes(many, { query: 'needle', limit: Infinity }).results.length, 12)
  assert.equal(core.searchNotes(many, { query: 'needle', limit: 5 }).results.length, 5)
})

test('renderIndex flattens multiline fields without touching normal spacing and budgets count all active notes', () => {
  const base = {
    category: 'reference',
    updated: '2026-01-01T00:00:00.000Z',
    expiresAt: null,
    strictOk: true
  }
  const multiline = core.parseTopicMeta(
    '---\nid: "n1"\ntitle: "Line1\\n  Line2"\ncategory: "convention"\ndescription: "Desc  double\\n- **fake**"\nupdated: "2026-01-02T00:00:00.000Z"\n---\n\n# Line1\n',
    'multi-line'
  )
  const normal = core.parseTopicMeta(
    '---\nid: "n2"\ntitle: "Double  Space"\ncategory: "reference"\ndescription: "Keep  Double"\nupdated: "2026-01-03T00:00:00.000Z"\n---\n\n# Double  Space\n',
    'normal-space'
  )
  const index = core.renderIndex([multiline, normal], 0)
  const entryLines = index.split('\n').filter((line) => line.startsWith('- **'))
  assert.equal(entryLines.length, 2)
  assert.ok(entryLines.includes('- **Double  Space** — `normal-space` — Keep  Double'))
  assert.ok(
    entryLines.includes('- **Line1 Line2** — `multi-line` — Desc  double - **fake**'),
    entryLines.join('\n')
  )
  assert.equal(index.split('\n').some((line) => line.trim() === '- **fake**'), false)

  const notes = Array.from({ length: 30 }, (_, i) => ({
    ...base,
    slug: `budget30-${String(i).padStart(2, '0')}`,
    title: `Budget30 note ${String(i).padStart(2, '0')}`,
    description: `Description ${i}`,
    category: i < 15 ? 'reference' : 'convention',
    updated: `2026-01-03T00:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}.000Z`
  }))
  const pbArgs = {
    name: 'Demo',
    projectPath: '/tmp/demo',
    cliPath: '/tmp/root/bin/pmem.mjs',
    language: 'en' as const,
    notes,
    maxNotes: 20
  }
  const full = core.renderPromptBlock({ ...pbArgs, maxLines: 0, maxChars: 0 })
  assert.match(full.split('\n')[0], /notes="30"/)
  assert.ok(full.includes('_Showing 20 of 30 memories (maxNotes=20).'))
  const clamped = core.renderPromptBlock({ ...pbArgs, maxLines: 10 })
  assert.ok(
    clamped.includes(
      '> WARNING: This index has 30 memories; only the first 7 are loaded due to the prompt budget (23 omitted). Use pmem search --project "/tmp/demo" --query "<keywords>" to find the rest.'
    ),
    clamped.slice(0, 1200)
  )
  assert.equal(clamped.includes('This index has 20 memories'), false)

  // Stopping right after the next section header drops the dangling header and blank line.
  const dangling = core.renderPromptBlock({ ...pbArgs, maxLines: 20 })
  const danglingLines = dangling.split('\n')
  const warningIdx = danglingLines.findIndex((line) => line.startsWith('> WARNING:'))
  const danglingBody = danglingLines.slice(1, warningIdx - 1)
  assert.equal(danglingBody.filter((line) => line.startsWith('- **')).length, 15)
  assert.ok(danglingBody.includes('## [reference]'))
  assert.equal(danglingBody.includes('## [convention]'), false)
  assert.equal(danglingBody[danglingBody.length - 1].startsWith('- **'), true)
  assert.ok(dangling.includes('only the first 15 are loaded due to the prompt budget (15 omitted)'))

  // Exact character boundary keeps only complete entries and handles extreme budgets safely.
  const fullLines = full.split('\n')
  const fullBody = fullLines.slice(1, fullLines.indexOf('## Check before starting') - 1)
  const exactPrefix = fullBody.slice(0, 4).join('\n')
  const exact = core.renderPromptBlock({ ...pbArgs, maxLines: 0, maxChars: exactPrefix.length })
  assert.ok(exact.includes(`\n${exactPrefix}\n\n> WARNING:`))
  assert.ok(exact.includes('only the first 1 are loaded due to the prompt budget (29 omitted)'))
  const shortOne = core.renderPromptBlock({ ...pbArgs, maxLines: 0, maxChars: exactPrefix.length - 1 })
  assert.ok(shortOne.includes('\n# Project Memory Index\n\n> WARNING:'))
  assert.ok(shortOne.includes('only the first 0 are loaded due to the prompt budget (30 omitted)'))
  const tiny = core.renderPromptBlock({ ...pbArgs, maxLines: 0, maxChars: 10 })
  assert.ok(tiny.includes('\n# Project \n\n> WARNING:'))
  assert.ok(tiny.includes('only the first 0 are loaded due to the prompt budget (30 omitted)'))
  const oneLine = core.renderPromptBlock({ ...pbArgs, maxLines: 1, maxChars: 0 })
  assert.ok(oneLine.includes('\n# Project Memory Index\n\n> WARNING:'))
  assert.ok(oneLine.includes('only the first 0 are loaded due to the prompt budget (30 omitted)'))

  // Multiline fields never break the one-entry-per-line invariant inside prompt-block.
  const multiBlock = core.renderPromptBlock({
    ...pbArgs,
    notes: [multiline],
    maxNotes: 0
  })
  const multiEntryLines = multiBlock.split('\n').filter((line) => line.startsWith('- **'))
  assert.equal(multiEntryLines.length, 1)
  assert.ok(multiEntryLines[0].includes('Line1 Line2'))
  assert.equal(multiBlock.split('\n').some((line) => line.trim() === '- **fake**'), false)
})
