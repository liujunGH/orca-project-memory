// Storage + Git layer for Project Memory. Everything on disk lives under resolveRoot():
// config.json, secrets.json and one directory per project (<projectId>/).
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import * as crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import {
  CATEGORIES,
  DEFAULT_MAX_NOTES,
  DEFAULT_TIMEOUT_MS,
  TRASH_RETENTION_MS,
  normalizeMaxNotes,
  normalizeTimeoutMs,
  resolveEffectiveMaxNotes
} from './model'
import { DEFAULT_EXTRACTION_RULES, isLegacyDefaultRules } from './rules'
import * as core from '../scripts/pmem-core.mjs'
import { resolveLocale } from './i18n'
import {
  DEFAULT_REALTIME_SCHEDULE,
  normalizeRealtimeOverride,
  normalizeRealtimeSchedule
} from './scheduler'
import type { LanguageSetting, LocaleHints, ResolvedLocale } from './i18n'
import type {
  Category,
  CollectorConfig,
  CommitDiffInfo,
  ConsolidateJobRequest,
  ConsolidateJobView,
  ExecutionConfig,
  GitCommitInfo,
  GlobalConfig,
  GlobalRunCounts,
  GlobalRunRecord,
  GlobalRunStatus,
  GlobalRunTrigger,
  MissedRunPolicy,
  Note,
  NoteSource,
  NoteView,
  ProjectMeta,
  ProjectModelOverride,
  ProjectScheduleOverride,
  RejectedEntry,
  RunRecord,
  SaveNoteInput,
  ScheduleConfig,
  ScheduleFrequency,
  SearchNotesResponse,
  SearchResultItem,
  GetNoteResult,
  SourceWatermarks,
  TokenUsage,
  TrashEntry,
  TrashEntryView,
  Watermark
} from './model'

export const MAX_NOTE_BYTES = 16384
export const MAX_HISTORY_ENTRIES = 3
export const MAX_PROCESSED_IDS = 500
export const MAX_RUNS = 20
export const MAX_GLOBAL_RUNS = 200
export const MAX_TITLE_LENGTH = 200
export const MAX_DESCRIPTION_LENGTH = 500
export const MAX_DIFF_CHARS = 150000

const PROJECT_ID_RE = /^[a-z0-9][a-z0-9-]*$/
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/
const TRASH_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/
const COMMIT_SHA_RE = /^[0-9a-fA-F]{4,40}$/
const TIME_OF_DAY_RE = /^([01]\d|2[0-3]):[0-5]\d$/

const INDEX_START = '<!-- project-memory:index:start (auto-generated; do not edit; edit topics/<slug>.md instead) -->'
const INDEX_END = '<!-- project-memory:index:end -->'

const GIT_TIMEOUT_MS = 15000
const GIT_IDENTITY_ARGS = [
  '-c',
  'user.name=Project Memory',
  '-c',
  'user.email=project-memory@local',
  '-c',
  'commit.gpgsign=false',
  '-c',
  'core.hooksPath=/dev/null'
]

export class MemoryError extends Error {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.name = 'MemoryError'
    this.code = code
  }
}

// Base URLs are only allowed to use http(s); non-web protocols (file:, ftp:, javascript:, ...)
// are rejected before any probe, save or model request can use them.
export function normalizeHttpBaseUrl(value: unknown): string {
  const trimmed = typeof value === 'string' ? value.trim() : ''
  if (!trimmed) return ''
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new MemoryError('INVALID_INPUT', 'Base URL must be a valid http:// or https:// URL.')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new MemoryError('INVALID_INPUT', 'Base URL must use the http:// or https:// protocol.')
  }
  return trimmed.replace(/\/+$/, '')
}

export function httpBaseUrlOrigin(value: unknown): string {
  try {
    const normalized = normalizeHttpBaseUrl(value)
    return normalized ? new URL(normalized).origin : ''
  } catch {
    return ''
  }
}

export interface StoreWriteOptions {
  root?: string
  now?: Date
  commit?: boolean
  /** Effective active-note cap resolved by the caller; 0 means unlimited. */
  maxNotes?: number
}

type HistoryEntry = { updated: string; why: string; how: string }

// ---------------------------------------------------------------------------
// Small shared helpers
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function pickDefined(record: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(record)) {
    if (value !== undefined) out[key] = value
  }
  return out
}

function readJsonFile(filePath: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as unknown
  } catch {
    return null
  }
}

function readTextFile(filePath: string): string | null {
  try {
    return fs.readFileSync(filePath, 'utf8')
  } catch {
    return null
  }
}

function atomicWrite(filePath: string, content: string | Buffer, mode = 0o600): void {
  const dir = path.dirname(filePath)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const tempPath = path.join(
    dir,
    `.${path.basename(filePath)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`
  )
  try {
    fs.writeFileSync(tempPath, content, { encoding: 'utf8', mode })
    fs.renameSync(tempPath, filePath)
  } catch (error) {
    try {
      fs.rmSync(tempPath, { force: true })
    } catch {
      // best effort cleanup
    }
    throw error
  }
}

function writeJsonAtomic(filePath: string, value: unknown, mode = 0o600): void {
  atomicWrite(filePath, `${JSON.stringify(value, null, 2)}\n`, mode)
}

function isValidIsoDate(value: unknown): boolean {
  return typeof value === 'string' && value.trim() !== '' && !Number.isNaN(Date.parse(value))
}

function toDate(value: Date | string | number | undefined): Date {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new MemoryError('INVALID_INPUT', 'Invalid date.')
    return new Date(value.getTime())
  }
  if (typeof value === 'string' || typeof value === 'number') {
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) throw new MemoryError('INVALID_INPUT', 'Invalid date.')
    return date
  }
  return new Date()
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function sameStringArray(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index])
}

function uniqueStrings(values: string[]): string[] {
  const out: string[] = []
  for (const value of values) {
    if (value && !out.includes(value)) out.push(value)
  }
  return out
}

// ---------------------------------------------------------------------------
// Root, paths and project ids
// ---------------------------------------------------------------------------

function expandHomePath(value: string): string {
  const trimmed = value.trim()
  if (trimmed === '~') return os.homedir()
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return path.join(os.homedir(), trimmed.slice(2))
  }
  return trimmed
}

export function resolveRoot(root?: string): string {
  const explicit = typeof root === 'string' ? root.trim() : ''
  const fromEnv = process.env.ORCA_PROJECT_MEMORY_HOME?.trim()
  return path.resolve(
    expandHomePath(explicit || fromEnv || path.join(os.homedir(), '.orca', 'project-memory'))
  )
}

export function normalizeRepoPath(repoPath: string): string {
  if (typeof repoPath !== 'string') throw new MemoryError('INVALID_INPUT', 'Project path is required.')
  const trimmed = repoPath.trim()
  if (!trimmed || trimmed.includes('\0')) throw new MemoryError('INVALID_INPUT', 'Project path is required.')
  let resolved: string
  try {
    resolved = path.resolve(expandHomePath(trimmed))
  } catch {
    throw new MemoryError('INVALID_INPUT', 'Project path is invalid.')
  }
  let real = resolved
  try {
    if (fs.existsSync(resolved)) {
      const native = (fs.realpathSync as unknown as { native?: (p: string) => string }).native
      const next = native ? native(resolved) : fs.realpathSync(resolved)
      if (typeof next === 'string' && next) real = next
    }
  } catch {
    real = resolved
  }
  const root = path.parse(real).root
  let out = real
  while (
    out.length > root.length &&
    (out.endsWith(path.sep) || (path.sep === '\\' && out.endsWith('/')))
  ) {
    out = out.slice(0, -1)
  }
  return out || root || real
}

function projectIdFromNormalized(normalizedPath: string): string {
  const base = path.basename(normalizedPath)
  let safeName = base
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  safeName = safeName.slice(0, 40).replace(/-+$/g, '')
  if (!safeName) safeName = 'project'
  const hash = crypto.createHash('sha256').update(normalizedPath).digest('hex').slice(0, 8)
  return `${safeName}-${hash}`
}

export function projectIdFor(repoPath: string): string {
  return projectIdFromNormalized(normalizeRepoPath(repoPath))
}

export function getProjectDir(projectId: string, root?: string): string {
  if (typeof projectId !== 'string' || !PROJECT_ID_RE.test(projectId)) {
    throw new MemoryError('INVALID_INPUT', 'Invalid project id.')
  }
  return path.join(resolveRoot(root), projectId)
}

export function projectExists(projectId: string, root?: string): boolean {
  if (typeof projectId !== 'string' || !PROJECT_ID_RE.test(projectId)) return false
  try {
    return fs.statSync(path.join(getProjectDir(projectId, root), 'project.json')).isFile()
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// Slugs, fingerprints and secret detection
// ---------------------------------------------------------------------------

export function isSafeSlug(value: unknown): value is string {
  return typeof value === 'string' && SLUG_RE.test(value)
}

export function slugifyTitle(title: string, explicitSlug?: string): string {
  if (explicitSlug !== undefined && explicitSlug !== null) {
    if (!isSafeSlug(explicitSlug)) {
      throw new MemoryError('INVALID_SLUG', 'Slug must be 1-64 lowercase letters, digits or hyphens.')
    }
    return explicitSlug
  }
  const raw = typeof title === 'string' ? title : ''
  const normalized = raw.normalize('NFKC').trim()
  const hasNonAscii = /[^\x00-\x7f]/.test(normalized)
  if (/[A-Za-z0-9]/.test(normalized)) {
    let candidate = normalized
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .replace(/-+/g, '-')
    candidate = candidate.slice(0, 48).replace(/-+$/g, '')
    if (candidate) {
      if (hasNonAscii && candidate.length <= 8) {
        const hash = crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 6)
        return `${candidate}-${hash}`
      }
      return candidate
    }
  }
  const hash = crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 8)
  return `topic-${hash}`
}

export function fingerprintText(value: string): string {
  const input = typeof value === 'string' ? value : ''
  const normalized = input.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ')
  return crypto.createHash('sha256').update(normalized).digest('hex')
}

function descriptionFingerprint(value: unknown): string {
  if (typeof value !== 'string') return ''
  const probe = value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ')
  if (!probe) return ''
  return fingerprintText(value)
}

const SECRET_PATTERNS: { kind: string; pattern: RegExp }[] = [
  { kind: 'OpenAI/Anthropic-style API key', pattern: /sk-[A-Za-z0-9_-]{16,}/ },
  { kind: 'GitHub token', pattern: /gh[pousr]_[A-Za-z0-9]{20,}/ },
  { kind: 'GitHub fine-grained token', pattern: /github_pat_[A-Za-z0-9_]{20,}/ },
  { kind: 'AWS access key id', pattern: /(?:AKIA|ASIA)[0-9A-Z]{16}/ },
  { kind: 'Bearer token', pattern: /Bearer\s+[A-Za-z0-9._~+/-]{12,}=*/ },
  { kind: 'private key header', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { kind: 'Slack token', pattern: /xox[baprs]-[A-Za-z0-9-]{10,}/ },
  { kind: 'GitLab token', pattern: /glpat-[A-Za-z0-9_-]{16,}/ },
  { kind: 'Google API key', pattern: /AIza[0-9A-Za-z_-]{30,}/ }
]

export function containsSecret(text: string): { matched: boolean; kind?: string } {
  if (typeof text !== 'string' || !text) return { matched: false }
  for (const entry of SECRET_PATTERNS) {
    if (entry.pattern.test(text)) return { matched: true, kind: entry.kind }
  }
  return { matched: false }
}

function assertNoSecrets(fields: { title: string; description: string; why: string; how: string }): void {
  for (const value of [fields.title, fields.description, fields.why, fields.how]) {
    const result = containsSecret(value)
    if (result.matched) {
      throw new MemoryError(
        'SECRET_DETECTED',
        `Potential credential detected (${result.kind ?? 'secret'}). Remove secrets before saving.`
      )
    }
  }
}

// ---------------------------------------------------------------------------
// Global config and API key
// ---------------------------------------------------------------------------

export function defaultConfig(): GlobalConfig {
  return {
    version: 1,
    extractionRules: DEFAULT_EXTRACTION_RULES,
    execution: {
      mode: 'openai-http',
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: '',
      agent: 'kimi',
      timeoutMs: DEFAULT_TIMEOUT_MS
    },
    schedule: {
      enabled: false,
      frequency: 'daily',
      timeOfDay: '03:00',
      weekday: 1,
      missedRunPolicy: 'catch-up',
      realtime: { ...DEFAULT_REALTIME_SCHEDULE }
    },
    collector: {},
    maxNotes: DEFAULT_MAX_NOTES,
    auditAutoDelete: true,
    updatedAt: new Date().toISOString()
  }
}

function normalizeFrequency(value: unknown): ScheduleFrequency {
  return value === 'daily' || value === 'every-2-days' || value === 'weekly' ? value : 'daily'
}

function normalizeMissedRunPolicy(value: unknown): MissedRunPolicy {
  return value === 'skip' ? 'skip' : 'catch-up'
}

function normalizeTimeOfDay(value: unknown): string {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (TIME_OF_DAY_RE.test(trimmed)) return trimmed
  }
  return '03:00'
}

