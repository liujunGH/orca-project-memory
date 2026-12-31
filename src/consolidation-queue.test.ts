// Global single-flight FIFO consolidation queue: priority/FIFO ordering, per-project coalescing,
// error isolation and deactivation, plus worker-level serialization and ranAt coverage.
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as fs from 'node:fs'
import * as http from 'node:http'
import * as os from 'node:os'
import * as path from 'node:path'
import * as main from './worker'
import {
  createConsolidationQueue,
  type ConsolidationRunContext
} from './consolidation-queue'
import { ensureProject, loadGlobalRuns, saveConfig, saveNote } from './store'

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitFor(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error('Timed out waiting for condition.')
    await sleep(10)
  }
}

interface QueueTempEnv {
  base: string
  root: string
  projectPathA: string
  projectPathB: string
  cleanup: () => void
}

function makeQueueTempEnv(): QueueTempEnv {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'pmem-queue-'))
  const root = path.join(base, 'home')
  const projectPathA = path.join(base, 'repo-a')
  const projectPathB = path.join(base, 'repo-b')
  fs.mkdirSync(projectPathA, { recursive: true })
  fs.mkdirSync(projectPathB, { recursive: true })
  const previous = {
    home: process.env.ORCA_PROJECT_MEMORY_HOME,
    orcaDb: process.env.ORCA_PROJECT_MEMORY_ORCA_DB,
    kimiHome: process.env.ORCA_PROJECT_MEMORY_KIMI_HOME,
    sessionDb: process.env.ORCA_PROJECT_MEMORY_SESSION_DB,
    botsHome: process.env.ORCA_BOTS_HOME
  }
  process.env.ORCA_PROJECT_MEMORY_HOME = root
  process.env.ORCA_PROJECT_MEMORY_ORCA_DB = path.join(base, 'missing-orca.db')
  process.env.ORCA_PROJECT_MEMORY_KIMI_HOME = path.join(base, 'missing-kimi')
  process.env.ORCA_PROJECT_MEMORY_SESSION_DB = path.join(base, 'missing-session-domain.db')
  process.env.ORCA_BOTS_HOME = path.join(base, 'missing-bots')
  return {
    base,
    root,
    projectPathA,
    projectPathB,
    cleanup: () => {
      if (previous.home === undefined) delete process.env.ORCA_PROJECT_MEMORY_HOME
      else process.env.ORCA_PROJECT_MEMORY_HOME = previous.home
      if (previous.orcaDb === undefined) delete process.env.ORCA_PROJECT_MEMORY_ORCA_DB
      else process.env.ORCA_PROJECT_MEMORY_ORCA_DB = previous.orcaDb
      if (previous.kimiHome === undefined) delete process.env.ORCA_PROJECT_MEMORY_KIMI_HOME
      else process.env.ORCA_PROJECT_MEMORY_KIMI_HOME = previous.kimiHome
      if (previous.sessionDb === undefined) delete process.env.ORCA_PROJECT_MEMORY_SESSION_DB
      else process.env.ORCA_PROJECT_MEMORY_SESSION_DB = previous.sessionDb
      if (previous.botsHome === undefined) delete process.env.ORCA_BOTS_HOME
      else process.env.ORCA_BOTS_HOME = previous.botsHome
      fs.rmSync(base, { recursive: true, force: true })
    }
  }
}

function queueProjectResults(env: QueueTempEnv) {
  return {
    'project.list': {
      projects: [
        {
          id: 'orca-queue-a',
          name: 'Queue Repo A',
          kind: 'git',
          hostId: 'local',
          path: env.projectPathA
        },
        {
          id: 'orca-queue-b',
          name: 'Queue Repo B',
          kind: 'git',
          hostId: 'local',
          path: env.projectPathB
        }
      ],
      truncated: false
    },
    'workspace.list': {
      workspaces: [],
      truncated: false
    }
  }
}

function closeServer(server: http.Server): Promise<void> {
  return new Promise<void>((resolve) => {
    server.close(() => resolve())
    server.closeAllConnections?.()
  })
}

