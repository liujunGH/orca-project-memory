// Offline consolidation engine for Project Memory.
// Collects incremental work items, asks the configured model (OpenAI-compatible HTTP endpoint or
// a local agent CLI) for a strict JSON change plan, validates and applies it to the note store,
// then sweeps expired notes and commits the result. Node built-ins only.
import { execFile, spawn } from 'node:child_process'
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as path from 'node:path'
import type {
  AgentCliInfo,
  AgentDiscovery,
  AgentModelGroup,
  ApplyPlanContext,
  Category,
  CollectedItem,
  CollectResult,
  ConsolidateJobView,
  ConsolidateResult,
  ConsolidationActionPlan,
  ConsolidationActionType,
  ConsolidationCounts,
  ExecutionConfig,
  ExecutionMode,
  GlobalConfig,
  GlobalRunRecord,
  GlobalRunTrigger,
  Note,
  ProjectMeta,
  RejectedEntry,
  RunRecord,
  SourceWatermarks,
  TokenUsage
} from './model'
import { DEFAULT_EXTRACTION_RULES } from './rules'
import {
  normalizeMaxNotes,
  normalizeTimeoutMs,
  resolveEffectiveMaxNotes
} from './model'
import { collectIncrementalIsolated } from './collector-runner'
import type { CollectInput } from './collector'
import {
  MemoryError,
  appendGlobalRun,
  buildNoteFile,
  clearConsolidateJob,
  commitProject,
  containsSecret,
  deleteNote,
  getApiKey,
  getNote,
  getProjectDir,
  getProjectMeta,
  getRejected,
  httpBaseUrlOrigin,
  isRejectedCandidate,
  listNotes,
  loadConfig,
  loadWatermark,
  maybeCompactGitRepo,
  normalizeHttpBaseUrl,
  purgeExpiredTrash,
  rebuildIndex,
  resolveRoot,
  saveConsolidateJob,
  saveNote,
  slugifyTitle,
  sweepExpired,
  updateWatermark
} from './store'

export interface ConsolidateInput {
  projectId: string
  root?: string
  dryRun?: boolean
  /** Audit and tidy existing memories (deletes polluted notes, merges duplicates, fixes stale entries). */
  auditExisting?: boolean
  /** Who triggered this run; ignored for dry runs (always recorded as preview). */
  trigger?: GlobalRunTrigger
  now?: Date
  /** Test overrides; production reads all of these from store/global config. */
  config?: GlobalConfig
  projectMeta?: ProjectMeta
  apiKey?: string | null
  executionOverride?: Partial<ExecutionConfig>
  fetchImpl?: typeof fetch
  collectImpl?: (input: CollectInput) => Promise<CollectResult>
  /** Collection result from a realtime probe, reused to avoid scanning the databases twice. */
  precollected?: CollectResult
  collectorContext?: CollectorContext
  /**
   * Keep the persisted consolidate job file untouched on completion so the async job runner
   * can atomically overwrite it with the finished record instead of briefly clearing it.
   */
  keepJob?: boolean
  agentRunner?: AgentCliRunner
  signal?: AbortSignal
}

export interface CollectorContext {
  workspaces?: unknown
  orcaRepoId?: string
  sessionDbPath?: string
  botsRoot?: string
}

export interface AgentCliRunner {
  run(input: {
    command: string
    args: string[]
    stdin?: string
    /** True when the prompt is passed as a command-line argument (e.g. opencode). */
    promptInArgs?: boolean
    timeoutMs?: number
    cwd?: string
  }): Promise<{ stdout: string; stderr?: string; code?: number }>
}

export interface RawModelAction {
  action?: string
  slug?: string
  targetSlug?: string
  title?: string
  category?: string
  description?: string
  why?: string
  how?: string
  expiresAt?: string | null
  reason?: string
}

// ---------------------------------------------------------------------------
// Constants and small helpers

const CLI_AGENTS = ['kimi', 'codex', 'opencode'] as const
const DEFAULT_GATEWAY_URLS = ['http://127.0.0.1:3425/v1', 'http://127.0.0.1:11434/v1']

const MAX_ACTION_COUNT = 200
const MAX_NOTE_BYTES = 16384
const MAX_TITLE_LENGTH = 200
const MAX_DESCRIPTION_LENGTH = 500
const MAX_MERGE_GROUPS = 20
const MAX_MERGE_GROUP_NOTES = 8
const AUDIT_INDEX_DESCRIPTION_MAX = 160

export const AUDIT_RECENT_NOTE_PROTECTION_MS = 3 * 86_400_000

function isTempNoteProtectedFromDelete(note: Note, now: Date): boolean {
  return note.category === 'temp' && !isNoteExpired(note, now)
}

function isRecentNoteProtectedFromDelete(note: Note, now: Date): boolean {
  const updatedMs = Date.parse(note.updated)
  if (!Number.isFinite(updatedMs)) return true
  return now.getTime() - updatedMs <= AUDIT_RECENT_NOTE_PROTECTION_MS
}

const PROBE_TIMEOUT_MS = 5000
const DEFAULT_GATEWAY_TIMEOUT_MS = 2500
const DEFAULT_DISCOVERY_TIMEOUT_MS = 20000

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/
const AGENT_MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,127}$/
const MAX_TEXT_ECHO = 60

// In-process mutex: one consolidation per project at a time (dry runs included).
const consolidatingProjects = new Set<string>()

export function isConsolidating(projectId: string): boolean {
  return typeof projectId === 'string' && consolidatingProjects.has(projectId)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}

function singleLine(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
}

function truncateText(value: unknown, max: number): string {
  const text = typeof value === 'string' ? value : ''
  if (text.length <= max) return text
  const limit = Math.max(0, max - 1)
  return `${text.slice(0, limit).trimEnd()}…`
}

function shorten(text: string, max: number): string {
  const value = typeof text === 'string' ? text : String(text ?? '')
  if (value.length <= max) return value
  return value.slice(0, Math.max(0, max)).trimEnd()
}

function scrubKey(text: string, key: string): string {
  if (!text) return ''
  if (!key) return text
  return text.split(key).join('***')
}

function emptyTokens(): TokenUsage {
  return { prompt: 0, completion: 0, total: 0 }
}

function addTokens(left: TokenUsage, right: TokenUsage): TokenUsage {
  return {
    prompt: left.prompt + right.prompt,
    completion: left.completion + right.completion,
    total: left.total + right.total
  }
}

function formatAuditThinIndexLine(note: Note): string {
  return `- slug: ${note.slug} | category: ${note.category} | title: ${singleLine(
    note.title
  )} | description: ${singleLine(
    truncateText(note.description, AUDIT_INDEX_DESCRIPTION_MAX)
  )} | expiresAt: ${note.expiresAt ?? 'null'}`
}

function resolveNow(value?: Date): Date {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value
  return new Date()
}

function resolveRules(config: GlobalConfig, meta: ProjectMeta): string {
  const override = typeof meta?.rulesOverride === 'string' ? meta.rulesOverride : ''
  if (override.trim()) return override
  const globalRules = typeof config?.extractionRules === 'string' ? config.extractionRules : ''
  if (globalRules.trim()) return globalRules
  return DEFAULT_EXTRACTION_RULES
}

// ---------------------------------------------------------------------------
// Execution config resolution

function pickExecutionMode(value: unknown): ExecutionMode | null {
  return value === 'openai-http' || value === 'agent-cli' ? value : null
}

function clampTimeoutMs(value: unknown, options?: { explicit?: boolean }): number {
  return normalizeTimeoutMs(value, options)
}

export function resolveExecution(
  config: GlobalConfig,
  meta: ProjectMeta,
  override?: Partial<ExecutionConfig> | null
): ExecutionConfig {
  const base = isRecord(config?.execution) ? (config.execution as unknown as Record<string, unknown>) : {}
  let mode: ExecutionMode = 'openai-http'
  if (base.mode !== undefined && base.mode !== null) {
    const picked = pickExecutionMode(base.mode)
    if (!picked) throw new MemoryError('INVALID_INPUT', `Unsupported execution mode: ${String(base.mode)}`)
    mode = picked
  }
  let baseUrl = typeof base.baseUrl === 'string' ? base.baseUrl.trim() : ''
  let model = typeof base.model === 'string' ? base.model.trim() : ''
  let agent = typeof base.agent === 'string' ? base.agent.trim() : ''
  let timeoutMs = clampTimeoutMs(base.timeoutMs, { explicit: base.timeoutExplicit === true })

  const sources: unknown[] = [meta?.modelOverride, override]
  for (const source of sources) {
    if (!isRecord(source)) continue
    if (source.mode !== undefined && source.mode !== null) {
      const picked = pickExecutionMode(source.mode)
      if (!picked) throw new MemoryError('INVALID_INPUT', `Unsupported execution mode: ${String(source.mode)}`)
      mode = picked
    }
    if (typeof source.baseUrl === 'string') baseUrl = source.baseUrl.trim()
    if (typeof source.model === 'string') model = source.model.trim()
    if (typeof source.agent === 'string') agent = source.agent.trim()
    if (typeof source.timeoutMs === 'number' && Number.isFinite(source.timeoutMs)) {
      timeoutMs = clampTimeoutMs(source.timeoutMs, { explicit: true })
    }
  }
  return { mode, baseUrl, model, agent, timeoutMs }
}

export function effectiveModelLabel(eff: ExecutionConfig): string {
  if (eff.mode === 'agent-cli') {
    return `${eff.agent}/${eff.model || 'default'}`
  }
  return eff.model || 'unset'
}

// ---------------------------------------------------------------------------
// Token usage

function asCount(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return Math.max(0, Math.trunc(value))
}

function firstCount(record: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const value = asCount(record[key])
    if (value !== null) return value
  }
  return null
}

export function extractUsage(payload: unknown): TokenUsage {
  const record = isRecord(payload) ? payload : {}
  const usage = isRecord(record.usage) ? record.usage : record
  const prompt =
    firstCount(usage, ['prompt_tokens', 'input_tokens', 'promptTokens', 'inputTokens']) ?? 0
  const completion =
    firstCount(usage, ['completion_tokens', 'output_tokens', 'completionTokens', 'outputTokens']) ?? 0
  const totalRaw = firstCount(usage, ['total_tokens', 'totalTokens'])
  const total = totalRaw === null ? prompt + completion : totalRaw
  return { prompt, completion, total }
}

// ---------------------------------------------------------------------------
// Prompts

export function buildSystemPrompt(
  rules: string,
  context: {
    existing: Note[]
    rejected: RejectedEntry[]
    now: Date
    maxNotes: number
    maxNoteBytes: number
    auditExisting?: boolean
  }
): string {
  const ruleText = typeof rules === 'string' && rules.trim() ? rules.trim() : DEFAULT_EXTRACTION_RULES
  const existing = Array.isArray(context?.existing) ? context.existing : []
  const rejected = Array.isArray(context?.rejected) ? context.rejected : []
  const auditExisting = context?.auditExisting === true
  const now =
    context?.now instanceof Date && Number.isFinite(context.now.getTime()) ? context.now : new Date()
  const maxNotes =
    typeof context?.maxNotes === 'number' && Number.isFinite(context.maxNotes) && context.maxNotes >= 0
      ? normalizeMaxNotes(context.maxNotes)
      : 0
  const maxNoteBytes =
    typeof context?.maxNoteBytes === 'number' &&
    Number.isFinite(context.maxNoteBytes) &&
    context.maxNoteBytes > 0
      ? Math.trunc(context.maxNoteBytes)
      : MAX_NOTE_BYTES

  const lines: string[] = []
  lines.push(ruleText)
  lines.push('')

  if (auditExisting) {
    lines.push('== Output contract (strict) ==')
    lines.push(
      'Return exactly one valid JSON object and nothing else: no Markdown, no code fences, no commentary.'
    )
    lines.push(
      'Shape: {"summary": string, "deletes": [{"slug": string, "reason": string}], "mergeGroups": [{"targetSlug": string, "sourceSlugs": string[], "goal": string}]}'
    )
    lines.push(
      '- deletes: existing slugs that must be removed. Each delete needs a non-empty reason explaining why it is a source/SQL/config/doc single-point detail, a one-off bug-fix log, a polluted note, or a redundant fragment.'
    )
    lines.push(
      '- mergeGroups: group 2-8 related existing notes (one canonical targetSlug plus 1-7 sourceSlugs) for a later local merge stage. goal describes the merged high-level module topic and what to keep.'
    )
    lines.push(
      '- This is the global planning stage: never output note bodies (no title/description/why/how, no actions array). A separate stage merges each group.'
    )
    lines.push(
      '- Every slug may appear only once across deletes and mergeGroups. targetSlug and sourceSlugs must be real existing slugs.'
    )
    lines.push(
      '- If every existing note is healthy and nothing violates the rules, return {"summary":"...","deletes":[],"mergeGroups":[]}.'
    )
    lines.push(
      maxNotes > 0
        ? `- Limits: at most ${maxNotes} active notes in total and at most ${maxNoteBytes} UTF-8 bytes per note.`
        : `- Limits: no hard cap on active notes (0 = unlimited); keep the index deduplicated and at most ${maxNoteBytes} UTF-8 bytes per note.`
    )
    lines.push(`Current time: ${now.toISOString()}`)
    lines.push('')
    lines.push(
      `Existing notes thin index (${existing.length})${existing.length === 0 ? ': (none)' : ':'}`
    )
    for (const note of existing) {
      lines.push(formatAuditThinIndexLine(note))
    }
    lines.push('')
    lines.push('== Existing memory audit mode (auditExisting=true) ==')
    lines.push(
      'Audit ALL existing notes above against the extraction rules and admission gate, even when there are no new work items:'
    )
    lines.push(
      '- DELETE (deletes with the existing slug and a non-empty reason) every note that violates the admission gate:'
    )
    lines.push(
      "  (1) single-point details that source code, SQL, config or docs already answer — a single metric/formula/threshold, a single column's color/header/blank/style, a single button's normal business logic, a single API field add/remove, or a one-off bug-fix log;"
    )
    lines.push(
      '  (2) polluted notes bundled with dates, acceptance batches, Lane numbers, specific test ticket IDs (e.g. OP..., EXP..., FC..., TC-...), artifact/report paths, one-off acceptance reports or statistics, transient environment snapshots, or secrets;'
    )
    lines.push('  (3) redundant old notes already merged into a module-level high-level topic.')
    lines.push(
      '- MERGE duplicate or overlapping topics across the whole library into mergeGroups: pick one canonical targetSlug and list the redundant slugs in sourceSlugs (2-8 notes per group).'
    )
    lines.push(
      '- Every delete goes to the 7-day trash and can be restored; clean up all violating single-point fragments and redundant notes in one run. Never delete unexpired temp notes; in this explicit audit mode notes added/updated within the last 3 days may also be deleted when they clearly violate the extraction rules. Every delete needs a non-empty reason.'
    )
    return lines.join('\n')
  }

  lines.push('== Output contract (strict) ==')
  lines.push(
    'Return exactly one valid JSON object and nothing else: no Markdown, no code fences, no commentary.'
  )
  lines.push('Shape: {"summary": string, "actions": Action[]}')
  lines.push(
    'Action fields: action ("add" | "update" | "delete" | "noop"), slug (for add: required semantic English kebab-case id using lowercase letters, digits and hyphens, e.g. sql-execution-boundary or uat-nacos-sync-rule; for update/delete: target existing note slug), title, category ("reference" | "convention" | "temp"), description, why, how, expiresAt (ISO 8601 string or null), reason.'
  )
  lines.push(
    '- add: slug (semantic English kebab-case), title, category, description, why and how are required; use expiresAt for temp notes.'
  )
  lines.push('- update: set slug to an existing note slug; include only the fields that change.')
  lines.push(
    '- delete: allowed when an existing note is obsolete, contradicted, superseded or a redundant duplicate merged into another note; set slug to an existing note slug and include a non-empty reason. Never delete unexpired temp notes or notes added/updated within the last 3 days; every delete goes to the 7-day trash and stays recoverable.'
  )
  lines.push(
    '- noop: use when nothing new is worth saving; explain why in reason. Most routine coding, single-feature and bug-fix rounds should return noop. Prefer noop or update (merge into an existing slug) over adding new notes.'
  )
  lines.push(
    maxNotes > 0
      ? `- Limits: at most ${maxNotes} active notes in total and at most ${maxNoteBytes} UTF-8 bytes per note.`
      : `- Limits: no hard cap on active notes (0 = unlimited); keep the index deduplicated and at most ${maxNoteBytes} UTF-8 bytes per note.`
  )
  lines.push('- Never include secrets, tokens, passwords, cookies or private keys.')
  lines.push(`Current time: ${now.toISOString()}`)
  lines.push('')
  lines.push(`Existing notes (${existing.length})${existing.length === 0 ? ': (none)' : ':'}`)
  for (const note of existing) {
    lines.push(
      `- slug: ${note.slug} | category: ${note.category} | title: ${singleLine(note.title)} | description: ${singleLine(
        truncateText(note.description, 240)
      )} | expiresAt: ${note.expiresAt ?? 'null'} | why: ${singleLine(
        truncateText(note.why, 400)
      )} | how: ${singleLine(truncateText(note.how, 400))}`
    )
  }
  lines.push('')
  lines.push('== Bidirectional maintenance ==')
  lines.push(
    '- Prefer noop or update (merge into an existing slug); most incremental rounds should return noop when there is no cross-task pitfall-prevention value.'
  )
  lines.push(
    '- Delete an existing note only when it is obsolete, contradicted, superseded or a redundant duplicate merged into another note; include a non-empty reason. Deleted notes go to the 7-day trash and can be restored.'
  )
  lines.push('')
  lines.push(
    `Rejected entries (never re-add or paraphrase) (${rejected.length})${
      rejected.length === 0 ? ': (none)' : ':'
    }`
  )
  for (const entry of rejected) {
    lines.push(
      `- title: ${singleLine(truncateText(entry.title, 160))} | description: ${singleLine(
        truncateText(entry.description, 200)
      )}`
    )
  }
  return lines.join('\n')
}

