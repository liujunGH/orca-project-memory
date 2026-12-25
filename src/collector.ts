// Read-only incremental collector for Project Memory.
// It reads (and never writes) Orca's orchestration database and Kimi Code session metadata.
// Node built-ins only: node:sqlite is imported dynamically so a Node build without it degrades
// to a skipped source instead of failing the worker.
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type { CollectedItem, CollectResult, SourceWatermarks } from './model'

export interface CollectInput {
  projectPath: string
  worktreePaths?: string[]
  processedIds?: string[]
  /** Last consumed `journal_chat_state.last_sequence` per session (from watermark.json). */
  sessionWatermarks?: Record<string, number>
  /** Lightweight source signatures from the previous fully consumed run. */
  sourceWatermarks?: SourceWatermarks
  /** Explicit overrides (config/env). */
  orcaDbPath?: string
  kimiHome?: string
  sessionDbPath?: string
  botsRoot?: string
  orcaRepoId?: string
  workspaces?: unknown
  projectName?: string
  /** Inject for tests; defaults to os.homedir(). */
  homeDir?: string
  now?: Date
  maxItems?: number // default 30
  maxBytes?: number // default 32 * 1024 (total text UTF-8 bytes)
  env?: Record<string, string | undefined>
}

export interface OrcaDbPathInput {
  orcaDbPath?: string
  homeDir?: string
  env?: Record<string, string | undefined>
}

export interface KimiPaths {
  home: string
  projectsFile: string
  sessionsDir: string
}

type EnvRecord = Record<string, string | undefined>
type DbRow = Record<string, unknown>

const DEFAULT_MAX_ITEMS = 30
const DEFAULT_MAX_BYTES = 32 * 1024
// Hard ceilings: options may lower these limits but never raise them.
const HARD_MAX_ITEMS = DEFAULT_MAX_ITEMS
const HARD_MAX_BYTES = DEFAULT_MAX_BYTES
const ORCA_TASK_LIMIT = 400
const ORCA_MESSAGE_LIMIT = 600

const TITLE_MAX_CHARS = 120
const SPEC_MAX_CHARS = 400
const CONCLUSION_MAX_CHARS = 1200
const KIMI_PROMPT_MAX_CHARS = 200

const BOT_OWNER_MAX_CHARS = 400
const BOT_CONCLUSION_MAX_CHARS = 500
const BOT_TITLE_SNIPPET_CHARS = 48
const CHAT_SESSION_LIMIT = 500
const CHAT_QUERY_LIMIT = 8000
const CHAT_ITEM_LIMIT = 200
const BOT_RESERVED_ITEMS = 10
const BOT_RESERVED_BYTES = 8 * 1024

const WORKER_PROMPT_MARKERS = [
  'you are working inside orca',
  'you are a dispatched worker'
]

const SPEC_BOILERPLATE_LINE_PATTERNS: RegExp[] = [
  /`?multi-agent-mode`?/i,
  /^本任务明确授权/,
  /一层内部子代理/,
  /子代理禁继续派生下级/,
  /禁止擅自加起独立复核/,
  /宽检索优先.*(?:wide-explorer|子代理)/,
  /重型构建.*(?:bounded-worker|子代理)/,
  /边界清晰的跨模块实现.*complex-worker/,
  /You are working inside Orca/i,
  /You are a dispatched worker/i,
  /^===\s*(?:CLI COMMANDS|TASK|SUB-DISPATCH|AFTER YOU SEND worker_done)\s*===$/i
]

const NOISE_TASK_PATTERNS: RegExp[] = [
  /探针/,
  /补发完整排查报告/,
  /补发.*排查报告/,
  /补发.*临时文件/,
  /临时补发/,
  /一次性.*(?:探针|排查|验证|实验)/
]

// ---------------------------------------------------------------------------
// Small helpers

function envValue(env: EnvRecord, name: string): string | undefined {
  const value = env[name]
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed ? trimmed : undefined
}

function resolveHomeDir(homeDir?: string): string {
  if (typeof homeDir === 'string' && homeDir.trim()) return path.resolve(homeDir.trim())
  return os.homedir()
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asString(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'bigint') return String(value)
  return ''
}

function firstNonEmpty(candidates: Array<string | null | undefined>): string {
  for (const candidate of candidates) {
    if (typeof candidate === 'string') {
      const trimmed = candidate.trim()
      if (trimmed) return trimmed
    }
  }
  return ''
}

function firstLine(value: string): string {
  for (const line of value.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (trimmed) return trimmed
  }
  return ''
}

function firstSubstantiveLine(value: string): string {
  for (const line of value.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    if (/^#{1,6}\s/.test(trimmed)) continue
    return trimmed.replace(/^[-*+]\s+/, '')
  }
  return firstLine(value)
}

function clampChars(value: string, maxChars: number): string {
  return value.length <= maxChars ? value : value.slice(0, maxChars)
}

function addSkipped(skipped: string[], reason: string): void {
  if (!skipped.includes(reason)) skipped.push(reason)
}

function isProcessed(processedIds: Set<string>, candidates: string[]): boolean {
  if (processedIds.size === 0) return false
  for (const candidate of candidates) {
    if (candidate && processedIds.has(candidate)) return true
  }
  return false
}

// ---------------------------------------------------------------------------
// Path resolution and matching

function localAppDataDir(home: string, env: EnvRecord): string {
  const localAppData = envValue(env, 'LOCALAPPDATA')
  if (localAppData) return path.resolve(localAppData)
  const userProfile = envValue(env, 'USERPROFILE')
  if (userProfile) return path.join(path.resolve(userProfile), 'AppData', 'Local')
  return path.join(home, 'AppData', 'Local')
}

export function resolveOrcaDbPaths(homeDir: string, env: EnvRecord = process.env): string[] {
  const home = resolveHomeDir(homeDir)
  const candidates = [
    path.join(home, 'Library', 'Application Support', 'orca', 'orchestration.db'),
    path.join(home, '.config', 'orca', 'orchestration.db')
  ]
  const appData = envValue(env, 'APPDATA')
  if (appData) {
    candidates.push(path.join(path.resolve(appData), 'orca', 'orchestration.db'))
  } else {
    const userProfile = envValue(env, 'USERPROFILE')
    if (userProfile) {
      candidates.push(
        path.join(path.resolve(userProfile), 'AppData', 'Roaming', 'orca', 'orchestration.db')
      )
    } else {
      candidates.push(path.join(home, 'AppData', 'Roaming', 'orca', 'orchestration.db'))
    }
  }
  candidates.push(path.join(localAppDataDir(home, env), 'orca', 'orchestration.db'))
  return candidates
}

function platformDefaultOrcaDbPath(homeDir: string, env: EnvRecord): string {
  if (process.platform === 'win32') {
    const appData = envValue(env, 'APPDATA')
    const base = appData
      ? path.resolve(appData)
      : path.join(homeDir, 'AppData', 'Roaming')
    return path.join(base, 'orca', 'orchestration.db')
  }
  if (process.platform === 'darwin') {
    return path.join(homeDir, 'Library', 'Application Support', 'orca', 'orchestration.db')
  }
  return path.join(homeDir, '.config', 'orca', 'orchestration.db')
}

/** Explicit config/env overrides win; otherwise the first existing platform candidate, else the
 *  platform default path. An explicit or env path is authoritative and never falls back. */
export function resolveOrDefaultOrcaDbPath(input: OrcaDbPathInput = {}): string {
  if (typeof input.orcaDbPath === 'string' && input.orcaDbPath.trim()) {
    return path.resolve(input.orcaDbPath.trim())
  }
  const env = input.env ?? process.env
  const envPath = envValue(env, 'ORCA_PROJECT_MEMORY_ORCA_DB')
  if (envPath) return path.resolve(envPath)
  const homeDir = resolveHomeDir(input.homeDir)
  const candidates = resolveOrcaDbPaths(homeDir, env)
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate
  }
  return platformDefaultOrcaDbPath(homeDir, env)
}

export interface SessionDbPathInput {
  sessionDbPath?: string
  homeDir?: string
  env?: Record<string, string | undefined>
}

export function resolveSessionDbPaths(
  homeDir: string,
  env: EnvRecord = process.env
): string[] {
  const home = resolveHomeDir(homeDir)
  const candidates = [
    path.join(home, 'Library', 'Application Support', 'orca', 'agent-session-domain.db'),
    path.join(home, '.config', 'orca', 'agent-session-domain.db')
  ]
  const appData = envValue(env, 'APPDATA')
  if (appData) {
    candidates.push(path.join(path.resolve(appData), 'orca', 'agent-session-domain.db'))
  } else {
    const userProfile = envValue(env, 'USERPROFILE')
    if (userProfile) {
      candidates.push(
        path.join(
          path.resolve(userProfile),
          'AppData',
          'Roaming',
          'orca',
          'agent-session-domain.db'
        )
      )
    } else {
      candidates.push(
        path.join(home, 'AppData', 'Roaming', 'orca', 'agent-session-domain.db')
      )
    }
  }
  candidates.push(
    path.join(localAppDataDir(home, env), 'orca', 'agent-session-domain.db')
  )
  return candidates
}

function platformDefaultSessionDbPath(homeDir: string, env: EnvRecord): string {
  if (process.platform === 'win32') {
    const appData = envValue(env, 'APPDATA')
    const base = appData ? path.resolve(appData) : path.join(homeDir, 'AppData', 'Roaming')
    return path.join(base, 'orca', 'agent-session-domain.db')
  }
  if (process.platform === 'darwin') {
    return path.join(
      homeDir,
      'Library',
      'Application Support',
      'orca',
      'agent-session-domain.db'
    )
  }
  return path.join(homeDir, '.config', 'orca', 'agent-session-domain.db')
}

export function resolveOrDefaultSessionDbPath(input: SessionDbPathInput = {}): string {
  if (typeof input.sessionDbPath === 'string' && input.sessionDbPath.trim()) {
    return path.resolve(expandHomePath(input.sessionDbPath.trim(), input.homeDir))
  }
  const env = input.env ?? process.env
  const envPath = envValue(env, 'ORCA_PROJECT_MEMORY_SESSION_DB')
  if (envPath) return path.resolve(expandHomePath(envPath, input.homeDir))
  const homeDir = resolveHomeDir(input.homeDir)
  for (const candidate of resolveSessionDbPaths(homeDir, env)) {
    if (fs.existsSync(candidate)) return candidate
  }
  return platformDefaultSessionDbPath(homeDir, env)
}

function makeKimiPaths(home: string): KimiPaths {
  return {
    home,
    projectsFile: path.join(home, 'projects.json'),
    sessionsDir: path.join(home, 'sessions')
  }
}

export function resolveKimiPaths(
  homeDir: string = os.homedir(),
  env: EnvRecord = process.env
): KimiPaths {
  const home = resolveHomeDir(homeDir)
  const envHome = envValue(env, 'ORCA_PROJECT_MEMORY_KIMI_HOME')
  return makeKimiPaths(envHome ? path.resolve(envHome) : path.join(home, '.kimi-code'))
}

function resolveKimiPathsForInput(input: CollectInput): KimiPaths {
  if (typeof input.kimiHome === 'string' && input.kimiHome.trim()) {
    return makeKimiPaths(path.resolve(input.kimiHome.trim()))
  }
  const env = input.env ?? process.env
  const envHome = envValue(env, 'ORCA_PROJECT_MEMORY_KIMI_HOME')
  if (envHome) return makeKimiPaths(path.resolve(envHome))
  return makeKimiPaths(path.join(resolveHomeDir(input.homeDir), '.kimi-code'))
}

