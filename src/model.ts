// Shared, runtime-neutral types for Project Memory. No Node imports here: src/panel.tsx
// may import these as types in the Orca components runtime.

export type Category = 'reference' | 'convention' | 'temp'

export const CATEGORIES: readonly Category[] = ['reference', 'convention', 'temp']

export type ExecutionMode = 'openai-http' | 'agent-cli'

export type ScheduleFrequency = 'daily' | 'every-2-days' | 'weekly'

export type MissedRunPolicy = 'catch-up' | 'skip'

export interface RealtimeScheduleConfig {
  enabled: boolean
  minItems: number
  idleMinutes: number
  cooldownMinutes: number
}

export interface ScheduleConfig {
  enabled: boolean
  frequency: ScheduleFrequency
  /** Local time, 24-hour `HH:MM`. */
  timeOfDay: string
  /** 0 (Sunday) through 6 (Saturday); used by `weekly`. */
  weekday: number
  missedRunPolicy: MissedRunPolicy
  realtime?: RealtimeScheduleConfig
}

export interface ExecutionConfig {
  mode: ExecutionMode
  baseUrl: string
  model: string
  agent: string
  timeoutMs: number
  /** True when the user explicitly saved timeoutMs (allows 60s instead of legacy migration). */
  timeoutExplicit?: boolean
}

export const MIN_TIMEOUT_MS = 10_000
export const MAX_TIMEOUT_MS = 7_200_000
export const DEFAULT_TIMEOUT_MS = 120_000
export const LEGACY_DEFAULT_TIMEOUT_MS = 60_000

export const DEFAULT_MAX_NOTES = 0
export const MIN_MAX_NOTES = 20
export const MAX_MAX_NOTES = 1000
export const SOFT_NOTE_REMINDER_THRESHOLD = 80
export const TRASH_RETENTION_DAYS = 7
export const TRASH_RETENTION_MS = TRASH_RETENTION_DAYS * 86_400_000

export function isValidMaxNotes(value: unknown): value is number {
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) return false
  return value === 0 || (value >= MIN_MAX_NOTES && value <= MAX_MAX_NOTES)
}

export function normalizeMaxNotes(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return DEFAULT_MAX_NOTES
  return Math.min(MAX_MAX_NOTES, Math.max(MIN_MAX_NOTES, Math.trunc(value)))
}

export function resolveEffectiveMaxNotes(
  globalMaxNotes: unknown,
  projectMaxNotes: unknown
): number {
  if (typeof projectMaxNotes === 'number' && Number.isFinite(projectMaxNotes) && projectMaxNotes >= 0) {
    return normalizeMaxNotes(projectMaxNotes)
  }
  return normalizeMaxNotes(globalMaxNotes)
}

export interface NoteLimitSummary {
  activeCount: number
  maxNotes: number
  unlimited: boolean
  atLimit: boolean
  softWarning: boolean
  softWarningThreshold: number
}

export function evaluateNoteLimit(activeCount: unknown, maxNotes: unknown): NoteLimitSummary {
  const count =
    typeof activeCount === 'number' && Number.isFinite(activeCount) && activeCount > 0
      ? Math.floor(activeCount)
      : 0
  const limit = normalizeMaxNotes(maxNotes)
  const unlimited = limit === 0
  const atLimit = !unlimited && count >= limit
  const softWarning =
    count >= SOFT_NOTE_REMINDER_THRESHOLD && (unlimited || limit > SOFT_NOTE_REMINDER_THRESHOLD)
  return {
    activeCount: count,
    maxNotes: limit,
    unlimited,
    atLimit,
    softWarning,
    softWarningThreshold: SOFT_NOTE_REMINDER_THRESHOLD
  }
}

export function clampTimeoutMs(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return DEFAULT_TIMEOUT_MS
  return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.round(value)))
}

/**
 * Clamp a model/CLI timeout to the supported range. Unless `explicit` is set, the legacy 60s
 * default migrates to 120s; an explicit user-saved 60s is preserved.
 */
