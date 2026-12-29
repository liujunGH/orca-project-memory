import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as fs from 'node:fs'
import * as http from 'node:http'
import * as os from 'node:os'
import * as path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import * as main from './worker'
import {
  appendGlobalRun,
  deleteNote,
  ensureProject,
  getHistory,
  getNote,
  getProjectDir,
  getProjectMeta,
  listNotes,
  listTrash,
  loadConfig,
  loadConsolidateJob,
  loadGlobalRuns,
  loadWatermark,
  normalizeRepoPath,
  projectIdFor,
  resolveRoot,
  saveConfig,
  saveNote
} from './store'
import { DEFAULT_EXTRACTION_RULES } from './rules'
import { DEFAULT_REALTIME_SCHEDULE } from './scheduler'

interface TempEnv {
  root: string
  projectPath: string
  worktreePath: string
  cleanup: () => void
}

function makeTempEnv(): TempEnv {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'pmem-worker-'))
  const root = path.join(base, 'home')
  const projectPath = path.join(base, 'demo-repo')
  const worktreePath = path.join(base, 'demo-worktree')
  fs.mkdirSync(projectPath, { recursive: true })
  fs.mkdirSync(worktreePath, { recursive: true })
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
    root,
    projectPath,
    worktreePath,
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


const DEMO_REPO_UUID = '11111111-1111-4111-8111-111111111111'
const DEMO_BOT_WORKSPACE_UUID = '44444444-4444-4444-8444-444444444444'

function writeWorkerBot(base: string, withSkillProject = true): { botsRoot: string; botDir: string } {
  const botsRoot = path.join(base, '.orca', 'bots')
  const botDir = path.join(botsRoot, 'demo-bot')
  fs.mkdirSync(botDir, { recursive: true })
  fs.writeFileSync(
    path.join(botDir, 'bot.json'),
    JSON.stringify({
      id: 'demo-bot-id',
      name: 'Demo Bot',
      ...(withSkillProject ? { skillProjects: [DEMO_REPO_UUID] } : {})
    })
  )
  return { botsRoot, botDir }
}

function linkedBotHostResults(env: TempEnv, botDir: string) {
  return {
    'project.list': {
      projects: [
        {
          id: DEMO_REPO_UUID,
          name: 'Demo Repo',
          kind: 'git',
          hostId: 'local',
          path: env.projectPath
        }
      ],
      truncated: false
    },
    'workspace.list': {
      workspaces: [
        {
          id: 'ws-demo',
          kind: 'worktree',
          name: 'demo-worktree',
          project: 'Demo Repo',
          projectId: DEMO_REPO_UUID,
          path: env.worktreePath,
          branch: 'feature/test',
          hostId: 'local'
        },
        {
          id: DEMO_BOT_WORKSPACE_UUID,
          kind: 'folder',
          name: 'demo-bot',
          project: null,
          projectId: null,
          path: botDir,
          branch: null,
          hostId: 'local'
        }
      ],
      truncated: false
    }
  }
}

function createWorkerSessionDb(dbPath: string, workspaceId: string): void {
  const db = new DatabaseSync(dbPath)
  db.exec(`
    CREATE TABLE journal_chat_state (
      session_id TEXT, workspace_id TEXT, epoch TEXT, last_sequence INTEGER, last_activity_at INTEGER
    );
    CREATE TABLE journal_items (
      session_id TEXT, epoch TEXT, item_id TEXT, ordinal INTEGER, sequence INTEGER,
      hidden INTEGER, prompt INTEGER, assistant_prose INTEGER, payload_json TEXT
    );
  `)
  db.prepare(
    'INSERT INTO journal_chat_state VALUES (?, ?, ?, ?, ?)'
  ).run('bot-session', workspaceId, 'epoch-demo', 10, 1780000020000)
  const insert = db.prepare('INSERT INTO journal_items VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
  insert.run(
    'bot-session',
    'epoch-demo',
    'item-1',
    0,
    2,
    0,
    1,
    0,
    JSON.stringify({
      itemId: 'item-1',
      sequence: 2,
      observedAt: 1780000000000,
      body: {
        kind: 'message',
        role: 'user',
        blocks: [
          {
            type: 'text',
            text: '退款口径必须按支付时间归属到原订单，禁止按退款成功时间统计。'
          }
        ]
      }
    })
  )
  insert.run(
    'bot-session',
    'epoch-demo',
    'item-2',
    1,
    5,
    0,
    0,
    1,
    JSON.stringify({
      itemId: 'item-2',
      sequence: 5,
      observedAt: 1780000005000,
      body: {
        kind: 'message',
        role: 'assistant',
        blocks: [{ type: 'text', text: '已确认：退款统计归属原支付订单。' }]
      }
    })
  )
  insert.run(
    'bot-session',
    'epoch-demo',
    'item-3',
    2,
    8,
    0,
    1,
    0,
    JSON.stringify({
      itemId: 'item-3',
      sequence: 8,
      observedAt: 1780000010000,
      body: {
        kind: 'message',
        role: 'user',
        from: 'agent-mail',
        blocks: [{ type: 'text', text: 'Agent Mail 消息不应进入项目记忆。' }]
      }
    })
  )
  db.close()
}

function createSlowSessionDb(dbPath: string, workspaceId: string, rowCount = 3_000_000): void {
  const db = new DatabaseSync(dbPath)
  try {
    const escapedWorkspace = workspaceId.replace(/'/g, "''")
    db.exec(`
      CREATE TABLE journal_chat_state (
        session_id TEXT PRIMARY KEY,
        workspace_id TEXT,
        last_sequence INTEGER,
        last_activity_at INTEGER
      );
      INSERT INTO journal_chat_state
        VALUES ('slow-session', '${escapedWorkspace}', ${rowCount}, 1700000000000);
      CREATE VIEW journal_items AS
        WITH RECURSIVE seq(n) AS (
          SELECT 1 UNION ALL SELECT n + 1 FROM seq WHERE n < ${rowCount}
        )
        SELECT 'slow-session' AS session_id,
               'e1' AS epoch,
               'i' || n AS item_id,
               n AS ordinal,
               n AS sequence,
               0 AS hidden,
               CASE WHEN n % 5000 = 0 THEN 1 ELSE 0 END AS prompt,
               CASE WHEN n % 5000 = 1 THEN 1 ELSE 0 END AS assistant_prose,
               '{"body":{"blocks":[{"type":"text","text":"x"}]}}' AS payload_json
        FROM seq;
    `)
  } finally {
    db.close()
  }
}

function projectResults(env: TempEnv) {
  const base = path.dirname(env.root)
  const botProjectPath = path.join(base, '.orca', 'bots', 'bot-home')
  const botWorkspacePath = path.join(base, '.orca', 'bots', 'bot-worktree')
  return {
    'project.list': {
      projects: [
        {
          id: 'orca-demo',
          name: 'Demo Repo',
          kind: 'git',
          hostId: 'local',
          path: env.projectPath
        },
        {
          id: 'orca-bot',
          name: 'Bot Home',
          kind: 'folder',
          hostId: 'local',
          path: botProjectPath
        }
      ],
      truncated: false
    },
    'workspace.list': {
      workspaces: [
        {
          id: 'ws-demo',
          kind: 'worktree',
          name: 'demo-worktree',
          project: 'Demo Repo',
          projectId: 'orca-demo',
          path: env.worktreePath,
          branch: 'feature/test',
          hostId: 'local'
        },
        {
          id: 'ws-bot',
          kind: 'worktree',
          name: 'bot-workspace',
          project: 'Demo Repo',
          projectId: 'orca-demo',
          path: botWorkspacePath,
          branch: 'bot',
          hostId: 'local'
        }
      ],
      truncated: false
    }
  }
}

test('manages projects, memories, keys, rules, git history and commands', async () => {
  const env = makeTempEnv()
  const normalizedProject = normalizeRepoPath(env.projectPath)
  const normalizedWorktree = normalizeRepoPath(env.worktreePath)
  const expectedId = projectIdFor(normalizedProject)
  const host = mockHost({ results: projectResults(env) })
  const worker = await mountWorker(main, { host })
  try {
    const overview = await worker.request('pm.overview')
    assert.equal(overview.root, resolveRoot(env.root))
    assert.deepEqual(
      overview.projects.map((project) => project.id),
      [expectedId]
    )
    assert.equal(overview.projects[0].stored, false)
    assert.equal(overview.projects[0].source, 'orca')
    assert.deepEqual(overview.projects[0].worktreePaths, [normalizedWorktree])
    assert.equal(overview.selectedProjectId, expectedId)
    assert.equal(overview.detail?.project.id, expectedId)
    assert.equal(overview.detail?.stored, false)
    assert.deepEqual(overview.detail?.notes, [])
    assert.equal(overview.config.hasApiKey, false)
    assert.equal(overview.config.apiKeyMasked, '')
    assert.equal(overview.config.cliPath, path.join(env.root, 'bin', 'pmem.mjs'))
    assert.equal(fs.existsSync(overview.config.cliPath), true)
    assert.equal(overview.agents.length, 3)

    const initialDetail = await worker.request('pm.getProject', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo'
    })
    assert.equal(initialDetail.stored, false)
    assert.deepEqual(initialDetail.notes, [])
    assert.deepEqual(initialDetail.history, [])
    assert.equal(initialDetail.project.enabled, false)
    assert.equal(fs.existsSync(path.join(env.root, expectedId)), false)

    const enabledDetail = await worker.request('pm.saveProjectSettings', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo',
      patch: { enabled: true }
    })
    assert.equal(enabledDetail.stored, true)
    assert.equal(enabledDetail.project.enabled, true)
    assert.equal(fs.existsSync(path.join(env.root, expectedId, 'project.json')), true)

    const saved = await worker.request('pm.saveNote', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo',
      note: {
        title: 'Use pnpm for workspace installs',
        category: 'convention',
        description: 'Use pnpm in this repository',
        why: 'The lockfile is pnpm-only',
        how: 'Run pnpm install at the repo root before building'
      }
    })
    assert.equal(saved.created, true)
    assert.equal(saved.note.slug, 'use-pnpm-for-workspace-installs')
    assert.equal(saved.note.category, 'convention')
    assert.equal(typeof saved.commit, 'string')
    assert.equal((saved.commit ?? '').length, 40)
    assert.equal(saved.detail.notes.length, 1)
    assert.equal(saved.detail.history.length, 1)
    assert.match(saved.detail.index, /\[convention\]/)
    assert.match(saved.detail.index, /use-pnpm-for-workspace-installs/)

    const updated = await worker.request('pm.saveNote', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo',
      note: {
        id: saved.note.id,
        slug: saved.note.slug,
        title: 'Use pnpm for workspace installs',
        category: 'convention',
        description: 'Use pnpm in this repository',
        why: 'The lockfile is pnpm-only and npm breaks resolution',
        how: 'Run pnpm install at the repo root before building or testing'
      }
    })
    assert.equal(updated.created, false)
    assert.equal(updated.note.id, saved.note.id)
    assert.equal(updated.note.slug, saved.note.slug)
    assert.equal(updated.note.historyCount, 1)
    assert.equal(updated.detail.notes.length, 1)
    assert.equal(updated.detail.history.length, 2)

    await assert.rejects(
      () =>
        worker.request('pm.saveNote', {
          projectId: expectedId,
          path: env.projectPath,
          name: 'Demo Repo',
          note: {
            title: 'Leaked credential',
            category: 'reference',
            description: 'Bad note',
            why: 'Contains sk-1234567890abcdef1234567890',
            how: 'Do not do this'
          }
        }),
      (error: any) =>
        error?.code === 'invalid_params' &&
        typeof error?.message === 'string' &&
        !error.message.includes('sk-1234567890')
    )

    const prompt = await worker.request('pm.getPromptBlock', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo',
      language: 'zh-CN'
    })
    assert.match(prompt.block, /^<project-memory-index /)
    assert.match(prompt.block, /use-pnpm-for-workspace-installs/)
    assert.match(prompt.block, /## 开工先查/)
    assert.match(prompt.block, /## 收口实时记/)
    assert.ok(prompt.block.includes('历史记忆与最新代码冲突时，以代码为准。'))
    assert.ok(prompt.block.includes('发 worker_done 前自查一次'))
    assert.ok(prompt.block.includes('严禁写入验收战报、/tmp/ 临时待办、瞬时环境状态或密钥；没有就不写。'))
    assert.ok(
      prompt.block.includes(
        `  node ${path.join(env.root, 'bin', 'pmem.mjs')} save --project "${normalizedProject}" --title "<标题>"`
      )
    )
    assert.ok(
      prompt.block.includes(
        `  node ${path.join(env.root, 'bin', 'pmem.mjs')} search --project "${normalizedProject}" --query "<关键词>"`
      )
    )
    assert.equal(prompt.block.includes('~/'), false)
    assert.match(prompt.block, /<\/project-memory-index>/)

    const promptEn = await worker.request('pm.getPromptBlock', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo',
      language: 'en'
    })
    assert.match(promptEn.block, /^<project-memory-index /)
    assert.match(promptEn.block, /## Check before starting/)
    assert.match(promptEn.block, /## Record before finishing/)
    assert.ok(promptEn.block.includes('follow the code'))
    assert.ok(
      promptEn.block.includes(
        '- Never write acceptance reports, /tmp/ scratch todos, transient environment state, or secrets; if nothing qualifies, write nothing.'
      )
    )
    assert.equal(promptEn.block.includes('## 开工先查'), false)
    assert.match(promptEn.block, /<\/project-memory-index>/)

    const deleted = await worker.request('pm.deleteNote', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo',
      slug: saved.note.slug,
      reject: true
    })
    assert.equal(deleted.deleted, saved.note.slug)
    assert.equal(deleted.rejected, true)
    assert.equal(deleted.detail.notes.length, 0)
    assert.equal(deleted.detail.rejected.length, 1)
    assert.equal(deleted.detail.rejected[0].title, 'Use pnpm for workspace installs')

    const afterRemove = await worker.request('pm.removeRejected', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo',
      id: deleted.detail.rejected[0].id
    })
    assert.equal(afterRemove.rejected.length, 0)

    const tempNote = await worker.request('pm.saveNote', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo',
      note: {
        title: 'Temporary feature flag',
        category: 'temp',
        description: 'Feature flag enabled for migration',
        why: 'Required until the migration finishes',
        how: 'Remove after the migration lands',
        expiresAt: new Date(Date.now() - 60_000).toISOString()
      }
    })
    assert.equal(tempNote.note.expired, true)
    const swept = await worker.request('pm.sweep', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo'
    })
    assert.deepEqual(swept.removed, [tempNote.note.slug])
    assert.equal(typeof swept.commit, 'string')
    assert.equal(swept.detail.notes.length, 0)

    const keepNote = await worker.request('pm.saveNote', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo',
      note: {
        title: 'Stable architecture fact',
        category: 'reference',
        description: 'Worker owns storage access',
        why: 'Keeps the panel thin',
        how: 'Request data through the worker protocol'
      }
    })
    const history = keepNote.detail.history
    assert.ok(history.length >= 2)
    const firstCommit = history[history.length - 1]
    const diff = await worker.request('pm.commitDiff', {
      projectId: expectedId,
      sha: firstCommit.sha
    })
    assert.equal(diff.sha, firstCommit.sha)
    assert.ok(diff.diff.length > 0)
    assert.match(diff.diff, /MEMORY\.md|topics\//)

    await worker.request('pm.deleteNote', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo',
      slug: keepNote.note.slug
    })
    const rolledBack = await worker.request('pm.rollback', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo',
      sha: firstCommit.sha
    })
    assert.equal(typeof rolledBack.commit, 'string')
    assert.ok(rolledBack.restoredFiles.some((file) => file === 'MEMORY.md' || file.startsWith('topics/')))
    assert.equal(rolledBack.detail.notes.length, 1)
    assert.equal(rolledBack.detail.notes[0].slug, saved.note.slug)
    assert.ok(rolledBack.detail.history.length >= 3)
    assert.match(rolledBack.detail.history[0].subject, /^rollback:/)

    const settings = await worker.request('pm.saveGlobalSettings', {
      execution: {
        mode: 'openai-http',
        baseUrl: 'http://127.0.0.1:9/v1',
        model: 'test-model',
        agent: 'kimi',
        timeoutMs: 60_000
      },
      schedule: {
        enabled: false,
        frequency: 'weekly',
        timeOfDay: '04:30',
        weekday: 5,
        missedRunPolicy: 'skip'
      }
    })
    assert.equal(settings.config.execution.model, 'test-model')
    assert.equal(settings.config.schedule.frequency, 'weekly')
    assert.equal(settings.config.schedule.timeOfDay, '04:30')
    assert.equal(settings.config.schedule.weekday, 5)
    assert.equal(settings.config.schedule.missedRunPolicy, 'skip')

    const secretKey = 'sk-test-secret-1234567890abcdef'
    const afterKey = await worker.request('pm.setApiKey', { apiKey: secretKey })
    assert.equal(afterKey.config.hasApiKey, true)
    assert.notEqual(afterKey.config.apiKeyMasked, secretKey)
    assert.equal(afterKey.config.apiKeyMasked.includes(secretKey), false)
    assert.equal(fs.readFileSync(path.join(env.root, 'config.json'), 'utf8').includes(secretKey), false)
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(path.join(env.root, 'secrets.json')).mode & 0o777, 0o600)
    }
    const cleared = await worker.request('pm.clearApiKey')
    assert.equal(cleared.config.hasApiKey, false)

    const savedGlobalRules = await worker.request('pm.saveRules', { globalRules: 'Global custom rules' })
    assert.equal(savedGlobalRules.globalRules, 'Global custom rules')
    const savedProjectRules = await worker.request('pm.saveRules', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo',
      projectRules: 'Project specific rules'
    })
    assert.equal(savedProjectRules.projectRules, 'Project specific rules')
    const projectDetail = await worker.request('pm.getProject', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo'
    })
    assert.equal(projectDetail.effectiveRules, 'Project specific rules')
    const reset = await worker.request('pm.resetRules', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo'
    })
    assert.equal(reset.globalRules, DEFAULT_EXTRACTION_RULES)
    assert.equal(reset.projectRules, null)

    const overrides = await worker.request('pm.saveProjectSettings', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo',
      patch: {
        rulesOverride: 'Override via project settings',
        scheduleOverride: { frequency: 'daily', timeOfDay: '05:15' },
        modelOverride: { mode: 'agent-cli', agent: 'kimi', model: 'kimi-model' }
      }
    })
    assert.equal(overrides.project.rulesOverride, 'Override via project settings')
    assert.equal(overrides.project.scheduleOverride?.frequency, 'daily')
    assert.equal(overrides.project.scheduleOverride?.timeOfDay, '05:15')
    assert.equal(overrides.project.modelOverride?.agent, 'kimi')

    const afterOverview = await worker.request('pm.overview', { projectId: expectedId })
    assert.equal(afterOverview.projects[0].hasRulesOverride, true)
    assert.equal(afterOverview.projects[0].hasScheduleOverride, true)
    assert.equal(afterOverview.projects[0].hasModelOverride, true)

    const skipped = await worker.request('pm.consolidate', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo',
      dryRun: true
    })
    assert.equal(skipped.status, 'skipped')
    assert.equal(skipped.dryRun, true)
    assert.equal(skipped.collected, 0)

    const openMessage = await worker.command('project-memory.open')
    assert.equal(typeof openMessage, 'string')
    assert.match(String(openMessage), /Project Memory/)
    const commandMessage = await worker.command('project-memory.consolidateNow', { projectId: expectedId })
    assert.match(String(commandMessage), /nothing new/i)
    assert.deepEqual(worker.refusals, [])
    assert.deepEqual(host.refusals, [])
  } finally {
    await worker.deactivate()
    env.cleanup()
  }
})

