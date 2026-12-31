// Consolidation engine: prompt construction, model output parsing, action planning/apply,
// dry runs, mutex, error handling, model discovery and agent CLI integration.
import { assert, test } from 'orca/testing'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type {
  CollectedItem,
  CollectResult,
  ConsolidateResult,
  ConsolidationActionPlan,
  GlobalConfig,
  Note,
  ProjectMeta,
  RejectedEntry
} from './model'
import {
  applyConsolidationPlan,
  assertSafeAgentSpawn,
  buildAgentCliArgs,
  buildSystemPrompt,
  consolidate,
  discoverAgentsAndModels,
  discoverLocalGateways,
  extractUsage,
  isConsolidating,
  parseAgentModelsOutput,
  parseModelOutput,
  probeModels,
  resolveAgentCommand,
  resolveExecution,
  validateAgentModelName,
  type AgentCliRunner,
  type ConsolidateInput
} from './consolidator'
import { DEFAULT_EXTRACTION_RULES } from './rules'
import {
  MemoryError,
  deleteNote,
  ensureProject,
  getHistory,
  getNote,
  getRejected,
  listNotes,
  listTrash,
  loadConsolidateJob,
  loadGlobalRuns,
  loadWatermark,
  saveNote
} from './store'

// ---------------------------------------------------------------------------
// Test helpers (temp roots only; never the real ~/.orca/project-memory)

interface TestEnv {
  base: string
  root: string
  projectPath: string
  projectId: string
  meta: ProjectMeta
  cleanup: () => void
}

function makeEnv(): TestEnv {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'pmem-consolidator-'))
  const root = path.join(base, 'home')
  const projectPath = path.join(base, 'demo-repo')
  fs.mkdirSync(projectPath, { recursive: true })
  const meta = ensureProject({ path: projectPath, name: 'Demo Repo' }, root)
  return {
    base,
    root,
    projectPath,
    projectId: meta.id,
    meta,
    cleanup: () => fs.rmSync(base, { recursive: true, force: true })
  }
}

async function withEnv(fn: (env: TestEnv) => Promise<void> | void): Promise<void> {
  const env = makeEnv()
  try {
    await fn(env)
  } finally {
    env.cleanup()
  }
}

function makeConfig(
  options: {
    mode?: 'openai-http' | 'agent-cli'
    baseUrl?: string
    model?: string
    agent?: string
    timeoutMs?: number
    rules?: string
    maxNotes?: number
    auditAutoDelete?: boolean
  } = {}
): GlobalConfig {
  return {
    version: 1,
    extractionRules: options.rules ?? 'DEFAULT TEST RULES',
    execution: {
      mode: options.mode ?? 'openai-http',
      baseUrl: options.baseUrl ?? 'http://model.test/v1',
      model: options.model ?? 'test-model',
      agent: options.agent ?? 'kimi',
      timeoutMs: options.timeoutMs ?? 5000
    },
    schedule: {
      enabled: false,
      frequency: 'daily',
      timeOfDay: '03:00',
      weekday: 1,
      missedRunPolicy: 'catch-up'
    },
    collector: {},
    maxNotes: options.maxNotes ?? 0,
    auditAutoDelete: options.auditAutoDelete !== false,
    updatedAt: '2026-12-01T00:00:00.000Z'
  }
}

function workItem(id: string, overrides: Partial<CollectedItem> = {}): CollectedItem {
  return {
    id,
    source: 'orca',
    kind: 'task',
    title: `Work ${id}`,
    specExcerpt: `Spec excerpt for ${id}`,
    conclusion: `Conclusion for ${id}`,
    summary: `Summary for ${id}`,
    occurredAt: '2026-12-23T10:00:00.000Z',
    ...overrides
  }
}

function collectOnce(...items: CollectedItem[]): NonNullable<ConsolidateInput['collectImpl']> {
  return async () => ({ items, skipped: [], totalBytes: 0 })
}

function fakeResponse(payload: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
    text: async () => (typeof payload === 'string' ? payload : JSON.stringify(payload))
  } as unknown as Response
}

interface ChatCall {
  url: string
  headers: Record<string, string>
  body: {
    model?: string
    messages?: { role?: string; content?: string }[]
    temperature?: number
    stream?: boolean
  }
}

function fakeChatFetch(
  content: string,
  usage?: Record<string, unknown>
): { fetchImpl: typeof fetch; calls: ChatCall[] } {
  const calls: ChatCall[] = []
  const response = fakeResponse({
    choices: [{ index: 0, message: { role: 'assistant', content } }],
    ...(usage ? { usage } : {})
  })
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : String(input)
    const safeInit = init ?? {}
    let body: ChatCall['body'] = {}
    try {
      body = JSON.parse(String(safeInit.body ?? '{}')) as ChatCall['body']
    } catch {
      body = {}
    }
    calls.push({
      url,
      headers: (safeInit.headers ?? {}) as Record<string, string>,
      body
    })
    return response
  }) as typeof fetch
  return { fetchImpl, calls }
}

function systemMessage(call: ChatCall): string {
  const messages = call.body.messages ?? []
  return messages.find((message) => message.role === 'system')?.content ?? ''
}

function scriptedChatFetch(
  replies: Array<string | { content: string; usage?: Record<string, unknown>; status?: number }>
): { fetchImpl: typeof fetch; calls: ChatCall[] } {
  const calls: ChatCall[] = []
  let index = 0
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : String(input)
    const safeInit = init ?? {}
    let body: ChatCall['body'] = {}
    try {
      body = JSON.parse(String(safeInit.body ?? '{}')) as ChatCall['body']
    } catch {
      body = {}
    }
    calls.push({
      url,
      headers: (safeInit.headers ?? {}) as Record<string, string>,
      body
    })
    const scripted = replies[Math.min(index, replies.length - 1)]
    index++
    if (typeof scripted === 'string') {
      return fakeResponse({
        choices: [{ index: 0, message: { role: 'assistant', content: scripted } }]
      })
    }
    return fakeResponse(
      {
        choices: [{ index: 0, message: { role: 'assistant', content: scripted.content } }],
        ...(scripted.usage ? { usage: scripted.usage } : {})
      },
      scripted.status ?? 200
    )
  }) as typeof fetch
  return { fetchImpl, calls }
}

function userMessage(call: ChatCall): string {
  const messages = call.body.messages ?? []
  return messages.find((message) => message.role === 'user')?.content ?? ''
}

function makeNote(overrides: Partial<Note> = {}): Note {
  return {
    id: 'note_aaaaaaaaaaaa',
    slug: 'cache-rules',
    title: 'Cache rules',
    category: 'convention',
    description: 'How the cache is invalidated',
    updated: '2026-12-01T00:00:00.000Z',
    expiresAt: null,
    source: 'auto',
    why: 'Stale data is dangerous',
    how: 'Call invalidate after writes',
    content: '',
    historyCount: 0,
    ...overrides
  }
}

function makeRejected(overrides: Partial<RejectedEntry> = {}): RejectedEntry {
  return {
    id: 'rej_0123456789ab',
    title: 'Local secrets setup',
    description: 'Do not store personal credentials',
    titleFingerprint: 'title-fp',
    descriptionFingerprint: 'desc-fp',
    rejectedAt: '2026-12-01T00:00:00.000Z',
    ...overrides
  }
}

function seedNote(
  env: TestEnv,
  slug: string,
  overrides: Partial<{
    title: string
    category: Note['category']
    description: string
    why: string
    how: string
    expiresAt: string | null
  }> = {},
  now = new Date('2026-12-01T00:00:00.000Z')
): void {
  saveNote(
    env.projectId,
    {
      slug,
      title: `Note ${slug}`,
      category: 'reference',
      description: `Description for ${slug}`,
      why: `Why for ${slug}`,
      how: `How for ${slug}`,
      ...overrides
    },
    { root: env.root, now, commit: false }
  )
}

async function captureError(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (error) {
    return error
  }
  return null
}

function captureThrow(fn: () => unknown): unknown {
  try {
    fn()
  } catch (error) {
    return error
  }
  return null
}

function expectMemoryError(error: unknown, code?: string): MemoryError {
  if (!(error instanceof MemoryError)) {
    assert.fail(`Expected MemoryError, got: ${String(error)}`)
  }
  if (code !== undefined) assert.equal(error.code, code)
  return error
}

function snapshotProject(projectDir: string): Record<string, string> {
  const files: Record<string, string> = {}
  const walk = (dir: string, prefix: string): void => {
    let entries: { name: string; isDirectory(): boolean; isFile(): boolean }[] = []
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true }) as unknown as {
        name: string
        isDirectory(): boolean
        isFile(): boolean
      }[]
    } catch {
      return
    }
    const sorted = entries.slice().sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of sorted) {
      const full = path.join(dir, entry.name)
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        walk(full, rel)
      } else if (entry.isFile()) {
        try {
          files[rel] = fs.readFileSync(full, 'utf8')
        } catch {
          files[rel] = '<binary>'
        }
      }
    }
  }
  walk(projectDir, '')
  return files
}

function findPlan(
  result: ConsolidateResult,
  action: string,
  status: string
): ConsolidationActionPlan | undefined {
  return result.actions.find((entry) => entry.action === action && entry.status === status)
}

// ---------------------------------------------------------------------------
// 1. Model output parsing

test('parseModelOutput accepts fenced JSON, plain objects, bare arrays and single actions', () => {
  const fenced =
    '```json\n' +
    JSON.stringify({
      summary: '  Added one note  ',
      actions: [
        {
          action: ' add ',
          title: '  Cache rules  ',
          category: 'convention',
          description: 'd',
          why: 'w',
          how: 'h',
          expiresAt: null,
          ignoredField: 'ignored'
        }
      ]
    }) +
    '\n```'
  const parsed = parseModelOutput(fenced)
  assert.equal(parsed.summary, 'Added one note')
  assert.equal(parsed.actions.length, 1)
  assert.equal(parsed.actions[0].action, 'add')
  assert.equal(parsed.actions[0].title, 'Cache rules')
  assert.equal(parsed.actions[0].expiresAt, null)
  assert.equal('ignoredField' in (parsed.actions[0] as Record<string, unknown>), false)
  assert.deepEqual(parsed.warnings, [])

  const plain = parseModelOutput(
    JSON.stringify({ summary: 'noop', actions: [{ action: 'noop', reason: ' Nothing new ' }] })
  )
  assert.equal(plain.summary, 'noop')
  assert.equal(plain.actions.length, 1)
  assert.equal(plain.actions[0].reason, 'Nothing new')

  const bare = parseModelOutput('[{"action":"delete","targetSlug":" old-topic "}]')
  assert.equal(bare.summary, '')
  assert.equal(bare.actions.length, 1)
  assert.equal(bare.actions[0].targetSlug, 'old-topic')

  const single = parseModelOutput('{"action":"update","slug":"deploy-checklist","why":"new why"}')
  assert.equal(single.actions.length, 1)
  assert.equal(single.actions[0].slug, 'deploy-checklist')
  assert.equal(single.actions[0].why, 'new why')

  const wrappedAction = parseModelOutput(
    JSON.stringify({ summary: 'single object actions', actions: { action: 'noop', reason: 'ok' } })
  )
  assert.equal(wrappedAction.actions.length, 1)
  assert.equal(wrappedAction.actions[0].action, 'noop')

  const prose = parseModelOutput('Here is the plan:\n```json\n{"summary":"prose","actions":[]}\n```\nDone.')
  assert.equal(prose.summary, 'prose')
  assert.deepEqual(prose.actions, [])

  const noFence = parseModelOutput('prefix {"summary":"inline","actions":[{"action":"noop"}]} suffix ]')
  assert.equal(noFence.summary, 'inline')
  assert.equal(noFence.actions.length, 1)

  const trailingBraces = parseModelOutput(
    'Here: {"summary":"braces","actions":[{"action":"noop","reason":"a { b } c"}]} thanks {not json}'
  )
  assert.equal(trailingBraces.summary, 'braces')
  assert.equal(trailingBraces.actions[0].reason, 'a { b } c')
})

test('parseModelOutput throws MemoryError for unusable output and records invalid entries', () => {
  const invalid = expectMemoryError(captureThrow(() => parseModelOutput('not json at all')), 'INVALID_MODEL_OUTPUT')
  assert.match(invalid.message, /Model did not return valid JSON actions/)

  const empty = expectMemoryError(captureThrow(() => parseModelOutput('   ')), 'INVALID_MODEL_OUTPUT')
  assert.match(empty.message, /valid JSON actions/)

  const missing = expectMemoryError(
    captureThrow(() => parseModelOutput('{"summary":"no actions here"}')),
    'INVALID_MODEL_OUTPUT'
  )
  assert.match(missing.message, /valid JSON actions/)

  const badActions = expectMemoryError(
    captureThrow(() => parseModelOutput('{"actions": "nope"}')),
    'INVALID_MODEL_OUTPUT'
  )
  assert.match(badActions.message, /valid JSON actions/)

  const mixed = parseModelOutput(
    JSON.stringify({
      summary: ' mixed ',
      actions: [42, 'oops', { action: 'noop', reason: 'fine' }, null]
    })
  )
  assert.equal(mixed.summary, 'mixed')
  assert.equal(mixed.actions.length, 1)
  assert.equal(mixed.actions[0].action, 'noop')
  assert.equal(mixed.warnings.length, 3)
  assert.match(mixed.warnings[0], /actions\[0\]/)
})

// ---------------------------------------------------------------------------
// 2. Prompt construction and token usage

test('buildSystemPrompt includes rules, existing notes, rejected entries, limits and noop guidance', () => {
  const now = new Date('2026-12-24T08:00:00.000Z')
  const existing = [
    makeNote(),
    makeNote({
      slug: 'long-note',
      title: 'Long note',
      why: 'a'.repeat(1000) + 'TAILMARKER',
      how: 'b'.repeat(1000) + 'HOWTAIL'
    })
  ]
  const rejected = [makeRejected()]
  const prompt = buildSystemPrompt('CUSTOM EXTRACTION RULES', {
    existing,
    rejected,
    now,
    maxNotes: 50,
    maxNoteBytes: 16384
  })
  assert.ok(prompt.startsWith('CUSTOM EXTRACTION RULES'))
  assert.match(prompt, /cache-rules/)
  assert.match(prompt, /Cache rules/)
  assert.match(prompt, /long-note/)
  assert.match(prompt, /Local secrets setup/)
  assert.match(prompt, /noop/)
  assert.match(prompt, /2026-12-24T08:00:00\.000Z/)
  assert.match(prompt, /50/)
  assert.match(prompt, /16384/)
  assert.ok(!prompt.includes('TAILMARKER'))
  assert.ok(!prompt.includes('HOWTAIL'))

  const fallback = buildSystemPrompt('', {
    existing: [],
    rejected: [],
    now,
    maxNotes: 50,
    maxNoteBytes: 16384
  })
  assert.match(fallback, /Project Memory Consolidator/)
  assert.match(fallback, /\(none\)/)

  const unlimited = buildSystemPrompt('', {
    existing: [],
    rejected: [],
    now,
    maxNotes: 0,
    maxNoteBytes: 16384
  })
  assert.match(unlimited, /no hard cap on active notes/i)
  assert.match(unlimited, /0 = unlimited/)
  assert.equal(unlimited.includes('at most 0 active notes'), false)
  assert.match(unlimited, /16384/)
})

