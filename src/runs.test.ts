// Pure aggregation over the global run history: range filters, summaries, per-project usage,
// project/trigger filtering and schedule status.
import { assert, test } from 'orca/testing'
import type {
  GlobalConfig,
  GlobalRunRecord,
  ProjectMeta,
  ScheduleConfig
} from './model'
import { DEFAULT_REALTIME_SCHEDULE, DEFAULT_SCHEDULE } from './scheduler'
import { buildRunsOverview } from './runs'

let idCounter = 0

function record(overrides: Partial<GlobalRunRecord> = {}): GlobalRunRecord {
  idCounter += 1
  return {
    id: `run-${idCounter}`,
    ranAt: new Date(2026, 11, 24, 10, 0).toISOString(),
    projectId: 'proj-a',
    projectName: 'Project A',
    trigger: 'manual',
    status: 'completed',
    mode: 'openai-http',
    model: 'model-a',
    durationMs: 1000,
    collected: 1,
    tokens: { prompt: 10, completion: 5, total: 15 },
    counts: { added: 1, updated: 0, deleted: 0, expired: 0, skipped: 0 },
    commit: 'abc123',
    summary: 'Done',
    error: null,
    ...overrides
  }
}

function makeConfig(scheduleOverrides: Partial<ScheduleConfig> = {}): GlobalConfig {
  return {
    version: 1,
    extractionRules: 'rules',
    execution: {
      mode: 'openai-http',
      baseUrl: 'http://example.invalid/v1',
      model: 'model-a',
      agent: 'kimi',
      timeoutMs: 1000
    },
    schedule: {
      enabled: false,
      frequency: 'daily',
      timeOfDay: '03:00',
      weekday: 1,
      missedRunPolicy: 'catch-up',
      ...scheduleOverrides
    },
    collector: {},
    maxNotes: 0,
    updatedAt: '2026-01-01T00:00:00.000Z'
  }
}

function project(id: string, name: string, overrides: Partial<ProjectMeta> = {}): ProjectMeta {
  return {
    id,
    name,
    path: `/workspace/${id}`,
    worktreePaths: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    enabled: false,
    rulesOverride: null,
    scheduleOverride: null,
    modelOverride: null,
    maxNotes: null,
    lastConsolidatedAt: null,
    ...overrides
  }
}

function localIso(year: number, month: number, day: number, hours = 0, minutes = 0): string {
  return new Date(year, month, day, hours, minutes, 0, 0).toISOString()
}

test('buildRunsOverview filters by local day, rolling 7 days or all, dropping invalid dates', () => {
  const now = new Date(2026, 11, 24, 12, 0, 0, 0)
  const todayBoundary = localIso(2026, 11, 24, 0, 0)
  const todayLater = localIso(2026, 11, 24, 10, 0)
  const yesterday = localIso(2026, 11, 23, 23, 59)
  const sevenDayBoundary = new Date(now.getTime() - 7 * 86_400_000).toISOString()
  const justOutside = new Date(now.getTime() - 7 * 86_400_000 - 1).toISOString()
  const old = localIso(2026, 11, 14, 12, 0)
  const runs = [
    record({ id: 'today-boundary', ranAt: todayBoundary }),
    record({ id: 'today-later', ranAt: todayLater }),
    record({ id: 'yesterday', ranAt: yesterday }),
    record({ id: '7d-boundary', ranAt: sevenDayBoundary }),
    record({ id: 'outside', ranAt: justOutside }),
    record({ id: 'old', ranAt: old }),
    record({ id: 'invalid', ranAt: 'not-a-date' })
  ]
  const originalIds = runs.map((run) => run.id)
  const config = makeConfig()

  const today = buildRunsOverview({ runs, config, projects: [], input: { range: 'today' }, now })
  assert.equal(today.range, 'today')
  assert.equal(today.summary.totalRuns, 2)
  assert.deepEqual(today.runs.map((run) => run.id), ['today-later', 'today-boundary'])

  const seven = buildRunsOverview({ runs, config, projects: [], input: { range: '7d' }, now })
  assert.equal(seven.range, '7d')
  assert.equal(seven.summary.totalRuns, 4)
  assert.deepEqual(seven.runs.map((run) => run.id), [
    'today-later',
    'today-boundary',
    'yesterday',
    '7d-boundary'
  ])

  const all = buildRunsOverview({ runs, config, projects: [], input: { range: 'all' }, now })
  assert.equal(all.range, 'all')
  assert.equal(all.summary.totalRuns, 6)
  assert.deepEqual(all.runs.map((run) => run.id), [
    'today-later',
    'today-boundary',
    'yesterday',
    '7d-boundary',
    'outside',
    'old'
  ])

  // Missing or invalid range defaults to all; invalid ranAt is still excluded.
  const defaulted = buildRunsOverview({ runs, config, projects: [], now })
  assert.equal(defaulted.range, 'all')
  assert.equal(defaulted.summary.totalRuns, 6)
  const bogusRange = buildRunsOverview({
    runs,
    config,
    projects: [],
    input: { range: 'month' as never },
    now
  })
  assert.equal(bogusRange.range, 'all')
  assert.equal(bogusRange.runs.length, 6)

  // Stable order for equal timestamps.
  const tied = buildRunsOverview({
    runs: [
      record({ id: 'tie-a', ranAt: todayLater }),
      record({ id: 'tie-b', ranAt: todayLater }),
      record({ id: 'tie-c', ranAt: todayLater })
    ],
    config,
    projects: [],
    input: { range: 'today' },
    now
  })
  assert.deepEqual(tied.runs.map((run) => run.id), ['tie-a', 'tie-b', 'tie-c'])

  // Inputs are not mutated.
  assert.deepEqual(runs.map((run) => run.id), originalIds)
})