function stripTrailingSeparators(value: string): string {
  if (!value) return value
  const root = path.parse(value).root
  let out = value
  while (out.length > root.length && (out.endsWith('/') || out.endsWith('\\'))) {
    out = out.slice(0, -1)
  }
  return out
}

function normalizePathLoose(value: string): string {
  const trimmed = value.trim()
  if (!trimmed) return ''
  let resolved = path.resolve(trimmed)
  try {
    const nativeRealpath = fs.realpathSync.native
    resolved = typeof nativeRealpath === 'function' ? nativeRealpath(resolved) : fs.realpathSync(resolved)
  } catch {
    // The path may not exist yet (for example an Orca worktree id); canonicalize its nearest
    // existing ancestor so children under the same symlinked root still compare equal.
    const root = path.parse(resolved).root
    const tails: string[] = []
    let current = resolved
    while (current && current !== root) {
      if (fs.existsSync(current)) {
        try {
          const nativeRealpath = fs.realpathSync.native
          const real = typeof nativeRealpath === 'function'
            ? nativeRealpath(current)
            : fs.realpathSync(current)
          resolved = path.join(real, ...tails.reverse())
        } catch {
          // Fall back to the resolved path.
        }
        break
      }
      tails.push(path.basename(current))
      current = path.dirname(current)
    }
  }
  return stripTrailingSeparators(resolved)
}

interface TargetMatchContext {
  targets: Map<string, string>
  repoIds: Set<string>
  repoNames: Set<string>
}

function addTargetPath(context: TargetMatchContext, raw: unknown): void {
  if (typeof raw !== 'string') return
  const trimmed = raw.trim()
  if (!trimmed) return
  const normalized = normalizePathLoose(trimmed)
  if (!normalized) return
  const register = (key: string, canonical: string): void => {
    if (!key) return
    context.targets.set(key, canonical)
    const base = path.basename(canonical)
    if (base && base !== '.' && base !== path.sep) context.repoNames.add(base)
  }
  register(normalized, normalized)
  const resolved = stripTrailingSeparators(path.resolve(trimmed))
  if (resolved !== normalized) register(resolved, normalized)
  const stripped = stripTrailingSeparators(trimmed)
  if (stripped && !context.targets.has(stripped)) register(stripped, normalized)
}

/** Map every equivalent spelling of the project/worktree paths to one canonical path. */
function buildPathTargets(projectPath: string, worktreePaths: string[]): TargetMatchContext {
  const context: TargetMatchContext = {
    targets: new Map(),
    repoIds: new Set(),
    repoNames: new Set()
  }
  const addRaw = (raw: unknown): void => {
    if (typeof raw !== 'string') return
    const trimmed = raw.trim()
    if (!trimmed) return
    const separatorIndex = trimmed.lastIndexOf('::')
    if (separatorIndex > 0) {
      const prefix = trimmed.slice(0, separatorIndex).trim()
      const suffix = trimmed.slice(separatorIndex + 2).trim()
      if (prefix && !/^(?:path|file)$/i.test(prefix)) context.repoIds.add(prefix)
      if (suffix) addTargetPath(context, /^path:/i.test(suffix) ? suffix.slice(5).trim() : suffix)
      return
    }
    addTargetPath(context, /^path:/i.test(trimmed) ? trimmed.slice(5).trim() : trimmed)
  }
  addRaw(projectPath)
  for (const worktreePath of worktreePaths) addRaw(worktreePath)
  return context
}

function matchTargetPath(candidate: string, targets: Map<string, string>): string | null {
  if (!candidate) return null
  const normalized = normalizePathLoose(candidate)
  if (normalized) {
    const hit = targets.get(normalized)
    if (hit) return hit
  }
  const resolved = stripTrailingSeparators(path.resolve(candidate))
  const hitResolved = targets.get(resolved)
  if (hitResolved) return hitResolved
  return targets.get(stripTrailingSeparators(candidate)) ?? null
}

interface WorktreeTargetMatch {
  canonical: string
  repoId: string
}

function extractWorktreeIdParts(worktreeId: string): { repoId: string; pathPart: string } {
  const raw = worktreeId.trim()
  const separatorIndex = raw.lastIndexOf('::')
  if (separatorIndex > 0) {
    const repoId = raw.slice(0, separatorIndex).trim()
    let suffix = raw.slice(separatorIndex + 2).trim()
    if (/^path:/i.test(suffix)) suffix = suffix.slice(5).trim()
    return { repoId, pathPart: suffix }
  }
  if (/^path:/i.test(raw)) return { repoId: '', pathPart: raw.slice(5).trim() }
  return { repoId: '', pathPart: raw }
}

/** Accepts `uuid::/abs/path`, `path:/abs/path`, `uuid::path:/abs/path` and a plain path. */
function matchWorktreeId(
  worktreeId: unknown,
  context: TargetMatchContext
): WorktreeTargetMatch | null {
  if (typeof worktreeId !== 'string') return null
  const raw = worktreeId.trim()
  if (!raw) return null

  const { repoId, pathPart } = extractWorktreeIdParts(raw)
  const candidates: string[] = []
  if (pathPart) candidates.push(pathPart)
  if (repoId) candidates.push(raw)

  for (const candidate of candidates) {
    if (!candidate) continue
    const hit = matchTargetPath(candidate, context.targets)
    if (hit) return { canonical: hit, repoId }
  }
  return null
}

function isChildWorktreePath(candidatePath: string, context: TargetMatchContext): boolean {
  if (!candidatePath) return false
  const normalized = normalizePathLoose(candidatePath)
  if (!normalized) return false
  const lower = normalized.replace(/\\/g, '/').toLowerCase()
  for (const target of new Set(context.targets.values())) {
    const base = target.replace(/\\/g, '/').toLowerCase().replace(/\/+$/g, '')
    if (base && lower.startsWith(`${base}/`)) return true
  }
  for (const repoName of context.repoNames) {
    const lowerName = repoName.trim().toLowerCase()
    if (!lowerName) continue
    if (lower.includes(`/workspaces/${lowerName}/`)) return true
  }
  return false
}

function matchWorktreeContext(
  worktreeId: string,
  context: TargetMatchContext,
  dynamicRepoIds: Set<string>
): string | null {
  const exact = matchWorktreeId(worktreeId, context)
  if (exact) return exact.canonical
  const { repoId, pathPart } = extractWorktreeIdParts(worktreeId)
  if (repoId && dynamicRepoIds.has(repoId)) {
    return normalizePathLoose(pathPart) || pathPart || null
  }
  if (pathPart && isChildWorktreePath(pathPart, context)) {
    return normalizePathLoose(pathPart) || pathPart
  }
  return null
}

function stripSpecBoilerplate(spec: unknown): string {
  const raw = asString(spec).replace(/\r\n?/g, '\n').trim()
  if (!raw) return ''
  const keptLines: string[] = []
  for (const line of raw.split('\n')) {
    const trimmed = line.trim()
    if (trimmed && SPEC_BOILERPLATE_LINE_PATTERNS.some((pattern) => pattern.test(trimmed))) {
      continue
    }
    keptLines.push(line)
  }
  return keptLines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^(?:\s*\n)+/, '')
    .replace(/\n+\s*$/, '')
    .trim()
}

function isNoiseTask(title: string, specGoal: string): boolean {
  const probe = `${title}\n${specGoal}`
  return NOISE_TASK_PATTERNS.some((pattern) => pattern.test(probe))
}

function hasOrcaWorkerPromptMarker(state: Record<string, unknown>): boolean {
  let visited = 0
  const visit = (value: unknown, depth: number): boolean => {
    if (visited > 400 || depth > 5 || value === null || value === undefined) return false
    visited++
    if (typeof value === 'string') {
      const lower = value.toLowerCase()
      return WORKER_PROMPT_MARKERS.some((marker) => lower.includes(marker))
    }
    if (Array.isArray(value)) return value.some((entry) => visit(entry, depth + 1))
    if (isRecord(value)) return Object.values(value).some((entry) => visit(entry, depth + 1))
    return false
  }
  return visit(state, 0)
}

// ---------------------------------------------------------------------------
// Timestamp conversion

function normalizeTimestamp(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return ''
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? String(value) : date.toISOString()
  }
  if (typeof value === 'bigint') return normalizeTimestamp(Number(value))
  if (typeof value !== 'string') return ''
  const raw = value.trim()
  if (!raw) return ''

  // Epoch milliseconds/seconds stored as text.
  if (/^\d{10,13}$/.test(raw)) {
    const digits = Number(raw)
    const ms = raw.length <= 10 ? digits * 1000 : digits
    const date = new Date(ms)
    if (!Number.isNaN(date.getTime())) return date.toISOString()
  }

  // SQLite `YYYY-MM-DD HH:MM:SS` (UTC) and zone-less ISO timestamps are treated as UTC.
  const zoneLess = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2}(?:\.\d+)?)$/.exec(raw)
  const parseTarget = zoneLess ? `${zoneLess[1]}T${zoneLess[2]}Z` : raw
  const ms = Date.parse(parseTarget)
  if (Number.isNaN(ms)) return raw
  return new Date(ms).toISOString()
}

function timestampMs(value: unknown): number | null {
  const normalized = normalizeTimestamp(value)
  if (!normalized) return null
  const ms = Date.parse(normalized)
  return Number.isNaN(ms) ? null : ms
}

function firstTimestamp(values: unknown[], fallback: string): string {
  for (const value of values) {
    const normalized = normalizeTimestamp(value)
    if (normalized) return normalized
  }
  return fallback
}

function nowIso(input: CollectInput): string {
  if (!input.now) return ''
  const ms = input.now.getTime()
  return Number.isNaN(ms) ? '' : input.now.toISOString()
}

// ---------------------------------------------------------------------------
// Orca orchestration DB (strictly read-only, dynamic node:sqlite)

interface SqliteStatement {
  all(...params: unknown[]): unknown[]
}

interface SqliteDatabase {
  prepare(sql: string): SqliteStatement
  close(): void
}

type SqliteModule = {
  DatabaseSync?: new (location: string, options?: { readOnly?: boolean }) => SqliteDatabase
}

interface DoneMessage {
  body: string
  subject: string
  createdAt: unknown
  dispatchId: string
  taskId: string
}

interface MatchedTask {
  taskId: string
  row: DbRow
  dispatchIds: string[]
  worktreePath: string
}

interface OrcaCollection {
  items: CollectedItem[]
  dbPath: string | null
}

function asRow(value: unknown): DbRow {
  return isRecord(value) ? value : {}
}

function parseJsonRecord(value: unknown): DbRow | null {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return null
    try {
      const parsed = JSON.parse(trimmed)
      return isRecord(parsed) ? parsed : null
    } catch {
      return null
    }
  }
  return isRecord(value) ? value : null
}

function pickNewerMessage(existing: DoneMessage | undefined, candidate: DoneMessage): DoneMessage {
  if (!existing) return candidate
  const existingMs = timestampMs(existing.createdAt)
  const candidateMs = timestampMs(candidate.createdAt)
  if (candidateMs !== null && (existingMs === null || candidateMs > existingMs)) return candidate
  if (candidateMs === existingMs && !existing.body.trim() && candidate.body.trim()) return candidate
  return existing
}

