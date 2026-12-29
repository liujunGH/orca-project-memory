import { assert, test } from 'orca/testing'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import * as crypto from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import * as core from '../scripts/pmem-core.mjs'
import {
  MAX_GLOBAL_RUNS,
  MemoryError,
  addRejected,
  appendGlobalRun,
  buildNoteFile,
  buildPromptBlock,
  clearApiKey,
  clearConsolidateJob,
  commitProject,
  containsSecret,
  defaultConfig,
  deleteNote,
  deleteNotesBatch,
  effectiveMaxNotesForProject,
  ensureProject,
  filterNotRejected,
  fingerprintText,
  getApiKey,
  getCommitDiff,
  getHistory,
  getNote,
  getProjectDir,
  getProjectMeta,
  getRejected,
  initGit,
  isRejectedCandidate,
  listNotes,
  listNoteViews,
  listStoredProjects,
  listTrash,
  loadConfig,
  loadConsolidateJob,
  loadGlobalRuns,
  loadWatermark,
  maskApiKey,
  maybeCompactGitRepo,
  normalizeGlobalRunRecord,
  normalizeRepoPath,
  parseNoteFile,
  projectExists,
  projectIdFor,
  purgeExpiredTrash,
  purgeTrashBatch,
  purgeTrashItem,
  readIndex,
  rebuildIndex,
  removeRejected,
  resolveRoot,
  restoreTrashBatch,
  restoreTrashNote,
  rollbackToCommit,
  readNoteBySlug,
  renderProjectIndex,
  saveConfig,
  saveConsolidateJob,
  searchProjectNotes,
  saveGlobalRuns,
  saveNote,
  saveProjectMeta,
  saveWatermark,
  setApiKey,
  slugifyTitle,
  sweepExpired,
  toNoteView,
  updateWatermark
} from './store'
import {
  DEFAULT_EXTRACTION_RULES,
  LEGACY_DEFAULT_EXTRACTION_RULES,
  isLegacyDefaultRules
} from './rules'
import { DEFAULT_REALTIME_SCHEDULE } from './scheduler'
import type {
  ConsolidateJobView,
  GlobalConfig,
  GlobalRunRecord,
  Note,
  ProjectMeta,
  RejectedEntry,
  RunRecord,
  SaveNoteInput
} from './model'

function testWithTemp(name: string, fn: (base: string) => void): void {
  test(name, () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-store-'))
    try {
      fn(base)
    } finally {
      fs.rmSync(base, { recursive: true, force: true })
    }
  })
}

function expectMemoryError(fn: () => unknown, code: string, pattern?: RegExp): MemoryError {
  try {
    fn()
  } catch (error) {
    assert.ok(error instanceof MemoryError, `expected MemoryError, got ${String(error)}`)
    const memoryError = error as MemoryError
    assert.equal(memoryError.code, code)
    if (pattern) assert.match(memoryError.message, pattern)
    return memoryError
  }
  assert.fail(`expected MemoryError(${code})`)
}

function baseNote(overrides: Partial<SaveNoteInput> = {}): SaveNoteInput {
  return {
    title: 'Example Note',
    category: 'reference',
    description: 'One line summary',
    why: 'Why it matters',
    how: 'How to apply it',
    ...overrides
  }
}

function makeProject(
  base: string,
  options?: { repoName?: string; name?: string; rootName?: string }
): { root: string; repo: string; meta: ProjectMeta; id: string; projectDir: string } {
  const root = path.join(base, options?.rootName ?? 'root')
  const repo = path.join(base, options?.repoName ?? 'repo')
  fs.mkdirSync(repo, { recursive: true })
  const meta = ensureProject({ path: repo, name: options?.name ?? options?.repoName ?? 'Demo' }, root)
  return { root, repo, meta, id: meta.id, projectDir: getProjectDir(meta.id, root) }
}

function runGit(dir: string, ...args: string[]): string {
  return execFileSync('git', ['-C', dir, ...args], {
    encoding: 'utf8',
    timeout: 15000,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    windowsHide: true
  }) as string
}

function collectFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.git') continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...collectFiles(full))
    else out.push(full)
  }
  return out
}

testWithTemp('config defaults, deep merge, normalization and read-only missing root', (base) => {
  const missingRoot = path.join(base, 'not-created')
  const cfg = loadConfig(missingRoot)
  assert.equal(cfg.version, 1)
  assert.equal(cfg.extractionRules, DEFAULT_EXTRACTION_RULES)
  assert.deepEqual(cfg.execution, {
    mode: 'openai-http',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: '',
    agent: 'kimi',
    timeoutMs: 120000
  })
  assert.deepEqual(cfg.schedule, {
    enabled: false,
    frequency: 'daily',
    timeOfDay: '03:00',
    weekday: 1,
    missedRunPolicy: 'catch-up',
    realtime: DEFAULT_REALTIME_SCHEDULE
  })
  assert.deepEqual(cfg.collector, {})
  assert.equal(Number.isNaN(Date.parse(cfg.updatedAt)), false)
  const defaults = defaultConfig()
  assert.equal(defaults.version, 1)
  assert.equal(defaults.extractionRules, DEFAULT_EXTRACTION_RULES)
  assert.equal(fs.existsSync(missingRoot), false)

  assert.equal(getApiKey(missingRoot), null)
  assert.deepEqual(listStoredProjects(missingRoot), [])
  assert.deepEqual(loadWatermark('project-12345678', missingRoot), {
    lastConsolidatedAt: null,
    lastCheckedAt: null,
    lastCommit: null,
    processedIds: [],
    runs: []
  })
  assert.deepEqual(getRejected('project-12345678', missingRoot), [])
  assert.deepEqual(getHistory('project-12345678', 5, missingRoot), [])
  assert.equal(projectExists('project-12345678', missingRoot), false)
  assert.equal(getProjectMeta('project-12345678', missingRoot), null)
  assert.equal(readIndex('project-12345678', missingRoot), '')
  assert.deepEqual(listNotes('project-12345678', missingRoot), [])
  assert.equal(fs.existsSync(missingRoot), false)

  const root = path.join(base, 'root')
  const saved1 = saveConfig(
    { execution: { model: 'qwen-local', timeoutMs: 12345 } } as unknown as Partial<GlobalConfig>,
    root
  )
  assert.equal(saved1.execution.model, 'qwen-local')
  assert.equal(saved1.execution.timeoutMs, 12345)
  assert.equal(saved1.execution.baseUrl, 'http://127.0.0.1:11434/v1')
  assert.equal(saved1.execution.agent, 'kimi')
  assert.equal(saved1.execution.mode, 'openai-http')
  assert.equal(saved1.extractionRules, DEFAULT_EXTRACTION_RULES)
  assert.equal(saved1.maxNotes, 0)
  const disk1 = JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8'))
  assert.deepEqual(disk1.execution, saved1.execution)
  assert.equal(disk1.maxNotes, 0)
  assert.equal(disk1.version, 1)
  const savedMaxNotes = saveConfig({ maxNotes: 50 } as unknown as Partial<GlobalConfig>, root)
  assert.equal(savedMaxNotes.maxNotes, 50)
  assert.equal(loadConfig(root).maxNotes, 50)
  assert.equal(saveConfig({ maxNotes: 5 } as unknown as Partial<GlobalConfig>, root).maxNotes, 20)
  assert.equal(saveConfig({ maxNotes: 9999 } as unknown as Partial<GlobalConfig>, root).maxNotes, 1000)
  assert.equal(saveConfig({ maxNotes: 0 } as unknown as Partial<GlobalConfig>, root).maxNotes, 0)
  const legacyTimeout = saveConfig(
    { execution: { timeoutMs: 60000 } } as unknown as Partial<GlobalConfig>,
    root
  )
  assert.equal(legacyTimeout.execution.timeoutMs, 120000)
  const lowTimeout = saveConfig(
    { execution: { timeoutMs: 5000 } } as unknown as Partial<GlobalConfig>,
    root
  )
  assert.equal(lowTimeout.execution.timeoutMs, 10000)
  const highTimeout = saveConfig(
    { execution: { timeoutMs: 9999999 } } as unknown as Partial<GlobalConfig>,
    root
  )
  assert.equal(highTimeout.execution.timeoutMs, 7200000)
  const maxTimeout = saveConfig(
    { execution: { timeoutMs: 7200000 } } as unknown as Partial<GlobalConfig>,
    root
  )
  assert.equal(maxTimeout.execution.timeoutMs, 7200000)
  const customTimeout = saveConfig(
    { execution: { timeoutMs: 180000 } } as unknown as Partial<GlobalConfig>,
    root
  )
  assert.equal(customTimeout.execution.timeoutMs, 180000)

  const customRules = 'CUSTOM EXTRACTION RULES'
  const saved2 = saveConfig(
    {
      extractionRules: customRules,
      schedule: {
        enabled: true,
        frequency: 'weekly',
        timeOfDay: '99:99',
        weekday: 9,
        missedRunPolicy: 'sometimes'
      }
    } as unknown as Partial<GlobalConfig>,
    root
  )
  assert.equal(saved2.extractionRules, customRules)
  assert.deepEqual(saved2.schedule, {
    enabled: true,
    frequency: 'weekly',
    timeOfDay: '03:00',
    weekday: 6,
    missedRunPolicy: 'catch-up',
    realtime: DEFAULT_REALTIME_SCHEDULE
  })
  const saved3 = saveConfig({ schedule: { weekday: -4 } } as unknown as Partial<GlobalConfig>, root)
  assert.equal(saved3.extractionRules, customRules)
  assert.deepEqual(saved3.schedule, {
    enabled: true,
    frequency: 'weekly',
    timeOfDay: '03:00',
    weekday: 0,
    missedRunPolicy: 'catch-up',
    realtime: DEFAULT_REALTIME_SCHEDULE
  })
  const saved4 = saveConfig(
    { schedule: { frequency: 'hourly' } } as unknown as Partial<GlobalConfig>,
    root
  )
  assert.equal(saved4.schedule.frequency, 'daily')
  assert.equal(saved4.schedule.enabled, true)
  assert.equal(saved4.extractionRules, customRules)
  const savedRealtime = saveConfig(
    {
      schedule: {
        ...saved4.schedule,
        realtime: { enabled: true, minItems: 99, idleMinutes: 1, cooldownMinutes: 999 }
      }
    },
    root
  )
  assert.deepEqual(savedRealtime.schedule.realtime, {
    enabled: true,
    minItems: 20,
    idleMinutes: 5,
    cooldownMinutes: 360
  })
  const saved5 = saveConfig({ collector: { orcaDbPath: '/tmp/orca.db' } }, root)
  assert.equal(saved5.collector.orcaDbPath, '/tmp/orca.db')
  const saved6 = saveConfig({ collector: { kimiHome: '/tmp/kimi' } }, root)
  assert.equal(saved6.collector.orcaDbPath, '/tmp/orca.db')
  assert.equal(saved6.collector.kimiHome, '/tmp/kimi')
  const saved7 = saveConfig({ collector: { orcaDbPath: '' } }, root)
  assert.equal(saved7.collector.orcaDbPath, undefined)
  assert.equal(saved7.collector.kimiHome, '/tmp/kimi')
  const saved8 = saveConfig(
    {
      collector: {
        sessionDbPath: '/tmp/agent-session-domain.db',
        botsRoot: '/tmp/orca-bots'
      }
    },
    root
  )
  assert.equal(saved8.collector.sessionDbPath, '/tmp/agent-session-domain.db')
  assert.equal(saved8.collector.botsRoot, '/tmp/orca-bots')
  const saved9 = saveConfig({ collector: { sessionDbPath: '   ' } }, root)
  assert.equal(saved9.collector.sessionDbPath, undefined)
  assert.equal(saved9.collector.botsRoot, '/tmp/orca-bots')
  assert.equal(saved9.collector.kimiHome, '/tmp/kimi')
  assert.equal(loadConfig(root).extractionRules, customRules)
  for (const badBaseUrl of ['file:///etc/passwd', 'ftp://demo.test/v1', 'javascript:alert(1)']) {
    const error = expectMemoryError(
      () =>
        saveConfig(
          { execution: { baseUrl: badBaseUrl } } as unknown as Partial<GlobalConfig>,
          root
        ),
      'INVALID_INPUT'
    )
    assert.match(error.message, /http:\/\/ or https:\/\//)
  }
  assert.equal(loadConfig(root).execution.baseUrl, 'http://127.0.0.1:11434/v1')

  const badRoot = path.join(base, 'bad-config')
  fs.mkdirSync(badRoot, { recursive: true })
  fs.writeFileSync(
    path.join(badRoot, 'config.json'),
    JSON.stringify({
      version: 1,
      extractionRules: 'keep me',
      execution: { mode: 'bogus', baseUrl: 'file:///etc/passwd', timeoutMs: -5 },
      schedule: {
        enabled: 'yes',
        frequency: 'hourly',
        timeOfDay: '25:00',
        weekday: 99,
        missedRunPolicy: 'never'
      },
      collector: { orcaDbPath: '   ', kimiHome: '/kimi' },
      updatedAt: '2026-01-01T00:00:00.000Z'
    })
  )
  const normalized = loadConfig(badRoot)
  assert.equal(normalized.extractionRules, 'keep me')
  assert.equal(normalized.execution.mode, 'openai-http')
  assert.equal(normalized.execution.baseUrl, 'http://127.0.0.1:11434/v1')
  assert.equal(normalized.execution.timeoutMs, 120000)
  assert.deepEqual(normalized.schedule, {
    enabled: false,
    frequency: 'daily',
    timeOfDay: '03:00',
    weekday: 6,
    missedRunPolicy: 'catch-up',
    realtime: DEFAULT_REALTIME_SCHEDULE
  })
  assert.deepEqual(normalized.collector, { kimiHome: '/kimi' })
  assert.equal(normalized.updatedAt, '2026-01-01T00:00:00.000Z')

  const corruptRoot = path.join(base, 'corrupt-config')
  fs.mkdirSync(corruptRoot, { recursive: true })
  fs.writeFileSync(path.join(corruptRoot, 'config.json'), '{not json')
  const fromCorrupt = loadConfig(corruptRoot)
  assert.equal(fromCorrupt.extractionRules, DEFAULT_EXTRACTION_RULES)
  assert.equal(fs.readFileSync(path.join(corruptRoot, 'config.json'), 'utf8'), '{not json')
})

testWithTemp('upgrades legacy built-in rules on load while preserving custom rules', (base) => {
  assert.equal(
    DEFAULT_EXTRACTION_RULES.includes('唯一准入门槛是「防错价值」'),
    true
  )
  assert.match(DEFAULT_EXTRACTION_RULES, /单次验收战报与统计数字/)
  assert.match(DEFAULT_EXTRACTION_RULES, /\/tmp\//)
  assert.match(DEFAULT_EXTRACTION_RULES, /瞬时环境运行状态快照/)
  assert.match(DEFAULT_EXTRACTION_RULES, /一次性兼容性探针/)
  assert.match(DEFAULT_EXTRACTION_RULES, /DDL 补列/)
  assert.match(DEFAULT_EXTRACTION_RULES, /bot-chat/)
  assert.match(DEFAULT_EXTRACTION_RULES, /\[所有者拍板\]/)
  assert.match(DEFAULT_EXTRACTION_RULES, /≤500 字/)
  assert.match(DEFAULT_EXTRACTION_RULES, /验收批次或 Lane/)
  assert.match(DEFAULT_EXTRACTION_RULES, /OP\.\.\. \/ EXP\.\.\. \/ FC\.\.\. \/ TC-\.\.\./)
  assert.match(DEFAULT_EXTRACTION_RULES, /还原时间戳或待修缺陷清单/)
  assert.match(DEFAULT_EXTRACTION_RULES, /验收产物路径/)
  assert.match(DEFAULT_EXTRACTION_RULES, /绝大多数轮次的正常结果就是 noop/)
  assert.match(DEFAULT_EXTRACTION_RULES, /严禁为了“不白跑”而硬凑条目/)
  assert.match(DEFAULT_EXTRACTION_RULES, /源码\/文档可直接查到的单点细节/)
  assert.match(DEFAULT_EXTRACTION_RULES, /单个指标、计算公式/)
  assert.match(DEFAULT_EXTRACTION_RULES, /单个列的颜色、表头文案/)
  assert.match(DEFAULT_EXTRACTION_RULES, /单个按钮、菜单或页面的正常业务逻辑/)
  assert.match(DEFAULT_EXTRACTION_RULES, /单个接口的普通字段增删/)
  assert.match(DEFAULT_EXTRACTION_RULES, /单次 Bug 修复流水账/)
  assert.match(DEFAULT_EXTRACTION_RULES, /1~2 条高层主题/)
  assert.match(DEFAULT_EXTRACTION_RULES, /双向维护/)
  assert.match(DEFAULT_EXTRACTION_RULES, /主动 delete 淘汰/)
  assert.match(DEFAULT_EXTRACTION_RULES, /7 天回收站/)
  assert.equal(LEGACY_DEFAULT_EXTRACTION_RULES.length, 4)
  for (const legacy of LEGACY_DEFAULT_EXTRACTION_RULES) {
    assert.equal(isLegacyDefaultRules(legacy), true)
  }
  assert.equal(isLegacyDefaultRules(DEFAULT_EXTRACTION_RULES), false)
  assert.equal(isLegacyDefaultRules('CUSTOM RULES'), false)

  // The previous strict default must also upgrade smoothly to the latest default.
  const previousStrict = LEGACY_DEFAULT_EXTRACTION_RULES.find((rules) =>
    rules.includes('唯一准入门槛是「防错价值」')
  )
  assert.ok(previousStrict)
  assert.equal(previousStrict.includes('bot-chat'), false)

  const legacyRoot = path.join(base, 'legacy-config')
  fs.mkdirSync(legacyRoot, { recursive: true })
  fs.writeFileSync(
    path.join(legacyRoot, 'config.json'),
    JSON.stringify({
      version: 1,
      extractionRules: LEGACY_DEFAULT_EXTRACTION_RULES[0],
      execution: { mode: 'openai-http', model: 'my-model' },
      updatedAt: '2026-01-01T00:00:00.000Z'
    })
  )
  const upgraded = loadConfig(legacyRoot)
  assert.equal(upgraded.extractionRules, DEFAULT_EXTRACTION_RULES)
  assert.equal(upgraded.execution.model, 'my-model')
  const disk = JSON.parse(fs.readFileSync(path.join(legacyRoot, 'config.json'), 'utf8'))
  assert.equal(disk.extractionRules, DEFAULT_EXTRACTION_RULES)

  const strictLegacyRoot = path.join(base, 'strict-legacy-config')
  fs.mkdirSync(strictLegacyRoot, { recursive: true })
  fs.writeFileSync(
    path.join(strictLegacyRoot, 'config.json'),
    JSON.stringify({ version: 1, extractionRules: previousStrict })
  )
  assert.equal(loadConfig(strictLegacyRoot).extractionRules, DEFAULT_EXTRACTION_RULES)

  const crlfRoot = path.join(base, 'crlf-config')
  fs.mkdirSync(crlfRoot, { recursive: true })
  fs.writeFileSync(
    path.join(crlfRoot, 'config.json'),
    JSON.stringify({
      version: 1,
      extractionRules: `${LEGACY_DEFAULT_EXTRACTION_RULES[0].replace(/\n/g, '\r\n')}\n`
    })
  )
  assert.equal(loadConfig(crlfRoot).extractionRules, DEFAULT_EXTRACTION_RULES)

  const customRoot = path.join(base, 'custom-config')
  fs.mkdirSync(customRoot, { recursive: true })
  fs.writeFileSync(
    path.join(customRoot, 'config.json'),
    JSON.stringify({ version: 1, extractionRules: 'MY CUSTOM RULES' })
  )
  assert.equal(loadConfig(customRoot).extractionRules, 'MY CUSTOM RULES')
})

testWithTemp('resolveRoot honors explicit root, environment override and default home shape', (base) => {
  const oldEnv = process.env.ORCA_PROJECT_MEMORY_HOME
  try {
    const envRoot = path.join(base, 'env-root')
    const explicitRoot = path.join(base, 'explicit-root')
    process.env.ORCA_PROJECT_MEMORY_HOME = `  ${envRoot}  `
    assert.equal(resolveRoot(), path.resolve(envRoot))
    assert.equal(resolveRoot(explicitRoot), path.resolve(explicitRoot))
    assert.equal(fs.existsSync(envRoot), false)
    delete process.env.ORCA_PROJECT_MEMORY_HOME
    assert.equal(resolveRoot(), path.join(os.homedir(), '.orca', 'project-memory'))
    assert.equal(resolveRoot('~/orca-memory-tilde'), path.join(os.homedir(), 'orca-memory-tilde'))
    assert.equal(resolveRoot('~'), path.resolve(os.homedir()))
    assert.equal(normalizeRepoPath('~/demo-tilde'), path.join(os.homedir(), 'demo-tilde'))
  } finally {
    if (oldEnv === undefined) delete process.env.ORCA_PROJECT_MEMORY_HOME
    else process.env.ORCA_PROJECT_MEMORY_HOME = oldEnv
  }
})

testWithTemp('API keys stay in secrets.json, are masked, and clear safely', (base) => {
  const root = path.join(base, 'secrets-root')
  const secretKey = '  sk-test-1234567890abcdef  '
  const trimmedKey = secretKey.trim()
  setApiKey(secretKey, root)
  assert.equal(getApiKey(root), trimmedKey)
  const secretsRaw = JSON.parse(fs.readFileSync(path.join(root, 'secrets.json'), 'utf8'))
  assert.equal(secretsRaw.apiKey, trimmedKey)
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(path.join(root, 'secrets.json')).mode & 0o777, 0o600)
    assert.equal(fs.statSync(root).mode & 0o777, 0o700)
  }

  saveConfig(
    { execution: { model: 'secret-check' } } as unknown as Partial<GlobalConfig>,
    root
  )
  const configRaw = fs.readFileSync(path.join(root, 'config.json'), 'utf8')
  assert.equal(configRaw.includes(trimmedKey), false)
  assert.equal(configRaw.includes('apiKey'), false)
  const configParsed = JSON.parse(configRaw)
  assert.equal('apiKey' in configParsed, false)

  const sneaky = saveConfig(
    { apiKey: trimmedKey, execution: { model: 'sneaky' } } as unknown as Partial<GlobalConfig>,
    root
  )
  assert.equal('apiKey' in (sneaky as unknown as Record<string, unknown>), false)
  assert.equal(fs.readFileSync(path.join(root, 'config.json'), 'utf8').includes(trimmedKey), false)

  assert.equal(maskApiKey(''), '')
  assert.equal(maskApiKey(null), '')
  assert.equal(maskApiKey(undefined), '')
  assert.equal(maskApiKey('short'), '••••')
  assert.equal(maskApiKey('12345678'), '••••')
  const masked = maskApiKey(trimmedKey)
  assert.equal(masked, `${trimmedKey.slice(0, 3)}…${trimmedKey.slice(-4)}`)
  assert.equal(masked.includes(trimmedKey), false)
  assert.equal(masked, 'sk-…cdef')

  expectMemoryError(() => setApiKey('   ', root), 'INVALID_INPUT')
  clearApiKey(root)
  assert.equal(getApiKey(root), null)
  assert.equal(fs.existsSync(path.join(root, 'secrets.json')), false)
  clearApiKey(root)

  fs.writeFileSync(path.join(root, 'secrets.json'), 'not json')
  assert.equal(getApiKey(root), null)
  clearApiKey(root)
  assert.equal(fs.existsSync(path.join(root, 'secrets.json')), false)

  fs.writeFileSync(
    path.join(root, 'secrets.json'),
    JSON.stringify({ other: 'keep', apiKey: 'abc' })
  )
  clearApiKey(root)
  const rest = JSON.parse(fs.readFileSync(path.join(root, 'secrets.json'), 'utf8'))
  assert.equal(rest.other, 'keep')
  assert.equal('apiKey' in rest, false)
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(path.join(root, 'secrets.json')).mode & 0o777, 0o600)
  }
})