test('buildRunsOverview computes summary totals, tokens, CLI calls and average duration', () => {
  const now = new Date(2026, 11, 24, 12, 0)
  const runs = [
    record({
      id: 'http-completed',
      status: 'completed',
      mode: 'openai-http',
      tokens: { prompt: 10, completion: 5, total: 15 },
      durationMs: 1000
    }),
    record({
      id: 'http-skipped',
      status: 'skipped',
      mode: 'openai-http',
      tokens: { prompt: 0, completion: 0, total: 0 },
      durationMs: 10
    }),
    record({
      id: 'http-preview',
      status: 'preview',
      mode: 'openai-http',
      tokens: { prompt: 20, completion: 10, total: 30 },
      durationMs: 2000
    }),
    record({
      id: 'http-error',
      status: 'error',
      mode: 'openai-http',
      tokens: { prompt: 5, completion: 0, total: 5 },
      durationMs: 3000,
      error: 'boom'
    }),
    record({
      id: 'cli-completed',
      status: 'completed',
      mode: 'agent-cli',
      tokens: null,
      durationMs: 4000
    }),
    record({
      id: 'cli-skipped',
      status: 'skipped',
      mode: 'agent-cli',
      tokens: null,
      durationMs: 50
    }),
    record({
      id: 'cli-preview',
      status: 'preview',
      mode: 'agent-cli',
      tokens: null,
      durationMs: 1500
    }),
    record({
      id: 'cli-error',
      status: 'error',
      mode: 'agent-cli',
      tokens: null,
      durationMs: 500,
      error: 'cli failed'
    })
  ]
  const overview = buildRunsOverview({
    runs,
    config: makeConfig(),
    projects: [],
    input: { range: 'all' },
    now
  })
  assert.deepEqual(overview.summary, {
    totalRuns: 8,
    apiCalls: 6,
    skippedZeroToken: 2,
    failedRuns: 2,
    tokens: { prompt: 35, completion: 15, total: 50 },
    cliUnmeasuredCalls: 3,
    avgDurationMs: 2000
  })

  // projectId / trigger filters never change summary or byProject.
  const filtered = buildRunsOverview({
    runs,
    config: makeConfig(),
    projects: [],
    input: { range: 'all', projectId: 'nope', trigger: 'scheduled' },
    now
  })
  assert.deepEqual(filtered.summary, overview.summary)
  assert.deepEqual(filtered.runs, [])

  const skippedOnly = buildRunsOverview({
    runs: [
      record({ id: 's1', status: 'skipped', tokens: { prompt: 0, completion: 0, total: 0 } }),
      record({ id: 's2', status: 'skipped', tokens: null, mode: 'agent-cli' })
    ],
    config: makeConfig(),
    projects: [],
    now
  })
  assert.equal(skippedOnly.summary.avgDurationMs, 0)
  assert.equal(skippedOnly.summary.apiCalls, 0)
  assert.equal(skippedOnly.summary.skippedZeroToken, 2)
  assert.equal(skippedOnly.summary.cliUnmeasuredCalls, 0)

  // Range applies before summary.
  const todayOnly = buildRunsOverview({
    runs: [
      record({
        id: 'today',
        ranAt: new Date(2026, 11, 24, 9, 0).toISOString(),
        tokens: { prompt: 1, completion: 1, total: 2 }
      }),
      record({
        id: 'older',
        ranAt: new Date(2026, 11, 20, 9, 0).toISOString(),
        tokens: { prompt: 50, completion: 50, total: 100 }
      })
    ],
    config: makeConfig(),
    projects: [],
    input: { range: 'today' },
    now
  })
  assert.equal(todayOnly.summary.totalRuns, 1)
  assert.deepEqual(todayOnly.summary.tokens, { prompt: 1, completion: 1, total: 2 })
})

