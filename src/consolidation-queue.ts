// Global single-flight FIFO queue for cross-project consolidation and audit tasks.
// The worker routes every consolidation/audit entry point through this queue so at most one task
// runs at any moment across all projects. Pure TypeScript with no Node imports so the worker and
// tests share it.
import type { GlobalRunTrigger } from './model'

export type ConsolidationPriority = 0 | 1 | 2

export const CONSOLIDATION_PRIORITY_MANUAL: ConsolidationPriority = 0
export const CONSOLIDATION_PRIORITY_SCHEDULED: ConsolidationPriority = 1
export const CONSOLIDATION_PRIORITY_DEBOUNCE: ConsolidationPriority = 2

export const DEFAULT_QUEUE_AGING_MS = 60_000

export function consolidationPriorityForTrigger(
  trigger: GlobalRunTrigger,
  options?: { dryRun?: boolean }
): ConsolidationPriority {
  if (options?.dryRun === true || trigger === 'preview' || trigger === 'manual') {
    return CONSOLIDATION_PRIORITY_MANUAL
  }
  if (trigger === 'scheduled' || trigger === 'catch-up') return CONSOLIDATION_PRIORITY_SCHEDULED
  return CONSOLIDATION_PRIORITY_DEBOUNCE
}

export interface ConsolidationRunContext {
  projectId: string
  trigger: GlobalRunTrigger
  dryRun: boolean
  auditExisting: boolean | undefined
  priority: ConsolidationPriority
  /** True when the async job runner owns the persisted job file and must overwrite it last. */
  keepJob: boolean
  startedAt: Date
  startedAtMs: number
}

export interface ConsolidationQueueRequest<T> {
  projectId: string
  trigger: GlobalRunTrigger
  dryRun?: boolean
  auditExisting?: boolean
  priority?: ConsolidationPriority
  /** False for one-off operations such as applying a preview plan that must keep their own run. */
  coalesce?: boolean
  keepJob?: boolean
  /** Runs when this request's queue slot actually starts, even if it merged into an earlier entry. */
  onDispatch?: (context: ConsolidationRunContext) => void
  run: (context: ConsolidationRunContext) => Promise<T> | T
}

export interface ConsolidationQueueStats {
  active: number
  maxActive: number
  pending: number
  activeProjectId: string | null
  pendingProjectIds: string[]
}

export interface ConsolidationQueueOptions {
  /** Waiting time after which a lower-priority task gains one priority level (never above manual). */
  agingMs?: number
  now?: () => number
}

export class ConsolidationQueueClearedError extends Error {
  readonly code = 'CONSOLIDATION_QUEUE_CLEARED'

  constructor(message = 'Consolidation queue was cleared before this task started.') {
    super(message)
    this.name = 'ConsolidationQueueClearedError'
  }
}

interface QueueEntry {
  seq: number
  projectId: string
  trigger: GlobalRunTrigger
  dryRun: boolean
  auditExisting: boolean | undefined
  priority: ConsolidationPriority
  coalesce: boolean
  keepJob: boolean
  enqueuedAtMs: number
  run: (context: ConsolidationRunContext) => Promise<unknown> | unknown
  dispatchHooks: Array<(context: ConsolidationRunContext) => void>
  resolve: (value: unknown) => void
  reject: (reason: unknown) => void
  promise: Promise<unknown>
}

export class ConsolidationQueue {
  private readonly agingMs: number
  private readonly nowFn: () => number
  private pendingEntries: QueueEntry[] = []
  private activeEntry: QueueEntry | null = null
  private peakActive = 0
  private nextSeq = 1
  private pumpScheduled = false

  constructor(options: ConsolidationQueueOptions = {}) {
    const aging =
      typeof options.agingMs === 'number' && Number.isFinite(options.agingMs) && options.agingMs > 0
        ? options.agingMs
        : DEFAULT_QUEUE_AGING_MS
    this.agingMs = aging
    this.nowFn = options.now ?? (() => Date.now())
  }

