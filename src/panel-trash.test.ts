import { assert, test } from 'orca/testing'

// panel/model.mjs is plain ESM with no TypeScript declarations. The Orca test runner imports it
// as-is, so keep the namespace import untyped here.
// @ts-ignore -- untyped .mjs module
import * as model from '../panel/model.mjs'

const {
  EN,
  ZH,
  collectBatchableNoteSlugs,
  getBatchSelectionState,
  nextSelectedIds,
  pruneSelectedIds,
  translate
} = model

test('nextSelectedIds toggles a single id without mutating inputs', () => {
  const current = ['a']
  const all = ['a', 'b', 'c']
  assert.deepEqual(nextSelectedIds(current, all, 'toggle-one', 'b'), ['a', 'b'])
  assert.deepEqual(nextSelectedIds(['a', 'b'], all, 'toggle-one', 'a'), ['b'])
  assert.deepEqual(nextSelectedIds([], all, 'toggle-one', 'c'), ['c'])
  assert.deepEqual(nextSelectedIds(current, all, 'toggle-one', 'b'), ['a', 'b'], 'repeat call is deterministic')
  assert.deepEqual(current, ['a'], 'input array must not be mutated')
  assert.deepEqual(all, ['a', 'b', 'c'], 'allIds array must not be mutated')
  // toggling twice returns to the original selection
  const once = nextSelectedIds(current, all, 'toggle-one', 'b')
  assert.deepEqual(nextSelectedIds(once, all, 'toggle-one', 'b'), ['a'])
})

test('nextSelectedIds toggle-one ignores empty/non-string target ids and dedupes inputs', () => {
  assert.deepEqual(nextSelectedIds(['a'], ['a'], 'toggle-one', ''), ['a'])
  assert.deepEqual(nextSelectedIds(['a'], ['a'], 'toggle-one', '   '), ['a'])
  assert.deepEqual(nextSelectedIds(['a'], ['a'], 'toggle-one', null), ['a'])
  assert.deepEqual(nextSelectedIds(['a', 'a', '', 5, 'b'], [], 'toggle-one', 'c'), ['a', 'b', 'c'])
  assert.deepEqual(nextSelectedIds(new Set(['a', 'b']), [], 'toggle-one', 'a'), ['b'])
})

test('nextSelectedIds toggle-all selects every id, clears when all are selected, and handles partial selection', () => {
  const all = ['t1', 't2', 't3']
  assert.deepEqual(nextSelectedIds([], all, 'toggle-all'), ['t1', 't2', 't3'])
  assert.deepEqual(nextSelectedIds(['t2'], all, 'toggle-all'), ['t1', 't2', 't3'])
  assert.deepEqual(nextSelectedIds(['t1', 't2', 't3'], all, 'toggle-all'), [])
  assert.deepEqual(nextSelectedIds(['t1', 't2', 't3', 'stale'], all, 'toggle-all'), [])
  assert.deepEqual(nextSelectedIds(['t1', 'stale'], all, 'toggle-all'), ['t1', 't2', 't3'])
  assert.deepEqual(nextSelectedIds(['t1'], [], 'toggle-all'), [])
  assert.deepEqual(nextSelectedIds(['t1'], null, 'toggle-all'), [])
})

test('nextSelectedIds supports clear, unknown actions and malformed input', () => {
  assert.deepEqual(nextSelectedIds(['a', 'b'], ['a', 'b'], 'clear'), [])
  assert.deepEqual(nextSelectedIds(['a', 'b'], ['a', 'b'], 'unknown'), ['a', 'b'])
  assert.deepEqual(nextSelectedIds(null, null, 'clear'), [])
  assert.deepEqual(nextSelectedIds(undefined, undefined, 'unknown'), [])
  assert.deepEqual(nextSelectedIds('a', [], 'toggle-one', 'b'), ['b'])
})

test('pruneSelectedIds keeps valid ids in current order and drops stale entries', () => {
  assert.deepEqual(pruneSelectedIds(['b', 'x', 'a', 'b'], ['a', 'b', 'c']), ['b', 'a'])
  assert.deepEqual(pruneSelectedIds(['b', 'a'], []), [])
  assert.deepEqual(pruneSelectedIds([], ['a']), [])
  assert.deepEqual(pruneSelectedIds(new Set(['a', 'stale']), new Set(['a'])), ['a'])
  assert.deepEqual(pruneSelectedIds(null, ['a']), [])
  assert.deepEqual(pruneSelectedIds(['a'], null), [])
  assert.deepEqual(pruneSelectedIds(['a', '', 3], ['a', '']), ['a'])
})

