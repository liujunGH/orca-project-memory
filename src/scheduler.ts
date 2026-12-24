// Lightweight local-time scheduler for Project Memory. No Node imports: pure Date math so the
// worker, tests and panels can share it. The worker owns the timer; every decision is a pure
// function of the current time, the effective schedule and the last successful run.
import type {
  GlobalConfig,
  MissedRunPolicy,
  ProjectMeta,
  ProjectScheduleOverride,
  RealtimeScheduleConfig,
  ScheduleConfig,
  ScheduleFrequency
} from './model'

export const DEFAULT_REALTIME_SCHEDULE: RealtimeScheduleConfig = {
  enabled: false,
  minItems: 3,
  idleMinutes: 20,
  cooldownMinutes: 30
}

export const DEFAULT_SCHEDULE: ScheduleConfig = {
  enabled: false,
  frequency: 'daily',
  timeOfDay: '03:00',
  weekday: 1,
  missedRunPolicy: 'catch-up',
  realtime: { ...DEFAULT_REALTIME_SCHEDULE }
}

export const SCHEDULE_GRACE_MS = 15 * 60 * 1000

const DEFAULT_INTERVAL_MS = 60_000
export const DEFAULT_REALTIME_INTERVAL_MS = 2 * 60_000

// Two-digit 24-hour local time, 00:00 through 23:59.
const TIME_OF_DAY_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/

function validFrequency(value: unknown): value is ScheduleFrequency {
  return value === 'daily' || value === 'every-2-days' || value === 'weekly'
}

function validMissedRunPolicy(value: unknown): value is MissedRunPolicy {
  return value === 'catch-up' || value === 'skip'
}

function validTimeOfDay(value: unknown): value is string {
  return typeof value === 'string' && TIME_OF_DAY_PATTERN.test(value)
}

function validWeekday(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 6
}

function parseValidTimeOfDay(value: string): { hours: number; minutes: number } | null {
  const match = TIME_OF_DAY_PATTERN.exec(value)
  if (!match) return null
  return { hours: Number(match[1]), minutes: Number(match[2]) }
}

export function parseTimeOfDay(value: string | undefined | null): { hours: number; minutes: number } {
  const parsed = typeof value === 'string' ? parseValidTimeOfDay(value) : null
  if (parsed) return parsed
  return parseValidTimeOfDay(DEFAULT_SCHEDULE.timeOfDay) ?? { hours: 0, minutes: 0 }
}

function clampedInt(value: unknown, min: number, max: number, fallback: number): number {
  const numeric =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim()
        ? Number(value)
        : Number.NaN
  if (!Number.isFinite(numeric)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(numeric)))
}

export function normalizeRealtimeSchedule(
  input: Partial<RealtimeScheduleConfig> | null | undefined,
  base?: RealtimeScheduleConfig
): RealtimeScheduleConfig {
  const source = (input ?? {}) as Partial<Record<keyof RealtimeScheduleConfig, unknown>>
  const fallback = base ?? DEFAULT_REALTIME_SCHEDULE
  const rawEnabled = source.enabled
  const enabled =
    rawEnabled === undefined || rawEnabled === null ? Boolean(fallback.enabled) : Boolean(rawEnabled)
  const minItems = clampedInt(source.minItems, 1, 20, fallback.minItems)
  const idleMinutes = clampedInt(source.idleMinutes, 5, 180, fallback.idleMinutes)
  const cooldownMinutes = clampedInt(source.cooldownMinutes, 5, 360, fallback.cooldownMinutes)
  return { enabled, minItems, idleMinutes, cooldownMinutes }
}