test('hides ~/.orca/bots projects from discovery unless explicitly stored', async () => {
  const env = makeTempEnv()
  const botPath = path.join(path.dirname(env.root), '.orca', 'bots', 'explicit-bot')
  const botId = projectIdFor(normalizeRepoPath(botPath))
  const host = mockHost({ results: projectResults(env) })
  const worker = await mountWorker(main, { host })
  try {
    const discoveredOverview = await worker.request('pm.overview')
    assert.equal(discoveredOverview.projects.some((project) => project.id === botId), false)
    assert.equal(
      discoveredOverview.projects.some((project) =>
        (project.worktreePaths ?? []).some((worktree) => worktree.toLowerCase().includes('/.orca/bots/'))
      ),
      false
    )

    const stored = ensureProject({ path: botPath, name: 'Explicit Bot' }, env.root)
    const storedOverview = await worker.request('pm.overview', { projectId: stored.id })
    const summary = storedOverview.projects.find((project) => project.id === stored.id)
    assert.ok(summary)
    assert.equal(summary.stored, true)
    assert.equal(summary.source, 'stored')
    assert.equal(storedOverview.selectedProjectId, stored.id)
    assert.equal(storedOverview.detail?.project.id, stored.id)
    assert.equal(storedOverview.detail?.stored, true)
  } finally {
    await worker.deactivate()
    env.cleanup()
  }
})

test('consolidates collected work through a local OpenAI-compatible endpoint and survives reload', async () => {
  const env = makeTempEnv()
  const normalizedProject = normalizeRepoPath(env.projectPath)
  const expectedId = projectIdFor(normalizedProject)
  const base = path.dirname(env.root)
  const dbPath = path.join(base, 'orchestration.db')
  const db = new DatabaseSync(dbPath)
  db.exec(`
    CREATE TABLE tasks (
      id TEXT PRIMARY KEY, task_title TEXT, display_name TEXT, spec TEXT NOT NULL, status TEXT NOT NULL,
      result TEXT, created_at TEXT, completed_at TEXT
    );
    CREATE TABLE dispatch_contexts (id TEXT PRIMARY KEY, task_id TEXT NOT NULL, status TEXT, completed_at TEXT);
    CREATE TABLE worker_dispatches (dispatch_id TEXT PRIMARY KEY, state TEXT, worktree_id TEXT);
    CREATE TABLE messages (
      id TEXT, from_handle TEXT, to_handle TEXT, subject TEXT, body TEXT, type TEXT, payload TEXT, created_at TEXT
    );
  `)
  const nowSql = '2026-12-24 01:00:00'
  db.prepare('INSERT INTO tasks VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    'task_demo1',
    'Implement cache invalidation',
    'Implement cache invalidation',
    'We need a deterministic cache invalidation strategy for the memory index. '.repeat(10),
    'completed',
    null,
    nowSql,
    '2026-12-24 01:30:00'
  )
  db.prepare('INSERT INTO dispatch_contexts VALUES (?, ?, ?, ?)').run(
    'ctx_demo1',
    'task_demo1',
    'completed',
    '2026-12-24 01:30:00'
  )
  db.prepare('INSERT INTO worker_dispatches VALUES (?, ?, ?)').run(
    'ctx_demo1',
    'succeeded',
    `11111111-1111-4111-8111-111111111111::${env.projectPath}`
  )
  const doneBody =
    'Implemented cache invalidation for the memory index and verified it with tests. '.repeat(20)
  db.prepare('INSERT INTO messages VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    'msg_demo1',
    'worker',
    'coordinator',
    'Cache invalidation done',
    doneBody,
    'worker_done',
    JSON.stringify({ taskId: 'task_demo1', dispatchId: 'ctx_demo1', outcome: 'succeeded' }),
    '2026-12-24 01:30:00'
  )
  db.close()
  const kimiDir = path.join(base, 'missing-kimi')
  fs.mkdirSync(kimiDir, { recursive: true })
  process.env.ORCA_PROJECT_MEMORY_ORCA_DB = dbPath
  process.env.ORCA_PROJECT_MEMORY_KIMI_HOME = kimiDir

  let requestCount = 0
  const requests: { method: string; url: string; body: string }[] = []
  const modelReply = JSON.stringify({
    actions: [
      {
        action: 'add',
        title: 'Memory index invalidates on note changes',
        category: 'convention',
        description: 'The generated memory index refreshes after every memory mutation',
        why: 'Stale indexes mislead agents about available project knowledge',
        how: 'Rebuild MEMORY.md after save, delete, sweep and consolidation'
      }
    ],
    summary: 'Added one convention about index invalidation.'
  })
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => {
      body += chunk
    })
    req.on('end', () => {
      requests.push({ method: req.method ?? '', url: req.url ?? '', body })
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ data: [{ id: 'test-model' }] }))
        return
      }
      if (req.url === '/v1/chat/completions') {
        requestCount += 1
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            id: 'chatcmpl-test',
            choices: [{ index: 0, message: { role: 'assistant', content: '```json\n' + modelReply + '\n```' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 123, completion_tokens: 45, total_tokens: 168 }
          })
        )
        return
      }
      res.writeHead(404)
      res.end()
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  const baseUrl = `http://127.0.0.1:${port}/v1`

  const host = mockHost({ results: projectResults(env) })
  const worker = await mountWorker(main, { host })
  try {
    await worker.request('pm.saveGlobalSettings', {
      execution: {
        mode: 'openai-http',
        baseUrl,
        model: 'test-model',
        agent: 'kimi',
        timeoutMs: 30_000
      }
    })
    await worker.request('pm.saveProjectSettings', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo',
      patch: { enabled: true }
    })

    const probed = await worker.request('pm.probeModels', { baseUrl })
    assert.ok(probed.models.includes('test-model'))
    assert.ok(probed.gateways.some((gateway) => gateway.baseUrl === baseUrl && gateway.models.includes('test-model')))

    const preview = await worker.request('pm.consolidate', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo',
      dryRun: true
    })
    assert.equal(preview.status, 'preview')
    assert.equal(preview.dryRun, true)
    assert.equal(preview.collected, 1)
    assert.equal(preview.actions.length, 1)
    assert.equal(preview.actions[0].action, 'add')
    assert.equal(preview.actions[0].status, 'apply')
    assert.deepEqual(preview.tokens, { prompt: 123, completion: 45, total: 168 })
    assert.equal(requestCount, 1)

    const beforeRun = await worker.request('pm.getProject', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo'
    })
    assert.equal(beforeRun.notes.length, 0)
    assert.equal(beforeRun.watermark.runs.length, 0)

    const applied = await worker.request('pm.consolidate', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo'
    })
    assert.equal(applied.status, 'completed')
    assert.equal(applied.counts.added, 1)
    assert.equal(applied.counts.updated, 0)
    assert.equal(applied.tokens.total, 168)
    assert.equal(typeof applied.commit, 'string')
    assert.equal(requestCount, 2)

    const afterRun = await worker.request('pm.getProject', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo'
    })
    assert.equal(afterRun.notes.length, 1)
    assert.equal(afterRun.notes[0].title, 'Memory index invalidates on note changes')
    assert.equal(afterRun.notes[0].source, 'auto')
    assert.match(afterRun.index, /Memory index invalidates on note changes/)
    assert.ok(afterRun.history.length >= 1)
    assert.equal(afterRun.history[0].sha, applied.commit)
    assert.ok(afterRun.watermark.processedCount >= 1)
    assert.equal(afterRun.watermark.runs.length, 1)
    assert.equal(afterRun.watermark.runs[0].tokens.total, 168)
    assert.equal(afterRun.watermark.runs[0].added, 1)
    assert.equal(afterRun.watermark.runs[0].commit, applied.commit)

    const secondRun = await worker.request('pm.consolidate', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo'
    })
    assert.equal(secondRun.status, 'skipped')
    assert.equal(secondRun.collected, 0)
    assert.equal(secondRun.tokens.total, 0)
    assert.equal(requestCount, 2)

    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    env.cleanup()
  }
})

test('applies a selected preview plan and adds rejected suggestions without calling a model', async () => {
  const env = makeTempEnv()
  const normalizedProject = normalizeRepoPath(env.projectPath)
  const expectedId = projectIdFor(normalizedProject)
  const host = mockHost({ results: projectResults(env) })
  const worker = await mountWorker(main, { host })
  try {
    await worker.request('pm.saveProjectSettings', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo',
      patch: { enabled: true }
    })

    const applied = await worker.request('pm.applyPlan', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo',
      plan: [
        {
          action: 'add',
          status: 'apply',
          slug: 'sql-execution-boundary',
          title: 'SQL 执行边界',
          category: 'convention',
          description: 'SQL 仅在 execution 层执行',
          why: '避免跨层注入',
          how: 'Mapper 只能由 execution 服务调用',
          expiresAt: null
        }
      ],
      context: {
        ranAt: '2026-04-01T10:00:00.000Z',
        model: 'test-model',
        mode: 'openai-http',
        tokens: { prompt: 111, completion: 22, total: 133 },
        summary: 'Applied SQL boundary rule',
        collected: 2,
        collectedIds: ['orca:task:preview_1', 'orca:task:preview_2']
      }
    })
    assert.equal(applied.result.status, 'completed')
    assert.equal(applied.result.dryRun, false)
    assert.deepEqual(applied.result.counts, {
      added: 1,
      updated: 0,
      deleted: 0,
      expired: 0,
      skipped: 0
    })
    assert.deepEqual(applied.result.tokens, { prompt: 111, completion: 22, total: 133 })
    assert.equal(typeof applied.result.commit, 'string')
    assert.equal(applied.detail.notes.length, 1)
    assert.equal(applied.detail.notes[0].slug, 'sql-execution-boundary')
    assert.match(applied.detail.history[0].subject, /^consolidate: \+1 ~0 -0 !0$/)
    assert.equal(applied.detail.watermark.runs[0].tokens.total, 133)
    assert.equal(applied.detail.watermark.runs[0].model, 'test-model')
    assert.equal(applied.detail.watermark.runs[0].commit, applied.result.commit)
    const watermark = loadWatermark(expectedId, env.root)
    assert.deepEqual(watermark.processedIds, ['orca:task:preview_1', 'orca:task:preview_2'])
    assert.equal(watermark.lastCommit, applied.result.commit)

    const rejected = await worker.request('pm.addRejected', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo',
      title: 'SQL 执行边界',
      description: 'SQL 仅在 execution 层执行'
    })
    assert.equal(rejected.rejected.title, 'SQL 执行边界')
    assert.equal(rejected.detail.rejected.length, 1)
    assert.match(rejected.detail.history[0].subject, /^mem: reject /)

    await assert.rejects(
      () =>
        worker.request('pm.applyPlan', {
          projectId: expectedId,
          path: env.projectPath,
          name: 'Demo Repo',
          plan: []
        }),
      (error: any) => error?.code === 'invalid_params'
    )
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
    env.cleanup()
  }
})

// ---------------------------------------------------------------------------
// Global runs RPC, effective project summaries and trigger forwarding