test('buildSystemPrompt audit mode exposes only the thin index and planning contract', () => {
  const now = new Date('2026-12-24T08:00:00.000Z')
  const prompt = buildSystemPrompt('CUSTOM AUDIT RULES', {
    existing: [
      makeNote({
        slug: 'polluted-note',
        title: '验收批次 2026-12-01 OP-123',
        description: 'd'.repeat(400) + 'DESCTAIL',
        why: 'w'.repeat(900) + 'WHYTAIL',
        how: 'h'.repeat(900) + 'HOWTAIL'
      })
    ],
    rejected: [],
    now,
    maxNotes: 50,
    maxNoteBytes: 16384,
    auditExisting: true
  })
  assert.ok(prompt.startsWith('CUSTOM AUDIT RULES'))
  // Stage 1 only carries the thin index: description <= 160 chars, never why/how bodies.
  assert.equal(prompt.includes('DESCTAIL'), false)
  assert.equal(prompt.includes('WHYTAIL'), false)
  assert.equal(prompt.includes('HOWTAIL'), false)
  assert.ok(prompt.includes('d'.repeat(159) + '…'))
  assert.equal(prompt.includes('w'.repeat(50)), false)
  assert.equal(prompt.includes('h'.repeat(50)), false)
  assert.equal(prompt.includes('why:'), false)
  assert.equal(prompt.includes('how:'), false)
  assert.match(prompt, /auditExisting=true/)
  assert.match(prompt, /"deletes"/)
  assert.match(prompt, /"mergeGroups"/)
  assert.match(prompt, /2-8 notes/)
  assert.match(prompt, /acceptance batches/)
  assert.match(prompt, /Lane numbers/)
  assert.match(prompt, /OP\.\.\., EXP\.\.\., FC\.\.\., TC-\.\.\./)
  assert.match(prompt, /artifact\/report paths/)
  assert.match(prompt, /single-point details that source code, SQL, config or docs already answer/)
  assert.match(prompt, /single metric\/formula\/threshold/)
  assert.match(prompt, /single column's color\/header\/blank\/style/)
  assert.match(prompt, /single button's normal business logic/)
  assert.match(prompt, /one-off bug-fix log/)
  assert.match(prompt, /7-day trash/)
  assert.equal(prompt.includes('at most 5 notes'), false)
  assert.equal(prompt.includes('20% of existing notes'), false)
})

test('extractUsage normalizes OpenAI and Responses usage payloads', () => {
  assert.deepEqual(extractUsage({ usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }), {
    prompt: 10,
    completion: 5,
    total: 15
  })
  assert.deepEqual(extractUsage({ usage: { input_tokens: 7, output_tokens: 3 } }), {
    prompt: 7,
    completion: 3,
    total: 10
  })
  assert.deepEqual(extractUsage({ usage: { input_tokens: 3, output_tokens: 4, total_tokens: 7 } }), {
    prompt: 3,
    completion: 4,
    total: 7
  })
  assert.deepEqual(extractUsage({ usage: { prompt_tokens: 4, completion_tokens: 2 } }), {
    prompt: 4,
    completion: 2,
    total: 6
  })
  assert.deepEqual(extractUsage({ prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 }), {
    prompt: 1,
    completion: 2,
    total: 3
  })
  assert.deepEqual(extractUsage({ usage: { prompt_tokens: -4, completion_tokens: 2.9, total_tokens: -1 } }), {
    prompt: 0,
    completion: 2,
    total: 0
  })
  assert.deepEqual(extractUsage({ usage: { prompt_tokens: '10', completion_tokens: null } }), {
    prompt: 0,
    completion: 0,
    total: 0
  })
  assert.deepEqual(extractUsage(undefined), { prompt: 0, completion: 0, total: 0 })
  assert.deepEqual(extractUsage(null), { prompt: 0, completion: 0, total: 0 })
})

// ---------------------------------------------------------------------------
// 3. openai-http happy path

test('consolidate applies add, update, delete, noop, rejected and invalid actions through openai-http', async () => {
  await withEnv(async (env) => {
    const seedNow = new Date('2026-12-01T00:00:00.000Z')
    const deploy = saveNote(
      env.projectId,
      {
        title: 'Deploy Checklist',
        category: 'convention',
        description: 'Steps for deployments',
        why: 'Old deploy why',
        how: 'Old deploy how'
      },
      { root: env.root, now: seedNow, commit: false }
    )
    const legacy = saveNote(
      env.projectId,
      {
        title: 'Legacy Flag',
        category: 'reference',
        description: 'Old feature flag',
        why: 'Flag why',
        how: 'Flag how'
      },
      { root: env.root, now: seedNow, commit: false }
    )
    const temp = saveNote(
      env.projectId,
      {
        title: 'Temporary Switch',
        category: 'temp',
        description: 'Temporary rollout switch',
        why: 'Rollout in progress',
        how: 'Remove after rollout',
        expiresAt: '2026-12-10T00:00:00.000Z'
      },
      { root: env.root, now: seedNow, commit: false }
    )
    const rejectedSeed = saveNote(
      env.projectId,
      {
        title: 'Rejected Topic',
        category: 'reference',
        description: 'A topic the human rejected',
        why: 'w',
        how: 'h'
      },
      { root: env.root, now: seedNow, commit: false }
    )
    deleteNote(env.projectId, rejectedSeed.note.slug, {
      root: env.root,
      now: seedNow,
      commit: false,
      reject: true
    })
    assert.equal(deploy.note.slug, 'deploy-checklist')
    assert.equal(legacy.note.slug, 'legacy-flag')
    assert.equal(temp.note.slug, 'temporary-switch')

    const projectJsonPath = path.join(env.root, env.projectId, 'project.json')
    const projectJsonBefore = fs.readFileSync(projectJsonPath, 'utf8')

    const reply = {
      summary: 'Added build convention, refreshed deploy steps and removed legacy flag.',
      actions: [
        {
          action: 'add',
          title: 'Build Command Convention',
          category: 'convention',
          description: 'Run the build command before committing',
          why: 'Keeps generated artifacts in sync',
          how: 'Run npm run build and commit the output'
        },
        {
          action: 'update',
          slug: 'deploy-checklist',
          description: 'Steps for safe deployments',
          why: 'New deploy why',
          how: 'New deploy how'
        },
        { action: 'delete', slug: 'legacy-flag', reason: 'legacy feature flag superseded' },
        { action: 'noop', reason: 'Temporary switch is already tracked' },
        {
          action: 'add',
          title: 'Rejected Topic',
          category: 'reference',
          description: 'A topic the human rejected',
          why: 'Retry why',
          how: 'Retry how'
        },
        { action: 'rename', slug: 'deploy-checklist', reason: 'unsupported' }
      ]
    }
    const { fetchImpl, calls } = fakeChatFetch('```json\n' + JSON.stringify(reply) + '\n```', {
      prompt_tokens: 120,
      completion_tokens: 30,
      total_tokens: 150
    })

    const now = new Date('2026-12-24T08:00:00.000Z')
    const result = await consolidate({
      projectId: env.projectId,
      root: env.root,
      now,
      config: makeConfig({ rules: 'CUSTOM RULES: keep only durable facts' }),
      apiKey: 'test-key',
      fetchImpl,
      collectImpl: collectOnce(workItem('task_1', { title: 'Build command work' }))
    })

    assert.equal(calls.length, 1)
    assert.equal(calls[0].url, 'http://model.test/v1/chat/completions')
    assert.equal(calls[0].headers.authorization, 'Bearer test-key')
    assert.equal(calls[0].headers['content-type'], 'application/json')
    assert.equal(calls[0].body.model, 'test-model')
    assert.equal(calls[0].body.temperature, 0.2)
    assert.equal(calls[0].body.stream, false)
    const system = systemMessage(calls[0])
    const user = userMessage(calls[0])
    assert.match(system, /CUSTOM RULES: keep only durable facts/)
    assert.match(system, /deploy-checklist/)
    assert.match(system, /legacy-flag/)
    assert.match(system, /Rejected Topic/)
    assert.match(system, /noop/)
    assert.match(user, /task_1/)
    assert.match(user, /Build command work/)

    assert.equal(result.status, 'completed')
    assert.equal(result.dryRun, false)
    assert.equal(result.collected, 1)
    assert.equal(result.mode, 'openai-http')
    assert.equal(result.model, 'test-model')
    assert.equal(result.summary, reply.summary)
    assert.deepEqual(result.tokens, { prompt: 120, completion: 30, total: 150 })
    assert.deepEqual(result.counts, { added: 1, updated: 1, deleted: 1, expired: 1, skipped: 2 })

    const addPlan = findPlan(result, 'add', 'applied')
    assert.ok(addPlan)
    assert.equal(addPlan.title, 'Build Command Convention')
    assert.equal(addPlan.slug, 'build-command-convention')
    assert.equal(addPlan.category, 'convention')
    assert.equal(addPlan.expiresAt, null)
    assert.equal(addPlan.commit, null)
    const updatePlan = findPlan(result, 'update', 'applied')
    assert.ok(updatePlan)
    assert.equal(updatePlan.targetSlug, 'deploy-checklist')
    assert.equal(updatePlan.slug, 'deploy-checklist')
    assert.equal(updatePlan.why, 'New deploy why')
    assert.equal(updatePlan.description, 'Steps for safe deployments')
    const deletePlan = result.actions.find((entry) => entry.action === 'delete')
    assert.ok(deletePlan)
    assert.equal(deletePlan.status, 'applied')
    assert.equal(deletePlan.reason, 'legacy feature flag superseded')
    assert.equal(deletePlan.targetSlug, 'legacy-flag')
    const noopPlan = findPlan(result, 'noop', 'noop')
    assert.ok(noopPlan)
    assert.equal(noopPlan.reason, 'Temporary switch is already tracked')
    const rejectedPlan = result.actions.find(
      (entry) => entry.action === 'add' && entry.status === 'skip' && entry.reason === 'rejected'
    )
    assert.ok(rejectedPlan)
    assert.equal(rejectedPlan.title, 'Rejected Topic')
    const unsupportedPlan = result.actions.find((entry) =>
      String(entry.reason ?? '').includes('Unsupported action type: rename')
    )
    assert.ok(unsupportedPlan)
    assert.equal(unsupportedPlan.status, 'skip')
    assert.equal(unsupportedPlan.action, 'noop')

    const notes = listNotes(env.projectId, env.root)
    assert.equal(notes.length, 2)
    const added = getNote(env.projectId, 'build-command-convention', env.root)
    assert.ok(added)
    assert.equal(added.title, 'Build Command Convention')
    assert.equal(added.source, 'auto')
    assert.equal(added.category, 'convention')
    const updated = getNote(env.projectId, 'deploy-checklist', env.root)
    assert.ok(updated)
    assert.equal(updated.title, 'Deploy Checklist')
    assert.equal(updated.description, 'Steps for safe deployments')
    assert.equal(updated.why, 'New deploy why')
    assert.equal(updated.how, 'New deploy how')
    assert.equal(updated.source, 'auto')
    assert.equal(updated.historyCount, 1)
    assert.match(updated.content, /Old deploy why/)
    assert.match(updated.content, /\[Memory History\]/)
    assert.equal(getNote(env.projectId, 'legacy-flag', env.root), null)
    const trash = listTrash(env.projectId, env.root, now)
    assert.equal(trash.length, 1)
    assert.equal(trash[0].slug, 'legacy-flag')
    assert.equal(trash[0].reason, 'legacy feature flag superseded')
    assert.equal(trash[0].trigger, 'manual')
    assert.equal(trash[0].deletedAt, now.toISOString())
    assert.equal(trash[0].expiresAt, '2026-12-31T08:00:00.000Z')
    assert.equal(getNote(env.projectId, 'temporary-switch', env.root), null)
    assert.equal(getNote(env.projectId, 'rejected-topic', env.root), null)

    assert.equal(typeof result.commit, 'string')
    assert.ok(result.commit && result.commit.length > 0)
    const history = getHistory(env.projectId, 10, env.root)
    assert.ok(history.length >= 1)
    assert.equal(history[0].sha, result.commit)
    assert.equal(history[0].subject, 'consolidate: +1 ~1 -1 !1')

    const watermark = loadWatermark(env.projectId, env.root)
    assert.deepEqual(watermark.processedIds, ['task_1'])
    assert.equal(watermark.lastConsolidatedAt, now.toISOString())
    assert.equal(watermark.lastCheckedAt, now.toISOString())
    assert.equal(watermark.lastCommit, result.commit)
    assert.equal(watermark.runs.length, 1)
    assert.equal(watermark.runs[0].model, 'test-model')
    assert.equal(watermark.runs[0].mode, 'openai-http')
    assert.equal(watermark.runs[0].added, 1)
    assert.equal(watermark.runs[0].updated, 1)
    assert.equal(watermark.runs[0].deleted, 1)
    assert.equal(watermark.runs[0].expired, 1)
    assert.equal(watermark.runs[0].skipped, 2)
    assert.deepEqual(watermark.runs[0].tokens, { prompt: 120, completion: 30, total: 150 })
    assert.equal(watermark.runs[0].commit, result.commit)
    assert.equal(watermark.runs[0].summary, reply.summary)

    const projectJsonAfter = fs.readFileSync(projectJsonPath, 'utf8')
    assert.equal(projectJsonAfter, projectJsonBefore)
    assert.ok(!JSON.stringify(result).includes('test-key'))
  })
})

// ---------------------------------------------------------------------------
// 4. Dry run

test('consolidate dryRun previews actions without touching notes, index, watermark or git', async () => {
  await withEnv(async (env) => {
    const seedNow = new Date('2026-12-01T00:00:00.000Z')
    const existing = saveNote(
      env.projectId,
      {
        title: 'Existing Note',
        category: 'reference',
        description: 'Existing description',
        why: 'Existing why',
        how: 'Existing how'
      },
      { root: env.root, now: seedNow, commit: false }
    )
    const removable = saveNote(
      env.projectId,
      {
        title: 'Removable Note',
        category: 'reference',
        description: 'To delete',
        why: 'w',
        how: 'h'
      },
      { root: env.root, now: seedNow, commit: false }
    )
    const temp = saveNote(
      env.projectId,
      {
        title: 'Expired Temp',
        category: 'temp',
        description: 'Expired temp note',
        why: 'w',
        how: 'h',
        expiresAt: '2026-12-05T00:00:00.000Z'
      },
      { root: env.root, now: seedNow, commit: false }
    )
    assert.equal(temp.note.slug, 'expired-temp')

    const projectDir = path.join(env.root, env.projectId)
    const snapshot = snapshotProject(projectDir)
    const watermarkBefore = loadWatermark(env.projectId, env.root)
    const notesBefore = listNotes(env.projectId, env.root)
    const indexBefore = fs.readFileSync(path.join(projectDir, 'MEMORY.md'), 'utf8')

    const reply = {
      summary: 'Preview plan.',
      actions: [
        {
          action: 'add',
          title: 'Preview Add',
          category: 'convention',
          description: 'Add desc',
          why: 'Add why',
          how: 'Add how'
        },
        { action: 'update', slug: existing.note.slug, why: 'Preview why', how: 'Preview how' },
        { action: 'delete', slug: removable.note.slug, reason: 'no longer needed' }
      ]
    }
    const { fetchImpl, calls } = fakeChatFetch(JSON.stringify(reply), {
      prompt_tokens: 11,
      completion_tokens: 7,
      total_tokens: 18
    })
    const now = new Date('2026-12-24T09:00:00.000Z')
    const result = await consolidate({
      projectId: env.projectId,
      root: env.root,
      now,
      dryRun: true,
      config: makeConfig({ baseUrl: 'http://model.test/v1/' }),
      fetchImpl,
      collectImpl: collectOnce(workItem('task_dry'))
    })

    assert.equal(calls.length, 1)
    assert.equal(calls[0].url, 'http://model.test/v1/chat/completions')
    assert.equal(result.status, 'preview')
    assert.equal(result.dryRun, true)
    assert.equal(result.collected, 1)
    assert.equal(result.commit, null)
    assert.equal(result.summary, 'Preview plan.')
    assert.deepEqual(result.tokens, { prompt: 11, completion: 7, total: 18 })
    assert.deepEqual(result.counts, { added: 1, updated: 1, deleted: 1, expired: 1, skipped: 0 })
    assert.equal(result.actions.length, 3)
    assert.equal(result.actions[0].status, 'apply')
    assert.equal(result.actions[1].status, 'apply')
    const addPlan = result.actions[0]
    assert.equal(addPlan.action, 'add')
    assert.equal(addPlan.slug, 'preview-add')
    assert.equal(addPlan.expiresAt, null)
    const updatePlan = result.actions[1]
    assert.equal(updatePlan.action, 'update')
    assert.equal(updatePlan.targetSlug, existing.note.slug)
    assert.equal(updatePlan.title, 'Existing Note')
    assert.equal(updatePlan.why, 'Preview why')
    assert.equal(updatePlan.how, 'Preview how')
    assert.equal(updatePlan.category, 'reference')
    const deletePlan = result.actions[2]
    assert.equal(deletePlan.action, 'delete')
    assert.equal(deletePlan.status, 'apply')
    assert.equal(deletePlan.reason, 'no longer needed')
    assert.equal(deletePlan.targetSlug, removable.note.slug)

    assert.deepEqual(snapshotProject(projectDir), snapshot)
    assert.deepEqual(listNotes(env.projectId, env.root), notesBefore)
    assert.deepEqual(loadWatermark(env.projectId, env.root), watermarkBefore)
    assert.equal(fs.readFileSync(path.join(projectDir, 'MEMORY.md'), 'utf8'), indexBefore)
    assert.equal(fs.existsSync(path.join(projectDir, '.git')), false)
    assert.equal(getNote(env.projectId, 'preview-add', env.root), null)
    assert.equal(getNote(env.projectId, 'expired-temp', env.root)?.slug, 'expired-temp')
    assert.equal(getNote(env.projectId, removable.note.slug, env.root)?.slug, removable.note.slug)
  })
})

// ---------------------------------------------------------------------------
// 5. Zero collected items

test('consolidate skips the model call when nothing new was collected', async () => {
  await withEnv(async (env) => {
    let fetchCalls = 0
    let runnerCalls = 0
    const fetchImpl = (async () => {
      fetchCalls++
      return fakeResponse({ choices: [{ message: { content: '{"actions":[]}' } }] })
    }) as typeof fetch
    const agentRunner: AgentCliRunner = {
      async run() {
        runnerCalls++
        return { stdout: '{"actions":[]}', code: 0 }
      }
    }
    const now = new Date('2026-12-24T10:00:00.000Z')
    const watermarkBefore = loadWatermark(env.projectId, env.root)

    const preview = await consolidate({
      projectId: env.projectId,
      root: env.root,
      now,
      dryRun: true,
      config: makeConfig({ mode: 'agent-cli', agent: 'kimi', model: '', baseUrl: '' }),
      fetchImpl,
      agentRunner,
      collectImpl: collectOnce()
    })
    assert.equal(preview.status, 'skipped')
    assert.equal(preview.dryRun, true)
    assert.equal(preview.collected, 0)
    assert.equal(preview.mode, 'agent-cli')
    assert.equal(preview.model, 'kimi/default')
    assert.deepEqual(preview.actions, [])
    assert.deepEqual(preview.tokens, { prompt: 0, completion: 0, total: 0 })
    assert.deepEqual(preview.counts, { added: 0, updated: 0, deleted: 0, expired: 0, skipped: 0 })
    assert.equal(preview.summary, 'No new work items; model call skipped.')
    assert.equal(fetchCalls, 0)
    assert.equal(runnerCalls, 0)
    assert.deepEqual(loadWatermark(env.projectId, env.root), watermarkBefore)

    const previewHttp = await consolidate({
      projectId: env.projectId,
      root: env.root,
      now,
      dryRun: true,
      config: makeConfig(),
      fetchImpl,
      collectImpl: collectOnce()
    })
    assert.equal(previewHttp.status, 'skipped')
    assert.equal(previewHttp.model, 'test-model')
    assert.equal(previewHttp.mode, 'openai-http')
    assert.equal(fetchCalls, 0)
    assert.deepEqual(loadWatermark(env.projectId, env.root), watermarkBefore)

    const skipped = await consolidate({
      projectId: env.projectId,
      root: env.root,
      now,
      config: makeConfig(),
      fetchImpl,
      collectImpl: collectOnce()
    })
    assert.equal(skipped.status, 'skipped')
    assert.equal(skipped.dryRun, false)
    assert.equal(fetchCalls, 0)
    const watermark = loadWatermark(env.projectId, env.root)
    assert.equal(watermark.lastConsolidatedAt, null)
    assert.equal(watermark.lastCheckedAt, now.toISOString())
    assert.deepEqual(watermark.processedIds, [])
    assert.equal(watermark.runs.length, 1)
    assert.equal(watermark.runs[0].skippedReason, 'no-new-items')
    assert.equal(watermark.runs[0].summary, 'No new work items; skipped model call.')
    assert.equal(watermark.runs[0].commit, null)
    assert.equal(watermark.runs[0].model, 'test-model')
    assert.equal(watermark.runs[0].mode, 'openai-http')
    assert.equal(watermark.runs[0].skipped, 0)
    assert.deepEqual(watermark.runs[0].tokens, { prompt: 0, completion: 0, total: 0 })
    assert.equal(getHistory(env.projectId, 5, env.root).length, 0)
    assert.equal(fs.existsSync(path.join(env.root, env.projectId, '.git')), false)
  })
})

// ---------------------------------------------------------------------------
// 6. Mutex

test('consolidate enforces a per-project mutex and releases it afterwards', async () => {
  await withEnv(async (env) => {
    let fetchStarted = false
    let releaseFetch: (() => void) | null = null
    const gate = new Promise<void>((resolve) => {
      releaseFetch = resolve
    })
    const slowFetch = (async () => {
      fetchStarted = true
      await gate
      return fakeResponse({
        choices: [{ message: { content: JSON.stringify({ summary: 'Done', actions: [] }) } }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }
      })
    }) as typeof fetch

    const now = new Date('2026-12-24T11:00:00.000Z')
    const firstPromise = consolidate({
      projectId: env.projectId,
      root: env.root,
      now,
      config: makeConfig(),
      fetchImpl: slowFetch,
      collectImpl: collectOnce(workItem('task_mutex'))
    })
    let first: ConsolidateResult | null = null
    try {
      for (let i = 0; i < 100 && !fetchStarted; i++) {
        await new Promise((resolve) => setTimeout(resolve, 5))
      }
      assert.equal(fetchStarted, true)
      assert.equal(isConsolidating(env.projectId), true)
      assert.equal(isConsolidating('some-other-project'), false)

      const duplicate = expectMemoryError(
        await captureError(
          consolidate({
            projectId: env.projectId,
            root: env.root,
            now,
            config: makeConfig(),
            fetchImpl: slowFetch,
            collectImpl: collectOnce(workItem('task_other'))
          })
        ),
        'ALREADY_RUNNING'
      )
      assert.match(duplicate.message, /already running/i)

      const dryDuplicate = expectMemoryError(
        await captureError(
          consolidate({
            projectId: env.projectId,
            root: env.root,
            dryRun: true,
            config: makeConfig(),
            fetchImpl: slowFetch,
            collectImpl: collectOnce(workItem('task_other'))
          })
        ),
        'ALREADY_RUNNING'
      )
      assert.equal(dryDuplicate.code, 'ALREADY_RUNNING')
    } finally {
      if (releaseFetch) releaseFetch()
      first = await firstPromise.catch(() => null)
    }
    assert.ok(first)
    assert.equal(first.status, 'completed')
    assert.equal(isConsolidating(env.projectId), false)

    const fastFetch = (async () =>
      fakeResponse({
        choices: [{ message: { content: '{"summary":"ok","actions":[]}' } }]
      })) as typeof fetch
    const second = await consolidate({
      projectId: env.projectId,
      root: env.root,
      now: new Date('2026-12-24T11:05:00.000Z'),
      config: makeConfig(),
      fetchImpl: fastFetch,
      collectImpl: collectOnce(workItem('task_after'))
    })
    assert.equal(second.status, 'completed')
    assert.equal(isConsolidating(env.projectId), false)
  })
})

// ---------------------------------------------------------------------------
// 7. Model errors

test('consolidate records failed runs for HTTP and invalid-JSON model errors without leaking keys', async () => {
  await withEnv(async (env) => {
    const apiKey = 'super-secret-test-key-123456'
    const now = new Date('2026-12-24T12:00:00.000Z')
    const failingFetch = (async () =>
      fakeResponse(`server exploded while checking token ${apiKey}`, 500)) as typeof fetch

    const httpError = expectMemoryError(
      await captureError(
        consolidate({
          projectId: env.projectId,
          root: env.root,
          now,
          config: makeConfig(),
          apiKey,
          fetchImpl: failingFetch,
          collectImpl: collectOnce(workItem('task_err_1'))
        })
      ),
      'MODEL_HTTP_ERROR'
    )
    assert.match(httpError.message, /HTTP 500/)
    assert.ok(!httpError.message.includes(apiKey))
    assert.ok(!httpError.message.includes('super-secret-test-key'))

    let watermark = loadWatermark(env.projectId, env.root)
    assert.equal(watermark.runs.length, 1)
    assert.equal(watermark.runs[0].summary, 'Consolidation failed')
    assert.match(watermark.runs[0].error ?? '', /HTTP 500/)
    assert.ok(!(watermark.runs[0].error ?? '').includes(apiKey))
    assert.equal(watermark.runs[0].commit, null)
    assert.equal(watermark.runs[0].added, 0)
    assert.equal(watermark.runs[0].updated, 0)
    assert.equal(watermark.runs[0].deleted, 0)
    assert.equal(watermark.runs[0].expired, 0)
    assert.equal(watermark.runs[0].skipped, 0)
    assert.deepEqual(watermark.runs[0].tokens, { prompt: 0, completion: 0, total: 0 })
    assert.equal(watermark.lastConsolidatedAt, null)
    assert.equal(watermark.lastCheckedAt, now.toISOString())
    assert.deepEqual(watermark.processedIds, [])
    assert.equal(listNotes(env.projectId, env.root).length, 0)

    const invalidFetch = (async () =>
      fakeResponse({
        choices: [{ message: { content: 'Sure! I think you should add a note about caching.' } }],
        usage: { prompt_tokens: 5, completion_tokens: 4, total_tokens: 9 }
      })) as typeof fetch
    const invalidError = expectMemoryError(
      await captureError(
        consolidate({
          projectId: env.projectId,
          root: env.root,
          now: new Date('2026-12-24T12:05:00.000Z'),
          config: makeConfig(),
          fetchImpl: invalidFetch,
          collectImpl: collectOnce(workItem('task_err_2'))
        })
      ),
      'INVALID_MODEL_OUTPUT'
    )
    assert.match(invalidError.message, /Model did not return valid JSON actions/)
    watermark = loadWatermark(env.projectId, env.root)
    assert.equal(watermark.runs.length, 2)
    const invalidRun = watermark.runs[0]
    assert.equal(invalidRun.summary, 'Consolidation failed')
    assert.match(invalidRun.error ?? '', /valid JSON actions/)
    assert.deepEqual(invalidRun.tokens, { prompt: 5, completion: 4, total: 9 })
    assert.equal(invalidRun.commit, null)
    assert.deepEqual(watermark.processedIds, [])
    assert.equal(listNotes(env.projectId, env.root).length, 0)
  })
})

test('consolidate dryRun failures do not write watermark or notes', async () => {
  await withEnv(async (env) => {
    const failingFetch = (async () => fakeResponse('boom', 502)) as typeof fetch
    const before = loadWatermark(env.projectId, env.root)
    const error = expectMemoryError(
      await captureError(
        consolidate({
          projectId: env.projectId,
          root: env.root,
          dryRun: true,
          now: new Date('2026-12-24T12:10:00.000Z'),
          config: makeConfig(),
          fetchImpl: failingFetch,
          collectImpl: collectOnce(workItem('task_dry_err'))
        })
      ),
      'MODEL_HTTP_ERROR'
    )
    assert.match(error.message, /HTTP 502/)
    assert.deepEqual(loadWatermark(env.projectId, env.root), before)
    assert.equal(listNotes(env.projectId, env.root).length, 0)
    assert.equal(fs.existsSync(path.join(env.root, env.projectId, '.git')), false)
  })
})

test('openai-http validates model/baseUrl and accepts a full chat-completions URL', async () => {
  await withEnv(async (env) => {
    const calls: string[] = []
    const fetchImpl = (async (input: RequestInfo | URL) => {
      calls.push(typeof input === 'string' ? input : input.toString())
      return fakeResponse({ choices: [{ message: { content: '{"summary":"ok","actions":[]}' } }] })
    }) as typeof fetch

    const missingModel = expectMemoryError(
      await captureError(
        consolidate({
          projectId: env.projectId,
          root: env.root,
          dryRun: true,
          config: makeConfig({ model: '' }),
          fetchImpl,
          collectImpl: collectOnce(workItem('task_a'))
        })
      ),
      'INVALID_INPUT'
    )
    assert.match(missingModel.message, /Model/i)
    assert.equal(calls.length, 0)

    const missingBaseUrl = expectMemoryError(
      await captureError(
        consolidate({
          projectId: env.projectId,
          root: env.root,
          dryRun: true,
          config: makeConfig({ baseUrl: '   ' }),
          fetchImpl,
          collectImpl: collectOnce(workItem('task_b'))
        })
      ),
      'INVALID_INPUT'
    )
    assert.match(missingBaseUrl.message, /Base URL/i)
    assert.equal(calls.length, 0)

    for (const badBaseUrl of ['file:///etc/passwd', 'ftp://model.test/v1', 'javascript:alert(1)']) {
      const badProtocol = expectMemoryError(
        await captureError(
          consolidate({
            projectId: env.projectId,
            root: env.root,
            dryRun: true,
            config: makeConfig({ baseUrl: badBaseUrl }),
            fetchImpl,
            collectImpl: collectOnce(workItem('task_bad_protocol'))
          })
        ),
        'INVALID_INPUT'
      )
      assert.match(badProtocol.message, /http:\/\/ or https:\/\//i)
    }
    assert.equal(calls.length, 0)

    const result = await consolidate({
      projectId: env.projectId,
      root: env.root,
      dryRun: true,
      config: makeConfig({ baseUrl: 'http://model.test/v1/chat/completions' }),
      fetchImpl,
      collectImpl: collectOnce(workItem('task_c'))
    })
    assert.equal(result.status, 'preview')
    assert.deepEqual(calls, ['http://model.test/v1/chat/completions'])

    const arrayContentFetch = (async () =>
      fakeResponse({
        choices: [
          {
            message: {
              content: [{ type: 'text', text: '{"summary":"array content","actions":[]}' }]
            }
          }
        ]
      })) as typeof fetch
    const arrayResult = await consolidate({
      projectId: env.projectId,
      root: env.root,
      dryRun: true,
      config: makeConfig(),
      fetchImpl: arrayContentFetch,
      collectImpl: collectOnce(workItem('task_d'))
    })
    assert.equal(arrayResult.status, 'preview')
    assert.equal(arrayResult.summary, 'array content')
  })
})

// ---------------------------------------------------------------------------
// 8. Secrets

test('consolidate skips actions containing secrets without echoing them', async () => {
  await withEnv(async (env) => {
    const secret = 'sk-abcdefghijklmnopqrstuvwx123456'
    const reply = {
      summary: 'One secret skipped and one note added.',
      actions: [
        {
          action: 'add',
          title: 'API Setup',
          category: 'reference',
          description: `Call the gateway with ${secret}`,
          why: 'Because the endpoint needs it',
          how: 'Set the environment variable'
        },
        {
          action: 'add',
          title: 'Release Checklist',
          category: 'convention',
          description: 'Tag releases from main',
          why: 'Avoid unreviewed builds',
          how: 'Create an annotated tag on main'
        }
      ]
    }
    const { fetchImpl } = fakeChatFetch(JSON.stringify(reply))
    const result = await consolidate({
      projectId: env.projectId,
      root: env.root,
      now: new Date('2026-12-24T13:00:00.000Z'),
      config: makeConfig(),
      fetchImpl,
      collectImpl: collectOnce(workItem('task_secret'))
    })
    assert.equal(result.status, 'completed')
    assert.deepEqual(result.counts, { added: 1, updated: 0, deleted: 0, expired: 0, skipped: 1 })
    const skipped = result.actions.find((entry) => entry.status === 'skip')
    assert.ok(skipped)
    assert.equal(skipped.action, 'add')
    assert.equal(skipped.reason, 'secret-detected')
    assert.ok(!String(skipped.reason).includes(secret))
    assert.ok(!String(skipped.title ?? '').includes(secret))
    assert.ok(!JSON.stringify(result).includes(secret))
    const added = result.actions.find((entry) => entry.status === 'applied')
    assert.ok(added)
    assert.equal(added.title, 'Release Checklist')
    const notes = listNotes(env.projectId, env.root)
    assert.equal(notes.length, 1)
    assert.equal(notes[0].title, 'Release Checklist')
    assert.ok(!notes[0].content.includes(secret))
    assert.equal(getNote(env.projectId, 'api-setup', env.root), null)
    const watermark = loadWatermark(env.projectId, env.root)
    assert.equal(watermark.runs[0].skipped, 1)
    assert.equal(watermark.runs[0].added, 1)
  })
})

// ---------------------------------------------------------------------------
// 9. Oversized notes

test('consolidate skips oversized notes and still applies valid actions', async () => {
  await withEnv(async (env) => {
    const reply = {
      summary: 'Oversize skipped.',
      actions: [
        {
          action: 'add',
          title: 'Huge Process Note',
          category: 'reference',
          description: 'Too much content',
          why: 'Should be skipped',
          how: 'x'.repeat(20000)
        },
        {
          action: 'add',
          title: 'Merged Process Note',
          category: 'reference',
          description: 'Merged module note above the old 3 KB limit',
          why: 'Module aggregation needs a larger single-note budget',
          how: 'm'.repeat(5000)
        },
        {
          action: 'add',
          title: 'Small Process Note',
          category: 'reference',
          description: 'Fits comfortably',
          why: 'Useful and short',
          how: 'Follow the short process'
        }
      ]
    }
    const now = new Date('2026-12-24T14:00:00.000Z')
    const { fetchImpl } = fakeChatFetch(JSON.stringify(reply))
    const preview = await consolidate({
      projectId: env.projectId,
      root: env.root,
      now,
      dryRun: true,
      config: makeConfig(),
      fetchImpl,
      collectImpl: collectOnce(workItem('task_big'))
    })
    assert.equal(preview.status, 'preview')
    assert.deepEqual(preview.counts, { added: 2, updated: 0, deleted: 0, expired: 0, skipped: 1 })
    const previewSkipped = preview.actions.find((entry) => entry.status === 'skip')
    assert.ok(previewSkipped)
    assert.equal(previewSkipped.reason, 'note-too-large')
    assert.equal(previewSkipped.title, 'Huge Process Note')
    assert.equal(listNotes(env.projectId, env.root).length, 0)

    const { fetchImpl: applyFetch } = fakeChatFetch(JSON.stringify(reply))
    const applied = await consolidate({
      projectId: env.projectId,
      root: env.root,
      now,
      config: makeConfig(),
      fetchImpl: applyFetch,
      collectImpl: collectOnce(workItem('task_big'))
    })
    assert.equal(applied.status, 'completed')
    assert.deepEqual(applied.counts, { added: 2, updated: 0, deleted: 0, expired: 0, skipped: 1 })
    const skipped = applied.actions.find((entry) => entry.status === 'skip')
    assert.ok(skipped)
    assert.equal(skipped.reason, 'note-too-large')
    const notes = listNotes(env.projectId, env.root)
    assert.equal(notes.length, 2)
    assert.ok(notes.some((note) => note.title === 'Small Process Note'))
    assert.ok(notes.every((note) => Buffer.byteLength(note.content, 'utf8') <= 16384))
    const merged = getNote(env.projectId, 'merged-process-note', env.root)
    assert.ok(merged)
    assert.ok(Buffer.byteLength(merged.content ?? '', 'utf8') > 3072)
    assert.ok(Buffer.byteLength(merged.content ?? '', 'utf8') <= 16384)
    assert.equal(getNote(env.projectId, 'huge-process-note', env.root), null)
  })
})

// ---------------------------------------------------------------------------
// 10. 50 active note limit

test('consolidate enforces the 50 active note limit and counts planned deletes', async () => {
  await withEnv(async (env) => {
    const seedNow = new Date('2026-12-01T00:00:00.000Z')
    for (let i = 1; i <= 50; i++) {
      saveNote(
        env.projectId,
        {
          title: `Tiny Note ${i}`,
          category: 'reference',
          description: `Tiny description ${i}`,
          why: `Tiny why ${i}`,
          how: `Tiny how ${i}`
        },
        { root: env.root, now: seedNow, commit: false }
      )
    }
    assert.equal(listNotes(env.projectId, env.root).length, 50)

    const addReply = {
      summary: 'Limit hit.',
      actions: [
        {
          action: 'add',
          title: 'Overflow Note',
          category: 'reference',
          description: 'Should not fit',
          why: 'Too many notes already',
          how: 'Wait for space'
        }
      ]
    }
    const { fetchImpl } = fakeChatFetch(JSON.stringify(addReply))
    const now = new Date('2026-12-24T15:00:00.000Z')
    const blocked = await consolidate({
      projectId: env.projectId,
      root: env.root,
      now,
      config: makeConfig({ maxNotes: 50 }),
      fetchImpl,
      collectImpl: collectOnce(workItem('task_limit_1'))
    })
    assert.equal(blocked.status, 'completed')
    assert.deepEqual(blocked.counts, { added: 0, updated: 0, deleted: 0, expired: 0, skipped: 1 })
    assert.equal(blocked.actions[0].status, 'skip')
    assert.equal(blocked.actions[0].reason, 'limit-reached')
    assert.equal(blocked.actions[0].title, 'Overflow Note')
    assert.equal(blocked.commit, null)
    assert.equal(listNotes(env.projectId, env.root).length, 50)
    assert.equal(getNote(env.projectId, 'overflow-note', env.root), null)
    assert.equal(getHistory(env.projectId, 5, env.root).length, 0)

    const replaceReply = {
      summary: 'Replaced one note.',
      actions: [
        {
          action: 'add',
          title: 'Replacement Note',
          category: 'reference',
          description: 'Fits after the delete',
          why: 'Pre-scan sees the delete before the add',
          how: 'Add listed before delete still fits'
        },
        { action: 'delete', slug: 'tiny-note-1', reason: 'superseded by replacement note' }
      ]
    }
    const { fetchImpl: replaceFetch } = fakeChatFetch(JSON.stringify(replaceReply))
    const replaced = await consolidate({
      projectId: env.projectId,
      root: env.root,
      now: new Date('2026-12-24T15:05:00.000Z'),
      auditExisting: true,
      config: makeConfig({ maxNotes: 50 }),
      fetchImpl: replaceFetch,
      collectImpl: collectOnce(workItem('task_limit_2'))
    })
    assert.equal(replaced.status, 'completed')
    assert.deepEqual(replaced.counts, { added: 1, updated: 0, deleted: 1, expired: 0, skipped: 0 })
    assert.equal(getNote(env.projectId, 'tiny-note-1', env.root), null)
    assert.equal(getNote(env.projectId, 'replacement-note', env.root)?.title, 'Replacement Note')
    assert.equal(listNotes(env.projectId, env.root).length, 50)
    assert.equal(typeof replaced.commit, 'string')
    assert.ok(getRejected(env.projectId, env.root).some((entry) => entry.title === 'Tiny Note 1'))
  })
})

test('maxNotes 0 (default) lets consolidation add beyond 50 active notes', async () => {
  await withEnv(async (env) => {
    const seedNow = new Date('2026-12-01T00:00:00.000Z')
    for (let i = 1; i <= 55; i++) {
      saveNote(
        env.projectId,
        {
          title: `Seed Note ${i}`,
          category: 'reference',
          description: `Seed description ${i}`,
          why: `Seed why ${i}`,
          how: `Seed how ${i}`
        },
        { root: env.root, now: seedNow, commit: false }
      )
    }
    assert.equal(listNotes(env.projectId, env.root).length, 55)
    const reply = {
      summary: 'Added beyond the legacy 50-note cap.',
      actions: [
        {
          action: 'add',
          slug: 'fifty-sixth-note',
          title: '56th Note',
          category: 'reference',
          description: 'Allowed because maxNotes defaults to 0',
          why: 'No hard cap should block it',
          how: 'Keep adding with deduplication'
        }
      ]
    }
    const { fetchImpl } = fakeChatFetch(JSON.stringify(reply))
    const result = await consolidate({
      projectId: env.projectId,
      root: env.root,
      now: new Date('2026-12-24T15:10:00.000Z'),
      config: makeConfig({ maxNotes: 0 }),
      fetchImpl,
      collectImpl: collectOnce(workItem('task_unlimited_1'))
    })
    assert.equal(result.status, 'completed')
    assert.deepEqual(result.counts, { added: 1, updated: 0, deleted: 0, expired: 0, skipped: 0 })
    assert.equal(result.actions[0].status, 'applied')
    assert.equal(result.actions[0].reason, undefined)
    assert.equal(listNotes(env.projectId, env.root).length, 56)
    assert.equal(getNote(env.projectId, 'fifty-sixth-note', env.root)?.title, '56th Note')
  })
})

test('project maxNotes override wins over global maxNotes during consolidation', async () => {
  await withEnv(async (env) => {
    const seedNow = new Date('2026-12-01T00:00:00.000Z')
    for (let i = 1; i <= 30; i++) {
      saveNote(
        env.projectId,
        {
          title: `Override Seed ${i}`,
          category: 'reference',
          description: `Override description ${i}`,
          why: `Override why ${i}`,
          how: `Override how ${i}`
        },
        { root: env.root, now: seedNow, commit: false }
      )
    }
    const makeReply = (title: string) =>
      JSON.stringify({
        summary: 'Override check.',
        actions: [
          {
            action: 'add',
            slug: title.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
            title,
            category: 'reference',
            description: 'Override check description',
            why: 'Project override should win',
            how: 'Use the effective maxNotes'
          }
        ]
      })

    const { fetchImpl: blockedFetch } = fakeChatFetch(makeReply('Blocked By Global'))
    const blocked = await consolidate({
      projectId: env.projectId,
      root: env.root,
      now: new Date('2026-12-24T15:20:00.000Z'),
      config: makeConfig({ maxNotes: 20 }),
      projectMeta: { ...env.meta, maxNotes: null },
      fetchImpl: blockedFetch,
      collectImpl: collectOnce(workItem('task_override_global_block'))
    })
    assert.equal(blocked.actions[0].status, 'skip')
    assert.equal(blocked.actions[0].reason, 'limit-reached')
    assert.equal(listNotes(env.projectId, env.root).length, 30)

    const { fetchImpl: allowedFetch } = fakeChatFetch(makeReply('Allowed By Project Override'))
    const allowed = await consolidate({
      projectId: env.projectId,
      root: env.root,
      now: new Date('2026-12-24T15:21:00.000Z'),
      config: makeConfig({ maxNotes: 20 }),
      projectMeta: { ...env.meta, maxNotes: 0 },
      fetchImpl: allowedFetch,
      collectImpl: collectOnce(workItem('task_override_project_allow'))
    })
    assert.equal(allowed.status, 'completed')
    assert.deepEqual(allowed.counts, { added: 1, updated: 0, deleted: 0, expired: 0, skipped: 0 })
    assert.equal(allowed.actions[0].status, 'applied')
    assert.equal(listNotes(env.projectId, env.root).length, 31)
    assert.equal(getNote(env.projectId, 'allowed-by-project-override', env.root)?.title, 'Allowed By Project Override')

    const { fetchImpl: tightFetch } = fakeChatFetch(makeReply('Blocked By Project Override'))
    const tight = await consolidate({
      projectId: env.projectId,
      root: env.root,
      now: new Date('2026-12-24T15:22:00.000Z'),
      config: makeConfig({ maxNotes: 0 }),
      projectMeta: { ...env.meta, maxNotes: 20 },
      fetchImpl: tightFetch,
      collectImpl: collectOnce(workItem('task_override_project_block'))
    })
    assert.equal(tight.actions[0].status, 'skip')
    assert.equal(tight.actions[0].reason, 'limit-reached')
    assert.equal(listNotes(env.projectId, env.root).length, 31)
  })
})

// ---------------------------------------------------------------------------
// 11. Model discovery

test('probeModels reads OpenAI and Ollama model lists and reports clean failures', async () => {
  const openAiCalls: { url: string; headers: Record<string, string> }[] = []
  const openAiFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString()
    openAiCalls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> })
    if (url === 'https://gateway.test/v1/models') {
      return fakeResponse({ object: 'list', data: [{ id: 'gpt-a' }, { id: 'gpt-b' }, { id: 'gpt-a' }] })
    }
    return fakeResponse({ error: 'not found' }, 404)
  }) as typeof fetch
  const openAiModels = await probeModels('https://gateway.test/v1/', 'probe-key', openAiFetch)
  assert.deepEqual(openAiModels, ['gpt-a', 'gpt-b'])
  assert.equal(openAiCalls.length, 1)
  assert.equal(openAiCalls[0].url, 'https://gateway.test/v1/models')
  assert.equal(openAiCalls[0].headers.authorization, 'Bearer probe-key')

  const namedFetch = (async () =>
    fakeResponse({ models: [{ id: 'm1' }, { name: 'm2' }, 'm3', 'm2'] })) as typeof fetch
  assert.deepEqual(await probeModels('https://named.test/v1', undefined, namedFetch), [
    'm1',
    'm2',
    'm3'
  ])

  const arrayFetch = (async () => fakeResponse(['x', 'y', 'x'])) as typeof fetch
  assert.deepEqual(await probeModels('https://array.test/v1', undefined, arrayFetch), ['x', 'y'])

  const ollamaCalls: string[] = []
  const ollamaFetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString()
    ollamaCalls.push(url)
    if (url === 'http://ollama.test/v1/models') return fakeResponse({ error: 'not found' }, 404)
    if (url === 'http://ollama.test/api/tags') {
      return fakeResponse({
        models: [{ name: 'llama3:latest', model: 'llama3:latest' }, { model: 'qwen2:7b' }]
      })
    }
    throw new Error(`unexpected url ${url}`)
  }) as typeof fetch
  assert.deepEqual(await probeModels('http://ollama.test/v1', undefined, ollamaFetch), [
    'llama3:latest',
    'qwen2:7b'
  ])
  assert.deepEqual(ollamaCalls, ['http://ollama.test/v1/models', 'http://ollama.test/api/tags'])

  const portFetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString()
    if (url === 'http://127.0.0.1:11434/models') return fakeResponse({ error: 'not found' }, 404)
    if (url === 'http://127.0.0.1:11434/api/tags') {
      return fakeResponse({ models: [{ name: 'mistral:7b' }] })
    }
    throw new Error(`unexpected url ${url}`)
  }) as typeof fetch
  assert.deepEqual(await probeModels('http://127.0.0.1:11434', undefined, portFetch), ['mistral:7b'])

  const deadFetch = (async () => {
    throw new Error('ECONNREFUSED for key probe-secret-key')
  }) as typeof fetch
  const failed = expectMemoryError(
    await captureError(probeModels('https://dead.test/v1', 'probe-secret-key', deadFetch)),
    'MODEL_DISCOVERY_FAILED'
  )
  assert.match(failed.message, /Model discovery failed/)
  assert.ok(!failed.message.includes('probe-secret-key'))

  const empty = expectMemoryError(await captureError(probeModels('   ')), 'INVALID_INPUT')
  assert.match(empty.message, /Base URL is required/)

  for (const badBaseUrl of [
    'file:///etc/passwd',
    'ftp://gateway.test/v1',
    'javascript:alert(1)',
    'not a url'
  ]) {
    let fetched = false
    const badProtocol = expectMemoryError(
      await captureError(
        probeModels(badBaseUrl, 'probe-key', (async () => {
          fetched = true
          return fakeResponse({})
        }) as typeof fetch)
      ),
      'INVALID_INPUT'
    )
    assert.match(badProtocol.message, /http:\/\/ or https:\/\//i)
    assert.equal(fetched, false)
  }
})

