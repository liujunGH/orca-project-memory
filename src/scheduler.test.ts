// Pure local-time schedule decisions and the worker's timer loop.
import { assert, test } from 'orca/testing'
import type { GlobalConfig, ProjectMeta, ProjectScheduleOverride, ScheduleConfig } from './model'
import {
  DEFAULT_REALTIME_SCHEDULE,
  DEFAULT_SCHEDULE,
  SCHEDULE_GRACE_MS,
  computeNextRunAt,
  createScheduler,
  effectiveSchedule,
  evaluateRealtimeTrigger,
  evaluateSchedule,
  normalizeRealtimeSchedule,
  normalizeSchedule,
  parseTimeOfDay,
  scheduledSlotAt,
  startScheduler
} from './scheduler'

// Months are zero-based, matching Date constructors. All dates are local time so the tests
// behave the same in any machine timezone.
function at(year: number, month: number, day: number, hours = 0, minutes = 0, seconds = 0, ms = 0): Date {
  return new Date(year, month, day, hours, minutes, seconds, ms)
}

function localIso(year: number, month: number, day: number, hours = 0, minutes = 0): string {
  return at(year, month, day, hours, minutes).toISOString()
}

function schedule(overrides: Partial<ScheduleConfig> = {}): ScheduleConfig {
  return { ...DEFAULT_SCHEDULE, enabled: true, ...overrides }
}

function daily(overrides: Partial<ScheduleConfig> = {}): ScheduleConfig {
  return schedule({ frequency: 'daily', timeOfDay: '03:00', ...overrides })
}

function loose(value: Record<string, unknown>): Partial<ScheduleConfig> {
  return value as unknown as Partial<ScheduleConfig>
}

function config(scheduleOverrides: Partial<ScheduleConfig> = {}): GlobalConfig {
  return {
    version: 1,
    extractionRules: 'keep project facts',
    execution: {
      mode: 'openai-http',
      baseUrl: 'https://example.invalid/v1',
      model: 'test-model',
      agent: '',
      timeoutMs: 1000
    },
    schedule: schedule(scheduleOverrides),
    collector: {},
    maxNotes: 0,
    updatedAt: localIso(2026, 11, 24)
  }
}

function project(id: string, overrides: Partial<ProjectMeta> = {}): ProjectMeta {
  return {
    id,
    name: id,
    path: `/workspace/${id}`,
    worktreePaths: [],
    createdAt: localIso(2026, 0, 1),
    updatedAt: localIso(2026, 0, 1),
    enabled: true,
    rulesOverride: null,
    scheduleOverride: null,
    modelOverride: null,
    maxNotes: null,
    lastConsolidatedAt: null,
    ...overrides
  }
}

test('DEFAULT_SCHEDULE and SCHEDULE_GRACE_MS expose the documented defaults', () => {
  assert.deepEqual(DEFAULT_SCHEDULE, {
    enabled: false,
    frequency: 'daily',
    timeOfDay: '03:00',
    weekday: 1,
    missedRunPolicy: 'catch-up',
    realtime: DEFAULT_REALTIME_SCHEDULE
  })
  assert.deepEqual(DEFAULT_REALTIME_SCHEDULE, {
    enabled: false,
    minItems: 3,
    idleMinutes: 20,
    cooldownMinutes: 30
  })
  assert.equal(SCHEDULE_GRACE_MS, 15 * 60 * 1000)
})

test('normalizeSchedule fills in defaults and copies the base', () => {
  assert.deepEqual(normalizeSchedule(undefined), DEFAULT_SCHEDULE)
  assert.deepEqual(normalizeSchedule(null), DEFAULT_SCHEDULE)
  assert.deepEqual(normalizeSchedule({}), DEFAULT_SCHEDULE)

  const base: ScheduleConfig = {
    enabled: true,
    frequency: 'weekly',
    timeOfDay: '05:30',
    weekday: 0,
    missedRunPolicy: 'skip',
    realtime: { ...DEFAULT_REALTIME_SCHEDULE }
  }
  assert.deepEqual(normalizeSchedule({ enabled: false }, base), { ...base, enabled: false })
  assert.deepEqual(normalizeSchedule({}, base), base)
})

test('normalizeSchedule coerces booleans', () => {
  assert.equal(normalizeSchedule(loose({ enabled: 1 })).enabled, true)
  assert.equal(normalizeSchedule(loose({ enabled: 'yes' })).enabled, true)
  assert.equal(normalizeSchedule(loose({ enabled: 0 })).enabled, false)
  assert.equal(normalizeSchedule(loose({ enabled: '' })).enabled, false)
})

test('normalizeSchedule rejects invalid values in favor of base or defaults', () => {
  const base: ScheduleConfig = {
    enabled: true,
    frequency: 'weekly',
    timeOfDay: '05:30',
    weekday: 0,
    missedRunPolicy: 'skip',
    realtime: { ...DEFAULT_REALTIME_SCHEDULE }
  }
  const invalid = loose({
    frequency: 'monthly',
    timeOfDay: '24:00',
    weekday: 7,
    missedRunPolicy: 'ignore'
  })
  assert.deepEqual(normalizeSchedule(invalid), DEFAULT_SCHEDULE)
  assert.deepEqual(normalizeSchedule(invalid, base), base)

  assert.deepEqual(normalizeSchedule(loose({ timeOfDay: '3:00' }), base), base)
  assert.deepEqual(normalizeSchedule(loose({ timeOfDay: '23:60' }), base), base)
  assert.deepEqual(normalizeSchedule(loose({ timeOfDay: 'abc' }), base), base)
  assert.deepEqual(normalizeSchedule(loose({ weekday: 1.5 }), base), base)
  assert.deepEqual(normalizeSchedule(loose({ weekday: -1 }), base), base)
  assert.deepEqual(normalizeSchedule(loose({ frequency: 'hourly' }), base), base)
  assert.deepEqual(normalizeSchedule(loose({ missedRunPolicy: 'later' }), base), base)

  assert.deepEqual(
    normalizeSchedule(
      {
        enabled: false,
        frequency: 'every-2-days',
        timeOfDay: '00:00',
        weekday: 6,
        missedRunPolicy: 'catch-up'
      },
      base
    ),
    {
      enabled: false,
      frequency: 'every-2-days',
      timeOfDay: '00:00',
      weekday: 6,
      missedRunPolicy: 'catch-up',
      realtime: { ...DEFAULT_REALTIME_SCHEDULE }
    }
  )
  assert.deepEqual(normalizeSchedule({ timeOfDay: '23:59', weekday: 0 }, base), {
    ...base,
    timeOfDay: '23:59'
  })
})

