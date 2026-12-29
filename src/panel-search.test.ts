import { assert, test } from 'orca/testing'

// panel/model.mjs is plain ESM with no TypeScript declarations. The Orca test runner imports it
// as-is, so keep the namespace import untyped here.
// @ts-ignore -- untyped .mjs module
import * as model from '../panel/model.mjs'

const {
  EN,
  ZH,
  buildSearchItemsView,
  buildSearchRequestPayload,
  isLocalWritableNote,
  isSearchActive,
  isSearchComposingEvent,
  matchedInLabelKey,
  normalizeSearchResults,
  noteFromSearchDetail,
  searchNoticeText
} = model

test('isSearchActive treats empty and whitespace-only queries as browse mode', () => {
  assert.equal(isSearchActive(''), false)
  assert.equal(isSearchActive('   '), false)
  assert.equal(isSearchActive('\t\n'), false)
  assert.equal(isSearchActive(null), false)
  assert.equal(isSearchActive(undefined), false)
  assert.equal(isSearchActive('abc'), true)
  assert.equal(isSearchActive('  abc  '), true)
})

test('buildSearchRequestPayload builds the frozen pm.search input contract', () => {
  assert.deepEqual(
    buildSearchRequestPayload({
      ref: { projectId: 'p1', path: '/repo/a', name: 'alpha' },
      query: '  deploy checklist  ',
      limit: 200,
      includeHistory: true,
      includeExpired: false,
      category: 'temp'
    }),
    {
      projectId: 'p1',
      query: 'deploy checklist',
      path: '/repo/a',
      name: 'alpha',
      limit: 200,
      includeHistory: true,
      includeExpired: false,
      category: 'temp'
    }
  )
})

test('buildSearchRequestPayload defaults limit, category and flags safely', () => {
  assert.deepEqual(buildSearchRequestPayload({ ref: { projectId: 'p1' }, query: 'x' }), {
    projectId: 'p1',
    query: 'x',
    limit: 200,
    includeHistory: false,
    includeExpired: false,
    category: 'all'
  })
  assert.equal(
    buildSearchRequestPayload({ ref: { projectId: 'p1' }, query: 'x', category: 'unknown' }).category,
    'all'
  )
  assert.equal(buildSearchRequestPayload({ ref: { projectId: 'p1' }, query: 'x', limit: 50 }).limit, 50)
  assert.equal(buildSearchRequestPayload({ ref: { projectId: 'p1' }, query: 'x', limit: -3 }).limit, 200)
})

test('buildSearchRequestPayload refuses empty queries or missing projectId', () => {
  assert.equal(buildSearchRequestPayload({ ref: { projectId: 'p1' }, query: '   ' }), null)
  assert.equal(buildSearchRequestPayload({ ref: { projectId: '' }, query: 'x' }), null)
  assert.equal(buildSearchRequestPayload({ ref: { projectId: '   ' }, query: 'x' }), null)
  assert.equal(buildSearchRequestPayload(null), null)
  assert.equal(buildSearchRequestPayload({ query: 'x' }), null)
})

test('normalizeSearchResults keeps backend relevance order and normalizes items', () => {
  const normalized = normalizeSearchResults({
    items: [
      {
        slug: 'a',
        title: 'Alpha',
        category: 'convention',
        score: 9.5,
        snippet: '…alpha…',
        expiresAt: null,
        updated: '2026-12-01T00:00:00.000Z',
        matchedIn: 'both'
      },
      null,
      { slug: '', title: 'no slug' },
      {
        slug: 'b',
        title: 42,
        category: 'bogus',
        score: 'high',
        snippet: 7,
        expiresAt: '',
        updated: 5,
        matchedIn: 'nope'
      }
    ],
    total: 12,
    expiredHidden: 3.8
  })
  assert.deepEqual(normalized, {
    items: [
      {
        slug: 'a',
        title: 'Alpha',
        category: 'convention',
        score: 9.5,
        snippet: '…alpha…',
        expiresAt: null,
        updated: '2026-12-01T00:00:00.000Z',
        matchedIn: 'both'
      },
      {
        slug: 'b',
        title: '',
        category: '',
        score: 0,
        snippet: '',
        expiresAt: null,
        updated: '',
        matchedIn: ''
      }
    ],
    total: 12,
    expiredHidden: 3
  })
})