test('discoverLocalGateways probes candidates concurrently, keeps order and ignores failures', async () => {
  const requested: string[] = []
  const calls: { url: string; headers: Record<string, string> }[] = []
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString()
    requested.push(url)
    calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> })
    if (url === 'http://a.test/v1/models') return fakeResponse({ data: [{ id: 'model-a' }] })
    if (url === 'http://c.test/v1/models') return fakeResponse({ data: [{ id: 'model-c' }] })
    if (url === 'http://b.test/v1/models') return fakeResponse({ error: 'boom' }, 500)
    throw new Error('connect ECONNREFUSED')
  }) as typeof fetch

  const gateways = await discoverLocalGateways({
    baseUrl: 'http://a.test/v1/',
    extra: ['http://b.test/v1', 'http://c.test/v1/', 'http://a.test/v1'],
    apiKey: 'gw-key',
    fetchImpl,
    timeoutMs: 500
  })
  assert.deepEqual(gateways, [
    { baseUrl: 'http://a.test/v1', models: ['model-a'] },
    { baseUrl: 'http://c.test/v1', models: ['model-c'] }
  ])
  for (const url of [
    'http://a.test/v1/models',
    'http://b.test/v1/models',
    'http://c.test/v1/models',
    'http://127.0.0.1:3425/v1/models',
    'http://127.0.0.1:11434/v1/models'
  ]) {
    assert.ok(requested.includes(url), `expected probe of ${url}`)
  }
  const authFor = (url: string): string | undefined =>
    calls.find((entry) => entry.url === url)?.headers.authorization
  // Only the exact origin of the configured baseUrl receives the saved key.
  assert.equal(authFor('http://a.test/v1/models'), 'Bearer gw-key')
  assert.equal(authFor('http://b.test/v1/models'), undefined)
  assert.equal(authFor('http://c.test/v1/models'), undefined)
  assert.equal(authFor('http://127.0.0.1:3425/v1/models'), undefined)
  assert.equal(authFor('http://127.0.0.1:11434/v1/models'), undefined)

  const fallbackCalls: { url: string; headers: Record<string, string> }[] = []
  const fallbackFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString()
    fallbackCalls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> })
    if (url === 'http://127.0.0.1:3425/v1/models') {
      return fakeResponse({ data: [{ id: 'local-a' }] })
    }
    if (url === 'http://127.0.0.1:11434/v1/models') {
      return fakeResponse({ data: [{ id: 'local-b' }] })
    }
    throw new Error('connect ECONNREFUSED')
  }) as typeof fetch
  const fallbackGateways = await discoverLocalGateways({
    baseUrl: 'http://127.0.0.1:3425/v1',
    apiKey: 'loop-key',
    fetchImpl: fallbackFetch,
    timeoutMs: 500
  })
  assert.deepEqual(fallbackGateways, [
    { baseUrl: 'http://127.0.0.1:3425/v1', models: ['local-a'] },
    { baseUrl: 'http://127.0.0.1:11434/v1', models: ['local-b'] }
  ])
  const fallbackAuthFor = (url: string): string | undefined =>
    fallbackCalls.find((entry) => entry.url === url)?.headers.authorization
  assert.equal(fallbackAuthFor('http://127.0.0.1:3425/v1/models'), 'Bearer loop-key')
  assert.equal(fallbackAuthFor('http://127.0.0.1:11434/v1/models'), undefined)

  const badProtocol = expectMemoryError(
    await captureError(discoverLocalGateways({ baseUrl: 'file:///etc/passwd', fetchImpl, timeoutMs: 500 })),
    'INVALID_INPUT'
  )
  assert.match(badProtocol.message, /http:\/\/ or https:\/\//i)

  const none = await discoverLocalGateways({ fetchImpl, timeoutMs: 500 })
  assert.deepEqual(none, [])
})

// ---------------------------------------------------------------------------
// 12. Agents and agent-cli

test('parseAgentModelsOutput handles JSON wrappers and text output', () => {
  const fromArray = parseAgentModelsOutput(
    JSON.stringify([
      { agent: 'kimi', models: [{ id: 'kimi-k2', name: 'Kimi K2' }, 'kimi-k2-turbo', { id: 'kimi-k2' }] },
      { agent: 'codex', models: ['gpt-5-codex'] }
    ])
  )
  assert.deepEqual(fromArray, [
    { agent: 'kimi', models: ['kimi-k2', 'kimi-k2-turbo'] },
    { agent: 'codex', models: ['gpt-5-codex'] }
  ])

  const fromSingle = parseAgentModelsOutput(
    JSON.stringify({ agent: 'claude', models: ['sonnet', 'opus'] })
  )
  assert.deepEqual(fromSingle, [])

  const fromAnthropicAgent = parseAgentModelsOutput(
    JSON.stringify([
      { agent: 'Claude-Agent-Teams', models: ['claude-opus-4'] },
      { agent: 'anthropic', models: ['claude-sonnet-4', 'opus'] },
      { agent: 'kimi', models: ['kimi-k2', 'claude-legacy', 'Anthropic/claude-3'] }
    ])
  )
  assert.deepEqual(fromAnthropicAgent, [{ agent: 'kimi', models: ['kimi-k2'] }])

  const fromResult = parseAgentModelsOutput(
    JSON.stringify({ ok: true, agent: 'kimi', result: { models: [{ id: 'm1' }, { id: 'm2' }] } })
  )
  assert.deepEqual(fromResult, [{ agent: 'kimi', models: ['m1', 'm2'] }])

  const fromResultAgent = parseAgentModelsOutput(
    JSON.stringify({ ok: true, result: { agent: 'codex', models: ['gpt-5-codex'] } })
  )
  assert.deepEqual(fromResultAgent, [{ agent: 'codex', models: ['gpt-5-codex'] }])

  const noAgent = parseAgentModelsOutput(JSON.stringify({ ok: true, result: { models: ['m1'] } }))
  assert.deepEqual(noAgent, [])

  const fromOrcaWrapper = parseAgentModelsOutput(
    JSON.stringify({
      ok: true,
      result: {
        agents: [
          { agent: 'kimi', models: ['kimi-k2'] },
          { agent: 'opencode', models: [{ id: 'anthropic/claude-sonnet-4' }] }
        ]
      }
    })
  )
  assert.deepEqual(fromOrcaWrapper, [
    { agent: 'kimi', models: ['kimi-k2'] },
    { agent: 'opencode', models: [] }
  ])

  const fromOrcaResultArray = parseAgentModelsOutput(
    JSON.stringify({
      id: 'cli-run',
      ok: true,
      result: [
        { agent: 'claude', models: [{ id: 'group/opus' }, { id: 'claude-fable-5[1m]' }] },
        { agent: 'codex', models: [{ id: 'gpt-5-codex' }, { id: 'anthropic/claude-sonnet-4' }] }
      ]
    })
  )
  assert.deepEqual(fromOrcaResultArray, [{ agent: 'codex', models: ['gpt-5-codex'] }])

  const emptyAgents = parseAgentModelsOutput(
    JSON.stringify([{ agent: '   ', models: ['x'] }, { agent: 'kimi', models: [] }])
  )
  assert.deepEqual(emptyAgents, [{ agent: 'kimi', models: [] }])

  const textOutput = [
    'claude',
    '  sonnet\tSonnet',
    '  claude-opus-4\tClaude Opus',
    'kimi',
    '\tkimi-k2-0905-preview\tKimi K2',
    '  kimi-k2-turbo-preview   Kimi K2 Turbo',
    '  Models:',
    '  kimi-k2-0905-preview',
    '  claude-legacy',
    'codex',
    '  gpt-5-codex',
    '  gpt-5-codex',
    'opencode',
    '  anthropic/claude-sonnet-4\tClaude Sonnet 4',
    '  opencode-go/deepseek-v4.1-flash\tDeepSeek Flash'
  ].join('\n')
  assert.deepEqual(parseAgentModelsOutput(textOutput), [
    { agent: 'kimi', models: ['kimi-k2-0905-preview', 'kimi-k2-turbo-preview'] },
    { agent: 'codex', models: ['gpt-5-codex'] },
    { agent: 'opencode', models: ['opencode-go/deepseek-v4.1-flash'] }
  ])

  assert.deepEqual(parseAgentModelsOutput(''), [])
  assert.deepEqual(parseAgentModelsOutput('   \n  '), [])
})