function normalizeWeekday(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.min(6, Math.max(0, Math.trunc(value)))
  }
  return 1
}

function normalizeScheduleConfig(input: unknown): ScheduleConfig {
  const record = isRecord(input) ? input : {}
  return {
    enabled: typeof record.enabled === 'boolean' ? record.enabled : false,
    frequency: normalizeFrequency(record.frequency),
    timeOfDay: normalizeTimeOfDay(record.timeOfDay),
    weekday: normalizeWeekday(record.weekday),
    missedRunPolicy: normalizeMissedRunPolicy(record.missedRunPolicy),
    realtime: normalizeRealtimeSchedule(
      isRecord(record.realtime) ? record.realtime : undefined,
      DEFAULT_REALTIME_SCHEDULE
    )
  }
}

function normalizeExecutionConfig(
  input: unknown,
  options?: { strictBaseUrl?: boolean }
): ExecutionConfig {
  const base: ExecutionConfig = {
    mode: 'openai-http',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: '',
    agent: 'kimi',
    timeoutMs: DEFAULT_TIMEOUT_MS
  }
  if (!isRecord(input)) return base
  const mode = input.mode === 'agent-cli' || input.mode === 'openai-http' ? input.mode : base.mode
  let baseUrl = base.baseUrl
  if (typeof input.baseUrl === 'string') {
    try {
      baseUrl = normalizeHttpBaseUrl(input.baseUrl)
    } catch (error) {
      if (options?.strictBaseUrl) throw error
      baseUrl = base.baseUrl
    }
  }
  const model = typeof input.model === 'string' ? input.model.trim() : base.model
  const agent = typeof input.agent === 'string' ? input.agent.trim() : base.agent
  const explicit = input.timeoutExplicit === true
  const timeoutMs =
    typeof input.timeoutMs === 'number' && Number.isFinite(input.timeoutMs) && input.timeoutMs > 0
      ? normalizeTimeoutMs(input.timeoutMs, { explicit })
      : base.timeoutMs
  const out: ExecutionConfig = { mode, baseUrl, model, agent, timeoutMs }
  if (explicit) out.timeoutExplicit = true
  return out
}

function normalizeCollectorConfig(input: unknown): CollectorConfig {
  if (!isRecord(input)) return {}
  const out: CollectorConfig = {}
  for (const key of ['orcaDbPath', 'kimiHome', 'sessionDbPath', 'botsRoot'] as const) {
    const value = input[key]
    if (typeof value === 'string' && value.trim()) out[key] = value.trim()
  }
  return out
}

function normalizeConfig(raw: unknown): GlobalConfig {
  const base = defaultConfig()
  if (!isRecord(raw)) return base
  const executionInput = {
    ...base.execution,
    ...pickDefined(isRecord(raw.execution) ? raw.execution : {})
  }
  const scheduleInput = {
    ...base.schedule,
    ...pickDefined(isRecord(raw.schedule) ? raw.schedule : {})
  }
  const collectorInput = {
    ...base.collector,
    ...pickDefined(isRecord(raw.collector) ? raw.collector : {})
  }
  const rawRules =
    typeof raw.extractionRules === 'string' ? raw.extractionRules : base.extractionRules
  const extractionRules = isLegacyDefaultRules(rawRules) ? DEFAULT_EXTRACTION_RULES : rawRules
  return {
    version: 1,
    extractionRules,
    execution: normalizeExecutionConfig(executionInput),
    schedule: normalizeScheduleConfig(scheduleInput),
    collector: normalizeCollectorConfig(collectorInput),
    maxNotes: normalizeMaxNotes(raw.maxNotes),
    auditAutoDelete: raw.auditAutoDelete !== false,
    updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : base.updatedAt
  }
}

function needsLegacyTimeoutMigration(raw: unknown): boolean {
  if (!isRecord(raw) || !isRecord(raw.execution)) return false
  if (raw.execution.timeoutExplicit === true) return false
  return raw.execution.timeoutMs === 60000
}

export function loadConfig(root?: string): GlobalConfig {
  const rootDir = resolveRoot(root)
  const file = path.join(rootDir, 'config.json')
  const raw = readJsonFile(file)
  if (raw === null) return defaultConfig()
  const normalized = normalizeConfig(raw)
  const legacyRules = isRecord(raw) && isLegacyDefaultRules(raw.extractionRules)
  const legacyTimeout = needsLegacyTimeoutMigration(raw)
  if (legacyRules || legacyTimeout) {
    try {
      const upgraded: GlobalConfig = {
        ...normalized,
        ...(legacyRules ? { extractionRules: DEFAULT_EXTRACTION_RULES } : {}),
        updatedAt: new Date().toISOString()
      }
      atomicWrite(file, `${JSON.stringify(upgraded, null, 2)}\n`, 0o600)
      return upgraded
    } catch {
      // Keep the upgraded in-memory value even if persisting fails.
    }
  }
  return normalized
}

export function effectiveMaxNotesForProject(projectId: string, root?: string): number {
  const rootDir = resolveRoot(root)
  const config = loadConfig(rootDir)
  const meta = getProjectMeta(projectId, rootDir)
  return resolveEffectiveMaxNotes(config.maxNotes, meta?.maxNotes)
}

export function saveConfig(patch: Partial<GlobalConfig>, root?: string): GlobalConfig {
  const rootDir = resolveRoot(root)
  const existing = loadConfig(rootDir)
  const record = isRecord(patch) ? patch : {}
  const executionPatch = isRecord(record.execution) ? pickDefined(record.execution) : {}
  const schedulePatch = isRecord(record.schedule) ? pickDefined(record.schedule) : {}
  const collectorPatch = isRecord(record.collector) ? pickDefined(record.collector) : {}
  const mergedExecution: Record<string, unknown> = { ...existing.execution, ...executionPatch }
  if (executionPatch.timeoutMs !== undefined && executionPatch.timeoutExplicit === undefined) {
    delete mergedExecution.timeoutExplicit
  }
  const config: GlobalConfig = {
    version: 1,
    extractionRules:
      typeof record.extractionRules === 'string' ? record.extractionRules : existing.extractionRules,
    execution: normalizeExecutionConfig(mergedExecution, { strictBaseUrl: true }),
    schedule: normalizeScheduleConfig({ ...existing.schedule, ...schedulePatch }),
    collector: normalizeCollectorConfig({ ...existing.collector, ...collectorPatch }),
    maxNotes: record.maxNotes === undefined ? existing.maxNotes : normalizeMaxNotes(record.maxNotes),
    auditAutoDelete:
      typeof record.auditAutoDelete === 'boolean'
        ? record.auditAutoDelete
        : existing.auditAutoDelete !== false,
    updatedAt: new Date().toISOString()
  }
  atomicWrite(path.join(rootDir, 'config.json'), `${JSON.stringify(config, null, 2)}\n`, 0o600)
  return config
}

function secretsFilePath(root?: string): string {
  return path.join(resolveRoot(root), 'secrets.json')
}

export function getApiKey(root?: string): string | null {
  const raw = readJsonFile(secretsFilePath(root))
  if (!isRecord(raw)) return null
  const value = raw.apiKey
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed || null
}

export function setApiKey(apiKey: string, root?: string): void {
  if (typeof apiKey !== 'string' || !apiKey.trim()) {
    throw new MemoryError('INVALID_INPUT', 'API key is required.')
  }
  const file = secretsFilePath(root)
  const existing = readJsonFile(file)
  const next: Record<string, unknown> = isRecord(existing) ? { ...existing } : {}
  next.apiKey = apiKey.trim()
  atomicWrite(file, `${JSON.stringify(next, null, 2)}\n`, 0o600)
  try {
    fs.chmodSync(file, 0o600)
  } catch {
    // chmod is best effort on platforms without POSIX modes
  }
}

export function clearApiKey(root?: string): void {
  const file = secretsFilePath(root)
  if (!fs.existsSync(file)) return
  let raw: unknown = null
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown
  } catch {
    try {
      fs.rmSync(file, { force: true })
    } catch {
      // ignore
    }
    return
  }
  if (!isRecord(raw)) {
    try {
      fs.rmSync(file, { force: true })
    } catch {
      // ignore
    }
    return
  }
  if (!('apiKey' in raw)) return
  const next = { ...raw }
  delete next.apiKey
  if (Object.keys(next).length === 0) {
    try {
      fs.rmSync(file, { force: true })
    } catch {
      // ignore
    }
  } else {
    atomicWrite(file, `${JSON.stringify(next, null, 2)}\n`, 0o600)
    try {
      fs.chmodSync(file, 0o600)
    } catch {
      // ignore
    }
  }
}

export function maskApiKey(apiKey: string | null | undefined): string {
  if (typeof apiKey !== 'string') return ''
  const value = apiKey.trim()
  if (!value) return ''
  if (value.length <= 8) return '••••'
  return `${value.slice(0, 3)}…${value.slice(-4)}`
}

// ---------------------------------------------------------------------------
// Project metadata
// ---------------------------------------------------------------------------

function normalizeWorktreePaths(input: unknown): string[] {
  if (!Array.isArray(input)) return []
  const out: string[] = []
  for (const entry of input) {
    if (typeof entry !== 'string' || !entry.trim()) continue
    try {
      const normalized = normalizeRepoPath(entry)
      if (!out.includes(normalized)) out.push(normalized)
    } catch {
      // skip invalid worktree entries
    }
  }
  return out
}

function normalizeProjectScheduleOverride(input: unknown): ProjectScheduleOverride | null {
  if (!isRecord(input)) return null
  const out: ProjectScheduleOverride = {}
  if (typeof input.enabled === 'boolean') out.enabled = input.enabled
  if (typeof input.frequency === 'string') out.frequency = normalizeFrequency(input.frequency)
  if (typeof input.timeOfDay === 'string') out.timeOfDay = normalizeTimeOfDay(input.timeOfDay)
  if (typeof input.weekday === 'number') out.weekday = normalizeWeekday(input.weekday)
  if (typeof input.missedRunPolicy === 'string') {
    out.missedRunPolicy = normalizeMissedRunPolicy(input.missedRunPolicy)
  }
  const realtime = normalizeRealtimeOverride(input.realtime)
  if (realtime) out.realtime = realtime
  return out
}

function normalizeProjectModelOverride(
  input: unknown,
  options?: { strictBaseUrl?: boolean }
): ProjectModelOverride | null {
  if (!isRecord(input)) return null
  const out: ProjectModelOverride = {}
  if (input.mode === 'openai-http' || input.mode === 'agent-cli') out.mode = input.mode
  if (typeof input.baseUrl === 'string') {
    try {
      out.baseUrl = normalizeHttpBaseUrl(input.baseUrl)
    } catch (error) {
      if (options?.strictBaseUrl) throw error
    }
  }
  if (typeof input.model === 'string') out.model = input.model.trim()
  if (typeof input.agent === 'string') out.agent = input.agent.trim()
  if (typeof input.timeoutMs === 'number' && Number.isFinite(input.timeoutMs) && input.timeoutMs > 0) {
    out.timeoutMs = normalizeTimeoutMs(input.timeoutMs, { explicit: true })
  }
  return out
}

function normalizeProjectMaxNotes(input: unknown): number | null {
  if (typeof input === 'number' && Number.isFinite(input) && input >= 0) {
    return normalizeMaxNotes(input)
  }
  return null
}

function normalizeProjectMeta(raw: unknown, fallbackId: string): ProjectMeta | null {
  if (!isRecord(raw)) return null
  const id = typeof raw.id === 'string' && raw.id ? raw.id : fallbackId
  const storedPath = typeof raw.path === 'string' ? raw.path : ''
  const fallbackName = storedPath ? path.basename(storedPath) : id
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : fallbackName || 'project'
  const createdRaw = typeof raw.createdAt === 'string' && raw.createdAt ? raw.createdAt : ''
  const updatedRaw = typeof raw.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : ''
  const fallbackTime = updatedRaw || createdRaw || new Date(0).toISOString()
  const meta: ProjectMeta = {
    id,
    name,
    path: storedPath,
    worktreePaths: normalizeWorktreePaths(raw.worktreePaths),
    createdAt: createdRaw || fallbackTime,
    updatedAt: updatedRaw || createdRaw || fallbackTime,
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : true,
    rulesOverride: typeof raw.rulesOverride === 'string' ? raw.rulesOverride : null,
    scheduleOverride: normalizeProjectScheduleOverride(raw.scheduleOverride),
    modelOverride: normalizeProjectModelOverride(raw.modelOverride),
    maxNotes: normalizeProjectMaxNotes(raw.maxNotes)
  }
  if (typeof raw.lastConsolidatedAt === 'string') meta.lastConsolidatedAt = raw.lastConsolidatedAt
  else if (raw.lastConsolidatedAt === null) meta.lastConsolidatedAt = null
  return meta
}