test('normalizeSearchResults tolerates malformed responses and fills totals', () => {
  assert.deepEqual(normalizeSearchResults(null), { items: [], total: 0, expiredHidden: 0 })
  assert.deepEqual(normalizeSearchResults({ items: 'nope' }), { items: [], total: 0, expiredHidden: 0 })
  assert.deepEqual(
    normalizeSearchResults({ items: [{ slug: 'only' }] }),
    {
      items: [
        {
          slug: 'only',
          title: '',
          category: '',
          score: 0,
          snippet: '',
          expiresAt: null,
          updated: '',
          matchedIn: ''
        }
      ],
      total: 1,
      expiredHidden: 0
    }
  )
  assert.equal(normalizeSearchResults({ items: [], total: -5, expiredHidden: -2 }).total, 0)
  assert.equal(normalizeSearchResults({ items: [], total: -5, expiredHidden: -2 }).expiredHidden, 0)
})

test('noteFromSearchDetail maps pm.getNote output into a card-ready note', () => {
  const now = Date.parse('2026-12-29T00:00:00.000Z')
  const note = noteFromSearchDetail(
    {
      slug: 's1',
      title: 'Title',
      category: 'temp',
      description: 'Desc',
      updated: '2026-12-28T00:00:00.000Z',
      expiresAt: '2026-12-30T00:00:00.000Z',
      why: 'Why text',
      how: 'How text',
      content: '# raw',
      expired: false
    },
    now
  )
  assert.deepEqual(note, {
    slug: 's1',
    title: 'Title',
    category: 'temp',
    description: 'Desc',
    updated: '2026-12-28T00:00:00.000Z',
    expiresAt: '2026-12-30T00:00:00.000Z',
    why: 'Why text',
    how: 'How text',
    content: '# raw',
    expired: false
  })
  assert.equal(noteFromSearchDetail({ slug: 't', expiresAt: '2026-12-28T00:00:00.000Z' }, now).expired, true)
  assert.equal(noteFromSearchDetail({ slug: 't', expiresAt: '2026-12-30T00:00:00.000Z' }, now).expired, false)
  assert.equal(noteFromSearchDetail({ slug: 't', category: 'weird' }).category, '')
  assert.equal(noteFromSearchDetail(null), null)
  assert.equal(noteFromSearchDetail({ title: 'no slug' }), null)
})

test('buildSearchItemsView preserves backend order and prefers local over fetched notes', () => {
  const localA = { slug: 'a', title: 'Local A', why: 'w', how: 'h' }
  const localB = { slug: 'b', title: 'Local B', why: 'w', how: 'h' }
  const fetchedB = { slug: 'b', title: 'Fetched B' }
  const fetchedC = { slug: 'c', title: 'Fetched C' }
  const items = [
    { slug: 'c', snippet: 'third' },
    { slug: 'a', snippet: 'first' },
    { slug: 'b', snippet: 'second' },
    { slug: 'd', snippet: 'fourth' }
  ]
  const views = buildSearchItemsView(items, [localB, localA], { b: fetchedB, c: fetchedC })
  assert.deepEqual(
    views.map(
      (entry: {
        item: { slug: string }
        note: { slug: string; title: string } | null
        readOnly: boolean
      }) => ({
        slug: entry.item.slug,
        noteTitle: entry.note ? entry.note.title : null,
        readOnly: entry.readOnly
      })
    ),
    [
      { slug: 'c', noteTitle: 'Fetched C', readOnly: true },
      { slug: 'a', noteTitle: 'Local A', readOnly: false },
      { slug: 'b', noteTitle: 'Local B', readOnly: false },
      { slug: 'd', noteTitle: null, readOnly: true }
    ]
  )
  assert.deepEqual(buildSearchItemsView(null, [], {}), [])
  assert.deepEqual(buildSearchItemsView([{ slug: '' }, null], [], {}), [])
})

test('isLocalWritableNote matches only slugs present in the local strict note list', () => {
  const notes = [
    { slug: 'local-a', title: 'Local A' },
    null,
    { title: 'no slug' },
    { slug: 'local-b', why: 'w', how: 'h' }
  ]
  assert.equal(isLocalWritableNote(notes, 'local-a'), true)
  assert.equal(isLocalWritableNote(notes, 'local-b'), true)
  assert.equal(isLocalWritableNote(notes, 'lenient-only'), false)
  assert.equal(isLocalWritableNote([{ slug: 'x' }], 'y'), false)
  assert.equal(isLocalWritableNote(null, 'x'), false)
  assert.equal(isLocalWritableNote(undefined, 'x'), false)
  assert.equal(isLocalWritableNote({ 0: { slug: 'x' } }, 'x'), false)
  assert.equal(isLocalWritableNote([{ slug: 'x' }], ''), false)
  assert.equal(isLocalWritableNote([{ slug: 'x' }], null), false)
  // Presence in the strict list is the sole writable signal, not field completeness.
  assert.equal(isLocalWritableNote([{ slug: 'bare' }], 'bare'), true)
})