test('effectiveSchedule merges only defined project override fields over the global schedule', () => {
  const global: ScheduleConfig = {
    enabled: true,
    frequency: 'daily',
    timeOfDay: '03:00',
    weekday: 1,
    missedRunPolicy: 'catch-up',
    realtime: { ...DEFAULT_REALTIME_SCHEDULE }
  }
  assert.deepEqual(effectiveSchedule(global, null), global)
  assert.deepEqual(effectiveSchedule(global, undefined), global)
  assert.deepEqual(effectiveSchedule(global, {}), global)
  assert.deepEqual(effectiveSchedule(global, { enabled: false }), { ...global, enabled: false })
  assert.deepEqual(effectiveSchedule(global, { missedRunPolicy: 'skip' }), { ...global, missedRunPolicy: 'skip' })
  assert.deepEqual(effectiveSchedule(global, { frequency: 'weekly', weekday: 0, timeOfDay: '22:15' }), {
    enabled: true,
    frequency: 'weekly',
    timeOfDay: '22:15',
    weekday: 0,
    missedRunPolicy: 'catch-up',
    realtime: { ...DEFAULT_REALTIME_SCHEDULE }
  })

  const invalidOverride = {
    frequency: 'hourly',
    timeOfDay: '25:00',
    weekday: 9,
    missedRunPolicy: 'later'
  } as unknown as ProjectScheduleOverride
  assert.deepEqual(effectiveSchedule(global, invalidOverride), global)
})

test('parseTimeOfDay parses HH:MM and falls back to the default time', () => {
  assert.deepEqual(parseTimeOfDay('00:00'), { hours: 0, minutes: 0 })
  assert.deepEqual(parseTimeOfDay('03:05'), { hours: 3, minutes: 5 })
  assert.deepEqual(parseTimeOfDay('23:59'), { hours: 23, minutes: 59 })
  assert.deepEqual(parseTimeOfDay('24:00'), { hours: 3, minutes: 0 })
  assert.deepEqual(parseTimeOfDay('3:00'), { hours: 3, minutes: 0 })
  assert.deepEqual(parseTimeOfDay('bad'), { hours: 3, minutes: 0 })
  assert.deepEqual(parseTimeOfDay(undefined), { hours: 3, minutes: 0 })
  assert.deepEqual(parseTimeOfDay(null), { hours: 3, minutes: 0 })
})

test('scheduledSlotAt daily picks today or yesterday at the local time', () => {
  const dailySchedule = daily()
  assert.equal(scheduledSlotAt(at(2026, 11, 24, 2, 59), dailySchedule)?.getTime(), at(2026, 11, 23, 3, 0).getTime())
  assert.equal(scheduledSlotAt(at(2026, 11, 24, 3, 0), dailySchedule)?.getTime(), at(2026, 11, 24, 3, 0).getTime())
  assert.equal(
    scheduledSlotAt(at(2026, 11, 24, 3, 0, 0, 1), dailySchedule)?.getTime(),
    at(2026, 11, 24, 3, 0).getTime()
  )
  assert.equal(scheduledSlotAt(at(2026, 11, 24, 23, 59), dailySchedule)?.getTime(), at(2026, 11, 24, 3, 0).getTime())
  // Year boundary.
  assert.equal(scheduledSlotAt(at(2026, 0, 1, 2, 0), dailySchedule)?.getTime(), at(2025, 11, 31, 3, 0).getTime())

  const evening = daily({ timeOfDay: '18:45' })
  assert.equal(scheduledSlotAt(at(2026, 11, 24, 18, 44), evening)?.getTime(), at(2026, 11, 23, 18, 45).getTime())
  assert.equal(scheduledSlotAt(at(2026, 11, 24, 18, 45), evening)?.getTime(), at(2026, 11, 24, 18, 45).getTime())
})

test('scheduledSlotAt every-2-days anchors even local days at 2024-01-01', () => {
  const every2 = schedule({ frequency: 'every-2-days', timeOfDay: '03:00' })
  // 2026-12-24 is day 1088 (even) and a scheduled day.
  assert.equal(scheduledSlotAt(at(2026, 11, 24, 3, 0), every2)?.getTime(), at(2026, 11, 24, 3, 0).getTime())
  assert.equal(scheduledSlotAt(at(2026, 11, 24, 12, 0), every2)?.getTime(), at(2026, 11, 24, 3, 0).getTime())
  // Before today's time on an even day: two days back.
  assert.equal(scheduledSlotAt(at(2026, 11, 24, 2, 59), every2)?.getTime(), at(2026, 11, 22, 3, 0).getTime())
  // Odd days (2026-12-25 is day 1089, 2026-12-23 is day 1087) point at yesterday.
  assert.equal(scheduledSlotAt(at(2026, 11, 25, 10, 0), every2)?.getTime(), at(2026, 11, 24, 3, 0).getTime())
  assert.equal(scheduledSlotAt(at(2026, 11, 25, 1, 0), every2)?.getTime(), at(2026, 11, 24, 3, 0).getTime())
  assert.equal(scheduledSlotAt(at(2026, 11, 23, 1, 0), every2)?.getTime(), at(2026, 11, 22, 3, 0).getTime())
  // Across a month boundary: 2026-01-01 is day 731 (odd), 2025-12-31 is day 730 (even).
  assert.equal(scheduledSlotAt(at(2026, 0, 1, 4, 0), every2)?.getTime(), at(2025, 11, 31, 3, 0).getTime())
  // Anchor day: 2024-01-01 is day 0 (even).
  assert.equal(scheduledSlotAt(at(2024, 0, 1, 3, 0), every2)?.getTime(), at(2024, 0, 1, 3, 0).getTime())
  assert.equal(scheduledSlotAt(at(2024, 0, 1, 2, 59), every2)?.getTime(), at(2023, 11, 30, 3, 0).getTime())

  const afternoon = schedule({ frequency: 'every-2-days', timeOfDay: '14:30' })
  assert.equal(scheduledSlotAt(at(2026, 11, 24, 14, 29), afternoon)?.getTime(), at(2026, 11, 22, 14, 30).getTime())
  assert.equal(scheduledSlotAt(at(2026, 11, 24, 14, 30), afternoon)?.getTime(), at(2026, 11, 24, 14, 30).getTime())
})