export function getProjectMeta(projectId: string, root?: string): ProjectMeta | null {
  const dir = getProjectDir(projectId, root)
  const raw = readJsonFile(path.join(dir, 'project.json'))
  return normalizeProjectMeta(raw, projectId)
}

export function listStoredProjects(root?: string): ProjectMeta[] {
  const rootDir = resolveRoot(root)
  let names: string[] = []
  try {
    names = fs.readdirSync(rootDir)
  } catch {
    return []
  }
  const projects: ProjectMeta[] = []
  for (const name of names.sort(compareStrings)) {
    if (!PROJECT_ID_RE.test(name)) continue
    const meta = getProjectMeta(name, rootDir)
    if (meta) projects.push(meta)
  }
  return projects
}

function defaultProjectName(normalizedPath: string, projectId: string): string {
  const base = path.basename(normalizedPath).trim()
  if (base) return base
  const derived = projectId.replace(/-[0-9a-f]{8}$/i, '')
  return derived || projectId || 'project'
}

export function ensureProject(
  input: { path: string; name?: string; worktreePaths?: string[]; enabled?: boolean },
  root?: string
): ProjectMeta {
  if (!isRecord(input)) throw new MemoryError('INVALID_INPUT', 'Project input is required.')
  const rootDir = resolveRoot(root)
  const normalizedPath = normalizeRepoPath(input.path)
  const projectId = projectIdFromNormalized(normalizedPath)
  const dir = getProjectDir(projectId, rootDir)
  const nowIso = new Date().toISOString()
  const existing = getProjectMeta(projectId, rootDir)
  const providedName = typeof input.name === 'string' ? input.name.trim() : ''
  const extraWorktrees = normalizeWorktreePaths(input.worktreePaths)

  if (!existing) {
    const meta: ProjectMeta = {
      id: projectId,
      name: providedName || defaultProjectName(normalizedPath, projectId),
      path: normalizedPath,
      worktreePaths: uniqueStrings([normalizedPath, ...extraWorktrees]),
      createdAt: nowIso,
      updatedAt: nowIso,
      enabled: typeof input.enabled === 'boolean' ? input.enabled : true,
      rulesOverride: null,
      scheduleOverride: null,
      modelOverride: null,
      maxNotes: null
    }
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    writeJsonAtomic(path.join(dir, 'project.json'), meta)
    atomicWrite(path.join(dir, 'MEMORY.md'), renderProjectIndex(projectId, rootDir))
    return meta
  }

  const next: ProjectMeta = { ...existing }
  let changed = false
  if (providedName && providedName !== existing.name) {
    next.name = providedName
    changed = true
  }
  if (typeof input.enabled === 'boolean' && input.enabled !== existing.enabled) {
    next.enabled = input.enabled
    changed = true
  }
  const worktrees = uniqueStrings([...existing.worktreePaths, normalizedPath, ...extraWorktrees])
  if (!sameStringArray(worktrees, existing.worktreePaths)) {
    next.worktreePaths = worktrees
    changed = true
  }
  if (!next.path) {
    next.path = normalizedPath
    changed = true
  }
  if (changed) {
    next.updatedAt = nowIso
    writeJsonAtomic(path.join(dir, 'project.json'), next)
  }
  if (!fs.existsSync(path.join(dir, 'MEMORY.md'))) {
    atomicWrite(path.join(dir, 'MEMORY.md'), renderProjectIndex(projectId, rootDir))
  }
  return next
}

export function saveProjectMeta(
  projectId: string,
  patch: Partial<ProjectMeta>,
  options?: StoreWriteOptions
): ProjectMeta {
  const rootDir = resolveRoot(options?.root)
  const existing = getProjectMeta(projectId, rootDir)
  if (!existing) throw new MemoryError('INVALID_INPUT', `Project not found: ${projectId}`)
  const p = isRecord(patch) ? patch : {}
  const next: ProjectMeta = { ...existing }

  if (typeof p.name === 'string' && p.name.trim()) next.name = p.name.trim()
  if (typeof p.path === 'string' && p.path.trim()) {
    next.path = normalizeRepoPath(p.path)
  }
  if (p.worktreePaths !== undefined) {
    next.worktreePaths = normalizeWorktreePaths(p.worktreePaths)
  }
  if (typeof p.enabled === 'boolean') next.enabled = p.enabled
  if (p.rulesOverride !== undefined) {
    next.rulesOverride = typeof p.rulesOverride === 'string' ? p.rulesOverride : null
  }
  if (p.scheduleOverride !== undefined) {
    next.scheduleOverride = normalizeProjectScheduleOverride(p.scheduleOverride)
  }
  if (p.modelOverride !== undefined) {
    next.modelOverride = normalizeProjectModelOverride(p.modelOverride, { strictBaseUrl: true })
  }
  if (p.maxNotes !== undefined) {
    next.maxNotes = p.maxNotes === null ? null : normalizeProjectMaxNotes(p.maxNotes)
  }
  if (typeof p.createdAt === 'string' && p.createdAt) next.createdAt = p.createdAt
  if (p.lastConsolidatedAt === null || typeof p.lastConsolidatedAt === 'string') {
    next.lastConsolidatedAt = p.lastConsolidatedAt
  }
  const now = options?.now instanceof Date ? options.now : new Date()
  next.updatedAt = now.toISOString()
  writeJsonAtomic(path.join(getProjectDir(projectId, rootDir), 'project.json'), next)
  if (options?.commit === true) {
    commitProject(projectId, `project: update ${next.name}`, rootDir)
  }
  return next
}

// ---------------------------------------------------------------------------
// Note markdown format
// ---------------------------------------------------------------------------

function isCategory(value: unknown): value is Category {
  return typeof value === 'string' && (CATEGORIES as readonly string[]).includes(value)
}

function buildHistoryBlock(history: HistoryEntry[]): string[] {
  const lines: string[] = ['', '[Memory History]']
  history.forEach((entry, index) => {
    if (index > 0) lines.push('')
    lines.push(`### ${entry.updated}`, 'Why:', entry.why, '', 'How to apply:', entry.how)
  })
  return lines
}

export function buildNoteFile(
  note: Omit<Note, 'content' | 'historyCount'> & { history?: HistoryEntry[] }
): string {
  const lines: string[] = [
    '---',
    `id: ${JSON.stringify(note.id)}`,
    `title: ${JSON.stringify(note.title)}`,
    `category: ${JSON.stringify(note.category)}`,
    `description: ${JSON.stringify(note.description)}`,
    `updated: ${JSON.stringify(note.updated)}`
  ]
  if (note.expiresAt !== null && note.expiresAt !== undefined && note.expiresAt !== '') {
    lines.push(`expiresAt: ${JSON.stringify(note.expiresAt)}`)
  }
  lines.push(`source: ${JSON.stringify(note.source)}`, '---', '')
  lines.push(`# ${note.title}`, '', '[Current Memory]', 'Why:', note.why, '', 'How to apply:', note.how)
  const history = Array.isArray(note.history) ? note.history : []
  if (history.length > 0) {
    lines.push(...buildHistoryBlock(history))
  }
  return `${lines.join('\n')}\n`
}

function parseNoteFileFull(
  content: string,
  fallbackSlug?: string
): { note: Note; history: HistoryEntry[] } | null {
  const parsed = core.parseNoteForStore(content, fallbackSlug)
  if (!parsed) return null
  return { note: parsed.note, history: parsed.history }
}

export function parseNoteFile(content: string, fallbackSlug?: string): Note | null {
  const parsed = parseNoteFileFull(content, fallbackSlug)
  return parsed ? parsed.note : null
}

// ---------------------------------------------------------------------------
// Notes: read, save, delete, expire, views
// ---------------------------------------------------------------------------

function noteTime(note: Note): number {
  const time = Date.parse(note.updated)
  return Number.isNaN(time) ? 0 : time
}

export function listNotes(projectId: string, root?: string): Note[] {
  const topicsDir = path.join(getProjectDir(projectId, root), 'topics')
  let names: string[] = []
  try {
    names = fs.readdirSync(topicsDir)
  } catch {
    return []
  }
  const notes: Note[] = []
  for (const name of names) {
    if (!name.endsWith('.md')) continue
    const slug = name.slice(0, -3)
    if (!isSafeSlug(slug)) continue
    const content = readTextFile(path.join(topicsDir, name))
    if (content === null) continue
    const parsed = parseNoteFileFull(content, slug)
    if (parsed) notes.push(parsed.note)
  }
  notes.sort((a, b) => {
    const diff = noteTime(b) - noteTime(a)
    if (diff !== 0) return diff
    return compareStrings(a.slug, b.slug)
  })
  return notes
}

function noteExpiredAt(note: Note, nowMs: number): boolean {
  if (note.category !== 'temp' || !note.expiresAt) return false
  const time = Date.parse(note.expiresAt)
  return !Number.isNaN(time) && time <= nowMs
}

export function toNoteView(note: Note, now?: Date): NoteView {
  const nowDate = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date()
  const nowMs = nowDate.getTime()
  const expiresMs = note.expiresAt ? Date.parse(note.expiresAt) : Number.NaN
  const hasExpiry = !Number.isNaN(expiresMs)
  const expired = note.category === 'temp' && hasExpiry && expiresMs <= nowMs
  return {
    ...note,
    expired,
    bytes: Buffer.byteLength(note.content ?? '', 'utf8'),
    expiresInMs: hasExpiry ? expiresMs - nowMs : null
  }
}

export interface SearchProjectOptions {
  query: string
  limit?: number
  includeHistory?: boolean
  includeExpired?: boolean
  category?: 'all' | 'reference' | 'convention' | 'temp'
  /** Test hook; defaults to Date.now(). */
  nowMs?: number
}

function listTopicMetas(projectId: string, root?: string): core.TopicMeta[] {
  const topicsDir = path.join(getProjectDir(projectId, root), 'topics')
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(topicsDir, { withFileTypes: true })
  } catch {
    return []
  }
  const metas: core.TopicMeta[] = []
  for (const entry of entries) {
    if (!entry.isFile()) continue
    const name = entry.name
    if (!name.endsWith('.md')) continue
    const slug = name.slice(0, -3)
    if (!isSafeSlug(slug)) continue
    let raw: string
    try {
      raw = fs.readFileSync(path.join(topicsDir, name), 'utf8')
    } catch {
      continue
    }
    metas.push(core.parseTopicMeta(raw, slug))
  }
  return metas
}

function* iterTopicFullEntries(projectId: string, root?: string): Generator<core.TopicFull> {
  const topicsDir = path.join(getProjectDir(projectId, root), 'topics')
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(topicsDir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (!entry.isFile()) continue
    const name = entry.name
    if (!name.endsWith('.md')) continue
    const slug = name.slice(0, -3)
    if (!isSafeSlug(slug)) continue
    let raw: string
    try {
      raw = fs.readFileSync(path.join(topicsDir, name), 'utf8')
    } catch {
      continue
    }
    try {
      yield core.parseTopicFull(raw, slug)
    } catch {
      continue
    }
  }
}

/**
 * Read-only keyword search over a project's topics using the same lenient parsing, scoring
 * and ordering as the CLI. Never writes to disk.
 */
export function searchProjectNotes(
  projectId: string,
  root: string | undefined,
  options: SearchProjectOptions
): SearchNotesResponse {
  const includeHistory = options?.includeHistory === true
  const includeExpired = options?.includeExpired === true
  const category = options?.category ?? 'all'
  const limit = options?.limit ?? 100
  const outcome = core.searchNotes(iterTopicFullEntries(projectId, root), {
    query: typeof options?.query === 'string' ? options.query : '',
    limit,
    includeHistory,
    includeExpired,
    category,
    nowMs: typeof options?.nowMs === 'number' ? options.nowMs : Date.now()
  })
  const items: SearchResultItem[] = outcome.results.map((result) => {
    const item: SearchResultItem = {
      slug: result.slug,
      title: result.title,
      category: result.category,
      score: result.score,
      snippet: result.snippet,
      expiresAt: result.expiresAt,
      updated: result.updated
    }
    if (includeHistory && result.matchedIn) item.matchedIn = result.matchedIn
    return item
  })
  return { items, total: outcome.total, expiredHidden: outcome.expiredHidden }
}

/**
 * Read a single topic by slug leniently (including malformed notes that listNotes would drop).
 * Never writes to disk.
 */