testWithTemp('projectIdFor normalizes paths and is safe for CJK directories', (base) => {
  const repo = path.join(base, 'My Repo 2026')
  fs.mkdirSync(repo)
  const normalized = normalizeRepoPath(repo)
  const expectedHash = crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 8)
  const id = projectIdFor(repo)
  assert.equal(id, `my-repo-2026-${expectedHash}`)
  assert.equal(projectIdFor(repo), id)
  assert.equal(projectIdFor(`${repo}${path.sep}`), id)
  assert.equal(projectIdFor(`${repo}${path.sep}${path.sep}`), id)
  assert.equal(projectIdFor(path.relative(process.cwd(), repo)), id)
  assert.equal(normalizeRepoPath(repo), normalized)
  assert.equal(normalizeRepoPath(`${repo}${path.sep}`), normalized)
  assert.equal(normalizeRepoPath('/'), '/')

  const link = path.join(base, 'repo-link')
  fs.symlinkSync(repo, link, 'dir')
  assert.equal(normalizeRepoPath(link), normalized)
  assert.equal(projectIdFor(link), id)

  const ghost = path.join(base, 'Ghost Dir')
  const ghostNormalized = path.resolve(ghost)
  const ghostHash = crypto.createHash('sha256').update(ghostNormalized).digest('hex').slice(0, 8)
  assert.equal(projectIdFor(ghost), `ghost-dir-${ghostHash}`)

  const cjk = path.join(base, '项目记忆')
  fs.mkdirSync(cjk)
  const cjkId = projectIdFor(cjk)
  assert.match(cjkId, /^project-[0-9a-f]{8}$/)
  assert.equal(cjkId, projectIdFor(`${cjk}${path.sep}`))
  assert.equal(cjkId.includes('项目'), false)
  const root = path.join(base, 'root')
  const meta = ensureProject({ path: cjk }, root)
  assert.equal(meta.id, cjkId)
  assert.equal(meta.name, '项目记忆')
  assert.equal(getProjectDir(cjkId, root), path.join(root, cjkId))
  assert.equal(fs.existsSync(getProjectDir(cjkId, root)), true)

  const mixed = path.join(base, '项目Repo')
  fs.mkdirSync(mixed)
  assert.match(projectIdFor(mixed), /^repo-[0-9a-f]{8}$/)

  expectMemoryError(() => normalizeRepoPath(''), 'INVALID_INPUT')
  expectMemoryError(() => normalizeRepoPath('   '), 'INVALID_INPUT')
  expectMemoryError(() => projectIdFor(''), 'INVALID_INPUT')
  expectMemoryError(() => getProjectDir('..', root), 'INVALID_INPUT')
})

testWithTemp('slugifyTitle builds safe slugs, hashes CJK titles and rejects unsafe explicit slugs', (base) => {
  assert.equal(slugifyTitle('Hello, World!'), 'hello-world')
  assert.equal(slugifyTitle('  API -- v2__Design  '), 'api-v2-design')
  assert.equal(slugifyTitle('Release  2026: Plan'), 'release-2026-plan')
  assert.equal(slugifyTitle('a'.repeat(80)), 'a'.repeat(48))
  const longSlug = slugifyTitle('word '.repeat(30))
  assert.ok(longSlug.length <= 48)
  assert.equal(longSlug.endsWith('-'), false)
  assert.match(longSlug, /^[a-z0-9][a-z0-9-]*$/)
  const ctrlHash = crypto
    .createHash('sha256')
    .update('窗口 Ctrl+C 规范'.normalize('NFKC').trim())
    .digest('hex')
    .slice(0, 6)
  assert.equal(slugifyTitle('窗口 Ctrl+C 规范'), `ctrl-c-${ctrlHash}`)
  assert.match(slugifyTitle('窗口 Ctrl+C 规范'), /^ctrl-c-[0-9a-f]{6}$/)
  assert.match(slugifyTitle('SQL 执行边界'), /^sql-[0-9a-f]{6}$/)
  assert.match(slugifyTitle('UAT 同步规则'), /^uat-[0-9a-f]{6}$/)
  assert.notEqual(slugifyTitle('SQL 执行边界'), slugifyTitle('SQL 执行边界（二）'))
  assert.equal(slugifyTitle('hello', 'explicit-safe-1'), 'explicit-safe-1')

  const cjkTitle = '项目记忆整理规则'
  const expectedCjk = `topic-${crypto.createHash('sha256').update(cjkTitle.normalize('NFKC').trim()).digest('hex').slice(0, 8)}`
  assert.equal(slugifyTitle(cjkTitle), expectedCjk)
  assert.match(slugifyTitle(cjkTitle), /^topic-[0-9a-f]{8}$/)
  assert.equal(slugifyTitle(cjkTitle).startsWith('note'), false)
  const fullWidthPadded = `topic-${crypto.createHash('sha256').update('项目记忆'.normalize('NFKC').trim()).digest('hex').slice(0, 8)}`
  assert.equal(slugifyTitle('　项目记忆　'), fullWidthPadded)
  assert.match(slugifyTitle('！！！'), /^topic-[0-9a-f]{8}$/)
  assert.notEqual(slugifyTitle('甲'), slugifyTitle('乙'))

  const unsafe = ['Bad Slug', '../up', 'a/b', '-leading', '', '中文', 'a'.repeat(65), 'UPPER', 'has_underscore']
  for (const bad of unsafe) {
    expectMemoryError(() => slugifyTitle('ignored', bad), 'INVALID_SLUG')
  }

  const { root, id, projectDir } = makeProject(base)
  const now = new Date('2026-01-01T00:00:00.000Z')
  const first = saveNote(id, baseNote({ title: 'Deploy Steps' }), { root, now, commit: false }).note
  const second = saveNote(id, baseNote({ title: 'Deploy Steps' }), { root, now, commit: false }).note
  const third = saveNote(id, baseNote({ title: 'Deploy Steps' }), { root, now, commit: false }).note
  assert.equal(first.slug, 'deploy-steps')
  assert.equal(second.slug, 'deploy-steps-2')
  assert.equal(third.slug, 'deploy-steps-3')
  assert.notEqual(second.id, first.id)

  fs.writeFileSync(path.join(projectDir, 'topics', 'custom.md'), 'not a note')
  const custom = saveNote(id, baseNote({ title: 'Custom Slug Note', slug: 'custom' }), {
    root,
    now,
    commit: false
  }).note
  assert.equal(custom.slug, 'custom-2')

  const updatedFirst = saveNote(
    id,
    baseNote({ slug: 'deploy-steps', title: 'Deploy Steps', description: 'changed' }),
    { root, now, commit: false }
  )
  assert.equal(updatedFirst.created, false)
  assert.equal(updatedFirst.note.id, first.id)
  assert.equal(updatedFirst.note.slug, 'deploy-steps')

  const cjkSaved = saveNote(id, baseNote({ title: '发布流程' }), { root, now, commit: false }).note
  assert.match(cjkSaved.slug, /^topic-[0-9a-f]{8}$/)
  expectMemoryError(
    () => saveNote(id, baseNote({ slug: 'Bad Slug' }), { root, now, commit: false }),
    'INVALID_SLUG'
  )
})

testWithTemp('ensureProject and saveProjectMeta maintain project metadata', (base) => {
  const root = path.join(base, 'root')
  const repo = path.join(base, 'My Project')
  fs.mkdirSync(repo)
  const worktree = path.join(base, 'My Project Worktree')
  fs.mkdirSync(worktree)
  const meta = ensureProject({ path: repo, worktreePaths: [worktree, worktree] }, root)
  const normalizedRepo = normalizeRepoPath(repo)
  const normalizedWorktree = normalizeRepoPath(worktree)
  assert.equal(meta.id, projectIdFor(repo))
  assert.equal(meta.name, 'My Project')
  assert.equal(meta.path, normalizedRepo)
  assert.deepEqual(meta.worktreePaths, [normalizedRepo, normalizedWorktree])
  assert.equal(meta.enabled, true)
  assert.equal(meta.rulesOverride, null)
  assert.equal(meta.scheduleOverride, null)
  assert.equal(meta.modelOverride, null)
  assert.equal(meta.maxNotes, null)
  assert.equal(meta.createdAt, meta.updatedAt)
  assert.match(meta.createdAt, /^\d{4}-\d{2}-\d{2}T/)
  const dir = getProjectDir(meta.id, root)
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'project.json'), 'utf8')), meta)
  assert.equal(fs.existsSync(path.join(dir, 'MEMORY.md')), true)
  assert.equal(readIndex(meta.id, root).includes('_No memories yet._'), true)

  const secondWorktree = path.join(base, 'Second WT')
  fs.mkdirSync(secondWorktree)
  const updated = ensureProject(
    { path: repo, name: 'Renamed', enabled: false, worktreePaths: [normalizedWorktree, secondWorktree] },
    root
  )
  assert.equal(updated.name, 'Renamed')
  assert.equal(updated.enabled, false)
  assert.deepEqual(updated.worktreePaths, [
    normalizedRepo,
    normalizedWorktree,
    normalizeRepoPath(secondWorktree)
  ])
  assert.equal(updated.createdAt, meta.createdAt)
  const again = ensureProject({ path: repo, name: 'Renamed', worktreePaths: [secondWorktree] }, root)
  assert.deepEqual(again.worktreePaths, updated.worktreePaths)
  assert.equal(again.enabled, false)

  assert.equal(projectExists(meta.id, root), true)
  assert.equal(projectExists('missing-12345678', root), false)
  assert.equal(getProjectMeta('missing-12345678', root), null)
  const stored = listStoredProjects(root)
  assert.equal(stored.length, 1)
  assert.equal(stored[0].id, meta.id)
  fs.mkdirSync(path.join(root, 'Bad_Name'), { recursive: true })
  fs.mkdirSync(path.join(root, 'corrupt-12345678'), { recursive: true })
  fs.writeFileSync(path.join(root, 'corrupt-12345678', 'project.json'), '{bad')
  assert.equal(listStoredProjects(root).length, 1)

  const saved = saveProjectMeta(
    meta.id,
    {
      id: 'other-12345678',
      name: 'Meta Name',
      rulesOverride: 'rules text',
      scheduleOverride: {
        enabled: true,
        frequency: 'weekly',
        timeOfDay: '9:99',
        weekday: -2
      },
      modelOverride: { mode: 'agent-cli', model: 'k', timeoutMs: 1000 },
      worktreePaths: [worktree],
      enabled: true
    } as Partial<ProjectMeta>,
    { root, now: new Date('2026-02-01T00:00:00.000Z') }
  )
  assert.equal(saved.id, meta.id)
  assert.equal(saved.name, 'Meta Name')
  assert.equal(saved.rulesOverride, 'rules text')
  assert.deepEqual(saved.scheduleOverride, {
    enabled: true,
    frequency: 'weekly',
    timeOfDay: '03:00',
    weekday: 0
  })
  assert.deepEqual(saved.modelOverride, { mode: 'agent-cli', model: 'k', timeoutMs: 10000 })
  assert.deepEqual(saved.worktreePaths, [normalizedWorktree])
  assert.equal(saved.enabled, true)
  assert.equal(saved.updatedAt, '2026-02-01T00:00:00.000Z')
  assert.deepEqual(getProjectMeta(meta.id, root), saved)
  expectMemoryError(() => saveProjectMeta('missing-12345678', {}, { root }), 'INVALID_INPUT')
})