function buildUserContent(
  items: CollectedItem[],
  now: Date,
  projectName: string,
  options?: { auditExisting?: boolean; existingCount?: number }
): string {
  const auditExisting = options?.auditExisting === true
  const existingCount =
    typeof options?.existingCount === 'number' &&
    Number.isFinite(options.existingCount) &&
    options.existingCount > 0
      ? Math.trunc(options.existingCount)
      : 0
  const lines: string[] = []
  lines.push(`Current time: ${now.toISOString()}`)
  lines.push(`Project: ${singleLine(projectName)}`)
  if (auditExisting) {
    lines.push('Mode: existing-memory audit (auditExisting=true)')
    lines.push(`Existing notes under audit: ${existingCount}`)
    lines.push('')
    lines.push(
      'Audit the existing notes thin index in the system prompt using the extraction rules and admission gate:'
    )
    lines.push(
      '- Delete polluted notes and source/SQL/config/doc single-point details (a single formula, column color/header/blank/style, button logic, one-off bug-fix logs, acceptance reports/statistics or transient snapshots) with a non-empty reason; merge duplicates and redundant fragments into canonical mergeGroups.'
    )
    lines.push(
      '- This is the global planning stage: return only summary, deletes and mergeGroups (2-8 notes per group); never output note bodies or actions.'
    )
    lines.push(
      '- Never delete unexpired temp notes. If all existing notes are healthy, return empty deletes and mergeGroups.'
    )
    lines.push('')
    lines.push('Return ONLY the single JSON planning object.')
    return lines.join('\n')
  }
  lines.push(`New work items: ${items.length}`)
  const budgetChars = 60_000
  let used = lines.join('\n').length
  for (let index = 0; index < items.length; index++) {
    const item = items[index]
    if (!item || typeof item !== 'object') continue
    const block: string[] = []
    block.push(`${index + 1}. id: ${singleLine(String(item.id ?? ''))}`)
    const meta = [
      `source: ${singleLine(String(item.source ?? ''))}`,
      `kind: ${singleLine(String(item.kind ?? ''))}`
    ]
    if (typeof item.occurredAt === 'string' && item.occurredAt) {
      meta.push(`occurredAt: ${singleLine(item.occurredAt)}`)
    }
    block.push(`   ${meta.join(' | ')}`)
    if (typeof item.title === 'string' && item.title.trim()) {
      block.push(`   title: ${singleLine(truncateText(item.title, 300))}`)
    }
    if (typeof item.specExcerpt === 'string' && item.specExcerpt.trim()) {
      block.push(`   specExcerpt: ${truncateText(item.specExcerpt, 800)}`)
    }
    if (typeof item.conclusion === 'string' && item.conclusion.trim()) {
      block.push(`   conclusion: ${truncateText(item.conclusion, 2400)}`)
    }
    if (typeof item.summary === 'string' && item.summary.trim()) {
      block.push(`   summary: ${truncateText(item.summary, 2400)}`)
    }
    const text = block.join('\n')
    if (used + text.length > budgetChars) {
      lines.push(`(${items.length - index} more work item(s) omitted for size.)`)
      break
    }
    lines.push(text)
    used += text.length + 1
  }
  lines.push('')
  lines.push(
    'Review the existing notes listed in the system prompt as well: prefer noop or update (merge into an existing slug); delete an existing note only when it is obsolete, contradicted, superseded or a redundant duplicate, with a non-empty reason (deleted notes go to the 7-day trash).'
  )
  lines.push('')
  lines.push('Return ONLY a single JSON object with this shape:')
  lines.push(
    '{"summary":"one short sentence","actions":[{"action":"add|update|delete|noop","slug":"semantic-english-kebab-slug-for-add-or-existing-slug-for-update-delete","title":"...","category":"reference|convention|temp","description":"...","why":"...","how":"...","expiresAt":"ISO 8601 or null","reason":"..."}]}'
  )
  lines.push(
    'Use "noop" when nothing in these items is worth saving; that is the normal outcome for routine work. Do not include any text outside the JSON object.'
  )
  return lines.join('\n')
}

function buildMergeSystemPrompt(
  rules: string,
  context: { targetSlug: string; goal: string; now: Date; maxNoteBytes: number }
): string {
  const ruleText = typeof rules === 'string' && rules.trim() ? rules.trim() : DEFAULT_EXTRACTION_RULES
  const now =
    context?.now instanceof Date && Number.isFinite(context.now.getTime()) ? context.now : new Date()
  const maxNoteBytes =
    typeof context?.maxNoteBytes === 'number' &&
    Number.isFinite(context.maxNoteBytes) &&
    context.maxNoteBytes > 0
      ? Math.trunc(context.maxNoteBytes)
      : MAX_NOTE_BYTES
  const targetSlug = singleLine(context?.targetSlug)
  const goal = singleLine(context?.goal)
  const lines: string[] = []
  lines.push(ruleText)
  lines.push('')
  lines.push('== Merge output contract (strict) ==')
  lines.push(
    'Return exactly one valid JSON object and nothing else: no Markdown, no code fences, no commentary.'
  )
  lines.push(
    `Shape: {"action":"update","slug":"${targetSlug}","title":string,"category":"reference"|"convention"|"temp","description":string,"why":string,"how":string,"expiresAt":string|null,"reason":string}`
  )
  lines.push(`- action must be "update" and slug must stay "${targetSlug}".`)
  lines.push(
    '- Merge every note in this group into ONE concise, deduplicated canonical note: keep cross-task pitfall-prevention hard-won knowledge, remove overlaps, and strip single-point details that source/SQL/config/docs already answer.'
  )
  lines.push(
    `- Keep title concise, description as one sentence, why explaining the concrete failure and how explaining how to apply; the rendered note must stay within ${maxNoteBytes} UTF-8 bytes.`
  )
  lines.push(
    '- category "temp" requires an ISO 8601 expiresAt; for reference/convention set expiresAt to null.'
  )
  lines.push('- Never include secrets, tokens, passwords, cookies or private keys.')
  lines.push(`Current time: ${now.toISOString()}`)
  lines.push(`Canonical target slug: ${targetSlug}`)
  lines.push(`Merge goal: ${goal || '(no goal provided)'}`)
  return lines.join('\n')
}

function buildMergeUserContent(input: {
  projectName: string
  targetSlug: string
  goal: string
  notes: Note[]
}): string {
  const notes = Array.isArray(input.notes) ? input.notes : []
  const lines: string[] = []
  lines.push(`Project: ${singleLine(input.projectName)}`)
  lines.push(`Canonical target slug: ${singleLine(input.targetSlug)}`)
  lines.push(`Merge goal: ${singleLine(input.goal) || '(no goal provided)'}`)
  lines.push(`Notes in this merge group: ${notes.length}`)
  for (const note of notes) {
    lines.push('')
    lines.push(
      `=== slug: ${note.slug} | category: ${note.category} | title: ${singleLine(
        note.title
      )} | expiresAt: ${note.expiresAt ?? 'null'} ===`
    )
    lines.push(`description: ${note.description}`)
    lines.push(`why: ${note.why}`)
    lines.push(`how: ${note.how}`)
  }
  lines.push('')
  lines.push(
    `Return ONLY the single JSON update object for slug "${singleLine(
      input.targetSlug
    )}" with the merged title, category, description, why, how, expiresAt and reason.`
  )
  return lines.join('\n')
}

// ---------------------------------------------------------------------------
// Model output parsing

function tryParseJson(text: string): { ok: true; value: unknown } | { ok: false; error: string } {
  try {
    return { ok: true, value: JSON.parse(text) as unknown }
  } catch (error) {
    return { ok: false, error: errorText(error) }
  }
}

function balancedJsonSlice(text: string, start: number): string | null {
  const opener = text[start]
  const closer = opener === '{' ? '}' : opener === '[' ? ']' : ''
  if (!closer) return null
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = start; i < text.length; i++) {
    const char = text[i]
    if (inString) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') {
      inString = true
    } else if (char === opener) {
      depth++
    } else if (char === closer) {
      depth--
      if (depth === 0) return text.slice(start, i + 1)
    }
  }
  return null
}

function jsonCandidatesFromText(text: string): string[] {
  const candidates: string[] = []
  const trimmed = text.trim()
  if (trimmed) candidates.push(trimmed)

  const fenceRe = /```[ \t]*[A-Za-z0-9_-]*[ \t]*\r?\n?([\s\S]*?)```/g
  let match: RegExpExecArray | null
  while ((match = fenceRe.exec(text)) !== null) {
    const inner = match[1].trim()
    if (inner) candidates.push(inner)
  }

  const firstObject = text.indexOf('{')
  const firstArray = text.indexOf('[')
  let start = -1
  let closing = ''
  if (firstObject >= 0 && (firstArray < 0 || firstObject < firstArray)) {
    start = firstObject
    closing = '}'
  } else if (firstArray >= 0) {
    start = firstArray
    closing = ']'
  }
  if (start >= 0) {
    const balanced = balancedJsonSlice(text, start)
    if (balanced) candidates.push(balanced)
    const end = text.lastIndexOf(closing)
    if (end > start) {
      const bounded = text.slice(start, end + 1).trim()
      if (bounded) candidates.push(bounded)
    }
    const rest = text.slice(start).trim()
    if (rest) candidates.push(rest)
  }

  return [...new Set(candidates)]
}

function normalizeRawAction(value: unknown): RawModelAction | null {
  if (!isRecord(value)) return null
  const out: RawModelAction = {}
  const textFields = [
    'action',
    'slug',
    'targetSlug',
    'title',
    'category',
    'description',
    'why',
    'how',
    'reason'
  ] as const
  for (const field of textFields) {
    const raw = value[field]
    if (typeof raw === 'string') {
      const trimmed = raw.trim()
      if (trimmed) out[field] = trimmed
    }
  }
  if ('expiresAt' in value) {
    const raw = value.expiresAt
    if (raw === null) out.expiresAt = null
    else if (typeof raw === 'string') {
      const trimmed = raw.trim()
      out.expiresAt = trimmed ? trimmed : null
    }
  }
  return out
}

export function parseModelOutput(raw: string): {
  actions: RawModelAction[]
  summary: string
  warnings: string[]
} {
  const text = typeof raw === 'string' ? raw : ''
  if (!text.trim()) {
    throw new MemoryError('INVALID_MODEL_OUTPUT', 'Model did not return valid JSON actions: empty response')
  }

  let parsed: unknown
  let found = false
  let lastError = 'unrecognized JSON'
  for (const candidate of jsonCandidatesFromText(text)) {
    const attempt = tryParseJson(candidate)
    if (attempt.ok) {
      parsed = attempt.value
      found = true
      break
    }
    lastError = shorten(singleLine(attempt.error), 120) || 'invalid JSON'
  }
  if (!found) {
    throw new MemoryError(
      'INVALID_MODEL_OUTPUT',
      `Model did not return valid JSON actions: ${lastError}`
    )
  }

  let summary = ''
  let entries: unknown[]
  if (Array.isArray(parsed)) {
    entries = parsed
  } else if (isRecord(parsed)) {
    if (typeof parsed.summary === 'string') summary = parsed.summary.trim()
    if ('actions' in parsed) {
      const actionsValue = parsed.actions
      if (Array.isArray(actionsValue)) {
        entries = actionsValue
      } else if (isRecord(actionsValue)) {
        entries = [actionsValue]
      } else {
        throw new MemoryError(
          'INVALID_MODEL_OUTPUT',
          'Model did not return valid JSON actions: "actions" must be an array or object'
        )
      }
    } else if ('action' in parsed) {
      entries = [parsed]
    } else {
      throw new MemoryError(
        'INVALID_MODEL_OUTPUT',
        'Model did not return valid JSON actions: missing "actions" array'
      )
    }
  } else {
    throw new MemoryError(
      'INVALID_MODEL_OUTPUT',
      'Model did not return valid JSON actions: expected a JSON object or array'
    )
  }

  const actions: RawModelAction[] = []
  const warnings: string[] = []
  entries.forEach((entry, index) => {
    const normalized = normalizeRawAction(entry)
    if (!normalized) {
      warnings.push(`actions[${index}] is not an object and was ignored`)
      return
    }
    actions.push(normalized)
  })
  return { actions, summary, warnings }
}

// ---------------------------------------------------------------------------
// Two-stage existing-memory audit parsing and validation

interface AuditPlanDelete {
  slug: string
  reason?: string
}

interface AuditPlanMergeGroup {
  targetSlug: string
  sourceSlugs: string[]
  goal: string
}

interface ParsedAuditPlan {
  summary: string
  deletes: AuditPlanDelete[]
  mergeGroups: AuditPlanMergeGroup[]
  warnings: string[]
}

function parseAuditPlanOutput(raw: string): ParsedAuditPlan {
  const text = typeof raw === 'string' ? raw : ''
  if (!text.trim()) {
    throw new MemoryError(
      'INVALID_MODEL_OUTPUT',
      'Model did not return valid audit plan JSON: empty response'
    )
  }
  let parsed: unknown
  let found = false
  let lastError = 'unrecognized JSON'
  for (const candidate of jsonCandidatesFromText(text)) {
    const attempt = tryParseJson(candidate)
    if (attempt.ok) {
      parsed = attempt.value
      found = true
      break
    }
    lastError = shorten(singleLine(attempt.error), 120) || 'invalid JSON'
  }
  if (!found) {
    throw new MemoryError(
      'INVALID_MODEL_OUTPUT',
      `Model did not return valid audit plan JSON: ${lastError}`
    )
  }
  if (!isRecord(parsed)) {
    throw new MemoryError(
      'INVALID_MODEL_OUTPUT',
      'Model did not return valid audit plan JSON: expected a JSON object'
    )
  }
  const summary = typeof parsed.summary === 'string' ? parsed.summary.trim() : ''
  const warnings: string[] = []
  const deletes: AuditPlanDelete[] = []
  const rawDeletes = parsed.deletes
  if (rawDeletes !== undefined) {
    if (!Array.isArray(rawDeletes)) {
      throw new MemoryError(
        'INVALID_MODEL_OUTPUT',
        'Model did not return valid audit plan JSON: "deletes" must be an array'
      )
    }
    rawDeletes.forEach((entry, index) => {
      if (!isRecord(entry)) {
        warnings.push(`deletes[${index}] is not an object and was ignored`)
        return
      }
      const slug = typeof entry.slug === 'string' ? entry.slug.trim() : ''
      if (!slug) {
        warnings.push(`deletes[${index}] is missing slug and was ignored`)
        return
      }
      const reason = typeof entry.reason === 'string' ? entry.reason.trim() : ''
      deletes.push(reason ? { slug, reason } : { slug })
    })
  }
  const mergeGroups: AuditPlanMergeGroup[] = []
  const rawGroups = parsed.mergeGroups
  if (rawGroups !== undefined) {
    if (!Array.isArray(rawGroups)) {
      throw new MemoryError(
        'INVALID_MODEL_OUTPUT',
        'Model did not return valid audit plan JSON: "mergeGroups" must be an array'
      )
    }
    rawGroups.forEach((entry, index) => {
      if (!isRecord(entry)) {
        warnings.push(`mergeGroups[${index}] is not an object and was ignored`)
        return
      }
      const targetSlug = typeof entry.targetSlug === 'string' ? entry.targetSlug.trim() : ''
      if (!targetSlug) {
        warnings.push(`mergeGroups[${index}] is missing targetSlug and was ignored`)
        return
      }
      const sourceSlugs = Array.isArray(entry.sourceSlugs)
        ? entry.sourceSlugs
            .filter((value): value is string => typeof value === 'string')
            .map((value) => value.trim())
            .filter((value) => value.length > 0)
        : []
      const goal = typeof entry.goal === 'string' ? entry.goal.trim() : ''
      mergeGroups.push({ targetSlug, sourceSlugs, goal })
    })
  }
  if (rawDeletes === undefined && rawGroups === undefined && !summary) {
    throw new MemoryError(
      'INVALID_MODEL_OUTPUT',
      'Model did not return valid audit plan JSON: missing "deletes" and "mergeGroups"'
    )
  }
  return { summary, deletes, mergeGroups, warnings }
}