export function normalizeTimeoutMs(value: unknown, options?: { explicit?: boolean }): number {
  const rounded = clampTimeoutMs(value)
  if (options?.explicit === true) return rounded
  if (rounded === LEGACY_DEFAULT_TIMEOUT_MS) return DEFAULT_TIMEOUT_MS
  return rounded
}

export interface CollectorConfig {
  orcaDbPath?: string
  kimiHome?: string
  sessionDbPath?: string
  botsRoot?: string
}

export interface GlobalConfig {
  version: 1
  extractionRules: string
  execution: ExecutionConfig
  schedule: ScheduleConfig
  collector: CollectorConfig
  /** Max active notes per project; 0 means no hard cap (default 0). */
  maxNotes: number
  /** Automatic hard deletes during scheduled/catch-up audits (default true; false falls back to preview). */
  auditAutoDelete?: boolean
  updatedAt: string
}

export interface ProjectModelOverride {
  mode?: ExecutionMode
  baseUrl?: string
  model?: string
  agent?: string
  timeoutMs?: number
}

export interface ProjectScheduleOverride {
  enabled?: boolean
  frequency?: ScheduleFrequency
  timeOfDay?: string
  weekday?: number
  missedRunPolicy?: MissedRunPolicy
  realtime?: Partial<RealtimeScheduleConfig>
}

export interface ProjectMeta {
  id: string
  name: string
  path: string
  worktreePaths: string[]
  createdAt: string
  updatedAt: string
  enabled: boolean
  rulesOverride: string | null
  scheduleOverride: ProjectScheduleOverride | null
  modelOverride: ProjectModelOverride | null
  /** Project active-note limit override; null inherits the global maxNotes, 0 means unlimited. */
  maxNotes: number | null
  lastConsolidatedAt?: string | null
}

export type NoteSource = 'manual' | 'auto'

export interface Note {
  id: string
  slug: string
  title: string
  category: Category
  description: string
  updated: string
  expiresAt: string | null
  source: NoteSource
  why: string
  how: string
  content: string
  historyCount: number
}

export interface SaveNoteInput {
  id?: string
  slug?: string
  title: string
  category: Category
  description: string
  why: string
  how: string
  expiresAt?: string | null
  source?: NoteSource
}

export interface NoteView extends Note {
  expired: boolean
  bytes: number
  expiresInMs: number | null
}

export interface RejectedEntry {
  id: string
  title: string
  description: string
  titleFingerprint: string
  descriptionFingerprint: string
  rejectedAt: string
}

export interface TrashEntry {
  trashId: string
  id: string
  slug: string
  title: string
  description: string
  category: Category
  reason: string
  deletedAt: string
  expiresAt: string
  trigger: string
  content: string
}

export interface TrashEntryView extends TrashEntry {
  remainingDays: number
  expiresInMs: number
}

export interface TokenUsage {
  prompt: number
  completion: number
  total: number
}

// ---------------------------------------------------------------------------
// Global run history (cross-project runs.json) and effective project summaries

export type GlobalRunTrigger = 'scheduled' | 'catch-up' | 'debounce' | 'manual' | 'preview'

export type RunTrigger = GlobalRunTrigger

export type GlobalRunStatus = 'completed' | 'skipped' | 'preview' | 'error'

export type RunsRange = 'today' | '7d' | 'all'

export type RunTriggerFilter = 'all' | GlobalRunTrigger

export interface RunsOverviewInput {
  range?: RunsRange
  projectId?: string
  trigger?: RunTriggerFilter
}

export interface GlobalRunCounts {
  added: number
  updated: number
  deleted: number
  expired: number
  skipped: number
}

export interface GlobalRunRecord {
  id: string
  ranAt: string
  projectId: string
  projectName: string
  trigger: GlobalRunTrigger
  status: GlobalRunStatus
  mode: ExecutionMode
  model: string
  agent?: string
  durationMs: number
  collected: number
  tokens: TokenUsage | null
  counts: GlobalRunCounts
  commit?: string | null
  summary: string
  error?: string | null
  /** True when this run audited existing memories (including scheduled/audit-only runs). */
  auditExisting?: boolean
}