testWithTemp('saveNote add/update/list/get formats markdown and folds history', (base) => {
  const { root, id } = makeProject(base, { repoName: 'demo-repo', name: 'Demo' })
  const t0 = new Date('2026-01-01T10:00:00.000Z')
  const t1 = new Date('2026-01-01T11:00:00.000Z')
  const t2 = new Date('2026-01-01T12:00:00.000Z')
  const t3 = new Date('2026-01-01T13:00:00.000Z')
  const t4 = new Date('2026-01-01T14:00:00.000Z')
  const t5 = new Date('2026-01-01T15:00:00.000Z')

  const added = saveNote(
    id,
    baseNote({ title: 'Build Steps', description: 'Run tests before commit' }),
    { root, now: t0, commit: false }
  )
  assert.equal(added.created, true)
  assert.equal(added.commit, null)
  const note = added.note
  assert.match(note.id, /^note_[0-9a-f]{12}$/)
  assert.equal(note.slug, 'build-steps')
  assert.equal(note.updated, t0.toISOString())
  assert.equal(note.expiresAt, null)
  assert.equal(note.source, 'manual')
  assert.equal(note.historyCount, 0)
  assert.equal(note.content, buildNoteFile(note))
  const lines = note.content.split('\n')
  assert.equal(lines[0], '---')
  assert.equal(lines[1], `id: ${JSON.stringify(note.id)}`)
  assert.equal(lines[2], 'title: "Build Steps"')
  assert.equal(lines[3], 'category: "reference"')
  assert.equal(lines[4], 'description: "Run tests before commit"')
  assert.equal(lines[5], `updated: "${t0.toISOString()}"`)
  assert.equal(lines[6], 'source: "manual"')
  assert.equal(lines[7], '---')
  assert.equal(lines[8], '')
  assert.equal(lines[9], '# Build Steps')
  assert.equal(lines[10], '')
  assert.equal(lines[11], '[Current Memory]')
  assert.equal(lines[12], 'Why:')
  assert.equal(lines[13], 'Why it matters')
  assert.equal(lines[14], '')
  assert.equal(lines[15], 'How to apply:')
  assert.equal(lines[16], 'How to apply it')
  assert.equal(note.content.endsWith('\n'), true)
  assert.equal(note.content.includes('[Memory History]'), false)
  assert.deepEqual(parseNoteFile(note.content, note.slug), note)

  assert.deepEqual(getNote(id, 'build-steps', root), note)
  assert.deepEqual(getNote(id, note.id, root), note)
  assert.equal(getNote(id, 'missing', root), null)
  assert.deepEqual(listNotes(id, root), [note])
  const views = listNoteViews(id, new Date('2026-01-02T00:00:00.000Z'), root)
  assert.equal(views.length, 1)
  assert.equal(views[0].bytes, Buffer.byteLength(note.content, 'utf8'))
  assert.equal(views[0].expired, false)
  assert.equal(views[0].expiresInMs, null)

  const index = readIndex(id, root)
  assert.equal(
    index.split('\n')[0],
    '<!-- project-memory:index:start (auto-generated; do not edit; edit topics/<slug>.md instead) -->'
  )
  assert.match(index, /# Project Memory Index/)
  assert.match(index, /## \[reference\]/)
  assert.match(index, /- \*\*Build Steps\*\* — `build-steps` — Run tests before commit/)
  assert.match(index, /<!-- project-memory:index:end -->/)
  assert.equal(index.includes('## [convention]'), false)

  const upd1 = saveNote(
    id,
    baseNote({ id: note.id, title: 'Build Steps', description: 'Updated summary' }),
    { root, now: t1, commit: false }
  )
  assert.equal(upd1.created, false)
  assert.equal(upd1.note.id, note.id)
  assert.equal(upd1.note.slug, 'build-steps')
  assert.equal(upd1.note.updated, t1.toISOString())
  assert.equal(upd1.note.historyCount, 0)
  assert.equal(upd1.note.description, 'Updated summary')
  assert.equal(upd1.note.source, 'manual')
  assert.equal(upd1.note.content.includes('[Memory History]'), false)

  const upd2 = saveNote(
    id,
    baseNote({ id: note.id, title: 'Build Steps', description: 'Updated summary', why: 'Why two', how: 'How two' }),
    { root, now: t2, commit: false }
  )
  assert.equal(upd2.note.historyCount, 1)
  assert.equal(upd2.note.content.includes(`### ${t1.toISOString()}`), true)
  assert.equal(upd2.note.content.includes('Why it matters'), true)
  assert.ok(upd2.note.content.indexOf('[Current Memory]') < upd2.note.content.indexOf('[Memory History]'))
  assert.equal(parseNoteFile(upd2.note.content, 'build-steps')?.historyCount, 1)

  const upd3 = saveNote(
    id,
    baseNote({ slug: 'build-steps', title: 'Build Steps', description: 'Updated summary', why: 'Why three', how: 'How three' }),
    { root, now: t3, commit: false }
  )
  assert.equal(upd3.note.historyCount, 2)
  const upd4 = saveNote(
    id,
    baseNote({ id: note.id, title: 'Build Steps', description: 'Updated summary', why: 'Why four', how: 'How four' }),
    { root, now: t4, commit: false }
  )
  assert.equal(upd4.note.historyCount, 3)
  const upd5 = saveNote(
    id,
    baseNote({ id: note.id, title: 'Build Steps', description: 'Updated summary', why: 'Why five', how: 'How five' }),
    { root, now: t5, commit: false }
  )
  assert.equal(upd5.note.historyCount, 3)
  const historyContent = upd5.note.content
  assert.ok(historyContent.indexOf(`### ${t4.toISOString()}`) < historyContent.indexOf(`### ${t3.toISOString()}`))
  assert.ok(historyContent.indexOf(`### ${t3.toISOString()}`) < historyContent.indexOf(`### ${t2.toISOString()}`))
  assert.equal(historyContent.includes(`### ${t1.toISOString()}`), false)
  assert.equal(historyContent.includes('Why it matters'), false)

  const t6 = new Date('2026-01-01T16:00:00.000Z')
  const auto = saveNote(
    id,
    baseNote({
      id: note.id,
      title: 'Build Steps',
      description: 'Updated summary',
      why: 'Why five',
      how: 'How five',
      source: 'auto'
    }),
    { root, now: t6, commit: false }
  )
  assert.equal(auto.note.source, 'auto')
  assert.equal(auto.note.historyCount, 3)

  const t7 = new Date('2026-01-01T17:00:00.000Z')
  const expiresUpd = saveNote(
    id,
    baseNote({
      id: note.id,
      title: 'Build Steps',
      description: 'Updated summary',
      why: 'Why five',
      how: 'How five',
      expiresAt: '2026-02-01T08:00:00+08:00'
    }),
    { root, now: t7, commit: false }
  )
  assert.equal(expiresUpd.note.expiresAt, '2026-02-01T00:00:00.000Z')
  assert.equal(expiresUpd.note.source, 'auto')
  const expiresLine = expiresUpd.note.content.split('\n').find((line) => line.startsWith('expiresAt:'))
  assert.equal(expiresLine, 'expiresAt: "2026-02-01T00:00:00.000Z"')

  const t8 = new Date('2026-01-01T18:00:00.000Z')
  const cleared = saveNote(
    id,
    baseNote({
      id: note.id,
      title: 'Build Steps',
      description: 'Updated summary',
      why: 'Why five',
      how: 'How five',
      expiresAt: ''
    }),
    { root, now: t8, commit: false }
  )
  assert.equal(cleared.note.expiresAt, null)
  assert.equal(cleared.note.content.includes('expiresAt:'), false)
  expectMemoryError(
    () =>
      saveNote(
        id,
        baseNote({
          id: note.id,
          title: 'Build Steps',
          description: 'Updated summary',
          why: 'Why five',
          how: 'How five',
          expiresAt: 'not-a-date'
        }),
        { root, now: new Date('2026-01-01T19:00:00.000Z'), commit: false }
      ),
    'INVALID_INPUT'
  )
  assert.deepEqual(getNote(id, 'build-steps', root), cleared.note)

  const t9 = new Date('2026-01-01T20:00:00.000Z')
  const tempSaved = saveNote(
    id,
    baseNote({
      title: 'Temp Window',
      category: 'temp',
      expiresAt: '2026-02-01T00:00:00.000Z'
    }),
    { root, now: t9, commit: false }
  )
  const before = toNoteView(tempSaved.note, new Date('2026-01-31T23:00:00.000Z'))
  assert.equal(before.expired, false)
  assert.equal(before.expiresInMs, 60 * 60 * 1000)
  const atExpiry = toNoteView(tempSaved.note, new Date('2026-02-01T00:00:00.000Z'))
  assert.equal(atExpiry.expired, true)
  assert.equal(atExpiry.expiresInMs, 0)
  const index2 = readIndex(id, root)
  assert.match(index2, /## \[temp\]/)
  assert.match(
    index2,
    /- \*\*Temp Window\*\* — `temp-window` — One line summary — expiresAt: 2026-02-01T00:00:00\.000Z/
  )
})

testWithTemp('rebuildIndex orders sections and entries deterministically', (base) => {
  const { root, id } = makeProject(base)
  const t = (hour: number): Date => new Date(Date.UTC(2026, 0, 1, hour, 0, 0))
  saveNote(id, baseNote({ title: 'Alpha Ref', category: 'reference' }), { root, now: t(1), commit: false })
  saveNote(id, baseNote({ title: 'Beta Conv', category: 'convention' }), { root, now: t(2), commit: false })
  saveNote(id, baseNote({ title: 'Gamma Ref', category: 'reference' }), { root, now: t(3), commit: false })
  saveNote(
    id,
    baseNote({ title: 'Delta Temp', category: 'temp', expiresAt: '2099-01-01T00:00:00.000Z' }),
    { root, now: t(4), commit: false }
  )
  const out = rebuildIndex(id, { root, now: t(5) })
  const index = readIndex(id, root)
  assert.equal(out, index)
  assert.ok(index.indexOf('## [reference]') < index.indexOf('## [convention]'))
  assert.ok(index.indexOf('## [convention]') < index.indexOf('## [temp]'))
  assert.ok(index.indexOf('`gamma-ref`') < index.indexOf('`alpha-ref`'))
  assert.match(index, /## \[convention\]\n- \*\*Beta Conv\*\* — `beta-conv` — One line summary/)
  assert.match(
    index,
    /## \[temp\]\n- \*\*Delta Temp\*\* — `delta-temp` — One line summary — expiresAt: 2099-01-01T00:00:00\.000Z/
  )
  assert.equal(
    index.split('\n')[0],
    '<!-- project-memory:index:start (auto-generated; do not edit; edit topics/<slug>.md instead) -->'
  )
  assert.equal(index.trimEnd().split('\n').pop(), '<!-- project-memory:index:end -->')
})

testWithTemp('rebuildIndex renders every active note when maxNotes is unlimited (no 50-entry cap)', (base) => {
  const { root, id } = makeProject(base)
  const now = new Date('2026-01-01T00:00:00.000Z')
  for (let i = 0; i < 60; i++) {
    saveNote(
      id,
      baseNote({
        title: `Unlimited Note ${i}`,
        category: i % 2 === 0 ? 'reference' : 'convention',
        description: `Description ${i}`,
        why: 'w',
        how: 'h'
      }),
      { root, now: new Date(now.getTime() + i * 1000), commit: false }
    )
  }
  assert.equal(effectiveMaxNotesForProject(id, root), 0)
  const stored = readIndex(id, root)
  const rebuilt = rebuildIndex(id, { root, now })
  assert.equal(rebuilt, stored)
  const entries = rebuilt.split('\n').filter((line) => line.startsWith('- **'))
  assert.equal(entries.length, 60)
  assert.ok(rebuilt.includes('`unlimited-note-0`'))
  assert.ok(rebuilt.includes('`unlimited-note-59`'))
  assert.equal(rebuilt.includes('Showing'), false)
})

testWithTemp('rebuildIndex caps entries at maxNotes and appends a search hint when notes overflow', (base) => {
  const { root, id } = makeProject(base)
  const now = new Date('2026-01-01T00:00:00.000Z')
  for (let i = 0; i < 25; i++) {
    saveNote(
      id,
      baseNote({ title: `Overflow Note ${i}`, description: `d${i}`, why: 'w', how: 'h' }),
      { root, now: new Date(now.getTime() + i * 1000), commit: false }
    )
  }
  saveConfig({ maxNotes: 20 } as unknown as Partial<GlobalConfig>, root)
  assert.equal(effectiveMaxNotesForProject(id, root), 20)
  const capped = rebuildIndex(id, { root, now })
  assert.equal(capped.split('\n').filter((line) => line.startsWith('- **')).length, 20)
  assert.ok(capped.includes('_Showing 20 of 25 memories (maxNotes=20).'))
  assert.match(capped, /pmem search --project <path> --query "<keywords>"/)
  assert.ok(capped.indexOf('Showing 20 of 25') < capped.indexOf('<!-- project-memory:index:end -->'))

  saveProjectMeta(id, { maxNotes: 0 }, { root })
  const unlimited = rebuildIndex(id, { root, now })
  assert.equal(unlimited.split('\n').filter((line) => line.startsWith('- **')).length, 25)
  assert.equal(unlimited.includes('Showing'), false)
})

testWithTemp('NOTE_LIMIT_REACHED applies to active notes and still allows updates', (base) => {
  const { root, id } = makeProject(base)
  saveConfig({ maxNotes: 50 } as unknown as Partial<GlobalConfig>, root)
  const created = new Date('2026-01-01T00:00:00.000Z')
  const notes: Note[] = []
  for (let i = 0; i < 49; i++) {
    const saved = saveNote(
      id,
      baseNote({ title: `Ref ${i}`, description: `d${i}`, why: 'w', how: 'h' }),
      { root, now: created, commit: false }
    )
    notes.push(saved.note)
  }
  saveNote(
    id,
    baseNote({
      title: 'Old Temp',
      category: 'temp',
      expiresAt: '2026-01-02T00:00:00.000Z'
    }),
    { root, now: created, commit: false }
  )
  assert.equal(listNotes(id, root).length, 50)
  const now = new Date('2026-01-03T00:00:00.000Z')
  const fit = saveNote(id, baseNote({ title: 'Ref 49', description: 'd49', why: 'w', how: 'h' }), {
    root,
    now,
    commit: false
  })
  assert.equal(fit.created, true)
  assert.equal(listNotes(id, root).length, 51)
  const limitError = expectMemoryError(
    () => saveNote(id, baseNote({ title: 'Ref 50' }), { root, now, commit: false }),
    'NOTE_LIMIT_REACHED'
  )
  assert.equal(
    limitError.message,
    'This project already has 50 active memories; delete or expire some first.'
  )
  const update = saveNote(
    id,
    baseNote({ id: notes[0].id, title: 'Ref 0', description: 'changed', why: 'w2', how: 'h2' }),
    { root, now, commit: false }
  )
  assert.equal(update.created, false)
  assert.equal(update.note.historyCount, 1)
  assert.equal(listNotes(id, root).length, 51)
})

testWithTemp('maxNotes defaults to 0 (unlimited) and allows more than 50 active notes', (base) => {
  const { root, id, meta } = makeProject(base)
  assert.equal(meta.maxNotes, null)
  assert.equal(loadConfig(root).maxNotes, 0)
  assert.equal(defaultConfig().maxNotes, 0)

  // Legacy config.json without maxNotes parses as 0 (unlimited).
  fs.writeFileSync(
    path.join(root, 'config.json'),
    JSON.stringify({
      version: 1,
      extractionRules: DEFAULT_EXTRACTION_RULES,
      execution: { mode: 'openai-http' },
      schedule: { enabled: false },
      collector: {},
      updatedAt: '2026-01-01T00:00:00.000Z'
    })
  )
  assert.equal(loadConfig(root).maxNotes, 0)

  const now = new Date('2026-01-01T00:00:00.000Z')
  for (let i = 0; i < 55; i++) {
    const saved = saveNote(
      id,
      baseNote({ title: `Unlimited ${i}`, description: `d${i}`, why: 'w', how: 'h' }),
      { root, now, commit: false }
    )
    assert.equal(saved.created, true)
  }
  assert.equal(listNotes(id, root).length, 55)
  const extra = saveNote(
    id,
    baseNote({ title: 'Unlimited 55', description: 'd55', why: 'w', how: 'h' }),
    { root, now, commit: false }
  )
  assert.equal(extra.created, true)
  assert.equal(listNotes(id, root).length, 56)
  assert.equal(effectiveMaxNotesForProject(id, root), 0)
})

testWithTemp('maxNotes caps globally, project override wins, and the error message uses the effective cap', (base) => {
  const { root, id } = makeProject(base)
  const now = new Date('2026-01-01T00:00:00.000Z')
  saveConfig({ maxNotes: 30 } as unknown as Partial<GlobalConfig>, root)
  assert.equal(loadConfig(root).maxNotes, 30)
  for (let i = 0; i < 30; i++) {
    saveNote(
      id,
      baseNote({ title: `Capped ${i}`, description: `d${i}`, why: 'w', how: 'h' }),
      { root, now, commit: false }
    )
  }
  expectMemoryError(
    () => saveNote(id, baseNote({ title: 'Blocked By Global' }), { root, now, commit: false }),
    'NOTE_LIMIT_REACHED',
    /already has 30 active memories/
  )

  // Project override 0 explicitly lifts the global hard cap.
  const overridden = saveProjectMeta(id, { maxNotes: 0 }, { root })
  assert.equal(overridden.maxNotes, 0)
  assert.equal(loadConfig(root).maxNotes, 30)
  assert.equal(effectiveMaxNotesForProject(id, root), 0)
  const allowed = saveNote(id, baseNote({ title: 'Allowed By Override' }), { root, now, commit: false })
  assert.equal(allowed.created, true)
  assert.equal(listNotes(id, root).length, 31)

  // Project override 20 tightens below the global cap and blocks existing overflow.
  saveProjectMeta(id, { maxNotes: 20 }, { root })
  assert.equal(effectiveMaxNotesForProject(id, root), 20)
  expectMemoryError(
    () => saveNote(id, baseNote({ title: 'Blocked By Override' }), { root, now, commit: false }),
    'NOTE_LIMIT_REACHED',
    /already has 20 active memories/
  )

  // Clearing the override inherits the global cap again.
  saveProjectMeta(id, { maxNotes: null }, { root })
  assert.equal(getProjectMeta(id, root)?.maxNotes, null)
  assert.equal(effectiveMaxNotesForProject(id, root), 30)

  // Legacy project.json without maxNotes inherits the global cap.
  const metaPath = path.join(getProjectDir(id, root), 'project.json')
  const rawMeta = JSON.parse(fs.readFileSync(metaPath, 'utf8'))
  delete rawMeta.maxNotes
  fs.writeFileSync(metaPath, JSON.stringify(rawMeta, null, 2))
  assert.equal(getProjectMeta(id, root)?.maxNotes, null)
  assert.equal(effectiveMaxNotesForProject(id, root), 30)
})

testWithTemp('note bytes limit is enforced at 16384 without writing', (base) => {
  const { root, id } = makeProject(base)
  const now = new Date('2026-01-01T00:00:00.000Z')
  const fixed = {
    title: 'Size Test',
    category: 'convention' as const,
    description: 'Byte budget check',
    why: 'placeholder',
    how: 'Run it'
  }
  const dummy = {
    id: 'note_000000000000',
    slug: 'size-test',
    title: fixed.title,
    category: fixed.category,
    description: fixed.description,
    updated: now.toISOString(),
    expiresAt: null,
    source: 'manual' as const,
    why: '',
    how: fixed.how,
    history: []
  }
  const baseBytes = Buffer.byteLength(buildNoteFile(dummy), 'utf8')
  const whyLength = 16384 - baseBytes
  assert.ok(whyLength > 0)
  const exactWhy = 'a'.repeat(whyLength)
  assert.equal(Buffer.byteLength(buildNoteFile({ ...dummy, why: exactWhy }), 'utf8'), 16384)

  // A merged module note above the old 3 KB limit still fits comfortably.
  const merged = saveNote(
    id,
    { ...fixed, title: 'Merged Module Note', why: 'm'.repeat(5000) },
    { root, now, commit: false }
  )
  assert.equal(merged.created, true)
  assert.ok(Buffer.byteLength(merged.note.content, 'utf8') > 3072)
  assert.ok(Buffer.byteLength(merged.note.content, 'utf8') <= 16384)

  const saved = saveNote(id, { ...fixed, why: exactWhy }, { root, now, commit: false })
  assert.equal(saved.created, true)
  assert.equal(Buffer.byteLength(saved.note.content, 'utf8'), 16384)

  const notePath = path.join(getProjectDir(id, root), 'topics', `${saved.note.slug}.md`)
  const before = fs.readFileSync(notePath, 'utf8')
  const over = expectMemoryError(
    () =>
      saveNote(
        id,
        { ...fixed, why: exactWhy, how: `${fixed.how}!` },
        { root, now, commit: false }
      ),
    'NOTE_TOO_LARGE',
    /^Note is 16385 bytes; the limit is 16384 bytes\. Split it into single-topic notes or remove specific ticket IDs and large lists\.$/
  )
  assert.ok(over.message.includes('16385'))
  assert.equal(fs.readFileSync(notePath, 'utf8'), before)
  assert.equal(listNotes(id, root).length, 2)

  const beforeCount = listNotes(id, root).length
  expectMemoryError(
    () =>
      saveNote(
        id,
        { ...fixed, title: 'Another Big', why: 'x'.repeat(20000) },
        { root, now, commit: false }
      ),
    'NOTE_TOO_LARGE'
  )
  assert.equal(listNotes(id, root).length, beforeCount)
})

testWithTemp('secret guardrails reject credentials without leaking matched text', (base) => {
  const { root, id, projectDir } = makeProject(base)
  const samples: { field: 'title' | 'description' | 'why' | 'how'; value: string }[] = [
    { field: 'title', value: 'Use sk-proj-AbCdEf1234567890XYZ for calls' },
    { field: 'description', value: 'token ghp_aaaaaaaaaaaaaaaaaaaaaaaa' },
    { field: 'why', value: 'pat github_pat_BBBBBBBBBBBBBBBBBBBBBBBB' },
    { field: 'title', value: 'aws AKIAABCDEFGHIJKLMNOP' },
    { field: 'description', value: 'aws ASIA1234567890ABCDEF' },
    { field: 'how', value: 'Authorization: Bearer abcdefghijklmnop.qrstu-1234' },
    { field: 'why', value: '-----BEGIN RSA PRIVATE KEY-----' },
    { field: 'how', value: 'slack xoxb-1234567890-abcdef' },
    { field: 'description', value: 'gitlab glpat-CCCCCCCCCCCCCCCCCCCC' },
    { field: 'how', value: 'google AIzaDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD' }
  ]
  const now = new Date('2026-01-01T00:00:00.000Z')
  for (let i = 0; i < samples.length; i++) {
    const sample = samples[i]
    const check = containsSecret(sample.value)
    assert.equal(check.matched, true, `sample ${i} should match`)
    assert.ok(check.kind)
    const input = baseNote({
      title: `Safe ${i}`,
      description: `Safe description ${i}`,
      why: 'safe why',
      how: 'safe how'
    })
    ;(input as unknown as Record<string, unknown>)[sample.field] = sample.value
    const error = expectMemoryError(
      () => saveNote(id, input, { root, now, commit: false }),
      'SECRET_DETECTED',
      /^Potential credential detected \(.+\)\. Remove secrets before saving\.$/
    )
    assert.equal(error.message.includes(sample.value), false)
  }
  assert.equal(listNotes(id, root).length, 0)
  assert.equal(fs.existsSync(path.join(projectDir, 'topics')), false)
  assert.deepEqual(containsSecret(''), { matched: false })
  assert.deepEqual(containsSecret('plain project notes without credentials'), { matched: false })
  assert.equal(containsSecret('see sk-ant-api03-1234567890abcdefgh').matched, true)

  const saved = saveNote(id, baseNote({ title: 'Clean Note' }), { root, now, commit: false })
  const updateError = expectMemoryError(
    () =>
      saveNote(
        id,
        baseNote({ id: saved.note.id, title: 'Clean Note', why: `token ${samples[0].value}` }),
        { root, now: new Date('2026-01-02T00:00:00.000Z'), commit: false }
      ),
    'SECRET_DETECTED'
  )
  assert.equal(updateError.message.includes(samples[0].value), false)
  assert.deepEqual(getNote(id, 'clean-note', root), saved.note)
})

testWithTemp('deleteNote with reject writes rejected.json and candidate matching works', (base) => {
  const { root, id, projectDir } = makeProject(base)
  const t0 = new Date('2026-02-01T00:00:00.000Z')
  const t1 = new Date('2026-02-01T01:00:00.000Z')
  saveNote(id, baseNote({ title: 'Release Checklist', description: 'Run release checklist steps' }), {
    root,
    now: t0,
    commit: false
  })
  const deleted = deleteNote(id, 'release-checklist', { root, now: t1, reject: true, commit: false })
  assert.equal(deleted.deleted.slug, 'release-checklist')
  assert.equal(deleted.commit, null)
  assert.ok(deleted.rejected)
  const entry = deleted.rejected as RejectedEntry
  assert.match(entry.id, /^rej_[0-9a-f]{12}$/)
  assert.equal(entry.title, 'Release Checklist')
  assert.equal(entry.description, 'Run release checklist steps')
  assert.equal(entry.titleFingerprint, fingerprintText('Release Checklist'))
  assert.equal(entry.descriptionFingerprint, fingerprintText('Run release checklist steps'))
  assert.equal(entry.rejectedAt, t1.toISOString())
  assert.equal(getNote(id, 'release-checklist', root), null)
  assert.equal(listNotes(id, root).length, 0)
  assert.deepEqual(getRejected(id, root), [entry])
  const rejectedFile = JSON.parse(fs.readFileSync(path.join(projectDir, 'rejected.json'), 'utf8'))
  assert.equal(Array.isArray(rejectedFile), true)
  assert.equal(rejectedFile.length, 1)
  assert.match(readIndex(id, root), /_No memories yet\._/)

  assert.equal(isRejectedCandidate(id, { title: 'Release Checklist', description: 'different' }, root), true)
  assert.equal(
    isRejectedCandidate(
      id,
      { title: 'Other title', description: '  run   RELEASE   checklist steps ' },
      root
    ),
    true
  )
  assert.equal(isRejectedCandidate(id, { title: 'Other title', description: 'unrelated' }, root), false)
  assert.equal(isRejectedCandidate(id, { title: 'Other title', description: '   ' }, root), false)
  assert.equal(isRejectedCandidate(id, { description: 'Run release checklist steps' }, root), true)
  assert.equal(isRejectedCandidate(id, {}, root), false)

  const dup = addRejected(
    id,
    { title: 'Release Checklist', description: 'Run release checklist steps' },
    { root, now: t1 }
  )
  assert.equal(dup.added, false)
  assert.equal(dup.entry.id, entry.id)
  assert.equal(dup.commit, null)
  const emptyDesc = addRejected(id, { title: 'Empty Desc', description: '   ' }, { root, now: t1 })
  assert.equal(emptyDesc.added, true)
  assert.equal(emptyDesc.entry.descriptionFingerprint, '')
  assert.equal(emptyDesc.entry.titleFingerprint, fingerprintText('Empty Desc'))
  const expectedId = `rej_${crypto
    .createHash('sha256')
    .update(`${emptyDesc.entry.titleFingerprint}|`)
    .digest('hex')
    .slice(0, 12)}`
  assert.equal(emptyDesc.entry.id, expectedId)
  assert.equal(getRejected(id, root).length, 2)
  assert.equal(isRejectedCandidate(id, { title: 'Empty Desc', description: 'anything' }, root), true)
  assert.equal(isRejectedCandidate(id, { title: 'Unrelated', description: '' }, root), false)

  const filtered = filterNotRejected(
    id,
    [
      { title: 'Release Checklist' },
      { title: 'Keep Me' },
      { title: 'Other', description: 'Run release checklist steps' }
    ],
    root
  )
  assert.deepEqual(filtered, [{ title: 'Keep Me' }])

  const removed = removeRejected(id, emptyDesc.entry.id, { root })
  assert.equal(removed.removed, true)
  assert.equal(removed.commit, null)
  assert.equal(getRejected(id, root).length, 1)
  const removedAgain = removeRejected(id, emptyDesc.entry.id, { root })
  assert.equal(removedAgain.removed, false)

  const second = saveNote(id, baseNote({ title: 'Second Note' }), { root, now: t1, commit: false }).note
  const plainDelete = deleteNote(id, second.slug, { root, now: t1, reject: false, commit: false })
  assert.equal(plainDelete.rejected, null)
  assert.equal(getRejected(id, root).length, 1)
  expectMemoryError(() => deleteNote(id, 'missing-slug', { root }), 'INVALID_INPUT')
})

testWithTemp('sweepExpired removes only expired temp notes, rebuilds index and commits', (base) => {
  const { root, id, projectDir } = makeProject(base)
  const created = new Date('2026-01-01T00:00:00.000Z')
  const expired = saveNote(
    id,
    baseNote({ title: 'Expired', category: 'temp', expiresAt: '2026-02-01T00:00:00.000Z' }),
    { root, now: created, commit: false }
  ).note
  const exact = saveNote(
    id,
    baseNote({ title: 'Exact Now', category: 'temp', expiresAt: '2026-03-01T00:00:00.000Z' }),
    { root, now: created, commit: false }
  ).note
  const future = saveNote(
    id,
    baseNote({ title: 'Future', category: 'temp', expiresAt: '2026-04-01T00:00:00.000Z' }),
    { root, now: created, commit: false }
  ).note
  const reference = saveNote(
    id,
    baseNote({ title: 'Past Ref', category: 'reference', expiresAt: '2026-01-02T00:00:00.000Z' }),
    { root, now: created, commit: false }
  ).note
  const convention = saveNote(id, baseNote({ title: 'Keep Convention', category: 'convention' }), {
    root,
    now: created,
    commit: false
  }).note

  const first = sweepExpired(id, '2026-03-01T00:00:00.000Z', { root, commit: false })
  assert.deepEqual(first.removed.map((note) => note.slug).sort(), [expired.slug, exact.slug].sort())
  assert.equal(first.commit, null)
  assert.equal(fs.existsSync(path.join(projectDir, '.git')), false)
  assert.deepEqual(
    listNotes(id, root).map((note) => note.slug).sort(),
    [future.slug, reference.slug, convention.slug].sort()
  )
  const index1 = readIndex(id, root)
  assert.equal(index1.includes('`expired`'), false)
  assert.equal(index1.includes('`exact-now`'), false)
  assert.equal(index1.includes('`future`'), true)
  assert.equal(index1.includes('`past-ref`'), true)

  const second = sweepExpired(id, '2026-05-01T00:00:00.000Z', { root })
  assert.deepEqual(second.removed.map((note) => note.slug), [future.slug])
  assert.notEqual(second.commit, null)
  assert.match(second.commit as string, /^[0-9a-f]{40}$/)
  const history = getHistory(id, 5, root)
  assert.equal(history[0].sha, second.commit)
  assert.equal(history[0].subject, `mem: expire ${future.slug}`)
  assert.equal(readIndex(id, root).includes('`future`'), false)
  assert.deepEqual(
    listNotes(id, root).map((note) => note.slug).sort(),
    [reference.slug, convention.slug].sort()
  )

  const commitCount = getHistory(id, 100, root).length
  const empty = sweepExpired(id, '2026-05-02T00:00:00.000Z', { root })
  assert.deepEqual(empty.removed, [])
  assert.equal(empty.commit, null)
  assert.equal(getHistory(id, 100, root).length, commitCount)
  const numeric = sweepExpired(id, Date.parse('2026-06-01T00:00:00.000Z'), {
    root,
    commit: false
  })
  assert.equal(numeric.removed.length, 0)
})

testWithTemp('watermark defaults, dedupes processedIds to 500 and keeps 20 newest runs', (base) => {
  const { root, id } = makeProject(base)
  const initial = loadWatermark(id, root)
  assert.deepEqual(initial, {
    lastConsolidatedAt: null,
    lastCheckedAt: null,
    lastCommit: null,
    processedIds: [],
    runs: []
  })

  const wm1 = updateWatermark(
    id,
    {
      processedIdsToAdd: ['a', 'b', 'a'],
      lastConsolidatedAt: '2026-01-01T00:00:00.000Z',
      lastCheckedAt: '2026-01-01T01:00:00.000Z',
      lastCommit: 'abc1234'
    },
    { root }
  )
  assert.deepEqual(wm1.processedIds, ['b', 'a'])
  assert.equal(wm1.lastConsolidatedAt, '2026-01-01T00:00:00.000Z')
  assert.equal(wm1.lastCheckedAt, '2026-01-01T01:00:00.000Z')
  assert.equal(wm1.lastCommit, 'abc1234')
  assert.equal(fs.existsSync(path.join(getProjectDir(id, root), 'watermark.json')), true)

  const manyIds = Array.from({ length: 600 }, (_, i) => `id-${i}`)
  const wm2 = updateWatermark(id, { processedIdsToAdd: manyIds }, { root })
  assert.equal(wm2.processedIds.length, 500)
  assert.equal(wm2.processedIds[0], 'id-100')
  assert.equal(wm2.processedIds[499], 'id-599')
  const wm3 = updateWatermark(id, { processedIdsToAdd: ['id-599', 'new-id'] }, { root })
  assert.equal(wm3.processedIds.length, 500)
  assert.equal(wm3.processedIds[499], 'new-id')
  assert.equal(wm3.processedIds[498], 'id-599')
  assert.equal(wm3.processedIds.includes('id-99'), false)

  const makeRun = (at: string, model = 'm'): RunRecord => ({
    at,
    model,
    mode: 'openai-http',
    added: 1,
    updated: 0,
    deleted: 0,
    expired: 0,
    tokens: { prompt: 2, completion: 3, total: 5 },
    commit: null,
    summary: 'ok'
  })
  let latest = wm3
  for (let i = 0; i < 25; i++) {
    const at = `2026-01-01T00:${String(i).padStart(2, '0')}:00.000Z`
    latest = updateWatermark(id, { run: makeRun(at, `model-${i}`) }, { root })
  }
  assert.equal(latest.runs.length, 20)
  assert.equal(latest.runs[0].model, 'model-24')
  assert.equal(latest.runs[19].model, 'model-5')
  for (let i = 1; i < latest.runs.length; i++) {
    assert.ok(Date.parse(latest.runs[i - 1].at) >= Date.parse(latest.runs[i].at))
  }
  const older = updateWatermark(id, { run: makeRun('2025-12-31T00:00:00.000Z', 'old') }, { root })
  assert.equal(older.runs.length, 20)
  assert.equal(older.runs.some((run) => run.model === 'old'), false)
  const newer = updateWatermark(id, { run: makeRun('2027-01-01T00:00:00.000Z', 'new') }, { root })
  assert.equal(newer.runs[0].model, 'new')
  assert.equal(newer.runs.length, 20)
  assert.equal(newer.runs[19].model, 'model-6')

  const saved = saveWatermark(
    id,
    {
      lastConsolidatedAt: null,
      lastCheckedAt: null,
      lastCommit: null,
      processedIds: ['x', 'x', 'y'],
      runs: [
        makeRun('2026-01-01T00:00:00.000Z', 'first'),
        makeRun('2026-02-01T00:00:00.000Z', 'second')
      ]
    },
    { root }
  )
  assert.deepEqual(saved.processedIds, ['x', 'y'])
  assert.equal(saved.runs[0].model, 'second')
  assert.equal(saved.runs[1].model, 'first')
  assert.deepEqual(loadWatermark(id, root), saved)

  const cleared = updateWatermark(
    id,
    { lastConsolidatedAt: null, lastCheckedAt: null, lastCommit: null },
    { root }
  )
  assert.equal(cleared.lastConsolidatedAt, null)
  assert.equal(cleared.lastCheckedAt, null)
  assert.equal(cleared.lastCommit, null)

  const wmFile = path.join(getProjectDir(id, root), 'watermark.json')
  fs.writeFileSync(wmFile, '{not json')
  const corruptLoaded = loadWatermark(id, root)
  assert.deepEqual(corruptLoaded, {
    lastConsolidatedAt: null,
    lastCheckedAt: null,
    lastCommit: null,
    processedIds: [],
    runs: []
  })
  assert.equal(fs.readFileSync(wmFile, 'utf8'), '{not json')
})

testWithTemp('watermark loads legacy files without sessionWatermarks and merges session/source progress', (base) => {
  const { root, id } = makeProject(base)
  const dir = getProjectDir(id, root)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(
    path.join(dir, 'watermark.json'),
    JSON.stringify({
      lastConsolidatedAt: '2026-01-01T00:00:00.000Z',
      processedIds: ['a'],
      runs: []
    })
  )
  const legacy = loadWatermark(id, root)
  assert.equal(legacy.sessionWatermarks, undefined)
  assert.equal(legacy.sourceWatermarks, undefined)
  assert.deepEqual(legacy.processedIds, ['a'])

  const updated = updateWatermark(
    id,
    {
      sessionWatermarks: { s1: 100, s2: 20 },
      sourceWatermarks: { orcaTasks: 'orca:sig', kimi: 'kimi:sig' }
    },
    { root }
  )
  assert.deepEqual(updated.sessionWatermarks, { s1: 100, s2: 20 })
  assert.deepEqual(updated.sourceWatermarks, { orcaTasks: 'orca:sig', kimi: 'kimi:sig' })

  const merged = updateWatermark(
    id,
    {
      sessionWatermarks: { s1: 80, s3: 5 },
      sourceWatermarks: { sessionActivity: 'session:sig' },
      processedIdsToAdd: ['b']
    },
    { root }
  )
  assert.deepEqual(merged.sessionWatermarks, { s1: 100, s2: 20, s3: 5 })
  assert.deepEqual(merged.sourceWatermarks, {
    orcaTasks: 'orca:sig',
    kimi: 'kimi:sig',
    sessionActivity: 'session:sig'
  })
  assert.deepEqual(loadWatermark(id, root), merged)

  const sanitized = saveWatermark(
    id,
    {
      lastConsolidatedAt: null,
      processedIds: [],
      runs: [],
      sessionWatermarks: { '  ': 1, ok: 7, bad: -1, nan: Number.NaN } as Record<string, number>,
      sourceWatermarks: { orcaTasks: '  ', kimi: 'k', bogus: 'x' } as unknown as {
        orcaTasks?: string
        kimi?: string
        sessionActivity?: string
      }
    },
    { root }
  )
  assert.deepEqual(sanitized.sessionWatermarks, { ok: 7 })
  assert.deepEqual(sanitized.sourceWatermarks, { kimi: 'k' })
})

testWithTemp('Git history, diff, rollback and watermark ignore work with isolated global config', (base) => {
  const envKeys = ['HOME', 'XDG_CONFIG_HOME', 'GIT_CONFIG_NOSYSTEM', 'GIT_CONFIG_GLOBAL'] as const
  const savedEnv: Record<string, string | undefined> = {}
  for (const key of envKeys) savedEnv[key] = process.env[key]
  const fakeHome = path.join(base, 'home')
  fs.mkdirSync(fakeHome, { recursive: true })
  process.env.HOME = fakeHome
  process.env.XDG_CONFIG_HOME = path.join(fakeHome, '.config')
  process.env.GIT_CONFIG_NOSYSTEM = '1'
  delete process.env.GIT_CONFIG_GLOBAL
  try {
    const root = path.join(base, 'root')
    const repo = path.join(base, 'git-repo')
    fs.mkdirSync(repo, { recursive: true })
    const meta = ensureProject({ path: repo, name: 'Git Demo' }, root)
    const id = meta.id
    const projectDir = getProjectDir(id, root)
    assert.equal(fs.existsSync(path.join(projectDir, '.git')), false)
    assert.deepEqual(getHistory(id, 10, root), [])
    assert.equal(fs.existsSync(path.join(projectDir, '.git')), false)

    assert.equal(initGit(id, root), true)
    assert.equal(fs.existsSync(path.join(projectDir, '.git')), true)
    const gitignore = fs.readFileSync(path.join(projectDir, '.gitignore'), 'utf8')
    assert.match(gitignore, /^watermark\.json$/m)
    assert.equal(gitignore, 'watermark.json\n')
    assert.equal(runGit(projectDir, 'config', 'user.name').trim(), 'Project Memory')
    assert.equal(runGit(projectDir, 'config', 'user.email').trim(), 'project-memory@local')
    assert.equal(runGit(projectDir, 'config', 'commit.gpgsign').trim(), 'false')

    const t1 = new Date('2026-01-01T10:00:00.000Z')
    const addedA = saveNote(id, baseNote({ title: 'Note A', description: 'First' }), {
      root,
      now: t1
    })
    assert.match(addedA.commit as string, /^[0-9a-f]{40}$/)
    const commitA = addedA.commit as string
    const noteA = addedA.note
    const t2 = new Date('2026-01-01T11:00:00.000Z')
    const addedB = saveNote(id, baseNote({ title: 'Note B', description: 'Second' }), {
      root,
      now: t2
    })
    const commitB = addedB.commit as string
    assert.notEqual(commitB, null)
    const noteB = addedB.note

    const h1 = getHistory(id, 10, root)
    assert.equal(h1.length, 2)
    assert.equal(h1[0].sha, commitB)
    assert.equal(h1[0].subject, 'mem: add note-b')
    assert.equal(h1[0].author, 'Project Memory')
    assert.equal(h1[1].sha, commitA)
    assert.equal(h1[1].subject, 'mem: add note-a')
    assert.match(h1[0].shortSha, /^[0-9a-f]{7,}$/)
    assert.equal(Number.isNaN(Date.parse(h1[0].date)), false)
    assert.equal(getHistory(id, 1, root).length, 1)
    assert.equal(getHistory(id, 0, root).length, 1)

    const wm = updateWatermark(
      id,
      { processedIdsToAdd: ['x'], lastConsolidatedAt: t2.toISOString() },
      { root, commit: true }
    )
    assert.equal(fs.existsSync(path.join(projectDir, 'watermark.json')), true)
    assert.equal(wm.lastConsolidatedAt, t2.toISOString())
    const tracked = runGit(projectDir, 'ls-files').split('\n').filter(Boolean)
    assert.equal(tracked.includes('watermark.json'), false)
    assert.equal(tracked.includes('.gitignore'), true)
    assert.equal(tracked.includes('project.json'), true)
    assert.equal(tracked.includes('MEMORY.md'), true)
    assert.equal(tracked.includes('topics/note-a.md'), true)
    assert.equal(runGit(projectDir, 'status', '--porcelain').trim(), '')

    const t3 = new Date('2026-01-01T12:00:00.000Z')
    const updatedA = saveNote(
      id,
      baseNote({
        id: noteA.id,
        title: 'Note A',
        description: 'First changed',
        why: 'new why',
        how: 'new how'
      }),
      { root, now: t3 }
    )
    const commitM = updatedA.commit as string
    assert.equal(updatedA.note.historyCount, 1)
    assert.equal(getHistory(id, 1, root)[0].subject, 'mem: update note-a')
    const deletedB = deleteNote(id, noteB.slug, { root, now: t3 })
    const commitD = deletedB.commit as string
    assert.equal(getHistory(id, 1, root)[0].subject, 'mem: delete note-b')
    assert.equal(getNote(id, noteB.slug, root), null)
    assert.equal(getNote(id, noteA.slug, root)?.why, 'new why')

    const diffA = getCommitDiff(id, commitA.slice(0, 7), root)
    assert.equal(diffA.sha, commitA)
    assert.equal(diffA.subject, 'mem: add note-a')
    assert.equal(Number.isNaN(Date.parse(diffA.date)), false)
    assert.ok(diffA.stat.includes('topics/note-a.md'))
    assert.ok(diffA.diff.includes('# Note A'))
    assert.ok(diffA.diff.length <= 150000)
    assert.ok(diffA.shortSha.length >= 7)
    expectMemoryError(() => getCommitDiff(id, 'not-a-sha', root), 'INVALID_COMMIT')
    expectMemoryError(() => getCommitDiff(id, 'abc', root), 'INVALID_COMMIT')
    expectMemoryError(() => getCommitDiff(id, 'deadbeef', root), 'INVALID_COMMIT')
    expectMemoryError(() => getCommitDiff(id, 'HEAD~999', root), 'INVALID_COMMIT')

    const wmBefore = loadWatermark(id, root)
    const rollback = rollbackToCommit(id, commitB, { root })
    assert.match(rollback.commit, /^[0-9a-f]{40}$/)
    assert.notEqual(rollback.commit, commitD)
    assert.ok(rollback.restoredFiles.includes('topics/note-a.md'))
    assert.ok(rollback.restoredFiles.includes('topics/note-b.md'))
    assert.equal(
      rollback.restoredFiles.some(
        (file) =>
          file.startsWith('/') ||
          file.includes('..') ||
          file === 'watermark.json' ||
          file.startsWith('.git/')
      ),
      false
    )
    const restoredA = getNote(id, 'note-a', root)
    assert.ok(restoredA)
    assert.equal(restoredA?.why, noteA.why)
    assert.equal(restoredA?.description, noteA.description)
    assert.equal(restoredA?.historyCount, 0)
    const restoredB = getNote(id, 'note-b', root)
    assert.ok(restoredB)
    assert.equal(restoredB?.description, noteB.description)
    assert.equal(readIndex(id, root).includes('`note-b`'), true)
    assert.deepEqual(loadWatermark(id, root), wmBefore)
    const historyAfter = getHistory(id, 20, root)
    assert.equal(historyAfter[0].sha, rollback.commit)
    assert.equal(
      historyAfter[0].subject,
      `rollback: restore to ${getCommitDiff(id, commitB, root).shortSha}`
    )
    const shas = historyAfter.map((commit) => commit.sha)
    assert.ok(shas.includes(commitA))
    assert.ok(shas.includes(commitB))
    assert.ok(shas.includes(commitM))
    assert.ok(shas.includes(commitD))
    assert.equal(runGit(projectDir, 'status', '--porcelain').trim(), '')
    const trackedAfter = runGit(projectDir, 'ls-files').split('\n').filter(Boolean)
    assert.equal(trackedAfter.includes('watermark.json'), false)

    const rollbackToA = rollbackToCommit(id, commitA, { root })
    assert.equal(getNote(id, 'note-b', root), null)
    assert.equal(fs.existsSync(path.join(projectDir, 'topics', 'note-b.md')), false)
    assert.ok(rollbackToA.restoredFiles.includes('topics/note-a.md'))
    assert.equal(rollbackToA.restoredFiles.includes('topics/note-b.md'), false)
    const rollbackAgain = rollbackToCommit(id, rollbackToA.commit, { root })
    assert.match(rollbackAgain.commit, /^[0-9a-f]{40}$/)
    assert.notEqual(rollbackAgain.commit, rollbackToA.commit)
    assert.equal(getHistory(id, 1, root)[0].sha, rollbackAgain.commit)
    expectMemoryError(() => rollbackToCommit(id, 'deadbeef', { root }), 'INVALID_COMMIT')
    expectMemoryError(() => rollbackToCommit(id, '../evil', { root }), 'INVALID_COMMIT')

    const addedC = saveNote(id, baseNote({ title: 'Note C', description: 'Third' }), {
      root,
      now: new Date('2026-01-01T13:00:00.000Z')
    })
    assert.notEqual(addedC.commit, null)
    const rejectedDelete = deleteNote(id, addedC.note.slug, {
      root,
      now: new Date('2026-01-01T14:00:00.000Z'),
      reject: true
    })
    assert.notEqual(rejectedDelete.commit, null)
    assert.equal(rejectedDelete.rejected?.title, 'Note C')
    const deleteDiff = getCommitDiff(id, rejectedDelete.commit as string, root)
    assert.equal(deleteDiff.subject, 'mem: delete note-c')
    assert.ok(deleteDiff.stat.includes('note-c.md'))
    assert.ok(deleteDiff.stat.includes('trash/'))
    assert.ok(deleteDiff.stat.includes('rejected.json'))
    assert.equal(getRejected(id, root).length, 1)

    const metaUpdated = saveProjectMeta(
      id,
      {
        enabled: false,
        rulesOverride: 'local rules',
        scheduleOverride: {
          enabled: true,
          frequency: 'weekly',
          timeOfDay: '25:00',
          weekday: 12
        }
      },
      { root, commit: true, now: new Date('2026-01-01T15:00:00.000Z') }
    )
    assert.equal(metaUpdated.id, id)
    assert.equal(metaUpdated.enabled, false)
    assert.equal(metaUpdated.rulesOverride, 'local rules')
    assert.equal(metaUpdated.updatedAt, '2026-01-01T15:00:00.000Z')
    assert.deepEqual(metaUpdated.scheduleOverride, {
      enabled: true,
      frequency: 'weekly',
      timeOfDay: '03:00',
      weekday: 6
    })
    assert.equal(getHistory(id, 1, root)[0].subject, 'project: update Git Demo')
    assert.deepEqual(getProjectMeta(id, root), metaUpdated)

    fs.rmSync(path.join(projectDir, 'topics', 'note-a.md'), { force: true })
    const rebuilt = rebuildIndex(id, { root, commit: true, message: 'mem: rebuild index' })
    assert.ok(rebuilt.includes('_No memories yet._'))
    assert.equal(getHistory(id, 1, root)[0].subject, 'mem: rebuild index')

    assert.equal(commitProject(id, 'noop', root), null)
    const noGit = ensureProject({ path: path.join(base, 'no-git-repo') }, root)
    assert.deepEqual(getHistory(noGit.id, 10, root), [])
    const noGitDir = getProjectDir(noGit.id, root)
    fs.writeFileSync(path.join(noGitDir, '.gitignore'), 'node_modules/\n')
    assert.equal(initGit(noGit.id, root), true)
    assert.equal(
      fs.readFileSync(path.join(noGitDir, '.gitignore'), 'utf8'),
      'node_modules/\nwatermark.json\n'
    )
    assert.deepEqual(getHistory(noGit.id, 10, root), [])
  } finally {
    for (const key of envKeys) {
      const original = savedEnv[key]
      if (original === undefined) delete process.env[key]
      else process.env[key] = original
    }
  }
})

testWithTemp('maybeCompactGitRepo is best-effort and never breaks on missing or invalid repositories', (base) => {
  const root = path.join(base, 'gc-root')
  const repo = path.join(base, 'gc-repo')
  fs.mkdirSync(repo, { recursive: true })
  const meta = ensureProject({ path: repo, name: 'GC Demo' }, root)
  const id = meta.id
  const projectDir = getProjectDir(id, root)

  assert.equal(maybeCompactGitRepo(path.join(base, 'missing-dir')), false)
  assert.equal(maybeCompactGitRepo(''), false)
  const filePath = path.join(base, 'not-a-dir')
  fs.writeFileSync(filePath, 'x')
  assert.equal(maybeCompactGitRepo(filePath), false)

  const saved = saveNote(id, baseNote({ title: 'GC Note', description: 'Before gc' }), {
    root,
    now: new Date('2026-01-02T00:00:00.000Z')
  })
  assert.ok(saved.commit)
  const historyBefore = getHistory(id, 10, root).map((commit) => commit.sha)
  assert.equal(maybeCompactGitRepo(projectDir), true)
  assert.deepEqual(getHistory(id, 10, root).map((commit) => commit.sha), historyBefore)

  const brokenDir = path.join(base, 'broken-repo')
  fs.mkdirSync(brokenDir, { recursive: true })
  fs.writeFileSync(path.join(brokenDir, '.git'), 'gitdir: /nonexistent/project-memory-git\n')
  assert.equal(maybeCompactGitRepo(brokenDir), false)
  assert.equal(fs.existsSync(path.join(brokenDir, 'topics')), false)
})

testWithTemp('buildPromptBlock renders index, active count, paths and escapes XML attributes', (base) => {
  const root = path.join(base, 'prompt-root')
  const cliPath = path.join(root, 'bin', 'pmem.mjs')
  const missingBlock = buildPromptBlock('demo-12345678', root, { language: 'en', env: {} })
  assert.equal(fs.existsSync(root), false)
  assert.ok(missingBlock.startsWith('<project-memory-index project="demo" path="demo" notes="0">'))
  assert.ok(missingBlock.includes('\n(no memories yet)\n'))
  assert.ok(missingBlock.includes('## Check before starting'))
  assert.ok(missingBlock.includes(`  node ${cliPath} index --project "demo"`))
  assert.ok(missingBlock.includes(`  node ${cliPath} read --project "demo" --slug <slug>`))
  assert.ok(missingBlock.includes('## Record before finishing'))
  assert.ok(missingBlock.includes(`  node ${cliPath} save --project "demo" --title "<title>"`))
  assert.ok(missingBlock.includes('follow the code'))
  assert.ok(missingBlock.includes('Never write acceptance reports, /tmp/ scratch todos'))
  assert.ok(missingBlock.endsWith('</project-memory-index>'))

  const missingZh = buildPromptBlock('demo-12345678', root, { language: 'zh-CN' })
  assert.ok(missingZh.includes('\n（暂无记忆）\n'))
  assert.ok(missingZh.includes('## 开工先查'))
  assert.ok(missingZh.includes('## 收口实时记'))
  assert.ok(missingZh.includes('严禁写入验收战报、/tmp/ 临时待办、瞬时环境状态或密钥；没有就不写。'))
  assert.equal(missingZh.includes('Check before starting'), false)

  const repo = path.join(base, 'repo & <x>')
  fs.mkdirSync(repo, { recursive: true })
  const meta = ensureProject({ path: repo, name: 'R&D <"Tools">' }, root)
  const id = meta.id
  const fixedNow = new Date('2026-01-01T00:00:00.000Z')
  saveNote(id, baseNote({ title: 'Reference Note', category: 'reference' }), {
    root,
    now: fixedNow,
    commit: false
  })
  saveNote(id, baseNote({ title: 'Convention Note', category: 'convention' }), {
    root,
    now: fixedNow,
    commit: false
  })
  const expiredAt = new Date(Date.now() - 3600 * 1000).toISOString()
  saveNote(id, baseNote({ title: 'Old Temp', category: 'temp', expiresAt: expiredAt }), {
    root,
    now: fixedNow,
    commit: false
  })
  const block = buildPromptBlock(id, root, { language: 'en', env: {} })
  const normalizedRepo = normalizeRepoPath(repo)
  const escapedPath = normalizedRepo
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
  assert.ok(
    block.startsWith(
      `<project-memory-index project="R&amp;D &lt;&quot;Tools&quot;&gt;" path="${escapedPath}" notes="2">`
    )
  )
  assert.equal(block.includes('<!-- project-memory:index:start'), false)
  assert.equal(block.includes('<!-- project-memory:index:end'), false)
  assert.ok(block.includes('# Project Memory Index'))
  assert.ok(block.includes('## [reference]'))
  assert.ok(block.includes('## [convention]'))
  assert.ok(block.includes('`reference-note`'))
  assert.ok(block.includes('`convention-note`'))
  assert.ok(block.includes('## Check before starting'))
  assert.ok(block.includes(`  node ${cliPath} index --project "${normalizedRepo}"`))
  assert.ok(block.includes(`  node ${cliPath} read --project "${normalizedRepo}" --slug <slug>`))
  assert.ok(block.includes(`  node ${cliPath} search --project "${normalizedRepo}" --query "<keywords>"`))
  assert.ok(
    block.includes(
      `  node ${cliPath} save --project "${normalizedRepo}" --title "<title>" --category <reference|convention|temp> --description "<one line>" --why "<why>" --how "<how>" [--expires <ISO>]`
    )
  )
  assert.ok(block.includes('- Never write acceptance reports, /tmp/ scratch todos, transient environment state, or secrets; if nothing qualifies, write nothing.'))
  assert.ok(block.endsWith('\n</project-memory-index>'))
  assert.equal(buildPromptBlock(id, root, { language: 'en', env: {} }), block)

  const zhBlock = buildPromptBlock(id, root, { language: 'zh-CN' })
  assert.ok(zhBlock.startsWith(`<project-memory-index project="R&amp;D &lt;&quot;Tools&quot;&gt;"`))
  assert.ok(zhBlock.includes('# Project Memory Index'))
  assert.ok(zhBlock.includes('## 开工先查'))
  assert.ok(zhBlock.includes('## 收口实时记'))
  assert.ok(zhBlock.includes(`  node ${cliPath} index --project "${normalizedRepo}"`))
  assert.ok(zhBlock.includes(`  node ${cliPath} read --project "${normalizedRepo}" --slug <slug>`))
  assert.ok(zhBlock.includes(`  node ${cliPath} search --project "${normalizedRepo}" --query "<关键词>"`))
  assert.ok(
    zhBlock.includes(
      `  node ${cliPath} save --project "${normalizedRepo}" --title "<标题>" --category <reference|convention|temp> --description "<一句话摘要>" --why "<为什么>" --how "<怎么应用>" [--expires <ISO>]`
    )
  )
  assert.ok(zhBlock.includes('历史记忆与最新代码冲突时，以代码为准。'))
  assert.ok(zhBlock.includes('- 严禁写入验收战报、/tmp/ 临时待办、瞬时环境状态或密钥；没有就不写。'))
  assert.equal(zhBlock.includes('Check before starting'), false)
  assert.ok(zhBlock.endsWith('\n</project-memory-index>'))

  // Language resolution: auto follows locale hints, explicit choice always wins.
  assert.ok(
    buildPromptBlock('demo-12345678', root, { env: { LANG: 'zh_CN.UTF-8' } }).includes('## 开工先查')
  )
  assert.ok(
    buildPromptBlock('demo-12345678', root, { env: { LANG: 'en_US.UTF-8' } }).includes(
      '## Check before starting'
    )
  )
  assert.ok(
    buildPromptBlock('demo-12345678', root, {
      language: 'en',
      env: { LANG: 'zh_CN.UTF-8' }
    }).includes('## Check before starting')
  )
  assert.ok(
    buildPromptBlock('demo-12345678', root, {
      language: 'zh-CN',
      env: { LANG: 'en_US.UTF-8' }
    }).includes('## 开工先查')
  )
  assert.equal(fs.existsSync(root), true)
})

testWithTemp('buildPromptBlock resolves stored tilde paths to absolute command paths', (base) => {
  const root = path.join(base, 'prompt-tilde-root')
  const repo = path.join(base, 'prompt-tilde-repo')
  fs.mkdirSync(repo, { recursive: true })
  const meta = ensureProject({ path: repo, name: 'Tilde Demo' }, root)
  const metaFile = path.join(getProjectDir(meta.id, root), 'project.json')
  const raw = JSON.parse(fs.readFileSync(metaFile, 'utf8')) as Record<string, unknown>
  raw.path = '~/demo-app'
  fs.writeFileSync(metaFile, JSON.stringify(raw, null, 2))
  const expectedProjectPath = path.join(os.homedir(), 'demo-app')
  const expectedCliPath = path.resolve(root, 'bin', 'pmem.mjs')
  const block = buildPromptBlock(meta.id, root, { language: 'en', env: {} })
  assert.ok(block.includes(`  node ${expectedCliPath} index --project "${expectedProjectPath}"`), block)
  assert.ok(block.includes(`  node ${expectedCliPath} read --project "${expectedProjectPath}" --slug <slug>`), block)
  assert.equal(block.includes('~/'), false)
})

testWithTemp('errors use MemoryError codes, validation trims fields and writes are atomic', (base) => {
  const sample = new MemoryError('SAMPLE', 'sample message')
  assert.ok(sample instanceof Error)
  assert.ok(sample instanceof MemoryError)
  assert.equal(sample.code, 'SAMPLE')
  assert.equal(sample.message, 'sample message')

  const { root, id, projectDir } = makeProject(base)
  const now = new Date('2026-01-01T00:00:00.000Z')
  expectMemoryError(() => normalizeRepoPath(''), 'INVALID_INPUT')
  expectMemoryError(() => normalizeRepoPath('   '), 'INVALID_INPUT')
  expectMemoryError(() => projectIdFor('   '), 'INVALID_INPUT')
  expectMemoryError(() => getProjectDir('../escape', root), 'INVALID_INPUT')
  expectMemoryError(() => getProjectDir('Upper', root), 'INVALID_INPUT')
  assert.equal(projectExists('../escape', root), false)

  const note = saveNote(
    id,
    baseNote({
      title: '  Trimmed Title  ',
      description: '  desc  ',
      why: '  line1\nline2  ',
      how: '  step1\nstep2  '
    }),
    { root, now, commit: false }
  ).note
  assert.equal(note.title, 'Trimmed Title')
  assert.equal(note.description, 'desc')
  assert.equal(note.why, 'line1\nline2')
  assert.equal(note.how, 'step1\nstep2')
  assert.equal(note.slug, 'trimmed-title')
  assert.equal(note.content.includes('line1\nline2'), true)
  assert.equal(parseNoteFile(note.content, note.slug)?.why, 'line1\nline2')

  expectMemoryError(
    () => saveNote(id, baseNote({ title: '' }), { root, now, commit: false }),
    'INVALID_INPUT'
  )
  expectMemoryError(
    () => saveNote(id, baseNote({ description: '   ' }), { root, now, commit: false }),
    'INVALID_INPUT'
  )
  expectMemoryError(
    () => saveNote(id, baseNote({ why: '' }), { root, now, commit: false }),
    'INVALID_INPUT'
  )
  expectMemoryError(
    () => saveNote(id, baseNote({ how: '' }), { root, now, commit: false }),
    'INVALID_INPUT'
  )
  expectMemoryError(
    () => saveNote(id, baseNote({ category: 'other' as never }), { root, now, commit: false }),
    'INVALID_INPUT'
  )
  expectMemoryError(
    () => saveNote(id, baseNote({ source: 'other' as never }), { root, now, commit: false }),
    'INVALID_INPUT'
  )
  expectMemoryError(
    () => saveNote(id, baseNote({ title: 't'.repeat(201) }), { root, now, commit: false }),
    'INVALID_INPUT'
  )
  expectMemoryError(
    () => saveNote(id, baseNote({ description: 'd'.repeat(501) }), { root, now, commit: false }),
    'INVALID_INPUT'
  )
  expectMemoryError(
    () => saveNote(id, baseNote({ slug: '../bad slug' }), { root, now, commit: false }),
    'INVALID_SLUG'
  )
  expectMemoryError(
    () => saveNote(id, baseNote({ expiresAt: 'nope' }), { root, now, commit: false }),
    'INVALID_INPUT'
  )
  assert.equal(listNotes(id, root).length, 1)

  const leftovers = collectFiles(projectDir).filter((file) => path.basename(file).endsWith('.tmp'))
  assert.deepEqual(leftovers, [])
  saveConfig({ extractionRules: 'rules' }, root)
  assert.equal(fs.readdirSync(root).some((name) => name.endsWith('.tmp')), false)
  JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8'))
  const rebuilt = rebuildIndex(id, { root, now, commit: false })
  assert.equal(rebuilt, readIndex(id, root))
  assert.ok(rebuilt.includes('`trimmed-title`'))
})

// ---------------------------------------------------------------------------
// Global runs.json history

function globalRunRecord(overrides: Partial<GlobalRunRecord> = {}): GlobalRunRecord {
  return {
    id: 'run-base',
    ranAt: '2026-12-24T10:00:00.000Z',
    projectId: 'proj-a',
    projectName: 'Project A',
    trigger: 'manual',
    status: 'completed',
    mode: 'openai-http',
    model: 'model-a',
    durationMs: 1200,
    collected: 2,
    tokens: { prompt: 10, completion: 5, total: 15 },
    counts: { added: 1, updated: 1, deleted: 0, expired: 0, skipped: 0 },
    commit: 'abc123',
    summary: 'Done',
    error: null,
    ...overrides
  }
}

function globalRunInput(
  overrides: Partial<GlobalRunRecord> = {}
): Omit<GlobalRunRecord, 'id'> & { id?: string } {
  const { id, ...rest } = globalRunRecord(overrides)
  return overrides.id !== undefined ? { ...rest, id } : rest
}

testWithTemp('loadGlobalRuns tolerates missing, corrupt and wrapped files', (base) => {
  const root = path.join(base, 'home')
  assert.deepEqual(loadGlobalRuns(root), [])
  assert.equal(fs.existsSync(root), false)

  fs.mkdirSync(root, { recursive: true })
  const runsPath = path.join(root, 'runs.json')
  fs.writeFileSync(runsPath, '{not json')
  assert.deepEqual(loadGlobalRuns(root), [])
  fs.writeFileSync(runsPath, JSON.stringify({ hello: 'world' }))
  assert.deepEqual(loadGlobalRuns(root), [])
  fs.writeFileSync(runsPath, JSON.stringify('nope'))
  assert.deepEqual(loadGlobalRuns(root), [])
  fs.writeFileSync(runsPath, JSON.stringify(null))
  assert.deepEqual(loadGlobalRuns(root), [])

  const valid = globalRunRecord({ id: 'wrapped-1' })
  fs.writeFileSync(runsPath, JSON.stringify({ runs: [valid, { nope: true }, { ranAt: '', projectId: 'p' }] }))
  assert.deepEqual(loadGlobalRuns(root), [valid])
  // load never writes the file back.
  assert.deepEqual(JSON.parse(fs.readFileSync(runsPath, 'utf8')), { runs: [valid, { nope: true }, { ranAt: '', projectId: 'p' }] })
})

testWithTemp('saveGlobalRuns normalizes, sorts descending and caps at MAX_GLOBAL_RUNS', (base) => {
  const root = path.join(base, 'home')
  const many: GlobalRunRecord[] = []
  for (let i = 0; i < MAX_GLOBAL_RUNS + 15; i++) {
    many.push(
      globalRunRecord({
        id: `run-${i}`,
        ranAt: new Date(Date.UTC(2026, 0, 1, 0, 0, 0) + i * 60_000).toISOString()
      })
    )
  }
  const shuffled = many.slice().reverse()
  const saved = saveGlobalRuns(shuffled, root)
  assert.equal(MAX_GLOBAL_RUNS, 200)
  assert.equal(saved.length, MAX_GLOBAL_RUNS)
  assert.equal(saved[0].id, `run-${MAX_GLOBAL_RUNS + 14}`)
  assert.equal(saved[saved.length - 1].id, 'run-15')
  for (let i = 1; i < saved.length; i++) {
    assert.ok(Date.parse(saved[i - 1].ranAt) >= Date.parse(saved[i].ranAt))
  }
  const onDisk = JSON.parse(fs.readFileSync(path.join(root, 'runs.json'), 'utf8')) as GlobalRunRecord[]
  assert.deepEqual(onDisk, saved)
  assert.deepEqual(loadGlobalRuns(root), saved)

  // Equal timestamps keep their input order (stable).
  const tied = saveGlobalRuns(
    [
      globalRunRecord({ id: 'tie-a', ranAt: '2026-12-24T10:00:00.000Z' }),
      globalRunRecord({ id: 'tie-b', ranAt: '2026-12-24T10:00:00.000Z' }),
      globalRunRecord({ id: 'newer', ranAt: '2026-12-24T11:00:00.000Z' })
    ],
    root
  )
  assert.deepEqual(tied.map((run) => run.id), ['newer', 'tie-a', 'tie-b'])

  // Invalid records are filtered out; malformed arrays degrade to [].
  const mixed = saveGlobalRuns(
    [
      globalRunRecord({ id: 'ok-1', ranAt: '2026-12-24T01:00:00.000Z' }),
      { ranAt: '' } as unknown as GlobalRunRecord,
      { id: 'x', ranAt: '2026-12-24T02:00:00.000Z' } as unknown as GlobalRunRecord,
      globalRunRecord({ id: 'ok-2', ranAt: '2026-12-24T03:00:00.000Z' })
    ],
    root
  )
  assert.deepEqual(mixed.map((run) => run.id), ['ok-2', 'ok-1'])
  assert.deepEqual(saveGlobalRuns(null as unknown as GlobalRunRecord[], root), [])
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, 'runs.json'), 'utf8')), [])
})