test('scheduledSlotAt weekly walks back to the configured weekday', () => {
  // 2026-12-24 is Thursday (4).
  const thursday = schedule({ frequency: 'weekly', timeOfDay: '03:00', weekday: 4 })
  assert.equal(scheduledSlotAt(at(2026, 11, 24, 3, 0), thursday)?.getTime(), at(2026, 11, 24, 3, 0).getTime())
  assert.equal(scheduledSlotAt(at(2026, 11, 24, 2, 59), thursday)?.getTime(), at(2026, 11, 17, 3, 0).getTime())

  // Sunday is weekday 0: 2026-12-27 is a Sunday, 2026-12-20 is the Sunday before.
  const sunday = schedule({ frequency: 'weekly', timeOfDay: '03:00', weekday: 0 })
  assert.equal(scheduledSlotAt(at(2026, 11, 27, 2, 59), sunday)?.getTime(), at(2026, 11, 20, 3, 0).getTime())
  assert.equal(scheduledSlotAt(at(2026, 11, 27, 3, 0), sunday)?.getTime(), at(2026, 11, 27, 3, 0).getTime())
  assert.equal(scheduledSlotAt(at(2026, 11, 24, 9, 0), sunday)?.getTime(), at(2026, 11, 20, 3, 0).getTime())

  // Wrap across a month/year boundary: 2026-01-01 is Thursday, the Saturday before is 2025-12-27.
  const saturday = schedule({ frequency: 'weekly', timeOfDay: '23:30', weekday: 6 })
  assert.equal(scheduledSlotAt(at(2026, 0, 1, 12, 0), saturday)?.getTime(), at(2025, 11, 27, 23, 30).getTime())
})

test('scheduledSlotAt returns null for invalid schedules', () => {
  const now = at(2026, 11, 24, 3, 0)
  assert.equal(scheduledSlotAt(now, { ...daily(), frequency: 'hourly' as unknown as ScheduleConfig['frequency'] }), null)
  assert.equal(scheduledSlotAt(now, { ...daily(), timeOfDay: '24:00' }), null)
  assert.equal(scheduledSlotAt(now, { ...daily(), frequency: 'weekly', weekday: 7 }), null)
  assert.equal(scheduledSlotAt(now, { ...daily(), frequency: 'weekly', weekday: 1.5 }), null)
  assert.equal(scheduledSlotAt(now, { ...daily(), frequency: 'weekly', weekday: 0 })?.getDay(), 0)
})

test('evaluateSchedule reports disabled and invalid schedules', () => {
  const now = at(2026, 11, 24, 3, 0)
  assert.deepEqual(evaluateSchedule(now, { ...daily(), enabled: false }, null), {
    due: false,
    slotAt: null,
    missed: false,
    reason: 'disabled'
  })
  assert.deepEqual(
    evaluateSchedule(now, { ...daily(), frequency: 'hourly' as unknown as ScheduleConfig['frequency'] }, null),
    { due: false, slotAt: null, missed: false, reason: 'invalid-schedule' }
  )
  assert.deepEqual(evaluateSchedule(now, { ...daily(), timeOfDay: '24:00' }, null), {
    due: false,
    slotAt: null,
    missed: false,
    reason: 'invalid-schedule'
  })
})

test('evaluateSchedule daily uses the slot around the current time and the grace window', () => {
  const dailySchedule = daily()
  const todaySlot = at(2026, 11, 24, 3, 0)
  const yesterdaySlot = at(2026, 11, 23, 3, 0)

  // Exact slot time with no previous run: on time.
  assert.deepEqual(evaluateSchedule(at(2026, 11, 24, 3, 0), dailySchedule, null), {
    due: true,
    slotAt: todaySlot,
    missed: false,
    reason: 'scheduled'
  })

  // A run at the slot (string, number or Date) means not due.
  assert.deepEqual(evaluateSchedule(at(2026, 11, 24, 10, 0), dailySchedule, localIso(2026, 11, 24, 3, 0)), {
    due: false,
    slotAt: todaySlot,
    missed: false,
    reason: 'not-due'
  })
  assert.equal(evaluateSchedule(at(2026, 11, 24, 10, 0), dailySchedule, todaySlot.getTime()).reason, 'not-due')
  assert.equal(evaluateSchedule(at(2026, 11, 24, 10, 0), dailySchedule, todaySlot).reason, 'not-due')
  assert.equal(evaluateSchedule(at(2026, 11, 24, 3, 5), dailySchedule, at(2026, 11, 24, 4, 0)).reason, 'not-due')

  // Before today's time: the slot is yesterday's, already covered by yesterday's run.
  assert.equal(evaluateSchedule(at(2026, 11, 24, 2, 59), dailySchedule, yesterdaySlot.getTime()).reason, 'not-due')
  // Before today's time with yesterday's slot never run: catch-up for yesterday.
  assert.deepEqual(evaluateSchedule(at(2026, 11, 24, 2, 59), dailySchedule, null), {
    due: true,
    slotAt: yesterdaySlot,
    missed: true,
    reason: 'catch-up'
  })

  // After the time with yesterday's run: today's slot is due.
  assert.deepEqual(evaluateSchedule(at(2026, 11, 24, 10, 0), dailySchedule, yesterdaySlot.getTime()), {
    due: true,
    slotAt: todaySlot,
    missed: true,
    reason: 'catch-up'
  })

  // Within and exactly at the 15-minute grace window: still on time.
  assert.deepEqual(evaluateSchedule(at(2026, 11, 24, 3, 10), dailySchedule, yesterdaySlot.getTime()), {
    due: true,
    slotAt: todaySlot,
    missed: false,
    reason: 'scheduled'
  })
  assert.deepEqual(evaluateSchedule(at(2026, 11, 24, 3, 15), dailySchedule, yesterdaySlot.getTime()), {
    due: true,
    slotAt: todaySlot,
    missed: false,
    reason: 'scheduled'
  })
  // One millisecond past the grace window is missed.
  assert.deepEqual(evaluateSchedule(at(2026, 11, 24, 3, 15, 0, 1), dailySchedule, yesterdaySlot.getTime()), {
    due: true,
    slotAt: todaySlot,
    missed: true,
    reason: 'catch-up'
  })
})

test('evaluateSchedule skip policy drops missed slots but keeps on-time ones', () => {
  const skip = daily({ missedRunPolicy: 'skip' })
  const todaySlot = at(2026, 11, 24, 3, 0)
  const oldRun = localIso(2026, 11, 23, 3, 0)

  assert.deepEqual(evaluateSchedule(at(2026, 11, 24, 3, 20), skip, oldRun), {
    due: false,
    slotAt: todaySlot,
    missed: true,
    reason: 'missed-skipped'
  })
  assert.deepEqual(evaluateSchedule(at(2026, 11, 24, 3, 10), skip, oldRun), {
    due: true,
    slotAt: todaySlot,
    missed: false,
    reason: 'scheduled'
  })
})

