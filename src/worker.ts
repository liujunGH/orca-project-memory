// Trusted worker for Project Memory: file-backed per-project memory, consolidation,
// Git history and the lightweight scheduler. No MCP servers, no third-party runtime deps.
import type { OrcaWorkerApi } from 'orca/worker'
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  SOFT_NOTE_REMINDER_THRESHOLD,
  evaluateNoteLimit,
  isValidMaxNotes,
  normalizeMaxNotes,
  normalizeTimeoutMs,
  resolveEffectiveMaxNotes
} from './model'
import type {
  AgentCliInfo,
  ApplyPlanContext,
  CollectResult,
  ConsolidateJobView,
  ConsolidateResult,
  ConsolidationActionPlan,
  DeleteNotesBatchInput,
  DeleteNotesBatchResponse,
  GetNoteInput,
  GetNoteResult,
  GlobalConfig,
  GlobalRunTrigger,
  GlobalSettingsInput,
  OverviewResponse,
  ProjectDetailResponse,
  ProjectEffectiveSummary,
  ProjectMeta,
  ProjectModelOverride,
  ProjectScheduleOverride,
  ProjectSettingsInput,
  ProjectSummary,
  PurgeTrashBatchInput,
  PurgeTrashBatchResponse,
  RestoreTrashBatchInput,
  RestoreTrashBatchResponse,
  RulesResponse,
  RunsOverviewInput,
  RunsOverviewResponse,
  SearchNotesInput,
  SearchNotesResponse
} from './model'
import { DEFAULT_EXTRACTION_RULES } from './rules'
import {
  MemoryError,
  addRejected,
  buildPromptBlock,
  clearApiKey,
  clearConsolidateJob,
  deleteNote,
  deleteNotesBatch,
  ensureProject,
  isSafeSlug,
  isSafeTrashId,
  getApiKey,
  getCommitDiff,
  getHistory,
  getProjectMeta,
  getRejected,
  httpBaseUrlOrigin,
  listNoteViews,
  listStoredProjects,
  listTrash,
  loadConfig,
  loadConsolidateJob,
  loadGlobalRuns,
  loadWatermark,
  maskApiKey,
  normalizeHttpBaseUrl,
  normalizeRepoPath,
  projectExists,
  projectIdFor,
  purgeExpiredTrash,
  purgeTrashBatch,
  purgeTrashItem,
  readNoteBySlug,
  removeRejected,
  renderProjectIndex,
  searchProjectNotes,
  resolveRoot,
  restoreTrashBatch,
  restoreTrashNote,
  rollbackToCommit,
  saveConfig,
  saveConsolidateJob,
  saveNote,
  saveProjectMeta,
  setApiKey,
  sweepExpired,
  toNoteView,
  updateWatermark
} from './store'
import {
  applyConsolidationPlan,
  collectProgressPatch,
  consolidate,
  discoverAgentsAndModels,
  discoverLocalGateways,
  isConsolidating,
  resolveExecution,
  type CollectorContext
} from './consolidator'
import {
  CONSOLIDATION_PRIORITY_MANUAL,
  consolidationPriorityForTrigger,
  createConsolidationQueue,
  type ConsolidationPriority,
  type ConsolidationQueue,
  type ConsolidationQueueStats,
  type ConsolidationRunContext
} from './consolidation-queue'
import {
  DEFAULT_REALTIME_SCHEDULE,
  effectiveSchedule,
  evaluateRealtimeTrigger,
  normalizeRealtimeOverride,
  normalizeRealtimeSchedule,
  parseTimeOfDay,
  startScheduler,
  type SchedulerHandle
} from './scheduler'
import { buildRunsOverview } from './runs'
import { collectIncrementalIsolated } from './collector-runner'
import { discoverProjectBots } from './collector'

const CLI_AGENTS = ['kimi', 'codex', 'opencode'] as const
const HOST_ERROR_CODES = new Set([
  'invalid_request',
  'invalid_params',
  'unknown_method',
  'capability_denied',
  'consent_required',
  'not_permitted',
  'rate_limited',
  'unavailable',
  'action_failed',
  'cancelled',
  'timeout',
  'conflict',
  'too_large'
])

let schedulerHandle: SchedulerHandle | null = null
let consolidationQueue: ConsolidationQueue = createConsolidationQueue()

function hostError(code: string, message: string): Error & { code: string } {
  const error = new Error(message) as Error & { code: string }
  error.code = code
  return error
}

function asHostError(error: unknown): Error & { code: string } {
  if (error && typeof error === 'object') {
    const raw = error as { code?: unknown; message?: unknown }
    const code = typeof raw.code === 'string' ? raw.code : ''
    const message = typeof raw.message === 'string' && raw.message ? raw.message : String(error)
    if (HOST_ERROR_CODES.has(code)) return hostError(code, message)
    if (code === 'ALREADY_RUNNING' || code === 'CONFLICT') return hostError('conflict', message)
    if (
      code === 'INVALID_INPUT' ||
      code === 'INVALID_SLUG' ||
      code === 'INVALID_COMMIT' ||
      code === 'NOTE_NOT_FOUND' ||
      code === 'NOTE_TOO_LARGE' ||
      code === 'NOTE_LIMIT_REACHED' ||
      code === 'SECRET_DETECTED' ||
      code === 'PROJECT_NOT_FOUND'
    ) {
      return hostError(code === 'NOTE_TOO_LARGE' ? 'too_large' : 'invalid_params', message)
    }
    if (error instanceof MemoryError) return hostError('action_failed', message)
  }
  return hostError('action_failed', error instanceof Error ? error.message : String(error))
}

function isLocalHostId(hostId: string | null | undefined): boolean {
  if (hostId === undefined || hostId === null || hostId === '' || hostId === 'local') return true
  return false
}

function purgeExpiredTrashQuietly(projectId: string, root: string, now: Date): void {
  try {
    purgeExpiredTrash(projectId, root, now)
  } catch {
    // Trash housekeeping is best effort and must never block loading project data.
  }
}

/** Orca's per-bot home directories are internal, not user projects. */
function isInternalOrcaBotPath(value: string): boolean {
  const raw = String(value ?? '')
    .replace(/\\/g, '/')
    .toLowerCase()
  if (/(^|\/)\.orca\/bots(\/|$)/.test(raw)) return true
  try {
    const normalized = normalizeRepoPath(value)
      .replace(/\\/g, '/')
      .toLowerCase()
    return /(^|\/)\.orca\/bots(\/|$)/.test(normalized)
  } catch {
    return false
  }
}

function uniqueStrings(values: string[]): string[] {
  return [...new Set(values.filter((value) => typeof value === 'string' && value.trim().length > 0))]
}

function cliHelperPath(root: string): string {
  return path.join(resolveRoot(root), 'bin', 'pmem.mjs')
}

function syncCliFile(binDir: string, sourceName: string, targetName: string, mode: number): boolean {
  const here = fileURLToPath(import.meta.url)
  const source = path.resolve(path.dirname(here), '..', 'scripts', sourceName)
  const destination = path.join(binDir, targetName)
  const content = fs.readFileSync(source)
  let existing: Buffer | null = null
  try {
    existing = fs.readFileSync(destination)
  } catch {}
  if (existing && existing.equals(content)) return false
  const temp = path.join(binDir, `.${targetName}.${process.pid}.${Date.now()}.tmp`)
  try {
    fs.writeFileSync(temp, content, { mode })
    try {
      fs.chmodSync(temp, mode)
    } catch {}
    fs.renameSync(temp, destination)
  } catch (error) {
    try {
      fs.rmSync(temp, { force: true })
    } catch {}
    throw error
  }
  return true
}

function installCliHelper(root: string): { path: string; installed: boolean } {
  const destination = cliHelperPath(root)
  const binDir = path.dirname(destination)
  fs.mkdirSync(binDir, { recursive: true, mode: 0o755 })
  // Deploy the pure core first: if this fails, an existing pmem.mjs entrypoint stays untouched.
  const coreUpdated = syncCliFile(binDir, 'pmem-core.mjs', 'pmem-core.mjs', 0o644)
  const entryUpdated = syncCliFile(binDir, 'pmem.mjs', 'pmem.mjs', 0o755)
  return { path: destination, installed: coreUpdated || entryUpdated }
}

function findOnPath(command: string): string | undefined {
  const pathValue = process.env.PATH ?? ''
  for (const dir of pathValue.split(path.delimiter)) {
    if (!dir) continue
    const candidate = path.join(dir, command)
    try {
      const stat = fs.statSync(candidate)
      if (stat.isFile()) {
        fs.accessSync(candidate, fs.constants.X_OK)
        return candidate
      }
    } catch {}
  }
  return undefined
}

function detectAgentClis(): AgentCliInfo[] {
  return CLI_AGENTS.map((id) => {
    const found = findOnPath(id)
    return { id, installed: Boolean(found), ...(found ? { path: found } : {}) }
  })
}

interface DiscoveredProject {
  id: string
  name: string
  path: string
  worktreePaths: string[]
}

type OrcaSnapshotProject = {
  id: string
  name: string
  kind: string
  hostId: string | null
  path: string
}

type OrcaSnapshotWorkspace = {
  id: string
  kind: string
  name: string
  project?: string | null
  projectId?: string | null
  path: string
  hostId: string | null
  repoId?: string
  repo_id?: string
}

interface OrcaHostSnapshot {
  projects: OrcaSnapshotProject[]
  workspaces: OrcaSnapshotWorkspace[]
}

let lastOrcaSnapshot: OrcaHostSnapshot = { projects: [], workspaces: [] }

function snapshotRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function snapshotString(record: Record<string, unknown>, key: string): string {
  const value = record[key]
  return typeof value === 'string' ? value : ''
}