interface ResolvedAuditPlan {
  deleteActions: RawModelAction[]
  groups: AuditPlanMergeGroup[]
  skipEntries: ConsolidationActionPlan[]
}

function auditGroupSkipEntry(
  targetSlug: string,
  note: Note | undefined,
  reason: string
): ConsolidationActionPlan {
  const entry: ConsolidationActionPlan = {
    action: 'update',
    status: 'skip',
    targetSlug,
    slug: targetSlug,
    reason
  }
  if (note) {
    entry.title = note.title
    entry.category = note.category
  }
  return entry
}

function resolveAuditPlan(
  parsed: ParsedAuditPlan,
  existingNotes: Note[],
  now: Date
): ResolvedAuditPlan {
  const notesBySlug = new Map(existingNotes.map((note) => [note.slug, note]))
  const deleteActions: RawModelAction[] = []
  const skipEntries: ConsolidationActionPlan[] = []
  const deleteSlugs = new Set<string>()
  for (const item of parsed.deletes) {
    deleteSlugs.add(item.slug)
    if (!notesBySlug.has(item.slug)) {
      const entry: ConsolidationActionPlan = { action: 'delete', status: 'skip', reason: 'not-found' }
      if (SLUG_PATTERN.test(item.slug)) {
        entry.targetSlug = item.slug
        entry.slug = item.slug
      }
      skipEntries.push(entry)
      continue
    }
    const action: RawModelAction = { action: 'delete', slug: item.slug }
    if (item.reason) action.reason = item.reason
    deleteActions.push(action)
  }

  const groups: AuditPlanMergeGroup[] = []
  const claimed = new Set<string>()
  for (const group of parsed.mergeGroups) {
    const targetSlug = group.targetSlug
    const targetNote = notesBySlug.get(targetSlug)
    if (!targetNote) {
      skipEntries.push(auditGroupSkipEntry(targetSlug, undefined, 'not-found'))
      continue
    }
    if (deleteSlugs.has(targetSlug)) {
      skipEntries.push(auditGroupSkipEntry(targetSlug, targetNote, 'conflict-with-delete'))
      continue
    }
    if (groups.length >= MAX_MERGE_GROUPS) {
      skipEntries.push(auditGroupSkipEntry(targetSlug, targetNote, 'group-limit-reached'))
      continue
    }
    if (claimed.has(targetSlug)) {
      skipEntries.push(auditGroupSkipEntry(targetSlug, targetNote, 'duplicate-slug'))
      continue
    }
    const seen = new Set<string>([targetSlug])
    const sources: string[] = []
    let hasClaimedSource = false
    let protectedTempSkipped = false
    for (const rawSource of group.sourceSlugs) {
      const source = rawSource.trim()
      if (!source || seen.has(source)) continue
      seen.add(source)
      if (deleteSlugs.has(source)) continue
      const sourceNote = notesBySlug.get(source)
      if (!sourceNote) {
        const entry: ConsolidationActionPlan = {
          action: 'delete',
          status: 'skip',
          reason: 'not-found'
        }
        if (SLUG_PATTERN.test(source)) {
          entry.targetSlug = source
          entry.slug = source
        }
        skipEntries.push(entry)
        continue
      }
      if (isTempNoteProtectedFromDelete(sourceNote, now)) {
        protectedTempSkipped = true
        skipEntries.push({
          action: 'delete',
          status: 'skip',
          targetSlug: sourceNote.slug,
          slug: sourceNote.slug,
          title: sourceNote.title,
          category: sourceNote.category,
          reason: 'protected-temp'
        })
        continue
      }
      if (claimed.has(source)) {
        hasClaimedSource = true
        continue
      }
      sources.push(source)
    }
    if (hasClaimedSource) {
      skipEntries.push(auditGroupSkipEntry(targetSlug, targetNote, 'duplicate-slug'))
      continue
    }
    if (sources.length === 0) {
      if (!protectedTempSkipped) {
        skipEntries.push(auditGroupSkipEntry(targetSlug, targetNote, 'no-sources'))
      }
      continue
    }
    if (sources.length + 1 > MAX_MERGE_GROUP_NOTES) {
      skipEntries.push(auditGroupSkipEntry(targetSlug, targetNote, 'group-too-large'))
      continue
    }
    claimed.add(targetSlug)
    for (const source of sources) claimed.add(source)
    groups.push({ targetSlug, sourceSlugs: sources, goal: group.goal })
  }
  return { deleteActions, groups, skipEntries }
}

function parseMergeModelOutput(
  raw: string
): { ok: true; value: RawModelAction } | { ok: false; reason: string } {
  const text = typeof raw === 'string' ? raw : ''
  if (!text.trim()) return { ok: false, reason: 'invalid-output' }
  let parsed: unknown
  let found = false
  for (const candidate of jsonCandidatesFromText(text)) {
    const attempt = tryParseJson(candidate)
    if (attempt.ok) {
      parsed = attempt.value
      found = true
      break
    }
  }
  if (!found) return { ok: false, reason: 'invalid-output' }
  let entry: unknown = parsed
  if (Array.isArray(parsed)) {
    if (parsed.length === 0) return { ok: false, reason: 'invalid-output' }
    entry = parsed[0]
  } else if (isRecord(parsed) && !('action' in parsed) && Array.isArray(parsed.actions)) {
    entry = parsed.actions[0]
  }
  const normalized = normalizeRawAction(entry)
  if (!normalized) return { ok: false, reason: 'invalid-output' }
  const action = typeof normalized.action === 'string' ? normalized.action.trim().toLowerCase() : 'update'
  if (action !== 'update') return { ok: false, reason: 'invalid-action' }
  normalized.action = 'update'
  return { ok: true, value: normalized }
}

function validateMergeAction(input: {
  parsed: RawModelAction
  targetNote: Note
  targetSlug: string
  sourceSlugs: string[]
  projectId: string
  root: string
  now: Date
}): { ok: true; update: RawModelAction; deletes: RawModelAction[] } | { ok: false; reason: string } {
  const { parsed, targetNote, targetSlug, sourceSlugs, projectId, root, now } = input
  if (parsed.slug && parsed.slug.trim() !== targetSlug) {
    return { ok: false, reason: 'slug-mismatch' }
  }
  const fields = validateCandidateFields({
    title: parsed.title,
    category: parsed.category,
    description: parsed.description,
    why: parsed.why,
    how: parsed.how
  })
  if (!fields.ok) return { ok: false, reason: fields.reason }
  if ([...fields.title].length > MAX_TITLE_LENGTH) {
    return { ok: false, reason: 'title-too-long' }
  }
  if ([...fields.description].length > MAX_DESCRIPTION_LENGTH) {
    return { ok: false, reason: 'description-too-long' }
  }
  let expiresAt: string | null = null
  if (parsed.expiresAt !== undefined && parsed.expiresAt !== null) {
    if (typeof parsed.expiresAt !== 'string') {
      return { ok: false, reason: 'invalid-expires-at' }
    }
    const trimmed = parsed.expiresAt.trim()
    if (trimmed) {
      const normalized = normalizeExpiresAtValue(trimmed)
      if (normalized === null) return { ok: false, reason: 'invalid-expires-at' }
      expiresAt = normalized
    }
  }
  if (fields.category === 'temp' && !expiresAt) {
    return { ok: false, reason: 'temp-requires-expires-at' }
  }
  if (findSecretField(fields)) {
    return { ok: false, reason: 'secret-detected' }
  }
  if (
    isRejectedCandidate(
      projectId,
      { title: fields.title, description: fields.description },
      root
    )
  ) {
    return { ok: false, reason: 'rejected' }
  }
  const history = foldHistory(targetNote, fields.why, fields.how)
  const bytes = estimateNoteBytes({
    id: targetNote.id,
    slug: targetSlug,
    title: fields.title,
    category: fields.category,
    description: fields.description,
    why: fields.why,
    how: fields.how,
    expiresAt,
    updated: now.toISOString(),
    source: 'auto',
    history
  })
  if (bytes > MAX_NOTE_BYTES) {
    return { ok: false, reason: 'note-too-large' }
  }
  const reason =
    typeof parsed.reason === 'string' && parsed.reason.trim()
      ? parsed.reason.trim()
      : `merged ${sourceSlugs.length + 1} notes into ${targetSlug}`
  const update: RawModelAction = {
    action: 'update',
    slug: targetSlug,
    title: fields.title,
    category: fields.category,
    description: fields.description,
    why: fields.why,
    how: fields.how,
    expiresAt,
    reason
  }
  const deletes: RawModelAction[] = sourceSlugs.map((sourceSlug) => ({
    action: 'delete',
    slug: sourceSlug,
    reason: `merged into ${targetSlug}`
  }))
  return { ok: true, update, deletes }
}

// ---------------------------------------------------------------------------
// Candidate validation and note size estimation

function actionTypeOf(raw: RawModelAction | undefined): ConsolidationActionType | null {
  if (!raw || typeof raw !== 'object') return null
  const value = typeof raw.action === 'string' ? raw.action.trim().toLowerCase() : ''
  if (value === 'add' || value === 'update' || value === 'delete' || value === 'noop') return value
  return null
}

function normalizeCategoryValue(value: unknown): Category | null {
  if (typeof value !== 'string') return null
  const lowered = value.trim().toLowerCase()
  if (lowered === 'reference' || lowered === 'convention' || lowered === 'temp') return lowered
  return null
}

function normalizeExpiresAtValue(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null
  const time = Date.parse(trimmed)
  if (!Number.isFinite(time)) return null
  return new Date(time).toISOString()
}

interface CandidateFields {
  title: string
  category: Category
  description: string
  why: string
  how: string
}

type CandidateValidation =
  | ({ ok: true } & CandidateFields)
  | { ok: false; reason: string }

function validateCandidateFields(input: {
  title: unknown
  category: unknown
  description: unknown
  why: unknown
  how: unknown
}): CandidateValidation {
  const title = typeof input.title === 'string' ? input.title.trim() : ''
  if (!title) return { ok: false, reason: 'missing-title' }
  const category = normalizeCategoryValue(input.category)
  if (!category) return { ok: false, reason: 'invalid-category' }
  const description = typeof input.description === 'string' ? input.description.trim() : ''
  if (!description) return { ok: false, reason: 'missing-description' }
  const why =
    typeof input.why === 'string' ? input.why.replace(/\r\n?/g, '\n').trim() : ''
  if (!why) return { ok: false, reason: 'missing-why' }
  const how =
    typeof input.how === 'string' ? input.how.replace(/\r\n?/g, '\n').trim() : ''
  if (!how) return { ok: false, reason: 'missing-how' }
  return { ok: true, title, category, description, why, how }
}

function findSecretField(fields: {
  title: string
  description: string
  why: string
  how: string
}): string | null {
  const order = ['title', 'description', 'why', 'how'] as const
  for (const field of order) {
    if (containsSecret(fields[field]).matched) return field
  }
  return null
}

function isNoteExpired(note: Note, now: Date): boolean {
  if (!note || note.category !== 'temp' || !note.expiresAt) return false
  const time = Date.parse(note.expiresAt)
  return Number.isFinite(time) && time <= now.getTime()
}

interface HistoryEntryLike {
  updated: string
  why: string
  how: string
}

function parseQuotedValue(raw: string): string {
  const value = raw.trim()
  if (value.startsWith('"')) {
    try {
      const parsed = JSON.parse(value) as unknown
      if (typeof parsed === 'string') return parsed
    } catch {
      // fall through to the unquoted value
    }
    if (value.length >= 2 && value.endsWith('"')) return value.slice(1, -1)
  }
  return value
}

function parseWhyHowLines(lines: string[]): { why: string; how: string } | null {
  let whyIndex = -1
  let howIndex = -1
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim()
    if (whyIndex < 0 && trimmed === 'Why:') {
      whyIndex = i
    } else if (whyIndex >= 0 && howIndex < 0 && trimmed === 'How to apply:') {
      howIndex = i
      break
    }
  }
  if (whyIndex < 0 || howIndex < 0) return null
  const why = lines.slice(whyIndex + 1, howIndex).join('\n').trim()
  const how = lines.slice(howIndex + 1).join('\n').trim()
  return { why, how }
}

function extractHistoryEntries(content: string): HistoryEntryLike[] {
  if (typeof content !== 'string' || !content) return []
  const lines = content.split(/\r?\n/)
  let currentIndex = -1
  let historyIndex = -1
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim()
    if (trimmed === '[Current Memory]' && currentIndex < 0) currentIndex = i
    if (trimmed === '[Memory History]' && currentIndex >= 0) {
      historyIndex = i
      break
    }
  }
  if (historyIndex < 0) return []
  const historyLines = lines.slice(historyIndex + 1)
  const entries: HistoryEntryLike[] = []
  let i = 0
  while (i < historyLines.length) {
    const trimmed = historyLines[i].trim()
    if (!trimmed.startsWith('### ')) {
      i++
      continue
    }
    const updated = parseQuotedValue(trimmed.slice(4))
    let j = i + 1
    while (j < historyLines.length && !historyLines[j].trim().startsWith('### ')) j++
    const parsed = parseWhyHowLines(historyLines.slice(i + 1, j))
    if (parsed) entries.push({ updated, why: parsed.why, how: parsed.how })
    i = j
  }
  return entries
}

function dedupeHistoryEntries(entries: HistoryEntryLike[]): HistoryEntryLike[] {
  const out: HistoryEntryLike[] = []
  for (const entry of entries) {
    const previous = out[out.length - 1]
    if (previous && previous.why === entry.why && previous.how === entry.how) continue
    out.push(entry)
  }
  return out
}

function foldHistory(existing: Note, nextWhy: string, nextHow: string): HistoryEntryLike[] {
  const existingHistory = extractHistoryEntries(existing.content)
  if (existing.why !== nextWhy || existing.how !== nextHow) {
    const oldEntry: HistoryEntryLike = {
      updated: existing.updated,
      why: existing.why,
      how: existing.how
    }
    const newest = existingHistory[0]
    const alreadyFirst = Boolean(
      newest && newest.why === oldEntry.why && newest.how === oldEntry.how
    )
    const combined = alreadyFirst ? existingHistory : [oldEntry, ...existingHistory]
    return dedupeHistoryEntries(combined).slice(0, 3)
  }
  return dedupeHistoryEntries(existingHistory).slice(0, 3)
}

interface EstimateNote {
  id: string
  slug: string
  title: string
  category: Category
  description: string
  why: string
  how: string
  expiresAt: string | null
  updated: string
  source: 'manual' | 'auto'
  history?: HistoryEntryLike[]
}

function estimateNoteBytes(note: EstimateNote): number {
  const content = buildNoteFile({
    id: note.id,
    slug: note.slug,
    title: note.title,
    category: note.category,
    description: note.description,
    updated: note.updated,
    expiresAt: note.expiresAt,
    source: note.source,
    why: note.why,
    how: note.how,
    ...(note.history ? { history: note.history } : {})
  })
  return Buffer.byteLength(content, 'utf8')
}

function applyErrorReason(error: unknown): string {
  if (error instanceof MemoryError) {
    if (error.code === 'NOTE_TOO_LARGE') return 'note-too-large'
    if (error.code === 'NOTE_LIMIT_REACHED') return 'limit-reached'
    if (error.code === 'SECRET_DETECTED') return 'secret-detected'
    const message = error.message || error.code
    return containsSecret(message).matched ? 'save-failed' : shorten(singleLine(message), 160)
  }
  const message = errorText(error)
  return containsSecret(message).matched ? 'save-failed' : shorten(singleLine(message), 160)
}

// ---------------------------------------------------------------------------
// Model call: OpenAI-compatible HTTP

function chatCompletionsEndpoint(baseUrl: string): string {
  const normalized = baseUrl.trim().replace(/\/+$/, '')
  if (normalized.endsWith('/chat/completions')) return normalized
  return `${normalized}/chat/completions`
}

function extractMessageContent(payload: unknown): string | null {
  if (!isRecord(payload)) return null
  const choices = payload.choices
  if (!Array.isArray(choices) || choices.length === 0) return null
  const first = choices[0]
  if (!isRecord(first)) return null
  const message = isRecord(first.message) ? first.message : undefined
  const content = message ? message.content : first.text
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    const parts: string[] = []
    for (const part of content) {
      if (typeof part === 'string') parts.push(part)
      else if (isRecord(part)) {
        if (typeof part.text === 'string') parts.push(part.text)
        else if (typeof part.content === 'string') parts.push(part.content)
      }
    }
    return parts.join('')
  }
  if (typeof first.text === 'string') return first.text
  return null
}