test('evaluateSchedule honors a custom grace window', () => {
  const skip = daily({ missedRunPolicy: 'skip' })
  const oldRun = localIso(2026, 11, 23, 3, 0)
  const now = at(2026, 11, 24, 3, 20)

  assert.equal(evaluateSchedule(now, skip, oldRun, { graceMs: 30 * 60 * 1000 }).reason, 'scheduled')
  assert.equal(evaluateSchedule(now, skip, oldRun, { graceMs: 10 * 60 * 1000 }).reason, 'missed-skipped')
  assert.equal(evaluateSchedule(now, daily(), oldRun, { graceMs: 30 * 60 * 1000 }).missed, false)
})

test('evaluateSchedule accepts string, number and Date lastRunAt and treats invalid values as never run', () => {
  const dailySchedule = daily()
  const now = at(2026, 11, 24, 3, 5)
  const slot = at(2026, 11, 24, 3, 0)
  const older = at(2026, 11, 23, 3, 0)

  for (const value of [slot.toISOString(), slot.getTime(), slot]) {
    assert.deepEqual(evaluateSchedule(now, dailySchedule, value), {
      due: false,
      slotAt: slot,
      missed: false,
      reason: 'not-due'
    })
  }
  for (const value of [older.toISOString(), older.getTime(), older]) {
    assert.deepEqual(evaluateSchedule(now, dailySchedule, value), {
      due: true,
      slotAt: slot,
      missed: false,
      reason: 'scheduled'
    })
  }

  const invalidValues: (string | number | Date | null | undefined)[] = [
    null,
    undefined,
    '',
    'not-a-date',
    Number.NaN,
    new Date('invalid')
  ]
  for (const value of invalidValues) {
    assert.deepEqual(evaluateSchedule(now, dailySchedule, value), {
      due: true,
      slotAt: slot,
      missed: false,
      reason: 'scheduled'
    })
  }
})

test('evaluateSchedule every-2-days runs on even local days and skips off days', () => {
  const every2 = schedule({ frequency: 'every-2-days', timeOfDay: '03:00' })
  const scheduledSlot = at(2026, 11, 24, 3, 0) // day 1088, even
  const previousRun = localIso(2026, 11, 22, 3, 0)

  // On the scheduled day at the slot time: due.
  assert.deepEqual(evaluateSchedule(scheduledSlot, every2, previousRun), {
    due: true,
    slotAt: scheduledSlot,
    missed: false,
    reason: 'scheduled'
  })

  // On the off day (2026-12-25, day 1089) with yesterday's slot already run: not due.
  assert.deepEqual(evaluateSchedule(at(2026, 11, 25, 10, 0), every2, localIso(2026, 11, 24, 3, 0)), {
    due: false,
    slotAt: scheduledSlot,
    missed: false,
    reason: 'not-due'
  })
  assert.equal(evaluateSchedule(at(2026, 11, 25, 1, 0), every2, localIso(2026, 11, 24, 3, 0)).reason, 'not-due')

  // On the off day with the scheduled day's slot missed: catch-up.
  assert.deepEqual(evaluateSchedule(at(2026, 11, 25, 1, 0), every2, previousRun), {
    due: true,
    slotAt: scheduledSlot,
    missed: true,
    reason: 'catch-up'
  })

  // Skip policy drops the missed slot.
  assert.deepEqual(evaluateSchedule(at(2026, 11, 25, 1, 0), { ...every2, missedRunPolicy: 'skip' }, previousRun), {
    due: false,
    slotAt: scheduledSlot,
    missed: true,
    reason: 'missed-skipped'
  })

  // On the scheduled day before its time, the previous scheduled day is the slot.
  assert.deepEqual(evaluateSchedule(at(2026, 11, 24, 2, 0), every2, localIso(2026, 11, 20, 3, 0)), {
    due: true,
    slotAt: at(2026, 11, 22, 3, 0),
    missed: true,
    reason: 'catch-up'
  })
})

test('evaluateSchedule weekly uses weekday 0 for Sunday and wraps to the previous week', () => {
  const sunday = schedule({ frequency: 'weekly', timeOfDay: '03:00', weekday: 0 })
  const sundaySlot = at(2026, 11, 27, 3, 0)
  const lastWeekSlot = at(2026, 11, 20, 3, 0)

  assert.deepEqual(evaluateSchedule(sundaySlot, sunday, lastWeekSlot.getTime()), {
    due: true,
    slotAt: sundaySlot,
    missed: false,
    reason: 'scheduled'
  })

  // Sunday before the time: the slot is still last week's.
  assert.deepEqual(evaluateSchedule(at(2026, 11, 27, 2, 59), sunday, lastWeekSlot.getTime()), {
    due: false,
    slotAt: lastWeekSlot,
    missed: false,
    reason: 'not-due'
  })

  // Before the time with last week's slot never run: catch-up for last week.
  const before = evaluateSchedule(at(2026, 11, 27, 2, 59), sunday, null)
  assert.equal(before.due, true)
  assert.equal(before.missed, true)
  assert.equal(before.reason, 'catch-up')
  assert.equal(before.slotAt?.getTime(), lastWeekSlot.getTime())

  // Mid-week poll points at the most recent configured weekday (Thursday = 4).
  const thursday = schedule({ frequency: 'weekly', timeOfDay: '03:00', weekday: 4 })
  const thursdaySlot = at(2026, 11, 24, 3, 0)
  assert.deepEqual(evaluateSchedule(at(2026, 11, 24, 3, 5), thursday, lastWeekSlot.getTime()), {
    due: true,
    slotAt: thursdaySlot,
    missed: false,
    reason: 'scheduled'
  })
  assert.equal(evaluateSchedule(at(2026, 11, 24, 3, 30), thursday, lastWeekSlot.getTime()).reason, 'catch-up')

  // Same-day Saturday with a late evening time.
  const saturday = schedule({ frequency: 'weekly', timeOfDay: '23:30', weekday: 6 })
  assert.equal(scheduledSlotAt(at(2026, 11, 26, 23, 30), saturday)?.getTime(), at(2026, 11, 26, 23, 30).getTime())
})

test('normalizeRealtimeSchedule clamps bounds and merges project overrides', () => {
  assert.deepEqual(normalizeRealtimeSchedule(undefined), DEFAULT_REALTIME_SCHEDULE)
  assert.deepEqual(normalizeRealtimeSchedule(null), DEFAULT_REALTIME_SCHEDULE)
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
    normalizeRealtimeSchedule({ minItems: 99, idleMinutes: -5, cooldownMinutes: 999 }),
    { enabled: false, minItems: 20, idleMinutes: 5, cooldownMinutes: 360 }
  )
  assert.deepEqual(
    normalizeRealtimeSchedule({ minItems: '12', idleMinutes: 'abc', cooldownMinutes: '45' }),
    { enabled: false, minItems: 12, idleMinutes: 20, cooldownMinutes: 45 }
  )
  const base = schedule()
  const merged = effectiveSchedule(base, { realtime: { enabled: true, minItems: 5 } })
  assert.deepEqual(merged.realtime, {
    enabled: true,
    minItems: 5,
    idleMinutes: 20,
    cooldownMinutes: 30
  })
  // An unrelated override keeps the global realtime config untouched.
  assert.deepEqual(effectiveSchedule(base, { missedRunPolicy: 'skip' }).realtime, base.realtime)
})