export function readNoteBySlug(projectId: string, slug: string, root?: string): GetNoteResult {
  if (typeof slug !== 'string' || !isSafeSlug(slug)) {
    throw new MemoryError('INVALID_SLUG', 'invalid slug: must match /^[a-z0-9][a-z0-9-]{0,63}$/')
  }
  const topicPath = path.join(getProjectDir(projectId, root), 'topics', `${slug}.md`)
  let stat: fs.Stats
  try {
    stat = fs.lstatSync(topicPath)
  } catch {
    throw new MemoryError('NOTE_NOT_FOUND', `memory not found: ${slug}`)
  }
  if (!stat.isFile()) {
    throw new MemoryError('NOTE_NOT_FOUND', `memory not found: ${slug}`)
  }
  let raw: string
  try {
    raw = fs.readFileSync(topicPath, 'utf8')
  } catch {
    throw new MemoryError('NOTE_NOT_FOUND', `memory not found: ${slug}`)
  }
  const parsed = core.parseTopicFull(raw, slug)
  return {
    slug,
    title: parsed.title,
    category: parsed.category,
    description: parsed.description,
    updated: parsed.updated,
    expiresAt: parsed.expiresAt,
    why: parsed.why,
    how: parsed.how,
    content: raw,
    expired: core.isExpiredNote(parsed, Date.now())
  }
}

export function listNoteViews(projectId: string, now?: Date, root?: string): NoteView[] {
  const nowDate = now instanceof Date ? now : new Date()
  return listNotes(projectId, root).map((note) => toNoteView(note, nowDate))
}

export function getNote(projectId: string, slugOrId: string, root?: string): Note | null {
  if (typeof slugOrId !== 'string' || !slugOrId) return null
  const notes = listNotes(projectId, root)
  const byId = notes.find((note) => note.id === slugOrId)
  if (byId) return byId
  return notes.find((note) => note.slug === slugOrId) ?? null
}

function validateRequiredField(value: unknown, field: string): string {
  if (typeof value !== 'string') throw new MemoryError('INVALID_INPUT', `${field} is required.`)
  const trimmed = value.trim()
  if (!trimmed) throw new MemoryError('INVALID_INPUT', `${field} is required.`)
  return trimmed
}

function validateWhyHow(value: unknown, field: string): string {
  if (typeof value !== 'string') throw new MemoryError('INVALID_INPUT', `${field} is required.`)
  const normalized = value.replace(/\r\n?/g, '\n').trim()
  if (!normalized) throw new MemoryError('INVALID_INPUT', `${field} is required.`)
  return normalized
}

function normalizeExpiresAt(value: unknown): string | null {
  if (value === null || value === undefined) return null
  if (typeof value !== 'string') {
    throw new MemoryError('INVALID_INPUT', 'expiresAt must be an ISO date string.')
  }
  const trimmed = value.trim()
  if (!trimmed) return null
  const time = Date.parse(trimmed)
  if (Number.isNaN(time)) {
    throw new MemoryError('INVALID_INPUT', `Invalid expiresAt: ${trimmed}`)
  }
  return new Date(time).toISOString()
}

function normalizeSource(value: unknown, fallback: NoteSource): NoteSource {
  if (value === undefined) return fallback
  if (value === 'manual' || value === 'auto') return value
  throw new MemoryError('INVALID_INPUT', 'source must be manual or auto.')
}

function slugExists(projectDir: string, slug: string): boolean {
  return fs.existsSync(path.join(projectDir, 'topics', `${slug}.md`))
}

function allocateSlug(projectDir: string, base: string): string {
  if (!slugExists(projectDir, base)) return base
  for (let i = 2; i <= 100; i++) {
    const suffix = `-${i}`
    const head = base
      .slice(0, Math.max(1, 64 - suffix.length))
      .replace(/-+$/g, '')
    const candidate = `${head || 'topic'}${suffix}`
    if (isSafeSlug(candidate) && !slugExists(projectDir, candidate)) return candidate
  }
  throw new MemoryError('INVALID_SLUG', `Unable to allocate a unique slug for "${base}".`)
}

function newNoteId(existingIds: Set<string>): string {
  for (let attempt = 0; attempt < 10; attempt++) {
    const id = `note_${crypto.randomBytes(6).toString('hex')}`
    if (!existingIds.has(id)) return id
  }
  return `note_${crypto.randomBytes(6).toString('hex')}`
}

function dedupeHistory(entries: HistoryEntry[]): HistoryEntry[] {
  const out: HistoryEntry[] = []
  for (const entry of entries) {
    const previous = out[out.length - 1]
    if (previous && previous.why === entry.why && previous.how === entry.how) continue
    out.push(entry)
  }
  return out
}

export function saveNote(
  projectId: string,
  input: SaveNoteInput,
  options?: StoreWriteOptions
): { note: Note; created: boolean; commit: string | null } {
  if (!isRecord(input)) throw new MemoryError('INVALID_INPUT', 'Note input is required.')
  const title = validateRequiredField(input.title, 'title')
  if ([...title].length > MAX_TITLE_LENGTH) {
    throw new MemoryError('INVALID_INPUT', `title must be ${MAX_TITLE_LENGTH} characters or fewer.`)
  }
  const description = validateRequiredField(input.description, 'description')
  if ([...description].length > MAX_DESCRIPTION_LENGTH) {
    throw new MemoryError('INVALID_INPUT', `description must be ${MAX_DESCRIPTION_LENGTH} characters or fewer.`)
  }
  const why = validateWhyHow(input.why, 'why')
  const how = validateWhyHow(input.how, 'how')
  if (!isCategory(input.category)) {
    throw new MemoryError('INVALID_INPUT', 'category must be reference, convention or temp.')
  }
  const category = input.category
  const expiresAt = normalizeExpiresAt(input.expiresAt)
  if (category === 'temp' && !expiresAt) {
    throw new MemoryError('INVALID_INPUT', 'temp memories require expiresAt (ISO 8601).')
  }
  let explicitSlug: string | undefined
  if (input.slug !== undefined && input.slug !== null) {
    if (!isSafeSlug(input.slug)) {
      throw new MemoryError('INVALID_SLUG', 'Slug must be 1-64 lowercase letters, digits or hyphens.')
    }
    explicitSlug = input.slug
  }
  assertNoSecrets({ title, description, why, how })

  const rootDir = resolveRoot(options?.root)
  const now = options?.now instanceof Date ? options.now : new Date()
  const nowIso = now.toISOString()
  const nowMs = now.getTime()
  const projectDir = getProjectDir(projectId, rootDir)
  const notes = listNotes(projectId, rootDir)
  let existing = input.id ? notes.find((note) => note.id === input.id) : undefined
  if (!existing && explicitSlug) existing = notes.find((note) => note.slug === explicitSlug)

  let note: Note
  let created: boolean
  let history: HistoryEntry[]

  if (existing) {
    const source = normalizeSource(input.source, existing.source)
    const previous = parseNoteFileFull(existing.content, existing.slug)
    const existingHistory = previous ? previous.history : []
    if (existing.why !== why || existing.how !== how) {
      const oldEntry: HistoryEntry = { updated: existing.updated, why: existing.why, how: existing.how }
      const newest = existingHistory[0]
      const alreadyFirst = newest && newest.why === oldEntry.why && newest.how === oldEntry.how
      history = dedupeHistory(alreadyFirst ? existingHistory : [oldEntry, ...existingHistory]).slice(
        0,
        MAX_HISTORY_ENTRIES
      )
    } else {
      history = dedupeHistory(existingHistory).slice(0, MAX_HISTORY_ENTRIES)
    }
    const base = {
      id: existing.id,
      slug: existing.slug,
      title,
      category,
      description,
      updated: nowIso,
      expiresAt,
      source,
      why,
      how
    }
    const content = buildNoteFile({ ...base, history })
    const bytes = Buffer.byteLength(content, 'utf8')
    if (bytes > MAX_NOTE_BYTES) {
      throw new MemoryError(
        'NOTE_TOO_LARGE',
        `Note is ${bytes} bytes; the limit is ${MAX_NOTE_BYTES} bytes. Split it into single-topic notes or remove specific ticket IDs and large lists.`
      )
    }
    atomicWrite(path.join(projectDir, 'topics', `${existing.slug}.md`), content)
    note = { ...base, content, historyCount: history.length }
    created = false
  } else {
    const maxNotes =
      typeof options?.maxNotes === 'number' &&
      Number.isFinite(options.maxNotes) &&
      options.maxNotes >= 0
        ? normalizeMaxNotes(options.maxNotes)
        : effectiveMaxNotesForProject(projectId, rootDir)
    const activeCount = notes.filter((candidate) => !noteExpiredAt(candidate, nowMs)).length
    if (maxNotes > 0 && activeCount >= maxNotes) {
      throw new MemoryError(
        'NOTE_LIMIT_REACHED',
        `This project already has ${maxNotes} active memories; delete or expire some first.`
      )
    }
    const baseSlug = explicitSlug ?? slugifyTitle(title)
    const slug = allocateSlug(projectDir, baseSlug)
    const existingIds = new Set(notes.map((candidate) => candidate.id))
    const id = newNoteId(existingIds)
    const source = normalizeSource(input.source, 'manual')
    const base = {
      id,
      slug,
      title,
      category,
      description,
      updated: nowIso,
      expiresAt,
      source,
      why,
      how
    }
    history = []
    const content = buildNoteFile({ ...base, history })
    const bytes = Buffer.byteLength(content, 'utf8')
    if (bytes > MAX_NOTE_BYTES) {
      throw new MemoryError(
        'NOTE_TOO_LARGE',
        `Note is ${bytes} bytes; the limit is ${MAX_NOTE_BYTES} bytes. Split it into single-topic notes or remove specific ticket IDs and large lists.`
      )
    }
    atomicWrite(path.join(projectDir, 'topics', `${slug}.md`), content)
    note = { ...base, content, historyCount: 0 }
    created = true
  }

  rebuildIndex(projectId, { root: rootDir, now, commit: false })
  let commit: string | null = null
  if (options?.commit !== false) {
    commit = commitProject(projectId, `${created ? 'mem: add' : 'mem: update'} ${note.slug}`, rootDir)
  }
  return { note, created, commit }
}

export interface DeleteNoteResult {
  deleted: Note
  rejected: RejectedEntry | null
  commit: string | null
  trash: TrashEntryView
}

function trashDirFor(projectDir: string): string {
  return path.join(projectDir, 'trash')
}

export function isSafeTrashId(value: unknown): value is string {
  return typeof value === 'string' && TRASH_ID_RE.test(value)
}

function normalizeTrashEntry(raw: unknown, fallbackTrashId?: string): TrashEntry | null {
  if (!isRecord(raw)) return null
  const fallback = isSafeTrashId(fallbackTrashId) ? fallbackTrashId : ''
  const rawTrashId = typeof raw.trashId === 'string' && isSafeTrashId(raw.trashId) ? raw.trashId : ''
  const trashId = fallback || rawTrashId
  if (!trashId) return null
  const title = typeof raw.title === 'string' ? raw.title : ''
  const description = typeof raw.description === 'string' ? raw.description : ''
  const category = isCategory(raw.category) ? raw.category : 'reference'
  const deletedRaw = typeof raw.deletedAt === 'string' ? raw.deletedAt : ''
  const deletedMs = Date.parse(deletedRaw)
  if (!Number.isFinite(deletedMs)) return null
  const expiresRaw = typeof raw.expiresAt === 'string' ? raw.expiresAt : ''
  const parsedExpiresMs = Date.parse(expiresRaw)
  const expiresMs = Number.isFinite(parsedExpiresMs) ? parsedExpiresMs : deletedMs + TRASH_RETENTION_MS
  const rawSlug = typeof raw.slug === 'string' ? raw.slug : ''
  const slug = isSafeSlug(rawSlug) ? rawSlug : title.trim() ? slugifyTitle(title) : ''
  if (!slug) return null
  const reason = typeof raw.reason === 'string' && raw.reason.trim() ? raw.reason.trim() : 'manual'
  const trigger = typeof raw.trigger === 'string' && raw.trigger.trim() ? raw.trigger.trim() : 'manual'
  const id = typeof raw.id === 'string' && raw.id ? raw.id : `note_${trashId}`
  const content = typeof raw.content === 'string' ? raw.content : ''
  return {
    trashId,
    id,
    slug,
    title,
    description,
    category,
    reason,
    deletedAt: new Date(deletedMs).toISOString(),
    expiresAt: new Date(expiresMs).toISOString(),
    trigger,
    content
  }
}

function toTrashView(entry: TrashEntry, nowMs: number): TrashEntryView {
  const expiresMs = Date.parse(entry.expiresAt)
  const expiresInMs = Number.isFinite(expiresMs) ? Math.max(0, expiresMs - nowMs) : 0
  return {
    ...entry,
    remainingDays: Math.max(0, Math.ceil(expiresInMs / 86_400_000)),
    expiresInMs
  }
}

function readTrashEntry(projectDir: string, trashId: string): TrashEntry | null {
  if (!isSafeTrashId(trashId)) return null
  const dir = trashDirFor(projectDir)
  const raw = readJsonFile(path.join(dir, `${trashId}.json`))
  const entry = normalizeTrashEntry(raw, trashId)
  if (!entry) return null
  if (!entry.content) {
    const markdown = readTextFile(path.join(dir, `${trashId}.md`))
    if (markdown) return { ...entry, content: markdown }
  }
  return entry
}