test('ConsolidationQueue runs one task at a time across projects in priority then FIFO order', async () => {
  const queue = createConsolidationQueue()
  let active = 0
  let observedMax = 0
  const order: string[] = []
  let releaseBlocker!: () => void
  const blockerGate = new Promise<void>((resolve) => {
    releaseBlocker = resolve
  })
  const run = (label: string) => async () => {
    active += 1
    observedMax = Math.max(observedMax, active)
    order.push(label)
    try {
      if (label === 'blocker') await blockerGate
      return label
    } finally {
      active -= 1
    }
  }

  const blocker = queue.enqueue({ projectId: 'p0', trigger: 'manual', run: run('blocker') })
  await waitFor(() => queue.getStats().activeProjectId === 'p0')
  const debounce = queue.enqueue({ projectId: 'p-debounce', trigger: 'debounce', run: run('debounce') })
  const scheduled = queue.enqueue({ projectId: 'p-scheduled', trigger: 'scheduled', run: run('scheduled') })
  const manual = queue.enqueue({ projectId: 'p-manual', trigger: 'manual', run: run('manual') })
  const preview = queue.enqueue({
    projectId: 'p-preview',
    trigger: 'preview',
    dryRun: true,
    run: run('preview')
  })
  assert.equal(queue.getStats().pending, 4)
  assert.equal(queue.maxActive, 1)
  releaseBlocker()

  assert.equal(await blocker, 'blocker')
  assert.equal(await debounce, 'debounce')
  assert.equal(await scheduled, 'scheduled')
  assert.equal(await manual, 'manual')
  assert.equal(await preview, 'preview')
  assert.deepEqual(order, ['blocker', 'manual', 'preview', 'scheduled', 'debounce'])
  assert.equal(observedMax, 1)
  assert.equal(queue.maxActive, 1)
  const stats = queue.getStats()
  assert.equal(stats.active, 0)
  assert.equal(stats.pending, 0)
  assert.equal(stats.maxActive, 1)
})

test('ConsolidationQueue ages a waiting debounce task without ever outranking manual priority', async () => {
  let clock = 1_000
  const queue = createConsolidationQueue({ agingMs: 1_000, now: () => clock })
  const order: string[] = []
  let releaseBlocker!: () => void
  const blockerGate = new Promise<void>((resolve) => {
    releaseBlocker = resolve
  })
  const blocker = queue.enqueue({
    projectId: 'blocker',
    trigger: 'manual',
    run: async () => {
      order.push('blocker')
      await blockerGate
    }
  })
  await waitFor(() => queue.getStats().activeProjectId === 'blocker')
  const debounce = queue.enqueue({
    projectId: 'debounced',
    trigger: 'debounce',
    run: async () => {
      order.push('debounce')
    }
  })
  clock += 1_000
  const scheduled = queue.enqueue({
    projectId: 'scheduled',
    trigger: 'scheduled',
    run: async () => {
      order.push('scheduled')
    }
  })
  const manual = queue.enqueue({
    projectId: 'manual',
    trigger: 'manual',
    run: async () => {
      order.push('manual')
    }
  })
  releaseBlocker()
  await Promise.all([blocker, debounce, scheduled, manual])
  // Aged debounce reaches the scheduled tier and wins the FIFO tie, but manual stays first.
  assert.deepEqual(order, ['blocker', 'manual', 'debounce', 'scheduled'])
})