test('evaluateRealtimeTrigger covers disabled, no-items, cooldown, threshold, idle and waiting', () => {
  const now = at(2026, 11, 24, 12, 0)
  const base = { enabled: true, minItems: 3, idleMinutes: 20, cooldownMinutes: 30 }
  const minutesAgo = (n: number): Date => new Date(now.getTime() - n * 60_000)

  assert.deepEqual(
    evaluateRealtimeTrigger({ config: { ...base, enabled: false }, newItemCount: 5, now }),
    { due: false, reason: 'disabled' }
  )
  assert.deepEqual(evaluateRealtimeTrigger({ config: base, newItemCount: 0, now }), {
    due: false,
    reason: 'no-items'
  })
  assert.deepEqual(evaluateRealtimeTrigger({ config: base, newItemCount: -2, now }), {
    due: false,
    reason: 'no-items'
  })
  assert.deepEqual(
    evaluateRealtimeTrigger({
      config: base,
      newItemCount: 5,
      latestItemAt: minutesAgo(120),
      lastAutoRunAt: minutesAgo(29),
      now
    }),
    { due: false, reason: 'cooldown' }
  )
  assert.deepEqual(
    evaluateRealtimeTrigger({
      config: base,
      newItemCount: 3,
      latestItemAt: minutesAgo(1),
      lastAutoRunAt: minutesAgo(30),
      now
    }),
    { due: true, reason: 'threshold' }
  )
  assert.deepEqual(
    evaluateRealtimeTrigger({
      config: base,
      newItemCount: 1,
      latestItemAt: minutesAgo(20),
      lastAutoRunAt: null,
      now
    }),
    { due: true, reason: 'idle' }
  )
  assert.deepEqual(
    evaluateRealtimeTrigger({
      config: base,
      newItemCount: 1,
      latestItemAt: minutesAgo(19),
      now
    }),
    { due: false, reason: 'waiting' }
  )
  assert.deepEqual(
    evaluateRealtimeTrigger({
      config: base,
      newItemCount: 2,
      latestItemAt: 'not-a-date',
      now
    }),
    { due: false, reason: 'waiting' }
  )
  // Also accepts a full ScheduleConfig with nested realtime settings.
  assert.deepEqual(
    evaluateRealtimeTrigger({
      config: daily({ realtime: { ...base, minItems: 2 } }),
      newItemCount: 2,
      now
    }),
    { due: true, reason: 'threshold' }
  )
})

test('createScheduler runs realtimeProbe on the shared tick every two minutes even when schedule is off', async () => {
  let current = at(2026, 11, 24, 12, 0)
  const probes: number[] = []
  const handle = createScheduler({
    now: () => current,
    loadConfig: () => config({ enabled: false }),
    loadProjects: () => [project('a')],
    getLastRunAt: () => null,
    run: async () => {},
    realtimeProbe: (_projects, _cfg, now) => {
      probes.push(now.getTime())
    }
  })

  await handle.tick()
  assert.deepEqual(probes, [current.getTime()])
  current = at(2026, 11, 24, 12, 1)
  await handle.tick()
  assert.equal(probes.length, 1)
  current = at(2026, 11, 24, 12, 2)
  await handle.tick()
  assert.deepEqual(probes, [at(2026, 11, 24, 12, 0).getTime(), current.getTime()])

  const logs: string[] = []
  const failing = createScheduler({
    now: () => current,
    loadConfig: () => config({ enabled: false }),
    loadProjects: () => [project('a')],
    getLastRunAt: () => null,
    run: async () => {},
    realtimeProbe: () => {
      throw new Error('probe boom')
    },
    log: (message) => logs.push(message)
  })
  await failing.tick()
  assert.equal(logs.length, 1)
  assert.match(logs[0] ?? '', /probe boom/)
})

test('createScheduler tick runs due projects sequentially in order', async () => {
  const now = at(2026, 11, 24, 3, 0)
  const events: string[] = []
  const calls: string[] = []
  let active = 0
  let maxActive = 0

  const handle = createScheduler({
    now: () => now,
    loadConfig: () => config(),
    loadProjects: () => [project('a'), project('b'), project('c')],
    getLastRunAt: () => null,
    run: async (projectId, slotAt) => {
      active += 1
      maxActive = Math.max(maxActive, active)
      calls.push(`${projectId}@${slotAt.getTime()}`)
      events.push(`start:${projectId}`)
      await Promise.resolve()
      events.push(`end:${projectId}`)
      active -= 1
    }
  })

  await handle.tick()
  assert.equal(maxActive, 1)
  assert.deepEqual(events, ['start:a', 'end:a', 'start:b', 'end:b', 'start:c', 'end:c'])
  assert.deepEqual(calls, [`a@${now.getTime()}`, `b@${now.getTime()}`, `c@${now.getTime()}`])
})

test('createScheduler tick skips disabled projects and honors project schedule overrides', async () => {
  const now = at(2026, 11, 24, 3, 30)
  const ran: string[] = []
  const handle = createScheduler({
    now: () => now,
    loadConfig: () => config({ frequency: 'daily', timeOfDay: '03:00', missedRunPolicy: 'catch-up' }),
    loadProjects: () => [
      project('disabled', { enabled: false }),
      project('override-off', { scheduleOverride: { enabled: false } }),
      // Time 05:00 is not reached yet at 03:30, so the slot is yesterday 05:00, already run.
      project('override-time', { scheduleOverride: { timeOfDay: '05:00' } }),
      // Thursday (4) at 03:00 is today's slot, missed by 30 minutes -> catch-up.
      project('override-weekly', { scheduleOverride: { frequency: 'weekly', weekday: 4, timeOfDay: '03:00' } }),
      project('plain')
    ],
    getLastRunAt: (projectId) => (projectId === 'override-time' ? localIso(2026, 11, 23, 5, 0) : null),
    run: async (projectId) => {
      ran.push(projectId)
    }
  })

  await handle.tick()
  assert.deepEqual(ran, ['override-weekly', 'plain'])
})