function snapshotNullableString(record: Record<string, unknown>, key: string): string | null {
  const value = record[key]
  return typeof value === 'string' ? value : null
}

function normalizeSnapshotProject(value: unknown): OrcaSnapshotProject | null {
  const raw = snapshotRecord(value)
  if (!raw) return null
  const id = snapshotString(raw, 'id')
  const projectPath = snapshotString(raw, 'path')
  if (!id || !projectPath) return null
  return {
    id,
    name: snapshotString(raw, 'name'),
    kind: snapshotString(raw, 'kind'),
    hostId: snapshotNullableString(raw, 'hostId'),
    path: projectPath
  }
}

function normalizeSnapshotWorkspace(value: unknown): OrcaSnapshotWorkspace | null {
  const raw = snapshotRecord(value)
  if (!raw) return null
  const id = snapshotString(raw, 'id')
  const workspacePath = snapshotString(raw, 'path')
  if (!id || !workspacePath) return null
  const workspace: OrcaSnapshotWorkspace = {
    id,
    kind: snapshotString(raw, 'kind'),
    name: snapshotString(raw, 'name'),
    project: snapshotNullableString(raw, 'project'),
    projectId: snapshotNullableString(raw, 'projectId'),
    path: workspacePath,
    hostId: snapshotNullableString(raw, 'hostId')
  }
  const repoId = snapshotString(raw, 'repoId')
  if (repoId) workspace.repoId = repoId
  const repoIdSnake = snapshotString(raw, 'repo_id')
  if (repoIdSnake) workspace.repo_id = repoIdSnake
  return workspace
}

async function refreshOrcaSnapshot(orca: OrcaWorkerApi): Promise<OrcaHostSnapshot> {
  const projects: OrcaSnapshotProject[] = []
  const workspaces: OrcaSnapshotWorkspace[] = []
  try {
    if (orca.host.has('project.list')) {
      const result = (await orca.host.call('project.list')) as unknown
      const rows = snapshotRecord(result)?.projects
      if (Array.isArray(rows)) {
        for (const row of rows) {
          const normalized = normalizeSnapshotProject(row)
          if (normalized) projects.push(normalized)
        }
      }
    }
  } catch {}
  try {
    if (orca.host.has('workspace.list')) {
      const result = (await orca.host.call('workspace.list')) as unknown
      const rows = snapshotRecord(result)?.workspaces
      if (Array.isArray(rows)) {
        for (const row of rows) {
          const normalized = normalizeSnapshotWorkspace(row)
          if (normalized) workspaces.push(normalized)
        }
      }
    }
  } catch {}
  lastOrcaSnapshot = { projects, workspaces }
  return lastOrcaSnapshot
}

function discoverOrcaProjectsFromSnapshot(snapshot: OrcaHostSnapshot): DiscoveredProject[] {
  const projects = new Map<string, DiscoveredProject>()
  const orcaIdToStoreId = new Map<string, string>()
  for (const row of snapshot.projects) {
    if (!isLocalHostId(row.hostId)) continue
    if (isInternalOrcaBotPath(row.path)) continue
    let normalized: string
    try {
      normalized = normalizeRepoPath(row.path)
    } catch {
      continue
    }
    const id = projectIdFor(normalized)
    const name = (row.name || path.basename(normalized) || id).trim()
    projects.set(id, { id, name, path: normalized, worktreePaths: [] })
    orcaIdToStoreId.set(row.id, id)
  }
  for (const workspace of snapshot.workspaces) {
    if (!isLocalHostId(workspace.hostId)) continue
    if (isInternalOrcaBotPath(workspace.path)) continue
    let normalized: string
    try {
      normalized = normalizeRepoPath(workspace.path)
    } catch {
      continue
    }
    const mappedId = workspace.projectId ? orcaIdToStoreId.get(workspace.projectId) : undefined
    if (mappedId) {
      const project = projects.get(mappedId)
      if (project && project.path !== normalized && !project.worktreePaths.includes(normalized)) {
        project.worktreePaths.push(normalized)
      }
      continue
    }
    const id = projectIdFor(normalized)
    if (projects.has(id)) {
      const project = projects.get(id)!
      if (project.path !== normalized && !project.worktreePaths.includes(normalized)) {
        project.worktreePaths.push(normalized)
      }
      continue
    }
    const name = (workspace.project || workspace.name || path.basename(normalized) || id).trim()
    projects.set(id, { id, name, path: normalized, worktreePaths: [] })
  }
  return [...projects.values()]
}

function samePathList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index])
}

function syncProjectWorktreePaths(
  meta: ProjectMeta,
  discoveredWorktrees: string[],
  root: string
): ProjectMeta {
  if (!meta || !meta.id) return meta
  const incoming = uniqueStrings(discoveredWorktrees ?? [])
  if (incoming.length === 0) return meta
  const merged = uniqueStrings([...meta.worktreePaths, ...incoming])
  if (samePathList(merged, meta.worktreePaths)) return meta
  return saveProjectMeta(meta.id, { worktreePaths: merged }, { root })
}

const ORCA_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function orcaRepoIdFromValue(value: unknown): string {
  const raw = typeof value === 'string' ? value.trim() : ''
  if (!raw) return ''
  for (const candidate of [raw, ...raw.split(/::|:/)]) {
    const trimmed = candidate.trim()
    if (ORCA_UUID_RE.test(trimmed)) return trimmed.toLowerCase()
  }
  return ''
}

function safeNormalizeRepoPath(value: string): string {
  try {
    return normalizeRepoPath(value)
  } catch {
    return ''
  }
}

function deriveOrcaRepoId(
  projectPath: string,
  worktreePaths: string[],
  snapshot: OrcaHostSnapshot
): string | undefined {
  const targets = new Set(
    [projectPath, ...worktreePaths].map(safeNormalizeRepoPath).filter(Boolean)
  )
  if (targets.size === 0) return undefined
  for (const workspace of snapshot.workspaces) {
    const normalized = safeNormalizeRepoPath(workspace.path)
    if (!normalized || !targets.has(normalized)) continue
    for (const candidate of [
      workspace.projectId,
      workspace.repoId,
      workspace.repo_id,
      workspace.id
    ]) {
      const repoId = orcaRepoIdFromValue(candidate)
      if (repoId) return repoId
    }
  }
  for (const project of snapshot.projects) {
    const normalized = safeNormalizeRepoPath(project.path)
    if (!normalized || !targets.has(normalized)) continue
    const repoId = orcaRepoIdFromValue(project.id)
    if (repoId) return repoId
  }
  return undefined
}

function collectorContextFor(
  meta: ProjectMeta | null,
  snapshot: OrcaHostSnapshot
): { workspaces: OrcaSnapshotWorkspace[]; orcaRepoId?: string } {
  const orcaRepoId = meta
    ? deriveOrcaRepoId(meta.path, meta.worktreePaths, snapshot)
    : undefined
  return {
    workspaces: snapshot.workspaces,
    ...(orcaRepoId ? { orcaRepoId } : {})
  }
}

function linkedBotsFor(meta: ProjectMeta, snapshot: OrcaHostSnapshot) {
  return discoverProjectBots({
    projectPath: meta.path,
    orcaRepoId: deriveOrcaRepoId(meta.path, meta.worktreePaths, snapshot),
    workspaces: snapshot.workspaces
  }).map((bot) => ({ name: bot.name, folderPath: bot.folderPath }))
}

function emptyProjectMeta(id: string, name: string, projectPath: string): ProjectMeta {
  return {
    id,
    name,
    path: projectPath,
    worktreePaths: [],
    createdAt: '',
    updatedAt: '',
    enabled: false,
    rulesOverride: null,
    scheduleOverride: null,
    modelOverride: null,
    maxNotes: null,
    lastConsolidatedAt: null
  }
}

function buildEffectiveSummary(
  config: GlobalConfig,
  meta: ProjectMeta | null
): ProjectEffectiveSummary {
  const modelOverride = meta?.modelOverride ?? null
  const scheduleOverride = meta?.scheduleOverride ?? null
  const rulesOverride = meta?.rulesOverride ?? null
  const hasMaxNotesOverride =
    typeof meta?.maxNotes === 'number' && Number.isFinite(meta.maxNotes) && meta.maxNotes >= 0
  const safeMeta = meta ?? emptyProjectMeta('', '', '')
  const execution = resolveExecution(config, safeMeta)
  const hasRulesOverride = Boolean(
    typeof rulesOverride === 'string' && rulesOverride.trim().length > 0
  )
  return {
    model: {
      inherited: !modelOverride || Object.keys(modelOverride).length === 0,
      mode: execution.mode,
      baseUrl: execution.baseUrl,
      model: execution.model,
      agent: execution.agent,
      timeoutMs: execution.timeoutMs
    },
    schedule: {
      inherited: !scheduleOverride || Object.keys(scheduleOverride).length === 0,
      schedule: effectiveSchedule(config.schedule, scheduleOverride)
    },
    rules: {
      inherited: !hasRulesOverride,
      hasOverride: hasRulesOverride
    },
    limits: {
      inherited: !hasMaxNotesOverride,
      maxNotes: resolveEffectiveMaxNotes(config.maxNotes, meta?.maxNotes),
      softWarningThreshold: SOFT_NOTE_REMINDER_THRESHOLD
    }
  }
}

function clientConfig(root: string): OverviewResponse['config'] {
  const config = loadConfig(root)
  const apiKey = getApiKey(root)
  return {
    execution: config.execution,
    schedule: config.schedule,
    globalRules: config.extractionRules,
    hasApiKey: Boolean(apiKey),
    apiKeyMasked: maskApiKey(apiKey),
    maxNotes: config.maxNotes,
    root,
    cliPath: cliHelperPath(root)
  }
}