test('buildAgentCliArgs constructs kimi, codex and opencode invocations', () => {
  assert.deepEqual(buildAgentCliArgs('kimi', 'kimi-k2', 'PROMPT'), {
    command: 'kimi',
    args: ['-p', '--stdin', '--output-format', 'text', '-m', 'kimi-k2'],
    stdin: 'PROMPT'
  })
  const kimiNoModel = buildAgentCliArgs('kimi', '', 'PROMPT')
  assert.deepEqual(kimiNoModel.args, ['-p', '--stdin', '--output-format', 'text'])
  assert.equal(kimiNoModel.stdin, 'PROMPT')

  // codex receives the prompt on stdin via the trailing "-" prompt argument.
  assert.deepEqual(buildAgentCliArgs('codex', 'gpt-5-codex', 'PROMPT'), {
    command: 'codex',
    args: ['exec', '--skip-git-repo-check', '-m', 'gpt-5-codex', '-'],
    stdin: 'PROMPT'
  })
  const codexNoModel = buildAgentCliArgs('codex', '', 'PROMPT')
  assert.deepEqual(codexNoModel.args, ['exec', '--skip-git-repo-check', '-'])
  assert.equal(codexNoModel.stdin, 'PROMPT')
  assert.equal(codexNoModel.args.includes('PROMPT'), false)

  // opencode still takes the message as an argument, so the spawn layer must keep it out of cmd.exe.
  assert.deepEqual(buildAgentCliArgs('opencode', 'opencode-go/deepseek-v4.1-flash', 'PROMPT'), {
    command: 'opencode',
    args: ['run', '--model', 'opencode-go/deepseek-v4.1-flash', 'PROMPT'],
    promptInArgs: true
  })
  const opencodeNoModel = buildAgentCliArgs('opencode', '', 'PROMPT')
  assert.deepEqual(opencodeNoModel.args, ['run', 'PROMPT'])
  assert.equal(opencodeNoModel.promptInArgs, true)
  assert.equal(opencodeNoModel.stdin, undefined)

  for (const agent of ['aider', '', 'unknown']) {
    const error = expectMemoryError(
      captureThrow(() => buildAgentCliArgs(agent, 'm', 'p')),
      'INVALID_INPUT'
    )
    assert.match(error.message, /Unsupported agent CLI/)
  }
})

test('buildAgentCliArgs rejects unsafe or flag-like model names before any CLI call', () => {
  const badModels = [
    '-m',
    '--model',
    'bad model',
    'bad\nmodel',
    'bad\tmodel',
    'bad\u0000model',
    'a&b',
    'a|b',
    'a;b',
    'a<b',
    'a>b',
    'a^b',
    'a%b',
    'a!b',
    'a$b',
    'a`b`',
    'a"b',
    "a'b",
    'a(b)',
    'a{b}',
    'a[b]',
    'a\\b',
    '  gpt',
    'gpt  ',
    'a'.repeat(129)
  ]
  for (const agent of ['kimi', 'codex', 'opencode']) {
    for (const model of badModels) {
      const error = expectMemoryError(
        captureThrow(() => buildAgentCliArgs(agent, model, 'PROMPT')),
        'INVALID_INPUT'
      )
      assert.match(error.message, /Invalid Agent CLI model name/)
      assert.equal(error.message.includes('bad\nmodel'), false)
    }
  }
  for (const good of [
    'gpt-5-codex',
    'opencode-go/deepseek-v4.1-flash',
    'provider/model@v1:tag_x',
    'a'.repeat(128)
  ]) {
    assert.ok(buildAgentCliArgs('kimi', good, 'p').args.includes(good))
  }
  assert.equal(validateAgentModelName(''), '')
  assert.equal(validateAgentModelName(undefined), '')
})

test('resolveAgentCommand resolves Windows npm .cmd/.bat shims and only shells batch files', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'pmem-agent-cmd-'))
  try {
    const binOne = path.join(base, 'bin one')
    const binTwo = path.join(base, 'bin2')
    fs.mkdirSync(binOne, { recursive: true })
    fs.mkdirSync(binTwo, { recursive: true })
    const cmdPath = path.join(binOne, 'kimi.cmd')
    const batPath = path.join(binTwo, 'codex.bat')
    const exePath = path.join(binTwo, 'opencode.exe')
    const extensionless = path.join(binOne, 'opencode')
    fs.writeFileSync(cmdPath, '@echo off\r\n')
    fs.writeFileSync(batPath, '@echo off\r\n')
    fs.writeFileSync(exePath, 'MZ')
    fs.writeFileSync(extensionless, '#!/bin/sh\n')

    const envPath = `${binOne};${binTwo}`
    const windowsEnv = { PATH: envPath, PATHEXT: '.EXE;.CMD;.BAT' }
    assert.deepEqual(
      resolveAgentCommand('kimi', { platform: 'win32', env: windowsEnv }),
      { command: cmdPath, shell: true }
    )
    assert.deepEqual(
      resolveAgentCommand('codex', { platform: 'win32', env: { PATH: envPath } }),
      { command: batPath, shell: true }
    )
    // A real .exe wins over an extensionless shim and does not need a shell.
    assert.deepEqual(
      resolveAgentCommand('opencode', { platform: 'win32', env: windowsEnv }),
      { command: exePath, shell: false }
    )
    // Case-insensitive env keys and PATHEXT order are honored on Windows.
    assert.deepEqual(
      resolveAgentCommand('kimi', {
        platform: 'win32',
        env: { Path: envPath, Pathext: '.CMD;.EXE' }
      }),
      { command: cmdPath, shell: true }
    )
    // Explicit paths keep their extension semantics.
    assert.deepEqual(resolveAgentCommand(cmdPath, { platform: 'win32', env: {} }), {
      command: path.resolve(cmdPath),
      shell: true
    })
    assert.deepEqual(resolveAgentCommand(batPath, { platform: 'win32', env: {} }), {
      command: path.resolve(batPath),
      shell: true
    })
    assert.deepEqual(resolveAgentCommand(exePath, { platform: 'win32', env: {} }), {
      command: path.resolve(exePath),
      shell: false
    })
    // Missing commands stay bare so spawn reports the normal ENOENT failure.
    assert.deepEqual(resolveAgentCommand('missing-agent', { platform: 'win32', env: windowsEnv }), {
      command: 'missing-agent',
      shell: false
    })
    // Non-Windows platforms keep the original command untouched.
    assert.deepEqual(resolveAgentCommand('kimi', { platform: 'darwin', env: windowsEnv }), {
      command: 'kimi',
      shell: false
    })
    assert.deepEqual(resolveAgentCommand('kimi', { platform: 'linux', env: windowsEnv }), {
      command: 'kimi',
      shell: false
    })
  } finally {
    fs.rmSync(base, { recursive: true, force: true })
  }
})

test('assertSafeAgentSpawn refuses Windows .cmd/.bat shims for prompt arguments but allows stdin prompts', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'pmem-agent-spawn-'))
  try {
    const cmdPath = path.join(base, 'opencode.cmd')
    const exePath = path.join(base, 'opencode.exe')
    fs.writeFileSync(cmdPath, '@echo off\r\n')
    fs.writeFileSync(exePath, 'MZ')
    const cmdResolution = resolveAgentCommand(cmdPath, { platform: 'win32', env: {} })
    assert.equal(cmdResolution.shell, true)
    const error = expectMemoryError(
      captureThrow(() =>
        assertSafeAgentSpawn(
          cmdResolution,
          { args: ['run', 'PROMPT'], promptInArgs: true },
          { platform: 'win32' }
        )
      ),
      'AGENT_CLI_FAILED'
    )
    assert.match(error.message, /Refusing to run a Windows batch\/cmd/)
    assert.match(error.message, /stdin/)

    // Without an explicit flag, a missing stdin still means the prompt sits in argv.
    expectMemoryError(
      captureThrow(() =>
        assertSafeAgentSpawn(cmdResolution, { args: ['run', 'PROMPT'] }, { platform: 'win32' })
      ),
      'AGENT_CLI_FAILED'
    )

    // Prompts delivered over stdin are safe for npm-style .cmd/.bat shims.
    assertSafeAgentSpawn(
      cmdResolution,
      { args: ['exec', '--skip-git-repo-check', '-'], stdin: 'PROMPT' },
      { platform: 'win32' }
    )

    // Native executables bypass cmd.exe and may receive the prompt as an argument.
    const exeResolution = resolveAgentCommand(exePath, { platform: 'win32', env: {} })
    assert.equal(exeResolution.shell, false)
    assertSafeAgentSpawn(
      exeResolution,
      { args: ['run', 'PROMPT'], promptInArgs: true },
      { platform: 'win32' }
    )

    // Non-Windows platforms never need a shell for these invocations.
    assertSafeAgentSpawn(
      { command: 'opencode', shell: false },
      { args: ['run', 'PROMPT'], promptInArgs: true },
      { platform: 'darwin' }
    )
  } finally {
    fs.rmSync(base, { recursive: true, force: true })
  }
})

test('consolidate runs agent-cli mode through the injected runner and rejects non-zero exits', async () => {
  await withEnv(async (env) => {
    const calls: Parameters<AgentCliRunner['run']>[0][] = []
    const reply = {
      summary: 'Agent CLI added a note.',
      actions: [
        {
          action: 'add',
          title: 'Agent Note',
          category: 'reference',
          description: 'Written by the agent CLI',
          why: 'The CLI knows this convention',
          how: 'Follow the CLI guidance'
        }
      ]
    }
    const agentRunner: AgentCliRunner = {
      async run(input) {
        calls.push(input)
        return { stdout: JSON.stringify(reply), stderr: '', code: 0 }
      }
    }
    const now = new Date('2026-12-24T16:00:00.000Z')
    const result = await consolidate({
      projectId: env.projectId,
      root: env.root,
      now,
      config: makeConfig({
        mode: 'agent-cli',
        agent: 'kimi',
        model: 'kimi-k2',
        rules: 'AGENT RULES'
      }),
      agentRunner,
      collectImpl: collectOnce(workItem('task_agent'))
    })
    assert.equal(calls.length, 1)
    assert.equal(calls[0].command, 'kimi')
    assert.deepEqual(calls[0].args, ['-p', '--stdin', '--output-format', 'text', '-m', 'kimi-k2'])
    assert.equal(calls[0].cwd, env.meta.path)
    assert.equal(calls[0].timeoutMs, 10000)
    const prompt = calls[0].stdin ?? ''
    assert.match(prompt, /AGENT RULES/)
    assert.match(prompt, /task_agent/)
    assert.match(prompt, /\n---\n/)
    assert.equal(result.status, 'completed')
    assert.equal(result.mode, 'agent-cli')
    assert.equal(result.model, 'kimi/kimi-k2')
    assert.deepEqual(result.tokens, { prompt: 0, completion: 0, total: 0 })
    assert.deepEqual(result.counts, { added: 1, updated: 0, deleted: 0, expired: 0, skipped: 0 })
    assert.equal(result.summary, 'Agent CLI added a note.')
    const note = getNote(env.projectId, 'agent-note', env.root)
    assert.ok(note)
    assert.equal(note.source, 'auto')
    assert.equal(note.title, 'Agent Note')
    const watermark = loadWatermark(env.projectId, env.root)
    assert.equal(watermark.runs[0].mode, 'agent-cli')
    assert.equal(watermark.runs[0].model, 'kimi/kimi-k2')
    assert.deepEqual(watermark.runs[0].tokens, { prompt: 0, completion: 0, total: 0 })
    assert.equal(typeof result.commit, 'string')

    const failingRunner: AgentCliRunner = {
      async run(input) {
        calls.push(input)
        return { stdout: '', stderr: 'agent crashed', code: 2 }
      }
    }
    const failed = expectMemoryError(
      await captureError(
        consolidate({
          projectId: env.projectId,
          root: env.root,
          now: new Date('2026-12-24T16:05:00.000Z'),
          config: makeConfig({ mode: 'agent-cli', agent: 'codex', model: '', rules: 'AGENT RULES' }),
          agentRunner: failingRunner,
          collectImpl: collectOnce(workItem('task_agent_fail'))
        })
      ),
      'AGENT_CLI_FAILED'
    )
    assert.match(failed.message, /code 2/)
    assert.match(failed.message, /agent crashed/)
    assert.equal(calls[1].command, 'codex')
    assert.equal(calls[1].args.length, 3)
    assert.equal(calls[1].args[0], 'exec')
    assert.equal(calls[1].args[1], '--skip-git-repo-check')
    assert.equal(calls[1].args[2], '-')
    assert.match(calls[1].stdin ?? '', /task_agent_fail/)
    assert.equal(calls[1].args.includes('task_agent_fail'), false)
    const failWatermark = loadWatermark(env.projectId, env.root)
    assert.equal(failWatermark.runs[0].summary, 'Consolidation failed')
    assert.match(failWatermark.runs[0].error ?? '', /code 2/)

    const unsupported = expectMemoryError(
      await captureError(
        consolidate({
          projectId: env.projectId,
          root: env.root,
          dryRun: true,
          config: makeConfig({ mode: 'agent-cli', agent: 'aider', model: '' }),
          agentRunner: failingRunner,
          collectImpl: collectOnce(workItem('task_agent_unsupported'))
        })
      ),
      'INVALID_INPUT'
    )
    assert.match(unsupported.message, /Unsupported agent CLI/)
  })
})

test('consolidate agent-cli works with the default process runner and local CLI stubs', async () => {
  if (process.platform === 'win32') return
  await withEnv(async (env) => {
    const binDir = path.join(env.base, 'bin')
    fs.mkdirSync(binDir, { recursive: true })
    const kimiPath = path.join(binDir, 'kimi')
    const originalPath = process.env.PATH
    const reply = {
      summary: 'Default runner note',
      actions: [
        {
          action: 'add',
          title: 'Default Runner Note',
          category: 'reference',
          description: 'From the default agent runner',
          why: 'Exercises spawn, stdin and stdout pipes',
          how: 'Read stdin and print JSON'
        }
      ]
    }
    const writeKimi = (body: string): void => {
      fs.writeFileSync(kimiPath, body, { mode: 0o755 })
      fs.chmodSync(kimiPath, 0o755)
    }
    try {
      process.env.PATH = `${binDir}${path.delimiter}${originalPath ?? ''}`
      writeKimi(
        [
          '#!/bin/sh',
          'cat > /dev/null',
          `printf '%s\\n' '${JSON.stringify(reply)}'`,
          'exit 0',
          ''
        ].join('\n')
      )
      const result = await consolidate({
        projectId: env.projectId,
        root: env.root,
        now: new Date('2026-12-24T16:30:00.000Z'),
        config: makeConfig({ mode: 'agent-cli', agent: 'kimi', model: 'kimi-test' }),
        collectImpl: collectOnce(workItem('task_default_runner'))
      })
      assert.equal(result.status, 'completed')
      assert.equal(result.model, 'kimi/kimi-test')
      assert.equal(result.summary, 'Default runner note')
      assert.deepEqual(result.counts, { added: 1, updated: 0, deleted: 0, expired: 0, skipped: 0 })
      const note = getNote(env.projectId, 'default-runner-note', env.root)
      assert.ok(note)
      assert.equal(note.source, 'auto')
      assert.equal(note.title, 'Default Runner Note')

      writeKimi(['#!/bin/sh', 'cat > /dev/null', 'echo "default boom" >&2', 'exit 3', ''].join('\n'))
      const failed = expectMemoryError(
        await captureError(
          consolidate({
            projectId: env.projectId,
            root: env.root,
            now: new Date('2026-12-24T16:35:00.000Z'),
            config: makeConfig({ mode: 'agent-cli', agent: 'kimi', model: '' }),
            collectImpl: collectOnce(workItem('task_default_runner_fail'))
          })
        ),
        'AGENT_CLI_FAILED'
      )
      assert.match(failed.message, /code 3/)
      assert.match(failed.message, /default boom/)
      const watermark = loadWatermark(env.projectId, env.root)
      assert.equal(watermark.runs[0].summary, 'Consolidation failed')
      assert.match(watermark.runs[0].error ?? '', /code 3/)
    } finally {
      if (originalPath === undefined) delete process.env.PATH
      else process.env.PATH = originalPath
    }
  })
})

test('discoverAgentsAndModels detects installed CLIs and parses orca output', async () => {
  if (process.platform === 'win32') return
  await withEnv(async (env) => {
    const emptyBin = path.join(env.base, 'empty-bin')
    fs.mkdirSync(emptyBin, { recursive: true })
    const missing = await discoverAgentsAndModels({ env: { PATH: emptyBin }, timeoutMs: 3000 })
    assert.equal(missing.agents.length, 3)
    assert.ok(missing.agents.every((agent) => agent.installed === false))
    assert.deepEqual(missing.models, [])
    assert.ok(Array.isArray(missing.errors) && missing.errors.length > 0)
    assert.match(missing.discoveredAt ?? '', /^\d{4}-\d{2}-\d{2}T/)

    const binDir = path.join(env.base, 'bin')
    fs.mkdirSync(binDir, { recursive: true })
    const kimiPath = path.join(binDir, 'kimi')
    fs.writeFileSync(kimiPath, '#!/bin/sh\nexit 0\n', { mode: 0o755 })
    fs.chmodSync(kimiPath, 0o755)
    const orcaPath = path.join(binDir, 'orca')
    const writeOrca = (body: string): void => {
      fs.writeFileSync(orcaPath, body, { mode: 0o755 })
      fs.chmodSync(orcaPath, 0o755)
    }

    const jsonPayload = [
      { agent: 'claude', models: ['opus', 'sonnet', 'claude-sonnet-4'] },
      { agent: 'claude-agent-teams', models: [{ id: 'claude-opus-4' }] },
      { agent: 'kimi', models: [{ id: 'kimi-k2' }, { id: 'anthropic/claude-sonnet-4' }] },
      { agent: 'codex', models: ['gpt-5-codex'] }
    ]
    const jsonBody = [
      '#!/bin/sh',
      'if [ "$1" = "agent" ] && [ "$2" = "models" ] && [ "$3" = "--json" ]; then',
      `  printf '%s\\n' '${JSON.stringify(jsonPayload)}'`,
      '  exit 0',
      'fi',
      'exit 0',
      ''
    ].join('\n')
    writeOrca(jsonBody)
    const found = await discoverAgentsAndModels({ env: { PATH: binDir }, timeoutMs: 5000 })
    assert.equal(found.agents.find((agent) => agent.id === 'kimi')?.installed, true)
    assert.equal(found.agents.find((agent) => agent.id === 'kimi')?.path, kimiPath)
    assert.equal(found.agents.find((agent) => agent.id === 'codex')?.installed, false)
    assert.equal(found.agents.find((agent) => agent.id === 'opencode')?.installed, false)
    assert.deepEqual(found.models, [
      { agent: 'kimi', models: ['kimi-k2'] },
      { agent: 'codex', models: ['gpt-5-codex'] }
    ])
    assert.equal(found.models.some((group) => /claude|anthropic/i.test(group.agent)), false)
    assert.equal(
      found.models.some((group) => group.models.some((model) => /claude|anthropic/i.test(model))),
      false
    )
    assert.equal(found.errors, undefined)
    assert.match(found.discoveredAt ?? '', /^\d{4}-\d{2}-\d{2}T/)

    const textScript = [
      '#!/bin/sh',
      'if [ "$1" = "agent" ] && [ "$2" = "models" ]; then',
      '  if [ "$3" = "--json" ]; then',
      '    exit 1',
      '  fi',
      "  printf 'kimi\\n  kimi-k2-0905-preview   Kimi K2\\n  claude-legacy\\n  kimi-k2-turbo-preview\\nclaude\\n  sonnet\\tSonnet\\ncodex\\n  gpt-5-codex\\n  anthropic/claude-sonnet-4\\n'",
      '  exit 0',
      'fi',
      'exit 1',
      ''
    ].join('\n')
    writeOrca(textScript)
    const fallback = await discoverAgentsAndModels({ env: { PATH: binDir }, timeoutMs: 5000 })
    assert.deepEqual(fallback.models, [
      { agent: 'kimi', models: ['kimi-k2-0905-preview', 'kimi-k2-turbo-preview'] },
      { agent: 'codex', models: ['gpt-5-codex'] }
    ])
    assert.equal(fallback.errors, undefined)
  })
})

// ---------------------------------------------------------------------------
// 13. Existing notes and missing targets

test('consolidate lists existing notes in the prompt and skips missing update/delete targets', async () => {
  await withEnv(async (env) => {
    const seedNow = new Date('2026-12-01T00:00:00.000Z')
    const existing = saveNote(
      env.projectId,
      {
        title: 'Existing Note',
        category: 'reference',
        description: 'Original description',
        why: 'Original why',
        how: 'Original how'
      },
      { root: env.root, now: seedNow, commit: false }
    )
    assert.equal(existing.note.slug, 'existing-note')

    const reply = {
      summary: 'Updated one note; two targets missing.',
      actions: [
        { action: 'update', slug: 'existing-note', description: 'Updated description' },
        { action: 'update', slug: 'missing-update', why: 'No such note' },
        { action: 'delete', slug: 'missing-delete' }
      ]
    }
    const { fetchImpl, calls } = fakeChatFetch(JSON.stringify(reply), {
      prompt_tokens: 20,
      completion_tokens: 10,
      total_tokens: 30
    })
    const result = await consolidate({
      projectId: env.projectId,
      root: env.root,
      now: new Date('2026-12-24T17:00:00.000Z'),
      auditExisting: true,
      config: makeConfig(),
      fetchImpl,
      collectImpl: collectOnce(workItem('task_existing'))
    })
    assert.equal(calls.length, 2)
    const system = systemMessage(calls[0])
    assert.match(system, /existing-note/)
    assert.match(system, /Existing Note/)
    assert.match(system, /Original description/)
    assert.match(systemMessage(calls[1]), /auditExisting=true/)

    assert.equal(result.status, 'completed')
    assert.deepEqual(result.counts, { added: 0, updated: 1, deleted: 0, expired: 0, skipped: 2 })
    const appliedPlan = findPlan(result, 'update', 'applied')
    assert.ok(appliedPlan)
    assert.equal(appliedPlan.targetSlug, 'existing-note')
    assert.equal(appliedPlan.description, 'Updated description')
    assert.equal(appliedPlan.why, 'Original why')
    const missingUpdate = result.actions.find(
      (entry) => entry.action === 'update' && entry.status === 'skip' && entry.reason === 'not-found'
    )
    assert.ok(missingUpdate)
    assert.equal(missingUpdate.targetSlug, 'missing-update')
    const missingDelete = result.actions.find((entry) => entry.action === 'delete')
    assert.ok(missingDelete)
    assert.equal(missingDelete.status, 'skip')
    assert.equal(missingDelete.reason, 'not-found')
    assert.equal(missingDelete.targetSlug, 'missing-delete')

    const note = getNote(env.projectId, 'existing-note', env.root)
    assert.ok(note)
    assert.equal(note.title, 'Existing Note')
    assert.equal(note.category, 'reference')
    assert.equal(note.description, 'Updated description')
    assert.equal(note.why, 'Original why')
    assert.equal(note.how, 'Original how')
    assert.equal(note.historyCount, 0)
    assert.equal(typeof result.commit, 'string')
    const watermark = loadWatermark(env.projectId, env.root)
    assert.equal(watermark.runs[0].updated, 1)
    assert.equal(watermark.runs[0].skipped, 2)
    assert.deepEqual(watermark.processedIds, ['task_existing'])
  })
})