test('createScheduler tick falls back to project.lastConsolidatedAt when getLastRunAt has no value', async () => {
  const now = at(2026, 11, 24, 3, 5)
  const ran: string[] = []
  const handle = createScheduler({
    now: () => now,
    loadConfig: () => config(),
    loadProjects: () => [
      project('stored', { lastConsolidatedAt: localIso(2026, 11, 24, 3, 0) }),
      project('fresh', { lastConsolidatedAt: localIso(2026, 11, 22, 3, 0) }),
      project('stale', { lastConsolidatedAt: localIso(2026, 11, 23, 3, 0) })
    ],
    getLastRunAt: (projectId) => (projectId === 'fresh' ? localIso(2026, 11, 24, 3, 0) : undefined),
    run: async (projectId) => {
      ran.push(projectId)
    }
  })

  await handle.tick()
  assert.deepEqual(ran, ['stale'])
})

test('createScheduler tick does nothing when the global schedule is disabled', async () => {
  let configLoads = 0
  let projectLoads = 0
  let runs = 0
  const handle = createScheduler({
    now: () => at(2026, 11, 24, 3, 0),
    loadConfig: () => {
      configLoads += 1
      return config({ enabled: false })
    },
    loadProjects: () => {
      projectLoads += 1
      return [project('a')]
    },
    getLastRunAt: () => null,
    run: async () => {
      runs += 1
    }
  })

  await handle.tick()
  assert.equal(configLoads, 1)
  assert.equal(projectLoads, 0)
  assert.equal(runs, 0)
})

test('createScheduler tick logs a failed run and continues with later projects', async () => {
  const now = at(2026, 11, 24, 3, 0)
  const logs: string[] = []
  const ran: string[] = []
  const handle = createScheduler({
    now: () => now,
    loadConfig: () => config(),
    loadProjects: () => [project('first'), project('boom'), project('last')],
    getLastRunAt: () => null,
    log: (message) => {
      logs.push(message)
    },
    run: async (projectId) => {
      ran.push(projectId)
      if (projectId === 'boom') throw new Error('consolidation exploded')
    }
  })

  await handle.tick()
  assert.deepEqual(ran, ['first', 'boom', 'last'])
  assert.equal(logs.length, 1)
  assert.match(logs[0] ?? '', /boom/)
  assert.match(logs[0] ?? '', /consolidation exploded/)
})

test('createScheduler tick never throws when dependencies fail', async () => {
  const logs: string[] = []
  const ran: string[] = []
  const shared = {
    loadConfig: () => config(),
    loadProjects: () => [project('a')],
    getLastRunAt: () => null,
    run: async () => {},
    log: (message: string) => {
      logs.push(message)
    }
  }

  await createScheduler({
    ...shared,
    loadConfig: () => {
      throw new Error('config down')
    }
  }).tick()
  await createScheduler({
    ...shared,
    loadProjects: () => {
      throw new Error('projects down')
    }
  }).tick()
  const failingReader = createScheduler({
    ...shared,
    getLastRunAt: () => {
      throw new Error('watermark unreadable')
    },
    run: async (projectId) => {
      ran.push(projectId)
    }
  })
  await failingReader.tick()

  assert.equal(logs.length, 3)
  assert.match(logs[0] ?? '', /config down/)
  assert.match(logs[1] ?? '', /projects down/)
  assert.match(logs[2] ?? '', /watermark unreadable/)
  assert.deepEqual(ran, ['a'])
})

test('createScheduler tick does not retry the same slot in memory and runs the next slot', async () => {
  let current = at(2026, 11, 24, 3, 0)
  const runSlots: number[] = []
  const handle = createScheduler({
    now: () => current,
    loadConfig: () => config(),
    loadProjects: () => [project('a')],
    getLastRunAt: () => null, // still reports no run after consolidation
    run: async (_projectId, slotAt) => {
      runSlots.push(slotAt.getTime())
    }
  })

  await handle.tick()
  await handle.tick()
  assert.deepEqual(runSlots, [at(2026, 11, 24, 3, 0).getTime()])

  current = at(2026, 11, 25, 3, 0)
  await handle.tick()
  assert.deepEqual(runSlots, [at(2026, 11, 24, 3, 0).getTime(), at(2026, 11, 25, 3, 0).getTime()])

  await handle.tick()
  assert.equal(runSlots.length, 2)
})

test('createScheduler tick remembers attempted slots even when run fails', async () => {
  const now = at(2026, 11, 24, 3, 0)
  let attempts = 0
  const logs: string[] = []
  const handle = createScheduler({
    now: () => now,
    loadConfig: () => config(),
    loadProjects: () => [project('a')],
    getLastRunAt: () => null,
    log: (message) => {
      logs.push(message)
    },
    run: async () => {
      attempts += 1
      throw new Error('nope')
    }
  })

  await handle.tick()
  await handle.tick()
  assert.equal(attempts, 1)
  assert.equal(logs.length, 1)
})

test('createScheduler tick does not overlap concurrent calls', async () => {
  const now = at(2026, 11, 24, 3, 0)
  let runCount = 0
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    release = () => resolve()
  })
  const handle = createScheduler({
    now: () => now,
    loadConfig: () => config(),
    loadProjects: () => [project('a')],
    getLastRunAt: () => null,
    run: async () => {
      runCount += 1
      await gate
    }
  })

  const first = handle.tick()
  const second = handle.tick()
  assert.equal(first, second)
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
  assert.equal(runCount, 1)
  release()
  await first
  await second
  assert.equal(runCount, 1)
})

test('createScheduler start and stop manage a fake interval timer', async () => {
  const intervals: { fn: () => void; ms: number }[] = []
  const cleared: unknown[] = []
  const fakeTimer = {
    unrefCalls: 0,
    unref(): void {
      this.unrefCalls += 1
    }
  }
  let loadCalls = 0
  const handle = createScheduler({
    now: () => at(2026, 11, 24, 3, 0),
    loadConfig: () => {
      loadCalls += 1
      return config({ enabled: false })
    },
    loadProjects: () => [],
    getLastRunAt: () => null,
    run: async () => {},
    setIntervalImpl: (fn, ms) => {
      intervals.push({ fn, ms })
      return fakeTimer
    },
    clearIntervalImpl: (timer) => {
      cleared.push(timer)
    }
  })

  assert.equal(handle.running, false)
  assert.equal(handle.timer, null)

  handle.start()
  assert.equal(handle.running, true)
  assert.equal(handle.timer, fakeTimer)
  assert.equal(intervals.length, 1)
  assert.equal(intervals[0].ms, 60_000)
  assert.equal(fakeTimer.unrefCalls, 1)
  assert.equal(loadCalls, 0) // start only sets the interval

  handle.start()
  assert.equal(intervals.length, 1)
  assert.equal(fakeTimer.unrefCalls, 1)

  intervals[0].fn()
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
  assert.equal(loadCalls, 1)

  handle.stop()
  assert.equal(handle.running, false)
  assert.equal(handle.timer, null)
  assert.deepEqual(cleared, [fakeTimer])

  handle.stop()
  assert.deepEqual(cleared, [fakeTimer])

  await handle.tick()
  assert.equal(loadCalls, 1) // tick after stop is a no-op
})