  enqueue<T>(request: ConsolidationQueueRequest<T>): Promise<T> {
    if (!request || typeof request !== 'object') {
      throw new Error('Consolidation queue request is required.')
    }
    const projectId = typeof request.projectId === 'string' ? request.projectId.trim() : ''
    if (!projectId) throw new Error('Consolidation queue request requires a projectId.')
    if (typeof request.run !== 'function') {
      throw new Error('Consolidation queue request requires a run function.')
    }
    const dryRun = request.dryRun === true
    const rawTrigger = request.trigger
    const trigger: GlobalRunTrigger = dryRun
      ? 'preview'
      : rawTrigger === 'preview'
        ? 'manual'
        : rawTrigger
    const priority = request.priority ?? consolidationPriorityForTrigger(trigger, { dryRun })
    const coalesce = request.coalesce !== false
    const auditExisting = typeof request.auditExisting === 'boolean' ? request.auditExisting : undefined
    const keepJob = request.keepJob === true

    const existing = coalesce ? this.findPendingEntry(projectId, dryRun) : null
    if (existing && this.coalesceIntoPending(existing, trigger, dryRun, auditExisting, priority)) {
      if (keepJob) existing.keepJob = true
      if (request.onDispatch) existing.dispatchHooks.push(request.onDispatch)
      return existing.promise as Promise<T>
    }

    let resolveEntry!: (value: unknown) => void
    let rejectEntry!: (reason: unknown) => void
    const promise = new Promise<unknown>((resolve, reject) => {
      resolveEntry = resolve
      rejectEntry = reject
    })
    // Callers that intentionally ignore a task (realtime debounce) must not trigger unhandled
    // rejection warnings when a queued task fails or is cleared.
    promise.catch(() => {})

    const entry: QueueEntry = {
      seq: this.nextSeq++,
      projectId,
      trigger,
      dryRun,
      auditExisting,
      priority,
      coalesce,
      keepJob,
      enqueuedAtMs: this.nowFn(),
      run: request.run,
      dispatchHooks: request.onDispatch ? [request.onDispatch] : [],
      resolve: resolveEntry,
      reject: rejectEntry,
      promise
    }
    this.pendingEntries.push(entry)
    this.schedulePump()
    return promise as Promise<T>
  }

  /** Cancels queued work that has not started yet; a running task is left to finish on its own. */
  deactivate(): void {
    const cancelled = this.pendingEntries.splice(0, this.pendingEntries.length)
    for (const entry of cancelled) {
      entry.reject(new ConsolidationQueueClearedError())
    }
  }

  hasPending(projectId: string): boolean {
    return this.pendingEntries.some((entry) => entry.projectId === projectId)
  }

  hasWork(projectId: string): boolean {
    return this.activeEntry?.projectId === projectId || this.hasPending(projectId)
  }

  get activeCount(): number {
    return this.activeEntry ? 1 : 0
  }

  get pendingCount(): number {
    return this.pendingEntries.length
  }

  get maxActive(): number {
    return this.peakActive
  }

  getStats(): ConsolidationQueueStats {
    return {
      active: this.activeCount,
      maxActive: this.peakActive,
      pending: this.pendingEntries.length,
      activeProjectId: this.activeEntry ? this.activeEntry.projectId : null,
      pendingProjectIds: this.pendingEntries.map((entry) => entry.projectId)
    }
  }

  private findPendingEntry(projectId: string, dryRun: boolean): QueueEntry | null {
    for (const entry of this.pendingEntries) {
      if (entry.projectId !== projectId) continue
      if (!entry.coalesce) continue
      if (entry.dryRun !== dryRun) continue
      return entry
    }
    return null
  }