test('pm.runs aggregates the shared runs.json and applies range, project and trigger filters', async () => {
  const env = makeTempEnv()
  const host = mockHost({ results: projectResults(env) })
  const worker = await mountWorker(main, { host })
  try {
    const stored = ensureProject({ path: env.projectPath, name: 'Configured Alpha' }, env.root)
    const nowIso = new Date().toISOString()
    const oldIso = new Date(Date.now() - 10 * 86_400_000).toISOString()
    appendGlobalRun(
      {
        id: 'run-alpha-completed',
        ranAt: nowIso,
        projectId: stored.id,
        projectName: 'Run Alpha',
        trigger: 'scheduled',
        status: 'completed',
        mode: 'openai-http',
        model: 'm1',
        durationMs: 1500,
        collected: 2,
        tokens: { prompt: 30, completion: 10, total: 40 },
        counts: { added: 2, updated: 0, deleted: 0, expired: 0, skipped: 0 },
        commit: 'abc123',
        summary: 'Alpha done',
        error: null
      },
      { root: env.root }
    )
    appendGlobalRun(
      {
        id: 'run-alpha-skipped',
        ranAt: nowIso,
        projectId: stored.id,
        projectName: 'Run Alpha',
        trigger: 'catch-up',
        status: 'skipped',
        mode: 'openai-http',
        model: 'm1',
        durationMs: 5,
        collected: 0,
        tokens: { prompt: 0, completion: 0, total: 0 },
        counts: { added: 0, updated: 0, deleted: 0, expired: 0, skipped: 0 },
        commit: null,
        summary: 'No new work items; model call skipped.',
        error: null
      },
      { root: env.root }
    )
    appendGlobalRun(
      {
        id: 'run-ghost',
        ranAt: oldIso,
        projectId: 'ghost-project',
        projectName: 'Ghost',
        trigger: 'manual',
        status: 'completed',
        mode: 'agent-cli',
        model: 'kimi-k2',
        agent: 'kimi',
        durationMs: 2500,
        collected: 1,
        tokens: null,
        counts: { added: 1, updated: 0, deleted: 0, expired: 0, skipped: 0 },
        commit: null,
        summary: 'Ghost done',
        error: null
      },
      { root: env.root }
    )

    const all = await worker.request('pm.runs', { range: 'all' })
    assert.equal(all.range, 'all')
    assert.equal(all.summary.totalRuns, 3)
    assert.equal(all.summary.apiCalls, 2)
    assert.equal(all.summary.skippedZeroToken, 1)
    assert.equal(all.summary.failedRuns, 0)
    assert.deepEqual(all.summary.tokens, { prompt: 30, completion: 10, total: 40 })
    assert.equal(all.summary.cliUnmeasuredCalls, 1)
    assert.equal(all.summary.avgDurationMs, 2000)
    assert.deepEqual(all.scheduleStatus, {
      enabled: false,
      frequency: 'daily',
      timeOfDay: '03:00',
      weekday: 1,
      missedRunPolicy: 'catch-up',
      realtime: DEFAULT_REALTIME_SCHEDULE,
      enabledProjectCount: 0,
      nextRunAt: null
    })
    assert.deepEqual(all.byProject, [
      {
        projectId: stored.id,
        projectName: 'Configured Alpha',
        runs: 2,
        apiCalls: 1,
        skipped: 1,
        totalTokens: 40
      },
      {
        projectId: 'ghost-project',
        projectName: 'Ghost',
        runs: 1,
        apiCalls: 1,
        skipped: 0,
        totalTokens: 0
      }
    ])
    assert.equal(all.runs.length, 3)
    assert.equal(all.runs[2].id, 'run-ghost')
    assert.deepEqual(
      all.runs
        .slice(0, 2)
        .map((run) => run.id)
        .sort(),
      ['run-alpha-completed', 'run-alpha-skipped']
    )

    const today = await worker.request('pm.runs', { range: 'today' })
    assert.equal(today.range, 'today')
    assert.equal(today.summary.totalRuns, 2)
    assert.equal(today.summary.apiCalls, 1)
    assert.equal(today.summary.skippedZeroToken, 1)
    assert.deepEqual(today.summary.tokens, { prompt: 30, completion: 10, total: 40 })
    assert.equal(today.summary.cliUnmeasuredCalls, 0)
    assert.equal(today.summary.avgDurationMs, 1500)
    assert.equal(today.byProject.length, 1)
    assert.equal(today.byProject[0].projectId, stored.id)

    const sevenDays = await worker.request('pm.runs', { range: '7d' })
    assert.equal(sevenDays.range, '7d')
    assert.equal(sevenDays.summary.totalRuns, 2)

    const noInput = await worker.request('pm.runs')
    assert.equal(noInput.range, 'all')
    assert.equal(noInput.summary.totalRuns, 3)

    const bogus = await worker.request('pm.runs', {
      range: 'bogus' as never,
      trigger: 'bogus' as never
    })
    assert.equal(bogus.range, 'all')
    assert.equal(bogus.runs.length, 3)

    const filtered = await worker.request('pm.runs', {
      range: 'all',
      projectId: stored.id,
      trigger: 'scheduled'
    })
    assert.equal(filtered.runs.length, 1)
    assert.equal(filtered.runs[0].id, 'run-alpha-completed')
    assert.equal(filtered.summary.totalRuns, 3)
    assert.equal(filtered.byProject.length, 2)

    const skippedFilter = await worker.request('pm.runs', {
      range: 'all',
      projectId: stored.id,
      trigger: 'catch-up'
    })
    assert.deepEqual(skippedFilter.runs.map((run) => run.id), ['run-alpha-skipped'])

    const missing = await worker.request('pm.runs', { range: 'all', projectId: 'missing' })
    assert.deepEqual(missing.runs, [])
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
    env.cleanup()
  }
})

test('pm.overview and pm.getProject expose effective summaries that inherit or override globals', async () => {
  const env = makeTempEnv()
  const host = mockHost({ results: projectResults(env) })
  const worker = await mountWorker(main, { host })
  try {
    const expectedId = projectIdFor(normalizeRepoPath(env.projectPath))
    const defaults = loadConfig(env.root)

    const before = await worker.request('pm.overview')
    const beforeSummary = before.projects.find((project) => project.id === expectedId)
    assert.ok(beforeSummary)
    assert.deepEqual(beforeSummary.effective, {
      model: {
        inherited: true,
        mode: defaults.execution.mode,
        baseUrl: defaults.execution.baseUrl,
        model: defaults.execution.model,
        agent: defaults.execution.agent,
        timeoutMs: defaults.execution.timeoutMs
      },
      schedule: { inherited: true, schedule: defaults.schedule },
      rules: { inherited: true, hasOverride: false },
      limits: { inherited: true, maxNotes: 0, softWarningThreshold: 80 }
    })
    assert.deepEqual(before.detail?.effective, beforeSummary.effective)

    await worker.request('pm.saveGlobalSettings', {
      execution: {
        mode: 'agent-cli',
        baseUrl: 'http://global.example/v1',
        model: 'global-model',
        agent: 'codex',
        timeoutMs: 20_000
      },
      schedule: {
        enabled: true,
        frequency: 'weekly',
        timeOfDay: '04:30',
        weekday: 5,
        missedRunPolicy: 'skip'
      }
    })
    await worker.request('pm.saveRules', { globalRules: 'Global effective rules' })

    const globalOverview = await worker.request('pm.overview', { projectId: expectedId })
    const globalSummary = globalOverview.projects.find((project) => project.id === expectedId)
    assert.ok(globalSummary)
    const expectedGlobalEffective = {
      model: {
        inherited: true,
        mode: 'agent-cli',
        baseUrl: 'http://global.example/v1',
        model: 'global-model',
        agent: 'codex',
        timeoutMs: 20_000
      },
      schedule: {
        inherited: true,
        schedule: {
          enabled: true,
          frequency: 'weekly',
          timeOfDay: '04:30',
          weekday: 5,
          missedRunPolicy: 'skip',
          realtime: DEFAULT_REALTIME_SCHEDULE
        }
      },
      rules: { inherited: true, hasOverride: false },
      limits: { inherited: true, maxNotes: 0, softWarningThreshold: 80 }
    }
    assert.deepEqual(globalSummary.effective, expectedGlobalEffective)
    assert.deepEqual(globalOverview.detail?.effective, expectedGlobalEffective)

    const saved = await worker.request('pm.saveProjectSettings', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo',
      patch: {
        enabled: true,
        rulesOverride: 'Project effective rules',
        scheduleOverride: { frequency: 'daily', timeOfDay: '06:00' },
        modelOverride: {
          mode: 'openai-http',
          baseUrl: 'http://project.example/v1',
          model: 'project-model'
        }
      }
    })
    const expectedOverrideEffective = {
      model: {
        inherited: false,
        mode: 'openai-http',
        baseUrl: 'http://project.example/v1',
        model: 'project-model',
        agent: 'codex',
        timeoutMs: 20_000
      },
      schedule: {
        inherited: false,
        schedule: {
          enabled: true,
          frequency: 'daily',
          timeOfDay: '06:00',
          weekday: 5,
          missedRunPolicy: 'skip',
          realtime: DEFAULT_REALTIME_SCHEDULE
        }
      },
      rules: { inherited: false, hasOverride: true },
      limits: { inherited: true, maxNotes: 0, softWarningThreshold: 80 }
    }
    assert.deepEqual(saved.effective, expectedOverrideEffective)

    const detail = await worker.request('pm.getProject', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo'
    })
    assert.deepEqual(detail.effective, expectedOverrideEffective)

    const overriddenOverview = await worker.request('pm.overview', { projectId: expectedId })
    const overriddenSummary = overriddenOverview.projects.find(
      (project) => project.id === expectedId
    )
    assert.ok(overriddenSummary)
    assert.deepEqual(overriddenSummary.effective, expectedOverrideEffective)
    assert.deepEqual(overriddenOverview.detail?.effective, expectedOverrideEffective)

    const reset = await worker.request('pm.saveProjectSettings', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo',
      patch: { modelOverride: null, scheduleOverride: null, rulesOverride: null }
    })
    assert.deepEqual(reset.effective, expectedGlobalEffective)
    assert.equal(reset.effective.model.inherited, true)
    assert.equal(reset.effective.schedule.inherited, true)
    assert.equal(reset.effective.rules.inherited, true)
    assert.equal(reset.effective.limits.inherited, true)
    assert.deepEqual(worker.refusals, [])
    assert.deepEqual(host.refusals, [])
  } finally {
    await worker.deactivate()
    env.cleanup()
  }
})

test('pm.saveGlobalSettings and pm.saveProjectSettings support configurable maxNotes', async () => {
  const env = makeTempEnv()
  const host = mockHost({ results: projectResults(env) })
  const worker = await mountWorker(main, { host })
  try {
    const expectedId = projectIdFor(normalizeRepoPath(env.projectPath))
    const initial = await worker.request('pm.overview', { projectId: expectedId })
    assert.equal(initial.config.maxNotes, 0)
    const initialSummary = initial.projects.find((project) => project.id === expectedId)
    assert.ok(initialSummary)
    assert.equal(initialSummary.hasMaxNotesOverride, false)
    assert.equal(initialSummary.effective.limits.inherited, true)
    assert.equal(initialSummary.effective.limits.maxNotes, 0)
    assert.equal(initialSummary.effective.limits.softWarningThreshold, 80)

    const savedGlobal = await worker.request('pm.saveGlobalSettings', { maxNotes: 60 })
    assert.equal(savedGlobal.config.maxNotes, 60)
    assert.equal(loadConfig(env.root).maxNotes, 60)
    const globalSummary = savedGlobal.projects.find((project) => project.id === expectedId)
    assert.ok(globalSummary)
    assert.equal(globalSummary.effective.limits.inherited, true)
    assert.equal(globalSummary.effective.limits.maxNotes, 60)

    const savedProject = await worker.request('pm.saveProjectSettings', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo',
      patch: { maxNotes: 100 }
    })
    assert.equal(savedProject.project.maxNotes, 100)
    assert.equal(savedProject.effective.limits.inherited, false)
    assert.equal(savedProject.effective.limits.maxNotes, 100)
    assert.equal(savedProject.noteLimit.maxNotes, 100)
    assert.equal(savedProject.noteLimit.softWarningThreshold, 80)
    assert.equal(getProjectMeta(expectedId, env.root)?.maxNotes, 100)

    const withOverride = await worker.request('pm.overview', { projectId: expectedId })
    const overridden = withOverride.projects.find((project) => project.id === expectedId)
    assert.ok(overridden)
    assert.equal(overridden.hasMaxNotesOverride, true)
    assert.equal(overridden.effective.limits.maxNotes, 100)

    const zeroOverride = await worker.request('pm.saveProjectSettings', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo',
      patch: { maxNotes: 0 }
    })
    assert.equal(zeroOverride.project.maxNotes, 0)
    assert.equal(zeroOverride.effective.limits.inherited, false)
    assert.equal(zeroOverride.effective.limits.maxNotes, 0)

    const cleared = await worker.request('pm.saveProjectSettings', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo',
      patch: { maxNotes: null }
    })
    assert.equal(cleared.project.maxNotes, null)
    assert.equal(cleared.effective.limits.inherited, true)
    assert.equal(cleared.effective.limits.maxNotes, 60)

    for (const bad of [1, 19, 1001, -5, 50.5, '50']) {
      await assert.rejects(
        () => worker.request('pm.saveGlobalSettings', { maxNotes: bad as number }),
        (error: any) =>
          error?.code === 'invalid_params' && /maxNotes/.test(String(error?.message))
      )
      await assert.rejects(
        () =>
          worker.request('pm.saveProjectSettings', {
            projectId: expectedId,
            path: env.projectPath,
            name: 'Demo Repo',
            patch: { maxNotes: bad as number }
          }),
        (error: any) =>
          error?.code === 'invalid_params' && /maxNotes/.test(String(error?.message))
      )
    }
    assert.deepEqual(worker.refusals, [])
    assert.deepEqual(host.refusals, [])
  } finally {
    await worker.deactivate()
    env.cleanup()
  }
})

test('note limit soft reminder reports at 80 active notes without blocking additions', async () => {
  const env = makeTempEnv()
  const meta = ensureProject({ path: env.projectPath, name: 'Demo Repo' }, env.root)
  const now = new Date('2026-01-01T00:00:00.000Z')
  for (let i = 0; i < 80; i++) {
    saveNote(
      meta.id,
      {
        title: `Soft Reminder ${i}`,
        category: 'reference',
        description: `Soft description ${i}`,
        why: `Soft why ${i}`,
        how: `Soft how ${i}`
      },
      { root: env.root, now, commit: false }
    )
  }
  const host = mockHost({ results: projectResults(env) })
  const worker = await mountWorker(main, { host })
  try {
    const before = await worker.request('pm.getProject', {
      projectId: meta.id,
      path: env.projectPath,
      name: 'Demo Repo'
    })
    assert.equal(before.noteLimit.activeCount, 80)
    assert.equal(before.noteLimit.maxNotes, 0)
    assert.equal(before.noteLimit.unlimited, true)
    assert.equal(before.noteLimit.atLimit, false)
    assert.equal(before.noteLimit.softWarning, true)
    assert.equal(before.noteLimit.softWarningThreshold, 80)

    const saved = await worker.request('pm.saveNote', {
      projectId: meta.id,
      path: env.projectPath,
      name: 'Demo Repo',
      note: {
        title: 'Soft Reminder 80',
        category: 'reference',
        description: 'Adding beyond 80 is still allowed',
        why: 'Soft reminder must not block',
        how: 'Keep adding'
      }
    })
    assert.equal(saved.created, true)
    assert.equal(saved.detail.noteLimit.activeCount, 81)
    assert.equal(saved.detail.noteLimit.softWarning, true)
    assert.equal(saved.detail.noteLimit.atLimit, false)

    const capped = await worker.request('pm.saveProjectSettings', {
      projectId: meta.id,
      path: env.projectPath,
      name: 'Demo Repo',
      patch: { maxNotes: 50 }
    })
    assert.equal(capped.noteLimit.maxNotes, 50)
    assert.equal(capped.noteLimit.atLimit, true)
    assert.equal(capped.noteLimit.softWarning, false)
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
    env.cleanup()
  }
})

test('workspace.changed event is received as a lightweight no-op wake', async () => {
  const env = makeTempEnv()
  const host = mockHost({ results: projectResults(env) })
  const worker = await mountWorker(main, { host })
  try {
    const runsBefore = loadGlobalRuns(env.root).length
    const logsBefore = worker.logs.length
    await worker.emit('workspace.changed', { context: null })
    await worker.emit('workspace.changed', {
      context: {
        workspaceId: 'ws-demo',
        branch: 'feature/test',
        displayName: 'demo-worktree',
        terminals: []
      }
    })
    assert.equal(loadGlobalRuns(env.root).length, runsBefore)
    assert.equal(worker.logs.length, logsBefore)
    const overview = await worker.request('pm.overview')
    assert.ok(overview.projects.length > 0)
    assert.deepEqual(worker.refusals, [])
    assert.deepEqual(host.refusals, [])
  } finally {
    await worker.deactivate()
    env.cleanup()
  }
})