test('getBatchSelectionState reports none, partial, all and empty states', () => {
  assert.deepEqual(getBatchSelectionState([], ['a', 'b']), {
    selectedCount: 0,
    allSelected: false,
    someSelected: false,
    indeterminate: false
  })
  assert.deepEqual(getBatchSelectionState(['a'], ['a', 'b']), {
    selectedCount: 1,
    allSelected: false,
    someSelected: true,
    indeterminate: true
  })
  assert.deepEqual(getBatchSelectionState(['a', 'b'], ['a', 'b']), {
    selectedCount: 2,
    allSelected: true,
    someSelected: false,
    indeterminate: false
  })
  assert.deepEqual(getBatchSelectionState(['a'], []), {
    selectedCount: 0,
    allSelected: false,
    someSelected: false,
    indeterminate: false
  })
  // selected ids outside the visible list do not inflate the visible selection count
  assert.deepEqual(getBatchSelectionState(['a', 'hidden'], ['a', 'b']), {
    selectedCount: 1,
    allSelected: false,
    someSelected: true,
    indeterminate: true
  })
  assert.deepEqual(getBatchSelectionState(['hidden'], ['a', 'b']), {
    selectedCount: 0,
    allSelected: false,
    someSelected: false,
    indeterminate: false
  })
  assert.deepEqual(getBatchSelectionState(new Set(['a', 'b']), new Set(['a', 'b'])), {
    selectedCount: 2,
    allSelected: true,
    someSelected: false,
    indeterminate: false
  })
})

test('collectBatchableNoteSlugs in browse mode follows filterNotes and category filter', () => {
  const notes = [
    { slug: 'alpha', category: 'convention', title: 'Deploy guide', description: 'd', why: 'w', how: 'h' },
    { slug: 'beta', category: 'reference', title: 'Beta', description: 'release', why: 'w', how: 'h' },
    { slug: 'gamma', category: 'temp', title: 'Gamma', description: 'deploy temp', why: 'w', how: 'h' }
  ]
  assert.deepEqual(
    collectBatchableNoteSlugs({ notes, searchActive: false, search: '', category: 'all' }),
    ['alpha', 'beta', 'gamma']
  )
  assert.deepEqual(
    collectBatchableNoteSlugs({ notes, searchActive: false, search: 'deploy', category: 'all' }),
    ['alpha', 'gamma']
  )
  assert.deepEqual(
    collectBatchableNoteSlugs({ notes, searchActive: false, search: '', category: 'reference' }),
    ['beta']
  )
  assert.deepEqual(
    collectBatchableNoteSlugs({ notes, searchActive: false, search: 'release', category: 'convention' }),
    []
  )
  // whitespace-only search behaves as browse mode
  assert.deepEqual(
    collectBatchableNoteSlugs({ notes, searchActive: false, search: '   ', category: 'all' }),
    ['alpha', 'beta', 'gamma']
  )
})

test('collectBatchableNoteSlugs in search mode only returns local writable slugs in item order', () => {
  const notes = [
    { slug: 'local-a', title: 'Local A', why: 'w', how: 'h' },
    { slug: 'local-b', title: 'Local B', why: 'w', how: 'h' }
  ]
  const searchItems = [
    { slug: 'lenient-only', snippet: 'x' },
    { slug: 'local-b', snippet: 'y' },
    { slug: 'local-a', snippet: 'z' },
    { slug: 'lenient-two', snippet: 'w' },
    { slug: 'local-b', snippet: 'dup' }
  ]
  assert.deepEqual(
    collectBatchableNoteSlugs({ notes, searchActive: true, searchItems, search: 'q', category: 'all' }),
    ['local-b', 'local-a']
  )
  assert.deepEqual(
    collectBatchableNoteSlugs({ notes, searchActive: true, searchItems: [], search: 'q', category: 'all' }),
    []
  )
})

test('collectBatchableNoteSlugs tolerates malformed inputs', () => {
  assert.deepEqual(collectBatchableNoteSlugs(null), [])
  assert.deepEqual(collectBatchableNoteSlugs({}), [])
  assert.deepEqual(collectBatchableNoteSlugs({ notes: 'nope' }), [])
  assert.deepEqual(collectBatchableNoteSlugs({ notes: [null, { slug: '' }, { title: 'no slug' }] }), [])
  assert.deepEqual(
    collectBatchableNoteSlugs({ notes: [{ slug: 'ok' }], searchActive: true, searchItems: 'nope' }),
    []
  )
  assert.deepEqual(
    collectBatchableNoteSlugs({
      notes: [{ slug: 'ok' }],
      searchActive: true,
      searchItems: [null, { slug: '' }, { slug: 'ok' }, { slug: 'ok' }]
    }),
    ['ok']
  )
})