  private coalesceIntoPending(
    existing: QueueEntry,
    trigger: GlobalRunTrigger,
    dryRun: boolean,
    auditExisting: boolean | undefined,
    priority: ConsolidationPriority
  ): boolean {
    if (dryRun) {
      // Identical pending previews for the same project share one read-only run.
      return true
    }
    if (trigger === 'debounce') {
      // A pending task for the same project already covers this debounce trigger.
      return true
    }
    if (trigger === 'scheduled' || trigger === 'catch-up') {
      existing.auditExisting = true
      if (existing.priority > priority) {
        existing.priority = priority
        existing.trigger = trigger
      } else if (existing.trigger === 'debounce') {
        existing.trigger = trigger
      }
      return true
    }
    if (trigger === 'manual') {
      if (auditExisting === true) existing.auditExisting = true
      else if (
        existing.auditExisting !== false &&
        (existing.trigger === 'scheduled' || existing.trigger === 'catch-up')
      ) {
        // A manual request must not swallow a scheduled audit that was already queued.
        existing.auditExisting = true
      }
      if (priority < existing.priority) existing.priority = priority
      existing.trigger = 'manual'
      return true
    }
    return false
  }

  private pickNextEntry(): QueueEntry | null {
    if (this.pendingEntries.length === 0) return null
    const nowMs = this.nowFn()
    let best: QueueEntry | null = null
    let bestScore = Number.POSITIVE_INFINITY
    for (const entry of this.pendingEntries) {
      const waitedMs = Math.max(0, nowMs - entry.enqueuedAtMs)
      const aged = Math.floor(waitedMs / this.agingMs)
      // Manual (0) keeps absolute priority; a long-waiting debounce (2) may age into the
      // scheduled tier (1), and stable FIFO order decides ties so it cannot starve forever.
      const effective = entry.priority <= 1 ? entry.priority : Math.max(1, entry.priority - aged)
      if (
        !best ||
        effective < bestScore ||
        (effective === bestScore && entry.seq < best.seq)
      ) {
        best = entry
        bestScore = effective
      }
    }
    return best
  }

  private schedulePump(): void {
    if (this.pumpScheduled) return
    this.pumpScheduled = true
    void Promise.resolve().then(() => {
      this.pumpScheduled = false
      this.pump()
    })
  }

  private pump(): void {
    if (this.activeEntry) return
    const entry = this.pickNextEntry()
    if (!entry) return
    const index = this.pendingEntries.indexOf(entry)
    if (index >= 0) this.pendingEntries.splice(index, 1)
    this.dispatch(entry)
  }

  private dispatch(entry: QueueEntry): void {
    this.activeEntry = entry
    if (this.peakActive < 1) this.peakActive = 1
    const startedAtMs = this.nowFn()
    const context: ConsolidationRunContext = {
      projectId: entry.projectId,
      trigger: entry.trigger,
      dryRun: entry.dryRun,
      auditExisting: entry.auditExisting,
      priority: entry.priority,
      keepJob: entry.keepJob,
      startedAt: new Date(startedAtMs),
      startedAtMs
    }
    for (const hook of entry.dispatchHooks) {
      try {
        hook(context)
      } catch {
        // Status bookkeeping hooks must never prevent the queued task from running.
      }
    }
    let result: Promise<unknown>
    try {
      result = Promise.resolve(entry.run(context))
    } catch (error) {
      result = Promise.reject(error)
    }
    // Settle the caller's promise and the queue slot independently so one failed task can never
    // wedge the tasks queued behind it.
    const release = (): void => {
      if (this.activeEntry === entry) this.activeEntry = null
      this.schedulePump()
    }
    result.then(
      (value) => {
        try {
          entry.resolve(value)
        } catch {
          // Resolving a promise cannot normally throw; keep the slot release unconditional.
        }
        release()
      },
      (error) => {
        try {
          entry.reject(error)
        } catch {
          // Rejecting a promise cannot normally throw; keep the slot release unconditional.
        }
        release()
      }
    )
  }
}

export function createConsolidationQueue(options?: ConsolidationQueueOptions): ConsolidationQueue {
  return new ConsolidationQueue(options)
}