// ---------------------------------------------------------------------------
// Extra: action cap

test('consolidate caps model actions at 200 per run and skips the rest', async () => {
  await withEnv(async (env) => {
    const actions = Array.from({ length: 202 }, (_, index) => ({
      action: 'noop',
      reason: `nothing ${index + 1}`
    }))
    const { fetchImpl } = fakeChatFetch(
      JSON.stringify({ summary: 'Too many actions.', actions }),
      { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 }
    )
    const result = await consolidate({
      projectId: env.projectId,
      root: env.root,
      dryRun: true,
      now: new Date('2026-12-24T18:00:00.000Z'),
      config: makeConfig(),
      fetchImpl,
      collectImpl: collectOnce(workItem('task_cap'))
    })
    assert.equal(result.status, 'preview')
    assert.equal(result.actions.length, 202)
    assert.equal(result.actions.filter((entry) => entry.status === 'noop').length, 200)
    const capped = result.actions.filter((entry) => entry.status === 'skip')
    assert.equal(capped.length, 2)
    assert.ok(
      capped.every((entry) => entry.reason === 'Action limit reached (max 200 per run)'),
      JSON.stringify(capped.map((entry) => entry.reason))
    )
    assert.deepEqual(result.counts, { added: 0, updated: 0, deleted: 0, expired: 0, skipped: 2 })
  })
})

// ---------------------------------------------------------------------------
// Extra: execution overrides

test('consolidate merges project/execution overrides and clamps timeouts', async () => {
  await withEnv(async (env) => {
    const projectMeta: ProjectMeta = {
      ...env.meta,
      modelOverride: { mode: 'openai-http', model: 'project-model' }
    }
    const { fetchImpl, calls } = fakeChatFetch('{"summary":"override","actions":[]}')
    const preview = await consolidate({
      projectId: env.projectId,
      root: env.root,
      dryRun: true,
      now: new Date('2026-12-24T19:00:00.000Z'),
      config: makeConfig({ model: 'global-model', baseUrl: 'http://model.test/v1' }),
      projectMeta,
      executionOverride: { model: 'override-model' },
      fetchImpl,
      collectImpl: collectOnce(workItem('task_override_http'))
    })
    assert.equal(preview.status, 'preview')
    assert.equal(preview.mode, 'openai-http')
    assert.equal(preview.model, 'override-model')
    assert.equal(calls[0].body.model, 'override-model')

    const timeouts: number[] = []
    const agentRunner: AgentCliRunner = {
      async run(input) {
        timeouts.push(input.timeoutMs ?? 0)
        return { stdout: '{"summary":"cli","actions":[]}', code: 0 }
      }
    }
    const cliMeta: ProjectMeta = {
      ...env.meta,
      modelOverride: { mode: 'agent-cli', agent: 'codex', model: '' }
    }
    const low = await consolidate({
      projectId: env.projectId,
      root: env.root,
      dryRun: true,
      config: makeConfig({ mode: 'agent-cli', agent: 'kimi', model: 'global-model', timeoutMs: 1000 }),
      projectMeta: cliMeta,
      executionOverride: { timeoutMs: 1 },
      agentRunner,
      collectImpl: collectOnce(workItem('task_override_cli_low'))
    })
    assert.equal(low.mode, 'agent-cli')
    assert.equal(low.model, 'codex/default')
    assert.equal(timeouts[0], 10000)

    await consolidate({
      projectId: env.projectId,
      root: env.root,
      dryRun: true,
      config: makeConfig({ mode: 'agent-cli', agent: 'kimi', model: 'global-model' }),
      projectMeta: cliMeta,
      executionOverride: { timeoutMs: 9999999 },
      agentRunner,
      collectImpl: collectOnce(workItem('task_override_cli_high'))
    })
    assert.equal(timeouts[1], 7200000)
    assert.equal(resolveExecution(makeConfig({ timeoutMs: 60000 }), env.meta).timeoutMs, 120000)
    assert.equal(resolveExecution(makeConfig({ timeoutMs: 7200000 }), env.meta).timeoutMs, 7200000)
    assert.equal(
      resolveExecution(
        {
          ...makeConfig(),
          execution: { ...makeConfig().execution, timeoutMs: undefined as unknown as number }
        },
        env.meta
      ).timeoutMs,
      120000
    )

    const badMode = expectMemoryError(
      await captureError(
        consolidate({
          projectId: env.projectId,
          root: env.root,
          dryRun: true,
          config: makeConfig(),
          executionOverride: { mode: 'bogus' as unknown as 'openai-http' },
          fetchImpl,
          collectImpl: collectOnce(workItem('task_override_bad'))
        })
      ),
      'INVALID_INPUT'
    )
    assert.match(badMode.message, /Unsupported execution mode/)
    assert.equal(calls.length, 1)
  })
})

// ---------------------------------------------------------------------------
// Strict rules prompt, semantic add slugs and apply-selected preview plans

test('system prompt requires semantic add slugs and the strict anti-noise rules', () => {
  const prompt = buildSystemPrompt(DEFAULT_EXTRACTION_RULES, {
    existing: [],
    rejected: [],
    now: new Date('2026-03-01T00:00:00.000Z'),
    maxNotes: 50,
    maxNoteBytes: 16384
  })
  assert.match(prompt, /semantic English kebab-case/)
  assert.match(prompt, /sql-execution-boundary/)
  assert.match(prompt, /uat-nacos-sync-rule/)
  assert.match(prompt, /防错价值/)
  assert.match(prompt, /单次验收战报与统计数字/)
  assert.match(prompt, /瞬时环境运行状态快照/)
  assert.match(prompt, /DDL 补列/)
  assert.match(prompt, /绝大多数轮次的正常结果就是 noop/)
  assert.match(prompt, /源码\/文档可直接查到的单点细节/)
  assert.match(prompt, /1~2 条高层主题/)
  assert.match(prompt, /双向维护/)
})

test('add actions use model slugs, hash short CJK fallbacks and avoid slug collisions', async () => {
  await withEnv(async (env) => {
    const reply = {
      summary: 'Added three conventions.',
      actions: [
        {
          action: 'add',
          slug: 'SQL_Execution_Boundary',
          title: 'SQL 执行边界',
          category: 'convention',
          description: 'SQL 只在 execution 层执行',
          why: '避免跨层注入',
          how: 'Mapper 只能由 execution 服务调用'
        },
        {
          action: 'add',
          slug: 'sql-execution-boundary',
          title: 'SQL 执行边界（另一主题）',
          category: 'convention',
          description: '同 slug 的不同主题',
          why: '防止撞名覆盖',
          how: '自动避让到 -2'
        },
        {
          action: 'add',
          title: 'UAT 同步规则',
          category: 'convention',
          description: 'UAT 配置同步规则',
          why: '避免漏同步配置',
          how: '发布前执行同步脚本'
        }
      ]
    }
    const now = new Date('2026-03-02T10:00:00.000Z')
    const previewFetch = fakeChatFetch(JSON.stringify(reply), {
      prompt_tokens: 10,
      completion_tokens: 5,
      total_tokens: 15
    })
    const preview = await consolidate({
      projectId: env.projectId,
      root: env.root,
      dryRun: true,
      now,
      config: makeConfig(),
      fetchImpl: previewFetch.fetchImpl,
      collectImpl: collectOnce(workItem('task_slug_preview'))
    })
    assert.equal(preview.status, 'preview')
    assert.equal(preview.actions[0].slug, 'sql-execution-boundary')
    assert.equal(preview.actions[1].slug, 'sql-execution-boundary-2')
    assert.match(preview.actions[2].slug ?? '', /^uat-[0-9a-f]{6}$/)
    assert.equal(preview.actions[0].description, 'SQL 只在 execution 层执行')
    assert.equal(preview.actions[0].why, '避免跨层注入')
    assert.equal(preview.actions[0].how, 'Mapper 只能由 execution 服务调用')

    const applyFetch = fakeChatFetch(JSON.stringify(reply), {
      prompt_tokens: 10,
      completion_tokens: 5,
      total_tokens: 15
    })
    const applied = await consolidate({
      projectId: env.projectId,
      root: env.root,
      now: new Date('2026-03-02T10:05:00.000Z'),
      config: makeConfig(),
      fetchImpl: applyFetch.fetchImpl,
      collectImpl: collectOnce(workItem('task_slug_apply'))
    })
    assert.equal(applied.status, 'completed')
    const slugs = listNotes(env.projectId, env.root)
      .map((note) => note.slug)
      .sort()
    assert.equal(slugs.includes('sql-execution-boundary'), true)
    assert.equal(slugs.includes('sql-execution-boundary-2'), true)
    assert.equal(slugs.some((slug) => /^uat-[0-9a-f]{6}$/.test(slug)), true)
  })
})