/** Normalize only the fields explicitly present in a project override, keeping inheritance intact. */
export function normalizeRealtimeOverride(input: unknown): Partial<RealtimeScheduleConfig> | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined
  const source = input as Record<string, unknown>
  const out: Partial<RealtimeScheduleConfig> = {}
  if (typeof source.enabled === 'boolean') out.enabled = source.enabled
  const normalized = normalizeRealtimeSchedule(source as Partial<RealtimeScheduleConfig>)
  for (const key of ['minItems', 'idleMinutes', 'cooldownMinutes'] as const) {
    const raw = source[key]
    const numeric =
      typeof raw === 'number'
        ? raw
        : typeof raw === 'string' && raw.trim()
          ? Number(raw)
          : Number.NaN
    if (Number.isFinite(numeric)) out[key] = normalized[key]
  }
  return Object.keys(out).length > 0 ? out : undefined
}

export function normalizeSchedule(
  input: Partial<ScheduleConfig> | null | undefined,
  base?: ScheduleConfig
): ScheduleConfig {
  // Persisted config is untrusted at runtime, so every field is validated before use.
  const source = (input ?? {}) as Partial<Record<keyof ScheduleConfig, unknown>>
  const fallback = base ?? DEFAULT_SCHEDULE

  const rawEnabled = source.enabled
  const fallbackEnabled = typeof fallback.enabled === 'boolean' ? fallback.enabled : DEFAULT_SCHEDULE.enabled
  const enabled = rawEnabled === undefined || rawEnabled === null ? fallbackEnabled : Boolean(rawEnabled)

  const rawFrequency = source.frequency
  const fallbackFrequency = validFrequency(fallback.frequency) ? fallback.frequency : DEFAULT_SCHEDULE.frequency
  const frequency = validFrequency(rawFrequency) ? rawFrequency : fallbackFrequency

  const rawTimeOfDay = source.timeOfDay
  const fallbackTimeOfDay = validTimeOfDay(fallback.timeOfDay) ? fallback.timeOfDay : DEFAULT_SCHEDULE.timeOfDay
  const timeOfDay = validTimeOfDay(rawTimeOfDay) ? rawTimeOfDay : fallbackTimeOfDay

  const rawWeekday = source.weekday
  const fallbackWeekday = validWeekday(fallback.weekday) ? fallback.weekday : DEFAULT_SCHEDULE.weekday
  const weekday = validWeekday(rawWeekday) ? rawWeekday : fallbackWeekday

  const rawPolicy = source.missedRunPolicy
  const fallbackPolicy = validMissedRunPolicy(fallback.missedRunPolicy)
    ? fallback.missedRunPolicy
    : DEFAULT_SCHEDULE.missedRunPolicy
  const missedRunPolicy = validMissedRunPolicy(rawPolicy) ? rawPolicy : fallbackPolicy

  const fallbackRealtime = normalizeRealtimeSchedule(
    (fallback as ScheduleConfig).realtime,
    DEFAULT_REALTIME_SCHEDULE
  )
  const rawRealtime = source.realtime
  const realtime =
    rawRealtime && typeof rawRealtime === 'object' && !Array.isArray(rawRealtime)
      ? normalizeRealtimeSchedule(rawRealtime as Partial<RealtimeScheduleConfig>, fallbackRealtime)
      : fallbackRealtime

  return { enabled, frequency, timeOfDay, weekday, missedRunPolicy, realtime }
}

export function effectiveSchedule(
  global: ScheduleConfig,
  override: ProjectScheduleOverride | null | undefined
): ScheduleConfig {
  const base = normalizeSchedule(global, DEFAULT_SCHEDULE)
  if (!override || typeof override !== 'object') return base
  return normalizeSchedule(override, base)
}

function localDayNumber(year: number, month: number, day: number): number {
  // UTC calendar math keeps the day count immune to local DST shifts.
  return Math.round((Date.UTC(year, month, day) - Date.UTC(2024, 0, 1)) / 86_400_000)
}