function writeTrashEntry(projectDir: string, entry: TrashEntry): void {
  const dir = trashDirFor(projectDir)
  atomicWrite(path.join(dir, `${entry.trashId}.md`), entry.content, 0o600)
  writeJsonAtomic(path.join(dir, `${entry.trashId}.json`), entry)
}

function removeTrashFiles(projectDir: string, trashId: string): void {
  const dir = trashDirFor(projectDir)
  for (const suffix of ['.json', '.md']) {
    try {
      fs.rmSync(path.join(dir, `${trashId}${suffix}`), { force: true })
    } catch {
      // best effort
    }
  }
}

function allocateTrashId(projectDir: string, base: string): string {
  const dir = trashDirFor(projectDir)
  const exists = (id: string): boolean =>
    fs.existsSync(path.join(dir, `${id}.json`)) || fs.existsSync(path.join(dir, `${id}.md`))
  if (!exists(base)) return base
  for (let i = 2; i <= 1000; i++) {
    const candidate = `${base}-${i}`
    if (!exists(candidate)) return candidate
  }
  throw new MemoryError('INVALID_INPUT', 'Unable to allocate a trash id.')
}

export function deleteNote(
  projectId: string,
  slugOrId: string,
  options?: StoreWriteOptions & {
    reject?: boolean
    reason?: string
    trigger?: string
    deferIndex?: boolean
  }
): DeleteNoteResult {
  const rootDir = resolveRoot(options?.root)
  const now = options?.now instanceof Date ? options.now : new Date()
  const note = getNote(projectId, slugOrId, rootDir)
  if (!note) throw new MemoryError('INVALID_INPUT', `Note not found: ${slugOrId}`)
  const projectDir = getProjectDir(projectId, rootDir)
  const topicPath = path.join(projectDir, 'topics', `${note.slug}.md`)
  let original = note.content ?? ''
  try {
    original = fs.readFileSync(topicPath, 'utf8')
  } catch {
    // fall back to the parsed note content
  }
  const stamp = now.toISOString().replace(/[:.]/g, '-')
  const trashId = allocateTrashId(projectDir, `${stamp}-${note.slug}`)
  const deletedAt = now.toISOString()
  const expiresAt = new Date(now.getTime() + TRASH_RETENTION_MS).toISOString()
  const reason =
    typeof options?.reason === 'string' && options.reason.trim()
      ? options.reason.trim()
      : options?.reject
        ? 'rejected'
        : 'manual'
  const trigger =
    typeof options?.trigger === 'string' && options.trigger.trim() ? options.trigger.trim() : 'manual'
  const entry: TrashEntry = {
    trashId,
    id: note.id,
    slug: note.slug,
    title: note.title,
    description: note.description,
    category: note.category,
    reason,
    deletedAt,
    expiresAt,
    trigger,
    content: original
  }
  writeTrashEntry(projectDir, entry)
  try {
    fs.rmSync(topicPath, { force: true })
  } catch {
    // treat as already removed
  }
  let rejected: RejectedEntry | null = null
  if (options?.reject) {
    const added = addRejected(
      projectId,
      { title: note.title, description: note.description },
      { root: rootDir, now, commit: false }
    )
    rejected = added.entry
  }
  if (options?.deferIndex !== true) {
    rebuildIndex(projectId, { root: rootDir, now, commit: false })
  }
  let commit: string | null = null
  if (options?.commit !== false) {
    commit = commitProject(projectId, `mem: delete ${note.slug}`, rootDir)
  }
  return { deleted: note, rejected, commit, trash: toTrashView(entry, now.getTime()) }
}

export function listTrash(projectId: string, root?: string, now?: Date): TrashEntryView[] {
  const rootDir = resolveRoot(root)
  const nowDate = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date()
  const nowMs = nowDate.getTime()
  const projectDir = getProjectDir(projectId, rootDir)
  let names: string[] = []
  try {
    names = fs.readdirSync(trashDirFor(projectDir))
  } catch {
    return []
  }
  const entries: TrashEntryView[] = []
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    const trashId = name.slice(0, -5)
    if (!isSafeTrashId(trashId)) continue
    const entry = readTrashEntry(projectDir, trashId)
    if (!entry) continue
    const expiresMs = Date.parse(entry.expiresAt)
    if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) continue
    entries.push(toTrashView(entry, nowMs))
  }
  entries.sort((a, b) => {
    const diff = Date.parse(b.deletedAt) - Date.parse(a.deletedAt)
    if (diff !== 0) return diff
    return compareStrings(b.trashId, a.trashId)
  })
  return entries
}

export function purgeExpiredTrash(
  projectId: string,
  root?: string,
  now?: Date
): { removed: string[] } {
  const rootDir = resolveRoot(root)
  const nowDate = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date()
  const nowMs = nowDate.getTime()
  const projectDir = getProjectDir(projectId, rootDir)
  let names: string[] = []
  try {
    names = fs.readdirSync(trashDirFor(projectDir))
  } catch {
    return { removed: [] }
  }
  const removed: string[] = []
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    const trashId = name.slice(0, -5)
    if (!isSafeTrashId(trashId)) continue
    const entry = readTrashEntry(projectDir, trashId)
    if (!entry) continue
    const expiresMs = Date.parse(entry.expiresAt)
    if (!Number.isFinite(expiresMs) || expiresMs > nowMs) continue
    removeTrashFiles(projectDir, trashId)
    removed.push(trashId)
  }
  return { removed }
}

export function purgeTrashItem(
  projectId: string,
  trashId: string,
  root?: string
): { removed: boolean } {
  if (!isSafeTrashId(trashId)) throw new MemoryError('INVALID_INPUT', 'Invalid trash id.')
  const projectDir = getProjectDir(projectId, resolveRoot(root))
  const dir = trashDirFor(projectDir)
  const existed =
    fs.existsSync(path.join(dir, `${trashId}.json`)) || fs.existsSync(path.join(dir, `${trashId}.md`))
  if (!existed) return { removed: false }
  removeTrashFiles(projectDir, trashId)
  return { removed: true }
}

export function restoreTrashNote(
  projectId: string,
  trashId: string,
  root?: string,
  now?: Date,
  options?: { commit?: boolean }
): { note: Note; commit: string | null; removedRejected: number } {
  if (!isSafeTrashId(trashId)) throw new MemoryError('INVALID_INPUT', 'Invalid trash id.')
  const rootDir = resolveRoot(root)
  const nowDate = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date()
  const projectDir = getProjectDir(projectId, rootDir)
  const entry = readTrashEntry(projectDir, trashId)
  if (!entry) throw new MemoryError('INVALID_INPUT', `Trash entry not found: ${trashId}`)
  const expiresMs = Date.parse(entry.expiresAt)
  if (!Number.isFinite(expiresMs) || expiresMs <= nowDate.getTime()) {
    throw new MemoryError('INVALID_INPUT', `Trash entry has expired: ${trashId}`)
  }
  const content = entry.content
  if (!content || !parseNoteFileFull(content, entry.slug)) {
    throw new MemoryError('INVALID_INPUT', 'Trash entry content is not restorable.')
  }
  const baseSlug = isSafeSlug(entry.slug) ? entry.slug : slugifyTitle(entry.title)
  const slug = allocateSlug(projectDir, baseSlug)
  atomicWrite(path.join(projectDir, 'topics', `${slug}.md`), content, 0o600)

  const rejected = getRejected(projectId, rootDir)
  const titleFingerprint = fingerprintText(entry.title)
  const descFingerprint = descriptionFingerprint(entry.description)
  const remaining = rejected.filter((candidate) => {
    if (candidate.titleFingerprint === titleFingerprint) return false
    if (descFingerprint && candidate.descriptionFingerprint === descFingerprint) return false
    return true
  })
  const removedRejected = rejected.length - remaining.length
  if (removedRejected > 0) {
    writeJsonAtomic(path.join(projectDir, 'rejected.json'), remaining)
  }
  removeTrashFiles(projectDir, trashId)
  let commit: string | null = null
  if (options?.commit !== false) {
    rebuildIndex(projectId, { root: rootDir, now: nowDate, commit: false })
    commit = commitProject(projectId, `restore: ${slug}`, rootDir)
  }
  const restored = parseNoteFileFull(content, slug)
  if (!restored) {
    throw new MemoryError('INVALID_INPUT', 'Trash entry content is not restorable.')
  }
  return { note: restored.note, commit, removedRejected }
}

export interface DeleteNotesBatchResult {
  requested: number
  deletedCount: number
  missingSlugs: string[]
  commit: string | null
}

export function deleteNotesBatch(
  projectId: string,
  slugs: string[],
  options?: { root?: string; reject?: boolean; now?: Date }
): DeleteNotesBatchResult {
  const rootDir = resolveRoot(options?.root)
  const now = options?.now instanceof Date ? options.now : new Date()
  const seen = new Set<string>()
  const uniqueSlugs: string[] = []
  for (const raw of Array.isArray(slugs) ? slugs : []) {
    if (typeof raw !== 'string' || seen.has(raw)) continue
    seen.add(raw)
    uniqueSlugs.push(raw)
  }
  const reject = options?.reject === true
  const missingSlugs: string[] = []
  let deletedCount = 0
  for (const slug of uniqueSlugs) {
    try {
      deleteNote(projectId, slug, {
        root: rootDir,
        now,
        reject,
        reason: reject ? 'rejected' : 'manual',
        trigger: 'manual',
        commit: false,
        deferIndex: true
      })
      deletedCount += 1
    } catch {
      missingSlugs.push(slug)
    }
  }
  let commit: string | null = null
  if (deletedCount > 0) {
    rebuildIndex(projectId, { root: rootDir, now, commit: false })
    commit = commitProject(projectId, `mem: delete ${deletedCount} notes`, rootDir)
  }
  return { requested: uniqueSlugs.length, deletedCount, missingSlugs, commit }
}

export interface RestoreTrashBatchResult {
  requested: number
  restoredCount: number
  failedCount: number
  restoredSlugs: string[]
  commit: string | null
}

export function restoreTrashBatch(
  projectId: string,
  trashIds: string[],
  options?: { root?: string; now?: Date }
): RestoreTrashBatchResult {
  const rootDir = resolveRoot(options?.root)
  const nowDate = options?.now instanceof Date ? options.now : new Date()
  const seen = new Set<string>()
  const uniqueIds: string[] = []
  for (const raw of Array.isArray(trashIds) ? trashIds : []) {
    if (typeof raw !== 'string' || seen.has(raw)) continue
    seen.add(raw)
    uniqueIds.push(raw)
  }
  const restoredSlugs: string[] = []
  let restoredCount = 0
  for (const trashId of uniqueIds) {
    try {
      const result = restoreTrashNote(projectId, trashId, rootDir, nowDate, { commit: false })
      restoredCount += 1
      restoredSlugs.push(result.note.slug)
    } catch {
      // Missing, expired, corrupt or concurrently removed entries fail individually.
    }
  }
  let commit: string | null = null
  if (restoredCount > 0) {
    rebuildIndex(projectId, { root: rootDir, now: nowDate, commit: false })
    commit = commitProject(projectId, `restore: ${restoredCount} memories`, rootDir)
  }
  return {
    requested: uniqueIds.length,
    restoredCount,
    failedCount: uniqueIds.length - restoredCount,
    restoredSlugs,
    commit
  }
}

export interface PurgeTrashBatchResult {
  requested: number
  removedCount: number
}

export function purgeTrashBatch(
  projectId: string,
  trashIds: string[] = [],
  options?: { root?: string; all?: boolean }
): PurgeTrashBatchResult {
  const rootDir = resolveRoot(options?.root)
  if (options?.all === true) {
    const activeIds = listTrash(projectId, rootDir).map((entry) => entry.trashId)
    let requested = activeIds.length
    let removedCount = 0
    for (const trashId of activeIds) {
      if (purgeTrashItem(projectId, trashId, rootDir).removed) removedCount += 1
    }
    const expired = purgeExpiredTrash(projectId, rootDir)
    requested += expired.removed.length
    removedCount += expired.removed.length
    // Clean up any remaining orphan trash files so clear-all leaves trash/ empty.
    const projectDir = getProjectDir(projectId, rootDir)
    const leftovers = new Set<string>()
    try {
      const entries = fs.readdirSync(trashDirFor(projectDir), { withFileTypes: true })
      for (const entry of entries) {
        if (!entry.isFile()) continue
        const name = entry.name
        const trashId = name.endsWith('.json')
          ? name.slice(0, -5)
          : name.endsWith('.md')
            ? name.slice(0, -3)
            : ''
        if (trashId && isSafeTrashId(trashId)) leftovers.add(trashId)
      }
    } catch {
      // Missing trash directory means there is nothing left to clear.
    }
    for (const trashId of leftovers) {
      if (purgeTrashItem(projectId, trashId, rootDir).removed) {
        requested += 1
        removedCount += 1
      }
    }
    return { requested, removedCount }
  }
  const seen = new Set<string>()
  const uniqueIds: string[] = []
  for (const raw of Array.isArray(trashIds) ? trashIds : []) {
    if (typeof raw !== 'string') throw new MemoryError('INVALID_INPUT', 'Invalid trash id.')
    const trashId = raw.trim()
    if (!trashId || !isSafeTrashId(trashId)) {
      throw new MemoryError('INVALID_INPUT', 'Invalid trash id.')
    }
    if (!seen.has(trashId)) {
      seen.add(trashId)
      uniqueIds.push(trashId)
    }
  }
  let removedCount = 0
  for (const trashId of uniqueIds) {
    if (purgeTrashItem(projectId, trashId, rootDir).removed) removedCount += 1
  }
  return { requested: uniqueIds.length, removedCount }
}