test('preview carries full suggestion fields and applyConsolidationPlan applies only selected items without re-calling the model', async () => {
  await withEnv(async (env) => {
    const seedNow = new Date('2026-01-01T00:00:00.000Z')
    const keep = saveNote(
      env.projectId,
      {
        title: 'Keep convention',
        category: 'convention',
        description: 'Original description',
        why: 'Original why',
        how: 'Original how'
      },
      { root: env.root, now: seedNow, commit: false }
    )
    const removable = saveNote(
      env.projectId,
      {
        title: 'Remove me',
        category: 'temp',
        description: 'To be deleted',
        why: 'Cleanup',
        how: 'Delete it',
        expiresAt: '2026-02-01T00:00:00.000Z'
      },
      { root: env.root, now: seedNow, commit: false }
    )

    const reply = {
      summary: 'Preview with full details.',
      actions: [
        {
          action: 'add',
          slug: 'sql-execution-boundary',
          title: 'SQL 执行边界',
          category: 'convention',
          description: 'SQL 仅允许在 execution 层执行',
          why: '避免跨层注入与越权',
          how: '只在 execution 服务调用 Mapper',
          expiresAt: null
        },
        {
          action: 'update',
          slug: keep.note.slug,
          description: 'Updated description',
          why: 'Updated why',
          how: 'Updated how'
        },
        { action: 'delete', slug: removable.note.slug, reason: 'expired temporary switch' },
        { action: 'noop', reason: 'nothing else' }
      ]
    }
    const { fetchImpl, calls } = scriptedChatFetch([
      {
        content: JSON.stringify(reply),
        usage: { prompt_tokens: 40, completion_tokens: 20, total_tokens: 60 }
      },
      JSON.stringify({ summary: '', deletes: [], mergeGroups: [] })
    ])
    const preview = await consolidate({
      projectId: env.projectId,
      root: env.root,
      dryRun: true,
      auditExisting: true,
      now: new Date('2026-03-03T10:00:00.000Z'),
      config: makeConfig(),
      fetchImpl,
      collectImpl: collectOnce(workItem('task_apply_plan'))
    })
    assert.equal(calls.length, 2)
    assert.equal(preview.status, 'preview')
    assert.equal(preview.collectedIds?.includes('task_apply_plan'), true)
    const addPlan = preview.actions.find((entry) => entry.action === 'add')
    const updatePlan = preview.actions.find((entry) => entry.action === 'update')
    const deletePlan = preview.actions.find((entry) => entry.action === 'delete')
    assert.ok(addPlan)
    assert.ok(updatePlan)
    assert.ok(deletePlan)
    assert.equal(addPlan.slug, 'sql-execution-boundary')
    assert.equal(addPlan.category, 'convention')
    assert.equal(addPlan.description, 'SQL 仅允许在 execution 层执行')
    assert.equal(addPlan.why, '避免跨层注入与越权')
    assert.equal(addPlan.how, '只在 execution 服务调用 Mapper')
    assert.equal(updatePlan.description, 'Updated description')
    assert.equal(updatePlan.why, 'Updated why')
    assert.equal(updatePlan.how, 'Updated how')
    assert.equal(deletePlan.title, 'Remove me')
    assert.equal(deletePlan.category, 'temp')
    assert.equal(deletePlan.description, 'To be deleted')
    assert.equal(deletePlan.why, 'Cleanup')
    assert.equal(deletePlan.how, 'Delete it')
    assert.equal(deletePlan.expiresAt, '2026-02-01T00:00:00.000Z')
    assert.equal(deletePlan.reason, 'expired temporary switch')
    assert.deepEqual(preview.counts, { added: 1, updated: 1, deleted: 1, expired: 1, skipped: 0 })

    // Apply only the add + delete suggestions; the update stays untouched.
    const applied = await applyConsolidationPlan({
      projectId: env.projectId,
      root: env.root,
      now: new Date('2026-03-03T10:05:00.000Z'),
      plan: [addPlan, deletePlan],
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
    assert.equal(calls.length, 2)
    assert.equal(applied.status, 'completed')
    assert.equal(applied.dryRun, false)
    assert.deepEqual(applied.counts, { added: 1, updated: 0, deleted: 1, expired: 0, skipped: 0 })
    assert.deepEqual(applied.tokens, { prompt: 40, completion: 20, total: 60 })
    assert.equal(applied.model, preview.model)
    assert.equal(applied.mode, preview.mode)
    assert.equal(typeof applied.commit, 'string')
    assert.equal(getNote(env.projectId, 'sql-execution-boundary', env.root)?.why, '避免跨层注入与越权')
    assert.equal(getNote(env.projectId, removable.note.slug, env.root), null)
    const untouched = getNote(env.projectId, keep.note.slug, env.root)
    assert.equal(untouched?.description, 'Original description')
    assert.equal(untouched?.why, 'Original why')
    const history = getHistory(env.projectId, 5, env.root)
    assert.match(history[0].subject, /^consolidate: \+1 ~0 -1 !0$/)
    const watermark = loadWatermark(env.projectId, env.root)
    assert.equal(watermark.processedIds.includes('task_apply_plan'), true)
    assert.equal(watermark.runs[0].tokens.total, 60)
    assert.equal(watermark.runs[0].added, 1)
    assert.equal(watermark.runs[0].deleted, 1)
    assert.equal(watermark.runs[0].commit, applied.commit)
    assert.equal(watermark.lastCommit, applied.commit)

    const empty = expectMemoryError(
      await captureError(
        applyConsolidationPlan({
          projectId: env.projectId,
          root: env.root,
          plan: []
        })
      ),
      'INVALID_INPUT'
    )
    assert.match(empty.message, /No applicable plan actions selected/)
  })
})

// ---------------------------------------------------------------------------
// Global run history recording

test('consolidate records skipped zero-token global runs with preview and explicit triggers', async () => {
  await withEnv(async (env) => {
    const baseNow = new Date('2026-12-24T10:00:00.000Z')
    const previewStartedAt = Date.now()
    const preview = await consolidate({
      projectId: env.projectId,
      root: env.root,
      now: baseNow,
      dryRun: true,
      trigger: 'scheduled',
      config: makeConfig({ mode: 'agent-cli', agent: 'kimi', model: 'kimi-k2' }),
      collectImpl: collectOnce()
    })
    const previewFinishedAt = Date.now()
    assert.equal(preview.status, 'skipped')
    assert.equal(preview.dryRun, true)
    let runs = loadGlobalRuns(env.root)
    assert.equal(runs.length, 1)
    const previewRun = runs[0]
    assert.equal(previewRun.status, 'skipped')
    assert.equal(previewRun.trigger, 'preview')
    assert.equal(previewRun.mode, 'agent-cli')
    assert.equal(previewRun.model, 'kimi-k2')
    assert.equal(previewRun.agent, 'kimi')
    assert.equal(previewRun.projectId, env.projectId)
    assert.equal(previewRun.projectName, env.meta.name)
    // ranAt is the real execution start, not the injected logical clock.
    const previewRanAtMs = Date.parse(previewRun.ranAt)
    assert.ok(previewRanAtMs >= previewStartedAt)
    assert.ok(previewRanAtMs <= previewFinishedAt)
    assert.equal(previewRanAtMs, Date.parse(preview.ranAt))
    assert.deepEqual(previewRun.tokens, { prompt: 0, completion: 0, total: 0 })
    assert.deepEqual(previewRun.counts, { added: 0, updated: 0, deleted: 0, expired: 0, skipped: 0 })
    assert.equal(previewRun.collected, 0)
    assert.equal(previewRun.commit, null)
    assert.equal(previewRun.summary, 'No new work items; model call skipped.')
    assert.equal(previewRun.error, null)
    assert.equal(typeof previewRun.id, 'string')
    assert.ok(previewRun.id.length > 0)
    assert.equal(Number.isInteger(previewRun.durationMs), true)
    assert.ok(previewRun.durationMs >= 0)

    const manual = await consolidate({
      projectId: env.projectId,
      root: env.root,
      now: new Date('2026-12-24T10:05:00.000Z'),
      config: makeConfig(),
      collectImpl: collectOnce()
    })
    assert.equal(manual.status, 'skipped')
    const scheduled = await consolidate({
      projectId: env.projectId,
      root: env.root,
      now: new Date('2026-12-24T10:06:00.000Z'),
      trigger: 'scheduled',
      config: makeConfig(),
      collectImpl: collectOnce()
    })
    assert.equal(scheduled.status, 'skipped')
    const catchUp = await consolidate({
      projectId: env.projectId,
      root: env.root,
      now: new Date('2026-12-24T10:07:00.000Z'),
      trigger: 'catch-up',
      config: makeConfig(),
      collectImpl: collectOnce()
    })
    assert.equal(catchUp.status, 'skipped')
    const nonDryPreview = await consolidate({
      projectId: env.projectId,
      root: env.root,
      now: new Date('2026-12-24T10:08:00.000Z'),
      trigger: 'preview',
      config: makeConfig(),
      collectImpl: collectOnce()
    })
    assert.equal(nonDryPreview.status, 'skipped')

    runs = loadGlobalRuns(env.root)
    assert.equal(runs.length, 5)
    assert.deepEqual(runs.map((run) => run.trigger), [
      'manual',
      'catch-up',
      'scheduled',
      'manual',
      'preview'
    ])
    for (const run of runs) {
      assert.equal(run.status, 'skipped')
      assert.deepEqual(run.tokens, { prompt: 0, completion: 0, total: 0 })
      assert.deepEqual(run.counts, { added: 0, updated: 0, deleted: 0, expired: 0, skipped: 0 })
      assert.equal(run.collected, 0)
      assert.equal(run.commit, null)
      assert.equal(run.error, null)
    }

    // runs.json lives at the storage root, never in the project directory or Git.
    assert.equal(fs.existsSync(path.join(env.root, 'runs.json')), true)
    assert.equal(fs.existsSync(path.join(env.root, env.projectId, 'runs.json')), false)
    assert.equal(fs.existsSync(path.join(env.root, env.projectId, '.git')), false)

    // Non-dry skipped runs still update the local watermark.
    const watermark = loadWatermark(env.projectId, env.root)
    assert.equal(watermark.runs.length, 4)
    assert.equal(watermark.runs[0].skippedReason, 'no-new-items')
  })
})

test('consolidate records completed and preview global runs with exact HTTP tokens', async () => {
  await withEnv(async (env) => {
    const reply = {
      summary: 'Added one note.',
      actions: [
        {
          action: 'add',
          title: 'Global Run Note',
          category: 'reference',
          description: 'Recorded in global runs',
          why: 'Proves global history works',
          how: 'Check runs.json after consolidating'
        }
      ]
    }
    const { fetchImpl, calls } = fakeChatFetch(JSON.stringify(reply), {
      prompt_tokens: 100,
      completion_tokens: 25,
      total_tokens: 125
    })
    const previewStartedAt = Date.now()
    const preview = await consolidate({
      projectId: env.projectId,
      root: env.root,
      now: new Date('2026-12-24T11:00:00.000Z'),
      dryRun: true,
      trigger: 'scheduled',
      config: makeConfig(),
      fetchImpl,
      collectImpl: collectOnce(workItem('task_global_preview'))
    })
    const previewFinishedAt = Date.now()
    assert.equal(preview.status, 'preview')
    let runs = loadGlobalRuns(env.root)
    assert.equal(runs.length, 1)
    const previewRun = runs[0]
    assert.equal(previewRun.status, 'preview')
    assert.equal(previewRun.trigger, 'preview')
    assert.equal(previewRun.mode, 'openai-http')
    assert.equal(previewRun.model, 'test-model')
    assert.equal(previewRun.agent, undefined)
    const previewRanAtMs = Date.parse(previewRun.ranAt)
    assert.ok(previewRanAtMs >= previewStartedAt)
    assert.ok(previewRanAtMs <= previewFinishedAt)
    assert.deepEqual(previewRun.tokens, { prompt: 100, completion: 25, total: 125 })
    assert.deepEqual(previewRun.counts, { added: 1, updated: 0, deleted: 0, expired: 0, skipped: 0 })
    assert.equal(previewRun.collected, 1)
    assert.equal(previewRun.commit, null)
    assert.equal(previewRun.summary, 'Added one note.')
    assert.equal(previewRun.error, null)
    assert.equal(Number.isInteger(previewRun.durationMs), true)
    assert.ok(previewRun.durationMs >= 0)

    const completedStartedAt = Date.now()
    const completed = await consolidate({
      projectId: env.projectId,
      root: env.root,
      now: new Date('2026-12-24T11:10:00.000Z'),
      config: makeConfig(),
      fetchImpl,
      collectImpl: collectOnce(workItem('task_global_done'))
    })
    const completedFinishedAt = Date.now()
    assert.equal(completed.status, 'completed')
    runs = loadGlobalRuns(env.root)
    assert.equal(runs.length, 2)
    const doneRun = runs[0]
    assert.equal(doneRun.status, 'completed')
    assert.equal(doneRun.trigger, 'manual')
    assert.equal(doneRun.mode, 'openai-http')
    assert.equal(doneRun.model, 'test-model')
    assert.equal(doneRun.agent, undefined)
    const doneRanAtMs = Date.parse(doneRun.ranAt)
    assert.ok(doneRanAtMs >= completedStartedAt)
    assert.ok(doneRanAtMs <= completedFinishedAt)
    assert.ok(doneRanAtMs >= previewRanAtMs)
    assert.deepEqual(doneRun.tokens, { prompt: 100, completion: 25, total: 125 })
    assert.deepEqual(doneRun.counts, { added: 1, updated: 0, deleted: 0, expired: 0, skipped: 0 })
    assert.equal(doneRun.collected, 1)
    assert.equal(doneRun.commit, completed.commit)
    assert.equal(doneRun.summary, 'Added one note.')
    assert.equal(doneRun.error, null)
    assert.equal(runs[1].trigger, 'preview')
    assert.equal(calls.length, 2)
    assert.equal(fs.existsSync(path.join(env.root, 'runs.json')), true)
    assert.equal(fs.existsSync(path.join(env.root, env.projectId, 'runs.json')), false)
    assert.equal(fs.existsSync(path.join(env.root, env.projectId, '.git')), true)
  })
})

test('consolidate records agent-cli global runs with null tokens and agent fields', async () => {
  await withEnv(async (env) => {
    const reply = {
      summary: 'CLI note.',
      actions: [
        {
          action: 'add',
          title: 'CLI Run Note',
          category: 'reference',
          description: 'Written through agent cli',
          why: 'Exercises CLI global history',
          how: 'Run the injected agent runner'
        }
      ]
    }
    const agentRunner: AgentCliRunner = {
      async run() {
        return { stdout: JSON.stringify(reply), stderr: '', code: 0 }
      }
    }
    const preview = await consolidate({
      projectId: env.projectId,
      root: env.root,
      dryRun: true,
      now: new Date('2026-12-24T12:00:00.000Z'),
      config: makeConfig({ mode: 'agent-cli', agent: 'kimi', model: 'kimi-k2' }),
      agentRunner,
      collectImpl: collectOnce(workItem('task_cli_preview'))
    })
    assert.equal(preview.status, 'preview')
    assert.equal(preview.model, 'kimi/kimi-k2')
    let runs = loadGlobalRuns(env.root)
    assert.equal(runs.length, 1)
    assert.equal(runs[0].status, 'preview')
    assert.equal(runs[0].trigger, 'preview')
    assert.equal(runs[0].mode, 'agent-cli')
    assert.equal(runs[0].model, 'kimi-k2')
    assert.equal(runs[0].agent, 'kimi')
    assert.equal(runs[0].tokens, null)
    assert.deepEqual(runs[0].counts, { added: 1, updated: 0, deleted: 0, expired: 0, skipped: 0 })
    assert.equal(runs[0].collected, 1)
    assert.equal(runs[0].commit, null)

    const completed = await consolidate({
      projectId: env.projectId,
      root: env.root,
      now: new Date('2026-12-24T12:05:00.000Z'),
      trigger: 'scheduled',
      config: makeConfig({ mode: 'agent-cli', agent: 'kimi', model: '' }),
      agentRunner,
      collectImpl: collectOnce(workItem('task_cli_done'))
    })
    assert.equal(completed.status, 'completed')
    assert.equal(completed.model, 'kimi/default')
    runs = loadGlobalRuns(env.root)
    assert.equal(runs.length, 2)
    assert.equal(runs[0].status, 'completed')
    assert.equal(runs[0].trigger, 'scheduled')
    assert.equal(runs[0].mode, 'agent-cli')
    assert.equal(runs[0].model, 'default')
    assert.equal(runs[0].agent, 'kimi')
    assert.equal(runs[0].tokens, null)
    assert.equal(runs[0].commit, completed.commit)
    assert.deepEqual(runs[0].counts, { added: 1, updated: 0, deleted: 0, expired: 0, skipped: 0 })

    const failingRunner: AgentCliRunner = {
      async run() {
        return { stdout: '', stderr: 'cli exploded', code: 3 }
      }
    }
    const failed = expectMemoryError(
      await captureError(
        consolidate({
          projectId: env.projectId,
          root: env.root,
          now: new Date('2026-12-24T12:10:00.000Z'),
          trigger: 'catch-up',
          config: makeConfig({ mode: 'agent-cli', agent: 'codex', model: 'codex-model' }),
          agentRunner: failingRunner,
          collectImpl: collectOnce(workItem('task_cli_fail'))
        })
      ),
      'AGENT_CLI_FAILED'
    )
    assert.match(failed.message, /code 3/)
    runs = loadGlobalRuns(env.root)
    assert.equal(runs.length, 3)
    assert.equal(runs[0].status, 'error')
    assert.equal(runs[0].trigger, 'catch-up')
    assert.equal(runs[0].mode, 'agent-cli')
    assert.equal(runs[0].model, 'codex-model')
    assert.equal(runs[0].agent, 'codex')
    assert.equal(runs[0].tokens, null)
    assert.equal(runs[0].collected, 1)
    assert.equal(runs[0].commit, null)
    assert.equal(runs[0].summary, 'Consolidation failed')
    assert.match(runs[0].error ?? '', /cli exploded/)
    assert.deepEqual(runs[0].counts, { added: 0, updated: 0, deleted: 0, expired: 0, skipped: 0 })
  })
})

test('consolidate records error global runs with scrubbed messages and tokens collected so far', async () => {
  await withEnv(async (env) => {
    const apiKey = 'global-run-secret-key-123456'
    const failingFetch = (async () => fakeResponse(`server exploded for ${apiKey}`, 500)) as typeof fetch
    const err = expectMemoryError(
      await captureError(
        consolidate({
          projectId: env.projectId,
          root: env.root,
          now: new Date('2026-12-24T13:00:00.000Z'),
          trigger: 'scheduled',
          config: makeConfig(),
          apiKey,
          fetchImpl: failingFetch,
          collectImpl: collectOnce(workItem('task_global_err_1'))
        })
      ),
      'MODEL_HTTP_ERROR'
    )
    assert.match(err.message, /HTTP 500/)
    let runs = loadGlobalRuns(env.root)
    assert.equal(runs.length, 1)
    const httpErrorRun = runs[0]
    assert.equal(httpErrorRun.status, 'error')
    assert.equal(httpErrorRun.trigger, 'scheduled')
    assert.equal(httpErrorRun.mode, 'openai-http')
    assert.equal(httpErrorRun.model, 'test-model')
    assert.equal(httpErrorRun.agent, undefined)
    assert.deepEqual(httpErrorRun.tokens, { prompt: 0, completion: 0, total: 0 })
    assert.equal(httpErrorRun.collected, 1)
    assert.equal(httpErrorRun.commit, null)
    assert.equal(httpErrorRun.summary, 'Consolidation failed')
    assert.match(httpErrorRun.error ?? '', /HTTP 500/)
    assert.ok(!(httpErrorRun.error ?? '').includes(apiKey))
    assert.ok(!(httpErrorRun.error ?? '').includes('global-run-secret-key'))
    assert.deepEqual(httpErrorRun.counts, { added: 0, updated: 0, deleted: 0, expired: 0, skipped: 0 })

    // HTTP response received but the model output is unusable: tokensSoFar is retained.
    const invalidFetch = (async () =>
      fakeResponse({
        choices: [{ message: { content: 'not json at all' } }],
        usage: { prompt_tokens: 7, completion_tokens: 3, total_tokens: 10 }
      })) as typeof fetch
    expectMemoryError(
      await captureError(
        consolidate({
          projectId: env.projectId,
          root: env.root,
          now: new Date('2026-12-24T13:05:00.000Z'),
          config: makeConfig(),
          fetchImpl: invalidFetch,
          collectImpl: collectOnce(workItem('task_global_err_2'))
        })
      ),
      'INVALID_MODEL_OUTPUT'
    )
    runs = loadGlobalRuns(env.root)
    assert.equal(runs.length, 2)
    assert.equal(runs[0].status, 'error')
    assert.equal(runs[0].trigger, 'manual')
    assert.deepEqual(runs[0].tokens, { prompt: 7, completion: 3, total: 10 })
    assert.equal(runs[0].collected, 1)

    // Dry-run failures record a preview-triggered error run but leave the watermark untouched.
    const watermarkBefore = loadWatermark(env.projectId, env.root)
    const dryFetch = (async () => fakeResponse('boom', 502)) as typeof fetch
    expectMemoryError(
      await captureError(
        consolidate({
          projectId: env.projectId,
          root: env.root,
          dryRun: true,
          now: new Date('2026-12-24T13:10:00.000Z'),
          trigger: 'scheduled',
          config: makeConfig(),
          fetchImpl: dryFetch,
          collectImpl: collectOnce(workItem('task_global_dry_err'))
        })
      ),
      'MODEL_HTTP_ERROR'
    )
    runs = loadGlobalRuns(env.root)
    assert.equal(runs.length, 3)
    assert.equal(runs[0].status, 'error')
    assert.equal(runs[0].trigger, 'preview')
    assert.deepEqual(runs[0].tokens, { prompt: 0, completion: 0, total: 0 })
    assert.match(runs[0].error ?? '', /HTTP 502/)
    assert.deepEqual(loadWatermark(env.projectId, env.root), watermarkBefore)

    // Collect-stage failures are recorded without escaping the history hook.
    const collectError = expectMemoryError(
      await captureError(
        consolidate({
          projectId: env.projectId,
          root: env.root,
          now: new Date('2026-12-24T13:15:00.000Z'),
          config: makeConfig(),
          collectImpl: async () => {
            throw new Error('collector exploded')
          }
        })
      ),
      'CONSOLIDATION_FAILED'
    )
    assert.match(collectError.message, /collector exploded/)
    runs = loadGlobalRuns(env.root)
    assert.equal(runs.length, 4)
    assert.equal(runs[0].status, 'error')
    assert.equal(runs[0].trigger, 'manual')
    assert.equal(runs[0].collected, 0)
    assert.deepEqual(runs[0].tokens, { prompt: 0, completion: 0, total: 0 })
    assert.match(runs[0].error ?? '', /collector exploded/)

    // A MemoryError from collect keeps its code and is still recorded.
    const collectMemory = expectMemoryError(
      await captureError(
        consolidate({
          projectId: env.projectId,
          root: env.root,
          now: new Date('2026-12-24T13:20:00.000Z'),
          config: makeConfig(),
          collectImpl: async () => {
            throw new MemoryError('COLLECT_FAILED', 'collector said no')
          }
        })
      ),
      'COLLECT_FAILED'
    )
    assert.match(collectMemory.message, /collector said no/)
    runs = loadGlobalRuns(env.root)
    assert.equal(runs.length, 5)
    assert.equal(runs[0].status, 'error')
    assert.match(runs[0].error ?? '', /collector said no/)
  })
})

test('applyConsolidationPlan does not append a duplicate global run record', async () => {
  await withEnv(async (env) => {
    const reply = {
      summary: 'Preview to apply.',
      actions: [
        {
          action: 'add',
          title: 'Applied Plan Note',
          category: 'reference',
          description: 'Applies a preview plan',
          why: 'Checks duplicate recording',
          how: 'Apply the selected preview action'
        }
      ]
    }
    const { fetchImpl } = fakeChatFetch(JSON.stringify(reply), {
      prompt_tokens: 11,
      completion_tokens: 4,
      total_tokens: 15
    })
    const preview = await consolidate({
      projectId: env.projectId,
      root: env.root,
      dryRun: true,
      now: new Date('2026-12-24T14:00:00.000Z'),
      config: makeConfig(),
      fetchImpl,
      collectImpl: collectOnce(workItem('task_apply_global'))
    })
    assert.equal(preview.status, 'preview')
    const addPlan = preview.actions.find((entry) => entry.action === 'add')
    assert.ok(addPlan)
    let runs = loadGlobalRuns(env.root)
    assert.equal(runs.length, 1)
    assert.equal(runs[0].status, 'preview')

    const applied = await applyConsolidationPlan({
      projectId: env.projectId,
      root: env.root,
      now: new Date('2026-12-24T14:05:00.000Z'),
      plan: [addPlan],
      context: {
        ranAt: preview.ranAt,
        model: preview.model,
        mode: preview.mode,
        tokens: preview.tokens,
        summary: preview.summary,
        collected: preview.collected,
        collectedIds: preview.collectedIds
      }
    })
    assert.equal(applied.status, 'completed')
    runs = loadGlobalRuns(env.root)
    assert.equal(runs.length, 1)
    assert.equal(runs[0].status, 'preview')
    assert.equal(runs[0].ranAt, preview.ranAt)
    const notes = listNotes(env.projectId, env.root)
    assert.equal(notes.length, 1)
    assert.equal(notes[0].title, 'Applied Plan Note')
  })
})

// ---------------------------------------------------------------------------
// Existing-memory audit (scheduled default, explicit preview and apply)

test('scheduled consolidation audits existing notes and auto-applies compliant deletes by default', async () => {
  await withEnv(async (env) => {
    const seedNow = new Date('2026-12-01T00:00:00.000Z')
    saveNote(
      env.projectId,
      {
        slug: 'polluted-note',
        title: '验收批次 2026-12-01 OP-123 产物',
        category: 'reference',
        description: '验收产物路径 /tmp/report 与统计数字',
        why: 'Lane 3 验收战报，测试 12 项全过',
        how: '按 OP-123 / EXP-456 清单复核'
      },
      { root: env.root, now: seedNow, commit: false }
    )
    saveNote(
      env.projectId,
      {
        slug: 'healthy-note',
        title: 'SQL execution boundary',
        category: 'convention',
        description: 'SQL only lives in the execution layer',
        why: 'Prevents cross-layer injection',
        how: 'Keep mappers free of SQL strings'
      },
      { root: env.root, now: seedNow, commit: false }
    )

    const prompts: { system: string; user: string }[] = []
    const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}'))
      prompts.push({
        system: String(body.messages?.[0]?.content ?? ''),
        user: String(body.messages?.[1]?.content ?? '')
      })
      return fakeResponse({
        choices: [
          {
            message: {
              content: JSON.stringify({
                summary: 'Auto-applied audit cleanup.',
                deletes: [
                  { slug: 'polluted-note', reason: 'acceptance batch pollution' }
                ],
                mergeGroups: []
              })
            }
          }
        ],
        usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 }
      })
    }) as typeof fetch

    const scheduled = await consolidate({
      projectId: env.projectId,
      root: env.root,
      now: new Date('2026-12-24T03:00:00.000Z'),
      trigger: 'scheduled',
      config: makeConfig({ timeoutMs: 120000 }),
      fetchImpl,
      collectImpl: collectOnce()
    })
    assert.equal(scheduled.status, 'completed')
    assert.equal(scheduled.dryRun, false)
    assert.equal(scheduled.auditExisting, true)
    assert.equal(scheduled.collected, 0)
    assert.deepEqual(scheduled.counts, { added: 0, updated: 0, deleted: 1, expired: 0, skipped: 0 })
    assert.equal(scheduled.previewId, undefined)
    assert.equal(typeof scheduled.commit, 'string')
    assert.equal(prompts.length, 1)
    assert.match(prompts[0].system, /auditExisting=true/)
    assert.match(prompts[0].system, /polluted-note/)
    assert.match(prompts[0].system, /healthy-note/)
    assert.match(prompts[0].system, /acceptance batches/)
    assert.match(prompts[0].system, /OP\.\.\., EXP\.\.\., FC\.\.\., TC-\.\.\./)
    assert.match(prompts[0].system, /artifact\/report paths/)
    assert.match(prompts[0].user, /Mode: existing-memory audit/)
    assert.match(prompts[0].user, /Existing notes under audit: 2/)
    assert.match(prompts[0].user, /Audit the existing notes/)

    assert.equal(getNote(env.projectId, 'polluted-note', env.root), null)
    assert.equal(
      getNote(env.projectId, 'healthy-note', env.root)?.description,
      'SQL only lives in the execution layer'
    )
    assert.ok(
      getRejected(env.projectId, env.root).some((entry) => entry.title.includes('验收批次')),
      'audit deletes must record a rejected fingerprint by default'
    )
    const trash = listTrash(env.projectId, env.root, new Date('2026-12-24T03:00:00.000Z'))
    assert.equal(trash.length, 1)
    assert.equal(trash[0].slug, 'polluted-note')
    assert.equal(trash[0].reason, 'acceptance batch pollution')
    assert.equal(trash[0].trigger, 'audit')
    assert.equal(trash[0].deletedAt, '2026-12-24T03:00:00.000Z')
    assert.equal(trash[0].expiresAt, '2026-12-31T03:00:00.000Z')

    assert.equal(loadConsolidateJob(env.projectId, env.root), null)
    const runs = loadGlobalRuns(env.root)
    assert.equal(runs.length, 1)
    assert.equal(runs[0].trigger, 'scheduled')
    assert.equal(runs[0].status, 'completed')
    assert.equal(runs[0].auditExisting, true)
    assert.equal(runs[0].summary, 'Auto-applied audit cleanup.')
    assert.equal(runs[0].commit, scheduled.commit)
    const watermark = loadWatermark(env.projectId, env.root)
    assert.equal(watermark.runs[0].auditExisting, true)
    assert.equal(watermark.runs[0].dryRun, undefined)
    assert.equal(watermark.lastConsolidatedAt, '2026-12-24T03:00:00.000Z')

    // Realtime debounce still stays incremental: zero new items skip the model call.
    const debounce = await consolidate({
      projectId: env.projectId,
      root: env.root,
      now: new Date('2026-12-24T10:00:00.000Z'),
      trigger: 'debounce',
      config: makeConfig({ timeoutMs: 120000 }),
      fetchImpl,
      collectImpl: collectOnce()
    })
    assert.equal(debounce.status, 'skipped')
    assert.equal(prompts.length, 1)
    const allRuns = loadGlobalRuns(env.root)
    assert.equal(allRuns[0].trigger, 'debounce')
    assert.equal(allRuns[0].status, 'skipped')
    assert.equal(allRuns[0].auditExisting, undefined)
  })
})

test('scheduled and catch-up audits fall back to a preview only when auditAutoDelete is explicitly false', async () => {
  await withEnv(async (env) => {
    saveNote(
      env.projectId,
      {
        slug: 'old-polluted-note',
        title: 'Old polluted note',
        category: 'reference',
        description: 'Polluted description',
        why: 'Old why',
        how: 'Old how'
      },
      { root: env.root, now: new Date('2026-12-01T00:00:00.000Z'), commit: false }
    )
    saveNote(
      env.projectId,
      {
        slug: 'old-healthy-note',
        title: 'Old healthy note',
        category: 'reference',
        description: 'Healthy description',
        why: 'Healthy why',
        how: 'Healthy how'
      },
      { root: env.root, now: new Date('2026-12-01T00:00:00.000Z'), commit: false }
    )
    const { fetchImpl: scheduledFetch } = scriptedChatFetch([
      JSON.stringify({
        summary: 'Preview cleanup only.',
        deletes: [],
        mergeGroups: [
          {
            targetSlug: 'old-healthy-note',
            sourceSlugs: ['old-polluted-note'],
            goal: 'merge the polluted duplicate into the healthy canonical note'
          }
        ]
      }),
      JSON.stringify({
        action: 'update',
        slug: 'old-healthy-note',
        title: 'Old healthy note',
        category: 'reference',
        description: 'Updated only in preview',
        why: 'Healthy why',
        how: 'Healthy how',
        expiresAt: null,
        reason: 'merged duplicate into old-healthy-note'
      })
    ])
    const scheduled = await consolidate({
      projectId: env.projectId,
      root: env.root,
      now: new Date('2026-12-24T03:00:00.000Z'),
      trigger: 'scheduled',
      config: makeConfig({ timeoutMs: 120000, auditAutoDelete: false }),
      fetchImpl: scheduledFetch,
      collectImpl: collectOnce()
    })
    assert.equal(scheduled.status, 'preview')
    assert.equal(scheduled.dryRun, true)
    assert.equal(scheduled.auditExisting, true)
    assert.deepEqual(scheduled.counts, { added: 0, updated: 1, deleted: 1, expired: 0, skipped: 0 })
    assert.ok(scheduled.previewId)
    assert.ok(getNote(env.projectId, 'old-polluted-note', env.root))
    assert.equal(
      getNote(env.projectId, 'old-healthy-note', env.root)?.description,
      'Healthy description'
    )
    const persistedJob = loadConsolidateJob(env.projectId, env.root)
    assert.ok(persistedJob)
    assert.equal(persistedJob?.previewId, scheduled.previewId)
    assert.equal(persistedJob?.result?.status, 'preview')
    let runs = loadGlobalRuns(env.root)
    assert.equal(runs[0].trigger, 'scheduled')
    assert.equal(runs[0].status, 'preview')
    assert.equal(runs[0].auditExisting, true)
    let watermark = loadWatermark(env.projectId, env.root)
    assert.equal(watermark.runs[0].dryRun, true)

    const { fetchImpl: catchUpFetch } = scriptedChatFetch([
      JSON.stringify({
        summary: 'Catch-up preview only.',
        deletes: [{ slug: 'old-polluted-note', reason: 'polluted' }],
        mergeGroups: []
      })
    ])
    const catchUp = await consolidate({
      projectId: env.projectId,
      root: env.root,
      now: new Date('2026-12-24T04:00:00.000Z'),
      trigger: 'catch-up',
      config: makeConfig({ timeoutMs: 120000, auditAutoDelete: false }),
      fetchImpl: catchUpFetch,
      collectImpl: collectOnce()
    })
    assert.equal(catchUp.status, 'preview')
    assert.equal(catchUp.dryRun, true)
    assert.equal(catchUp.auditExisting, true)
    assert.ok(getNote(env.projectId, 'old-polluted-note', env.root))
    runs = loadGlobalRuns(env.root)
    assert.equal(runs[0].trigger, 'catch-up')
    assert.equal(runs[0].status, 'preview')
    assert.equal(runs[0].auditExisting, true)
    watermark = loadWatermark(env.projectId, env.root)
    assert.equal(watermark.lastConsolidatedAt, '2026-12-24T04:00:00.000Z')
    assert.equal(watermark.runs[0].dryRun, true)
  })
})

test('catch-up triggers default to auto-applying merges and compliant deletes', async () => {
  await withEnv(async (env) => {
    const seedNow = new Date('2026-12-01T00:00:00.000Z')
    saveNote(
      env.projectId,
      {
        slug: 'old-polluted-note',
        title: 'Old polluted note',
        category: 'reference',
        description: 'Polluted description',
        why: 'Old why',
        how: 'Old how'
      },
      { root: env.root, now: seedNow, commit: false }
    )
    saveNote(
      env.projectId,
      {
        slug: 'old-healthy-note',
        title: 'Old healthy note',
        category: 'reference',
        description: 'Healthy description',
        why: 'Healthy why',
        how: 'Healthy how'
      },
      { root: env.root, now: seedNow, commit: false }
    )
    const { fetchImpl, calls } = scriptedChatFetch([
      JSON.stringify({
        summary: 'Catch-up audit auto-applied.',
        deletes: [],
        mergeGroups: [
          {
            targetSlug: 'old-healthy-note',
            sourceSlugs: ['old-polluted-note'],
            goal: 'merge the old duplicate into the canonical note'
          }
        ]
      }),
      JSON.stringify({
        action: 'update',
        slug: 'old-healthy-note',
        title: 'Old healthy note',
        category: 'reference',
        description: 'Updated by catch-up audit',
        why: 'Healthy why',
        how: 'Healthy how',
        expiresAt: null,
        reason: 'merged old-polluted-note into old-healthy-note'
      })
    ])
    const result = await consolidate({
      projectId: env.projectId,
      root: env.root,
      now: new Date('2026-12-24T03:30:00.000Z'),
      trigger: 'catch-up',
      config: makeConfig(),
      fetchImpl,
      collectImpl: collectOnce()
    })
    assert.equal(calls.length, 2)
    assert.equal(result.status, 'completed')
    assert.equal(result.dryRun, false)
    assert.equal(result.auditExisting, true)
    assert.deepEqual(result.counts, { added: 0, updated: 1, deleted: 1, expired: 0, skipped: 0 })
    assert.equal(typeof result.commit, 'string')
    assert.match(systemMessage(calls[0]), /auditExisting=true/)
    assert.match(systemMessage(calls[1]), /Merge output contract/)
    assert.equal(getNote(env.projectId, 'old-polluted-note', env.root), null)
    assert.equal(
      getNote(env.projectId, 'old-healthy-note', env.root)?.description,
      'Updated by catch-up audit'
    )
    const trash = listTrash(env.projectId, env.root, new Date('2026-12-24T03:30:00.000Z'))
    assert.equal(trash.length, 1)
    assert.equal(trash[0].slug, 'old-polluted-note')
    assert.equal(trash[0].reason, 'merged into old-healthy-note')
    assert.equal(trash[0].trigger, 'audit')
    const runs = loadGlobalRuns(env.root)
    assert.equal(runs[0].trigger, 'catch-up')
    assert.equal(runs[0].status, 'completed')
    assert.equal(runs[0].auditExisting, true)
    assert.equal(loadConsolidateJob(env.projectId, env.root), null)
  })
})