async function buildOverview(
  orca: OrcaWorkerApi,
  root: string,
  preferredProjectId?: string
): Promise<OverviewResponse> {
  const snapshot = await refreshOrcaSnapshot(orca)
  const discovered = discoverOrcaProjectsFromSnapshot(snapshot)
  const stored = listStoredProjects(root)
  const discoveredById = new Map(discovered.map((project) => [project.id, project]))
  const storedById = new Map(stored.map((project) => [project.id, project]))
  const ids: string[] = []
  for (const project of discovered) if (!ids.includes(project.id)) ids.push(project.id)
  for (const project of stored) if (!ids.includes(project.id)) ids.push(project.id)

  const now = new Date()
  const globalConfig = loadConfig(root)
  const projects: ProjectSummary[] = []
  for (const id of ids) {
    const orcaProject = discoveredById.get(id)
    const storedMeta = storedById.get(id)
    const meta =
      storedMeta && orcaProject
        ? syncProjectWorktreePaths(storedMeta, orcaProject.worktreePaths, root)
        : storedMeta
    if (meta) storedById.set(id, meta)
    if (meta) purgeExpiredTrashQuietly(id, root, now)
    const projectPath = meta?.path ?? orcaProject?.path
    if (!projectPath) continue
    const noteCount = meta ? listNoteViews(id, now, root).filter((note) => !note.expired).length : 0
    const trash = meta ? listTrash(id, root, now) : []
    const watermark = meta ? loadWatermark(id, root) : null
    const worktreePaths = uniqueStrings([
      ...(orcaProject?.worktreePaths ?? []),
      ...(meta?.worktreePaths ?? [])
    ]).filter((candidate) => candidate !== projectPath)
    projects.push({
      id,
      name: (orcaProject?.name || meta?.name || id).trim(),
      path: projectPath,
      enabled: meta?.enabled ?? false,
      stored: Boolean(meta),
      noteCount,
      worktreePaths,
      hasRulesOverride: Boolean(meta?.rulesOverride && meta.rulesOverride.trim()),
      hasScheduleOverride: Boolean(
        meta?.scheduleOverride && Object.keys(meta.scheduleOverride).length > 0
      ),
      hasModelOverride: Boolean(meta?.modelOverride && Object.keys(meta.modelOverride).length > 0),
      hasMaxNotesOverride:
        typeof meta?.maxNotes === 'number' && Number.isFinite(meta.maxNotes) && meta.maxNotes >= 0,
      lastConsolidatedAt: watermark?.lastConsolidatedAt ?? meta?.lastConsolidatedAt ?? null,
      source: orcaProject && meta ? 'both' : orcaProject ? 'orca' : 'stored',
      trash,
      effective: buildEffectiveSummary(globalConfig, meta ?? null)
    })
  }
  projects.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
  const selectedProjectId =
    preferredProjectId && projects.some((project) => project.id === preferredProjectId)
      ? preferredProjectId
      : (projects[0]?.id ?? null)

  const selectedSummary = selectedProjectId
    ? (projects.find((project) => project.id === selectedProjectId) ?? null)
    : null
  const selectedStored = selectedProjectId ? (storedById.get(selectedProjectId) ?? null) : null
  const selectedMeta: ProjectMeta | null = selectedSummary
    ? (selectedStored ?? {
        id: selectedSummary.id,
        name: selectedSummary.name,
        path: selectedSummary.path,
        worktreePaths: selectedSummary.worktreePaths,
        createdAt: '',
        updatedAt: '',
        enabled: false,
        rulesOverride: null,
        scheduleOverride: null,
        modelOverride: null,
        maxNotes: null,
        lastConsolidatedAt: null
      })
    : null
  const detail = selectedMeta
    ? buildProjectDetail(orca, root, selectedMeta, Boolean(selectedStored))
    : null

  return {
    config: clientConfig(root),
    projects,
    selectedProjectId,
    root,
    agents: detectAgentClis(),
    detail
  }
}

interface ResolvedProject {
  meta: ProjectMeta
  stored: boolean
}

async function resolveProjectForRead(
  orca: OrcaWorkerApi,
  root: string,
  input: { projectId: string; path?: string; name?: string }
): Promise<ResolvedProject> {
  const snapshot = await refreshOrcaSnapshot(orca)
  const discovered = discoverOrcaProjectsFromSnapshot(snapshot)
  const existing = getProjectMeta(input.projectId, root)
  if (existing) {
    const discoveredMatch = discovered.find((project) => project.id === existing.id)
    const meta = discoveredMatch
      ? syncProjectWorktreePaths(existing, discoveredMatch.worktreePaths, root)
      : existing
    return { meta, stored: true }
  }
  const fromInputPath = (() => {
    if (!input.path) return null
    try {
      const normalized = normalizeRepoPath(input.path)
      return {
        id: projectIdFor(normalized),
        name: (input.name || path.basename(normalized) || 'Project').trim(),
        path: normalized,
        worktreePaths: []
      }
    } catch {
      return null
    }
  })()
  const discoveredMatch = discovered.find((project) => project.id === input.projectId)
  const target =
    discoveredMatch ??
    (fromInputPath && fromInputPath.id === input.projectId ? fromInputPath : null) ??
    fromInputPath
  if (!target) {
    throw hostError(
      'invalid_params',
      `Project not found: ${input.projectId}. Select a registered project or pass its path.`
    )
  }
  const storedMeta = getProjectMeta(target.id, root)
  if (storedMeta) return { meta: storedMeta, stored: true }
  return {
    meta: {
      id: target.id,
      name: input.name || target.name || path.basename(target.path) || target.id,
      path: target.path,
      worktreePaths: target.worktreePaths,
      createdAt: '',
      updatedAt: '',
      enabled: false,
      rulesOverride: null,
      scheduleOverride: null,
      modelOverride: null,
      maxNotes: null,
      lastConsolidatedAt: null
    },
    stored: false
  }
}

async function resolveProjectForPureRead(
  orca: OrcaWorkerApi,
  root: string,
  input: { projectId: string; path?: string; name?: string }
): Promise<string> {
  const existing = getProjectMeta(input.projectId, root)
  if (existing) return existing.id
  const snapshot = await refreshOrcaSnapshot(orca)
  const discovered = discoverOrcaProjectsFromSnapshot(snapshot)
  const discoveredMatch = discovered.find((project) => project.id === input.projectId)
  if (discoveredMatch) return discoveredMatch.id
  if (typeof input.path === 'string' && input.path.trim()) {
    try {
      const normalized = normalizeRepoPath(input.path)
      const id = projectIdFor(normalized)
      const storedByPath = getProjectMeta(id, root)
      if (storedByPath) return storedByPath.id
      const pathMatch = discovered.find(
        (project) => project.path === normalized || project.worktreePaths.includes(normalized)
      )
      if (pathMatch) return pathMatch.id
      return id
    } catch {}
  }
  return input.projectId
}

async function resolveProjectForWrite(
  orca: OrcaWorkerApi,
  root: string,
  input: { projectId: string; path?: string; name?: string },
  options?: { enabled?: boolean }
): Promise<ResolvedProject> {
  const snapshot = await refreshOrcaSnapshot(orca)
  const existing = getProjectMeta(input.projectId, root)
  const discovered = discoverOrcaProjectsFromSnapshot(snapshot)
  if (existing) {
    const discoveredMatch = discovered.find((project) => project.id === existing.id)
    const meta = discoveredMatch
      ? syncProjectWorktreePaths(existing, discoveredMatch.worktreePaths, root)
      : existing
    return { meta, stored: true }
  }
  const discoveredMatch = discovered.find((project) => project.id === input.projectId)
  const inputPath = (() => {
    if (!input.path) return null
    try {
      return normalizeRepoPath(input.path)
    } catch {
      return null
    }
  })()
  const normalizedPath = inputPath ?? discoveredMatch?.path ?? null
  if (!normalizedPath) {
    throw hostError(
      'invalid_params',
      `Project not found: ${input.projectId}. Select a registered project or pass its path.`
    )
  }
  const id = projectIdFor(normalizedPath)
  const storedByPath = getProjectMeta(id, root)
  if (storedByPath) return { meta: storedByPath, stored: true }
  const meta = ensureProject(
    {
      path: normalizedPath,
      name: input.name || discoveredMatch?.name || path.basename(normalizedPath) || id,
      worktreePaths: discoveredMatch?.worktreePaths ?? [],
      enabled: options?.enabled ?? false
    },
    root
  )
  return { meta, stored: true }
}

function buildProjectDetail(
  orca: OrcaWorkerApi,
  root: string,
  meta: ProjectMeta,
  stored: boolean
): ProjectDetailResponse {
  const now = new Date()
  const exists = projectExists(meta.id, root)
  const currentMeta = exists ? (getProjectMeta(meta.id, root) ?? meta) : meta
  if (exists) purgeExpiredTrashQuietly(meta.id, root, now)
  const notes = exists ? listNoteViews(meta.id, now, root) : []
  const rejected = exists ? getRejected(meta.id, root) : []
  const trash = exists ? listTrash(meta.id, root, now) : []
  const watermark = loadWatermark(meta.id, root)
  const history = exists ? getHistory(meta.id, 20, root) : []
  const config = loadConfig(root)
  const effectiveRules =
    currentMeta.rulesOverride && currentMeta.rulesOverride.trim()
      ? currentMeta.rulesOverride
      : config.extractionRules
  const activeCount = notes.filter((note) => note && !note.expired).length
  const maxNotes = resolveEffectiveMaxNotes(config.maxNotes, currentMeta.maxNotes)
  return {
    project: currentMeta,
    stored: stored && exists,
    notes,
    index: exists ? renderProjectIndex(meta.id, root, { now }) : '',
    rejected,
    watermark: {
      lastConsolidatedAt: watermark.lastConsolidatedAt ?? currentMeta.lastConsolidatedAt ?? null,
      lastCommit: watermark.lastCommit ?? null,
      processedCount: watermark.processedIds.length,
      runs: watermark.runs
    },
    history,
    consolidating: isConsolidating(meta.id) || consolidationQueue.hasWork(meta.id),
    effectiveRules,
    cliPath: cliHelperPath(root),
    effective: buildEffectiveSummary(config, currentMeta),
    noteLimit: evaluateNoteLimit(activeCount, maxNotes),
    trash,
    linkedBots: linkedBotsFor(currentMeta, lastOrcaSnapshot)
  }
}