export function sweepExpired(
  projectId: string,
  now?: Date | string | number,
  options?: { root?: string; commit?: boolean }
): { removed: Note[]; commit: string | null } {
  const rootDir = resolveRoot(options?.root)
  const nowDate = toDate(now)
  const nowMs = nowDate.getTime()
  const notes = listNotes(projectId, rootDir)
  const expired = notes
    .filter((note) => noteExpiredAt(note, nowMs))
    .slice()
    .sort((a, b) => compareStrings(a.slug, b.slug))
  if (expired.length === 0) return { removed: [], commit: null }
  const projectDir = getProjectDir(projectId, rootDir)
  for (const note of expired) {
    try {
      fs.rmSync(path.join(projectDir, 'topics', `${note.slug}.md`), { force: true })
    } catch {
      // best effort
    }
  }
  rebuildIndex(projectId, { root: rootDir, now: nowDate, commit: false })
  let commit: string | null = null
  if (options?.commit !== false) {
    const slugs = expired.map((note) => note.slug).join(', ')
    commit = commitProject(projectId, `mem: expire ${slugs}`, rootDir)
  }
  return { removed: expired, commit }
}

// ---------------------------------------------------------------------------
// MEMORY.md index
// ---------------------------------------------------------------------------

export function renderProjectIndex(
  projectId: string,
  root?: string,
  options?: { now?: Date }
): string {
  const rootDir = resolveRoot(root)
  const nowMs =
    options?.now instanceof Date && !Number.isNaN(options.now.getTime())
      ? options.now.getTime()
      : Date.now()
  const metas = listTopicMetas(projectId, rootDir).filter(
    (meta) => !core.isExpiredNote(meta, nowMs)
  )
  return core.renderIndex(metas, effectiveMaxNotesForProject(projectId, rootDir))
}

export function rebuildIndex(
  projectId: string,
  options?: { root?: string; now?: Date; commit?: boolean; message?: string }
): string {
  const rootDir = resolveRoot(options?.root)
  const content = renderProjectIndex(projectId, rootDir, { now: options?.now })
  const dir = getProjectDir(projectId, rootDir)
  atomicWrite(path.join(dir, 'MEMORY.md'), content)
  if (options?.commit === true) {
    const message = typeof options.message === 'string' && options.message.trim()
      ? options.message.trim()
      : 'mem: rebuild index'
    commitProject(projectId, message, rootDir)
  }
  return content
}

export function readIndex(projectId: string, root?: string): string {
  const dir = getProjectDir(projectId, root)
  return readTextFile(path.join(dir, 'MEMORY.md')) ?? ''
}

// ---------------------------------------------------------------------------
// Rejected candidates
// ---------------------------------------------------------------------------

function rejectedEntryId(titleFingerprint: string, descFingerprint: string): string {
  const digest = crypto
    .createHash('sha256')
    .update(`${titleFingerprint}|${descFingerprint}`)
    .digest('hex')
    .slice(0, 12)
  return `rej_${digest}`
}

function normalizeRejectedEntry(raw: unknown): RejectedEntry | null {
  if (!isRecord(raw)) return null
  const title = typeof raw.title === 'string' ? raw.title : ''
  const description = typeof raw.description === 'string' ? raw.description : ''
  const titleFingerprint =
    typeof raw.titleFingerprint === 'string' && raw.titleFingerprint
      ? raw.titleFingerprint
      : fingerprintText(title)
  const descFingerprint =
    typeof raw.descriptionFingerprint === 'string'
      ? raw.descriptionFingerprint
      : descriptionFingerprint(description)
  const id =
    typeof raw.id === 'string' && raw.id ? raw.id : rejectedEntryId(titleFingerprint, descFingerprint)
  const rejectedAt =
    typeof raw.rejectedAt === 'string' && raw.rejectedAt
      ? raw.rejectedAt
      : new Date(0).toISOString()
  return { id, title, description, titleFingerprint, descriptionFingerprint: descFingerprint, rejectedAt }
}

export function getRejected(projectId: string, root?: string): RejectedEntry[] {
  const dir = getProjectDir(projectId, root)
  const raw = readJsonFile(path.join(dir, 'rejected.json'))
  if (!Array.isArray(raw)) return []
  const entries: RejectedEntry[] = []
  for (const item of raw) {
    const entry = normalizeRejectedEntry(item)
    if (entry) entries.push(entry)
  }
  return entries
}

export function addRejected(
  projectId: string,
  note: Pick<Note, 'title' | 'description'>,
  options?: { root?: string; now?: Date; commit?: boolean }
): { entry: RejectedEntry; added: boolean; commit: string | null } {
  const rootDir = resolveRoot(options?.root)
  const title = typeof note?.title === 'string' ? note.title : ''
  const description = typeof note?.description === 'string' ? note.description : ''
  const titleFingerprint = fingerprintText(title)
  const descFingerprint = descriptionFingerprint(description)
  const id = rejectedEntryId(titleFingerprint, descFingerprint)
  const entries = getRejected(projectId, rootDir)
  const existing = entries.find(
    (entry) =>
      entry.id === id ||
      (entry.titleFingerprint === titleFingerprint &&
        (entry.descriptionFingerprint || '') === descFingerprint)
  )
  if (existing) return { entry: existing, added: false, commit: null }
  const now = options?.now instanceof Date ? options.now : new Date()
  const entry: RejectedEntry = {
    id,
    title,
    description,
    titleFingerprint,
    descriptionFingerprint: descFingerprint,
    rejectedAt: now.toISOString()
  }
  const next = [...entries, entry]
  writeJsonAtomic(path.join(getProjectDir(projectId, rootDir), 'rejected.json'), next)
  let commit: string | null = null
  if (options?.commit === true) {
    commit = commitProject(projectId, `mem: reject ${entry.id}`, rootDir)
  }
  return { entry, added: true, commit }
}

export function removeRejected(
  projectId: string,
  id: string,
  options?: { root?: string; commit?: boolean }
): { removed: boolean; commit: string | null } {
  if (typeof id !== 'string' || !id) return { removed: false, commit: null }
  const rootDir = resolveRoot(options?.root)
  const entries = getRejected(projectId, rootDir)
  const next = entries.filter((entry) => entry.id !== id)
  if (next.length === entries.length) return { removed: false, commit: null }
  writeJsonAtomic(path.join(getProjectDir(projectId, rootDir), 'rejected.json'), next)
  let commit: string | null = null
  if (options?.commit === true) {
    commit = commitProject(projectId, `mem: unreject ${id}`, rootDir)
  }
  return { removed: true, commit }
}

function candidateTitleProbe(value: unknown): string {
  return typeof value === 'string' ? value.normalize('NFKC').trim() : ''
}

function candidateDescriptionProbe(value: unknown): string {
  return typeof value === 'string' ? value.normalize('NFKC').trim() : ''
}

export function isRejectedCandidate(
  projectId: string,
  candidate: { title?: string; description?: string },
  root?: string
): boolean {
  if (!isRecord(candidate)) return false
  const titleProbe = candidateTitleProbe(candidate.title)
  const descProbe = candidateDescriptionProbe(candidate.description)
  if (!titleProbe && !descProbe) return false
  const titleFingerprint = titleProbe ? fingerprintText(candidate.title as string) : ''
  const descFingerprint = descProbe ? fingerprintText(candidate.description as string) : ''
  const entries = getRejected(projectId, root)
  return entries.some((entry) => {
    if (titleFingerprint && entry.titleFingerprint === titleFingerprint) return true
    if (descFingerprint && entry.descriptionFingerprint && entry.descriptionFingerprint === descFingerprint) {
      return true
    }
    return false
  })
}

export function filterNotRejected<T extends { title?: string; description?: string }>(
  projectId: string,
  candidates: T[],
  root?: string
): T[] {
  if (!Array.isArray(candidates)) return []
  const entries = getRejected(projectId, root)
  if (entries.length === 0) return candidates.slice()
  const titleFingerprints = new Set(
    entries.map((entry) => entry.titleFingerprint).filter((value) => Boolean(value))
  )
  const descFingerprints = new Set(
    entries
      .map((entry) => entry.descriptionFingerprint)
      .filter((value) => Boolean(value))
  )
  return candidates.filter((candidate) => {
    if (!isRecord(candidate)) return true
    const titleProbe = candidateTitleProbe(candidate.title)
    const descProbe = candidateDescriptionProbe(candidate.description)
    const titleHit =
      titleProbe && titleFingerprints.has(fingerprintText(candidate.title as string))
    const descHit =
      descProbe && descFingerprints.has(fingerprintText(candidate.description as string))
    return !titleHit && !descHit
  })
}

// ---------------------------------------------------------------------------
// Watermark
// ---------------------------------------------------------------------------

function numberOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function normalizeRunRecord(raw: unknown): RunRecord | null {
  if (!isRecord(raw)) return null
  if (typeof raw.at !== 'string' || !raw.at) return null
  const tokensRaw = isRecord(raw.tokens) ? raw.tokens : {}
  const tokens: TokenUsage = {
    prompt: numberOr(tokensRaw.prompt, 0),
    completion: numberOr(tokensRaw.completion, 0),
    total: numberOr(tokensRaw.total, 0)
  }
  const run: RunRecord = {
    at: raw.at,
    model: typeof raw.model === 'string' ? raw.model : '',
    added: numberOr(raw.added, 0),
    updated: numberOr(raw.updated, 0),
    deleted: numberOr(raw.deleted, 0),
    expired: numberOr(raw.expired, 0),
    tokens
  }
  if (raw.mode === 'openai-http' || raw.mode === 'agent-cli') run.mode = raw.mode
  if (typeof raw.skipped === 'number' && Number.isFinite(raw.skipped)) run.skipped = raw.skipped
  if (raw.commit === null) run.commit = null
  else if (typeof raw.commit === 'string') run.commit = raw.commit
  if (typeof raw.summary === 'string') run.summary = raw.summary
  if (typeof raw.error === 'string') run.error = raw.error
  if (typeof raw.dryRun === 'boolean') run.dryRun = raw.dryRun
  if (typeof raw.skippedReason === 'string') run.skippedReason = raw.skippedReason
  if (raw.auditExisting === true) run.auditExisting = true
  return run
}

function runTime(run: RunRecord): number {
  const time = Date.parse(run.at)
  return Number.isNaN(time) ? 0 : time
}

function sortRunsNewestFirst(runs: RunRecord[]): RunRecord[] {
  return runs
    .map((run, index) => ({ run, index }))
    .sort((a, b) => {
      const diff = runTime(b.run) - runTime(a.run)
      if (diff !== 0) return diff
      return a.index - b.index
    })
    .map((item) => item.run)
}

function dedupeKeepLast(ids: string[]): string[] {
  const lastIndex = new Map<string, number>()
  ids.forEach((id, index) => lastIndex.set(id, index))
  const out: string[] = []
  ids.forEach((id, index) => {
    if (lastIndex.get(id) === index) out.push(id)
  })
  return out
}

function normalizeSessionWatermarks(input: unknown): Record<string, number> | undefined {
  if (!isRecord(input)) return undefined
  const out: Record<string, number> = {}
  for (const [key, value] of Object.entries(input)) {
    const sessionId = key.trim()
    if (!sessionId) continue
    const numeric =
      typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN
    if (!Number.isFinite(numeric) || numeric < 0) continue
    out[sessionId] = Math.trunc(numeric)
  }
  return Object.keys(out).length > 0 ? out : undefined
}

function normalizeSourceWatermarks(input: unknown): SourceWatermarks | undefined {
  if (!isRecord(input)) return undefined
  const out: SourceWatermarks = {}
  for (const key of ['orcaTasks', 'kimi', 'sessionActivity'] as const) {
    const value = input[key]
    if (typeof value === 'string' && value.trim()) out[key] = value
  }
  return Object.keys(out).length > 0 ? out : undefined
}