export interface RunsSummary {
  totalRuns: number
  apiCalls: number
  skippedZeroToken: number
  failedRuns: number
  tokens: TokenUsage
  cliUnmeasuredCalls: number
  avgDurationMs: number
}

export interface RunsScheduleStatus extends ScheduleConfig {
  enabledProjectCount: number
  nextRunAt: string | null
}

export interface ProjectRunsUsage {
  projectId: string
  projectName: string
  runs: number
  apiCalls: number
  skipped: number
  totalTokens: number
}

export interface RunsOverviewResponse {
  range: RunsRange
  summary: RunsSummary
  scheduleStatus: RunsScheduleStatus
  byProject: ProjectRunsUsage[]
  runs: GlobalRunRecord[]
}

export interface EffectiveModelSummary {
  inherited: boolean
  mode: ExecutionMode
  baseUrl: string
  model: string
  agent: string
  timeoutMs: number
}

export interface EffectiveScheduleSummary {
  inherited: boolean
  schedule: ScheduleConfig
}

export interface EffectiveRulesSummary {
  inherited: boolean
  hasOverride: boolean
}

export interface EffectiveLimitsSummary {
  inherited: boolean
  maxNotes: number
  softWarningThreshold: number
}

export interface ProjectEffectiveSummary {
  model: EffectiveModelSummary
  schedule: EffectiveScheduleSummary
  rules: EffectiveRulesSummary
  limits: EffectiveLimitsSummary
}

export interface RunRecord {
  at: string
  model: string
  mode?: ExecutionMode
  added: number
  updated: number
  deleted: number
  expired: number
  skipped?: number
  tokens: TokenUsage
  commit?: string | null
  summary?: string
  error?: string
  dryRun?: boolean
  skippedReason?: string
  auditExisting?: boolean
}

export interface SourceWatermarks {
  /** Lightweight signature of the Orca orchestration DB task/message state. */
  orcaTasks?: string
  /** Lightweight signature of matched Kimi session state files. */
  kimi?: string
  /** Lightweight signature of matched chat session activity. */
  sessionActivity?: string
}

export interface Watermark {
  lastConsolidatedAt: string | null
  lastCheckedAt?: string | null
  lastCommit?: string | null
  processedIds: string[]
  runs: RunRecord[]
  /** Last consumed `journal_chat_state.last_sequence` per chat session (optional for legacy files). */
  sessionWatermarks?: Record<string, number>
  sourceWatermarks?: SourceWatermarks
}

export interface WatermarkView {
  lastConsolidatedAt: string | null
  lastCommit: string | null
  processedCount: number
  runs: RunRecord[]
}

export interface GitCommitInfo {
  sha: string
  shortSha: string
  author: string
  date: string
  subject: string
}

export interface CommitDiffInfo {
  sha: string
  shortSha: string
  subject: string
  date: string
  stat: string
  diff: string
}

export interface CollectedItem {
  id: string
  source: 'orca' | 'kimi' | 'bot-chat' | 'project-chat'
  kind: 'task' | 'session' | 'turn'
  title: string
  /** First 400 characters of the Orca task spec. */
  specExcerpt?: string
  /** First 1200 characters of the worker_done conclusion. */
  conclusion?: string
  /** Compact text handed to the extraction model. */
  summary: string
  /** Owner prompt excerpt paired with the Bot conclusion for bot-chat turns. */
  text?: string
  occurredAt: string
  worktreePath?: string
}

export interface CollectResult {
  items: CollectedItem[]
  skipped: string[]
  totalBytes: number
  orcaDbPath?: string | null
  kimiSessionsDir?: string | null
  /** Chat sessions whose observed rows are fully accounted for; safe to persist as consumed. */
  sessionWatermarks?: Record<string, number>
  /** Non-chat source signatures that can be short-circuited once fully accounted for. */
  sourceWatermarks?: SourceWatermarks
}