testWithTemp('normalizeGlobalRunRecord validates, defaults and copies without mutating input', (base) => {
  void base
  const input = {
    id: '  run-1  ',
    ranAt: ' 2026-12-24T10:00:00.000Z ',
    projectId: ' proj-a ',
    projectName: 'Project A',
    trigger: 'scheduled',
    status: 'completed',
    mode: 'agent-cli',
    model: 'kimi-k2',
    agent: ' kimi ',
    durationMs: 1234.6,
    collected: 3.9,
    tokens: { prompt: 10, completion: 5, total: 0 },
    counts: { added: 1, updated: 2, deleted: 3, expired: 4, skipped: 5 },
    commit: 'abc123',
    summary: 'Done',
    error: null
  }
  const snapshot = JSON.stringify(input)
  const normalized = normalizeGlobalRunRecord(input)
  assert.ok(normalized)
  assert.deepEqual(normalized, {
    id: 'run-1',
    ranAt: '2026-12-24T10:00:00.000Z',
    projectId: 'proj-a',
    projectName: 'Project A',
    trigger: 'scheduled',
    status: 'completed',
    mode: 'agent-cli',
    model: 'kimi-k2',
    agent: 'kimi',
    durationMs: 1235,
    collected: 3,
    tokens: { prompt: 10, completion: 5, total: 15 },
    counts: { added: 1, updated: 2, deleted: 3, expired: 4, skipped: 5 },
    commit: 'abc123',
    summary: 'Done',
    error: null
  })
  assert.equal(JSON.stringify(input), snapshot)

  // tokens: null stays null; non-object shapes become null; totals fall back to the sum.
  assert.equal(normalizeGlobalRunRecord({ ...input, tokens: null })?.tokens, null)
  assert.equal(normalizeGlobalRunRecord({ ...input, tokens: [1, 2] })?.tokens, null)
  assert.equal(normalizeGlobalRunRecord({ ...input, tokens: 'bad' })?.tokens, null)
  assert.equal(normalizeGlobalRunRecord({ ...input, tokens: undefined })?.tokens, null)
  assert.equal(normalizeGlobalRunRecord({ ...input, auditExisting: true })?.auditExisting, true)
  assert.equal(
    Object.prototype.hasOwnProperty.call(normalizeGlobalRunRecord(input) ?? {}, 'auditExisting'),
    false
  )
  assert.deepEqual(
    normalizeGlobalRunRecord({ ...input, tokens: { prompt: -2, completion: 3.9, total: 'x' } })?.tokens,
    { prompt: 0, completion: 3, total: 3 }
  )

  const defaults = normalizeGlobalRunRecord({
    ranAt: '2026-12-24T10:00:00.000Z',
    projectId: 'p1'
  })
  assert.ok(defaults)
  assert.deepEqual(defaults, {
    id: '',
    ranAt: '2026-12-24T10:00:00.000Z',
    projectId: 'p1',
    projectName: 'p1',
    trigger: 'manual',
    status: 'error',
    mode: 'openai-http',
    model: '',
    durationMs: 0,
    collected: 0,
    tokens: null,
    counts: { added: 0, updated: 0, deleted: 0, expired: 0, skipped: 0 },
    summary: ''
  })
  assert.equal('agent' in defaults!, false)
  assert.equal('commit' in defaults!, false)
  assert.equal('error' in defaults!, false)

  const weird = normalizeGlobalRunRecord({
    ranAt: '2026-12-24T10:00:00.000Z',
    projectId: 'p1',
    trigger: 'bogus',
    status: 'weird',
    mode: 'weird',
    agent: '   ',
    durationMs: -5,
    collected: -1,
    tokens: 'bad',
    counts: { added: -1, updated: 'x' },
    commit: 123,
    error: 45,
    projectName: 7,
    summary: null,
    id: 9
  })
  assert.ok(weird)
  assert.equal(weird.trigger, 'manual')
  assert.equal(normalizeGlobalRunRecord({ ...input, trigger: 'debounce' })?.trigger, 'debounce')
  assert.equal(weird.status, 'error')
  assert.equal(weird.mode, 'openai-http')
  assert.equal(weird.id, '')
  assert.equal(weird.projectName, 'p1')
  assert.equal(weird.summary, '')
  assert.equal(weird.model, '')
  assert.equal(weird.agent, undefined)
  assert.equal(weird.durationMs, 0)
  assert.equal(weird.collected, 0)
  assert.equal(weird.tokens, null)
  assert.deepEqual(weird.counts, { added: 0, updated: 0, deleted: 0, expired: 0, skipped: 0 })
  assert.equal(weird.commit, undefined)
  assert.equal(weird.error, undefined)

  assert.equal(normalizeGlobalRunRecord(null), null)
  assert.equal(normalizeGlobalRunRecord('x'), null)
  assert.equal(normalizeGlobalRunRecord([]), null)
  assert.equal(normalizeGlobalRunRecord({ projectId: 'p1' }), null)
  assert.equal(normalizeGlobalRunRecord({ ranAt: '   ', projectId: 'p1' }), null)
  assert.equal(normalizeGlobalRunRecord({ ranAt: '2026-12-24T10:00:00.000Z' }), null)
  assert.equal(normalizeGlobalRunRecord({ ranAt: '2026-12-24T10:00:00.000Z', projectId: '  ' }), null)
})

