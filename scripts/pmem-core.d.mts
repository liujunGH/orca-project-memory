// Type declarations for scripts/pmem-core.mjs (pure shared core).

export type CoreCategory = 'reference' | 'convention' | 'temp'

export const CATEGORIES: readonly CoreCategory[]
export const SLUG_RE: RegExp
export const MAX_HISTORY: number
export const INDEX_START: string
export const INDEX_END: string

export interface TopicMeta {
  slug: string
  title: string
  category: string
  description: string
  updated: string
  expiresAt: string | null
  strictOk: boolean
}

export interface TopicHistoryEntry {
  updated: string
  why: string
  how: string
}

export interface TopicFull {
  id: string
  slug: string
  title: string
  category: string
  description: string
  updated: string
  expiresAt: string | null
  source: 'manual' | 'auto'
  why: string
  how: string
  history: TopicHistoryEntry[]
  currentBody: string
  fullBody: string
  historyBody: string
}

export interface StoreNote {
  id: string
  slug: string
  title: string
  category: CoreCategory
  description: string
  updated: string
  expiresAt: string | null
  source: 'manual' | 'auto'
  why: string
  how: string
  content: string
  historyCount: number
}

export interface StoreNoteParseResult {
  note: StoreNote
  history: TopicHistoryEntry[]
}

export interface ExpirableNote {
  category: string
  expiresAt: string | null
}

export interface IndexNote {
  slug: string
  title: string
  category: string
  description: string
  updated: string
  expiresAt?: string | null
}

export interface ScoreFields {
  slug: string
  title: string
  category: string
  description: string
  why: string
  how: string
}

export interface SnippetFields {
  title: string
  description: string
  why: string
  how: string
}

export interface SearchNotesOptions {
  query: string
  /** Positive integer limit (default 10); Infinity returns all matches. */
  limit?: number
  includeHistory?: boolean
  includeExpired?: boolean
  category?: string
  nowMs?: number
}

export interface SearchNoteResult {
  slug: string
  title: string
  category: string
  description: string
  score: number
  snippet: string
  expiresAt: string | null
  updated: string
  matchedIn?: 'current' | 'both' | 'history'
}

export interface SearchNotesOutput {
  results: SearchNoteResult[]
  total: number
  expiredHidden: number
}

export interface RenderTopicNote {
  id: string
  title: string
  category: string
  description: string
  updated: string
  expiresAt?: string | null
  source: string
  why: string
  how: string
  history?: TopicHistoryEntry[]
}

export interface PromptBlockInput {
  name: string
  projectPath: string
  cliPath: string
  language: 'zh-CN' | 'en'
  notes: IndexNote[]
  maxNotes?: number
  nowMs?: number
  maxLines?: number
  maxChars?: number
}

export function isExpiredNote(note: ExpirableNote | null | undefined, nowMs: number): boolean
export function stripFrontmatterBody(raw: string): string
export function parseTopicMeta(raw: string, slug: string): TopicMeta
export function parseTopicFull(raw: string, slug: string): TopicFull
export function parseNoteForStore(
  raw: string,
  fallbackSlug?: string
): StoreNoteParseResult | null
export function scoreNote(note: ScoreFields, body: string, terms: string[]): number
export function scoreEntry(note: TopicFull, terms: string[], includeHistory?: boolean): number
export function searchSnippet(note: SnippetFields, body: string, terms: string[]): string
export function searchNotes(
  entries: Iterable<TopicFull>,
  options?: SearchNotesOptions
): SearchNotesOutput
export function normalizeMaxNotes(value: unknown): number
export function indexOverflowNote(shown: number, total: number, maxNotes: number): string
export function compareNotesForIndex(a: IndexNote, b: IndexNote): number
export function renderIndex(notes: IndexNote[], maxNotes?: number): string
export function renderActiveIndex(
  notes: IndexNote[],
  maxNotes?: number,
  nowMs?: number
): string
export function stripIndexBoundary(content: string): string
export function renderTopic(note: RenderTopicNote): string
export function escapeXmlAttr(value: string): string
export function promptBlockGuidance(
  language: 'zh-CN' | 'en',
  cliPath: string,
  projectPath: string
): string[]
export function renderPromptBlock(input?: Partial<PromptBlockInput>): string