test('pm.consolidate forwards explicit triggers and always records preview for dry runs', async () => {
  const env = makeTempEnv()
  const host = mockHost({ results: projectResults(env) })
  const worker = await mountWorker(main, { host })
  try {
    const expectedId = projectIdFor(normalizeRepoPath(env.projectPath))
    await worker.request('pm.saveProjectSettings', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo',
      patch: { enabled: true }
    })

    const manual = await worker.request('pm.consolidate', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo'
    })
    assert.equal(manual.status, 'skipped')
    const scheduled = await worker.request('pm.consolidate', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo',
      trigger: 'scheduled'
    })
    assert.equal(scheduled.status, 'skipped')
    const catchUp = await worker.request('pm.consolidate', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo',
      trigger: 'catch-up'
    })
    assert.equal(catchUp.status, 'skipped')
    const dryPreview = await worker.request('pm.consolidate', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo',
      dryRun: true,
      trigger: 'scheduled'
    })
    assert.equal(dryPreview.status, 'skipped')
    assert.equal(dryPreview.dryRun, true)
    const bogus = await worker.request('pm.consolidate', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo',
      trigger: 'bogus' as never
    })
    assert.equal(bogus.status, 'skipped')

    let runs = loadGlobalRuns(env.root)
    assert.equal(runs.length, 5)
    const countTrigger = (trigger: string): number =>
      runs.filter((run) => run.trigger === trigger).length
    assert.equal(countTrigger('manual'), 2)
    assert.equal(countTrigger('scheduled'), 1)
    assert.equal(countTrigger('catch-up'), 1)
    assert.equal(countTrigger('preview'), 1)
    for (const run of runs) {
      assert.equal(run.status, 'skipped')
      assert.equal(run.projectId, expectedId)
      assert.equal(run.projectName, 'Demo Repo')
      assert.deepEqual(run.tokens, { prompt: 0, completion: 0, total: 0 })
      assert.equal(run.collected, 0)
      assert.equal(run.commit, null)
    }

    const commandResult = await worker.command('project-memory.consolidateNow', {
      projectId: expectedId
    })
    assert.match(String(commandResult), /nothing new/i)
    const dryCommandResult = await worker.command('project-memory.consolidateNow', {
      projectId: expectedId,
      dryRun: true
    })
    assert.match(String(dryCommandResult), /nothing new/i)
    runs = loadGlobalRuns(env.root)
    assert.equal(runs.length, 7)
    assert.equal(runs.filter((run) => run.trigger === 'manual').length, 3)
    assert.equal(runs.filter((run) => run.trigger === 'preview').length, 2)
    assert.equal(fs.existsSync(path.join(env.root, 'runs.json')), true)
    assert.equal(fs.existsSync(path.join(env.root, expectedId, 'runs.json')), false)
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
    env.cleanup()
  }
})

test('scheduler-triggered consolidation forwards its trigger into runs.json', async () => {
  const env = makeTempEnv()
  const dueAt = new Date(Date.now() - 60_000)
  const timeOfDay = `${String(dueAt.getHours()).padStart(2, '0')}:${String(dueAt.getMinutes()).padStart(2, '0')}`
  saveConfig(
    {
      schedule: {
        enabled: true,
        frequency: 'daily',
        timeOfDay,
        weekday: 1,
        missedRunPolicy: 'catch-up'
      }
    },
    env.root
  )
  const stored = ensureProject(
    { path: env.projectPath, name: 'Scheduler Repo', enabled: true },
    env.root
  )
  const host = mockHost({ results: projectResults(env) })
  const worker = await mountWorker(main, { host })
  try {
    let runs = loadGlobalRuns(env.root)
    const deadline = Date.now() + 5000
    while (runs.length === 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25))
      runs = loadGlobalRuns(env.root)
    }
    assert.equal(runs.length, 1)
    const run = runs[0]
    assert.equal(run.projectId, stored.id)
    assert.equal(run.projectName, 'Scheduler Repo')
    assert.equal(run.status, 'skipped')
    assert.equal(run.trigger, 'scheduled')
    assert.deepEqual(run.tokens, { prompt: 0, completion: 0, total: 0 })
    assert.equal(run.collected, 0)
    assert.equal(run.commit, null)
    assert.equal(run.summary, 'No new work items; model call skipped.')
    assert.equal(run.error, null)
  } finally {
    await worker.deactivate()
    env.cleanup()
  }
})

test('pm.overview and pm.getProject expose linked Bots for a project', async () => {
  const env = makeTempEnv()
  const base = path.dirname(env.root)
  const { botsRoot, botDir } = writeWorkerBot(base)
  process.env.ORCA_BOTS_HOME = botsRoot
  const host = mockHost({ results: linkedBotHostResults(env, botDir) })
  const worker = await mountWorker(main, { host })
  try {
    const overview = await worker.request('pm.overview')
    const expectedId = projectIdFor(normalizeRepoPath(env.projectPath))
    assert.ok(overview.projects.some((project) => project.id === expectedId))
    assert.equal(overview.selectedProjectId, expectedId)
    assert.deepEqual(overview.detail?.linkedBots, [
      { name: 'Demo Bot', folderPath: botDir }
    ])

    const detail = await worker.request('pm.getProject', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo'
    })
    assert.deepEqual(detail.linkedBots, [{ name: 'Demo Bot', folderPath: botDir }])
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
    env.cleanup()
  }
})

test('pm.consolidate collects linked Bot owner decisions from the session DB', async () => {
  const env = makeTempEnv()
  const base = path.dirname(env.root)
  const { botsRoot, botDir } = writeWorkerBot(base)
  const sessionDbPath = path.join(base, 'agent-session-domain.db')
  createWorkerSessionDb(sessionDbPath, `folder:${DEMO_BOT_WORKSPACE_UUID}`)
  process.env.ORCA_BOTS_HOME = botsRoot
  process.env.ORCA_PROJECT_MEMORY_SESSION_DB = sessionDbPath

  const requests: string[] = []
  const modelReply = JSON.stringify({
    actions: [
      {
        action: 'add',
        slug: 'refund-payment-time-attribution',
        title: 'Refund reporting attributes to original payment time',
        category: 'convention',
        description: 'Refund statistics belong to the original payment order time',
        why: 'Reporting by refund time double counts across settlement periods',
        how: 'Attribute refund rows to the original payment time when aggregating'
      }
    ],
    summary: 'Added one convention from an owner decision.'
  })
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => {
      body += chunk
    })
    req.on('end', () => {
      if (req.url === '/v1/chat/completions') {
        requests.push(body)
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            id: 'chatcmpl-demo',
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: modelReply },
                finish_reason: 'stop'
              }
            ],
            usage: { prompt_tokens: 50, completion_tokens: 20, total_tokens: 70 }
          })
        )
        return
      }
      res.writeHead(404)
      res.end()
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  const baseUrl = `http://127.0.0.1:${port}/v1`

  const host = mockHost({ results: linkedBotHostResults(env, botDir) })
  const worker = await mountWorker(main, { host })
  try {
    const expectedId = projectIdFor(normalizeRepoPath(env.projectPath))
    await worker.request('pm.saveGlobalSettings', {
      execution: {
        mode: 'openai-http',
        baseUrl,
        model: 'demo-model',
        agent: 'kimi',
        timeoutMs: 30_000
      }
    })
    await worker.request('pm.saveProjectSettings', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo',
      patch: { enabled: true }
    })
    const preview = await worker.request('pm.consolidate', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo',
      dryRun: true
    })
    assert.equal(preview.status, 'preview')
    assert.equal(preview.collected, 1)
    assert.equal(preview.actions.length, 1)
    assert.equal(requests.length, 1)
    assert.ok(requests[0].includes('bot-chat'))
    assert.ok(requests[0].includes('Owner: 退款口径必须按支付时间归属到原订单，禁止按退款成功时间统计。'))
    assert.ok(requests[0].includes('Bot结论: 已确认：退款统计归属原支付订单。'))
    assert.equal(requests[0].includes('Agent Mail 消息不应进入项目记忆'), false)
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    env.cleanup()
  }
})

function createRealtimeOrcaDb(dbPath: string, projectPath: string): void {
  const db = new DatabaseSync(dbPath)
  db.exec(`
    CREATE TABLE tasks (
      id TEXT PRIMARY KEY, task_title TEXT, display_name TEXT, spec TEXT NOT NULL, status TEXT NOT NULL,
      result TEXT, created_at TEXT, completed_at TEXT
    );
    CREATE TABLE dispatch_contexts (id TEXT PRIMARY KEY, task_id TEXT NOT NULL, status TEXT, completed_at TEXT);
    CREATE TABLE worker_dispatches (dispatch_id TEXT PRIMARY KEY, state TEXT, worktree_id TEXT);
    CREATE TABLE messages (
      id TEXT, from_handle TEXT, to_handle TEXT, subject TEXT, body TEXT, type TEXT, payload TEXT, created_at TEXT
    );
  `)
  db.prepare('INSERT INTO tasks VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    'task_realtime_1',
    'Realtime probe task',
    'Realtime probe task',
    'Implement a deterministic realtime debounce probe for Project Memory.',
    'completed',
    'Completed the realtime probe task and verified its behavior.',
    '2026-12-24 01:00:00',
    '2026-12-24 01:30:00'
  )
  db.prepare('INSERT INTO dispatch_contexts VALUES (?, ?, ?, ?)').run(
    'ctx_realtime_1',
    'task_realtime_1',
    'completed',
    '2026-12-24 01:30:00'
  )
  db.prepare('INSERT INTO worker_dispatches VALUES (?, ?, ?)').run(
    'ctx_realtime_1',
    'succeeded',
    projectPath
  )
  db.close()
}

test('realtime probe does not spam runs.json when idle and writes debounce runs when threshold is met', async () => {
  // Idle project: the 0-token probe finds nothing and must not append a skipped run.
  {
    const env = makeTempEnv()
    saveConfig(
      {
        execution: {
          mode: 'openai-http',
          baseUrl: 'http://127.0.0.1:1/v1',
          model: 'demo-model',
          agent: 'kimi',
          timeoutMs: 30_000
        },
        schedule: {
          enabled: false,
          frequency: 'daily',
          timeOfDay: '03:00',
          weekday: 1,
          missedRunPolicy: 'catch-up',
          realtime: { enabled: true, minItems: 1, idleMinutes: 20, cooldownMinutes: 30 }
        }
      },
      env.root
    )
    ensureProject({ path: env.projectPath, name: 'Realtime Repo', enabled: true }, env.root)
    const host = mockHost({ results: projectResults(env) })
    const worker = await mountWorker(main, { host })
    try {
      await new Promise((resolve) => setTimeout(resolve, 500))
      assert.deepEqual(loadGlobalRuns(env.root), [])
      assert.deepEqual(worker.refusals, [])
    } finally {
      await worker.deactivate()
      env.cleanup()
    }
  }

  // One new item with threshold 1 triggers a debounce consolidation and records it.
  {
    const env = makeTempEnv()
    const base = path.dirname(env.root)
    const orcaDbPath = path.join(base, 'realtime-orchestration.db')
    createRealtimeOrcaDb(orcaDbPath, env.projectPath)
    process.env.ORCA_PROJECT_MEMORY_ORCA_DB = orcaDbPath

    const requests: string[] = []
    const server = http.createServer((req, res) => {
      let body = ''
      req.on('data', (chunk) => {
        body += chunk
      })
      req.on('end', () => {
        if (req.url === '/v1/chat/completions') {
          requests.push(body)
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(
            JSON.stringify({
              id: 'chatcmpl-realtime',
              choices: [
                {
                  index: 0,
                  message: {
                    role: 'assistant',
                    content: JSON.stringify({ actions: [], summary: 'Realtime debounce run.' })
                  },
                  finish_reason: 'stop'
                }
              ],
              usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 }
            })
          )
          return
        }
        res.writeHead(404)
        res.end()
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    const port = typeof address === 'object' && address ? address.port : 0
    const baseUrl = `http://127.0.0.1:${port}/v1`

    saveConfig(
      {
        execution: {
          mode: 'openai-http',
          baseUrl,
          model: 'demo-model',
          agent: 'kimi',
          timeoutMs: 30_000
        },
        schedule: {
          enabled: false,
          frequency: 'daily',
          timeOfDay: '03:00',
          weekday: 1,
          missedRunPolicy: 'catch-up',
          realtime: { enabled: true, minItems: 1, idleMinutes: 20, cooldownMinutes: 30 }
        }
      },
      env.root
    )
    const stored = ensureProject({ path: env.projectPath, name: 'Realtime Repo', enabled: true }, env.root)
    const host = mockHost({ results: projectResults(env) })
    const worker = await mountWorker(main, { host })
    try {
      let runs = loadGlobalRuns(env.root)
      const deadline = Date.now() + 5000
      while (runs.length === 0 && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 25))
        runs = loadGlobalRuns(env.root)
      }
      assert.equal(runs.length, 1)
      assert.equal(runs[0].projectId, stored.id)
      assert.equal(runs[0].projectName, 'Realtime Repo')
      assert.equal(runs[0].trigger, 'debounce')
      assert.equal(runs[0].status, 'completed')
      assert.equal(runs[0].summary, 'Realtime debounce run.')
      assert.equal(requests.length, 1)
      assert.match(requests[0], /Realtime probe task/)
      assert.deepEqual(worker.refusals, [])
    } finally {
      await worker.deactivate()
      await new Promise<void>((resolve) => server.close(() => resolve()))
      env.cleanup()
    }
  }
})

test('pm.saveGlobalSettings and project schedule overrides normalize realtime settings', async () => {
  const env = makeTempEnv()
  const host = mockHost({ results: projectResults(env) })
  const worker = await mountWorker(main, { host })
  try {
    const expectedId = projectIdFor(normalizeRepoPath(env.projectPath))
    const overview = await worker.request('pm.saveGlobalSettings', {
      schedule: {
        realtime: { enabled: true, minItems: 99, idleMinutes: 1, cooldownMinutes: 999 }
      }
    })
    assert.deepEqual(overview.config.schedule.realtime, {
      enabled: true,
      minItems: 20,
      idleMinutes: 5,
      cooldownMinutes: 360
    })

    const detail = await worker.request('pm.saveProjectSettings', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo',
      patch: {
        scheduleOverride: {
          realtime: { enabled: false, minItems: 4 }
        }
      }
    })
    assert.deepEqual(detail.project.scheduleOverride?.realtime, {
      enabled: false,
      minItems: 4
    })
    assert.equal(detail.effective.schedule.inherited, false)
    assert.deepEqual(detail.effective.schedule.schedule.realtime, {
      enabled: false,
      minItems: 4,
      idleMinutes: 5,
      cooldownMinutes: 360
    })
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
    env.cleanup()
  }
})