test('auditExisting dry run previews existing-memory cleanup and applies the selected plan', async () => {
  await withEnv(async (env) => {
    saveNote(
      env.projectId,
      {
        slug: 'polluted-note',
        title: '验收批次 2026-12-01 产物',
        category: 'reference',
        description: '验收产物报告',
        why: '一次性验收战报',
        how: '删除该污染条目'
      },
      { root: env.root, now: new Date('2026-12-01T00:00:00.000Z'), commit: false }
    )
    const reply = {
      summary: 'Audit found one polluted note.',
      deletes: [{ slug: 'polluted-note', reason: 'acceptance report pollution' }],
      mergeGroups: []
    }
    const { fetchImpl } = fakeChatFetch(JSON.stringify(reply), {
      prompt_tokens: 80,
      completion_tokens: 12,
      total_tokens: 92
    })
    const preview = await consolidate({
      projectId: env.projectId,
      root: env.root,
      dryRun: true,
      auditExisting: true,
      now: new Date('2026-12-24T15:00:00.000Z'),
      config: makeConfig({ timeoutMs: 120000 }),
      fetchImpl,
      collectImpl: collectOnce()
    })
    assert.equal(preview.status, 'preview')
    assert.equal(preview.auditExisting, true)
    assert.equal(preview.collected, 0)
    assert.equal(preview.actions.length, 1)
    assert.equal(preview.actions[0].action, 'delete')
    assert.equal(preview.actions[0].status, 'apply')
    assert.ok(getNote(env.projectId, 'polluted-note', env.root), 'dry run must not delete notes')
    let runs = loadGlobalRuns(env.root)
    assert.equal(runs.length, 1)
    assert.equal(runs[0].status, 'preview')
    assert.equal(runs[0].auditExisting, true)

    const applied = await applyConsolidationPlan({
      projectId: env.projectId,
      root: env.root,
      now: new Date('2026-12-24T15:05:00.000Z'),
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
    assert.equal(applied.status, 'completed')
    assert.equal(applied.auditExisting, true)
    assert.deepEqual(applied.counts, { added: 0, updated: 0, deleted: 1, expired: 0, skipped: 0 })
    assert.equal(getNote(env.projectId, 'polluted-note', env.root), null)
    assert.equal(getRejected(env.projectId, env.root).length, 1)
    const watermark = loadWatermark(env.projectId, env.root)
    assert.equal(watermark.runs[0].auditExisting, true)
    runs = loadGlobalRuns(env.root)
    assert.equal(runs.length, 1)
  })
})

// ---------------------------------------------------------------------------
// Audit delete safety valves and commit failures

test('audit deletes enforce non-empty reasons and temp protection without a count cap (recent notes allowed)', async () => {
  await withEnv(async (env) => {
    const old = new Date('2026-12-01T00:00:00.000Z')
    for (let i = 1; i <= 7; i++) {
      saveNote(
        env.projectId,
        {
          slug: `old-note-${i}`,
          title: `Old Note ${i}`,
          category: 'reference',
          description: `Old description ${i}`,
          why: 'Old why',
          how: 'Old how'
        },
        { root: env.root, now: old, commit: false }
      )
    }
    saveNote(
      env.projectId,
      {
        slug: 'temp-future',
        title: 'Future Temp',
        category: 'temp',
        description: 'Not expired yet',
        why: 'Temporary gate',
        how: 'Wait until expiry',
        expiresAt: '2027-01-01T00:00:00.000Z'
      },
      { root: env.root, now: old, commit: false }
    )
    saveNote(
      env.projectId,
      {
        slug: 'recent-note',
        title: 'Recent Note',
        category: 'reference',
        description: 'Updated yesterday',
        why: 'Fresh note',
        how: 'Keep it'
      },
      { root: env.root, now: new Date('2026-12-23T12:00:00.000Z'), commit: false }
    )
    saveNote(
      env.projectId,
      {
        slug: 'old-no-reason',
        title: 'No Reason Note',
        category: 'reference',
        description: 'Delete without reason',
        why: 'Old why',
        how: 'Old how'
      },
      { root: env.root, now: old, commit: false }
    )
    assert.equal(listNotes(env.projectId, env.root).length, 10)

    const reply = {
      summary: 'Audit cleanup with safety skips.',
      deletes: [
        { slug: 'temp-future', reason: 'cleanup' },
        { slug: 'recent-note', reason: 'cleanup' },
        { slug: 'old-no-reason' },
        { slug: 'old-note-1', reason: 'polluted 1' },
        { slug: 'old-note-2', reason: 'polluted 2' },
        { slug: 'old-note-3', reason: 'polluted 3' }
      ],
      mergeGroups: []
    }
    const { fetchImpl } = fakeChatFetch(JSON.stringify(reply))
    const result = await consolidate({
      projectId: env.projectId,
      root: env.root,
      now: new Date('2026-12-24T04:00:00.000Z'),
      trigger: 'scheduled',
      config: makeConfig(),
      fetchImpl,
      collectImpl: collectOnce()
    })
    assert.equal(result.status, 'completed')
    assert.equal(result.auditExisting, true)
    assert.deepEqual(result.counts, { added: 0, updated: 0, deleted: 4, expired: 0, skipped: 2 })
    assert.equal(result.actions[0].status, 'skip')
    assert.equal(result.actions[0].reason, 'protected-temp')
    assert.equal(result.actions[1].status, 'applied')
    assert.equal(result.actions[1].reason, 'cleanup')
    assert.equal(result.actions[2].reason, 'missing-reason')
    assert.equal(result.actions[3].status, 'applied')
    assert.equal(result.actions[3].reason, 'polluted 1')
    assert.equal(result.actions[4].status, 'applied')
    assert.equal(result.actions[4].reason, 'polluted 2')
    assert.equal(result.actions[5].status, 'applied')
    assert.equal(result.actions[5].reason, 'polluted 3')
    assert.ok(getNote(env.projectId, 'temp-future', env.root))
    assert.equal(getNote(env.projectId, 'recent-note', env.root), null)
    assert.ok(getNote(env.projectId, 'old-no-reason', env.root))
    assert.equal(getNote(env.projectId, 'old-note-1', env.root), null)
    assert.equal(getNote(env.projectId, 'old-note-2', env.root), null)
    assert.equal(getNote(env.projectId, 'old-note-3', env.root), null)
    const rejected = getRejected(env.projectId, env.root)
    assert.equal(rejected.length, 4)
    assert.deepEqual(
      rejected.map((entry) => entry.title).sort(),
      ['Old Note 1', 'Old Note 2', 'Old Note 3', 'Recent Note']
    )
    const trash = listTrash(env.projectId, env.root, new Date('2026-12-24T04:00:00.000Z'))
    assert.deepEqual(trash.map((entry) => entry.slug).sort(), [
      'old-note-1',
      'old-note-2',
      'old-note-3',
      'recent-note'
    ])
    assert.ok(trash.every((entry) => entry.trigger === 'audit'))
  })
})

test('a single audit run deletes more than 5 compliant notes into the 7-day trash', async () => {
  await withEnv(async (env) => {
    const old = new Date('2026-12-01T00:00:00.000Z')
    for (let i = 1; i <= 12; i++) {
      saveNote(
        env.projectId,
        {
          slug: `bulk-${i}`,
          title: `Bulk Note ${i}`,
          category: 'reference',
          description: `Bulk description ${i}`,
          why: 'Old why',
          how: 'Old how'
        },
        { root: env.root, now: old, commit: false }
      )
    }
    saveNote(
      env.projectId,
      {
        slug: 'temp-future',
        title: 'Future Temp',
        category: 'temp',
        description: 'Not expired yet',
        why: 'Temporary gate',
        how: 'Wait until expiry',
        expiresAt: '2027-01-01T00:00:00.000Z'
      },
      { root: env.root, now: old, commit: false }
    )
    assert.equal(listNotes(env.projectId, env.root).length, 13)

    const now = new Date('2026-12-24T07:00:00.000Z')
    const deletes = [
      { slug: 'temp-future', reason: 'cleanup' },
      ...Array.from({ length: 12 }, (_, index) => ({
        slug: `bulk-${index + 1}`,
        reason: `bulk cleanup ${index + 1}`
      }))
    ]
    const { fetchImpl } = fakeChatFetch(
      JSON.stringify({ summary: 'Bulk audit cleanup.', deletes, mergeGroups: [] })
    )
    const result = await consolidate({
      projectId: env.projectId,
      root: env.root,
      now,
      trigger: 'scheduled',
      config: makeConfig(),
      fetchImpl,
      collectImpl: collectOnce()
    })
    assert.equal(result.status, 'completed')
    assert.equal(result.auditExisting, true)
    assert.deepEqual(result.counts, { added: 0, updated: 0, deleted: 12, expired: 0, skipped: 1 })
    assert.equal(result.actions[0].status, 'skip')
    assert.equal(result.actions[0].reason, 'protected-temp')
    assert.ok(result.actions.slice(1).every((entry) => entry.status === 'applied'))
    assert.equal(getNote(env.projectId, 'temp-future', env.root)?.slug, 'temp-future')
    assert.equal(listNotes(env.projectId, env.root).length, 1)
    const trash = listTrash(env.projectId, env.root, now)
    assert.equal(trash.length, 12)
    assert.equal(trash.filter((entry) => entry.trigger === 'audit').length, 12)
    assert.ok(trash.every((entry) => entry.expiresAt === '2026-12-31T07:00:00.000Z'))
    assert.ok(trash.every((entry) => /^bulk cleanup \d+$/.test(entry.reason)))
    assert.equal(getRejected(env.projectId, env.root).length, 12)
    const history = getHistory(env.projectId, 5, env.root)
    assert.equal(history[0].subject, 'consolidate: +0 ~0 -12 !0')
  })
})

// ---------------------------------------------------------------------------
// Two-stage existing-memory audit (thin global planning + per-group local merge)

test('two-stage audit stage 1 only sends the thin index and never why/how bodies', async () => {
  await withEnv(async (env) => {
    seedNote(env, 'thin-index-note', {
      title: 'Thin Index Note',
      description: `description-prefix-${'d'.repeat(220)}-DESCRIPTION-TAIL`,
      why: 'WHY_BODY_SECRET_MARKER',
      how: 'HOW_BODY_SECRET_MARKER'
    })
    const { fetchImpl, calls } = scriptedChatFetch([
      JSON.stringify({ summary: 'Everything healthy.', deletes: [], mergeGroups: [] })
    ])
    const result = await consolidate({
      projectId: env.projectId,
      root: env.root,
      dryRun: true,
      auditExisting: true,
      now: new Date('2026-12-24T15:00:00.000Z'),
      config: makeConfig(),
      fetchImpl,
      collectImpl: collectOnce()
    })
    assert.equal(result.status, 'preview')
    assert.equal(calls.length, 1)
    const system = systemMessage(calls[0])
    const user = userMessage(calls[0])
    assert.match(system, /thin-index-note/)
    assert.match(system, /Thin Index Note/)
    assert.ok(system.includes('description-prefix-'))
    assert.ok(system.includes('…'))
    assert.equal(system.includes('DESCRIPTION-TAIL'), false)
    assert.equal(system.includes('WHY_BODY_SECRET_MARKER'), false)
    assert.equal(system.includes('HOW_BODY_SECRET_MARKER'), false)
    assert.equal(user.includes('WHY_BODY_SECRET_MARKER'), false)
    assert.equal(user.includes('HOW_BODY_SECRET_MARKER'), false)
    assert.match(system, /slug: thin-index-note \| category: reference \| title: Thin Index Note \| description: /)
    assert.match(system, /\| expiresAt: null/)
    assert.match(user, /Existing notes under audit: 1/)
  })
})

test('two-stage audit merges each group locally, soft-deletes sources into trash, sums tokens and commits once', async () => {
  await withEnv(async (env) => {
    seedNote(env, 'auth-boundary', {
      title: 'Auth boundary',
      category: 'convention',
      description: 'Canonical auth boundary rule',
      why: 'CANONICAL_WHY',
      how: 'CANONICAL_HOW'
    })
    seedNote(env, 'auth-boundary-dup', {
      title: 'Auth duplicate one',
      category: 'convention',
      description: 'Duplicate auth rule one',
      why: 'DUP1_WHY',
      how: 'DUP1_HOW'
    })
    seedNote(env, 'auth-boundary-dup-2', {
      title: 'Auth duplicate two',
      category: 'convention',
      description: 'Duplicate auth rule two',
      why: 'DUP2_WHY',
      how: 'DUP2_HOW'
    })
    seedNote(env, 'polluted-log', {
      title: 'One-off bug fix log 2026-12-01',
      description: 'Polluted bug log',
      why: 'Polluted why',
      how: 'Polluted how'
    })
    const now = new Date('2026-12-24T03:00:00.000Z')
    const { fetchImpl, calls } = scriptedChatFetch([
      {
        content: JSON.stringify({
          summary: 'Audit planned one delete and one merge.',
          deletes: [{ slug: 'polluted-log', reason: 'one-off bug-fix log' }],
          mergeGroups: [
            {
              targetSlug: 'auth-boundary',
              sourceSlugs: ['auth-boundary-dup', 'auth-boundary-dup-2'],
              goal: 'merge auth boundary duplicates into one canonical rule'
            }
          ]
        }),
        usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 }
      },
      {
        content: JSON.stringify({
          action: 'update',
          slug: 'auth-boundary',
          title: 'Auth boundary rules',
          category: 'convention',
          description: 'Merged auth boundary rule',
          why: 'Merged why avoiding duplicate mistakes',
          how: 'Merged how keeping CANONICAL_HOW and DUP1_HOW',
          expiresAt: null,
          reason: 'merged 3 auth notes'
        }),
        usage: { prompt_tokens: 200, completion_tokens: 40, total_tokens: 240 }
      }
    ])
    const result = await consolidate({
      projectId: env.projectId,
      root: env.root,
      now,
      trigger: 'scheduled',
      config: makeConfig(),
      fetchImpl,
      collectImpl: collectOnce()
    })
    assert.equal(calls.length, 2)
    const stage1System = systemMessage(calls[0])
    assert.match(stage1System, /auditExisting=true/)
    assert.equal(stage1System.includes('CANONICAL_WHY'), false)
    assert.equal(stage1System.includes('DUP1_HOW'), false)
    const mergeSystem = systemMessage(calls[1])
    const mergeUser = userMessage(calls[1])
    assert.match(mergeSystem, /Merge output contract/)
    assert.match(mergeSystem, /auth-boundary/)
    assert.ok(mergeUser.includes('CANONICAL_WHY'))
    assert.ok(mergeUser.includes('CANONICAL_HOW'))
    assert.ok(mergeUser.includes('DUP1_WHY'))
    assert.ok(mergeUser.includes('DUP1_HOW'))
    assert.ok(mergeUser.includes('DUP2_WHY'))
    assert.ok(mergeUser.includes('DUP2_HOW'))

    assert.equal(result.status, 'completed')
    assert.equal(result.auditExisting, true)
    assert.deepEqual(result.counts, { added: 0, updated: 1, deleted: 3, expired: 0, skipped: 0 })
    assert.deepEqual(result.tokens, { prompt: 300, completion: 60, total: 360 })
    const target = getNote(env.projectId, 'auth-boundary', env.root)
    assert.equal(target?.title, 'Auth boundary rules')
    assert.equal(target?.description, 'Merged auth boundary rule')
    assert.equal(target?.why, 'Merged why avoiding duplicate mistakes')
    assert.equal(target?.how, 'Merged how keeping CANONICAL_HOW and DUP1_HOW')
    assert.equal(getNote(env.projectId, 'auth-boundary-dup', env.root), null)
    assert.equal(getNote(env.projectId, 'auth-boundary-dup-2', env.root), null)
    assert.equal(getNote(env.projectId, 'polluted-log', env.root), null)

    const trash = listTrash(env.projectId, env.root, now)
    assert.equal(trash.length, 3)
    const bySlug = new Map(trash.map((entry) => [entry.slug, entry]))
    assert.equal(bySlug.get('polluted-log')?.reason, 'one-off bug-fix log')
    assert.equal(bySlug.get('auth-boundary-dup')?.reason, 'merged into auth-boundary')
    assert.equal(bySlug.get('auth-boundary-dup-2')?.reason, 'merged into auth-boundary')
    assert.ok(trash.every((entry) => entry.trigger === 'audit'))
    assert.ok(trash.every((entry) => entry.expiresAt === '2026-12-31T03:00:00.000Z'))
    assert.equal(getRejected(env.projectId, env.root).length, 3)
    const history = getHistory(env.projectId, 10, env.root)
    assert.equal(history.length, 1)
    assert.equal(history[0].subject, 'consolidate: +0 ~1 -3 !0')
    const watermark = loadWatermark(env.projectId, env.root)
    assert.equal(watermark.runs[0].tokens.total, 360)
    assert.equal(watermark.runs[0].updated, 1)
    assert.equal(watermark.runs[0].deleted, 3)
  })
})

test('two-stage audit keeps source notes when a merge group fails or exceeds 16KB and continues other groups', async () => {
  await withEnv(async (env) => {
    seedNote(env, 'group-one-target', { why: 'G1_TARGET_WHY', how: 'G1_TARGET_HOW' })
    seedNote(env, 'group-one-source', { why: 'G1_SOURCE_WHY', how: 'G1_SOURCE_HOW' })
    seedNote(env, 'group-two-target', { why: 'G2_TARGET_WHY', how: 'G2_TARGET_HOW' })
    seedNote(env, 'group-two-source', { why: 'G2_SOURCE_WHY', how: 'G2_SOURCE_HOW' })
    seedNote(env, 'group-three-target', { why: 'G3_TARGET_WHY', how: 'G3_TARGET_HOW' })
    seedNote(env, 'group-three-source', { why: 'G3_SOURCE_WHY', how: 'G3_SOURCE_HOW' })
    const now = new Date('2026-12-24T03:10:00.000Z')
    const { fetchImpl, calls } = scriptedChatFetch([
      {
        content: JSON.stringify({
          summary: 'Planned three merge groups.',
          deletes: [],
          mergeGroups: [
            {
              targetSlug: 'group-one-target',
              sourceSlugs: ['group-one-source'],
              goal: 'merge group one'
            },
            {
              targetSlug: 'group-two-target',
              sourceSlugs: ['group-two-source'],
              goal: 'merge group two'
            },
            {
              targetSlug: 'group-three-target',
              sourceSlugs: ['group-three-source'],
              goal: 'merge group three'
            }
          ]
        }),
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }
      },
      {
        content: 'model exploded',
        status: 500
      },
      {
        content: JSON.stringify({
          action: 'update',
          slug: 'group-two-target',
          title: 'Oversized merge',
          category: 'reference',
          description: 'Too large to save',
          why: 'Why oversized',
          how: 'x'.repeat(20000),
          expiresAt: null,
          reason: 'oversized merge'
        }),
        usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 }
      },
      {
        content: JSON.stringify({
          action: 'update',
          slug: 'group-three-target',
          title: 'Merged group three',
          category: 'reference',
          description: 'Group three merged successfully',
          why: 'G3 merged why',
          how: 'G3 merged how',
          expiresAt: null,
          reason: 'merged group three'
        }),
        usage: { prompt_tokens: 30, completion_tokens: 15, total_tokens: 45 }
      }
    ])
    const result = await consolidate({
      projectId: env.projectId,
      root: env.root,
      now,
      trigger: 'scheduled',
      config: makeConfig(),
      fetchImpl,
      collectImpl: collectOnce()
    })
    assert.equal(calls.length, 4)
    assert.equal(result.status, 'completed')
    assert.deepEqual(result.counts, { added: 0, updated: 1, deleted: 1, expired: 0, skipped: 2 })
    assert.deepEqual(result.tokens, { prompt: 60, completion: 30, total: 90 })
    assert.ok(
      result.actions.some((entry) => entry.status === 'skip' && entry.reason === 'merge-failed'),
      JSON.stringify(result.actions)
    )
    assert.ok(
      result.actions.some((entry) => entry.status === 'skip' && entry.reason === 'note-too-large'),
      JSON.stringify(result.actions)
    )

    assert.ok(getNote(env.projectId, 'group-one-target', env.root))
    assert.ok(getNote(env.projectId, 'group-one-source', env.root))
    assert.equal(getNote(env.projectId, 'group-one-target', env.root)?.how, 'G1_TARGET_HOW')
    assert.equal(getNote(env.projectId, 'group-one-source', env.root)?.how, 'G1_SOURCE_HOW')
    assert.ok(getNote(env.projectId, 'group-two-target', env.root))
    assert.ok(getNote(env.projectId, 'group-two-source', env.root))
    assert.equal(getNote(env.projectId, 'group-two-target', env.root)?.description, 'Description for group-two-target')
    assert.equal(getNote(env.projectId, 'group-three-target', env.root)?.description, 'Group three merged successfully')
    assert.equal(getNote(env.projectId, 'group-three-source', env.root), null)
    const trash = listTrash(env.projectId, env.root, now)
    assert.equal(trash.length, 1)
    assert.equal(trash[0].slug, 'group-three-source')
    assert.equal(trash[0].reason, 'merged into group-three-target')
    assert.equal(getHistory(env.projectId, 10, env.root).length, 1)
  })
})