test('createScheduler uses a custom interval and tolerates timers without unref', () => {
  const intervals: number[] = []
  const cleared: unknown[] = []
  const handle = createScheduler({
    loadConfig: () => config(),
    loadProjects: () => [],
    getLastRunAt: () => null,
    run: async () => {},
    intervalMs: 5_000,
    setIntervalImpl: (_fn, ms) => {
      intervals.push(ms)
      return 42
    },
    clearIntervalImpl: (timer) => {
      cleared.push(timer)
    }
  })

  handle.start()
  assert.deepEqual(intervals, [5_000])
  assert.equal(handle.timer, 42)
  handle.stop()
  assert.deepEqual(cleared, [42])
  assert.equal(handle.timer, null)
  assert.equal(handle.running, false)
})

test('createScheduler can restart after stop and tick again', async () => {
  let loadCalls = 0
  const cleared: unknown[] = []
  const handle = createScheduler({
    now: () => at(2026, 11, 24, 3, 0),
    loadConfig: () => {
      loadCalls += 1
      return config({ enabled: false })
    },
    loadProjects: () => [],
    getLastRunAt: () => null,
    run: async () => {},
    setIntervalImpl: () => ({ unref() {} }),
    clearIntervalImpl: (timer) => {
      cleared.push(timer)
    }
  })

  handle.stop()
  await handle.tick()
  assert.equal(loadCalls, 0) // stopped before start: tick is a no-op

  handle.start()
  assert.equal(handle.running, true)
  await handle.tick()
  assert.equal(loadCalls, 1)

  handle.stop()
  await handle.tick()
  assert.equal(loadCalls, 1)

  handle.start()
  await handle.tick()
  assert.equal(loadCalls, 2)
  assert.equal(cleared.length, 1)
  handle.stop()
})

test('startScheduler starts the interval without ticking immediately', async () => {
  const intervals: number[] = []
  let loadCalls = 0
  const timer = { unref() {} }
  const handle = startScheduler({
    now: () => at(2026, 11, 24, 3, 0),
    loadConfig: () => {
      loadCalls += 1
      return config({ enabled: false })
    },
    loadProjects: () => [],
    getLastRunAt: () => null,
    run: async () => {},
    setIntervalImpl: (_fn, ms) => {
      intervals.push(ms)
      return timer
    },
    clearIntervalImpl: () => {}
  })

  assert.equal(handle.running, true)
  assert.equal(handle.timer, timer)
  assert.deepEqual(intervals, [60_000])
  assert.equal(loadCalls, 0)
  handle.stop()
  assert.equal(handle.running, false)
})

test('computeNextRunAt daily picks the next local occurrence strictly after now', () => {
  const dailySchedule = daily()
  assert.equal(computeNextRunAt(dailySchedule, at(2026, 11, 24, 2, 59)), localIso(2026, 11, 24, 3, 0))
  assert.equal(computeNextRunAt(dailySchedule, at(2026, 11, 24, 3, 0)), localIso(2026, 11, 25, 3, 0))
  assert.equal(computeNextRunAt(dailySchedule, at(2026, 11, 24, 3, 0, 0, 1)), localIso(2026, 11, 25, 3, 0))
  assert.equal(computeNextRunAt(dailySchedule, at(2026, 11, 24, 12, 0)), localIso(2026, 11, 25, 3, 0))
  assert.equal(computeNextRunAt(dailySchedule, at(2026, 11, 24, 23, 59)), localIso(2026, 11, 25, 3, 0))
  // Year boundary.
  assert.equal(computeNextRunAt(dailySchedule, at(2026, 0, 1, 2, 0)), localIso(2026, 0, 1, 3, 0))
  assert.equal(computeNextRunAt(dailySchedule, at(2026, 0, 1, 3, 0)), localIso(2026, 0, 2, 3, 0))

  const evening = daily({ timeOfDay: '18:45' })
  assert.equal(computeNextRunAt(evening, at(2026, 11, 24, 18, 44)), localIso(2026, 11, 24, 18, 45))
  assert.equal(computeNextRunAt(evening, at(2026, 11, 24, 18, 45)), localIso(2026, 11, 25, 18, 45))
  // Accepts ISO strings and epoch milliseconds too.
  assert.equal(
    computeNextRunAt(evening, at(2026, 11, 24, 18, 45).toISOString()),
    localIso(2026, 11, 25, 18, 45)
  )
  assert.equal(
    computeNextRunAt(evening, at(2026, 11, 24, 18, 44).getTime()),
    localIso(2026, 11, 24, 18, 45)
  )
  // Invalid/missing now falls back to the current time and still returns a valid ISO instant.
  for (const invalid of ['not-a-date', Number.NaN, '', undefined]) {
    const fallback = computeNextRunAt(evening, invalid as Date | string | number | undefined)
    assert.equal(typeof fallback, 'string')
    assert.equal(Number.isNaN(Date.parse(fallback as string)), false)
  }
  // The returned instant is a local wall-clock time at zero seconds.
  const parsed = new Date(computeNextRunAt(daily({ timeOfDay: '07:30' }), at(2026, 11, 24, 1, 0)) as string)
  assert.equal(parsed.getDate(), 24)
  assert.equal(parsed.getHours(), 7)
  assert.equal(parsed.getMinutes(), 30)
  assert.equal(parsed.getSeconds(), 0)
  assert.equal(parsed.getMilliseconds(), 0)
})

test('computeNextRunAt every-2-days anchors even local days and skips off days', () => {
  const every2 = schedule({ frequency: 'every-2-days', timeOfDay: '03:00' })
  // 2026-12-24 is day 1088 (even).
  assert.equal(computeNextRunAt(every2, at(2026, 11, 24, 2, 59)), localIso(2026, 11, 24, 3, 0))
  assert.equal(computeNextRunAt(every2, at(2026, 11, 24, 3, 0)), localIso(2026, 11, 26, 3, 0))
  assert.equal(computeNextRunAt(every2, at(2026, 11, 24, 12, 0)), localIso(2026, 11, 26, 3, 0))
  // 2026-12-25 is odd (off day): the next scheduled day is 2026-12-26.
  assert.equal(computeNextRunAt(every2, at(2026, 11, 25, 1, 0)), localIso(2026, 11, 26, 3, 0))
  assert.equal(computeNextRunAt(every2, at(2026, 11, 25, 23, 59)), localIso(2026, 11, 26, 3, 0))
  // 2026-12-23 is odd: the next scheduled day is 2026-12-24.
  assert.equal(computeNextRunAt(every2, at(2026, 11, 23, 23, 59)), localIso(2026, 11, 24, 3, 0))
  // Anchor day: 2024-01-01 is day 0 (even).
  assert.equal(computeNextRunAt(every2, at(2024, 0, 1, 2, 59)), localIso(2024, 0, 1, 3, 0))
  assert.equal(computeNextRunAt(every2, at(2024, 0, 1, 3, 0)), localIso(2024, 0, 3, 3, 0))
  // Month boundary: 2026-01-01 is day 731 (odd), 2025-12-31 is even.
  assert.equal(computeNextRunAt(every2, at(2026, 0, 1, 12, 0)), localIso(2026, 0, 2, 3, 0))
})