test('pm.probeModels keeps the saved API key on the configured origin and rejects non-http base URLs', async () => {
  const env = makeTempEnv()
  const seenA: (string | undefined)[] = []
  const seenB: (string | undefined)[] = []
  const makeServer = (seen: (string | undefined)[]) =>
    http.createServer((req, res) => {
      seen.push(typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined)
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'content-type': 'application/json', connection: 'close' })
        res.end(JSON.stringify({ data: [{ id: 'demo-model' }] }))
        return
      }
      res.writeHead(404, { connection: 'close' })
      res.end()
    })
  const serverA = makeServer(seenA)
  const serverB = makeServer(seenB)
  await new Promise<void>((resolve) => serverA.listen(0, '127.0.0.1', resolve))
  await new Promise<void>((resolve) => serverB.listen(0, '127.0.0.1', resolve))
  const portA = (serverA.address() as { port: number }).port
  const portB = (serverB.address() as { port: number }).port
  const baseUrlA = `http://127.0.0.1:${portA}/v1`
  const baseUrlB = `http://127.0.0.1:${portB}/v1`
  const host = mockHost({ results: projectResults(env) })
  const worker = await mountWorker(main, { host })
  try {
    const expectedId = projectIdFor(normalizeRepoPath(env.projectPath))
    await worker.request('pm.saveGlobalSettings', {
      execution: {
        mode: 'openai-http',
        baseUrl: baseUrlA,
        model: 'demo-model',
        agent: 'kimi',
        timeoutMs: 30_000
      }
    })
    await worker.request('pm.setApiKey', { apiKey: 'demo-probe-key-1234567890' })

    const sameOrigin = await worker.request('pm.probeModels', {})
    assert.ok(sameOrigin.gateways.some((gateway) => gateway.baseUrl === baseUrlA))
    assert.equal(sameOrigin.baseUrl, baseUrlA)
    assert.ok(seenA.includes('Bearer demo-probe-key-1234567890'))

    const otherOrigin = await worker.request('pm.probeModels', { baseUrl: baseUrlB })
    assert.ok(otherOrigin.gateways.some((gateway) => gateway.baseUrl === baseUrlB))
    assert.equal(otherOrigin.baseUrl, baseUrlB)
    assert.ok(seenB.length > 0)
    assert.ok(seenB.every((value) => value === undefined))

    for (const badBaseUrl of ['file:///etc/passwd', 'ftp://demo.test/v1', 'javascript:alert(1)']) {
      await assert.rejects(
        () => worker.request('pm.probeModels', { baseUrl: badBaseUrl }),
        (error: any) =>
          error?.code === 'invalid_params' &&
          typeof error?.message === 'string' &&
          /http:\/\/ or https:\/\//i.test(error.message)
      )
    }
    await assert.rejects(
      () =>
        worker.request('pm.saveGlobalSettings', {
          execution: { mode: 'openai-http', baseUrl: 'file:///etc/passwd' }
        }),
      (error: any) =>
        error?.code === 'invalid_params' &&
        typeof error?.message === 'string' &&
        /http:\/\/ or https:\/\//i.test(error.message)
    )
    await assert.rejects(
      () =>
        worker.request('pm.saveProjectSettings', {
          projectId: expectedId,
          path: env.projectPath,
          name: 'Demo Repo',
          patch: { modelOverride: { baseUrl: 'javascript:alert(1)' } }
        }),
      (error: any) =>
        error?.code === 'invalid_params' &&
        typeof error?.message === 'string' &&
        /http:\/\/ or https:\/\//i.test(error.message)
    )
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
    await new Promise<void>((resolve) => {
      serverA.close(() => resolve())
      serverA.closeAllConnections?.()
    })
    await new Promise<void>((resolve) => {
      serverB.close(() => resolve())
      serverB.closeAllConnections?.()
    })
    env.cleanup()
  }
})

test('pm.saveGlobalSettings and project model overrides normalize model timeouts', async () => {
  const env = makeTempEnv()
  const host = mockHost({ results: projectResults(env) })
  const worker = await mountWorker(main, { host })
  try {
    const expectedId = projectIdFor(normalizeRepoPath(env.projectPath))
    const explicitSixty = await worker.request('pm.saveGlobalSettings', {
      execution: { timeoutMs: 60_000 }
    })
    assert.equal(explicitSixty.config.execution.timeoutMs, 60_000)
    assert.equal(explicitSixty.config.execution.timeoutExplicit, true)
    const low = await worker.request('pm.saveGlobalSettings', {
      execution: { timeoutMs: 1000 }
    })
    assert.equal(low.config.execution.timeoutMs, 10_000)
    const max = await worker.request('pm.saveGlobalSettings', {
      execution: { timeoutMs: 7_200_000 }
    })
    assert.equal(max.config.execution.timeoutMs, 7_200_000)
    const high = await worker.request('pm.saveGlobalSettings', {
      execution: { timeoutMs: 9999999 }
    })
    assert.equal(high.config.execution.timeoutMs, 7_200_000)
    const custom = await worker.request('pm.saveGlobalSettings', {
      execution: { timeoutMs: 180_000 }
    })
    assert.equal(custom.config.execution.timeoutMs, 180_000)

    const detail = await worker.request('pm.saveProjectSettings', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo',
      patch: { modelOverride: { timeoutMs: 60_000 } }
    })
    assert.equal(detail.project.modelOverride?.timeoutMs, 60_000)
    assert.equal(detail.effective.model.timeoutMs, 60_000)
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
    env.cleanup()
  }
})

test('pm.consolidate forwards auditExisting for existing-memory preview and apply', async () => {
  const env = makeTempEnv()
  const requests: string[] = []
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => {
      body += String(chunk)
    })
    req.on('end', () => {
      requests.push(body)
      res.writeHead(200, { 'content-type': 'application/json', connection: 'close' })
      res.end(
        JSON.stringify({
          id: 'chatcmpl-audit',
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                content: JSON.stringify({
                  summary: 'Audit removed a polluted note.',
                  deletes: [{ slug: 'polluted-note', reason: 'polluted' }],
                  mergeGroups: []
                })
              },
              finish_reason: 'stop'
            }
          ],
          usage: { prompt_tokens: 70, completion_tokens: 15, total_tokens: 85 }
        })
      )
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  const baseUrl = `http://127.0.0.1:${port}/v1`
  saveConfig(
    {
      execution: {
        mode: 'openai-http',
        baseUrl,
        model: 'demo-model',
        agent: 'kimi',
        timeoutMs: 120_000
      }
    },
    env.root
  )
  const stored = ensureProject(
    { path: env.projectPath, name: 'Demo Repo', enabled: true },
    env.root
  )
  saveNote(
    stored.id,
    {
      slug: 'polluted-note',
      title: '验收批次 2026-12-01 产物',
      category: 'reference',
      description: '验收产物报告',
      why: '一次性验收战报',
      how: '应被巡检删除'
    },
    { root: env.root, now: new Date('2026-12-01T00:00:00.000Z'), commit: false }
  )
  const host = mockHost({ results: projectResults(env) })
  const worker = await mountWorker(main, { host })
  try {
    const preview = await worker.request('pm.consolidate', {
      projectId: stored.id,
      path: env.projectPath,
      name: 'Demo Repo',
      dryRun: true,
      auditExisting: true
    })
    assert.equal(preview.status, 'preview')
    assert.equal(preview.auditExisting, true)
    assert.equal(preview.collected, 0)
    assert.equal(preview.actions.length, 1)
    assert.equal(preview.actions[0].action, 'delete')
    assert.equal(preview.actions[0].status, 'apply')
    assert.equal(requests.length, 1)
    assert.match(requests[0], /auditExisting=true/)
    assert.match(requests[0], /polluted-note/)
    const previewRuns = loadGlobalRuns(env.root)
    assert.equal(previewRuns[0].status, 'preview')
    assert.equal(previewRuns[0].auditExisting, true)

    const applied = await worker.request('pm.applyPlan', {
      projectId: stored.id,
      path: env.projectPath,
      name: 'Demo Repo',
      plan: [preview.actions[0]],
      context: {
        ranAt: preview.ranAt,
        model: preview.model,
        mode: preview.mode,
        tokens: preview.tokens,
        summary: preview.summary,
        collected: preview.collected,
        collectedIds: preview.collectedIds,
        auditExisting: preview.auditExisting
      }
    })
    assert.equal(applied.result.status, 'completed')
    assert.equal(applied.result.auditExisting, true)
    assert.equal(applied.result.counts.deleted, 1)
    assert.equal(applied.detail.notes.length, 0)
    assert.equal(applied.detail.rejected.length, 1)
    const watermark = loadWatermark(stored.id, env.root)
    assert.equal(watermark.runs[0].auditExisting, true)
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
      server.closeAllConnections?.()
    })
    env.cleanup()
  }
})

// ---------------------------------------------------------------------------
// Async consolidation jobs, scheduled audit previews, worktree writeback and timeout migration

function closeServer(server: http.Server): Promise<void> {
  return new Promise<void>((resolve) => {
    server.close(() => resolve())
    server.closeAllConnections?.()
  })
}

test('pm.startConsolidate returns a jobId quickly and pm.getConsolidateJob persists and clears previews', async () => {
  const env = makeTempEnv()
  let requestCount = 0
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => {
      body += String(chunk)
    })
    req.on('end', () => {
      requestCount++
      const reply = {
        summary: 'Preview from async job.',
        deletes: [{ slug: 'old-note', reason: 'obsolete old note' }],
        mergeGroups: []
      }
      setTimeout(() => {
        res.writeHead(200, { 'content-type': 'application/json', connection: 'close' })
        res.end(
          JSON.stringify({
            id: 'chatcmpl-job',
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: JSON.stringify(reply) },
                finish_reason: 'stop'
              }
            ],
            usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 }
          })
        )
      }, 150)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  const baseUrl = `http://127.0.0.1:${port}/v1`
  saveConfig(
    {
      execution: {
        mode: 'openai-http',
        baseUrl,
        model: 'demo-model',
        agent: 'kimi',
        timeoutMs: 120_000
      }
    },
    env.root
  )
  const stored = ensureProject(
    { path: env.projectPath, name: 'Demo Repo', enabled: true },
    env.root
  )
  saveNote(
    stored.id,
    {
      slug: 'old-note',
      title: 'Old Note',
      category: 'reference',
      description: 'Old note for audit',
      why: 'Old why',
      how: 'Old how'
    },
    { root: env.root, now: new Date('2026-12-01T00:00:00.000Z'), commit: false }
  )
  const host = mockHost({ results: projectResults(env) })
  const worker = await mountWorker(main, { host })
  try {
    const startedAt = Date.now()
    const job = await worker.request('pm.startConsolidate', {
      projectId: stored.id,
      path: env.projectPath,
      name: 'Demo Repo',
      dryRun: true,
      auditExisting: true
    })
    const elapsed = Date.now() - startedAt
    assert.equal(job.status, 'running')
    assert.match(job.jobId, /^job_/)
    assert.ok(elapsed < 500, `start should return quickly, took ${elapsed}ms`)

    const duplicate = await worker.request('pm.startConsolidate', {
      projectId: stored.id,
      path: env.projectPath,
      name: 'Demo Repo',
      dryRun: true,
      auditExisting: true
    })
    assert.equal(duplicate.jobId, job.jobId)

    let latest: any = null
    const deadline = Date.now() + 3000
    while (Date.now() < deadline) {
      latest = await worker.request('pm.getConsolidateJob', {
        projectId: stored.id,
        jobId: job.jobId
      })
      if (latest && latest.status === 'completed') break
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    assert.equal(latest?.status, 'completed')
    assert.equal(latest?.result?.status, 'preview')
    assert.equal(latest?.result?.actions[0]?.action, 'delete')
    assert.ok(latest?.previewId)
    const persisted = loadConsolidateJob(stored.id, env.root)
    assert.equal(persisted?.jobId, job.jobId)
    assert.equal(persisted?.result?.actions[0]?.slug, 'old-note')
    assert.equal(requestCount, 1)

    const next = await worker.request('pm.startConsolidate', {
      projectId: stored.id,
      path: env.projectPath,
      name: 'Demo Repo',
      dryRun: true
    })
    assert.notEqual(next.jobId, job.jobId)
    const oldLookup = await worker.request('pm.getConsolidateJob', {
      projectId: stored.id,
      jobId: job.jobId
    })
    assert.equal(oldLookup, null)
    let nextJob: any = null
    while (Date.now() < deadline) {
      nextJob = await worker.request('pm.getConsolidateJob', {
        projectId: stored.id,
        jobId: next.jobId
      })
      if (nextJob && nextJob.status === 'completed') break
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    assert.equal(nextJob?.status, 'completed')
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
    await closeServer(server)
    env.cleanup()
  }
})

test('long-running two-stage audit job stays running across polls without premature timeout or clearing', async () => {
  const env = makeTempEnv()
  let callCount = 0
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => {
      body += String(chunk)
    })
    req.on('end', () => {
      callCount += 1
      const index = callCount
      const content =
        index === 1
          ? JSON.stringify({
              summary: 'Two merge groups planned.',
              deletes: [],
              mergeGroups: [
                { targetSlug: 'long-target-a', sourceSlugs: ['long-source-a'], goal: 'merge a' },
                { targetSlug: 'long-target-b', sourceSlugs: ['long-source-b'], goal: 'merge b' }
              ]
            })
          : index === 2
            ? JSON.stringify({
                action: 'update',
                slug: 'long-target-a',
                title: 'Target A merged',
                category: 'reference',
                description: 'Merged A',
                why: 'Why A',
                how: 'How A',
                expiresAt: null,
                reason: 'merge a'
              })
            : JSON.stringify({
                action: 'update',
                slug: 'long-target-b',
                title: 'Target B merged',
                category: 'reference',
                description: 'Merged B',
                why: 'Why B',
                how: 'How B',
                expiresAt: null,
                reason: 'merge b'
              })
      const delayMs = index === 1 ? 120 : 260
      setTimeout(() => {
        res.writeHead(200, { 'content-type': 'application/json', connection: 'close' })
        res.end(
          JSON.stringify({
            id: `chatcmpl-long-${index}`,
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content },
                finish_reason: 'stop'
              }
            ],
            usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }
          })
        )
      }, delayMs)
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
        timeoutMs: 7_200_000
      }
    },
    env.root
  )
  const stored = ensureProject(
    { path: env.projectPath, name: 'Demo Repo', enabled: true },
    env.root
  )
  const oldNow = new Date('2026-12-01T00:00:00.000Z')
  for (const slug of [
    'long-target-a',
    'long-source-a',
    'long-target-b',
    'long-source-b'
  ]) {
    saveNote(
      stored.id,
      {
        slug,
        title: `Note ${slug}`,
        category: 'reference',
        description: `Description for ${slug}`,
        why: `Why for ${slug}`,
        how: `How for ${slug}`
      },
      { root: env.root, now: oldNow, commit: false }
    )
  }
  const host = mockHost({ results: projectResults(env) })
  const worker = await mountWorker(main, { host })
  try {
    const started = await worker.request('pm.startConsolidate', {
      projectId: stored.id,
      path: env.projectPath,
      name: 'Demo Repo',
      trigger: 'scheduled'
    })
    assert.equal(started.status, 'running')
    const jobId = started.jobId
    const statuses: string[] = []
    let finalJob: any = null
    const deadline = Date.now() + 6000
    while (Date.now() < deadline) {
      const job = await worker.request('pm.getConsolidateJob', { projectId: stored.id, jobId })
      assert.ok(job, 'running job must stay persisted while model requests are in flight')
      statuses.push(job.status)
      if (job.status === 'completed') {
        finalJob = job
        break
      }
      assert.equal(job.status, 'running')
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    assert.ok(finalJob, `job did not finish: ${JSON.stringify(statuses)}`)
    assert.ok(statuses.filter((status) => status === 'running').length >= 5)
    assert.equal(statuses.includes('failed'), false)
    assert.equal(callCount, 3)
    assert.equal(finalJob.result.status, 'completed')
    assert.deepEqual(finalJob.result.counts, { added: 0, updated: 2, deleted: 2, expired: 0, skipped: 0 })
    assert.equal(getNote(stored.id, 'long-target-a', env.root)?.description, 'Merged A')
    assert.equal(getNote(stored.id, 'long-target-b', env.root)?.description, 'Merged B')
    assert.equal(getNote(stored.id, 'long-source-a', env.root), null)
    assert.equal(getNote(stored.id, 'long-source-b', env.root), null)
    assert.equal(loadConsolidateJob(stored.id, env.root)?.status, 'completed')
    const overview = await worker.request('pm.overview', { projectId: stored.id })
    assert.equal(overview.config.execution.timeoutMs, 7_200_000)
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
    await closeServer(server)
    env.cleanup()
  }
})