async function detailFor(
  orca: OrcaWorkerApi,
  root: string,
  input: { projectId: string; path?: string; name?: string },
  options?: { ensure?: boolean; enabled?: boolean }
): Promise<ProjectDetailResponse> {
  const resolved = options?.ensure
    ? await resolveProjectForWrite(orca, root, input, { enabled: options.enabled })
    : await resolveProjectForRead(orca, root, input)
  return buildProjectDetail(orca, root, resolved.meta, resolved.stored)
}

const MAX_NOTES_ERROR = 'maxNotes must be 0 (unlimited) or an integer between 20 and 1000.'

function sanitizeMaxNotes(input: unknown): number {
  if (!isValidMaxNotes(input)) throw hostError('invalid_params', MAX_NOTES_ERROR)
  return normalizeMaxNotes(input)
}

function sanitizeExecution(input: unknown, current: GlobalConfig['execution']): GlobalConfig['execution'] {
  if (!input || typeof input !== 'object') return current
  const raw = input as Record<string, unknown>
  const next = { ...current }
  if (raw.mode === 'openai-http' || raw.mode === 'agent-cli') next.mode = raw.mode
  if (typeof raw.baseUrl === 'string') next.baseUrl = normalizeHttpBaseUrl(raw.baseUrl)
  if (typeof raw.model === 'string') next.model = raw.model.trim()
  if (typeof raw.agent === 'string' && raw.agent.trim()) next.agent = raw.agent.trim()
  if (typeof raw.timeoutMs === 'number' && Number.isFinite(raw.timeoutMs) && raw.timeoutMs > 0) {
    next.timeoutMs = normalizeTimeoutMs(raw.timeoutMs, { explicit: true })
    next.timeoutExplicit = true
  }
  return next
}