test('buildRunsOverview aggregates by project with names, sorting and fallbacks', () => {
  const now = new Date(2026, 11, 24, 12, 0)
  const projects = [
    project('p1', 'Configured One'),
    project('p2', 'Configured Two'),
    project('p3', 'Configured Three'),
    project('p4', 'Alpha')
  ]
  const runs = [
    // p1: 3 runs, 1 skipped, totalTokens 100
    record({
      id: 'p1-a',
      ranAt: localIso(2026, 11, 24, 11),
      projectId: 'p1',
      projectName: 'Old One',
      status: 'completed',
      tokens: { prompt: 60, completion: 20, total: 80 }
    }),
    record({
      id: 'p1-b',
      ranAt: localIso(2026, 11, 24, 10),
      projectId: 'p1',
      projectName: 'Old One',
      status: 'skipped',
      tokens: { prompt: 0, completion: 0, total: 0 }
    }),
    record({
      id: 'p1-c',
      ranAt: localIso(2026, 11, 24, 9),
      projectId: 'p1',
      projectName: 'Old One',
      status: 'preview',
      tokens: { prompt: 15, completion: 5, total: 20 }
    }),
    // p2: 2 runs, totalTokens 100 -> after p1 because fewer runs
    record({
      id: 'p2-a',
      ranAt: localIso(2026, 11, 24, 8),
      projectId: 'p2',
      projectName: 'Old Two',
      status: 'completed',
      tokens: { prompt: 70, completion: 20, total: 100 }
    }),
    record({
      id: 'p2-b',
      ranAt: localIso(2026, 11, 24, 7),
      projectId: 'p2',
      projectName: 'Old Two',
      status: 'skipped',
      tokens: { prompt: 0, completion: 0, total: 0 }
    }),
    // p4 and p3 tie on tokens and runs; names break the tie (Alpha before Configured Three).
    record({
      id: 'p3-a',
      ranAt: localIso(2026, 11, 24, 6),
      projectId: 'p3',
      projectName: 'Old Three',
      status: 'completed',
      tokens: { prompt: 30, completion: 20, total: 50 }
    }),
    record({
      id: 'p4-a',
      ranAt: localIso(2026, 11, 24, 5),
      projectId: 'p4',
      projectName: 'Old Four',
      status: 'completed',
      tokens: { prompt: 25, completion: 25, total: 50 }
    }),
    // No stored project meta: use the most recent run's projectName.
    record({
      id: 'ghost-a',
      ranAt: localIso(2026, 11, 24, 4),
      projectId: 'ghost',
      projectName: 'Ghost Recent',
      status: 'completed',
      mode: 'agent-cli',
      tokens: null
    }),
    record({
      id: 'ghost-b',
      ranAt: localIso(2026, 11, 24, 3),
      projectId: 'ghost',
      projectName: 'Ghost Older',
      status: 'completed',
      tokens: { prompt: 0, completion: 0, total: 0 }
    }),
    // Missing projectName and project meta falls back to projectId.
    record({
      id: 'nameless-a',
      ranAt: localIso(2026, 11, 24, 2),
      projectId: 'nameless',
      projectName: '',
      status: 'completed',
      mode: 'agent-cli',
      tokens: null
    }),
    // Missing projectId is ignored.
    record({
      id: 'blank',
      ranAt: localIso(2026, 11, 24, 1),
      projectId: '',
      projectName: 'Blank',
      status: 'completed',
      mode: 'agent-cli',
      tokens: null
    })
  ]
  const config = makeConfig()
  const overview = buildRunsOverview({ runs, config, projects, now })
  assert.deepEqual(overview.byProject, [
    {
      projectId: 'p1',
      projectName: 'Configured One',
      runs: 3,
      apiCalls: 2,
      skipped: 1,
      totalTokens: 100
    },
    {
      projectId: 'p2',
      projectName: 'Configured Two',
      runs: 2,
      apiCalls: 1,
      skipped: 1,
      totalTokens: 100
    },
    {
      projectId: 'p4',
      projectName: 'Alpha',
      runs: 1,
      apiCalls: 1,
      skipped: 0,
      totalTokens: 50
    },
    {
      projectId: 'p3',
      projectName: 'Configured Three',
      runs: 1,
      apiCalls: 1,
      skipped: 0,
      totalTokens: 50
    },
    {
      projectId: 'ghost',
      projectName: 'Ghost Recent',
      runs: 2,
      apiCalls: 2,
      skipped: 0,
      totalTokens: 0
    },
    {
      projectId: 'nameless',
      projectName: 'nameless',
      runs: 1,
      apiCalls: 1,
      skipped: 0,
      totalTokens: 0
    }
  ])

  // Filtering runs does not reshape byProject.
  const filtered = buildRunsOverview({
    runs,
    config,
    projects,
    input: { range: 'all', projectId: 'p3', trigger: 'manual' },
    now
  })
  assert.deepEqual(filtered.byProject, overview.byProject)
  assert.deepEqual(filtered.runs.map((run) => run.id), ['p3-a'])
})