function readDoneMessages(db: SqliteDatabase): {
  byDispatch: Map<string, DoneMessage>
  byTask: Map<string, DoneMessage>
} {
  // Newest insertion first: Orca's messages table has an auto-increment `sequence`/rowid.
  const rows = db
    .prepare(
      `SELECT id, subject, body, payload, created_at
       FROM messages
       WHERE type = 'worker_done'
       ORDER BY rowid DESC
       LIMIT ${ORCA_MESSAGE_LIMIT}`
    )
    .all()

  const byDispatch = new Map<string, DoneMessage>()
  const byTask = new Map<string, DoneMessage>()
  for (const rawRow of rows) {
    const row = asRow(rawRow)
    const payload = parseJsonRecord(row.payload)
    if (!payload) continue
    const dispatchId = firstNonEmpty([
      asString(payload.dispatchId),
      asString(payload.dispatch_id)
    ])
    const taskId = firstNonEmpty([asString(payload.taskId), asString(payload.task_id)])
    if (!dispatchId && !taskId) continue
    const message: DoneMessage = {
      body: asString(row.body),
      subject: asString(row.subject),
      createdAt: row.created_at,
      dispatchId,
      taskId
    }
    if (dispatchId) byDispatch.set(dispatchId, pickNewerMessage(byDispatch.get(dispatchId), message))
    if (taskId) byTask.set(taskId, pickNewerMessage(byTask.get(taskId), message))
  }
  return { byDispatch, byTask }
}

function readMatchedTasks(
  db: SqliteDatabase,
  context: TargetMatchContext,
  processedIds: Set<string>
): Map<string, MatchedTask> {
  const rows = db
    .prepare(
      `SELECT
         t.id AS task_id,
         t.task_title AS task_title,
         t.display_name AS display_name,
         t.spec AS spec,
         t.result AS result,
         t.created_at AS created_at,
         t.completed_at AS completed_at,
         dc.id AS dispatch_id,
         wd.worktree_id AS worktree_id,
         wd.state AS dispatch_state
       FROM tasks t
       JOIN dispatch_contexts dc ON dc.task_id = t.id
       JOIN worker_dispatches wd ON wd.dispatch_id = dc.id
       WHERE t.status = 'completed'
       ORDER BY COALESCE(t.completed_at, t.created_at) DESC, t.id DESC
       LIMIT ${ORCA_TASK_LIMIT}`
    )
    .all()

  interface CandidateRow {
    row: DbRow
    taskId: string
    dispatchId: string
    worktreeId: string
    exact: WorktreeTargetMatch | null
  }

  const candidates: CandidateRow[] = []
  const dynamicRepoIds = new Set<string>(context.repoIds)

  for (const rawRow of rows) {
    const row = asRow(rawRow)
    const taskId = asString(row.task_id).trim()
    const dispatchId = asString(row.dispatch_id).trim()
    const worktreeId = asString(row.worktree_id).trim()
    if (!worktreeId) continue
    const exact = matchWorktreeId(worktreeId, context)
    if (exact?.repoId) dynamicRepoIds.add(exact.repoId)
    if (!taskId) continue
    if (
      isProcessed(processedIds, [
        `orca:task:${taskId}`,
        `orca:${taskId}`,
        `task:${taskId}`,
        taskId
      ])
    ) {
      continue
    }
    const dispatchState = asString(row.dispatch_state).trim().toLowerCase()
    if (dispatchState !== 'succeeded') continue
    candidates.push({ row, taskId, dispatchId, worktreeId, exact })
  }

  const matched = new Map<string, MatchedTask>()
  for (const candidate of candidates) {
    const { row, taskId, dispatchId, worktreeId, exact } = candidate
    const matchedPath = exact
      ? exact.canonical
      : matchWorktreeContext(worktreeId, context, dynamicRepoIds)
    if (!matchedPath) continue
    const existing = matched.get(taskId)
    if (existing) {
      if (dispatchId && !existing.dispatchIds.includes(dispatchId)) {
        existing.dispatchIds.push(dispatchId)
      }
      continue
    }
    matched.set(taskId, {
      taskId,
      row,
      dispatchIds: dispatchId ? [dispatchId] : [],
      worktreePath: matchedPath
    })
  }
  return matched
}

function pickDoneMessage(
  task: MatchedTask,
  messages: { byDispatch: Map<string, DoneMessage>; byTask: Map<string, DoneMessage> }
): DoneMessage | undefined {
  let newest: DoneMessage | undefined
  for (const dispatchId of task.dispatchIds) {
    const message = messages.byDispatch.get(dispatchId)
    if (message) newest = pickNewerMessage(newest, message)
  }
  const byTask = messages.byTask.get(task.taskId)
  if (byTask) newest = pickNewerMessage(newest, byTask)
  return newest
}

function buildOrcaItem(
  task: MatchedTask,
  done: DoneMessage | undefined,
  fallbackOccurredAt: string
): CollectedItem | null {
  const row = task.row
  const resultText = asString(row.result).trim()
  const conclusionText = firstNonEmpty([done ? done.body : '', resultText])
  if (!conclusionText) return null

  const cleanedSpec = stripSpecBoilerplate(row.spec)
  const title = clampChars(
    firstNonEmpty([
      asString(row.task_title),
      asString(row.display_name),
      firstSubstantiveLine(cleanedSpec),
      'Completed task'
    ]),
    TITLE_MAX_CHARS
  )
  if (isNoiseTask(title, cleanedSpec.slice(0, 200))) return null

  const specExcerpt = cleanedSpec ? clampChars(cleanedSpec, SPEC_MAX_CHARS) : undefined
  const conclusion = clampChars(conclusionText, CONCLUSION_MAX_CHARS)

  const summaryParts = [`Task: ${title}`]
  if (specExcerpt) summaryParts.push(`Spec: ${specExcerpt}`)
  if (conclusion) summaryParts.push(`Conclusion: ${conclusion}`)

  const occurredAt = firstTimestamp(
    [row.completed_at, done ? done.createdAt : null, row.created_at],
    fallbackOccurredAt
  )

  const item: CollectedItem = {
    id: `orca:task:${task.taskId}`,
    source: 'orca',
    kind: 'task',
    title,
    summary: summaryParts.join('\n'),
    occurredAt,
    worktreePath: task.worktreePath
  }
  if (specExcerpt) item.specExcerpt = specExcerpt
  if (conclusion) item.conclusion = conclusion
  return item
}

interface OrcaProbe {
  dbPath: string | null
  signature: string | null
  skippedReason: string | null
}

async function probeOrcaDb(input: CollectInput): Promise<OrcaProbe> {
  const dbPath = resolveOrDefaultOrcaDbPath(input)
  if (!dbPath || !fs.existsSync(dbPath)) {
    return { dbPath: dbPath || null, signature: 'orca:missing', skippedReason: 'orca-db-missing' }
  }

  let sqlite: SqliteModule | null = null
  try {
    sqlite = (await import('node:sqlite')) as unknown as SqliteModule
  } catch {
    return { dbPath, signature: 'orca:unavailable', skippedReason: 'orca-db-unavailable' }
  }
  const DatabaseSync = sqlite ? sqlite.DatabaseSync : undefined
  if (typeof DatabaseSync !== 'function') {
    return { dbPath, signature: 'orca:unavailable', skippedReason: 'orca-db-unavailable' }
  }

  let db: SqliteDatabase | null = null
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })
    const raw = db
      .prepare(
        `SELECT
           (SELECT COUNT(*) FROM tasks WHERE status = 'completed') AS task_count,
           (SELECT COALESCE(MAX(completed_at), '') FROM tasks WHERE status = 'completed') AS task_completed,
           (SELECT COALESCE(MAX(created_at), '') FROM tasks WHERE status = 'completed') AS task_created,
           (SELECT COALESCE(MAX(rowid), 0) FROM tasks) AS task_rowid,
           (SELECT COUNT(*) FROM dispatch_contexts) AS dispatch_count,
           (SELECT COALESCE(MAX(rowid), 0) FROM dispatch_contexts) AS dispatch_rowid,
           (SELECT COUNT(*) FROM worker_dispatches) AS state_count,
           (SELECT COALESCE(SUM(CASE WHEN state = 'succeeded' THEN 1 ELSE 0 END), 0) FROM worker_dispatches) AS state_succeeded,
           (SELECT COALESCE(MAX(rowid), 0) FROM worker_dispatches) AS state_rowid,
           (SELECT COALESCE(MAX(rowid), 0) FROM messages WHERE type = 'worker_done') AS message_rowid,
           (SELECT COALESCE(MAX(created_at), '') FROM messages WHERE type = 'worker_done') AS message_created`
      )
      .all()[0]
    const row = asRow(raw)
    const parts = [
      'task_count',
      'task_completed',
      'task_created',
      'task_rowid',
      'dispatch_count',
      'dispatch_rowid',
      'state_count',
      'state_succeeded',
      'state_rowid',
      'message_rowid',
      'message_created'
    ].map((key) => asString(row[key]))
    const signature =
      'orca:' +
      crypto.createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 32)
    return { dbPath, signature, skippedReason: null }
  } catch {
    return { dbPath, signature: null, skippedReason: null }
  } finally {
    if (db) {
      try {
        db.close()
      } catch {
        // Ignore cleanup errors on a read-only handle.
      }
    }
  }
}