testWithTemp('appendGlobalRun writes unique sorted records at the root and never into a project repo', (base) => {
  const { root, projectDir } = makeProject(base, {
    rootName: 'home',
    repoName: 'runs-repo',
    name: 'Runs Repo'
  })
  assert.deepEqual(loadGlobalRuns(root), [])

  const older = appendGlobalRun(
    globalRunInput({ ranAt: '2026-12-24T09:00:00.000Z', summary: 'older' }),
    { root }
  )
  const newer = appendGlobalRun(
    globalRunInput({ ranAt: '2026-12-24T11:00:00.000Z', summary: 'newer' }),
    { root }
  )
  const middle = appendGlobalRun(
    globalRunInput({ ranAt: '2026-12-24T10:00:00.000Z', summary: 'middle' }),
    { root }
  )
  for (const record of [older, newer, middle]) {
    assert.equal(typeof record.id, 'string')
    assert.ok(record.id.length > 2)
  }
  assert.notEqual(older.id, newer.id)
  assert.notEqual(newer.id, middle.id)
  assert.notEqual(older.id, middle.id)

  const loaded = loadGlobalRuns(root)
  assert.deepEqual(loaded.map((run) => run.summary), ['newer', 'middle', 'older'])
  assert.equal(loaded[0].id, newer.id)
  assert.equal(loaded[0].trigger, 'manual')
  assert.equal(loaded[0].status, 'completed')
  assert.equal(loaded[0].projectName, 'Project A')
  assert.deepEqual(loaded[0].counts, { added: 1, updated: 1, deleted: 0, expired: 0, skipped: 0 })
  assert.deepEqual(loaded[0].tokens, { prompt: 10, completion: 5, total: 15 })
  assert.equal(loaded[0].commit, 'abc123')
  assert.equal(loaded[0].error, null)

  const runsPath = path.join(root, 'runs.json')
  assert.equal(fs.existsSync(runsPath), true)
  assert.deepEqual(JSON.parse(fs.readFileSync(runsPath, 'utf8')), loaded)
  assert.equal(fs.readdirSync(root).some((name) => name.endsWith('.tmp')), false)

  const explicit = appendGlobalRun(
    globalRunInput({ id: 'explicit-id', ranAt: '2026-12-24T12:00:00.000Z', summary: 'explicit' }),
    { root }
  )
  assert.equal(explicit.id, 'explicit-id')
  assert.equal(loadGlobalRuns(root)[0].id, 'explicit-id')

  // Root history never leaks into project directories or Git.
  assert.equal(fs.existsSync(path.join(projectDir, 'runs.json')), false)
  assert.equal(collectFiles(projectDir).some((file) => path.basename(file) === 'runs.json'), false)
  assert.equal(fs.existsSync(path.join(projectDir, '.git')), false)

  expectMemoryError(
    () => appendGlobalRun(globalRunInput({ ranAt: '' }), { root }),
    'INVALID_INPUT'
  )
  expectMemoryError(
    () => appendGlobalRun(globalRunInput({ projectId: '   ' }), { root }),
    'INVALID_INPUT'
  )
  expectMemoryError(
    () => appendGlobalRun(null as unknown as Omit<GlobalRunRecord, 'id'>, { root }),
    'INVALID_INPUT'
  )

  // Append follows the 200-record cap and drops the oldest entry.
  const seeded: GlobalRunRecord[] = []
  for (let i = 0; i < MAX_GLOBAL_RUNS; i++) {
    seeded.push(
      globalRunRecord({
        id: `seed-${i}`,
        ranAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString()
      })
    )
  }
  saveGlobalRuns(seeded, root)
  const appended = appendGlobalRun(
    globalRunInput({ ranAt: '2027-01-01T00:00:00.000Z', summary: 'after cap' }),
    { root }
  )
  const capped = loadGlobalRuns(root)
  assert.equal(capped.length, MAX_GLOBAL_RUNS)
  assert.equal(capped[0].id, appended.id)
  assert.equal(capped.some((run) => run.id === 'seed-0'), false)
  assert.equal(capped.some((run) => run.id === `seed-${MAX_GLOBAL_RUNS - 1}`), true)
})

