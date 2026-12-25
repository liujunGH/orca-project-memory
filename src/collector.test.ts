import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { assert, test } from 'orca/testing'
import type { CollectedItem } from './model'
import {
  collectIncremental,
  discoverProjectBots,
  resolveKimiPaths,
  resolveOrDefaultOrcaDbPath,
  resolveOrDefaultSessionDbPath,
  resolveOrcaDbPaths,
  resolveSessionDbPaths
} from './collector'

async function withTempDir(fn: (dir: string) => Promise<void> | void): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'project-memory-collector-'))
  try {
    await fn(dir)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

function itemBytes(item: CollectedItem): number {
  return (
    Buffer.byteLength(item.title, 'utf8') +
    Buffer.byteLength(item.specExcerpt ?? '', 'utf8') +
    Buffer.byteLength(item.conclusion ?? '', 'utf8') +
    Buffer.byteLength(item.summary, 'utf8')
  )
}

interface FakeDispatch {
  dispatchId: string
  worktreeId: string
  state?: string
}

interface FakeTask {
  id: string
  taskTitle?: string | null
  displayName?: string | null
  spec?: string | null
  status?: string
  result?: string | null
  createdAt?: string | number | null
  completedAt?: string | number | null
  dispatches?: FakeDispatch[]
}

interface FakeMessage {
  id?: number | string | null
  runId?: string
  dispatchId?: string
  taskId?: string
  subject?: string
  body?: string
  type?: string
  payload?: string | Record<string, unknown> | null
  createdAt?: string | number | null
}

function createOrcaDb(dbPath: string, seed: { tasks: FakeTask[]; messages?: FakeMessage[] }): void {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  try {
    db.exec(`
      CREATE TABLE tasks (
        id TEXT PRIMARY KEY,
        task_title TEXT,
        display_name TEXT,
        spec TEXT,
        status TEXT,
        result TEXT,
        created_at TEXT,
        completed_at TEXT
      );
      CREATE TABLE dispatch_contexts (
        id TEXT PRIMARY KEY,
        task_id TEXT,
        status TEXT,
        completed_at TEXT
      );
      CREATE TABLE worker_dispatches (
        dispatch_id TEXT,
        state TEXT,
        worktree_id TEXT
      );
      CREATE TABLE messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id TEXT,
        from_handle TEXT,
        to_handle TEXT,
        subject TEXT,
        body TEXT,
        type TEXT,
        payload TEXT,
        created_at TEXT
      );
    `)

    const insertTask = db.prepare(
      `INSERT INTO tasks (id, task_title, display_name, spec, status, result, created_at, completed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    const insertContext = db.prepare(
      'INSERT INTO dispatch_contexts (id, task_id, status, completed_at) VALUES (?, ?, ?, ?)'
    )
    const insertDispatch = db.prepare(
      'INSERT INTO worker_dispatches (dispatch_id, state, worktree_id) VALUES (?, ?, ?)'
    )
    for (const task of seed.tasks) {
      insertTask.run(
        task.id,
        task.taskTitle ?? null,
        task.displayName ?? null,
        task.spec ?? null,
        task.status ?? 'completed',
        task.result ?? null,
        task.createdAt ?? null,
        task.completedAt ?? null
      )
      for (const dispatch of task.dispatches ?? []) {
        insertContext.run(dispatch.dispatchId, task.id, 'completed', null)
        insertDispatch.run(dispatch.dispatchId, dispatch.state ?? 'succeeded', dispatch.worktreeId)
      }
    }

    const insertMessage = db.prepare(
      `INSERT INTO messages (id, run_id, from_handle, to_handle, subject, body, type, payload, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    for (const message of seed.messages ?? []) {
      const payload =
        typeof message.payload === 'string'
          ? message.payload
          : JSON.stringify(
              message.payload ?? {
                taskId: message.taskId,
                dispatchId: message.dispatchId,
                outcome: 'succeeded'
              }
            )
      insertMessage.run(
        message.id ?? null,
        message.runId ?? 'run_legacy_local',
        'worker',
        'orca',
        message.subject ?? '',
        message.body ?? '',
        message.type ?? 'worker_done',
        payload,
        message.createdAt ?? null
      )
    }
  } finally {
    db.close()
  }
}

function writeKimiProjects(
  kimiHome: string,
  projects: Record<string, { root: string; name?: string }>
): void {
  const document: { schema_version: number; projects: Record<string, unknown> } = {
    schema_version: 2,
    projects: {}
  }
  for (const [id, project] of Object.entries(projects)) {
    document.projects[id] = {
      root: project.root,
      name: project.name ?? id,
      created_at: '2026-01-01T00:00:00.000Z',
      last_opened_at: '2026-01-01T00:00:00.000Z',
      kind: 'local'
    }
  }
  fs.mkdirSync(kimiHome, { recursive: true })
  fs.writeFileSync(path.join(kimiHome, 'projects.json'), JSON.stringify(document))
}

function writeKimiSession(
  kimiHome: string,
  projectId: string,
  dirName: string,
  state: unknown
): string {
  const sessionDir = path.join(kimiHome, 'sessions', projectId, dirName)
  fs.mkdirSync(sessionDir, { recursive: true })
  fs.writeFileSync(
    path.join(sessionDir, 'state.json'),
    typeof state === 'string' ? state : JSON.stringify(state)
  )
  return sessionDir
}

function treeStamp(root: string): string[] {
  const entries: string[] = []
  const walk = (dir: string) => {
    const children = fs
      .readdirSync(dir, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name))
    for (const child of children) {
      const full = path.join(dir, child.name)
      const rel = path.relative(root, full)
      if (child.isDirectory()) {
        entries.push(`dir:${rel}`)
        walk(full)
      } else {
        const stat = fs.statSync(full)
        entries.push(`file:${rel}:${stat.size}:${stat.mode}:${Math.floor(stat.mtimeMs)}`)
      }
    }
  }
  walk(root)
  return entries
}

test('missing Orca DB and Kimi files return an empty result with skipped reasons', async () => {
  await withTempDir(async (dir) => {
    const projectDir = path.join(dir, 'project')
    const homeDir = path.join(dir, 'home')
    fs.mkdirSync(projectDir, { recursive: true })
    fs.mkdirSync(homeDir, { recursive: true })
    const missingDb = path.join(dir, 'missing', 'orchestration.db')
    const missingKimi = path.join(dir, 'missing-kimi')

    const result = await collectIncremental({
      projectPath: projectDir,
      orcaDbPath: missingDb,
      kimiHome: missingKimi,
      homeDir,
      env: {}
    })
    assert.deepEqual(result.items, [])
    assert.equal(result.totalBytes, 0)
    assert.deepEqual(result.skipped, ['orca-db-missing', 'kimi-missing'])
    assert.equal(result.orcaDbPath, missingDb)
    assert.equal(result.kimiSessionsDir, path.join(missingKimi, 'sessions'))

    assert.equal(
      resolveOrDefaultOrcaDbPath({ orcaDbPath: missingDb, env: {} }),
      path.resolve(missingDb)
    )
    assert.deepEqual(resolveOrcaDbPaths(homeDir, { APPDATA: path.join(dir, 'appdata') }), [
      path.join(homeDir, 'Library', 'Application Support', 'orca', 'orchestration.db'),
      path.join(homeDir, '.config', 'orca', 'orchestration.db'),
      path.join(dir, 'appdata', 'orca', 'orchestration.db'),
      path.join(homeDir, 'AppData', 'Local', 'orca', 'orchestration.db')
    ])
    assert.deepEqual(resolveKimiPaths(homeDir, {}), {
      home: path.join(homeDir, '.kimi-code'),
      projectsFile: path.join(homeDir, '.kimi-code', 'projects.json'),
      sessionsDir: path.join(homeDir, '.kimi-code', 'sessions')
    })
  })
})

test('resolves default paths from homeDir and lets env and explicit overrides win', async () => {
  await withTempDir(async (dir) => {
    const projectDir = path.join(dir, 'project')
    fs.mkdirSync(projectDir, { recursive: true })
    const homeDir = path.join(dir, 'home')
    const defaultDb = path.join(
      homeDir,
      'Library',
      'Application Support',
      'orca',
      'orchestration.db'
    )
    createOrcaDb(defaultDb, {
      tasks: [
        {
          id: 'task_default',
          taskTitle: 'From default DB',
          spec: 'Default spec',
          result: 'Default result',
          status: 'completed',
          createdAt: '2026-01-01 09:00:00',
          completedAt: '2026-01-01 10:00:00',
          dispatches: [{ dispatchId: 'ctx_default', worktreeId: projectDir }]
        }
      ]
    })
    const kimiHome = path.join(homeDir, '.kimi-code')
    writeKimiProjects(kimiHome, { p_default: { root: projectDir } })
    writeKimiSession(kimiHome, 'p_default', 'session_default', {
      id: 'session_default',
      cwd: projectDir,
      title: 'From default Kimi home',
      updatedAt: Date.UTC(2026, 0, 1, 9, 0, 0),
      archived: false
    })

    const result = await collectIncremental({ projectPath: projectDir, homeDir, env: {} })
    assert.equal(result.orcaDbPath, defaultDb)
    assert.equal(result.kimiSessionsDir, path.join(kimiHome, 'sessions'))
    assert.deepEqual(result.skipped, [])
    assert.deepEqual(result.items.map((item) => item.id), [
      'orca:task:task_default',
      'kimi:session:session_default'
    ])

    const envDb = path.join(dir, 'env-orca', 'orchestration.db')
    createOrcaDb(envDb, { tasks: [] })
    const envKimi = path.join(dir, 'env-kimi')
    writeKimiProjects(envKimi, { p_env: { root: projectDir } })
    writeKimiSession(envKimi, 'p_env', 'session_env', {
      id: 'session_env',
      cwd: projectDir,
      title: 'From env Kimi home',
      updatedAt: Date.UTC(2026, 0, 2, 0, 0, 0),
      archived: false
    })
    const envResult = await collectIncremental({
      projectPath: projectDir,
      homeDir,
      env: {
        ORCA_PROJECT_MEMORY_ORCA_DB: envDb,
        ORCA_PROJECT_MEMORY_KIMI_HOME: envKimi
      }
    })
    assert.equal(envResult.orcaDbPath, envDb)
    assert.equal(envResult.kimiSessionsDir, path.join(envKimi, 'sessions'))
    assert.deepEqual(envResult.items.map((item) => item.id), ['kimi:session:session_env'])

    const explicitDb = path.join(dir, 'explicit', 'orchestration.db')
    createOrcaDb(explicitDb, { tasks: [] })
    const explicitKimi = path.join(dir, 'explicit-kimi')
    writeKimiProjects(explicitKimi, {})
    const explicitResult = await collectIncremental({
      projectPath: projectDir,
      homeDir,
      env: {
        ORCA_PROJECT_MEMORY_ORCA_DB: envDb,
        ORCA_PROJECT_MEMORY_KIMI_HOME: envKimi
      },
      orcaDbPath: explicitDb,
      kimiHome: explicitKimi
    })
    assert.equal(explicitResult.orcaDbPath, explicitDb)
    assert.equal(explicitResult.kimiSessionsDir, path.join(explicitKimi, 'sessions'))
    assert.deepEqual(explicitResult.items, [])
    assert.deepEqual(explicitResult.skipped, [])
  })
})

test('invalid Kimi projects.json and invalid Orca DB degrade without throwing', async () => {
  await withTempDir(async (dir) => {
    const projectDir = path.join(dir, 'project')
    fs.mkdirSync(projectDir, { recursive: true })
    const dbPath = path.join(dir, 'empty.db')
    createOrcaDb(dbPath, { tasks: [] })
    const kimiHome = path.join(dir, 'kimi')
    fs.mkdirSync(kimiHome, { recursive: true })
    fs.writeFileSync(path.join(kimiHome, 'projects.json'), '{not valid json')

    const kimiBroken = await collectIncremental({
      projectPath: projectDir,
      orcaDbPath: dbPath,
      kimiHome,
      homeDir: dir,
      env: {}
    })
    assert.deepEqual(kimiBroken.items, [])
    assert.deepEqual(kimiBroken.skipped, ['kimi-missing'])

    const badDb = path.join(dir, 'bad.db')
    fs.writeFileSync(badDb, 'this is not a sqlite database')
    writeKimiProjects(kimiHome, {})
    const orcaBroken = await collectIncremental({
      projectPath: projectDir,
      orcaDbPath: badDb,
      kimiHome,
      homeDir: dir,
      env: {}
    })
    assert.deepEqual(orcaBroken.items, [])
    assert.deepEqual(orcaBroken.skipped, ['orca-db-error'])
    assert.equal(orcaBroken.totalBytes, 0)
  })
})

test('collects only completed matching Orca tasks with bounded fields', async () => {
  await withTempDir(async (dir) => {
    const projectDir = path.join(dir, 'project')
    const worktreeDir = path.join(dir, 'worktree')
    const otherDir = path.join(dir, 'other')
    fs.mkdirSync(projectDir, { recursive: true })
    fs.mkdirSync(worktreeDir, { recursive: true })
    fs.mkdirSync(otherDir, { recursive: true })
    const normalizedProject = fs.realpathSync.native(projectDir)
    const normalizedWorktree = fs.realpathSync.native(worktreeDir)

    const longSpec = `Refactor API layer\n${'s'.repeat(600)}`
    const longConclusion = `Finished the API refactor: ${'c'.repeat(1500)}`
    const processedVariants = [
      { taskId: 'task_processed_full', token: 'orca:task:task_processed_full' },
      { taskId: 'task_processed_orca', token: 'orca:task_processed_orca' },
      { taskId: 'task_processed_task', token: 'task:task_processed_task' },
      { taskId: 'task_processed_raw', token: 'task_processed_raw' }
    ]

    const tasks: FakeTask[] = [
      {
        id: 'task_uuid',
        taskTitle: 'UUID worktree task',
        spec: longSpec,
        result: 'fallback result should lose to worker_done body',
        status: 'completed',
        createdAt: '2026-01-02 08:00:00',
        completedAt: '2026-01-02 10:00:00',
        dispatches: [
          {
            dispatchId: 'ctx_uuid',
            worktreeId: `e74c65fd-1111-2222-3333-444455556666::${projectDir}`
          }
        ]
      },
      {
        id: 'task_path',
        taskTitle: '',
        displayName: 'Path prefix task',
        spec: 'Another spec\nsecond line',
        result: 'Result from task row',
        status: 'completed',
        createdAt: '2026-01-02 09:00:00',
        completedAt: '2026-01-02 11:00:00',
        dispatches: [{ dispatchId: 'ctx_path', worktreeId: `path:${worktreeDir}` }]
      },
      {
        id: 'task_plain',
        taskTitle: null,
        displayName: null,
        spec: 'First line title from spec\nSecond line details',
        result: 'Plain result',
        status: 'completed',
        createdAt: '2026-01-02 11:00:00',
        completedAt: '2026-01-02 12:00:00',
        dispatches: [{ dispatchId: 'ctx_plain', worktreeId: `${projectDir}/` }]
      },
      {
        id: 'task_done_time',
        taskTitle: 'Done time task',
        spec: 'Done time spec',
        result: null,
        status: 'completed',
        createdAt: '2026-01-02 04:00:00',
        completedAt: null,
        dispatches: [{ dispatchId: 'ctx_done_time', worktreeId: projectDir }]
      },
      {
        id: 'task_fallback_title',
        taskTitle: null,
        displayName: null,
        spec: null,
        result: 'Fallback title result',
        status: 'completed',
        createdAt: '2026-01-02 02:00:00',
        completedAt: '2026-01-02 03:00:00',
        dispatches: [{ dispatchId: 'ctx_fallback_title', worktreeId: projectDir }]
      },
      {
        id: 'task_running',
        taskTitle: 'Still running',
        spec: 'Running spec',
        status: 'running',
        result: 'Should not appear',
        createdAt: '2026-01-02 12:00:00',
        completedAt: null,
        dispatches: [{ dispatchId: 'ctx_running', worktreeId: projectDir }]
      },
      {
        id: 'task_other',
        taskTitle: 'Other project task',
        spec: 'Other spec',
        result: 'Other result',
        status: 'completed',
        createdAt: '2026-01-02 12:00:00',
        completedAt: '2026-01-02 12:30:00',
        dispatches: [{ dispatchId: 'ctx_other', worktreeId: otherDir }]
      },
      {
        id: 'task_no_conclusion',
        taskTitle: 'Completed without conclusion',
        spec: 'Spec only',
        result: null,
        status: 'completed',
        createdAt: '2026-01-02 05:00:00',
        completedAt: '2026-01-02 05:30:00',
        dispatches: [{ dispatchId: 'ctx_no_conclusion', worktreeId: projectDir }]
      },
      ...processedVariants.map((variant, index) => ({
        id: variant.taskId,
        taskTitle: `Processed ${index}`,
        spec: 'Processed spec',
        result: 'Processed result',
        status: 'completed',
        createdAt: `2026-01-02 05:0${index}:00`,
        completedAt: `2026-01-02 05:0${index}:10`,
        dispatches: [{ dispatchId: `ctx_processed_${index}`, worktreeId: projectDir }]
      }))
    ]

    const messages: FakeMessage[] = [
      {
        id: 1,
        dispatchId: 'ctx_uuid',
        taskId: 'task_uuid',
        body: 'older worker_done body',
        createdAt: '2026-01-02 09:58:00'
      },
      {
        id: 2,
        dispatchId: 'ctx_uuid',
        taskId: 'task_uuid',
        body: longConclusion,
        createdAt: '2026-01-02 09:59:00'
      },
      {
        id: 3,
        dispatchId: 'ctx_done_time',
        taskId: 'task_done_time',
        body: 'Done at message time',
        createdAt: '2026-01-02 04:30:00'
      }
    ]

    const dbPath = path.join(dir, 'orca', 'orchestration.db')
    createOrcaDb(dbPath, { tasks, messages })

    const result = await collectIncremental({
      projectPath: projectDir,
      worktreePaths: [worktreeDir],
      processedIds: processedVariants.map((variant) => variant.token),
      orcaDbPath: dbPath,
      kimiHome: path.join(dir, 'missing-kimi'),
      homeDir: dir,
      env: {}
    })

    assert.deepEqual(result.skipped, ['kimi-missing'])
    assert.deepEqual(result.items.map((item) => item.id), [
      'orca:task:task_plain',
      'orca:task:task_path',
      'orca:task:task_uuid',
      'orca:task:task_done_time',
      'orca:task:task_fallback_title'
    ])
    assert.equal(result.totalBytes, result.items.reduce((sum, item) => sum + itemBytes(item), 0))

    const byId = new Map(result.items.map((item) => [item.id, item]))
    const uuidItem = byId.get('orca:task:task_uuid')
    assert.ok(uuidItem)
    assert.equal(uuidItem.source, 'orca')
    assert.equal(uuidItem.kind, 'task')
    assert.equal(uuidItem.title, 'UUID worktree task')
    assert.equal(uuidItem.specExcerpt?.length, 400)
    assert.ok(uuidItem.specExcerpt?.startsWith('Refactor API layer\nsss'))
    assert.equal(uuidItem.conclusion?.length, 1200)
    assert.ok(uuidItem.conclusion?.startsWith('Finished the API refactor: '))
    assert.ok(!uuidItem.conclusion?.includes('older worker_done'))
    assert.equal(
      uuidItem.summary,
      `Task: UUID worktree task\nSpec: ${uuidItem.specExcerpt}\nConclusion: ${uuidItem.conclusion}`
    )
    assert.equal(uuidItem.occurredAt, '2026-01-02T10:00:00.000Z')
    assert.equal(uuidItem.worktreePath, normalizedProject)

    const pathItem = byId.get('orca:task:task_path')
    assert.ok(pathItem)
    assert.equal(pathItem.title, 'Path prefix task')
    assert.equal(pathItem.specExcerpt, 'Another spec\nsecond line')
    assert.equal(pathItem.conclusion, 'Result from task row')
    assert.equal(pathItem.occurredAt, '2026-01-02T11:00:00.000Z')
    assert.equal(pathItem.worktreePath, normalizedWorktree)

    const plainItem = byId.get('orca:task:task_plain')
    assert.ok(plainItem)
    assert.equal(plainItem.title, 'First line title from spec')
    assert.equal(plainItem.specExcerpt, 'First line title from spec\nSecond line details')
    assert.equal(plainItem.conclusion, 'Plain result')
    assert.equal(plainItem.occurredAt, '2026-01-02T12:00:00.000Z')
    assert.equal(plainItem.worktreePath, normalizedProject)

    const doneTimeItem = byId.get('orca:task:task_done_time')
    assert.ok(doneTimeItem)
    assert.equal(doneTimeItem.title, 'Done time task')
    assert.equal(doneTimeItem.conclusion, 'Done at message time')
    assert.equal(doneTimeItem.occurredAt, '2026-01-02T04:30:00.000Z')

    const fallbackTitleItem = byId.get('orca:task:task_fallback_title')
    assert.ok(fallbackTitleItem)
    assert.equal(fallbackTitleItem.title, 'Completed task')
    assert.equal(fallbackTitleItem.specExcerpt, undefined)
    assert.equal(fallbackTitleItem.conclusion, 'Fallback title result')
    assert.equal(fallbackTitleItem.occurredAt, '2026-01-02T03:00:00.000Z')

    const ids = result.items.map((item) => item.id)
    for (const excluded of [
      'orca:task:task_running',
      'orca:task:task_other',
      'orca:task:task_no_conclusion',
      ...processedVariants.map((variant) => `orca:task:${variant.taskId}`)
    ]) {
      assert.ok(!ids.includes(excluded), `${excluded} should be excluded`)
    }
  })
})

test('collects Kimi sessions from state.json only and skips archived, processed and malformed ones', async () => {
  await withTempDir(async (dir) => {
    const projectDir = path.join(dir, 'project')
    const worktreeDir = path.join(dir, 'worktree')
    const otherDir = path.join(dir, 'other')
    fs.mkdirSync(projectDir, { recursive: true })
    fs.mkdirSync(worktreeDir, { recursive: true })
    fs.mkdirSync(otherDir, { recursive: true })
    const normalizedProject = fs.realpathSync.native(projectDir)
    const normalizedWorktree = fs.realpathSync.native(worktreeDir)

    const kimiHome = path.join(dir, 'kimi')
    writeKimiProjects(kimiHome, {
      proj_match: { root: `${projectDir}/`, name: 'Project match' },
      proj_worktree: { root: worktreeDir, name: 'Worktree match' },
      proj_other: { root: otherDir, name: 'Other project' }
    })

    const updatedA = Date.UTC(2026, 0, 10, 12, 0, 0)
    const updatedWorktree = Date.UTC(2026, 0, 10, 11, 0, 0)
    const updatedPrompt = Date.UTC(2026, 0, 10, 10, 0, 0)
    const createdDefault = Date.UTC(2026, 0, 10, 9, 0, 0)

    const sessionADir = writeKimiSession(kimiHome, 'proj_match', 'session_a', {
      id: 'sess_a',
      cwd: projectDir,
      title: 'Refactor auth flow',
      lastPrompt: 'Please refactor the auth flow',
      createdAt: Date.UTC(2026, 0, 10, 8, 0, 0),
      updatedAt: updatedA,
      lastTurnReason: 'completed',
      archived: false
    })
    // Large invalid transcripts must never be read or crash the collector.
    fs.mkdirSync(path.join(sessionADir, 'logs'), { recursive: true })
    fs.writeFileSync(
      path.join(sessionADir, 'logs', 'huge.log'),
      'LOG_MARKER '.repeat(20000) + '{broken'
    )
    fs.mkdirSync(path.join(sessionADir, 'agents', 'main'), { recursive: true })
    fs.writeFileSync(
      path.join(sessionADir, 'agents', 'main', 'wire.jsonl'),
      'WIRE_MARKER {not json\n'.repeat(20000)
    )

    writeKimiSession(kimiHome, 'proj_match', 'session_archived', {
      id: 'sess_archived',
      cwd: projectDir,
      title: 'Archived session',
      updatedAt: Date.UTC(2026, 0, 10, 13, 0, 0),
      archived: true
    })
    writeKimiSession(kimiHome, 'proj_match', 'session_processed_full', {
      id: 'sess_p1',
      cwd: projectDir,
      title: 'Processed full',
      updatedAt: Date.UTC(2026, 0, 10, 13, 1, 0),
      archived: false
    })
    writeKimiSession(kimiHome, 'proj_match', 'session_processed_kimi', {
      id: 'sess_p2',
      cwd: projectDir,
      title: 'Processed kimi',
      updatedAt: Date.UTC(2026, 0, 10, 13, 2, 0),
      archived: false
    })
    writeKimiSession(kimiHome, 'proj_match', 'session_processed_raw', {
      id: 'sess_p3',
      cwd: projectDir,
      title: 'Processed raw',
      updatedAt: Date.UTC(2026, 0, 10, 13, 3, 0),
      archived: false
    })
    writeKimiSession(kimiHome, 'proj_match', 'session_prompt_title', {
      id: 'sess_prompt',
      cwd: projectDir,
      lastPrompt: 'First prompt line\nsecond line with more detail',
      createdAt: Date.UTC(2026, 0, 10, 7, 0, 0),
      updatedAt: updatedPrompt,
      archived: false
    })
    writeKimiSession(kimiHome, 'proj_match', 'session_default_title', {
      id: 'sess_default_title',
      cwd: projectDir,
      lastPrompt: '',
      createdAt: createdDefault,
      archived: false
    })
    writeKimiSession(kimiHome, 'proj_match', 'session_no_id', {
      cwd: projectDir,
      title: 'Missing id',
      updatedAt: Date.UTC(2026, 0, 10, 14, 0, 0),
      archived: false
    })
    writeKimiSession(kimiHome, 'proj_match', 'session_bad_state', '{not valid json')
    fs.mkdirSync(path.join(kimiHome, 'sessions', 'proj_match', 'session_no_state'), {
      recursive: true
    })
    writeKimiSession(kimiHome, 'proj_match', '.index-cache', {
      id: 'cache',
      title: 'cache',
      updatedAt: updatedA
    })
    writeKimiSession(kimiHome, 'proj_match', 'other_dir', {
      id: 'other',
      title: 'other',
      updatedAt: updatedA
    })

    writeKimiSession(kimiHome, 'proj_worktree', 'session_worktree', {
      id: 'sess_worktree',
      cwd: worktreeDir,
      title: 'Worktree session with long title ' + 'T'.repeat(200),
      lastPrompt: 'W'.repeat(500),
      updatedAt: updatedWorktree,
      lastTurnReason: 'max_tokens',
      archived: false
    })
    writeKimiSession(kimiHome, 'proj_other', 'session_other', {
      id: 'sess_other',
      cwd: otherDir,
      title: 'Other session',
      updatedAt: Date.UTC(2026, 0, 10, 15, 0, 0),
      archived: false
    })

    const result = await collectIncremental({
      projectPath: projectDir,
      worktreePaths: [worktreeDir],
      processedIds: ['kimi:session:sess_p1', 'kimi:sess_p2', 'sess_p3'],
      orcaDbPath: path.join(dir, 'missing-orca', 'orchestration.db'),
      kimiHome,
      homeDir: dir,
      env: {}
    })

    assert.deepEqual(result.skipped, ['orca-db-missing'])
    assert.deepEqual(result.items.map((item) => item.id), [
      'kimi:session:sess_a',
      'kimi:session:sess_worktree',
      'kimi:session:sess_prompt',
      'kimi:session:sess_default_title'
    ])

    const byId = new Map(result.items.map((item) => [item.id, item]))
    const sessionA = byId.get('kimi:session:sess_a')
    assert.ok(sessionA)
    assert.equal(sessionA.source, 'kimi')
    assert.equal(sessionA.kind, 'session')
    assert.equal(sessionA.title, 'Refactor auth flow')
    assert.equal(sessionA.specExcerpt, undefined)
    assert.equal(sessionA.occurredAt, new Date(updatedA).toISOString())
    assert.equal(sessionA.worktreePath, normalizedProject)
    const expectedASummary = [
      'Session: Refactor auth flow',
      `CWD: ${projectDir}`,
      'Last prompt: Please refactor the auth flow',
      'Last turn: completed',
      `Updated: ${new Date(updatedA).toISOString()}`
    ].join('\n')
    assert.equal(sessionA.summary, expectedASummary)
    assert.equal(sessionA.conclusion, expectedASummary)
    assert.ok(!sessionA.summary.includes('LOG_MARKER'))
    assert.ok(!sessionA.summary.includes('WIRE_MARKER'))

    const worktree = byId.get('kimi:session:sess_worktree')
    assert.ok(worktree)
    assert.equal(worktree.title.length, 120)
    assert.ok(worktree.title.startsWith('Worktree session with long title '))
    assert.equal(worktree.worktreePath, normalizedWorktree)
    assert.ok(worktree.summary.includes(`Last prompt: ${'W'.repeat(200)}\n`))
    assert.ok(!worktree.summary.includes('W'.repeat(201)))
    assert.ok(worktree.summary.includes('Last turn: max_tokens'))
    assert.ok(worktree.summary.includes(`Updated: ${new Date(updatedWorktree).toISOString()}`))

    const promptTitled = byId.get('kimi:session:sess_prompt')
    assert.ok(promptTitled)
    assert.equal(promptTitled.title, 'First prompt line')
    assert.ok(promptTitled.summary.includes('Last turn: unknown'))
    assert.ok(
      promptTitled.summary.includes('Last prompt: First prompt line\nsecond line with more detail')
    )

    const defaultTitle = byId.get('kimi:session:sess_default_title')
    assert.ok(defaultTitle)
    assert.equal(defaultTitle.title, 'Kimi session')
    assert.equal(defaultTitle.occurredAt, new Date(createdDefault).toISOString())
    assert.ok(defaultTitle.summary.includes('Last prompt: \n'))
    assert.ok(
      defaultTitle.summary.includes(`Updated: ${new Date(createdDefault).toISOString()}`)
    )

    const ids = result.items.map((item) => item.id)
    for (const excluded of [
      'kimi:session:sess_archived',
      'kimi:session:sess_p1',
      'kimi:session:sess_p2',
      'kimi:session:sess_p3',
      'kimi:session:sess_other',
      'kimi:session:cache',
      'kimi:session:other'
    ]) {
      assert.ok(!ids.includes(excluded), `${excluded} should be excluded`)
    }
    assert.equal(result.totalBytes, result.items.reduce((sum, item) => sum + itemBytes(item), 0))
  })
})

test('caps results at 30 items by default and honors lower maxItems', async () => {
  await withTempDir(async (dir) => {
    const projectDir = path.join(dir, 'project')
    fs.mkdirSync(projectDir, { recursive: true })
    const kimiHome = path.join(dir, 'kimi')
    writeKimiProjects(kimiHome, { proj: { root: projectDir } })
    const base = Date.UTC(2026, 0, 1, 0, 0, 0)
    for (let index = 0; index < 35; index += 1) {
      writeKimiSession(kimiHome, 'proj', `session_${String(index).padStart(2, '0')}`, {
        id: `sess_${index}`,
        cwd: projectDir,
        title: `Session ${index}`,
        updatedAt: base + index * 60_000,
        archived: false
      })
    }
    const dbPath = path.join(dir, 'empty.db')
    createOrcaDb(dbPath, { tasks: [] })

    const result = await collectIncremental({
      projectPath: projectDir,
      orcaDbPath: dbPath,
      kimiHome,
      homeDir: dir,
      env: {}
    })
    assert.equal(result.items.length, 30)
    assert.equal(result.items[0].id, 'kimi:session:sess_34')
    assert.equal(result.items[29].id, 'kimi:session:sess_5')
    assert.equal(result.totalBytes, result.items.reduce((sum, item) => sum + itemBytes(item), 0))

    const limited = await collectIncremental({
      projectPath: projectDir,
      orcaDbPath: dbPath,
      kimiHome,
      homeDir: dir,
      maxItems: 2,
      env: {}
    })
    assert.deepEqual(limited.items.map((item) => item.id), [
      'kimi:session:sess_34',
      'kimi:session:sess_33'
    ])

    // Hard ceiling: a larger request never returns more than 30.
    const raised = await collectIncremental({
      projectPath: projectDir,
      orcaDbPath: dbPath,
      kimiHome,
      homeDir: dir,
      maxItems: 100,
      env: {}
    })
    assert.equal(raised.items.length, 30)
  })
})

test('enforces the 32 KiB text cap by truncating or skipping items', async () => {
  await withTempDir(async (dir) => {
    const projectDir = path.join(dir, 'project')
    fs.mkdirSync(projectDir, { recursive: true })
    const dbPath = path.join(dir, 'orca', 'orchestration.db')
    const tasks: FakeTask[] = []
    for (let index = 0; index < 12; index += 1) {
      const stamp = `2026-01-03 00:${String(index).padStart(2, '0')}:00`
      tasks.push({
        id: `task_${index}`,
        taskTitle: 'T'.repeat(200),
        spec: 'S'.repeat(500),
        result: 'R'.repeat(5000),
        status: 'completed',
        createdAt: stamp,
        completedAt: stamp,
        dispatches: [{ dispatchId: `ctx_${index}`, worktreeId: projectDir }]
      })
    }
    createOrcaDb(dbPath, { tasks })

    const result = await collectIncremental({
      projectPath: projectDir,
      orcaDbPath: dbPath,
      kimiHome: path.join(dir, 'missing-kimi'),
      homeDir: dir,
      env: {}
    })
    assert.deepEqual(result.skipped, ['kimi-missing'])
    assert.equal(result.items.length, 10)
    assert.equal(result.totalBytes, 32 * 1024)
    assert.equal(result.totalBytes, result.items.reduce((sum, item) => sum + itemBytes(item), 0))
    assert.deepEqual(result.items.map((item) => item.id), [
      'orca:task:task_11',
      'orca:task:task_10',
      'orca:task:task_9',
      'orca:task:task_8',
      'orca:task:task_7',
      'orca:task:task_6',
      'orca:task:task_5',
      'orca:task:task_4',
      'orca:task:task_3',
      'orca:task:task_2'
    ])
    const full = result.items[0]
    assert.equal(full.title.length, 120)
    assert.equal(full.specExcerpt?.length, 400)
    assert.equal(full.conclusion?.length, 1200)
    assert.equal(itemBytes(full), 3466)
    const partial = result.items[9]
    assert.equal(partial.summary.length, 1054)
    assert.equal(partial.conclusion, undefined)
    assert.equal(itemBytes(partial), 1574)

    // UTF-8 byte truncation never splits multi-byte characters.
    const unicodeDb = path.join(dir, 'unicode', 'orchestration.db')
    createOrcaDb(unicodeDb, {
      tasks: [
        {
          id: 'task_unicode',
          taskTitle: '中文任务',
          spec: '中'.repeat(500),
          result: '文'.repeat(500),
          status: 'completed',
          createdAt: '2026-01-04 00:00:00',
          completedAt: '2026-01-04 00:00:00',
          dispatches: [{ dispatchId: 'ctx_unicode', worktreeId: projectDir }]
        }
      ]
    })
    const unicodeResult = await collectIncremental({
      projectPath: projectDir,
      orcaDbPath: unicodeDb,
      kimiHome: path.join(dir, 'missing-kimi'),
      homeDir: dir,
      maxBytes: 2000,
      env: {}
    })
    assert.equal(unicodeResult.items.length, 1)
    assert.ok(unicodeResult.totalBytes <= 2000)
    assert.equal(unicodeResult.totalBytes, itemBytes(unicodeResult.items[0]))
    const unicodeItem = unicodeResult.items[0]
    assert.equal(Buffer.from(unicodeItem.summary, 'utf8').toString('utf8'), unicodeItem.summary)
    assert.ok(Buffer.byteLength(unicodeItem.summary, 'utf8') <= 2000)
    assert.equal(unicodeItem.conclusion, undefined)
  })
})

test('merges both sources newest-first deterministically and keeps invalid dates last', async () => {
  await withTempDir(async (dir) => {
    const projectDir = path.join(dir, 'project')
    fs.mkdirSync(projectDir, { recursive: true })
    const dbPath = path.join(dir, 'orca', 'orchestration.db')
    const tasks: FakeTask[] = [
      {
        id: 'task_b',
        taskTitle: 'ISO task',
        spec: 'B',
        result: 'B result',
        status: 'completed',
        createdAt: '2026-01-05 08:00:00',
        completedAt: '2026-01-05T11:00:00.000Z',
        dispatches: [{ dispatchId: 'ctx_b', worktreeId: projectDir }]
      },
      {
        id: 'task_a',
        taskTitle: 'SQLite task A',
        spec: 'A',
        result: 'A result',
        status: 'completed',
        createdAt: '2026-01-05 08:00:00',
        completedAt: '2026-01-05 10:00:00',
        dispatches: [{ dispatchId: 'ctx_a', worktreeId: projectDir }]
      },
      {
        id: 'task_a2',
        taskTitle: 'SQLite task A2',
        spec: 'A2',
        result: 'A2 result',
        status: 'completed',
        createdAt: '2026-01-05 08:00:00',
        completedAt: '2026-01-05 10:00:00',
        dispatches: [{ dispatchId: 'ctx_a2', worktreeId: projectDir }]
      },
      {
        id: 'task_early',
        taskTitle: 'Early task',
        spec: 'E',
        result: 'E result',
        status: 'completed',
        createdAt: '2026-01-05 08:00:00',
        completedAt: '2026-01-05 09:00:00',
        dispatches: [{ dispatchId: 'ctx_early', worktreeId: projectDir }]
      },
      {
        id: 'task_created',
        taskTitle: 'Created fallback',
        spec: 'C',
        result: 'C result',
        status: 'completed',
        createdAt: '2026-01-05 08:00:00',
        completedAt: null,
        dispatches: [{ dispatchId: 'ctx_created', worktreeId: projectDir }]
      },
      {
        id: 'task_invalid',
        taskTitle: 'Invalid time',
        spec: 'I',
        result: 'I result',
        status: 'completed',
        createdAt: '2026-01-05 08:00:00',
        completedAt: 'not-a-timestamp',
        dispatches: [{ dispatchId: 'ctx_invalid', worktreeId: projectDir }]
      }
    ]
    createOrcaDb(dbPath, { tasks })

    const kimiHome = path.join(dir, 'kimi')
    writeKimiProjects(kimiHome, { proj: { root: projectDir } })
    const noon = Date.UTC(2026, 0, 5, 12, 0, 0)
    const ten = Date.UTC(2026, 0, 5, 10, 0, 0)
    writeKimiSession(kimiHome, 'proj', 'session_noon', {
      id: 'sess_noon',
      cwd: projectDir,
      title: 'Noon session',
      updatedAt: noon,
      archived: false
    })
    writeKimiSession(kimiHome, 'proj', 'session_tie', {
      id: 'sess_tie',
      cwd: projectDir,
      title: 'Tie session',
      updatedAt: ten,
      archived: false
    })

    const input = {
      projectPath: projectDir,
      orcaDbPath: dbPath,
      kimiHome,
      homeDir: dir,
      now: new Date('2026-02-01T00:00:00.000Z'),
      env: {}
    }
    const first = await collectIncremental(input)
    const second = await collectIncremental(input)
    assert.deepEqual(first, second)
    assert.deepEqual(first.items.map((item) => item.id), [
      'kimi:session:sess_noon',
      'orca:task:task_b',
      'orca:task:task_a',
      'orca:task:task_a2',
      'kimi:session:sess_tie',
      'orca:task:task_early',
      'orca:task:task_created',
      'orca:task:task_invalid'
    ])
    const byId = new Map(first.items.map((item) => [item.id, item]))
    assert.equal(byId.get('orca:task:task_a')?.occurredAt, '2026-01-05T10:00:00.000Z')
    assert.equal(byId.get('orca:task:task_b')?.occurredAt, '2026-01-05T11:00:00.000Z')
    assert.equal(byId.get('orca:task:task_created')?.occurredAt, '2026-01-05T08:00:00.000Z')
    assert.equal(byId.get('orca:task:task_invalid')?.occurredAt, 'not-a-timestamp')
    assert.equal(byId.get('kimi:session:sess_noon')?.occurredAt, new Date(noon).toISOString())
    assert.deepEqual(first.skipped, [])
  })
})

test('never writes to the database or Kimi directories', async () => {
  await withTempDir(async (dir) => {
    const projectDir = path.join(dir, 'project')
    fs.mkdirSync(projectDir, { recursive: true })
    const homeDir = path.join(dir, 'home')
    const dbPath = path.join(homeDir, 'Library', 'Application Support', 'orca', 'orchestration.db')
    createOrcaDb(dbPath, {
      tasks: [
        {
          id: 'task_readonly',
          taskTitle: 'Read only task',
          spec: 'Read only spec',
          result: 'Read only result',
          status: 'completed',
          createdAt: '2026-01-06 09:00:00',
          completedAt: '2026-01-06 10:00:00',
          dispatches: [{ dispatchId: 'ctx_readonly', worktreeId: projectDir }]
        }
      ]
    })
    const kimiHome = path.join(homeDir, '.kimi-code')
    writeKimiProjects(kimiHome, { proj: { root: projectDir } })
    writeKimiSession(kimiHome, 'proj', 'session_readonly', {
      id: 'sess_readonly',
      cwd: projectDir,
      title: 'Read only session',
      updatedAt: Date.UTC(2026, 0, 6, 11, 0, 0),
      archived: false
    })
    fs.chmodSync(dbPath, 0o444)

    const before = treeStamp(dir)
    const result = await collectIncremental({
      projectPath: projectDir,
      orcaDbPath: dbPath,
      kimiHome,
      homeDir,
      env: {}
    })
    const after = treeStamp(dir)

    assert.deepEqual(after, before)
    assert.deepEqual(result.items.map((item) => item.id), [
      'kimi:session:sess_readonly',
      'orca:task:task_readonly'
    ])
    assert.deepEqual(result.skipped, [])
  })
})

// ---------------------------------------------------------------------------
// New: worker-session noise, sub-worktree aggregation, precise worker_done pairing,
// boilerplate stripping and low-signal task filtering.

test('skips Kimi sessions whose first prompt is an Orca worker template', async () => {
  await withTempDir(async (dir) => {
    const projectDir = path.join(dir, 'project')
    fs.mkdirSync(projectDir, { recursive: true })
    const kimiHome = path.join(dir, 'kimi')
    writeKimiProjects(kimiHome, { proj: { root: projectDir } })

    writeKimiSession(kimiHome, 'proj', 'session_worker_title', {
      id: 'sess_worker_title',
      cwd: projectDir,
      title: 'You are working inside Orca, a multi-agent IDE. You are a dispatched worker.',
      lastPrompt: 'Continue the task',
      updatedAt: Date.UTC(2026, 0, 7, 10, 0, 0),
      archived: false
    })
    writeKimiSession(kimiHome, 'proj', 'session_worker_last', {
      id: 'sess_worker_last',
      cwd: projectDir,
      title: 'Worker task',
      lastPrompt: 'You are a dispatched worker. Your task ID is task_123.',
      updatedAt: Date.UTC(2026, 0, 7, 10, 1, 0),
      archived: false
    })
    writeKimiSession(kimiHome, 'proj', 'session_worker_custom', {
      id: 'sess_worker_custom',
      cwd: projectDir,
      title: 'Renamed session',
      custom: { firstPrompt: 'You are working inside Orca ...' },
      updatedAt: Date.UTC(2026, 0, 7, 10, 2, 0),
      archived: false
    })
    writeKimiSession(kimiHome, 'proj', 'session_normal', {
      id: 'sess_normal',
      cwd: projectDir,
      title: 'Normal developer session',
      lastPrompt: 'Please fix the export bug',
      updatedAt: Date.UTC(2026, 0, 7, 10, 3, 0),
      archived: false
    })

    const result = await collectIncremental({
      projectPath: projectDir,
      orcaDbPath: path.join(dir, 'missing.db'),
      kimiHome,
      homeDir: dir,
      env: {}
    })
    assert.deepEqual(result.items.map((item) => item.id), ['kimi:session:sess_normal'])
    const summary = result.items[0].summary
    assert.equal(summary.includes('You are working inside Orca'), false)
    assert.equal(summary.includes('You are a dispatched worker'), false)
  })
})

test('aggregates child worktrees by repoId prefix, descendant path and /workspaces/<repoName>/', async () => {
  await withTempDir(async (dir) => {
    const root = path.join(dir, 'workspace', 'demo-app')
    const worktreePath = path.join(dir, 'extra-worktree')
    fs.mkdirSync(root, { recursive: true })
    fs.mkdirSync(worktreePath, { recursive: true })
    const workspacesChild = path.join(dir, 'workspaces', 'demo-app', 'feature-b')
    const dbPath = path.join(dir, 'orca', 'orchestration.db')

    const makeTask = (
      id: string,
      worktreeId: string,
      dispatchId: string
    ): FakeTask => ({
      id,
      taskTitle: `Task ${id}`,
      spec: `Spec ${id}`,
      result: `Conclusion ${id}`,
      status: 'completed',
      createdAt: '2026-02-02 10:00:00',
      completedAt: '2026-02-02 10:30:00',
      dispatches: [{ dispatchId, worktreeId }]
    })

    createOrcaDb(dbPath, {
      tasks: [
        makeTask('task_exact', `repo-x::${root}`, 'ctx_exact'),
        makeTask('task_same_repo', 'repo-x::/somewhere/other/worktree', 'ctx_same_repo'),
        makeTask('task_processed_anchor', `repo-y::${root}`, 'ctx_anchor'),
        makeTask('task_repo_after_processed_anchor', 'repo-y::/another/place', 'ctx_after_anchor'),
        makeTask('task_child_descendant', `repo-y::${path.join(root, 'feature-a')}`, 'ctx_child'),
        makeTask('task_workspaces_pattern', `repo-z::${workspacesChild}`, 'ctx_workspaces'),
        makeTask('task_worktree_child', `repo-w::${path.join(worktreePath, 'sub-branch')}`, 'ctx_wt'),
        makeTask('task_other_project', path.join(dir, 'unrelated-project'), 'ctx_other')
      ]
    })

    const result = await collectIncremental({
      projectPath: root,
      worktreePaths: [worktreePath],
      processedIds: ['orca:task:task_processed_anchor'],
      orcaDbPath: dbPath,
      kimiHome: path.join(dir, 'missing-kimi'),
      homeDir: dir,
      env: {}
    })
    const ids = result.items.map((item) => item.id)
    assert.deepEqual(ids.sort(), [
      'orca:task:task_child_descendant',
      'orca:task:task_exact',
      'orca:task:task_repo_after_processed_anchor',
      'orca:task:task_same_repo',
      'orca:task:task_workspaces_pattern',
      'orca:task:task_worktree_child'
    ])
    assert.equal(ids.includes('orca:task:task_processed_anchor'), false)
    assert.equal(ids.includes('orca:task:task_other_project'), false)
  })
})

test('pairs worker_done reports by payload taskId or dispatchId, never by run_id alone', async () => {
  await withTempDir(async (dir) => {
    const projectDir = path.join(dir, 'project')
    fs.mkdirSync(projectDir, { recursive: true })
    const dbPath = path.join(dir, 'orca', 'orchestration.db')
    createOrcaDb(dbPath, {
      tasks: [
        {
          id: 'task_a',
          taskTitle: 'Task A',
          spec: 'Spec A',
          result: null,
          status: 'completed',
          createdAt: '2026-02-03 09:00:00',
          completedAt: '2026-02-03 10:00:00',
          dispatches: [{ dispatchId: 'ctx_a', worktreeId: projectDir }]
        },
        {
          id: 'task_b',
          taskTitle: 'Task B',
          spec: 'Spec B',
          result: null,
          status: 'completed',
          createdAt: '2026-02-03 09:01:00',
          completedAt: '2026-02-03 10:01:00',
          dispatches: [{ dispatchId: 'ctx_b', worktreeId: projectDir }]
        }
      ],
      messages: [
        {
          id: 1,
          runId: 'run_shared',
          taskId: 'task_a',
          dispatchId: 'ctx_a',
          body: 'Older conclusion A',
          createdAt: '2026-02-03 10:00:00'
        },
        {
          id: 2,
          runId: 'run_shared',
          taskId: 'task_b',
          dispatchId: 'ctx_b',
          body: 'Conclusion B only',
          createdAt: '2026-02-03 10:01:00'
        },
        {
          id: 3,
          runId: 'run_shared',
          dispatchId: 'ctx_a',
          body: 'Dispatch-only conclusion A',
          createdAt: '2026-02-03 10:02:00'
        },
        {
          id: 4,
          runId: 'run_shared',
          taskId: 'task_a',
          body: 'Newest taskId conclusion A',
          createdAt: '2026-02-03 10:03:00'
        },
        {
          id: 5,
          runId: 'run_shared',
          taskId: 'task_other',
          dispatchId: 'ctx_other',
          body: 'Stray same-run report for another task',
          createdAt: '2026-02-03 10:04:00'
        }
      ]
    })

    const result = await collectIncremental({
      projectPath: projectDir,
      orcaDbPath: dbPath,
      kimiHome: path.join(dir, 'missing-kimi'),
      homeDir: dir,
      env: {}
    })
    const byId = new Map(result.items.map((item) => [item.id, item]))
    assert.equal(byId.get('orca:task:task_a')?.conclusion, 'Newest taskId conclusion A')
    assert.equal(byId.get('orca:task:task_b')?.conclusion, 'Conclusion B only')
    assert.equal(byId.get('orca:task:task_a')?.conclusion?.includes('Stray'), false)
    assert.equal(byId.get('orca:task:task_b')?.conclusion?.includes('Stray'), false)
  })
})

test('strips multi-agent boilerplate, filters noise or non-succeeded tasks and empty conclusions', async () => {
  await withTempDir(async (dir) => {
    const projectDir = path.join(dir, 'project')
    fs.mkdirSync(projectDir, { recursive: true })
    const dbPath = path.join(dir, 'orca', 'orchestration.db')
    const noisySpec = [
      '本任务明确授权并优先按 `multi-agent-mode` 自主使用一层内部子代理：宽检索优先 `wide-explorer`、重型构建优先 `bounded-worker`。',
      '子代理禁继续派生下级；禁止擅自加起独立复核 Worker。',
      '',
      '# 任务目标',
      '实现报表导出接口时必须复用现有权限校验，禁止绕过租户隔离。',
      '',
      '## 验收标准',
      '导出文件列顺序与服务端分页一致。'
    ].join('\n')

    createOrcaDb(dbPath, {
      tasks: [
        {
          id: 'task_clean',
          taskTitle: '实现报表导出接口',
          spec: noisySpec,
          result: '已实现导出接口并通过校验',
          status: 'completed',
          createdAt: '2026-02-04 09:00:00',
          completedAt: '2026-02-04 10:00:00',
          dispatches: [{ dispatchId: 'ctx_clean', worktreeId: projectDir }]
        },
        {
          id: 'task_probe_title',
          taskTitle: '只读探针：扫描服务注册关系',
          spec: 'Read only probe',
          result: 'Probe report written to /tmp/probe.md',
          status: 'completed',
          createdAt: '2026-02-04 09:01:00',
          completedAt: '2026-02-04 10:01:00',
          dispatches: [{ dispatchId: 'ctx_probe_title', worktreeId: projectDir }]
        },
        {
          id: 'task_repost_report',
          taskTitle: '补发完整排查报告',
          spec: '把 /tmp/report.md 发送给协调者',
          result: 'Report reposted',
          status: 'completed',
          createdAt: '2026-02-04 09:02:00',
          completedAt: '2026-02-04 10:02:00',
          dispatches: [{ dispatchId: 'ctx_report', worktreeId: projectDir }]
        },
        {
          id: 'task_probe_goal',
          taskTitle: '检查接口返回',
          spec: '# 任务目标\n执行一次性探针确认 Mapper 返回字段',
          result: 'Confirmed fields',
          status: 'completed',
          createdAt: '2026-02-04 09:03:00',
          completedAt: '2026-02-04 10:03:00',
          dispatches: [{ dispatchId: 'ctx_probe_goal', worktreeId: projectDir }]
        },
        {
          id: 'task_failed_dispatch',
          taskTitle: '失败的任务',
          spec: 'Some real task',
          result: 'Should be ignored because dispatch failed',
          status: 'completed',
          createdAt: '2026-02-04 09:04:00',
          completedAt: '2026-02-04 10:04:00',
          dispatches: [
            { dispatchId: 'ctx_failed', worktreeId: projectDir, state: 'failed' }
          ]
        },
        {
          id: 'task_empty_conclusion',
          taskTitle: '无结论任务',
          spec: 'Some spec',
          result: null,
          status: 'completed',
          createdAt: '2026-02-04 09:05:00',
          completedAt: '2026-02-04 10:05:00',
          dispatches: [{ dispatchId: 'ctx_empty', worktreeId: projectDir }]
        }
      ],
      messages: [
        {
          id: 1,
          dispatchId: 'ctx_empty',
          taskId: 'task_empty_conclusion',
          body: '   ',
          createdAt: '2026-02-04 10:05:00'
        }
      ]
    })

    const result = await collectIncremental({
      projectPath: projectDir,
      orcaDbPath: dbPath,
      kimiHome: path.join(dir, 'missing-kimi'),
      homeDir: dir,
      env: {}
    })
    assert.deepEqual(result.items.map((item) => item.id), ['orca:task:task_clean'])
    const item = result.items[0]
    assert.equal(item.specExcerpt?.includes('multi-agent-mode'), false)
    assert.equal(item.specExcerpt?.includes('一层内部子代理'), false)
    assert.equal(item.specExcerpt?.includes('宽检索优先'), false)
    assert.equal(item.specExcerpt?.startsWith('# 任务目标'), true)
    assert.match(item.specExcerpt ?? '', /实现报表导出接口时必须复用现有权限校验/)
    assert.match(item.specExcerpt ?? '', /导出文件列顺序与服务端分页一致/)
  })
})

// ---------------------------------------------------------------------------
// Linked Orca Bots and owner-decision turns (bot-chat)

const DEMO_REPO_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_REPO_ID = '22222222-2222-4222-8222-222222222222'
const DEMO_BOT_ID = '33333333-3333-4333-8333-333333333333'
const DEMO_BOT_WORKSPACE_ID = '44444444-4444-4444-8444-444444444444'

function writeBotFixture(
  botsRoot: string,
  dirName: string,
  bot: Record<string, unknown>,
  soul?: string
): string {
  const dir = path.join(botsRoot, dirName)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'bot.json'), JSON.stringify(bot))
  if (soul !== undefined) fs.writeFileSync(path.join(dir, 'SOUL.md'), soul)
  return dir
}