async function collectOrca(
  input: CollectInput,
  context: TargetMatchContext,
  processedIds: Set<string>,
  skipped: string[],
  probe: OrcaProbe
): Promise<OrcaCollection> {
  const dbPath = probe.dbPath ?? resolveOrDefaultOrcaDbPath(input)
  if (!dbPath || !fs.existsSync(dbPath)) {
    addSkipped(skipped, 'orca-db-missing')
    return { items: [], dbPath: dbPath || null }
  }

  let sqlite: SqliteModule | null = null
  try {
    sqlite = (await import('node:sqlite')) as unknown as SqliteModule
  } catch {
    addSkipped(skipped, 'orca-db-unavailable')
    return { items: [], dbPath }
  }
  const DatabaseSync = sqlite ? sqlite.DatabaseSync : undefined
  if (typeof DatabaseSync !== 'function') {
    addSkipped(skipped, 'orca-db-unavailable')
    return { items: [], dbPath }
  }

  let db: SqliteDatabase | null = null
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })
    const matchedTasks = readMatchedTasks(db, context, processedIds)
    const messages = readDoneMessages(db)
    const fallbackOccurredAt = nowIso(input)
    const items: CollectedItem[] = []
    for (const task of matchedTasks.values()) {
      const done = pickDoneMessage(task, messages)
      const item = buildOrcaItem(task, done, fallbackOccurredAt)
      if (item) items.push(item)
    }
    items.sort(compareCollectedItems)
    return { items, dbPath }
  } catch {
    addSkipped(skipped, 'orca-db-error')
    return { items: [], dbPath }
  } finally {
    if (db) {
      try {
        db.close()
      } catch {
        // Ignore cleanup errors on a read-only handle.
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Kimi Code sessions (projects.json + each session's state.json only)

interface KimiCollection {
  items: CollectedItem[]
  sessionsDir: string
}

interface KimiProbe {
  paths: KimiPaths
  matchedProjects: Array<{ projectId: string; worktreePath: string }> | null
  signature: string | null
  skippedReason: string | null
}

function fileStamp(filePath: string): string {
  try {
    const stat = fs.statSync(filePath)
    return `${Math.trunc(stat.mtimeMs)}:${stat.size}`
  } catch {
    return 'missing'
  }
}

function probeKimi(input: CollectInput, targets: Map<string, string>): KimiProbe {
  const paths = resolveKimiPathsForInput(input)
  const projectsStamp = fileStamp(paths.projectsFile)

  let projectsRaw: string
  try {
    projectsRaw = fs.readFileSync(paths.projectsFile, 'utf8')
  } catch {
    return {
      paths,
      matchedProjects: null,
      signature: `kimi:missing:${projectsStamp}`,
      skippedReason: 'kimi-missing'
    }
  }

  let projectsDoc: unknown
  try {
    projectsDoc = JSON.parse(projectsRaw)
  } catch {
    return {
      paths,
      matchedProjects: null,
      signature: `kimi:invalid:${projectsStamp}`,
      skippedReason: 'kimi-missing'
    }
  }
  if (!isRecord(projectsDoc) || !isRecord(projectsDoc.projects)) {
    return {
      paths,
      matchedProjects: null,
      signature: `kimi:invalid:${projectsStamp}`,
      skippedReason: 'kimi-missing'
    }
  }

  const matchedProjects: Array<{ projectId: string; worktreePath: string }> = []
  for (const [projectId, value] of Object.entries(projectsDoc.projects)) {
    if (!projectId || projectId === '.' || projectId === '..') continue
    if (!isRecord(value)) continue
    const root = asString(value.root).trim()
    if (!root) continue
    const canonical = matchTargetPath(root, targets)
    if (!canonical) continue
    matchedProjects.push({ projectId, worktreePath: canonical })
  }

  const sessionStamps: string[] = []
  for (const project of matchedProjects) {
    const projectSessionsDir = path.join(paths.sessionsDir, project.projectId)
    let entries: Array<{ name: string; isDirectory(): boolean }>
    try {
      entries = fs.readdirSync(projectSessionsDir, { withFileTypes: true })
    } catch {
      sessionStamps.push(`${project.projectId}:dir-missing`)
      continue
    }
    const names = entries
      .filter(
        (entry) =>
          entry.isDirectory() && entry.name.startsWith('session_') && !entry.name.startsWith('.')
      )
      .map((entry) => entry.name)
      .sort()
    for (const dirName of names) {
      const statePath = path.join(projectSessionsDir, dirName, 'state.json')
      sessionStamps.push(`${project.projectId}/${dirName}:${fileStamp(statePath)}`)
    }
    sessionStamps.push(`${project.projectId}:count:${names.length}`)
  }
  sessionStamps.sort()
  const signature =
    'kimi:' +
    crypto
      .createHash('sha256')
      .update(
        JSON.stringify({
          projectsStamp,
          matched: matchedProjects.map((project) => project.projectId),
          sessionStamps
        })
      )
      .digest('hex')
      .slice(0, 32)
  return { paths, matchedProjects, signature, skippedReason: null }
}

function collectKimi(
  input: CollectInput,
  processedIds: Set<string>,
  skipped: string[],
  probe: KimiProbe
): KimiCollection {
  const paths = probe.paths
  if (probe.matchedProjects === null) {
    addSkipped(skipped, 'kimi-missing')
    return { items: [], sessionsDir: paths.sessionsDir }
  }
  const matchedProjects = probe.matchedProjects
  if (matchedProjects.length === 0) {
    return { items: [], sessionsDir: paths.sessionsDir }
  }

  const items: CollectedItem[] = []
  const fallbackOccurredAt = nowIso(input)

  for (const project of matchedProjects) {
    const projectSessionsDir = path.join(paths.sessionsDir, project.projectId)
    let entries: Array<{ name: string; isDirectory(): boolean }>
    try {
      entries = fs.readdirSync(projectSessionsDir, { withFileTypes: true })
    } catch {
      continue
    }

    const sessionDirs = entries
      .filter(
        (entry) =>
          entry.isDirectory() && entry.name.startsWith('session_') && !entry.name.startsWith('.')
      )
      .map((entry) => entry.name)
      .sort()

    for (const dirName of sessionDirs) {
      const statePath = path.join(projectSessionsDir, dirName, 'state.json')
      let stateRaw: string
      try {
        // Only state.json is read inside a session directory; logs, prompts, media and wire
        // transcripts are intentionally never opened.
        stateRaw = fs.readFileSync(statePath, 'utf8')
      } catch {
        continue
      }

      let state: unknown
      try {
        state = JSON.parse(stateRaw)
      } catch {
        continue
      }
      if (!isRecord(state)) continue
      if (state.archived === true || state.archived === 1 || state.archived === 'true') continue
      // Orca Worker sessions are already recorded authoritatively in Orca's orchestration DB;
      // their English dispatch prompt is system scaffolding, never project knowledge.
      if (hasOrcaWorkerPromptMarker(state)) continue

      const sessionId = asString(state.id).trim()
      if (!sessionId) continue
      if (
        isProcessed(processedIds, [
          `kimi:session:${sessionId}`,
          `kimi:${sessionId}`,
          sessionId
        ])
      ) {
        continue
      }

      const lastPrompt = asString(state.lastPrompt)
      const title = clampChars(
        firstNonEmpty([asString(state.title), firstLine(lastPrompt), 'Kimi session']),
        TITLE_MAX_CHARS
      )
      const cwd = asString(state.cwd).trim()
      const lastPromptExcerpt = clampChars(lastPrompt.trim(), KIMI_PROMPT_MAX_CHARS)
      const lastTurnReason = firstNonEmpty([asString(state.lastTurnReason)]) || 'unknown'
      const occurredAt =
        normalizeTimestamp(state.updatedAt) ||
        normalizeTimestamp(state.createdAt) ||
        fallbackOccurredAt
      const summary = [
        `Session: ${title}`,
        `CWD: ${cwd}`,
        `Last prompt: ${lastPromptExcerpt}`,
        `Last turn: ${lastTurnReason}`,
        `Updated: ${occurredAt}`
      ].join('\n')

      items.push({
        id: `kimi:session:${sessionId}`,
        source: 'kimi',
        kind: 'session',
        title,
        conclusion: summary,
        summary,
        occurredAt,
        worktreePath: project.worktreePath
      })
    }
  }

  items.sort(compareCollectedItems)
  return { items, sessionsDir: paths.sessionsDir }
}

// ---------------------------------------------------------------------------
// Linked Orca Bots and owner-decision turns (bot-chat source)

export interface LinkedBot {
  id: string
  name: string
  folderPath: string
  workspaceId: string
}

export interface DiscoverProjectBotsInput {
  projectPath: string
  orcaRepoId?: string | null
  botsRoot?: string
  homeDir?: string
  env?: Record<string, string | undefined>
  workspaces?: unknown
}

function expandHomePath(value: string, homeDir?: string): string {
  const trimmed = value.trim()
  if (!trimmed) return ''
  if (trimmed === '~') return resolveHomeDir(homeDir)
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return path.join(resolveHomeDir(homeDir), trimmed.slice(2))
  }
  return trimmed
}

function normalizeAnyPath(value: string, homeDir?: string): string {
  const expanded = expandHomePath(value, homeDir)
  if (!expanded) return ''
  try {
    return normalizePathLoose(expanded)
  } catch {
    return stripTrailingSeparators(path.resolve(expanded))
  }
}

function asWorkspaceRows(workspaces: unknown): DbRow[] {
  const list = Array.isArray(workspaces)
    ? workspaces
    : isRecord(workspaces) && Array.isArray(workspaces.workspaces)
      ? workspaces.workspaces
      : []
  return list.filter(isRecord)
}

function resolveBotsRoot(input: DiscoverProjectBotsInput): string {
  const env = input.env ?? process.env
  const explicit =
    typeof input.botsRoot === 'string' ? expandHomePath(input.botsRoot, input.homeDir) : ''
  const envRootRaw = firstNonEmpty([
    envValue(env, 'ORCA_BOTS_HOME'),
    envValue(env, 'ORCA_PROJECT_MEMORY_BOTS_ROOT')
  ])
  const envRoot = envRootRaw ? expandHomePath(envRootRaw, input.homeDir) : ''
  const chosen =
    firstNonEmpty([explicit, envRoot]) ||
    path.join(resolveHomeDir(input.homeDir), '.orca', 'bots')
  return path.resolve(chosen)
}

function workspaceIdForBotFolder(
  folderPath: string,
  homeDir: string | undefined,
  workspaces: unknown
): string {
  const target = normalizeAnyPath(folderPath, homeDir)
  if (!target) return ''
  let matched: DbRow | null = null
  for (const row of asWorkspaceRows(workspaces)) {
    const rawPath = asString(row.path).trim()
    if (!rawPath) continue
    if (normalizeAnyPath(rawPath, homeDir) !== target) continue
    const rowId = asString(row.id).trim()
    if (!matched) {
      matched = row
      continue
    }
    const matchedId = asString(matched.id).trim()
    const rowIsFolder =
      asString(row.kind) === 'folder' || /^folder:/i.test(rowId)
    const matchedIsFolder =
      asString(matched.kind) === 'folder' || /^folder:/i.test(matchedId)
    if (!matchedIsFolder && rowIsFolder) matched = row
  }
  if (!matched) return ''
  const rawId = asString(matched.id).trim()
  if (!rawId) return ''
  return /^folder:/i.test(rawId) ? rawId : `folder:${rawId}`
}

function pathMentionPattern(candidate: string): RegExp | null {
  const trimmed = stripTrailingSeparators(candidate.trim())
  if (!trimmed || trimmed.length < 3) return null
  const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(^|[^A-Za-z0-9_.\\\\/-])${escaped}(?=$|[^A-Za-z0-9_.-])`)
}

function soulMentionsProject(soul: string, projectPath: string, homeDir?: string): boolean {
  const forms = new Set<string>()
  const raw = stripTrailingSeparators(projectPath.trim())
  if (raw) forms.add(raw)
  const expanded = expandHomePath(raw, homeDir)
  if (expanded) forms.add(stripTrailingSeparators(expanded))
  const normalized = normalizeAnyPath(raw, homeDir)
  if (normalized) forms.add(normalized)
  const home = resolveHomeDir(homeDir)
  const normalizedHome = normalizeAnyPath(home, homeDir)
  const formsSnapshot = [...forms]
  for (const form of formsSnapshot) {
    const rel = path.relative(home, form)
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
      forms.add(`~/${rel.split(path.sep).join('/')}`)
    }
    const normalizedRel = path.relative(normalizedHome, normalizeAnyPath(form, homeDir))
    if (
      normalizedRel &&
      !normalizedRel.startsWith('..') &&
      !path.isAbsolute(normalizedRel)
    ) {
      forms.add(`~/${normalizedRel.split(path.sep).join('/')}`)
    }
  }
  for (const form of forms) {
    const pattern = pathMentionPattern(form)
    if (pattern && pattern.test(soul)) return true
  }
  return false
}

const SOUL_PATH_TOKEN_RE =
  /(?:~[\\/]|[A-Za-z]:[\\/]|\/)[A-Za-z0-9_.@%+,-]+(?:[\\/][A-Za-z0-9_.@%+,-]+)*/g
const IGNORED_SOUL_PATH_PREFIXES = [
  '/usr',
  '/bin',
  '/sbin',
  '/etc',
  '/opt',
  '/Library',
  '/Applications',
  '/System',
  '/dev',
  '/proc',
  '/sys',
  '/var/log',
  '/var/db',
  '/var/run',
  '/var/tmp',
  '/var/cache'
]
const IGNORED_SOUL_PATH_SEGMENTS = [
  '/.orca/',
  '/.agents/',
  '/.kimi-code/',
  '/.claude/',
  '/.codex/',
  '/.config/',
  '/node_modules/'
]
const SOUL_FILE_EXTENSION_RE = /\.[A-Za-z][A-Za-z0-9]{0,6}$/

function pathForms(value: string, homeDir?: string): Set<string> {
  const forms = new Set<string>()
  const normalized = normalizeAnyPath(value, homeDir)
  if (normalized) forms.add(normalized)
  const expanded = expandHomePath(value, homeDir)
  if (expanded) {
    try {
      forms.add(stripTrailingSeparators(path.resolve(expanded)))
    } catch {
      // Ignore malformed paths; they cannot match a repository.
    }
  }
  return forms
}

function isWithinAnyPath(candidate: string, forms: Set<string>): boolean {
  for (const form of forms) {
    if (!form) continue
    const prefix = form.endsWith(path.sep) ? form : `${form}${path.sep}`
    const candidatePrefix = candidate.endsWith(path.sep)
      ? candidate
      : `${candidate}${path.sep}`
    if (candidate === form || candidate.startsWith(prefix) || form.startsWith(candidatePrefix)) {
      return true
    }
  }
  return false
}

function soulMentionsOtherRepos(
  soul: string,
  projectPath: string,
  botsRoot: string,
  homeDir?: string
): boolean {
  const projectForms = pathForms(projectPath, homeDir)
  const botsRootForms = pathForms(botsRoot, homeDir)
  for (const match of soul.matchAll(SOUL_PATH_TOKEN_RE)) {
    const index = match.index ?? 0
    if (index > 0) {
      const previous = soul[index - 1]
      if (previous && /[A-Za-z0-9_.\\/-]/.test(previous)) continue
    }
    const token = match[0].replace(/[.,;:)\]}'"!?，。；：、）】》]+$/, '')
    if (!token || token.startsWith('//')) continue
    if (/[<>{}$*]/.test(token)) continue
    const normalized = normalizeAnyPath(token, homeDir)
    if (!normalized) continue
    const lower = normalized.toLowerCase()
    if (
      IGNORED_SOUL_PATH_PREFIXES.some(
        (prefix) => lower === prefix.toLowerCase() || lower.startsWith(`${prefix.toLowerCase()}/`)
      )
    ) {
      continue
    }
    if (IGNORED_SOUL_PATH_SEGMENTS.some((segment) => lower.includes(segment))) continue
    if (isWithinAnyPath(normalized, projectForms)) continue
    if (isWithinAnyPath(normalized, botsRootForms)) continue
    const segments = normalized.split(/[\\/]+/).filter(Boolean)
    if (segments.length < 2) continue
    const last = segments[segments.length - 1] ?? ''
    if (SOUL_FILE_EXTENSION_RE.test(last)) continue
    return true
  }
  return false
}

function readJsonFile(filePath: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as unknown
  } catch {
    return null
  }
}

export function discoverProjectBots(input: DiscoverProjectBotsInput): LinkedBot[] {
  const projectPath = typeof input?.projectPath === 'string' ? input.projectPath.trim() : ''
  if (!projectPath) return []
  const homeDir = input.homeDir
  const botsRoot = resolveBotsRoot(input)
  const orcaRepoId = asString(input.orcaRepoId).trim().toLowerCase()

  let entries: Array<{ name: string; isDirectory(): boolean; isSymbolicLink(): boolean }>
  try {
    entries = fs.readdirSync(botsRoot, { withFileTypes: true })
  } catch {
    return []
  }

  const linked: LinkedBot[] = []
  for (const entry of entries) {
    if (!entry.name || entry.name.startsWith('.')) continue
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue
    const folderPath = path.resolve(botsRoot, entry.name)
    try {
      if (!fs.statSync(folderPath).isDirectory()) continue
    } catch {
      continue
    }
    const botJsonPath = path.join(folderPath, 'bot.json')
    if (!fs.existsSync(botJsonPath)) continue
    const botDocRaw = readJsonFile(botJsonPath)
    const botDoc = isRecord(botDocRaw) ? botDocRaw : {}
    const skillProjectsRaw = Array.isArray(botDoc.skillProjects) ? botDoc.skillProjects : []
    const skillProjects = skillProjectsRaw
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean)

    let matched = Boolean(orcaRepoId && skillProjects.includes(orcaRepoId))
    if (!matched && skillProjects.length === 0) {
      const soulPath = path.join(folderPath, 'SOUL.md')
      let soul = ''
      try {
        soul = fs.readFileSync(soulPath, 'utf8')
      } catch {
        soul = ''
      }
      if (
        soul &&
        soulMentionsProject(soul, projectPath, homeDir) &&
        !soulMentionsOtherRepos(soul, projectPath, botsRoot, homeDir)
      ) {
        matched = true
      }
    }
    if (!matched) continue

    const id = firstNonEmpty([asString(botDoc.id), entry.name])
    const name = firstNonEmpty([asString(botDoc.name), entry.name, id])
    const workspaceId = workspaceIdForBotFolder(folderPath, homeDir, input.workspaces)
    linked.push({ id, name, folderPath, workspaceId })
  }
  linked.sort(
    (a, b) => a.name.localeCompare(b.name) || a.folderPath.localeCompare(b.folderPath)
  )
  return linked
}

const NOISE_OWNER_PHRASES = new Set([
  '好的',
  '好',
  '好滴',
  '可以',
  '可以了',
  '行',
  '嗯',
  '嗯嗯',
  '收到',
  '明白',
  '知道了',
  '继续',
  '谢谢',
  '感谢',
  '你好',
  'hi',
  'hello',
  'ok',
  'okay',
  'yes',
  'no'
])

function payloadText(payloadJson: unknown): string {
  const payload = parseJsonRecord(payloadJson)
  if (!payload) return ''
  const body = isRecord(payload.body) ? payload.body : null
  const blocks = body && Array.isArray(body.blocks) ? body.blocks : []
  const parts: string[] = []
  for (const block of blocks) {
    if (!isRecord(block)) continue
    if (asString(block.type).toLowerCase() !== 'text') continue
    const text = asString(block.text)
    if (text.trim()) parts.push(text)
  }
  if (parts.length === 0 && body) {
    const fallback = asString(body.text)
    if (fallback.trim()) parts.push(fallback)
  }
  return parts.join('\n')
}

const SYSTEM_WRAPPER_PATTERNS: RegExp[] = [
  /<system-reminder>[\s\S]*?<\/system-reminder>/gi,
  /<\/?(?:USER_REQUEST|user_request)>/g
]

function cleanConversationText(raw: string): string {
  let text = raw.replace(/\r\n?/g, '\n')
  for (const pattern of SYSTEM_WRAPPER_PATTERNS) {
    text = text.replace(pattern, '\n')
  }
  text = text.replace(/^[ \t]*\[Orca:[^\]\n]*\][ \t]*/gim, '')
  return text
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function payloadObservedAt(payloadJson: unknown): string {
  const payload = parseJsonRecord(payloadJson)
  if (!payload) return ''
  return normalizeTimestamp(payload.observedAt)
}

function isNoiseOwnerMessage(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return true
  if (trimmed.replace(/\s+/g, '').length < 6) return true
  if (/^\/[A-Za-z][\w-]*(?:\s+[\s\S]*)?$/.test(trimmed) && !trimmed.includes('\n')) return true
  const lower = trimmed.toLowerCase()
  if (WORKER_PROMPT_MARKERS.some((marker) => lower.includes(marker))) return true
  if (
    lower.includes('=== cli commands ===') ||
    lower.includes('=== task ===') ||
    lower.includes('=== sub-dispatch ===')
  ) {
    return true
  }
  const normalized = lower
    .replace(/^[\s"'`“”‘’]+/, '')
    .replace(/[\s"'`“”‘’]+$/, '')
    .replace(/[。.!！?？~～,，、;；:：]+$/g, '')
    .replace(/\s+/g, ' ')
  return (
    NOISE_OWNER_PHRASES.has(normalized) ||
    NOISE_OWNER_PHRASES.has(normalized.replace(/\s+/g, ''))
  )
}

function oneLineSnippet(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

interface ProjectChatContext {
  projectName: string
  defaultPath: string
  repoIds: Set<string>
  paths: Map<string, string>
  workspaceIds: Map<string, string>
}

function uuidFromValue(value: unknown): string {
  const raw = asString(value).trim().toLowerCase()
  if (!raw) return ''
  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
  for (const candidate of [raw, ...raw.split(/::|:/)]) {
    if (uuidRe.test(candidate)) return candidate
  }
  return ''
}

function buildProjectChatContext(input: CollectInput): ProjectChatContext {
  const defaultPath = normalizeAnyPath(input.projectPath)
  const projectName = firstNonEmpty([
    input.projectName,
    defaultPath ? path.basename(defaultPath) : path.basename(input.projectPath || ''),
    'project'
  ])
  const repoIds = new Set<string>()
  const paths = new Map<string, string>()
  const workspaceIds = new Map<string, string>()
  const addPath = (value: unknown): string => {
    const raw = asString(value).trim()
    if (!raw) return ''
    const normalized = normalizeAnyPath(raw)
    if (!normalized) return ''
    if (!paths.has(normalized.toLowerCase())) paths.set(normalized.toLowerCase(), normalized)
    return normalized
  }
  const addRepo = (value: unknown): void => {
    const id = uuidFromValue(value)
    if (id) repoIds.add(id)
  }
  addPath(input.projectPath)
  for (const worktree of Array.isArray(input.worktreePaths) ? input.worktreePaths : []) {
    addPath(worktree)
  }
  addRepo(input.orcaRepoId)

  const rows = asWorkspaceRows(input.workspaces)
  const workspacePathMatches = (rowPath: string): boolean => {
    const normalized = normalizeAnyPath(rowPath)
    return Boolean(normalized && paths.has(normalized.toLowerCase()))
  }
  const rowRepoValue = (row: DbRow): string =>
    firstNonEmpty([
      asString(row.projectId),
      asString(row.repoId),
      asString(row.repo_id),
      asString(row.id)
    ])

  // First pass: workspaces whose path is the project or one of its worktrees.
  for (const row of rows) {
    const rowPath = asString(row.path).trim()
    const rowId = asString(row.id).trim()
    if (!rowPath) continue
    if (workspacePathMatches(rowPath)) {
      const canonical = normalizeAnyPath(rowPath)
      addRepo(rowRepoValue(row))
      if (rowId && canonical) workspaceIds.set(rowId.toLowerCase(), canonical)
    }
  }
  // Second pass: workspaces sharing the project's repo UUID (child worktrees etc.).
  for (const row of rows) {
    const rowPath = asString(row.path).trim()
    const rowId = asString(row.id).trim()
    const repoId = uuidFromValue(rowRepoValue(row))
    if (!repoId || !repoIds.has(repoId)) continue
    const canonical = addPath(rowPath)
    if (rowId && canonical) workspaceIds.set(rowId.toLowerCase(), canonical)
  }

  return { projectName, defaultPath, repoIds, paths, workspaceIds }
}

function matchProjectWorkspacePath(candidate: string, context: ProjectChatContext): string | null {
  const raw = candidate.trim()
  if (!raw) return null
  const normalized = normalizeAnyPath(raw)
  if (!normalized) return null
  const hit = context.paths.get(normalized.toLowerCase())
  if (hit) return hit
  const repoName = path.basename(context.defaultPath).toLowerCase()
  if (repoName && normalized.toLowerCase().includes(`/workspaces/${repoName}/`)) {
    return normalized
  }
  return null
}

function matchProjectChatWorkspace(
  workspaceId: string,
  context: ProjectChatContext
): string | null {
  const raw = workspaceId.trim()
  if (!raw) return null
  const lower = raw.toLowerCase()
  const direct = context.workspaceIds.get(lower)
  if (direct) return direct
  for (const repoId of context.repoIds) {
    if (lower === repoId) return context.defaultPath
    if (lower.startsWith(`${repoId}:`)) {
      let suffix = raw.slice(repoId.length + 1)
      if (suffix.startsWith(':')) suffix = suffix.slice(1)
      if (/^path:/i.test(suffix)) suffix = suffix.slice(5)
      const matched = matchProjectWorkspacePath(suffix, context)
      return matched || context.defaultPath
    }
  }
  // `folder:<uuid>` ids can only match through the workspace map checked above; treating them as
  // filesystem paths would run realpathSync on unrelated folders for every chat session.
  if (/^folder:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw)) {
    return null
  }
  const candidates: string[] = [raw]
  if (/^path:/i.test(raw)) candidates.push(raw.slice(5))
  for (const separator of ['::', ':']) {
    const index = raw.indexOf(separator)
    if (index > 0) {
      let suffix = raw.slice(index + separator.length)
      if (/^path:/i.test(suffix)) suffix = suffix.slice(5)
      if (suffix) candidates.push(suffix)
    }
  }
  for (const candidate of candidates) {
    const matched = matchProjectWorkspacePath(candidate, context)
    if (matched) return matched
  }
  return null
}

interface BotChatCollection {
  items: CollectedItem[]
  bots: LinkedBot[]
  dbPath: string | null
  complete: boolean
  sessionTargets: Map<string, number>
  changedSessionIds: Set<string>
  candidateIdsBySession: Map<string, string[]>
}

interface BotChatRow {
  sequence: number
  prompt: boolean
  assistant: boolean
  owner: boolean
  payloadJson: unknown
}

interface ChatSessionInfo {
  sessionId: string
  workspaceId: string
  lastActivityAt: unknown
  lastSequence: number
  updatedAt: unknown
  kind: 'bot' | 'project'
  bot?: LinkedBot
  matchedPath?: string
}

interface SessionDbProbe {
  dbPath: string | null
  bots: LinkedBot[]
  projectContext: ProjectChatContext
  sessions: Map<string, ChatSessionInfo>
  activitySignature: string | null
  skippedReason: string | null
  available: boolean
}

function tableColumnNames(db: SqliteDatabase, table: string): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all()
  const names = new Set<string>()
  for (const rawRow of rows) {
    const name = asString(asRow(rawRow).name).trim()
    if (name) names.add(name)
  }
  return names
}

function buildMatchedSessions(
  sessionRows: unknown[],
  bots: LinkedBot[],
  projectContext: ProjectChatContext,
  updatedAtBySession: Map<string, unknown>
): Map<string, ChatSessionInfo> {
  const workspaceToBot = new Map<string, LinkedBot>()
  for (const bot of bots) {
    const workspaceId = bot.workspaceId.trim()
    if (!workspaceId) continue
    const lower = workspaceId.toLowerCase()
    if (!workspaceToBot.has(lower)) workspaceToBot.set(lower, bot)
    if (/^folder:/i.test(workspaceId)) {
      const plain = workspaceId.slice(workspaceId.indexOf(':') + 1).toLowerCase()
      if (plain && !workspaceToBot.has(plain)) workspaceToBot.set(plain, bot)
    }
  }

  const sessions = new Map<string, ChatSessionInfo>()
  const matchCache = new Map<string, string | null>()
  for (const rawRow of sessionRows) {
    const row = asRow(rawRow)
    const sessionId = asString(row.session_id).trim()
    const workspaceId = asString(row.workspace_id).trim()
    if (!sessionId || !workspaceId) continue
    const sequenceRaw = row.last_sequence
    const sequence =
      typeof sequenceRaw === 'number' ? sequenceRaw : Number(asString(sequenceRaw))
    const lastSequence = Number.isFinite(sequence) && sequence > 0 ? Math.trunc(sequence) : 0
    const updatedAt = updatedAtBySession.get(sessionId) ?? null
    const workspaceKey = workspaceId.toLowerCase()
    const bot = workspaceToBot.get(workspaceKey)
    if (bot) {
      sessions.set(sessionId, {
        sessionId,
        workspaceId,
        lastActivityAt: row.last_activity_at,
        lastSequence,
        updatedAt,
        kind: 'bot',
        bot
      })
      continue
    }
    let matchedPath = matchCache.get(workspaceKey)
    if (matchedPath === undefined) {
      matchedPath = matchProjectChatWorkspace(workspaceId, projectContext)
      matchCache.set(workspaceKey, matchedPath)
    }
    if (!matchedPath) continue
    sessions.set(sessionId, {
      sessionId,
      workspaceId,
      lastActivityAt: row.last_activity_at,
      lastSequence,
      updatedAt,
      kind: 'project',
      matchedPath
    })
  }
  return sessions
}

async function probeSessionDb(input: CollectInput): Promise<SessionDbProbe> {
  const bots = discoverProjectBots({
    projectPath: input.projectPath,
    orcaRepoId: input.orcaRepoId,
    botsRoot: input.botsRoot,
    homeDir: input.homeDir,
    env: input.env,
    workspaces: input.workspaces
  })
  const projectContext = buildProjectChatContext(input)
  const env = input.env ?? process.env
  const explicitSessionDb =
    (typeof input.sessionDbPath === 'string' && input.sessionDbPath.trim()) ||
    envValue(env, 'ORCA_PROJECT_MEMORY_SESSION_DB')
  const dbPath = resolveOrDefaultSessionDbPath({
    sessionDbPath: input.sessionDbPath,
    homeDir: input.homeDir,
    env
  })
  if (!dbPath || !fs.existsSync(dbPath)) {
    return {
      dbPath: dbPath || null,
      bots,
      projectContext,
      sessions: new Map(),
      activitySignature: 'session-db:missing',
      skippedReason: bots.length > 0 || explicitSessionDb ? 'orca-session-db-missing' : null,
      available: false
    }
  }

  let sqlite: SqliteModule | null = null
  try {
    sqlite = (await import('node:sqlite')) as unknown as SqliteModule
  } catch {
    return {
      dbPath,
      bots,
      projectContext,
      sessions: new Map(),
      activitySignature: 'session-db:unavailable',
      skippedReason: 'orca-session-db-unavailable',
      available: false
    }
  }
  const DatabaseSync = sqlite ? sqlite.DatabaseSync : undefined
  if (typeof DatabaseSync !== 'function') {
    return {
      dbPath,
      bots,
      projectContext,
      sessions: new Map(),
      activitySignature: 'session-db:unavailable',
      skippedReason: 'orca-session-db-unavailable',
      available: false
    }
  }

  let db: SqliteDatabase | null = null
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })
    const chatColumns = tableColumnNames(db, 'journal_chat_state')
    const lastSequenceColumn = chatColumns.has('last_sequence')
      ? 'last_sequence'
      : '0 AS last_sequence'
    const activityColumn = chatColumns.has('last_activity_at')
      ? 'last_activity_at'
      : 'NULL AS last_activity_at'
    const orderClause = chatColumns.has('last_activity_at')
      ? ' ORDER BY COALESCE(last_activity_at, 0) DESC'
      : ''
    const sessionRows = db
      .prepare(
        `SELECT session_id, workspace_id, ${lastSequenceColumn}, ${activityColumn}
         FROM journal_chat_state${orderClause}
         LIMIT ${CHAT_SESSION_LIMIT}`
      )
      .all()

    const sessions = buildMatchedSessions(
      sessionRows,
      bots,
      projectContext,
      new Map<string, unknown>()
    )

    if (sessions.size > 0) {
      const sessionIds = [...sessions.keys()]
      const placeholders = sessionIds.map(() => '?').join(', ')
      try {
        const hasRecords =
          db
            .prepare(
              `SELECT 1 AS present FROM sqlite_master
               WHERE type = 'table' AND name = 'agent_session_records' LIMIT 1`
            )
            .all().length > 0
        if (hasRecords) {
          const recordRows = db
            .prepare(
              `SELECT session_id,
                      CASE WHEN json_valid(record_json)
                        THEN json_extract(record_json, '$.updatedAt')
                      END AS updated_at
               FROM agent_session_records
               WHERE session_id IN (${placeholders})`
            )
            .all(...sessionIds)
          for (const rawRow of recordRows) {
            const row = asRow(rawRow)
            const sessionId = asString(row.session_id).trim()
            const session = sessionId ? sessions.get(sessionId) : undefined
            if (session) session.updatedAt = row.updated_at
          }
        }
      } catch {
        // agent_session_records is an optional lightweight activity signal.
      }
    }

    const entries = [...sessions.values()]
      .sort((a, b) => (a.sessionId < b.sessionId ? -1 : a.sessionId > b.sessionId ? 1 : 0))
      .map(
        (session) =>
          `${session.sessionId}:${session.lastSequence}:${asString(session.lastActivityAt)}:${asString(session.updatedAt)}`
      )
    const activitySignature =
      'session-activity:' +
      crypto.createHash('sha256').update(entries.join('|')).digest('hex').slice(0, 32)
    return {
      dbPath,
      bots,
      projectContext,
      sessions,
      activitySignature,
      skippedReason: null,
      available: true
    }
  } catch {
    return {
      dbPath,
      bots,
      projectContext,
      sessions: new Map(),
      activitySignature: null,
      skippedReason: 'orca-session-db-error',
      available: false
    }
  } finally {
    if (db) {
      try {
        db.close()
      } catch {
        // Ignore cleanup errors on a read-only handle.
      }
    }
  }
}