export type ConsolidationActionType = 'add' | 'update' | 'delete' | 'noop'

export type ConsolidationActionStatus = 'apply' | 'skip' | 'noop' | 'applied'

export interface ConsolidationActionPlan {
  action: ConsolidationActionType
  status: ConsolidationActionStatus
  slug?: string
  title?: string
  category?: Category
  description?: string
  why?: string
  how?: string
  expiresAt?: string | null
  reason?: string
  targetSlug?: string
  commit?: string | null
}

export interface ConsolidationCounts {
  added: number
  updated: number
  deleted: number
  expired: number
  skipped: number
}

export interface ConsolidateResult {
  status: 'completed' | 'preview' | 'skipped'
  dryRun: boolean
  projectId: string
  projectName: string
  ranAt: string
  mode: ExecutionMode | null
  model: string
  collected: number
  actions: ConsolidationActionPlan[]
  summary: string
  tokens: TokenUsage
  counts: ConsolidationCounts
  commit?: string | null
  error?: string
  /** Collected item IDs behind this result, used when applying a preview without re-calling the model. */
  collectedIds?: string[]
  /** True when the model was asked to audit/tidy existing memories. */
  auditExisting?: boolean
  /** Stable preview identifier persisted for pending-review previews. */
  previewId?: string
}

export type ConsolidateJobStatus = 'running' | 'completed' | 'failed'

export interface ConsolidateJobRequest {
  dryRun?: boolean
  trigger?: GlobalRunTrigger
  auditExisting?: boolean
}

export interface ConsolidateJobView {
  jobId: string
  projectId: string
  status: ConsolidateJobStatus
  startedAt: string
  finishedAt?: string
  request?: ConsolidateJobRequest
  result?: ConsolidateResult
  error?: string
  previewId?: string
}

export interface ApplyPlanContext {
  ranAt?: string
  model?: string
  mode?: ExecutionMode | null
  tokens?: TokenUsage
  summary?: string
  collected?: number
  collectedIds?: string[]
  auditExisting?: boolean
}

export interface ApplyPlanResponse {
  result: ConsolidateResult
  detail: ProjectDetailResponse
}

export interface RejectSuggestionResponse {
  rejected: RejectedEntry
  detail: ProjectDetailResponse
}

export interface ClientConfig {
  execution: ExecutionConfig
  schedule: ScheduleConfig
  globalRules: string
  hasApiKey: boolean
  apiKeyMasked: string
  maxNotes: number
  root: string
  cliPath: string
}

export interface AgentCliInfo {
  id: string
  installed: boolean
  version?: string
  path?: string
}

export interface AgentModelGroup {
  agent: string
  models: string[]
}

export interface AgentDiscovery {
  agents: AgentCliInfo[]
  models: AgentModelGroup[]
  errors?: string[]
  discoveredAt?: string
}

export interface ProjectSummary {
  id: string
  name: string
  path: string
  enabled: boolean
  stored: boolean
  noteCount: number
  worktreePaths: string[]
  hasRulesOverride: boolean
  hasScheduleOverride: boolean
  hasModelOverride: boolean
  hasMaxNotesOverride: boolean
  lastConsolidatedAt: string | null
  source: 'orca' | 'stored' | 'both'
  /** Recoverable trash entries deleted within the last 7 days. */
  trash: TrashEntryView[]
  /** Effective model / schedule / rules for this project (inherited or overridden). */
  effective: ProjectEffectiveSummary
}

export interface OverviewResponse {
  config: ClientConfig
  projects: ProjectSummary[]
  selectedProjectId: string | null
  root: string
  agents: AgentCliInfo[]
  /** Detail for `selectedProjectId`, so the panel renders the first screen in one request. */
  detail?: ProjectDetailResponse | null
}

export interface LinkedBotSummary {
  name: string
  folderPath: string
}