export function scheduledSlotAt(now: Date, schedule: ScheduleConfig): Date | null {
  if (!schedule || typeof schedule !== 'object') return null
  if (!now || typeof now.getTime !== 'function' || !Number.isFinite(now.getTime())) return null

  const time = typeof schedule.timeOfDay === 'string' ? parseValidTimeOfDay(schedule.timeOfDay) : null
  if (!time) return null

  const year = now.getFullYear()
  const month = now.getMonth()
  const day = now.getDate()
  const nowMs = now.getTime()
  const at = (dayOffset: number): Date => new Date(year, month, day + dayOffset, time.hours, time.minutes, 0, 0)

  if (schedule.frequency === 'daily') {
    const today = at(0)
    return nowMs >= today.getTime() ? today : at(-1)
  }

  if (schedule.frequency === 'every-2-days') {
    const dayNumber = localDayNumber(year, month, day)
    if (dayNumber % 2 === 0) {
      const today = at(0)
      return nowMs >= today.getTime() ? today : at(-2)
    }
    // Odd days are off days; the most recent scheduled slot is yesterday's.
    return at(-1)
  }

  if (schedule.frequency === 'weekly') {
    if (!validWeekday(schedule.weekday)) return null
    if (now.getDay() === schedule.weekday) {
      const today = at(0)
      if (nowMs >= today.getTime()) return today
    }
    for (let back = 1; back <= 7; back++) {
      const candidate = at(-back)
      if (candidate.getDay() === schedule.weekday) return candidate
    }
    return null
  }

  return null
}

function toTimestamp(value: string | number | Date | null | undefined): number {
  if (value === null || value === undefined) return 0
  if (value instanceof Date) {
    const time = value.getTime()
    return Number.isFinite(time) ? time : 0
  }
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0
  if (typeof value === 'string') {
    const text = value.trim()
    if (!text) return 0
    const parsed = Date.parse(text)
    if (Number.isFinite(parsed)) return parsed
    if (/^-?\d+$/.test(text)) {
      const numeric = Number(text)
      if (Number.isFinite(numeric)) return numeric
    }
    return 0
  }
  return 0
}

function resolveNowDate(value: Date | string | number | undefined): Date {
  if (value instanceof Date) {
    if (Number.isFinite(value.getTime())) return new Date(value.getTime())
    return new Date()
  }
  if (typeof value === 'number') {
    if (Number.isFinite(value)) {
      const parsed = new Date(value)
      if (Number.isFinite(parsed.getTime())) return parsed
    }
    return new Date()
  }
  if (typeof value === 'string') {
    const text = value.trim()
    if (text) {
      const parsed = new Date(text)
      if (Number.isFinite(parsed.getTime())) return parsed
    }
    return new Date()
  }
  return new Date()
}

/**
 * Next scheduled time strictly after `now` in local time, as an ISO string, or null when the
 * schedule is disabled or invalid.
 */
export function computeNextRunAt(
  schedule: ScheduleConfig,
  now?: Date | string | number
): string | null {
  if (!schedule || typeof schedule !== 'object') return null
  const raw = schedule as unknown as Partial<Record<keyof ScheduleConfig, unknown>>
  if (raw.enabled !== true) return null

  const normalized = normalizeSchedule(schedule, DEFAULT_SCHEDULE)
  if (normalized.enabled !== true) return null

  const time = typeof raw.timeOfDay === 'string' ? parseValidTimeOfDay(raw.timeOfDay) : null
  if (!time) return null
  if (raw.frequency !== undefined && !validFrequency(raw.frequency)) return null
  if (normalized.frequency === 'weekly' && !validWeekday(raw.weekday)) return null

  const current = resolveNowDate(now)
  const year = current.getFullYear()
  const month = current.getMonth()
  const day = current.getDate()
  const nowMs = current.getTime()
  const at = (dayOffset: number): Date =>
    new Date(year, month, day + dayOffset, time.hours, time.minutes, 0, 0)

  if (normalized.frequency === 'daily') {
    const today = at(0)
    return (today.getTime() > nowMs ? today : at(1)).toISOString()
  }

  if (normalized.frequency === 'every-2-days') {
    const dayNumber = localDayNumber(year, month, day)
    if (dayNumber % 2 === 0) {
      const today = at(0)
      return (today.getTime() > nowMs ? today : at(2)).toISOString()
    }
    // Odd days are off days; the next scheduled day is tomorrow (an even day).
    return at(1).toISOString()
  }

  if (normalized.frequency === 'weekly') {
    const offset = (normalized.weekday - current.getDay() + 7) % 7
    if (offset === 0) {
      const today = at(0)
      return (today.getTime() > nowMs ? today : at(7)).toISOString()
    }
    return at(offset).toISOString()
  }

  return null
}