test('ConsolidationQueue coalesces same-project requests and upgrades scheduled audits', async () => {
  const queue = createConsolidationQueue()
  const order: string[] = []
  const contexts: Array<{ label: string; trigger: string; auditExisting: boolean | undefined }> = []
  let releaseBlocker!: () => void
  const blockerGate = new Promise<void>((resolve) => {
    releaseBlocker = resolve
  })
  const blocker = queue.enqueue({
    projectId: 'blocker',
    trigger: 'manual',
    run: async () => {
      order.push('blocker')
      await blockerGate
    }
  })
  await waitFor(() => queue.getStats().activeProjectId === 'blocker')

  const record = (label: string, result: string) => async (context: ConsolidationRunContext) => {
    order.push(label)
    contexts.push({
      label,
      trigger: context.trigger,
      auditExisting: context.auditExisting
    })
    return result
  }

  // Project 1: debounce first, then scheduled upgrades it to an audit on the same promise.
  const p1Debounce = queue.enqueue({
    projectId: 'p1',
    trigger: 'debounce',
    run: record('p1', 'p1-result')
  })
  const p1DebounceAgain = queue.enqueue({
    projectId: 'p1',
    trigger: 'debounce',
    run: record('p1-ignored', 'ignored')
  })
  const p1Scheduled = queue.enqueue({
    projectId: 'p1',
    trigger: 'scheduled',
    run: record('p1-scheduled-ignored', 'ignored')
  })
  assert.equal(p1Debounce, p1DebounceAgain)
  assert.equal(p1Debounce, p1Scheduled)

  // Project 2: a scheduled audit already pending must not be swallowed by a later debounce.
  const p2Scheduled = queue.enqueue({
    projectId: 'p2',
    trigger: 'scheduled',
    run: record('p2', 'p2-result')
  })
  const p2Debounce = queue.enqueue({
    projectId: 'p2',
    trigger: 'debounce',
    run: record('p2-debounce-ignored', 'ignored')
  })
  assert.equal(p2Scheduled, p2Debounce)

  // Project 3: a manual request coalesced into a queued scheduled audit keeps auditing.
  const p3Scheduled = queue.enqueue({
    projectId: 'p3',
    trigger: 'scheduled',
    run: record('p3', 'p3-result')
  })
  const p3Manual = queue.enqueue({
    projectId: 'p3',
    trigger: 'manual',
    run: record('p3-manual-ignored', 'ignored')
  })
  assert.equal(p3Scheduled, p3Manual)
  assert.equal(queue.pendingCount, 3)

  releaseBlocker()
  assert.equal(await p1Debounce, 'p1-result')
  assert.equal(await p1Scheduled, 'p1-result')
  assert.equal(await p2Scheduled, 'p2-result')
  assert.equal(await p3Manual, 'p3-result')
  // The coalesced manual request raised p3 to the manual priority tier.
  assert.deepEqual(order, ['blocker', 'p3', 'p1', 'p2'])
  assert.deepEqual(contexts, [
    { label: 'p3', trigger: 'manual', auditExisting: true },
    { label: 'p1', trigger: 'scheduled', auditExisting: true },
    { label: 'p2', trigger: 'scheduled', auditExisting: undefined }
  ])
})

test('ConsolidationQueue continues after a task throws and releases the slot', async () => {
  const queue = createConsolidationQueue()
  const order: string[] = []
  let active = 0
  let observedMax = 0
  const failing = queue.enqueue({
    projectId: 'failing',
    trigger: 'manual',
    run: () => {
      active += 1
      observedMax = Math.max(observedMax, active)
      order.push('failing')
      try {
        throw new Error('boom')
      } finally {
        active -= 1
      }
    }
  })
  const next = queue.enqueue({
    projectId: 'next',
    trigger: 'scheduled',
    run: async () => {
      active += 1
      observedMax = Math.max(observedMax, active)
      order.push('next')
      try {
        return 'ok'
      } finally {
        active -= 1
      }
    }
  })
  await assert.rejects(() => failing, /boom/)
  assert.equal(await next, 'ok')
  assert.deepEqual(order, ['failing', 'next'])
  assert.equal(observedMax, 1)
  assert.equal(queue.maxActive, 1)
  assert.equal(queue.getStats().active, 0)
  assert.equal(queue.pendingCount, 0)
})