testWithTemp('temp notes require expiresAt and deleteNote keeps a structured 7-day trash backup', (base) => {
  const { root, id, projectDir } = makeProject(base)
  const missing = expectMemoryError(
    () => saveNote(id, baseNote({ title: 'Temp Without Expiry', category: 'temp' }), { root, commit: false }),
    'INVALID_INPUT'
  )
  assert.match(missing.message, /expiresAt/)
  assert.equal(listNotes(id, root).length, 0)

  const temp = saveNote(
    id,
    baseNote({
      title: 'Temp With Expiry',
      category: 'temp',
      expiresAt: '2099-01-01T00:00:00.000Z'
    }),
    { root, now: new Date('2026-02-01T00:00:00.000Z'), commit: false }
  )
  const clearError = expectMemoryError(
    () =>
      saveNote(
        id,
        baseNote({
          id: temp.note.id,
          title: 'Temp With Expiry',
          category: 'temp',
          expiresAt: null
        }),
        { root, commit: false }
      ),
    'INVALID_INPUT'
  )
  assert.match(clearError.message, /expiresAt/)

  const deletedAt = new Date('2026-02-02T03:04:05.006Z')
  const saved = saveNote(id, baseNote({ title: 'Trash Target' }), {
    root,
    now: new Date('2026-02-01T00:00:00.000Z'),
    commit: false
  })
  const topicPath = path.join(projectDir, 'topics', 'trash-target.md')
  const original = fs.readFileSync(topicPath, 'utf8')
  const deleted = deleteNote(id, saved.note.slug, {
    root,
    now: deletedAt,
    commit: false,
    reject: true,
    reason: 'policy cleanup',
    trigger: 'audit'
  })
  assert.equal(fs.existsSync(topicPath), false)
  const trashDir = path.join(projectDir, 'trash')
  const backups = fs.readdirSync(trashDir).sort()
  assert.equal(backups.length, 2)
  const mdName = backups.find((name) => name.endsWith('.md'))
  const jsonName = backups.find((name) => name.endsWith('.json'))
  assert.ok(mdName)
  assert.ok(jsonName)
  assert.match(mdName, /-trash-target\.md$/)
  assert.equal(path.basename(mdName, '.md'), path.basename(jsonName, '.json'))
  assert.equal(fs.readFileSync(path.join(trashDir, mdName), 'utf8'), original)
  const meta = JSON.parse(fs.readFileSync(path.join(trashDir, jsonName), 'utf8'))
  assert.equal(meta.id, saved.note.id)
  assert.equal(meta.slug, 'trash-target')
  assert.equal(meta.title, 'Trash Target')
  assert.equal(meta.description, saved.note.description)
  assert.equal(meta.category, 'reference')
  assert.equal(meta.reason, 'policy cleanup')
  assert.equal(meta.deletedAt, deletedAt.toISOString())
  assert.equal(meta.expiresAt, new Date(deletedAt.getTime() + 7 * 86_400_000).toISOString())
  assert.equal(meta.trigger, 'audit')
  assert.equal(meta.content, original)
  assert.equal(deleted.trash.trashId, path.basename(jsonName, '.json'))
  assert.equal(deleted.trash.remainingDays, 7)

  const listed = listTrash(id, root, new Date(deletedAt.getTime() + 86_400_000))
  assert.equal(listed.length, 1)
  assert.equal(listed[0].trashId, deleted.trash.trashId)
  assert.equal(listed[0].remainingDays, 6)
  assert.equal(listed[0].expiresAt, meta.expiresAt)
  assert.equal(listed[0].content, original)
})