test('scheduled audit with explicit auditAutoDelete false persists a pending preview that pm.applyPlan confirms', async () => {
  const env = makeTempEnv()
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => {
      body += String(chunk)
    })
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'application/json', connection: 'close' })
      res.end(
        JSON.stringify({
          id: 'chatcmpl-audit-safe',
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                content: JSON.stringify({
                  summary: 'Found a polluted note.',
                  deletes: [{ slug: 'polluted-note', reason: 'polluted' }],
                  mergeGroups: []
                })
              },
              finish_reason: 'stop'
            }
          ],
          usage: { prompt_tokens: 60, completion_tokens: 10, total_tokens: 70 }
        })
      )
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
        timeoutMs: 120_000
      },
      auditAutoDelete: false
    },
    env.root
  )
  const stored = ensureProject(
    { path: env.projectPath, name: 'Demo Repo', enabled: true },
    env.root
  )
  saveNote(
    stored.id,
    {
      slug: 'polluted-note',
      title: 'Polluted note',
      category: 'reference',
      description: 'Polluted description',
      why: 'Polluted why',
      how: 'Polluted how'
    },
    { root: env.root, now: new Date('2026-12-01T00:00:00.000Z'), commit: false }
  )
  saveNote(
    stored.id,
    {
      slug: 'healthy-note',
      title: 'Healthy note',
      category: 'reference',
      description: 'Healthy description',
      why: 'Healthy why',
      how: 'Healthy how'
    },
    { root: env.root, now: new Date('2026-12-01T00:00:00.000Z'), commit: false }
  )
  const host = mockHost({ results: projectResults(env) })
  const worker = await mountWorker(main, { host })
  try {
    const preview = await worker.request('pm.consolidate', {
      projectId: stored.id,
      path: env.projectPath,
      name: 'Demo Repo',
      trigger: 'scheduled'
    })
    assert.equal(preview.status, 'preview')
    assert.equal(preview.dryRun, true)
    assert.equal(preview.auditExisting, true)
    assert.equal(preview.actions[0].action, 'delete')
    assert.equal(preview.actions[0].status, 'apply')
    assert.ok(preview.previewId)
    const job = await worker.request('pm.getConsolidateJob', { projectId: stored.id })
    assert.equal(job?.result?.previewId, preview.previewId)
    assert.equal(job?.request?.trigger, 'scheduled')
    assert.equal(loadConsolidateJob(stored.id, env.root)?.previewId, preview.previewId)

    const applied = await worker.request('pm.applyPlan', {
      projectId: stored.id,
      path: env.projectPath,
      name: 'Demo Repo',
      plan: [preview.actions[0]],
      context: {
        ranAt: preview.ranAt,
        model: preview.model,
        mode: preview.mode,
        tokens: preview.tokens,
        summary: preview.summary,
        collected: preview.collected,
        collectedIds: preview.collectedIds,
        auditExisting: preview.auditExisting
      }
    })
    assert.equal(applied.result.status, 'completed')
    assert.equal(applied.result.counts.deleted, 1)
    assert.equal(applied.detail.notes.length, 1)
    assert.equal(applied.detail.notes[0].slug, 'healthy-note')
    assert.equal(applied.detail.rejected.length, 1)
    assert.equal(await worker.request('pm.getConsolidateJob', { projectId: stored.id }), null)
    const runs = loadGlobalRuns(env.root)
    assert.equal(runs[0].trigger, 'scheduled')
    assert.equal(runs[0].status, 'preview')
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
    await closeServer(server)
    env.cleanup()
  }
})

test('scheduled audit auto-applies by default and exposes recoverable trash in overview and detail', async () => {
  const env = makeTempEnv()
  let requestCount = 0
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => {
      body += String(chunk)
    })
    req.on('end', () => {
      requestCount++
      res.writeHead(200, { 'content-type': 'application/json', connection: 'close' })
      res.end(
        JSON.stringify({
          id: 'chatcmpl-audit-auto',
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                content: JSON.stringify({
                  summary: 'Auto-applied polluted cleanup.',
                  deletes: [{ slug: 'polluted-note', reason: 'acceptance pollution' }],
                  mergeGroups: []
                })
              },
              finish_reason: 'stop'
            }
          ],
          usage: { prompt_tokens: 60, completion_tokens: 10, total_tokens: 70 }
        })
      )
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
        timeoutMs: 120_000
      }
    },
    env.root
  )
  const stored = ensureProject(
    { path: env.projectPath, name: 'Demo Repo', enabled: true },
    env.root
  )
  const oldNow = new Date('2026-12-01T00:00:00.000Z')
  saveNote(
    stored.id,
    {
      slug: 'polluted-note',
      title: 'Polluted note',
      category: 'reference',
      description: 'Polluted description',
      why: 'Polluted why',
      how: 'Polluted how'
    },
    { root: env.root, now: oldNow, commit: false }
  )
  saveNote(
    stored.id,
    {
      slug: 'healthy-note',
      title: 'Healthy note',
      category: 'reference',
      description: 'Healthy description',
      why: 'Healthy why',
      how: 'Healthy how'
    },
    { root: env.root, now: oldNow, commit: false }
  )
  const expiredNote = saveNote(
    stored.id,
    {
      slug: 'expired-trash-note',
      title: 'Expired Trash Note',
      category: 'reference',
      description: 'Deleted long ago',
      why: 'Old why',
      how: 'Old how'
    },
    { root: env.root, now: new Date('2025-12-01T00:00:00.000Z'), commit: false }
  )
  const expiredDeleted = deleteNote(stored.id, expiredNote.note.slug, {
    root: env.root,
    now: new Date('2026-01-01T00:00:00.000Z'),
    commit: false
  })
  const trashDir = path.join(env.root, stored.id, 'trash')
  assert.ok(fs.existsSync(path.join(trashDir, `${expiredDeleted.trash.trashId}.json`)))

  const host = mockHost({ results: projectResults(env) })
  const worker = await mountWorker(main, { host })
  try {
    const loaded = await worker.request('pm.overview', { projectId: stored.id })
    // Loading project data purges trash entries older than 7 days.
    assert.equal(fs.existsSync(path.join(trashDir, `${expiredDeleted.trash.trashId}.json`)), false)
    assert.equal(loaded.detail?.trash.length, 0)

    const result = await worker.request('pm.consolidate', {
      projectId: stored.id,
      path: env.projectPath,
      name: 'Demo Repo',
      trigger: 'scheduled'
    })
    assert.equal(requestCount, 1)
    assert.equal(result.status, 'completed')
    assert.equal(result.dryRun, false)
    assert.equal(result.auditExisting, true)
    assert.deepEqual(result.counts, { added: 0, updated: 0, deleted: 1, expired: 0, skipped: 0 })
    assert.equal(typeof result.commit, 'string')
    assert.equal(await worker.request('pm.getConsolidateJob', { projectId: stored.id }), null)
    const detail = await worker.request('pm.getProject', {
      projectId: stored.id,
      path: env.projectPath,
      name: 'Demo Repo'
    })
    assert.equal(detail.notes.some((note) => note.slug === 'polluted-note'), false)
    assert.equal(detail.notes.some((note) => note.slug === 'healthy-note'), true)
    assert.equal(detail.trash.length, 1)
    assert.equal(detail.trash[0].slug, 'polluted-note')
    assert.equal(detail.trash[0].reason, 'acceptance pollution')
    assert.equal(detail.trash[0].trigger, 'audit')
    assert.equal(detail.trash[0].remainingDays, 7)
    assert.ok(detail.trash[0].content.includes('Polluted note'))
    assert.equal(detail.rejected.length, 1)
    const overview = await worker.request('pm.overview', { projectId: stored.id })
    assert.equal(overview.projects.find((project) => project.id === stored.id)?.trash.length, 1)
    assert.equal(overview.detail?.trash.length, 1)
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
    await closeServer(server)
    env.cleanup()
  }
})

test('pm.restoreTrash and pm.purgeTrash manage the recycle bin and broadcast pm.changed', async () => {
  const env = makeTempEnv()
  const stored = ensureProject(
    { path: env.projectPath, name: 'Demo Repo', enabled: true },
    env.root
  )
  saveNote(
    stored.id,
    {
      slug: 'manual-delete-note',
      title: 'Manual Delete Note',
      category: 'convention',
      description: 'Deleted by the user',
      why: 'Needs restore',
      how: 'Restore from trash'
    },
    { root: env.root, now: new Date('2026-12-01T00:00:00.000Z'), commit: false }
  )
  const deleted = deleteNote(stored.id, 'manual-delete-note', {
    root: env.root,
    reject: true,
    reason: 'rejected',
    trigger: 'manual'
  })
  const host = mockHost({ results: projectResults(env) })
  const worker = await mountWorker(main, { host })
  try {
    const before = await worker.request('pm.overview', { projectId: stored.id })
    assert.equal(before.projects.find((project) => project.id === stored.id)?.trash.length, 1)
    assert.equal(before.detail?.trash[0].trashId, deleted.trash.trashId)

    const restored = await worker.request('pm.restoreTrash', {
      projectId: stored.id,
      trashId: deleted.trash.trashId
    })
    assert.equal(restored.note.slug, 'manual-delete-note')
    assert.equal(restored.note.title, 'Manual Delete Note')
    assert.equal(restored.removedRejected, 1)
    assert.equal(restored.detail.trash.length, 0)
    assert.equal(restored.detail.notes.some((note) => note.slug === 'manual-delete-note'), true)
    assert.equal(restored.detail.rejected.length, 0)
    const restorePost = worker.posts.find(
      (post) =>
        post.event === 'pm.changed' &&
        (post.payload as { projectId?: string } | undefined)?.projectId === stored.id
    )
    assert.ok(restorePost)

    await assert.rejects(
      () =>
        worker.request('pm.restoreTrash', {
          projectId: stored.id,
          trashId: 'missing-trash-id'
        }),
      (error: any) => error?.code === 'invalid_params' && /not found/i.test(String(error?.message))
    )

    const deletedAgain = await worker.request('pm.deleteNote', {
      projectId: stored.id,
      path: env.projectPath,
      name: 'Demo Repo',
      slug: 'manual-delete-note',
      reject: false
    })
    assert.equal(deletedAgain.detail.trash.length, 1)
    const trashId2 = deletedAgain.detail.trash[0].trashId
    const purgePostCount = worker.posts.filter((post) => post.event === 'pm.changed').length
    const purged = await worker.request('pm.purgeTrash', {
      projectId: stored.id,
      trashId: trashId2
    })
    assert.equal(purged.removed, true)
    assert.equal(purged.detail.trash.length, 0)
    assert.equal(
      worker.posts.filter((post) => post.event === 'pm.changed').length,
      purgePostCount + 1
    )
    const purgedAgain = await worker.request('pm.purgeTrash', {
      projectId: stored.id,
      trashId: trashId2
    })
    assert.equal(purgedAgain.removed, false)
    await assert.rejects(
      () =>
        worker.request('pm.purgeTrash', {
          projectId: stored.id,
          trashId: '../escape'
        }),
      (error: any) => error?.code === 'invalid_params'
    )
    assert.deepEqual(worker.refusals, [])
    assert.deepEqual(host.refusals, [])
  } finally {
    await worker.deactivate()
    env.cleanup()
  }
})

test('existing projects write back newly discovered worktreePaths to project.json', async () => {
  const env = makeTempEnv()
  const normalizedProject = normalizeRepoPath(env.projectPath)
  const normalizedWorktree = normalizeRepoPath(env.worktreePath)
  const expectedId = projectIdFor(normalizedProject)
  const stored = ensureProject(
    { path: env.projectPath, name: 'Demo Repo', enabled: true },
    env.root
  )
  assert.equal(stored.worktreePaths.includes(normalizedWorktree), false)
  const host = mockHost({ results: projectResults(env) })
  const worker = await mountWorker(main, { host })
  try {
    const detail = await worker.request('pm.getProject', {
      projectId: expectedId,
      path: env.projectPath,
      name: 'Demo Repo'
    })
    assert.ok(detail.project.worktreePaths.includes(normalizedWorktree))
    assert.ok(getProjectMeta(expectedId, env.root)?.worktreePaths.includes(normalizedWorktree))

    const metaPath = path.join(env.root, expectedId, 'project.json')
    const rawMeta = JSON.parse(fs.readFileSync(metaPath, 'utf8'))
    rawMeta.worktreePaths = []
    fs.writeFileSync(metaPath, JSON.stringify(rawMeta, null, 2))
    await worker.request('pm.overview')
    assert.ok(getProjectMeta(expectedId, env.root)?.worktreePaths.includes(normalizedWorktree))
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
    env.cleanup()
  }
})

test('legacy 60s config migrates once while explicit 60s saves are preserved', async () => {
  const env = makeTempEnv()
  fs.mkdirSync(env.root, { recursive: true })
  fs.writeFileSync(
    path.join(env.root, 'config.json'),
    JSON.stringify({
      version: 1,
      execution: {
        mode: 'openai-http',
        baseUrl: 'http://127.0.0.1:3425/v1',
        model: 'demo-model',
        agent: 'kimi',
        timeoutMs: 60_000
      },
      schedule: { enabled: false },
      collector: {},
      updatedAt: '2026-01-01T00:00:00.000Z'
    })
  )
  const migrated = loadConfig(env.root)
  assert.equal(migrated.execution.timeoutMs, 120_000)
  const disk = JSON.parse(fs.readFileSync(path.join(env.root, 'config.json'), 'utf8'))
  assert.equal(disk.execution.timeoutMs, 120_000)

  const host = mockHost({ results: projectResults(env) })
  const worker = await mountWorker(main, { host })
  try {
    const saved = await worker.request('pm.saveGlobalSettings', {
      execution: { timeoutMs: 60_000 }
    })
    assert.equal(saved.config.execution.timeoutMs, 60_000)
    assert.equal(saved.config.execution.timeoutExplicit, true)
    assert.equal(loadConfig(env.root).execution.timeoutMs, 60_000)
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
    env.cleanup()
  }
})


test('realtime probe keeps pm.overview responsive while the isolated collector scans a large session DB', async () => {
  const env = makeTempEnv()
  const base = path.dirname(env.root)
  const slowDbPath = path.join(base, 'slow-session-domain.db')
  createSlowSessionDb(slowDbPath, env.projectPath)
  process.env.ORCA_PROJECT_MEMORY_SESSION_DB = slowDbPath
  saveConfig(
    {
      execution: {
        mode: 'openai-http',
        baseUrl: 'http://127.0.0.1:1/v1',
        model: 'demo-model',
        agent: 'kimi',
        timeoutMs: 30_000
      },
      schedule: {
        enabled: false,
        frequency: 'daily',
        timeOfDay: '03:00',
        weekday: 1,
        missedRunPolicy: 'catch-up',
        realtime: { enabled: true, minItems: 3, idleMinutes: 20, cooldownMinutes: 30 }
      }
    },
    env.root
  )
  const stored = ensureProject(
    { path: env.projectPath, name: 'Slow Probe Repo', enabled: true },
    env.root
  )
  const host = mockHost({ results: projectResults(env) })
  const mountAt = Date.now()
  const worker = await mountWorker(main, { host })
  try {
    await new Promise((resolve) => setTimeout(resolve, 80))
    const timerDelay = Date.now() - mountAt
    assert.ok(timerDelay < 400, `event loop was blocked for ${timerDelay}ms`)
    const overviewStart = Date.now()
    const overview = await worker.request('pm.overview')
    const overviewMs = Date.now() - overviewStart
    assert.ok(overviewMs < 100, `pm.overview took ${overviewMs}ms during collection`)
    assert.ok(overview.projects.some((project) => project.id === stored.id))

    const deadline = Date.now() + 5000
    let watermark = loadWatermark(stored.id, env.root)
    while (!watermark.sessionWatermarks?.['slow-session'] && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25))
      watermark = loadWatermark(stored.id, env.root)
    }
    const collectionFinishedAt = Date.now() - mountAt
    assert.equal(watermark.sessionWatermarks?.['slow-session'], 3_000_000)
    assert.ok(
      collectionFinishedAt >= 300,
      `collection finished too fast (${collectionFinishedAt}ms) to overlap`
    )
    assert.ok(collectionFinishedAt < 5000)
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
    env.cleanup()
  }
})