function parseSessionWatermarkMap(input: unknown): Map<string, number> {
  const map = new Map<string, number>()
  if (!isRecord(input)) return map
  for (const [key, value] of Object.entries(input)) {
    const sessionId = key.trim()
    if (!sessionId) continue
    const numeric =
      typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN
    if (!Number.isFinite(numeric) || numeric < 0) continue
    map.set(sessionId, Math.trunc(numeric))
  }
  return map
}

function parseJournalRow(
  rawRow: unknown,
  expectedSessionId: string
): { sessionId: string; row: BotChatRow } | null {
  const row = asRow(rawRow)
  const sessionId = asString(row.session_id).trim() || expectedSessionId
  if (!sessionId) return null
  const sequenceRaw = row.sequence
  const sequence = typeof sequenceRaw === 'number' ? sequenceRaw : Number(asString(sequenceRaw))
  if (!Number.isFinite(sequence)) return null
  const prompt = Number(row.prompt) === 1
  const assistant = Number(row.assistant_prose) === 1
  if (!prompt && !assistant) return null
  const owner = prompt && (row.body_from === null || row.body_from === undefined)
  return {
    sessionId,
    row: { sequence, prompt, assistant, owner, payloadJson: row.payload_json }
  }
}

function botChatItemId(sessionId: string, sequence: number): string {
  return `orca:bot-turn:${sessionId}:${sequence}`
}