test('stage 1 hard-exempts unexpired temp deletes and filters delete/merge overlaps and unknown slugs', async () => {
  await withEnv(async (env) => {
    seedNote(env, 'temp-future', {
      title: 'Future Temp',
      category: 'temp',
      description: 'Not expired yet',
      why: 'Temporary gate',
      how: 'Wait until expiry',
      expiresAt: '2027-01-01T00:00:00.000Z'
    })
    seedNote(env, 'keep-a', { why: 'KEEP_A_WHY', how: 'KEEP_A_HOW' })
    seedNote(env, 'keep-b', { why: 'KEEP_B_WHY', how: 'KEEP_B_HOW' })
    seedNote(env, 'polluted-overlap', { why: 'POLLUTED_WHY', how: 'POLLUTED_HOW' })
    const now = new Date('2026-12-24T04:00:00.000Z')
    const { fetchImpl, calls } = scriptedChatFetch([
      JSON.stringify({
        summary: 'Plan with temp, overlap and unknown slugs.',
        deletes: [
          { slug: 'temp-future', reason: 'cleanup' },
          { slug: 'polluted-overlap', reason: 'polluted' },
          { slug: 'missing-note', reason: 'not there' },
          { slug: 'keep-b' }
        ],
        mergeGroups: [
          {
            targetSlug: 'keep-a',
            sourceSlugs: ['keep-b', 'polluted-overlap', 'missing-source'],
            goal: 'merge valid sources only'
          }
        ]
      })
    ])
    const result = await consolidate({
      projectId: env.projectId,
      root: env.root,
      now,
      trigger: 'scheduled',
      config: makeConfig(),
      fetchImpl,
      collectImpl: collectOnce()
    })
    assert.equal(calls.length, 1)
    assert.equal(result.status, 'completed')
    assert.equal(result.counts.updated, 0)
    assert.equal(result.counts.deleted, 1)
    assert.equal(result.counts.skipped, 5)
    const skipReasons = result.actions.filter((entry) => entry.status === 'skip').map((entry) => entry.reason)
    assert.equal(skipReasons.filter((reason) => reason === 'protected-temp').length, 1)
    assert.equal(skipReasons.filter((reason) => reason === 'missing-reason').length, 1)
    assert.equal(skipReasons.filter((reason) => reason === 'not-found').length, 2)
    assert.ok(skipReasons.includes('no-sources'))
    assert.ok(getNote(env.projectId, 'temp-future', env.root))
    assert.equal(getNote(env.projectId, 'polluted-overlap', env.root), null)
    assert.ok(getNote(env.projectId, 'keep-a', env.root))
    assert.ok(getNote(env.projectId, 'keep-b', env.root))
    assert.equal(getNote(env.projectId, 'keep-a', env.root)?.why, 'KEEP_A_WHY')
    const trash = listTrash(env.projectId, env.root, now)
    assert.deepEqual(trash.map((entry) => entry.slug), ['polluted-overlap'])
  })
})

test('two-stage audit dryRun returns the full plan without touching disk and applies selected actions without re-calling the model', async () => {
  await withEnv(async (env) => {
    seedNote(env, 'dry-target', { why: 'DRY_TARGET_WHY', how: 'DRY_TARGET_HOW' })
    seedNote(env, 'dry-source', { why: 'DRY_SOURCE_WHY', how: 'DRY_SOURCE_HOW' })
    seedNote(env, 'dry-polluted', { why: 'DRY_POLLUTED_WHY', how: 'DRY_POLLUTED_HOW' })
    const now = new Date('2026-12-24T05:00:00.000Z')
    const { fetchImpl, calls } = scriptedChatFetch([
      {
        content: JSON.stringify({
          summary: 'Dry run two-stage plan.',
          deletes: [{ slug: 'dry-polluted', reason: 'polluted note' }],
          mergeGroups: [
            { targetSlug: 'dry-target', sourceSlugs: ['dry-source'], goal: 'merge dry duplicate' }
          ]
        }),
        usage: { prompt_tokens: 11, completion_tokens: 4, total_tokens: 15 }
      },
      {
        content: JSON.stringify({
          action: 'update',
          slug: 'dry-target',
          title: 'Dry merged target',
          category: 'reference',
          description: 'Dry merged description',
          why: 'Dry merged why',
          how: 'Dry merged how',
          expiresAt: null,
          reason: 'merged dry source'
        }),
        usage: { prompt_tokens: 22, completion_tokens: 8, total_tokens: 30 }
      }
    ])
    const preview = await consolidate({
      projectId: env.projectId,
      root: env.root,
      dryRun: true,
      auditExisting: true,
      now,
      config: makeConfig(),
      fetchImpl,
      collectImpl: collectOnce()
    })
    assert.equal(calls.length, 2)
    assert.equal(preview.status, 'preview')
    assert.equal(preview.auditExisting, true)
    assert.deepEqual(preview.counts, { added: 0, updated: 1, deleted: 2, expired: 0, skipped: 0 })
    assert.deepEqual(preview.tokens, { prompt: 33, completion: 12, total: 45 })
    assert.equal(preview.actions.length, 3)
    const updateAction = preview.actions.find((entry) => entry.action === 'update')
    const deleteActions = preview.actions.filter((entry) => entry.action === 'delete')
    assert.ok(updateAction)
    assert.equal(updateAction.status, 'apply')
    assert.equal(updateAction.targetSlug, 'dry-target')
    assert.equal(updateAction.description, 'Dry merged description')
    assert.deepEqual(deleteActions.map((entry) => entry.slug).sort(), ['dry-polluted', 'dry-source'])
    assert.ok(deleteActions.every((entry) => entry.status === 'apply'))

    // Nothing changed on disk during the dry run.
    assert.equal(getNote(env.projectId, 'dry-target', env.root)?.description, 'Description for dry-target')
    assert.ok(getNote(env.projectId, 'dry-source', env.root))
    assert.ok(getNote(env.projectId, 'dry-polluted', env.root))
    assert.equal(listTrash(env.projectId, env.root, now).length, 0)
    assert.equal(getRejected(env.projectId, env.root).length, 0)
    assert.equal(getHistory(env.projectId, 10, env.root).length, 0)

    const applied = await applyConsolidationPlan({
      projectId: env.projectId,
      root: env.root,
      now: new Date('2026-12-24T05:05:00.000Z'),
      plan: preview.actions,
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
    assert.equal(calls.length, 2)
    assert.equal(applied.status, 'completed')
    assert.deepEqual(applied.counts, { added: 0, updated: 1, deleted: 2, expired: 0, skipped: 0 })
    assert.equal(getNote(env.projectId, 'dry-target', env.root)?.description, 'Dry merged description')
    assert.equal(getNote(env.projectId, 'dry-source', env.root), null)
    assert.equal(getNote(env.projectId, 'dry-polluted', env.root), null)
    assert.equal(listTrash(env.projectId, env.root, new Date('2026-12-24T05:05:00.000Z')).length, 2)
    assert.equal(getHistory(env.projectId, 10, env.root).length, 1)
  })
})

test('scheduled run with both new items and existing notes runs incremental consolidation before the two-stage audit', async () => {
  await withEnv(async (env) => {
    seedNote(env, 'existing-dup-a', { why: 'EXISTING_A_WHY', how: 'EXISTING_A_HOW' })
    seedNote(env, 'existing-dup-b', { why: 'EXISTING_B_WHY', how: 'EXISTING_B_HOW' })
    seedNote(env, 'existing-polluted', { why: 'EXISTING_POLLUTED_WHY', how: 'EXISTING_POLLUTED_HOW' })
    const now = new Date('2026-12-24T06:00:00.000Z')
    const { fetchImpl, calls } = scriptedChatFetch([
      {
        content: JSON.stringify({
          summary: 'Added one new convention.',
          actions: [
            {
              action: 'add',
              slug: 'new-incremental-note',
              title: 'New Incremental Note',
              category: 'convention',
              description: 'New rule from the work item',
              why: 'INCREMENTAL_WHY',
              how: 'INCREMENTAL_HOW'
            }
          ]
        }),
        usage: { prompt_tokens: 50, completion_tokens: 10, total_tokens: 60 }
      },
      {
        content: JSON.stringify({
          summary: 'Merged duplicate existing notes.',
          deletes: [{ slug: 'existing-polluted', reason: 'polluted existing note' }],
          mergeGroups: [
            {
              targetSlug: 'existing-dup-a',
              sourceSlugs: ['existing-dup-b'],
              goal: 'merge duplicate existing notes'
            }
          ]
        }),
        usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 }
      },
      {
        content: JSON.stringify({
          action: 'update',
          slug: 'existing-dup-a',
          title: 'Merged existing topic',
          category: 'convention',
          description: 'Merged duplicate existing content',
          why: 'EXISTING_MERGED_WHY',
          how: 'EXISTING_MERGED_HOW',
          expiresAt: null,
          reason: 'merged existing duplicate'
        }),
        usage: { prompt_tokens: 150, completion_tokens: 30, total_tokens: 180 }
      }
    ])
    const result = await consolidate({
      projectId: env.projectId,
      root: env.root,
      now,
      trigger: 'scheduled',
      config: makeConfig(),
      fetchImpl,
      collectImpl: collectOnce(workItem('task_combined_scheduled'))
    })
    assert.equal(calls.length, 3)
    const incrementalSystem = systemMessage(calls[0])
    const incrementalUser = userMessage(calls[0])
    assert.equal(incrementalSystem.includes('auditExisting=true'), false)
    assert.match(incrementalUser, /task_combined_scheduled/)
    assert.match(incrementalUser, /New work items: 1/)
    const stage1System = systemMessage(calls[1])
    assert.match(stage1System, /auditExisting=true/)
    assert.match(stage1System, /new-incremental-note/)
    assert.equal(stage1System.includes('INCREMENTAL_WHY'), false)
    assert.equal(stage1System.includes('INCREMENTAL_HOW'), false)
    const mergeUser = userMessage(calls[2])
    assert.ok(mergeUser.includes('EXISTING_A_WHY'))
    assert.ok(mergeUser.includes('EXISTING_B_HOW'))

    assert.equal(result.status, 'completed')
    assert.equal(result.auditExisting, true)
    assert.deepEqual(result.counts, { added: 1, updated: 1, deleted: 2, expired: 0, skipped: 0 })
    assert.deepEqual(result.tokens, { prompt: 300, completion: 60, total: 360 })
    assert.equal(getNote(env.projectId, 'new-incremental-note', env.root)?.why, 'INCREMENTAL_WHY')
    assert.equal(getNote(env.projectId, 'existing-dup-a', env.root)?.description, 'Merged duplicate existing content')
    assert.equal(getNote(env.projectId, 'existing-dup-b', env.root), null)
    assert.equal(getNote(env.projectId, 'existing-polluted', env.root), null)
    const trash = listTrash(env.projectId, env.root, now)
    assert.deepEqual(trash.map((entry) => entry.slug).sort(), ['existing-dup-b', 'existing-polluted'])
    assert.ok(trash.every((entry) => entry.trigger === 'audit'))
    const history = getHistory(env.projectId, 10, env.root)
    assert.equal(history.length, 1)
    assert.equal(history[0].subject, 'consolidate: +1 ~1 -2 !0')
    const watermark = loadWatermark(env.projectId, env.root)
    assert.deepEqual(watermark.processedIds, ['task_combined_scheduled'])
    assert.equal(watermark.runs[0].tokens.total, 360)
    const runs = loadGlobalRuns(env.root)
    assert.equal(runs[0].auditExisting, true)
    assert.match(runs[0].summary, /Added one new convention/)
    assert.match(runs[0].summary, /Merged duplicate existing notes/)
  })
})

test('debounce consolidation allows compliant deletes into the 7-day trash and keeps guardrails', async () => {
  await withEnv(async (env) => {
    const old = new Date('2026-12-01T00:00:00.000Z')
    for (let i = 1; i <= 8; i++) {
      saveNote(
        env.projectId,
        {
          slug: `old-${i}`,
          title: `Old ${i}`,
          category: 'reference',
          description: `Old description ${i}`,
          why: 'Old why',
          how: 'Old how'
        },
        { root: env.root, now: old, commit: false }
      )
    }
    saveNote(
      env.projectId,
      {
        slug: 'temp-future',
        title: 'Future Temp',
        category: 'temp',
        description: 'Not expired yet',
        why: 'Temporary gate',
        how: 'Wait until expiry',
        expiresAt: '2027-01-01T00:00:00.000Z'
      },
      { root: env.root, now: old, commit: false }
    )
    saveNote(
      env.projectId,
      {
        slug: 'recent-note',
        title: 'Recent Note',
        category: 'reference',
        description: 'Updated yesterday',
        why: 'Fresh note',
        how: 'Keep it'
      },
      { root: env.root, now: new Date('2026-12-23T12:00:00.000Z'), commit: false }
    )
    assert.equal(listNotes(env.projectId, env.root).length, 10)

    const now = new Date('2026-12-24T06:00:00.000Z')
    const reply = {
      summary: 'Debounce merged duplicates and removed stale notes.',
      actions: [
        { action: 'delete', slug: 'temp-future', reason: 'cleanup' },
        { action: 'delete', slug: 'recent-note', reason: 'cleanup' },
        { action: 'delete', slug: 'old-1', reason: 'merged into old-8' },
        { action: 'delete', slug: 'old-2', reason: 'superseded by old-8' },
        { action: 'delete', slug: 'old-3', reason: 'redundant duplicate' },
        { action: 'delete', slug: 'old-4' },
        { action: 'delete', slug: 'missing-note', reason: 'not there' },
        { action: 'noop', reason: 'routine round' }
      ]
    }
    const { fetchImpl, calls } = fakeChatFetch(JSON.stringify(reply))
    const result = await consolidate({
      projectId: env.projectId,
      root: env.root,
      trigger: 'debounce',
      now,
      config: makeConfig(),
      fetchImpl,
      precollected: {
        items: [workItem('task_debounce_delete')],
        skipped: [],
        totalBytes: 32
      },
      collectImpl: collectOnce()
    })
    assert.equal(calls.length, 1)
    assert.equal(result.status, 'completed')
    assert.equal(result.dryRun, false)
    assert.equal(result.auditExisting, undefined)
    assert.deepEqual(result.counts, { added: 0, updated: 0, deleted: 3, expired: 0, skipped: 4 })
    assert.equal(result.actions[0].status, 'skip')
    assert.equal(result.actions[0].reason, 'protected-temp')
    assert.equal(result.actions[1].status, 'skip')
    assert.equal(result.actions[1].reason, 'protected-recent')
    assert.equal(result.actions[2].status, 'applied')
    assert.equal(result.actions[2].reason, 'merged into old-8')
    assert.equal(result.actions[3].status, 'applied')
    assert.equal(result.actions[4].status, 'applied')
    assert.equal(result.actions[4].reason, 'redundant duplicate')
    assert.equal(result.actions[5].status, 'skip')
    assert.equal(result.actions[5].reason, 'missing-reason')
    assert.equal(result.actions[6].status, 'skip')
    assert.equal(result.actions[6].reason, 'not-found')
    assert.equal(result.actions[7].status, 'noop')

    assert.ok(getNote(env.projectId, 'temp-future', env.root))
    assert.ok(getNote(env.projectId, 'recent-note', env.root))
    assert.equal(getNote(env.projectId, 'old-1', env.root), null)
    assert.equal(getNote(env.projectId, 'old-2', env.root), null)
    assert.equal(getNote(env.projectId, 'old-3', env.root), null)
    assert.ok(getNote(env.projectId, 'old-4', env.root))

    const trash = listTrash(env.projectId, env.root, now)
    assert.deepEqual(trash.map((entry) => entry.slug).sort(), ['old-1', 'old-2', 'old-3'])
    assert.ok(trash.every((entry) => entry.trigger === 'debounce'))
    assert.ok(trash.every((entry) => entry.reason.length > 0))
    assert.ok(trash.every((entry) => entry.deletedAt === now.toISOString()))
    assert.ok(trash.every((entry) => entry.expiresAt === '2026-12-31T06:00:00.000Z'))
    assert.deepEqual(
      getRejected(env.projectId, env.root).map((entry) => entry.title).sort(),
      ['Old 1', 'Old 2', 'Old 3']
    )

    const history = getHistory(env.projectId, 5, env.root)
    assert.equal(history[0].subject, 'consolidate: +0 ~0 -3 !0')
    const watermark = loadWatermark(env.projectId, env.root)
    assert.equal(watermark.runs[0].deleted, 3)
    assert.equal(watermark.runs[0].auditExisting, undefined)

    const system = systemMessage(calls[0])
    const user = userMessage(calls[0])
    assert.match(system, /delete: allowed when an existing note is obsolete/)
    assert.match(system, /7-day trash/)
    assert.match(system, /Most routine coding/)
    assert.match(system, /Bidirectional maintenance/)
    assert.match(user, /prefer noop or update/)
    assert.match(user, /7-day trash/)
  })
})

test('audit add/update rejects temp memories without expiresAt and non-audit deletes require a reason', async () => {
  await withEnv(async (env) => {
    const old = new Date('2026-12-01T00:00:00.000Z')
    saveNote(
      env.projectId,
      {
        slug: 'base-note',
        title: 'Base Note',
        category: 'reference',
        description: 'Base description',
        why: 'Base why',
        how: 'Base how'
      },
      { root: env.root, now: old, commit: false }
    )
    const reply = {
      summary: 'Invalid temp candidates.',
      actions: [
        {
          action: 'add',
          slug: 'temp-without-expiry',
          title: 'Temp Without Expiry',
          category: 'temp',
          description: 'Should be rejected',
          why: 'Missing expiry',
          how: 'Provide expiresAt'
        },
        {
          action: 'update',
          slug: 'base-note',
          category: 'temp',
          description: 'Turns into temp without expiry'
        }
      ]
    }
    const { fetchImpl } = fakeChatFetch(JSON.stringify(reply))
    const preview = await consolidate({
      projectId: env.projectId,
      root: env.root,
      dryRun: true,
      now: new Date('2026-12-24T04:00:00.000Z'),
      config: makeConfig(),
      fetchImpl,
      collectImpl: collectOnce(workItem('task_temp_validate'))
    })
    assert.equal(preview.status, 'preview')
    assert.deepEqual(preview.counts, { added: 0, updated: 0, deleted: 0, expired: 0, skipped: 2 })
    assert.ok(preview.actions.every((entry) => entry.status === 'skip'))
    assert.ok(
      preview.actions.every((entry) => entry.reason === 'temp-requires-expires-at'),
      JSON.stringify(preview.actions)
    )
    assert.equal(getNote(env.projectId, 'base-note', env.root)?.category, 'reference')

    const nonAudit = await consolidate({
      projectId: env.projectId,
      root: env.root,
      dryRun: true,
      now: new Date('2026-12-24T04:05:00.000Z'),
      config: makeConfig(),
      fetchImpl: fakeChatFetch(
        JSON.stringify({
          summary: 'Attempt delete in incremental mode.',
          actions: [{ action: 'delete', slug: 'base-note', reason: 'obsolete base note' }]
        })
      ).fetchImpl,
      collectImpl: collectOnce(workItem('task_non_audit_delete'))
    })
    assert.equal(nonAudit.actions[0].action, 'delete')
    assert.equal(nonAudit.actions[0].status, 'apply')
    assert.equal(nonAudit.actions[0].reason, 'obsolete base note')
    assert.equal(nonAudit.counts.deleted, 1)

    const nonAuditNoReason = await consolidate({
      projectId: env.projectId,
      root: env.root,
      dryRun: true,
      now: new Date('2026-12-24T04:10:00.000Z'),
      config: makeConfig(),
      fetchImpl: fakeChatFetch(
        JSON.stringify({
          summary: 'Attempt delete without a reason.',
          actions: [{ action: 'delete', slug: 'base-note' }]
        })
      ).fetchImpl,
      collectImpl: collectOnce(workItem('task_non_audit_delete_no_reason'))
    })
    assert.equal(nonAuditNoReason.actions[0].action, 'delete')
    assert.equal(nonAuditNoReason.actions[0].status, 'skip')
    assert.equal(nonAuditNoReason.actions[0].reason, 'missing-reason')
    assert.equal(nonAuditNoReason.counts.deleted, 0)
  })
})

test('commit failure records an error run and does not advance the watermark', async () => {
  await withEnv(async (env) => {
    const projectDir = path.join(env.root, env.projectId)
    fs.mkdirSync(projectDir, { recursive: true })
    fs.writeFileSync(path.join(projectDir, '.git'), 'gitdir: /nonexistent/project-memory-git\n')
    const reply = {
      summary: 'Added one note but git is broken.',
      actions: [
        {
          action: 'add',
          title: 'Uncommitted Note',
          category: 'reference',
          description: 'Will be written to disk',
          why: 'Tests commit failure handling',
          how: 'Inspect error run'
        }
      ]
    }
    const { fetchImpl } = fakeChatFetch(JSON.stringify(reply))
    const error = expectMemoryError(
      await captureError(
        consolidate({
          projectId: env.projectId,
          root: env.root,
          now: new Date('2026-12-24T05:00:00.000Z'),
          config: makeConfig(),
          fetchImpl,
          collectImpl: collectOnce(workItem('task_commit_fail'))
        })
      ),
      'COMMIT_FAILED'
    )
    assert.match(error.message, /Git commit failed/)
    assert.ok(getNote(env.projectId, 'uncommitted-note', env.root), 'changes remain on disk')
    const watermark = loadWatermark(env.projectId, env.root)
    assert.equal(watermark.lastConsolidatedAt, null)
    assert.deepEqual(watermark.processedIds, [])
    assert.equal(watermark.runs[0].error?.includes('Git commit failed'), true)
    const runs = loadGlobalRuns(env.root)
    assert.equal(runs[0].status, 'error')
    assert.equal(runs[0].error?.includes('Git commit failed'), true)
    assert.equal(runs[0].commit, null)
  })
})


test('consolidate reuses precollected debounce items and persists session/source watermarks', async () => {
  await withEnv(async (env) => {
    const reply = {
      actions: [
        {
          action: 'add',
          slug: 'reuse-precollected',
          title: 'Reuse precollected probe items',
          category: 'convention',
          description: 'Probe collection is reused by debounce consolidation',
          why: 'Scanning the session database twice wastes time',
          how: 'Pass the probe result into consolidation'
        }
      ],
      summary: 'Added one convention from precollected items.'
    }
    const { fetchImpl, calls } = fakeChatFetch(JSON.stringify(reply))
    let collectCalls = 0
    const precollected: CollectResult = {
      items: [workItem('task_precollected')],
      skipped: [],
      totalBytes: 64,
      sessionWatermarks: { 'session-pre': 120 },
      sourceWatermarks: {
        orcaTasks: 'orca:sig',
        kimi: 'kimi:sig',
        sessionActivity: 'session-activity:sig'
      }
    }
    const result = await consolidate({
      projectId: env.projectId,
      root: env.root,
      trigger: 'debounce',
      now: new Date('2026-12-24T06:00:00.000Z'),
      config: makeConfig(),
      fetchImpl,
      precollected,
      collectImpl: async () => {
        collectCalls += 1
        return { items: [], skipped: [], totalBytes: 0 }
      }
    })
    assert.equal(collectCalls, 0)
    assert.equal(result.status, 'completed')
    assert.equal(result.collected, 1)
    assert.equal(calls.length, 1)
    assert.match(JSON.stringify(calls[0].body), /task_precollected/)
    const watermark = loadWatermark(env.projectId, env.root)
    assert.equal(watermark.sessionWatermarks?.['session-pre'], 120)
    assert.equal(watermark.sourceWatermarks?.orcaTasks, 'orca:sig')
    assert.equal(watermark.sourceWatermarks?.kimi, 'kimi:sig')
    assert.equal(watermark.sourceWatermarks?.sessionActivity, 'session-activity:sig')
    assert.deepEqual(watermark.processedIds, ['task_precollected'])

    const skipped = await consolidate({
      projectId: env.projectId,
      root: env.root,
      trigger: 'debounce',
      now: new Date('2026-12-24T06:05:00.000Z'),
      config: makeConfig(),
      precollected: {
        items: [],
        skipped: [],
        totalBytes: 0,
        sessionWatermarks: { 'session-idle': 42 },
        sourceWatermarks: { orcaTasks: 'orca:sig-2' }
      },
      collectImpl: async () => {
        collectCalls += 1
        return { items: [], skipped: [], totalBytes: 0 }
      }
    })
    assert.equal(skipped.status, 'skipped')
    assert.equal(collectCalls, 0)
    const after = loadWatermark(env.projectId, env.root)
    assert.equal(after.sessionWatermarks?.['session-pre'], 120)
    assert.equal(after.sessionWatermarks?.['session-idle'], 42)
    assert.equal(after.sourceWatermarks?.orcaTasks, 'orca:sig-2')
  })
})
