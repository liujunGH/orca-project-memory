import { assert, test } from 'orca/testing'

// panel/model.mjs is plain ESM with no TypeScript declarations. The Orca test runner imports it
// as-is, so keep the namespace import untyped here.
// @ts-ignore -- untyped .mjs module
import * as model from '../panel/model.mjs'

const {
  CATEGORIES,
  CATEGORY_FILTERS,
  DEFAULT_MAX_NOTES,
  EN,
  EXECUTION_MODES,
  FREQUENCIES,
  LANGUAGE_SETTINGS,
  MAX_MAX_NOTES,
  MESSAGES,
  MESSAGE_KEYS,
  MIN_MAX_NOTES,
  MISSED_POLICIES,
  RUN_RANGES,
  RUN_STATUSES,
  RUN_TRIGGERS,
  SOFT_NOTE_REMINDER_THRESHOLD,
  TABS,
  VIEWS,
  WEEKDAYS,
  ZH,
  TRASH_RETENTION_DAYS,
  actionLabel,
  buildApplyContext,
  buildMaxNotesOverridePatch,
  buildModelOverridePatch,
  buildProjectUsageRows,
  buildRunsQuery,
  buildScheduleOverridePatch,
  buildSettingsPayload,
  categoryLabel,
  categoryShortLabel,
  CONSOLIDATION_POLL_INTERVAL_MS,
  CONSOLIDATION_POLL_MAX_DELAY_MS,
  computeNextRunAt,
  computePlanStats,
  consolidateStatusLine,
  consolidationJobError,
  consolidationJobResult,
  consolidationPollDelayMs,
  countDiffStats,
  createMaxNotesOverrideDraft,
  createModelOverrideDraft,
  createScheduleOverrideDraft,
  describeGlobalScheduleStatus,
  describeRealtimeSchedule,
  describeSchedule,
  describeScheduleWithNext,
  draftFromNote,
  effectiveRealtimeSchedule,
  effectiveSchedule,
  emptyNoteDraft,
  filterAgentDiscovery,
  filterInstalledAgents,
  filterNotes,
  filterRunsForDisplay,
  formatAgentInstallLabel,
  formatClockTime,
  formatDate,
  formatDateTime,
  formatDurationMs,
  formatExpiry,
  formatModelValue,
  formatNextRunLabel,
  formatRelativeTime,
  formatRunMetrics,
  formatScheduleShort,
  formatScheduleSummary,
  frequencyLabel,
  headerStatusText,
  initialPlanSelection,
  isConsolidationJobTerminal,
  isSelectablePlanAction,
  isValidTimeOfDay,
  localizeCommitSubject,
  localizeErrorMessage,
  localizeGitStat,
  localizePlanReason,
  localizeRunSummary,
  markPlanIgnored,
  maxNotesToInputValue,
  maxNotesValueLabel,
  missedPolicyLabel,
  missingTranslations,
  modeLabel,
  modelsForAgent,
  normalizeMaxNotesValue,
  normalizeRealtimeSchedule,
  normalizeSettingsTimeoutMs,
  noteLimitStatus,
  parseDiffLines,
  parseMaxNotesInput,
  planStatusLabel,
  projectMaxNotesCurrentText,
  projectModelCurrentText,
  projectOptionLabel,
  projectRulesCurrentText,
  projectScheduleCurrentText,
  projectSourcesText,
  resolveLocale,
  resultStatusLabel,
  runCountsText,
  runDetailRows,
  runModelText,
  runRangeLabel,
  runStatusLabel,
  runTokenDetailText,
  runTokenText,
  runTriggerFilterLabel,
  runTriggerLabel,
  scheduleOverrideHasValues,
  selectedPlanActions,
  settingsDraftFromConfig,
  shortSha,
  timeoutMsToSeconds,
  timeoutSecondsToMs,
  togglePlanSelection,
  translate,
  translatePlural,
  trashReasonLabel,
  trashRemainingDays,
  trashRemainingLabel,
  uniqueModels,
  validateNoteDraft,
  weekdayLabel,
  weekdayShortLabel
} = model

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

// Construct an explicit local wall-clock instant so schedule tests never depend on the real clock.
function atLocal(year: number, monthIndex: number, day: number, hours = 0, minutes = 0): Date {
  return new Date(year, monthIndex, day, hours, minutes, 0, 0)
}

// Assert a next-run result parses back to exactly the expected local wall-clock instant.
function expectLocalMoment(iso: unknown, expected: Date, label: string): void {
  assert.equal(typeof iso, 'string', `${label} should return an ISO string`)
  const parsed = new Date(iso as string)
  assert.equal(Number.isNaN(parsed.getTime()), false, `${label} should be a parseable timestamp`)
  assert.equal(parsed.getTime(), expected.getTime(), `${label} should match the expected instant`)
  assert.equal(localDateTime(parsed), localDateTime(expected), `${label} local wall clock`)
}