function normalizeClock(value: string | undefined): string | null {
  if (typeof value !== 'string') return null
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim())
  if (!match) return null
  const hours = Number(match[1])
  const minutes = Number(match[2])
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return null
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`
}

function sanitizeScheduleOverride(input: unknown): ProjectScheduleOverride | null {
  if (input === null || input === undefined) return null
  if (typeof input !== 'object') throw hostError('invalid_params', 'scheduleOverride must be an object or null')
  const raw = input as Record<string, unknown>
  const out: ProjectScheduleOverride = {}
  if (typeof raw.enabled === 'boolean') out.enabled = raw.enabled
  if (raw.frequency === 'daily' || raw.frequency === 'every-2-days' || raw.frequency === 'weekly') {
    out.frequency = raw.frequency
  }
  if (typeof raw.timeOfDay === 'string') {
    const clock = normalizeClock(raw.timeOfDay)
    if (clock) out.timeOfDay = clock
  }
  if (typeof raw.weekday === 'number' && Number.isInteger(raw.weekday) && raw.weekday >= 0 && raw.weekday <= 6) {
    out.weekday = raw.weekday
  }
  if (raw.missedRunPolicy === 'catch-up' || raw.missedRunPolicy === 'skip') {
    out.missedRunPolicy = raw.missedRunPolicy
  }
  const realtime = normalizeRealtimeOverride(raw.realtime)
  if (realtime) out.realtime = realtime
  return Object.keys(out).length > 0 ? out : null
}

function sanitizeModelOverride(input: unknown): ProjectModelOverride | null {
  if (input === null || input === undefined) return null
  if (typeof input !== 'object') throw hostError('invalid_params', 'modelOverride must be an object or null')
  const raw = input as Record<string, unknown>
  const out: ProjectModelOverride = {}
  if (raw.mode === 'openai-http' || raw.mode === 'agent-cli') out.mode = raw.mode
  if (typeof raw.baseUrl === 'string' && raw.baseUrl.trim()) {
    out.baseUrl = normalizeHttpBaseUrl(raw.baseUrl)
  }
  if (typeof raw.model === 'string' && raw.model.trim()) out.model = raw.model.trim()
  if (typeof raw.agent === 'string' && raw.agent.trim()) out.agent = raw.agent.trim()
  if (typeof raw.timeoutMs === 'number' && Number.isFinite(raw.timeoutMs) && raw.timeoutMs > 0) {
    out.timeoutMs = normalizeTimeoutMs(raw.timeoutMs, { explicit: true })
  }
  return Object.keys(out).length > 0 ? out : null
}

function rulesResponse(meta: ProjectMeta | null, root: string): RulesResponse {
  const config = loadConfig(root)
  return {
    globalRules: config.extractionRules,
    projectRules: meta?.rulesOverride ?? null,
    defaultRules: DEFAULT_EXTRACTION_RULES
  }
}

interface EnqueueConsolidationOptions {
  projectId: string
  trigger: GlobalRunTrigger
  dryRun?: boolean
  auditExisting?: boolean
  collectorContext?: CollectorContext
  precollected?: CollectResult
  priority?: ConsolidationPriority
  coalesce?: boolean
  keepJob?: boolean
  onDispatch?: (context: ConsolidationRunContext) => void
}

function enqueueProjectConsolidation(
  root: string,
  options: EnqueueConsolidationOptions
): Promise<ConsolidateResult> {
  return consolidationQueue.enqueue<ConsolidateResult>({
    projectId: options.projectId,
    trigger: options.trigger,
    dryRun: options.dryRun === true,
    auditExisting: options.auditExisting,
    priority: options.priority,
    coalesce: options.coalesce,
    keepJob: options.keepJob,
    onDispatch: options.onDispatch,
    run: (context) =>
      consolidate({
        root,
        projectId: options.projectId,
        dryRun: context.dryRun,
        trigger: context.dryRun ? 'preview' : context.trigger,
        ...(context.auditExisting === undefined ? {} : { auditExisting: context.auditExisting }),
        ...(options.collectorContext ? { collectorContext: options.collectorContext } : {}),
        ...(options.precollected ? { precollected: options.precollected } : {}),
        ...(context.keepJob ? { keepJob: true } : {})
      })
  })
}

async function runRealtimeProbe(
  orca: OrcaWorkerApi,
  root: string,
  projects: ProjectMeta[],
  config: GlobalConfig,
  now: Date
): Promise<void> {
  if (!Array.isArray(projects) || projects.length === 0) return
  const snapshot = await refreshOrcaSnapshot(orca)
  for (const project of projects) {
    if (!project || project.enabled !== true) continue
    if (isConsolidating(project.id) || consolidationQueue.hasWork(project.id)) continue
    const schedule = effectiveSchedule(config.schedule, project.scheduleOverride)
    const realtime = normalizeRealtimeSchedule(schedule.realtime, DEFAULT_REALTIME_SCHEDULE)
    if (!realtime.enabled) continue

    const watermark = loadWatermark(project.id, root)
    const processedIds = Array.isArray(watermark.processedIds) ? watermark.processedIds : []
    const context = collectorContextFor(project, snapshot)
    let collected: CollectResult | null = null
    try {
      collected = await collectIncrementalIsolated({
        projectPath: project.path,
        worktreePaths: Array.isArray(project.worktreePaths) ? project.worktreePaths : [],
        processedIds,
        sessionWatermarks: watermark.sessionWatermarks,
        sourceWatermarks: watermark.sourceWatermarks,
        orcaDbPath: config.collector?.orcaDbPath,
        kimiHome: config.collector?.kimiHome,
        sessionDbPath: config.collector?.sessionDbPath,
        botsRoot: config.collector?.botsRoot,
        orcaRepoId: context.orcaRepoId,
        workspaces: context.workspaces,
        projectName: project.name
      })
    } catch (error) {
      orca.log(
        `[realtime] collector failed for ${project.id}: ${error instanceof Error ? error.message : String(error)}`
      )
      continue
    }
    const items = collected && Array.isArray(collected.items) ? collected.items : []
    if (items.length === 0) {
      const progress = collectProgressPatch(collected)
      if (progress.sessionWatermarks || progress.sourceWatermarks) {
        try {
          updateWatermark(project.id, progress, { root })
        } catch (error) {
          orca.log(
            `[realtime] watermark update failed for ${project.id}: ${error instanceof Error ? error.message : String(error)}`
          )
        }
      }
      continue
    }

    let latestMs: number | null = null
    for (const item of items) {
      if (!item || typeof item !== 'object') continue
      const ms = typeof item.occurredAt === 'string' ? Date.parse(item.occurredAt) : Number.NaN
      if (Number.isFinite(ms) && (latestMs === null || ms > latestMs)) latestMs = ms
    }
    const decision = evaluateRealtimeTrigger({
      config: realtime,
      newItemCount: items.length,
      latestItemAt: latestMs,
      lastAutoRunAt: watermark.lastConsolidatedAt ?? project.lastConsolidatedAt ?? null,
      now
    })
    if (!decision.due) continue
    if (isConsolidating(project.id) || consolidationQueue.hasWork(project.id)) continue

    // Queue the debounce run without awaiting it so a long queue never stalls the probe or the
    // scheduler tick. The task reads the real execution time when it actually starts instead of
    // reusing this probe's `now`.
    try {
      const task = enqueueProjectConsolidation(root, {
        projectId: project.id,
        trigger: 'debounce',
        collectorContext: context,
        precollected: collected ?? undefined,
        coalesce: true
      })
      void task.then(
        (result) => {
          if (result.status === 'completed') orca.panels.post('pm.changed', { projectId: project.id })
        },
        (error) => {
          orca.log(
            `[realtime] consolidation failed for ${project.id}: ${error instanceof Error ? error.message : String(error)}`
          )
        }
      )
    } catch (error) {
      orca.log(
        `[realtime] consolidation failed for ${project.id}: ${error instanceof Error ? error.message : String(error)}`
      )
    }
  }
}

interface ActiveConsolidationJob {
  jobId: string
  promise: Promise<void>
}

const activeConsolidationJobs = new Map<string, ActiveConsolidationJob>()

function startConsolidationJob(
  orca: OrcaWorkerApi,
  root: string,
  resolved: ResolvedProject,
  input: { dryRun?: boolean; trigger?: GlobalRunTrigger; auditExisting?: boolean }
): ConsolidateJobView {
  const projectId = resolved.meta.id
  const active = activeConsolidationJobs.get(projectId)
  if (active) {
    const persisted = loadConsolidateJob(projectId, root)
    if (persisted && persisted.jobId === active.jobId) return persisted
    return {
      jobId: active.jobId,
      projectId,
      status: 'running',
      startedAt: new Date().toISOString()
    }
  }
  if (isConsolidating(projectId)) {
    throw hostError('conflict', 'A consolidation is already running for this project.')
  }
  const rawTrigger = input?.trigger
  const trigger: GlobalRunTrigger =
    rawTrigger === 'scheduled' ||
    rawTrigger === 'catch-up' ||
    rawTrigger === 'debounce' ||
    rawTrigger === 'manual' ||
    rawTrigger === 'preview'
      ? rawTrigger
      : 'manual'
  const dryRun = input?.dryRun === true
  const jobId = `job_${crypto.randomBytes(6).toString('hex')}`
  const startedAt = new Date().toISOString()
  const job: ConsolidateJobView = {
    jobId,
    projectId,
    status: 'running',
    startedAt,
    request: {
      dryRun,
      trigger,
      ...(typeof input?.auditExisting === 'boolean' ? { auditExisting: input.auditExisting } : {})
    }
  }
  try {
    clearConsolidateJob(projectId, root)
  } catch {
    // Clearing an old preview is best effort; the new job overwrites it below.
  }
  saveConsolidateJob(job, root)
  const promise = (async () => {
    try {
      const result = await enqueueProjectConsolidation(root, {
        projectId,
        trigger,
        dryRun,
        auditExisting: typeof input?.auditExisting === 'boolean' ? input.auditExisting : undefined,
        collectorContext: collectorContextFor(resolved.meta, lastOrcaSnapshot),
        priority: consolidationPriorityForTrigger(dryRun ? 'preview' : trigger, { dryRun }),
        coalesce: true,
        keepJob: true,
        onDispatch: (context) => {
          // The queued request may have been upgraded by a later scheduled/catch-up request.
          job.request = {
            dryRun: context.dryRun,
            trigger: context.dryRun ? 'preview' : context.trigger,
            ...(context.auditExisting === undefined ? {} : { auditExisting: context.auditExisting })
          }
          try {
            saveConsolidateJob(job, root)
          } catch {
            // Keep the previous persisted job view if the dispatch update cannot be saved.
          }
        }
      })
      const finished: ConsolidateJobView = {
        ...job,
        status: 'completed',
        finishedAt: new Date().toISOString(),
        result,
        ...(result.previewId ? { previewId: result.previewId } : {})
      }
      try {
        saveConsolidateJob(finished, root)
      } catch {
        // Keep the in-memory/persisted running record if persisting the result fails.
      }
      if (result.status === 'completed') orca.panels.post('pm.changed', { projectId })
    } catch (error) {
      const failed: ConsolidateJobView = {
        ...job,
        status: 'failed',
        finishedAt: new Date().toISOString(),
        error: asHostError(error).message
      }
      try {
        saveConsolidateJob(failed, root)
      } catch {
        // Best effort; the failure is still visible to the polling panel.
      }
    } finally {
      const current = activeConsolidationJobs.get(projectId)
      if (current && current.jobId === jobId) activeConsolidationJobs.delete(projectId)
    }
  })()
  activeConsolidationJobs.set(projectId, { jobId, promise })
  return job
}

const MAX_TRASH_BATCH_SIZE = 500

function validateDeleteNotesBatchInput(input: unknown): { slugs: string[]; reject: boolean } {
  if (!input || typeof input !== 'object') {
    throw hostError('invalid_params', 'Batch delete input is required')
  }
  const record = input as Record<string, unknown>
  if (typeof record.projectId !== 'string' || !record.projectId.trim()) {
    throw hostError('invalid_params', 'Project id is required')
  }
  if (record.reject !== undefined && typeof record.reject !== 'boolean') {
    throw hostError('invalid_params', 'reject must be a boolean')
  }
  if (!Array.isArray(record.slugs) || record.slugs.length === 0) {
    throw hostError('invalid_params', 'slugs must be a non-empty array')
  }
  if (record.slugs.length > MAX_TRASH_BATCH_SIZE) {
    throw hostError('invalid_params', 'slugs must contain at most 500 entries')
  }
  const seen = new Set<string>()
  const slugs: string[] = []
  for (const raw of record.slugs) {
    if (typeof raw !== 'string') {
      throw hostError('invalid_params', 'slugs must contain only strings')
    }
    const slug = raw.trim()
    if (!slug || !isSafeSlug(slug)) {
      throw hostError('invalid_params', 'Invalid slug.')
    }
    if (!seen.has(slug)) {
      seen.add(slug)
      slugs.push(slug)
    }
  }
  if (slugs.length === 0) {
    throw hostError('invalid_params', 'slugs must be a non-empty array')
  }
  return { slugs, reject: record.reject === true }
}

function validateTrashBatchInput(input: unknown): { all: boolean; trashIds: string[] } {
  if (!input || typeof input !== 'object') {
    throw hostError('invalid_params', 'Batch input is required')
  }
  const record = input as Record<string, unknown>
  if (typeof record.projectId !== 'string' || !record.projectId.trim()) {
    throw hostError('invalid_params', 'Project id is required')
  }
  if (record.all !== undefined && typeof record.all !== 'boolean') {
    throw hostError('invalid_params', 'all must be a boolean')
  }
  if (record.all === true) return { all: true, trashIds: [] }
  if (!Array.isArray(record.trashIds) || record.trashIds.length === 0) {
    throw hostError('invalid_params', 'trashIds must be a non-empty array')
  }
  if (record.trashIds.length > MAX_TRASH_BATCH_SIZE) {
    throw hostError('invalid_params', 'trashIds must contain at most 500 ids')
  }
  const seen = new Set<string>()
  const trashIds: string[] = []
  for (const raw of record.trashIds) {
    if (typeof raw !== 'string') {
      throw hostError('invalid_params', 'trashIds must contain only strings')
    }
    const trashId = raw.trim()
    if (!trashId || !isSafeTrashId(trashId)) {
      throw hostError('invalid_params', 'Invalid trash id.')
    }
    if (!seen.has(trashId)) {
      seen.add(trashId)
      trashIds.push(trashId)
    }
  }
  if (trashIds.length === 0) {
    throw hostError('invalid_params', 'trashIds must be a non-empty array')
  }
  return { all: false, trashIds }
}

export default function activate(orca: OrcaWorkerApi): void {
  const root = resolveRoot()
  consolidationQueue.deactivate()
  consolidationQueue = createConsolidationQueue()
  activeConsolidationJobs.clear()
  try {
    installCliHelper(root)
  } catch (error) {
    orca.log(`cli helper install failed: ${error instanceof Error ? error.message : String(error)}`)
  }

  if (orca.events && typeof orca.events.on === 'function') {
    try {
      orca.events.on('workspace.changed', () => {
        // Wake-only event: activate() already starts the scheduler and catch-up tick. Ignore the
        // payload without logging or writing so workspace switches never amplify writes.
      })
    } catch (error) {
      orca.log(`event subscription failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  const wrap = <T>(handler: (input: any) => Promise<T> | T) => async (input: any): Promise<T> => {
    try {
      return await handler(input)
    } catch (error) {
      throw asHostError(error)
    }
  }

  orca.panels.handle(
    'pm.overview',
    wrap(async (input: { projectId?: string } | undefined) => {
      return buildOverview(orca, root, input?.projectId)
    })
  )

  orca.panels.handle(
    'pm.getProject',
    wrap(async (input: { projectId: string; path?: string; name?: string }) => {
      return detailFor(orca, root, input, { ensure: false })
    })
  )

  orca.panels.handle(
    'pm.saveGlobalSettings',
    wrap(async (input: GlobalSettingsInput) => {
      const config = loadConfig(root)
      const patch: Partial<GlobalConfig> = {}
      if (input?.execution) patch.execution = sanitizeExecution(input.execution, config.execution)
      if (input?.schedule) {
        patch.schedule = {
          ...config.schedule,
          ...(typeof input.schedule.enabled === 'boolean' ? { enabled: input.schedule.enabled } : {}),
          ...(input.schedule.frequency === 'daily' ||
          input.schedule.frequency === 'every-2-days' ||
          input.schedule.frequency === 'weekly'
            ? { frequency: input.schedule.frequency }
            : {}),
          ...(typeof input.schedule.timeOfDay === 'string'
            ? {
                timeOfDay: (() => {
                  const clock = normalizeClock(input.schedule.timeOfDay)
                  if (!clock) {
                    const parsed = parseTimeOfDay(input.schedule.timeOfDay)
                    return `${String(parsed.hours).padStart(2, '0')}:${String(parsed.minutes).padStart(2, '0')}`
                  }
                  return clock
                })()
              }
            : {}),
          ...(typeof input.schedule.weekday === 'number' &&
          Number.isInteger(input.schedule.weekday) &&
          input.schedule.weekday >= 0 &&
          input.schedule.weekday <= 6
            ? { weekday: input.schedule.weekday }
            : {}),
          ...(input.schedule.missedRunPolicy === 'catch-up' || input.schedule.missedRunPolicy === 'skip'
            ? { missedRunPolicy: input.schedule.missedRunPolicy }
            : {}),
          ...(input.schedule.realtime !== undefined
            ? {
                realtime: normalizeRealtimeSchedule(
                  input.schedule.realtime,
                  config.schedule.realtime ?? DEFAULT_REALTIME_SCHEDULE
                )
              }
            : {})
        }
      }
      if (typeof input?.auditAutoDelete === 'boolean') patch.auditAutoDelete = input.auditAutoDelete
      if (input?.maxNotes !== undefined) patch.maxNotes = sanitizeMaxNotes(input.maxNotes)
      if (Object.keys(patch).length > 0) saveConfig(patch, root)
      if (input?.apiKey !== undefined) {
        if (input.apiKey === null) {
          clearApiKey(root)
        } else if (typeof input.apiKey === 'string' && input.apiKey.trim()) {
          setApiKey(input.apiKey, root)
        } else {
          throw hostError('invalid_params', 'API key must not be empty')
        }
      }
      const overview = await buildOverview(orca, root)
      orca.panels.post('pm.changed', {})
      return overview
    })
  )

  orca.panels.handle(
    'pm.setApiKey',
    wrap(async (input: { apiKey: string }) => {
      if (!input || typeof input.apiKey !== 'string' || !input.apiKey.trim()) {
        throw hostError('invalid_params', 'API key must not be empty')
      }
      setApiKey(input.apiKey, root)
      const overview = await buildOverview(orca, root)
      orca.panels.post('pm.changed', {})
      return overview
    })
  )

  orca.panels.handle(
    'pm.clearApiKey',
    wrap(async () => {
      clearApiKey(root)
      const overview = await buildOverview(orca, root)
      orca.panels.post('pm.changed', {})
      return overview
    })
  )

  orca.panels.handle(
    'pm.saveProjectSettings',
    wrap(
      async (input: {
        projectId: string
        path?: string
        name?: string
        patch: ProjectSettingsInput
      }) => {
        const patch = input.patch ?? {}
        const resolved = await resolveProjectForWrite(orca, root, input, {
          enabled: typeof patch.enabled === 'boolean' ? patch.enabled : false
        })
        const metaPatch: Partial<ProjectMeta> = {}
        if (typeof patch.enabled === 'boolean') metaPatch.enabled = patch.enabled
        if (patch.rulesOverride !== undefined) {
          metaPatch.rulesOverride =
            typeof patch.rulesOverride === 'string' && patch.rulesOverride.trim()
              ? patch.rulesOverride
              : null
        }
        if (patch.scheduleOverride !== undefined) {
          metaPatch.scheduleOverride = sanitizeScheduleOverride(patch.scheduleOverride)
        }
        if (patch.modelOverride !== undefined) {
          metaPatch.modelOverride = sanitizeModelOverride(patch.modelOverride)
        }
        if (patch.maxNotes !== undefined) {
          metaPatch.maxNotes = patch.maxNotes === null ? null : sanitizeMaxNotes(patch.maxNotes)
        }
        const meta =
          Object.keys(metaPatch).length > 0
            ? saveProjectMeta(resolved.meta.id, metaPatch, { root })
            : (getProjectMeta(resolved.meta.id, root) ?? resolved.meta)
        const detail = buildProjectDetail(orca, root, meta, true)
        orca.panels.post('pm.changed', { projectId: meta.id })
        return detail
      }
    )
  )

  orca.panels.handle(
    'pm.saveRules',
    wrap(
      async (input: {
        projectId?: string
        path?: string
        name?: string
        globalRules?: string
        projectRules?: string | null
      }) => {
        if (input?.globalRules !== undefined) {
          const rules = typeof input.globalRules === 'string' ? input.globalRules : ''
          saveConfig({ extractionRules: rules.trim() ? rules : DEFAULT_EXTRACTION_RULES }, root)
        }
        let meta: ProjectMeta | null = null
        if (input?.projectId) {
          const resolved = await resolveProjectForWrite(orca, root, {
            projectId: input.projectId,
            path: input.path,
            name: input.name
          })
          if (input.projectRules !== undefined) {
            meta = saveProjectMeta(
              resolved.meta.id,
              {
                rulesOverride:
                  typeof input.projectRules === 'string' && input.projectRules.trim()
                    ? input.projectRules
                    : null
              },
              { root }
            )
          } else {
            meta = resolved.meta
          }
        }
        orca.panels.post('pm.changed', input?.projectId ? { projectId: input.projectId } : {})
        return rulesResponse(meta ?? (input?.projectId ? getProjectMeta(input.projectId, root) : null), root)
      }
    )
  )

  orca.panels.handle(
    'pm.resetRules',
    wrap(async (input: { projectId?: string; path?: string; name?: string } | undefined) => {
      saveConfig({ extractionRules: DEFAULT_EXTRACTION_RULES }, root)
      let meta: ProjectMeta | null = null
      if (input?.projectId) {
        const resolved = await resolveProjectForWrite(orca, root, input)
        meta = saveProjectMeta(resolved.meta.id, { rulesOverride: null }, { root })
      }
      orca.panels.post('pm.changed', input?.projectId ? { projectId: input.projectId } : {})
      return rulesResponse(meta, root)
    })
  )

  orca.panels.handle(
    'pm.saveNote',
    wrap(
      async (input: {
        projectId: string
        path?: string
        name?: string
        note: Parameters<typeof saveNote>[1]
      }) => {
        const resolved = await resolveProjectForWrite(orca, root, input, { enabled: false })
        const result = saveNote(resolved.meta.id, input.note, { root })
        const detail = buildProjectDetail(orca, root, getProjectMeta(resolved.meta.id, root) ?? resolved.meta, true)
        orca.panels.post('pm.changed', { projectId: resolved.meta.id })
        return {
          note: toNoteView(result.note),
          created: result.created,
          commit: result.commit,
          detail
        }
      }
    )
  )

  orca.panels.handle(
    'pm.deleteNote',
    wrap(
      async (input: {
        projectId: string
        path?: string
        name?: string
        slug: string
        reject?: boolean
      }) => {
        const resolved = await resolveProjectForRead(orca, root, input)
        if (!resolved.stored) {
          throw hostError('invalid_params', 'Project has no stored memories yet')
        }
        const result = deleteNote(resolved.meta.id, input.slug, {
          root,
          reject: input.reject === true,
          reason: input.reject === true ? 'rejected' : 'manual',
          trigger: 'manual'
        })
        const detail = buildProjectDetail(orca, root, getProjectMeta(resolved.meta.id, root) ?? resolved.meta, true)
        orca.panels.post('pm.changed', { projectId: resolved.meta.id })
        return {
          deleted: result.deleted.slug,
          rejected: Boolean(result.rejected),
          commit: result.commit,
          detail
        }
      }
    )
  )

  orca.panels.handle(
    'pm.restoreTrash',
    wrap(
      async (input: {
        projectId: string
        path?: string
        name?: string
        trashId: string
      }) => {
        const resolved = await resolveProjectForRead(orca, root, input)
        if (!resolved.stored) {
          throw hostError('invalid_params', 'Project has no stored memories yet')
        }
        const trashId = typeof input?.trashId === 'string' ? input.trashId.trim() : ''
        if (!trashId) throw hostError('invalid_params', 'Trash id is required.')
        const result = restoreTrashNote(resolved.meta.id, trashId, root)
        const detail = buildProjectDetail(
          orca,
          root,
          getProjectMeta(resolved.meta.id, root) ?? resolved.meta,
          true
        )
        orca.panels.post('pm.changed', { projectId: resolved.meta.id })
        return {
          note: toNoteView(result.note),
          commit: result.commit,
          removedRejected: result.removedRejected,
          detail
        }
      }
    )
  )

  orca.panels.handle(
    'pm.purgeTrash',
    wrap(
      async (input: {
        projectId: string
        path?: string
        name?: string
        trashId: string
      }) => {
        const resolved = await resolveProjectForRead(orca, root, input)
        if (!resolved.stored) {
          throw hostError('invalid_params', 'Project has no stored memories yet')
        }
        const trashId = typeof input?.trashId === 'string' ? input.trashId.trim() : ''
        if (!trashId) throw hostError('invalid_params', 'Trash id is required.')
        const result = purgeTrashItem(resolved.meta.id, trashId, root)
        const detail = buildProjectDetail(
          orca,
          root,
          getProjectMeta(resolved.meta.id, root) ?? resolved.meta,
          true
        )
        if (result.removed) orca.panels.post('pm.changed', { projectId: resolved.meta.id })
        return { removed: result.removed, detail }
      }
    )
  )

  orca.panels.handle(
    'pm.deleteNotesBatch',
    wrap(async (input: DeleteNotesBatchInput): Promise<DeleteNotesBatchResponse> => {
      const { slugs, reject } = validateDeleteNotesBatchInput(input)
      const resolved = await resolveProjectForRead(orca, root, input)
      if (!resolved.stored) {
        throw hostError('invalid_params', 'Project has no stored memories yet')
      }
      const result = deleteNotesBatch(resolved.meta.id, slugs, { root, reject })
      const detail = buildProjectDetail(
        orca,
        root,
        getProjectMeta(resolved.meta.id, root) ?? resolved.meta,
        true
      )
      if (result.deletedCount > 0) {
        orca.panels.post('pm.changed', { projectId: resolved.meta.id })
      }
      return {
        requested: result.requested,
        deletedCount: result.deletedCount,
        missingSlugs: result.missingSlugs,
        commit: result.commit,
        detail
      }
    })
  )

  orca.panels.handle(
    'pm.restoreTrashBatch',
    wrap(async (input: RestoreTrashBatchInput): Promise<RestoreTrashBatchResponse> => {
      const selection = validateTrashBatchInput(input)
      const resolved = await resolveProjectForRead(orca, root, input)
      if (!resolved.stored) {
        throw hostError('invalid_params', 'Project has no stored memories yet')
      }
      const targetIds = selection.all
        ? listTrash(resolved.meta.id, root).map((entry) => entry.trashId)
        : selection.trashIds
      const result = restoreTrashBatch(resolved.meta.id, targetIds, { root })
      const detail = buildProjectDetail(
        orca,
        root,
        getProjectMeta(resolved.meta.id, root) ?? resolved.meta,
        true
      )
      if (result.restoredCount > 0) {
        orca.panels.post('pm.changed', { projectId: resolved.meta.id })
      }
      return {
        requested: result.requested,
        restoredCount: result.restoredCount,
        failedCount: result.failedCount,
        restoredSlugs: result.restoredSlugs,
        commit: result.commit,
        detail
      }
    })
  )

  orca.panels.handle(
    'pm.purgeTrashBatch',
    wrap(async (input: PurgeTrashBatchInput): Promise<PurgeTrashBatchResponse> => {
      const selection = validateTrashBatchInput(input)
      const resolved = await resolveProjectForRead(orca, root, input)
      if (!resolved.stored) {
        throw hostError('invalid_params', 'Project has no stored memories yet')
      }
      const result = purgeTrashBatch(resolved.meta.id, selection.trashIds, {
        root,
        all: selection.all
      })
      const detail = buildProjectDetail(
        orca,
        root,
        getProjectMeta(resolved.meta.id, root) ?? resolved.meta,
        true
      )
      if (result.removedCount > 0) {
        orca.panels.post('pm.changed', { projectId: resolved.meta.id })
      }
      return {
        requested: result.requested,
        removedCount: result.removedCount,
        detail
      }
    })
  )

  orca.panels.handle(
    'pm.getPromptBlock',
    wrap(async (input: { projectId: string; path?: string; name?: string; language?: string }) => {
      const resolved = await resolveProjectForRead(orca, root, input)
      return { block: buildPromptBlock(resolved.meta.id, root, { language: input.language }) }
    })
  )

  orca.panels.handle(
    'pm.consolidate',
    wrap(
      async (input: {
        projectId: string
        path?: string
        name?: string
        dryRun?: boolean
        auditExisting?: boolean
        trigger?: GlobalRunTrigger
      }): Promise<ConsolidateResult> => {
        const resolved = await resolveProjectForWrite(orca, root, input, { enabled: false })
        const rawTrigger = input?.trigger
        const trigger: GlobalRunTrigger =
          rawTrigger === 'scheduled' ||
          rawTrigger === 'catch-up' ||
          rawTrigger === 'debounce' ||
          rawTrigger === 'manual' ||
          rawTrigger === 'preview'
            ? rawTrigger
            : 'manual'
        const dryRun = input.dryRun === true
        const result = await enqueueProjectConsolidation(root, {
          projectId: resolved.meta.id,
          trigger,
          dryRun,
          auditExisting: typeof input.auditExisting === 'boolean' ? input.auditExisting : undefined,
          collectorContext: collectorContextFor(resolved.meta, lastOrcaSnapshot),
          coalesce: true
        })
        if (!input.dryRun) orca.panels.post('pm.changed', { projectId: resolved.meta.id })
        return result
      }
    )
  )

  orca.panels.handle(
    'pm.startConsolidate',
    wrap(
      async (input: {
        projectId: string
        path?: string
        name?: string
        dryRun?: boolean
        auditExisting?: boolean
        trigger?: GlobalRunTrigger
      }): Promise<ConsolidateJobView> => {
        const resolved = await resolveProjectForWrite(orca, root, input, { enabled: false })
        return startConsolidationJob(orca, root, resolved, input)
      }
    )
  )

  orca.panels.handle(
    'pm.getConsolidateJob',
    wrap(
      async (input: {
        projectId: string
        path?: string
        name?: string
        jobId?: string
      }): Promise<ConsolidateJobView | null> => {
        const rawId = typeof input?.projectId === 'string' ? input.projectId.trim() : ''
        if (!rawId) throw hostError('invalid_params', 'Project id is required')
        let projectId = rawId
        if (!getProjectMeta(projectId, root)) {
          const resolved = await resolveProjectForRead(orca, root, {
            projectId: rawId,
            path: input.path,
            name: input.name
          })
          projectId = resolved.meta.id
        }
        let job = loadConsolidateJob(projectId, root)
        if (!job) return null
        const expectedId = typeof input?.jobId === 'string' ? input.jobId.trim() : ''
        if (expectedId && job.jobId !== expectedId) return null
        if (job.status === 'running' && !activeConsolidationJobs.has(projectId)) {
          job = {
            ...job,
            status: 'failed',
            finishedAt: new Date().toISOString(),
            error: 'Consolidation job was interrupted before it finished.'
          }
          try {
            saveConsolidateJob(job, root)
          } catch {
            // Return the failed view even if it cannot be persisted.
          }
        }
        return job
      }
    )
  )

  orca.panels.handle(
    'pm.runs',
    wrap(async (input: RunsOverviewInput | undefined): Promise<RunsOverviewResponse> => {
      return buildRunsOverview({
        runs: loadGlobalRuns(root),
        config: loadConfig(root),
        projects: listStoredProjects(root),
        input: input ?? undefined,
        now: new Date()
      })
    })
  )

  orca.panels.handle(
    'pm.applyPlan',
    wrap(
      async (input: {
        projectId: string
        path?: string
        name?: string
        plan: ConsolidationActionPlan[]
        context?: ApplyPlanContext
      }) => {
        if (!Array.isArray(input?.plan) || input.plan.length === 0) {
          throw hostError('invalid_params', 'No applicable plan actions selected.')
        }
        const resolved = await resolveProjectForWrite(orca, root, input, { enabled: false })
        const result = await consolidationQueue.enqueue<ConsolidateResult>({
          projectId: resolved.meta.id,
          trigger: 'manual',
          priority: CONSOLIDATION_PRIORITY_MANUAL,
          // Applying a selected plan is a one-off write; never merge it into another pending run.
          coalesce: false,
          run: () =>
            applyConsolidationPlan({
              root,
              projectId: resolved.meta.id,
              plan: input.plan,
              context: input.context
            })
        })
        const detail = buildProjectDetail(
          orca,
          root,
          getProjectMeta(resolved.meta.id, root) ?? resolved.meta,
          true
        )
        orca.panels.post('pm.changed', { projectId: resolved.meta.id })
        return { result, detail }
      }
    )
  )

  orca.panels.handle(
    'pm.addRejected',
    wrap(
      async (input: {
        projectId: string
        path?: string
        name?: string
        title: string
        description?: string
      }) => {
        if (typeof input?.title !== 'string' || !input.title.trim()) {
          throw hostError('invalid_params', 'Title is required')
        }
        const resolved = await resolveProjectForWrite(orca, root, input, { enabled: false })
        const added = addRejected(
          resolved.meta.id,
          {
            title: input.title.trim(),
            description: typeof input.description === 'string' ? input.description : ''
          },
          { root, commit: true }
        )
        const detail = buildProjectDetail(
          orca,
          root,
          getProjectMeta(resolved.meta.id, root) ?? resolved.meta,
          true
        )
        orca.panels.post('pm.changed', { projectId: resolved.meta.id })
        return { rejected: added.entry, detail }
      }
    )
  )

  orca.panels.handle(
    'pm.commitDiff',
    wrap(async (input: { projectId: string; sha: string }) => {
      return getCommitDiff(input.projectId, input.sha, root)
    })
  )

  orca.panels.handle(
    'pm.rollback',
    wrap(async (input: { projectId: string; path?: string; name?: string; sha: string }) => {
      const resolved = await resolveProjectForRead(orca, root, input)
      if (!resolved.stored) {
        throw hostError('invalid_params', 'Project has no Git history yet')
      }
      const result = rollbackToCommit(resolved.meta.id, input.sha, { root })
      const detail = buildProjectDetail(orca, root, getProjectMeta(resolved.meta.id, root) ?? resolved.meta, true)
      orca.panels.post('pm.changed', { projectId: resolved.meta.id })
      return { commit: result.commit, restoredFiles: result.restoredFiles, detail }
    })
  )

  orca.panels.handle(
    'pm.sweep',
    wrap(async (input: { projectId: string; path?: string; name?: string }) => {
      const resolved = await resolveProjectForRead(orca, root, input)
      let removed: string[] = []
      let commit: string | null = null
      if (resolved.stored) {
        const result = sweepExpired(resolved.meta.id, new Date(), { root, commit: true })
        removed = result.removed.map((note) => note.slug)
        commit = result.commit
        if (removed.length > 0) orca.panels.post('pm.changed', { projectId: resolved.meta.id })
      }
      const detail = buildProjectDetail(orca, root, getProjectMeta(resolved.meta.id, root) ?? resolved.meta, resolved.stored)
      return { removed, commit, detail }
    })
  )

  orca.panels.handle(
    'pm.removeRejected',
    wrap(async (input: { projectId: string; path?: string; name?: string; id: string }) => {
      const resolved = await resolveProjectForRead(orca, root, input)
      if (!resolved.stored) {
        throw hostError('invalid_params', 'Project has no stored memories yet')
      }
      removeRejected(resolved.meta.id, input.id, { root, commit: true })
      const detail = buildProjectDetail(orca, root, getProjectMeta(resolved.meta.id, root) ?? resolved.meta, true)
      orca.panels.post('pm.changed', { projectId: resolved.meta.id })
      return detail
    })
  )

  orca.panels.handle(
    'pm.probeModels',
    wrap(async (input: { baseUrl?: string; apiKey?: string } | undefined) => {
      const config = loadConfig(root)
      const requestedBaseUrl =
        input?.baseUrl !== undefined ? input.baseUrl.trim() : config.execution.baseUrl
      const baseUrl = normalizeHttpBaseUrl(requestedBaseUrl)
      const explicitKey =
        input?.apiKey !== undefined && input.apiKey.trim() ? input.apiKey.trim() : ''
      const savedKey = getApiKey(root)
      const requestedOrigin = httpBaseUrlOrigin(baseUrl)
      const savedOrigin = httpBaseUrlOrigin(config.execution.baseUrl)
      const apiKey =
        explicitKey ||
        (savedKey && savedOrigin && requestedOrigin === savedOrigin ? savedKey : undefined)
      const gateways = await discoverLocalGateways({ baseUrl, apiKey })
      const preferred = baseUrl
        ? gateways.find((gateway) => gateway.baseUrl === baseUrl && gateway.models.length > 0)
        : undefined
      const chosen = preferred ?? gateways.find((gateway) => gateway.models.length > 0)
      const models = chosen?.models ?? []
      return {
        baseUrl: chosen?.baseUrl ?? baseUrl,
        models,
        gateways,
        ...(models.length === 0
          ? { error: 'No models found. Check the Base URL or start a local OpenAI-compatible gateway.' }
          : {})
      }
    })
  )

  orca.panels.handle(
    'pm.discoverAgents',
    wrap(async () => {
      return discoverAgentsAndModels({ timeoutMs: 25000 })
    })
  )

  orca.panels.handle(
    'pm.installCli',
    wrap(async () => {
      return installCliHelper(root)
    })
  )

  orca.panels.handle(
    'pm.search',
    wrap(async (input: SearchNotesInput): Promise<SearchNotesResponse> => {
      if (!input || typeof input !== 'object') {
        throw hostError('invalid_params', 'Search input is required')
      }
      const projectId = typeof input.projectId === 'string' ? input.projectId.trim() : ''
      if (!projectId) throw hostError('invalid_params', 'Project id is required')
      if (typeof input.query !== 'string' || !input.query.trim()) {
        throw hostError('invalid_params', 'Query is required')
      }
      let limit = 100
      if (input.limit !== undefined) {
        if (
          typeof input.limit !== 'number' ||
          !Number.isInteger(input.limit) ||
          input.limit < 1 ||
          input.limit > 500
        ) {
          throw hostError('invalid_params', 'limit must be an integer between 1 and 500')
        }
        limit = input.limit
      }
      if (input.includeHistory !== undefined && typeof input.includeHistory !== 'boolean') {
        throw hostError('invalid_params', 'includeHistory must be a boolean')
      }
      if (input.includeExpired !== undefined && typeof input.includeExpired !== 'boolean') {
        throw hostError('invalid_params', 'includeExpired must be a boolean')
      }
      const category = input.category === undefined ? 'all' : input.category
      if (
        category !== 'all' &&
        category !== 'reference' &&
        category !== 'convention' &&
        category !== 'temp'
      ) {
        throw hostError('invalid_params', 'category must be all, reference, convention or temp')
      }
      const resolvedId = await resolveProjectForPureRead(orca, root, {
        projectId,
        path: input.path,
        name: input.name
      })
      return searchProjectNotes(resolvedId, root, {
        query: input.query,
        limit,
        includeHistory: input.includeHistory === true,
        includeExpired: input.includeExpired === true,
        category
      })
    })
  )

  orca.panels.handle(
    'pm.getNote',
    wrap(async (input: GetNoteInput): Promise<GetNoteResult> => {
      if (!input || typeof input !== 'object') {
        throw hostError('invalid_params', 'Note input is required')
      }
      const projectId = typeof input.projectId === 'string' ? input.projectId.trim() : ''
      if (!projectId) throw hostError('invalid_params', 'Project id is required')
      if (typeof input.slug !== 'string' || !input.slug.trim()) {
        throw hostError('invalid_params', 'Slug is required')
      }
      const slug = input.slug.trim()
      if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(slug)) {
        throw hostError('invalid_params', 'invalid slug: must match /^[a-z0-9][a-z0-9-]{0,63}$/')
      }
      const resolvedId = await resolveProjectForPureRead(orca, root, {
        projectId,
        path: input.path,
        name: input.name
      })
      try {
        return readNoteBySlug(resolvedId, slug, root)
      } catch (error) {
        if (error instanceof MemoryError && error.code === 'NOTE_NOT_FOUND') {
          throw hostError('action_failed', error.message)
        }
        throw error
      }
    })
  )

  orca.commands.register('project-memory.open', () => {
    return 'Project Memory is in Orca\'s right sidebar. Open the Project Memory panel to manage memories.'
  })

  orca.commands.register('project-memory.consolidateNow', async (args) => {
    const input =
      args && typeof args === 'object'
        ? (args as { projectId?: string; dryRun?: boolean; auditExisting?: boolean })
        : {}
    try {
      const overview = await buildOverview(orca, root, input.projectId)
      const targetId = input.projectId ?? overview.selectedProjectId
      if (!targetId) {
        return 'Project Memory: no project selected. Open a project workspace or pick one in the panel.'
      }
      const resolved = await resolveProjectForWrite(orca, root, { projectId: targetId }, { enabled: false })
      const result = await enqueueProjectConsolidation(root, {
        projectId: resolved.meta.id,
        trigger: input.dryRun === true ? 'preview' : 'manual',
        dryRun: input.dryRun === true,
        auditExisting: typeof input.auditExisting === 'boolean' ? input.auditExisting : undefined,
        collectorContext: collectorContextFor(resolved.meta, lastOrcaSnapshot),
        coalesce: true
      })
      if (!input.dryRun) orca.panels.post('pm.changed', { projectId: resolved.meta.id })
      if (result.status === 'skipped') {
        return `Project Memory: nothing new to consolidate for ${resolved.meta.name}.`
      }
      const label = input.dryRun ? 'Preview' : 'Consolidated'
      return `${label} ${resolved.meta.name}: +${result.counts.added} added, ${result.counts.updated} updated, ${result.counts.deleted} deleted, ${result.counts.expired} expired, ${result.counts.skipped} skipped. ${result.summary}`.slice(
        0,
        2000
      )
    } catch (error) {
      return `Project Memory consolidation failed: ${asHostError(error).message}`
    }
  })

  schedulerHandle = startScheduler({
    loadConfig: () => loadConfig(root),
    loadProjects: () => listStoredProjects(root),
    getLastRunAt: (projectId: string) => {
      const watermark = loadWatermark(projectId, root)
      if (watermark.lastConsolidatedAt) return watermark.lastConsolidatedAt
      return getProjectMeta(projectId, root)?.lastConsolidatedAt ?? null
    },
    run: async (projectId: string, _slotAt: Date, trigger: 'scheduled' | 'catch-up') => {
      const snapshot = await refreshOrcaSnapshot(orca)
      const meta = getProjectMeta(projectId, root)
      // Enqueue and return immediately: the global queue keeps scheduled audits strictly
      // serialized across projects without holding the scheduler tick or realtime probe.
      let task: Promise<ConsolidateResult>
      try {
        task = enqueueProjectConsolidation(root, {
          projectId,
          trigger,
          collectorContext: meta ? collectorContextFor(meta, snapshot) : undefined,
          coalesce: true
        })
      } catch (error) {
        orca.log(
          `[scheduler] consolidation failed for ${projectId}: ${error instanceof Error ? error.message : String(error)}`
        )
        return
      }
      void task.then(
        (result) => {
          if (result.status === 'completed' || result.status === 'preview') {
            orca.panels.post('pm.changed', { projectId })
          }
        },
        (error) => {
          orca.log(
            `[scheduler] consolidation failed for ${projectId}: ${error instanceof Error ? error.message : String(error)}`
          )
        }
      )
    },
    realtimeProbe: (projects, config, now) => runRealtimeProbe(orca, root, projects, config, now),
    log: (message: string) => orca.log(`[scheduler] ${message}`)
  })
  schedulerHandle.start()
  void schedulerHandle.tick().catch((error) => {
    orca.log(`[scheduler] tick failed: ${error instanceof Error ? error.message : String(error)}`)
  })
}

export function deactivate(): void {
  if (schedulerHandle) {
    schedulerHandle.stop()
    schedulerHandle = null
  }
  consolidationQueue.deactivate()
}

export function getConsolidationQueueStats(): ConsolidationQueueStats {
  return consolidationQueue.getStats()
}