export function evaluateSchedule(
  now: Date,
  schedule: ScheduleConfig,
  lastRunAt: string | number | Date | null | undefined,
  options?: { graceMs?: number }
): {
  due: boolean
  slotAt: Date | null
  missed: boolean
  reason: 'disabled' | 'invalid-schedule' | 'not-due' | 'missed-skipped' | 'scheduled' | 'catch-up'
} {
  if (!schedule || !schedule.enabled) {
    return { due: false, slotAt: null, missed: false, reason: 'disabled' }
  }

  const slotAt = scheduledSlotAt(now, schedule)
  if (!slotAt) {
    return { due: false, slotAt: null, missed: false, reason: 'invalid-schedule' }
  }

  const lastMs = toTimestamp(lastRunAt)
  if (lastMs >= slotAt.getTime()) {
    return { due: false, slotAt, missed: false, reason: 'not-due' }
  }

  const graceMs = options?.graceMs ?? SCHEDULE_GRACE_MS
  const missed = now.getTime() - slotAt.getTime() > graceMs
  if (missed) {
    if (schedule.missedRunPolicy === 'skip') {
      return { due: false, slotAt, missed: true, reason: 'missed-skipped' }
    }
    return { due: true, slotAt, missed: true, reason: 'catch-up' }
  }
  return { due: true, slotAt, missed: false, reason: 'scheduled' }
}

export type RealtimeTriggerReason =
  | 'disabled'
  | 'no-items'
  | 'cooldown'
  | 'threshold'
  | 'idle'
  | 'waiting'

export interface RealtimeTriggerInput {
  config?:
    | Partial<RealtimeScheduleConfig>
    | (Partial<ScheduleConfig> & { realtime?: Partial<RealtimeScheduleConfig> })
    | null
  newItemCount?: number | null
  latestItemAt?: string | number | Date | null
  lastAutoRunAt?: string | number | Date | null
  now?: Date | string | number
}

export interface RealtimeTriggerDecision {
  due: boolean
  reason: RealtimeTriggerReason
}

export function evaluateRealtimeTrigger(input: RealtimeTriggerInput): RealtimeTriggerDecision {
  const rawConfig =
    input?.config && typeof input.config === 'object' && !Array.isArray(input.config)
      ? (input.config as Record<string, unknown>)
      : {}
  const nestedRealtime =
    rawConfig.realtime && typeof rawConfig.realtime === 'object' && !Array.isArray(rawConfig.realtime)
      ? (rawConfig.realtime as Partial<RealtimeScheduleConfig>)
      : null
  const config = normalizeRealtimeSchedule(
    nestedRealtime ?? (rawConfig as Partial<RealtimeScheduleConfig>),
    DEFAULT_REALTIME_SCHEDULE
  )
  if (!config.enabled) return { due: false, reason: 'disabled' }
  const count =
    typeof input?.newItemCount === 'number' && Number.isFinite(input.newItemCount)
      ? Math.floor(input.newItemCount)
      : 0
  if (count <= 0) return { due: false, reason: 'no-items' }

  const nowMs = resolveNowDate(input?.now).getTime()
  const lastMs = toTimestamp(input?.lastAutoRunAt)
  if (lastMs > 0 && nowMs - lastMs < config.cooldownMinutes * 60_000) {
    return { due: false, reason: 'cooldown' }
  }
  if (count >= config.minItems) return { due: true, reason: 'threshold' }
  const latestMs = toTimestamp(input?.latestItemAt)
  if (latestMs > 0 && nowMs - latestMs >= config.idleMinutes * 60_000) {
    return { due: true, reason: 'idle' }
  }
  return { due: false, reason: 'waiting' }
}