function normalizeWatermark(input: unknown): Watermark {
  const record = isRecord(input) ? input : {}
  const processedRaw = Array.isArray(record.processedIds) ? record.processedIds : []
  const processed = processedRaw.filter((value): value is string => typeof value === 'string')
  const runsRaw = Array.isArray(record.runs) ? record.runs : []
  const runs = runsRaw
    .map((item) => normalizeRunRecord(item))
    .filter((item): item is RunRecord => item !== null)
  const sessionWatermarks = normalizeSessionWatermarks(record.sessionWatermarks)
  const sourceWatermarks = normalizeSourceWatermarks(record.sourceWatermarks)
  return {
    lastConsolidatedAt: typeof record.lastConsolidatedAt === 'string' ? record.lastConsolidatedAt : null,
    lastCheckedAt: typeof record.lastCheckedAt === 'string' ? record.lastCheckedAt : null,
    lastCommit: typeof record.lastCommit === 'string' ? record.lastCommit : null,
    processedIds: dedupeKeepLast(processed).slice(-MAX_PROCESSED_IDS),
    runs: sortRunsNewestFirst(runs).slice(0, MAX_RUNS),
    ...(sessionWatermarks ? { sessionWatermarks } : {}),
    ...(sourceWatermarks ? { sourceWatermarks } : {})
  }
}

export function loadWatermark(projectId: string, root?: string): Watermark {
  const dir = getProjectDir(projectId, root)
  return normalizeWatermark(readJsonFile(path.join(dir, 'watermark.json')))
}

export function saveWatermark(
  projectId: string,
  watermark: Watermark,
  options?: { root?: string; commit?: boolean }
): Watermark {
  const rootDir = resolveRoot(options?.root)
  const normalized = normalizeWatermark(watermark)
  const dir = getProjectDir(projectId, rootDir)
  writeJsonAtomic(path.join(dir, 'watermark.json'), normalized)
  if (options?.commit === true) {
    commitProject(projectId, 'mem: update watermark', rootDir)
  }
  return normalized
}

export function updateWatermark(
  projectId: string,
  patch: {
    processedIdsToAdd?: string[]
    run?: RunRecord
    lastConsolidatedAt?: string | null
    lastCheckedAt?: string | null
    lastCommit?: string | null
    sessionWatermarks?: Record<string, number>
    sourceWatermarks?: SourceWatermarks
  },
  options?: { root?: string; commit?: boolean }
): Watermark {
  const rootDir = resolveRoot(options?.root)
  const current = loadWatermark(projectId, rootDir)
  const next: Watermark = {
    lastConsolidatedAt: current.lastConsolidatedAt,
    lastCheckedAt: current.lastCheckedAt ?? null,
    lastCommit: current.lastCommit ?? null,
    processedIds: current.processedIds.slice(),
    runs: current.runs.slice(),
    ...(current.sessionWatermarks ? { sessionWatermarks: { ...current.sessionWatermarks } } : {}),
    ...(current.sourceWatermarks ? { sourceWatermarks: { ...current.sourceWatermarks } } : {})
  }
  const p = isRecord(patch) ? patch : {}
  if (p.lastConsolidatedAt !== undefined) {
    next.lastConsolidatedAt = typeof p.lastConsolidatedAt === 'string' ? p.lastConsolidatedAt : null
  }
  if (p.lastCheckedAt !== undefined) {
    next.lastCheckedAt = typeof p.lastCheckedAt === 'string' ? p.lastCheckedAt : null
  }
  if (p.lastCommit !== undefined) {
    next.lastCommit = typeof p.lastCommit === 'string' ? p.lastCommit : null
  }
  if (Array.isArray(p.processedIdsToAdd)) {
    const added = p.processedIdsToAdd.filter((value): value is string => typeof value === 'string')
    next.processedIds = dedupeKeepLast([...next.processedIds, ...added])
  }
  if (p.run !== undefined) {
    const run = normalizeRunRecord(p.run)
    if (run) next.runs = sortRunsNewestFirst([run, ...next.runs])
  }
  const incomingSessionWatermarks = normalizeSessionWatermarks(p.sessionWatermarks)
  if (incomingSessionWatermarks) {
    const merged = { ...(next.sessionWatermarks ?? {}) }
    for (const [sessionId, sequence] of Object.entries(incomingSessionWatermarks)) {
      const previous = merged[sessionId]
      merged[sessionId] = typeof previous === 'number' && previous > sequence ? previous : sequence
    }
    next.sessionWatermarks = merged
  }
  const incomingSourceWatermarks = normalizeSourceWatermarks(p.sourceWatermarks)
  if (incomingSourceWatermarks) {
    next.sourceWatermarks = { ...(next.sourceWatermarks ?? {}), ...incomingSourceWatermarks }
  }
  return saveWatermark(projectId, next, { root: rootDir, commit: options?.commit })
}

// ---------------------------------------------------------------------------
// Global run history (<root>/runs.json, shared across projects)
// ---------------------------------------------------------------------------

function globalRunsFilePath(root?: string): string {
  return path.join(resolveRoot(root), 'runs.json')
}

function nonNegativeInt(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0
  return Math.trunc(value)
}

function normalizeGlobalTokens(value: unknown): TokenUsage | null {
  if (value === null) return null
  if (!isRecord(value)) return null
  const prompt = nonNegativeInt(value.prompt)
  const completion = nonNegativeInt(value.completion)
  const total = nonNegativeInt(value.total)
  return { prompt, completion, total: total > 0 ? total : prompt + completion }
}

function normalizeGlobalCounts(value: unknown): GlobalRunCounts {
  const record = isRecord(value) ? value : {}
  return {
    added: nonNegativeInt(record.added),
    updated: nonNegativeInt(record.updated),
    deleted: nonNegativeInt(record.deleted),
    expired: nonNegativeInt(record.expired),
    skipped: nonNegativeInt(record.skipped)
  }
}

function normalizeGlobalRunTrigger(value: unknown): GlobalRunTrigger {
  return value === 'scheduled' ||
    value === 'catch-up' ||
    value === 'debounce' ||
    value === 'manual' ||
    value === 'preview'
    ? value
    : 'manual'
}

function normalizeGlobalRunStatus(value: unknown): GlobalRunStatus {
  return value === 'completed' || value === 'skipped' || value === 'preview' || value === 'error'
    ? value
    : 'error'
}

export function normalizeGlobalRunRecord(input: unknown): GlobalRunRecord | null {
  if (!isRecord(input)) return null
  const ranAtRaw = input.ranAt
  if (typeof ranAtRaw !== 'string' || !ranAtRaw.trim()) return null
  const projectIdRaw = input.projectId
  if (typeof projectIdRaw !== 'string' || !projectIdRaw.trim()) return null
  const ranAt = ranAtRaw.trim()
  const projectId = projectIdRaw.trim()
  const durationMs =
    typeof input.durationMs === 'number' && Number.isFinite(input.durationMs)
      ? Math.max(0, Math.round(input.durationMs))
      : 0
  const record: GlobalRunRecord = {
    id: typeof input.id === 'string' ? input.id.trim() : '',
    ranAt,
    projectId,
    projectName: typeof input.projectName === 'string' ? input.projectName : projectId,
    trigger: normalizeGlobalRunTrigger(input.trigger),
    status: normalizeGlobalRunStatus(input.status),
    mode: input.mode === 'agent-cli' ? 'agent-cli' : 'openai-http',
    model: typeof input.model === 'string' ? input.model : '',
    durationMs,
    collected: nonNegativeInt(input.collected),
    tokens: normalizeGlobalTokens(input.tokens),
    counts: normalizeGlobalCounts(input.counts),
    summary: typeof input.summary === 'string' ? input.summary : ''
  }
  if (typeof input.agent === 'string' && input.agent.trim()) record.agent = input.agent.trim()
  if (typeof input.commit === 'string') record.commit = input.commit
  else if (input.commit === null) record.commit = null
  if (typeof input.error === 'string') record.error = input.error
  else if (input.error === null) record.error = null
  if (input.auditExisting === true) record.auditExisting = true
  return record
}

function globalRunTime(run: GlobalRunRecord): number {
  const time = Date.parse(run.ranAt)
  return Number.isNaN(time) ? 0 : time
}

function sortGlobalRunsNewestFirst(runs: GlobalRunRecord[]): GlobalRunRecord[] {
  return runs
    .map((run, index) => ({ run, index }))
    .sort((a, b) => {
      const diff = globalRunTime(b.run) - globalRunTime(a.run)
      if (diff !== 0) return diff
      return a.index - b.index
    })
    .map((item) => item.run)
}

function normalizeGlobalRunList(input: unknown): GlobalRunRecord[] {
  let list: unknown[] = []
  if (Array.isArray(input)) list = input
  else if (isRecord(input) && Array.isArray(input.runs)) list = input.runs
  else return []
  const normalized = list
    .map((item) => normalizeGlobalRunRecord(item))
    .filter((item): item is GlobalRunRecord => item !== null)
  return sortGlobalRunsNewestFirst(normalized).slice(0, MAX_GLOBAL_RUNS)
}

export function loadGlobalRuns(root?: string): GlobalRunRecord[] {
  return normalizeGlobalRunList(readJsonFile(globalRunsFilePath(root)))
}

export function saveGlobalRuns(runs: GlobalRunRecord[], root?: string): GlobalRunRecord[] {
  const normalized = normalizeGlobalRunList(runs)
  writeJsonAtomic(globalRunsFilePath(root), normalized)
  return normalized
}

function newGlobalRunId(existingIds: Set<string>): string {
  for (let attempt = 0; attempt < 5; attempt++) {
    const id = `run_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`
    if (!existingIds.has(id)) return id
  }
  return `run_${crypto.randomUUID()}`
}

export function appendGlobalRun(
  record: Omit<GlobalRunRecord, 'id'> & { id?: string },
  options?: { root?: string }
): GlobalRunRecord {
  const normalized = normalizeGlobalRunRecord(record)
  if (!normalized) {
    throw new MemoryError('INVALID_INPUT', 'Global run record requires ranAt and projectId.')
  }
  const rootDir = resolveRoot(options?.root)
  const existing = loadGlobalRuns(rootDir)
  const withId: GlobalRunRecord = normalized.id
    ? normalized
    : { ...normalized, id: newGlobalRunId(new Set(existing.map((item) => item.id))) }
  const next = sortGlobalRunsNewestFirst([withId, ...existing]).slice(0, MAX_GLOBAL_RUNS)
  writeJsonAtomic(globalRunsFilePath(rootDir), next)
  return withId
}

// ---------------------------------------------------------------------------
// Git
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Persisted consolidation jobs / pending previews

function consolidateJobFilePath(projectId: string, root?: string): string {
  if (typeof projectId !== 'string' || !PROJECT_ID_RE.test(projectId)) {
    throw new MemoryError('INVALID_INPUT', 'Invalid project id.')
  }
  return path.join(resolveRoot(root), 'jobs', `${projectId}.json`)
}

function normalizeConsolidateJobRequest(input: unknown): ConsolidateJobRequest | undefined {
  if (!isRecord(input)) return undefined
  const out: ConsolidateJobRequest = {}
  if (typeof input.dryRun === 'boolean') out.dryRun = input.dryRun
  if (
    input.trigger === 'scheduled' ||
    input.trigger === 'catch-up' ||
    input.trigger === 'debounce' ||
    input.trigger === 'manual' ||
    input.trigger === 'preview'
  ) {
    out.trigger = input.trigger
  }
  if (typeof input.auditExisting === 'boolean') out.auditExisting = input.auditExisting
  return Object.keys(out).length > 0 ? out : undefined
}

function normalizeConsolidateJobView(
  raw: unknown,
  fallbackProjectId?: string
): ConsolidateJobView | null {
  if (!isRecord(raw)) return null
  const jobId = typeof raw.jobId === 'string' && raw.jobId ? raw.jobId : ''
  const projectId =
    typeof raw.projectId === 'string' && raw.projectId
      ? raw.projectId
      : typeof fallbackProjectId === 'string'
        ? fallbackProjectId
        : ''
  if (!jobId || !projectId) return null
  const status =
    raw.status === 'running' || raw.status === 'completed' || raw.status === 'failed'
      ? raw.status
      : 'failed'
  const startedAt =
    typeof raw.startedAt === 'string' && raw.startedAt ? raw.startedAt : new Date(0).toISOString()
  const job: ConsolidateJobView = { jobId, projectId, status, startedAt }
  if (typeof raw.finishedAt === 'string' && raw.finishedAt) job.finishedAt = raw.finishedAt
  const request = normalizeConsolidateJobRequest(raw.request)
  if (request) job.request = request
  if (isRecord(raw.result)) job.result = raw.result as unknown as ConsolidateJobView['result']
  if (typeof raw.error === 'string' && raw.error) job.error = raw.error
  if (typeof raw.previewId === 'string' && raw.previewId) job.previewId = raw.previewId
  return job
}

export function loadConsolidateJob(projectId: string, root?: string): ConsolidateJobView | null {
  const raw = readJsonFile(consolidateJobFilePath(projectId, root))
  return normalizeConsolidateJobView(raw, projectId)
}