test('buildRunsOverview filters runs by projectId and trigger while keeping newest first', () => {
  const now = new Date(2026, 11, 24, 12, 0)
  const runs = [
    record({ id: 'a-manual-old', ranAt: localIso(2026, 11, 24, 8), projectId: 'a', trigger: 'manual' }),
    record({ id: 'a-scheduled', ranAt: localIso(2026, 11, 24, 10), projectId: 'a', trigger: 'scheduled' }),
    record({ id: 'a-catchup', ranAt: localIso(2026, 11, 24, 9), projectId: 'a', trigger: 'catch-up' }),
    record({ id: 'b-preview', ranAt: localIso(2026, 11, 24, 11), projectId: 'b', trigger: 'preview' })
  ]
  const config = makeConfig()
  const all = buildRunsOverview({ runs, config, projects: [], now })
  assert.deepEqual(all.runs.map((run) => run.id), [
    'b-preview',
    'a-scheduled',
    'a-catchup',
    'a-manual-old'
  ])

  const byProject = buildRunsOverview({
    runs,
    config,
    projects: [],
    input: { range: 'all', projectId: 'a' },
    now
  })
  assert.deepEqual(byProject.runs.map((run) => run.id), ['a-scheduled', 'a-catchup', 'a-manual-old'])

  const combined = buildRunsOverview({
    runs,
    config,
    projects: [],
    input: { range: 'all', projectId: 'a', trigger: 'scheduled' },
    now
  })
  assert.deepEqual(combined.runs.map((run) => run.id), ['a-scheduled'])

  const emptyProject = buildRunsOverview({
    runs,
    config,
    projects: [],
    input: { range: 'all', projectId: '' },
    now
  })
  assert.equal(emptyProject.runs.length, 4)

  const missing = buildRunsOverview({
    runs,
    config,
    projects: [],
    input: { range: 'all', projectId: 'missing' },
    now
  })
  assert.deepEqual(missing.runs, [])

  const triggerOnly = buildRunsOverview({
    runs,
    config,
    projects: [],
    input: { range: 'all', trigger: 'catch-up' },
    now
  })
  assert.deepEqual(triggerOnly.runs.map((run) => run.id), ['a-catchup'])

  const triggerAll = buildRunsOverview({
    runs,
    config,
    projects: [],
    input: { range: 'all', trigger: 'all' },
    now
  })
  assert.equal(triggerAll.runs.length, 4)

  const invalidTrigger = buildRunsOverview({
    runs,
    config,
    projects: [],
    input: { range: 'all', trigger: 'bogus' as never },
    now
  })
  assert.equal(invalidTrigger.runs.length, 4)

  const noMatch = buildRunsOverview({
    runs,
    config,
    projects: [],
    input: { range: 'all', projectId: 'a', trigger: 'preview' },
    now
  })
  assert.deepEqual(noMatch.runs, [])
})