function writeWorkerTopic(root: string, projectId: string, slug: string, content: string): void {
  const topicsDir = path.join(getProjectDir(projectId, root), 'topics')
  fs.mkdirSync(topicsDir, { recursive: true })
  fs.writeFileSync(path.join(topicsDir, `${slug}.md`), content)
}

function workerTopic(
  slug: string,
  opts: {
    title?: string
    category?: string
    description?: string
    updated?: string
    expiresAt?: string
    why?: string
    how?: string
    history?: { updated: string; why: string; how: string }[]
  } = {}
): string {
  const fm = [
    '---',
    `id: "note_${slug.slice(0, 12).padEnd(12, '0')}"`,
    `title: ${JSON.stringify(opts.title ?? slug)}`,
    `category: ${JSON.stringify(opts.category ?? 'reference')}`,
    `description: ${JSON.stringify(opts.description ?? `Description ${slug}`)}`,
    `updated: ${JSON.stringify(opts.updated ?? '2026-01-01T00:00:00.000Z')}`
  ]
  if (opts.expiresAt) fm.push(`expiresAt: ${JSON.stringify(opts.expiresAt)}`)
  fm.push('source: "manual"', '---', '')
  let out = `${fm.join('\n')}\n\n# ${opts.title ?? slug}\n\n[Current Memory]\nWhy:\n${opts.why ?? `Why ${slug}`}\n\nHow to apply:\n${opts.how ?? `How ${slug}`}\n`
  if (opts.history && opts.history.length > 0) {
    out += '\n[Memory History]\n'
    out += opts.history.map((h) => `### ${h.updated}\nWhy:\n${h.why}\n\nHow to apply:\n${h.how}`).join('\n\n')
    out += '\n'
  }
  return out
}

function snapshotTree(dir: string): Record<string, { size: number; mtimeMs: number; content: string }> {
  const out: Record<string, { size: number; mtimeMs: number; content: string }> = {}
  const walk = (current: string): void => {
    let entries: fs.Dirent[] = []
    try {
      entries = fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))
    } catch {
      return
    }
    for (const entry of entries) {
      const absolute = path.join(current, entry.name)
      if (entry.isDirectory()) {
        walk(absolute)
        continue
      }
      const stat = fs.statSync(absolute)
      out[path.relative(dir, absolute)] = {
        size: stat.size,
        mtimeMs: stat.mtimeMs,
        content: fs.readFileSync(absolute, 'utf8')
      }
    }
  }
  walk(dir)
  return out
}

test('pm.search and pm.getNote are read-only, lenient and validate parameters', async () => {
  const env = makeTempEnv()
  const normalizedProject = normalizeRepoPath(env.projectPath)
  const id = projectIdFor(normalizedProject)
  ensureProject({ path: normalizedProject, name: 'Demo Repo' }, env.root)
  writeWorkerTopic(
    env.root,
    id,
    'active-current',
    workerTopic('active-current', {
      title: 'Active current rule',
      description: 'Visible quasar active rule',
      why: 'Quasar current why',
      how: 'Quasar current how'
    })
  )
  writeWorkerTopic(
    env.root,
    id,
    'history-only',
    workerTopic('history-only', {
      title: 'History note',
      category: 'convention',
      description: 'rollover notes',
      why: 'Modern guard',
      how: 'New steps',
      history: [{ updated: '2025-12-01T00:00:00.000Z', why: 'Legacy quasar guard', how: 'Old steps' }]
    })
  )
  writeWorkerTopic(
    env.root,
    id,
    'both-note',
    workerTopic('both-note', {
      title: 'Quasar both',
      description: 'Current and history quasar',
      why: 'Quasar current rule',
      how: 'Use quasar',
      history: [{ updated: '2025-12-02T00:00:00.000Z', why: 'Quasar legacy rule', how: 'Old quasar' }]
    })
  )
  writeWorkerTopic(
    env.root,
    id,
    'expired-note',
    workerTopic('expired-note', {
      title: 'Expired quasar temp',
      category: 'temp',
      description: 'quasar expired hidden',
      expiresAt: '2020-01-01T00:00:00.000Z',
      why: 'quasar expired why',
      how: 'quasar expired how'
    })
  )
  writeWorkerTopic(
    env.root,
    id,
    'lenient-only',
    '---\ntitle: "Lenient Only"\ndescription: "quasar lenient broken"\nupdated: "2026-01-03T00:00:00.000Z"\n---\n\n# Lenient Only\n\nPlain prose with quasar but no markers or category.\n'
  )
  // Strict store browsing drops the malformed note, but search/getNote keep it.
  assert.equal(
    listNotes(id, env.root).some((note) => note.slug === 'lenient-only'),
    false
  )

  const host = mockHost({ results: projectResults(env) })
  const worker = await mountWorker(main, { host })
  try {
    const projectDir = getProjectDir(id, env.root)
    const rootDir = resolveRoot(env.root)
    const before = snapshotTree(projectDir)
    const metaBefore = fs.readFileSync(path.join(projectDir, 'project.json'), 'utf8')

    const def = await worker.request('pm.search', { projectId: id, query: 'quasar' })
    assert.deepEqual(def.items.map((item) => item.slug).sort(), [
      'active-current',
      'both-note',
      'lenient-only'
    ])
    assert.equal(def.total, 3)
    assert.equal(def.expiredHidden, 1)
    for (const item of def.items) {
      assert.deepEqual(Object.keys(item).sort(), [
        'category',
        'expiresAt',
        'score',
        'slug',
        'snippet',
        'title',
        'updated'
      ])
    }

    const withHistory = await worker.request('pm.search', {
      projectId: id,
      query: 'quasar',
      includeHistory: true
    })
    const bySlug = new Map(withHistory.items.map((item) => [item.slug, item]))
    assert.equal(bySlug.get('history-only')?.matchedIn, 'history')
    assert.match(bySlug.get('history-only')?.snippet ?? '', /Legacy quasar guard/)
    assert.equal(bySlug.get('both-note')?.matchedIn, 'both')
    assert.equal(bySlug.get('active-current')?.matchedIn, 'current')
    assert.equal(bySlug.get('lenient-only')?.matchedIn, 'current')
    assert.equal(withHistory.expiredHidden, 1)

    const withExpired = await worker.request('pm.search', {
      projectId: id,
      query: 'quasar',
      includeExpired: true
    })
    assert.ok(withExpired.items.some((item) => item.slug === 'expired-note'))
    assert.equal(withExpired.expiredHidden, 0)

    const limited = await worker.request('pm.search', { projectId: id, query: 'quasar', limit: 1 })
    assert.equal(limited.items.length, 1)
    assert.equal(limited.total, 3)
    assert.equal(limited.expiredHidden, 1)

    const tempDefault = await worker.request('pm.search', {
      projectId: id,
      query: 'quasar',
      category: 'temp'
    })
    assert.deepEqual(tempDefault.items, [])
    assert.equal(tempDefault.expiredHidden, 1)
    const tempIncluded = await worker.request('pm.search', {
      projectId: id,
      query: 'quasar',
      category: 'temp',
      includeExpired: true
    })
    assert.deepEqual(tempIncluded.items.map((item) => item.slug), ['expired-note'])

    const referenceOnly = await worker.request('pm.search', {
      projectId: id,
      query: 'quasar',
      category: 'reference'
    })
    assert.deepEqual(referenceOnly.items.map((item) => item.slug).sort(), [
      'active-current',
      'both-note',
      'lenient-only'
    ])
    assert.equal(referenceOnly.expiredHidden, 0)

    const orQuery = await worker.request('pm.search', { projectId: id, query: 'visible rollover' })
    assert.deepEqual(orQuery.items.map((item) => item.slug).sort(), ['active-current', 'history-only'])

    const unknown = await worker.request('pm.search', { projectId: 'unknown-12345678', query: 'quasar' })
    assert.deepEqual(unknown, { items: [], total: 0, expiredHidden: 0 })
    assert.equal(fs.existsSync(path.join(rootDir, 'unknown-12345678')), false)

    for (const bad of [
      { projectId: id, query: '   ' },
      { projectId: '', query: 'quasar' },
      { projectId: id, query: 'quasar', limit: 0 },
      { projectId: id, query: 'quasar', limit: 501 },
      { projectId: id, query: 'quasar', limit: 1.5 },
      { projectId: id, query: 'quasar', limit: '10' },
      { projectId: id, query: 'quasar', category: 'bogus' },
      { projectId: id, query: 'quasar', includeHistory: 'yes' },
      { projectId: id, query: 'quasar', includeExpired: 1 },
      { projectId: '../evil', query: 'quasar' }
    ]) {
      await assert.rejects(
        () => worker.request('pm.search', bad as any),
        (error: any) => error?.code === 'invalid_params',
        JSON.stringify(bad)
      )
    }

    const got = await worker.request('pm.getNote', { projectId: id, slug: 'lenient-only' })
    assert.equal(got.slug, 'lenient-only')
    assert.equal(got.title, 'Lenient Only')
    assert.equal(got.category, 'reference')
    assert.equal(got.description, 'quasar lenient broken')
    assert.equal(got.updated, '2026-01-03T00:00:00.000Z')
    assert.equal(got.expiresAt, null)
    assert.equal(got.why, '')
    assert.equal(got.how, '')
    assert.equal(got.expired, false)
    assert.equal(
      got.content,
      fs.readFileSync(path.join(projectDir, 'topics', 'lenient-only.md'), 'utf8')
    )

    const expiredNote = await worker.request('pm.getNote', { projectId: id, slug: 'expired-note' })
    assert.equal(expiredNote.expired, true)
    assert.equal(expiredNote.expiresAt, '2020-01-01T00:00:00.000Z')

    for (const badSlug of ['../escape', 'UPPER', '', 'a/b']) {
      await assert.rejects(
        () => worker.request('pm.getNote', { projectId: id, slug: badSlug }),
        (error: any) => error?.code === 'invalid_params',
        badSlug
      )
    }
    await assert.rejects(
      () => worker.request('pm.getNote', { projectId: id, slug: 'missing-note' }),
      (error: any) => error?.code === 'action_failed'
    )
    await assert.rejects(
      () => worker.request('pm.getNote', { projectId: 'unknown-12345678', slug: 'anything' }),
      (error: any) => error?.code === 'action_failed'
    )

    // Both RPCs are strictly read-only: no file bytes, mtimes or project.json change.
    const after = snapshotTree(projectDir)
    assert.deepEqual(after, before)
    assert.equal(fs.readFileSync(path.join(projectDir, 'project.json'), 'utf8'), metaBefore)
    const metaAfter = JSON.parse(metaBefore) as { worktreePaths: string[] }
    assert.equal(metaAfter.worktreePaths.includes(normalizeRepoPath(env.worktreePath)), false)

    // detail.index is rendered live from topics instead of the persisted MEMORY.md.
    fs.writeFileSync(path.join(projectDir, 'MEMORY.md'), 'GARBAGE STORED INDEX')
    writeWorkerTopic(
      env.root,
      id,
      'external-edit',
      workerTopic('external-edit', { title: 'External Edit', description: 'Added outside store' })
    )
    const detail = await worker.request('pm.getProject', {
      projectId: id,
      path: env.projectPath,
      name: 'Demo Repo'
    })
    assert.ok(detail.index.includes('External Edit'))
    assert.ok(detail.index.includes('Lenient Only'))
    assert.equal(detail.index.includes('Expired quasar temp'), false)
    assert.equal(detail.index.includes('GARBAGE STORED INDEX'), false)
  } finally {
    await worker.deactivate()
    env.cleanup()
  }
})

test('installCliHelper deploys core then entry, upgrades, reports installed and fails safely', async () => {
  const env = makeTempEnv()
  const rootDir = resolveRoot(env.root)
  const binDir = path.join(rootDir, 'bin')
  fs.mkdirSync(binDir, { recursive: true })
  // Simulate an older single-file install: only a stale pmem.mjs exists.
  fs.writeFileSync(path.join(binDir, 'pmem.mjs'), '// legacy single-file entry\n')

  const host = mockHost({ results: projectResults(env) })
  const worker = await mountWorker(main, { host })
  try {
    const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
    const expectedCore = fs.readFileSync(path.join(repoRoot, 'scripts', 'pmem-core.mjs'))
    const expectedEntry = fs.readFileSync(path.join(repoRoot, 'scripts', 'pmem.mjs'))
    const corePath = path.join(binDir, 'pmem-core.mjs')
    const entryPath = path.join(binDir, 'pmem.mjs')

    // activate() upgraded the legacy install with both files.
    assert.equal(fs.readFileSync(corePath).equals(expectedCore), true)
    assert.equal(fs.readFileSync(entryPath).equals(expectedEntry), true)
    assert.notEqual(fs.statSync(entryPath).mode & 0o111, 0)

    const help = spawnSync(process.execPath, [entryPath, '--help'], {
      encoding: 'utf8',
      env: { ...process.env, ORCA_PROJECT_MEMORY_HOME: env.root },
      timeout: 30000,
      windowsHide: true
    })
    assert.equal(help.status, 0, help.stderr)
    assert.match(help.stdout, /Usage: pmem/)

    const upToDate = await worker.request('pm.installCli')
    assert.deepEqual(upToDate, { path: entryPath, installed: false })

    // Tamper only pmem-core.mjs: it is resynced and installed reports true.
    fs.writeFileSync(corePath, '// stale core\n')
    const coreOnly = await worker.request('pm.installCli')
    assert.deepEqual(coreOnly, { path: entryPath, installed: true })
    assert.equal(fs.readFileSync(corePath).equals(expectedCore), true)
    assert.equal(fs.readFileSync(entryPath).equals(expectedEntry), true)

    // Tamper only pmem.mjs.
    fs.writeFileSync(entryPath, '// stale entry\n')
    const entryOnly = await worker.request('pm.installCli')
    assert.deepEqual(entryOnly, { path: entryPath, installed: true })
    assert.equal(fs.readFileSync(entryPath).equals(expectedEntry), true)

    // Missing core is added back.
    fs.rmSync(corePath)
    const missingCore = await worker.request('pm.installCli')
    assert.equal(missingCore.installed, true)
    assert.equal(fs.readFileSync(corePath).equals(expectedCore), true)

    // Simulate a core write/rename failure (a directory blocks the rename); pmem.mjs must stay
    // untouched and no temp file may be left behind.
    fs.rmSync(corePath)
    fs.mkdirSync(corePath)
    fs.writeFileSync(path.join(corePath, 'blocker'), 'x')
    fs.writeFileSync(entryPath, '// OLD_ENTRY_MUST_SURVIVE\n')
    await assert.rejects(
      () => worker.request('pm.installCli'),
      (error: any) => error?.code === 'action_failed'
    )
    assert.equal(fs.readFileSync(entryPath, 'utf8'), '// OLD_ENTRY_MUST_SURVIVE\n')
    assert.equal(
      fs.readdirSync(binDir).some((name) => name.includes('.tmp')),
      false
    )

    // A fresh directory installs both files.
    fs.rmSync(binDir, { recursive: true, force: true })
    const fresh = await worker.request('pm.installCli')
    assert.deepEqual(fresh, { path: entryPath, installed: true })
    assert.equal(fs.readFileSync(corePath).equals(expectedCore), true)
    assert.equal(fs.readFileSync(entryPath).equals(expectedEntry), true)
  } finally {
    await worker.deactivate()
    env.cleanup()
  }
})