async function collectBotChat(
  input: CollectInput,
  processedIds: Set<string>,
  skipped: string[],
  probe: SessionDbProbe
): Promise<BotChatCollection> {
  const bots = probe.bots
  const projectContext = probe.projectContext
  const dbPath = probe.dbPath
  const emptyCollection = (complete: boolean): BotChatCollection => ({
    items: [],
    bots,
    dbPath,
    complete,
    sessionTargets: new Map(),
    changedSessionIds: new Set(),
    candidateIdsBySession: new Map()
  })

  if (!probe.available) {
    if (probe.skippedReason) addSkipped(skipped, probe.skippedReason)
    return emptyCollection(probe.activitySignature !== null)
  }
  if (probe.sessions.size === 0) return emptyCollection(true)

  const baselines = parseSessionWatermarkMap(input.sessionWatermarks)
  const changed: Array<{ session: ChatSessionInfo; baseline: number | null }> = []
  for (const session of probe.sessions.values()) {
    const baseline = baselines.get(session.sessionId)
    const knownBaseline = baseline !== undefined ? baseline : null
    if (knownBaseline !== null && session.lastSequence > 0 && session.lastSequence <= knownBaseline) {
      continue
    }
    changed.push({ session, baseline: knownBaseline })
  }
  if (changed.length === 0) return emptyCollection(true)

  let sqlite: SqliteModule | null = null
  try {
    sqlite = (await import('node:sqlite')) as unknown as SqliteModule
  } catch {
    addSkipped(skipped, 'orca-session-db-unavailable')
    return emptyCollection(false)
  }
  const DatabaseSync = sqlite ? sqlite.DatabaseSync : undefined
  if (typeof DatabaseSync !== 'function') {
    addSkipped(skipped, 'orca-session-db-unavailable')
    return emptyCollection(false)
  }
  if (!dbPath) return emptyCollection(false)

  let db: SqliteDatabase | null = null
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })
    const columns = tableColumnNames(db, 'journal_items')
    const indexRows = db
      .prepare(
        `SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'journal_items'`
      )
      .all()
    const indexes = new Set<string>()
    for (const rawRow of indexRows) {
      const name = asString(asRow(rawRow).name).trim()
      if (name) indexes.add(name)
    }
    const hasProsePredicateColumns =
      columns.has('root') && columns.has('message_role') && columns.has('command_entry')
    const promptIndex = indexes.has('journal_items_status_prompt')
      ? ' INDEXED BY journal_items_status_prompt'
      : ''
    const proseIndex = indexes.has('journal_items_status_prose')
      ? ' INDEXED BY journal_items_status_prose'
      : ''
    const assistantIndex = indexes.has('journal_items_status_assistant')
      ? ' INDEXED BY journal_items_status_assistant'
      : ''
    const selectColumns = `session_id, sequence, prompt, assistant_prose,
                CASE WHEN json_valid(payload_json)
                  THEN json_extract(payload_json, '$.body.from')
                END AS body_from,
                payload_json`
    const promptBase = `SELECT ${selectColumns}
         FROM journal_items${promptIndex}
         WHERE session_id = ? AND hidden = 0 AND prompt = 1`
    const proseBase = hasProsePredicateColumns
      ? `SELECT ${selectColumns}
         FROM journal_items${proseIndex}
         WHERE session_id = ? AND hidden = 0 AND root = 1
           AND message_role = 'assistant' AND command_entry = 0 AND assistant_prose = 1`
      : `SELECT ${selectColumns}
         FROM journal_items
         WHERE session_id = ? AND hidden = 0 AND assistant_prose = 1`
    const boundaryBase = hasProsePredicateColumns
      ? `SELECT ${selectColumns}
         FROM journal_items${assistantIndex}
         WHERE session_id = ? AND hidden = 0 AND message_role = 'assistant'
           AND assistant_prose = 1 AND (root <> 1 OR command_entry <> 0)`
      : null

    const runQuery = (
      baseSql: string,
      params: unknown[],
      withSequence: boolean
    ): { rows: unknown[]; overflow: boolean } => {
      const sql = withSequence ? `${baseSql} AND sequence > ?` : baseSql
      const raw = db!.prepare(`${sql} LIMIT ${CHAT_QUERY_LIMIT + 1}`).all(...params)
      if (raw.length <= CHAT_QUERY_LIMIT) return { rows: raw, overflow: false }
      // Overflow is a rare fallback: re-read in sequence order so the watermark can advance
      // without skipping rows.
      const ordered = db!
        .prepare(`${sql} ORDER BY sequence ASC LIMIT ${CHAT_QUERY_LIMIT}`)
        .all(...params)
      return { rows: ordered, overflow: true }
    }

    const rowsBySession = new Map<string, Map<number, BotChatRow>>()
    const overflowMaxBySession = new Map<string, number>()
    const changedSessionIds = new Set<string>()
    const queries = boundaryBase ? [promptBase, proseBase, boundaryBase] : [promptBase, proseBase]
    for (const { session, baseline } of changed) {
      changedSessionIds.add(session.sessionId)
      const withSequence = baseline !== null
      const params: unknown[] = withSequence ? [session.sessionId, baseline] : [session.sessionId]
      const rowMap = new Map<number, BotChatRow>()
      rowsBySession.set(session.sessionId, rowMap)
      let overflowMax: number | null = null
      for (const baseSql of queries) {
        const { rows, overflow } = runQuery(baseSql, params, withSequence)
        let queryMax: number | null = null
        for (const rawRow of rows) {
          const parsed = parseJournalRow(rawRow, session.sessionId)
          if (!parsed || parsed.sessionId !== session.sessionId) continue
          if (queryMax === null || parsed.row.sequence > queryMax) queryMax = parsed.row.sequence
          const existing = rowMap.get(parsed.row.sequence)
          if (!existing) {
            rowMap.set(parsed.row.sequence, parsed.row)
            continue
          }
          existing.prompt = existing.prompt || parsed.row.prompt
          existing.assistant = existing.assistant || parsed.row.assistant
          existing.owner = existing.owner || parsed.row.owner
          if (
            (existing.payloadJson === null || existing.payloadJson === undefined) &&
            parsed.row.payloadJson !== null &&
            parsed.row.payloadJson !== undefined
          ) {
            existing.payloadJson = parsed.row.payloadJson
          }
        }
        if (overflow) {
          const maxForQuery = queryMax ?? (withSequence ? baseline! : 0)
          overflowMax = overflowMax === null ? maxForQuery : Math.min(overflowMax, maxForQuery)
        }
      }
      if (overflowMax !== null) overflowMaxBySession.set(session.sessionId, overflowMax)
    }

    const allEntries: Array<{ sessionId: string; row: BotChatRow }> = []
    for (const [sessionId, rowMap] of rowsBySession) {
      for (const row of rowMap.values()) allEntries.push({ sessionId, row })
    }
    const droppedBySession = new Map<string, number>()
    let keptEntries = allEntries
    if (allEntries.length > CHAT_QUERY_LIMIT) {
      allEntries.sort((a, b) => {
        if (a.sessionId !== b.sessionId) return a.sessionId < b.sessionId ? -1 : 1
        return a.row.sequence - b.row.sequence
      })
      keptEntries = allEntries.slice(0, CHAT_QUERY_LIMIT)
      for (const entry of allEntries.slice(CHAT_QUERY_LIMIT)) {
        droppedBySession.set(entry.sessionId, (droppedBySession.get(entry.sessionId) ?? 0) + 1)
      }
    }
    const keptRowsBySession = new Map<string, BotChatRow[]>()
    for (const entry of keptEntries) {
      const list = keptRowsBySession.get(entry.sessionId)
      if (list) list.push(entry.row)
      else keptRowsBySession.set(entry.sessionId, [entry.row])
    }

    const sessionTargets = new Map<string, number>()
    let sessionComplete = probe.activitySignature !== null
    for (const { session, baseline } of changed) {
      const rows = keptRowsBySession.get(session.sessionId) ?? []
      let maxKept = 0
      for (const row of rows) if (row.sequence > maxKept) maxKept = row.sequence
      const dropped = (droppedBySession.get(session.sessionId) ?? 0) > 0
      const overflowMax = overflowMaxBySession.get(session.sessionId)
      let target: number
      let complete: boolean
      if (dropped || overflowMax !== undefined) {
        const upper = session.lastSequence > 0 ? session.lastSequence : Number.MAX_SAFE_INTEGER
        target = Math.max(0, Math.min(maxKept, overflowMax ?? Number.MAX_SAFE_INTEGER, upper))
        complete = session.lastSequence > 0 && target >= session.lastSequence
      } else {
        target = Math.max(session.lastSequence, maxKept, baseline ?? 0)
        complete = session.lastSequence > 0 ? target >= session.lastSequence : true
      }
      if (target > 0) sessionTargets.set(session.sessionId, target)
      if (!complete) sessionComplete = false
    }

    const fallbackOccurredAt = nowIso(input)
    const items: CollectedItem[] = []
    const candidateIdsBySession = new Map<string, string[]>()
    for (const { session } of changed) {
      const rows = keptRowsBySession.get(session.sessionId)
      if (!rows || rows.length === 0) continue
      rows.sort((a, b) => a.sequence - b.sequence)
      const promptSequences = rows
        .filter((row) => row.prompt)
        .map((row) => row.sequence)
        .sort((a, b) => a - b)
      const assistantRows = rows.filter((row) => row.assistant && !row.prompt)
      if (session.kind === 'bot' && !session.bot) continue

      for (const row of rows) {
        if (!row.owner) continue
        const ownerText = cleanConversationText(payloadText(row.payloadJson))
        if (!ownerText || isNoiseOwnerMessage(ownerText)) continue
        const isBot = session.kind === 'bot'
        const id = isBot
          ? botChatItemId(session.sessionId, row.sequence)
          : `orca:project-chat:${session.sessionId}:${row.sequence}`
        const processedCandidates = isBot
          ? [id, `bot-chat:${id}`]
          : [id, `project-chat:${id}`]
        if (isProcessed(processedIds, processedCandidates)) continue

        const nextPromptSequence = promptSequences.find((sequence) => sequence > row.sequence)
        let paired = ''
        for (const assistant of assistantRows) {
          if (assistant.sequence <= row.sequence) continue
          if (nextPromptSequence !== undefined && assistant.sequence >= nextPromptSequence) {
            continue
          }
          const text = cleanConversationText(payloadText(assistant.payloadJson))
          if (text) paired = text
        }

        const ownerExcerpt = clampChars(ownerText, BOT_OWNER_MAX_CHARS)
        const conclusion = paired ? clampChars(paired, BOT_CONCLUSION_MAX_CHARS) : ''
        const snippet = clampChars(oneLineSnippet(ownerText), BOT_TITLE_SNIPPET_CHARS)
        const title = isBot
          ? `[所有者拍板 · ${session.bot ? session.bot.name : ''}] ${snippet}`
          : `[项目对话 · ${projectContext.projectName}] ${snippet}`
        const text = `Owner: ${ownerExcerpt}\nBot结论: ${conclusion || '（无配对回复）'}`
        const occurredAt =
          payloadObservedAt(row.payloadJson) ||
          normalizeTimestamp(session.lastActivityAt) ||
          fallbackOccurredAt
        items.push({
          id,
          source: isBot ? 'bot-chat' : 'project-chat',
          kind: 'turn',
          title,
          summary: text,
          text,
          occurredAt,
          worktreePath: isBot
            ? session.bot
              ? session.bot.folderPath
              : projectContext.defaultPath
            : session.matchedPath || projectContext.defaultPath
        })
        const candidates = candidateIdsBySession.get(session.sessionId)
        if (candidates) candidates.push(id)
        else candidateIdsBySession.set(session.sessionId, [id])
      }
    }
    items.sort(compareCollectedItems)
    return {
      items: items.slice(0, CHAT_ITEM_LIMIT),
      bots,
      dbPath,
      complete: sessionComplete,
      sessionTargets,
      changedSessionIds,
      candidateIdsBySession
    }
  } catch {
    addSkipped(skipped, 'orca-session-db-error')
    return emptyCollection(false)
  } finally {
    if (db) {
      try {
        db.close()
      } catch {
        // Ignore cleanup errors on a read-only handle.
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Ordering and caps

function compareCollectedItems(a: CollectedItem, b: CollectedItem): number {
  const aMs = timestampMs(a.occurredAt)
  const bMs = timestampMs(b.occurredAt)
  if (aMs !== null && bMs !== null && aMs !== bMs) return bMs - aMs
  if (aMs === null && bMs !== null) return 1
  if (aMs !== null && bMs === null) return -1
  // Deterministic tie-break: Orca, chat turns, then Kimi; then id ascending.
  const sourceRank = (source: CollectedItem['source']): number =>
    source === 'orca' ? 0 : source === 'bot-chat' || source === 'project-chat' ? 1 : 2
  const aSource = sourceRank(a.source)
  const bSource = sourceRank(b.source)
  if (aSource !== bSource) return aSource - bSource
  if (a.id === b.id) return 0
  return a.id < b.id ? -1 : 1
}

function itemTextBytes(item: CollectedItem): number {
  return (
    Buffer.byteLength(item.title, 'utf8') +
    Buffer.byteLength(item.specExcerpt ?? '', 'utf8') +
    Buffer.byteLength(item.conclusion ?? '', 'utf8') +
    Buffer.byteLength(item.summary, 'utf8')
  )
}

function truncateUtf8(value: string, maxBytes: number): string {
  if (maxBytes <= 0) return ''
  if (Buffer.byteLength(value, 'utf8') <= maxBytes) return value
  let bytes = 0
  let out = ''
  for (const char of value) {
    const size = Buffer.byteLength(char, 'utf8')
    if (bytes + size > maxBytes) break
    out += char
    bytes += size
  }
  return out
}

function fitItemToBudget(item: CollectedItem, remainingBytes: number): CollectedItem | null {
  const fixedBytes =
    Buffer.byteLength(item.title, 'utf8') + Buffer.byteLength(item.specExcerpt ?? '', 'utf8')
  const room = remainingBytes - fixedBytes
  if (room < 0) return null

  const summary = item.summary ?? ''
  const conclusion = item.conclusion ?? ''
  const currentBytes =
    Buffer.byteLength(summary, 'utf8') + Buffer.byteLength(conclusion, 'utf8')
  if (currentBytes <= room) return item

  // Keep the compact summary first (it is the extraction input) and give the leftover to the
  // conclusion. If neither can keep a single character, the item does not fit.
  const nextSummary = truncateUtf8(summary, room)
  const summaryBytes = Buffer.byteLength(nextSummary, 'utf8')
  const nextConclusion = conclusion ? truncateUtf8(conclusion, room - summaryBytes) : ''
  if (!nextSummary && !nextConclusion) return null

  const fitted: CollectedItem = { ...item, summary: nextSummary }
  if (typeof fitted.text === 'string') fitted.text = nextSummary
  if (nextConclusion) fitted.conclusion = nextConclusion
  else delete fitted.conclusion
  return fitted
}

function effectiveMaxItems(value: unknown): number {
  const requested =
    typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : DEFAULT_MAX_ITEMS
  return Math.max(0, Math.min(requested, HARD_MAX_ITEMS))
}

function effectiveMaxBytes(value: unknown): number {
  const requested =
    typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : DEFAULT_MAX_BYTES
  return Math.max(0, Math.min(requested, HARD_MAX_BYTES))
}

// ---------------------------------------------------------------------------
// Public entry point

function parseSourceWatermarks(input: unknown): SourceWatermarks {
  if (!isRecord(input)) return {}
  const out: SourceWatermarks = {}
  for (const key of ['orcaTasks', 'kimi', 'sessionActivity'] as const) {
    const value = input[key]
    if (typeof value === 'string' && value.trim()) out[key] = value
  }
  return out
}

export async function collectIncremental(input: CollectInput): Promise<CollectResult> {
  const skipped: string[] = []
  const projectPath = typeof input.projectPath === 'string' ? input.projectPath : ''
  const worktreePaths = Array.isArray(input.worktreePaths) ? input.worktreePaths : []
  const processedIds = new Set(
    (Array.isArray(input.processedIds) ? input.processedIds : []).map((id) => String(id))
  )
  const targets = buildPathTargets(projectPath, worktreePaths)
  const sessionWatermarksInput = parseSessionWatermarkMap(input.sessionWatermarks)
  const sourceWatermarksInput = parseSourceWatermarks(input.sourceWatermarks)

  const sessionProbe = await probeSessionDb(input)
  const orcaProbe = await probeOrcaDb(input)
  const kimiProbe = probeKimi(input, targets.targets)

  // Layer 1: when every matched session and non-chat source is unchanged, return before
  // touching journal_items at all.
  const sessionsUnchanged = sessionProbe.available
    ? [...sessionProbe.sessions.values()].every((session) => {
        const baseline = sessionWatermarksInput.get(session.sessionId)
        return (
          baseline !== undefined && session.lastSequence > 0 && session.lastSequence <= baseline
        )
      })
    : sessionProbe.activitySignature !== null && sessionProbe.sessions.size === 0
  const orcaUnchanged = Boolean(
    orcaProbe.signature && sourceWatermarksInput.orcaTasks === orcaProbe.signature
  )
  const kimiUnchanged = Boolean(
    kimiProbe.signature && sourceWatermarksInput.kimi === kimiProbe.signature
  )
  const activityUnchanged = Boolean(
    sessionProbe.activitySignature &&
      sourceWatermarksInput.sessionActivity === sessionProbe.activitySignature
  )
  if (sessionsUnchanged && orcaUnchanged && kimiUnchanged && activityUnchanged) {
    const shortCircuitSkipped: string[] = []
    if (orcaProbe.skippedReason) addSkipped(shortCircuitSkipped, orcaProbe.skippedReason)
    if (kimiProbe.skippedReason) addSkipped(shortCircuitSkipped, kimiProbe.skippedReason)
    if (sessionProbe.skippedReason) addSkipped(shortCircuitSkipped, sessionProbe.skippedReason)
    return {
      items: [],
      skipped: shortCircuitSkipped,
      totalBytes: 0,
      orcaDbPath: orcaProbe.dbPath,
      kimiSessionsDir: kimiProbe.paths.sessionsDir
    }
  }

  const orca = await collectOrca(input, targets, processedIds, skipped, orcaProbe)
  const kimi = collectKimi(input, processedIds, skipped, kimiProbe)
  const botChat = await collectBotChat(input, processedIds, skipped, sessionProbe)

  const maxItems = effectiveMaxItems(input.maxItems)
  const maxBytes = effectiveMaxBytes(input.maxBytes)
  const botItems = [...botChat.items].sort(compareCollectedItems)
  const otherItems = [...orca.items, ...kimi.items].sort(compareCollectedItems)
  const reservedItems = Math.min(BOT_RESERVED_ITEMS, maxItems)
  const reservedBytes = Math.min(BOT_RESERVED_BYTES, maxBytes)

  const selected: Array<{ fitted: CollectedItem; original: CollectedItem }> = []
  const chosen = new Set<CollectedItem>()
  let totalBytes = 0

  const trySelect = (
    item: CollectedItem,
    itemLimit: number | null,
    byteLimit: number | null
  ): boolean => {
    if (selected.length >= maxItems) return false
    if (itemLimit !== null && selected.length >= itemLimit) return false
    const globalRoom = maxBytes - totalBytes
    const room =
      byteLimit === null
        ? globalRoom
        : Math.min(globalRoom, byteLimit - totalBytes)
    if (room <= 0) return false
    const fitted = fitItemToBudget(item, room)
    if (!fitted) return false
    const bytes = itemTextBytes(fitted)
    if (bytes > room || totalBytes + bytes > maxBytes) return false
    selected.push({ fitted, original: item })
    chosen.add(item)
    totalBytes += bytes
    return true
  }

  // Reserve a quota for owner-decision turns so a busy Orca/Kimi stream cannot starve them.
  for (const item of botItems) {
    if (selected.length >= reservedItems) break
    if (totalBytes >= reservedBytes) break
    trySelect(item, reservedItems, reservedBytes)
  }

  const remaining = [
    ...botItems.filter((item) => !chosen.has(item)),
    ...otherItems
  ].sort(compareCollectedItems)
  for (const item of remaining) {
    if (selected.length >= maxItems) break
    trySelect(item, null, null)
  }

  selected.sort((a, b) => compareCollectedItems(a.original, b.original))
  const items = selected.map((entry) => entry.fitted)

  const chosenIds = new Set<string>()
  for (const item of chosen) chosenIds.add(item.id)
  const safeSessionWatermarks: Record<string, number> = {}
  let sessionSourceComplete = botChat.complete
  for (const sessionId of botChat.changedSessionIds) {
    const candidateIds = botChat.candidateIdsBySession.get(sessionId) ?? []
    if (!candidateIds.every((id) => chosenIds.has(id))) {
      sessionSourceComplete = false
      continue
    }
    const target = botChat.sessionTargets.get(sessionId)
    if (target !== undefined && target > 0) safeSessionWatermarks[sessionId] = target
  }

  const orcaSourceOk =
    orcaProbe.signature !== null &&
    !skipped.includes('orca-db-error') &&
    !skipped.includes('orca-db-unavailable')
  const orcaComplete = orcaSourceOk && orca.items.every((item) => chosen.has(item))
  const kimiComplete =
    kimiProbe.signature !== null && kimi.items.every((item) => chosen.has(item))
  const sourceWatermarks: SourceWatermarks = {}
  if (orcaComplete && orcaProbe.signature) sourceWatermarks.orcaTasks = orcaProbe.signature
  if (kimiComplete && kimiProbe.signature) sourceWatermarks.kimi = kimiProbe.signature
  if (sessionSourceComplete && sessionProbe.activitySignature) {
    sourceWatermarks.sessionActivity = sessionProbe.activitySignature
  }

  return {
    items,
    skipped,
    totalBytes,
    orcaDbPath: orca.dbPath,
    kimiSessionsDir: kimi.sessionsDir,
    ...(Object.keys(safeSessionWatermarks).length > 0
      ? { sessionWatermarks: safeSessionWatermarks }
      : {}),
    ...(Object.keys(sourceWatermarks).length > 0 ? { sourceWatermarks } : {})
  }
}