test('buildRunsOverview filters and counts debounce realtime runs', () => {
  const now = new Date(2026, 11, 24, 12, 0)
  const runs = [
    record({
      id: 'realtime-run',
      trigger: 'debounce',
      status: 'completed',
      durationMs: 1200,
      tokens: { prompt: 10, completion: 5, total: 15 }
    }),
    record({ id: 'manual-run', trigger: 'manual', durationMs: 800 })
  ]
  const config = makeConfig()
  const filtered = buildRunsOverview({
    runs,
    config,
    projects: [],
    input: { range: 'all', trigger: 'debounce' },
    now
  })
  assert.deepEqual(filtered.runs.map((run) => run.id), ['realtime-run'])
  assert.equal(filtered.summary.totalRuns, 2)
  assert.equal(filtered.summary.apiCalls, 2)
  assert.equal(filtered.summary.skippedZeroToken, 0)
  assert.deepEqual(filtered.summary.tokens, { prompt: 20, completion: 10, total: 30 })
  assert.equal(filtered.byProject.length, 1)
  assert.equal(filtered.byProject[0].runs, 2)

  const invalidTrigger = buildRunsOverview({
    runs,
    config,
    projects: [],
    input: { range: 'all', trigger: 'nope' as never },
    now
  })
  assert.equal(invalidTrigger.runs.length, 2)
})

test('buildRunsOverview reports normalized schedule status with enabled project count and next run', () => {
  const now = new Date(2026, 11, 24, 2, 0, 0, 0)
  const projects = [
    project('a', 'A', { enabled: true }),
    project('b', 'B', { enabled: true, scheduleOverride: { enabled: false } }),
    project('c', 'C', { enabled: false }),
    project('d', 'D', { enabled: true, scheduleOverride: { timeOfDay: '05:00' } }),
    project('e', 'E', { enabled: true, scheduleOverride: null })
  ]
  const config = makeConfig({
    enabled: true,
    frequency: 'daily',
    timeOfDay: '03:00',
    weekday: 1,
    missedRunPolicy: 'catch-up'
  })
  const snapshot = JSON.stringify({ projects, config })
  const overview = buildRunsOverview({ runs: [], config, projects, now })
  assert.deepEqual(overview.scheduleStatus, {
    enabled: true,
    frequency: 'daily',
    timeOfDay: '03:00',
    weekday: 1,
    missedRunPolicy: 'catch-up',
    realtime: DEFAULT_REALTIME_SCHEDULE,
    enabledProjectCount: 3,
    nextRunAt: localIso(2026, 11, 24, 3, 0)
  })

  // Disabled global schedule -> no enabled project count and no next run.
  const disabledConfig = makeConfig({
    enabled: false,
    frequency: 'daily',
    timeOfDay: '03:00'
  })
  const disabled = buildRunsOverview({ runs: [], config: disabledConfig, projects, now })
  assert.deepEqual(disabled.scheduleStatus, {
    enabled: false,
    frequency: 'daily',
    timeOfDay: '03:00',
    weekday: 1,
    missedRunPolicy: 'catch-up',
    realtime: DEFAULT_REALTIME_SCHEDULE,
    enabledProjectCount: 0,
    nextRunAt: null
  })

  // Weekly schedule computes the next target weekday locally.
  const weeklyConfig = makeConfig({
    enabled: true,
    frequency: 'weekly',
    timeOfDay: '04:30',
    weekday: 5,
    missedRunPolicy: 'skip'
  })
  const weekly = buildRunsOverview({ runs: [], config: weeklyConfig, projects: [], now })
  assert.equal(weekly.scheduleStatus.enabledProjectCount, 0)
  assert.equal(weekly.scheduleStatus.nextRunAt, localIso(2026, 11, 25, 4, 30))

  // A missing schedule falls back to DEFAULT_SCHEDULE.
  const missing = buildRunsOverview({
    runs: [],
    config: { ...config, schedule: undefined as unknown as ScheduleConfig },
    projects: [],
    now
  })
  assert.deepEqual(missing.scheduleStatus, {
    ...DEFAULT_SCHEDULE,
    enabledProjectCount: 0,
    nextRunAt: null
  })

  assert.equal(JSON.stringify({ projects, config }), snapshot)
})