export interface ProjectDetailResponse {
  project: ProjectMeta
  stored: boolean
  notes: NoteView[]
  index: string
  rejected: RejectedEntry[]
  watermark: WatermarkView
  history: GitCommitInfo[]
  consolidating: boolean
  effectiveRules: string
  cliPath: string
  /** Effective model / schedule / rules / limits for this project (inherited or overridden). */
  effective: ProjectEffectiveSummary
  /** Non-blocking soft reminder and hard-limit state for this project's active notes. */
  noteLimit: NoteLimitSummary
  /** Recoverable trash entries deleted within the last 7 days. */
  trash: TrashEntryView[]
  /** Orca Bots automatically linked to this project as owner-decision sources. */
  linkedBots: LinkedBotSummary[]
}

export interface SaveNoteResponse {
  note: NoteView
  created: boolean
  commit: string | null
  detail: ProjectDetailResponse
}

export interface DeleteNoteResponse {
  deleted: string
  rejected: boolean
  commit: string | null
  detail: ProjectDetailResponse
}

export interface RestoreTrashResponse {
  note: NoteView
  commit: string | null
  removedRejected: number
  detail: ProjectDetailResponse
}

export interface PurgeTrashResponse {
  removed: boolean
  detail: ProjectDetailResponse
}

export interface GlobalSettingsInput {
  execution?: Partial<ExecutionConfig>
  schedule?: Partial<ScheduleConfig>
  apiKey?: string | null
  maxNotes?: number
  auditAutoDelete?: boolean
}

export interface ProjectSettingsInput {
  enabled?: boolean
  rulesOverride?: string | null
  scheduleOverride?: ProjectScheduleOverride | null
  modelOverride?: ProjectModelOverride | null
  maxNotes?: number | null
}

export interface ProbeModelsResponse {
  baseUrl: string
  models: string[]
  gateways: { baseUrl: string; models: string[] }[]
  error?: string
}

export interface RulesResponse {
  globalRules: string
  projectRules: string | null
  defaultRules: string
}

export interface RollbackResponse {
  commit: string | null
  restoredFiles: string[]
  detail: ProjectDetailResponse
}

export interface SweepResponse {
  removed: string[]
  commit: string | null
  detail: ProjectDetailResponse
}

export interface PromptBlockResponse {
  block: string
}

export interface InstallCliResponse {
  path: string
  installed: boolean
}

export interface SearchNotesInput {
  projectId: string
  path?: string
  name?: string
  query: string
  limit?: number
  includeHistory?: boolean
  includeExpired?: boolean
  category?: 'all' | 'reference' | 'convention' | 'temp'
}

export interface SearchResultItem {
  slug: string
  title: string
  category: string
  score: number
  snippet: string
  expiresAt: string | null
  updated: string
  matchedIn?: 'current' | 'both' | 'history'
}

export interface SearchNotesResponse {
  items: SearchResultItem[]
  total: number
  expiredHidden: number
}

export interface GetNoteInput {
  projectId: string
  path?: string
  name?: string
  slug: string
}

export interface GetNoteResult {
  slug: string
  title: string
  category: string
  description: string
  updated: string
  expiresAt: string | null
  why: string
  how: string
  content: string
  expired: boolean
}

export interface DeleteNotesBatchInput {
  projectId: string
  path?: string
  name?: string
  slugs: string[]
  reject?: boolean
}

export interface DeleteNotesBatchResponse {
  requested: number
  deletedCount: number
  missingSlugs: string[]
  commit: string | null
  detail: ProjectDetailResponse
}

export interface RestoreTrashBatchInput {
  projectId: string
  path?: string
  name?: string
  trashIds?: string[]
  all?: boolean
}

export interface RestoreTrashBatchResponse {
  requested: number
  restoredCount: number
  failedCount: number
  restoredSlugs: string[]
  commit: string | null
  detail: ProjectDetailResponse
}

export interface PurgeTrashBatchInput {
  projectId: string
  path?: string
  name?: string
  trashIds?: string[]
  all?: boolean
}

export interface PurgeTrashBatchResponse {
  requested: number
  removedCount: number
  detail: ProjectDetailResponse
}