testWithTemp('listTrash sorts by deletedAt, ignores expired entries, and purge functions clean files', (base) => {
  const { root, id, projectDir } = makeProject(base)
  const t0 = new Date('2026-03-01T00:00:00.000Z')
  for (const [slug, title] of [
    ['older-note', 'Older Note'],
    ['newer-note', 'Newer Note']
  ]) {
    saveNote(id, baseNote({ slug, title, description: `${title} description` }), {
      root,
      now: t0,
      commit: false
    })
  }
  const olderDelete = new Date('2026-03-02T00:00:00.000Z')
  const newerDelete = new Date('2026-03-03T00:00:00.000Z')
  const older = deleteNote(id, 'older-note', {
    root,
    now: olderDelete,
    commit: false,
    reason: 'manual'
  })
  const newer = deleteNote(id, 'newer-note', {
    root,
    now: newerDelete,
    commit: false,
    trigger: 'version-update'
  })
  assert.equal(older.trash.reason, 'manual')
  assert.equal(newer.trash.reason, 'manual')
  assert.equal(newer.trash.trigger, 'version-update')

  const beforeExpiry = new Date(olderDelete.getTime() + 6 * 86_400_000)
  const listed = listTrash(id, root, beforeExpiry)
  assert.deepEqual(
    listed.map((entry) => entry.slug),
    ['newer-note', 'older-note']
  )
  assert.equal(listed[0].remainingDays, 2)
  assert.equal(listed[1].remainingDays, 1)

  const afterExpiry = new Date(olderDelete.getTime() + 7 * 86_400_000)
  const remaining = listTrash(id, root, afterExpiry)
  assert.deepEqual(
    remaining.map((entry) => entry.slug),
    ['newer-note']
  )

  const purgedExpired = purgeExpiredTrash(id, root, afterExpiry)
  assert.deepEqual(purgedExpired.removed, [older.trash.trashId])
  const trashFilesAfterPurge = fs.readdirSync(path.join(projectDir, 'trash'))
  assert.equal(
    trashFilesAfterPurge.some((name) => name.startsWith(older.trash.trashId)),
    false
  )
  assert.equal(
    trashFilesAfterPurge.filter((name) => name.startsWith(newer.trash.trashId)).length,
    2
  )

  assert.equal(purgeTrashItem(id, newer.trash.trashId, root).removed, true)
  assert.equal(purgeTrashItem(id, newer.trash.trashId, root).removed, false)
  assert.deepEqual(listTrash(id, root, beforeExpiry), [])
  expectMemoryError(() => purgeTrashItem(id, '../escape', root), 'INVALID_INPUT')
})

testWithTemp('restoreTrashNote restores content, clears rejected fingerprints, rebuilds index and commits', (base) => {
  const { root, id, projectDir } = makeProject(base)
  const t0 = new Date('2026-04-01T00:00:00.000Z')
  const saved = saveNote(
    id,
    baseNote({
      slug: 'restore-me',
      title: 'Restore Me',
      description: 'A recoverable note',
      why: 'Original why',
      how: 'Original how'
    }),
    { root, now: t0, commit: true }
  )
  const original = fs.readFileSync(path.join(projectDir, 'topics', 'restore-me.md'), 'utf8')
  const deletedAt = new Date('2026-04-02T00:00:00.000Z')
  const deleted = deleteNote(id, 'restore-me', {
    root,
    now: deletedAt,
    reject: true,
    reason: 'accidental delete'
  })
  const unrelated = addRejected(
    id,
    { title: 'Unrelated Rejected', description: 'Keep this blocklist entry' },
    { root, now: deletedAt, commit: false }
  )
  assert.ok(getRejected(id, root).some((entry) => entry.title === 'Restore Me'))
  assert.equal(readIndex(id, root).includes('restore-me'), false)

  const restored = restoreTrashNote(id, deleted.trash.trashId, root, new Date(deletedAt.getTime() + 60_000))
  assert.equal(restored.note.slug, 'restore-me')
  assert.equal(restored.note.title, 'Restore Me')
  assert.equal(restored.note.id, saved.note.id)
  assert.equal(restored.commit !== null, true)
  assert.equal(restored.removedRejected, 1)
  assert.equal(
    fs.readFileSync(path.join(projectDir, 'topics', 'restore-me.md'), 'utf8'),
    original
  )
  assert.equal(getNote(id, 'restore-me', root)?.why, 'Original why')
  assert.ok(readIndex(id, root).includes('`restore-me`'))
  const rejectedTitles = getRejected(id, root).map((entry) => entry.title)
  assert.equal(rejectedTitles.includes('Restore Me'), false)
  assert.equal(rejectedTitles.includes('Unrelated Rejected'), true)
  assert.equal(getRejected(id, root).some((entry) => entry.id === unrelated.entry.id), true)
  assert.equal(listTrash(id, root, new Date(deletedAt.getTime() + 60_000)).length, 0)
  assert.equal(
    runGit(projectDir, 'log', '-1', '--format=%s').trim(),
    'restore: restore-me'
  )
  assert.equal(runGit(projectDir, 'status', '--porcelain').trim(), '')

  // Slug conflicts are resolved safely with a numeric suffix.
  saveNote(id, baseNote({ slug: 'conflict-me', title: 'Conflict Me' }), {
    root,
    now: new Date('2026-04-03T00:00:00.000Z'),
    commit: true
  })
  const conflictDeleted = deleteNote(id, 'conflict-me', {
    root,
    now: new Date('2026-04-03T01:00:00.000Z'),
    commit: true
  })
  const replacement = saveNote(id, baseNote({ slug: 'conflict-me', title: 'Replacement Note' }), {
    root,
    now: new Date('2026-04-03T01:10:00.000Z'),
    commit: true
  })
  const conflict = restoreTrashNote(
    id,
    conflictDeleted.trash.trashId,
    root,
    new Date('2026-04-03T01:30:00.000Z')
  )
  assert.equal(conflict.note.slug, 'conflict-me-2')
  assert.equal(getNote(id, 'conflict-me', root)?.title, 'Replacement Note')
  assert.equal(getNote(id, 'conflict-me-2', root)?.title, 'Conflict Me')
  assert.equal(replacement.created, true)

  // Expired entries are no longer restorable.
  const expiredTarget = saveNote(id, baseNote({ slug: 'expired-trash', title: 'Expired Trash' }), {
    root,
    now: new Date('2026-04-04T00:00:00.000Z'),
    commit: true
  })
  const expiredDeleteAt = new Date('2026-04-05T00:00:00.000Z')
  const expiredDeleted = deleteNote(id, expiredTarget.note.slug, {
    root,
    now: expiredDeleteAt,
    commit: true
  })
  expectMemoryError(
    () =>
      restoreTrashNote(
        id,
        expiredDeleted.trash.trashId,
        root,
        new Date(expiredDeleteAt.getTime() + 7 * 86_400_000 + 1)
      ),
    'INVALID_INPUT',
    /expired/
  )
  expectMemoryError(
    () => restoreTrashNote(id, 'missing-trash-id', root, new Date()),
    'INVALID_INPUT',
    /not found/
  )
})

testWithTemp('config migrates legacy 60s timeout once, preserves explicit 60s and auditAutoDelete', (base) => {
  const root = path.join(base, 'root')
  fs.mkdirSync(root, { recursive: true })
  const file = path.join(root, 'config.json')
  fs.writeFileSync(
    file,
    JSON.stringify({
      version: 1,
      extractionRules: DEFAULT_EXTRACTION_RULES,
      execution: {
        mode: 'openai-http',
        baseUrl: 'http://127.0.0.1:11434/v1',
        model: '',
        agent: 'kimi',
        timeoutMs: 60000
      },
      schedule: { enabled: false },
      collector: {},
      updatedAt: '2026-01-01T00:00:00.000Z'
    })
  )
  const loaded = loadConfig(root)
  assert.equal(loaded.execution.timeoutMs, 120000)
  assert.equal(loaded.auditAutoDelete, true)
  const persisted = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.equal(persisted.execution.timeoutMs, 120000)

  const explicit = saveConfig(
    { execution: { timeoutMs: 60000, timeoutExplicit: true } } as unknown as Partial<GlobalConfig>,
    root
  )
  assert.equal(explicit.execution.timeoutMs, 60000)
  assert.equal(explicit.execution.timeoutExplicit, true)
  assert.equal(loadConfig(root).execution.timeoutMs, 60000)

  const auditOff = saveConfig({ auditAutoDelete: false }, root)
  assert.equal(auditOff.auditAutoDelete, false)
  assert.equal(loadConfig(root).auditAutoDelete, false)
  const audit = saveConfig({ auditAutoDelete: true }, root)
  assert.equal(audit.auditAutoDelete, true)
  assert.equal(loadConfig(root).auditAutoDelete, true)
  assert.equal(loadConfig(root).execution.timeoutMs, 60000)

  const legacyAgain = saveConfig(
    { execution: { timeoutMs: 60000 } } as unknown as Partial<GlobalConfig>,
    root
  )
  assert.equal(legacyAgain.execution.timeoutMs, 120000)
  assert.equal(legacyAgain.auditAutoDelete, true)
})

testWithTemp('consolidation jobs persist per project and can be cleared', (base) => {
  const root = path.join(base, 'root')
  const job: ConsolidateJobView = {
    jobId: 'job_abc123',
    previewId: 'pv_abc123',
    projectId: 'demo-12345678',
    status: 'completed',
    startedAt: '2026-12-24T00:00:00.000Z',
    finishedAt: '2026-12-24T00:00:05.000Z',
    request: { dryRun: true, trigger: 'scheduled', auditExisting: true },
    result: { status: 'preview', dryRun: true } as unknown as ConsolidateJobView['result']
  }
  saveConsolidateJob(job, root)
  const loaded = loadConsolidateJob('demo-12345678', root)
  assert.deepEqual(loaded, job)
  assert.equal(loadConsolidateJob('missing-12345678', root), null)
  clearConsolidateJob('demo-12345678', root)
  assert.equal(loadConsolidateJob('demo-12345678', root), null)
})

// ---------------------------------------------------------------------------
// Shared core integration: CLI parity, lenient search/read, live index
// ---------------------------------------------------------------------------

const cliScriptPath = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'scripts',
  'pmem.mjs'
)

function runCli(root: string, args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [cliScriptPath, ...args], {
    encoding: 'utf8',
    env: { ...process.env, ORCA_PROJECT_MEMORY_HOME: root },
    timeout: 30000,
    windowsHide: true
  })
  return {
    status: result.status,
    stdout: typeof result.stdout === 'string' ? result.stdout : '',
    stderr: typeof result.stderr === 'string' ? result.stderr : ''
  }
}

function writeRawTopic(projectDir: string, slug: string, content: string): void {
  const topicsDir = path.join(projectDir, 'topics')
  fs.mkdirSync(topicsDir, { recursive: true })
  fs.writeFileSync(path.join(topicsDir, `${slug}.md`), content)
}