test('pm.deleteNotesBatch deletes existing notes in one batch, reports missing slugs and broadcasts once', async () => {
  const env = makeTempEnv()
  const stored = ensureProject(
    { path: env.projectPath, name: 'Demo Repo', enabled: true },
    env.root
  )
  const seedTime = new Date('2026-12-30T00:00:00.000Z')
  for (const [slug, title] of [
    ['batch-a', 'Batch A'],
    ['batch-b', 'Batch B'],
    ['batch-c', 'Batch C']
  ]) {
    saveNote(
      stored.id,
      {
        slug,
        title,
        category: 'reference',
        description: `${title} description`,
        why: `${title} why`,
        how: `${title} how`
      },
      { root: env.root, now: seedTime, commit: true }
    )
  }
  const host = mockHost({ results: projectResults(env) })
  const worker = await mountWorker(main, { host })
  try {
    const changedCount = () =>
      worker.posts.filter(
        (post) =>
          post.event === 'pm.changed' &&
          (post.payload as { projectId?: string } | undefined)?.projectId === stored.id
      ).length
    const beforePosts = changedCount()
    const beforeHistory = getHistory(stored.id, 50, env.root).length

    const result = await worker.request('pm.deleteNotesBatch', {
      projectId: stored.id,
      slugs: ['batch-a', 'batch-b', 'batch-a', 'missing-one']
    })
    assert.equal(result.requested, 3)
    assert.equal(result.deletedCount, 2)
    assert.deepEqual(result.missingSlugs, ['missing-one'])
    assert.match(result.commit ?? '', /^[0-9a-f]{40}$/)
    assert.deepEqual(result.detail.notes.map((note) => note.slug), ['batch-c'])
    assert.equal(result.detail.trash.length, 2)
    assert.deepEqual(
      listNotes(stored.id, env.root).map((note) => note.slug),
      ['batch-c']
    )
    assert.deepEqual(
      listTrash(stored.id, env.root).map((entry) => entry.slug).sort(),
      ['batch-a', 'batch-b']
    )
    assert.equal(getHistory(stored.id, 50, env.root).length, beforeHistory + 1)
    assert.equal(getHistory(stored.id, 50, env.root)[0].subject, 'mem: delete 2 notes')
    assert.equal(changedCount(), beforePosts + 1)

    const afterFirstHistory = getHistory(stored.id, 50, env.root).length
    const afterFirstPosts = changedCount()
    const allMissing = await worker.request('pm.deleteNotesBatch', {
      projectId: stored.id,
      slugs: ['missing-x', 'missing-y']
    })
    assert.equal(allMissing.requested, 2)
    assert.equal(allMissing.deletedCount, 0)
    assert.deepEqual(allMissing.missingSlugs, ['missing-x', 'missing-y'])
    assert.equal(allMissing.commit, null)
    assert.equal(getHistory(stored.id, 50, env.root).length, afterFirstHistory)
    assert.equal(changedCount(), afterFirstPosts)

    const rejected = await worker.request('pm.deleteNotesBatch', {
      projectId: stored.id,
      slugs: ['batch-c'],
      reject: true
    })
    assert.equal(rejected.deletedCount, 1)
    assert.equal(rejected.detail.notes.length, 0)
    assert.equal(rejected.detail.rejected.some((entry) => entry.title === 'Batch C'), true)
    assert.equal(
      rejected.detail.trash.some((entry) => entry.slug === 'batch-c' && entry.reason === 'rejected'),
      true
    )
    assert.equal(changedCount(), afterFirstPosts + 1)

    const invalidInputs: any[] = [
      { projectId: stored.id, slugs: [] },
      { projectId: stored.id, slugs: Array.from({ length: 501 }, (_, i) => `slug-${i}`) },
      { projectId: stored.id, slugs: ['../x'] },
      { projectId: stored.id, slugs: ['UPPER'] },
      { projectId: stored.id, slugs: [123] },
      { projectId: stored.id, slugs: ['batch-c'], reject: 'yes' },
      { projectId: '', slugs: ['batch-c'] },
      { projectId: 'unknown-12345678', slugs: ['batch-c'] }
    ]
    for (const bad of invalidInputs) {
      await assert.rejects(
        () => worker.request('pm.deleteNotesBatch', bad),
        (error: any) => error?.code === 'invalid_params',
        JSON.stringify(bad).slice(0, 120)
      )
    }
    assert.deepEqual(worker.refusals, [])
    assert.deepEqual(host.refusals, [])
  } finally {
    await worker.deactivate()
    env.cleanup()
  }
})

test('pm.restoreTrashBatch restores valid items, clears rejected, renames conflicts and supports all', async () => {
  const env = makeTempEnv()
  const stored = ensureProject(
    { path: env.projectPath, name: 'Demo Repo', enabled: true },
    env.root
  )
  const seedTime = new Date('2026-12-30T00:00:00.000Z')
  const noteSeed = (slug: string, title: string) => ({
    slug,
    title,
    category: 'reference' as const,
    description: `${title} description`,
    why: `${title} why`,
    how: `${title} how`
  })
  for (const [slug, title] of [
    ['restore-a', 'Restore A'],
    ['restore-b', 'Restore B'],
    ['conflict-note', 'Conflict Old'],
    ['expired-trash-note', 'Expired Trash']
  ]) {
    saveNote(stored.id, noteSeed(slug, title), { root: env.root, now: seedTime, commit: true })
  }
  const host = mockHost({ results: projectResults(env) })
  const worker = await mountWorker(main, { host })
  try {
    const changedCount = () =>
      worker.posts.filter(
        (post) =>
          post.event === 'pm.changed' &&
          (post.payload as { projectId?: string } | undefined)?.projectId === stored.id
      ).length

    await worker.request('pm.deleteNotesBatch', {
      projectId: stored.id,
      slugs: ['restore-a'],
      reject: true
    })
    await worker.request('pm.deleteNotesBatch', { projectId: stored.id, slugs: ['restore-b'] })
    await worker.request('pm.deleteNotesBatch', { projectId: stored.id, slugs: ['conflict-note'] })
    saveNote(stored.id, noteSeed('conflict-note', 'Conflict Replacement'), {
      root: env.root,
      now: seedTime,
      commit: true
    })
    const expiredDeleted = deleteNote(stored.id, 'expired-trash-note', {
      root: env.root,
      now: new Date('2020-01-01T00:00:00.000Z'),
      commit: false
    })
    const bySlug = new Map(
      listTrash(stored.id, env.root).map((entry) => [entry.slug, entry.trashId])
    )
    const historyBefore = getHistory(stored.id, 50, env.root).length
    const postsBefore = changedCount()

    const restored = await worker.request('pm.restoreTrashBatch', {
      projectId: stored.id,
      trashIds: [
        bySlug.get('restore-a')!,
        bySlug.get('restore-b')!,
        bySlug.get('conflict-note')!,
        bySlug.get('restore-a')!,
        'missing-trash-id',
        expiredDeleted.trash.trashId
      ]
    })
    assert.equal(restored.requested, 5)
    assert.equal(restored.restoredCount, 3)
    assert.equal(restored.failedCount, 2)
    assert.deepEqual(restored.restoredSlugs.slice().sort(), [
      'conflict-note-2',
      'restore-a',
      'restore-b'
    ])
    assert.match(restored.commit ?? '', /^[0-9a-f]{40}$/)
    assert.equal(getHistory(stored.id, 50, env.root).length, historyBefore + 1)
    assert.equal(getHistory(stored.id, 50, env.root)[0].subject, 'restore: 3 memories')
    const restoredSlugs = restored.detail.notes.map((note) => note.slug)
    assert.ok(restoredSlugs.includes('restore-a'))
    assert.ok(restoredSlugs.includes('restore-b'))
    assert.ok(restoredSlugs.includes('conflict-note'))
    assert.ok(restoredSlugs.includes('conflict-note-2'))
    assert.equal(restored.detail.rejected.some((entry) => entry.title === 'Restore A'), false)
    assert.equal(changedCount(), postsBefore + 1)

    // all: true targets every recoverable active trash entry (expired leftovers are excluded).
    saveNote(stored.id, noteSeed('all-restore-a', 'All Restore A'), {
      root: env.root,
      now: seedTime,
      commit: true
    })
    saveNote(stored.id, noteSeed('all-restore-b', 'All Restore B'), {
      root: env.root,
      now: seedTime,
      commit: true
    })
    await worker.request('pm.deleteNotesBatch', {
      projectId: stored.id,
      slugs: ['all-restore-a', 'all-restore-b']
    })
    assert.equal(listTrash(stored.id, env.root).length, 2)
    const allPostsBefore = changedCount()
    const allRestored = await worker.request('pm.restoreTrashBatch', {
      projectId: stored.id,
      all: true
    })
    assert.equal(allRestored.requested, 2)
    assert.equal(allRestored.restoredCount, 2)
    assert.equal(allRestored.failedCount, 0)
    assert.deepEqual(allRestored.restoredSlugs.slice().sort(), ['all-restore-a', 'all-restore-b'])
    assert.equal(getHistory(stored.id, 50, env.root)[0].subject, 'restore: 2 memories')
    assert.equal(changedCount(), allPostsBefore + 1)

    const historyAfterAll = getHistory(stored.id, 50, env.root).length
    const postsAfterAll = changedCount()
    const noneRestored = await worker.request('pm.restoreTrashBatch', {
      projectId: stored.id,
      trashIds: ['missing-only']
    })
    assert.equal(noneRestored.requested, 1)
    assert.equal(noneRestored.restoredCount, 0)
    assert.equal(noneRestored.failedCount, 1)
    assert.deepEqual(noneRestored.restoredSlugs, [])
    assert.equal(noneRestored.commit, null)
    assert.equal(getHistory(stored.id, 50, env.root).length, historyAfterAll)
    assert.equal(changedCount(), postsAfterAll)

    // all: true wins over trashIds and tolerates an empty active trash list.
    const emptyAll = await worker.request('pm.restoreTrashBatch', {
      projectId: stored.id,
      all: true,
      trashIds: ['../ignored']
    })
    assert.equal(emptyAll.requested, 0)
    assert.equal(emptyAll.restoredCount, 0)
    assert.equal(emptyAll.failedCount, 0)
    assert.equal(emptyAll.commit, null)
    assert.equal(changedCount(), postsAfterAll)

    const invalidInputs: any[] = [
      { projectId: stored.id },
      { projectId: stored.id, trashIds: [] },
      { projectId: stored.id, all: 'yes' },
      { projectId: stored.id, trashIds: Array.from({ length: 501 }, (_, i) => `trash-${i}`) },
      { projectId: stored.id, trashIds: ['../x'] },
      { projectId: stored.id, trashIds: [123] },
      { projectId: '', trashIds: ['missing-only'] },
      { projectId: 'unknown-12345678', trashIds: ['missing-only'] }
    ]
    for (const bad of invalidInputs) {
      await assert.rejects(
        () => worker.request('pm.restoreTrashBatch', bad),
        (error: any) => error?.code === 'invalid_params',
        JSON.stringify(bad).slice(0, 120)
      )
    }
    assert.deepEqual(worker.refusals, [])
    assert.deepEqual(host.refusals, [])
  } finally {
    await worker.deactivate()
    env.cleanup()
  }
})

test('pm.purgeTrashBatch purges selected ids and clear-all, cleaning expired files without extra broadcasts', async () => {
  const env = makeTempEnv()
  const stored = ensureProject(
    { path: env.projectPath, name: 'Demo Repo', enabled: true },
    env.root
  )
  const seedTime = new Date('2026-12-30T00:00:00.000Z')
  const noteSeed = (slug: string, title: string) => ({
    slug,
    title,
    category: 'reference' as const,
    description: `${title} description`,
    why: `${title} why`,
    how: `${title} how`
  })
  for (const [slug, title] of [
    ['purge-a', 'Purge A'],
    ['purge-b', 'Purge B'],
    ['purge-c', 'Purge C'],
    ['live-note', 'Live Note'],
    ['purge-expired', 'Purge Expired']
  ]) {
    saveNote(stored.id, noteSeed(slug, title), { root: env.root, now: seedTime, commit: false })
  }
  const host = mockHost({ results: projectResults(env) })
  const worker = await mountWorker(main, { host })
  try {
    const changedCount = () =>
      worker.posts.filter(
        (post) =>
          post.event === 'pm.changed' &&
          (post.payload as { projectId?: string } | undefined)?.projectId === stored.id
      ).length
    await worker.request('pm.deleteNotesBatch', {
      projectId: stored.id,
      slugs: ['purge-a', 'purge-b', 'purge-c']
    })
    const trashDir = path.join(getProjectDir(stored.id, env.root), 'trash')
    const bySlug = new Map(
      listTrash(stored.id, env.root).map((entry) => [entry.slug, entry.trashId])
    )
    const idA = bySlug.get('purge-a')!
    const postsBefore = changedCount()

    const selected = await worker.request('pm.purgeTrashBatch', {
      projectId: stored.id,
      trashIds: [idA, 'missing-trash-id', idA]
    })
    assert.equal(selected.requested, 2)
    assert.equal(selected.removedCount, 1)
    assert.equal(selected.detail.trash.length, 2)
    assert.equal(changedCount(), postsBefore + 1)
    assert.deepEqual(
      listTrash(stored.id, env.root).map((entry) => entry.slug).sort(),
      ['purge-b', 'purge-c']
    )
    assert.equal(
      listNotes(stored.id, env.root).some((note) => note.slug === 'live-note'),
      true
    )

    const idempotentPosts = changedCount()
    const missingOnly = await worker.request('pm.purgeTrashBatch', {
      projectId: stored.id,
      trashIds: [idA, 'missing-only']
    })
    assert.equal(missingOnly.requested, 2)
    assert.equal(missingOnly.removedCount, 0)
    assert.equal(changedCount(), idempotentPosts)

    const invalidInputs: any[] = [
      { projectId: stored.id },
      { projectId: stored.id, trashIds: [] },
      { projectId: stored.id, all: 'yes' },
      { projectId: stored.id, trashIds: Array.from({ length: 501 }, (_, i) => `trash-${i}`) },
      { projectId: stored.id, trashIds: ['../x'] },
      { projectId: stored.id, trashIds: [123] },
      { projectId: '', trashIds: ['missing-only'] },
      { projectId: 'unknown-12345678', trashIds: ['missing-only'] }
    ]
    for (const bad of invalidInputs) {
      await assert.rejects(
        () => worker.request('pm.purgeTrashBatch', bad),
        (error: any) => error?.code === 'invalid_params',
        JSON.stringify(bad).slice(0, 120)
      )
    }

    // Build detail purges expired trash as housekeeping, so create the expired residue right before clear-all.
    const expiredDeleted = deleteNote(stored.id, 'purge-expired', {
      root: env.root,
      now: new Date('2020-01-01T00:00:00.000Z'),
      commit: false
    })
    const expiredId = expiredDeleted.trash.trashId
    assert.equal(fs.existsSync(path.join(trashDir, `${expiredId}.json`)), true)

    // all: true takes precedence over trashIds and removes expired orphan entries too.
    const allPosts = changedCount()
    const cleared = await worker.request('pm.purgeTrashBatch', {
      projectId: stored.id,
      all: true,
      trashIds: ['../ignored']
    })
    assert.equal(cleared.requested, 3)
    assert.equal(cleared.removedCount, 3)
    assert.equal(cleared.detail.trash.length, 0)
    assert.equal(listTrash(stored.id, env.root).length, 0)
    assert.equal(fs.existsSync(path.join(trashDir, `${expiredId}.json`)), false)
    assert.equal(
      fs.readdirSync(trashDir).filter((name) => name.endsWith('.json') || name.endsWith('.md')).length,
      0
    )
    assert.equal(changedCount(), allPosts + 1)
    assert.equal(
      listNotes(stored.id, env.root).some((note) => note.slug === 'live-note'),
      true
    )

    const emptyPosts = changedCount()
    const empty = await worker.request('pm.purgeTrashBatch', {
      projectId: stored.id,
      all: true
    })
    assert.equal(empty.requested, 0)
    assert.equal(empty.removedCount, 0)
    assert.equal(changedCount(), emptyPosts)
    assert.deepEqual(worker.refusals, [])
    assert.deepEqual(host.refusals, [])
  } finally {
    await worker.deactivate()
    env.cleanup()
  }
})