// Derive expected local-date strings from the Date object itself so the suite is timezone-safe.
function localDateTime(date: Date): string {
  return `${String(date.getFullYear()).padStart(4, '0')}-${pad2(date.getMonth() + 1)}-${pad2(
    date.getDate()
  )} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

function localDate(date: Date): string {
  return `${String(date.getFullYear()).padStart(4, '0')}-${pad2(date.getMonth() + 1)}-${pad2(
    date.getDate()
  )}`
}

function placeholdersOf(text: string): string[] {
  return [...new Set(text.match(/\{[a-zA-Z0-9_]+\}/g) ?? [])].sort()
}

function pipeCount(text: string): number {
  return (text.match(/\|/g) ?? []).length
}

function validNoteDraft(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    title: 'Release workflow',
    category: 'convention',
    description: 'How releases are cut.',
    why: 'Avoids broken tags.',
    how: 'Run the release script.',
    expiresAt: '',
    ...overrides
  }
}

function makePlanResult(): { actions: Array<Record<string, unknown> | null> } {
  return {
    actions: [
      { action: 'add', status: 'apply', title: 'Add A' },
      { action: 'update', status: 'apply', title: 'Update U' },
      { action: 'delete', status: 'apply', title: 'Delete X' },
      { action: 'delete', status: 'skip', title: 'Skip S' },
      { action: 'noop', status: 'noop', title: 'Noop N' },
      { action: 'add', status: 'apply', title: 'Ignored I' },
      { action: 'update', status: 'noop', title: 'Noop Update NU' },
      { action: 'update', status: 'apply', title: 'Deselected D' }
    ]
  }
}

// ---------------------------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------------------------

test('panel view model constants match the supported UI domains', () => {
  assert.deepEqual(CATEGORIES, ['reference', 'convention', 'temp'])
  assert.deepEqual(CATEGORY_FILTERS, ['all', 'reference', 'convention', 'temp'])
  assert.deepEqual(TABS, ['memories', 'consolidate', 'project'])
  assert.deepEqual(FREQUENCIES, ['daily', 'every-2-days', 'weekly'])
  assert.deepEqual(WEEKDAYS, [0, 1, 2, 3, 4, 5, 6])
  assert.deepEqual(MISSED_POLICIES, ['catch-up', 'skip'])
  assert.deepEqual(EXECUTION_MODES, ['openai-http', 'agent-cli'])
  assert.deepEqual(LANGUAGE_SETTINGS, ['auto', 'zh-CN', 'en'])
})

test('panel view model constants cover the runs and global views', () => {
  assert.deepEqual(VIEWS, ['project', 'runs', 'global-settings'])
  assert.deepEqual(RUN_RANGES, ['today', '7d', 'all'])
  assert.deepEqual(RUN_TRIGGERS, ['all', 'scheduled', 'catch-up', 'debounce', 'manual', 'preview'])
  assert.deepEqual(RUN_STATUSES, ['completed', 'skipped', 'preview', 'error'])
})

// ---------------------------------------------------------------------------------------------
// i18n completeness
// ---------------------------------------------------------------------------------------------

test('missingTranslations is empty and both dictionaries share the exact same key set', () => {
  assert.deepEqual(missingTranslations(), [])

  assert.ok(MESSAGE_KEYS.length > 0, 'MESSAGE_KEYS must not be empty')
  assert.equal(new Set(MESSAGE_KEYS).size, MESSAGE_KEYS.length, 'MESSAGE_KEYS has duplicates')
  assert.deepEqual(MESSAGE_KEYS, Object.keys(EN), 'MESSAGE_KEYS mirrors the English dictionary')
  assert.deepEqual(
    [...Object.keys(ZH)].sort(),
    [...Object.keys(EN)].sort(),
    'English and Chinese dictionaries have the same keys'
  )

  for (const key of MESSAGE_KEYS) {
    assert.equal(typeof EN[key], 'string', `EN[${key}] must be a string`)
    assert.ok(EN[key].length > 0, `EN[${key}] must not be empty`)
    assert.equal(typeof ZH[key], 'string', `ZH[${key}] must be a string`)
    assert.ok(ZH[key].length > 0, `ZH[${key}] must not be empty`)
  }

  assert.equal(MESSAGES.en, EN)
  assert.equal(MESSAGES['zh-CN'], ZH)
})

test('every translation key keeps placeholder sets and plural pipe counts symmetric', () => {
  for (const key of MESSAGE_KEYS) {
    assert.deepEqual(
      placeholdersOf(ZH[key]),
      placeholdersOf(EN[key]),
      `placeholder mismatch for ${key}`
    )
    assert.equal(pipeCount(ZH[key]), pipeCount(EN[key]), `plural pipe mismatch for ${key}`)
  }

  // Only these keys are pluralized today; guard that a new plural key is covered above.
  const pluralKeys = MESSAGE_KEYS.filter((key: string) => pipeCount(EN[key]) > 0)
  assert.deepEqual(pluralKeys.sort(), [
    'header.projects',
    'header.statusManual',
    'header.statusProject',
    'header.statusScheduled',
    'probe.found',
    'runs.metrics.calls',
    'runs.schedule.statusOn',
    'runs.usage.meta'
  ])
})

test('every UI domain has non-empty bilingual copy', () => {
  const domains: Array<[string, RegExp]> = [
    ['header', /^header\./],
    ['tabs', /^(tabs?|tab)\./],
    ['common', /^common\./],
    ['notes', /^(note|noteForm|category|source|badge|expiry|time)\./],
    ['consolidate', /^(consolidate|run)\./],
    ['plan', /^(plan|action|planStatus|resultStatus|mode)\./],
    ['project', /^project\./],
    ['trash', /^trash\./],
    ['runs', /^runs\./],
    ['global', /^global\./],
    ['rules', /^rules\./],
    ['settings', /^settings\./],
    ['errors', /^(noteForm|probe|agent)\./]
  ]
  for (const [domain, pattern] of domains) {
    const keys = MESSAGE_KEYS.filter((key: string) => pattern.test(key))
    assert.ok(keys.length >= 3, `domain ${domain} should have several keys, found ${keys.length}`)
    for (const key of keys) {
      assert.equal(typeof EN[key], 'string', `EN[${key}] (${domain}) must be a string`)
      assert.ok(EN[key].trim().length > 0, `EN[${key}] (${domain}) must not be blank`)
      assert.equal(typeof ZH[key], 'string', `ZH[${key}] (${domain}) must be a string`)
      assert.ok(ZH[key].trim().length > 0, `ZH[${key}] (${domain}) must not be blank`)
    }
  }
})

test('representative copy from each UI domain matches the bilingual contract', () => {
  const samples: Array<[string, string, string]> = [
    [
      'header.statusScheduled',
      '{n} memory · Inherited ({short})|{n} memories · Inherited ({short})',
      '{n} 条记忆 · 继承全局（{short}）|{n} 条记忆 · 继承全局（{short}）'
    ],
    [
      'header.statusProject',
      '{n} memory · Project ({short})|{n} memories · Project ({short})',
      '{n} 条记忆 · 本项目（{short}）|{n} 条记忆 · 本项目（{short}）'
    ],
    ['header.statusManual', '{n} memory · Manual only|{n} memories · Manual only', '{n} 条记忆 · 仅手动|{n} 条记忆 · 仅手动'],
    ['header.scheduleToggleLabel', 'Auto sync', '定时整理'],
    ['header.runs', 'Runs', '记录'],
    ['header.global', 'Global', '全局'],
    ['tabs.label', 'Project Memory sections', '项目记忆功能分区'],
    ['tab.memories', 'Notes', '记忆'],
    ['tab.consolidate', 'Sync', '整理'],
    ['tab.rules', 'Rules', '规则'],
    ['tab.settings', 'Settings', '设置'],
    ['tab.project', 'Project', '本项目'],
    ['common.save', 'Save', '保存'],
    ['common.noMatchingTitle', 'No matching memories', '没有匹配的记忆'],
    ['note.searchPlaceholder', 'Search title, slug or text', '按标题、标识或正文搜索'],
    ['note.confirmDelete', 'Delete this memory?', '确认删除这条记忆？'],
    ['consolidate.dryRun', 'Dry run preview', '预览整理（Dry Run）'],
    ['consolidate.runNow', 'Consolidate now', '直接整理落盘'],
    ['consolidate.viewAllRuns', 'View all async runs and token usage →', '查看全部异步调用记录与 Token 消耗 →'],
    ['plan.applySelected', 'Apply selected to disk', '应用已选落盘'],
    ['plan.ignoreReject', 'Ignore & reject', '忽略并拒绝'],
    ['project.intro', 'Applies only to the current project “{name}”. Anything not overridden inherits the global defaults.', '仅作用于当前项目「{name}」；未自定义项自动继承全局默认配置。'],
    ['project.modelCard', 'Model override', '模型覆写'],
    ['project.scheduleCard', 'Schedule override', '定时频率覆写'],
    ['project.rulesCard', 'Extraction rules override', '提炼规则覆写'],
    ['project.overrideToggle', 'Custom override', '自定义覆写'],
    ['project.currentInherited', 'Current: Inheriting global ({value})', '当前：继承全局（{value}）'],
    ['project.currentOverride', 'Current: Project override ({value})', '当前：本项目自定义（{value}）'],
    ['project.rulesInherited', 'Current: Inheriting global default rules', '当前：继承全局默认规则'],
    ['project.rulesOverride', 'Current: Project rules override', '当前：本项目自定义规则'],
    ['project.restoreInheritance', 'Restore global inheritance', '恢复继承全局'],
    ['rules.globalCard', 'Global default rules', '全局默认规则'],
    ['rules.projectCard', 'Project override rules', '当前项目覆盖规则'],
    ['rules.rejectedEmpty', 'No rejected entries.', '拒绝名单为空。'],
    ['runs.title', 'Runs & usage', '运行记录与消耗'],
    ['runs.back', '← Back to project', '← 返回项目'],
    ['runs.range.7d', 'Last 7 days', '近 7 天'],
    ['runs.schedule.statusOff', 'Global schedule off — manual runs only', '全局定时未开启，仅手动整理'],
    ['runs.schedule.nextRun', 'Next run {next}', '下次预计 {next}'],
    ['runs.token.zero', '0 tok (no new work)', '0 tok（无新增任务）'],
    ['runs.token.cliUnmeasured', 'CLI unmeasured', 'CLI 无法统计'],
    ['settings.scheduleCard', 'Scheduled consolidation', '后台定时整理'],
    ['settings.languageCard', 'Language', '界面语言'],
    ['settings.saveButton', 'Save settings', '保存设置'],
    ['global.title', 'Global defaults', '全局默认设置'],
    ['global.intro', 'These are the global defaults. Projects without an override inherit them.', '以下配置为全局默认，对所有未单独覆写的项目生效。'],
    ['global.defaultModelLabel', 'Default model', '默认模型'],
    ['noteForm.errorTitleRequired', 'Title is required.', '请填写标题。'],
    ['noteForm.errorExpiresRequired', 'Temp memories need an expiry time.', '临时记忆需要填写到期时间。']
  ]
  for (const [key, en, zh] of samples) {
    assert.equal(EN[key], en, `EN[${key}]`)
    assert.equal(ZH[key], zh, `ZH[${key}]`)
  }
})

test('Chinese copy contains CJK characters and English copy stays Latin (language names excepted)', () => {
  const cjk = /[\u3400-\u9fff]/

  // Legitimate non-Chinese Chinese-table values: language names and format/placeholder templates.
  const zhWithoutCjk = MESSAGE_KEYS.filter((key: string) => !cjk.test(ZH[key])).sort()
  assert.deepEqual(zhWithoutCjk, [
    'consolidate.actionLine',
    'language.en',
    'note.expiresPlaceholder',
    'run.title',
    'run.tokensPart',
    'settings.baseUrlPlaceholder',
    'settings.timeoutPlaceholder'
  ])

  const enWithCjk = MESSAGE_KEYS.filter((key: string) => cjk.test(EN[key]))
  assert.deepEqual(enWithCjk, ['language.zh-CN'])

  // Every `language.*` label is present in both tables and native in its own language.
  assert.deepEqual(LANGUAGE_SETTINGS, ['auto', 'zh-CN', 'en'])
  assert.deepEqual(
    LANGUAGE_SETTINGS.map((key: string) => ZH[`language.${key}`]),
    ['自动', '简体中文', 'English']
  )
  assert.deepEqual(
    LANGUAGE_SETTINGS.map((key: string) => EN[`language.${key}`]),
    ['Auto', '简体中文', 'English']
  )
})

test('translate interpolates variables and stringifies numbers and empty values', () => {
  assert.equal(
    translatePlural('zh-CN', 'header.statusScheduled', 3, { short: '每天 03:00' }),
    '3 条记忆 · 继承全局（每天 03:00）'
  )
  assert.equal(
    translatePlural('en', 'header.statusScheduled', 3, { short: 'Daily 03:00' }),
    '3 memories · Inherited (Daily 03:00)'
  )
  assert.equal(
    translatePlural('zh-CN', 'header.statusProject', 3, { short: '每周一 03:00' }),
    '3 条记忆 · 本项目（每周一 03:00）'
  )
  assert.equal(
    translatePlural('en', 'header.statusProject', 1, { short: 'Mon 03:00' }),
    '1 memory · Project (Mon 03:00)'
  )
  assert.equal(
    translate('en', 'note.updatedMeta', { date: '2026-01-02', slug: 'foo', count: 2 }),
    'Updated 2026-01-02 · Slug foo · History 2'
  )
  assert.equal(
    translate('zh-CN', 'note.updatedMeta', { date: '2026-01-02', slug: 'foo', count: 2 }),
    '更新于 2026-01-02 · 标识 foo · 历史 2 条'
  )
  assert.equal(translate('en', 'notice.sweepDone', { n: 0 }), 'Removed 0 expired memories')
  assert.equal(translate('zh-CN', 'notice.sweepDone', { n: 3 }), '已清理 3 条过期记忆')
  assert.equal(translate('zh-CN', 'consolidate.modelLine', { model: 'm', mode: 'x', count: 2 }), '模型：m · 模式：x · 采集 2 条')

  // New global, runs and project copy interpolates the same way.
  assert.equal(
    translate('zh-CN', 'project.intro', { name: 'demo-app' }),
    '仅作用于当前项目「demo-app」；未自定义项自动继承全局默认配置。'
  )
  assert.equal(
    translate('en', 'project.intro', { name: 'demo-app' }),
    'Applies only to the current project “demo-app”. Anything not overridden inherits the global defaults.'
  )
  assert.equal(translate('zh-CN', 'project.currentInherited', { value: '每天 03:00' }), '当前：继承全局（每天 03:00）')
  assert.equal(translate('en', 'project.currentOverride', { value: 'Mon 05:00' }), 'Current: Project override (Mon 05:00)')
  assert.equal(translate('zh-CN', 'runs.schedule.nextRun', { next: '今天 03:00' }), '下次预计 今天 03:00')
  assert.equal(translate('en', 'runs.schedule.nextRun', { next: 'Today 03:00' }), 'Next run Today 03:00')
  assert.equal(translate('zh-CN', 'runs.metrics.durationValue', { duration: '18.4s', failed: 2 }), '18.4s · 2 失败')
  assert.equal(translate('en', 'runs.metrics.durationValue', { duration: '18.4s', failed: 2 }), '18.4s · 2 failed')
  assert.equal(translate('zh-CN', 'runs.metrics.tokenHint', { prompt: 12, completion: 34 }), '↑输入 12 ↓输出 34')
  assert.equal(translate('en', 'runs.metrics.tokenHint', { prompt: 12, completion: 34 }), '↑12 in ↓34 out')
  assert.equal(translate('zh-CN', 'runs.errorReason', { error: 'boom' }), '错误：boom')
  assert.equal(translate('en', 'runs.errorReason', { error: 'boom' }), 'Error: boom')

  // Tab and header labels follow the project-centric IA naming.
  assert.equal(translate('en', 'tab.memories'), 'Notes')
  assert.equal(translate('en', 'tab.consolidate'), 'Sync')
  assert.equal(translate('en', 'tab.project'), 'Project')
  assert.equal(translate('zh-CN', 'tab.project'), '本项目')
  assert.equal(translate('en', 'header.runs'), 'Runs')
  assert.equal(translate('zh-CN', 'header.runs'), '记录')
  assert.equal(translate('en', 'header.global'), 'Global')
  assert.equal(translate('zh-CN', 'header.global'), '全局')
})

test('translate handles missing variables, null values, unknown keys and locale fallback', () => {
  assert.equal(translate('en', 'note.projectPath', { path: null }), 'Project path: ')
  assert.equal(translate('en', 'note.projectPath', { path: undefined }), 'Project path: ')
  assert.equal(
    translate('en', 'note.updatedMeta', { date: 'D' }),
    'Updated D · Slug {slug} · History {count}'
  )
  assert.equal(translate('en', 'note.updatedMeta'), 'Updated {date} · Slug {slug} · History {count}')

  // Unknown keys fall back to the key itself; unsupported locales fall back to English.
  assert.equal(translate('zh-CN', 'missing.key'), 'missing.key')
  assert.equal(translate('en', 'missing.key'), 'missing.key')
  assert.equal(translate('fr', 'common.save'), 'Save')
  assert.equal(translate('zh-TW', 'common.save'), 'Save')
  assert.equal(translate('en', null), '')
  assert.equal(translate('en', 123), '123')
})

test('translatePlural selects singular and plural forms for English', () => {
  assert.equal(translatePlural('en', 'header.projects', 1), '1 project')
  assert.equal(translatePlural('en', 'header.projects', 2), '2 projects')
  assert.equal(translatePlural('en', 'header.projects', 3), '3 projects')
  assert.equal(translatePlural('en', 'header.projects', 0), '0 projects')
  assert.equal(translatePlural('en', 'header.statusManual', 1), '1 memory · Manual only')
  assert.equal(translatePlural('en', 'header.statusManual', 3), '3 memories · Manual only')
  assert.equal(
    translatePlural('en', 'header.statusScheduled', 1, { short: 'Daily 03:00' }),
    '1 memory · Inherited (Daily 03:00)'
  )
  assert.equal(
    translatePlural('en', 'header.statusScheduled', 3, { short: 'Daily 03:00' }),
    '3 memories · Inherited (Daily 03:00)'
  )
  assert.equal(
    translatePlural('en', 'header.statusProject', 1, { short: 'Mon 03:00' }),
    '1 memory · Project (Mon 03:00)'
  )
  assert.equal(
    translatePlural('en', 'header.statusProject', 2, { short: 'Mon 03:00' }),
    '2 memories · Project (Mon 03:00)'
  )
  assert.equal(translatePlural('en', 'probe.found', 1), 'Found 1 model')
  assert.equal(translatePlural('en', 'probe.found', 4), 'Found 4 models')
  assert.equal(translatePlural('en', 'runs.metrics.calls', 0), '0 calls')
  assert.equal(translatePlural('en', 'runs.metrics.calls', 1), '1 call')
  assert.equal(translatePlural('en', 'runs.metrics.calls', 2), '2 calls')
  assert.equal(
    translatePlural('en', 'runs.schedule.statusOn', 0, { short: 'Daily 03:00' }),
    'Global schedule on · Daily 03:00 · 0 projects enabled'
  )
  assert.equal(
    translatePlural('en', 'runs.schedule.statusOn', 1, { short: 'Daily 03:00' }),
    'Global schedule on · Daily 03:00 · 1 project enabled'
  )
  assert.equal(
    translatePlural('en', 'runs.schedule.statusOn', 2, { short: 'Daily 03:00' }),
    'Global schedule on · Daily 03:00 · 2 projects enabled'
  )
  assert.equal(
    translatePlural('en', 'runs.usage.meta', 1, { apiCalls: 1, skipped: 0 }),
    '1 call · 0 skipped'
  )
  assert.equal(
    translatePlural('en', 'runs.usage.meta', 2, { apiCalls: 2, skipped: 1 }),
    '2 calls · 1 skipped'
  )
  assert.equal(translatePlural('en', 'header.projects', 1, { extra: 'ignored' }), '1 project')
})

test('translatePlural keeps both Chinese plural forms and handles non-plural and unknown keys', () => {
  assert.equal(translatePlural('zh-CN', 'header.projects', 1), '1 个项目')
  assert.equal(translatePlural('zh-CN', 'header.projects', 3), '3 个项目')
  assert.equal(translatePlural('zh-CN', 'header.statusManual', 1), '1 条记忆 · 仅手动')
  assert.equal(translatePlural('zh-CN', 'header.statusManual', 5), '5 条记忆 · 仅手动')
  assert.equal(
    translatePlural('zh-CN', 'header.statusScheduled', 1, { short: '每天 03:00' }),
    '1 条记忆 · 继承全局（每天 03:00）'
  )
  assert.equal(
    translatePlural('zh-CN', 'header.statusScheduled', 4, { short: '每天 03:00' }),
    '4 条记忆 · 继承全局（每天 03:00）'
  )
  assert.equal(
    translatePlural('zh-CN', 'header.statusProject', 1, { short: '每天 03:00' }),
    '1 条记忆 · 本项目（每天 03:00）'
  )
  assert.equal(
    translatePlural('zh-CN', 'header.statusProject', 4, { short: '每天 03:00' }),
    '4 条记忆 · 本项目（每天 03:00）'
  )
  assert.equal(translatePlural('zh-CN', 'probe.found', 1), '发现 1 个模型')
  assert.equal(translatePlural('zh-CN', 'probe.found', 4), '发现 4 个模型')
  assert.equal(translatePlural('zh-CN', 'runs.metrics.calls', 1), '1 次')
  assert.equal(translatePlural('zh-CN', 'runs.metrics.calls', 3), '3 次')
  assert.equal(
    translatePlural('zh-CN', 'runs.schedule.statusOn', 2, { short: '每天 03:00' }),
    '全局定时已开 · 每天 03:00 · 2 个项目启用'
  )
  assert.equal(
    translatePlural('zh-CN', 'runs.usage.meta', 2, { apiCalls: 2, skipped: 1 }),
    '2 次调用 · 1 次跳过'
  )

  // Keys without a pipe use their single template for any count.
  assert.equal(translatePlural('en', 'common.save', 1), 'Save')
  assert.equal(translatePlural('en', 'common.save', 5), 'Save')

  assert.equal(translatePlural('en', 'missing.key', 2), 'missing.key')
  assert.equal(translatePlural('fr', 'header.projects', 1), '1 project')
  assert.equal(translatePlural('en', null, 2), '')
})

test('category and source labels localize known categories and pass through unknown ones', () => {
  assert.equal(categoryLabel('zh-CN', 'reference'), '稳定事实')
  assert.equal(categoryLabel('zh-CN', 'convention'), '团队约定')
  assert.equal(categoryLabel('zh-CN', 'temp'), '临时记忆')
  assert.equal(categoryLabel('en', 'reference'), 'Stable fact')
  assert.equal(categoryLabel('en', 'convention'), 'Team convention')
  assert.equal(categoryLabel('en', 'temp'), 'Temp memory')
  assert.equal(categoryLabel('zh-CN', 'custom'), 'custom')
  assert.equal(categoryLabel('zh-CN', null), '')

  assert.equal(categoryShortLabel('zh-CN', 'reference'), '事实')
  assert.equal(categoryShortLabel('zh-CN', 'convention'), '约定')
  assert.equal(categoryShortLabel('zh-CN', 'temp'), '临时')
  assert.equal(categoryShortLabel('en', 'reference'), 'Fact')
  assert.equal(categoryShortLabel('en', 'convention'), 'Convention')
  assert.equal(categoryShortLabel('en', 'temp'), 'Temp')
  assert.equal(categoryShortLabel('en', 'custom'), 'custom')
  assert.equal(categoryShortLabel('en', 123), '')
})

test('mode, action and status label helpers localize known values', () => {
  assert.equal(modeLabel('zh-CN', 'openai-http'), 'OpenAI 兼容接口')
  assert.equal(modeLabel('zh-CN', 'agent-cli'), '本机 Agent CLI')
  assert.equal(modeLabel('en', 'openai-http'), 'OpenAI HTTP')
  assert.equal(modeLabel('en', 'agent-cli'), 'Agent CLI')
  assert.equal(modeLabel('en', 'unknown'), '—')
  assert.equal(modeLabel('zh-CN', null), '—')

  assert.equal(actionLabel('zh-CN', 'add'), '新增')
  assert.equal(actionLabel('zh-CN', 'update'), '更新')
  assert.equal(actionLabel('zh-CN', 'delete'), '删除')
  assert.equal(actionLabel('zh-CN', 'noop'), '无操作')
  assert.equal(actionLabel('en', 'add'), 'Add')
  assert.equal(actionLabel('en', 'update'), 'Update')
  assert.equal(actionLabel('en', 'delete'), 'Delete')
  assert.equal(actionLabel('en', 'noop'), 'No-op')
  assert.equal(actionLabel('en', 'custom'), 'custom')
  assert.equal(actionLabel('en', null), '')

  assert.equal(planStatusLabel('zh-CN', 'apply'), '可应用')
  assert.equal(planStatusLabel('zh-CN', 'skip'), '跳过')
  assert.equal(planStatusLabel('zh-CN', 'noop'), '无操作')
  assert.equal(planStatusLabel('zh-CN', 'applied'), '已应用')
  assert.equal(planStatusLabel('en', 'apply'), 'Apply')
  assert.equal(planStatusLabel('en', 'skip'), 'Skip')
  assert.equal(planStatusLabel('en', 'noop'), 'No-op')
  assert.equal(planStatusLabel('en', 'applied'), 'Applied')
  assert.equal(planStatusLabel('en', 'custom'), 'custom')
  assert.equal(planStatusLabel('en', null), '')

  assert.equal(resultStatusLabel('zh-CN', 'completed'), '已完成')
  assert.equal(resultStatusLabel('zh-CN', 'preview'), '预览')
  assert.equal(resultStatusLabel('zh-CN', 'skipped'), '已跳过')
  assert.equal(resultStatusLabel('en', 'completed'), 'Completed')
  assert.equal(resultStatusLabel('en', 'preview'), 'Preview')
  assert.equal(resultStatusLabel('en', 'skipped'), 'Skipped')
  assert.equal(resultStatusLabel('en', 'custom'), 'custom')
  assert.equal(resultStatusLabel('en', null), '')
})

test('frequency, weekday and missed-policy labels localize and reject invalid values', () => {
  assert.equal(frequencyLabel('zh-CN', 'daily'), '每天')
  assert.equal(frequencyLabel('zh-CN', 'every-2-days'), '每两天')
  assert.equal(frequencyLabel('zh-CN', 'weekly'), '每周')
  assert.equal(frequencyLabel('en', 'daily'), 'Daily')
  assert.equal(frequencyLabel('en', 'every-2-days'), 'Every 2 days')
  assert.equal(frequencyLabel('en', 'weekly'), 'Weekly')
  assert.equal(frequencyLabel('en', 'monthly'), 'monthly')
  assert.equal(frequencyLabel('en', null), '')

  const zhLong = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']
  const zhShort = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
  const enLong = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
  const enShort = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  for (let day = 0; day < 7; day += 1) {
    assert.equal(weekdayLabel('zh-CN', day), zhLong[day], `zh weekday ${day}`)
    assert.equal(weekdayShortLabel('zh-CN', day), zhShort[day], `zh short weekday ${day}`)
    assert.equal(weekdayLabel('en', day), enLong[day], `en weekday ${day}`)
    assert.equal(weekdayShortLabel('en', day), enShort[day], `en short weekday ${day}`)
  }
  assert.equal(weekdayLabel('en', '2'), 'Tuesday')
  assert.equal(weekdayShortLabel('zh-CN', ' 6 '), '周六')
  for (const bad of [7, -1, 1.5, '7', 'abc', '', '  ', null, undefined, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(weekdayLabel('en', bad), '', `weekdayLabel rejects ${String(bad)}`)
    assert.equal(weekdayShortLabel('en', bad), '', `weekdayShortLabel rejects ${String(bad)}`)
  }

  assert.equal(missedPolicyLabel('zh-CN', 'catch-up'), '休眠补跑')
  assert.equal(missedPolicyLabel('zh-CN', 'skip'), '跳过')
  assert.equal(missedPolicyLabel('en', 'catch-up'), 'Catch up after sleep')
  assert.equal(missedPolicyLabel('en', 'skip'), 'Skip missed run')
  assert.equal(missedPolicyLabel('en', 'never'), 'never')
  assert.equal(missedPolicyLabel('en', null), '')
})

test('formatAgentInstallLabel renders localized installed status and trims ids', () => {
  assert.equal(formatAgentInstallLabel('zh-CN', 'kimi', true), 'kimi（已安装）')
  assert.equal(formatAgentInstallLabel('zh-CN', 'kimi', false), 'kimi（未安装）')
  assert.equal(formatAgentInstallLabel('en', 'kimi', true), 'kimi (installed)')
  assert.equal(formatAgentInstallLabel('en', 'kimi', false), 'kimi (not installed)')
  assert.equal(formatAgentInstallLabel('en', '  kimi  ', true), 'kimi (installed)')
  assert.equal(formatAgentInstallLabel('zh-CN', 'codex', undefined), 'codex（未安装）')
  assert.equal(formatAgentInstallLabel('en', '', true), '')
  assert.equal(formatAgentInstallLabel('en', '   ', true), '')
  assert.equal(formatAgentInstallLabel('en', null, true), '')
})

// ---------------------------------------------------------------------------------------------
// Locale resolution
// ---------------------------------------------------------------------------------------------

test('resolveLocale honors explicit locale settings including loose forms', () => {
  const cases: Array<[string, string]> = [
    ['zh-CN', 'zh-CN'],
    ['zh', 'zh-CN'],
    ['zh_CN', 'zh-CN'],
    ['zh-TW', 'zh-CN'],
    ['ZH-hans-CN', 'zh-CN'],
    ['  zh-cn  ', 'zh-CN'],
    ['en', 'en'],
    ['EN', 'en'],
    ['en-US', 'en'],
    ['en_GB', 'en'],
    ['  En-us  ', 'en']
  ]
  for (const [setting, expected] of cases) {
    assert.equal(resolveLocale(setting), expected, `explicit setting ${JSON.stringify(setting)}`)
  }
})

test('resolveLocale auto follows the Orca locale and navigator language hints', () => {
  assert.equal(resolveLocale('auto', { orcaLocale: 'zh-CN' }), 'zh-CN')
  assert.equal(resolveLocale('auto', { orcaLocale: 'zh-Hans-CN' }), 'zh-CN')
  assert.equal(resolveLocale('auto', { orcaLocale: 'en-US' }), 'en')
  assert.equal(resolveLocale('auto', { navigatorLanguage: 'zh-CN' }), 'zh-CN')
  assert.equal(resolveLocale('auto', { navigatorLanguage: 'zh-TW' }), 'zh-CN')
  assert.equal(resolveLocale('auto', { navigatorLanguage: 'en-US' }), 'en')
})

test('resolveLocale auto reads LANG, LC_ALL, LC_MESSAGES and LANGUAGE env hints', () => {
  assert.equal(resolveLocale('auto', { env: { LANG: 'zh_CN.UTF-8' } }), 'zh-CN')
  assert.equal(resolveLocale('auto', { env: { LC_ALL: 'zh_CN.UTF-8' } }), 'zh-CN')
  assert.equal(resolveLocale('auto', { env: { LC_MESSAGES: 'zh-CN' } }), 'zh-CN')
  assert.equal(resolveLocale('auto', { env: { LANGUAGE: 'zh' } }), 'zh-CN')
  assert.equal(resolveLocale('auto', { env: { LANG: 'en_US.UTF-8' } }), 'en')
  assert.equal(resolveLocale('auto', { env: { LC_ALL: 'en_US.UTF-8' } }), 'en')
})

test('resolveLocale auto prefers Chinese whenever any hint mentions Chinese', () => {
  assert.equal(resolveLocale('auto', { orcaLocale: 'en-US', navigatorLanguage: 'zh-CN' }), 'zh-CN')
  assert.equal(resolveLocale('auto', { orcaLocale: 'en-US', env: { LANG: 'zh_CN.UTF-8' } }), 'zh-CN')
  assert.equal(
    resolveLocale('auto', { navigatorLanguage: 'en-US', env: { LANGUAGE: 'en_US:zh_CN' } }),
    'zh-CN'
  )
})

test('resolveLocale explicit settings override Chinese and English environment hints', () => {
  assert.equal(
    resolveLocale('en', {
      orcaLocale: 'zh-CN',
      navigatorLanguage: 'zh-CN',
      env: { LANG: 'zh_CN.UTF-8', LC_ALL: 'zh_CN.UTF-8' }
    }),
    'en'
  )
  assert.equal(resolveLocale('en-US', { orcaLocale: 'zh-CN', env: { LANG: 'zh_CN.UTF-8' } }), 'en')
  assert.equal(
    resolveLocale('zh-CN', {
      orcaLocale: 'en-US',
      navigatorLanguage: 'en-US',
      env: { LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8' }
    }),
    'zh-CN'
  )
  assert.equal(resolveLocale('zh_CN', { env: { LANG: 'en_US.UTF-8' } }), 'zh-CN')
})

test('resolveLocale defaults to zh-CN when auto has no usable hints', () => {
  assert.equal(resolveLocale('auto'), 'zh-CN')
  assert.equal(resolveLocale('auto', {}), 'zh-CN')
  assert.equal(
    resolveLocale('auto', {
      orcaLocale: '   ',
      navigatorLanguage: '',
      env: { LANG: '   ', LANGUAGE: '' }
    }),
    'zh-CN'
  )
  assert.equal(resolveLocale(undefined), 'zh-CN')
  assert.equal(resolveLocale(null, null), 'zh-CN')
  assert.equal(resolveLocale('', { env: 'not-an-object' }), 'zh-CN')
})

test('resolveLocale treats unknown explicit settings as auto and falls back to hints', () => {
  assert.equal(resolveLocale('fr', { navigatorLanguage: 'en-US' }), 'en')
  assert.equal(resolveLocale('fr', { navigatorLanguage: 'zh-CN' }), 'zh-CN')
  assert.equal(resolveLocale('fr'), 'zh-CN')
  assert.equal(resolveLocale(42, { env: { LANG: 'en_US.UTF-8' } }), 'en')
})

// ---------------------------------------------------------------------------------------------
// Backend error and history copy localization
// ---------------------------------------------------------------------------------------------

test('localizeErrorMessage translates common validation and state errors to Chinese', () => {
  const cases: Array<[string, string]> = [
    ['Title is required', '请填写标题。'],
    ['Title is required.', '请填写标题。'],
    ['title is required.', '请填写标题。'],
    ['description is required', '请填写描述。'],
    ['Description is required.', '请填写描述。'],
    ['why is required', '请填写为什么重要。'],
    ['Why is required', '请填写为什么重要。'],
    ['how is required', '请填写如何应用。'],
    ['How is required.', '请填写如何应用。'],
    ['API key is required.', '需要 API 密钥。'],
    ['API key must not be empty', 'API 密钥不能为空。'],
    ['Base URL is required for openai-http mode.', 'OpenAI 兼容接口模式需要填写接口地址。'],
    ['Model is required for openai-http mode.', 'OpenAI 兼容接口模式需要填写模型。'],
    [
      'No models found. Check the Base URL or start a local OpenAI-compatible gateway.',
      '未发现任何模型。请检查接口地址，或先启动本地 OpenAI 兼容网关。'
    ],
    ['Project has no stored memories yet', '该项目尚未保存任何记忆。'],
    ['Project has no stored memories yet.', '该项目尚未保存任何记忆。'],
    ['Project has no Git history yet', '该项目暂无 Git 历史。'],
    ['A consolidation is already running for this project.', '该项目已有整理任务在运行。'],
    ['No applicable plan actions selected.', '请至少选择一条可执行的建议。'],
    ['Apply plan input is required.', '需要应用计划的参数。'],
    ['Project path is required.', '需要项目路径。'],
    ['Invalid date.', '日期无效。'],
    ['Note input is required.', '需要记忆内容。'],
    ['expiresAt must be an ISO date string.', '过期时间必须是 ISO 日期字符串。'],
    ['category must be reference, convention or temp.', '分类必须是 reference、convention 或 temp。'],
    ['title must be 200 characters or fewer.', '标题不能超过 200 个字符。'],
    ['description must be 500 characters or fewer.', '描述不能超过 500 个字符。'],
    ['source must be manual or auto.', '来源必须是 manual 或 auto。'],
    [
      'Note is 123 bytes; the limit is 16384 bytes. Shorten the note.',
      '记忆内容为 123 字节，超过 16384 字节上限，请精简后再保存。'
    ],
    ['This project already has 50 active memories: foo', '该项目已有 50 条活跃记忆，请先删除或清理后再保存。'],
    ['This project already has 30 active memories; delete or expire some first.', '该项目已有 30 条活跃记忆，请先删除或清理后再保存。'],
    [
      'maxNotes must be 0 (unlimited) or an integer between 20 and 1000.',
      '单项目记忆上限必须是 0（不限）或 20 到 1000 之间的整数。'
    ]
  ]
  for (const [input, expected] of cases) {
    assert.equal(localizeErrorMessage('zh-CN', input), expected, `zh localization for ${JSON.stringify(input)}`)
  }
})

test('localizeErrorMessage translates parameterized backend failures to Chinese', () => {
  const cases: Array<[string, string]> = [
    ['Model endpoint returned HTTP 500: boom', '模型接口返回 HTTP 500：boom'],
    ['Model endpoint returned HTTP 500', '模型接口返回 HTTP 500'],
    ['Agent CLI timed out after 100ms.', 'Agent CLI 执行超时（100 ms）。'],
    ['Agent CLI timed out after 100ms', 'Agent CLI 执行超时（100 ms）。'],
    ['Model request timed out after 100ms.', '模型请求超时（100 ms）。'],
    ['Project not found: x', '未找到项目：x'],
    [
      'Project not found: x. Select a registered project or pass its path.',
      '未找到项目：x。请选择一个已注册的项目，或传入项目路径。'
    ],
    ['Note not found: abc', '未找到记忆：abc'],
    ['Trash entry not found: trash-1', '未找到回收站条目：trash-1'],
    ['Trash entry has expired: trash-1', '回收站条目已过期：trash-1'],
    ['Trash id is required.', '需要回收站条目 ID。'],
    ['Invalid trash id.', '回收站条目 ID 无效。'],
    ['Trash entry content is not restorable.', '回收站条目内容无法恢复。'],
    ['Unknown commit: deadbeef', '未知提交：deadbeef'],
    ['Invalid expiresAt: nope', '过期时间无效：nope'],
    ['Unable to allocate a unique slug for "A B".', '无法为“A B”生成唯一 slug。'],
    ['Unable to read commit: deadbeef', '无法读取提交：deadbeef'],
    ['Unable to rollback to commit: abc123', '无法回滚到提交：abc123'],
    ['Agent CLI failed: boom', 'Agent CLI 执行失败：boom'],
    ['Agent CLI exited with code 1: boom', 'Agent CLI 退出码为 1：boom'],
    ['Agent CLI exited with code 1', 'Agent CLI 退出码为 1'],
    ['Agent CLI exited with code null (SIGTERM)', 'Agent CLI 被信号 SIGTERM 终止'],
    ['Agent CLI exited with code null', 'Agent CLI 未正常退出'],
    ['Model request failed: refused', '模型请求失败：refused'],
    ['Model response was not valid JSON: oops', '模型响应不是有效的 JSON：oops'],
    [
      'Model discovery failed for http://127.0.0.1:1: refused',
      '模型探测失败：http://127.0.0.1:1: refused'
    ],
    ['Unsupported execution mode: foo', '不支持的执行模式：foo'],
    ['Unsupported agent CLI: (empty)', '不支持的 Agent CLI：（空）'],
    ['Unsupported agent CLI: claude', '不支持的 Agent CLI：claude'],
    ['orca agent models --json exited with code 2', 'orca agent models --json 退出码为 2'],
    ['orca agent models exited with code 3', 'orca agent models 退出码为 3'],
    ['orca agent models --json failed: boom', 'orca agent models --json 执行失败：boom'],
    ['orca agent models failed: boom', 'orca agent models 执行失败：boom'],
    ['Agent CLI output exceeded 4MB', 'Agent CLI 输出超过 4 MB。'],
    ['response body is not readable', '响应体无法读取。'],
    ['Potential credential detected (OpenAI/Anthropic-style API key) in field x', '检测到疑似凭据（API 密钥），请移除后再保存。'],
    ['Potential credential detected (Something new) in x', '检测到疑似凭据（疑似密钥），请移除后再保存。']
  ]
  for (const [input, expected] of cases) {
    assert.equal(localizeErrorMessage('zh-CN', input), expected, `zh localization for ${JSON.stringify(input)}`)
  }
})

test('localizeErrorMessage localizes model output details and nested consolidation failures', () => {
  const cases: Array<[string, string]> = [
    ['Model did not return valid JSON actions: empty response', '模型未返回有效的 JSON 操作：响应为空'],
    ['Model did not return valid JSON actions: invalid JSON', '模型未返回有效的 JSON 操作：无效的 JSON'],
    [
      'Model did not return valid JSON actions: missing "actions" array',
      '模型未返回有效的 JSON 操作：缺少 "actions" 数组'
    ],
    [
      'Model did not return valid JSON actions: "actions" must be an array or object',
      '模型未返回有效的 JSON 操作："actions" 必须是数组或对象'
    ],
    [
      'Model did not return valid JSON actions: expected a JSON object or array',
      '模型未返回有效的 JSON 操作：应为 JSON 对象或数组'
    ],
    [
      'Model did not return valid JSON actions: unrecognized JSON',
      '模型未返回有效的 JSON 操作：无法识别的 JSON'
    ],
    [
      'Model did not return valid JSON actions: something else',
      '模型未返回有效的 JSON 操作：something else'
    ],
    [
      'Project Memory consolidation failed: Model endpoint returned HTTP 500: boom',
      '项目记忆整理失败：模型接口返回 HTTP 500：boom'
    ],
    [
      'Project Memory consolidation failed: something unknown',
      '项目记忆整理失败：something unknown'
    ]
  ]
  for (const [input, expected] of cases) {
    assert.equal(localizeErrorMessage('zh-CN', input), expected, `zh localization for ${JSON.stringify(input)}`)
  }
})

test('localizeErrorMessage redacts credentials in both locales and never echoes the secret', () => {
  const secret = 'sk-proj-abcdefghijklmnopqrstuvwxyz123456'

  const zhHttp = localizeErrorMessage('zh-CN', `Model endpoint returned HTTP 401: bad key ${secret}`)
  assert.equal(zhHttp, '模型接口返回 HTTP 401：bad key [redacted]')
  assert.equal(zhHttp.includes(secret), false)
  assert.equal(zhHttp.includes('sk-proj-'), false)

  const enHttp = localizeErrorMessage('en', `Model endpoint returned HTTP 401: bad key ${secret}`)
  assert.equal(enHttp, 'Model endpoint returned HTTP 401: bad key [redacted]')
  assert.equal(enHttp.includes(secret), false)

  const unknown = localizeErrorMessage('zh-CN', `Unexpected failure with ${secret}`)
  assert.equal(unknown, 'Unexpected failure with [redacted]')

  const nested = localizeErrorMessage(
    'zh-CN',
    `Project Memory consolidation failed: Model endpoint returned HTTP 500: ${secret}`
  )
  assert.equal(nested, '项目记忆整理失败：模型接口返回 HTTP 500：[redacted]')

  assert.equal(
    localizeErrorMessage('zh-CN', 'Authorization: Bearer abcdefghijklmnop'),
    'Authorization: Bearer [redacted]'
  )
  assert.equal(
    localizeErrorMessage('en', 'token ghp_abcdefghijklmnopqrstuvwx'),
    'token [redacted]'
  )
  // Too-short lookalikes are not treated as secrets.
  assert.equal(localizeErrorMessage('zh-CN', 'unknown key sk-short'), 'unknown key sk-short')
})

test('localizeErrorMessage preserves unknown English and handles empty or Error inputs', () => {
  assert.equal(localizeErrorMessage('zh-CN', 'Something unexpected happened.'), 'Something unexpected happened.')
  assert.equal(localizeErrorMessage('zh-CN', 'Title is required!'), 'Title is required!')
  assert.equal(localizeErrorMessage('zh-CN', ''), '')
  assert.equal(localizeErrorMessage('zh-CN', null), '')
  assert.equal(localizeErrorMessage('zh-CN', undefined), '')

  assert.equal(localizeErrorMessage('zh-CN', new Error('Title is required.')), '请填写标题。')
  assert.equal(localizeErrorMessage('zh-CN', new Error('Unknown boom')), 'Unknown boom')
  assert.equal(localizeErrorMessage('en', new Error('Title is required.')), 'Title is required.')
  assert.equal(localizeErrorMessage('en', new Error('')), '')
})

test('localizeErrorMessage keeps English messages intact in English mode', () => {
  const messages = [
    'Title is required.',
    'API key is required.',
    'Base URL is required for openai-http mode.',
    'Model is required for openai-http mode.',
    'Project has no stored memories yet',
    'A consolidation is already running for this project.',
    'No applicable plan actions selected.',
    'Apply plan input is required.',
    'Model endpoint returned HTTP 500: boom',
    'Agent CLI timed out after 100ms.',
    'Project not found: x',
    'Note is 123 bytes; the limit is 16384 bytes. Shorten the note.',
    'Something unexpected'
  ]
  for (const message of messages) {
    assert.equal(localizeErrorMessage('en', message), message, `English message preserved: ${message}`)
  }
})

test('localizeCommitSubject translates every commit prefix pattern for Chinese', () => {
  const cases: Array<[string, string]> = [
    ['mem: add foo bar', '记忆：新增 foo bar'],
    ['mem: update watermark', '记忆：更新整理进度'],
    ['mem: update foo', '记忆：更新 foo'],
    ['mem: delete foo', '记忆：删除 foo'],
    ['mem: expire foo', '记忆：清理过期 foo'],
    ['mem: rebuild index', '记忆：重建索引'],
    ['mem: reject foo', '记忆：加入拒绝名单 foo'],
    ['mem: unreject foo', '记忆：移出拒绝名单 foo'],
    ['consolidate: +2 ~1 -3 !4', '整理：新增 2、更新 1、删除 3、过期 4'],
    ['project: update foo', '项目：更新 foo'],
    ['rollback: restore to abc1234', '回滚：恢复到 abc1234']
  ]
  for (const [subject, zh] of cases) {
    assert.equal(localizeCommitSubject('zh-CN', subject), zh, `zh commit subject ${subject}`)
    assert.equal(localizeCommitSubject('en', subject), subject, `en commit subject ${subject}`)
  }
  assert.equal(localizeCommitSubject('zh-CN', 'chore: something'), 'chore: something')
  assert.equal(localizeCommitSubject('zh-CN', ''), '')
  assert.equal(localizeCommitSubject('zh-CN', null), '')
  assert.equal(localizeCommitSubject('en', null), '')
})

test('localizeRunSummary translates known summaries and keeps unknown text', () => {
  const cases: Array<[string, string]> = [
    ['No new work items; model call skipped.', '没有新的工作内容，已跳过模型调用。'],
    ['No new work items; model call skipped', '没有新的工作内容，已跳过模型调用。'],
    ['No new work items; skipped model call.', '没有新的工作内容，已跳过模型调用。'],
    ['No new work items; skipped model call', '没有新的工作内容，已跳过模型调用。'],
    ['Consolidation completed.', '整理完成。'],
    ['Consolidation completed', '整理完成。'],
    ['Consolidated incremental work.', '已完成本次增量整理。'],
    ['Consolidated incremental work', '已完成本次增量整理。'],
    ['Dry run preview.', '预览完成。'],
    ['Dry run preview', '预览完成。'],
    ['Consolidation failed', '整理失败'],
    ['Consolidation failed.', '整理失败']
  ]
  for (const [summary, zh] of cases) {
    assert.equal(localizeRunSummary('zh-CN', summary), zh, `zh run summary ${summary}`)
    assert.equal(localizeRunSummary('en', summary), summary, `en run summary ${summary}`)
  }
  assert.equal(localizeRunSummary('zh-CN', 'Something else'), 'Something else')
  assert.equal(localizeRunSummary('zh-CN', ''), '')
  assert.equal(localizeRunSummary('zh-CN', null), '')
})

test('localizeGitStat rewrites diff stats for Chinese and keeps English', () => {
  assert.equal(
    localizeGitStat('zh-CN', '2 files changed, 10 insertions(+), 3 deletions(-)'),
    '2 个文件变更，新增 10 行，删除 3 行'
  )
  assert.equal(localizeGitStat('zh-CN', '1 file changed, 1 insertion(+)'), '1 个文件变更，新增 1 行')
  assert.equal(localizeGitStat('zh-CN', '1 file changed, 1 deletion(-)'), '1 个文件变更，删除 1 行')
  assert.equal(localizeGitStat('zh-CN', '1 file changed'), '1 个文件变更')
  assert.equal(
    localizeGitStat('zh-CN', ' 2 files changed, 3 insertions(+), 1 deletion(-)'),
    ' 2 个文件变更，新增 3 行，删除 1 行'
  )
  assert.equal(
    localizeGitStat('en', '2 files changed, 10 insertions(+), 3 deletions(-)'),
    '2 files changed, 10 insertions(+), 3 deletions(-)'
  )
  assert.equal(localizeGitStat('zh-CN', 'nothing to commit'), 'nothing to commit')
  assert.equal(localizeGitStat('zh-CN', ''), '')
  assert.equal(localizeGitStat('zh-CN', null), '')
})

test('localizePlanReason translates known plan reasons and falls back to error localization', () => {
  const cases: Array<[string, string]> = [
    ['missing-title', '缺少标题'],
    ['invalid-category', '分类无效'],
    ['missing-description', '缺少描述'],
    ['missing-why', '缺少原因（Why）'],
    ['missing-how', '缺少应用方式（How）'],
    ['title-too-long', '标题过长'],
    ['description-too-long', '描述过长'],
    ['invalid-expires-at', '过期时间格式无效'],
    ['secret-detected', '检测到疑似凭据'],
    ['rejected', '已在拒绝名单中'],
    ['limit-reached', '已达到活跃记忆上限'],
    ['note-too-large', '超过 16384 字节上限'],
    ['not-found', '未找到目标记忆'],
    ['missing-slug', '缺少目标 slug'],
    ['save-failed', '保存失败'],
    ['Action limit reached (max 20 per run)', '已达到单次操作上限（最多 20 条）'],
    ['Unsupported action type: foo', '不支持的操作类型：foo'],
    ['Unsupported action: bar', '不支持的操作：bar'],
    ['Project not found: x', '未找到项目：x']
  ]
  for (const [reason, zh] of cases) {
    assert.equal(localizePlanReason('zh-CN', reason), zh, `zh plan reason ${reason}`)
    assert.equal(localizePlanReason('en', reason), reason, `en plan reason ${reason}`)
  }
  assert.equal(localizePlanReason('zh-CN', '  missing-title  '), '缺少标题')
  assert.equal(localizePlanReason('en', '  missing-title  '), 'missing-title')
  assert.equal(localizePlanReason('zh-CN', 'Unknown reason'), 'Unknown reason')
  assert.equal(localizePlanReason('zh-CN', ''), '')
  assert.equal(localizePlanReason('zh-CN', null), '')
  assert.equal(localizePlanReason('zh-CN', 123), '')
})

// ---------------------------------------------------------------------------------------------
// Memory filtering
// ---------------------------------------------------------------------------------------------

test('projectOptionLabel shows pure project names without note-count suffixes', () => {
  assert.equal(
    projectOptionLabel({ id: 'proj-a', name: 'demo-app', noteCount: 3, path: '/tmp/demo-app' }),
    'demo-app'
  )
  assert.equal(projectOptionLabel({ id: 'proj-b', name: 'demo-2', noteCount: 12 }), 'demo-2')
  assert.equal(projectOptionLabel({ id: 'proj-c', name: '  ', path: '/tmp/repo', noteCount: 4 }), '/tmp/repo')
  assert.equal(projectOptionLabel({ id: 'only-id', noteCount: 2 }), 'only-id')
  assert.equal(projectOptionLabel(null), '')
  assert.equal(projectOptionLabel(undefined), '')
  assert.equal(projectOptionLabel({}), '')
})

test('filterNotes matches title, slug, description, why and how case-insensitively', () => {
  const notes = [
    { id: 'title', title: 'Quartz workflow', slug: 's1', category: 'convention', description: 'desc 1', why: 'why 1', how: 'how 1' },
    { id: 'slug', title: 'Record two', slug: 'alpha-one', category: 'convention', description: 'desc 2', why: 'why 2', how: 'how 2' },
    { id: 'description', title: 'Record three', slug: 's3', category: 'reference', description: 'Uses Pnpm for installs', why: 'why 3', how: 'how 3' },
    { id: 'why', title: 'Record four', slug: 's4', category: 'reference', description: 'desc 4', why: 'Avoid migration Drift', how: 'how 4' },
    { id: 'how', title: 'Record five', slug: 's5', category: 'temp', description: 'desc 5', why: 'why 5', how: 'Run Orca Plugin Test before release' },
    { id: 'miss', title: 'Nothing here', slug: 's6', category: 'reference', description: 'plain', why: 'plain', how: 'plain' }
  ]
  const ids = (search: string) => filterNotes(notes, search, 'all').map((note: { id: string }) => note.id)

  assert.deepEqual(ids('quartz'), ['title'])
  assert.deepEqual(ids('QUARTZ'), ['title'])
  assert.deepEqual(ids('ALPHA'), ['slug'])
  assert.deepEqual(ids('pnpm'), ['description'])
  assert.deepEqual(ids('DRIFT'), ['why'])
  assert.deepEqual(ids('plugin test'), ['how'])
  assert.deepEqual(ids('  drift  '), ['why'])

  // Only the five searchable fields participate: category and id are not searched.
  assert.deepEqual(ids('temp'), [])
  assert.deepEqual(ids('reference'), [])
})

test('filterNotes filters by category and trims the category filter', () => {
  const notes = [
    { id: 'r1', title: 'Ref one', category: 'reference' },
    { id: 'c1', title: 'Conv one', category: 'convention' },
    { id: 't1', title: 'Temp one', category: 'temp' },
    { id: 'r2', title: 'Ref two', category: 'reference' }
  ]
  assert.deepEqual(filterNotes(notes, '', 'reference').map((note: { id: string }) => note.id), ['r1', 'r2'])
  assert.deepEqual(filterNotes(notes, '', 'convention').map((note: { id: string }) => note.id), ['c1'])
  assert.deepEqual(filterNotes(notes, '', 'temp').map((note: { id: string }) => note.id), ['t1'])
  assert.deepEqual(filterNotes(notes, '', 'all').map((note: { id: string }) => note.id), ['r1', 'c1', 't1', 'r2'])
  assert.deepEqual(filterNotes(notes, '', '  reference  ').map((note: { id: string }) => note.id), ['r1', 'r2'])
  assert.deepEqual(filterNotes(notes, null, undefined).map((note: { id: string }) => note.id), ['r1', 'c1', 't1', 'r2'])
  assert.deepEqual(filterNotes(notes, '', 'unknown'), [])
})

test('filterNotes combines search with category while preserving input order', () => {
  const notes = [
    { id: '1', title: 'Alpha guide', category: 'reference', description: 'shared token' },
    { id: '2', title: 'Beta guide', category: 'convention', description: 'shared token' },
    { id: '3', title: 'Gamma guide', category: 'reference', description: 'other' },
    { id: '4', title: 'Alpha note', category: 'convention', description: 'shared token' }
  ]
  assert.deepEqual(filterNotes(notes, 'alpha', 'reference').map((note: { id: string }) => note.id), ['1'])
  assert.deepEqual(filterNotes(notes, 'shared', 'convention').map((note: { id: string }) => note.id), ['2', '4'])
  assert.deepEqual(filterNotes(notes, 'guide', 'all').map((note: { id: string }) => note.id), ['1', '2', '3'])
  assert.deepEqual(filterNotes(notes, 'missing', 'all'), [])
})

test('filterNotes returns every note in order for empty or whitespace search without mutating input', () => {
  const notes = [
    { id: '1', title: 'First', slug: 'first', category: 'reference', description: 'a', why: 'b', how: 'c' },
    { id: '2', title: 'Second', slug: 'second', category: 'convention', description: 'd', why: 'e', how: 'f' },
    { id: '3', title: 'Third', slug: 'third', category: 'temp', description: 'g', why: 'h', how: 'i' }
  ]
  const snapshot = JSON.parse(JSON.stringify(notes))
  const ids = (search: unknown) => filterNotes(notes, search, 'all').map((note: { id: string }) => note.id)

  assert.deepEqual(ids(''), ['1', '2', '3'])
  assert.deepEqual(ids('   '), ['1', '2', '3'])
  assert.deepEqual(ids(null), ['1', '2', '3'])
  assert.deepEqual(ids(42), ['1', '2', '3'])
  assert.deepEqual(notes, snapshot)
})

test('filterNotes is safe with non-array inputs and malformed entries', () => {
  assert.deepEqual(filterNotes(null, 'a', 'all'), [])
  assert.deepEqual(filterNotes(undefined, '', 'all'), [])
  assert.deepEqual(filterNotes('notes', '', 'all'), [])
  assert.deepEqual(filterNotes({ 0: { title: 'x' } }, '', 'all'), [])

  const messy = [
    null,
    undefined,
    'text',
    42,
    { id: 'ok', title: 'Safe title', category: 'reference' },
    { id: 'num', title: 42, category: 'reference', description: null, why: 7, how: {} }
  ]
  assert.deepEqual(filterNotes(messy, '', 'all').map((note: { id: string }) => note.id), ['ok', 'num'])
  assert.deepEqual(filterNotes(messy, 'safe', 'all').map((note: { id: string }) => note.id), ['ok'])
  assert.deepEqual(filterNotes(messy, '42', 'all'), [])
  assert.deepEqual(filterNotes(messy, 'null', 'all'), [])
})

// ---------------------------------------------------------------------------------------------
// Note drafts and validation
// ---------------------------------------------------------------------------------------------

test('emptyNoteDraft returns the documented defaults and a fresh object each time', () => {
  const first = emptyNoteDraft()
  const second = emptyNoteDraft()
  assert.deepEqual(first, {
    isEdit: false,
    id: '',
    slug: '',
    title: '',
    category: 'convention',
    description: '',
    why: '',
    how: '',
    expiresAt: ''
  })
  assert.notEqual(first, second)
  first.title = 'changed'
  first.category = 'temp'
  assert.equal(second.title, '')
  assert.equal(second.category, 'convention')
})

test('draftFromNote preserves note fields and falls back safely', () => {
  const note = {
    id: 'note-1',
    slug: 'release-workflow',
    title: 'Release workflow',
    category: 'temp',
    description: 'How releases are cut.',
    why: 'Avoids broken tags.',
    how: 'Run the release script.',
    expiresAt: '2026-02-01T00:00:00.000Z',
    extra: 'not copied'
  }
  assert.deepEqual(draftFromNote(note), {
    isEdit: true,
    id: 'note-1',
    slug: 'release-workflow',
    title: 'Release workflow',
    category: 'temp',
    description: 'How releases are cut.',
    why: 'Avoids broken tags.',
    how: 'Run the release script.',
    expiresAt: '2026-02-01T00:00:00.000Z'
  })
  assert.equal(Object.prototype.hasOwnProperty.call(draftFromNote(note), 'extra'), false)

  assert.deepEqual(draftFromNote(null), {
    isEdit: true,
    id: '',
    slug: '',
    title: '',
    category: 'convention',
    description: '',
    why: '',
    how: '',
    expiresAt: ''
  })

  const malformed = draftFromNote({ category: 'bogus', title: 42, description: null, id: undefined })
  assert.equal(malformed.isEdit, true)
  assert.equal(malformed.category, 'convention')
  assert.equal(malformed.title, '')
  assert.equal(malformed.description, '')
  assert.equal(malformed.id, '')
})

test('validateNoteDraft returns null for valid drafts in both locales', () => {
  assert.equal(validateNoteDraft('zh-CN', validNoteDraft()), null)
  assert.equal(validateNoteDraft('en', validNoteDraft()), null)
  assert.equal(
    validateNoteDraft('zh-CN', validNoteDraft({ category: 'reference', expiresAt: '2026-01-31T00:00:00.000Z' })),
    null
  )
  assert.equal(
    validateNoteDraft('zh-CN', validNoteDraft({ category: 'temp', expiresAt: '2026-01-31T00:00:00.000Z' })),
    null
  )
  assert.equal(
    validateNoteDraft('en', validNoteDraft({ why: 'line one\r\nline two', how: 'step one\rstep two' })),
    null
  )
  assert.equal(validateNoteDraft('zh-CN', validNoteDraft({ title: `  ${'a'.repeat(200)}  ` })), null)
  assert.equal(validateNoteDraft('zh-CN', validNoteDraft({ description: 'b'.repeat(500) })), null)
})

test('validateNoteDraft requires title, description, why and how in Chinese and English', () => {
  const cases: Array<[Record<string, unknown>, string, string]> = [
    [{ title: '' }, '请填写标题。', 'Title is required.'],
    [{ title: '   ' }, '请填写标题。', 'Title is required.'],
    [{ description: '' }, '请填写描述。', 'Description is required.'],
    [{ description: '   ' }, '请填写描述。', 'Description is required.'],
    [{ why: '' }, '请填写为什么重要。', 'Why is required.'],
    [{ why: '\r\n' }, '请填写为什么重要。', 'Why is required.'],
    [{ how: '' }, '请填写怎么用。', 'How to apply is required.'],
    [{ how: ' \n ' }, '请填写怎么用。', 'How to apply is required.']
  ]
  for (const [overrides, zh, en] of cases) {
    assert.equal(
      validateNoteDraft('zh-CN', validNoteDraft(overrides)),
      zh,
      `zh required error for ${JSON.stringify(overrides)}`
    )
    assert.equal(
      validateNoteDraft('en', validNoteDraft(overrides)),
      en,
      `en required error for ${JSON.stringify(overrides)}`
    )
  }
})

test('validateNoteDraft enforces the 200-character title and 500-character description limits', () => {
  assert.equal(validateNoteDraft('zh-CN', validNoteDraft({ title: 'a'.repeat(200) })), null)
  assert.equal(
    validateNoteDraft('zh-CN', validNoteDraft({ title: 'a'.repeat(201) })),
    '标题不能超过 200 个字符。'
  )
  assert.equal(
    validateNoteDraft('en', validNoteDraft({ title: 'a'.repeat(201) })),
    'Title must be 200 characters or fewer.'
  )
  // Length is measured in code points, not UTF-16 units.
  assert.equal(validateNoteDraft('en', validNoteDraft({ title: '😀'.repeat(200) })), null)
  assert.equal(
    validateNoteDraft('en', validNoteDraft({ title: '😀'.repeat(201) })),
    'Title must be 200 characters or fewer.'
  )

  assert.equal(validateNoteDraft('zh-CN', validNoteDraft({ description: 'b'.repeat(500) })), null)
  assert.equal(
    validateNoteDraft('zh-CN', validNoteDraft({ description: 'b'.repeat(501) })),
    '描述不能超过 500 个字符。'
  )
  assert.equal(
    validateNoteDraft('en', validNoteDraft({ description: 'b'.repeat(501) })),
    'Description must be 500 characters or fewer.'
  )
})

test('validateNoteDraft rejects an invalid category and checks fields in display order', () => {
  assert.equal(validateNoteDraft('zh-CN', validNoteDraft({ category: 'bogus' })), '请选择有效的分类。')
  assert.equal(validateNoteDraft('en', validNoteDraft({ category: 'bogus' })), 'Category must be a valid category.')
  assert.equal(validateNoteDraft('en', validNoteDraft({ category: undefined })), 'Category must be a valid category.')
  assert.equal(validateNoteDraft('en', validNoteDraft({ category: '' })), 'Category must be a valid category.')

  assert.equal(validateNoteDraft('en', {}), 'Title is required.')
  assert.equal(validateNoteDraft('en', { title: 'T' }), 'Category must be a valid category.')
  assert.equal(validateNoteDraft('en', { title: 'T', category: 'reference' }), 'Description is required.')
  assert.equal(
    validateNoteDraft('en', { title: 'T', category: 'reference', description: 'D' }),
    'Why is required.'
  )
  assert.equal(
    validateNoteDraft('en', { title: 'T', category: 'reference', description: 'D', why: 'W' }),
    'How to apply is required.'
  )
  assert.equal(
    validateNoteDraft('en', { title: 'T', category: 'reference', description: 'D', why: 'W', how: 'H' }),
    null
  )
  assert.equal(validateNoteDraft('zh-CN', { title: '', category: 'bad', description: '' }), '请填写标题。')
  assert.equal(validateNoteDraft('zh-CN', { title: 'T', category: 'bad', description: '' }), '请选择有效的分类。')
})

test('validateNoteDraft requires an expiry only for temp memories', () => {
  assert.equal(validateNoteDraft('zh-CN', validNoteDraft({ category: 'temp' })), '临时记忆需要填写到期时间。')
  assert.equal(validateNoteDraft('en', validNoteDraft({ category: 'temp' })), 'Temp memories need an expiry time.')
  assert.equal(
    validateNoteDraft('zh-CN', validNoteDraft({ category: 'temp', expiresAt: '   ' })),
    '临时记忆需要填写到期时间。'
  )
  assert.equal(
    validateNoteDraft('zh-CN', validNoteDraft({ category: 'temp', expiresAt: '2026-01-31T00:00:00.000Z' })),
    null
  )
  assert.equal(validateNoteDraft('en', validNoteDraft({ category: 'reference', expiresAt: '' })), null)
  assert.equal(validateNoteDraft('en', validNoteDraft({ category: 'convention', expiresAt: '   ' })), null)
})

test('validateNoteDraft validates ISO expiry values for every category', () => {
  const invalidZh = '到期时间格式无效，请使用 ISO 8601 格式（例如 2026-01-31T00:00:00.000Z）。'
  const invalidEn = 'Invalid expiry time. Use ISO 8601, e.g. 2026-01-31T00:00:00.000Z.'

  assert.equal(
    validateNoteDraft('zh-CN', validNoteDraft({ category: 'temp', expiresAt: 'not-a-date' })),
    invalidZh
  )
  assert.equal(
    validateNoteDraft('en', validNoteDraft({ category: 'temp', expiresAt: 'not-a-date' })),
    invalidEn
  )
  assert.equal(validateNoteDraft('zh-CN', validNoteDraft({ expiresAt: '2026-13-45' })), invalidZh)
  assert.equal(validateNoteDraft('en', validNoteDraft({ expiresAt: 'not-a-date' })), invalidEn)
  assert.equal(validateNoteDraft('zh-CN', validNoteDraft({ expiresAt: '  ' })), null)
  assert.equal(
    validateNoteDraft('en', validNoteDraft({ category: 'temp', expiresAt: ' 2026-01-31T00:00:00.000Z ' })),
    null
  )
})

test('validateNoteDraft is safe with malformed drafts and does not mutate input', () => {
  assert.equal(validateNoteDraft('zh-CN', null), '请填写标题。')
  assert.equal(validateNoteDraft('en', undefined), 'Title is required.')
  assert.equal(validateNoteDraft('en', 'draft'), 'Title is required.')

  const draft = validNoteDraft({ why: 'line one\r\nline two', how: 'step one\rstep two' })
  const snapshot = JSON.parse(JSON.stringify(draft))
  assert.equal(validateNoteDraft('zh-CN', draft), null)
  assert.deepEqual(draft, snapshot)
})

// ---------------------------------------------------------------------------------------------
// Consolidation plan selection, stats and apply context
// ---------------------------------------------------------------------------------------------

test('isSelectablePlanAction accepts only apply actions for add, update and delete', () => {
  const selectable = [
    { action: 'add', status: 'apply' },
    { action: 'update', status: 'apply' },
    { action: 'delete', status: 'apply' }
  ]
  for (const action of selectable) {
    assert.equal(isSelectablePlanAction(action), true, `selectable ${JSON.stringify(action)}`)
  }

  const notSelectable = [
    { action: 'add', status: 'skip' },
    { action: 'update', status: 'noop' },
    { action: 'delete', status: 'applied' },
    { action: 'noop', status: 'apply' },
    { action: 'noop', status: 'noop' },
    { action: 'add' },
    { status: 'apply' },
    null,
    undefined,
    'add',
    42,
    []
  ]
  for (const action of notSelectable) {
    assert.equal(isSelectablePlanAction(action), false, `not selectable ${JSON.stringify(action)}`)
  }
})

test('initialPlanSelection marks only selectable actions by their original index', () => {
  const result = {
    actions: [
      { action: 'add', status: 'apply', title: 'A' },
      null,
      { action: 'update', status: 'apply', title: 'U' },
      { action: 'delete', status: 'skip', title: 'S' },
      { action: 'delete', status: 'apply', title: 'X' },
      { action: 'noop', status: 'noop', title: 'N' }
    ]
  }
  assert.deepEqual(initialPlanSelection(result), { '0': true, '2': true, '4': true })
  assert.deepEqual(initialPlanSelection({ actions: [] }), {})
  assert.deepEqual(initialPlanSelection({ actions: 'nope' }), {})
  assert.deepEqual(initialPlanSelection({}), {})
  assert.deepEqual(initialPlanSelection(null), {})
  assert.deepEqual(initialPlanSelection(undefined), {})
})

test('togglePlanSelection updates immutably and supports selecting and deselecting', () => {
  const base = { '0': true }
  const unchecked = togglePlanSelection(base, 0, false)
  assert.deepEqual(unchecked, { '0': false })
  assert.deepEqual(base, { '0': true })
  assert.notEqual(unchecked, base)

  const checked = togglePlanSelection(base, 1, true)
  assert.deepEqual(checked, { '0': true, '1': true })
  assert.deepEqual(base, { '0': true })
  assert.notEqual(checked, base)

  const toggledStringIndex = togglePlanSelection({ '0': true, '1': true }, '1', false)
  assert.deepEqual(toggledStringIndex, { '0': true, '1': false })

  assert.deepEqual(togglePlanSelection(null, 2, true), { '2': true })
  assert.deepEqual(togglePlanSelection(undefined, 3, false), { '3': false })
  assert.deepEqual(togglePlanSelection({}, 4, 0), { '4': false })
})

test('markPlanIgnored updates immutably and deselects the ignored action', () => {
  const selection = { '0': true, '1': true }
  const ignored = { '2': true }
  const marked = markPlanIgnored(selection, ignored, 0)

  assert.deepEqual(marked, {
    selection: { '0': false, '1': true },
    ignored: { '0': true, '2': true }
  })
  assert.deepEqual(selection, { '0': true, '1': true })
  assert.deepEqual(ignored, { '2': true })
  assert.notEqual(marked.selection, selection)
  assert.notEqual(marked.ignored, ignored)

  assert.deepEqual(markPlanIgnored(null, null, 4), {
    selection: { '4': false },
    ignored: { '4': true }
  })
  assert.deepEqual(markPlanIgnored(undefined, undefined, '5'), {
    selection: { '5': false },
    ignored: { '5': true }
  })
})

test('selectedPlanActions skips unselected, ignored and non-selectable actions in order', () => {
  const result = makePlanResult()
  const selection = {
    '0': true,
    '1': false,
    '2': true,
    '3': true,
    '4': true,
    '5': true,
    '6': true,
    '7': false
  }
  const ignored = { '2': false, '3': true, '5': true }
  const selected = selectedPlanActions(result, selection, ignored)
  assert.deepEqual(selected.map((action: { title: string }) => action.title), ['Add A', 'Delete X'])
  assert.equal(selected[0], result.actions[0])
  assert.equal(selected[1], result.actions[2])

  // Actions missing from the selection map default to selected, matching initialPlanSelection.
  const defaultSelected = selectedPlanActions(result, {}, {})
  assert.deepEqual(
    defaultSelected.map((action: { title: string }) => action.title),
    ['Add A', 'Update U', 'Delete X', 'Ignored I', 'Deselected D']
  )
  assert.deepEqual(
    selectedPlanActions(result, null, null).map((action: { title: string }) => action.title),
    ['Add A', 'Update U', 'Delete X', 'Ignored I', 'Deselected D']
  )

  const withoutIgnored = selectedPlanActions(result, {}, { '0': true, '5': true })
  assert.deepEqual(
    withoutIgnored.map((action: { title: string }) => action.title),
    ['Update U', 'Delete X', 'Deselected D']
  )

  assert.deepEqual(selectedPlanActions(null, {}, {}), [])
  assert.deepEqual(selectedPlanActions({}, {}, {}), [])
  assert.deepEqual(selectedPlanActions({ actions: 'nope' }, {}, {}), [])
})

test('computePlanStats counts total, selectable, selected and ignored actions', () => {
  const result = makePlanResult()
  assert.deepEqual(computePlanStats(result), { total: 8, selectable: 5, selected: 5, ignored: 0 })

  // Ignoring a selectable action removes it from selected and adds it to ignored;
  // ignored entries that are not selectable do not count.
  assert.deepEqual(
    computePlanStats(
      result,
      { '0': true, '1': false, '2': true, '5': true, '7': false },
      { '2': true, '3': true, '5': true }
    ),
    { total: 8, selectable: 5, selected: 1, ignored: 2 }
  )

  assert.deepEqual(
    computePlanStats(result, { '0': true, '1': false, '2': true, '5': true, '7': false }, { '5': true }),
    { total: 8, selectable: 5, selected: 2, ignored: 1 }
  )

  // Missing selection keys default to selected; only an explicit false deselects.
  assert.deepEqual(computePlanStats(result, { '1': false }, null), {
    total: 8,
    selectable: 5,
    selected: 4,
    ignored: 0
  })
  assert.deepEqual(computePlanStats(result, { '0': true }, {}), {
    total: 8,
    selectable: 5,
    selected: 5,
    ignored: 0
  })
  assert.deepEqual(computePlanStats(result, {}, { '3': true, '4': true, '6': true }), {
    total: 8,
    selectable: 5,
    selected: 5,
    ignored: 0
  })
})

test('computePlanStats is safe with empty or malformed results', () => {
  const zeros = { total: 0, selectable: 0, selected: 0, ignored: 0 }
  assert.deepEqual(computePlanStats(null), zeros)
  assert.deepEqual(computePlanStats(undefined), zeros)
  assert.deepEqual(computePlanStats('bad'), zeros)
  assert.deepEqual(computePlanStats({}), zeros)
  assert.deepEqual(computePlanStats({ actions: 'nope' }), zeros)
  assert.deepEqual(computePlanStats({ actions: [] }), zeros)
  assert.deepEqual(computePlanStats({ actions: [null, { action: 'add', status: 'skip' }] }), {
    total: 2,
    selectable: 0,
    selected: 0,
    ignored: 0
  })
})

test('buildApplyContext preserves result metadata and normalizes numeric fields', () => {
  const source = {
    ranAt: '2026-12-24T10:00:00.000Z',
    model: 'qwen2.5-coder:14b',
    mode: 'openai-http',
    tokens: { prompt: '120', completion: 80, total: 200 },
    summary: 'Consolidation completed.',
    collected: '7',
    collectedIds: ['work-1', 'work-2'],
    actions: [{ action: 'add', status: 'apply' }],
    extra: 'dropped'
  }
  const context = buildApplyContext(source)
  assert.deepEqual(context, {
    ranAt: '2026-12-24T10:00:00.000Z',
    model: 'qwen2.5-coder:14b',
    mode: 'openai-http',
    tokens: { prompt: 120, completion: 80, total: 200 },
    summary: 'Consolidation completed.',
    collected: 7,
    collectedIds: ['work-1', 'work-2']
  })
  assert.deepEqual(Object.keys(context).sort(), [
    'collected',
    'collectedIds',
    'mode',
    'model',
    'ranAt',
    'summary',
    'tokens'
  ])

  assert.equal(buildApplyContext({ mode: 'agent-cli' }).mode, 'agent-cli')
  assert.equal(buildApplyContext({ mode: 'bogus' }).mode, null)
  assert.equal(Object.prototype.hasOwnProperty.call(buildApplyContext({}), 'auditExisting'), false)
  const auditContext = buildApplyContext({ ...source, auditExisting: true })
  assert.equal(auditContext.auditExisting, true)
})

test('buildApplyContext returns safe defaults for missing or malformed results', () => {
  const defaults = {
    ranAt: '',
    model: '',
    mode: null,
    tokens: { prompt: 0, completion: 0, total: 0 },
    summary: '',
    collected: 0,
    collectedIds: []
  }
  assert.deepEqual(buildApplyContext(), defaults)
  assert.deepEqual(buildApplyContext(null), defaults)
  assert.deepEqual(buildApplyContext('bad'), defaults)

  assert.deepEqual(
    buildApplyContext({
      ranAt: 123,
      model: null,
      mode: 'invalid',
      tokens: { prompt: Number.NaN, completion: Number.POSITIVE_INFINITY, total: '12' },
      summary: {},
      collected: 'abc',
      collectedIds: 'not-an-array'
    }),
    { ...defaults, tokens: { prompt: 0, completion: 0, total: 12 } }
  )
  assert.deepEqual(buildApplyContext({ tokens: 'bad', collectedIds: [] }), defaults)
})

test('preview flow keeps selection, stats and selected actions consistent', () => {
  const result = makePlanResult()
  let selection = initialPlanSelection(result)
  let ignored: Record<string, boolean> = {}

  assert.deepEqual(selection, { '0': true, '1': true, '2': true, '5': true, '7': true })
  selection = togglePlanSelection(selection, 1, false)
  selection = togglePlanSelection(selection, 7, false)
  const marked = markPlanIgnored(selection, ignored, 5)
  selection = marked.selection
  ignored = marked.ignored

  assert.deepEqual(selection, { '0': true, '1': false, '2': true, '5': false, '7': false })
  assert.deepEqual(ignored, { '5': true })
  assert.deepEqual(computePlanStats(result, selection, ignored), {
    total: 8,
    selectable: 5,
    selected: 2,
    ignored: 1
  })
  assert.deepEqual(
    selectedPlanActions(result, selection, ignored).map((action: { title: string }) => action.title),
    ['Add A', 'Delete X']
  )
})

// ---------------------------------------------------------------------------------------------
// Diff parsing
// ---------------------------------------------------------------------------------------------

const SAMPLE_DIFF = `${[
  'diff --git a/memories/a.md b/memories/a.md',
  'index 1111111..2222222 100644',
  '--- a/memories/a.md',
  '+++ b/memories/a.md',
  '@@ -1,3 +1,4 @@',
  ' # A',
  '-old line',
  '+new line',
  '+added line',
  '\\ No newline at end of file'
].join('\n')}\n`

const SAMPLE_DIFF_LINES = [
  { type: 'meta', text: 'diff --git a/memories/a.md b/memories/a.md', prefix: '' },
  { type: 'meta', text: 'index 1111111..2222222 100644', prefix: '' },
  { type: 'meta', text: '--- a/memories/a.md', prefix: '' },
  { type: 'meta', text: '+++ b/memories/a.md', prefix: '' },
  { type: 'hunk', text: '@@ -1,3 +1,4 @@', prefix: '' },
  { type: 'context', text: '# A', prefix: ' ' },
  { type: 'del', text: 'old line', prefix: '-' },
  { type: 'add', text: 'new line', prefix: '+' },
  { type: 'add', text: 'added line', prefix: '+' },
  { type: 'noeol', text: '\\ No newline at end of file', prefix: '' }
]

test('parseDiffLines parses a real git diff into typed lines', () => {
  assert.deepEqual(parseDiffLines(SAMPLE_DIFF), SAMPLE_DIFF_LINES)
})

test('parseDiffLines accepts CRLF input and strips the trailing newline', () => {
  assert.deepEqual(parseDiffLines(SAMPLE_DIFF.replace(/\n/g, '\r\n')), SAMPLE_DIFF_LINES)
  assert.deepEqual(parseDiffLines('+a\n'), [{ type: 'add', text: 'a', prefix: '+' }])
  assert.deepEqual(parseDiffLines('+a\n+b\n'), [
    { type: 'add', text: 'a', prefix: '+' },
    { type: 'add', text: 'b', prefix: '+' }
  ])
})

test('parseDiffLines classifies metadata, hunk headers, context, additions and deletions', () => {
  const diff = [
    'diff --git a/a.txt b/a.txt',
    'index 1234567..89abcde 100644',
    'new file mode 100644',
    'deleted file mode 100644',
    'old mode 100644',
    'new mode 100755',
    'similarity index 90%',
    'rename from old.txt',
    'rename to new.txt',
    'Binary files a/a.txt and b/a.txt differ',
    'GIT binary patch',
    '@@ -1 +1 @@',
    ' context',
    '+added',
    '-removed',
    'odd line without marker'
  ].join('\n')
  assert.deepEqual(parseDiffLines(diff), [
    { type: 'meta', text: 'diff --git a/a.txt b/a.txt', prefix: '' },
    { type: 'meta', text: 'index 1234567..89abcde 100644', prefix: '' },
    { type: 'meta', text: 'new file mode 100644', prefix: '' },
    { type: 'meta', text: 'deleted file mode 100644', prefix: '' },
    { type: 'meta', text: 'old mode 100644', prefix: '' },
    { type: 'meta', text: 'new mode 100755', prefix: '' },
    { type: 'meta', text: 'similarity index 90%', prefix: '' },
    { type: 'meta', text: 'rename from old.txt', prefix: '' },
    { type: 'meta', text: 'rename to new.txt', prefix: '' },
    { type: 'meta', text: 'Binary files a/a.txt and b/a.txt differ', prefix: '' },
    { type: 'meta', text: 'GIT binary patch', prefix: '' },
    { type: 'hunk', text: '@@ -1 +1 @@', prefix: '' },
    { type: 'context', text: 'context', prefix: ' ' },
    { type: 'add', text: 'added', prefix: '+' },
    { type: 'del', text: 'removed', prefix: '-' },
    { type: 'meta', text: 'odd line without marker', prefix: '' }
  ])
})

test('parseDiffLines preserves empty content lines for add, delete and context markers', () => {
  assert.deepEqual(parseDiffLines('+\n-\n \n'), [
    { type: 'add', text: '', prefix: '+' },
    { type: 'del', text: '', prefix: '-' },
    { type: 'context', text: '', prefix: ' ' }
  ])
  assert.deepEqual(parseDiffLines(' '), [{ type: 'context', text: '', prefix: ' ' }])
})

test('parseDiffLines marks the no-newline-at-end-of-file marker', () => {
  assert.deepEqual(parseDiffLines('\\ No newline at end of file'), [
    { type: 'noeol', text: '\\ No newline at end of file', prefix: '' }
  ])
  assert.deepEqual(parseDiffLines('+x\n\\ No newline at end of file\n'), [
    { type: 'add', text: 'x', prefix: '+' },
    { type: 'noeol', text: '\\ No newline at end of file', prefix: '' }
  ])
})

test('parseDiffLines handles empty inputs and only strips a single trailing newline', () => {
  assert.deepEqual(parseDiffLines(''), [])
  assert.deepEqual(parseDiffLines('\n'), [])
  assert.deepEqual(parseDiffLines(null), [])
  assert.deepEqual(parseDiffLines(undefined), [])
  assert.deepEqual(parseDiffLines(42), [])
  // A blank separator line after the last content line remains as an empty meta line.
  assert.deepEqual(parseDiffLines('+a\n\n'), [
    { type: 'add', text: 'a', prefix: '+' },
    { type: 'meta', text: '', prefix: '' }
  ])
})

test('parseDiffLines honors content prefix boundaries for header-like lines', () => {
  assert.deepEqual(parseDiffLines('-- removed'), [{ type: 'del', text: '- removed', prefix: '-' }])
  assert.deepEqual(parseDiffLines('++ added'), [{ type: 'add', text: '+ added', prefix: '+' }])
  assert.deepEqual(parseDiffLines('---removed'), [{ type: 'del', text: '--removed', prefix: '-' }])
  assert.deepEqual(parseDiffLines('+++added'), [{ type: 'add', text: '++added', prefix: '+' }])

  // Documented limitation: deleted content starting with "-- " renders as "--- ..." and added
  // content starting with "++ " renders as "+++ ...", so the git header prefixes win first.
  assert.deepEqual(parseDiffLines('--- removed line'), [
    { type: 'meta', text: '--- removed line', prefix: '' }
  ])
  assert.deepEqual(parseDiffLines('+++ added line'), [
    { type: 'meta', text: '+++ added line', prefix: '' }
  ])
})

test('parseDiffLines treats header-like prefixes inside a hunk as added and removed content', () => {
  const diff = [
    'diff --git a/notes.sql b/notes.sql',
    '--- a/notes.sql',
    '+++ b/notes.sql',
    '@@ -1,2 +1,2 @@',
    '--- removed comment',
    '+++ added comment',
    ' keep'
  ].join('\n')
  assert.deepEqual(parseDiffLines(diff), [
    { type: 'meta', text: 'diff --git a/notes.sql b/notes.sql', prefix: '' },
    { type: 'meta', text: '--- a/notes.sql', prefix: '' },
    { type: 'meta', text: '+++ b/notes.sql', prefix: '' },
    { type: 'hunk', text: '@@ -1,2 +1,2 @@', prefix: '' },
    { type: 'del', text: '-- removed comment', prefix: '-' },
    { type: 'add', text: '++ added comment', prefix: '+' },
    { type: 'context', text: 'keep', prefix: ' ' }
  ])
  assert.deepEqual(countDiffStats(diff), { additions: 1, deletions: 1 })
})

test('countDiffStats counts additions and deletions from diff text and parsed lines', () => {
  assert.deepEqual(countDiffStats(SAMPLE_DIFF), { additions: 2, deletions: 1 })
  const lines = parseDiffLines(SAMPLE_DIFF)
  assert.deepEqual(countDiffStats(lines), { additions: 2, deletions: 1 })
  assert.deepEqual(countDiffStats(lines), countDiffStats(SAMPLE_DIFF))

  const mixed = [
    { type: 'meta' },
    { type: 'hunk' },
    { type: 'add' },
    { type: 'del' },
    { type: 'context' },
    { type: 'noeol' },
    { type: 'add' },
    { type: 'del' },
    { type: 'del' },
    null,
    undefined,
    'add'
  ]
  assert.deepEqual(countDiffStats(mixed), { additions: 2, deletions: 3 })

  assert.deepEqual(
    countDiffStats('diff --git a/x b/x\nsimilarity index 100%\nrename from x\nrename to y\n'),
    { additions: 0, deletions: 0 }
  )
  assert.deepEqual(countDiffStats(''), { additions: 0, deletions: 0 })
  assert.deepEqual(countDiffStats(null), { additions: 0, deletions: 0 })
  assert.deepEqual(countDiffStats({}), { additions: 0, deletions: 0 })
  assert.deepEqual(countDiffStats([]), { additions: 0, deletions: 0 })
})

// ---------------------------------------------------------------------------------------------
// Schedule summaries
// ---------------------------------------------------------------------------------------------

test('effectiveSchedule falls back to defaults for empty or invalid base schedules', () => {
  const defaults = {
    enabled: false,
    frequency: 'daily',
    timeOfDay: '03:00',
    weekday: 1,
    missedRunPolicy: 'catch-up'
  }
  assert.deepEqual(effectiveSchedule(), defaults)
  assert.deepEqual(effectiveSchedule(null, null), defaults)
  assert.deepEqual(effectiveSchedule(undefined, undefined), defaults)
  assert.deepEqual(
    effectiveSchedule({
      enabled: 'yes',
      frequency: 'monthly',
      timeOfDay: '25:00',
      weekday: 9,
      missedRunPolicy: 'sometimes'
    }),
    defaults
  )
})

test('effectiveSchedule normalizes valid base schedule fields', () => {
  assert.deepEqual(
    effectiveSchedule({
      enabled: true,
      frequency: 'weekly',
      timeOfDay: ' 05:30 ',
      weekday: '3',
      missedRunPolicy: 'skip'
    }),
    { enabled: true, frequency: 'weekly', timeOfDay: '05:30', weekday: 3, missedRunPolicy: 'skip' }
  )
  assert.equal(effectiveSchedule({ weekday: 0 }).weekday, 0)
  assert.equal(effectiveSchedule({ weekday: 6 }).weekday, 6)
  assert.equal(effectiveSchedule({ weekday: '0' }).weekday, 0)
  assert.equal(effectiveSchedule({ frequency: 'every-2-days' }).frequency, 'every-2-days')
})

test('effectiveSchedule merges defined override fields without mutating the inputs', () => {
  const base = {
    enabled: true,
    frequency: 'weekly',
    timeOfDay: '05:00',
    weekday: 2,
    missedRunPolicy: 'skip'
  }
  const override = { timeOfDay: '06:30', missedRunPolicy: 'catch-up' }
  const baseSnapshot = JSON.parse(JSON.stringify(base))
  const overrideSnapshot = JSON.parse(JSON.stringify(override))

  const merged = effectiveSchedule(base, override)
  assert.deepEqual(merged, {
    enabled: true,
    frequency: 'weekly',
    timeOfDay: '06:30',
    weekday: 2,
    missedRunPolicy: 'catch-up'
  })
  assert.notEqual(merged, base)
  assert.deepEqual(base, baseSnapshot)
  assert.deepEqual(override, overrideSnapshot)

  // Undefined and null override fields leave base values untouched.
  assert.deepEqual(
    effectiveSchedule(base, {
      enabled: undefined,
      frequency: null,
      timeOfDay: undefined,
      weekday: null,
      missedRunPolicy: null
    }),
    base
  )
  assert.deepEqual(effectiveSchedule(base, {}), base)
  assert.deepEqual(effectiveSchedule(base, null), base)
  assert.deepEqual(effectiveSchedule(base, []), base)
  assert.equal(effectiveSchedule(base, { enabled: false }).enabled, false)
  assert.equal(effectiveSchedule({ ...base, enabled: false }, { enabled: true }).enabled, true)
  assert.equal(effectiveSchedule(base, { weekday: '4' }).weekday, 4)
  assert.equal(effectiveSchedule(base, { timeOfDay: ' 07:00 ' }).timeOfDay, '07:00')
})

test('effectiveSchedule falls back to base values for invalid override fields', () => {
  const base = {
    enabled: true,
    frequency: 'weekly',
    timeOfDay: '05:00',
    weekday: 2,
    missedRunPolicy: 'skip'
  }
  assert.deepEqual(
    effectiveSchedule(base, {
      frequency: 'monthly',
      timeOfDay: '99:99',
      weekday: 9,
      missedRunPolicy: 'sometimes'
    }),
    base
  )
  assert.deepEqual(effectiveSchedule(base, { frequency: 'daily', timeOfDay: '04:15' }), {
    enabled: true,
    frequency: 'daily',
    timeOfDay: '04:15',
    weekday: 2,
    missedRunPolicy: 'skip'
  })
  assert.deepEqual(effectiveSchedule(base, { weekday: -1 }), base)
  assert.deepEqual(effectiveSchedule(base, { weekday: 2.5 }), base)
  assert.deepEqual(effectiveSchedule(base, { timeOfDay: 300 }), base)
  assert.deepEqual(effectiveSchedule(base, { frequency: '' }), base)
})

test('effectiveSchedule only accepts boolean enabled values and ignores malformed overrides', () => {
  const base = { enabled: false, frequency: 'daily', timeOfDay: '03:00', weekday: 1, missedRunPolicy: 'catch-up' }
  assert.equal(effectiveSchedule(base, { enabled: true }).enabled, true)
  assert.equal(effectiveSchedule({ ...base, enabled: true }, { enabled: false }).enabled, false)
  assert.equal(effectiveSchedule(base, { enabled: 'false' }).enabled, false)
  assert.equal(effectiveSchedule(base, { enabled: 1 }).enabled, false)
  assert.equal(effectiveSchedule({ ...base, enabled: true }, { enabled: 'false' }).enabled, true)
})

test('formatScheduleShort formats daily, every-2-days and weekly schedules bilingually', () => {
  assert.equal(formatScheduleShort('zh-CN', { frequency: 'daily', timeOfDay: '03:00' }), '每天 03:00')
  assert.equal(formatScheduleShort('en', { frequency: 'daily', timeOfDay: '03:00' }), 'Daily 03:00')
  assert.equal(formatScheduleShort('zh-CN', { frequency: 'every-2-days', timeOfDay: '04:30' }), '每两天 04:30')
  assert.equal(formatScheduleShort('en', { frequency: 'every-2-days', timeOfDay: '04:30' }), 'Every 2 days 04:30')
  assert.equal(
    formatScheduleShort('zh-CN', { frequency: 'weekly', weekday: 1, timeOfDay: '05:00' }),
    '每周一 05:00'
  )
  assert.equal(
    formatScheduleShort('en', { frequency: 'weekly', weekday: 1, timeOfDay: '05:00' }),
    'Mon 05:00'
  )
  assert.equal(
    formatScheduleShort('zh-CN', { frequency: 'weekly', weekday: 0, timeOfDay: '07:15' }),
    '每周日 07:15'
  )
  assert.equal(
    formatScheduleShort('zh-CN', { frequency: 'weekly', weekday: 6, timeOfDay: '23:59' }),
    '每周六 23:59'
  )
  assert.equal(
    formatScheduleShort('en', { frequency: 'weekly', weekday: 3, timeOfDay: '09:00' }),
    'Wed 09:00'
  )
  assert.equal(formatScheduleShort('zh-CN', {}), '每天 03:00')
  assert.equal(formatScheduleShort('en', null), 'Daily 03:00')
  assert.equal(formatScheduleShort('zh-CN', { frequency: 'weekly' }), '每周一 03:00')
})

test('formatScheduleSummary appends the missed-run policy in both locales', () => {
  assert.equal(
    formatScheduleSummary('zh-CN', {
      frequency: 'daily',
      timeOfDay: '03:00',
      missedRunPolicy: 'catch-up'
    }),
    '每天 03:00 · 休眠错过时补跑'
  )
  assert.equal(
    formatScheduleSummary('zh-CN', {
      frequency: 'weekly',
      weekday: 2,
      timeOfDay: '05:00',
      missedRunPolicy: 'skip'
    }),
    '每周二 05:00 · 跳过漏跑'
  )
  assert.equal(
    formatScheduleSummary('en', { frequency: 'daily', timeOfDay: '03:00', missedRunPolicy: 'skip' }),
    'Daily 03:00 · Skip missed runs'
  )
  assert.equal(
    formatScheduleSummary('en', {
      frequency: 'every-2-days',
      timeOfDay: '04:30',
      missedRunPolicy: 'catch-up'
    }),
    'Every 2 days 04:30 · Catch up after sleep'
  )
  assert.equal(
    formatScheduleSummary('zh-CN', {
      frequency: 'daily',
      timeOfDay: '03:00',
      missedRunPolicy: 'invalid'
    }),
    '每天 03:00 · 休眠错过时补跑'
  )
})

test('describeSchedule renders natural-language status for enabled and disabled schedules', () => {
  assert.equal(
    describeSchedule('zh-CN', {
      enabled: true,
      frequency: 'daily',
      timeOfDay: '03:00',
      missedRunPolicy: 'catch-up'
    }),
    '已开启 · 每天 03:00 自动整理 · 休眠错过时补跑'
  )
  assert.equal(
    describeSchedule('zh-CN', {
      enabled: true,
      frequency: 'weekly',
      weekday: 3,
      timeOfDay: '05:00',
      missedRunPolicy: 'skip'
    }),
    '已开启 · 每周三 05:00 自动整理 · 跳过漏跑'
  )
  assert.equal(
    describeSchedule('en', {
      enabled: true,
      frequency: 'daily',
      timeOfDay: '03:00',
      missedRunPolicy: 'catch-up'
    }),
    'On · Daily 03:00 · Catch up after sleep'
  )
  assert.equal(
    describeSchedule('en', {
      enabled: true,
      frequency: 'weekly',
      weekday: 2,
      timeOfDay: '05:00',
      missedRunPolicy: 'skip'
    }),
    'On · Tue 05:00 · Skip missed runs'
  )
  assert.equal(describeSchedule('zh-CN', {}), '未开启，仅手动整理')
  assert.equal(
    describeSchedule('zh-CN', { enabled: false, frequency: 'weekly', timeOfDay: '05:00' }),
    '未开启，仅手动整理'
  )
  assert.equal(describeSchedule('en', null), 'Off — manual only')
  assert.equal(
    describeSchedule('en', { enabled: true, frequency: 'monthly' }),
    'On · Daily 03:00 · Catch up after sleep'
  )
})

test('headerStatusText shows the inherited global schedule summary when the project switch is on', () => {
  assert.equal(
    headerStatusText('zh-CN', {
      enabled: true,
      schedule: { enabled: true, frequency: 'daily', timeOfDay: '03:00' },
      noteCount: 4
    }),
    '4 条记忆 · 继承全局（每天 03:00）'
  )
  assert.equal(
    headerStatusText('en', {
      enabled: true,
      schedule: { enabled: true, frequency: 'daily', timeOfDay: '03:00' },
      noteCount: 4
    }),
    '4 memories · Inherited (Daily 03:00)'
  )
  assert.equal(
    headerStatusText('zh-CN', {
      enabled: true,
      schedule: { enabled: true, frequency: 'weekly', weekday: 1, timeOfDay: '05:00' },
      noteCount: 3
    }),
    '3 条记忆 · 继承全局（每周一 05:00）'
  )
  assert.equal(
    headerStatusText('en', {
      enabled: true,
      schedule: { enabled: true, frequency: 'weekly', weekday: 1, timeOfDay: '05:00' },
      noteCount: 3
    }),
    '3 memories · Inherited (Mon 05:00)'
  )
  assert.equal(
    headerStatusText('en', {
      enabled: true,
      schedule: { frequency: 'every-2-days', timeOfDay: '04:30' },
      noteCount: 2
    }),
    '2 memories · Inherited (Every 2 days 04:30)'
  )
  assert.equal(
    headerStatusText('zh-CN', {
      enabled: true,
      schedule: { frequency: 'every-2-days', timeOfDay: '04:30' },
      noteCount: 2
    }),
    '2 条记忆 · 继承全局（每两天 04:30）'
  )

  // An explicit inherited source and an unknown source both render the inherited copy.
  assert.equal(
    headerStatusText('zh-CN', {
      enabled: true,
      scheduleSource: 'inherited',
      schedule: { frequency: 'weekly', weekday: 1, timeOfDay: '05:00' },
      noteCount: 3
    }),
    '3 条记忆 · 继承全局（每周一 05:00）'
  )
  assert.equal(
    headerStatusText('en', {
      enabled: true,
      scheduleSource: 'bogus',
      schedule: { frequency: 'daily', timeOfDay: '03:00' },
      noteCount: 2
    }),
    '2 memories · Inherited (Daily 03:00)'
  )

  // The header switch reflects this project's opt-in even while the global master switch is off.
  assert.equal(
    headerStatusText('zh-CN', {
      enabled: true,
      schedule: { enabled: false, frequency: 'daily', timeOfDay: '03:00' },
      noteCount: 3
    }),
    '3 条记忆 · 继承全局（每天 03:00）'
  )
  assert.equal(
    headerStatusText('en', {
      enabled: true,
      schedule: { enabled: false, frequency: 'daily', timeOfDay: '03:00' },
      noteCount: 3
    }),
    '3 memories · Inherited (Daily 03:00)'
  )

  // Invalid or missing schedule fields fall back to the default daily 03:00 summary.
  assert.equal(
    headerStatusText('zh-CN', {
      enabled: true,
      schedule: { frequency: 'monthly', timeOfDay: '24:00' },
      noteCount: 1
    }),
    '1 条记忆 · 继承全局（每天 03:00）'
  )
  assert.equal(
    headerStatusText('en', { enabled: true, noteCount: 2 }),
    '2 memories · Inherited (Daily 03:00)'
  )
})

test('headerStatusText shows the project override schedule when scheduleSource is project', () => {
  assert.equal(
    headerStatusText('zh-CN', {
      enabled: true,
      scheduleSource: 'project',
      schedule: { frequency: 'daily', timeOfDay: '03:00' },
      noteCount: 3
    }),
    '3 条记忆 · 本项目（每天 03:00）'
  )
  assert.equal(
    headerStatusText('en', {
      enabled: true,
      scheduleSource: 'project',
      schedule: { frequency: 'daily', timeOfDay: '03:00' },
      noteCount: 1
    }),
    '1 memory · Project (Daily 03:00)'
  )
  assert.equal(
    headerStatusText('en', {
      enabled: true,
      scheduleSource: 'project',
      schedule: { frequency: 'daily', timeOfDay: '03:00' },
      noteCount: 4
    }),
    '4 memories · Project (Daily 03:00)'
  )
  assert.equal(
    headerStatusText('zh-CN', {
      enabled: true,
      scheduleSource: 'project',
      schedule: { frequency: 'weekly', weekday: 1, timeOfDay: '05:00' },
      noteCount: 2
    }),
    '2 条记忆 · 本项目（每周一 05:00）'
  )
  assert.equal(
    headerStatusText('en', {
      enabled: true,
      scheduleSource: 'project',
      schedule: { frequency: 'weekly', weekday: 1, timeOfDay: '05:00' },
      noteCount: 2
    }),
    '2 memories · Project (Mon 05:00)'
  )
  assert.equal(
    headerStatusText('en', {
      enabled: true,
      scheduleSource: 'project',
      schedule: { frequency: 'every-2-days', timeOfDay: '04:30' },
      noteCount: 2
    }),
    '2 memories · Project (Every 2 days 04:30)'
  )
  assert.equal(
    headerStatusText('zh-CN', {
      enabled: true,
      scheduleSource: 'project',
      schedule: { frequency: 'every-2-days', timeOfDay: '04:30' },
      noteCount: 2
    }),
    '2 条记忆 · 本项目（每两天 04:30）'
  )
  assert.equal(
    headerStatusText('zh-CN', {
      enabled: true,
      scheduleSource: 'project',
      schedule: { frequency: 'daily', timeOfDay: '03:00' },
      noteCount: 0
    }),
    '0 条记忆 · 本项目（每天 03:00）'
  )

  // A project schedule source never overrides the manual header state.
  assert.equal(
    headerStatusText('en', {
      enabled: false,
      scheduleSource: 'project',
      schedule: { frequency: 'daily', timeOfDay: '03:00' },
      noteCount: 2
    }),
    '2 memories · Manual only'
  )
})

test('headerStatusText shows a gray-dot manual summary when the project switch is off', () => {
  assert.equal(
    headerStatusText('zh-CN', {
      enabled: false,
      schedule: { enabled: true, frequency: 'daily', timeOfDay: '03:00' },
      noteCount: 3
    }),
    '3 条记忆 · 仅手动'
  )
  assert.equal(
    headerStatusText('en', {
      enabled: false,
      schedule: { enabled: true, frequency: 'daily', timeOfDay: '03:00' },
      noteCount: 1
    }),
    '1 memory · Manual only'
  )
  assert.equal(
    headerStatusText('zh-CN', {
      enabled: 'true',
      schedule: { enabled: true, frequency: 'daily', timeOfDay: '03:00' },
      noteCount: 1
    }),
    '1 条记忆 · 仅手动'
  )
  assert.equal(
    headerStatusText('en', {
      enabled: 'true',
      scheduleSource: 'project',
      schedule: { enabled: true, frequency: 'daily', timeOfDay: '03:00' },
      noteCount: 1
    }),
    '1 memory · Manual only'
  )
  assert.equal(
    headerStatusText('en', {
      enabled: 1,
      schedule: { enabled: true, frequency: 'daily', timeOfDay: '03:00' },
      noteCount: 2
    }),
    '2 memories · Manual only'
  )
  assert.equal(headerStatusText('en'), '0 memories · Manual only')
  assert.equal(headerStatusText('zh-CN', null), '0 条记忆 · 仅手动')
  assert.equal(headerStatusText('en', { schedule: { enabled: true } }), '0 memories · Manual only')
  assert.equal(headerStatusText('zh-CN', { enabled: false, noteCount: 3 }), '3 条记忆 · 仅手动')
  assert.equal(headerStatusText('en', { enabled: null, noteCount: 2 }), '2 memories · Manual only')
})

test('headerStatusText pluralizes note counts and sanitizes invalid counts in both states', () => {
  assert.equal(headerStatusText('en', { noteCount: 0 }), '0 memories · Manual only')
  assert.equal(headerStatusText('en', { noteCount: 1 }), '1 memory · Manual only')
  assert.equal(headerStatusText('en', { noteCount: 2 }), '2 memories · Manual only')
  assert.equal(headerStatusText('zh-CN', { noteCount: 0 }), '0 条记忆 · 仅手动')
  assert.equal(headerStatusText('zh-CN', { noteCount: 1 }), '1 条记忆 · 仅手动')
  assert.equal(headerStatusText('zh-CN', { noteCount: 5 }), '5 条记忆 · 仅手动')
  assert.equal(headerStatusText('en', { noteCount: '2' }), '2 memories · Manual only')
  assert.equal(headerStatusText('en', { noteCount: 2.9 }), '2 memories · Manual only')
  assert.equal(headerStatusText('en', { noteCount: -3 }), '0 memories · Manual only')
  assert.equal(headerStatusText('en', { noteCount: 'abc' }), '0 memories · Manual only')
  assert.equal(headerStatusText('en', { noteCount: Number.NaN }), '0 memories · Manual only')
  assert.equal(headerStatusText('en', { noteCount: Number.POSITIVE_INFINITY }), '0 memories · Manual only')

  const inheritedEn = (noteCount: unknown) =>
    headerStatusText('en', {
      enabled: true,
      schedule: { frequency: 'daily', timeOfDay: '03:00' },
      noteCount
    })
  const projectEn = (noteCount: unknown) =>
    headerStatusText('en', {
      enabled: true,
      scheduleSource: 'project',
      schedule: { frequency: 'daily', timeOfDay: '03:00' },
      noteCount
    })

  assert.equal(inheritedEn(0), '0 memories · Inherited (Daily 03:00)')
  assert.equal(inheritedEn(1), '1 memory · Inherited (Daily 03:00)')
  assert.equal(inheritedEn(3), '3 memories · Inherited (Daily 03:00)')
  assert.equal(inheritedEn('5'), '5 memories · Inherited (Daily 03:00)')
  assert.equal(inheritedEn('2.9'), '2 memories · Inherited (Daily 03:00)')
  assert.equal(inheritedEn(-1), '0 memories · Inherited (Daily 03:00)')
  assert.equal(inheritedEn('abc'), '0 memories · Inherited (Daily 03:00)')
  assert.equal(inheritedEn(Number.NaN), '0 memories · Inherited (Daily 03:00)')
  assert.equal(inheritedEn(Number.POSITIVE_INFINITY), '0 memories · Inherited (Daily 03:00)')

  assert.equal(projectEn(0), '0 memories · Project (Daily 03:00)')
  assert.equal(projectEn(1), '1 memory · Project (Daily 03:00)')
  assert.equal(projectEn(2), '2 memories · Project (Daily 03:00)')
  assert.equal(projectEn(2.9), '2 memories · Project (Daily 03:00)')

  assert.equal(
    headerStatusText('zh-CN', {
      enabled: true,
      schedule: { frequency: 'daily', timeOfDay: '03:00' },
      noteCount: 0
    }),
    '0 条记忆 · 继承全局（每天 03:00）'
  )
  assert.equal(
    headerStatusText('zh-CN', {
      enabled: true,
      schedule: { frequency: 'daily', timeOfDay: '03:00' },
      noteCount: 5
    }),
    '5 条记忆 · 继承全局（每天 03:00）'
  )
  assert.equal(
    headerStatusText('zh-CN', {
      enabled: true,
      scheduleSource: 'project',
      schedule: { frequency: 'daily', timeOfDay: '03:00' },
      noteCount: 2
    }),
    '2 条记忆 · 本项目（每天 03:00）'
  )
})

// ---------------------------------------------------------------------------------------------
// Date, expiry and time formatting
// ---------------------------------------------------------------------------------------------

test('formatDateTime formats local date and time with zero padding', () => {
  const local = new Date(2026, 0, 2, 3, 4, 5)
  assert.equal(formatDateTime(local), '2026-01-02 03:04')
  assert.equal(formatDateTime(local.toISOString()), localDateTime(local))
  assert.equal(formatDateTime(local.getTime()), '2026-01-02 03:04')

  const iso = new Date('2026-07-04T15:30:00.000Z')
  assert.equal(formatDateTime(iso.toISOString()), localDateTime(iso))
  assert.match(formatDateTime(iso.toISOString()), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)
})

test('formatDateTime returns an empty string for invalid or missing input', () => {
  for (const bad of ['', '   ', 'not-a-date', null, undefined, Number.NaN, {}, [], new Date(Number.NaN)]) {
    assert.equal(formatDateTime(bad), '', `formatDateTime rejects ${String(bad)}`)
  }
})

test('formatClockTime formats local HH:mm and rejects invalid input', () => {
  const local = new Date(2026, 0, 2, 3, 4, 5)
  assert.equal(formatClockTime(local), '03:04')
  assert.equal(formatClockTime(local.toISOString()), '03:04')
  const late = new Date(2026, 0, 2, 23, 59, 0)
  assert.equal(formatClockTime(late.toISOString()), '23:59')
  for (const bad of ['', '   ', 'not-a-date', null, undefined, Number.NaN, {}, [], new Date(Number.NaN)]) {
    assert.equal(formatClockTime(bad), '', `formatClockTime rejects ${String(bad)}`)
  }
})

test('formatDate formats local calendar dates and rejects invalid input', () => {
  const local = new Date(2026, 0, 2, 3, 4, 5)
  assert.equal(formatDate(local), '2026-01-02')
  const iso = new Date('2026-07-04T15:30:00.000Z')
  assert.equal(formatDate(iso.toISOString()), localDate(iso))
  assert.equal(formatDate(local.getTime()), localDate(local))
  for (const bad of ['', '   ', 'not-a-date', null, undefined, Number.NaN, {}, new Date(Number.NaN)]) {
    assert.equal(formatDate(bad), '', `formatDate rejects ${String(bad)}`)
  }
})

test('formatRelativeTime returns just now within 60 seconds and for near-future timestamps', () => {
  const base = new Date(2026, 4, 10, 12, 30, 0)
  const t = base.getTime()
  const iso = base.toISOString()

  assert.equal(formatRelativeTime(iso, t, 'zh-CN'), '刚刚')
  assert.equal(formatRelativeTime(iso, t, 'en'), 'just now')
  assert.equal(formatRelativeTime(iso, t + 59_999, 'zh-CN'), '刚刚')
  assert.equal(formatRelativeTime(iso, t + 30_000), '刚刚')
  assert.equal(formatRelativeTime(iso, new Date(t + 30_000).toISOString(), 'en'), 'just now')
  assert.equal(formatRelativeTime(iso, new Date(t + 30_000), 'en'), 'just now')
  assert.equal(formatRelativeTime(iso, t - 3_600_000, 'zh-CN'), '刚刚')
})

test('formatRelativeTime formats minutes, hours and days with correct boundaries', () => {
  const base = new Date(2026, 4, 10, 12, 30, 0)
  const t = base.getTime()
  const iso = base.toISOString()

  assert.equal(formatRelativeTime(iso, t + 60_000, 'zh-CN'), '1 分钟前')
  assert.equal(formatRelativeTime(iso, t + 60_000, 'en'), '1m ago')
  assert.equal(formatRelativeTime(iso, t + 5 * 60_000 + 30_000, 'zh-CN'), '5 分钟前')
  assert.equal(formatRelativeTime(iso, t + 59 * 60_000 + 59_999, 'zh-CN'), '59 分钟前')
  assert.equal(formatRelativeTime(iso, t + 3_600_000, 'zh-CN'), '1 小时前')
  assert.equal(formatRelativeTime(iso, t + 3_600_000, 'en'), '1h ago')
  assert.equal(formatRelativeTime(iso, t + 5 * 3_600_000, 'zh-CN'), '5 小时前')
  assert.equal(formatRelativeTime(iso, t + 86_400_000 - 1, 'zh-CN'), '23 小时前')
  assert.equal(formatRelativeTime(iso, t + 86_400_000, 'zh-CN'), '1 天前')
  assert.equal(formatRelativeTime(iso, t + 86_400_000, 'en'), '1d ago')
  assert.equal(formatRelativeTime(iso, t + 29 * 86_400_000, 'zh-CN'), '29 天前')
  assert.equal(formatRelativeTime(iso, t + 29 * 86_400_000, 'en'), '29d ago')
})

test('formatRelativeTime uses an absolute date at 30 days and for future dates beyond a day', () => {
  const base = new Date(2026, 4, 10, 12, 30, 0)
  const t = base.getTime()
  const iso = base.toISOString()

  assert.equal(formatRelativeTime(iso, t + 30 * 86_400_000, 'zh-CN'), localDate(base))
  assert.equal(formatRelativeTime(iso, t + 30 * 86_400_000, 'en'), localDate(base))
  assert.equal(formatRelativeTime(iso, t + 100 * 86_400_000, 'zh-CN'), localDate(base))
  assert.equal(formatRelativeTime(iso, t - 86_400_000, 'zh-CN'), localDate(base))
  assert.equal(formatRelativeTime(iso, t - 25 * 3_600_000, 'en'), localDate(base))
})

test('formatRelativeTime returns an empty string for invalid timestamps and defaults to Chinese', () => {
  const t = new Date(2026, 4, 10, 12, 30, 0).getTime()
  assert.equal(formatRelativeTime('not-a-date', t), '')
  assert.equal(formatRelativeTime('', t), '')
  assert.equal(formatRelativeTime(null, t), '')
  assert.equal(formatRelativeTime(undefined, t), '')
  assert.equal(formatRelativeTime(new Date(2026, 4, 10, 12, 30, 0).toISOString(), t), '刚刚')
})

test('formatExpiry returns empty for missing input and echoes invalid strings', () => {
  const t = new Date(2026, 4, 10, 12, 30, 0).getTime()
  for (const empty of [null, undefined, '', '   ']) {
    assert.equal(formatExpiry(empty, t, 'zh-CN'), '', `formatExpiry rejects ${String(empty)}`)
  }
  assert.equal(formatExpiry('not-a-date', t, 'zh-CN'), 'not-a-date')
  assert.equal(formatExpiry('not-a-date', t, 'en'), 'not-a-date')
})

test('formatExpiry reports expired, days, hours, minutes and under-a-minute countdowns', () => {
  const base = new Date(2026, 4, 10, 12, 30, 0)
  const t = base.getTime()
  const at = (delta: number) => new Date(t + delta).toISOString()

  assert.equal(formatExpiry(at(-1000), t, 'zh-CN'), '已过期')
  assert.equal(formatExpiry(at(-1000), t, 'en'), 'Expired')
  assert.equal(formatExpiry(at(0), t, 'zh-CN'), '已过期')
  assert.equal(formatExpiry(at(30_000), t, 'zh-CN'), '不到 1 分钟后过期')
  assert.equal(formatExpiry(at(30_000), t, 'en'), 'expires in <1m')
  assert.equal(formatExpiry(at(59_999), t, 'zh-CN'), '不到 1 分钟后过期')
  assert.equal(formatExpiry(at(60_000), t, 'zh-CN'), '1 分钟后过期')
  assert.equal(formatExpiry(at(60_000), t, 'en'), 'expires in 1m')
  assert.equal(formatExpiry(at(10 * 60_000), t, 'zh-CN'), '10 分钟后过期')
  assert.equal(formatExpiry(at(3_600_000 - 1), t, 'zh-CN'), '59 分钟后过期')
  assert.equal(formatExpiry(at(3_600_000), t, 'zh-CN'), '1 小时后过期')
  assert.equal(formatExpiry(at(3_600_000), t, 'en'), 'expires in 1h')
  assert.equal(formatExpiry(at(5 * 3_600_000), t, 'zh-CN'), '5 小时后过期')
  assert.equal(formatExpiry(at(86_400_000 - 1), t, 'zh-CN'), '23 小时后过期')
  assert.equal(formatExpiry(at(86_400_000), t, 'zh-CN'), '1 天后过期')
  assert.equal(formatExpiry(at(86_400_000), t, 'en'), 'expires in 1d')
  assert.equal(formatExpiry(at(2.5 * 86_400_000), t, 'zh-CN'), '2 天后过期')
  assert.equal(formatExpiry(t + 3 * 3_600_000, t, 'zh-CN'), '3 小时后过期')
  assert.equal(formatExpiry(at(5 * 60_000), t), '5 分钟后过期')
})

test('trash helpers format remaining days, expiry fallbacks and localized reasons', () => {
  const now = Date.parse('2026-12-25T00:00:00.000Z')
  assert.equal(TRASH_RETENTION_DAYS, 7)
  assert.equal(trashRemainingDays({ remainingDays: 3 }, now), 3)
  assert.equal(trashRemainingDays({ remainingDays: -2 }, now), 0)
  assert.equal(
    trashRemainingDays({ expiresAt: '2026-12-31T12:00:00.000Z' }, now),
    7
  )
  assert.equal(
    trashRemainingDays({ expiresAt: '2026-12-25T01:00:00.000Z' }, now),
    1
  )
  assert.equal(
    trashRemainingDays({ expiresAt: '2026-12-24T23:00:00.000Z' }, now),
    0
  )
  assert.equal(trashRemainingDays({ expiresAt: 'not-a-date' }, now), 0)
  assert.equal(trashRemainingDays({}, now), 0)
  assert.equal(trashRemainingDays(null, now), 0)

  assert.equal(trashRemainingLabel('en', { remainingDays: 7 }), 'Recoverable for 7 more day(s)')
  assert.equal(trashRemainingLabel('zh-CN', { remainingDays: 7 }), '剩余 7 天可找回')
  assert.equal(
    trashRemainingLabel('en', { expiresAt: '2026-12-27T00:00:00.000Z' }, now),
    'Recoverable for 2 more day(s)'
  )

  assert.equal(trashReasonLabel('en', 'manual'), 'Manual deletion')
  assert.equal(trashReasonLabel('zh-CN', 'manual'), '手动删除')
  assert.equal(trashReasonLabel('en', 'rejected'), 'Deleted & rejected')
  assert.equal(trashReasonLabel('zh-CN', 'rejected'), '删除并拒绝')
  assert.equal(trashReasonLabel('en', ''), 'Not recorded')
  assert.equal(trashReasonLabel('zh-CN', '  '), '未记录')
  assert.equal(trashReasonLabel('en', 'acceptance pollution'), 'acceptance pollution')
  assert.equal(trashReasonLabel('zh-CN', '验收污染'), '验收污染')

  assert.equal(EN['trash.heading'], 'Recycle bin (recoverable within 7 days)')
  assert.equal(ZH['trash.heading'], '回收站（7 天内可找回）')
  assert.equal(EN['trash.restore'], 'Restore')
  assert.equal(ZH['trash.restore'], '恢复')
  assert.equal(EN['trash.purge'], 'Delete permanently')
  assert.equal(ZH['trash.purge'], '彻底删除')
  assert.equal(EN['notice.trashRestored'], 'Restored memory: {title}')
  assert.equal(ZH['notice.trashRestored'], '已恢复记忆：{title}')
  assert.equal(EN['notice.trashPurged'], 'Permanently deleted: {title}')
  assert.equal(ZH['notice.trashPurged'], '已彻底删除：{title}')
})

test('shortSha trims, lowercases and truncates to seven characters', () => {
  assert.equal(shortSha(' ABCDEF1234567890 '), 'abcdef1')
  assert.equal(shortSha('1234567'), '1234567')
  assert.equal(shortSha('12345678'), '1234567')
  assert.equal(shortSha('abc123'), 'abc123')
  assert.equal(shortSha(''), '')
  assert.equal(shortSha('   '), '')
  assert.equal(shortSha(null), '')
  assert.equal(shortSha(undefined), '')
  assert.equal(shortSha(1234567), '')
  assert.equal(shortSha({}), '')
})

test('isValidTimeOfDay accepts only zero-padded 24-hour HH:MM strings', () => {
  for (const ok of ['00:00', '03:00', '09:59', '12:30', '19:00', '23:59']) {
    assert.equal(isValidTimeOfDay(ok), true, `valid time ${ok}`)
  }
  for (const bad of [
    '24:00',
    '25:00',
    '12:60',
    '12:5',
    '3:00',
    '003:00',
    ' 03:00',
    '03:00 ',
    '12:00:00',
    '12:30 PM',
    '',
    'ab:cd',
    null,
    undefined,
    300,
    930,
    {}
  ]) {
    assert.equal(isValidTimeOfDay(bad), false, `invalid time ${String(bad)}`)
  }
})

// ---------------------------------------------------------------------------------------------
// Agents, models and discovery filtering
// ---------------------------------------------------------------------------------------------

test('filterInstalledAgents keeps installed non-claude agents, deduped by lowercase id', () => {
  const agents = [
    { id: 'kimi', name: 'Kimi', installed: true },
    { id: 'KIMI', name: 'Kimi duplicate', installed: true },
    { id: 'opencode', name: 'OpenCode', installed: true },
    { id: 'claude-code', name: 'Claude Code', installed: true },
    { id: 'CLAUDE', name: 'Claude upper', installed: true },
    { id: 'my-anthropic-cli', name: 'Anthropic CLI', installed: true },
    { id: 'My-Anthropic', name: 'Mixed case', installed: true },
    { id: 'codex', name: 'Codex', installed: false },
    { id: 'installed-number', name: '1', installed: 1 },
    { id: 'installed-string', name: 'true', installed: 'true' },
    { id: 'no-flag', name: 'missing' },
    { id: '   ', name: 'blank', installed: true },
    null,
    'kimi',
    { id: '', name: 'empty', installed: true }
  ]
  const snapshot = JSON.parse(JSON.stringify(agents))
  const result = filterInstalledAgents(agents)
  assert.deepEqual(result.map((agent: { id: string }) => agent.id), ['kimi', 'opencode'])
  assert.equal(result[0], agents[0])
  assert.equal(result[1], agents[2])
  assert.deepEqual(agents, snapshot)
})

test('filterInstalledAgents excludes any id containing claude or anthropic in any case', () => {
  const agents = [
    { id: 'claude-code', installed: true },
    { id: 'my-claude', installed: true },
    { id: 'ANTHROPIC', installed: true },
    { id: 'my-anthropic-runner', installed: true },
    { id: 'notclaude', installed: true },
    { id: 'cld', installed: true }
  ]
  assert.deepEqual(filterInstalledAgents(agents).map((agent: { id: string }) => agent.id), ['cld'])
})

test('filterInstalledAgents also excludes name-only claude/anthropic matches', () => {
  const agents = [
    { id: 'cc', name: 'Claude Code', installed: true },
    { id: 'plain', name: 'Anthropic helper', installed: true },
    { id: 'kimi', name: 'Kimi', installed: true }
  ]
  assert.deepEqual(
    filterInstalledAgents(agents).map((agent: { id: string }) => agent.id),
    ['kimi']
  )
})

test('filterInstalledAgents safely rejects non-arrays and malformed entries', () => {
  assert.deepEqual(filterInstalledAgents(null), [])
  assert.deepEqual(filterInstalledAgents(undefined), [])
  assert.deepEqual(filterInstalledAgents({}), [])
  assert.deepEqual(filterInstalledAgents('kimi'), [])
  assert.deepEqual(filterInstalledAgents([]), [])
  assert.deepEqual(
    filterInstalledAgents([
      null,
      undefined,
      'kimi',
      42,
      { installed: true },
      { id: 7, installed: true },
      { id: '  ', installed: true }
    ]),
    []
  )
})

test('filterAgentDiscovery filters claude and anthropic agents and model groups without mutating input', () => {
  const discovery = {
    agents: [
      { id: 'kimi', name: 'Kimi', installed: true },
      { id: 'KIMI', name: 'Kimi duplicate', installed: true },
      { id: 'claude-code', name: 'Claude Code', installed: true },
      { id: 'my-anthropic', name: 'Anthropic CLI', installed: true },
      { id: 'codex', name: 'Codex', installed: false },
      { id: 'cc', name: 'Claude Code wrapper', installed: true },
      { id: 'plain', name: 'Anthropic helper', installed: true },
      { id: 'opencode', name: 'OpenCode', installed: true },
      { id: '  ', name: 'blank', installed: true },
      null,
      { id: '', name: 'empty', installed: true }
    ],
    models: [
      {
        agent: ' kimi ',
        models: ['k2', ' k2 ', 'k3', 42, null, 'claude-3-5-sonnet', 'anthropic-cli']
      },
      { agent: 'claude-code', models: ['claude-3'] },
      { agent: 'codex', models: ['gpt-5', 'gpt-5'], note: 'kept' },
      { agent: 'empty', models: [] },
      { agent: 'only-excluded', models: ['claude-x', 'anthropic-y'] },
      { agent: '', models: ['orphan'] },
      'not-a-group',
      null,
      { agent: 'opencode', models: ['glm-4', 'glm-4'] }
    ],
    errors: ['probe failed', 7, '   ', 'second error', '  spaced error  '],
    discoveredAt: '2026-12-24T09:00:00.000Z'
  }
  const before = JSON.parse(JSON.stringify(discovery))
  const found = filterAgentDiscovery(discovery)

  assert.deepEqual(found, {
    agents: [
      { id: 'kimi', name: 'Kimi', installed: true },
      { id: 'codex', name: 'Codex', installed: false },
      { id: 'opencode', name: 'OpenCode', installed: true }
    ],
    models: [
      { agent: 'kimi', models: ['k2', 'k3'] },
      { agent: 'codex', models: ['gpt-5'], note: 'kept' },
      { agent: 'opencode', models: ['glm-4'] }
    ],
    errors: ['probe failed', 'second error', '  spaced error  '],
    discoveredAt: '2026-12-24T09:00:00.000Z'
  })
  assert.deepEqual(Object.keys(found), ['agents', 'models', 'errors', 'discoveredAt'])
  assert.deepEqual(discovery, before)
  assert.notEqual(found.agents[0], discovery.agents[0])
  assert.notEqual(found.models[0], discovery.models[0])
  assert.notEqual(found.models[0].models, discovery.models[0].models)

  found.agents[0].name = 'mutated'
  found.models[1].models.push('extra')
  assert.deepEqual(discovery, before)
})

test('filterAgentDiscovery is safe with missing or malformed input', () => {
  const empty = { agents: [], models: [], errors: [], discoveredAt: '' }
  assert.deepEqual(filterAgentDiscovery(), empty)
  assert.deepEqual(filterAgentDiscovery(null), empty)
  assert.deepEqual(filterAgentDiscovery('nope'), empty)
  assert.deepEqual(filterAgentDiscovery({}), empty)
  assert.deepEqual(
    filterAgentDiscovery({ agents: 'x', models: 'x', errors: 'x', discoveredAt: 12 }),
    empty
  )
  assert.deepEqual(
    filterAgentDiscovery({
      agents: [null, 7, { id: 7 }, { id: '  ' }],
      models: [{ agent: 'kimi' }, { agent: 'kimi', models: 'x' }, { agent: 42, models: ['m'] }, null],
      errors: [null, 1, '   '],
      discoveredAt: '2026-12-24T09:00:00.000Z'
    }),
    { agents: [], models: [], errors: [], discoveredAt: '2026-12-24T09:00:00.000Z' }
  )
})

test('filterAgentDiscovery trims group agent ids and normalizes model lists', () => {
  const found = filterAgentDiscovery({
    agents: [{ id: ' kimi ', name: 'Kimi' }, { id: 'Claude', name: 'claude wrapper' }],
    models: [
      { agent: ' Kimi ', models: ['  k2  ', 'k2', '', 'claude-3', 'k3'] },
      { agent: 'Claude', models: ['claude-3', 'claude-sonnet'] },
      { agent: 'codex', models: [' gpt-5 ', 'gpt-5'] }
    ],
    errors: [],
    discoveredAt: 'now'
  })
  // Agent objects are shallow copies and keep their original id; model groups use the trimmed id.
  assert.deepEqual(found.agents, [{ id: ' kimi ', name: 'Kimi' }])
  assert.deepEqual(found.models, [
    { agent: 'Kimi', models: ['k2', 'k3'] },
    { agent: 'codex', models: ['gpt-5'] }
  ])
  assert.equal(found.discoveredAt, 'now')
})

test('modelsForAgent returns the deduped models for one agent or an empty list', () => {
  const discovery = {
    models: [
      { agent: 'Kimi', models: [' k2 ', 'k2', 'k3', 42, 'claude-3'] },
      { agent: 'codex', models: ['gpt-5', 'gpt-5'] },
      { agent: 'claude-code', models: ['sonnet'] }
    ]
  }
  const snapshot = JSON.parse(JSON.stringify(discovery))
  assert.deepEqual(modelsForAgent(discovery, 'kimi'), ['k2', 'k3'])
  assert.deepEqual(modelsForAgent(discovery, 'KIMI'), ['k2', 'k3'])
  assert.deepEqual(modelsForAgent(discovery, ' kimi '), ['k2', 'k3'])
  assert.deepEqual(modelsForAgent(discovery, 'codex'), ['gpt-5'])
  assert.deepEqual(modelsForAgent(discovery, 'claude-code'), [])
  assert.deepEqual(modelsForAgent(discovery, 'unknown'), [])
  assert.deepEqual(modelsForAgent(discovery, ''), [])
  assert.deepEqual(modelsForAgent(discovery, '   '), [])
  assert.deepEqual(modelsForAgent(discovery, null), [])
  assert.deepEqual(modelsForAgent(null, 'kimi'), [])
  assert.deepEqual(modelsForAgent(undefined, 'kimi'), [])
  assert.deepEqual(discovery, snapshot)
})

test('filterAgentDiscovery merges duplicate model groups for the same agent and modelsForAgent combines them', () => {
  const discovery = {
    models: [
      { agent: 'kimi', models: ['a'], note: 'first' },
      { agent: 'Kimi', models: ['b', 'a'] },
      { agent: 'KIMI', models: ['c'] }
    ]
  }
  const found = filterAgentDiscovery(discovery)
  assert.deepEqual(found.models, [{ agent: 'kimi', models: ['a', 'b', 'c'], note: 'first' }])
  assert.deepEqual(modelsForAgent(discovery, 'kimi'), ['a', 'b', 'c'])
})

test('uniqueModels trims, drops empties, dedupes, preserves order and caps at 500', () => {
  assert.deepEqual(uniqueModels([' a ', 'a', '', '   ', 'b', 42, null, undefined, 'A', 'a']), [
    'a',
    'b',
    'A'
  ])
  assert.deepEqual(uniqueModels([]), [])
  assert.deepEqual(uniqueModels(null), [])
  assert.deepEqual(uniqueModels('a'), [])
  assert.deepEqual(uniqueModels({ 0: 'a' }), [])

  // Duplicates and invalid entries do not consume the 500-model budget.
  assert.deepEqual(uniqueModels([...Array(600).fill('x'), 'y', 'z']), ['x', 'y', 'z'])

  const many = Array.from({ length: 520 }, (_, index) => `m${index}`)
  const capped = uniqueModels(many)
  assert.equal(capped.length, 500)
  assert.equal(capped[0], 'm0')
  assert.equal(capped[499], 'm499')
  assert.equal(capped.includes('m500'), false)
})

// ---------------------------------------------------------------------------------------------
// Settings draft and payload
// ---------------------------------------------------------------------------------------------

test('settingsDraftFromConfig maps execution and schedule fields from a complete config', () => {
  const config = {
    execution: {
      mode: 'agent-cli',
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'qwen2.5-coder:14b',
      agent: 'kimi',
      timeoutMs: 90000
    },
    schedule: {
      enabled: true,
      frequency: 'weekly',
      timeOfDay: '05:30',
      weekday: 3,
      missedRunPolicy: 'skip'
    },
    maxNotes: 60
  }
  assert.deepEqual(settingsDraftFromConfig(config), {
    mode: 'agent-cli',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'qwen2.5-coder:14b',
    agent: 'kimi',
    timeoutMs: '90000',
    maxNotes: '60',
    scheduleEnabled: true,
    frequency: 'weekly',
    timeOfDay: '05:30',
    weekday: '3',
    missedRunPolicy: 'skip',
    realtimeEnabled: false,
    realtimeMinItems: '3',
    realtimeIdleMinutes: '20',
    realtimeCooldownMinutes: '30'
  })
  assert.equal(settingsDraftFromConfig({ execution: { mode: 'openai-http' } }).mode, 'openai-http')
  assert.equal(settingsDraftFromConfig({ execution: { mode: 'bogus' } }).mode, 'openai-http')
})

test('settingsDraftFromConfig returns the documented defaults for missing or malformed config', () => {
  const defaults = {
    mode: 'openai-http',
    baseUrl: '',
    model: '',
    agent: '',
    timeoutMs: '120000',
    maxNotes: '0',
    scheduleEnabled: false,
    frequency: 'daily',
    timeOfDay: '03:00',
    weekday: '0',
    missedRunPolicy: 'catch-up',
    realtimeEnabled: false,
    realtimeMinItems: '3',
    realtimeIdleMinutes: '20',
    realtimeCooldownMinutes: '30'
  }
  assert.deepEqual(settingsDraftFromConfig(), defaults)
  assert.deepEqual(settingsDraftFromConfig(null), defaults)
  assert.deepEqual(settingsDraftFromConfig({}), defaults)
  assert.deepEqual(settingsDraftFromConfig({ execution: 'bad', schedule: 'bad' }), defaults)
  assert.deepEqual(
    settingsDraftFromConfig({
      execution: { mode: 'bad', baseUrl: 5, model: null, agent: {}, timeoutMs: Number.NaN },
      schedule: {
        enabled: 0,
        frequency: 'monthly',
        timeOfDay: '24:00',
        weekday: 9,
        missedRunPolicy: 'sometimes'
      }
    }),
    defaults
  )
})

test('settingsDraftFromConfig stringifies timeout and weekday inputs with safe fallbacks', () => {
  assert.equal(settingsDraftFromConfig({ execution: { timeoutMs: 60000 } }).timeoutMs, '120000')
  assert.equal(settingsDraftFromConfig({ maxNotes: 50 }).maxNotes, '50')
  assert.equal(settingsDraftFromConfig({ maxNotes: 0 }).maxNotes, '0')
  assert.equal(settingsDraftFromConfig({ maxNotes: 5 }).maxNotes, String(MIN_MAX_NOTES))
  assert.equal(settingsDraftFromConfig({ maxNotes: 9999 }).maxNotes, String(MAX_MAX_NOTES))
  assert.equal(settingsDraftFromConfig({ maxNotes: ' 60 ' }).maxNotes, '60')
  for (const bad of [Number.NaN, '', '   ', null, undefined, {}, true, Number.POSITIVE_INFINITY]) {
    assert.equal(settingsDraftFromConfig({ maxNotes: bad }).maxNotes, '0', `maxNotes fallback for ${String(bad)}`)
  }
  assert.equal(
    settingsDraftFromConfig({ execution: { timeoutMs: 60000, timeoutExplicit: true } }).timeoutMs,
    '60000'
  )
  assert.equal(
    settingsDraftFromConfig({ execution: { timeoutMs: 60000, timeoutExplicit: false } }).timeoutMs,
    '120000'
  )
  assert.equal(settingsDraftFromConfig({ execution: { timeoutMs: ' 45000 ' } }).timeoutMs, '45000')
  assert.equal(settingsDraftFromConfig({ execution: { timeoutMs: 1000 } }).timeoutMs, '10000')
  assert.equal(settingsDraftFromConfig({ execution: { timeoutMs: 600000 } }).timeoutMs, '600000')
  assert.equal(settingsDraftFromConfig({ execution: { timeoutMs: 7200000 } }).timeoutMs, '7200000')
  assert.equal(settingsDraftFromConfig({ execution: { timeoutMs: 9999999 } }).timeoutMs, '7200000')
  for (const bad of [Number.NaN, '   ', '', null, undefined, {}, true, Number.POSITIVE_INFINITY]) {
    assert.equal(
      settingsDraftFromConfig({ execution: { timeoutMs: bad } }).timeoutMs,
      '120000',
      `timeout fallback for ${String(bad)}`
    )
  }

  assert.equal(settingsDraftFromConfig({ schedule: { weekday: 0 } }).weekday, '0')
  assert.equal(settingsDraftFromConfig({ schedule: { weekday: 6 } }).weekday, '6')
  assert.equal(settingsDraftFromConfig({ schedule: { weekday: '3' } }).weekday, '3')
  assert.equal(settingsDraftFromConfig({ schedule: { weekday: ' 6 ' } }).weekday, '6')
  for (const bad of [7, -1, 2.5, '7', '-1', 'abc', '', '  ', null, undefined, Number.NaN]) {
    assert.equal(
      settingsDraftFromConfig({ schedule: { weekday: bad } }).weekday,
      '0',
      `weekday fallback for ${String(bad)}`
    )
  }

  assert.equal(settingsDraftFromConfig({ schedule: { timeOfDay: ' 05:30 ' } }).timeOfDay, '05:30')
  assert.equal(settingsDraftFromConfig({ schedule: { timeOfDay: '24:00' } }).timeOfDay, '03:00')
  assert.equal(settingsDraftFromConfig({ schedule: { enabled: true } }).scheduleEnabled, true)
  assert.equal(settingsDraftFromConfig({ schedule: { enabled: false } }).scheduleEnabled, false)
})

test('buildSettingsPayload trims strings and produces a valid nested payload', () => {
  const draft = {
    mode: 'agent-cli',
    baseUrl: '  http://127.0.0.1:11434/v1  ',
    model: '  qwen2.5  ',
    agent: '  kimi  ',
    timeoutMs: ' 90000 ',
    maxNotes: ' 60 ',
    scheduleEnabled: true,
    frequency: 'weekly',
    timeOfDay: ' 05:30 ',
    weekday: '3',
    missedRunPolicy: 'skip'
  }
  const payload = buildSettingsPayload(draft)
  assert.deepEqual(payload, {
    execution: {
      mode: 'agent-cli',
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'qwen2.5',
      agent: 'kimi',
      timeoutMs: 90000
    },
    maxNotes: 60,
    schedule: {
      enabled: true,
      frequency: 'weekly',
      timeOfDay: '05:30',
      weekday: 3,
      missedRunPolicy: 'skip'
    }
  })
  assert.deepEqual(Object.keys(payload), ['execution', 'schedule', 'maxNotes'].sort())
  assert.deepEqual(Object.keys(payload.execution).sort(), [
    'agent',
    'baseUrl',
    'mode',
    'model',
    'timeoutMs'
  ])
  assert.deepEqual(Object.keys(payload.schedule).sort(), [
    'enabled',
    'frequency',
    'missedRunPolicy',
    'timeOfDay',
    'weekday'
  ])

  assert.equal(buildSettingsPayload({ mode: 'openai-http' }).execution.mode, 'openai-http')
  const sanitized = buildSettingsPayload({ baseUrl: '  http://x  ', model: 42, agent: null })
  assert.equal(sanitized.execution.baseUrl, 'http://x')
  assert.equal(sanitized.execution.model, '')
  assert.equal(sanitized.execution.agent, '')
  assert.equal(buildSettingsPayload({ scheduleEnabled: true }).schedule.enabled, true)
  assert.equal(buildSettingsPayload({ scheduleEnabled: false }).schedule.enabled, false)
})

test('buildSettingsPayload returns safe defaults for empty or malformed drafts', () => {
  const defaults = {
    execution: { mode: 'openai-http', baseUrl: '', model: '', agent: '', timeoutMs: 120000 },
    maxNotes: 0,
    schedule: {
      enabled: false,
      frequency: 'daily',
      timeOfDay: '03:00',
      weekday: 0,
      missedRunPolicy: 'catch-up'
    }
  }
  assert.deepEqual(buildSettingsPayload(), defaults)
  assert.deepEqual(buildSettingsPayload(null), defaults)
  assert.deepEqual(buildSettingsPayload('bad'), defaults)
  assert.deepEqual(
    buildSettingsPayload({
      mode: 'nope',
      baseUrl: 5,
      model: {},
      agent: [],
      timeoutMs: 'abc',
      scheduleEnabled: false,
      frequency: 'monthly',
      timeOfDay: '99:99',
      weekday: 9,
      missedRunPolicy: 'sometimes'
    }),
    defaults
  )
})

test('buildSettingsPayload keeps timeoutMs within 10000-7200000, preserves explicit 60000 and falls back to 120000', () => {
  assert.equal(buildSettingsPayload({ timeoutMs: 5000 }).execution.timeoutMs, 10000)
  assert.equal(buildSettingsPayload({ timeoutMs: 10000 }).execution.timeoutMs, 10000)
  assert.equal(buildSettingsPayload({ timeoutMs: 180000 }).execution.timeoutMs, 180000)
  assert.equal(buildSettingsPayload({ timeoutMs: 600000 }).execution.timeoutMs, 600000)
  assert.equal(buildSettingsPayload({ timeoutMs: 999999 }).execution.timeoutMs, 999999)
  assert.equal(buildSettingsPayload({ timeoutMs: 7200000 }).execution.timeoutMs, 7200000)
  assert.equal(buildSettingsPayload({ timeoutMs: 9999999 }).execution.timeoutMs, 7200000)
  // An explicit user-saved 60s timeout is preserved instead of being silently rewritten to 120s.
  assert.equal(buildSettingsPayload({ timeoutMs: 60000 }).execution.timeoutMs, 60000)
  assert.equal(buildSettingsPayload({ timeoutMs: '60000' }).execution.timeoutMs, 60000)
  assert.equal(buildSettingsPayload({ timeoutMs: ' 5000 ' }).execution.timeoutMs, 10000)
  assert.equal(buildSettingsPayload({ timeoutMs: '180000' }).execution.timeoutMs, 180000)
  assert.equal(buildSettingsPayload({ timeoutMs: 30000.5 }).execution.timeoutMs, 30001)
  for (const bad of [
    0,
    -1,
    'abc',
    '',
    '   ',
    null,
    undefined,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    {},
    true
  ]) {
    assert.equal(
      buildSettingsPayload({ timeoutMs: bad }).execution.timeoutMs,
      120000,
      `timeout fallback for ${String(bad)}`
    )
  }
})

test('maxNotes helpers validate 0 or 20-1000, normalize legacy input and label values', () => {
  assert.equal(DEFAULT_MAX_NOTES, 0)
  assert.equal(MIN_MAX_NOTES, 20)
  assert.equal(MAX_MAX_NOTES, 1000)
  assert.equal(SOFT_NOTE_REMINDER_THRESHOLD, 80)

  for (const ok of [0, 20, 50, 1000]) {
    assert.equal(parseMaxNotesInput(ok), ok)
    assert.equal(parseMaxNotesInput(String(ok)), ok)
  }
  assert.equal(parseMaxNotesInput(' 50 '), 50)
  for (const bad of [1, 19, 1001, -1, 50.5, '50.5', '1e2', '', '   ', 'abc', null, undefined, {}, true]) {
    assert.equal(parseMaxNotesInput(bad), null, `invalid maxNotes ${String(bad)}`)
  }

  assert.equal(normalizeMaxNotesValue(0), 0)
  assert.equal(normalizeMaxNotesValue('0'), 0)
  assert.equal(normalizeMaxNotesValue(-5), 0)
  assert.equal(normalizeMaxNotesValue('bad'), 0)
  assert.equal(normalizeMaxNotesValue(5), 20)
  assert.equal(normalizeMaxNotesValue('50'), 50)
  assert.equal(normalizeMaxNotesValue(9999), 1000)
  assert.equal(maxNotesToInputValue(undefined), '0')
  assert.equal(maxNotesToInputValue(50), '50')
  assert.equal(maxNotesValueLabel('en', 0), 'Unlimited')
  assert.equal(maxNotesValueLabel('zh-CN', 0), '不限')
  assert.equal(maxNotesValueLabel('en', 60), '60')
  assert.equal(maxNotesValueLabel('zh-CN', 60), '60')
})

test('noteLimitStatus reports unlimited, hard-limit and soft-reminder states without blocking', () => {
  const below = noteLimitStatus(79, 0)
  assert.equal(below.softWarning, false)
  assert.equal(below.unlimited, true)
  assert.equal(below.atLimit, false)

  const soft = noteLimitStatus(80, 0)
  assert.equal(soft.noteCount, 80)
  assert.equal(soft.unlimited, true)
  assert.equal(soft.atLimit, false)
  assert.equal(soft.softWarning, true)
  assert.equal(soft.softWarningThreshold, 80)

  assert.equal(noteLimitStatus(120, 0).softWarning, true)
  assert.equal(noteLimitStatus(80, 200).softWarning, true)
  assert.equal(noteLimitStatus(79, 200).softWarning, false)
  assert.equal(noteLimitStatus(80, 80).softWarning, false)
  assert.equal(noteLimitStatus(80, 80).atLimit, true)
  assert.equal(noteLimitStatus(50, 50).atLimit, true)
  assert.equal(noteLimitStatus(49, 50).atLimit, false)
  assert.equal(noteLimitStatus(50, 50).softWarning, false)
  assert.equal(noteLimitStatus('bad', 'bad').noteCount, 0)
  assert.equal(noteLimitStatus(-3, -1).maxNotes, 0)
})

test('maxNotes override drafts, patches and labels stay independent and localized', () => {
  const draftFromGlobal = createMaxNotesOverrideDraft(0, null)
  assert.deepEqual(draftFromGlobal, { value: '0' })
  const draftFromOverride = createMaxNotesOverrideDraft(0, 50)
  assert.deepEqual(draftFromOverride, { value: '50' })
  const draftWithZeroOverride = createMaxNotesOverrideDraft(100, 0)
  assert.deepEqual(draftWithZeroOverride, { value: '0' })
  const draftFromInvalid = createMaxNotesOverrideDraft('bad', 'bad')
  assert.deepEqual(draftFromInvalid, { value: '0' })

  assert.equal(buildMaxNotesOverridePatch(draftFromOverride, true), 50)
  assert.equal(buildMaxNotesOverridePatch(draftWithZeroOverride, true), 0)
  assert.equal(buildMaxNotesOverridePatch(draftFromOverride, false), null)
  assert.equal(buildMaxNotesOverridePatch({ value: '5' }, true), null)
  assert.equal(buildMaxNotesOverridePatch(null, true), null)

  assert.equal(
    projectMaxNotesCurrentText('en', { inherited: true, maxNotes: 0 }),
    'Current: Inheriting global (Unlimited)'
  )
  assert.equal(
    projectMaxNotesCurrentText('zh-CN', { inherited: true, maxNotes: 0 }),
    '当前：继承全局（不限）'
  )
  assert.equal(
    projectMaxNotesCurrentText('en', { inherited: false, maxNotes: 50 }),
    'Current: Project override (50)'
  )
  assert.equal(
    projectMaxNotesCurrentText('zh-CN', { inherited: false, maxNotes: 50 }),
    '当前：本项目自定义（50）'
  )
  assert.equal(EN['note.limitSoftWarning'].includes('{n}'), true)
  assert.equal(ZH['note.limitSoftWarning'].includes('{n}'), true)
})

test('timeout helpers normalize seconds, legacy default and explicit 60s values', () => {
  assert.equal(normalizeSettingsTimeoutMs(120000), 120000)
  assert.equal(normalizeSettingsTimeoutMs(60000), 120000)
  assert.equal(normalizeSettingsTimeoutMs(60000, { explicit: true }), 60000)
  assert.equal(normalizeSettingsTimeoutMs('60000', { explicit: true }), 60000)
  assert.equal(normalizeSettingsTimeoutMs(' 180000 '), 180000)
  assert.equal(normalizeSettingsTimeoutMs(1000), 10000)
  assert.equal(normalizeSettingsTimeoutMs(600000), 600000)
  assert.equal(normalizeSettingsTimeoutMs(7200000), 7200000)
  assert.equal(normalizeSettingsTimeoutMs(9999999), 7200000)
  assert.equal(normalizeSettingsTimeoutMs('bad'), 120000)

  assert.equal(timeoutMsToSeconds(120000), 120)
  assert.equal(timeoutMsToSeconds(60000), 60)
  assert.equal(timeoutMsToSeconds(180000), 180)
  assert.equal(timeoutMsToSeconds(30000), 30)
  assert.equal(timeoutMsToSeconds(300000), 300)
  assert.equal(timeoutMsToSeconds(600000), 600)
  assert.equal(timeoutMsToSeconds(7200000), 7200)

  assert.equal(timeoutSecondsToMs(30), 30000)
  assert.equal(timeoutSecondsToMs(60), 60000)
  assert.equal(timeoutSecondsToMs('120'), 120000)
  assert.equal(timeoutSecondsToMs(300), 300000)
  assert.equal(timeoutSecondsToMs(600), 600000)
  assert.equal(timeoutSecondsToMs(7200), 7200000)
  for (const bad of [29, 7201, 60.5, 'abc', '', '   ', null, undefined, {}, true]) {
    assert.equal(timeoutSecondsToMs(bad), null, `invalid seconds ${String(bad)}`)
  }

  assert.equal(translate('en', 'settings.timeoutLabel'), 'Model timeout (seconds)')
  assert.equal(translate('zh-CN', 'settings.timeoutLabel'), '模型超时（秒）')
  assert.ok(translate('en', 'settings.timeoutHelp').includes('7200'))
  assert.ok(translate('zh-CN', 'settings.timeoutHelp').includes('7200'))
  assert.equal(translate('en', 'consolidate.auditExisting'), 'Audit existing (Dry Run)')
  assert.equal(translate('zh-CN', 'consolidate.auditExisting'), '巡检存量（预览）')
  assert.equal(translate('en', 'runs.auditBadge'), 'audit')
  assert.equal(translate('zh-CN', 'runs.auditBadge'), '存量巡检')
})

test('buildSettingsPayload validates mode, frequency and missed-run policy', () => {
  assert.equal(buildSettingsPayload({ mode: 'openai-http' }).execution.mode, 'openai-http')
  assert.equal(buildSettingsPayload({ mode: 'agent-cli' }).execution.mode, 'agent-cli')
  for (const bad of ['claude', 'bogus', '', null, undefined, 1, {}]) {
    assert.equal(
      buildSettingsPayload({ mode: bad }).execution.mode,
      'openai-http',
      `mode fallback for ${String(bad)}`
    )
  }

  for (const ok of ['daily', 'every-2-days', 'weekly']) {
    assert.equal(buildSettingsPayload({ frequency: ok }).schedule.frequency, ok)
  }
  for (const bad of ['monthly', '', null, undefined, 1]) {
    assert.equal(
      buildSettingsPayload({ frequency: bad }).schedule.frequency,
      'daily',
      `frequency fallback for ${String(bad)}`
    )
  }

  for (const ok of ['catch-up', 'skip']) {
    assert.equal(buildSettingsPayload({ missedRunPolicy: ok }).schedule.missedRunPolicy, ok)
  }
  for (const bad of ['never', '', null, undefined, 1]) {
    assert.equal(
      buildSettingsPayload({ missedRunPolicy: bad }).schedule.missedRunPolicy,
      'catch-up',
      `policy fallback for ${String(bad)}`
    )
  }
})

test('buildSettingsPayload validates timeOfDay and weekday inputs', () => {
  for (const ok of ['00:00', '03:00', '05:30', '09:59', '12:00', '19:45', '23:59']) {
    assert.equal(buildSettingsPayload({ timeOfDay: ok }).schedule.timeOfDay, ok)
  }
  assert.equal(buildSettingsPayload({ timeOfDay: ' 07:15 ' }).schedule.timeOfDay, '07:15')
  for (const bad of [
    '24:00',
    '25:00',
    '5:30',
    '12:60',
    '3:00',
    '  ',
    'abc',
    '',
    null,
    undefined,
    930,
    '12:30:00'
  ]) {
    assert.equal(
      buildSettingsPayload({ timeOfDay: bad }).schedule.timeOfDay,
      '03:00',
      `time fallback for ${String(bad)}`
    )
  }

  for (let day = 0; day <= 6; day += 1) {
    assert.equal(buildSettingsPayload({ weekday: day }).schedule.weekday, day)
    assert.equal(buildSettingsPayload({ weekday: String(day) }).schedule.weekday, day)
  }
  assert.equal(buildSettingsPayload({ weekday: ' 4 ' }).schedule.weekday, 4)
  for (const bad of [7, -1, 2.5, '7', '-1', 'abc', '', '  ', null, undefined, Number.NaN, 1.5]) {
    assert.equal(
      buildSettingsPayload({ weekday: bad }).schedule.weekday,
      0,
      `weekday fallback for ${String(bad)}`
    )
  }
})

test('settings draft and payload round-trip a valid config', () => {
  const config = {
    execution: {
      mode: 'agent-cli',
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'qwen2.5-coder:14b',
      agent: 'kimi',
      timeoutMs: 45000
    },
    maxNotes: 50,
    schedule: {
      enabled: true,
      frequency: 'every-2-days',
      timeOfDay: '04:30',
      weekday: 5,
      missedRunPolicy: 'skip'
    }
  }
  assert.deepEqual(buildSettingsPayload(settingsDraftFromConfig(config)), {
    execution: {
      mode: 'agent-cli',
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'qwen2.5-coder:14b',
      agent: 'kimi',
      timeoutMs: 45000
    },
    maxNotes: 50,
    schedule: {
      enabled: true,
      frequency: 'every-2-days',
      timeOfDay: '04:30',
      weekday: 5,
      missedRunPolicy: 'skip',
      realtime: { enabled: false, minItems: 3, idleMinutes: 20, cooldownMinutes: 30 }
    }
  })
})

// ---------------------------------------------------------------------------------------------
// Next run calculation and labels
// ---------------------------------------------------------------------------------------------

test('computeNextRunAt daily targets today when ahead and tomorrow once the time is reached', () => {
  const daily = { enabled: true, frequency: 'daily', timeOfDay: '03:00' }
  const now = atLocal(2026, 0, 7, 2, 0) // Wednesday 2026-01-07 02:00 local time

  expectLocalMoment(computeNextRunAt(daily, now), atLocal(2026, 0, 7, 3, 0), 'daily before time')
  expectLocalMoment(
    computeNextRunAt(daily, atLocal(2026, 0, 7, 2, 59)),
    atLocal(2026, 0, 7, 3, 0),
    'daily one minute before'
  )
  expectLocalMoment(
    computeNextRunAt(daily, atLocal(2026, 0, 7, 3, 0)),
    atLocal(2026, 0, 8, 3, 0),
    'daily at the exact time'
  )
  expectLocalMoment(
    computeNextRunAt(daily, atLocal(2026, 0, 7, 3, 1)),
    atLocal(2026, 0, 8, 3, 0),
    'daily just past the time'
  )
  expectLocalMoment(
    computeNextRunAt(daily, atLocal(2026, 0, 7, 22, 0)),
    atLocal(2026, 0, 8, 3, 0),
    'daily in the evening'
  )

  // A missing frequency defaults to daily, and the schedule rolls over year boundaries.
  expectLocalMoment(
    computeNextRunAt({ enabled: true, timeOfDay: '03:00' }, now),
    atLocal(2026, 0, 7, 3, 0),
    'frequency defaults to daily'
  )
  expectLocalMoment(
    computeNextRunAt(daily, atLocal(2026, 11, 31, 23, 0)),
    atLocal(2027, 0, 1, 3, 0),
    'daily across the year boundary'
  )

  const iso = computeNextRunAt(daily, now)
  assert.match(iso, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  assert.equal(new Date(iso).toISOString(), iso, 'result ISO parses back through Date')
})

test('computeNextRunAt every-2-days schedules only on even local days', () => {
  const schedule = { enabled: true, frequency: 'every-2-days', timeOfDay: '03:00' }

  // 2026-01-08 is an even local day; 2026-01-07 and 2026-01-09 are off days.
  expectLocalMoment(
    computeNextRunAt(schedule, atLocal(2026, 0, 8, 2, 0)),
    atLocal(2026, 0, 8, 3, 0),
    'even day before the time'
  )
  expectLocalMoment(
    computeNextRunAt(schedule, atLocal(2026, 0, 8, 3, 0)),
    atLocal(2026, 0, 10, 3, 0),
    'even day at the exact time'
  )
  expectLocalMoment(
    computeNextRunAt(schedule, atLocal(2026, 0, 8, 4, 0)),
    atLocal(2026, 0, 10, 3, 0),
    'even day after the time'
  )
  expectLocalMoment(
    computeNextRunAt(schedule, atLocal(2026, 0, 7, 2, 0)),
    atLocal(2026, 0, 8, 3, 0),
    'odd day morning'
  )
  expectLocalMoment(
    computeNextRunAt(schedule, atLocal(2026, 0, 7, 23, 59)),
    atLocal(2026, 0, 8, 3, 0),
    'odd day late evening'
  )
  expectLocalMoment(
    computeNextRunAt(schedule, atLocal(2026, 0, 9, 2, 0)),
    atLocal(2026, 0, 10, 3, 0),
    'second odd day'
  )

  // 2024-01-01 is day 0 (even) for the local day counter.
  expectLocalMoment(
    computeNextRunAt(schedule, atLocal(2024, 0, 1, 2, 0)),
    atLocal(2024, 0, 1, 3, 0),
    'reference even day before the time'
  )
  expectLocalMoment(
    computeNextRunAt(schedule, atLocal(2024, 0, 1, 4, 0)),
    atLocal(2024, 0, 3, 3, 0),
    'reference even day after the time'
  )
  expectLocalMoment(
    computeNextRunAt(schedule, atLocal(2024, 0, 2, 2, 0)),
    atLocal(2024, 0, 3, 3, 0),
    'reference odd day'
  )
})

test('computeNextRunAt weekly targets the configured weekday and time', () => {
  // 2026-01-07 is Wednesday (weekday 3).
  const wed = atLocal(2026, 0, 7, 2, 0)
  const weekly = (weekday: number, timeOfDay = '05:00') => ({
    enabled: true,
    frequency: 'weekly',
    weekday,
    timeOfDay
  })

  expectLocalMoment(computeNextRunAt(weekly(3, '04:00'), wed), atLocal(2026, 0, 7, 4, 0), 'same weekday later today')
  expectLocalMoment(computeNextRunAt(weekly(3, '02:00'), wed), atLocal(2026, 0, 14, 2, 0), 'same weekday exact time')
  expectLocalMoment(computeNextRunAt(weekly(3, '01:00'), wed), atLocal(2026, 0, 14, 1, 0), 'same weekday already passed')
  expectLocalMoment(computeNextRunAt(weekly(1), wed), atLocal(2026, 0, 12, 5, 0), 'next Monday')
  expectLocalMoment(computeNextRunAt(weekly(2), wed), atLocal(2026, 0, 13, 5, 0), 'next Tuesday')
  expectLocalMoment(computeNextRunAt(weekly(4), wed), atLocal(2026, 0, 8, 5, 0), 'upcoming Thursday')
  expectLocalMoment(computeNextRunAt(weekly(0), wed), atLocal(2026, 0, 11, 5, 0), 'upcoming Sunday')
  expectLocalMoment(computeNextRunAt(weekly(6), wed), atLocal(2026, 0, 10, 5, 0), 'upcoming Saturday')

  // Wrapping from Sunday into the following week.
  const sun = atLocal(2026, 0, 11, 10, 0)
  expectLocalMoment(computeNextRunAt(weekly(0, '09:00'), sun), atLocal(2026, 0, 18, 9, 0), 'Sunday time passed')
  expectLocalMoment(computeNextRunAt(weekly(6, '09:00'), sun), atLocal(2026, 0, 17, 9, 0), 'Saturday within the week')
})

test('computeNextRunAt returns null for disabled or invalid schedules', () => {
  const now = atLocal(2026, 0, 7, 2, 0)
  const valid = { enabled: true, frequency: 'daily', timeOfDay: '03:00' }
  assert.notEqual(computeNextRunAt(valid, now), null)

  for (const schedule of [null, undefined, 'daily', 42, [], {}]) {
    assert.equal(computeNextRunAt(schedule, now), null, `missing schedule ${String(schedule)}`)
  }
  for (const enabled of [false, undefined, null, 'true', 1, 0]) {
    assert.equal(
      computeNextRunAt({ ...valid, enabled }, now),
      null,
      `disabled enabled=${String(enabled)}`
    )
  }
  for (const timeOfDay of ['24:00', '25:00', '3:00', '', '   ', '12:60', 'ab:cd', null, undefined, 300]) {
    assert.equal(
      computeNextRunAt({ ...valid, timeOfDay }, now),
      null,
      `invalid timeOfDay=${String(timeOfDay)}`
    )
  }
  for (const frequency of ['monthly', '', null, 'DAILY', 1]) {
    assert.equal(
      computeNextRunAt({ ...valid, frequency }, now),
      null,
      `invalid frequency=${String(frequency)}`
    )
  }
  for (const weekday of [undefined, null, 7, -1, 1.5, '3', '', Number.NaN]) {
    assert.equal(
      computeNextRunAt({ enabled: true, frequency: 'weekly', timeOfDay: '03:00', weekday }, now),
      null,
      `invalid weekly weekday=${String(weekday)}`
    )
  }

  // Weekday is ignored for daily and every-2-days schedules.
  assert.notEqual(computeNextRunAt({ ...valid, weekday: 99 }, now), null)
  assert.notEqual(
    computeNextRunAt({ enabled: true, frequency: 'every-2-days', timeOfDay: '03:00', weekday: 'bad' }, now),
    null
  )
  // Weekly accepts every numeric weekday from 0 to 6.
  for (let day = 0; day <= 6; day += 1) {
    assert.notEqual(
      computeNextRunAt({ enabled: true, frequency: 'weekly', timeOfDay: '03:00', weekday: day }, now),
      null,
      `weekly weekday ${day}`
    )
  }
})

test('computeNextRunAt accepts Date, ISO, millisecond and invalid now inputs', () => {
  const schedule = { enabled: true, frequency: 'daily', timeOfDay: '03:00' }
  const now = atLocal(2026, 0, 7, 2, 0)
  const expected = atLocal(2026, 0, 7, 3, 0)

  expectLocalMoment(computeNextRunAt(schedule, now), expected, 'Date now')
  expectLocalMoment(computeNextRunAt(schedule, now.toISOString()), expected, 'ISO now')
  expectLocalMoment(computeNextRunAt(schedule, now.getTime()), expected, 'epoch ms now')
  expectLocalMoment(computeNextRunAt(schedule, `  ${now.toISOString()}  `), expected, 'padded ISO now')

  const before = Date.now()
  for (const bad of [
    null,
    'not-a-date',
    '',
    Number.NaN,
    Number.POSITIVE_INFINITY,
    {},
    new Date(Number.NaN)
  ]) {
    const iso = computeNextRunAt(schedule, bad)
    assert.equal(typeof iso, 'string', `invalid now fallback for ${String(bad)}`)
    const parsed = new Date(iso).getTime()
    assert.equal(Number.isFinite(parsed), true, `fallback parses for ${String(bad)}`)
    assert.ok(parsed > before - 60_000, `fallback is near the current clock for ${String(bad)}`)
    assert.ok(parsed <= Date.now() + 2 * 86_400_000, `fallback is within two days for ${String(bad)}`)
  }
})

test('formatNextRunLabel renders today, tomorrow and weekday labels in both locales', () => {
  const now = atLocal(2026, 0, 7, 2, 0) // Wednesday

  assert.equal(formatNextRunLabel('zh-CN', atLocal(2026, 0, 7, 3, 0).toISOString(), now), '今天 03:00')
  assert.equal(formatNextRunLabel('en', atLocal(2026, 0, 7, 3, 0).toISOString(), now), 'Today 03:00')
  assert.equal(formatNextRunLabel('zh-CN', atLocal(2026, 0, 8, 3, 0).toISOString(), now), '明日 03:00')
  assert.equal(formatNextRunLabel('en', atLocal(2026, 0, 8, 3, 0).toISOString(), now), 'Tomorrow 03:00')
  assert.equal(formatNextRunLabel('zh-CN', atLocal(2026, 0, 9, 9, 5).toISOString(), now), '周五 09:05')
  assert.equal(formatNextRunLabel('en', atLocal(2026, 0, 9, 9, 5).toISOString(), now), 'Fri 09:05')
  assert.equal(formatNextRunLabel('zh-CN', atLocal(2026, 0, 11, 0, 0).toISOString(), now), '周日 00:00')
  assert.equal(formatNextRunLabel('en', atLocal(2026, 0, 11, 0, 0).toISOString(), now), 'Sun 00:00')
  assert.equal(formatNextRunLabel('zh-CN', atLocal(2026, 0, 13, 23, 59).toISOString(), now), '周二 23:59')
  assert.equal(formatNextRunLabel('en', atLocal(2026, 0, 13, 23, 59).toISOString(), now), 'Tue 23:59')

  // Same-day labels still apply at midnight; tomorrow works across month boundaries.
  assert.equal(
    formatNextRunLabel('en', atLocal(2026, 0, 7, 0, 0).toISOString(), atLocal(2026, 0, 7, 23, 59)),
    'Today 00:00'
  )
  assert.equal(
    formatNextRunLabel('zh-CN', atLocal(2026, 1, 1, 0, 5).toISOString(), atLocal(2026, 0, 31, 22, 0)),
    '明日 00:05'
  )
  assert.equal(
    formatNextRunLabel('en', atLocal(2026, 1, 1, 0, 5).toISOString(), atLocal(2026, 0, 31, 22, 0)),
    'Tomorrow 00:05'
  )
})

test('formatNextRunLabel switches to month-day and year formats beyond a week', () => {
  const now = atLocal(2026, 0, 7, 2, 0)

  assert.equal(formatNextRunLabel('zh-CN', atLocal(2026, 0, 14, 9, 5).toISOString(), now), '01-14 09:05')
  assert.equal(formatNextRunLabel('en', atLocal(2026, 0, 14, 9, 5).toISOString(), now), '01-14 09:05')
  assert.equal(formatNextRunLabel('zh-CN', atLocal(2026, 0, 17, 5, 0).toISOString(), now), '01-17 05:00')
  assert.equal(formatNextRunLabel('en', atLocal(2026, 11, 31, 23, 59).toISOString(), now), '12-31 23:59')

  // Crossing into another year always includes the full year.
  const lateYear = atLocal(2026, 11, 20, 10, 5)
  assert.equal(formatNextRunLabel('zh-CN', atLocal(2027, 0, 2, 3, 4).toISOString(), lateYear), '2027-01-02 03:04')
  assert.equal(formatNextRunLabel('en', atLocal(2027, 0, 2, 3, 4).toISOString(), lateYear), '2027-01-02 03:04')
  assert.equal(
    formatNextRunLabel('en', atLocal(2027, 0, 1, 3, 0).toISOString(), atLocal(2026, 11, 25, 22, 0)),
    '2027-01-01 03:00'
  )

  // Dates in the past fall back to the absolute date format as well.
  assert.equal(formatNextRunLabel('en', atLocal(2026, 0, 1, 0, 0).toISOString(), now), '01-01 00:00')
  assert.equal(formatNextRunLabel('en', atLocal(2025, 11, 31, 12, 0).toISOString(), now), '2025-12-31 12:00')
})

test('formatNextRunLabel accepts Date, ISO and numeric now inputs and rejects invalid labels', () => {
  const next = atLocal(2026, 0, 8, 3, 0)
  const nextIso = next.toISOString()
  const now = atLocal(2026, 0, 7, 2, 0)

  for (const nowInput of [now, now.toISOString(), now.getTime()]) {
    assert.equal(formatNextRunLabel('zh-CN', nextIso, nowInput), '明日 03:00', `zh now=${String(nowInput)}`)
    assert.equal(formatNextRunLabel('en', nextIso, nowInput), 'Tomorrow 03:00', `en now=${String(nowInput)}`)
  }
  for (const isoInput of [next, nextIso, next.getTime()]) {
    assert.equal(formatNextRunLabel('en', isoInput, now), 'Tomorrow 03:00', `iso=${String(isoInput)}`)
  }
  for (const badIso of [null, undefined, '', '   ', 'not-a-date', Number.NaN, {}, [], new Date(Number.NaN)]) {
    assert.equal(formatNextRunLabel('en', badIso, now), '', `formatNextRunLabel rejects ${String(badIso)}`)
    assert.equal(formatNextRunLabel('zh-CN', badIso, now), '', `formatNextRunLabel zh rejects ${String(badIso)}`)
  }

  // An invalid `now` falls back to the real clock without throwing.
  const fallback = formatNextRunLabel('en', atLocal(2099, 5, 15, 8, 30).toISOString(), 'not-a-date')
  assert.equal(typeof fallback, 'string')
  assert.ok(fallback.includes('08:30'), 'fallback label keeps the next-run time')
})

// ---------------------------------------------------------------------------------------------
// Global schedule status
// ---------------------------------------------------------------------------------------------

test('describeGlobalScheduleStatus returns off copy unless the global schedule is enabled', () => {
  const now = atLocal(2026, 0, 7, 2, 0)
  const offZh = '全局定时未开启，仅手动整理'
  const offEn = 'Global schedule off — manual runs only'

  assert.equal(
    describeGlobalScheduleStatus(
      'zh-CN',
      { enabled: false, frequency: 'daily', timeOfDay: '03:00', enabledProjectCount: 2 },
      now
    ),
    offZh
  )
  assert.equal(
    describeGlobalScheduleStatus(
      'en',
      { enabled: false, frequency: 'weekly', weekday: 1, timeOfDay: '05:00', enabledProjectCount: 2 },
      now
    ),
    offEn
  )
  for (const input of [null, undefined, {}, 'x', 42, [], { enabled: 'true' }, { enabled: 1 }, { enabled: null }]) {
    assert.equal(describeGlobalScheduleStatus('zh-CN', input, now), offZh, `zh off for ${String(input)}`)
    assert.equal(describeGlobalScheduleStatus('en', input, now), offEn, `en off for ${String(input)}`)
  }
  // Even a valid nextRunAt never leaks into the disabled copy.
  assert.equal(
    describeGlobalScheduleStatus(
      'en',
      {
        enabled: false,
        nextRunAt: atLocal(2026, 0, 8, 3, 0).toISOString(),
        enabledProjectCount: 3
      },
      now
    ),
    offEn
  )
})

test('describeGlobalScheduleStatus renders enabled status with project counts and next run', () => {
  const now = atLocal(2026, 0, 7, 2, 0) // Wednesday

  assert.equal(
    describeGlobalScheduleStatus(
      'zh-CN',
      { enabled: true, frequency: 'daily', timeOfDay: '03:00', missedRunPolicy: 'catch-up', enabledProjectCount: 2 },
      now
    ),
    '全局定时已开 · 每天 03:00 · 2 个项目启用 · 下次预计 今天 03:00'
  )
  assert.equal(
    describeGlobalScheduleStatus(
      'en',
      { enabled: true, frequency: 'daily', timeOfDay: '03:00', enabledProjectCount: 0 },
      now
    ),
    'Global schedule on · Daily 03:00 · 0 projects enabled · Next run Today 03:00'
  )
  assert.equal(
    describeGlobalScheduleStatus(
      'en',
      { enabled: true, frequency: 'daily', timeOfDay: '03:00', enabledProjectCount: 1 },
      now
    ),
    'Global schedule on · Daily 03:00 · 1 project enabled · Next run Today 03:00'
  )
  assert.equal(
    describeGlobalScheduleStatus(
      'en',
      { enabled: true, frequency: 'daily', timeOfDay: '03:00', enabledProjectCount: 2 },
      now
    ),
    'Global schedule on · Daily 03:00 · 2 projects enabled · Next run Today 03:00'
  )
  assert.equal(
    describeGlobalScheduleStatus(
      'zh-CN',
      { enabled: true, frequency: 'daily', timeOfDay: '03:00', enabledProjectCount: 5 },
      now
    ),
    '全局定时已开 · 每天 03:00 · 5 个项目启用 · 下次预计 今天 03:00'
  )
  assert.equal(
    describeGlobalScheduleStatus(
      'en',
      {
        enabled: true,
        frequency: 'weekly',
        weekday: 1,
        timeOfDay: '05:00',
        missedRunPolicy: 'skip',
        enabledProjectCount: 1
      },
      now
    ),
    'Global schedule on · Mon 05:00 · 1 project enabled · Next run Mon 05:00'
  )
  assert.equal(
    describeGlobalScheduleStatus(
      'zh-CN',
      {
        enabled: true,
        frequency: 'weekly',
        weekday: 1,
        timeOfDay: '05:00',
        missedRunPolicy: 'skip',
        enabledProjectCount: 1
      },
      now
    ),
    '全局定时已开 · 每周一 05:00 · 1 个项目启用 · 下次预计 周一 05:00'
  )
  assert.equal(
    describeGlobalScheduleStatus(
      'zh-CN',
      { enabled: true, frequency: 'every-2-days', timeOfDay: '03:00', enabledProjectCount: 2 },
      now
    ),
    '全局定时已开 · 每两天 03:00 · 2 个项目启用 · 下次预计 明日 03:00'
  )
  assert.equal(
    describeGlobalScheduleStatus(
      'en',
      { enabled: true, frequency: 'every-2-days', timeOfDay: '03:00', enabledProjectCount: 1 },
      now
    ),
    'Global schedule on · Every 2 days 03:00 · 1 project enabled · Next run Tomorrow 03:00'
  )
})

test('describeGlobalScheduleStatus prefers an explicit nextRunAt and falls back safely', () => {
  const now = atLocal(2026, 0, 7, 2, 0)
  const explicit = atLocal(2026, 0, 8, 5, 0)

  assert.equal(
    describeGlobalScheduleStatus(
      'zh-CN',
      {
        enabled: true,
        frequency: 'daily',
        timeOfDay: '03:00',
        enabledProjectCount: 1,
        nextRunAt: explicit.toISOString()
      },
      now
    ),
    '全局定时已开 · 每天 03:00 · 1 个项目启用 · 下次预计 明日 05:00'
  )
  assert.equal(
    describeGlobalScheduleStatus(
      'en',
      {
        enabled: true,
        frequency: 'daily',
        timeOfDay: '03:00',
        enabledProjectCount: 1,
        nextRunAt: explicit.getTime()
      },
      now
    ),
    'Global schedule on · Daily 03:00 · 1 project enabled · Next run Tomorrow 05:00'
  )

  // Missing or invalid nextRunAt recomputes from the schedule.
  assert.equal(
    describeGlobalScheduleStatus(
      'zh-CN',
      { enabled: true, frequency: 'daily', timeOfDay: '03:00', enabledProjectCount: 1, nextRunAt: 'bad' },
      now
    ),
    '全局定时已开 · 每天 03:00 · 1 个项目启用 · 下次预计 今天 03:00'
  )
  assert.equal(
    describeGlobalScheduleStatus(
      'en',
      { enabled: true, frequency: 'daily', timeOfDay: '03:00', enabledProjectCount: 1, nextRunAt: null },
      now
    ),
    'Global schedule on · Daily 03:00 · 1 project enabled · Next run Today 03:00'
  )

  // When no next run can be computed the next-run segment is omitted.
  assert.equal(
    describeGlobalScheduleStatus(
      'zh-CN',
      { enabled: true, frequency: 'daily', timeOfDay: '24:00', enabledProjectCount: 1 },
      now
    ),
    '全局定时已开 · 每天 03:00 · 1 个项目启用'
  )
  assert.equal(
    describeGlobalScheduleStatus(
      'en',
      { enabled: true, frequency: 'daily', timeOfDay: '24:00', enabledProjectCount: 1 },
      now
    ),
    'Global schedule on · Daily 03:00 · 1 project enabled'
  )
  assert.equal(
    describeGlobalScheduleStatus(
      'en',
      { enabled: true, frequency: 'monthly', timeOfDay: '03:00', enabledProjectCount: 1 },
      now
    ),
    'Global schedule on · Daily 03:00 · 1 project enabled'
  )

  // Project counts sanitize strings, fractions, negatives and malformed values.
  assert.equal(
    describeGlobalScheduleStatus(
      'en',
      { enabled: true, frequency: 'daily', timeOfDay: '03:00', enabledProjectCount: '3' },
      now
    ),
    'Global schedule on · Daily 03:00 · 3 projects enabled · Next run Today 03:00'
  )
  assert.equal(
    describeGlobalScheduleStatus(
      'en',
      { enabled: true, frequency: 'daily', timeOfDay: '03:00', enabledProjectCount: 2.9 },
      now
    ),
    'Global schedule on · Daily 03:00 · 2 projects enabled · Next run Today 03:00'
  )
  assert.equal(
    describeGlobalScheduleStatus(
      'en',
      { enabled: true, frequency: 'daily', timeOfDay: '03:00', enabledProjectCount: -2 },
      now
    ),
    'Global schedule on · Daily 03:00 · 0 projects enabled · Next run Today 03:00'
  )
  assert.equal(
    describeGlobalScheduleStatus(
      'en',
      { enabled: true, frequency: 'daily', timeOfDay: '03:00', enabledProjectCount: 'abc' },
      now
    ),
    'Global schedule on · Daily 03:00 · 0 projects enabled · Next run Today 03:00'
  )
  assert.equal(
    describeGlobalScheduleStatus('en', { enabled: true, frequency: 'daily', timeOfDay: '03:00' }, now),
    'Global schedule on · Daily 03:00 · 0 projects enabled · Next run Today 03:00'
  )
})

test('describeScheduleWithNext appends the computed next run to enabled schedules', () => {
  const now = atLocal(2026, 0, 7, 2, 0) // Wednesday

  assert.equal(
    describeScheduleWithNext(
      'zh-CN',
      { enabled: true, frequency: 'daily', timeOfDay: '03:00', missedRunPolicy: 'catch-up' },
      now
    ),
    '已开启 · 每天 03:00 自动整理 · 休眠错过时补跑 · 下次预计 今天 03:00'
  )
  assert.equal(
    describeScheduleWithNext(
      'en',
      { enabled: true, frequency: 'daily', timeOfDay: '03:00', missedRunPolicy: 'skip' },
      now
    ),
    'On · Daily 03:00 · Skip missed runs · Next run Today 03:00'
  )
  assert.equal(
    describeScheduleWithNext(
      'zh-CN',
      { enabled: true, frequency: 'weekly', weekday: 1, timeOfDay: '05:00', missedRunPolicy: 'skip' },
      now
    ),
    '已开启 · 每周一 05:00 自动整理 · 跳过漏跑 · 下次预计 周一 05:00'
  )
  assert.equal(
    describeScheduleWithNext(
      'en',
      { enabled: true, frequency: 'weekly', weekday: 1, timeOfDay: '05:00', missedRunPolicy: 'catch-up' },
      now
    ),
    'On · Mon 05:00 · Catch up after sleep · Next run Mon 05:00'
  )
  assert.equal(
    describeScheduleWithNext(
      'en',
      { enabled: true, frequency: 'weekly', weekday: 3, timeOfDay: '04:00' },
      now
    ),
    'On · Wed 04:00 · Catch up after sleep · Next run Today 04:00'
  )
  assert.equal(
    describeScheduleWithNext(
      'zh-CN',
      { enabled: true, frequency: 'every-2-days', timeOfDay: '03:00', missedRunPolicy: 'catch-up' },
      now
    ),
    '已开启 · 每两天 03:00 自动整理 · 休眠错过时补跑 · 下次预计 明日 03:00'
  )
  assert.equal(
    describeScheduleWithNext(
      'en',
      { enabled: true, frequency: 'every-2-days', timeOfDay: '03:00' },
      now
    ),
    'On · Every 2 days 03:00 · Catch up after sleep · Next run Tomorrow 03:00'
  )
})

test('describeScheduleWithNext matches describeSchedule when disabled or when no next run exists', () => {
  const now = atLocal(2026, 0, 7, 2, 0)
  const disabledSchedules: unknown[] = [
    null,
    undefined,
    {},
    { enabled: false, frequency: 'daily', timeOfDay: '03:00' },
    { enabled: false, frequency: 'weekly', weekday: 1, timeOfDay: '05:00' },
    { enabled: 'true', frequency: 'daily', timeOfDay: '03:00' }
  ]
  for (const schedule of disabledSchedules) {
    assert.equal(
      describeScheduleWithNext('zh-CN', schedule, now),
      describeSchedule('zh-CN', schedule),
      `zh disabled matches describeSchedule for ${String(schedule)}`
    )
    assert.equal(
      describeScheduleWithNext('en', schedule, now),
      describeSchedule('en', schedule),
      `en disabled matches describeSchedule for ${String(schedule)}`
    )
  }
  assert.equal(describeScheduleWithNext('zh-CN', null, now), '未开启，仅手动整理')
  assert.equal(describeScheduleWithNext('en', { enabled: false }, now), 'Off — manual only')

  // Enabled but uncomputable next run (invalid time or frequency) keeps the base summary only.
  assert.equal(
    describeScheduleWithNext('zh-CN', { enabled: true, frequency: 'daily', timeOfDay: '24:00' }, now),
    '已开启 · 每天 03:00 自动整理 · 休眠错过时补跑'
  )
  assert.equal(
    describeScheduleWithNext('en', { enabled: true, frequency: 'daily', timeOfDay: '24:00' }, now),
    'On · Daily 03:00 · Catch up after sleep'
  )
  assert.equal(
    describeScheduleWithNext('en', { enabled: true, frequency: 'monthly', timeOfDay: '03:00' }, now),
    'On · Daily 03:00 · Catch up after sleep'
  )
})

// ---------------------------------------------------------------------------------------------
// Runs view labels and formatting
// ---------------------------------------------------------------------------------------------

test('runStatusLabel localizes the four run statuses and passes through unknown values', () => {
  const cases: Array<[string, string, string]> = [
    ['completed', '完成', 'Completed'],
    ['skipped', '0-tok 跳过', '0-tok skipped'],
    ['preview', '预览', 'Preview'],
    ['error', '失败', 'Failed']
  ]
  for (const [status, zh, en] of cases) {
    assert.equal(runStatusLabel('zh-CN', status), zh, `zh status ${status}`)
    assert.equal(runStatusLabel('en', status), en, `en status ${status}`)
  }
  for (const status of RUN_STATUSES) {
    assert.ok(runStatusLabel('en', status).length > 0, `EN status label for ${status}`)
    assert.ok(runStatusLabel('zh-CN', status).length > 0, `ZH status label for ${status}`)
  }
  assert.equal(runStatusLabel('en', 'cancelled'), 'cancelled')
  assert.equal(runStatusLabel('zh-CN', 'unknown'), 'unknown')
  assert.equal(runStatusLabel('en', null), '')
  assert.equal(runStatusLabel('zh-CN', undefined), '')
  assert.equal(runStatusLabel('en', 42), '')
})

test('runTriggerLabel, runRangeLabel and runTriggerFilterLabel localize run controls', () => {
  const triggers: Array<[string, string, string]> = [
    ['scheduled', '定时', 'Scheduled'],
    ['catch-up', '补跑', 'Catch-up'],
    ['manual', '手动', 'Manual'],
    ['preview', '预览', 'Preview']
  ]
  for (const [trigger, zh, en] of triggers) {
    assert.equal(runTriggerLabel('zh-CN', trigger), zh, `zh trigger ${trigger}`)
    assert.equal(runTriggerLabel('en', trigger), en, `en trigger ${trigger}`)
    assert.equal(runTriggerFilterLabel('zh-CN', trigger), zh, `zh filter trigger ${trigger}`)
    assert.equal(runTriggerFilterLabel('en', trigger), en, `en filter trigger ${trigger}`)
  }
  assert.equal(runTriggerLabel('en', 'custom'), 'custom')
  assert.equal(runTriggerLabel('en', 'all'), 'all')
  assert.equal(runTriggerLabel('en', null), '')
  assert.equal(runTriggerLabel('zh-CN', undefined), '')
  assert.equal(runTriggerLabel('en', 42), '')
  assert.equal(runTriggerFilterLabel('zh-CN', 'all'), '全部')
  assert.equal(runTriggerFilterLabel('en', 'all'), 'All')
  assert.equal(runTriggerFilterLabel('en', 'custom'), 'custom')
  assert.equal(runTriggerFilterLabel('en', null), '')

  const ranges: Array<[string, string, string]> = [
    ['today', '今日', 'Today'],
    ['7d', '近 7 天', 'Last 7 days'],
    ['all', '全部', 'All']
  ]
  for (const [range, zh, en] of ranges) {
    assert.equal(runRangeLabel('zh-CN', range), zh, `zh range ${range}`)
    assert.equal(runRangeLabel('en', range), en, `en range ${range}`)
  }
  assert.equal(runRangeLabel('en', 'week'), 'week')
  assert.equal(runRangeLabel('zh-CN', null), '')
  assert.equal(runRangeLabel('en', 7), '')
})

test('formatDurationMs keeps short durations in ms and shows seconds or minutes', () => {
  assert.equal(formatDurationMs(0), '0s')
  assert.equal(formatDurationMs(-100), '0s')
  assert.equal(formatDurationMs(Number.NaN), '0s')
  assert.equal(formatDurationMs(Number.POSITIVE_INFINITY), '0s')
  assert.equal(formatDurationMs('abc'), '0s')
  assert.equal(formatDurationMs(null), '0s')
  assert.equal(formatDurationMs(undefined), '0s')
  assert.equal(formatDurationMs({}), '0s')

  assert.equal(formatDurationMs(0.4), '1ms')
  assert.equal(formatDurationMs(1), '1ms')
  assert.equal(formatDurationMs(500), '500ms')
  assert.equal(formatDurationMs('500'), '500ms')
  assert.equal(formatDurationMs(999), '999ms')
  assert.equal(formatDurationMs(1000), '1.0s')
  assert.equal(formatDurationMs(1500), '1.5s')
  assert.equal(formatDurationMs('18400'), '18.4s')
  assert.equal(formatDurationMs(18400), '18.4s')
  assert.equal(formatDurationMs(59_999), '60.0s')
  assert.equal(formatDurationMs(60_000), '1m')
  assert.equal(formatDurationMs(65_000), '1m 05s')
  assert.equal(formatDurationMs(90_000), '1m 30s')
  assert.equal(formatDurationMs(3_599_000), '59m 59s')
  assert.equal(formatDurationMs(3_600_000), '60m')
})

test('runModelText renders HTTP models, CLI agents and unknown fallbacks', () => {
  assert.equal(runModelText('en', { mode: 'openai-http', model: 'qwen2.5-coder:14b' }), 'qwen2.5-coder:14b')
  assert.equal(runModelText('en', { mode: 'openai-http', model: '  qwen2.5  ' }), 'qwen2.5')
  assert.equal(runModelText('zh-CN', { mode: 'openai-http', model: 'qwen2.5' }), 'qwen2.5')
  assert.equal(runModelText('en', { mode: 'openai-http', model: 'qwen', agent: 'kimi' }), 'qwen')
  assert.equal(runModelText('en', { mode: 'unknown', model: 'm' }), 'm')

  assert.equal(runModelText('en', { mode: 'agent-cli', agent: 'kimi', model: 'k2' }), 'kimi/k2')
  assert.equal(runModelText('en', { mode: 'agent-cli', agent: ' kimi ', model: ' k2 ' }), 'kimi/k2')
  assert.equal(runModelText('zh-CN', { mode: 'agent-cli', agent: 'kimi', model: '' }), 'kimi/default')
  assert.equal(runModelText('en', { mode: 'agent-cli', agent: 'kimi', model: 42 }), 'kimi/default')
  assert.equal(runModelText('en', { mode: 'agent-cli', agent: '  ', model: ' k2 ' }), 'k2')
  assert.equal(runModelText('en', { mode: 'agent-cli', model: 'k2' }), 'k2')
  assert.equal(runModelText('zh-CN', { mode: 'agent-cli', agent: 'kimi' }), 'kimi/default')

  assert.equal(runModelText('en', { mode: 'openai-http', model: '   ' }), 'unknown model')
  assert.equal(runModelText('zh-CN', { mode: 'openai-http', model: '' }), '未知模型')
  assert.equal(runModelText('en', { mode: 'openai-http', model: 123 }), 'unknown model')
  assert.equal(runModelText('zh-CN', null), '未知模型')
  assert.equal(runModelText('en', 'bad'), 'unknown model')
})

test('runTokenText formats skipped runs, CLI unmeasured runs and HTTP token counts', () => {
  assert.equal(runTokenText('zh-CN', { status: 'skipped' }), '0 tok（无新增任务）')
  assert.equal(runTokenText('en', { status: 'skipped' }), '0 tok (no new work)')
  assert.equal(
    runTokenText('en', { status: 'skipped', tokens: { prompt: 1, completion: 2, total: 3 } }),
    '0 tok (no new work)'
  )
  assert.equal(
    runTokenText('zh-CN', { status: 'skipped', mode: 'agent-cli', tokens: null }),
    '0 tok（无新增任务）'
  )

  assert.equal(runTokenText('zh-CN', { mode: 'agent-cli', tokens: null }), 'CLI 无法统计')
  assert.equal(runTokenText('en', { mode: 'agent-cli', tokens: null }), 'CLI unmeasured')
  assert.equal(runTokenText('zh-CN', { mode: 'agent-cli' }), 'CLI 无法统计')
  assert.equal(runTokenText('en', { mode: 'agent-cli', tokens: undefined }), 'CLI unmeasured')
  assert.equal(runTokenText('en', { mode: 'agent-cli', tokens: { prompt: 12, completion: 3 } }), '↑12 ↓3')

  assert.equal(
    runTokenText('en', { mode: 'openai-http', tokens: { prompt: 120, completion: 80, total: 200 } }),
    '↑120 ↓80'
  )
  assert.equal(
    runTokenText('zh-CN', { mode: 'openai-http', tokens: { prompt: 0, completion: 0, total: 0 } }),
    '↑0 ↓0'
  )
  assert.equal(
    runTokenText('en', { mode: 'openai-http', tokens: { prompt: '12', completion: 3.9 } }),
    '↑12 ↓3'
  )
  assert.equal(
    runTokenText('en', { mode: 'openai-http', tokens: { prompt: -5, completion: 2.9 } }),
    '↑0 ↓2'
  )
  assert.equal(
    runTokenText('en', { mode: 'openai-http', tokens: { prompt: 'abc', completion: Number.NaN } }),
    '↑0 ↓0'
  )
  assert.equal(runTokenText('en', { mode: 'openai-http', tokens: null }), '—')
  assert.equal(runTokenText('en', { mode: 'openai-http' }), '—')
  assert.equal(runTokenText('en', { mode: 'openai-http', tokens: [] }), '—')
  assert.equal(runTokenText('en', { mode: 'openai-http', tokens: 'bad' }), '—')
  assert.equal(runTokenText('en', null), '—')
})

test('runTokenDetailText formats full prompt, completion and total token details', () => {
  assert.equal(
    runTokenDetailText('en', {
      mode: 'openai-http',
      tokens: { prompt: 120, completion: 80, total: 200 }
    }),
    'prompt 120 · completion 80 · total 200'
  )
  assert.equal(
    runTokenDetailText('zh-CN', {
      mode: 'openai-http',
      tokens: { prompt: 120, completion: 80, total: 200 }
    }),
    '输入 120 · 输出 80 · 合计 200'
  )
  assert.equal(
    runTokenDetailText('en', { mode: 'openai-http', tokens: { prompt: 12, completion: 3 } }),
    'prompt 12 · completion 3 · total 15'
  )
  assert.equal(
    runTokenDetailText('en', { status: 'skipped', tokens: { prompt: 1, completion: 2, total: 3 } }),
    '0 tok (no new work)'
  )
  assert.equal(runTokenDetailText('zh-CN', { status: 'skipped' }), '0 tok（无新增任务）')
  assert.equal(runTokenDetailText('en', { mode: 'agent-cli', tokens: null }), 'CLI unmeasured')
  assert.equal(runTokenDetailText('zh-CN', { mode: 'agent-cli', tokens: null }), 'CLI 无法统计')
  assert.equal(runTokenDetailText('en', { mode: 'openai-http', tokens: null }), '—')
  assert.equal(runTokenDetailText('en', null), '—')
})

test('runDetailRows exposes summary-level execution details without dropping fields', () => {
  const run = {
    mode: 'openai-http',
    model: 'qwen2.5',
    collected: 4,
    tokens: { prompt: 100, completion: 20, total: 120 },
    counts: { added: 1, updated: 2, deleted: 3, expired: 4, skipped: 5 },
    durationMs: 1500,
    commit: 'abcdef1234567890abcdef1234567890abcdef12'
  }
  const en = runDetailRows('en', run)
  assert.deepEqual(
    en.map((row: { key: string }) => row.key),
    ['model', 'mode', 'collected', 'tokens', 'counts', 'duration', 'commit']
  )
  const byKey = (rows: Array<{ key: string; label: string; value: string }>) =>
    Object.fromEntries(rows.map((row) => [row.key, row]))
  const enRows = byKey(en)
  assert.equal(enRows.model.label, 'Model')
  assert.equal(enRows.model.value, 'qwen2.5')
  assert.equal(enRows.mode.label, 'Mode')
  assert.equal(enRows.mode.value, 'OpenAI HTTP')
  assert.equal(enRows.collected.label, 'Collected')
  assert.equal(enRows.collected.value, '4')
  assert.equal(enRows.tokens.label, 'Tokens')
  assert.equal(enRows.tokens.value, 'prompt 100 · completion 20 · total 120')
  assert.equal(enRows.counts.value, 'Added 1 · Updated 2 · Deleted 3 · Expired 4 · Skipped 5')
  assert.equal(enRows.duration.value, '1.5s')
  assert.equal(enRows.commit.label, 'Commit')
  assert.equal(enRows.commit.value, run.commit)

  const zhRows = byKey(runDetailRows('zh-CN', { ...run, mode: 'agent-cli', agent: 'kimi', model: '' }))
  assert.equal(zhRows.model.label, '模型')
  assert.equal(zhRows.model.value, 'kimi/default')
  assert.equal(zhRows.mode.value, '本机 Agent CLI')
  assert.equal(zhRows.collected.label, '采集条数')
  assert.equal(zhRows.tokens.label, 'Token 消耗')
  assert.equal(zhRows.tokens.value, '输入 100 · 输出 20 · 合计 120')
  assert.equal(zhRows.counts.value, '新增 1 · 更新 2 · 删除 3 · 过期 4 · 跳过 5')
  assert.equal(zhRows.duration.label, '耗时')
  assert.equal(zhRows.commit.label, '提交')

  const empty = byKey(runDetailRows('en', null))
  assert.equal(empty.model.value, 'unknown model')
  assert.equal(empty.collected.value, '0')
  assert.equal(empty.tokens.value, '—')
  assert.equal(empty.commit.value, '—')
})

test('consolidateStatusLine renders a compact one-line status for completed, skipped, preview and failed runs', () => {
  const at = new Date(2026, 0, 2, 9, 12, 0).toISOString()
  assert.equal(
    consolidateStatusLine('zh-CN', {
      status: 'completed',
      ranAt: at,
      counts: { added: 3, updated: 4, deleted: 0, expired: 2, skipped: 1 }
    }),
    '上次整理 09:12 · 新增 3、更新 4、删除 0'
  )
  assert.equal(
    consolidateStatusLine('en', {
      status: 'completed',
      ranAt: at,
      counts: { added: 3, updated: 4, deleted: 0 }
    }),
    'Last run 09:12 · Added 3, updated 4, deleted 0'
  )
  assert.equal(
    consolidateStatusLine('zh-CN', {
      status: 'skipped',
      ranAt: at,
      counts: { added: 0, updated: 0, deleted: 0 }
    }),
    '上次整理 09:12 · 没有新的工作内容（0 Token）'
  )
  assert.equal(
    consolidateStatusLine('en', {
      status: 'preview',
      dryRun: true,
      ranAt: at,
      counts: { added: 1, updated: 2, deleted: 3 }
    }),
    'Last run 09:12 · Preview: added 1, updated 2, deleted 3'
  )
  assert.equal(
    consolidateStatusLine('zh-CN', {
      status: 'completed',
      ranAt: at,
      error: 'COMMIT_FAILED'
    }),
    '上次整理 09:12 · 失败'
  )
  // Watermark run records keep counts at the top level and mark skips with skippedReason.
  assert.equal(
    consolidateStatusLine('en', {
      at,
      added: 2,
      updated: 1,
      deleted: 4,
      skippedReason: 'no-new-items'
    }),
    'Last run 09:12 · No new work items (0 tokens)'
  )
  assert.equal(
    consolidateStatusLine('en', {
      at,
      added: 2,
      updated: 1,
      deleted: 4,
      dryRun: true
    }),
    'Last run 09:12 · Preview: added 2, updated 1, deleted 4'
  )
  assert.equal(consolidateStatusLine('en', null), '')
  assert.equal(consolidateStatusLine('en', 'bad'), '')
  assert.equal(
    consolidateStatusLine('en', { status: 'completed', ranAt: 'not-a-date' }),
    'Last run — · Added 0, updated 0, deleted 0'
  )
})

test('consolidateStatusLine and run detail copy stay bilingual', () => {
  assert.equal(
    EN['consolidate.lastRunSummary'],
    'Last run {time} · Added {added}, updated {updated}, deleted {deleted}'
  )
  assert.equal(
    ZH['consolidate.lastRunSummary'],
    '上次整理 {time} · 新增 {added}、更新 {updated}、删除 {deleted}'
  )
  assert.equal(EN['runs.expand'], 'Show details')
  assert.equal(ZH['runs.expand'], '展开明细')
  assert.equal(EN['runs.collapse'], 'Hide details')
  assert.equal(ZH['runs.collapse'], '收起明细')
  assert.equal(EN['runs.detail.summary'], 'Summary')
  assert.equal(ZH['runs.detail.summary'], '摘要')
  assert.equal(EN['runs.detail.commit'], 'Commit')
  assert.equal(ZH['runs.detail.commit'], '提交')
})

test('runCountsText renders added, updated and deleted counts from runs or raw counts', () => {
  assert.equal(
    runCountsText('en', { counts: { added: 2, updated: 1, deleted: 0, expired: 5, skipped: 9 } }),
    '+2 ~1 -0'
  )
  assert.equal(runCountsText('zh-CN', { added: 3, updated: 2, deleted: 1 }), '+3 ~2 -1')
  assert.equal(
    runCountsText('en', { counts: { added: '4', updated: 2.9, deleted: -1 } }),
    '+4 ~2 -0'
  )
  assert.equal(runCountsText('en', { added: '4', updated: 2.9, deleted: -1 }), '+4 ~2 -0')
  assert.equal(
    runCountsText('en', { added: Number.NaN, updated: Number.POSITIVE_INFINITY }),
    '+0 ~0 -0'
  )
  assert.equal(runCountsText('en', { counts: {} }), '+0 ~0 -0')
  assert.equal(runCountsText('en', { counts: 'bad', added: 2, updated: 1, deleted: 3 }), '+2 ~1 -3')
  assert.equal(runCountsText('en', { counts: [], added: 2, updated: 1, deleted: 3 }), '+2 ~1 -3')
  assert.equal(runCountsText('en', null), '+0 ~0 -0')
  assert.equal(runCountsText('zh-CN', undefined), '+0 ~0 -0')
  assert.equal(runCountsText('en', 'bad'), '+0 ~0 -0')

  const run = { counts: { added: 1, updated: 2, deleted: 3 } }
  const snapshot = JSON.parse(JSON.stringify(run))
  assert.equal(runCountsText('en', run), '+1 ~2 -3')
  assert.deepEqual(run, snapshot)
})

// ---------------------------------------------------------------------------------------------
// Run metrics
// ---------------------------------------------------------------------------------------------

test('formatRunMetrics returns the four ordered metric cards with localized copy', () => {
  const summary = {
    apiCalls: 12,
    skippedZeroToken: 4,
    failedRuns: 2,
    tokens: { prompt: 12345, completion: 678, total: 13023 },
    cliUnmeasuredCalls: 3,
    avgDurationMs: 18400
  }

  const en = formatRunMetrics('en', summary)
  assert.deepEqual(en.map((card: { key: string }) => card.key), ['apiCalls', 'skipped', 'tokens', 'duration'])
  assert.deepEqual(en, [
    {
      key: 'apiCalls',
      label: 'Model calls',
      value: '12 calls',
      hint: '3 CLI call(s) without token counts'
    },
    {
      key: 'skipped',
      label: 'Zero-token skips',
      value: '4 call(s)',
      hint: 'Model not called'
    },
    {
      key: 'tokens',
      label: 'Token usage',
      value: '13,023',
      hint: '↑12345 in ↓678 out'
    },
    {
      key: 'duration',
      label: 'Avg duration / failures',
      value: '18.4s · 2 failed',
      hint: ''
    }
  ])

  const zh = formatRunMetrics('zh-CN', summary)
  assert.deepEqual(zh.map((card: { key: string }) => card.key), ['apiCalls', 'skipped', 'tokens', 'duration'])
  assert.deepEqual(zh, [
    { key: 'apiCalls', label: '真实调用', value: '12 次', hint: '其中 3 次 CLI 无法统计 Token' },
    { key: 'skipped', label: '0-Token 跳过', value: '4 次', hint: '未触发模型' },
    { key: 'tokens', label: 'Token 消耗', value: '13,023', hint: '↑输入 12345 ↓输出 678' },
    { key: 'duration', label: '平均耗时 / 失败', value: '18.4s · 2 失败', hint: '' }
  ])
})

test('formatRunMetrics pluralizes calls and only shows the CLI hint when needed', () => {
  const base = {
    tokens: { prompt: 100, completion: 50, total: 1234567 },
    avgDurationMs: 65000
  }
  const cards = (locale: string, summary: Record<string, unknown>) => {
    const result = formatRunMetrics(locale, summary)
    return {
      apiCalls: result[0],
      skipped: result[1],
      tokens: result[2],
      duration: result[3]
    }
  }

  const one = cards('en', { ...base, apiCalls: 1, skippedZeroToken: 1, failedRuns: 1, cliUnmeasuredCalls: 0 })
  assert.equal(one.apiCalls.value, '1 call')
  assert.equal(one.apiCalls.hint, '')
  assert.equal(one.skipped.value, '1 call(s)')
  assert.equal(one.tokens.value, '1,234,567')
  assert.equal(one.tokens.hint, '↑100 in ↓50 out')
  assert.equal(one.duration.value, '1m 05s · 1 failed')

  const several = cards('en', { ...base, apiCalls: 2, skippedZeroToken: 5, failedRuns: 0, cliUnmeasuredCalls: 2 })
  assert.equal(several.apiCalls.value, '2 calls')
  assert.equal(several.apiCalls.hint, '2 CLI call(s) without token counts')
  assert.equal(several.skipped.value, '5 call(s)')
  assert.equal(several.duration.value, '1m 05s · 0 failed')

  const zhOne = cards('zh-CN', { ...base, apiCalls: 1, skippedZeroToken: 1, failedRuns: 1, cliUnmeasuredCalls: 1 })
  assert.equal(zhOne.apiCalls.value, '1 次')
  assert.equal(zhOne.apiCalls.hint, '其中 1 次 CLI 无法统计 Token')
  assert.equal(zhOne.skipped.value, '1 次')
  assert.equal(zhOne.tokens.value, '1,234,567')
  assert.equal(zhOne.tokens.hint, '↑输入 100 ↓输出 50')
  assert.equal(zhOne.duration.value, '1m 05s · 1 失败')

  // Zero CLI unmeasured calls keep the hint empty in both locales.
  assert.equal(formatRunMetrics('en', { cliUnmeasuredCalls: 0 })[0].hint, '')
  assert.equal(formatRunMetrics('zh-CN', { cliUnmeasuredCalls: -3 })[0].hint, '')
  assert.equal(formatRunMetrics('en', { cliUnmeasuredCalls: 0.9 })[0].hint, '')
})

test('formatRunMetrics is safe with empty or malformed summaries', () => {
  const expectedEn = [
    { key: 'apiCalls', label: 'Model calls', value: '0 calls', hint: '' },
    { key: 'skipped', label: 'Zero-token skips', value: '0 call(s)', hint: 'Model not called' },
    { key: 'tokens', label: 'Token usage', value: '0', hint: '↑0 in ↓0 out' },
    { key: 'duration', label: 'Avg duration / failures', value: '0s · 0 failed', hint: '' }
  ]
  const expectedZh = [
    { key: 'apiCalls', label: '真实调用', value: '0 次', hint: '' },
    { key: 'skipped', label: '0-Token 跳过', value: '0 次', hint: '未触发模型' },
    { key: 'tokens', label: 'Token 消耗', value: '0', hint: '↑输入 0 ↓输出 0' },
    { key: 'duration', label: '平均耗时 / 失败', value: '0s · 0 失败', hint: '' }
  ]
  for (const bad of [
    null,
    undefined,
    'bad',
    42,
    [],
    {},
    { tokens: 'bad' },
    { tokens: [] },
    { tokens: { prompt: null } }
  ]) {
    assert.deepEqual(formatRunMetrics('en', bad), expectedEn, `en metrics for ${String(bad)}`)
    assert.deepEqual(formatRunMetrics('zh-CN', bad), expectedZh, `zh metrics for ${String(bad)}`)
  }

  const weird = formatRunMetrics('en', {
    apiCalls: 1.9,
    skippedZeroToken: '3',
    failedRuns: 2.9,
    cliUnmeasuredCalls: '0',
    tokens: { prompt: Number.NaN, completion: '12', total: -5 },
    avgDurationMs: 65000
  })
  assert.deepEqual(weird, [
    { key: 'apiCalls', label: 'Model calls', value: '1 call', hint: '' },
    { key: 'skipped', label: 'Zero-token skips', value: '3 call(s)', hint: 'Model not called' },
    { key: 'tokens', label: 'Token usage', value: '0', hint: '↑0 in ↓12 out' },
    { key: 'duration', label: 'Avg duration / failures', value: '1m 05s · 2 failed', hint: '' }
  ])
})

// ---------------------------------------------------------------------------------------------
// Project usage, runs query and display filters
// ---------------------------------------------------------------------------------------------

test('buildProjectUsageRows computes token shares and localized row text', () => {
  const byProject = [
    { projectId: 'a', projectName: 'Alpha', runs: 5, apiCalls: 4, skipped: 1, totalTokens: 1000 },
    { projectId: 'b', projectName: 'Beta', runs: 2, apiCalls: 2, skipped: 0, totalTokens: 400 },
    { projectId: 'c', projectName: 'Gamma', runs: 1, apiCalls: 0, skipped: 1, totalTokens: 0 }
  ]
  const snapshot = JSON.parse(JSON.stringify(byProject))

  const zh = buildProjectUsageRows('zh-CN', byProject)
  assert.deepEqual(zh, [
    {
      projectId: 'a',
      projectName: 'Alpha',
      runs: 5,
      apiCalls: 4,
      skipped: 1,
      totalTokens: 1000,
      tokensText: '1,000',
      metaText: '4 次调用 · 1 次跳过',
      percent: 100
    },
    {
      projectId: 'b',
      projectName: 'Beta',
      runs: 2,
      apiCalls: 2,
      skipped: 0,
      totalTokens: 400,
      tokensText: '400',
      metaText: '2 次调用 · 0 次跳过',
      percent: 40
    },
    {
      projectId: 'c',
      projectName: 'Gamma',
      runs: 1,
      apiCalls: 0,
      skipped: 1,
      totalTokens: 0,
      tokensText: '0',
      metaText: '0 次调用 · 1 次跳过',
      percent: 0
    }
  ])
  assert.deepEqual(byProject, snapshot, 'input is not mutated')
  assert.notEqual(zh[0], byProject[0], 'rows are fresh objects')

  const en = buildProjectUsageRows('en', byProject)
  assert.deepEqual(
    en.map((row: { metaText: string; tokensText: string; percent: number }) => [
      row.metaText,
      row.tokensText,
      row.percent
    ]),
    [
      ['4 calls · 1 skipped', '1,000', 100],
      ['2 calls · 0 skipped', '400', 40],
      ['0 calls · 1 skipped', '0', 0]
    ]
  )

  // Singular API-call copy for a single-call project.
  const single = buildProjectUsageRows('en', [
    { projectId: 'solo', projectName: 'Solo', runs: 1, apiCalls: 1, skipped: 0, totalTokens: 500 }
  ])
  assert.deepEqual(single, [
    {
      projectId: 'solo',
      projectName: 'Solo',
      runs: 1,
      apiCalls: 1,
      skipped: 0,
      totalTokens: 500,
      tokensText: '500',
      metaText: '1 call · 0 skipped',
      percent: 100
    }
  ])
})

test('buildProjectUsageRows clamps positive shares to 1 percent and zero maximum to 0', () => {
  const rows = buildProjectUsageRows('en', [
    { projectId: 'a', projectName: 'A', apiCalls: 1, totalTokens: 10_000 },
    { projectId: 'b', projectName: 'B', apiCalls: 1, totalTokens: 1 },
    { projectId: 'c', projectName: 'C', apiCalls: 1, totalTokens: 0 }
  ])
  assert.deepEqual(rows.map((row: { percent: number }) => row.percent), [100, 1, 0])
  assert.equal(rows[0].tokensText, '10,000')
  assert.equal(rows[1].tokensText, '1')

  const zero = buildProjectUsageRows('en', [
    { projectId: 'a', projectName: 'A', totalTokens: 0 },
    { projectId: 'b', projectName: 'B', totalTokens: 0 }
  ])
  assert.deepEqual(zero.map((row: { percent: number }) => row.percent), [0, 0])
  assert.deepEqual(zero.map((row: { tokensText: string }) => row.tokensText), ['0', '0'])

  const tied = buildProjectUsageRows('en', [
    { projectId: 'a', projectName: 'A', totalTokens: 50 },
    { projectId: 'b', projectName: 'B', totalTokens: 50 }
  ])
  assert.deepEqual(tied.map((row: { percent: number }) => row.percent), [100, 100])

  const rounded = buildProjectUsageRows('en', [
    { projectId: 'a', projectName: 'A', totalTokens: 8_000_000 },
    { projectId: 'b', projectName: 'B', totalTokens: 3_000_000 },
    { projectId: 'c', projectName: 'C', totalTokens: 1_000_000 }
  ])
  assert.deepEqual(rounded.map((row: { percent: number }) => row.percent), [100, 38, 13])
})

test('buildProjectUsageRows handles empty, malformed and non-mutating inputs', () => {
  assert.deepEqual(buildProjectUsageRows('en', []), [])
  assert.deepEqual(buildProjectUsageRows('en', null), [])
  assert.deepEqual(buildProjectUsageRows('en', undefined), [])
  assert.deepEqual(buildProjectUsageRows('en', 'rows'), [])
  assert.deepEqual(buildProjectUsageRows('en', { 0: { projectId: 'x' } }), [])
  assert.deepEqual(buildProjectUsageRows('en', [null, undefined, 'bad', 42, []]), [])

  const messy = [
    {
      projectId: 7,
      projectName: null,
      runs: '2',
      apiCalls: 1.9,
      skipped: -3,
      totalTokens: '1234',
      extra: 'dropped'
    },
    { projectId: 'ok', projectName: '  Spaced  ', runs: 0, apiCalls: 'abc', skipped: 1.9, totalTokens: 0 }
  ]
  const snapshot = JSON.parse(JSON.stringify(messy))
  const rows = buildProjectUsageRows('en', messy)
  assert.deepEqual(rows, [
    {
      projectId: '',
      projectName: '',
      runs: 2,
      apiCalls: 1,
      skipped: 0,
      totalTokens: 1234,
      tokensText: '1,234',
      metaText: '1 call · 0 skipped',
      percent: 100
    },
    {
      projectId: 'ok',
      projectName: '  Spaced  ',
      runs: 0,
      apiCalls: 0,
      skipped: 1,
      totalTokens: 0,
      tokensText: '0',
      metaText: '0 calls · 1 skipped',
      percent: 0
    }
  ])
  assert.deepEqual(messy, snapshot)
  rows[0].projectName = 'Mutated'
  assert.deepEqual(messy, snapshot)
})

test('buildRunsQuery normalizes range, project and trigger filters', () => {
  assert.deepEqual(buildRunsQuery(), { range: 'all' })
  assert.deepEqual(buildRunsQuery(null), { range: 'all' })
  assert.deepEqual(buildRunsQuery('7d'), { range: 'all' })
  assert.deepEqual(buildRunsQuery([]), { range: 'all' })
  assert.deepEqual(buildRunsQuery({}), { range: 'all' })
  for (const range of ['today', '7d', 'all']) {
    assert.deepEqual(buildRunsQuery({ range }), { range })
  }
  for (const bad of ['week', '', null, undefined, 7]) {
    assert.deepEqual(buildRunsQuery({ range: bad }), { range: 'all' }, `range fallback ${String(bad)}`)
  }

  assert.deepEqual(buildRunsQuery({ projectId: ' proj-a ' }), { range: 'all', projectId: 'proj-a' })
  assert.deepEqual(buildRunsQuery({ projectId: 'p1', range: '7d' }), { range: '7d', projectId: 'p1' })
  for (const bad of ['', '   ', null, undefined, 7, {}]) {
    assert.deepEqual(
      buildRunsQuery({ projectId: bad }),
      { range: 'all' },
      `projectId omitted for ${String(bad)}`
    )
  }

  for (const trigger of ['scheduled', 'catch-up', 'manual', 'preview']) {
    assert.deepEqual(buildRunsQuery({ trigger }), { range: 'all', trigger })
  }
  for (const bad of ['all', 'bogus', '', null, undefined, 1]) {
    assert.deepEqual(buildRunsQuery({ trigger: bad }), { range: 'all' }, `trigger omitted for ${String(bad)}`)
  }
  assert.deepEqual(buildRunsQuery({ range: '7d', projectId: 'p1', trigger: 'manual' }), {
    range: '7d',
    projectId: 'p1',
    trigger: 'manual'
  })

  const query = { range: 'today', projectId: ' p1 ', trigger: 'scheduled' }
  const snapshot = JSON.parse(JSON.stringify(query))
  assert.deepEqual(buildRunsQuery(query), { range: 'today', projectId: 'p1', trigger: 'scheduled' })
  assert.deepEqual(query, snapshot)
  assert.equal(
    Object.prototype.hasOwnProperty.call(buildRunsQuery({ projectId: '   ' }), 'projectId'),
    false
  )
  assert.equal(Object.prototype.hasOwnProperty.call(buildRunsQuery({ trigger: 'all' }), 'trigger'), false)
})

test('filterRunsForDisplay filters by project and trigger without mutating input', () => {
  const runs = [
    { id: '1', projectId: 'p1', trigger: 'scheduled' },
    { id: '2', projectId: 'p1', trigger: 'manual' },
    { id: '3', projectId: 'p2', trigger: 'scheduled' },
    { id: '4', projectId: 'p2', trigger: 'catch-up' },
    null,
    'bad',
    42
  ]
  const snapshot = JSON.parse(JSON.stringify(runs))
  const ids = (filters: unknown) =>
    filterRunsForDisplay(runs, filters).map((run: { id: string }) => run.id)

  assert.deepEqual(ids(undefined), ['1', '2', '3', '4'])
  assert.deepEqual(ids({}), ['1', '2', '3', '4'])
  assert.deepEqual(ids({ trigger: 'all' }), ['1', '2', '3', '4'])
  assert.deepEqual(ids({ trigger: 'bogus' }), ['1', '2', '3', '4'])
  assert.deepEqual(ids({ projectId: 'p1' }), ['1', '2'])
  assert.deepEqual(ids({ projectId: ' p1 ' }), ['1', '2'])
  assert.deepEqual(ids({ projectId: 'p9' }), [])
  assert.deepEqual(ids({ projectId: '   ' }), ['1', '2', '3', '4'])
  assert.deepEqual(ids({ trigger: 'scheduled' }), ['1', '3'])
  assert.deepEqual(ids({ trigger: 'manual' }), ['2'])
  assert.deepEqual(ids({ trigger: 'catch-up' }), ['4'])
  assert.deepEqual(ids({ projectId: 'p1', trigger: 'manual' }), ['2'])
  assert.deepEqual(ids({ projectId: 'p2', trigger: 'scheduled' }), ['3'])

  const filtered = filterRunsForDisplay(runs, { projectId: 'p1' })
  assert.equal(filtered[0], runs[0], 'filtered entries keep their original references')
  assert.notEqual(filtered, runs, 'returns a new array')
  assert.deepEqual(runs, snapshot)

  assert.deepEqual(filterRunsForDisplay(null, { projectId: 'p1' }), [])
  assert.deepEqual(filterRunsForDisplay('runs', {}), [])
  assert.deepEqual(filterRunsForDisplay({ 0: { id: 'x' } }, {}), [])
  assert.deepEqual(filterRunsForDisplay([undefined, null, 'x', 42], {}), [])
})

test('runs filters and usage rows compose into a consistent display pipeline', () => {
  const projectA = { projectId: 'p1', projectName: 'Alpha', runs: 2, apiCalls: 1, skipped: 1, totalTokens: 300 }
  const projectB = { projectId: 'p2', projectName: 'Beta', runs: 1, apiCalls: 1, skipped: 0, totalTokens: 900 }
  const rows = buildProjectUsageRows('en', [projectA, projectB])
  assert.deepEqual(rows.map((row: { percent: number }) => row.percent), [33, 100])

  const runs = [
    { id: 'r1', projectId: 'p1', trigger: 'scheduled' },
    { id: 'r2', projectId: 'p1', trigger: 'manual' },
    { id: 'r3', projectId: 'p2', trigger: 'scheduled' }
  ]
  const query = buildRunsQuery({ range: '7d', projectId: 'p1', trigger: 'scheduled' })
  assert.deepEqual(query, { range: '7d', projectId: 'p1', trigger: 'scheduled' })
  assert.deepEqual(filterRunsForDisplay(runs, query).map((run: { id: string }) => run.id), ['r1'])
  assert.deepEqual(
    filterRunsForDisplay(runs, buildRunsQuery({ trigger: 'all' })).map((run: { id: string }) => run.id),
    ['r1', 'r2', 'r3']
  )
})

// ---------------------------------------------------------------------------------------------
// Project-level override view model
// ---------------------------------------------------------------------------------------------

test('formatModelValue renders HTTP, CLI and not-set values', () => {
  assert.equal(formatModelValue('en', { mode: 'openai-http', model: 'qwen2.5' }), 'qwen2.5')
  assert.equal(formatModelValue('en', { mode: 'openai-http', model: ' qwen2.5 ' }), 'qwen2.5')
  assert.equal(formatModelValue('zh-CN', { mode: 'openai-http', model: 'qwen2.5' }), 'qwen2.5')
  assert.equal(formatModelValue('en', { mode: 'openai-http', model: 'qwen', agent: 'kimi' }), 'qwen')
  assert.equal(formatModelValue('en', { mode: 'openai-http', model: '' }), 'Not set')
  assert.equal(formatModelValue('zh-CN', { mode: 'openai-http', model: '' }), '未设置')
  assert.equal(formatModelValue('en', { mode: 'openai-http', model: '   ' }), 'Not set')
  assert.equal(formatModelValue('zh-CN', null), '未设置')
  assert.equal(formatModelValue('en', undefined), 'Not set')
  assert.equal(formatModelValue('en', {}), 'Not set')

  assert.equal(formatModelValue('en', { mode: 'agent-cli', agent: 'kimi', model: 'k2' }), 'kimi/k2')
  assert.equal(formatModelValue('zh-CN', { mode: 'agent-cli', agent: ' kimi ', model: ' k2 ' }), 'kimi/k2')
  assert.equal(formatModelValue('en', { mode: 'agent-cli', agent: 'kimi', model: '' }), 'kimi/default')
  assert.equal(formatModelValue('en', { mode: 'agent-cli', agent: 'kimi', model: '   ' }), 'kimi/default')
  assert.equal(formatModelValue('en', { mode: 'agent-cli', agent: '', model: 'k2' }), 'k2')
  assert.equal(formatModelValue('zh-CN', { mode: 'agent-cli', agent: '  ' }), '未设置')
  assert.equal(formatModelValue('en', { mode: 'agent-cli', agent: 'kimi', model: 42 }), 'kimi/default')
  assert.equal(formatModelValue('en', { mode: 'other', agent: 'kimi', model: '' }), 'Not set')
  assert.equal(formatModelValue('en', { mode: 'other', agent: 'kimi', model: 'm' }), 'm')
})

test('projectModelCurrentText switches between inherited and project override copy', () => {
  assert.equal(
    projectModelCurrentText('zh-CN', { inherited: true, mode: 'openai-http', model: 'qwen2.5' }),
    '当前：继承全局（qwen2.5）'
  )
  assert.equal(
    projectModelCurrentText('en', { inherited: true, mode: 'openai-http', model: 'qwen2.5' }),
    'Current: Inheriting global (qwen2.5)'
  )
  assert.equal(
    projectModelCurrentText('zh-CN', { inherited: false, mode: 'openai-http', model: 'qwen2.5' }),
    '当前：本项目自定义（qwen2.5）'
  )
  assert.equal(
    projectModelCurrentText('en', { inherited: false, mode: 'openai-http', model: 'qwen2.5' }),
    'Current: Project override (qwen2.5)'
  )
  assert.equal(
    projectModelCurrentText('en', { mode: 'openai-http', model: 'qwen2.5' }),
    'Current: Project override (qwen2.5)'
  )
  assert.equal(
    projectModelCurrentText('zh-CN', { inherited: true, mode: 'agent-cli', agent: 'kimi', model: 'k2' }),
    '当前：继承全局（kimi/k2）'
  )
  assert.equal(
    projectModelCurrentText('en', { inherited: true, mode: 'agent-cli', agent: 'kimi' }),
    'Current: Inheriting global (kimi/default)'
  )
  assert.equal(
    projectModelCurrentText('zh-CN', { inherited: true, mode: 'openai-http', model: '' }),
    '当前：继承全局（未设置）'
  )
  assert.equal(projectModelCurrentText('en', { inherited: true }), 'Current: Inheriting global (Not set)')
  assert.equal(projectModelCurrentText('en', null), 'Current: Project override (Not set)')
})

test('projectSourcesText lists project chats and linked Bots in both languages', () => {
  assert.equal(projectSourcesText('zh-CN', []), '采集源：Orca 任务 + 项目对话')
  assert.equal(projectSourcesText('zh-CN', undefined), '采集源：Orca 任务 + 项目对话')
  assert.equal(projectSourcesText('en', []), 'Collection sources: Orca tasks + project chats')
  assert.equal(
    projectSourcesText('zh-CN', [{ name: 'demo-bot', folderPath: '/tmp/a' }]),
    '采集源：Orca 任务 + 项目对话 + 关联 Bot（demo-bot）拍板'
  )
  assert.equal(
    projectSourcesText('en', [{ name: 'demo-bot', folderPath: '/tmp/a' }]),
    'Collection sources: Orca tasks + project chats + linked Bot decisions (demo-bot)'
  )
  assert.equal(
    projectSourcesText('zh-CN', [
      { name: 'demo-bot', folderPath: '/tmp/a' },
      { name: 'demo-bot', folderPath: '/tmp/b' },
      { name: ' demo-ops ', folderPath: '/tmp/c' },
      { name: '   ', folderPath: '/tmp/empty' },
      { folderPath: '/tmp/missing-name' },
      null
    ]),
    '采集源：Orca 任务 + 项目对话 + 关联 Bot（demo-bot、demo-ops）拍板'
  )
  assert.equal(
    projectSourcesText('en', [
      { name: 'demo-bot' },
      { name: 'demo-bot' },
      { name: 'demo-ops' }
    ]),
    'Collection sources: Orca tasks + project chats + linked Bot decisions (demo-bot, demo-ops)'
  )
})

test('realtime schedule helpers normalize, merge overrides and describe both languages', () => {
  assert.deepEqual(normalizeRealtimeSchedule(undefined), {
    enabled: false,
    minItems: 3,
    idleMinutes: 20,
    cooldownMinutes: 30
  })
  assert.deepEqual(
    normalizeRealtimeSchedule({
      enabled: true,
      minItems: 0,
      idleMinutes: 999,
      cooldownMinutes: 1
    }),
    { enabled: true, minItems: 1, idleMinutes: 180, cooldownMinutes: 5 }
  )
  assert.deepEqual(
    normalizeRealtimeSchedule({ minItems: '12', idleMinutes: 'abc', cooldownMinutes: '45' }),
    { enabled: false, minItems: 12, idleMinutes: 20, cooldownMinutes: 45 }
  )

  const global = { realtime: { enabled: true, minItems: 4, idleMinutes: 25, cooldownMinutes: 40 } }
  assert.deepEqual(effectiveRealtimeSchedule(global, null), global.realtime)
  assert.deepEqual(effectiveRealtimeSchedule(global, { realtime: { minItems: 7 } }), {
    enabled: true,
    minItems: 7,
    idleMinutes: 25,
    cooldownMinutes: 40
  })
  assert.deepEqual(effectiveRealtimeSchedule(global, { realtime: { enabled: false } }), {
    enabled: false,
    minItems: 4,
    idleMinutes: 25,
    cooldownMinutes: 40
  })

  assert.equal(
    describeRealtimeSchedule('zh-CN', { enabled: true, minItems: 3, idleMinutes: 20, cooldownMinutes: 30 }),
    '准实时已开：满 3 条或空闲 20 分钟触发（冷却 30 分钟）'
  )
  assert.equal(
    describeRealtimeSchedule('en', { enabled: true, minItems: 3, idleMinutes: 20, cooldownMinutes: 30 }),
    'Realtime on: triggers at 3 new items or after 20 min idle (cooldown 30 min)'
  )
  assert.equal(describeRealtimeSchedule('zh-CN', { enabled: false }), '准实时未开启')
  assert.equal(describeRealtimeSchedule('en', null), 'Realtime off')

  const draft = createScheduleOverrideDraft(global, { realtime: { enabled: false, minItems: 7 } })
  assert.equal(draft.realtimeEnabled, false)
  assert.equal(draft.realtimeMinItems, '7')
  assert.equal(draft.realtimeIdleMinutes, '25')
  assert.equal(draft.realtimeCooldownMinutes, '40')
  assert.deepEqual(buildScheduleOverridePatch(draft, true).realtime, {
    enabled: false,
    minItems: 7,
    idleMinutes: 25,
    cooldownMinutes: 40
  })

  const payload = buildSettingsPayload({
    realtimeEnabled: true,
    realtimeMinItems: '99',
    realtimeIdleMinutes: '1',
    realtimeCooldownMinutes: '999'
  })
  assert.deepEqual(payload.schedule.realtime, {
    enabled: true,
    minItems: 20,
    idleMinutes: 5,
    cooldownMinutes: 360
  })
  assert.equal(scheduleOverrideHasValues({ realtime: { enabled: true } }), true)
})

test('debounce trigger labels, filters and bilingual copy are supported', () => {
  assert.equal(runTriggerLabel('zh-CN', 'debounce'), '准实时')
  assert.equal(runTriggerLabel('en', 'debounce'), 'Realtime')
  assert.equal(runTriggerFilterLabel('zh-CN', 'debounce'), '准实时')
  assert.equal(runTriggerFilterLabel('en', 'debounce'), 'Realtime')
  assert.deepEqual(buildRunsQuery({ range: '7d', trigger: 'debounce' }), {
    range: '7d',
    trigger: 'debounce'
  })
  assert.equal(
    filterRunsForDisplay(
      [
        { id: 'a', trigger: 'debounce' },
        { id: 'b', trigger: 'manual' }
      ],
      { trigger: 'debounce' }
    ).length,
    1
  )
  assert.equal(EN['runs.trigger.debounce'], 'Realtime')
  assert.equal(ZH['runs.trigger.debounce'], '准实时')
  assert.equal(EN['settings.realtimeHeading'], 'Realtime debounce')
  assert.equal(ZH['settings.realtimeHeading'], '准实时防抖整理')
  assert.equal(
    ZH['schedule.realtimeOn'],
    '准实时已开：满 {minItems} 条或空闲 {idleMinutes} 分钟触发（冷却 {cooldownMinutes} 分钟）'
  )
  assert.equal(
    EN['schedule.realtimeOn'],
    'Realtime on: triggers at {minItems} new items or after {idleMinutes} min idle (cooldown {cooldownMinutes} min)'
  )
})

test('projectScheduleCurrentText summarizes inherited and overridden schedules', () => {
  const daily = { frequency: 'daily', timeOfDay: '03:00', missedRunPolicy: 'catch-up' }
  const weekly = { frequency: 'weekly', weekday: 2, timeOfDay: '05:00', missedRunPolicy: 'skip' }

  assert.equal(
    projectScheduleCurrentText('zh-CN', { inherited: true, schedule: daily }),
    '当前：继承全局（每天 03:00 · 休眠错过时补跑）'
  )
  assert.equal(
    projectScheduleCurrentText('en', { inherited: true, schedule: daily }),
    'Current: Inheriting global (Daily 03:00 · Catch up after sleep)'
  )
  assert.equal(
    projectScheduleCurrentText('zh-CN', { inherited: false, schedule: weekly }),
    '当前：本项目自定义（每周二 05:00 · 跳过漏跑）'
  )
  assert.equal(
    projectScheduleCurrentText('en', { inherited: false, schedule: weekly }),
    'Current: Project override (Tue 05:00 · Skip missed runs)'
  )
  assert.equal(
    projectScheduleCurrentText('en', { schedule: weekly }),
    'Current: Project override (Tue 05:00 · Skip missed runs)'
  )
  assert.equal(
    projectScheduleCurrentText('zh-CN', { inherited: true }),
    '当前：继承全局（每天 03:00 · 休眠错过时补跑）'
  )
  assert.equal(
    projectScheduleCurrentText('en', null),
    'Current: Project override (Daily 03:00 · Catch up after sleep)'
  )
})

test('projectRulesCurrentText treats a missing override as inherited', () => {
  const cases: Array<[Record<string, unknown> | null, string, string]> = [
    [null, '当前：继承全局默认规则', 'Current: Inheriting global default rules'],
    [{}, '当前：继承全局默认规则', 'Current: Inheriting global default rules'],
    [{ inherited: true }, '当前：继承全局默认规则', 'Current: Inheriting global default rules'],
    [{ inherited: false, hasOverride: false }, '当前：继承全局默认规则', 'Current: Inheriting global default rules'],
    [{ hasOverride: false }, '当前：继承全局默认规则', 'Current: Inheriting global default rules'],
    [{ inherited: true, hasOverride: true }, '当前：继承全局默认规则', 'Current: Inheriting global default rules'],
    [{ hasOverride: true }, '当前：本项目自定义规则', 'Current: Project rules override'],
    [{ inherited: false, hasOverride: true }, '当前：本项目自定义规则', 'Current: Project rules override']
  ]
  for (const [info, zh, en] of cases) {
    assert.equal(projectRulesCurrentText('zh-CN', info), zh, `zh rules for ${JSON.stringify(info)}`)
    assert.equal(projectRulesCurrentText('en', info), en, `en rules for ${JSON.stringify(info)}`)
  }
})

test('scheduleOverrideHasValues detects any meaningful schedule override field', () => {
  const emptyValues: unknown[] = [
    null,
    undefined,
    {},
    [],
    'daily',
    { frequency: '' },
    { frequency: '   ' },
    { timeOfDay: '' },
    { timeOfDay: '  ' },
    { weekday: null },
    { weekday: undefined },
    { weekday: '' },
    { missedRunPolicy: '' },
    { enabled: null },
    { enabled: undefined },
    { foo: 'bar' },
    { frequency: undefined, timeOfDay: null, weekday: '  ', missedRunPolicy: '', enabled: null }
  ]
  for (const override of emptyValues) {
    assert.equal(scheduleOverrideHasValues(override), false, `empty override ${String(override)}`)
  }
  const presentValues: unknown[] = [
    { frequency: 'daily' },
    { timeOfDay: '03:00' },
    { weekday: 0 },
    { weekday: '0' },
    { weekday: 6 },
    { missedRunPolicy: 'skip' },
    { enabled: false },
    { enabled: true },
    { frequency: 0 },
    { timeOfDay: ' 03:00 ' },
    { frequency: '', weekday: 2 }
  ]
  for (const override of presentValues) {
    assert.equal(scheduleOverrideHasValues(override), true, `present override ${String(override)}`)
  }
})

test('createModelOverrideDraft seeds from global defaults and applies valid overrides', () => {
  assert.deepEqual(createModelOverrideDraft(), {
    mode: 'openai-http',
    baseUrl: '',
    model: '',
    agent: ''
  })
  assert.deepEqual(createModelOverrideDraft(null, null), {
    mode: 'openai-http',
    baseUrl: '',
    model: '',
    agent: ''
  })
  assert.deepEqual(
    createModelOverrideDraft({ mode: 'bogus', baseUrl: 1, model: null, agent: [] }, []),
    { mode: 'openai-http', baseUrl: '', model: '', agent: '' }
  )

  const globalExecution = {
    mode: 'agent-cli',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'qwen2.5',
    agent: 'kimi'
  }
  assert.deepEqual(createModelOverrideDraft(globalExecution), {
    mode: 'agent-cli',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'qwen2.5',
    agent: 'kimi'
  })
  assert.deepEqual(
    createModelOverrideDraft(globalExecution, {
      mode: 'openai-http',
      baseUrl: '  http://localhost:8080/v1  ',
      model: '  llama3  ',
      agent: '  codex  '
    }),
    {
      mode: 'openai-http',
      baseUrl: 'http://localhost:8080/v1',
      model: 'llama3',
      agent: 'codex'
    }
  )

  // Invalid or blank override fields fall back to the global defaults.
  assert.deepEqual(
    createModelOverrideDraft(globalExecution, {
      mode: 'bogus',
      baseUrl: '   ',
      model: 42,
      agent: ''
    }),
    {
      mode: 'agent-cli',
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'qwen2.5',
      agent: 'kimi'
    }
  )

  // Base values stay verbatim; only override strings are trimmed.
  assert.deepEqual(
    createModelOverrideDraft(
      { mode: 'openai-http', baseUrl: ' http://x ', model: ' m ', agent: ' k ' },
      { model: '  m2  ' }
    ),
    { mode: 'openai-http', baseUrl: ' http://x ', model: 'm2', agent: ' k ' }
  )

  const snapshot = JSON.parse(JSON.stringify(globalExecution))
  const override = { mode: 'openai-http', baseUrl: ' http://y ', model: ' m2 ', agent: ' codex ' }
  const overrideSnapshot = JSON.parse(JSON.stringify(override))
  createModelOverrideDraft(globalExecution, override)
  assert.deepEqual(globalExecution, snapshot)
  assert.deepEqual(override, overrideSnapshot)
})

test('buildModelOverridePatch returns null when disabled and trims non-empty fields', () => {
  const draft = {
    mode: 'agent-cli',
    baseUrl: ' http://127.0.0.1:11434/v1 ',
    model: ' qwen2.5 ',
    agent: ' kimi '
  }
  for (const enabled of [false, null, undefined, 'true', 1, 0]) {
    assert.equal(buildModelOverridePatch(draft, enabled), null, `disabled=${String(enabled)}`)
  }
  assert.deepEqual(buildModelOverridePatch(draft, true), {
    mode: 'agent-cli',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'qwen2.5',
    agent: 'kimi'
  })
  assert.deepEqual(Object.keys(buildModelOverridePatch(draft, true)).sort(), [
    'agent',
    'baseUrl',
    'mode',
    'model'
  ])
  assert.deepEqual(buildModelOverridePatch({}, true), { mode: 'openai-http' })
  assert.deepEqual(buildModelOverridePatch(null, true), { mode: 'openai-http' })
  assert.deepEqual(buildModelOverridePatch([], true), { mode: 'openai-http' })
  assert.deepEqual(
    buildModelOverridePatch({ mode: 'bogus', baseUrl: '  ', model: '   ', agent: '' }, true),
    { mode: 'openai-http' }
  )
  assert.deepEqual(
    buildModelOverridePatch({ mode: 'openai-http', baseUrl: ' http://x ', model: ' m ', agent: 42 }, true),
    { mode: 'openai-http', baseUrl: 'http://x', model: 'm' }
  )
  assert.deepEqual(Object.keys(buildModelOverridePatch({ baseUrl: '   ' }, true)), ['mode'])

  const snapshot = JSON.parse(JSON.stringify(draft))
  buildModelOverridePatch(draft, true)
  assert.deepEqual(draft, snapshot)
})

test('createScheduleOverrideDraft merges global schedule with valid overrides', () => {
  assert.deepEqual(createScheduleOverrideDraft(), {
    frequency: 'daily',
    timeOfDay: '03:00',
    weekday: '0',
    missedRunPolicy: 'catch-up',
    realtimeEnabled: false,
    realtimeMinItems: '3',
    realtimeIdleMinutes: '20',
    realtimeCooldownMinutes: '30'
  })
  assert.deepEqual(createScheduleOverrideDraft(null, null), {
    frequency: 'daily',
    timeOfDay: '03:00',
    weekday: '0',
    missedRunPolicy: 'catch-up',
    realtimeEnabled: false,
    realtimeMinItems: '3',
    realtimeIdleMinutes: '20',
    realtimeCooldownMinutes: '30'
  })
  assert.deepEqual(
    createScheduleOverrideDraft(
      { frequency: 'monthly', timeOfDay: '25:00', weekday: 9, missedRunPolicy: 'sometimes' },
      { frequency: 'bogus', timeOfDay: '24:00', weekday: 9, missedRunPolicy: 'never' }
    ),
    {
      frequency: 'daily',
      timeOfDay: '03:00',
      weekday: '0',
      missedRunPolicy: 'catch-up',
      realtimeEnabled: false,
      realtimeMinItems: '3',
      realtimeIdleMinutes: '20',
      realtimeCooldownMinutes: '30'
    }
  )

  const globalSchedule = {
    frequency: 'weekly',
    timeOfDay: '05:30',
    weekday: 3,
    missedRunPolicy: 'skip'
  }
  assert.deepEqual(createScheduleOverrideDraft(globalSchedule), {
    frequency: 'weekly',
    timeOfDay: '05:30',
    weekday: '3',
    missedRunPolicy: 'skip',
    realtimeEnabled: false,
    realtimeMinItems: '3',
    realtimeIdleMinutes: '20',
    realtimeCooldownMinutes: '30'
  })
  assert.deepEqual(
    createScheduleOverrideDraft(globalSchedule, {
      frequency: 'every-2-days',
      timeOfDay: ' 04:15 ',
      weekday: '5',
      missedRunPolicy: 'catch-up'
    }),
    {
      frequency: 'every-2-days',
      timeOfDay: '04:15',
      weekday: '5',
      missedRunPolicy: 'catch-up',
      realtimeEnabled: false,
      realtimeMinItems: '3',
      realtimeIdleMinutes: '20',
      realtimeCooldownMinutes: '30'
    }
  )

  // Invalid override fields fall back to the global schedule.
  assert.deepEqual(
    createScheduleOverrideDraft(globalSchedule, {
      frequency: 'monthly',
      timeOfDay: '24:00',
      weekday: 9,
      missedRunPolicy: 'sometimes'
    }),
    {
      frequency: 'weekly',
      timeOfDay: '05:30',
      weekday: '3',
      missedRunPolicy: 'skip',
      realtimeEnabled: false,
      realtimeMinItems: '3',
      realtimeIdleMinutes: '20',
      realtimeCooldownMinutes: '30'
    }
  )

  // Numeric and string weekdays are both accepted and normalized to strings.
  assert.equal(createScheduleOverrideDraft({ weekday: 0 }).weekday, '0')
  assert.equal(createScheduleOverrideDraft({ weekday: 6 }).weekday, '6')
  assert.equal(createScheduleOverrideDraft({ weekday: ' 6 ' }).weekday, '6')
  assert.equal(createScheduleOverrideDraft({ weekday: 3 }, { weekday: 0 }).weekday, '0')
  assert.equal(createScheduleOverrideDraft({ weekday: 3 }, { weekday: '0' }).weekday, '0')
  assert.equal(createScheduleOverrideDraft({ weekday: 3 }, { weekday: ' 5 ' }).weekday, '5')
  assert.equal(createScheduleOverrideDraft({ weekday: 3 }, { weekday: null }).weekday, '3')
  assert.equal(createScheduleOverrideDraft({ weekday: 3 }, { weekday: undefined }).weekday, '3')
  assert.equal(createScheduleOverrideDraft({ weekday: 3 }, { weekday: '' }).weekday, '3')
  assert.equal(createScheduleOverrideDraft({ weekday: 3 }, { weekday: 1.5 }).weekday, '3')
  assert.equal(createScheduleOverrideDraft({ weekday: 9 }).weekday, '0')

  assert.equal(createScheduleOverrideDraft({ frequency: 'every-2-days' }).frequency, 'every-2-days')
  assert.equal(createScheduleOverrideDraft({ timeOfDay: '25:00' }).timeOfDay, '03:00')
  assert.equal(createScheduleOverrideDraft({ missedRunPolicy: 'skip' }).missedRunPolicy, 'skip')

  const globalSnapshot = JSON.parse(JSON.stringify(globalSchedule))
  const override = { frequency: 'daily', timeOfDay: ' 04:00 ', weekday: 4, missedRunPolicy: 'catch-up' }
  const overrideSnapshot = JSON.parse(JSON.stringify(override))
  createScheduleOverrideDraft(globalSchedule, override)
  assert.deepEqual(globalSchedule, globalSnapshot)
  assert.deepEqual(override, overrideSnapshot)
})

test('buildScheduleOverridePatch returns null when disabled and sanitizes fields', () => {
  const draft = {
    frequency: 'weekly',
    timeOfDay: ' 05:30 ',
    weekday: '3',
    missedRunPolicy: 'skip'
  }
  for (const enabled of [false, null, undefined, 'true', 1, 0]) {
    assert.equal(buildScheduleOverridePatch(draft, enabled), null, `disabled=${String(enabled)}`)
  }
  assert.deepEqual(buildScheduleOverridePatch(draft, true), {
    frequency: 'weekly',
    timeOfDay: '05:30',
    weekday: 3,
    missedRunPolicy: 'skip'
  })
  assert.deepEqual(Object.keys(buildScheduleOverridePatch(draft, true)).sort(), [
    'frequency',
    'missedRunPolicy',
    'timeOfDay',
    'weekday'
  ])
  assert.deepEqual(buildScheduleOverridePatch({}, true), {
    frequency: 'daily',
    timeOfDay: '03:00',
    weekday: 0,
    missedRunPolicy: 'catch-up'
  })
  assert.deepEqual(buildScheduleOverridePatch(null, true), {
    frequency: 'daily',
    timeOfDay: '03:00',
    weekday: 0,
    missedRunPolicy: 'catch-up'
  })
  assert.deepEqual(buildScheduleOverridePatch([], true), {
    frequency: 'daily',
    timeOfDay: '03:00',
    weekday: 0,
    missedRunPolicy: 'catch-up'
  })
  assert.deepEqual(
    buildScheduleOverridePatch(
      { frequency: 'monthly', timeOfDay: '24:00', weekday: 9, missedRunPolicy: 'sometimes' },
      true
    ),
    { frequency: 'daily', timeOfDay: '03:00', weekday: 0, missedRunPolicy: 'catch-up' }
  )
  assert.deepEqual(
    buildScheduleOverridePatch({ frequency: 'every-2-days', timeOfDay: ' 04:30 ', weekday: ' 4 ' }, true),
    { frequency: 'every-2-days', timeOfDay: '04:30', weekday: 4, missedRunPolicy: 'catch-up' }
  )
  for (const bad of ['24:00', '3:00', '', '   ', 'abc', null, undefined, 930]) {
    assert.equal(
      buildScheduleOverridePatch({ timeOfDay: bad }, true).timeOfDay,
      '03:00',
      `timeOfDay fallback for ${String(bad)}`
    )
  }
  for (const bad of [7, -1, 1.5, '7', 'abc', '', '  ', null, undefined, Number.NaN]) {
    assert.equal(
      buildScheduleOverridePatch({ weekday: bad }, true).weekday,
      0,
      `weekday fallback for ${String(bad)}`
    )
  }
  assert.equal(buildScheduleOverridePatch({ weekday: 0 }, true).weekday, 0)
  assert.equal(buildScheduleOverridePatch({ weekday: 6 }, true).weekday, 6)

  const snapshot = JSON.parse(JSON.stringify(draft))
  buildScheduleOverridePatch(draft, true)
  assert.deepEqual(draft, snapshot)
})

test('model and schedule override helpers are independent and never mutate inputs', () => {
  const globalExecution = {
    mode: 'agent-cli',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'qwen2.5',
    agent: 'kimi'
  }
  const globalSchedule = {
    frequency: 'weekly',
    timeOfDay: '05:30',
    weekday: 2,
    missedRunPolicy: 'skip'
  }
  const modelOverride = {
    mode: 'openai-http',
    baseUrl: ' http://localhost:8080/v1 ',
    model: ' llama3 ',
    agent: ' codex '
  }
  const scheduleOverride = {
    frequency: 'daily',
    timeOfDay: ' 04:00 ',
    weekday: '4',
    missedRunPolicy: 'catch-up'
  }
  const executionSnapshot = JSON.parse(JSON.stringify(globalExecution))
  const scheduleSnapshot = JSON.parse(JSON.stringify(globalSchedule))
  const modelOverrideSnapshot = JSON.parse(JSON.stringify(modelOverride))
  const scheduleOverrideSnapshot = JSON.parse(JSON.stringify(scheduleOverride))

  const modelDraft = createModelOverrideDraft(globalExecution, modelOverride)
  const scheduleDraft = createScheduleOverrideDraft(globalSchedule, scheduleOverride)
  const modelPatch = buildModelOverridePatch(modelDraft, true)
  const schedulePatch = buildScheduleOverridePatch(scheduleDraft, true)

  assert.deepEqual(modelPatch, {
    mode: 'openai-http',
    baseUrl: 'http://localhost:8080/v1',
    model: 'llama3',
    agent: 'codex'
  })
  assert.deepEqual(schedulePatch, {
    frequency: 'daily',
    timeOfDay: '04:00',
    weekday: 4,
    missedRunPolicy: 'catch-up',
    realtime: { enabled: false, minItems: 3, idleMinutes: 20, cooldownMinutes: 30 }
  })
  assert.equal(Object.prototype.hasOwnProperty.call(modelDraft, 'frequency'), false)
  assert.equal(Object.prototype.hasOwnProperty.call(scheduleDraft, 'mode'), false)
  assert.equal(Object.prototype.hasOwnProperty.call(modelPatch, 'timeOfDay'), false)
  assert.equal(Object.prototype.hasOwnProperty.call(schedulePatch, 'baseUrl'), false)

  assert.deepEqual(globalExecution, executionSnapshot)
  assert.deepEqual(globalSchedule, scheduleSnapshot)
  assert.deepEqual(modelOverride, modelOverrideSnapshot)
  assert.deepEqual(scheduleOverride, scheduleOverrideSnapshot)

  // Returned drafts are independent objects; mutating them does not touch the globals.
  modelDraft.model = 'changed'
  scheduleDraft.timeOfDay = '09:00'
  assert.deepEqual(globalExecution, executionSnapshot)
  assert.deepEqual(globalSchedule, scheduleSnapshot)

  // Each override family ignores fields belonging to the other family.
  const modelOnly = createModelOverrideDraft(
    { mode: 'openai-http', baseUrl: 'http://x', model: 'm', agent: '' },
    { frequency: 'weekly', timeOfDay: '05:00', weekday: 1 }
  )
  assert.deepEqual(modelOnly, { mode: 'openai-http', baseUrl: 'http://x', model: 'm', agent: '' })
  const scheduleOnly = createScheduleOverrideDraft(
    { frequency: 'daily', timeOfDay: '03:00', weekday: 0, missedRunPolicy: 'catch-up' },
    { mode: 'agent-cli', baseUrl: 'http://y', model: 'm2', agent: 'kimi' }
  )
  assert.deepEqual(scheduleOnly, {
    frequency: 'daily',
    timeOfDay: '03:00',
    weekday: '0',
    missedRunPolicy: 'catch-up',
    realtimeEnabled: false,
    realtimeMinItems: '3',
    realtimeIdleMinutes: '20',
    realtimeCooldownMinutes: '30'
  })
})

// ---------------------------------------------------------------------------------------------
// New copy keys: full samples for the project, runs and global views
// ---------------------------------------------------------------------------------------------

test('project override tab copy exposes the full bilingual contract', () => {
  const samples: Array<[string, string, string]> = [
    [
      'project.intro',
      'Applies only to the current project “{name}”. Anything not overridden inherits the global defaults.',
      '仅作用于当前项目「{name}」；未自定义项自动继承全局默认配置。'
    ],
    [
      'project.sourcesNoBot',
      'Collection sources: Orca tasks + project chats',
      '采集源：Orca 任务 + 项目对话'
    ],
    [
      'project.sourcesBot',
      'Collection sources: Orca tasks + project chats + linked Bot decisions ({bots})',
      '采集源：Orca 任务 + 项目对话 + 关联 Bot（{bots}）拍板'
    ],
    ['project.modelCard', 'Model override', '模型覆写'],
    [
      'project.modelDesc',
      'Use a separate engine and model for this project; turn off to inherit the global default.',
      '为本项目单独指定执行引擎与模型；关闭即恢复继承全局。'
    ],
    ['project.scheduleCard', 'Schedule override', '定时频率覆写'],
    [
      'project.scheduleDesc',
      'Use a separate schedule for this project; turn off to inherit the global schedule.',
      '为本项目单独指定整理周期、时间与休眠策略；关闭即恢复继承全局。'
    ],
    ['project.rulesCard', 'Extraction rules override', '提炼规则覆写'],
    [
      'project.rulesDesc',
      'Use separate extraction rules for this project; turn off or leave empty to inherit the global default rules.',
      '为本项目单独指定提炼规则；关闭或留空时继承全局默认规则。'
    ],
    ['project.rejectedCard', 'Rejected entries & maintenance', '拒绝名单与维护'],
    [
      'project.rejectedDesc',
      'Manage memories this project will not recreate, and sweep expired temp memories.',
      '管理本项目不再生成的记忆，并清理到期的临时记忆。'
    ],
    ['project.overrideToggle', 'Custom override', '自定义覆写'],
    ['project.currentInherited', 'Current: Inheriting global ({value})', '当前：继承全局（{value}）'],
    ['project.currentOverride', 'Current: Project override ({value})', '当前：本项目自定义（{value}）'],
    ['project.rulesInherited', 'Current: Inheriting global default rules', '当前：继承全局默认规则'],
    ['project.rulesOverride', 'Current: Project rules override', '当前：本项目自定义规则'],
    ['project.restoreInheritance', 'Restore global inheritance', '恢复继承全局'],
    ['project.clearOverride', 'Clear override', '清除覆写'],
    ['project.sweepButton', 'Sweep expired memories for this project', '清理本项目过期临时记忆'],
    ['project.sweeping', 'Sweeping…', '清理中…'],
    ['project.noProject', 'Select a project first.', '请先选择一个项目。'],
    ['project.unavailableTitle', 'Project settings unavailable', '本项目设置暂不可用'],
    [
      'project.unavailableDesc',
      "The current project's overrides could not be loaded. Press Refresh to try again.",
      '无法加载当前项目的覆写信息，请点击刷新重试。'
    ]
  ]
  for (const [key, en, zh] of samples) {
    assert.equal(EN[key], en, `EN[${key}]`)
    assert.equal(ZH[key], zh, `ZH[${key}]`)
  }
})

test('runs view copy exposes the full bilingual contract', () => {
  const samples: Array<[string, string, string]> = [
    ['header.runs', 'Runs', '记录'],
    ['header.runsTooltip', 'Open async runs and token usage', '查看异步调用记录与 Token 消耗'],
    ['runs.back', '← Back to project', '← 返回项目'],
    ['runs.title', 'Runs & usage', '运行记录与消耗'],
    ['runs.refreshTooltip', 'Reload runs and token usage', '重新加载运行记录与 Token 消耗'],
    ['runs.range.today', 'Today', '今日'],
    ['runs.range.7d', 'Last 7 days', '近 7 天'],
    ['runs.range.all', 'All', '全部'],
    ['runs.schedule.statusOff', 'Global schedule off — manual runs only', '全局定时未开启，仅手动整理'],
    [
      'runs.schedule.statusOn',
      'Global schedule on · {short} · {n} project enabled|Global schedule on · {short} · {n} projects enabled',
      '全局定时已开 · {short} · {n} 个项目启用|全局定时已开 · {short} · {n} 个项目启用'
    ],
    ['runs.schedule.nextRun', 'Next run {next}', '下次预计 {next}'],
    ['runs.schedule.openSettings', 'Open settings', '去设置'],
    ['runs.metrics.apiCalls', 'Model calls', '真实调用'],
    ['runs.metrics.skipped', 'Zero-token skips', '0-Token 跳过'],
    ['runs.metrics.tokens', 'Token usage', 'Token 消耗'],
    ['runs.metrics.duration', 'Avg duration / failures', '平均耗时 / 失败'],
    ['runs.metrics.calls', '{n} call|{n} calls', '{n} 次|{n} 次'],
    ['runs.metrics.skippedCalls', '{n} call(s)', '{n} 次'],
    ['runs.metrics.cliUnmeasured', '{n} CLI call(s) without token counts', '其中 {n} 次 CLI 无法统计 Token'],
    ['runs.metrics.skippedHint', 'Model not called', '未触发模型'],
    ['runs.metrics.tokenHint', '↑{prompt} in ↓{completion} out', '↑输入 {prompt} ↓输出 {completion}'],
    ['runs.metrics.durationValue', '{duration} · {failed} failed', '{duration} · {failed} 失败'],
    ['runs.usage.heading', 'Usage by project', '按项目消耗分布'],
    [
      'runs.usage.meta',
      '{apiCalls} call · {skipped} skipped|{apiCalls} calls · {skipped} skipped',
      '{apiCalls} 次调用 · {skipped} 次跳过|{apiCalls} 次调用 · {skipped} 次跳过'
    ],
    ['runs.usage.empty', 'No project usage yet.', '暂无项目消耗记录。'],
    ['runs.filter.projectLabel', 'Project', '项目'],
    ['runs.filter.allProjects', 'All projects', '全部项目'],
    ['runs.filter.triggerLabel', 'Trigger', '触发源'],
    ['runs.filter.triggerAll', 'All', '全部'],
    ['runs.timelineHeading', 'Async run timeline', '异步执行流水'],
    ['runs.trigger.scheduled', 'Scheduled', '定时'],
    ['runs.trigger.catch-up', 'Catch-up', '补跑'],
    ['runs.trigger.manual', 'Manual', '手动'],
    ['runs.trigger.preview', 'Preview', '预览'],
    ['runs.status.completed', 'Completed', '完成'],
    ['runs.status.skipped', '0-tok skipped', '0-tok 跳过'],
    ['runs.status.preview', 'Preview', '预览'],
    ['runs.status.error', 'Failed', '失败'],
    ['runs.token.zero', '0 tok (no new work)', '0 tok（无新增任务）'],
    ['runs.token.cliUnmeasured', 'CLI unmeasured', 'CLI 无法统计'],
    ['runs.errorReason', 'Error: {error}', '错误：{error}'],
    ['runs.emptyTitle', 'No runs yet', '暂无运行记录'],
    [
      'runs.emptyDesc',
      'No async runs in this range. Run Sync or enable the global schedule and check back later.',
      '当前时间范围内没有异步整理记录。执行一次整理或开启全局定时整理后再来查看。'
    ],
    ['runs.errorTitle', 'Runs unavailable', '运行记录暂不可用'],
    [
      'runs.errorDesc',
      'Runs and token usage could not be loaded. Press Refresh to try again.',
      '无法加载运行记录与 Token 消耗，请点击刷新重试。'
    ],
    ['runs.loading', 'Loading runs & usage', '正在加载运行记录'],
    ['runs.next.today', 'Today {time}', '今天 {time}'],
    ['runs.next.tomorrow', 'Tomorrow {time}', '明日 {time}']
  ]
  for (const [key, en, zh] of samples) {
    assert.equal(EN[key], en, `EN[${key}]`)
    assert.equal(ZH[key], zh, `ZH[${key}]`)
  }
})

test('global settings view copy exposes the full bilingual contract', () => {
  const samples: Array<[string, string, string]> = [
    ['header.global', 'Global', '全局'],
    ['header.globalTooltip', 'Open global defaults', '打开全局默认设置'],
    ['global.back', '← Back to project', '← 返回项目'],
    ['global.title', 'Global defaults', '全局默认设置'],
    [
      'global.intro',
      'These are the global defaults. Projects without an override inherit them.',
      '以下配置为全局默认，对所有未单独覆写的项目生效。'
    ],
    ['global.executionHeading', 'Execution engine & default model', '执行引擎与默认模型'],
    ['global.scheduleHeading', 'Global schedule', '全局定时调度'],
    ['global.rulesHeading', 'Global extraction rules', '全局默认提炼规则'],
    ['global.languageHeading', 'Language', '界面语言'],
    ['global.defaultModelLabel', 'Default model', '默认模型'],
    ['global.loading', 'Loading global defaults', '正在加载全局默认设置'],
    ['global.errorTitle', 'Global defaults unavailable', '全局默认设置加载失败'],
    [
      'global.errorDesc',
      'Global defaults could not be loaded. Press Refresh to try again.',
      '无法加载全局默认设置，请点击刷新重试。'
    ],
    ['tab.notes', 'Notes', '记忆'],
    ['tab.sync', 'Sync', '整理'],
    ['tab.setup', 'Settings', '设置']
  ]
  for (const [key, en, zh] of samples) {
    assert.equal(EN[key], en, `EN[${key}]`)
    assert.equal(ZH[key], zh, `ZH[${key}]`)
  }
})

test('consolidation job helpers report terminal states, results and poll backoff', () => {
  assert.equal(CONSOLIDATION_POLL_INTERVAL_MS, 1000)
  assert.equal(CONSOLIDATION_POLL_MAX_DELAY_MS, 5000)
  assert.equal(isConsolidationJobTerminal(null), true)
  assert.equal(isConsolidationJobTerminal({ status: 'running' }), false)
  // A running job stays non-terminal no matter how long a 2-hour model request or multi-group
  // two-stage audit has been running; polling must never treat elapsed wall time as a timeout.
  assert.equal(
    isConsolidationJobTerminal({
      status: 'running',
      startedAt: new Date(Date.now() - 30 * 60_000).toISOString()
    }),
    false
  )
  assert.equal(isConsolidationJobTerminal({ status: 'completed' }), true)
  assert.equal(isConsolidationJobTerminal({ status: 'failed' }), true)
  assert.equal(consolidationPollDelayMs(1), 1000)
  assert.equal(consolidationPollDelayMs(2), 2000)
  assert.equal(consolidationPollDelayMs(3), 4000)
  assert.equal(consolidationPollDelayMs(4), 5000)
  assert.equal(consolidationPollDelayMs(99), 5000)
  assert.equal(consolidationPollDelayMs(7200), 5000)
  assert.equal(consolidationPollDelayMs(0), 1000)
  assert.equal(consolidationPollDelayMs('bad'), 1000)
  assert.equal(
    consolidationJobResult({ status: 'completed', result: { status: 'preview' } })?.status,
    'preview'
  )
  assert.equal(consolidationJobResult({ status: 'running', result: { status: 'preview' } }), null)
  assert.equal(consolidationJobResult(null), null)
  assert.equal(consolidationJobError({ status: 'failed', error: ' boom ' }), 'boom')
  assert.equal(consolidationJobError({ status: 'failed' }), 'Consolidation failed.')
  assert.equal(consolidationJobError({ status: 'completed', result: { error: 'bad' } }), 'bad')
  assert.equal(consolidationJobError({ status: 'running' }), '')
})