async function callOpenAiHttp(
  eff: ExecutionConfig,
  options: {
    apiKey: string | null
    system: string
    user: string
    fetchImpl?: typeof fetch
    signal?: AbortSignal
  }
): Promise<{ content: string; tokens: TokenUsage }> {
  const model = eff.model.trim()
  const baseUrl = normalizeHttpBaseUrl(eff.baseUrl)
  if (!model) throw new MemoryError('INVALID_INPUT', 'Model is required for openai-http mode.')
  if (!baseUrl) throw new MemoryError('INVALID_INPUT', 'Base URL is required for openai-http mode.')
  const endpoint = chatCompletionsEndpoint(baseUrl)
  const key = typeof options.apiKey === 'string' ? options.apiKey.trim() : ''
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (key) headers.authorization = `Bearer ${key}`
  const requestBody = JSON.stringify({
    model,
    messages: [
      { role: 'system', content: options.system },
      { role: 'user', content: options.user }
    ],
    temperature: 0.2,
    stream: false
  })

  const doFetch = options.fetchImpl ?? fetch
  const controller = new AbortController()
  let timedOut = false
  let abortedExternally = Boolean(options.signal?.aborted)
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, eff.timeoutMs)
  const onExternalAbort = (): void => {
    abortedExternally = true
    controller.abort()
  }
  if (options.signal) {
    if (options.signal.aborted) controller.abort()
    else options.signal.addEventListener('abort', onExternalAbort, { once: true })
  }

  try {
    let response: Response
    try {
      response = await doFetch(endpoint, {
        method: 'POST',
        headers,
        body: requestBody,
        signal: controller.signal
      })
    } catch (error) {
      if (timedOut) {
        throw new MemoryError('MODEL_TIMEOUT', `Model request timed out after ${eff.timeoutMs}ms.`)
      }
      if (abortedExternally) {
        throw new MemoryError('MODEL_REQUEST_FAILED', 'Model request was aborted.')
      }
      const message = scrubKey(errorText(error), key)
      throw new MemoryError(
        'MODEL_REQUEST_FAILED',
        `Model request failed: ${shorten(singleLine(message), 200)}`
      )
    }

    const status =
      typeof response.status === 'number' ? response.status : response.ok === false ? 0 : 200
    const ok =
      typeof response.ok === 'boolean' ? response.ok : status >= 200 && status < 300
    if (!ok) {
      let bodyExcerpt = ''
      try {
        if (typeof response.text === 'function') bodyExcerpt = await response.text()
      } catch {
        bodyExcerpt = ''
      }
      const excerpt = shorten(singleLine(scrubKey(bodyExcerpt, key)), 300)
      throw new MemoryError(
        'MODEL_HTTP_ERROR',
        `Model endpoint returned HTTP ${status}${excerpt ? `: ${excerpt}` : ''}`
      )
    }

    let payload: unknown
    try {
      if (typeof response.json === 'function') payload = await response.json()
      else if (typeof response.text === 'function') payload = JSON.parse(await response.text()) as unknown
      else throw new Error('response body is not readable')
    } catch (error) {
      throw new MemoryError(
        'INVALID_MODEL_OUTPUT',
        `Model response was not valid JSON: ${shorten(singleLine(errorText(error)), 120)}`
      )
    }

    const content = extractMessageContent(payload)
    if (content === null) {
      throw new MemoryError('INVALID_MODEL_OUTPUT', 'Model response did not contain message content.')
    }
    return { content, tokens: extractUsage(payload) }
  } finally {
    clearTimeout(timer)
    if (options.signal) options.signal.removeEventListener('abort', onExternalAbort)
  }
}

// ---------------------------------------------------------------------------
// Model call: local agent CLI

export function validateAgentModelName(model: unknown): string {
  if (model === undefined || model === null || model === '') return ''
  if (typeof model !== 'string' || !AGENT_MODEL_PATTERN.test(model)) {
    throw new MemoryError(
      'INVALID_INPUT',
      'Invalid Agent CLI model name: it must start with an ASCII letter or digit, contain only letters, digits, ".", "_", ":", "/", "@" or "-", be at most 128 characters, and contain no leading "-", whitespace, control characters or shell metacharacters.'
    )
  }
  return model
}

export function buildAgentCliArgs(
  agent: string,
  model: string,
  prompt: string
): { command: string; args: string[]; stdin?: string; promptInArgs?: boolean } {
  const rawAgent = typeof agent === 'string' ? agent.trim() : ''
  const name = rawAgent.toLowerCase()
  if (name !== 'kimi' && name !== 'codex' && name !== 'opencode') {
    throw new MemoryError('INVALID_INPUT', `Unsupported agent CLI: ${rawAgent || '(empty)'}`)
  }
  const modelName = validateAgentModelName(model)
  const text = typeof prompt === 'string' ? prompt : ''
  if (name === 'kimi') {
    return {
      command: 'kimi',
      args: ['-p', '--stdin', '--output-format', 'text', ...(modelName ? ['-m', modelName] : [])],
      stdin: text
    }
  }
  if (name === 'codex') {
    return {
      command: 'codex',
      args: ['exec', '--skip-git-repo-check', ...(modelName ? ['-m', modelName] : []), '-'],
      stdin: text
    }
  }
  return {
    command: 'opencode',
    args: ['run', ...(modelName ? ['--model', modelName] : []), text],
    promptInArgs: true
  }
}

type ProcessPlatform = typeof process.platform

export interface AgentCommandResolution {
  command: string
  shell: boolean
}

function envLookup(
  env: Record<string, string | undefined>,
  name: string
): string | undefined {
  const direct = env[name]
  if (typeof direct === 'string' && direct.trim()) return direct.trim()
  const lower = name.toLowerCase()
  for (const [key, value] of Object.entries(env)) {
    if (key.toLowerCase() === lower && typeof value === 'string' && value.trim()) {
      return value.trim()
    }
  }
  return undefined
}

function isExecutableFile(candidate: string, platform: ProcessPlatform): boolean {
  try {
    if (!fs.statSync(candidate).isFile()) return false
    if (platform !== 'win32') fs.accessSync(candidate, fs.constants.X_OK)
    return true
  } catch {
    return false
  }
}

function windowsPathExtensions(env: Record<string, string | undefined>): string[] {
  const raw = envLookup(env, 'PATHEXT') || '.COM;.EXE;.BAT;.CMD'
  const extensions = raw
    .split(';')
    .map((item) => item.trim())
    .filter(Boolean)
  return extensions.length > 0 ? [...new Set(extensions)] : ['.COM', '.EXE', '.BAT', '.CMD']
}

function splitEnvPathList(value: string, platform: ProcessPlatform): string[] {
  if (platform === 'win32') {
    if (value.includes(';')) return value.split(';')
    if (/^[A-Za-z]:[\\/]/.test(value)) return [value]
    if (value.includes(':')) return value.split(':')
    return [value]
  }
  return value.split(path.delimiter)
}

function isBatchScriptPath(value: string): boolean {
  const lower = value.toLowerCase()
  return lower.endsWith('.cmd') || lower.endsWith('.bat')
}

/** Resolve an Agent CLI command on Windows: bare names are looked up on PATH using PATHEXT,
 *  npm-style `.cmd`/`.bat` shims are reported so the caller can spawn them through a shell. */
export function resolveAgentCommand(
  command: string,
  options?: { platform?: ProcessPlatform; env?: Record<string, string | undefined> }
): AgentCommandResolution {
  const platform = options?.platform ?? process.platform
  const raw = typeof command === 'string' ? command.trim() : ''
  if (!raw || platform !== 'win32') return { command: raw, shell: false }

  const env = options?.env ?? process.env
  if (raw.includes('/') || raw.includes('\\') || /^[A-Za-z]:/.test(raw)) {
    const resolved = path.resolve(raw)
    return { command: resolved, shell: isBatchScriptPath(resolved) }
  }

  const pathValue = envLookup(env, 'PATH') || ''
  const dirs = splitEnvPathList(pathValue, platform).filter(Boolean)
  const extensions = windowsPathExtensions(env)
  const rawExtension = path.extname(raw).toLowerCase()
  const hasKnownExtension =
    Boolean(rawExtension) &&
    (rawExtension === '.exe' ||
      rawExtension === '.com' ||
      rawExtension === '.cmd' ||
      rawExtension === '.bat' ||
      extensions.some((ext) => ext.toLowerCase() === rawExtension))

  for (const dir of dirs) {
    const cleaned = dir.trim().replace(/^"(.*)"$/, '$1')
    if (!cleaned) continue
    const baseDir = path.resolve(cleaned)
    const candidates: string[] = []
    if (hasKnownExtension) candidates.push(raw)
    for (const extension of extensions) {
      const lowerExtension = extension.toLowerCase()
      candidates.push(`${raw}${lowerExtension}`)
      if (lowerExtension !== extension) candidates.push(`${raw}${extension}`)
    }
    for (const candidateName of candidates) {
      const candidate = path.join(baseDir, candidateName)
      if (!isExecutableFile(candidate, platform)) continue
      return { command: candidate, shell: isBatchScriptPath(candidate) }
    }
  }

  return { command: raw, shell: isBatchScriptPath(raw) }
}

/**
 * Windows `.cmd`/`.bat` shims must run through cmd.exe (`shell: true`), which cannot safely carry
 * untrusted prompt text in argv. Allow shell mode only when the prompt goes over stdin.
 */
export function assertSafeAgentSpawn(
  resolution: AgentCommandResolution,
  input: { args?: string[]; stdin?: string; promptInArgs?: boolean },
  options?: { platform?: ProcessPlatform }
): void {
  const platform = options?.platform ?? process.platform
  if (platform !== 'win32' || !resolution.shell) return
  const args = Array.isArray(input.args) ? input.args : []
  const promptInArgs =
    input.promptInArgs === true || (input.stdin === undefined && args.length > 0)
  if (promptInArgs) {
    throw new MemoryError(
      'AGENT_CLI_FAILED',
      'Refusing to run a Windows batch/cmd Agent CLI shim through a shell while passing the prompt as command-line arguments. Install a native executable or choose an Agent CLI that accepts prompts on stdin.'
    )
  }
}

function runAgentProcess(input: {
  command: string
  args: string[]
  stdin?: string
  promptInArgs?: boolean
  timeoutMs?: number
  cwd?: string
}): Promise<{ stdout: string; stderr?: string; code?: number }> {
  return new Promise((resolve, reject) => {
    let child: ReturnType<typeof spawn>
    try {
      const resolved = resolveAgentCommand(input.command, {
        platform: process.platform,
        env: process.env
      })
      assertSafeAgentSpawn(
        resolved,
        {
          args: Array.isArray(input.args) ? input.args : [],
          ...(input.stdin !== undefined ? { stdin: input.stdin } : {}),
          ...(input.promptInArgs !== undefined ? { promptInArgs: input.promptInArgs } : {})
        },
        { platform: process.platform }
      )
      child = spawn(resolved.command, Array.isArray(input.args) ? input.args : [], {
        cwd: input.cwd,
        env: process.env,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        shell: resolved.shell
      })
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)))
      return
    }
    const MAX_BUFFER = 4 * 1024 * 1024
    let stdout = ''
    let stderr = ''
    let settled = false
    let timedOut = false
    let overflow = false
    let timer: ReturnType<typeof setTimeout> | null = null
    const cleanup = (): void => {
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
    }
    const fail = (error: Error): void => {
      if (settled) return
      settled = true
      cleanup()
      reject(error)
    }
    const succeed = (value: { stdout: string; stderr?: string; code?: number }): void => {
      if (settled) return
      settled = true
      cleanup()
      resolve(value)
    }
    const killChild = (): void => {
      try {
        child.kill('SIGKILL')
      } catch {
        // the process may already be gone
      }
    }
    if (
      typeof input.timeoutMs === 'number' &&
      Number.isFinite(input.timeoutMs) &&
      input.timeoutMs > 0
    ) {
      timer = setTimeout(() => {
        timedOut = true
        killChild()
        fail(new Error(`Agent CLI timed out after ${input.timeoutMs}ms`))
      }, input.timeoutMs)
    }
    child.stdout?.on('data', (chunk: unknown) => {
      stdout += typeof chunk === 'string' ? chunk : Buffer.from(chunk as Uint8Array).toString('utf8')
      if (stdout.length > MAX_BUFFER) {
        overflow = true
        killChild()
        fail(new Error('Agent CLI output exceeded 4MB'))
      }
    })
    child.stderr?.on('data', (chunk: unknown) => {
      if (stderr.length > MAX_BUFFER) return
      stderr += typeof chunk === 'string' ? chunk : Buffer.from(chunk as Uint8Array).toString('utf8')
    })
    child.on('error', (error) => {
      fail(error instanceof Error ? error : new Error(String(error)))
    })
    child.on('close', (code, signal) => {
      if (timedOut || overflow) return
      if (code === 0) {
        succeed({ stdout, stderr, code: 0 })
        return
      }
      const tail = shorten(singleLine(stderr), 300)
      fail(
        new Error(
          `Agent CLI exited with code ${code === null ? 'null' : code}${
            signal ? ` (${signal})` : ''
          }${tail ? `: ${tail}` : ''}`
        )
      )
    })
    if (child.stdin) {
      child.stdin.on('error', () => {})
      if (input.stdin !== undefined && input.stdin !== null) child.stdin.end(String(input.stdin))
      else child.stdin.end()
    }
  })
}

const defaultAgentRunner: AgentCliRunner = {
  run(input) {
    return runAgentProcess(input)
  }
}

async function callAgentCli(
  eff: ExecutionConfig,
  options: {
    agentRunner?: AgentCliRunner
    system: string
    user: string
    cwd: string
    signal?: AbortSignal
  }
): Promise<{ content: string; tokens: TokenUsage }> {
  const prompt = `${options.system}\n\n---\n${options.user}`
  const cli = buildAgentCliArgs(eff.agent, eff.model, prompt)
  const runner = options.agentRunner ?? defaultAgentRunner
  if (options.signal?.aborted) {
    throw new MemoryError('MODEL_REQUEST_FAILED', 'Agent CLI run was aborted.')
  }
  let result: { stdout: string; stderr?: string; code?: number }
  try {
    result = await runner.run({
      command: cli.command,
      args: cli.args,
      ...(cli.stdin !== undefined ? { stdin: cli.stdin } : {}),
      ...(cli.promptInArgs !== undefined ? { promptInArgs: cli.promptInArgs } : {}),
      cwd: options.cwd,
      timeoutMs: eff.timeoutMs
    })
  } catch (error) {
    if (error instanceof MemoryError) throw error
    const message = singleLine(errorText(error))
    if (/timed?\s*out|ETIMEDOUT/i.test(message)) {
      throw new MemoryError('AGENT_CLI_FAILED', `Agent CLI timed out after ${eff.timeoutMs}ms.`)
    }
    throw new MemoryError('AGENT_CLI_FAILED', `Agent CLI failed: ${shorten(message, 300)}`)
  }
  const code = result && typeof result.code === 'number' ? result.code : 0
  if (code !== 0) {
    const stderr =
      result && typeof result.stderr === 'string' ? shorten(singleLine(result.stderr), 300) : ''
    throw new MemoryError(
      'AGENT_CLI_FAILED',
      `Agent CLI exited with code ${code}${stderr ? `: ${stderr}` : ''}`
    )
  }
  const stdout = result && typeof result.stdout === 'string' ? result.stdout : ''
  return { content: stdout, tokens: emptyTokens() }
}

// ---------------------------------------------------------------------------
// Model discovery: local OpenAI-compatible gateways

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

function withTimeoutFetch(fetchImpl: typeof fetch, timeoutMs: number): typeof fetch {
  const wrapped = async (
    input: Parameters<typeof fetch>[0],
    init?: Parameters<typeof fetch>[1]
  ): Promise<Response> => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      return await fetchImpl(input, { ...(init ?? {}), signal: controller.signal })
    } finally {
      clearTimeout(timer)
    }
  }
  return wrapped as typeof fetch
}

function responseIsOk(response: Response): boolean {
  if (typeof response?.ok === 'boolean') return response.ok
  return typeof response?.status === 'number' && response.status >= 200 && response.status < 300
}