interface FakeSessionRow {
  sessionId: string
  workspaceId: string
  lastActivityAt?: number | null
}

interface FakeJournalRow {
  sessionId: string
  sequence: number
  prompt?: boolean
  assistantProse?: boolean
  hidden?: boolean
  ordinal?: number
  text?: string
  blocks?: unknown[]
  from?: string
  role?: string
  observedAt?: number | null
}

function createSessionDb(
  dbPath: string,
  seed: { sessions: FakeSessionRow[]; items: FakeJournalRow[] }
): void {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  try {
    db.exec(`
      CREATE TABLE journal_chat_state (
        session_id TEXT,
        workspace_id TEXT,
        epoch TEXT,
        last_sequence INTEGER,
        last_activity_at INTEGER
      );
      CREATE TABLE journal_items (
        session_id TEXT,
        epoch TEXT,
        item_id TEXT,
        ordinal INTEGER,
        sequence INTEGER,
        hidden INTEGER,
        prompt INTEGER,
        assistant_prose INTEGER,
        payload_json TEXT
      );
    `)
    const insertSession = db.prepare(
      `INSERT INTO journal_chat_state (session_id, workspace_id, epoch, last_sequence, last_activity_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    for (const session of seed.sessions) {
      insertSession.run(
        session.sessionId,
        session.workspaceId,
        'epoch-demo',
        100,
        session.lastActivityAt ?? null
      )
    }
    const insertItem = db.prepare(
      `INSERT INTO journal_items
         (session_id, epoch, item_id, ordinal, sequence, hidden, prompt, assistant_prose, payload_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    seed.items.forEach((item, index) => {
      const blocks = item.blocks ?? [{ type: 'text', text: item.text ?? '' }]
      const body: Record<string, unknown> = {
        kind: 'message',
        role: item.role ?? (item.assistantProse ? 'assistant' : 'user'),
        blocks
      }
      if (item.from !== undefined) body.from = item.from
      const payload = {
        itemId: `item_${index}`,
        revision: 1,
        sequence: item.sequence,
        ...(item.observedAt !== undefined && item.observedAt !== null
          ? { observedAt: item.observedAt }
          : {}),
        body
      }
      insertItem.run(
        item.sessionId,
        'epoch-demo',
        `item_${index}`,
        item.ordinal ?? index,
        item.sequence,
        item.hidden ? 1 : 0,
        item.prompt ? 1 : 0,
        item.assistantProse ? 1 : 0,
        JSON.stringify(payload)
      )
    })
  } finally {
    db.close()
  }
}

interface IndexedSessionRow {
  sessionId: string
  workspaceId: string
  lastSequence?: number
  lastActivityAt?: number | null
}

interface IndexedJournalRow extends FakeJournalRow {
  root?: number
  messageRole?: string
  commandEntry?: number
}

function createIndexedSessionDb(
  dbPath: string,
  seed: { sessions: IndexedSessionRow[]; items: IndexedJournalRow[] }
): void {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  try {
    db.exec(`
      CREATE TABLE journal_chat_state (
        session_id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        epoch TEXT,
        last_sequence INTEGER NOT NULL DEFAULT 0,
        last_activity_at INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE journal_items (
        session_id TEXT NOT NULL,
        epoch TEXT NOT NULL,
        item_id TEXT NOT NULL,
        ordinal INTEGER NOT NULL,
        sequence INTEGER NOT NULL,
        sequence_index INTEGER NOT NULL DEFAULT 0,
        hidden INTEGER NOT NULL DEFAULT 0,
        root INTEGER NOT NULL DEFAULT 1,
        message_role TEXT,
        command_entry INTEGER NOT NULL DEFAULT 0,
        prompt INTEGER NOT NULL DEFAULT 0,
        assistant_prose INTEGER NOT NULL DEFAULT 0,
        payload_json TEXT NOT NULL
      );
      CREATE INDEX journal_items_status_prompt
        ON journal_items(session_id, epoch, sequence, sequence_index, ordinal)
        WHERE hidden = 0 AND prompt = 1;
      CREATE INDEX journal_items_status_prose
        ON journal_items(session_id, epoch, sequence, sequence_index, ordinal)
        WHERE hidden = 0 AND root = 1 AND message_role = 'assistant' AND command_entry = 0 AND assistant_prose = 1;
      CREATE INDEX journal_items_status_assistant
        ON journal_items(session_id, epoch)
        WHERE hidden = 0 AND message_role = 'assistant';
    `)
    const insertSession = db.prepare(
      `INSERT INTO journal_chat_state (session_id, workspace_id, epoch, last_sequence, last_activity_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    for (const session of seed.sessions) {
      insertSession.run(
        session.sessionId,
        session.workspaceId,
        'epoch-demo',
        session.lastSequence ?? 100,
        session.lastActivityAt ?? null
      )
    }
    const insertItem = db.prepare(
      `INSERT INTO journal_items
         (session_id, epoch, item_id, ordinal, sequence, sequence_index, hidden, root,
          message_role, command_entry, prompt, assistant_prose, payload_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    seed.items.forEach((item, index) => {
      const blocks = item.blocks ?? [{ type: 'text', text: item.text ?? '' }]
      const role = item.role ?? (item.assistantProse ? 'assistant' : 'user')
      const body: Record<string, unknown> = { kind: 'message', role, blocks }
      if (item.from !== undefined) body.from = item.from
      const payload = {
        itemId: `item_${index}`,
        revision: 1,
        sequence: item.sequence,
        ...(item.observedAt !== undefined && item.observedAt !== null
          ? { observedAt: item.observedAt }
          : {}),
        body
      }
      insertItem.run(
        item.sessionId,
        'epoch-demo',
        `item_${index}`,
        item.ordinal ?? index,
        item.sequence,
        index,
        item.hidden ? 1 : 0,
        item.root ?? 1,
        item.messageRole ?? role,
        item.commandEntry ?? 0,
        item.prompt ? 1 : 0,
        item.assistantProse ? 1 : 0,
        JSON.stringify(payload)
      )
    })
  } finally {
    db.close()
  }
}

test('discoverProjectBots links by skillProjects and guarded SOUL.md fallback', async () => {
  await withTempDir(async (dir) => {
    const projectPath = path.join(dir, 'demo-app')
    const otherRepo = path.join(dir, 'demo-other')
    fs.mkdirSync(projectPath, { recursive: true })
    fs.mkdirSync(otherRepo, { recursive: true })
    const botsRoot = path.join(dir, 'bots')

    const botA = writeBotFixture(botsRoot, 'demo-bot-a', {
      id: DEMO_BOT_ID,
      name: 'Demo Bot A',
      skillProjects: [DEMO_REPO_ID]
    })
    const botB = writeBotFixture(
      botsRoot,
      'demo-bot-b',
      { id: 'demo-bot-b', name: 'Demo Bot B' },
      `Only work in ${projectPath} on checkout flows.`
    )
    writeBotFixture(
      botsRoot,
      'demo-bot-c',
      { name: 'Demo Bot C' },
      `Primary repo: ${projectPath}\nAlso maintains ${otherRepo}.`
    )
    writeBotFixture(
      botsRoot,
      'demo-bot-d',
      { name: 'Demo Bot D', skillProjects: [OTHER_REPO_ID] },
      `Mentions ${projectPath} but is scoped to another project.`
    )
    writeBotFixture(botsRoot, 'demo-bot-e', {
      name: 'Demo Bot E',
      skillProjects: [OTHER_REPO_ID]
    })
    const botF = writeBotFixture(
      botsRoot,
      'demo-bot-f',
      { name: 'Demo Bot F' },
      `Work only in ${projectPath}; read ${projectPath}/README.md. Runtime /usr/bin/node.`
    )

    const workspaces = [
      { id: DEMO_BOT_WORKSPACE_ID, kind: 'folder', name: 'demo-bot-a', path: botA, hostId: 'local' },
      { id: 'ws-b', kind: 'worktree', name: 'demo-bot-b', path: botB, hostId: 'local' },
      { id: 'ws-f', kind: 'worktree', name: 'demo-bot-f', path: botF, hostId: 'local' }
    ]

    const linked = discoverProjectBots({
      projectPath,
      orcaRepoId: DEMO_REPO_ID,
      botsRoot,
      workspaces
    })
    assert.deepEqual(linked, [
      {
        id: DEMO_BOT_ID,
        name: 'Demo Bot A',
        folderPath: botA,
        workspaceId: `folder:${DEMO_BOT_WORKSPACE_ID}`
      },
      {
        id: 'demo-bot-b',
        name: 'Demo Bot B',
        folderPath: botB,
        workspaceId: 'folder:ws-b'
      },
      {
        id: 'demo-bot-f',
        name: 'Demo Bot F',
        folderPath: botF,
        workspaceId: 'folder:ws-f'
      }
    ])

    // Existing folder: workspace ids are preserved.
    const preserved = discoverProjectBots({
      projectPath,
      orcaRepoId: DEMO_REPO_ID,
      botsRoot,
      workspaces: [{ id: 'folder:keep-me', kind: 'folder', path: botA }]
    })
    assert.equal(preserved.find((bot) => bot.id === DEMO_BOT_ID)?.workspaceId, 'folder:keep-me')
    assert.equal(preserved.find((bot) => bot.id === 'demo-bot-b')?.workspaceId, '')

    // Env override works when botsRoot is omitted; without a repo id only SOUL fallback applies.
    const envLinked = discoverProjectBots({
      projectPath,
      orcaRepoId: DEMO_REPO_ID,
      env: { ORCA_BOTS_HOME: botsRoot }
    })
    assert.deepEqual(
      envLinked.map((bot) => bot.name),
      ['Demo Bot A', 'Demo Bot B', 'Demo Bot F']
    )
    assert.equal(envLinked[0].workspaceId, '')

    const fallbackOnly = discoverProjectBots({ projectPath, botsRoot, workspaces })
    assert.deepEqual(
      fallbackOnly.map((bot) => bot.name),
      ['Demo Bot B', 'Demo Bot F']
    )
    assert.equal(fallbackOnly[0].workspaceId, 'folder:ws-b')
  })
})

test('collectIncremental extracts owner decisions and paired Bot replies from the session DB', async () => {
  await withTempDir(async (dir) => {
    const projectPath = path.join(dir, 'demo-app')
    fs.mkdirSync(projectPath, { recursive: true })
    const botsRoot = path.join(dir, 'bots')
    const botDir = writeBotFixture(botsRoot, 'demo-bot', {
      id: DEMO_BOT_ID,
      name: 'Demo Bot',
      skillProjects: [DEMO_REPO_ID]
    })
    const workspaceId = `folder:${DEMO_BOT_WORKSPACE_ID}`
    const workspaces = [
      { id: DEMO_BOT_WORKSPACE_ID, kind: 'folder', name: 'demo-bot', path: botDir, hostId: 'local' }
    ]
    const dbPath = path.join(dir, 'agent-session-domain.db')
    const baseMs = Date.UTC(2026, 5, 1, 8, 0, 0)
    const longOwnerText = `${'规则'.repeat(250)}。最终口径`
    createSessionDb(dbPath, {
      sessions: [
        { sessionId: 'bot-session-1', workspaceId, lastActivityAt: baseMs + 60_000 },
        { sessionId: 'other-session', workspaceId: 'folder:other-ws', lastActivityAt: baseMs + 30_000 }
      ],
      items: [
        {
          sessionId: 'bot-session-1',
          sequence: 2,
          prompt: true,
          text: '<USER_REQUEST>\n[Orca: bootstrap context]\n退款口径必须按支付时间归属到原订单，禁止按退款成功时间统计。\n</USER_REQUEST>',
          observedAt: baseMs
        },
        {
          sessionId: 'bot-session-1',
          sequence: 5,
          assistantProse: true,
          text: '中间草稿：稍后补充最终口径。',
          observedAt: baseMs + 1000
        },
        {
          sessionId: 'bot-session-1',
          sequence: 7,
          assistantProse: true,
          text: '最终结论：退款统计归属原支付订单，不是退款成功时间。',
          observedAt: baseMs + 2000
        },
        {
          sessionId: 'bot-session-1',
          sequence: 10,
          prompt: true,
          text: '好的',
          observedAt: baseMs + 3000
        },
        {
          sessionId: 'bot-session-1',
          sequence: 12,
          prompt: true,
          text: 'ok',
          observedAt: baseMs + 4000
        },
        {
          sessionId: 'bot-session-1',
          sequence: 20,
          prompt: true,
          text: '所有 SQL 只允许在 execution 层执行，Mapper 层严禁拼接业务过滤条件。',
          observedAt: baseMs + 10_000
        },
        {
          sessionId: 'bot-session-1',
          sequence: 22,
          assistantProse: true,
          text: '配对答复A：已记录 execution 层边界。',
          observedAt: baseMs + 11_000
        },
        {
          sessionId: 'bot-session-1',
          sequence: 25,
          prompt: true,
          text: '来自 Agent Mail 的消息，不应被当作所有者拍板采集到项目记忆中。',
          from: 'agent-mail',
          observedAt: baseMs + 12_000
        },
        {
          sessionId: 'bot-session-1',
          sequence: 26,
          assistantProse: true,
          text: '不应被配对到 owner prompt 20 的回复',
          observedAt: baseMs + 13_000
        },
        {
          sessionId: 'bot-session-1',
          sequence: 30,
          prompt: true,
          hidden: true,
          text: '这是一条被隐藏的消息，不应采集到结果中。',
          observedAt: baseMs + 14_000
        },
        {
          sessionId: 'bot-session-1',
          sequence: 40,
          prompt: true,
          text: longOwnerText,
          observedAt: baseMs + 15_000
        },
        {
          sessionId: 'bot-session-1',
          sequence: 42,
          assistantProse: true,
          text: '长消息配对结论',
          observedAt: baseMs + 16_000
        },
        {
          sessionId: 'other-session',
          sequence: 2,
          prompt: true,
          text: '另一个项目会话中的拍板内容，不应出现在本项目中。',
          observedAt: baseMs + 17_000
        }
      ]
    })

    const input = {
      projectPath,
      orcaRepoId: DEMO_REPO_ID,
      workspaces,
      botsRoot,
      sessionDbPath: dbPath,
      orcaDbPath: path.join(dir, 'missing-orca.db'),
      kimiHome: path.join(dir, 'missing-kimi'),
      homeDir: dir,
      env: {}
    }
    const result = await collectIncremental(input)
    assert.deepEqual(result.skipped, ['orca-db-missing', 'kimi-missing'])
    assert.deepEqual(
      result.items.map((item) => item.id),
      [
        'orca:bot-turn:bot-session-1:40',
        'orca:bot-turn:bot-session-1:20',
        'orca:bot-turn:bot-session-1:2'
      ]
    )
    const byId = new Map(result.items.map((item) => [item.id, item]))
    const first = byId.get('orca:bot-turn:bot-session-1:2')!
    assert.ok(first)
    assert.equal(first.source, 'bot-chat')
    assert.equal(first.kind, 'turn')
    assert.equal(first.worktreePath, botDir)
    assert.equal(first.occurredAt, new Date(baseMs).toISOString())
    assert.ok(first.title.startsWith('[所有者拍板 · Demo Bot] '))
    assert.ok(first.title.includes('退款口径必须按支付时间归属到原订单'))
    assert.equal(first.summary.includes('<USER_REQUEST>'), false)
    assert.equal(first.summary.includes('[Orca:'), false)
    assert.ok(
      first.summary.startsWith(
        'Owner: 退款口径必须按支付时间归属到原订单，禁止按退款成功时间统计。\nBot结论: '
      )
    )
    assert.ok(
      first.summary.includes('Bot结论: 最终结论：退款统计归属原支付订单，不是退款成功时间。')
    )
    assert.equal(first.summary.includes('中间草稿'), false)
    assert.equal(first.text, first.summary)

    const second = byId.get('orca:bot-turn:bot-session-1:20')!
    assert.ok(second)
    assert.ok(second.summary.includes('Bot结论: 配对答复A：已记录 execution 层边界。'))
    assert.equal(second.summary.includes('不应被配对到 owner prompt 20'), false)
    assert.equal(second.summary.includes('来自 Agent Mail'), false)
    assert.equal(second.summary.includes('隐藏的消息'), false)

    const longItem = byId.get('orca:bot-turn:bot-session-1:40')!
    assert.ok(longItem)
    const ownerExcerpt = longItem.summary.slice(
      'Owner: '.length,
      longItem.summary.indexOf('\nBot结论: ')
    )
    assert.equal(ownerExcerpt.length, 400)
    assert.ok(longItem.summary.includes('Bot结论: 长消息配对结论'))

    // processedIds dedupe skips already-consolidated turns.
    const remaining = await collectIncremental({
      ...input,
      processedIds: ['orca:bot-turn:bot-session-1:2', 'orca:bot-turn:bot-session-1:20']
    })
    assert.deepEqual(
      remaining.items.map((item) => item.id),
      ['orca:bot-turn:bot-session-1:40']
    )

    // Env override resolves the session DB path when no explicit path/config is given.
    const viaEnv = await collectIncremental({
      ...input,
      sessionDbPath: undefined,
      env: { ORCA_PROJECT_MEMORY_SESSION_DB: dbPath }
    })
    assert.deepEqual(
      viaEnv.items.map((item) => item.id),
      [
        'orca:bot-turn:bot-session-1:40',
        'orca:bot-turn:bot-session-1:20',
        'orca:bot-turn:bot-session-1:2'
      ]
    )
  })
})

test('bot-chat collection degrades cleanly when the session DB is missing or unreadable', async () => {
  await withTempDir(async (dir) => {
    const projectPath = path.join(dir, 'demo-app')
    fs.mkdirSync(projectPath, { recursive: true })
    const botsRoot = path.join(dir, 'bots')
    const botDir = writeBotFixture(botsRoot, 'demo-bot', {
      name: 'Demo Bot',
      skillProjects: [DEMO_REPO_ID]
    })
    const workspaces = [{ id: DEMO_BOT_WORKSPACE_ID, kind: 'folder', path: botDir }]
    const baseInput = {
      projectPath,
      orcaRepoId: DEMO_REPO_ID,
      workspaces,
      botsRoot,
      orcaDbPath: path.join(dir, 'missing-orca.db'),
      kimiHome: path.join(dir, 'missing-kimi'),
      homeDir: dir,
      env: {}
    }

    const missing = await collectIncremental({
      ...baseInput,
      sessionDbPath: path.join(dir, 'missing-session.db')
    })
    assert.deepEqual(missing.items, [])
    assert.deepEqual(missing.skipped, [
      'orca-db-missing',
      'kimi-missing',
      'orca-session-db-missing'
    ])

    const corruptPath = path.join(dir, 'corrupt-session.db')
    fs.writeFileSync(corruptPath, 'not a sqlite database')
    const corrupt = await collectIncremental({ ...baseInput, sessionDbPath: corruptPath })
    assert.deepEqual(corrupt.items, [])
    assert.deepEqual(corrupt.skipped, [
      'orca-db-missing',
      'kimi-missing',
      'orca-session-db-error'
    ])

    // With no linked bots an explicit session DB path is still checked for project chats.
    const unlinked = await collectIncremental({
      ...baseInput,
      botsRoot: path.join(dir, 'empty-bots'),
      sessionDbPath: path.join(dir, 'missing-session.db')
    })
    assert.deepEqual(unlinked.items, [])
    assert.deepEqual(unlinked.skipped, [
      'orca-db-missing',
      'kimi-missing',
      'orca-session-db-missing'
    ])

    assert.equal(
      resolveOrDefaultSessionDbPath({
        homeDir: dir,
        env: { ORCA_PROJECT_MEMORY_SESSION_DB: corruptPath }
      }),
      path.resolve(corruptPath)
    )
  })
})

test('reserves item and byte quota for bot-chat so newer Orca tasks cannot starve it', async () => {
  await withTempDir(async (dir) => {
    const projectPath = path.join(dir, 'demo-app')
    fs.mkdirSync(projectPath, { recursive: true })
    const botsRoot = path.join(dir, 'bots')
    const botDir = writeBotFixture(botsRoot, 'demo-bot', {
      name: 'Demo Bot',
      skillProjects: [DEMO_REPO_ID]
    })
    const workspaceId = `folder:${DEMO_BOT_WORKSPACE_ID}`
    const workspaces = [{ id: DEMO_BOT_WORKSPACE_ID, kind: 'folder', path: botDir }]
    const dbPath = path.join(dir, 'session.db')
    const oldBase = Date.UTC(2025, 0, 1, 0, 0, 0)
    const items: FakeJournalRow[] = []
    for (let index = 0; index < 12; index += 1) {
      const sequence = index * 10 + 2
      items.push({
        sessionId: 'bot-session',
        sequence,
        prompt: true,
        text: `所有者拍板规则 ${index}：所有跨层查询必须经由 execution 服务，禁止 Mapper 直接跨库查询。${'细节'.repeat(10)}`,
        observedAt: oldBase + index * 60_000
      })
      items.push({
        sessionId: 'bot-session',
        sequence: sequence + 2,
        assistantProse: true,
        text: `已确认规则 ${index}，将记录执行层边界。${'说明'.repeat(10)}`,
        observedAt: oldBase + index * 60_000 + 10_000
      })
    }
    createSessionDb(dbPath, {
      sessions: [
        {
          sessionId: 'bot-session',
          workspaceId,
          lastActivityAt: oldBase + 20 * 60_000
        }
      ],
      items
    })

    const orcaDbPath = path.join(dir, 'orca', 'orchestration.db')
    const tasks: FakeTask[] = []
    for (let index = 0; index < 30; index += 1) {
      tasks.push({
        id: `task_${String(index).padStart(2, '0')}`,
        taskTitle: `Task ${index}`,
        spec: `Spec ${index} ${'背景'.repeat(10)}`,
        result: `Result ${index} ${'结论'.repeat(15)}`,
        status: 'completed',
        createdAt: '2026-02-01 10:00:00',
        completedAt: `2026-02-01 10:${String(index).padStart(2, '0')}:00`,
        dispatches: [{ dispatchId: `ctx_${index}`, worktreeId: projectPath }]
      })
    }
    createOrcaDb(orcaDbPath, { tasks })

    const result = await collectIncremental({
      projectPath,
      orcaRepoId: DEMO_REPO_ID,
      workspaces,
      botsRoot,
      sessionDbPath: dbPath,
      orcaDbPath,
      kimiHome: path.join(dir, 'missing-kimi'),
      homeDir: dir,
      env: {}
    })
    assert.equal(result.items.length, 30)
    assert.ok(result.totalBytes <= 32 * 1024)
    const botItems = result.items.filter((item) => item.source === 'bot-chat')
    const orcaItems = result.items.filter((item) => item.source === 'orca')
    assert.equal(botItems.length, 10)
    assert.equal(orcaItems.length, 20)
    assert.equal(result.items[0].id, 'orca:task:task_29')
    assert.equal(botItems[0].id, 'orca:bot-turn:bot-session:112')
    assert.equal(result.totalBytes, result.items.reduce((sum, item) => sum + itemBytes(item), 0))
    // Output stays newest-first across sources.
    const timestamps = result.items.map((item) => Date.parse(item.occurredAt))
    for (let index = 1; index < timestamps.length; index += 1) {
      assert.ok(timestamps[index - 1] >= timestamps[index])
    }
  })
})
test('includes Windows LOCALAPPDATA candidates for Orca and session databases', async () => {
  await withTempDir(async (dir) => {
    const homeDir = path.join(dir, 'home')
    const appData = path.join(dir, 'Roaming')
    const localAppData = path.join(dir, 'Local')
    const env = { APPDATA: appData, LOCALAPPDATA: localAppData }
    assert.deepEqual(resolveOrcaDbPaths(homeDir, env), [
      path.join(homeDir, 'Library', 'Application Support', 'orca', 'orchestration.db'),
      path.join(homeDir, '.config', 'orca', 'orchestration.db'),
      path.join(appData, 'orca', 'orchestration.db'),
      path.join(localAppData, 'orca', 'orchestration.db')
    ])
    assert.deepEqual(resolveSessionDbPaths(homeDir, env), [
      path.join(homeDir, 'Library', 'Application Support', 'orca', 'agent-session-domain.db'),
      path.join(homeDir, '.config', 'orca', 'agent-session-domain.db'),
      path.join(appData, 'orca', 'agent-session-domain.db'),
      path.join(localAppData, 'orca', 'agent-session-domain.db')
    ])

    const profile = path.join(dir, 'profile')
    const fallbackOrca = resolveOrcaDbPaths(homeDir, { USERPROFILE: profile })
    assert.equal(
      fallbackOrca[fallbackOrca.length - 1],
      path.join(profile, 'AppData', 'Local', 'orca', 'orchestration.db')
    )
    const fallbackSession = resolveSessionDbPaths(homeDir, { USERPROFILE: profile })
    assert.equal(
      fallbackSession[fallbackSession.length - 1],
      path.join(profile, 'AppData', 'Local', 'orca', 'agent-session-domain.db')
    )

    const localRoot = path.join(dir, 'local-data')
    const localOrcaDb = path.join(localRoot, 'orca', 'orchestration.db')
    createOrcaDb(localOrcaDb, { tasks: [] })
    assert.equal(
      resolveOrDefaultOrcaDbPath({ homeDir, env: { LOCALAPPDATA: localRoot } }),
      localOrcaDb
    )
    const localSessionDb = path.join(localRoot, 'orca', 'agent-session-domain.db')
    fs.writeFileSync(localSessionDb, '')
    assert.equal(
      resolveOrDefaultSessionDbPath({ homeDir, env: { LOCALAPPDATA: localRoot } }),
      localSessionDb
    )
  })
})

test('collects owner decisions from project and worktree chats while filtering noise and Agent Mail', async () => {
  await withTempDir(async (dir) => {
    const projectPath = path.join(dir, 'demo-app')
    const worktreePath = path.join(dir, 'demo-app-feature')
    fs.mkdirSync(projectPath, { recursive: true })
    fs.mkdirSync(worktreePath, { recursive: true })
    const dbPath = path.join(dir, 'agent-session-domain.db')
    const baseMs = Date.UTC(2026, 6, 1, 8, 0, 0)
    const workspaces = [
      { id: 'ws-main', kind: 'worktree', projectId: DEMO_REPO_ID, path: projectPath },
      { id: 'ws-worktree', kind: 'worktree', projectId: DEMO_REPO_ID, path: worktreePath }
    ]
    createSessionDb(dbPath, {
      sessions: [
        { sessionId: 'project-chat-1', workspaceId: 'ws-main', lastActivityAt: baseMs + 60_000 },
        {
          sessionId: 'project-chat-2',
          workspaceId: `${DEMO_REPO_ID}::${worktreePath}`,
          lastActivityAt: baseMs + 120_000
        },
        {
          sessionId: 'project-chat-3',
          workspaceId: worktreePath,
          lastActivityAt: baseMs + 180_000
        },
        { sessionId: 'unrelated-chat', workspaceId: 'folder:unrelated', lastActivityAt: baseMs + 240_000 }
      ],
      items: [
        {
          sessionId: 'project-chat-1',
          sequence: 2,
          prompt: true,
          text: '项目报表口径统一按原支付订单时间归属退款，不按退款成功时间统计。',
          observedAt: baseMs
        },
        {
          sessionId: 'project-chat-1',
          sequence: 5,
          assistantProse: true,
          text: '中间草稿：稍后确认最终口径。',
          observedAt: baseMs + 1000
        },
        {
          sessionId: 'project-chat-1',
          sequence: 7,
          assistantProse: true,
          text: '最终结论：退款统计归属原支付订单时间。',
          observedAt: baseMs + 2000
        },
        { sessionId: 'project-chat-1', sequence: 10, prompt: true, text: '好的', observedAt: baseMs + 3000 },
        {
          sessionId: 'project-chat-1',
          sequence: 12,
          prompt: true,
          text: 'You are working inside Orca, a multi-agent IDE. You are a dispatched worker. === TASK === fix things',
          observedAt: baseMs + 4000
        },
        {
          sessionId: 'project-chat-1',
          sequence: 14,
          prompt: true,
          text: '来自 Agent Mail 的消息，不应被当作项目对话采集。',
          from: 'agent-mail',
          observedAt: baseMs + 5000
        },
        {
          sessionId: 'project-chat-1',
          sequence: 15,
          assistantProse: true,
          text: '不应配对到 owner prompt 2 的回复',
          observedAt: baseMs + 6000
        },
        {
          sessionId: 'project-chat-1',
          sequence: 20,
          prompt: true,
          text: '所有 SQL 只允许在 execution 层执行，Mapper 严禁跨库查询。',
          observedAt: baseMs + 10_000
        },
        {
          sessionId: 'project-chat-1',
          sequence: 22,
          assistantProse: true,
          text: '已确认 execution 层边界。',
          observedAt: baseMs + 11_000
        },
        {
          sessionId: 'project-chat-1',
          sequence: 25,
          prompt: true,
          text: 'Agent Mail 边界消息，用于验证配对范围。',
          from: 'agent-mail',
          observedAt: baseMs + 12_000
        },
        {
          sessionId: 'project-chat-1',
          sequence: 26,
          assistantProse: true,
          text: 'Agent Mail 之后的回复不应配对。',
          observedAt: baseMs + 13_000
        },
        {
          sessionId: 'project-chat-1',
          sequence: 30,
          prompt: true,
          hidden: true,
          text: '隐藏消息不应被采集到项目对话中。',
          observedAt: baseMs + 14_000
        },
        {
          sessionId: 'project-chat-2',
          sequence: 2,
          prompt: true,
          text: 'worktree 对话：发版前必须先执行 DDL 补列脚本。',
          observedAt: baseMs + 20_000
        },
        {
          sessionId: 'project-chat-2',
          sequence: 5,
          assistantProse: true,
          text: '已记录发版门禁。',
          observedAt: baseMs + 21_000
        },
        {
          sessionId: 'project-chat-3',
          sequence: 2,
          prompt: true,
          text: '第三个对话：构建入口统一走 pnpm install --frozen-lockfile。',
          observedAt: baseMs + 30_000
        },
        {
          sessionId: 'project-chat-3',
          sequence: 4,
          assistantProse: true,
          text: '已记录 pnpm 构建入口。',
          observedAt: baseMs + 31_000
        },
        {
          sessionId: 'unrelated-chat',
          sequence: 2,
          prompt: true,
          text: '其他项目会话中的拍板内容，不应出现在本项目中。',
          observedAt: baseMs + 40_000
        }
      ]
    })

    const input = {
      projectPath,
      worktreePaths: [worktreePath],
      orcaRepoId: DEMO_REPO_ID,
      workspaces,
      botsRoot: path.join(dir, 'empty-bots'),
      sessionDbPath: dbPath,
      orcaDbPath: path.join(dir, 'missing-orca.db'),
      kimiHome: path.join(dir, 'missing-kimi'),
      homeDir: dir,
      env: {}
    }
    const result = await collectIncremental(input)
    assert.deepEqual(result.skipped, ['orca-db-missing', 'kimi-missing'])
    assert.deepEqual(
      result.items.map((item) => item.id).sort(),
      [
        'orca:project-chat:project-chat-1:2',
        'orca:project-chat:project-chat-1:20',
        'orca:project-chat:project-chat-2:2',
        'orca:project-chat:project-chat-3:2'
      ]
    )
    const byId = new Map(result.items.map((item) => [item.id, item]))
    const first = byId.get('orca:project-chat:project-chat-1:2')!
    assert.equal(first.source, 'project-chat')
    assert.equal(first.kind, 'turn')
    assert.ok(first.title.startsWith('[项目对话 · demo-app] '))
    assert.ok(first.title.includes('项目报表口径统一按原支付订单时间归属退款'))
    assert.ok(first.summary.startsWith('Owner: 项目报表口径统一按原支付订单时间归属退款'))
    assert.ok(first.summary.includes('Bot结论: 最终结论：退款统计归属原支付订单时间。'))
    assert.equal(first.summary.includes('中间草稿'), false)
    assert.equal(first.summary.includes('You are working inside Orca'), false)
    assert.equal(first.summary.includes('来自 Agent Mail'), false)
    assert.equal(first.text, first.summary)

    const second = byId.get('orca:project-chat:project-chat-1:20')!
    assert.ok(second.summary.includes('Bot结论: 已确认 execution 层边界。'))
    assert.equal(second.summary.includes('Agent Mail 之后的回复'), false)
    assert.equal(second.summary.includes('隐藏消息'), false)

    const realWorktree = fs.realpathSync.native(worktreePath)
    const worktreeItem = byId.get('orca:project-chat:project-chat-2:2')!
    assert.equal(worktreeItem.worktreePath, realWorktree)
    assert.ok(worktreeItem.summary.includes('Bot结论: 已记录发版门禁。'))
    const pathItem = byId.get('orca:project-chat:project-chat-3:2')!
    assert.equal(pathItem.worktreePath, realWorktree)

    const remaining = await collectIncremental({
      ...input,
      processedIds: ['orca:project-chat:project-chat-1:2']
    })
    assert.equal(
      remaining.items.some((item) => item.id === 'orca:project-chat:project-chat-1:2'),
      false
    )
    assert.equal(remaining.items.length, 3)
  })
})

test('shares the chat budget pool between project chats and linked Bot turns', async () => {
  await withTempDir(async (dir) => {
    const projectPath = path.join(dir, 'demo-app')
    fs.mkdirSync(projectPath, { recursive: true })
    const botsRoot = path.join(dir, 'bots')
    const botDir = writeBotFixture(botsRoot, 'demo-bot', {
      name: 'Demo Bot',
      skillProjects: [DEMO_REPO_ID]
    })
    const workspaces = [
      { id: DEMO_BOT_WORKSPACE_ID, kind: 'folder', path: botDir },
      { id: 'ws-main', kind: 'worktree', projectId: DEMO_REPO_ID, path: projectPath }
    ]
    const dbPath = path.join(dir, 'session.db')
    const oldBase = Date.UTC(2025, 0, 1, 0, 0, 0)
    const items: FakeJournalRow[] = []
    for (let index = 0; index < 6; index += 1) {
      const botSeq = index * 10 + 2
      items.push({
        sessionId: 'bot-session',
        sequence: botSeq,
        prompt: true,
        text: `Bot 所有者拍板 ${index}：所有跨层查询必须经由 execution 服务执行。${'细节'.repeat(8)}`,
        observedAt: oldBase + index * 120_000
      })
      items.push({
        sessionId: 'bot-session',
        sequence: botSeq + 2,
        assistantProse: true,
        text: `已确认 Bot 规则 ${index}。`,
        observedAt: oldBase + index * 120_000 + 10_000
      })
      const projectSeq = index * 10 + 2
      items.push({
        sessionId: 'project-session',
        sequence: projectSeq,
        prompt: true,
        text: `项目对话拍板 ${index}：报表口径统一按原支付订单时间归属退款。${'说明'.repeat(8)}`,
        observedAt: oldBase + index * 120_000 + 60_000
      })
      items.push({
        sessionId: 'project-session',
        sequence: projectSeq + 2,
        assistantProse: true,
        text: `已确认项目规则 ${index}。`,
        observedAt: oldBase + index * 120_000 + 70_000
      })
    }
    createSessionDb(dbPath, {
      sessions: [
        {
          sessionId: 'bot-session',
          workspaceId: `folder:${DEMO_BOT_WORKSPACE_ID}`,
          lastActivityAt: oldBase + 12 * 60_000
        },
        {
          sessionId: 'project-session',
          workspaceId: 'ws-main',
          lastActivityAt: oldBase + 12 * 60_000 + 30_000
        }
      ],
      items
    })

    const orcaDbPath = path.join(dir, 'orca', 'orchestration.db')
    const tasks: FakeTask[] = []
    for (let index = 0; index < 30; index += 1) {
      tasks.push({
        id: `task_${String(index).padStart(2, '0')}`,
        taskTitle: `Task ${index}`,
        spec: `Spec ${index} ${'背景'.repeat(8)}`,
        result: `Result ${index} ${'结论'.repeat(12)}`,
        status: 'completed',
        createdAt: '2026-02-01 10:00:00',
        completedAt: `2026-02-01 10:${String(index).padStart(2, '0')}:00`,
        dispatches: [{ dispatchId: `ctx_${index}`, worktreeId: projectPath }]
      })
    }
    createOrcaDb(orcaDbPath, { tasks })

    const result = await collectIncremental({
      projectPath,
      orcaRepoId: DEMO_REPO_ID,
      workspaces,
      botsRoot,
      sessionDbPath: dbPath,
      orcaDbPath,
      kimiHome: path.join(dir, 'missing-kimi'),
      homeDir: dir,
      env: {}
    })
    assert.equal(result.items.length, 30)
    assert.ok(result.totalBytes <= 32 * 1024)
    const botItems = result.items.filter((item) => item.source === 'bot-chat')
    const projectItems = result.items.filter((item) => item.source === 'project-chat')
    const orcaItems = result.items.filter((item) => item.source === 'orca')
    assert.equal(botItems.length, 5)
    assert.equal(projectItems.length, 5)
    assert.equal(orcaItems.length, 20)
    assert.equal(result.items[0].id, 'orca:task:task_29')
    assert.equal(result.totalBytes, result.items.reduce((sum, item) => sum + itemBytes(item), 0))
  })
})


test('split prompt/prose queries keep boundary prose rows and skip unchanged sessions via watermarks', async () => {
  await withTempDir(async (dir) => {
    const projectPath = path.join(dir, 'demo-app')
    fs.mkdirSync(projectPath, { recursive: true })
    const dbPath = path.join(dir, 'agent-session-domain.db')
    const baseMs = Date.UTC(2026, 6, 1, 8, 0, 0)
    const workspaces = [
      { id: 'ws-main', kind: 'worktree', projectId: DEMO_REPO_ID, path: projectPath }
    ]
    createIndexedSessionDb(dbPath, {
      sessions: [
        {
          sessionId: 'indexed-session',
          workspaceId: 'ws-main',
          lastSequence: 100,
          lastActivityAt: baseMs + 60_000
        },
        {
          sessionId: 'unchanged-session',
          workspaceId: 'ws-main',
          lastSequence: 80,
          lastActivityAt: baseMs + 30_000
        }
      ],
      items: [
        {
          sessionId: 'indexed-session',
          sequence: 10,
          prompt: true,
          text: '规则一：所有 SQL 只允许在 execution 层执行，Mapper 严禁跨库查询。',
          observedAt: baseMs
        },
        {
          sessionId: 'indexed-session',
          sequence: 12,
          assistantProse: true,
          text: '已确认规则一：execution 层边界。',
          observedAt: baseMs + 1000
        },
        {
          sessionId: 'indexed-session',
          sequence: 20,
          prompt: true,
          text: '规则二：边界行 root=0 的回复也必须保留。',
          observedAt: baseMs + 2000
        },
        {
          sessionId: 'indexed-session',
          sequence: 22,
          assistantProse: true,
          root: 0,
          text: '边界行结论：root=0 仍须被配对采集。',
          observedAt: baseMs + 3000
        },
        {
          sessionId: 'indexed-session',
          sequence: 30,
          prompt: true,
          text: '规则三：command_entry=1 的回复同样不能漏。',
          observedAt: baseMs + 4000
        },
        {
          sessionId: 'indexed-session',
          sequence: 32,
          assistantProse: true,
          commandEntry: 1,
          text: '边界行结论二：command_entry=1 仍须被配对采集。',
          observedAt: baseMs + 5000
        },
        {
          sessionId: 'indexed-session',
          sequence: 40,
          prompt: true,
          text: '规则四：普通 prose 部分索引命中。',
          observedAt: baseMs + 6000
        },
        {
          sessionId: 'indexed-session',
          sequence: 42,
          assistantProse: true,
          text: '普通结论：prose 部分索引命中。',
          observedAt: baseMs + 7000
        },
        {
          sessionId: 'indexed-session',
          sequence: 50,
          prompt: true,
          hidden: true,
          text: '隐藏消息不应被采集。',
          observedAt: baseMs + 8000
        },
        {
          sessionId: 'indexed-session',
          sequence: 60,
          prompt: false,
          assistantProse: false,
          messageRole: 'reasoning',
          text: 'reasoning 垃圾行不应被查询或采集。',
          observedAt: baseMs + 9000
        },
        {
          sessionId: 'unchanged-session',
          sequence: 2,
          prompt: true,
          text: '初始已消费会话的旧消息。',
          observedAt: baseMs + 10_000
        }
      ]
    })
    const baseInput = {
      projectPath,
      orcaRepoId: DEMO_REPO_ID,
      workspaces,
      botsRoot: path.join(dir, 'empty-bots'),
      sessionDbPath: dbPath,
      orcaDbPath: path.join(dir, 'missing-orca.db'),
      kimiHome: path.join(dir, 'missing-kimi'),
      homeDir: dir,
      env: {}
    }
    const first = await collectIncremental(baseInput)
    assert.deepEqual(first.skipped, ['orca-db-missing', 'kimi-missing'])
    assert.deepEqual(
      first.items.map((item) => item.id).sort(),
      [
        'orca:project-chat:indexed-session:10',
        'orca:project-chat:indexed-session:20',
        'orca:project-chat:indexed-session:30',
        'orca:project-chat:indexed-session:40',
        'orca:project-chat:unchanged-session:2'
      ]
    )
    const byId = new Map(first.items.map((item) => [item.id, item]))
    assert.ok(
      byId
        .get('orca:project-chat:indexed-session:20')!
        .summary.includes('root=0 仍须被配对采集')
    )
    assert.ok(
      byId
        .get('orca:project-chat:indexed-session:30')!
        .summary.includes('command_entry=1 仍须被配对采集')
    )
    assert.ok(
      byId
        .get('orca:project-chat:indexed-session:40')!
        .summary.includes('prose 部分索引命中')
    )
    assert.equal(first.sessionWatermarks?.['indexed-session'], 100)
    assert.equal(first.sessionWatermarks?.['unchanged-session'], 80)
    assert.ok(first.sourceWatermarks?.sessionActivity)
    assert.ok(first.sourceWatermarks?.orcaTasks)
    assert.ok(first.sourceWatermarks?.kimi)

    const db = new DatabaseSync(dbPath)
    try {
      const insert = db.prepare(
        `INSERT INTO journal_items
           (session_id, epoch, item_id, ordinal, sequence, sequence_index, hidden, root,
            message_role, command_entry, prompt, assistant_prose, payload_json)
         VALUES (?, 'epoch-demo', ?, ?, ?, ?, 0, 1, ?, 0, ?, ?, ?)`
      )
      const payload = (sequence: number, text: string, role: string): string =>
        JSON.stringify({
          itemId: `inc_${sequence}`,
          sequence,
          observedAt: baseMs + 20_000 + sequence,
          body: { kind: 'message', role, blocks: [{ type: 'text', text }] }
        })
      insert.run(
        'indexed-session',
        'inc_110',
        100,
        110,
        100,
        'user',
        1,
        0,
        payload(110, '规则五：增量会话新拍板必须被采集。', 'user')
      )
      insert.run(
        'indexed-session',
        'inc_112',
        101,
        112,
        101,
        'assistant',
        0,
        1,
        payload(112, '增量结论：只采集新序列。', 'assistant')
      )
      insert.run(
        'unchanged-session',
        'stale_50',
        102,
        50,
        102,
        'user',
        1,
        0,
        payload(50, '旧会话的过期回填消息不应被重新采集。', 'user')
      )
      db.prepare(
        `UPDATE journal_chat_state SET last_sequence = 112 WHERE session_id = 'indexed-session'`
      ).run()
    } finally {
      db.close()
    }
    const second = await collectIncremental({
      ...baseInput,
      processedIds: first.items.map((item) => item.id),
      sessionWatermarks: first.sessionWatermarks,
      sourceWatermarks: first.sourceWatermarks
    })
    assert.deepEqual(
      second.items.map((item) => item.id),
      ['orca:project-chat:indexed-session:110']
    )
    assert.ok(second.items[0].summary.includes('增量结论：只采集新序列'))
    assert.equal(second.sessionWatermarks?.['indexed-session'], 112)
    assert.equal(second.sessionWatermarks?.['unchanged-session'], undefined)
    assert.ok(second.sourceWatermarks?.sessionActivity)

    const dropDb = new DatabaseSync(dbPath)
    try {
      dropDb.exec(`ALTER TABLE journal_items RENAME TO journal_items_hidden`)
    } finally {
      dropDb.close()
    }
    const mergedSessionWatermarks = {
      ...first.sessionWatermarks,
      ...second.sessionWatermarks
    }
    const third = await collectIncremental({
      ...baseInput,
      processedIds: [
        ...first.items.map((item) => item.id),
        ...second.items.map((item) => item.id)
      ],
      sessionWatermarks: mergedSessionWatermarks,
      sourceWatermarks: second.sourceWatermarks
    })
    assert.deepEqual(third.items, [])
    assert.equal(third.skipped.includes('orca-session-db-error'), false)
    assert.equal(third.sessionWatermarks, undefined)
    assert.equal(third.sourceWatermarks, undefined)
  })
})