function topicMarkdown(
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

testWithTemp('buildPromptBlock matches CLI prompt-block byte-for-byte and uses lenient meta', (base) => {
  const { root, repo, id, projectDir } = makeProject(base, { repoName: 'parity-repo', name: 'Parity Demo' })
  saveProjectMeta(id, { name: 'R&D <"Tools">' }, { root })
  saveNote(id, baseNote({ title: 'Alpha rule', category: 'reference', description: 'Alpha desc' }), {
    root,
    now: new Date('2026-01-01T00:00:00.000Z'),
    commit: false
  })
  saveNote(id, baseNote({ title: 'Beta rule', category: 'convention', description: 'Beta desc' }), {
    root,
    now: new Date('2026-01-02T00:00:00.000Z'),
    commit: false
  })
  saveNote(
    id,
    baseNote({
      title: 'Future temp',
      category: 'temp',
      description: 'Future temp desc',
      expiresAt: '2999-01-01T00:00:00.000Z'
    }),
    { root, now: new Date('2026-01-03T00:00:00.000Z'), commit: false }
  )
  saveNote(
    id,
    baseNote({
      title: 'Expired temp',
      category: 'temp',
      description: 'Expired temp desc',
      expiresAt: '2020-01-01T00:00:00.000Z'
    }),
    { root, now: new Date('2026-01-04T00:00:00.000Z'), commit: false }
  )
  // Lenient-only note: strict listNotes drops it, CLI meta + prompt-block include it.
  writeRawTopic(
    projectDir,
    'lenient-broken',
    '---\ntitle: "Lenient Broken"\ndescription: "Only lenient parsers see this"\nupdated: "2026-01-05T00:00:00.000Z"\n---\n\n# Lenient Broken\n\nPlain prose without markers.\n'
  )

  const strictSlugs = listNotes(id, root).map((note) => note.slug)
  assert.equal(strictSlugs.includes('lenient-broken'), false)
  assert.equal(strictSlugs.includes('expired-temp'), true)

  for (const language of ['en', 'zh-CN']) {
    const storeBlock = buildPromptBlock(id, root, { language, env: {} })
    const cli = runCli(root, ['prompt-block', '--project', repo, '--root', root, '--lang', language])
    assert.equal(cli.status, 0, cli.stderr)
    assert.equal(cli.stdout, `${storeBlock}\n`, `${language} prompt block must match CLI bytes`)
    assert.ok(storeBlock.includes('`lenient-broken`'))
    assert.ok(storeBlock.includes('`future-temp`'))
    assert.equal(storeBlock.includes('Expired temp'), false)
    assert.equal(storeBlock.includes('expired-temp'), false)
    assert.match(storeBlock.split('\n')[0], /notes="4"/)
  }

  // The block is rendered live from topics, never from the persisted (or corrupted) MEMORY.md.
  const before = buildPromptBlock(id, root, { language: 'en', env: {} })
  fs.writeFileSync(path.join(projectDir, 'MEMORY.md'), 'GARBAGE INDEX')
  const afterGarbage = buildPromptBlock(id, root, { language: 'en', env: {} })
  assert.equal(afterGarbage, before)
  writeRawTopic(
    projectDir,
    'external-edit',
    topicMarkdown('external-edit', { title: 'External Edit', description: 'Written outside store' })
  )
  const afterExternal = buildPromptBlock(id, root, { language: 'en', env: {} })
  assert.ok(afterExternal.includes('External Edit'))
  assert.equal(afterExternal.includes('GARBAGE INDEX'), false)
  const cliAfter = runCli(root, ['prompt-block', '--project', repo, '--root', root, '--lang', 'en'])
  assert.equal(cliAfter.status, 0, cliAfter.stderr)
  assert.equal(cliAfter.stdout, `${afterExternal}\n`)

  // renderProjectIndex / rebuildIndex follow the same lenient active-only rules.
  const liveIndex = renderProjectIndex(id, root)
  assert.ok(liveIndex.includes('`lenient-broken`'))
  assert.ok(liveIndex.includes('`external-edit`'))
  assert.equal(liveIndex.includes('expired-temp'), false)
  const rebuilt = rebuildIndex(id, { root, now: new Date('2026-06-01T00:00:00.000Z'), commit: false })
  assert.equal(rebuilt, liveIndex)
  const cliIndex = runCli(root, ['index', '--project', repo, '--root', root])
  assert.equal(cliIndex.status, 0, cliIndex.stderr)
  assert.equal(cliIndex.stdout, rebuilt)
})

testWithTemp('searchProjectNotes matches CLI search across history/expired/category/limit options', (base) => {
  const { root, repo, id, projectDir } = makeProject(base, { repoName: 'search-parity', name: 'Search Parity' })
  writeRawTopic(
    projectDir,
    'ledger-rollover',
    topicMarkdown('ledger-rollover', {
      title: 'Ledger rollover',
      description: 'Rollover behavior notes',
      updated: '2026-01-01T00:00:00.000Z',
      why: 'Modern rollover guard applies',
      how: 'New rollover steps',
      history: [
        { updated: '2025-12-01T00:00:00.000Z', why: 'Legacy quasar guard', how: 'Old steps' }
      ]
    })
  )
  writeRawTopic(
    projectDir,
    'settlement-timer',
    topicMarkdown('settlement-timer', {
      title: 'Settlement timer',
      description: 'Settlement behavior notes',
      updated: '2026-01-02T00:00:00.000Z',
      why: 'Quasar current settlement rule',
      how: 'Current settlement steps',
      history: [
        { updated: '2025-12-02T00:00:00.000Z', why: 'Quasar legacy settlement', how: 'Old settlement' }
      ]
    })
  )
  writeRawTopic(
    projectDir,
    'payout-scheduler',
    topicMarkdown('payout-scheduler', {
      title: 'Payout scheduler',
      description: 'Payout behavior notes',
      updated: '2026-01-03T00:00:00.000Z',
      why: 'Quasar payout rule is current',
      how: 'Payout steps',
      history: [
        { updated: '2025-12-03T00:00:00.000Z', why: 'Initial payout rule', how: 'Initial payout steps' }
      ]
    })
  )
  writeRawTopic(
    projectDir,
    'expired-temp',
    topicMarkdown('expired-temp', {
      title: 'Expired temp quasar',
      category: 'temp',
      description: 'quasar temp hidden',
      updated: '2026-01-04T00:00:00.000Z',
      expiresAt: '2020-01-01T00:00:00.000Z',
      why: 'quasar temp why',
      how: 'quasar temp how'
    })
  )
  writeRawTopic(
    projectDir,
    'future-temp',
    topicMarkdown('future-temp', {
      title: 'Future temp quasar',
      category: 'temp',
      description: 'quasar temp future',
      updated: '2026-01-05T00:00:00.000Z',
      expiresAt: '2999-01-01T00:00:00.000Z',
      why: 'quasar temp future why',
      how: 'quasar temp future how'
    })
  )
  writeRawTopic(
    projectDir,
    'lenient-broken',
    '---\ntitle: "Broken wobble"\ndescription: "quasar wording from lenient note"\nupdated: "2026-01-06T00:00:00.000Z"\n---\n\n# Broken wobble\n\nplain prose quasar wobble\n'
  )

  const cases: Array<{
    query: string
    includeHistory?: boolean
    includeExpired?: boolean
    category?: 'all' | 'reference' | 'convention' | 'temp'
    limit?: number
    expectedHidden?: number
  }> = [
    { query: 'quasar', expectedHidden: 1 },
    { query: 'quasar', includeHistory: true, expectedHidden: 1 },
    { query: 'quasar', includeExpired: true },
    { query: 'quasar', includeHistory: true, includeExpired: true },
    { query: 'quasar', category: 'temp' },
    { query: 'quasar', category: 'temp', includeExpired: true },
    { query: 'quasar', category: 'reference' },
    { query: 'quasar wobble', includeHistory: true },
    { query: 'history', includeHistory: true },
    { query: 'wobble' },
    { query: 'zzz-nothing' },
    { query: 'quasar', limit: 1 }
  ]

  for (const item of cases) {
    const cliArgs = ['search', '--project', repo, '--root', root, '--query', item.query, '--json', '--limit', String(item.limit ?? 500)]
    if (item.includeHistory) cliArgs.push('--include-history')
    if (item.includeExpired) cliArgs.push('--include-expired')
    if (item.category) cliArgs.push('--category', item.category)
    const cli = runCli(root, cliArgs)
    assert.equal(cli.status, 0, cli.stderr)
    const cliResults = JSON.parse(cli.stdout) as Array<Record<string, unknown>>
    const storeResult = searchProjectNotes(id, root, {
      query: item.query,
      limit: item.limit ?? 500,
      includeHistory: item.includeHistory === true,
      includeExpired: item.includeExpired === true,
      category: item.category ?? 'all'
    })
    assert.equal(storeResult.items.length, cliResults.length, JSON.stringify(item))
    for (let i = 0; i < cliResults.length; i++) {
      const cliItem = cliResults[i]
      const storeItem = storeResult.items[i] as unknown as Record<string, unknown>
      assert.equal(storeItem.slug, cliItem.slug)
      assert.equal(storeItem.title, cliItem.title)
      assert.equal(storeItem.category, cliItem.category)
      assert.equal(storeItem.score, cliItem.score)
      assert.equal(storeItem.snippet, cliItem.snippet)
      assert.equal(storeItem.expiresAt, cliItem.expiresAt)
      assert.equal(storeItem.matchedIn, cliItem.matchedIn)
      assert.equal(typeof storeItem.updated, 'string')
      if (!item.includeHistory) assert.equal('matchedIn' in storeItem, false)
    }
    if (item.limit === undefined) assert.equal(storeResult.total, storeResult.items.length)
    if (item.expectedHidden !== undefined) {
      assert.equal(storeResult.expiredHidden, item.expectedHidden, JSON.stringify(item))
    }
  }

  // [Memory History] marker-only hits are classified as history hits through the same core.
  const markerHits = searchProjectNotes(id, root, { query: 'history', limit: 500, includeHistory: true })
  const markerBySlug = new Map(markerHits.items.map((item) => [item.slug, item]))
  assert.equal(markerBySlug.get('ledger-rollover')?.matchedIn, 'history')
  assert.match(markerBySlug.get('ledger-rollover')?.snippet ?? '', /history/i)
  assert.equal(markerBySlug.get('settlement-timer')?.matchedIn, 'history')
  assert.equal(markerBySlug.get('expired-temp'), undefined)

  // Limit truncation preserves total and expiredHidden from the full scan.
  const limited = searchProjectNotes(id, root, { query: 'quasar', limit: 1, includeHistory: true })
  assert.equal(limited.items.length, 1)
  assert.ok(limited.total > 1)
  assert.equal(limited.expiredHidden, 1)

  // Malformed lenient note is searchable even though strict listNotes omits it.
  assert.equal(listNotes(id, root).some((note) => note.slug === 'lenient-broken'), false)
  const wobble = searchProjectNotes(id, root, { query: 'wobble' })
  assert.deepEqual(wobble.items.map((item) => item.slug), ['lenient-broken'])
})

testWithTemp('readNoteBySlug parses leniently, reports expiry and rejects unsafe slugs', (base) => {
  const { root, id, projectDir } = makeProject(base, { repoName: 'read-lenient', name: 'Read Lenient' })
  writeRawTopic(
    projectDir,
    'broken-note',
    '---\ntitle: "Broken One"\ndescription: "Lenient read"\nupdated: "2026-01-01T00:00:00.000Z"\n---\n\n# Broken One\n\n[Current Memory]\nWhy:\nOnly why present\n'
  )
  const broken = readNoteBySlug(id, 'broken-note', root)
  assert.equal(broken.slug, 'broken-note')
  assert.equal(broken.title, 'Broken One')
  assert.equal(broken.category, 'reference')
  assert.equal(broken.description, 'Lenient read')
  assert.equal(broken.updated, '2026-01-01T00:00:00.000Z')
  assert.equal(broken.expiresAt, null)
  assert.equal(broken.why, 'Only why present')
  assert.equal(broken.how, '')
  assert.equal(broken.expired, false)
  assert.equal(broken.content, fs.readFileSync(path.join(projectDir, 'topics', 'broken-note.md'), 'utf8'))

  saveNote(
    id,
    baseNote({
      title: 'Expired readable temp',
      category: 'temp',
      description: 'expired',
      expiresAt: '2020-01-01T00:00:00.000Z'
    }),
    { root, commit: false }
  )
  const expired = readNoteBySlug(id, 'expired-readable-temp', root)
  assert.equal(expired.expired, true)
  assert.equal(expired.expiresAt, '2020-01-01T00:00:00.000Z')

  expectMemoryError(() => readNoteBySlug(id, '../escape', root), 'INVALID_SLUG')
  expectMemoryError(() => readNoteBySlug(id, 'UPPER', root), 'INVALID_SLUG')
  expectMemoryError(() => readNoteBySlug(id, 'does-not-exist', root), 'NOTE_NOT_FOUND')
  expectMemoryError(() => readNoteBySlug('missing-12345678', 'broken-note', root), 'NOTE_NOT_FOUND')
})

testWithTemp('store buildNoteFile output matches core renderTopic for standard notes', (base) => {
  const { root, id } = makeProject(base)
  const saved = saveNote(
    id,
    baseNote({
      title: 'Format parity',
      category: 'convention',
      description: 'Same rendered bytes',
      why: 'Why line1\nline2',
      how: 'How line1\nline2'
    }),
    { root, now: new Date('2026-01-01T00:00:00.000Z'), commit: false }
  )
  const rendered = core.renderTopic({
    id: saved.note.id,
    title: saved.note.title,
    category: saved.note.category,
    description: saved.note.description,
    updated: saved.note.updated,
    expiresAt: saved.note.expiresAt,
    source: saved.note.source,
    why: saved.note.why,
    how: saved.note.how,
    history: []
  })
  assert.equal(saved.note.content, rendered)
  assert.equal(saved.note.content, buildNoteFile(saved.note))
})

testWithTemp('readNoteBySlug rejects symlinks and directories like search does', (base) => {
  const { root, id, projectDir } = makeProject(base, { repoName: 'symlink-reject', name: 'Symlink Reject' })
  writeRawTopic(
    projectDir,
    'normal-note',
    topicMarkdown('normal-note', { title: 'Normal Note', description: 'Normal symlinkterm body' })
  )
  const outsidePath = path.join(base, 'outside-topic.md')
  fs.writeFileSync(
    outsidePath,
    topicMarkdown('outside', { title: 'Outside Symlink', description: 'Outside symlinkterm secret' })
  )
  const topicsDir = path.join(projectDir, 'topics')
  fs.symlinkSync(outsidePath, path.join(topicsDir, 'sym.md'))
  fs.mkdirSync(path.join(topicsDir, 'dir-note.md'))

  const found = searchProjectNotes(id, root, { query: 'symlinkterm' })
  assert.deepEqual(found.items.map((item) => item.slug), ['normal-note'])
  expectMemoryError(() => readNoteBySlug(id, 'sym', root), 'NOTE_NOT_FOUND')
  expectMemoryError(() => readNoteBySlug(id, 'dir-note', root), 'NOTE_NOT_FOUND')
  const normal = readNoteBySlug(id, 'normal-note', root)
  assert.equal(normal.title, 'Normal Note')
  assert.equal(normal.expired, false)
})

testWithTemp('deleteNote deferIndex and restoreTrashNote commit:false preserve opt-in skipping only', (base) => {
  const { root, id } = makeProject(base)
  const t0 = new Date('2026-12-30T00:00:00.000Z')
  const t1 = new Date('2026-12-30T00:10:00.000Z')
  const t2 = new Date('2026-12-30T00:20:00.000Z')
  saveNote(id, baseNote({ slug: 'defer-note', title: 'Defer Note' }), { root, now: t0, commit: true })
  assert.ok(readIndex(id, root).includes('`defer-note`'))

  const deleted = deleteNote(id, 'defer-note', {
    root,
    now: t1,
    commit: false,
    deferIndex: true
  })
  assert.equal(getNote(id, 'defer-note', root), null)
  assert.ok(readIndex(id, root).includes('`defer-note`'), 'deferIndex must skip index rebuild')
  assert.equal(listTrash(id, root, t1).length, 1)

  rebuildIndex(id, { root, now: t1, commit: false })
  assert.equal(readIndex(id, root).includes('`defer-note`'), false)
  const restored = restoreTrashNote(id, deleted.trash.trashId, root, t2, { commit: false })
  assert.equal(restored.note.slug, 'defer-note')
  assert.equal(restored.commit, null)
  assert.equal(getNote(id, 'defer-note', root)?.title, 'Defer Note')
  assert.equal(readIndex(id, root).includes('`defer-note`'), false, 'commit:false must skip index rebuild')
  assert.equal(listTrash(id, root, t2).length, 0)
  rebuildIndex(id, { root, now: t2, commit: false })
  assert.ok(readIndex(id, root).includes('`defer-note`'))
})

testWithTemp('deleteNotesBatch deletes existing slugs, reports missing and commits once', (base) => {
  const { root, id } = makeProject(base, { repoName: 'batch-delete', name: 'Batch Delete' })
  const t0 = new Date('2026-12-30T00:00:00.000Z')
  const t1 = new Date('2026-12-30T01:00:00.000Z')
  saveNote(id, baseNote({ slug: 'batch-a', title: 'Batch A' }), { root, now: t0, commit: true })
  saveNote(id, baseNote({ slug: 'batch-b', title: 'Batch B' }), { root, now: t0, commit: true })
  saveNote(id, baseNote({ slug: 'batch-c', title: 'Batch C' }), { root, now: t0, commit: true })
  const historyBefore = getHistory(id, 50, root).length

  const result = deleteNotesBatch(id, ['batch-a', 'batch-b', 'batch-a', 'missing-one'], {
    root,
    now: t1
  })
  assert.equal(result.requested, 3)
  assert.equal(result.deletedCount, 2)
  assert.deepEqual(result.missingSlugs, ['missing-one'])
  assert.match(result.commit ?? '', /^[0-9a-f]{40}$/)
  assert.deepEqual(
    listNotes(id, root).map((note) => note.slug),
    ['batch-c']
  )
  const trash = listTrash(id, root, t1)
  assert.deepEqual(trash.map((entry) => entry.slug).sort(), ['batch-a', 'batch-b'])
  assert.equal(getHistory(id, 50, root).length, historyBefore + 1)
  assert.equal(
    execFileSync('git', ['log', '-1', '--format=%s'], { cwd: getProjectDir(id, root), encoding: 'utf8' }).trim(),
    'mem: delete 2 notes'
  )
  const index = readIndex(id, root)
  assert.ok(index.includes('`batch-c`'))
  assert.equal(index.includes('`batch-a`'), false)

  const historyAfterFirst = getHistory(id, 50, root).length
  const indexAfterFirst = readIndex(id, root)
  const allMissing = deleteNotesBatch(id, ['missing-x', 'missing-y'], { root, now: t1 })
  assert.equal(allMissing.requested, 2)
  assert.equal(allMissing.deletedCount, 0)
  assert.deepEqual(allMissing.missingSlugs, ['missing-x', 'missing-y'])
  assert.equal(allMissing.commit, null)
  assert.equal(getHistory(id, 50, root).length, historyAfterFirst)
  assert.equal(readIndex(id, root), indexAfterFirst)

  // reject: true records rejected fingerprints for each deleted note.
  const rejectedBatch = deleteNotesBatch(id, ['batch-c'], { root, now: t1, reject: true })
  assert.equal(rejectedBatch.deletedCount, 1)
  const rejectedTitles = getRejected(id, root).map((entry) => entry.title)
  assert.ok(rejectedTitles.includes('Batch C'))
  assert.equal(listTrash(id, root, t1).some((entry) => entry.slug === 'batch-c' && entry.reason === 'rejected'), true)
})

testWithTemp('restoreTrashBatch restores valid ids, resolves conflicts and skips failed entries with one commit', (base) => {
  const { root, id } = makeProject(base, { repoName: 'batch-restore', name: 'Batch Restore' })
  const t0 = new Date('2026-12-30T00:00:00.000Z')
  const deleteAt = new Date('2026-12-30T01:00:00.000Z')
  const restoreAt = new Date('2026-12-30T02:00:00.000Z')
  saveNote(id, baseNote({ slug: 'restore-a', title: 'Restore A' }), { root, now: t0, commit: true })
  saveNote(id, baseNote({ slug: 'restore-b', title: 'Restore B' }), { root, now: t0, commit: true })
  saveNote(id, baseNote({ slug: 'conflict-note', title: 'Conflict Old' }), { root, now: t0, commit: true })
  saveNote(id, baseNote({ slug: 'expired-trash-note', title: 'Expired Trash' }), { root, now: t0, commit: true })

  const deletedA = deleteNotesBatch(id, ['restore-a'], { root, now: deleteAt, reject: true })
  const deletedB = deleteNotesBatch(id, ['restore-b'], { root, now: deleteAt })
  const deletedConflict = deleteNotesBatch(id, ['conflict-note'], { root, now: deleteAt })
  assert.equal(deletedA.deletedCount, 1)
  assert.equal(deletedB.deletedCount, 1)
  assert.equal(deletedConflict.deletedCount, 1)
  saveNote(id, baseNote({ slug: 'conflict-note', title: 'Conflict Replacement' }), {
    root,
    now: deleteAt,
    commit: true
  })
  const expiredDeleted = deleteNote(id, 'expired-trash-note', {
    root,
    now: new Date('2020-01-01T00:00:00.000Z'),
    commit: false
  })
  assert.equal(getRejected(id, root).some((entry) => entry.title === 'Restore A'), true)

  const trash = listTrash(id, root, restoreAt)
  const bySlug = new Map(trash.map((entry) => [entry.slug, entry.trashId]))
  const historyBefore = getHistory(id, 50, root).length
  const result = restoreTrashBatch(
    id,
    [
      bySlug.get('restore-a')!,
      bySlug.get('restore-b')!,
      bySlug.get('conflict-note')!,
      bySlug.get('restore-a')!,
      'missing-trash-id',
      expiredDeleted.trash.trashId
    ],
    { root, now: restoreAt }
  )
  assert.equal(result.requested, 5)
  assert.equal(result.restoredCount, 3)
  assert.equal(result.failedCount, 2)
  assert.deepEqual(result.restoredSlugs.slice().sort(), ['conflict-note-2', 'restore-a', 'restore-b'])
  assert.match(result.commit ?? '', /^[0-9a-f]{40}$/)
  assert.equal(getHistory(id, 50, root).length, historyBefore + 1)
  assert.equal(
    execFileSync('git', ['log', '-1', '--format=%s'], { cwd: getProjectDir(id, root), encoding: 'utf8' }).trim(),
    'restore: 3 memories'
  )
  assert.equal(getNote(id, 'restore-a', root)?.title, 'Restore A')
  assert.equal(getNote(id, 'restore-b', root)?.title, 'Restore B')
  assert.equal(getNote(id, 'conflict-note', root)?.title, 'Conflict Replacement')
  assert.equal(getNote(id, 'conflict-note-2', root)?.title, 'Conflict Old')
  assert.equal(getNote(id, 'expired-trash-note', root), null)
  assert.equal(getRejected(id, root).some((entry) => entry.title === 'Restore A'), false)
  assert.equal(listTrash(id, root, restoreAt).length, 0)
  const index = readIndex(id, root)
  assert.ok(index.includes('`restore-a`'))
  assert.ok(index.includes('`conflict-note-2`'))

  const historyAfterRestore = getHistory(id, 50, root).length
  const none = restoreTrashBatch(id, ['missing-only'], { root, now: restoreAt })
  assert.deepEqual(none, {
    requested: 1,
    restoredCount: 0,
    failedCount: 1,
    restoredSlugs: [],
    commit: null
  })
  assert.equal(getHistory(id, 50, root).length, historyAfterRestore)
})

testWithTemp('purgeTrashBatch purges selected ids, clear-all removes expired leftovers and never commits', (base) => {
  const { root, id, projectDir } = makeProject(base, { repoName: 'batch-purge', name: 'Batch Purge' })
  const t0 = new Date('2026-12-30T00:00:00.000Z')
  const deleteAt = new Date('2026-12-30T01:00:00.000Z')
  saveNote(id, baseNote({ slug: 'purge-a', title: 'Purge A' }), { root, now: t0, commit: false })
  saveNote(id, baseNote({ slug: 'purge-b', title: 'Purge B' }), { root, now: t0, commit: false })
  saveNote(id, baseNote({ slug: 'purge-c', title: 'Purge C' }), { root, now: t0, commit: false })
  saveNote(id, baseNote({ slug: 'live-note', title: 'Live Note' }), { root, now: t0, commit: false })
  saveNote(id, baseNote({ slug: 'purge-expired', title: 'Purge Expired' }), { root, now: t0, commit: false })
  deleteNotesBatch(id, ['purge-a', 'purge-b', 'purge-c'], { root, now: deleteAt })
  const expiredDeleted = deleteNote(id, 'purge-expired', {
    root,
    now: new Date('2020-01-01T00:00:00.000Z'),
    commit: false
  })
  const expiredId = expiredDeleted.trash.trashId
  const trashDir = path.join(projectDir, 'trash')
  assert.equal(fs.existsSync(path.join(trashDir, `${expiredId}.json`)), true)

  const bySlug = new Map(
    listTrash(id, root, deleteAt).map((entry) => [entry.slug, entry.trashId])
  )
  const idA = bySlug.get('purge-a')!
  const selected = purgeTrashBatch(id, [idA, 'missing-trash-id', idA], { root })
  assert.deepEqual(selected, { requested: 2, removedCount: 1 })
  assert.equal(listTrash(id, root, deleteAt).length, 2)
  assert.equal(listNotes(id, root).some((note) => note.slug === 'live-note'), true)
  expectMemoryError(() => purgeTrashBatch(id, ['../escape'], { root }), 'INVALID_INPUT')

  const cleared = purgeTrashBatch(id, [], { root, all: true })
  assert.equal(cleared.requested, 3)
  assert.equal(cleared.removedCount, 3)
  assert.equal(listTrash(id, root, deleteAt).length, 0)
  assert.equal(fs.existsSync(path.join(trashDir, `${expiredId}.json`)), false)
  assert.equal(
    fs.readdirSync(trashDir).filter((name) => name.endsWith('.json') || name.endsWith('.md')).length,
    0
  )
  assert.equal(listNotes(id, root).some((note) => note.slug === 'live-note'), true)

  const again = purgeTrashBatch(id, ['missing-after-clear'], { root })
  assert.deepEqual(again, { requested: 1, removedCount: 0 })
  const emptyClear = purgeTrashBatch(id, [], { root, all: true })
  assert.deepEqual(emptyClear, { requested: 0, removedCount: 0 })
})