export interface SchedulerDeps {
  /** Current time; default () => new Date(). */
  now?: () => Date
  loadConfig: () => Promise<GlobalConfig> | GlobalConfig
  loadProjects: () => Promise<ProjectMeta[]> | ProjectMeta[]
  /** Last consolidation run for a project (e.g. watermark.lastConsolidatedAt or project.lastConsolidatedAt). */
  getLastRunAt: (projectId: string) => Promise<string | null | undefined> | string | null | undefined
  /** Run one consolidation. Errors are caught and logged, never thrown from tick(). */
  run: (projectId: string, slotAt: Date, trigger: 'scheduled' | 'catch-up') => Promise<void>
  /** Optional 0-token realtime probe, invoked on the same tick loop at most every realtimeIntervalMs. */
  realtimeProbe?: (projects: ProjectMeta[], config: GlobalConfig, now: Date) => Promise<void> | void
  /** Minimum gap between realtime probes, default 120_000 (2 minutes). */
  realtimeIntervalMs?: number
  /** Poll interval, default 60_000. */
  intervalMs?: number
  setIntervalImpl?: (fn: () => void, ms: number) => unknown
  clearIntervalImpl?: (handle: unknown) => void
  log?: (message: string) => void
}

export interface SchedulerHandle {
  /** Sets the interval (does NOT tick immediately); idempotent. Calls unref() on the timer when available. */
  start(): void
  /** Clears the timer and prevents further ticks/runs; idempotent. */
  stop(): void
  /** One poll iteration; safe to call directly in tests. Sequential across projects. */
  tick(): Promise<void>
  readonly running: boolean
  readonly timer: unknown
}

function defaultSetInterval(fn: () => void, ms: number): unknown {
  return globalThis.setInterval(fn, ms)
}

function defaultClearInterval(handle: unknown): void {
  globalThis.clearInterval(handle as Parameters<typeof globalThis.clearInterval>[0])
}

function unrefTimer(handle: unknown): void {
  if (handle === null || handle === undefined) return
  const candidate = handle as { unref?: () => void }
  if (typeof candidate.unref === 'function') {
    candidate.unref()
  }
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}