test('computeNextRunAt weekly targets the next configured weekday', () => {
  // 2026-12-24 is Thursday (4).
  const thursday = schedule({ frequency: 'weekly', timeOfDay: '03:00', weekday: 4 })
  assert.equal(computeNextRunAt(thursday, at(2026, 11, 24, 2, 59)), localIso(2026, 11, 24, 3, 0))
  assert.equal(computeNextRunAt(thursday, at(2026, 11, 24, 3, 0)), localIso(2026, 11, 31, 3, 0))
  assert.equal(computeNextRunAt(thursday, at(2026, 11, 24, 12, 0)), localIso(2026, 11, 31, 3, 0))

  const sunday = schedule({ frequency: 'weekly', timeOfDay: '03:00', weekday: 0 })
  assert.equal(computeNextRunAt(sunday, at(2026, 11, 24, 9, 0)), localIso(2026, 11, 27, 3, 0))
  assert.equal(computeNextRunAt(sunday, at(2026, 11, 27, 2, 59)), localIso(2026, 11, 27, 3, 0))
  assert.equal(computeNextRunAt(sunday, at(2026, 11, 27, 3, 0)), localIso(2027, 0, 3, 3, 0))

  const monday = schedule({ frequency: 'weekly', timeOfDay: '03:00', weekday: 1 })
  assert.equal(computeNextRunAt(monday, at(2026, 11, 24, 9, 0)), localIso(2026, 11, 28, 3, 0))

  const wednesday = schedule({ frequency: 'weekly', timeOfDay: '03:00', weekday: 3 })
  assert.equal(computeNextRunAt(wednesday, at(2026, 11, 24, 9, 0)), localIso(2026, 11, 30, 3, 0))

  const saturday = schedule({ frequency: 'weekly', timeOfDay: '23:30', weekday: 6 })
  assert.equal(computeNextRunAt(saturday, at(2026, 11, 26, 23, 30)), localIso(2027, 0, 2, 23, 30))

  // Wrap into the next year: 2026-12-31 is Thursday, Friday is 2027-01-01.
  const friday = schedule({ frequency: 'weekly', timeOfDay: '03:00', weekday: 5 })
  assert.equal(computeNextRunAt(friday, at(2026, 11, 31, 12, 0)), localIso(2027, 0, 1, 3, 0))
})

test('computeNextRunAt returns null for disabled or invalid schedules', () => {
  const now = at(2026, 11, 24, 2, 0)
  assert.equal(computeNextRunAt({ ...daily(), enabled: false }, now), null)
  assert.equal(computeNextRunAt(DEFAULT_SCHEDULE, now), null)
  assert.equal(computeNextRunAt(undefined as unknown as ScheduleConfig, now), null)
  assert.equal(computeNextRunAt(null as unknown as ScheduleConfig, now), null)
  assert.equal(computeNextRunAt(loose({ enabled: 'yes', timeOfDay: '03:00' }) as ScheduleConfig, now), null)
  assert.equal(computeNextRunAt({ ...daily(), timeOfDay: '24:00' }, now), null)
  assert.equal(computeNextRunAt({ ...daily(), timeOfDay: '3:00' }, now), null)
  assert.equal(computeNextRunAt({ ...daily(), timeOfDay: 'abc' }, now), null)
  assert.equal(computeNextRunAt({ ...daily(), timeOfDay: undefined as unknown as string }, now), null)
  assert.equal(
    computeNextRunAt({ ...daily(), frequency: 'hourly' as ScheduleConfig['frequency'] }, now),
    null
  )
  assert.equal(computeNextRunAt({ ...schedule({ frequency: 'weekly' }), weekday: 7 }, now), null)
  assert.equal(computeNextRunAt({ ...schedule({ frequency: 'weekly' }), weekday: 1.5 }, now), null)
  assert.equal(computeNextRunAt({ ...schedule({ frequency: 'weekly' }), weekday: -1 }, now), null)
  assert.equal(
    computeNextRunAt(
      { ...schedule({ frequency: 'weekly' }), weekday: undefined as unknown as number },
      now
    ),
    null
  )
  // Daily ignores weekday validation and still computes the next occurrence.
  assert.equal(computeNextRunAt({ ...daily(), weekday: 7 }, now), localIso(2026, 11, 24, 3, 0))
})

test('createScheduler tick passes scheduled or catch-up trigger to run', async () => {
  const now = at(2026, 11, 24, 3, 30)
  const calls: { projectId: string; slotAt: number; trigger: string }[] = []
  const handle = createScheduler({
    now: () => now,
    loadConfig: () => config({ frequency: 'daily', timeOfDay: '03:00', missedRunPolicy: 'catch-up' }),
    loadProjects: () => [
      project('missed', { scheduleOverride: { timeOfDay: '03:00' } }),
      project('ontime', { scheduleOverride: { timeOfDay: '03:29' } })
    ],
    getLastRunAt: () => null,
    run: async (projectId, slotAt, trigger) => {
      calls.push({ projectId, slotAt: slotAt.getTime(), trigger })
    }
  })

  await handle.tick()
  assert.deepEqual(calls, [
    { projectId: 'missed', slotAt: at(2026, 11, 24, 3, 0).getTime(), trigger: 'catch-up' },
    { projectId: 'ontime', slotAt: at(2026, 11, 24, 3, 29).getTime(), trigger: 'scheduled' }
  ])
})

test('createScheduler tick forwards scheduled trigger within the grace window', async () => {
  const now = at(2026, 11, 24, 3, 5)
  const triggers: string[] = []
  const handle = createScheduler({
    now: () => now,
    loadConfig: () => config({ frequency: 'daily', timeOfDay: '03:00' }),
    loadProjects: () => [project('a')],
    getLastRunAt: () => null,
    run: async (_projectId, _slotAt, trigger) => {
      triggers.push(trigger)
    }
  })
  await handle.tick()
  assert.deepEqual(triggers, ['scheduled'])
})