test('ConsolidationQueue deactivate rejects queued waiters but lets the running task finish', async () => {
  const queue = createConsolidationQueue()
  let releaseRunning!: () => void
  const runningGate = new Promise<void>((resolve) => {
    releaseRunning = resolve
  })
  const running = queue.enqueue({
    projectId: 'running',
    trigger: 'manual',
    run: async () => {
      await runningGate
      return 'finished'
    }
  })
  await waitFor(() => queue.getStats().activeProjectId === 'running')
  const pending = queue.enqueue({
    projectId: 'pending',
    trigger: 'scheduled',
    run: async () => 'never-started'
  })
  assert.equal(queue.pendingCount, 1)
  queue.deactivate()
  assert.equal(queue.pendingCount, 0)
  await assert.rejects(() => pending, /cleared/i)
  releaseRunning()
  assert.equal(await running, 'finished')
  assert.equal(queue.getStats().active, 0)
})

test('worker serializes automatic and manual consolidation across projects and keeps queued jobs running', async () => {
  const env = makeQueueTempEnv()
  let inFlight = 0
  let maxInFlight = 0
  let requestIndex = 0
  const requests: Array<{ index: number; startedAt: number; finishedAt: number }> = []
  let releaseFirstRequest: (() => void) | null = null
  const firstRequestGate = new Promise<void>((resolve) => {
    releaseFirstRequest = resolve
  })
  const server = http.createServer((req, res) => {
    req.resume()
    req.on('end', () => {
      const index = ++requestIndex
      const startedAt = Date.now()
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      void (async () => {
        if (index === 1) {
          await firstRequestGate
          await sleep(25)
        }
        inFlight -= 1
        requests.push({ index, startedAt, finishedAt: Date.now() })
        res.writeHead(200, { 'content-type': 'application/json', connection: 'close' })
        res.end(
          JSON.stringify({
            id: `chatcmpl-queue-${index}`,
            choices: [
              {
                index: 0,
                message: {
                  role: 'assistant',
                  content: JSON.stringify({
                    summary: 'Queue audit completed.',
                    deletes: [],
                    mergeGroups: []
                  })
                },
                finish_reason: 'stop'
              }
            ],
            usage: { prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 }
          })
        )
      })()
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  saveConfig(
    {
      execution: {
        mode: 'openai-http',
        baseUrl: `http://127.0.0.1:${port}/v1`,
        model: 'demo-model',
        agent: 'kimi',
        timeoutMs: 60_000
      }
    },
    env.root
  )
  const projectA = ensureProject(
    { path: env.projectPathA, name: 'Queue Repo A', enabled: true },
    env.root
  )
  const projectB = ensureProject(
    { path: env.projectPathB, name: 'Queue Repo B', enabled: true },
    env.root
  )
  const seedNow = new Date('2026-12-01T00:00:00.000Z')
  for (const project of [projectA, projectB]) {
    saveNote(
      project.id,
      {
        slug: 'healthy-note',
        title: `Healthy note ${project.name}`,
        category: 'reference',
        description: 'Healthy description',
        why: 'Healthy why',
        how: 'Healthy how'
      },
      { root: env.root, now: seedNow, commit: false }
    )
  }
  const host = mockHost({ results: queueProjectResults(env) })
  const worker = await mountWorker(main, { host })
  const testStartedAt = Date.now()
  try {
    const jobA = await worker.request('pm.startConsolidate', {
      projectId: projectA.id,
      path: env.projectPathA,
      name: 'Queue Repo A',
      trigger: 'scheduled',
      auditExisting: true
    })
    assert.equal(jobA.status, 'running')
    await waitFor(() => requestIndex === 1 && inFlight === 1)

    const jobB = await worker.request('pm.startConsolidate', {
      projectId: projectB.id,
      path: env.projectPathB,
      name: 'Queue Repo B',
      trigger: 'scheduled',
      auditExisting: true
    })
    assert.notEqual(jobB.jobId, jobA.jobId)
    const queuedStats = main.getConsolidationQueueStats()
    assert.equal(queuedStats.activeProjectId, projectA.id)
    assert.equal(queuedStats.pendingProjectIds.includes(projectB.id), true)
    assert.equal(queuedStats.maxActive, 1)

    // The queued job must stay running across polls instead of being mistaken for interrupted.
    for (let attempt = 0; attempt < 3; attempt++) {
      const status = await worker.request('pm.getConsolidateJob', {
        projectId: projectB.id,
        jobId: jobB.jobId
      })
      assert.ok(status)
      assert.equal(status.jobId, jobB.jobId)
      assert.equal(status.status, 'running')
    }

    // A manual request for the same queued project coalesces into its pending entry.
    const manualPromise = worker.request('pm.consolidate', {
      projectId: projectB.id,
      path: env.projectPathB,
      name: 'Queue Repo B',
      trigger: 'manual',
      auditExisting: true
    })
    await sleep(20)
    const statsAfterManual = main.getConsolidationQueueStats()
    assert.equal(
      statsAfterManual.pendingProjectIds.filter((id) => id === projectB.id).length,
      1
    )
    assert.equal(statsAfterManual.activeProjectId, projectA.id)
    const queuedAfterManual = await worker.request('pm.getConsolidateJob', {
      projectId: projectB.id,
      jobId: jobB.jobId
    })
    assert.equal(queuedAfterManual?.status, 'running')

    releaseFirstRequest?.()
    const manualResult = await manualPromise
    assert.equal(manualResult.status, 'completed')
    assert.equal(manualResult.projectId, projectB.id)
    assert.equal(manualResult.auditExisting, true)

    const deadline = Date.now() + 5000
    let jobAView: any = null
    let jobBView: any = null
    while (Date.now() < deadline) {
      jobAView = await worker.request('pm.getConsolidateJob', {
        projectId: projectA.id,
        jobId: jobA.jobId
      })
      jobBView = await worker.request('pm.getConsolidateJob', {
        projectId: projectB.id,
        jobId: jobB.jobId
      })
      if (jobAView?.status === 'completed' && jobBView?.status === 'completed') break
      await sleep(20)
    }
    assert.equal(jobAView?.status, 'completed')
    assert.equal(jobBView?.status, 'completed')
    assert.equal(jobBView?.request?.trigger, 'manual')
    assert.equal(jobBView?.result?.auditExisting, true)

    // No two model calls overlapped, and the second run started after the first finished.
    assert.equal(maxInFlight, 1)
    assert.equal(requests.length, 2)
    assert.ok(requests[1].startedAt >= requests[0].finishedAt)
    const finalStats = main.getConsolidationQueueStats()
    assert.equal(finalStats.maxActive, 1)
    assert.equal(finalStats.active, 0)
    assert.equal(finalStats.pending, 0)
    assert.deepEqual(worker.refusals, [])

    const testFinishedAt = Date.now()
    const runs = loadGlobalRuns(env.root)
    assert.equal(runs.length, 2)
    const runA = runs.find((run) => run.projectId === projectA.id)
    const runB = runs.find((run) => run.projectId === projectB.id)
    assert.ok(runA)
    assert.ok(runB)
    assert.equal(runA.status, 'completed')
    assert.equal(runB.status, 'completed')
    assert.equal(runB.trigger, 'manual')

    // ranAt is each task's real execution start: both are real wall-clock times within this test
    // run and the serialized second project starts strictly later than the first.
    const ranAtA = Date.parse(runA.ranAt)
    const ranAtB = Date.parse(runB.ranAt)
    assert.ok(Number.isFinite(ranAtA) && Number.isFinite(ranAtB))
    assert.ok(ranAtA >= testStartedAt && ranAtA <= testFinishedAt)
    assert.ok(ranAtB >= testStartedAt && ranAtB <= testFinishedAt)
    assert.ok(ranAtB > ranAtA, `second serial project ranAt must be later: ${runA.ranAt} vs ${runB.ranAt}`)
    assert.ok(ranAtA <= requests[0].startedAt)
    assert.ok(ranAtB <= requests[1].startedAt)
    assert.ok(requests[1].startedAt - ranAtB < 5000)
  } finally {
    await worker.deactivate()
    await closeServer(server)
    env.cleanup()
  }
})