export function saveConsolidateJob(job: ConsolidateJobView, root?: string): ConsolidateJobView {
  const normalized = normalizeConsolidateJobView(job, job?.projectId)
  if (!normalized) throw new MemoryError('INVALID_INPUT', 'Invalid consolidation job.')
  writeJsonAtomic(consolidateJobFilePath(normalized.projectId, root), normalized)
  return normalized
}

export function clearConsolidateJob(projectId: string, root?: string): void {
  try {
    fs.rmSync(consolidateJobFilePath(projectId, root), { force: true })
  } catch {
    // best effort
  }
}

function gitText(dir: string, args: string[]): string {
  return execFileSync('git', ['-C', dir, ...args], {
    encoding: 'utf8',
    timeout: GIT_TIMEOUT_MS,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    maxBuffer: 32 * 1024 * 1024,
    windowsHide: true
  }) as string
}

function gitBytes(dir: string, args: string[]): Buffer {
  return execFileSync('git', ['-C', dir, ...args], {
    timeout: GIT_TIMEOUT_MS,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    maxBuffer: 32 * 1024 * 1024,
    windowsHide: true
  }) as Buffer
}

function errorStatus(error: unknown): number | null {
  if (isRecord(error)) {
    const status = error.status
    if (typeof status === 'number') return status
  }
  return null
}

function ensureGitignore(dir: string): void {
  const file = path.join(dir, '.gitignore')
  if (fs.existsSync(file)) {
    const existing = readTextFile(file) ?? ''
    const lines = existing.split(/\r?\n/).map((line) => line.trim())
    if (lines.includes('watermark.json') || lines.includes('/watermark.json')) return
    const next = existing.length > 0
      ? `${existing.replace(/\n*$/, '\n')}watermark.json\n`
      : 'watermark.json\n'
    atomicWrite(file, next, 0o644)
    return
  }
  atomicWrite(file, 'watermark.json\n', 0o644)
}

function prepareGit(projectId: string, root?: string): string | null {
  const dir = getProjectDir(projectId, root)
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    if (!fs.existsSync(path.join(dir, '.git'))) {
      gitText(dir, ['init', '-q'])
      gitText(dir, ['config', 'user.name', 'Project Memory'])
      gitText(dir, ['config', 'user.email', 'project-memory@local'])
      gitText(dir, ['config', 'commit.gpgsign', 'false'])
    }
    ensureGitignore(dir)
    return dir
  } catch {
    return null
  }
}

export function initGit(projectId: string, root?: string): boolean {
  try {
    return prepareGit(projectId, root) !== null
  } catch {
    return false
  }
}

export function commitProject(projectId: string, message: string, root?: string): string | null {
  try {
    const dir = prepareGit(projectId, root)
    if (!dir) return null
    gitText(dir, ['add', '-A'])
    let staged = false
    try {
      gitText(dir, ['diff', '--cached', '--quiet'])
    } catch (error) {
      if (errorStatus(error) === 1) staged = true
      else return null
    }
    if (!staged) return null
    const subject = typeof message === 'string' && message.trim() ? message.trim() : 'mem: update'
    gitText(dir, [...GIT_IDENTITY_ARGS, 'commit', '--no-verify', '-m', subject])
    const sha = gitText(dir, ['rev-parse', 'HEAD']).trim()
    return sha || null
  } catch {
    return null
  }
}

/**
 * Best-effort lightweight Git housekeeping: lets Git compact loose objects when its own
 * thresholds are reached (`gc --auto`). Never throws, never rewrites or drops commits.
 */
export function maybeCompactGitRepo(projectDir: string): boolean {
  try {
    if (typeof projectDir !== 'string' || !projectDir.trim()) return false
    if (!fs.existsSync(path.join(projectDir, '.git'))) return false
    execFileSync('git', ['-C', projectDir, '-c', 'gc.autoDetach=false', 'gc', '--auto', '--quiet'], {
      timeout: GIT_TIMEOUT_MS,
      stdio: 'ignore',
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      windowsHide: true
    })
    return true
  } catch {
    return false
  }
}

function clampHistoryLimit(limit: unknown): number {
  if (typeof limit !== 'number' || !Number.isFinite(limit)) return 20
  return Math.min(100, Math.max(1, Math.trunc(limit)))
}

export function getHistory(projectId: string, limit = 20, root?: string): GitCommitInfo[] {
  const dir = getProjectDir(projectId, root)
  if (!fs.existsSync(path.join(dir, '.git'))) return []
  const count = clampHistoryLimit(limit)
  let output = ''
  try {
    output = gitText(dir, ['log', '-n', String(count), '--format=%H%x1f%h%x1f%an%x1f%aI%x1f%s%x1e'])
  } catch {
    return []
  }
  const commits: GitCommitInfo[] = []
  for (const rawRecord of output.split('\x1e')) {
    const record = rawRecord.replace(/^\r?\n+/, '').trim()
    if (!record) continue
    const fields = record.split('\x1f')
    if (fields.length < 5) continue
    commits.push({
      sha: fields[0],
      shortSha: fields[1],
      author: fields[2],
      date: fields[3],
      subject: fields.slice(4).join('\x1f')
    })
  }
  return commits
}

function resolveExistingCommit(dir: string, sha: string): { full: string; short: string } {
  if (typeof sha !== 'string' || !COMMIT_SHA_RE.test(sha)) {
    throw new MemoryError('INVALID_COMMIT', 'Invalid commit reference.')
  }
  const ref = sha.toLowerCase()
  let full = ''
  try {
    full = gitText(dir, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).trim()
  } catch {
    full = ''
  }
  if (!/^[0-9a-f]{40}$/.test(full)) {
    throw new MemoryError('INVALID_COMMIT', `Unknown commit: ${sha}`)
  }
  let short = ''
  try {
    short = gitText(dir, ['rev-parse', '--short', full]).trim()
  } catch {
    short = ''
  }
  return { full, short: short || full.slice(0, 7) }
}

export function getCommitDiff(projectId: string, sha: string, root?: string): CommitDiffInfo {
  if (typeof sha !== 'string' || !COMMIT_SHA_RE.test(sha)) {
    throw new MemoryError('INVALID_COMMIT', 'Invalid commit reference.')
  }
  const dir = getProjectDir(projectId, root)
  if (!fs.existsSync(path.join(dir, '.git'))) {
    throw new MemoryError('INVALID_COMMIT', 'Invalid commit reference.')
  }
  const ready = prepareGit(projectId, root)
  if (!ready) throw new MemoryError('INVALID_COMMIT', 'Git history is unavailable.')
  const target = resolveExistingCommit(dir, sha)
  try {
    const meta = gitText(dir, ['show', '-s', '--format=%s%x1f%aI', target.full])
    const separator = meta.indexOf('\x1f')
    let subject = ''
    let date = ''
    if (separator >= 0) {
      subject = meta.slice(0, separator).replace(/\r?\n$/, '')
      date = meta.slice(separator + 1).trim()
    } else {
      subject = meta.trim()
    }
    const stat = gitText(dir, ['show', '--stat', '--format=', '--no-color', target.full]).trim()
    let diff = gitText(dir, ['show', '--format=', '--no-color', '--patch', target.full])
    if (diff.length > MAX_DIFF_CHARS) diff = diff.slice(0, MAX_DIFF_CHARS)
    return {
      sha: target.full,
      shortSha: target.short,
      subject,
      date,
      stat,
      diff
    }
  } catch (error) {
    if (error instanceof MemoryError) throw error
    throw new MemoryError('INVALID_COMMIT', `Unable to read commit: ${sha}`)
  }
}

function isSafeRelativeGitPath(filePath: unknown): filePath is string {
  if (typeof filePath !== 'string' || !filePath) return false
  if (filePath.startsWith('/') || filePath.includes('\\') || filePath.includes('\0')) return false
  const segments = filePath.split('/')
  if (segments.length === 0) return false
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..') return false
  }
  return segments[0] !== '.git'
}

function listTreeFiles(dir: string, treeish: string): string[] {
  let output: string
  try {
    output = gitText(dir, ['ls-tree', '-r', '-z', '--name-only', treeish])
  } catch {
    return []
  }
  return output
    .split('\0')
    .filter((name) => name.length > 0)
    .filter((name) => isSafeRelativeGitPath(name))
}

function listHeadFiles(dir: string): string[] {
  try {
    return listTreeFiles(dir, 'HEAD')
  } catch {
    return []
  }
}

function resolveInsideDir(dir: string, relativePath: string): string | null {
  const resolved = path.resolve(dir, relativePath)
  const root = path.resolve(dir)
  if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) return null
  return resolved
}

export function rollbackToCommit(
  projectId: string,
  sha: string,
  options?: { root?: string }
): { commit: string; restoredFiles: string[] } {
  if (typeof sha !== 'string' || !COMMIT_SHA_RE.test(sha)) {
    throw new MemoryError('INVALID_COMMIT', 'Invalid commit reference.')
  }
  const dir = getProjectDir(projectId, options?.root)
  if (!fs.existsSync(path.join(dir, '.git'))) {
    throw new MemoryError('INVALID_COMMIT', 'Invalid commit reference.')
  }
  const ready = prepareGit(projectId, options?.root)
  if (!ready) throw new MemoryError('INVALID_COMMIT', 'Git history is unavailable.')
  const target = resolveExistingCommit(ready, sha)
  const targetFiles = listTreeFiles(ready, target.full)
  const headFiles = listHeadFiles(ready)
  const targetSet = new Set(targetFiles)
  const restoredFiles: string[] = []

  try {
    for (const file of targetFiles) {
      if (file === 'watermark.json') continue
      const absolute = resolveInsideDir(ready, file)
      if (!absolute) continue
      const bytes = gitBytes(ready, ['show', `${target.full}:${file}`])
      atomicWrite(absolute, bytes)
      restoredFiles.push(file)
    }
    for (const file of headFiles) {
      if (targetSet.has(file)) continue
      if (file === 'watermark.json') continue
      const absolute = resolveInsideDir(ready, file)
      if (!absolute) continue
      try {
        fs.rmSync(absolute, { force: true })
      } catch {
        // ignore missing/already removed files
      }
    }
    ensureGitignore(ready)
    gitText(ready, ['add', '-A'])
    gitText(ready, [
      ...GIT_IDENTITY_ARGS,
      'commit',
      '--allow-empty',
      '--no-verify',
      '-m',
      `rollback: restore to ${target.short}`
    ])
    const newSha = gitText(ready, ['rev-parse', 'HEAD']).trim()
    if (!newSha) throw new MemoryError('INVALID_COMMIT', 'Rollback commit failed.')
    return { commit: newSha, restoredFiles }
  } catch (error) {
    if (error instanceof MemoryError) throw error
    throw new MemoryError('INVALID_COMMIT', `Unable to rollback to commit: ${sha}`)
  }
}

// ---------------------------------------------------------------------------
// Prompt block
// ---------------------------------------------------------------------------

export interface PromptBlockOptions {
  language?: string | null
  env?: Record<string, string | undefined>
}

function toLanguageSetting(language?: string | null): LanguageSetting {
  const raw = typeof language === 'string' ? language.trim().toLowerCase() : ''
  if (!raw || raw === 'auto') return 'auto'
  if (raw === 'cn' || raw === 'zh' || raw === 'zh-hans' || raw === 'zh-cn' || raw === 'zh_cn') {
    return 'zh-CN'
  }
  if (raw === 'en' || raw.startsWith('en-') || raw.startsWith('en_')) return 'en'
  return 'auto'
}

export function resolvePromptBlockLocale(options?: PromptBlockOptions): ResolvedLocale {
  const env = options?.env ?? process.env
  const hints: LocaleHints = { env }
  if (typeof env.ORCA_LOCALE === 'string' && env.ORCA_LOCALE.trim()) {
    hints.orcaLocale = env.ORCA_LOCALE
  }
  return resolveLocale(toLanguageSetting(options?.language), hints)
}

export function buildPromptBlock(
  projectId: string,
  root?: string,
  options?: PromptBlockOptions
): string {
  const rootDir = resolveRoot(root)
  const meta = getProjectMeta(projectId, rootDir)
  const derivedName = projectId.replace(/-[0-9a-f]{8}$/i, '') || projectId || 'project'
  const name = meta?.name?.trim() || derivedName
  const rawProjectPath = meta?.path?.trim() || ''
  const projectPath = rawProjectPath ? path.resolve(expandHomePath(rawProjectPath)) : derivedName
  const locale = resolvePromptBlockLocale(options)
  return core.renderPromptBlock({
    name,
    projectPath,
    cliPath: path.resolve(rootDir, 'bin', 'pmem.mjs'),
    language: locale,
    notes: listTopicMetas(projectId, rootDir),
    maxNotes: effectiveMaxNotesForProject(projectId, rootDir),
    nowMs: Date.now(),
    maxLines: 200,
    maxChars: 25000
  })
}