test('batch selection and trash view copy keys exist symmetrically in EN and ZH', () => {
  const keys = [
    'trash.open',
    'trash.back',
    'trash.viewDesc',
    'trash.emptyTitle',
    'trash.restoreSelected',
    'trash.purgeSelected',
    'trash.purgeAll',
    'trash.confirmPurgeSelected',
    'trash.confirmPurgeSelectedButton',
    'trash.confirmPurgeAll',
    'trash.confirmPurgeAllButton',
    'batch.selectAll',
    'batch.selected',
    'batch.selectItem',
    'noteBatch.toggle',
    'noteBatch.label',
    'noteBatch.cancel',
    'noteBatch.delete',
    'noteBatch.confirmDelete',
    'noteBatch.confirmDeleteButton',
    'notice.trashRestoredBatch',
    'notice.trashRestoreFailed',
    'notice.trashPurgedBatch',
    'notice.trashCleared',
    'notice.notesTrashedBatch',
    'notice.notesTrashMissing'
  ]
  const placeholdersOf = (text: string): string[] =>
    [...new Set(text.match(/\{[a-zA-Z0-9_]+\}/g) ?? [])].sort()
  for (const key of keys) {
    assert.equal(typeof EN[key], 'string', `EN[${key}]`)
    assert.equal(typeof ZH[key], 'string', `ZH[${key}]`)
    assert.ok(EN[key].trim().length > 0, `EN[${key}] must not be blank`)
    assert.ok(ZH[key].trim().length > 0, `ZH[${key}] must not be blank`)
    assert.deepEqual(placeholdersOf(ZH[key]), placeholdersOf(EN[key]), `placeholder mismatch for ${key}`)
    assert.equal((EN[key].match(/\|/g) ?? []).length, 0, `${key} should not be pluralized`)
    assert.equal((ZH[key].match(/\|/g) ?? []).length, 0, `${key} should not be pluralized`)
  }

  assert.equal(EN['trash.open'], 'Trash')
  assert.equal(ZH['trash.open'], '回收站')
  assert.equal(EN['trash.restoreSelected'], 'Restore selected')
  assert.equal(ZH['trash.restoreSelected'], '恢复所选')
  assert.equal(EN['trash.purgeSelected'], 'Delete selected')
  assert.equal(ZH['trash.purgeSelected'], '删除所选')
  assert.equal(EN['trash.purgeAll'], 'Empty trash')
  assert.equal(ZH['trash.purgeAll'], '清空回收站')
  assert.equal(
    translate('zh-CN', 'trash.confirmPurgeSelected', { n: 2 }),
    '确认彻底删除所选 2 条？删除后不可恢复。'
  )
  assert.equal(
    translate('en', 'trash.confirmPurgeSelected', { n: 2 }),
    'Permanently delete the selected 2 memories? This cannot be undone.'
  )
  assert.equal(
    translate('zh-CN', 'trash.confirmPurgeAll', { n: 3 }),
    '确认清空回收站全部 3 条？全部永久删除、不可恢复。'
  )
  assert.equal(
    translate('en', 'trash.confirmPurgeAll', { n: 3 }),
    'Empty all 3 items from trash? Everything is permanently deleted.'
  )
  assert.equal(
    translate('zh-CN', 'noteBatch.confirmDelete', { n: 4 }),
    '将所选 4 条移入回收站（7 天内可找回）。'
  )
  assert.equal(
    translate('en', 'noteBatch.confirmDelete', { n: 4 }),
    'Move the selected 4 memories to trash (recoverable for 7 days).'
  )
  assert.equal(translate('zh-CN', 'batch.selected', { n: 5 }), '已选 5')
  assert.equal(translate('en', 'batch.selected', { n: 5 }), '5 selected')
  assert.equal(translate('zh-CN', 'notice.trashRestoredBatch', { n: 2 }), '已恢复 2 条记忆')
  assert.equal(translate('en', 'notice.trashRestoredBatch', { n: 2 }), 'Restored 2 memories')
  assert.equal(translate('zh-CN', 'notice.trashPurgedBatch', { n: 1 }), '已彻底删除 1 条记忆')
  assert.equal(translate('en', 'notice.trashCleared', { n: 3 }), 'Emptied trash (3 items)')
  assert.equal(translate('zh-CN', 'notice.notesTrashedBatch', { n: 2 }), '已将 2 条移入回收站')
  assert.equal(translate('en', 'notice.notesTrashMissing', { n: 1 }), '1 no longer existed')
})
