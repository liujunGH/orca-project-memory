// Pure aggregation over the shared global run history: range filtering, summaries, per-project
// usage and schedule status. No Node imports so it can be reused from tests and panels.
import type {
  GlobalConfig,
  GlobalRunRecord,
  GlobalRunTrigger,
  ProjectMeta,
  ProjectRunsUsage,
  RunTriggerFilter,
  RunsOverviewInput,
  RunsOverviewResponse,
  RunsRange,
  RunsScheduleStatus,
  RunsSummary,
  TokenUsage
} from './model'
import {
  DEFAULT_SCHEDULE,
  computeNextRunAt,
  effectiveSchedule,
  normalizeSchedule
} from './scheduler'

function isValidRange(value: unknown): value is RunsRange {
  return value === 'today' || value === '7d' || value === 'all'
}

function isValidTrigger(value: unknown): value is GlobalRunTrigger {
  return (
    value === 'scheduled' ||
    value === 'catch-up' ||
    value === 'debounce' ||
    value === 'manual' ||
    value === 'preview'
  )
}

function runTimestamp(run: GlobalRunRecord): number | null {
  if (!run || typeof run !== 'object') return null
  if (typeof run.ranAt !== 'string' || !run.ranAt.trim()) return null
  const time = Date.parse(run.ranAt)
  return Number.isNaN(time) ? null : time
}

function finiteNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

export function buildRunsOverview(input: {
  runs: GlobalRunRecord[]
  config: GlobalConfig
  projects: ProjectMeta[]
  input?: RunsOverviewInput | null
  now?: Date
}): RunsOverviewResponse {
  const rawNow = input?.now
  const now = rawNow instanceof Date && Number.isFinite(rawNow.getTime()) ? rawNow : new Date()
  const rawRuns = Array.isArray(input?.runs) ? input.runs : []
  const projects = Array.isArray(input?.projects) ? input.projects : []

  const filterInput: RunsOverviewInput = input?.input ?? {}
  const range: RunsRange = isValidRange(filterInput.range) ? filterInput.range : 'all'

  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const rollingStart = now.getTime() - 7 * 86_400_000

  // Sort newest first with a stable tie-break on the original order, dropping invalid dates.
  const sorted = rawRuns
    .map((run, index) => ({ run, index, time: runTimestamp(run) }))
    .filter((entry): entry is { run: GlobalRunRecord; index: number; time: number } => entry.time !== null)
    .sort((a, b) => {
      if (b.time !== a.time) return b.time - a.time
      return a.index - b.index
    })

  const rangeRuns = sorted
    .filter((entry) => {
      if (range === 'today') return entry.time >= todayStart
      if (range === '7d') return entry.time >= rollingStart
      return true
    })
    .map((entry) => entry.run)

  // Summary and per-project usage cover every run in range, ignoring the project/trigger filters.
  const tokens: TokenUsage = { prompt: 0, completion: 0, total: 0 }
  let apiCalls = 0
  let skippedZeroToken = 0
  let failedRuns = 0
  let cliUnmeasuredCalls = 0
  let durationSum = 0
  let durationCount = 0

  for (const run of rangeRuns) {
    const skipped = run.status === 'skipped'
    if (!skipped) {
      apiCalls += 1
      if (typeof run.durationMs === 'number' && Number.isFinite(run.durationMs)) {
        durationSum += run.durationMs
        durationCount += 1
      }
    } else {
      skippedZeroToken += 1
    }
    if (run.status === 'error') failedRuns += 1
    if (run.mode === 'agent-cli' && !skipped && run.tokens === null) cliUnmeasuredCalls += 1
    if (run.tokens) {
      tokens.prompt += finiteNumber(run.tokens.prompt)
      tokens.completion += finiteNumber(run.tokens.completion)
      tokens.total += finiteNumber(run.tokens.total)
    }
  }

  const summary: RunsSummary = {
    totalRuns: rangeRuns.length,
    apiCalls,
    skippedZeroToken,
    failedRuns,
    tokens,
    cliUnmeasuredCalls,
    avgDurationMs: durationCount > 0 ? Math.round(durationSum / durationCount) : 0
  }

  const projectNames = new Map<string, string>()
  for (const project of projects) {
    if (!project || typeof project.id !== 'string' || !project.id) continue
    if (typeof project.name === 'string' && project.name.trim() && !projectNames.has(project.id)) {
      projectNames.set(project.id, project.name.trim())
    }
  }

  interface UsageAccumulator {
    projectId: string
    firstRunName: string
    runs: number
    apiCalls: number
    skipped: number
    totalTokens: number
    order: number
  }
  const usage = new Map<string, UsageAccumulator>()
  for (const run of rangeRuns) {
    if (typeof run.projectId !== 'string' || !run.projectId) continue
    let entry = usage.get(run.projectId)
    if (!entry) {
      entry = {
        projectId: run.projectId,
        firstRunName: typeof run.projectName === 'string' ? run.projectName : '',
        runs: 0,
        apiCalls: 0,
        skipped: 0,
        totalTokens: 0,
        order: usage.size
      }
      usage.set(run.projectId, entry)
    }
    entry.runs += 1
    if (run.status === 'skipped') entry.skipped += 1
    else entry.apiCalls += 1
    if (run.tokens) entry.totalTokens += finiteNumber(run.tokens.total)
  }

  const byProject: ProjectRunsUsage[] = [...usage.values()]
    .map((entry) => ({
      projectId: entry.projectId,
      projectName:
        projectNames.get(entry.projectId) || entry.firstRunName || entry.projectId,
      runs: entry.runs,
      apiCalls: entry.apiCalls,
      skipped: entry.skipped,
      totalTokens: entry.totalTokens,
      order: entry.order
    }))
    .sort((a, b) => {
      if (b.totalTokens !== a.totalTokens) return b.totalTokens - a.totalTokens
      if (b.runs !== a.runs) return b.runs - a.runs
      const byName = compareStrings(a.projectName, b.projectName)
      if (byName !== 0) return byName
      const byId = compareStrings(a.projectId, b.projectId)
      if (byId !== 0) return byId
      return a.order - b.order
    })
    .map(({ order: _order, ...usageEntry }) => usageEntry)

  const projectFilter =
    typeof filterInput.projectId === 'string' && filterInput.projectId.trim()
      ? filterInput.projectId
      : null
  const triggerFilter: RunTriggerFilter =
    filterInput.trigger === 'all' || isValidTrigger(filterInput.trigger) ? filterInput.trigger : 'all'
  const runs = rangeRuns.filter((run) => {
    if (projectFilter !== null && run.projectId !== projectFilter) return false
    if (triggerFilter !== 'all' && run.trigger !== triggerFilter) return false
    return true
  })

  const globalSchedule = normalizeSchedule(input?.config?.schedule, DEFAULT_SCHEDULE)
  let enabledProjectCount = 0
  if (globalSchedule.enabled) {
    for (const project of projects) {
      if (!project || project.enabled !== true) continue
      if (effectiveSchedule(globalSchedule, project.scheduleOverride).enabled) {
        enabledProjectCount += 1
      }
    }
  }
  const scheduleStatus: RunsScheduleStatus = {
    ...globalSchedule,
    enabledProjectCount,
    nextRunAt: computeNextRunAt(globalSchedule, now)
  }

  return { range, summary, scheduleStatus, byProject, runs }
}