export function createScheduler(deps: SchedulerDeps): SchedulerHandle {
  const nowFn = deps.now ?? (() => new Date())
  const intervalMs = deps.intervalMs ?? DEFAULT_INTERVAL_MS
  const realtimeIntervalMs = deps.realtimeIntervalMs ?? DEFAULT_REALTIME_INTERVAL_MS
  const log = deps.log ?? (() => {})
  const setIntervalFn = deps.setIntervalImpl ?? defaultSetInterval
  const clearIntervalFn = deps.clearIntervalImpl ?? defaultClearInterval

  // Slots already attempted per project in this process, so an unchanged lastRunAt does not
  // trigger the same slot twice. A newer slot replaces the entry.
  const attemptedSlots = new Map<string, number>()
  let lastRealtimeProbeMs: number | null = null

  let running = false
  let stopped = false
  let timer: unknown = null
  let hasTimer = false
  let activeTick: Promise<void> | null = null

  function writeLog(message: string): void {
    try {
      log(message)
    } catch {
      // Logging must never take the scheduler down.
    }
  }

  async function runTick(): Promise<void> {
    if (stopped) return

    let config: GlobalConfig | null = null
    try {
      config = await deps.loadConfig()
    } catch (error) {
      writeLog(`[project-memory] scheduler: loadConfig failed: ${errorText(error)}`)
      return
    }
    if (!config) return
    const scheduleEnabled = Boolean(config.schedule && config.schedule.enabled)
    if (!scheduleEnabled && !deps.realtimeProbe) return
    if (stopped) return

    let projects: ProjectMeta[] = []
    try {
      projects = await deps.loadProjects()
    } catch (error) {
      writeLog(`[project-memory] scheduler: loadProjects failed: ${errorText(error)}`)
      return
    }
    if (!Array.isArray(projects)) return

    if (scheduleEnabled) {
      const globalSchedule = config.schedule
      for (const project of projects) {
        if (stopped) return
        if (!project || project.enabled === false) continue
        if (project.scheduleOverride?.enabled === false) continue

        const schedule = effectiveSchedule(globalSchedule, project.scheduleOverride)
        if (!schedule.enabled) continue

        let lastRunAt: string | number | Date | null | undefined
        try {
          lastRunAt = await deps.getLastRunAt(project.id)
        } catch (error) {
          writeLog(`[project-memory] scheduler: getLastRunAt failed for ${project.id}: ${errorText(error)}`)
          lastRunAt = null
        }
        if (lastRunAt === null || lastRunAt === undefined) {
          lastRunAt = project.lastConsolidatedAt ?? null
        }

        let currentNow: Date | null = null
        try {
          currentNow = nowFn()
        } catch (error) {
          writeLog(`[project-memory] scheduler: now() failed: ${errorText(error)}`)
          return
        }
        if (!currentNow) return

        const { due, slotAt, missed, reason } = evaluateSchedule(currentNow, schedule, lastRunAt)
        if (!due || !slotAt) continue

        const slotMs = slotAt.getTime()
        if (attemptedSlots.get(project.id) === slotMs) continue
        // Record before awaiting so a failure is not retried for the same slot in this process.
        attemptedSlots.set(project.id, slotMs)

        if (stopped) return
        const trigger: 'scheduled' | 'catch-up' = missed || reason === 'catch-up' ? 'catch-up' : 'scheduled'
        try {
          await deps.run(project.id, slotAt, trigger)
        } catch (error) {
          writeLog(`[project-memory] scheduler: consolidation failed for ${project.id}: ${errorText(error)}`)
        }
      }
    }

    if (deps.realtimeProbe && !stopped) {
      let realtimeNow: Date | null = null
      try {
        realtimeNow = nowFn()
      } catch (error) {
        writeLog(`[project-memory] scheduler: now() failed: ${errorText(error)}`)
        return
      }
      if (realtimeNow) {
        const nowMs = realtimeNow.getTime()
        if (
          lastRealtimeProbeMs === null ||
          nowMs - lastRealtimeProbeMs >= realtimeIntervalMs
        ) {
          lastRealtimeProbeMs = nowMs
          try {
            await deps.realtimeProbe(projects, config, realtimeNow)
          } catch (error) {
            writeLog(`[project-memory] scheduler: realtime probe failed: ${errorText(error)}`)
          }
        }
      }
    }
  }

  function tick(): Promise<void> {
    if (activeTick) return activeTick
    if (stopped) return Promise.resolve()
    const task = Promise.resolve()
      .then(() => runTick())
      .catch((error) => {
        writeLog(`[project-memory] scheduler: tick failed: ${errorText(error)}`)
      })
      .finally(() => {
        activeTick = null
      })
    activeTick = task
    return task
  }

  function start(): void {
    if (running) return
    stopped = false
    const handle = setIntervalFn(() => {
      void tick()
    }, intervalMs)
    timer = handle
    hasTimer = true
    running = true
    unrefTimer(handle)
  }

  function stop(): void {
    if (hasTimer) {
      clearIntervalFn(timer)
      hasTimer = false
    }
    timer = null
    running = false
    stopped = true
  }

  return {
    start,
    stop,
    tick,
    get running(): boolean {
      return running
    },
    get timer(): unknown {
      return timer
    }
  }
}

export function startScheduler(deps: SchedulerDeps): SchedulerHandle {
  const handle = createScheduler(deps)
  handle.start()
  return handle
}