function modelIdFromEntry(entry: unknown): string {
  if (typeof entry === 'string') return entry.trim()
  if (!isRecord(entry)) return ''
  for (const key of ['id', 'name', 'model']) {
    const value = entry[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return ''
}

function collectModelIds(list: unknown): string[] {
  if (!Array.isArray(list)) return []
  const out: string[] = []
  for (const entry of list) {
    const id = modelIdFromEntry(entry)
    if (id && !out.includes(id)) out.push(id)
  }
  return out
}

function parseModelListPayload(payload: unknown): string[] {
  if (Array.isArray(payload)) return collectModelIds(payload)
  if (!isRecord(payload)) return []
  for (const key of ['data', 'models']) {
    const ids = collectModelIds(payload[key])
    if (ids.length > 0) return ids
  }
  return []
}

function ollamaTagsEndpoint(baseUrl: string): string | null {
  let url: URL
  try {
    url = new URL(baseUrl)
  } catch {
    return null
  }
  const pathName = url.pathname.replace(/\/+$/, '')
  const usesOllamaPort = url.port === '11434'
  if (!pathName.endsWith('/v1') && !usesOllamaPort) return null
  return `${url.origin}/api/tags`
}

export async function probeModels(
  baseUrl: string,
  apiKey?: string,
  fetchImpl?: typeof fetch
): Promise<string[]> {
  const normalized = normalizeHttpBaseUrl(baseUrl)
  if (!normalized) throw new MemoryError('INVALID_INPUT', 'Base URL is required.')
  const key = typeof apiKey === 'string' ? apiKey.trim() : ''
  const doFetch = fetchImpl ?? fetch
  const headers: Record<string, string> = { accept: 'application/json' }
  if (key) headers.authorization = `Bearer ${key}`
  const modelsUrl = normalized.endsWith('/models') ? normalized : `${normalized}/models`

  let failure = ''
  try {
    const response = await fetchWithTimeout(
      doFetch,
      modelsUrl,
      { method: 'GET', headers },
      PROBE_TIMEOUT_MS
    )
    if (responseIsOk(response)) {
      let payload: unknown = null
      try {
        payload = await response.json()
      } catch {
        payload = null
      }
      const models = parseModelListPayload(payload)
      if (models.length > 0) return models
      failure = 'no models returned'
    } else {
      failure = `HTTP ${typeof response?.status === 'number' ? response.status : 'error'}`
    }
  } catch (error) {
    failure = scrubKey(errorText(error), key)
  }

  const ollamaUrl = ollamaTagsEndpoint(normalized)
  if (ollamaUrl) {
    try {
      const response = await fetchWithTimeout(
        doFetch,
        ollamaUrl,
        { method: 'GET', headers },
        PROBE_TIMEOUT_MS
      )
      if (responseIsOk(response)) {
        let payload: unknown = null
        try {
          payload = await response.json()
        } catch {
          payload = null
        }
        const models = parseModelListPayload(payload)
        if (models.length > 0) return models
      }
    } catch {
      // Ollama fallback failure is silent; surface the primary error below.
    }
  }

  const detail = failure ? `: ${shorten(singleLine(failure), 160)}` : ''
  throw new MemoryError('MODEL_DISCOVERY_FAILED', `Model discovery failed for ${normalized}${detail}`)
}

export async function discoverLocalGateways(options?: {
  baseUrl?: string
  apiKey?: string
  extra?: string[]
  fetchImpl?: typeof fetch
  timeoutMs?: number
}): Promise<{ baseUrl: string; models: string[] }[]> {
  const configuredBaseUrl =
    options?.baseUrl !== undefined ? normalizeHttpBaseUrl(options.baseUrl) : ''
  const configuredOrigin = httpBaseUrlOrigin(configuredBaseUrl)
  try {
    const candidates: string[] = []
    const addCandidate = (value: unknown): void => {
      if (value === undefined || value === null || value === '') return
      let normalized = ''
      try {
        normalized = normalizeHttpBaseUrl(value)
      } catch {
        return
      }
      if (normalized && !candidates.includes(normalized)) candidates.push(normalized)
    }
    addCandidate(configuredBaseUrl)
    if (Array.isArray(options?.extra)) {
      for (const entry of options.extra) addCandidate(entry)
    }
    for (const fallback of DEFAULT_GATEWAY_URLS) addCandidate(fallback)
    if (candidates.length === 0) return []

    const timeoutMs =
      typeof options?.timeoutMs === 'number' &&
      Number.isFinite(options.timeoutMs) &&
      options.timeoutMs > 0
        ? Math.round(options.timeoutMs)
        : DEFAULT_GATEWAY_TIMEOUT_MS
    const baseFetch = options?.fetchImpl ?? fetch
    const probeFetch = withTimeoutFetch(baseFetch, timeoutMs)
    const results = await Promise.all(
      candidates.map(async (candidate) => {
        const candidateOrigin = httpBaseUrlOrigin(candidate)
        const candidateKey =
          configuredOrigin && candidateOrigin === configuredOrigin ? options?.apiKey : undefined
        try {
          const models = await probeModels(candidate, candidateKey, probeFetch)
          return models.length > 0 ? { baseUrl: candidate, models } : null
        } catch {
          return null
        }
      })
    )
    return results.filter(
      (entry): entry is { baseUrl: string; models: string[] } => entry !== null
    )
  } catch {
    return []
  }
}

// ---------------------------------------------------------------------------
// Model discovery: local agent CLIs

function firstNonEmptyString(values: unknown[]): string {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return ''
}

function modelIdsFromList(list: unknown): string[] {
  const out: string[] = []
  const pushId = (value: string): void => {
    const trimmed = value.trim()
    if (trimmed && !out.includes(trimmed)) out.push(trimmed)
  }
  const handle = (entry: unknown): void => {
    if (typeof entry === 'string') {
      pushId(entry)
      return
    }
    if (!isRecord(entry)) return
    for (const key of ['id', 'model', 'name', 'slug']) {
      const value = entry[key]
      if (typeof value === 'string' && value.trim()) {
        pushId(value)
        return
      }
    }
  }
  if (Array.isArray(list)) {
    for (const entry of list) handle(entry)
    return out
  }
  if (typeof list === 'string') {
    pushId(list)
    return out
  }
  if (isRecord(list)) handle(list)
  return out
}

function groupFromAgentEntry(entry: unknown): AgentModelGroup | null {
  if (!isRecord(entry)) return null
  const agent = firstNonEmptyString([entry.agent, entry.name])
  if (!agent) return null
  const modelsSource = entry.models !== undefined ? entry.models : entry.model
  return { agent, models: modelIdsFromList(modelsSource) }
}

function groupsFromAgentList(list: unknown): AgentModelGroup[] {
  if (!Array.isArray(list)) return []
  const groups: AgentModelGroup[] = []
  for (const entry of list) {
    const group = groupFromAgentEntry(entry)
    if (group) groups.push(group)
  }
  return groups
}

function isExcludedAnthropicEntry(value: string): boolean {
  const lower = value.toLowerCase()
  return lower.includes('claude') || lower.includes('anthropic')
}

function mergeGroups(groups: AgentModelGroup[]): AgentModelGroup[] {
  const out: AgentModelGroup[] = []
  for (const group of groups) {
    const agent = typeof group?.agent === 'string' ? group.agent.trim() : ''
    if (!agent || isExcludedAnthropicEntry(agent)) continue
    const models = Array.isArray(group.models) ? group.models : []
    const existing = out.find((item) => item.agent === agent)
    if (existing) {
      for (const model of models) {
        const trimmed = typeof model === 'string' ? model.trim() : ''
        if (trimmed && !isExcludedAnthropicEntry(trimmed) && !existing.models.includes(trimmed)) {
          existing.models.push(trimmed)
        }
      }
    } else {
      const unique: string[] = []
      for (const model of models) {
        const trimmed = typeof model === 'string' ? model.trim() : ''
        if (trimmed && !isExcludedAnthropicEntry(trimmed) && !unique.includes(trimmed)) unique.push(trimmed)
      }
      out.push({ agent, models: unique })
    }
  }
  return out
}

function groupsFromJsonPayload(value: unknown): AgentModelGroup[] {
  if (Array.isArray(value)) return mergeGroups(groupsFromAgentList(value))
  if (!isRecord(value)) return []
  const groups: AgentModelGroup[] = []
  const result = value.result
  if (Array.isArray(result)) {
    groups.push(...groupsFromAgentList(result))
  } else if (isRecord(result)) {
    if (Array.isArray(result.agents)) {
      groups.push(...groupsFromAgentList(result.agents))
    } else if (Array.isArray(result.models)) {
      const agent = firstNonEmptyString([result.agent, value.agent])
      if (agent) groups.push({ agent, models: modelIdsFromList(result.models) })
    } else {
      const single = groupFromAgentEntry(result)
      if (single) groups.push(single)
    }
  }
  if (Array.isArray(value.agents)) {
    groups.push(...groupsFromAgentList(value.agents))
  }
  if (Array.isArray(value.models)) {
    const resultAgent = isRecord(result) ? result.agent : undefined
    const agent = firstNonEmptyString([value.agent, resultAgent])
    if (agent) groups.push({ agent, models: modelIdsFromList(value.models) })
  } else if (
    result === undefined &&
    value.agents === undefined &&
    (value.model !== undefined || value.models !== undefined)
  ) {
    const single = groupFromAgentEntry(value)
    if (single) groups.push(single)
  }
  return mergeGroups(groups)
}

const TEXT_LABEL_TOKENS = new Set([
  'model',
  'models',
  'id',
  'name',
  'provider',
  'status',
  'installed',
  'available',
  'default'
])

function parseAgentModelsText(text: string): AgentModelGroup[] {
  const groups: AgentModelGroup[] = []
  let current: AgentModelGroup | null = null
  for (const rawLine of text.split(/\r?\n/)) {
    if (!rawLine.trim()) continue
    const indented = rawLine[0] === ' ' || rawLine[0] === '\t'
    if (!indented) {
      const heading = rawLine.trim()
      if (!heading) continue
      if (heading.endsWith(':') || heading.endsWith('.')) continue
      if (/^[-=*_#]+$/.test(heading)) continue
      const existing = groups.find((group) => group.agent === heading)
      if (existing) {
        current = existing
      } else {
        current = { agent: heading, models: [] }
        groups.push(current)
      }
      continue
    }
    if (!current) continue
    const trimmed = rawLine.trim()
    if (!trimmed) continue
    if (trimmed.endsWith(':')) continue
    const tabIndex = trimmed.indexOf('\t')
    const cell = (tabIndex >= 0 ? trimmed.slice(0, tabIndex) : trimmed).trim()
    if (!cell) continue
    const token = cell.split(/\s+/)[0].trim()
    if (!token) continue
    if (token.endsWith(':')) continue
    if (TEXT_LABEL_TOKENS.has(token.toLowerCase())) continue
    if (!/[A-Za-z0-9]/.test(token)) continue
    if (!current.models.includes(token)) current.models.push(token)
  }
  return groups
}

export function parseAgentModelsOutput(raw: string): AgentModelGroup[] {
  const text = typeof raw === 'string' ? raw.trim() : ''
  if (!text) return []
  const attempt = tryParseJson(text)
  if (attempt.ok) return groupsFromJsonPayload(attempt.value)
  return mergeGroups(parseAgentModelsText(text))
}

function findExecutableOnPath(command: string, pathValue: string): string | undefined {
  if (!pathValue) return undefined
  const extensions = process.platform === 'win32' ? ['', '.exe', '.cmd', '.bat'] : ['']
  for (const dir of pathValue.split(path.delimiter)) {
    if (!dir) continue
    for (const extension of extensions) {
      const candidate = path.join(dir, `${command}${extension}`)
      try {
        const stat = fs.statSync(candidate)
        if (!stat.isFile()) continue
        fs.accessSync(candidate, fs.constants.X_OK)
        return candidate
      } catch {
        // keep scanning
      }
    }
  }
  return undefined
}

function detectInstalledAgents(env?: Record<string, string | undefined>): AgentCliInfo[] {
  const pathValue = (env && env.PATH !== undefined ? env.PATH : process.env.PATH) ?? ''
  return CLI_AGENTS.map((id) => {
    const found = findExecutableOnPath(id, pathValue)
    return { id, installed: Boolean(found), ...(found ? { path: found } : {}) }
  })
}

interface CommandResult {
  stdout: string
  stderr: string
  code: number
}

function runExecFile(
  command: string,
  args: string[],
  options: { timeoutMs: number; env: Record<string, string | undefined> }
): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    try {
      execFile(
        command,
        args,
        {
          timeout: options.timeoutMs,
          env: options.env as Record<string, string>,
          maxBuffer: 4 * 1024 * 1024,
          encoding: 'utf8',
          windowsHide: true
        },
        (error, stdout, stderr) => {
          if (!error) {
            resolve({
              stdout: typeof stdout === 'string' ? stdout : String(stdout ?? ''),
              stderr: typeof stderr === 'string' ? stderr : String(stderr ?? ''),
              code: 0
            })
            return
          }
          const raw = error as unknown as {
            code?: unknown
            stdout?: unknown
            stderr?: unknown
          }
          if (typeof raw.code === 'number') {
            resolve({
              stdout:
                typeof raw.stdout === 'string'
                  ? raw.stdout
                  : typeof stdout === 'string'
                    ? stdout
                    : '',
              stderr:
                typeof raw.stderr === 'string'
                  ? raw.stderr
                  : typeof stderr === 'string'
                    ? stderr
                    : '',
              code: raw.code
            })
            return
          }
          reject(error)
        }
      )
    } catch (error) {
      reject(error)
    }
  })
}

export async function discoverAgentsAndModels(options?: {
  timeoutMs?: number
  env?: Record<string, string | undefined>
}): Promise<AgentDiscovery> {
  const discoveredAt = new Date().toISOString()
  let agents: AgentCliInfo[] = CLI_AGENTS.map((id) => ({ id, installed: false }))
  try {
    const envOverride = options?.env && typeof options.env === 'object' ? options.env : {}
    agents = detectInstalledAgents(envOverride).filter((agent) => !isExcludedAnthropicEntry(agent.id))
    const timeoutMs =
      typeof options?.timeoutMs === 'number' &&
      Number.isFinite(options.timeoutMs) &&
      options.timeoutMs > 0
        ? Math.round(options.timeoutMs)
        : DEFAULT_DISCOVERY_TIMEOUT_MS
    const commandEnv: Record<string, string | undefined> = {
      ...(process.env as Record<string, string | undefined>),
      ...envOverride
    }
    const errors: string[] = []
    let models: AgentModelGroup[] = []

    try {
      const jsonResult = await runExecFile('orca', ['agent', 'models', '--json'], {
        timeoutMs,
        env: commandEnv
      })
      if (jsonResult.code !== 0) {
        errors.push(`orca agent models --json exited with code ${jsonResult.code}`)
      } else {
        const parsed = parseAgentModelsOutput(jsonResult.stdout)
        if (parsed.length > 0) models = parsed
      }
    } catch (error) {
      errors.push(`orca agent models --json failed: ${shorten(singleLine(errorText(error)), 200)}`)
    }

    if (models.length === 0) {
      try {
        const textResult = await runExecFile('orca', ['agent', 'models'], {
          timeoutMs,
          env: commandEnv
        })
        if (textResult.code !== 0) {
          errors.push(`orca agent models exited with code ${textResult.code}`)
        } else {
          const parsed = parseAgentModelsOutput(textResult.stdout)
          if (parsed.length > 0) models = parsed
        }
      } catch (error) {
        errors.push(`orca agent models failed: ${shorten(singleLine(errorText(error)), 200)}`)
      }
    }

    const discovery: AgentDiscovery = { agents, models, discoveredAt }
    if (models.length === 0 && errors.length > 0) discovery.errors = errors
    return discovery
  } catch (error) {
    return {
      agents,
      models: [],
      errors: [shorten(singleLine(errorText(error)), 200)],
      discoveredAt
    }
  }
}

// ---------------------------------------------------------------------------
// Planning and applying model actions

function suggestedSlugForAdd(rawSlug: unknown, title: string): string {
  if (typeof rawSlug === 'string' && rawSlug.trim()) {
    let candidate = rawSlug
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .replace(/-+/g, '-')
    candidate = candidate.slice(0, 64).replace(/-+$/g, '')
    if (candidate && SLUG_PATTERN.test(candidate)) return candidate
  }
  return slugifyTitle(title)
}

function allocatePlanSlug(base: string, reserved: Set<string>): string {
  if (!reserved.has(base)) {
    reserved.add(base)
    return base
  }
  for (let i = 2; i <= 100; i++) {
    const suffix = `-${i}`
    const head = base
      .slice(0, Math.max(1, 64 - suffix.length))
      .replace(/-+$/g, '')
    const candidate = `${head || 'topic'}${suffix}`
    if (SLUG_PATTERN.test(candidate) && !reserved.has(candidate)) {
      reserved.add(candidate)
      return candidate
    }
  }
  throw new MemoryError('INVALID_SLUG', `Unable to allocate a unique slug for "${base}".`)
}

interface PlanAndApplyInput {
  projectId: string
  root: string
  now: Date
  dryRun: boolean
  auditExisting?: boolean
  /** Run trigger recorded on trash entries (defaults to manual). */
  trigger?: string
  actions: RawModelAction[]
  existingNotes: Note[]
  /** Effective active-note cap; 0 means unlimited. */
  maxNotes: number
}

interface PlanAndApplyOutcome {
  plan: ConsolidationActionPlan[]
  added: number
  updated: number
  deleted: number
  skipped: number
}

function planAndApplyActions(input: PlanAndApplyInput): PlanAndApplyOutcome {
  const { projectId, root, now, dryRun, existingNotes } = input
  const auditExisting = input.auditExisting === true
  const maxNotes = normalizeMaxNotes(input.maxNotes)
  const actions = Array.isArray(input.actions) ? input.actions : []
  const plan: Array<ConsolidationActionPlan | undefined> = new Array(actions.length)
  const updatedIso = now.toISOString()
  const activeAtStart = existingNotes.filter((note) => !isNoteExpired(note, now)).length
  const reservedSlugs = new Set(existingNotes.map((note) => note.slug))
  let plannedAdds = 0
  let plannedDeletes = 0
  const requestedDeleteTrigger =
    typeof input.trigger === 'string' && input.trigger.trim() ? input.trigger.trim() : 'manual'
  const deleteTrigger = auditExisting ? 'audit' : requestedDeleteTrigger
  const plannedDeleteSlugs = new Set<string>()

  // Pass 1: validate deletes (and non-mutating entries) before adds so that freeing slots
  // and deleting old notes never depend on the model's action ordering.
  for (let index = 0; index < actions.length; index++) {
    const raw = actions[index]
    const type = actionTypeOf(raw)

    if (index >= MAX_ACTION_COUNT) {
      plan[index] = {
        action: type ?? 'noop',
        status: 'skip',
        reason: `Action limit reached (max ${MAX_ACTION_COUNT} per run)`
      }
      continue
    }

    if (!type) {
      const rawType =
        raw && typeof raw.action === 'string' && raw.action.trim()
          ? raw.action.trim().slice(0, MAX_TEXT_ECHO)
          : 'unknown'
      plan[index] = {
        action: 'noop',
        status: 'skip',
        reason: `Unsupported action type: ${rawType}`
      }
      continue
    }

    if (type === 'noop') {
      const entry: ConsolidationActionPlan = { action: 'noop', status: 'noop' }
      if (typeof raw.reason === 'string' && raw.reason.trim()) entry.reason = raw.reason.trim()
      plan[index] = entry
      continue
    }

    if (type !== 'delete') continue

    const targetRaw = raw.slug || raw.targetSlug || ''
    const target = typeof targetRaw === 'string' ? targetRaw.trim() : ''
    if (!target) {
      plan[index] = { action: 'delete', status: 'skip', reason: 'missing-slug' }
      continue
    }
    const existing = getNote(projectId, target, root)
    if (!existing) {
      const entry: ConsolidationActionPlan = { action: 'delete', status: 'skip', reason: 'not-found' }
      if (SLUG_PATTERN.test(target)) {
        entry.targetSlug = target
        entry.slug = target
      }
      plan[index] = entry
      continue
    }
    const reason = typeof raw.reason === 'string' ? raw.reason.trim() : ''
    if (!reason) {
      plan[index] = {
        action: 'delete',
        status: 'skip',
        targetSlug: existing.slug,
        slug: existing.slug,
        title: existing.title,
        category: existing.category,
        reason: 'missing-reason'
      }
      continue
    }
    if (plannedDeleteSlugs.has(existing.slug)) {
      plan[index] = {
        action: 'delete',
        status: 'skip',
        targetSlug: existing.slug,
        slug: existing.slug,
        title: existing.title,
        category: existing.category,
        reason: 'duplicate-delete'
      }
      continue
    }
    if (isTempNoteProtectedFromDelete(existing, now)) {
      plan[index] = {
        action: 'delete',
        status: 'skip',
        targetSlug: existing.slug,
        slug: existing.slug,
        title: existing.title,
        category: existing.category,
        reason: 'protected-temp'
      }
      continue
    }
    if (!auditExisting && isRecentNoteProtectedFromDelete(existing, now)) {
      plan[index] = {
        action: 'delete',
        status: 'skip',
        targetSlug: existing.slug,
        slug: existing.slug,
        title: existing.title,
        category: existing.category,
        reason: 'protected-recent'
      }
      continue
    }
    plannedDeleteSlugs.add(existing.slug)
    plannedDeletes++
    reservedSlugs.delete(existing.slug)
    if (dryRun) {
      plan[index] = {
        action: 'delete',
        status: 'apply',
        targetSlug: existing.slug,
        slug: existing.slug,
        title: existing.title,
        category: existing.category,
        description: existing.description,
        why: existing.why,
        how: existing.how,
        expiresAt: existing.expiresAt ?? null,
        reason
      }
      continue
    }
    try {
      const removed = deleteNote(projectId, existing.slug, {
        root,
        now,
        commit: false,
        reject: true,
        reason,
        trigger: deleteTrigger
      })
      plan[index] = {
        action: 'delete',
        status: 'applied',
        targetSlug: existing.slug,
        slug: removed.deleted?.slug ?? existing.slug,
        title: removed.deleted?.title ?? existing.title,
        category: existing.category,
        description: existing.description,
        why: existing.why,
        how: existing.how,
        expiresAt: existing.expiresAt ?? null,
        reason,
        commit: removed.commit
      }
    } catch (error) {
      plannedDeletes = Math.max(0, plannedDeletes - 1)
      plannedDeleteSlugs.delete(existing.slug)
      reservedSlugs.add(existing.slug)
      plan[index] = {
        action: 'delete',
        status: 'skip',
        targetSlug: existing.slug,
        slug: existing.slug,
        title: existing.title,
        reason: applyErrorReason(error)
      }
    }
  }

  // Pass 2: adds and updates (deletes already applied, so the active-note cap sees freed slots).
  for (let index = 0; index < actions.length; index++) {
    if (plan[index]) continue
    const raw = actions[index]
    const type = actionTypeOf(raw)
    if (type !== 'add' && type !== 'update') continue

    if (type === 'add') {
      const fields = validateCandidateFields({
        title: raw.title,
        category: raw.category,
        description: raw.description,
        why: raw.why,
        how: raw.how
      })
      if (!fields.ok) {
        plan[index] = { action: 'add', status: 'skip', reason: fields.reason }
        continue
      }
      if ([...fields.title].length > MAX_TITLE_LENGTH) {
        plan[index] = { action: 'add', status: 'skip', reason: 'title-too-long' }
        continue
      }
      if ([...fields.description].length > MAX_DESCRIPTION_LENGTH) {
        plan[index] = { action: 'add', status: 'skip', reason: 'description-too-long' }
        continue
      }
      let expiresAt: string | null = null
      if (raw.expiresAt !== undefined && raw.expiresAt !== null) {
        const normalized = normalizeExpiresAtValue(raw.expiresAt)
        if (normalized === null) {
          plan[index] = { action: 'add', status: 'skip', reason: 'invalid-expires-at' }
          continue
        }
        expiresAt = normalized
      }
      if (fields.category === 'temp' && !expiresAt) {
        plan[index] = { action: 'add', status: 'skip', reason: 'temp-requires-expires-at' }
        continue
      }
      if (findSecretField(fields)) {
        // Never echo candidate content in the plan when a credential is present.
        plan[index] = { action: 'add', status: 'skip', reason: 'secret-detected' }
        continue
      }
      const baseSlug = suggestedSlugForAdd(raw.slug, fields.title)
      if (isRejectedCandidate(projectId, { title: fields.title, description: fields.description }, root)) {
        plan[index] = {
          action: 'add',
          status: 'skip',
          slug: baseSlug,
          title: fields.title,
          category: fields.category,
          description: fields.description,
          why: fields.why,
          how: fields.how,
          expiresAt,
          reason: 'rejected'
        }
        continue
      }
      if (maxNotes > 0 && activeAtStart + plannedAdds - plannedDeletes >= maxNotes) {
        plan[index] = {
          action: 'add',
          status: 'skip',
          slug: baseSlug,
          title: fields.title,
          category: fields.category,
          description: fields.description,
          why: fields.why,
          how: fields.how,
          expiresAt,
          reason: 'limit-reached'
        }
        continue
      }
      const slugPreview = allocatePlanSlug(baseSlug, reservedSlugs)
      const bytes = estimateNoteBytes({
        id: 'note_000000000000',
        slug: slugPreview,
        title: fields.title,
        category: fields.category,
        description: fields.description,
        why: fields.why,
        how: fields.how,
        expiresAt,
        updated: updatedIso,
        source: 'auto',
        history: []
      })
      if (bytes > MAX_NOTE_BYTES) {
        plan[index] = {
          action: 'add',
          status: 'skip',
          slug: slugPreview,
          title: fields.title,
          category: fields.category,
          description: fields.description,
          why: fields.why,
          how: fields.how,
          expiresAt,
          reason: 'note-too-large'
        }
        continue
      }
      if (dryRun) {
        plan[index] = {
          action: 'add',
          status: 'apply',
          slug: slugPreview,
          title: fields.title,
          category: fields.category,
          description: fields.description,
          why: fields.why,
          how: fields.how,
          expiresAt
        }
        plannedAdds++
        continue
      }
      try {
        const saved = saveNote(
          projectId,
          {
            slug: slugPreview,
            title: fields.title,
            category: fields.category,
            description: fields.description,
            why: fields.why,
            how: fields.how,
            expiresAt,
            source: 'auto'
          },
          { root, now, commit: false, maxNotes }
        )
        plan[index] = {
          action: 'add',
          status: 'applied',
          slug: saved.note.slug,
          title: saved.note.title,
          category: saved.note.category,
          description: saved.note.description,
          why: saved.note.why,
          how: saved.note.how,
          expiresAt: saved.note.expiresAt,
          commit: saved.commit
        }
        plannedAdds++
      } catch (error) {
        plan[index] = {
          action: 'add',
          status: 'skip',
          slug: slugPreview,
          title: fields.title,
          category: fields.category,
          reason: applyErrorReason(error)
        }
      }
      continue
    }

    // update
    const targetRaw = raw.slug || raw.targetSlug || ''
    const target = typeof targetRaw === 'string' ? targetRaw.trim() : ''
    if (!target) {
      plan[index] = { action: 'update', status: 'skip', reason: 'missing-slug' }
      continue
    }
    const existing = getNote(projectId, target, root)
    if (!existing) {
      const entry: ConsolidationActionPlan = { action: 'update', status: 'skip', reason: 'not-found' }
      if (SLUG_PATTERN.test(target)) {
        entry.targetSlug = target
        entry.slug = target
      }
      plan[index] = entry
      continue
    }
    const fields = validateCandidateFields({
      title: typeof raw.title === 'string' && raw.title.trim() ? raw.title : existing.title,
      category:
        typeof raw.category === 'string' && raw.category.trim() ? raw.category : existing.category,
      description:
        typeof raw.description === 'string' && raw.description.trim()
          ? raw.description
          : existing.description,
      why: typeof raw.why === 'string' && raw.why.trim() ? raw.why : existing.why,
      how: typeof raw.how === 'string' && raw.how.trim() ? raw.how : existing.how
    })
    if (!fields.ok) {
      plan[index] = {
        action: 'update',
        status: 'skip',
        targetSlug: existing.slug,
        slug: existing.slug,
        reason: fields.reason
      }
      continue
    }
    if ([...fields.title].length > MAX_TITLE_LENGTH) {
      plan[index] = {
        action: 'update',
        status: 'skip',
        targetSlug: existing.slug,
        slug: existing.slug,
        reason: 'title-too-long'
      }
      continue
    }
    if ([...fields.description].length > MAX_DESCRIPTION_LENGTH) {
      plan[index] = {
        action: 'update',
        status: 'skip',
        targetSlug: existing.slug,
        slug: existing.slug,
        reason: 'description-too-long'
      }
      continue
    }
    let expiresAt: string | null = existing.expiresAt ?? null
    if ('expiresAt' in raw) {
      if (raw.expiresAt === null || raw.expiresAt === undefined) {
        expiresAt = null
      } else if (typeof raw.expiresAt === 'string') {
        const trimmed = raw.expiresAt.trim()
        if (!trimmed) {
          expiresAt = null
        } else {
          const normalized = normalizeExpiresAtValue(trimmed)
          if (normalized === null) {
            plan[index] = {
              action: 'update',
              status: 'skip',
              targetSlug: existing.slug,
              slug: existing.slug,
              reason: 'invalid-expires-at'
            }
            continue
          }
          expiresAt = normalized
        }
      }
    }
    if (fields.category === 'temp' && !expiresAt) {
      plan[index] = {
        action: 'update',
        status: 'skip',
        targetSlug: existing.slug,
        slug: existing.slug,
        reason: 'temp-requires-expires-at'
      }
      continue
    }
    if (findSecretField(fields)) {
      plan[index] = {
        action: 'update',
        status: 'skip',
        targetSlug: existing.slug,
        slug: existing.slug,
        reason: 'secret-detected'
      }
      continue
    }
    if (isRejectedCandidate(projectId, { title: fields.title, description: fields.description }, root)) {
      plan[index] = {
        action: 'update',
        status: 'skip',
        targetSlug: existing.slug,
        slug: existing.slug,
        title: fields.title,
        category: fields.category,
        reason: 'rejected'
      }
      continue
    }
    const history = foldHistory(existing, fields.why, fields.how)
    const bytes = estimateNoteBytes({
      id: existing.id,
      slug: existing.slug,
      title: fields.title,
      category: fields.category,
      description: fields.description,
      why: fields.why,
      how: fields.how,
      expiresAt,
      updated: updatedIso,
      source: 'auto',
      history
    })
    if (bytes > MAX_NOTE_BYTES) {
      plan[index] = {
        action: 'update',
        status: 'skip',
        targetSlug: existing.slug,
        slug: existing.slug,
        title: fields.title,
        category: fields.category,
        reason: 'note-too-large'
      }
      continue
    }
    if (dryRun) {
      plan[index] = {
        action: 'update',
        status: 'apply',
        targetSlug: existing.slug,
        slug: existing.slug,
        title: fields.title,
        category: fields.category,
        description: fields.description,
        why: fields.why,
        how: fields.how,
        expiresAt
      }
      continue
    }
    try {
      const saved = saveNote(
        projectId,
        {
          id: existing.id,
          slug: existing.slug,
          title: fields.title,
          category: fields.category,
          description: fields.description,
          why: fields.why,
          how: fields.how,
          expiresAt,
          source: 'auto'
        },
        { root, now, commit: false }
      )
      plan[index] = {
        action: 'update',
        status: 'applied',
        targetSlug: existing.slug,
        slug: saved.note.slug,
        title: saved.note.title,
        category: saved.note.category,
        description: saved.note.description,
        why: saved.note.why,
        how: saved.note.how,
        expiresAt: saved.note.expiresAt,
        commit: saved.commit
      }
    } catch (error) {
      plan[index] = {
        action: 'update',
        status: 'skip',
        targetSlug: existing.slug,
        slug: existing.slug,
        title: fields.title,
        category: fields.category,
        reason: applyErrorReason(error)
      }
    }
  }

  const finalPlan = plan.filter((entry): entry is ConsolidationActionPlan => Boolean(entry))
  const countByAction = (action: ConsolidationActionType): number =>
    finalPlan.filter(
      (entry) =>
        entry.action === action &&
        (dryRun ? entry.status === 'apply' : entry.status === 'applied')
    ).length

  return {
    plan: finalPlan,
    added: countByAction('add'),
    updated: countByAction('update'),
    deleted: countByAction('delete'),
    skipped: finalPlan.filter((entry) => entry.status === 'skip').length
  }
}

// ---------------------------------------------------------------------------
// Consolidation run

// ---------------------------------------------------------------------------
// Two-stage existing-memory audit pipeline (thin global plan + per-group merge)

function simulateNotesAfterPlan(
  notes: Note[],
  plan: ConsolidationActionPlan[],
  now: Date,
  options: { includeAdds: boolean }
): Note[] {
  const bySlug = new Map(notes.map((note) => [note.slug, note]))
  for (const entry of plan) {
    if (!entry || entry.status !== 'apply') continue
    if (entry.action === 'delete') {
      const slug = entry.targetSlug || entry.slug
      if (slug) bySlug.delete(slug)
      continue
    }
    if (entry.action === 'update') {
      const slug = entry.targetSlug || entry.slug
      const existing = slug ? bySlug.get(slug) : undefined
      if (!existing) continue
      bySlug.set(existing.slug, {
        ...existing,
        title: entry.title ?? existing.title,
        category: entry.category ?? existing.category,
        description: entry.description ?? existing.description,
        why: entry.why ?? existing.why,
        how: entry.how ?? existing.how,
        expiresAt: 'expiresAt' in entry ? entry.expiresAt ?? null : existing.expiresAt,
        updated: now.toISOString()
      })
      continue
    }
    if (entry.action === 'add' && options.includeAdds && entry.slug) {
      bySlug.set(entry.slug, {
        id: 'note_preview',
        slug: entry.slug,
        title: entry.title ?? '',
        category: entry.category ?? 'reference',
        description: entry.description ?? '',
        updated: now.toISOString(),
        expiresAt: entry.expiresAt ?? null,
        source: 'auto',
        why: entry.why ?? '',
        how: entry.how ?? '',
        content: '',
        historyCount: 0
      })
    }
  }
  return [...bySlug.values()]
}

function combineOutcomes(
  first: PlanAndApplyOutcome | null,
  second: PlanAndApplyOutcome | null
): PlanAndApplyOutcome {
  const left = first ?? { plan: [], added: 0, updated: 0, deleted: 0, skipped: 0 }
  const right = second ?? { plan: [], added: 0, updated: 0, deleted: 0, skipped: 0 }
  return {
    plan: [...left.plan, ...right.plan],
    added: left.added + right.added,
    updated: left.updated + right.updated,
    deleted: left.deleted + right.deleted,
    skipped: left.skipped + right.skipped
  }
}

interface TwoStageAuditInput {
  projectId: string
  root: string
  now: Date
  dryRun: boolean
  trigger: string
  items: CollectedItem[]
  existingNotes: Note[]
  rules: string
  rejected: RejectedEntry[]
  maxNotes: number
  projectName: string
  signal?: AbortSignal
  invokeModel: (system: string, user: string) => Promise<{ content: string; tokens: TokenUsage }>
}

interface TwoStageAuditResult {
  outcome: PlanAndApplyOutcome
  tokens: TokenUsage
  summary: string
}

async function runTwoStageAudit(input: TwoStageAuditInput): Promise<TwoStageAuditResult> {
  const {
    projectId,
    root,
    now,
    dryRun,
    trigger,
    items,
    existingNotes,
    rules,
    rejected,
    maxNotes,
    projectName,
    signal,
    invokeModel
  } = input
  let tokens = emptyTokens()
  const summaryParts: string[] = []
  let currentNotes = existingNotes.slice()
  let incrementalOutcome: PlanAndApplyOutcome | null = null
  let incrementalActions: RawModelAction[] | null = null

  // Incremental items first: consume new work items with the existing single-stage contract,
  // then audit the updated existing notes with the two-stage pipeline.
  if (items.length > 0) {
    const systemPrompt = buildSystemPrompt(rules, {
      existing: existingNotes,
      rejected,
      now,
      maxNotes,
      maxNoteBytes: MAX_NOTE_BYTES,
      auditExisting: false
    })
    const userContent = buildUserContent(items, now, projectName, {
      auditExisting: false,
      existingCount: existingNotes.length
    })
    const incremental = await invokeModel(systemPrompt, userContent)
    tokens = addTokens(tokens, incremental.tokens)
    const parsed = parseModelOutput(incremental.content)
    if (parsed.summary) summaryParts.push(parsed.summary)
    incrementalActions = parsed.actions
    incrementalOutcome = planAndApplyActions({
      projectId,
      root,
      now,
      dryRun: true,
      auditExisting: false,
      trigger,
      actions: parsed.actions,
      existingNotes,
      maxNotes
    })
    currentNotes = simulateNotesAfterPlan(existingNotes, incrementalOutcome.plan, now, {
      includeAdds: !dryRun
    })
  }

  const auditNotes = currentNotes
  const notesBySlug = new Map(auditNotes.map((note) => [note.slug, note]))

  // Stage 1: global light planning over the thin index only.
  const stage1System = buildSystemPrompt(rules, {
    existing: auditNotes,
    rejected: [],
    now,
    maxNotes,
    maxNoteBytes: MAX_NOTE_BYTES,
    auditExisting: true
  })
  const stage1User = buildUserContent([], now, projectName, {
    auditExisting: true,
    existingCount: auditNotes.length
  })
  const stage1 = await invokeModel(stage1System, stage1User)
  tokens = addTokens(tokens, stage1.tokens)
  const parsedAudit = parseAuditPlanOutput(stage1.content)
  if (parsedAudit.summary) summaryParts.push(parsedAudit.summary)
  const resolved = resolveAuditPlan(parsedAudit, auditNotes, now)
  const groupSkips: ConsolidationActionPlan[] = [...resolved.skipEntries]

  // Stage 2: local deep merge per valid group; a failed group never deletes its sources.
  const mergeResults: Array<{ update: RawModelAction; deletes: RawModelAction[] }> = []
  for (const group of resolved.groups) {
    if (signal?.aborted) {
      throw new MemoryError('MODEL_REQUEST_FAILED', 'Audit merge was aborted.')
    }
    const targetNote = notesBySlug.get(group.targetSlug)
    const sourceNotes = group.sourceSlugs
      .map((slug) => notesBySlug.get(slug))
      .filter((note): note is Note => Boolean(note))
    if (!targetNote || sourceNotes.length !== group.sourceSlugs.length) {
      groupSkips.push(auditGroupSkipEntry(group.targetSlug, targetNote, 'not-found'))
      continue
    }
    const mergeSystem = buildMergeSystemPrompt(rules, {
      targetSlug: group.targetSlug,
      goal: group.goal,
      now,
      maxNoteBytes: MAX_NOTE_BYTES
    })
    const mergeUser = buildMergeUserContent({
      projectName,
      targetSlug: group.targetSlug,
      goal: group.goal,
      notes: [targetNote, ...sourceNotes]
    })
    let mergeContent = ''
    try {
      const mergeCall = await invokeModel(mergeSystem, mergeUser)
      tokens = addTokens(tokens, mergeCall.tokens)
      mergeContent = mergeCall.content
    } catch (error) {
      if (signal?.aborted) throw error
      groupSkips.push(auditGroupSkipEntry(group.targetSlug, targetNote, 'merge-failed'))
      continue
    }
    const parsedMerge = parseMergeModelOutput(mergeContent)
    if (!parsedMerge.ok) {
      groupSkips.push(auditGroupSkipEntry(group.targetSlug, targetNote, parsedMerge.reason))
      continue
    }
    const validated = validateMergeAction({
      parsed: parsedMerge.value,
      targetNote,
      targetSlug: group.targetSlug,
      sourceSlugs: group.sourceSlugs,
      projectId,
      root,
      now
    })
    if (!validated.ok) {
      groupSkips.push(auditGroupSkipEntry(group.targetSlug, targetNote, validated.reason))
      continue
    }
    mergeResults.push({ update: validated.update, deletes: validated.deletes })
  }

  // All model stages succeeded: apply the incremental plan first (non-dry runs), then audit.
  let applyNotes = auditNotes
  if (!dryRun && incrementalActions) {
    incrementalOutcome = planAndApplyActions({
      projectId,
      root,
      now,
      dryRun: false,
      auditExisting: false,
      trigger,
      actions: incrementalActions,
      existingNotes,
      maxNotes
    })
    applyNotes = listNotes(projectId, root)
  }

  // Apply stage-1 deletes and stage-2 updates first; only successful updates release source deletes.
  const deleteCount = resolved.deleteActions.length
  const firstActions: RawModelAction[] = [
    ...resolved.deleteActions,
    ...mergeResults.map((result) => result.update)
  ]
  const batch1 = planAndApplyActions({
    projectId,
    root,
    now,
    dryRun,
    auditExisting: true,
    trigger,
    actions: firstActions,
    existingNotes: applyNotes,
    maxNotes
  })
  const sourceDeletes: RawModelAction[] = []
  for (let index = 0; index < mergeResults.length; index++) {
    const entry = batch1.plan[deleteCount + index]
    const success = Boolean(entry && (dryRun ? entry.status === 'apply' : entry.status === 'applied'))
    if (success) sourceDeletes.push(...mergeResults[index].deletes)
  }
  let batch2: PlanAndApplyOutcome | null = null
  if (sourceDeletes.length > 0) {
    batch2 = planAndApplyActions({
      projectId,
      root,
      now,
      dryRun,
      auditExisting: true,
      trigger,
      actions: sourceDeletes,
      existingNotes: dryRun ? auditNotes : listNotes(projectId, root),
      maxNotes
    })
  }
  const auditPlan: ConsolidationActionPlan[] = [
    ...batch1.plan,
    ...(batch2 ? batch2.plan : []),
    ...groupSkips
  ]
  const auditOutcome: PlanAndApplyOutcome = {
    plan: auditPlan,
    added: batch1.added + (batch2 ? batch2.added : 0),
    updated: batch1.updated + (batch2 ? batch2.updated : 0),
    deleted: batch1.deleted + (batch2 ? batch2.deleted : 0),
    skipped: batch1.skipped + (batch2 ? batch2.skipped : 0) + groupSkips.length
  }
  const outcome = combineOutcomes(incrementalOutcome, auditOutcome)
  return { outcome, tokens, summary: summaryParts.filter(Boolean).join(' ') }
}

export function collectProgressPatch(
  collectResult: CollectResult | null | undefined
): { sessionWatermarks?: Record<string, number>; sourceWatermarks?: SourceWatermarks } {
  const patch: {
    sessionWatermarks?: Record<string, number>
    sourceWatermarks?: SourceWatermarks
  } = {}
  if (!isRecord(collectResult)) return patch
  const rawSessions = collectResult.sessionWatermarks
  if (isRecord(rawSessions)) {
    const sessions: Record<string, number> = {}
    for (const [key, value] of Object.entries(rawSessions)) {
      const sessionId = key.trim()
      if (!sessionId) continue
      const numeric = typeof value === 'number' ? value : Number(value)
      if (!Number.isFinite(numeric) || numeric < 0) continue
      sessions[sessionId] = Math.trunc(numeric)
    }
    if (Object.keys(sessions).length > 0) patch.sessionWatermarks = sessions
  }
  const rawSources = collectResult.sourceWatermarks
  if (isRecord(rawSources)) {
    const sources: SourceWatermarks = {}
    for (const key of ['orcaTasks', 'kimi', 'sessionActivity'] as const) {
      const value = rawSources[key]
      if (typeof value === 'string' && value.trim()) sources[key] = value
    }
    if (Object.keys(sources).length > 0) patch.sourceWatermarks = sources
  }
  return patch
}

async function runConsolidation(input: ConsolidateInput & { projectId: string }): Promise<ConsolidateResult> {
  const startedAt = Date.now()
  // `ranAt` is the real wall-clock start of this execution (after any queue wait), while `now`
  // stays the logical clock for expiry/watermark decisions so injected clocks keep tests
  // deterministic. Serial projects therefore never share a misleading `ranAt` timestamp.
  const ranAt = new Date(startedAt).toISOString()
  const projectId = input.projectId
  const root = resolveRoot(input.root)
  const config = input.config ?? loadConfig(root)
  const meta = input.projectMeta ?? getProjectMeta(projectId, root)
  if (!meta) throw new MemoryError('PROJECT_NOT_FOUND', `Project not found: ${projectId}`)
  const maxNotes = resolveEffectiveMaxNotes(config.maxNotes, meta.maxNotes)
  const now = resolveNow(input.now)
  const requestedDryRun = Boolean(input.dryRun)
  const requestedTrigger: GlobalRunTrigger =
    input.trigger === 'scheduled' ||
    input.trigger === 'catch-up' ||
    input.trigger === 'debounce' ||
    input.trigger === 'manual'
      ? input.trigger
      : 'manual'
  const auditTrigger = requestedTrigger === 'scheduled' || requestedTrigger === 'catch-up'
  // Scheduled and catch-up runs default to auditing existing notes; debounce/manual runs stay
  // incremental unless the caller explicitly requests auditExisting.
  const auditExisting =
    input.auditExisting === true || (input.auditExisting === undefined && auditTrigger)
  const existingNotes = listNotes(projectId, root)
  // Scheduled/catch-up audits auto-apply by default (including compliant deletes). Only an
  // explicit config opt-out (`auditAutoDelete: false`) falls back to a persisted preview.
  const safeAuditPreview =
    !requestedDryRun &&
    auditExisting &&
    auditTrigger &&
    config?.auditAutoDelete === false &&
    existingNotes.length > 0
  const dryRun = requestedDryRun || safeAuditPreview
  if (!dryRun) {
    try {
      purgeExpiredTrash(projectId, root, now)
    } catch {
      // Trash housekeeping is best effort and must never block consolidation.
    }
  }
  const runTrigger: GlobalRunTrigger = requestedDryRun ? 'preview' : requestedTrigger
  const elapsedMs = (): number => Math.max(0, Math.round(Date.now() - startedAt))
  const zeroCounts = (): ConsolidationCounts => ({ added: 0, updated: 0, deleted: 0, expired: 0, skipped: 0 })
  const recordGlobalRun = (record: Omit<GlobalRunRecord, 'id'>): void => {
    try {
      appendGlobalRun(record, { root })
    } catch {
      // Global run history is best-effort: never mask a failure or block a result.
    }
  }
  const identityFor = (execution: ExecutionConfig): { mode: ExecutionMode; model: string; agent?: string } => {
    const cli = execution.mode === 'agent-cli'
    const agent = cli && execution.agent ? execution.agent : undefined
    return {
      mode: execution.mode,
      model: cli ? execution.model || 'default' : execution.model || 'unset',
      ...(agent ? { agent } : {})
    }
  }

  let eff: ExecutionConfig
  try {
    eff = resolveExecution(config, meta, input.executionOverride)
  } catch (error) {
    const keyToScrub = typeof input.apiKey === 'string' ? input.apiKey : ''
    const message = scrubKey(errorText(error), keyToScrub)
    const fallbackCli = config?.execution?.mode === 'agent-cli'
    const fallbackModel =
      typeof config?.execution?.model === 'string' ? config.execution.model.trim() : ''
    const fallbackAgent =
      fallbackCli && typeof config?.execution?.agent === 'string' && config.execution.agent.trim()
        ? config.execution.agent.trim()
        : undefined
    recordGlobalRun({
      ranAt,
      projectId,
      projectName: meta.name,
      trigger: runTrigger,
      status: 'error',
      ...(auditExisting ? { auditExisting: true } : {}),
      mode: fallbackCli ? 'agent-cli' : 'openai-http',
      model: fallbackCli ? fallbackModel || 'default' : fallbackModel || 'unset',
      ...(fallbackAgent ? { agent: fallbackAgent } : {}),
      durationMs: elapsedMs(),
      collected: 0,
      tokens: fallbackCli ? null : emptyTokens(),
      counts: zeroCounts(),
      commit: null,
      summary: 'Consolidation failed',
      error: message
    })
    if (error instanceof MemoryError) throw error
    throw new MemoryError('CONSOLIDATION_FAILED', message)
  }

  const modelLabel = effectiveModelLabel(eff)
  const identity = identityFor(eff)
  const isCli = eff.mode === 'agent-cli'
  const watermark = loadWatermark(projectId, root)
  const collect = input.collectImpl ?? collectIncrementalIsolated
  const apiKey = input.apiKey ?? getApiKey(root)
  let collectedCount = 0
  let tokensSoFar: TokenUsage = emptyTokens()

  try {
    const collectResult: CollectResult = input.precollected
      ? input.precollected
      : await collect({
          projectPath: meta.path,
          worktreePaths: Array.isArray(meta.worktreePaths) ? meta.worktreePaths : [],
          processedIds: Array.isArray(watermark?.processedIds) ? watermark.processedIds : [],
          sessionWatermarks: watermark?.sessionWatermarks,
          sourceWatermarks: watermark?.sourceWatermarks,
          orcaDbPath: config?.collector?.orcaDbPath,
          kimiHome: config?.collector?.kimiHome,
          orcaRepoId: input.collectorContext?.orcaRepoId,
          workspaces: input.collectorContext?.workspaces,
          sessionDbPath: input.collectorContext?.sessionDbPath ?? config?.collector?.sessionDbPath,
          botsRoot: input.collectorContext?.botsRoot ?? config?.collector?.botsRoot,
          projectName: meta.name
        })
    const progressPatch = collectProgressPatch(collectResult)
    const items: CollectedItem[] = (Array.isArray(collectResult?.items) ? collectResult.items : []).filter(
      (item): item is CollectedItem => Boolean(item) && typeof item === 'object'
    )
    collectedCount = items.length

    if (items.length === 0 && !(auditExisting && existingNotes.length > 0)) {
      const skippedResult: ConsolidateResult = {
        status: 'skipped',
        dryRun,
        projectId,
        projectName: meta.name,
        ranAt,
        mode: eff.mode,
        model: modelLabel,
        collected: 0,
        actions: [],
        summary: 'No new work items; model call skipped.',
        tokens: emptyTokens(),
        counts: zeroCounts()
      }
      if (!dryRun) {
        updateWatermark(
          projectId,
          {
            lastCheckedAt: now.toISOString(),
            ...progressPatch,
            run: {
              at: now.toISOString(),
              model: modelLabel,
              mode: eff.mode,
              added: 0,
              updated: 0,
              deleted: 0,
              expired: 0,
              skipped: 0,
              tokens: emptyTokens(),
              commit: null,
              summary: 'No new work items; skipped model call.',
              skippedReason: 'no-new-items'
            }
          },
          { root }
        )
      }
      recordGlobalRun({
        ranAt,
        projectId,
        projectName: meta.name,
        trigger: runTrigger,
        status: 'skipped',
        ...identity,
        durationMs: elapsedMs(),
        collected: 0,
        tokens: emptyTokens(),
        counts: zeroCounts(),
        commit: null,
        summary: 'No new work items; model call skipped.',
        error: null
      })
      return skippedResult
    }

    const rejected = getRejected(projectId, root)
    const rules = resolveRules(config, meta)
    const invokeModel = async (
      system: string,
      user: string
    ): Promise<{ content: string; tokens: TokenUsage }> => {
      const result = isCli
        ? await callAgentCli(eff, {
            agentRunner: input.agentRunner,
            system,
            user,
            cwd: meta.path,
            signal: input.signal
          })
        : await callOpenAiHttp(eff, {
            apiKey,
            system,
            user,
            fetchImpl: input.fetchImpl,
            signal: input.signal
          })
      tokensSoFar = addTokens(tokensSoFar, result.tokens)
      return result
    }

    let summary = ''
    let tokens: TokenUsage = emptyTokens()
    let outcome: PlanAndApplyOutcome
    if (auditExisting && existingNotes.length > 0) {
      const pipeline = await runTwoStageAudit({
        projectId,
        root,
        now,
        dryRun,
        trigger: requestedTrigger,
        items,
        existingNotes,
        rules,
        rejected,
        maxNotes,
        projectName: meta.name,
        signal: input.signal,
        invokeModel
      })
      outcome = pipeline.outcome
      tokens = pipeline.tokens
      summary = pipeline.summary
    } else {
      const systemPrompt = buildSystemPrompt(rules, {
        existing: existingNotes,
        rejected,
        now,
        maxNotes,
        maxNoteBytes: MAX_NOTE_BYTES,
        auditExisting: false
      })
      const userContent = buildUserContent(items, now, meta.name, {
        auditExisting: false,
        existingCount: existingNotes.length
      })
      const modelResult = await invokeModel(systemPrompt, userContent)
      tokens = modelResult.tokens
      const parsed = parseModelOutput(modelResult.content)
      summary = parsed.summary
      outcome = planAndApplyActions({
        projectId,
        root,
        now,
        dryRun,
        auditExisting: false,
        trigger: requestedTrigger,
        actions: parsed.actions,
        existingNotes,
        maxNotes
      })
    }

    if (!dryRun) {
      const swept = sweepExpired(projectId, now, { root, commit: false })
      const expired = Array.isArray(swept?.removed) ? swept.removed.length : 0
      rebuildIndex(projectId, { root, now, commit: false })
      const changed = outcome.added + outcome.updated + outcome.deleted + expired > 0
      let commit: string | null = null
      if (changed) {
        commit = commitProject(
          projectId,
          `consolidate: +${outcome.added} ~${outcome.updated} -${outcome.deleted} !${expired}`,
          root
        )
        if (!commit) {
          throw new MemoryError(
            'COMMIT_FAILED',
            'Changes were written but the Git commit failed; the watermark was not advanced.'
          )
        }
        maybeCompactGitRepo(getProjectDir(projectId, root))
      }
      if (input.keepJob !== true) clearConsolidateJob(projectId, root)
      const counts: ConsolidationCounts = {
        added: outcome.added,
        updated: outcome.updated,
        deleted: outcome.deleted,
        expired,
        skipped: outcome.skipped
      }
      const processedIdsToAdd = items
        .map((item) => (item && typeof item.id === 'string' ? item.id : ''))
        .filter((id) => id.length > 0)
      const run: RunRecord = {
        at: now.toISOString(),
        model: modelLabel,
        mode: eff.mode,
        added: counts.added,
        updated: counts.updated,
        deleted: counts.deleted,
        expired: counts.expired,
        skipped: counts.skipped,
        tokens,
        commit,
        summary: summary || (auditExisting ? 'Existing-memory audit completed.' : 'Consolidated incremental work.'),
        ...(auditExisting ? { auditExisting: true } : {})
      }
      updateWatermark(
        projectId,
        {
          processedIdsToAdd,
          lastConsolidatedAt: now.toISOString(),
          lastCheckedAt: now.toISOString(),
          ...progressPatch,
          ...(commit ? { lastCommit: commit } : {}),
          run
        },
        { root }
      )
      const completedSummary =
        summary || (auditExisting ? 'Existing-memory audit completed.' : 'Consolidation completed.')
      recordGlobalRun({
        ranAt,
        projectId,
        projectName: meta.name,
        trigger: runTrigger,
        status: 'completed',
        ...(auditExisting ? { auditExisting: true } : {}),
        ...identity,
        durationMs: elapsedMs(),
        collected: items.length,
        tokens: isCli ? null : tokens,
        counts,
        commit,
        summary: completedSummary,
        error: null
      })
      return {
        status: 'completed',
        dryRun: false,
        projectId,
        projectName: meta.name,
        ranAt,
        mode: eff.mode,
        model: modelLabel,
        collected: items.length,
        actions: outcome.plan,
        summary: completedSummary,
        tokens,
        counts,
        commit,
        collectedIds: processedIdsToAdd,
        ...(auditExisting ? { auditExisting: true } : {})
      }
    }

    const expired = existingNotes.filter((note) => isNoteExpired(note, now)).length
    const counts: ConsolidationCounts = {
      added: outcome.added,
      updated: outcome.updated,
      deleted: outcome.deleted,
      expired,
      skipped: outcome.skipped
    }
    const previewSummary =
      summary || (auditExisting ? 'Existing-memory audit preview.' : 'Dry run preview.')
    recordGlobalRun({
      ranAt,
      projectId,
      projectName: meta.name,
      trigger: runTrigger,
      status: 'preview',
      ...(auditExisting ? { auditExisting: true } : {}),
      ...identity,
      durationMs: elapsedMs(),
      collected: items.length,
      tokens: isCli ? null : tokens,
      counts,
      commit: null,
      summary: previewSummary,
      error: null
    })
    const previewId = `pv_${crypto.randomBytes(6).toString('hex')}`
    const previewResult: ConsolidateResult = {
      status: 'preview',
      dryRun: true,
      projectId,
      projectName: meta.name,
      ranAt,
      mode: eff.mode,
      model: modelLabel,
      collected: items.length,
      actions: outcome.plan,
      summary: previewSummary,
      tokens,
      counts,
      commit: null,
      collectedIds: items
        .map((item) => (item && typeof item.id === 'string' ? item.id : ''))
        .filter((id) => id.length > 0),
      previewId,
      ...(auditExisting ? { auditExisting: true } : {})
    }
    if (safeAuditPreview) {
      const job: ConsolidateJobView = {
        jobId: previewId,
        previewId,
        projectId,
        status: 'completed',
        startedAt: now.toISOString(),
        finishedAt: now.toISOString(),
        request: { dryRun: true, trigger: requestedTrigger, auditExisting: true },
        result: previewResult
      }
      try {
        saveConsolidateJob(job, root)
      } catch {
        // Preview persistence is best effort; the result is still returned to the caller.
      }
      try {
        updateWatermark(
          projectId,
          {
            lastConsolidatedAt: now.toISOString(),
            lastCheckedAt: now.toISOString(),
            run: {
              at: now.toISOString(),
              model: modelLabel,
              mode: eff.mode,
              added: 0,
              updated: 0,
              deleted: 0,
              expired: 0,
              skipped: outcome.skipped,
              tokens,
              commit: null,
              summary: previewSummary,
              dryRun: true,
              auditExisting: true
            }
          },
          { root }
        )
      } catch {
        // Keep returning the preview even if the watermark cannot be written.
      }
    }
    return previewResult
  } catch (error) {
    const keyToScrub = typeof apiKey === 'string' ? apiKey : ''
    const message = scrubKey(errorText(error), keyToScrub)
    recordGlobalRun({
      ranAt,
      projectId,
      projectName: meta.name,
      trigger: runTrigger,
      status: 'error',
      ...(auditExisting ? { auditExisting: true } : {}),
      ...identity,
      durationMs: elapsedMs(),
      collected: collectedCount,
      tokens: isCli ? null : tokensSoFar,
      counts: zeroCounts(),
      commit: null,
      summary: 'Consolidation failed',
      error: message
    })
    if (!dryRun) {
      try {
        updateWatermark(
          projectId,
          {
            lastCheckedAt: now.toISOString(),
            run: {
              at: now.toISOString(),
              model: modelLabel,
              mode: eff.mode,
              added: 0,
              updated: 0,
              deleted: 0,
              expired: 0,
              skipped: 0,
              tokens: tokensSoFar,
              commit: null,
              summary: 'Consolidation failed',
              error: message
            }
          },
          { root }
        )
      } catch {
        // Preserve the original failure if the watermark cannot be written.
      }
    }
    if (error instanceof MemoryError) throw error
    throw new MemoryError('CONSOLIDATION_FAILED', message)
  }
}

function planEntryToRawAction(entry: ConsolidationActionPlan): RawModelAction | null {
  if (!entry || typeof entry !== 'object') return null
  const action = actionTypeOf(entry as RawModelAction)
  if (!action || action === 'noop') return null
  if (action === 'delete') {
    const slug = entry.targetSlug || entry.slug
    const raw: RawModelAction = slug ? { action: 'delete', slug } : { action: 'delete' }
    if (typeof entry.reason === 'string') raw.reason = entry.reason
    return raw
  }
  const raw: RawModelAction = { action }
  if (action === 'update') {
    const target = entry.targetSlug || entry.slug
    if (target) raw.slug = target
  } else if (typeof entry.slug === 'string' && entry.slug.trim()) {
    raw.slug = entry.slug.trim()
  }
  if (typeof entry.title === 'string') raw.title = entry.title
  if (typeof entry.category === 'string') raw.category = entry.category
  if (typeof entry.description === 'string') raw.description = entry.description
  if (typeof entry.why === 'string') raw.why = entry.why
  if (typeof entry.how === 'string') raw.how = entry.how
  if ('expiresAt' in entry) raw.expiresAt = entry.expiresAt ?? null
  if (typeof entry.reason === 'string') raw.reason = entry.reason
  return raw
}

function normalizeContextTokens(value: unknown): TokenUsage {
  if (!isRecord(value)) return emptyTokens()
  const toCount = (raw: unknown): number =>
    typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? Math.trunc(raw) : 0
  const prompt = toCount(value.prompt)
  const completion = toCount(value.completion)
  const totalRaw = toCount(value.total)
  return { prompt, completion, total: totalRaw > 0 ? totalRaw : prompt + completion }
}

function resolveContextMode(value: unknown): ExecutionMode | null {
  return value === 'openai-http' || value === 'agent-cli' ? value : null
}

export interface ApplyPlanInput {
  projectId: string
  root?: string
  now?: Date
  plan: ConsolidationActionPlan[]
  context?: ApplyPlanContext
}

/**
 * Applies a user-selected subset of a dry-run preview directly to the store, without calling
 * the model or collector again. Commits once and records the preview's token usage.
 */
export async function applyConsolidationPlan(input: ApplyPlanInput): Promise<ConsolidateResult> {
  if (!input || typeof input !== 'object') {
    throw new MemoryError('INVALID_INPUT', 'Apply plan input is required.')
  }
  const projectId = typeof input.projectId === 'string' ? input.projectId.trim() : ''
  if (!projectId) throw new MemoryError('INVALID_INPUT', 'Project id is required.')
  if (consolidatingProjects.has(projectId)) {
    throw new MemoryError('ALREADY_RUNNING', 'A consolidation is already running for this project.')
  }
  consolidatingProjects.add(projectId)
  try {
    const ranAt = new Date().toISOString()
    const root = resolveRoot(input.root)
    const meta = getProjectMeta(projectId, root)
    if (!meta) throw new MemoryError('PROJECT_NOT_FOUND', `Project not found: ${projectId}`)
    const config = loadConfig(root)
    const maxNotes = resolveEffectiveMaxNotes(config.maxNotes, meta.maxNotes)
    const now = resolveNow(input.now)
    const planInput = Array.isArray(input.plan) ? input.plan : []
    const rawActions = planInput
      .map((entry) => planEntryToRawAction(entry))
      .filter((action): action is RawModelAction => action !== null)
    if (rawActions.length === 0) {
      throw new MemoryError('INVALID_INPUT', 'No applicable plan actions selected.')
    }

    const context = input.context ?? {}
    const tokens = normalizeContextTokens(context.tokens)
    const mode = resolveContextMode(context.mode)
    const auditExisting = context.auditExisting === true
    const model =
      typeof context.model === 'string' && context.model.trim()
        ? context.model.trim()
        : 'applied-plan'
    const summary =
      typeof context.summary === 'string' && context.summary.trim()
        ? context.summary.trim()
        : auditExisting
          ? 'Applied selected audit plan.'
          : 'Applied selected consolidation plan.'

    const existingNotes = listNotes(projectId, root)
    const outcome = planAndApplyActions({
      projectId,
      root,
      now,
      dryRun: false,
      auditExisting,
      trigger: 'manual',
      actions: rawActions,
      existingNotes,
      maxNotes
    })
    const swept = sweepExpired(projectId, now, { root, commit: false })
    const expired = Array.isArray(swept?.removed) ? swept.removed.length : 0
    try {
      purgeExpiredTrash(projectId, root, now)
    } catch {
      // Trash housekeeping is best effort and must never block plan application.
    }
    rebuildIndex(projectId, { root, now, commit: false })
    const changed = outcome.added + outcome.updated + outcome.deleted + expired > 0
    let commit: string | null = null
    if (changed) {
      commit = commitProject(
        projectId,
        `consolidate: +${outcome.added} ~${outcome.updated} -${outcome.deleted} !${expired}`,
        root
      )
      if (!commit) {
        const message =
          'Changes were written but the Git commit failed; the watermark was not advanced.'
        try {
          updateWatermark(
            projectId,
            {
              lastCheckedAt: now.toISOString(),
              run: {
                at: now.toISOString(),
                model,
                ...(mode ? { mode } : {}),
                added: 0,
                updated: 0,
                deleted: 0,
                expired: 0,
                skipped: 0,
                tokens,
                commit: null,
                summary: 'Applying the selected plan failed',
                error: message,
                ...(auditExisting ? { auditExisting: true } : {})
              }
            },
            { root }
          )
        } catch {
          // Preserve the commit failure if the watermark cannot be written.
        }
        throw new MemoryError('COMMIT_FAILED', message)
      }
      maybeCompactGitRepo(getProjectDir(projectId, root))
    }
    const collectedIds = Array.isArray(context.collectedIds)
      ? context.collectedIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
      : []
    const processedIdsToAdd = [...new Set(collectedIds)]
    const counts: ConsolidationCounts = {
      added: outcome.added,
      updated: outcome.updated,
      deleted: outcome.deleted,
      expired,
      skipped: outcome.skipped
    }
    const run: RunRecord = {
      at: now.toISOString(),
      model,
      ...(mode ? { mode } : {}),
      added: counts.added,
      updated: counts.updated,
      deleted: counts.deleted,
      expired: counts.expired,
      skipped: counts.skipped,
      tokens,
      commit,
      summary,
      ...(auditExisting ? { auditExisting: true } : {})
    }
    updateWatermark(
      projectId,
      {
        processedIdsToAdd,
        lastConsolidatedAt: now.toISOString(),
        lastCheckedAt: now.toISOString(),
        ...(commit ? { lastCommit: commit } : {}),
        run
      },
      { root }
    )
    clearConsolidateJob(projectId, root)
    return {
      status: 'completed',
      dryRun: false,
      projectId,
      projectName: meta.name,
      ranAt,
      mode,
      model,
      collected:
        typeof context.collected === 'number' && Number.isFinite(context.collected)
          ? Math.max(0, Math.trunc(context.collected))
          : processedIdsToAdd.length,
      actions: outcome.plan,
      summary,
      tokens,
      counts,
      commit,
      collectedIds: processedIdsToAdd,
      ...(auditExisting ? { auditExisting: true } : {})
    }
  } finally {
    consolidatingProjects.delete(projectId)
  }
}

export async function consolidate(input: ConsolidateInput): Promise<ConsolidateResult> {
  if (!input || typeof input !== 'object') {
    throw new MemoryError('INVALID_INPUT', 'Consolidation input is required.')
  }
  const projectId = typeof input.projectId === 'string' ? input.projectId.trim() : ''
  if (!projectId) throw new MemoryError('INVALID_INPUT', 'Project id is required.')
  if (consolidatingProjects.has(projectId)) {
    throw new MemoryError('ALREADY_RUNNING', 'A consolidation is already running for this project.')
  }
  consolidatingProjects.add(projectId)
  try {
    return await runConsolidation({ ...input, projectId })
  } finally {
    consolidatingProjects.delete(projectId)
  }
}