test('buildSearchItemsView marks getNote-filled lenient notes read-only even with full fields', () => {
  const fetched = {
    'lenient-note': {
      slug: 'lenient-note',
      title: 'Lenient',
      description: 'd',
      why: 'w',
      how: 'h',
      content: '# raw',
      expired: false
    }
  }
  const views = buildSearchItemsView(
    [{ slug: 'lenient-note' }, { slug: 'local-note' }],
    [{ slug: 'local-note', title: 'Local', why: 'w', how: 'h' }],
    fetched
  )
  assert.equal(views[0].readOnly, true)
  assert.equal(views[0].note, fetched['lenient-note'])
  assert.equal(views[1].readOnly, false)
  assert.equal(buildSearchItemsView([{ slug: 'lenient-note' }], [], fetched)[0].readOnly, true)
})

test('isSearchComposingEvent trusts real InputEvent isComposing and falls back to state', () => {
  // Synthetic Event('input') without isComposing keeps the previous composition flag behavior.
  assert.equal(isSearchComposingEvent(true, undefined), true)
  assert.equal(isSearchComposingEvent(false, undefined), false)
  assert.equal(isSearchComposingEvent(true, null), true)
  assert.equal(isSearchComposingEvent(false, null), false)
  // A real InputEvent reports isComposing accurately even if the flag got stuck after a re-render.
  assert.equal(isSearchComposingEvent(true, false), false)
  assert.equal(isSearchComposingEvent(false, true), true)
  assert.equal(isSearchComposingEvent(false, false), false)
  assert.equal(isSearchComposingEvent(true, true), true)
})

test('matchedInLabelKey only labels history and both matches', () => {
  assert.equal(matchedInLabelKey('history'), 'search.matchedHistory')
  assert.equal(matchedInLabelKey('both'), 'search.matchedBoth')
  assert.equal(matchedInLabelKey('current'), null)
  assert.equal(matchedInLabelKey(''), null)
  assert.equal(matchedInLabelKey(undefined), null)
})

test('searchNoticeText renders hidden and include-expired toggle copy in both locales', () => {
  assert.equal(
    searchNoticeText('zh-CN', { expiredHidden: 2, includeExpired: false }),
    '已隐藏 2 条已过期临时记忆 · 点击显示'
  )
  assert.equal(
    searchNoticeText('en', { expiredHidden: 2, includeExpired: false }),
    '2 expired temp memories hidden · Show'
  )
  assert.equal(searchNoticeText('zh-CN', { expiredHidden: 0, includeExpired: false }), null)
  assert.equal(
    searchNoticeText('zh-CN', { expiredHidden: 0, includeExpired: true }),
    '已显示过期临时记忆 · 点击隐藏'
  )
  assert.equal(
    searchNoticeText('en', { expiredHidden: 4, includeExpired: true }),
    'Expired temp memories included · Hide'
  )
  assert.equal(searchNoticeText('en', null), null)
})

test('search copy keys exist symmetrically in EN and ZH', () => {
  const keys = [
    'search.includeHistory',
    'search.searching',
    'search.error',
    'search.matchedHistory',
    'search.matchedBoth',
    'search.expiredHidden',
    'search.expiredIncluded',
    'search.readOnlyNotice'
  ]
  for (const key of keys) {
    assert.equal(typeof EN[key], 'string', `EN[${key}]`)
    assert.equal(typeof ZH[key], 'string', `ZH[${key}]`)
    assert.ok(EN[key].trim().length > 0, `EN[${key}] must not be blank`)
    assert.ok(ZH[key].trim().length > 0, `ZH[${key}] must not be blank`)
  }
  assert.equal(EN['search.includeHistory'], 'Include history revisions')
  assert.equal(ZH['search.includeHistory'], '含历史修订')
  assert.equal(
    EN['search.readOnlyNotice'],
    'Incomplete note: read-only view (edit the Markdown file directly to change it)'
  )
  assert.equal(
    ZH['search.readOnlyNotice'],
    '格式不完整的条目仅支持只读查看（如需修改请直接编辑对应 Markdown 文件）'
  )
  assert.equal(model.translate('zh-CN', 'search.error', { message: 'boom' }), '搜索失败：boom')
  assert.equal(model.translate('en', 'search.error', { message: 'boom' }), 'Search failed: boom')
})
