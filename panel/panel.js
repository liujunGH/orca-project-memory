// Project Memory — HTML panel interaction controller.
// Pure copy, labels and view-model helpers live in ./model.mjs; this file wires DOM events to
// the worker request contract declared in src/protocol.ts. Every visible string comes from
// model.mjs (translate / label helpers); dynamic values are always set via textContent.

import {
  CATEGORIES,
  CATEGORY_FILTERS,
  DEFAULT_MAX_NOTES,
  FREQUENCIES,
  LANGUAGE_SETTINGS,
  MAX_MAX_NOTES,
  MISSED_POLICIES,
  RUN_RANGES,
  RUN_TRIGGERS,
  SETTINGS_TIMEOUT_MAX_SECONDS,
  SETTINGS_TIMEOUT_MIN_SECONDS,
  TABS,
  VIEWS,
  WEEKDAYS,
  SOFT_NOTE_REMINDER_THRESHOLD,
  actionLabel,
  buildApplyContext,
  buildMaxNotesOverridePatch,
  buildModelOverridePatch,
  buildProjectUsageRows,
  buildRunsQuery,
  buildScheduleOverridePatch,
  buildSearchItemsView,
  buildSearchRequestPayload,
  buildSettingsPayload,
  categoryLabel,
  categoryShortLabel,
  collectBatchableNoteSlugs,
  computePlanStats,
  consolidateStatusLine,
  consolidationJobError,
  consolidationJobResult,
  consolidationPollDelayMs,
  createMaxNotesOverrideDraft,
  createModelOverrideDraft,
  createScheduleOverrideDraft,
  describeGlobalScheduleStatus,
  describeRealtimeSchedule,
  describeScheduleWithNext,
  draftFromNote,
  effectiveSchedule,
  emptyNoteDraft,
  filterAgentDiscovery,
  filterInstalledAgents,
  filterNotes,
  formatAgentInstallLabel,
  formatDateTime,
  formatDurationMs,
  formatExpiry,
  formatRelativeTime,
  formatRunMetrics,
  frequencyLabel,
  getBatchSelectionState,
  headerStatusText,
  initialPlanSelection,
  isConsolidationJobTerminal,
  isSearchActive,
  isSearchComposingEvent,
  isSelectablePlanAction,
  isValidTimeOfDay,
  localizeCommitSubject,
  localizeErrorMessage,
  localizeGitStat,
  localizePlanReason,
  localizeRunSummary,
  markPlanIgnored,
  matchedInLabelKey,
  missedPolicyLabel,
  modeLabel,
  modelsForAgent,
  nextSelectedIds,
  normalizeMaxNotesValue,
  normalizeRealtimeSchedule,
  normalizeSearchResults,
  noteFromSearchDetail,
  noteLimitStatus,
  parseDiffLines,
  parseMaxNotesInput,
  planStatusLabel,
  projectMaxNotesCurrentText,
  projectModelCurrentText,
  projectOptionLabel,
  projectRulesCurrentText,
  projectScheduleCurrentText,
  projectSourcesText,
  pruneSelectedIds,
  resolveLocale,
  resultStatusLabel,
  runCountsText,
  runDetailRows,
  runModelText,
  runRangeLabel,
  runStatusLabel,
  runTokenText,
  runTriggerFilterLabel,
  runTriggerLabel,
  scheduleOverrideHasValues,
  searchNoticeText,
  selectedPlanActions,
  settingsDraftFromConfig,
  shortSha,
  timeoutMsToSeconds,
  timeoutSecondsToMs,
  togglePlanSelection,
  translate,
  translatePlural,
  trashReasonLabel,
  trashRemainingLabel,
  uniqueModels,
  validateNoteDraft,
  weekdayLabel
} from './model.mjs'

// ---------------------------------------------------------------------------------------------
// Constants & state
// ---------------------------------------------------------------------------------------------

const LS_LANGUAGE_KEY = 'project-memory.panelLanguage'
const TOAST_MS = 2600
const PM_CHANGED_DEBOUNCE_MS = 200
const SEARCH_DEBOUNCE_MS = 120
const SEARCH_RESULT_LIMIT = 200

const state = {
  localeSetting: 'auto',
  locale: 'zh-CN',
  loading: true,
  error: '',
  notice: '',
  view: 'project', // 'project' | 'runs' | 'global-settings'
  tab: 'memories', // 'memories' | 'consolidate' | 'project'
  overview: null,
  selectedProjectId: null,
  detail: null,
  detailLoading: false,
  detailError: '',
  search: '',
  filter: 'all',
  searchIncludeHistory: false,
  searchIncludeExpired: false,
  searchComposing: false,
  searchResults: null, // null | { items, total, expiredHidden }
  searchLoading: false,
  searchError: '',
  searchSeq: 0,
  searchDetailLoadingSlug: null,
  searchDetailErrors: {},
  searchFetchedNotes: {},
  expandedNote: null,
  expandedTrashId: null,
  restoringTrashId: null,
  purgingTrashId: null,
  trashViewOpen: false,
  selectedTrashIds: new Set(),
  trashBatchBusy: false,
  trashConfirmAction: null,
  noteBatchMode: false,
  selectedNoteSlugs: new Set(),
  noteBatchConfirm: false,
  noteBatchBusy: false,
  editor: null,
  editorError: '',
  savingNote: false,
  confirmDeleteSlug: null,
  deletingSlug: null,
  promptBusy: false,
  consolidating: null, // null | 'dry' | 'audit' | 'run'
  consolidateResult: null,
  consolidateError: '',
  consolidationJobId: null,
  consolidationPollTimer: null,
  consolidationPollAttempt: 0,
  planSelected: {},
  planIgnored: {},
  expandedPlans: new Set(),
  rejectingPlanKey: null,
  applyingPlan: false,
  diff: null,
  diffLoadingSha: null,
  rollbackConfirmSha: null,
  rollbackBusy: false,
  globalRulesDraft: '',
  globalRulesDirty: false,
  savingRules: false,
  rejectedOpen: true,
  removingRejectedId: null,
  settings: null,
  settingsDirty: false,
  savingSettings: false,
  probing: false,
  probeResult: null,
  apiKeyDraft: '',
  savingKey: false,
  keyBusyAction: null,
  discovering: false,
  agentDiscovery: null,
  discoveryStarted: false,
  sweepBusy: false,
  projectEnableBusy: false,
  // Global runs view
  runs: { range: '7d', projectId: '', trigger: 'all' },
  runsData: null,
  runsLoading: false,
  runsSeq: 0,
  runsError: '',
  expandedRunId: null,
  // Project-scoped override editing (Project tab)
  modelEditing: false,
  modelSaving: false,
  modelDraft: null,
  scheduleEditing: false,
  scheduleSaving: false,
  scheduleDraft: null,
  maxNotesEditing: false,
  maxNotesSaving: false,
  maxNotesDraft: null,
  rulesEditing: false,
  rulesDraft: '',
  rulesDirty: false,
  rulesProjectId: null,
  toastTimer: null,
  refreshSeq: 0,
  refreshing: false,
  pendingRefresh: false,
  mutating: 0
}

let pmChangeTimer = null
let searchDebounceTimer = null
let settingsSaveRunning = false
let settingsSaveAgain = false
let hostEventsBound = false
let booted = false

// ---------------------------------------------------------------------------------------------
// Small helpers: locale text, numbers, host access
// ---------------------------------------------------------------------------------------------

function t(key, vars) {
  return translate(state.locale, key, vars)
}

function tp(key, count, vars) {
  return translatePlural(state.locale, key, count, vars)
}

function numberOr0(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

function formatNumber(value) {
  try {
    return numberOr0(value).toLocaleString()
  } catch {
    return String(numberOr0(value))
  }
}

function hostWindow() {
  return typeof window !== 'undefined' ? window : null
}

function hostApi() {
  const w = hostWindow()
  return w && w.orca && w.orca.plugin ? w.orca.plugin : null
}

function isLanguageSetting(value) {
  return typeof value === 'string' && LANGUAGE_SETTINGS.includes(value)
}

function $id(id) {
  if (typeof document === 'undefined') return null
  return document.getElementById(id)
}

// ---------------------------------------------------------------------------------------------
// Static SVG icons (the only place innerHTML is used)
// ---------------------------------------------------------------------------------------------

const ICONS = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  refresh:
    '<path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  'chevron-left': '<path d="m15 18-6-6 6-6"/>',
  'chevron-right': '<path d="m9 18 6-6-6-6"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  trash:
    '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M10 11v6"/><path d="M14 11v6"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  ban: '<circle cx="12" cy="12" r="9"/><path d="m5.6 5.6 12.8 12.8"/>',
  book:
    '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z"/>',
  inbox:
    '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11Z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  key:
    '<circle cx="7.5" cy="15.5" r="4.5"/><path d="m10.7 12.3 8.8-8.8"/><path d="m17 6 3 3"/><path d="M14 9l2 2"/>',
  sparkles:
    '<path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9Z"/><path d="M19 15v4"/><path d="M17 17h4"/>',
  rotate: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  alert:
    '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  folder:
    '<path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  play: '<path d="m6 3 14 9-14 9Z"/>',
  zap: '<path d="M13 2 3 14h8l-1 8 10-12h-8l1-8Z"/>',
  download:
    '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>'
}

function svgIcon(name, size = 14) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('width', String(size))
  svg.setAttribute('height', String(size))
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '1.5')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('focusable', 'false')
  svg.innerHTML = ICONS[name] || ICONS.alert
  return svg
}

// ---------------------------------------------------------------------------------------------
// DOM builder
// ---------------------------------------------------------------------------------------------

function appendChildren(node, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue
    if (Array.isArray(child)) {
      appendChildren(node, child)
      continue
    }
    if (typeof child === 'object' && typeof child.nodeType === 'number') node.append(child)
    else node.append(String(child))
  }
}

function el(tag, attrs, ...children) {
  const node = document.createElement(tag)
  if (attrs && typeof attrs === 'object') {
    for (const [key, value] of Object.entries(attrs)) {
      if (value === null || value === undefined || value === false) continue
      if (key === 'class') node.className = value
      else if (key === 'text') node.textContent = String(value)
      else if (key === 'style' && typeof value === 'object') Object.assign(node.style, value)
      else if (key === 'dataset' && value && typeof value === 'object') Object.assign(node.dataset, value)
      else if (key.startsWith('on') && typeof value === 'function') {
        node.addEventListener(key.slice(2).toLowerCase(), value)
      } else if (key === 'value') node.value = String(value)
      else if (key === 'checked' || key === 'disabled' || key === 'hidden' || key === 'selected') {
        if (value) node[key] = true
      } else if (
        key === 'rows' ||
        key === 'type' ||
        key === 'placeholder' ||
        key === 'title' ||
        key === 'id' ||
        key === 'tabIndex'
      ) {
        node[key] = value
      } else {
        node.setAttribute(key, value === true ? '' : String(value))
      }
    }
  }
  appendChildren(node, children)
  return node
}

function spinnerEl() {
  return el('span', { class: 'spinner', 'aria-hidden': 'true' })
}

function buildEmpty({ iconName = 'book', iconSize = 24, title, desc, actions = [], loading = false }) {
  const children = [
    el('span', { class: 'empty-icon' }, loading ? spinnerEl() : svgIcon(iconName, iconSize)),
    el('div', { class: 'empty-title' }, title)
  ]
  if (desc) children.push(el('p', { class: 'empty-desc' }, desc))
  if (actions.length > 0) children.push(el('div', { class: 'empty-actions' }, ...actions))
  return el('div', { class: 'empty' }, ...children)
}

function refreshActionButton() {
  const busy = state.refreshing || state.loading
  return el(
    'button',
    { type: 'button', class: 'btn outline', disabled: busy, onclick: () => void handleRefreshClick() },
    state.refreshing ? spinnerEl() : svgIcon('refresh'),
    t('header.refresh')
  )
}

function cx(...parts) {
  return parts.filter(Boolean).join(' ')
}

// ---------------------------------------------------------------------------------------------
// Focus preservation (so background refreshes / re-renders do not drop typing focus)
// ---------------------------------------------------------------------------------------------

function captureFocusInfo() {
  if (typeof document === 'undefined') return null
  const active = document.activeElement
  if (!active || typeof active !== 'object' || !active.id) return null
  const info = { id: active.id, start: null, end: null }
  try {
    if (typeof active.selectionStart === 'number') {
      info.start = active.selectionStart
      info.end = typeof active.selectionEnd === 'number' ? active.selectionEnd : active.selectionStart
    }
  } catch {
    // selectionStart is not available on every input type.
  }
  return info
}

function restoreFocusInfo(info) {
  if (!info || typeof document === 'undefined') return
  const node = document.getElementById(info.id)
  if (!node || typeof node.focus !== 'function') return
  try {
    node.focus({ preventScroll: true })
    if (info.start !== null && typeof node.setSelectionRange === 'function') {
      try {
        node.setSelectionRange(info.start, info.end === null ? info.start : info.end)
      } catch {
        // Some input types reject selection restoration; focus is still useful.
      }
    }
  } catch {
    // Ignore elements that cannot be focused right now (e.g. disabled controls).
  }
}

function renderPreservingFocus() {
  const info = captureFocusInfo()
  render()
  restoreFocusInfo(info)
}

// ---------------------------------------------------------------------------------------------
// Banners & toast
// ---------------------------------------------------------------------------------------------

function renderBanners() {
  if (typeof document === 'undefined') return
  const errorBox = $id('error-banner')
  const errorText = $id('error-text')
  if (errorBox && errorText) {
    errorText.textContent = state.error || ''
    errorBox.hidden = !state.error
  }
  const noticeBox = $id('notice-banner')
  const noticeText = $id('notice-text')
  if (noticeBox && noticeText) {
    noticeText.textContent = state.notice || ''
    noticeBox.hidden = !state.notice
  }
}

function showError(message) {
  const text = typeof message === 'string' && message ? message : t('common.error')
  state.error = text
  state.notice = ''
  renderBanners()
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => {
      try {
        const box = $id('error-banner')
        if (box && !box.hidden && typeof box.scrollIntoView === 'function') {
          box.scrollIntoView({ block: 'nearest' })
        }
      } catch {
        // Scrolling is best-effort only.
      }
    })
  }
}

function clearError() {
  state.error = ''
  renderBanners()
}

function showNotice(message) {
  state.notice = typeof message === 'string' ? message : ''
  state.error = ''
  renderBanners()
}

function clearNotice() {
  state.notice = ''
  renderBanners()
}

function clearMessages() {
  state.error = ''
  state.notice = ''
  renderBanners()
}

function showToast(message, type) {
  if (!message) return
  const node = $id('toast')
  if (!node) return
  node.textContent = message
  node.classList.toggle('is-error', type === 'error')
  node.hidden = false
  if (state.toastTimer) {
    clearTimeout(state.toastTimer)
    state.toastTimer = null
  }
  state.toastTimer = setTimeout(() => {
    state.toastTimer = null
    const current = $id('toast')
    if (current) current.hidden = true
  }, TOAST_MS)
}

function hideToast() {
  if (state.toastTimer) {
    clearTimeout(state.toastTimer)
    state.toastTimer = null
  }
  const node = $id('toast')
  if (node) node.hidden = true
}

// ---------------------------------------------------------------------------------------------
// Language persistence, locale, theme
// ---------------------------------------------------------------------------------------------

function localeHints() {
  const w = hostWindow()
  return {
    orcaLocale: w && w.orca && typeof w.orca.locale === 'string' ? w.orca.locale : '',
    navigatorLanguage:
      typeof navigator !== 'undefined' && typeof navigator.language === 'string' ? navigator.language : '',
    env: typeof globalThis !== 'undefined' && globalThis.process ? globalThis.process.env : undefined
  }
}

function computeLocale() {
  return resolveLocale(state.localeSetting, localeHints())
}

function currentViewTitle() {
  if (state.view === 'runs') return t('runs.title')
  if (state.view === 'global-settings') return t('global.title')
  return t('app.title')
}

function applyDocumentLocale() {
  if (typeof document === 'undefined') return
  document.documentElement.lang = state.locale
  document.title = currentViewTitle()
}

async function loadStoredLanguageSetting() {
  const w = hostWindow()
  let value = null
  try {
    const storage = w && w.orca && w.orca.storage
    if (storage && typeof storage.get === 'function') {
      const stored = await storage.get('panelLanguage')
      if (typeof stored === 'string') value = stored
      else if (stored && typeof stored === 'object' && typeof stored.value === 'string') value = stored.value
    }
  } catch {
    // Fall through to localStorage.
  }
  if (!isLanguageSetting(value)) {
    try {
      const raw = w && w.localStorage ? w.localStorage.getItem(LS_LANGUAGE_KEY) : null
      if (isLanguageSetting(raw)) value = raw
    } catch {
      // localStorage can be unavailable in sandboxed contexts.
    }
  }
  return isLanguageSetting(value) ? value : 'auto'
}

async function persistLanguageSetting(value) {
  const w = hostWindow()
  let saved = false
  try {
    const storage = w && w.orca && w.orca.storage
    if (storage && typeof storage.set === 'function') {
      const result = await storage.set('panelLanguage', value)
      saved = result !== false
    }
  } catch {
    saved = false
  }
  if (!saved) {
    try {
      if (w && w.localStorage) w.localStorage.setItem(LS_LANGUAGE_KEY, value)
    } catch {
      // Silent fallback failure is acceptable.
    }
  }
}

function applyTheme(scheme) {
  if (typeof document === 'undefined') return
  let normalized = null
  if (typeof scheme === 'string') {
    const lower = scheme.toLowerCase()
    if (lower.includes('dark')) normalized = 'dark'
    else if (lower.includes('light')) normalized = 'light'
  }
  if (!normalized) {
    try {
      normalized =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-color-scheme: dark)').matches
          ? 'dark'
          : 'light'
    } catch {
      normalized = 'light'
    }
  }
  const root = document.documentElement
  root.classList.toggle('dark', normalized === 'dark')
  root.classList.toggle('light', normalized === 'light')
  try {
    root.style.colorScheme = normalized
  } catch {
    // Ignore style assignment failures.
  }
  try {
    const w = hostWindow()
    if (w && w.orca && typeof w.orca.setColorScheme === 'function') w.orca.setColorScheme(normalized)
  } catch {
    // Optional host hook.
  }
}

function initTheme() {
  const w = hostWindow()
  let initial = null
  try {
    if (w && w.orca) initial = w.orca.colorScheme || w.orca.theme || null
  } catch {
    initial = null
  }
  if (!initial && typeof document !== 'undefined') {
    const root = document.documentElement
    if (root.classList.contains('dark')) initial = 'dark'
    else if (root.classList.contains('light')) initial = 'light'
  }
  applyTheme(initial)
  try {
    if (w && w.orca && typeof w.orca.on === 'function') {
      w.orca.on('theme', (payload) => {
        const scheme =
          typeof payload === 'string'
            ? payload
            : payload && typeof payload === 'object'
              ? payload.colorScheme || payload.scheme || payload.theme
              : null
        applyTheme(scheme)
      })
    }
  } catch {
    // Theme listener is optional.
  }
}

async function changeLanguageSetting(value) {
  if (!isLanguageSetting(value) || state.localeSetting === value) return
  state.localeSetting = value
  state.locale = computeLocale()
  state.error = ''
  state.notice = ''
  state.editorError = ''
  applyDocumentLocale()
  renderPreservingFocus()
  try {
    await persistLanguageSetting(value)
  } catch {
    // Persistence failures stay silent.
  }
  showToast(t('notice.languageChanged'))
}

// ---------------------------------------------------------------------------------------------
// Worker request wrapper
// ---------------------------------------------------------------------------------------------

async function req(name, payload, options = {}) {
  const { silent = false, ...hostOptions } = options && typeof options === 'object' ? options : {}
  const api = hostApi()
  if (!api || typeof api.request !== 'function') {
    const message = t('common.overviewUnavailableDesc')
    if (!silent) showError(message)
    throw new Error(message)
  }
  try {
    const hasOptions = Object.keys(hostOptions).length > 0
    if (payload === undefined || payload === null) {
      return hasOptions ? await api.request(name, undefined, hostOptions) : await api.request(name)
    }
    return hasOptions ? await api.request(name, payload, hostOptions) : await api.request(name, payload)
  } catch (error) {
    const raw =
      error && typeof error.message === 'string'
        ? error.message
        : String(error === undefined || error === null ? '' : error)
    const localized = localizeErrorMessage(state.locale, raw) || t('common.error')
    if (!silent) showError(localized)
    const failure = new Error(localized)
    failure.rawMessage = raw
    throw failure
  }
}

// ---------------------------------------------------------------------------------------------
// Domain helpers
// ---------------------------------------------------------------------------------------------

function projectsList() {
  return Array.isArray(state.overview && state.overview.projects) ? state.overview.projects : []
}

function projectRef(projectId) {
  const id = typeof projectId === 'string' ? projectId : ''
  const summary = projectsList().find((project) => project && project.id === id)
  const meta =
    state.detail && state.detail.project && state.detail.project.id === id ? state.detail.project : null
  const ref = { projectId: id }
  const path = summary && summary.path ? summary.path : meta && meta.path ? meta.path : ''
  const name = summary && summary.name ? summary.name : meta && meta.name ? meta.name : ''
  if (typeof path === 'string' && path) ref.path = path
  if (typeof name === 'string' && name) ref.name = name
  return ref
}

function currentDetail() {
  const detail = state.detail
  if (!detail || typeof detail !== 'object') return null
  if (
    state.selectedProjectId &&
    detail.project &&
    detail.project.id &&
    detail.project.id !== state.selectedProjectId
  ) {
    return null
  }
  return detail
}

function normalizeCounts(counts) {
  const source = counts && typeof counts === 'object' ? counts : {}
  return {
    added: numberOr0(source.added),
    updated: numberOr0(source.updated),
    deleted: numberOr0(source.deleted),
    expired: numberOr0(source.expired),
    skipped: numberOr0(source.skipped)
  }
}

function normalizeTokens(tokens) {
  const source = tokens && typeof tokens === 'object' ? tokens : {}
  return {
    prompt: numberOr0(source.prompt),
    completion: numberOr0(source.completion),
    total: numberOr0(source.total)
  }
}

function availableAgents() {
  const out = []
  const seen = new Set()
  const push = (list) => {
    if (!Array.isArray(list)) return
    for (const agent of list) {
      if (!agent || typeof agent !== 'object') continue
      if (agent.installed !== true) continue
      const id = typeof agent.id === 'string' ? agent.id.trim() : ''
      if (!id) continue
      const lower = id.toLowerCase()
      const nameLower =
        typeof agent.name === 'string' ? agent.name.trim().toLowerCase() : ''
      if (
        lower.includes('claude') ||
        lower.includes('anthropic') ||
        nameLower.includes('claude') ||
        nameLower.includes('anthropic')
      ) {
        continue
      }
      if (seen.has(lower)) continue
      seen.add(lower)
      out.push({ ...agent, id })
    }
  }
  push(filterAgentDiscovery(state.agentDiscovery).agents)
  push(filterInstalledAgents(state.overview && state.overview.agents))
  return out
}

function isPlainCategory(value) {
  return value === 'reference' || value === 'convention' || value === 'temp'
}

function isExpiredIso(value) {
  const timestamp = Date.parse(value)
  return Number.isFinite(timestamp) && timestamp <= Date.now()
}

function planActionTitle(action) {
  const title =
    action && typeof action.title === 'string' ? action.title.trim() : ''
  if (title) return title
  const target = action && typeof action.targetSlug === 'string' ? action.targetSlug.trim() : ''
  if (target) return target
  const slug = action && typeof action.slug === 'string' ? action.slug.trim() : ''
  if (slug) return slug
  return t('common.untitled')
}

function planRejectTitle(action) {
  if (!action || typeof action !== 'object') return ''
  for (const candidate of [action.title, action.slug, action.targetSlug]) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim()
  }
  return ''
}

function planActionKind(action) {
  const kind = action && typeof action.action === 'string' ? action.action : ''
  return kind === 'add' || kind === 'update' || kind === 'delete' || kind === 'noop' ? kind : 'noop'
}

// ---------------------------------------------------------------------------------------------
// Seeding, detail absorption, overview adoption, sync
// ---------------------------------------------------------------------------------------------

function resetOverrideEditingState() {
  state.modelEditing = false
  state.modelSaving = false
  state.modelDraft = null
  state.scheduleEditing = false
  state.scheduleSaving = false
  state.scheduleDraft = null
  state.maxNotesEditing = false
  state.maxNotesSaving = false
  state.maxNotesDraft = null
  state.rulesEditing = false
  state.rulesDraft = ''
  state.rulesDirty = false
  state.rulesProjectId = null
}

function stopConsolidationPolling() {
  if (state.consolidationPollTimer) {
    clearTimeout(state.consolidationPollTimer)
    state.consolidationPollTimer = null
  }
  state.consolidationJobId = null
  state.consolidationPollAttempt = 0
  state.consolidating = null
}

function resetProjectScopedState() {
  stopConsolidationPolling()
  state.expandedNote = null
  state.expandedTrashId = null
  state.restoringTrashId = null
  state.purgingTrashId = null
  state.trashViewOpen = false
  state.selectedTrashIds = new Set()
  state.trashBatchBusy = false
  state.trashConfirmAction = null
  state.noteBatchMode = false
  state.selectedNoteSlugs = new Set()
  state.noteBatchConfirm = false
  state.noteBatchBusy = false
  state.editor = null
  state.editorError = ''
  state.confirmDeleteSlug = null
  state.consolidateResult = null
  state.consolidateError = ''
  state.planSelected = {}
  state.planIgnored = {}
  state.expandedPlans = new Set()
  state.rejectingPlanKey = null
  state.diff = null
  state.diffLoadingSha = null
  state.rollbackConfirmSha = null
  resetOverrideEditingState()
  state.detailError = ''
  resetSearchState({ resetIncludeExpired: true })
}

function globalExecutionConfig() {
  const execution = state.overview && state.overview.config ? state.overview.config.execution : null
  return execution && typeof execution === 'object' ? execution : {}
}

function globalScheduleConfig() {
  const schedule = state.overview && state.overview.config ? state.overview.config.schedule : null
  return schedule && typeof schedule === 'object' ? schedule : {}
}

function globalMaxNotesConfig() {
  const value = state.overview && state.overview.config ? state.overview.config.maxNotes : null
  return normalizeMaxNotesValue(value)
}

function modelOverrideActive(detail) {
  if (!detail || typeof detail !== 'object') return false
  const effective = detail.effective && typeof detail.effective === 'object' ? detail.effective : null
  if (effective && effective.model && effective.model.inherited === false) return true
  const override = detail.project ? detail.project.modelOverride : null
  return Boolean(override && typeof override === 'object' && Object.keys(override).length > 0)
}

function scheduleOverrideActive(detail) {
  if (!detail || typeof detail !== 'object') return false
  const effective = detail.effective && typeof detail.effective === 'object' ? detail.effective : null
  if (effective && effective.schedule && effective.schedule.inherited === false) return true
  return scheduleOverrideHasValues(detail.project ? detail.project.scheduleOverride : null)
}

function rulesOverrideActive(detail) {
  if (!detail || typeof detail !== 'object') return false
  const effective = detail.effective && typeof detail.effective === 'object' ? detail.effective : null
  if (effective && effective.rules && effective.rules.hasOverride === true) return true
  const raw = detail.project ? detail.project.rulesOverride : null
  return Boolean(typeof raw === 'string' && raw.trim())
}

function maxNotesOverrideActive(detail) {
  if (!detail || typeof detail !== 'object') return false
  const effective = detail.effective && typeof detail.effective === 'object' ? detail.effective : null
  if (effective && effective.limits && effective.limits.inherited === false) return true
  const raw = detail.project ? detail.project.maxNotes : null
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0
}

function effectiveModelSummary(detail) {
  const effective = detail && detail.effective && typeof detail.effective === 'object' ? detail.effective : null
  if (effective && effective.model && typeof effective.model === 'object') return effective.model
  const base = globalExecutionConfig()
  const override =
    detail && detail.project && detail.project.modelOverride && typeof detail.project.modelOverride === 'object'
      ? detail.project.modelOverride
      : {}
  const active = Object.keys(override).length > 0
  const mode =
    override.mode === 'agent-cli' || override.mode === 'openai-http'
      ? override.mode
      : base.mode === 'agent-cli'
        ? 'agent-cli'
        : 'openai-http'
  const pick = (key, fallback) => {
    const overValue = typeof override[key] === 'string' ? override[key].trim() : ''
    if (overValue) return overValue
    const baseValue = typeof fallback === 'string' ? fallback : ''
    return baseValue
  }
  return {
    inherited: !active,
    mode,
    baseUrl: pick('baseUrl', base.baseUrl),
    model: pick('model', base.model),
    agent: pick('agent', base.agent)
  }
}

function effectiveScheduleSummary(detail) {
  const effective = detail && detail.effective && typeof detail.effective === 'object' ? detail.effective : null
  const override = detail && detail.project ? detail.project.scheduleOverride : null
  if (effective && effective.schedule && typeof effective.schedule === 'object') {
    const source = effective.schedule
    const schedule =
      source.schedule && typeof source.schedule === 'object'
        ? source.schedule
        : effectiveSchedule(globalScheduleConfig(), override)
    return {
      inherited:
        typeof source.inherited === 'boolean' ? source.inherited : !scheduleOverrideHasValues(override),
      schedule
    }
  }
  return { inherited: !scheduleOverrideHasValues(override), schedule: effectiveSchedule(globalScheduleConfig(), override) }
}

function effectiveRulesSummary(detail) {
  const effective = detail && detail.effective && typeof detail.effective === 'object' ? detail.effective : null
  if (effective && effective.rules && typeof effective.rules === 'object') {
    const source = effective.rules
    const hasOverride = source.hasOverride === true
    return {
      inherited: typeof source.inherited === 'boolean' ? source.inherited : !hasOverride,
      hasOverride
    }
  }
  const raw = detail && detail.project ? detail.project.rulesOverride : null
  const hasOverride = Boolean(typeof raw === 'string' && raw.trim())
  return { inherited: !hasOverride, hasOverride }
}

function effectiveLimitsSummary(detail) {
  const effective = detail && detail.effective && typeof detail.effective === 'object' ? detail.effective : null
  const raw = detail && detail.project ? detail.project.maxNotes : null
  const hasOverride = typeof raw === 'number' && Number.isFinite(raw) && raw >= 0
  if (effective && effective.limits && typeof effective.limits === 'object') {
    const source = effective.limits
    return {
      inherited: typeof source.inherited === 'boolean' ? source.inherited : !hasOverride,
      maxNotes: normalizeMaxNotesValue(source.maxNotes),
      softWarningThreshold:
        typeof source.softWarningThreshold === 'number' && Number.isFinite(source.softWarningThreshold)
          ? source.softWarningThreshold
          : SOFT_NOTE_REMINDER_THRESHOLD
    }
  }
  return {
    inherited: !hasOverride,
    maxNotes: normalizeMaxNotesValue(hasOverride ? raw : globalMaxNotesConfig()),
    softWarningThreshold: SOFT_NOTE_REMINDER_THRESHOLD
  }
}

function mergeDetailEffective(detail, patch) {
  if (!detail || typeof detail !== 'object') return detail
  const current = detail.effective && typeof detail.effective === 'object' ? detail.effective : {}
  return { ...detail, effective: { ...current, ...patch } }
}

function syncOverrideDraftsFromDetail(detail, { force = false } = {}) {
  if (!detail || typeof detail !== 'object') {
    if (force) resetOverrideEditingState()
    return
  }
  const pid = detail.project && detail.project.id ? detail.project.id : state.selectedProjectId
  if (force) {
    state.modelEditing = false
    state.modelDraft = null
    state.scheduleEditing = false
    state.scheduleDraft = null
    state.maxNotesEditing = false
    state.maxNotesDraft = null
    state.rulesEditing = false
    state.rulesDirty = false
    state.rulesProjectId = pid
    state.rulesDraft = typeof detail.project?.rulesOverride === 'string' ? detail.project.rulesOverride : ''
  }
  if (!state.modelEditing) {
    const override = detail.project ? detail.project.modelOverride : null
    state.modelDraft = modelOverrideActive(detail)
      ? createModelOverrideDraft(globalExecutionConfig(), override ?? null)
      : null
  }
  if (!state.scheduleEditing) {
    const override = detail.project ? detail.project.scheduleOverride : null
    state.scheduleDraft = scheduleOverrideHasValues(override)
      ? createScheduleOverrideDraft(globalScheduleConfig(), override ?? null)
      : null
  }
  if (!state.maxNotesEditing) {
    const override = typeof detail.project?.maxNotes === 'number' ? detail.project.maxNotes : null
    state.maxNotesDraft = maxNotesOverrideActive(detail)
      ? createMaxNotesOverrideDraft(globalMaxNotesConfig(), override)
      : null
  }
  if (!state.rulesEditing) {
    state.rulesProjectId = pid
    if (force || !state.rulesDirty) {
      state.rulesDraft = typeof detail.project?.rulesOverride === 'string' ? detail.project.rulesOverride : ''
      state.rulesDirty = false
    }
  } else if (state.rulesProjectId === null) {
    state.rulesProjectId = pid
  }
}

function seedSettingsFromOverview(overview, { force = false } = {}) {
  if (!overview || !overview.config) return
  if (force || !state.settings || (!state.settingsDirty && !settingsSaveRunning)) {
    state.settings = settingsDraftFromConfig(overview.config)
    if (force) state.settingsDirty = false
  }
}

function seedGlobalRulesFromOverview(overview, { force = false } = {}) {
  if (!overview || !overview.config) return
  const rules = typeof overview.config.globalRules === 'string' ? overview.config.globalRules : ''
  if (force || !state.globalRulesDirty) state.globalRulesDraft = rules
  if (force) state.globalRulesDirty = false
}

function syncOverviewProjectSummary(projectId, detail) {
  if (!state.overview || !Array.isArray(state.overview.projects) || !detail || typeof detail !== 'object') {
    return
  }
  const targetId =
    typeof projectId === 'string' && projectId
      ? projectId
      : detail.project && typeof detail.project.id === 'string'
        ? detail.project.id
        : ''
  if (!targetId) return
  const notes = Array.isArray(detail.notes) ? detail.notes : []
  const activeCount = notes.filter((note) => note && !note.expired).length
  const trash = Array.isArray(detail.trash) ? detail.trash.slice() : []
  const enabled =
    detail.project && typeof detail.project.enabled === 'boolean' ? detail.project.enabled : null
  let changed = false
  const projects = state.overview.projects.map((project) => {
    if (!project || project.id !== targetId) return project
    changed = true
    const next = { ...project, noteCount: activeCount, trash }
    if (enabled !== null) next.enabled = enabled
    return next
  })
  if (changed) state.overview = { ...state.overview, projects }
}

function absorbDetail(detail, { forceRules = false, skipSearchRefresh = false } = {}) {
  state.detail = detail && typeof detail === 'object' ? detail : null
  state.detailLoading = false
  state.detailError = ''
  if (state.detail) syncOverviewProjectSummary(state.selectedProjectId, state.detail)
  if (!state.detail) {
    if (forceRules) {
      resetOverrideEditingState()
      state.rulesProjectId = state.selectedProjectId
    }
    if (!skipSearchRefresh) refreshSearchIfActive()
    return
  }
  syncOverrideDraftsFromDetail(state.detail, { force: forceRules })
  if (!skipSearchRefresh) refreshSearchIfActive()
}

async function adoptOverview(overview, seq, options = {}) {
  const forceDrafts = Boolean(options.forceDrafts)
  if (!overview || typeof overview !== 'object') return
  state.overview = overview
  const projects = projectsList()
  const ids = new Set(projects.map((p) => (p && p.id ? p.id : '')).filter(Boolean))
  const prev = state.selectedProjectId
  let next = null
  if (prev && ids.has(prev)) next = prev
  else if (overview.selectedProjectId && ids.has(overview.selectedProjectId)) next = overview.selectedProjectId
  else next = (projects[0] && projects[0].id) || null
  const projectSwitched = next !== prev
  if (projectSwitched) {
    state.selectedProjectId = next
    state.detail = null
    state.detailLoading = false
    resetProjectScopedState()
  } else {
    state.selectedProjectId = next
  }
  seedSettingsFromOverview(overview, { force: forceDrafts })
  seedGlobalRulesFromOverview(overview, { force: forceDrafts })
  if (!next) {
    absorbDetail(null, { forceRules: forceDrafts, skipSearchRefresh: true })
    state.detailLoading = false
    return
  }
  if (projectSwitched) refreshSearchIfActive({ immediate: true })
  const detailFromOverview =
    overview.detail && overview.detail.project && overview.detail.project.id === next
      ? overview.detail
      : null
  if (detailFromOverview) {
    absorbDetail(detailFromOverview, { forceRules: forceDrafts, skipSearchRefresh: projectSwitched })
    void hydrateConsolidationJob(next)
    return
  }
  // First screen is one hop; pm.getProject is only used when the overview lacks detail.
  if (seq !== state.refreshSeq) return
  state.detailLoading = true
  if (state.detail && state.detail.project && state.detail.project.id !== next) state.detail = null
  try {
    const detail = await req('pm.getProject', projectRef(next))
    if (seq !== state.refreshSeq || state.selectedProjectId !== next) return
    absorbDetail(detail, { forceRules: forceDrafts, skipSearchRefresh: projectSwitched })
    void hydrateConsolidationJob(next)
  } catch (error) {
    if (seq === state.refreshSeq && state.selectedProjectId === next) {
      state.detailLoading = false
      state.detailError = localizeErrorMessage(
        state.locale,
        error && error.rawMessage ? error.rawMessage : (error && error.message) || String(error)
      )
    }
  }
}

async function initialLoad() {
  state.loading = true
  state.error = ''
  state.notice = ''
  const seq = ++state.refreshSeq
  render()
  try {
    const overview = await req('pm.overview')
    if (seq !== state.refreshSeq) return
    await adoptOverview(overview, seq, { forceDrafts: true })
  } catch (error) {
    if (!state.error) showError(t('common.overviewUnavailableDesc'))
  } finally {
    if (seq === state.refreshSeq) {
      state.loading = false
      render()
    }
  }
}

async function syncBackend({ manual = false } = {}) {
  const seq = ++state.refreshSeq
  const targetId = state.selectedProjectId
  const overview = await req('pm.overview', targetId ? { projectId: targetId } : undefined)
  if (seq !== state.refreshSeq) return
  await adoptOverview(overview, seq, { forceDrafts: manual })
  if (manual) {
    state.confirmDeleteSlug = null
    state.rollbackConfirmSha = null
    state.diff = null
    state.diffLoadingSha = null
    state.apiKeyDraft = ''
    state.probeResult = null
    state.editorError = ''
    if (state.editor && !(state.selectedProjectId && currentDetail())) state.editor = null
  }
}

async function refreshOverviewSnapshot() {
  if (!hostApi()) return
  const seq = ++state.refreshSeq
  const targetId = state.selectedProjectId
  try {
    const overview = await req('pm.overview', targetId ? { projectId: targetId } : undefined, { silent: true })
    if (seq !== state.refreshSeq) return
    await adoptOverview(overview, seq, { forceDrafts: false })
  } catch {
    // Best-effort count refresh after a mutation; keep the mutation response state on failure.
  }
}

async function handleRefreshClick() {
  if (state.refreshing || state.loading) return
  clearMessages()
  state.refreshing = true
  state.pendingRefresh = false
  renderPreservingFocus()
  let refreshed = false
  try {
    await syncBackend({ manual: true })
    refreshed = true
  } catch {
    // req already displayed the error banner.
  } finally {
    state.refreshing = false
    state.pendingRefresh = false
    renderPreservingFocus()
  }
  if (refreshed) {
    // No dedicated "refreshed" copy key exists; compose a concise localized confirmation.
    const count = projectsList().length
    showToast(`${t('header.refresh')} · ${tp('header.projects', count, { n: count })}`)
  }
}

function beginMutation() {
  state.mutating += 1
}

function endMutation() {
  state.mutating = Math.max(0, state.mutating - 1)
  if (state.mutating === 0 && state.pendingRefresh) {
    state.pendingRefresh = false
    schedulePmRefresh(100)
  }
}

async function withMutation(task) {
  beginMutation()
  try {
    return await task()
  } finally {
    endMutation()
  }
}

async function runBackgroundSync() {
  if (!hostApi()) return
  try {
    await syncBackend({ manual: false })
    if (state.view === 'runs') {
      await loadRuns({ silent: true })
    } else {
      renderPreservingFocus()
    }
  } catch {
    // req already displayed the error banner.
  }
}

function schedulePmRefresh(delay = PM_CHANGED_DEBOUNCE_MS) {
  if (pmChangeTimer) {
    clearTimeout(pmChangeTimer)
    pmChangeTimer = null
  }
  pmChangeTimer = setTimeout(() => {
    pmChangeTimer = null
    if (state.mutating > 0 || state.refreshing || settingsSaveRunning || state.savingSettings) {
      state.pendingRefresh = true
      return
    }
    if (state.loading) return
    void runBackgroundSync()
  }, delay)
}

function bindHostEvents() {
  if (hostEventsBound) return
  hostEventsBound = true
  const api = hostApi()
  if (api && typeof api.on === 'function') {
    try {
      api.on('pm.changed', () => schedulePmRefresh())
    } catch {
      // Host event subscription is optional.
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Top-level rendering
// ---------------------------------------------------------------------------------------------

function updateTopbarScroll() {
  const topbar = $id('topbar')
  if (!topbar) return
  const y = typeof window !== 'undefined' && Number.isFinite(window.scrollY) ? window.scrollY : 0
  topbar.classList.toggle('is-scrolled', y > 2)
}

function stripBackArrow(text) {
  return String(text || '').replace(/^\s*←\s*/u, '').trim()
}

function renderShell() {
  if (typeof document === 'undefined') return
  const isProjectView = state.view === 'project'
  const isRuns = state.view === 'runs'
  const isGlobalSettings = state.view === 'global-settings'
  const title = currentViewTitle()
  const appTitle = $id('app-title')
  if (appTitle) appTitle.textContent = t('app.title')
  document.title = title
  document.documentElement.lang = state.locale

  const projectChrome = $id('project-chrome')
  if (projectChrome) projectChrome.hidden = !isProjectView
  const globalChrome = $id('global-chrome')
  if (globalChrome) globalChrome.hidden = isProjectView

  const overview = state.overview
  const projects = Array.isArray(overview && overview.projects) ? overview.projects : []
  const countEl = $id('project-count')
  if (countEl) {
    if (overview) {
      const count = projects.length
      countEl.hidden = false
      countEl.textContent = String(count)
      const label = tp('header.projects', count, { n: count })
      countEl.title = label
      countEl.setAttribute('aria-label', label)
    } else {
      countEl.hidden = true
      countEl.textContent = ''
      countEl.removeAttribute('title')
      countEl.removeAttribute('aria-label')
    }
  }

  const newBtn = $id('btn-new-memory')
  if (newBtn) {
    const label = t('header.newMemory')
    newBtn.title = label
    newBtn.setAttribute('aria-label', label)
    newBtn.disabled = !state.selectedProjectId
  }

  const runsBtn = $id('btn-open-runs')
  if (runsBtn) {
    const tip = t('header.runsTooltip')
    runsBtn.title = tip
    runsBtn.setAttribute('aria-label', tip)
    const labelEl = runsBtn.querySelector('.top-btn-label')
    if (labelEl) labelEl.textContent = t('header.runs')
  }

  const globalBtn = $id('btn-open-global')
  if (globalBtn) {
    const tip = t('header.globalTooltip')
    globalBtn.title = tip
    globalBtn.setAttribute('aria-label', tip)
    const labelEl = globalBtn.querySelector('.top-btn-label')
    if (labelEl) labelEl.textContent = t('header.global')
  }

  const refreshBtn = $id('btn-refresh')
  if (refreshBtn) {
    const refreshBusy = state.refreshing || state.loading
    refreshBtn.title = t('header.refreshTooltip')
    refreshBtn.setAttribute('aria-label', t('header.refresh'))
    refreshBtn.disabled = refreshBusy
    refreshBtn.setAttribute('aria-busy', String(state.refreshing))
    refreshBtn.replaceChildren(state.refreshing ? spinnerEl() : svgIcon('refresh'))
  }

  const backBtn = $id('btn-back-project')
  if (backBtn) {
    const backKey = isGlobalSettings ? 'global.back' : 'runs.back'
    const label = stripBackArrow(t(backKey)) || stripBackArrow(t('runs.back')) || t('app.title')
    backBtn.title = label
    backBtn.setAttribute('aria-label', label)
    const labelEl = backBtn.querySelector('.top-btn-label')
    if (labelEl) labelEl.textContent = label
  }

  const globalTitle = $id('global-view-title')
  if (globalTitle) globalTitle.textContent = isGlobalSettings ? t('global.title') : t('runs.title')

  const globalRefresh = $id('btn-global-refresh')
  if (globalRefresh) {
    const tip = t('runs.refreshTooltip')
    globalRefresh.hidden = !isRuns
    globalRefresh.title = tip
    globalRefresh.setAttribute('aria-label', tip)
    globalRefresh.disabled = state.runsLoading
    globalRefresh.setAttribute('aria-busy', String(state.runsLoading))
    globalRefresh.replaceChildren(state.runsLoading ? spinnerEl() : svgIcon('refresh'))
  }

  const tabs = $id('tabs')
  if (tabs) {
    tabs.setAttribute('aria-label', t('header.tabsLabel'))
    const buttons = tabs.querySelectorAll('.tab')
    buttons.forEach((btn) => {
      const tab = btn.getAttribute('data-tab')
      if (!tab) return
      btn.textContent = t(`tab.${tab}`)
      const active = isProjectView && tab === state.tab
      btn.classList.toggle('is-active', active)
      btn.setAttribute('aria-selected', String(active))
    })
  }

  const errorDismiss = $id('error-dismiss')
  if (errorDismiss) errorDismiss.setAttribute('aria-label', t('common.close'))
  const noticeDismiss = $id('notice-dismiss')
  if (noticeDismiss) noticeDismiss.setAttribute('aria-label', t('common.close'))

  for (const tab of TABS) {
    const section = $id(`tab-${tab}`)
    if (section) section.hidden = !isProjectView || tab !== state.tab
  }
  const runsSection = $id('view-runs')
  if (runsSection) runsSection.hidden = !isRuns
  const globalSection = $id('view-global-settings')
  if (globalSection) globalSection.hidden = !isGlobalSettings

  updateTopbarScroll()
}

function renderTopbar() {
  if (typeof document === 'undefined') return
  if (state.view !== 'project') return
  const projects = projectsList()
  const select = $id('project-select')
  if (select) {
    select.replaceChildren()
    select.append(el('option', { value: '', disabled: true }, t('header.projectSelectPlaceholder')))
    for (const project of projects) {
      if (!project || typeof project.id !== 'string') continue
      const name = projectOptionLabel(project) || project.id
      select.append(el('option', { value: project.id }, name))
    }
    const selected = state.selectedProjectId || ''
    select.value = selected
    if (select.value !== selected) select.selectedIndex = 0
    select.disabled = projects.length === 0
    select.setAttribute('aria-label', t('header.projectSelectLabel'))
  }

  const detail = currentDetail()
  const hasDetail = Boolean(state.selectedProjectId && detail)
  const enabled = hasDetail ? Boolean(detail.project && detail.project.enabled) : false
  const checkbox = $id('project-enable')
  const toggleDisabled = !state.selectedProjectId || !hasDetail || state.projectEnableBusy
  if (checkbox) {
    checkbox.checked = enabled
    checkbox.disabled = toggleDisabled
    checkbox.setAttribute('aria-label', t('header.scheduleToggleLabel'))
    checkbox.title = t(enabled ? 'header.scheduleToggleOn' : 'header.scheduleToggleOff')
  }
  const enableLabel = $id('project-enable-label')
  if (enableLabel) enableLabel.textContent = t('header.scheduleToggleLabel')
  const enableWrap = $id('project-enable-wrap')
  if (enableWrap) {
    enableWrap.title = t(enabled ? 'header.scheduleToggleOn' : 'header.scheduleToggleOff')
    enableWrap.classList.toggle('is-on', enabled)
    enableWrap.classList.toggle('is-disabled', toggleDisabled)
  }

  const effective =
    detail && detail.effective && typeof detail.effective === 'object' ? detail.effective : null
  const override = hasDetail ? detail.project && detail.project.scheduleOverride : null
  const schedule =
    effective && effective.schedule && effective.schedule.schedule && typeof effective.schedule.schedule === 'object'
      ? effective.schedule.schedule
      : effectiveSchedule(globalScheduleConfig(), override)
  let scheduleSource = 'inherited'
  if (hasDetail) {
    if (effective && effective.schedule && typeof effective.schedule === 'object') {
      if (effective.schedule.inherited === false) scheduleSource = 'project'
      else if (effective.schedule.inherited !== true && scheduleOverrideHasValues(override)) {
        scheduleSource = 'project'
      }
    } else if (scheduleOverrideHasValues(override)) {
      scheduleSource = 'project'
    }
  }
  const statusOn = hasDetail && enabled
  const noteCount =
    hasDetail && Array.isArray(detail.notes)
      ? detail.notes.filter((note) => note && !note.expired).length
      : 0
  const dot = $id('status-dot')
  if (dot) {
    dot.classList.toggle('is-on', statusOn)
    dot.classList.remove('is-warn', 'is-error')
  }
  const statusEl = $id('project-status-text')
  if (statusEl) {
    let statusText
    if (!state.overview) {
      statusText = state.loading ? t('common.loading') : t('common.overviewUnavailableTitle')
    } else {
      statusText = headerStatusText(state.locale, {
        enabled: statusOn,
        schedule,
        noteCount,
        scheduleSource
      })
    }
    statusEl.textContent = statusText
    statusEl.title = statusText
  }
}

function renderActiveTab() {
  if (typeof document === 'undefined') return
  if (state.view === 'runs') {
    renderRunsView()
    return
  }
  if (state.view === 'global-settings') {
    renderGlobalSettingsView()
    return
  }
  switch (state.tab) {
    case 'memories':
      renderMemoriesTab()
      break
    case 'consolidate':
      renderConsolidateTab()
      break
    case 'project':
      renderProjectTab()
      break
    default:
      state.tab = 'memories'
      renderMemoriesTab()
  }
}

function render() {
  if (typeof document === 'undefined') return
  renderShell()
  renderTopbar()
  renderBanners()
  renderActiveTab()
}

function setView(view) {
  if (VIEWS.includes(view)) state.view = view
}

function openRunsView() {
  clearMessages()
  resetNoteBatchState()
  setView('runs')
  render()
  void loadRuns()
}

function openGlobalSettings() {
  clearMessages()
  resetNoteBatchState()
  setView('global-settings')
  if (state.overview && state.overview.config) {
    seedGlobalRulesFromOverview(state.overview, { force: false })
    seedSettingsFromOverview(state.overview, { force: false })
  }
  render()
  if (state.settings && state.settings.mode === 'agent-cli') scheduleAutoDiscovery()
}

function goBackToProject() {
  setView('project')
  render()
  void refreshOverviewSnapshot()
}

// ---------------------------------------------------------------------------------------------
// Memories search: browse mode (local filterNotes) vs search mode (remote pm.search)
// ---------------------------------------------------------------------------------------------

function clearSearchDebounce() {
  if (searchDebounceTimer) {
    clearTimeout(searchDebounceTimer)
    searchDebounceTimer = null
  }
}

function resetSearchState({ resetIncludeExpired = false } = {}) {
  clearSearchDebounce()
  state.searchSeq += 1
  state.searchResults = null
  state.searchLoading = false
  state.searchError = ''
  state.searchDetailLoadingSlug = null
  state.searchDetailErrors = {}
  state.searchFetchedNotes = {}
  state.searchComposing = false
  if (resetIncludeExpired) state.searchIncludeExpired = false
}

function refreshSearchIfActive({ immediate = false } = {}) {
  if (!isSearchActive(state.search) || !state.selectedProjectId) return
  requestSearch({ immediate })
}

function requestSearch({ immediate = false } = {}) {
  if (state.searchComposing) return
  if (!isSearchActive(state.search)) {
    resetSearchState({ resetIncludeExpired: true })
    renderNotesContent()
    return
  }
  clearSearchDebounce()
  state.searchLoading = true
  state.searchError = ''
  if (immediate) {
    void runSearchNow()
    return
  }
  searchDebounceTimer = setTimeout(() => {
    searchDebounceTimer = null
    void runSearchNow()
  }, SEARCH_DEBOUNCE_MS)
  renderNotesContent()
}

async function runSearchNow() {
  clearSearchDebounce()
  if (state.searchComposing) return
  const query = state.search.trim()
  const projectId = state.selectedProjectId
  if (!query || !projectId) {
    if (!query) resetSearchState({ resetIncludeExpired: true })
    else {
      state.searchLoading = false
      state.searchError = ''
    }
    renderNotesContent()
    return
  }
  const seq = ++state.searchSeq
  const payload = buildSearchRequestPayload({
    ref: projectRef(projectId),
    query,
    limit: SEARCH_RESULT_LIMIT,
    includeHistory: state.searchIncludeHistory,
    includeExpired: state.searchIncludeExpired,
    category: state.filter
  })
  state.searchLoading = true
  state.searchError = ''
  state.searchDetailLoadingSlug = null
  state.searchDetailErrors = {}
  renderNotesContent()
  if (!payload) {
    state.searchLoading = false
    renderNotesContent()
    return
  }
  try {
    const response = await req('pm.search', payload, { silent: true })
    if (seq !== state.searchSeq) return
    if (!isSearchActive(state.search) || state.selectedProjectId !== projectId || state.search.trim() !== query) {
      return
    }
    state.searchResults = normalizeSearchResults(response)
    state.searchLoading = false
    state.searchError = ''
    renderNotesContent()
  } catch (error) {
    if (seq !== state.searchSeq) return
    if (!isSearchActive(state.search) || state.selectedProjectId !== projectId || state.search.trim() !== query) {
      return
    }
    state.searchLoading = false
    state.searchError = error && error.message ? String(error.message) : t('common.error')
    state.searchResults = null
    renderNotesContent()
  }
}

function handleSearchInput(value, event) {
  state.search = typeof value === 'string' ? value : ''
  // DOM 重建或 blur 会复位 composing 标志，防止 IME 状态卡死；真实 InputEvent 的
  // isComposing === false 说明当前并不在组合中（合成 Event 无此属性时退回状态标志）。
  const eventIsComposing =
    event && typeof event.isComposing === 'boolean' ? event.isComposing : undefined
  if (isSearchComposingEvent(state.searchComposing, eventIsComposing)) return
  if (state.searchComposing) state.searchComposing = false
  requestSearch()
}

function handleSearchCompositionStart() {
  state.searchComposing = true
  clearSearchDebounce()
  state.searchSeq += 1
  state.searchLoading = false
}

function handleSearchCompositionEnd(value) {
  state.searchComposing = false
  if (typeof value === 'string') state.search = value
  requestSearch()
}

function handleSearchBlur() {
  // Removing or blurring the search input drops native IME composition without compositionend.
  state.searchComposing = false
}

function findLocalNoteBySlug(slug) {
  const detail = currentDetail()
  if (!detail || !Array.isArray(detail.notes)) return null
  return detail.notes.find((note) => note && typeof note === 'object' && note.slug === slug) || null
}

async function loadSearchNoteDetail(slug) {
  const projectId = state.selectedProjectId
  if (!slug || !projectId || state.searchDetailLoadingSlug === slug) return
  state.searchDetailLoadingSlug = slug
  if (state.searchDetailErrors && typeof state.searchDetailErrors === 'object') {
    delete state.searchDetailErrors[slug]
  }
  renderNotesContent()
  try {
    const raw = await req('pm.getNote', { ...projectRef(projectId), slug }, { silent: true })
    if (state.selectedProjectId !== projectId) return
    const note = noteFromSearchDetail(raw)
    if (!note) throw new Error(t('common.error'))
    state.searchFetchedNotes = { ...state.searchFetchedNotes, [slug]: note }
    if (state.searchDetailLoadingSlug === slug) state.searchDetailLoadingSlug = null
    renderNotesContent()
  } catch (error) {
    if (state.selectedProjectId !== projectId) return
    if (state.searchDetailLoadingSlug === slug) state.searchDetailLoadingSlug = null
    const message = error && error.message ? String(error.message) : t('common.error')
    state.searchDetailErrors = { ...state.searchDetailErrors, [slug]: message }
    renderNotesContent()
  }
}

function ensureExpandedSearchDetailLoaded() {
  if (!isSearchActive(state.search)) return
  const slug = state.expandedNote
  if (!slug || state.searchDetailLoadingSlug === slug) return
  if (findLocalNoteBySlug(slug)) return
  if (state.searchFetchedNotes && state.searchFetchedNotes[slug]) return
  if (state.searchDetailErrors && state.searchDetailErrors[slug]) return
  const results = state.searchResults
  if (!results || !Array.isArray(results.items)) return
  if (!results.items.some((item) => item && item.slug === slug)) return
  void loadSearchNoteDetail(slug)
}

// ---------------------------------------------------------------------------------------------
// Memories tab
// ---------------------------------------------------------------------------------------------

function buildNoteLimitNotice(detail) {
  if (!detail || typeof detail !== 'object') return null
  let status = null
  if (detail.noteLimit && typeof detail.noteLimit === 'object') {
    const raw = detail.noteLimit
    status = {
      activeCount:
        typeof raw.activeCount === 'number' && Number.isFinite(raw.activeCount)
          ? Math.max(0, Math.floor(raw.activeCount))
          : 0,
      softWarning: raw.softWarning === true
    }
  } else {
    const notes = Array.isArray(detail.notes) ? detail.notes : []
    const activeCount = notes.filter((note) => note && !note.expired).length
    const limits = effectiveLimitsSummary(detail)
    const computed = noteLimitStatus(activeCount, limits.maxNotes)
    status = { activeCount: computed.noteCount, softWarning: computed.softWarning }
  }
  if (!status.softWarning) return null
  return el(
    'div',
    { class: 'limit-soft-note', role: 'status' },
    svgIcon('alert'),
    el('span', { class: 'limit-soft-text' }, t('note.limitSoftWarning', { n: status.activeCount }))
  )
}

function renderMemoriesTab() {
  const host = $id('tab-memories')
  if (!host) return
  if (state.trashViewOpen) {
    pruneTrashSelection()
    host.replaceChildren(buildTrashView())
    return
  }
  // Rebuilding the search input below drops any in-progress IME composition; reset the flag so
  // a missing compositionend on the removed node cannot leave search input disabled.
  state.searchComposing = false
  pruneNoteBatchSelection()
  const toolbar = buildNotesToolbar()
  const pills = buildCategoryPills()
  const limitNotice = buildNoteLimitNotice(currentDetail())
  const editorNode =
    state.editor && state.selectedProjectId && currentDetail() ? buildNoteEditor() : null
  const content = el('div', { id: 'notes-content' }, ...buildNotesContentNodes())
  host.replaceChildren(...[toolbar, pills, limitNotice, editorNode, content].filter(Boolean))
}

function buildNotesToolbar() {
  const searchInput = el('input', {
    id: 'note-search',
    class: 'search-input',
    type: 'search',
    value: state.search || '',
    placeholder: t('note.searchPlaceholder'),
    'aria-label': t('note.searchLabel'),
    autocomplete: 'off',
    spellcheck: 'false',
    oninput: (event) => handleSearchInput(event.currentTarget.value, event),
    oncompositionstart: () => handleSearchCompositionStart(),
    oncompositionend: (event) => handleSearchCompositionEnd(event.currentTarget.value),
    onblur: () => handleSearchBlur()
  })
  const searchBox = el(
    'div',
    { class: 'search-box' },
    el('span', { class: 'search-icon', 'aria-hidden': 'true' }, svgIcon('search')),
    searchInput
  )
  const historyToggle = el(
    'label',
    { class: 'search-toggle' },
    el('input', {
      type: 'checkbox',
      id: 'search-include-history',
      checked: Boolean(state.searchIncludeHistory),
      onchange: (event) => {
        state.searchIncludeHistory = Boolean(event.currentTarget.checked)
        if (isSearchActive(state.search)) requestSearch({ immediate: true })
      }
    }),
    el('span', {}, t('search.includeHistory'))
  )
  const copyBusy = state.promptBusy
  const copyBtn = el(
    'button',
    {
      type: 'button',
      id: 'btn-copy-prompt',
      class: 'btn-text',
      title: t('note.copyPrompt'),
      disabled: !state.selectedProjectId || copyBusy,
      onclick: () => void copyPrompt()
    },
    copyBusy ? spinnerEl() : svgIcon('copy'),
    t('note.copyPrompt')
  )
  const trashCount = trashEntries(currentDetail()).length
  const trashBtn = el(
    'button',
    {
      type: 'button',
      id: 'open-trash-view',
      class: 'btn-text trash-entry-btn',
      title: t('trash.heading'),
      disabled: !state.selectedProjectId,
      onclick: openTrashView
    },
    svgIcon('trash'),
    t('trash.open'),
    el(
      'span',
      { class: 'count-pill trash-entry-count', title: t('trash.countLabel', { n: trashCount }) },
      String(trashCount)
    )
  )
  const batchToggleBtn = el(
    'button',
    {
      type: 'button',
      id: 'toggle-note-batch',
      class: cx('btn-text', state.noteBatchMode && 'is-active'),
      'aria-pressed': String(state.noteBatchMode),
      onclick: toggleNoteBatchMode
    },
    svgIcon('check'),
    t('noteBatch.toggle')
  )
  return el(
    'div',
    { class: 'notes-toolbar' },
    searchBox,
    historyToggle,
    el('div', { class: 'notes-toolbar-actions' }, trashBtn, batchToggleBtn, copyBtn)
  )
}

function buildCategoryPills() {
  const row = el('div', {
    class: 'pill-row',
    role: 'group',
    'aria-label': t('category.filterLabel')
  })
  for (const filter of CATEGORY_FILTERS) {
    const active = state.filter === filter
    const label = filter === 'all' ? t('category.all') : categoryShortLabel(state.locale, filter)
    row.append(
      el(
        'button',
        {
          type: 'button',
          id: `filter-${filter}`,
          class: cx('pill', active && 'is-active'),
          'data-filter': filter,
          'aria-pressed': String(active),
          onclick: () => {
            if (state.filter === filter) return
            state.filter = filter
            updateCategoryPills(row)
            if (isSearchActive(state.search)) {
              requestSearch({ immediate: true })
            } else {
              renderNotesContent()
            }
          }
        },
        label
      )
    )
  }
  return row
}

function updateCategoryPills(row) {
  if (!row) return
  row.querySelectorAll('.pill').forEach((pill) => {
    const filter = pill.getAttribute('data-filter')
    const active = filter === state.filter
    pill.classList.toggle('is-active', active)
    pill.setAttribute('aria-pressed', String(active))
  })
}

function renderNotesContent() {
  const host = $id('notes-content')
  if (!host) return
  pruneNoteBatchSelection()
  host.replaceChildren(...buildNotesContentNodes().filter(Boolean))
  ensureExpandedSearchDetailLoaded()
}

function buildNotesContentNodes() {
  const detail = currentDetail()
  const hasProject = Boolean(state.selectedProjectId)

  if (state.loading && !state.overview) {
    return [
      buildEmpty({
        title: t('common.loadingOverview'),
        loading: true
      })
    ]
  }
  if (!state.overview) {
    return [
      buildEmpty({
        iconName: 'alert',
        title: t('common.overviewUnavailableTitle'),
        desc: t('common.overviewUnavailableDesc'),
        actions: [refreshActionButton()]
      })
    ]
  }
  if (!hasProject) {
    const noProjects = projectsList().length === 0
    return [
      buildEmpty({
        iconName: 'book',
        title: t(noProjects ? 'common.noProjectsTitle' : 'common.noProjectSelectedTitle'),
        desc: t(noProjects ? 'common.noProjectsDesc' : 'common.noProjectSelectedDesc'),
        actions: [refreshActionButton()]
      })
    ]
  }
  const batchBar = state.noteBatchMode && detail ? buildNoteBatchBar() : null
  const withBatchBar = (nodes) => (batchBar ? [batchBar, ...nodes] : nodes)
  if (isSearchActive(state.search)) {
    return withBatchBar(buildSearchContentNodes())
  }
  if (state.detailLoading && !detail) {
    return [
      buildEmpty({
        title: t('common.loadingProjectDetails'),
        loading: true
      })
    ]
  }
  if (!detail) {
    return [
      buildEmpty({
        iconName: 'alert',
        title: t('common.projectDetailsUnavailableTitle'),
        desc: t('common.projectDetailsUnavailableDesc'),
        actions: [refreshActionButton()]
      })
    ]
  }
  const notes = Array.isArray(detail.notes) ? detail.notes : []
  if (notes.length === 0) {
    return withBatchBar([
      buildEmpty({
        iconName: 'book',
        title: t('common.noMemoriesTitle'),
        desc: t('common.noMemoriesDesc'),
        actions: [
          el(
            'button',
            { type: 'button', class: 'btn outline', onclick: openNewEditor },
            svgIcon('plus'),
            t('note.newButton')
          ),
          el(
            'button',
            {
              type: 'button',
              class: 'btn ghost',
              onclick: () => {
                state.tab = 'consolidate'
                render()
              }
            },
            svgIcon('sparkles'),
            t('note.previewConsolidation')
          )
        ]
      })
    ])
  }
  const filtered = filterNotes(notes, state.search, state.filter)
  if (filtered.length === 0) {
    return withBatchBar([
      buildEmpty({
        iconName: 'search',
        title: t('common.noMatchingTitle'),
        desc: t('common.noMatchingDesc')
      })
    ])
  }
  const list = el(
    'div',
    { class: 'note-list', role: 'list', 'aria-label': t('note.listLabel') },
    ...filtered.map((note) => buildNoteCard(note))
  )
  return withBatchBar([list])
}

function syntheticSearchNote(item) {
  const expiresAt = typeof item.expiresAt === 'string' && item.expiresAt ? item.expiresAt : null
  return {
    slug: item.slug,
    title: item.title || '',
    category: item.category || '',
    description: '',
    updated: item.updated || '',
    expiresAt,
    expired: Boolean(expiresAt && isExpiredIso(expiresAt)),
    why: '',
    how: '',
    content: ''
  }
}

function buildSearchStatusNodes() {
  const nodes = []
  if (state.searchError) {
    nodes.push(
      el(
        'div',
        { class: 'banner banner-error search-status', role: 'alert' },
        el('span', { class: 'banner-text' }, t('search.error', { message: state.searchError })),
        el(
          'button',
          { type: 'button', id: 'search-retry', class: 'btn-text', onclick: () => requestSearch({ immediate: true }) },
          svgIcon('refresh'),
          t('common.retry')
        )
      )
    )
  } else if (state.searchResults) {
    const notice = searchNoticeText(state.locale, {
      expiredHidden: state.searchResults.expiredHidden,
      includeExpired: state.searchIncludeExpired
    })
    if (notice) {
      nodes.push(
        el(
          'button',
          {
            type: 'button',
            id: 'search-expired-toggle',
            class: 'search-notice',
            'aria-pressed': String(state.searchIncludeExpired),
            onclick: () => {
              state.searchIncludeExpired = !state.searchIncludeExpired
              requestSearch({ immediate: true })
            }
          },
          notice
        )
      )
    }
  }
  if (state.searchLoading) {
    nodes.push(
      el('div', { class: 'search-loading', role: 'status' }, spinnerEl(), el('span', {}, t('search.searching')))
    )
  }
  return nodes
}

function buildSearchContentNodes() {
  const results = state.searchResults
  if (!results) {
    if (state.searchError) return buildSearchStatusNodes()
    return [buildEmpty({ iconName: 'search', title: t('search.searching'), loading: true })]
  }
  const statusNodes = buildSearchStatusNodes()
  const detail = currentDetail()
  const localNotes = detail && Array.isArray(detail.notes) ? detail.notes : []
  const views = buildSearchItemsView(results.items, localNotes, state.searchFetchedNotes)
  if (views.length === 0) {
    return [
      ...statusNodes,
      buildEmpty({
        iconName: 'search',
        title: t('common.noMatchingTitle'),
        desc: t('common.noMatchingDesc')
      })
    ]
  }
  const list = el(
    'div',
    { class: 'note-list search-results', role: 'list', 'aria-label': t('note.listLabel') },
    ...views.map(({ item, note, readOnly }) => {
      const cardOptions = {
        searchMode: true,
        snippet: item.snippet,
        matchedIn: item.matchedIn,
        readOnly: readOnly === true
      }
      if (note) return buildNoteCard(note, cardOptions)
      return buildNoteCard(syntheticSearchNote(item), { ...cardOptions, searchFallback: true })
    })
  )
  return [...statusNodes, list]
}

function trashEntries(detail) {
  if (!detail || typeof detail !== 'object' || !Array.isArray(detail.trash)) return []
  return detail.trash.filter(
    (entry) => entry && typeof entry === 'object' && typeof entry.trashId === 'string' && entry.trashId
  )
}

function pruneTrashSelection() {
  const trash = trashEntries(currentDetail())
  const validIds = trash.map((entry) => entry.trashId)
  const next = pruneSelectedIds([...state.selectedTrashIds], validIds)
  if (next.length !== state.selectedTrashIds.size) state.selectedTrashIds = new Set(next)
  if (state.trashConfirmAction === 'purge-selected' && state.selectedTrashIds.size === 0) {
    state.trashConfirmAction = null
  }
  if (state.trashConfirmAction === 'purge-all' && trash.length === 0) {
    state.trashConfirmAction = null
  }
  if (state.expandedTrashId && !validIds.includes(state.expandedTrashId)) {
    state.expandedTrashId = null
  }
}

function openTrashView() {
  if (!state.selectedProjectId || state.trashViewOpen) return
  clearMessages()
  state.trashViewOpen = true
  state.selectedTrashIds = new Set()
  state.trashConfirmAction = null
  state.expandedTrashId = null
  state.noteBatchMode = false
  state.selectedNoteSlugs = new Set()
  state.noteBatchConfirm = false
  renderPreservingFocus()
}

function closeTrashView() {
  if (!state.trashViewOpen) return
  state.trashViewOpen = false
  state.selectedTrashIds = new Set()
  state.trashConfirmAction = null
  state.expandedTrashId = null
  renderPreservingFocus()
}

function buildTrashViewHeader(trash) {
  return el(
    'div',
    { class: 'trash-view-header' },
    el(
      'button',
      {
        type: 'button',
        id: 'trash-back-btn',
        class: 'btn-text trash-back-btn',
        onclick: closeTrashView
      },
      svgIcon('chevron-left'),
      t('trash.back')
    ),
    el(
      'div',
      { class: 'trash-view-title-row' },
      el('h2', { class: 'trash-view-title' }, t('trash.heading')),
      el(
        'span',
        { class: 'count-pill', title: t('trash.countLabel', { n: trash.length }) },
        String(trash.length)
      )
    ),
    el('p', { class: 'trash-view-desc' }, t('trash.viewDesc'))
  )
}

function buildTrashBatchToolbar(trash) {
  const allIds = trash.map((entry) => entry.trashId)
  const selection = getBatchSelectionState([...state.selectedTrashIds], allIds)
  const busy = Boolean(state.trashBatchBusy || state.restoringTrashId || state.purgingTrashId)
  const selectAll = el('input', {
    type: 'checkbox',
    id: 'trash-select-all',
    checked: selection.allSelected,
    disabled: busy,
    'aria-label': t('batch.selectAll'),
    onchange: () => {
      state.selectedTrashIds = new Set(
        nextSelectedIds([...state.selectedTrashIds], allIds, 'toggle-all')
      )
      state.trashConfirmAction = null
      renderPreservingFocus()
    }
  })
  selectAll.indeterminate = selection.indeterminate
  const nodes = [
    el(
      'div',
      { class: 'batch-bar', role: 'group', 'aria-label': t('noteBatch.label') },
      el('label', { class: 'batch-select-all' }, selectAll, el('span', {}, t('batch.selectAll'))),
      el('span', { class: 'batch-count' }, t('batch.selected', { n: selection.selectedCount })),
      el(
        'div',
        { class: 'batch-actions' },
        el(
          'button',
          {
            type: 'button',
            id: 'trash-restore-selected',
            class: 'btn-text',
            disabled: busy || selection.selectedCount === 0,
            onclick: () => void restoreTrashBatchAction()
          },
          state.trashBatchBusy ? spinnerEl() : svgIcon('undo'),
          t('trash.restoreSelected')
        ),
        el(
          'button',
          {
            type: 'button',
            id: 'trash-purge-selected',
            class: 'btn-text danger-text',
            disabled: busy || selection.selectedCount === 0,
            onclick: () => {
              if (state.selectedTrashIds.size === 0) return
              state.trashConfirmAction = 'purge-selected'
              renderPreservingFocus()
            }
          },
          svgIcon('trash'),
          t('trash.purgeSelected')
        ),
        el(
          'button',
          {
            type: 'button',
            id: 'trash-purge-all',
            class: 'btn-text danger-text',
            disabled: busy,
            onclick: () => {
              state.trashConfirmAction = 'purge-all'
              renderPreservingFocus()
            }
          },
          svgIcon('trash'),
          t('trash.purgeAll')
        )
      )
    )
  ]
  if (state.trashConfirmAction === 'purge-selected' && selection.selectedCount > 0) {
    nodes.push(
      el(
        'div',
        { class: 'confirm-row batch-confirm', role: 'group' },
        el('span', { class: 'confirm-label' }, t('trash.confirmPurgeSelected', { n: selection.selectedCount })),
        el(
          'button',
          {
            type: 'button',
            id: 'trash-confirm-purge-selected',
            class: 'btn-text danger-text',
            disabled: busy,
            onclick: () => void purgeTrashBatchAction({ all: false })
          },
          state.trashBatchBusy ? spinnerEl() : svgIcon('trash'),
          t('trash.confirmPurgeSelectedButton')
        ),
        el(
          'button',
          {
            type: 'button',
            id: 'trash-cancel-purge-selected',
            class: 'btn-text',
            disabled: busy,
            onclick: () => {
              state.trashConfirmAction = null
              renderPreservingFocus()
            }
          },
          t('common.cancel')
        )
      )
    )
  }
  if (state.trashConfirmAction === 'purge-all') {
    nodes.push(
      el(
        'div',
        { class: 'confirm-row batch-confirm', role: 'group' },
        el('span', { class: 'confirm-label' }, t('trash.confirmPurgeAll', { n: trash.length })),
        el(
          'button',
          {
            type: 'button',
            id: 'trash-confirm-purge-all',
            class: 'btn-text danger-text',
            disabled: busy,
            onclick: () => void purgeTrashBatchAction({ all: true })
          },
          state.trashBatchBusy ? spinnerEl() : svgIcon('trash'),
          t('trash.confirmPurgeAllButton')
        ),
        el(
          'button',
          {
            type: 'button',
            id: 'trash-cancel-purge-all',
            class: 'btn-text',
            disabled: busy,
            onclick: () => {
              state.trashConfirmAction = null
              renderPreservingFocus()
            }
          },
          t('common.cancel')
        )
      )
    )
  }
  return el('div', { class: 'trash-view-toolbar' }, ...nodes)
}

function buildTrashView() {
  const detail = currentDetail()
  const trash = trashEntries(detail)
  const nodes = [buildTrashViewHeader(trash)]
  if (state.loading && !state.overview) {
    nodes.push(buildEmpty({ title: t('common.loadingOverview'), loading: true }))
  } else if (!detail) {
    if (state.detailLoading) {
      nodes.push(buildEmpty({ title: t('common.loadingProjectDetails'), loading: true }))
    } else {
      nodes.push(
        buildEmpty({
          iconName: 'alert',
          title: t('common.projectDetailsUnavailableTitle'),
          desc: t('common.projectDetailsUnavailableDesc'),
          actions: [refreshActionButton()]
        })
      )
    }
  } else if (trash.length === 0) {
    nodes.push(buildEmpty({ iconName: 'trash', title: t('trash.emptyTitle'), desc: t('trash.empty') }))
  } else {
    nodes.push(buildTrashBatchToolbar(trash))
    nodes.push(
      el(
        'div',
        { class: 'trash-list', role: 'list', 'aria-label': t('trash.listLabel') },
        ...trash.map((entry) => buildTrashItem(entry))
      )
    )
  }
  return el('section', { class: 'trash-view', 'aria-label': t('trash.listLabel') }, ...nodes)
}

function buildTrashItem(entry) {
  if (!entry || typeof entry !== 'object') return null
  const trashId = typeof entry.trashId === 'string' ? entry.trashId : ''
  if (!trashId) return null
  const title =
    typeof entry.title === 'string' && entry.title.trim()
      ? entry.title
      : typeof entry.slug === 'string' && entry.slug
        ? entry.slug
        : t('common.untitled')
  const category = isPlainCategory(entry.category) ? entry.category : ''
  const expanded = state.expandedTrashId === trashId
  const restoring = state.restoringTrashId === trashId
  const busy = Boolean(state.restoringTrashId || state.purgingTrashId || state.trashBatchBusy)
  const selected = state.selectedTrashIds.has(trashId)
  const deletedDate = typeof entry.deletedAt === 'string' ? formatDateTime(entry.deletedAt) : ''
  const meta = []
  if (category) {
    meta.push(
      el(
        'span',
        { class: `cat-tag cat-${category}` },
        el('span', { class: 'cat-dot', 'aria-hidden': 'true' }),
        categoryLabel(state.locale, category)
      )
    )
  }
  meta.push(el('span', { class: 'trash-days' }, trashRemainingLabel(state.locale, entry)))
  const reason = trashReasonLabel(state.locale, entry.reason)
  const checkbox = el('input', {
    type: 'checkbox',
    id: `trash-select-${trashId}`,
    class: 'trash-select-checkbox',
    checked: selected,
    disabled: busy,
    'data-trash-id': trashId,
    'aria-label': t('batch.selectItem', { title }),
    onclick: (event) => event.stopPropagation(),
    onchange: () => {
      state.selectedTrashIds = new Set(
        nextSelectedIds([...state.selectedTrashIds], [], 'toggle-one', trashId)
      )
      state.trashConfirmAction = null
      renderPreservingFocus()
    }
  })
  const head = el(
    'button',
    {
      type: 'button',
      class: 'trash-item-head',
      'aria-expanded': String(expanded),
      onclick: () => toggleTrashExpanded(trashId)
    },
    el(
      'span',
      { class: 'trash-head-top' },
      el('span', { class: 'trash-title-text', title }, title),
      deletedDate ? el('span', { class: 'trash-time' }, t('trash.deletedAt', { date: deletedDate })) : null
    ),
    el('span', { class: 'trash-meta' }, ...meta),
    el('span', { class: 'trash-reason' }, t('trash.reasonLabel', { reason }))
  )
  const actions = el(
    'div',
    { class: 'trash-actions' },
    el(
      'button',
      {
        type: 'button',
        id: `trash-toggle-${trashId}`,
        class: 'btn-text',
        'aria-expanded': String(expanded),
        onclick: () => toggleTrashExpanded(trashId)
      },
      expanded ? t('trash.hideContent') : t('trash.showContent')
    ),
    el(
      'button',
      {
        type: 'button',
        id: `trash-restore-${trashId}`,
        class: 'btn-text',
        disabled: busy,
        onclick: () => void restoreTrashEntry(entry)
      },
      restoring ? spinnerEl() : svgIcon('undo'),
      restoring ? t('trash.restoring') : t('trash.restore')
    )
  )
  const body = expanded
    ? el(
        'div',
        { class: 'trash-item-body' },
        el('span', { class: 'field-label' }, t('trash.contentLabel')),
        el('pre', { class: 'trash-content' }, typeof entry.content === 'string' ? entry.content : '')
      )
    : null
  return el(
    'article',
    {
      class: cx('trash-item', expanded && 'is-open'),
      role: 'listitem',
      'data-trash-id': trashId
    },
    el('div', { class: 'trash-item-row' }, checkbox, head),
    actions,
    body
  )
}

function toggleTrashExpanded(trashId) {
  if (!trashId) return
  state.expandedTrashId = state.expandedTrashId === trashId ? null : trashId
  renderPreservingFocus()
}

async function restoreTrashEntry(entry) {
  const projectId = state.selectedProjectId
  const trashId = entry && typeof entry.trashId === 'string' ? entry.trashId : ''
  if (
    !projectId ||
    !trashId ||
    state.restoringTrashId ||
    state.purgingTrashId ||
    state.trashBatchBusy
  ) {
    return
  }
  clearMessages()
  state.restoringTrashId = trashId
  state.trashConfirmAction = null
  renderPreservingFocus()
  try {
    const response = await withMutation(() =>
      req('pm.restoreTrash', { ...projectRef(projectId), trashId })
    )
    if (state.selectedProjectId !== projectId) return
    if (response && response.detail) absorbDetail(response.detail)
    if (state.expandedTrashId === trashId) state.expandedTrashId = null
    if (state.selectedTrashIds.has(trashId)) {
      const next = new Set(state.selectedTrashIds)
      next.delete(trashId)
      state.selectedTrashIds = next
    }
    const restoredNote = response && response.note && typeof response.note === 'object' ? response.note : null
    if (restoredNote && typeof restoredNote.slug === 'string' && restoredNote.slug) {
      state.expandedNote = restoredNote.slug
    }
    const title = (restoredNote && restoredNote.title) || entry.title || t('common.untitled')
    showToast(t('notice.trashRestored', { title }))
  } catch {
    // req already displayed the error banner.
  } finally {
    state.restoringTrashId = null
    if (state.selectedProjectId === projectId) renderPreservingFocus()
  }
}

async function restoreTrashBatchAction() {
  const projectId = state.selectedProjectId
  const validIds = trashEntries(currentDetail()).map((entry) => entry.trashId)
  const trashIds = pruneSelectedIds([...state.selectedTrashIds], validIds)
  if (!projectId || trashIds.length === 0 || state.trashBatchBusy) return
  if (state.restoringTrashId || state.purgingTrashId) return
  clearMessages()
  state.trashBatchBusy = true
  state.trashConfirmAction = null
  renderPreservingFocus()
  try {
    const response = await withMutation(() =>
      req('pm.restoreTrashBatch', { ...projectRef(projectId), trashIds })
    )
    if (state.selectedProjectId !== projectId) return
    if (response && response.detail) absorbDetail(response.detail)
    state.selectedTrashIds = new Set()
    state.expandedTrashId = null
    const restoredCount =
      response && typeof response.restoredCount === 'number' ? response.restoredCount : trashIds.length
    const failedCount =
      response && typeof response.failedCount === 'number' ? response.failedCount : 0
    let message = t('notice.trashRestoredBatch', { n: restoredCount })
    if (failedCount > 0) message = `${message} · ${t('notice.trashRestoreFailed', { n: failedCount })}`
    showToast(message)
  } catch {
    // req already displayed the error banner; keep the selection so the user can retry.
  } finally {
    state.trashBatchBusy = false
    if (state.selectedProjectId === projectId) renderPreservingFocus()
  }
}

async function purgeTrashBatchAction({ all = false } = {}) {
  const projectId = state.selectedProjectId
  const validIds = trashEntries(currentDetail()).map((entry) => entry.trashId)
  const trashIds = all ? [] : pruneSelectedIds([...state.selectedTrashIds], validIds)
  if (!projectId || state.trashBatchBusy) return
  if (state.restoringTrashId || state.purgingTrashId) return
  if (!all && trashIds.length === 0) return
  clearMessages()
  state.trashBatchBusy = true
  state.trashConfirmAction = null
  renderPreservingFocus()
  try {
    const payload = all
      ? { ...projectRef(projectId), all: true }
      : { ...projectRef(projectId), trashIds }
    const response = await withMutation(() => req('pm.purgeTrashBatch', payload))
    if (state.selectedProjectId !== projectId) return
    if (response && response.detail) absorbDetail(response.detail)
    state.selectedTrashIds = new Set()
    state.expandedTrashId = null
    const removedCount =
      response && typeof response.removedCount === 'number'
        ? response.removedCount
        : all
          ? validIds.length
          : trashIds.length
    showToast(
      all
        ? t('notice.trashCleared', { n: removedCount })
        : t('notice.trashPurgedBatch', { n: removedCount })
    )
  } catch {
    // req already displayed the error banner; keep the selection for retry.
  } finally {
    state.trashBatchBusy = false
    if (state.selectedProjectId === projectId) renderPreservingFocus()
  }
}

function visibleNoteSlugs() {
  const detail = currentDetail()
  const notes = detail && Array.isArray(detail.notes) ? detail.notes : []
  return collectBatchableNoteSlugs({
    notes,
    searchActive: isSearchActive(state.search),
    searchItems:
      state.searchResults && Array.isArray(state.searchResults.items) ? state.searchResults.items : [],
    search: state.search,
    category: state.filter
  })
}

function pruneNoteBatchSelection() {
  const visible = visibleNoteSlugs()
  const next = pruneSelectedIds([...state.selectedNoteSlugs], visible)
  if (next.length !== state.selectedNoteSlugs.size) {
    state.selectedNoteSlugs = new Set(next)
    if (state.noteBatchConfirm) state.noteBatchConfirm = false
  }
  if (state.noteBatchConfirm && state.selectedNoteSlugs.size === 0) state.noteBatchConfirm = false
}

function resetNoteBatchState() {
  state.noteBatchMode = false
  state.selectedNoteSlugs = new Set()
  state.noteBatchConfirm = false
}

function toggleNoteBatchMode() {
  if (state.noteBatchMode) {
    resetNoteBatchState()
  } else {
    state.noteBatchMode = true
    state.selectedNoteSlugs = new Set()
    state.noteBatchConfirm = false
  }
  renderPreservingFocus()
}

function buildNoteBatchBar() {
  const visible = visibleNoteSlugs()
  const selection = getBatchSelectionState([...state.selectedNoteSlugs], visible)
  const busy = Boolean(state.noteBatchBusy)
  const selectAll = el('input', {
    type: 'checkbox',
    id: 'note-select-all',
    checked: selection.allSelected,
    disabled: busy || visible.length === 0,
    'aria-label': t('batch.selectAll'),
    onchange: () => {
      state.selectedNoteSlugs = new Set(
        nextSelectedIds([...state.selectedNoteSlugs], visible, 'toggle-all')
      )
      state.noteBatchConfirm = false
      renderPreservingFocus()
    }
  })
  selectAll.indeterminate = selection.indeterminate
  const nodes = [
    el('label', { class: 'batch-select-all' }, selectAll, el('span', {}, t('batch.selectAll'))),
    el('span', { class: 'batch-count' }, t('batch.selected', { n: selection.selectedCount }))
  ]
  if (state.noteBatchConfirm) {
    nodes.push(
      el(
        'div',
        { class: 'confirm-row batch-confirm', role: 'group' },
        el('span', { class: 'confirm-label' }, t('noteBatch.confirmDelete', { n: selection.selectedCount })),
        el(
          'button',
          {
            type: 'button',
            id: 'note-batch-confirm',
            class: 'btn-text danger-text',
            disabled: busy || selection.selectedCount === 0,
            onclick: () => void deleteNotesBatchAction()
          },
          busy ? spinnerEl() : svgIcon('trash'),
          t('noteBatch.confirmDeleteButton')
        ),
        el(
          'button',
          {
            type: 'button',
            id: 'note-batch-confirm-cancel',
            class: 'btn-text',
            disabled: busy,
            onclick: () => {
              state.noteBatchConfirm = false
              renderNotesContent()
            }
          },
          t('common.cancel')
        )
      )
    )
  } else {
    nodes.push(
      el(
        'div',
        { class: 'batch-actions' },
        el(
          'button',
          {
            type: 'button',
            id: 'note-batch-delete',
            class: 'btn-text danger-text',
            disabled: busy || selection.selectedCount === 0,
            onclick: () => {
              if (state.selectedNoteSlugs.size === 0) return
              state.noteBatchConfirm = true
              renderNotesContent()
            }
          },
          busy ? spinnerEl() : svgIcon('trash'),
          t('noteBatch.delete')
        ),
        el(
          'button',
          {
            type: 'button',
            id: 'note-batch-cancel',
            class: 'btn-text',
            disabled: busy,
            onclick: () => {
              resetNoteBatchState()
              renderPreservingFocus()
            }
          },
          t('noteBatch.cancel')
        )
      )
    )
  }
  return el(
    'div',
    {
      id: 'note-batch-bar',
      class: 'batch-bar note-batch-bar',
      role: 'region',
      'aria-label': t('noteBatch.label')
    },
    ...nodes
  )
}

async function deleteNotesBatchAction() {
  const projectId = state.selectedProjectId
  const visible = visibleNoteSlugs()
  const slugs = pruneSelectedIds([...state.selectedNoteSlugs], visible)
  if (!projectId || slugs.length === 0 || state.noteBatchBusy) return
  clearMessages()
  state.noteBatchBusy = true
  state.noteBatchConfirm = false
  renderNotesContent()
  try {
    const response = await withMutation(() =>
      req('pm.deleteNotesBatch', { ...projectRef(projectId), slugs })
    )
    if (state.selectedProjectId !== projectId) return
    if (response && response.detail) absorbDetail(response.detail)
    if (state.searchResults && Array.isArray(state.searchResults.items)) {
      const slugSet = new Set(slugs)
      state.searchResults = {
        ...state.searchResults,
        items: state.searchResults.items.filter((item) => !item || !slugSet.has(item.slug))
      }
    }
    if (state.expandedNote && slugs.includes(state.expandedNote)) state.expandedNote = null
    if (state.editor && state.editor.slug && slugs.includes(state.editor.slug)) state.editor = null
    state.selectedNoteSlugs = new Set()
    state.noteBatchConfirm = false
    const deletedCount =
      response && typeof response.deletedCount === 'number' ? response.deletedCount : slugs.length
    const missingCount =
      response && Array.isArray(response.missingSlugs) ? response.missingSlugs.length : 0
    let message = t('notice.notesTrashedBatch', { n: deletedCount })
    if (missingCount > 0) message = `${message} · ${t('notice.notesTrashMissing', { n: missingCount })}`
    showToast(message)
  } catch {
    // req already displayed the error banner; keep the selection so the user can retry.
  } finally {
    state.noteBatchBusy = false
    if (state.selectedProjectId === projectId) renderPreservingFocus()
  }
}

function buildNoteExpiry(note, now) {
  const expiresAt = note && typeof note.expiresAt === 'string' ? note.expiresAt : ''
  let text = expiresAt ? formatExpiry(expiresAt, now, state.locale) : ''
  if (!text && note && note.expired) text = t('badge.expired')
  if (!text) return null
  return el('span', { class: cx('note-expiry', note && note.expired && 'is-expired') }, text)
}

function buildSearchFallbackBody(note) {
  const slug = note && typeof note.slug === 'string' ? note.slug : ''
  const errorMessage =
    state.searchDetailErrors && typeof state.searchDetailErrors === 'object'
      ? state.searchDetailErrors[slug]
      : ''
  if (errorMessage) {
    return el(
      'div',
      { class: 'note-body' },
      el(
        'div',
        { class: 'search-detail-error', role: 'alert' },
        el('span', { class: 'banner-text' }, t('search.error', { message: errorMessage })),
        el(
          'button',
          {
            type: 'button',
            class: 'btn-text',
            id: `search-detail-retry-${slug}`,
            onclick: () => void loadSearchNoteDetail(slug)
          },
          svgIcon('refresh'),
          t('common.retry')
        )
      )
    )
  }
  return el(
    'div',
    { class: 'note-body' },
    el(
      'div',
      { class: 'search-detail-loading', role: 'status' },
      spinnerEl(),
      el('span', { class: 'note-section-label' }, t('common.loading'))
    )
  )
}

function buildNoteCard(note, options = {}) {
  if (!note || typeof note !== 'object') return null
  const cardOptions = options && typeof options === 'object' ? options : {}
  const searchMode = cardOptions.searchMode === true
  const snippet = searchMode && typeof cardOptions.snippet === 'string' ? cardOptions.snippet : ''
  const hasSnippet = snippet.trim().length > 0
  const matchedKey = searchMode ? matchedInLabelKey(cardOptions.matchedIn) : null
  const now = Date.now()
  const slug = typeof note.slug === 'string' ? note.slug : ''
  const title =
    typeof note.title === 'string' && note.title.trim()
      ? note.title
      : slug || t('common.untitled')
  const category = isPlainCategory(note.category) ? note.category : ''
  const expanded = Boolean(slug && state.expandedNote === slug)

  const metaChildren = []
  if (category) {
    metaChildren.push(
      el(
        'span',
        { class: `cat-tag cat-${category}` },
        el('span', { class: 'cat-dot', 'aria-hidden': 'true' }),
        categoryLabel(state.locale, category)
      )
    )
  }
  if (category === 'temp' || note.expiresAt) {
    const expiry = buildNoteExpiry(note, now)
    if (expiry) metaChildren.push(expiry)
  }
  if (matchedKey) {
    metaChildren.push(
      el('span', { class: cx('search-match-tag', `is-${cardOptions.matchedIn}`) }, t(matchedKey))
    )
  }

  const summaryText = hasSnippet
    ? snippet
    : typeof note.description === 'string'
      ? note.description
      : ''
  const head = el(
    'button',
    {
      type: 'button',
      class: 'note-card-head',
      'aria-expanded': String(expanded),
      onclick: () => toggleNoteExpanded(slug)
    },
    el(
      'span',
      { class: 'note-head-top' },
      el('span', { class: 'note-title', title }, title),
      el('span', { class: 'note-time' }, formatRelativeTime(note.updated, now, state.locale))
    ),
    metaChildren.length > 0 ? el('span', { class: 'note-meta' }, ...metaChildren) : null,
    summaryText.trim()
      ? el('span', { class: cx('note-summary', hasSnippet && 'search-snippet') }, summaryText)
      : null
  )
  const showBatchCheckbox =
    state.noteBatchMode && cardOptions.readOnly !== true && Boolean(slug)
  const batchCheckbox = showBatchCheckbox
    ? el('input', {
        type: 'checkbox',
        id: `note-batch-select-${slug}`,
        class: 'note-batch-checkbox',
        checked: state.selectedNoteSlugs.has(slug),
        disabled: Boolean(state.noteBatchBusy || state.deletingSlug),
        'data-slug': slug,
        'aria-label': t('batch.selectItem', { title }),
        onclick: (event) => event.stopPropagation(),
        onchange: () => {
          state.selectedNoteSlugs = new Set(
            nextSelectedIds([...state.selectedNoteSlugs], [], 'toggle-one', slug)
          )
          state.noteBatchConfirm = false
          renderPreservingFocus()
        }
      })
    : null
  const headNode = batchCheckbox ? el('div', { class: 'note-head-row' }, batchCheckbox, head) : head

  let body = null
  if (expanded) {
    if (cardOptions.searchFallback === true) {
      body = buildSearchFallbackBody(note)
    } else {
      const why = typeof note.why === 'string' ? note.why : ''
      const how = typeof note.how === 'string' ? note.how : ''
      const sections = [
        el(
          'div',
          { class: 'note-section' },
          el('span', { class: 'note-section-label' }, t('note.why')),
          el('p', { class: 'note-section-text' }, why)
        ),
        el(
          'div',
          { class: 'note-section' },
          el('span', { class: 'note-section-label' }, t('note.how')),
          el('p', { class: 'note-section-text' }, how)
        )
      ]
      if (searchMode && typeof note.content === 'string' && note.content.trim()) {
        sections.push(
          el(
            'div',
            { class: 'note-section' },
            el('span', { class: 'note-section-label' }, t('note.rawMarkdown')),
            el('pre', { class: 'note-section-text note-raw-content' }, note.content)
          )
        )
      }
      body = el(
        'div',
        { class: 'note-body' },
        el('div', { class: 'note-sections' }, ...sections),
        cardOptions.readOnly === true
          ? el('p', { class: 'note-readonly-note' }, t('search.readOnlyNotice'))
          : buildNoteActions(note)
      )
    }
  }

  return el(
    'article',
    {
      class: cx('note-card', expanded && 'is-open'),
      role: 'listitem',
      'data-slug': slug || null
    },
    headNode,
    body
  )
}

function buildNoteActions(note) {
  const slug = typeof note.slug === 'string' ? note.slug : ''
  const deleting = state.deletingSlug === slug

  if (state.confirmDeleteSlug === slug) {
    return el(
      'div',
      { class: 'note-actions' },
      el(
        'div',
        { class: 'confirm-row' },
        el('span', { class: 'confirm-label' }, t('note.confirmDelete')),
        el(
          'button',
          {
            type: 'button',
            id: `note-confirm-delete-${slug}`,
            class: 'btn-text danger-text',
            disabled: deleting,
            onclick: () => void deleteNoteAction(note, false)
          },
          deleting ? spinnerEl() : svgIcon('trash'),
          deleting ? t('note.deleting') : t('note.confirmDeleteButton')
        ),
        el(
          'button',
          {
            type: 'button',
            class: 'btn-text',
            disabled: deleting,
            onclick: () => {
              state.confirmDeleteSlug = null
              renderNotesContent()
            }
          },
          t('common.cancel')
        )
      )
    )
  }

  if (deleting) {
    return el(
      'div',
      { class: 'note-actions' },
      el('span', { class: 'confirm-row' }, spinnerEl(), el('span', { class: 'confirm-label' }, t('note.deleting')))
    )
  }

  return el(
    'div',
    { class: 'note-actions' },
    el(
      'button',
      { type: 'button', class: 'btn-text', onclick: () => startEditNote(note) },
      svgIcon('edit'),
      t('note.edit')
    ),
    el(
      'button',
      {
        type: 'button',
        class: 'btn-text danger-text',
        onclick: () => {
          state.confirmDeleteSlug = slug
          renderNotesContent()
        }
      },
      svgIcon('trash'),
      t('note.delete')
    ),
    el(
      'button',
      {
        type: 'button',
        class: 'btn-text danger-text',
        title: t('note.deleteRejectHelp'),
        'aria-label': t('note.deleteRejectHelp'),
        onclick: () => void deleteNoteAction(note, true)
      },
      svgIcon('ban'),
      t('note.deleteReject')
    )
  )
}

function buildEditorTextareaField(id, label, placeholder, value, rows, fieldName) {
  return el(
    'div',
    { class: 'field' },
    el('label', { class: 'field-label', for: id }, label),
    el(
      'textarea',
      {
        id,
        class: 'textarea',
        rows,
        placeholder,
        spellcheck: 'false',
        oninput: (event) => patchEditorField(fieldName, event.currentTarget.value)
      },
      value
    )
  )
}

function buildNoteEditor() {
  const draft = state.editor
  if (!draft) return null
  const saving = state.savingNote
  const isEdit = Boolean(draft.isEdit)
  const heading = isEdit
    ? draft.slug
      ? t('note.editTitleWithSlug', { slug: draft.slug })
      : t('note.editTitle')
    : t('note.newTitle')

  const head = el(
    'div',
    { class: 'editor-head' },
    el('span', { class: 'editor-title' }, heading),
    el(
      'button',
      {
        type: 'button',
        id: 'btn-editor-close',
        class: 'icon-btn',
        title: t('common.close'),
        'aria-label': t('common.close'),
        disabled: saving,
        onclick: closeEditor
      },
      svgIcon('x')
    )
  )

  const nodes = [head]
  if (isEdit && draft.slug) {
    nodes.push(el('div', { class: 'field-help' }, t('note.slugReadOnly', { slug: draft.slug })))
  }

  nodes.push(
    el(
      'div',
      { class: 'field' },
      el('label', { class: 'field-label', for: 'editor-title' }, t('note.titleLabel')),
      el('input', {
        id: 'editor-title',
        class: 'input',
        type: 'text',
        value: draft.title || '',
        placeholder: t('note.titlePlaceholder'),
        autocomplete: 'off',
        oninput: (event) => patchEditorField('title', event.currentTarget.value)
      })
    )
  )

  const categorySeg = el('div', {
    class: 'segmented',
    role: 'group',
    'aria-label': t('category.label')
  })
  for (const category of CATEGORIES) {
    const active = draft.category === category
    categorySeg.append(
      el(
        'button',
        {
          type: 'button',
          id: `editor-cat-${category}`,
          class: cx('seg-btn', active && 'is-active'),
          'aria-pressed': String(active),
          'data-editor-cat': category,
          disabled: saving,
          onclick: () => setEditorCategory(category)
        },
        categoryLabel(state.locale, category)
      )
    )
  }
  nodes.push(
    el(
      'div',
      { class: 'field' },
      el('span', { class: 'field-label' }, t('category.label')),
      categorySeg
    )
  )

  const temp = draft.category === 'temp'
  nodes.push(
    el(
      'div',
      { class: 'field' },
      el(
        'label',
        { class: 'field-label', for: 'editor-expires' },
        temp ? `${t('note.expiresLabel')} *` : t('note.expiresLabel')
      ),
      el('input', {
        id: 'editor-expires',
        class: 'input',
        type: 'text',
        value: draft.expiresAt || '',
        placeholder: t('note.expiresPlaceholder'),
        autocomplete: 'off',
        'aria-required': String(temp),
        oninput: (event) => patchEditorField('expiresAt', event.currentTarget.value)
      }),
      el('span', { class: 'field-help' }, t('note.expiresHelp'))
    )
  )

  nodes.push(
    buildEditorTextareaField(
      'editor-description',
      t('note.descriptionLabel'),
      t('note.descriptionPlaceholder'),
      draft.description || '',
      2,
      'description'
    ),
    buildEditorTextareaField(
      'editor-why',
      t('note.whyLabel'),
      t('note.whyPlaceholder'),
      draft.why || '',
      3,
      'why'
    ),
    buildEditorTextareaField(
      'editor-how',
      t('note.howLabel'),
      t('note.howPlaceholder'),
      draft.how || '',
      3,
      'how'
    )
  )

  if (state.editorError) {
    nodes.push(el('p', { class: 'editor-error', role: 'alert' }, state.editorError))
  }

  nodes.push(
    el(
      'div',
      { class: 'editor-actions' },
      el(
        'button',
        {
          type: 'button',
          id: 'btn-editor-save',
          class: 'btn primary',
          disabled: saving,
          onclick: () => void saveNoteDraft()
        },
        saving ? spinnerEl() : null,
        saving ? t('note.saving') : t('note.save')
      ),
      el(
        'button',
        {
          type: 'button',
          id: 'btn-editor-cancel',
          class: 'btn ghost',
          disabled: saving,
          onclick: closeEditor
        },
        t('note.cancel')
      )
    )
  )

  return el('section', { class: 'card note-editor', 'aria-label': heading }, ...nodes)
}

function toggleNoteExpanded(slug) {
  if (!slug) return
  state.expandedNote = state.expandedNote === slug ? null : slug
  state.confirmDeleteSlug = null
  renderNotesContent()
}

function openNewMemoryFromHeader() {
  if (!state.selectedProjectId) return
  setView('project')
  state.tab = 'memories'
  openNewEditor()
}

function openNewEditor() {
  if (!state.selectedProjectId) return
  clearMessages()
  setView('project')
  state.tab = 'memories'
  state.editor = emptyNoteDraft()
  state.editorError = ''
  state.confirmDeleteSlug = null
  state.expandedNote = null
  render()
  scrollToEditorAndFocus()
}

function startEditNote(note) {
  if (!note || typeof note !== 'object') return
  clearMessages()
  state.confirmDeleteSlug = null
  state.editorError = ''
  state.editor = draftFromNote(note)
  render()
  scrollToEditorAndFocus()
}

function scrollToEditorAndFocus() {
  if (typeof requestAnimationFrame !== 'function') return
  requestAnimationFrame(() => {
    const editor = document.querySelector('#tab-memories .note-editor')
    if (!editor) return
    try {
      editor.scrollIntoView({ block: 'nearest' })
    } catch {
      // Scrolling is best-effort.
    }
    const input = editor.querySelector('#editor-title')
    if (input && typeof input.focus === 'function') {
      try {
        input.focus({ preventScroll: true })
      } catch {
        // Ignore focus failures.
      }
    }
  })
}

function patchEditorField(field, value) {
  if (!state.editor) return
  state.editor[field] = value
  if (state.editorError) {
    state.editorError = ''
    const errorNode = document.querySelector('#tab-memories .editor-error')
    if (errorNode) errorNode.remove()
  }
}

function setEditorCategory(category) {
  if (!state.editor || !isPlainCategory(category)) return
  if (state.editor.category === category) return
  state.editor.category = category
  state.editorError = ''
  render()
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => {
      const button = document.querySelector(`#tab-memories .note-editor [data-editor-cat="${category}"]`)
      if (button && typeof button.focus === 'function') {
        try {
          button.focus({ preventScroll: true })
        } catch {
          // Ignore focus failures.
        }
      }
    })
  }
}

function closeEditor() {
  if (state.savingNote) return
  state.editor = null
  state.editorError = ''
  render()
}

async function saveNoteDraft() {
  if (state.savingNote) return
  const projectId = state.selectedProjectId
  const draft = state.editor
  if (!projectId || !draft) return
  const validation = validateNoteDraft(state.locale, draft)
  if (validation) {
    state.editorError = validation
    render()
    return
  }
  clearMessages()
  state.editorError = ''
  state.savingNote = true
  renderPreservingFocus()

  const note = {
    title: String(draft.title || '').trim(),
    category: draft.category,
    description: String(draft.description || '').trim(),
    why: String(draft.why || '').trim(),
    how: String(draft.how || '').trim(),
    expiresAt: String(draft.expiresAt || '').trim() || null,
    source: 'manual'
  }
  if (draft.isEdit) {
    if (draft.id) note.id = draft.id
    if (draft.slug) note.slug = draft.slug
  }

  try {
    const response = await withMutation(() =>
      req('pm.saveNote', { ...projectRef(projectId), note })
    )
    if (state.selectedProjectId !== projectId) return
    if (response && response.detail) absorbDetail(response.detail)
    state.editor = null
    state.editorError = ''
    state.expandedNote = (response && response.note && response.note.slug) || draft.slug || state.expandedNote
    state.search = ''
    state.filter = 'all'
    resetSearchState({ resetIncludeExpired: true })
    state.confirmDeleteSlug = null
    const title =
      (response && response.note && response.note.title) || note.title || t('common.untitled')
    showToast(t(response && response.created ? 'notice.memoryCreated' : 'notice.memoryUpdated', { title }))
    await refreshOverviewSnapshot()
  } catch {
    // req already displayed the error banner; keep the editor + draft open.
  } finally {
    state.savingNote = false
    renderPreservingFocus()
  }
}

async function deleteNoteAction(note, reject) {
  const projectId = state.selectedProjectId
  const slug = note && typeof note.slug === 'string' ? note.slug : ''
  if (!projectId || !slug || state.deletingSlug) return
  clearMessages()
  state.confirmDeleteSlug = null
  state.deletingSlug = slug
  renderNotesContent()
  try {
    const response = await withMutation(() =>
      req('pm.deleteNote', { ...projectRef(projectId), slug, reject: Boolean(reject) })
    )
    if (state.selectedProjectId !== projectId) return
    if (response && response.detail) absorbDetail(response.detail)
    if (state.searchResults && Array.isArray(state.searchResults.items)) {
      state.searchResults = {
        ...state.searchResults,
        items: state.searchResults.items.filter((item) => !item || item.slug !== slug)
      }
    }
    if (state.expandedNote === slug) state.expandedNote = null
    if (state.confirmDeleteSlug === slug) state.confirmDeleteSlug = null
    if (state.editor && state.editor.slug === slug) state.editor = null
    state.diff = null
    const title = (typeof note.title === 'string' && note.title) || slug || t('common.untitled')
    showToast(t(reject ? 'notice.memoryDeletedRejected' : 'notice.memoryDeleted', { title }))
    await refreshOverviewSnapshot()
  } catch {
    // req already displayed the error banner.
  } finally {
    state.deletingSlug = null
    renderPreservingFocus()
  }
}

async function copyPrompt() {
  const projectId = state.selectedProjectId
  if (!projectId || state.promptBusy) return
  clearMessages()
  state.promptBusy = true
  renderPreservingFocus()
  try {
    const response = await req('pm.getPromptBlock', {
      ...projectRef(projectId),
      language: state.locale
    })
    if (state.selectedProjectId !== projectId) return
    const block = response && typeof response.block === 'string' ? response.block : ''
    if (!block) {
      showNotice(t('notice.promptEmpty'))
      return
    }
    const copied = await copyTextToClipboard(block)
    if (copied) showToast(t('common.copied'))
    else showError(t('notice.copyFailed'))
  } catch {
    // req already displayed the error banner.
  } finally {
    state.promptBusy = false
    renderPreservingFocus()
  }
}

async function copyTextToClipboard(text) {
  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === 'function'
    ) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Fall through to the textarea fallback.
  }
  try {
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.left = '-9999px'
    area.style.top = '0'
    document.body.append(area)
    area.select()
    if (typeof area.setSelectionRange === 'function') area.setSelectionRange(0, area.value.length)
    const ok = typeof document.execCommand === 'function' ? document.execCommand('copy') : false
    area.remove()
    return Boolean(ok)
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------------------------
// Consolidate tab
// ---------------------------------------------------------------------------------------------

function renderConsolidateTab() {
  const host = $id('tab-consolidate')
  if (!host) return
  if (state.loading && !state.overview) {
    host.replaceChildren(buildEmpty({ title: t('common.loadingOverview'), loading: true }))
    return
  }
  if (!state.overview) {
    host.replaceChildren(
      buildEmpty({
        iconName: 'alert',
        title: t('common.overviewUnavailableTitle'),
        desc: t('common.overviewUnavailableDesc'),
        actions: [refreshActionButton()]
      })
    )
    return
  }
  if (!state.selectedProjectId) {
    host.replaceChildren(
      buildEmpty({
        iconName: 'folder',
        title: t('common.noProjectSelectedTitle'),
        desc: t('common.noProjectSelectedDesc'),
        actions: [
          el(
            'button',
            {
              type: 'button',
              class: 'btn outline',
              onclick: () => {
                state.tab = 'memories'
                render()
              }
            },
            svgIcon('book'),
            t('tab.memories')
          )
        ]
      })
    )
    return
  }

  const detail = currentDetail()
  const result = state.consolidateResult
  const isPreview = Boolean(result && result.status === 'preview')
  const actions = result && Array.isArray(result.actions) ? result.actions : []
  const stats = computePlanStats(result, state.planSelected, state.planIgnored)
  const hasResultError = Boolean(
    result && typeof result.error === 'string' && result.error.trim().length > 0
  )
  const showPreviewResult = Boolean(
    result && isPreview && (actions.length === 0 || stats.selectable === 0)
  )

  const nodes = [buildConsolidateActionCard(detail)]
  if (state.detailLoading && !detail) {
    nodes.push(el('div', { class: 'empty-inline' }, t('common.loadingProjectDetails')))
  }
  if (result && isPreview && actions.length > 0) {
    nodes.push(buildReviewCard(result, actions, stats))
  }
  if (showPreviewResult || hasResultError) {
    nodes.push(buildResultCard(result, actions))
  }
  if (state.consolidateError) {
    nodes.push(buildConsolidateErrorCard(state.consolidateError))
  }
  nodes.push(buildGitCard(detail))
  nodes.push(
    el(
      'button',
      { type: 'button', class: 'runs-shortcut', onclick: () => openRunsView() },
      el('span', {}, t('consolidate.viewAllRuns'))
    )
  )
  host.replaceChildren(...nodes)
}

function buildConsolidateActionCard(detail) {
  const result = state.consolidateResult
  const runs = detail && detail.watermark && Array.isArray(detail.watermark.runs) ? detail.watermark.runs : []
  let desc = ''
  if (result) {
    if (result.status === 'preview') {
      const statusText = resultStatusLabel(state.locale, result.status)
      const summaryRaw = localizeRunSummary(state.locale, result.summary)
      const summary =
        summaryRaw || (result.error ? localizeErrorMessage(state.locale, result.error) : '') || t('consolidate.noSummary')
      desc = `${statusText} · ${summary}`
    } else {
      desc = consolidateStatusLine(state.locale, result) || t('consolidate.noSummary')
    }
  } else if (runs.length > 0) {
    const latest = runs[0] && typeof runs[0] === 'object' ? runs[0] : {}
    desc = consolidateStatusLine(state.locale, latest) || t('consolidate.desc')
  } else {
    desc = t('consolidate.desc')
  }

  const actions = result && Array.isArray(result.actions) ? result.actions : []
  const needsReview = Boolean(result && result.status === 'preview' && actions.length > 0)
  const stats = computePlanStats(result, state.planSelected, state.planIgnored)
  const inReview = needsReview && stats.selectable > 0
  const busy = state.consolidating
  const dryBusy = busy === 'dry'
  const auditBusy = busy === 'audit'
  const runBusy = busy === 'run'

  const dryButton = el(
    'button',
    {
      type: 'button',
      id: 'btn-consolidate-dry',
      class: cx('btn', inReview ? 'outline' : 'primary'),
      style: { minWidth: '152px' },
      disabled: Boolean(busy) || state.applyingPlan || !state.selectedProjectId,
      onclick: () => void runConsolidate(true)
    },
    dryBusy ? spinnerEl() : svgIcon('sparkles'),
    dryBusy ? t('consolidate.previewing') : t('consolidate.dryRun')
  )

  const runButton = el(
    'button',
    {
      type: 'button',
      id: 'btn-consolidate-run',
      class: 'btn ghost',
      style: { minWidth: '152px' },
      disabled: Boolean(busy) || state.applyingPlan || !state.selectedProjectId,
      onclick: () => void runConsolidate(false)
    },
    runBusy ? spinnerEl() : svgIcon('zap'),
    runBusy ? t('consolidate.consolidating') : t('consolidate.runNow')
  )

  const auditButton = el(
    'button',
    {
      type: 'button',
      id: 'btn-consolidate-audit',
      class: 'btn outline sm audit-btn',
      disabled: Boolean(busy) || state.applyingPlan || !state.selectedProjectId,
      onclick: () => void runConsolidate(true, true)
    },
    auditBusy ? spinnerEl() : svgIcon('shield'),
    auditBusy ? t('consolidate.auditing') : t('consolidate.auditExisting')
  )

  return el(
    'section',
    { class: 'card action-card', 'aria-label': t('consolidate.heading') },
    el('div', { class: 'action-head' }, el('h2', { class: 'card-title' }, t('consolidate.heading'))),
    el('p', { class: 'action-desc' }, desc),
    el('div', { class: 'action-buttons' }, dryButton, runButton, auditButton)
  )
}

function buildReviewCard(result, actions, stats) {
  const applying = state.applyingPlan
  const headChildren = [el('h2', { class: 'card-title' }, t('consolidate.reviewTitle'))]
  if (result && result.auditExisting === true) {
    headChildren.push(el('span', { class: 'badge' }, t('consolidate.auditBadge')))
  }
  if (stats.selectable > 0) {
    headChildren.push(
      el(
        'span',
        { class: 'card-desc tabular' },
        t('plan.selectedSummary', { selected: stats.selected, total: stats.selectable })
      )
    )
  }
  const card = el(
    'section',
    { class: 'card review-card', 'aria-label': t('consolidate.reviewTitle') },
    el('div', { class: 'card-head' }, ...headChildren)
  )

  const list = el('div', { class: 'plan-list', role: 'list' })
  actions.forEach((action, index) => {
    list.append(buildPlanCard(action, index, applying))
  })
  card.append(list)

  if (stats.selectable === 0) {
    card.append(el('div', { class: 'empty-inline' }, t('plan.noActions')))
    return card
  }

  const tokens = normalizeTokens(result.tokens)
  const selectedText =
    tokens.total > 0
      ? t('plan.selectedWithTokens', {
          selected: stats.selected,
          total: stats.selectable,
          tokens: formatNumber(tokens.total)
        })
      : t('plan.selectedNoTokens', { selected: stats.selected, total: stats.selectable })

  const applyButton = el(
    'button',
    {
      type: 'button',
      id: 'btn-apply-plan',
      class: 'btn primary',
      disabled: stats.selected === 0 || applying || Boolean(state.consolidating),
      onclick: () => void applySelectedPlan()
    },
    applying ? spinnerEl() : svgIcon('check'),
    applying ? t('plan.applying') : t('plan.applySelected')
  )
  card.append(
    el(
      'div',
      { class: 'plan-sticky' },
      el('span', { class: 'plan-selected' }, selectedText),
      applyButton
    )
  )
  return card
}

function buildPlanCard(action, index, applying) {
  const safeAction = action && typeof action === 'object' ? action : {}
  const key = String(index)
  const ignored = Boolean(state.planIgnored[key])
  const selectable = isSelectablePlanAction(safeAction)
  const selected = selectable && !ignored && state.planSelected[key] !== false
  const expanded = state.expandedPlans.has(key)
  const title = planActionTitle(safeAction)
  const description =
    typeof safeAction.description === 'string' ? safeAction.description.trim() : ''
  const rejectTitle = planRejectTitle(safeAction)
  const rejecting = state.rejectingPlanKey === key
  const kind = planActionKind(safeAction)

  const card = el('article', {
    class: cx(
      'plan-card',
      selected && 'is-selected',
      ignored && 'is-ignored',
      expanded && 'is-open'
    ),
    role: 'listitem',
    'data-plan-index': key,
    onclick: (event) => {
      const target = event.target
      if (target && typeof target.closest === 'function' && target.closest('button, a, input, select, textarea')) {
        return
      }
      togglePlanExpanded(index)
    }
  })

  const checkDisabled = !selectable || ignored || applying
  const check = el(
    'button',
    {
      type: 'button',
      id: `plan-check-${key}`,
      class: cx('plan-check', selected && 'is-checked', checkDisabled && 'is-disabled'),
      role: 'checkbox',
      'aria-checked': String(selected),
      'aria-label': title,
      disabled: checkDisabled,
      onclick: (event) => {
        event.stopPropagation()
        if (checkDisabled) return
        togglePlanChecked(index, !selected)
      }
    },
    selected ? svgIcon('check', 14) : null
  )

  const headChildren = [
    el(
      'span',
      { class: `plan-action plan-action-${kind}` },
      el('span', { class: 'action-dot', 'aria-hidden': 'true' }),
      actionLabel(state.locale, safeAction.action)
    )
  ]
  if (isPlainCategory(safeAction.category)) {
    headChildren.push(
      el(
        'span',
        { class: `cat-tag cat-${safeAction.category}` },
        el('span', { class: 'cat-dot', 'aria-hidden': 'true' }),
        categoryLabel(state.locale, safeAction.category)
      )
    )
  }
  if (!selectable || ignored) {
    headChildren.push(
      el(
        'span',
        {
          class: cx(
            'plan-status-badge',
            safeAction.status === 'skip' && 'skip',
            ignored && 'is-ignored'
          )
        },
        ignored ? t('plan.statusIgnored') : planStatusLabel(state.locale, safeAction.status)
      )
    )
  }
  headChildren.push(el('span', { class: 'plan-title' }, title))
  headChildren.push(
    el(
      'button',
      {
        type: 'button',
        id: `plan-reject-${key}`,
        class: 'plan-reject-btn icon-btn',
        title: t('plan.ignoreRejectHelp'),
        'aria-label': t('plan.ignoreReject'),
        disabled: rejecting || applying || ignored || !rejectTitle || Boolean(state.rejectingPlanKey),
        onclick: (event) => {
          event.stopPropagation()
          void ignorePlanSuggestion(safeAction, index)
        }
      },
      rejecting ? spinnerEl() : svgIcon('ban')
    )
  )

  const bodyChildren = [el('div', { class: 'plan-head' }, ...headChildren)]
  if (description) bodyChildren.push(el('p', { class: 'plan-summary' }, description))

  const chevron = svgIcon('chevron-right', 14)
  if (expanded) chevron.style.transform = 'rotate(90deg)'
  bodyChildren.push(
    el(
      'button',
      {
        type: 'button',
        id: `plan-expand-${key}`,
        class: 'btn-text plan-expand',
        'aria-expanded': String(expanded),
        onclick: (event) => {
          event.stopPropagation()
          togglePlanExpanded(index)
        }
      },
      chevron,
      expanded ? t('plan.collapse') : t('plan.expand')
    )
  )

  if (expanded) {
    const details = el('div', { class: 'plan-details' })
    if (typeof safeAction.why === 'string' && safeAction.why.trim()) {
      details.append(
        el(
          'div',
          { class: 'plan-detail-row' },
          el('span', { class: 'plan-detail-label' }, t('note.why')),
          el('p', { class: 'plan-detail-text' }, safeAction.why)
        )
      )
    }
    if (typeof safeAction.how === 'string' && safeAction.how.trim()) {
      details.append(
        el(
          'div',
          { class: 'plan-detail-row' },
          el('span', { class: 'plan-detail-label' }, t('note.how')),
          el('p', { class: 'plan-detail-text' }, safeAction.how)
        )
      )
    }
    if (safeAction.expiresAt) {
      details.append(
        el(
          'span',
          { class: cx('plan-expiry', isExpiredIso(safeAction.expiresAt) && 'is-expired') },
          t('plan.expiresLine', {
            date: formatDateTime(safeAction.expiresAt) || String(safeAction.expiresAt)
          })
        )
      )
    }
    if (typeof safeAction.reason === 'string' && safeAction.reason.trim()) {
      details.append(
        el(
          'div',
          { class: 'plan-status-row' },
          el(
            'span',
            { class: 'plan-reason' },
            t('plan.reasonLine', { reason: localizePlanReason(state.locale, safeAction.reason) })
          )
        )
      )
    }
    if (ignored) {
      details.append(el('div', { class: 'plan-reason' }, t('plan.ignoredHelp')))
    }
    bodyChildren.push(details)
  }

  card.append(check, el('div', { class: 'plan-body' }, ...bodyChildren))
  return card
}

function buildResultCard(result, actions) {
  const counts = normalizeCounts(result && result.counts)
  const tokens = normalizeTokens(result && result.tokens)
  const headChildren = [
    el('span', { class: 'badge' }, resultStatusLabel(state.locale, result && result.status))
  ]
  if (result && result.auditExisting === true) {
    headChildren.push(el('span', { class: 'badge' }, t('consolidate.auditBadge')))
  }
  if (result && result.dryRun) {
    headChildren.push(el('span', { class: 'badge' }, t('consolidate.badgeDryRun')))
  }
  if (result && result.error) {
    headChildren.push(el('span', { class: 'badge' }, t('consolidate.badgeError')))
  }

  const summary = result ? localizeRunSummary(state.locale, result.summary) : ''
  const errorText =
    result && result.error ? localizeErrorMessage(state.locale, result.error) : ''

  const metaChildren = [
    el(
      'span',
      {},
      t('consolidate.modelLine', {
        model: (result && result.model) || t('consolidate.unknownModel'),
        mode: modeLabel(state.locale, result && result.mode),
        count: result ? numberOr0(result.collected) : 0
      })
    ),
    el(
      'span',
      {},
      t('consolidate.tokensLine', {
        prompt: tokens.prompt,
        completion: tokens.completion,
        total: tokens.total
      })
    )
  ]
  if (result && result.commit) {
    metaChildren.push(
      el('span', {}, t('consolidate.commitLine', { sha: shortSha(result.commit) || result.commit }))
    )
  }

  const children = [
    el('div', { class: 'result-head' }, ...headChildren),
    summary
      ? el('p', { class: 'result-summary' }, summary)
      : !errorText
        ? el('p', { class: 'result-summary' }, t('consolidate.noSummary'))
        : null,
    el('div', { class: 'meta-line' }, ...metaChildren),
    el(
      'div',
      { class: 'counts-line' },
      t('consolidate.countsLine', {
        added: counts.added,
        updated: counts.updated,
        deleted: counts.deleted,
        expired: counts.expired,
        skipped: counts.skipped
      })
    )
  ]
  if (errorText) children.push(el('p', { class: 'result-error' }, errorText))

  if (result && result.status === 'preview' && actions.length > 0) {
    // Preview with only non-selectable actions still shows the summary/action lines here.
    const planned = el('div', { class: 'counts-line' })
    actions.forEach((action, index) => {
      const safeAction = action && typeof action === 'object' ? action : {}
      const title = planActionTitle(safeAction)
      const line = t('consolidate.actionLine', {
        action: actionLabel(state.locale, safeAction.action),
        status: planStatusLabel(state.locale, safeAction.status),
        title
      })
      const bits = [line]
      if (safeAction.slug) bits.push(t('consolidate.slugBit', { slug: safeAction.slug }))
      if (safeAction.reason) {
        bits.push(t('consolidate.reasonBit', { reason: localizePlanReason(state.locale, safeAction.reason) }))
      }
      planned.append(el('span', { 'data-index': String(index) }, bits.join(' · ')))
    })
    children.push(el('div', { class: 'stack' }, el('div', { class: 'section-label' }, t('consolidate.plannedTitle')), planned))
  }

  return el(
    'section',
    { class: 'card result-card', 'aria-label': t('consolidate.resultTitle') },
    ...children
  )
}

function buildConsolidateErrorCard(message) {
  const text = localizeErrorMessage(state.locale, message) || t('common.error')
  return el(
    'section',
    { class: 'card result-card is-error', 'aria-label': t('consolidate.errorTitle') },
    el('div', { class: 'result-head' }, el('span', { class: 'badge' }, t('consolidate.badgeError'))),
    el('p', { class: 'result-error' }, text)
  )
}

function buildRunsCard(detail) {
  const card = el(
    'section',
    { class: 'card runs-card', 'aria-label': t('consolidate.recentRunsHeading') },
    el('div', { class: 'card-head' }, el('h2', { class: 'card-title' }, t('consolidate.recentRunsHeading')))
  )
  const rawRuns =
    detail && detail.watermark && Array.isArray(detail.watermark.runs) ? detail.watermark.runs : []
  const runs = rawRuns
    .map((run, index) => ({ run, index }))
    .filter((entry) => entry.run && typeof entry.run === 'object')
    .sort((a, b) => {
      const ta = Date.parse(a.run.at)
      const tb = Date.parse(b.run.at)
      const va = Number.isNaN(ta) ? 0 : ta
      const vb = Number.isNaN(tb) ? 0 : tb
      return vb - va || a.index - b.index
    })
    .map((entry) => entry.run)

  if (runs.length === 0) {
    card.append(el('div', { class: 'empty-inline' }, t('consolidate.noRuns')))
    return card
  }
  const list = el(
    'ul',
    { class: 'run-list', 'aria-label': t('consolidate.recentRunsList') },
    ...runs.map((run) => buildRunItem(run))
  )
  card.append(list)
  return card
}

function buildRunItem(run) {
  const tokens = normalizeTokens(run && run.tokens)
  const model =
    run && typeof run.model === 'string' && run.model.trim()
      ? run.model
      : t('consolidate.unknownModel')
  const when = formatDateTime(run && run.at) || '—'
  const head = el(
    'div',
    { class: 'run-head' },
    el('span', { class: 'run-time' }, when),
    el(
      'span',
      { class: 'run-model' },
      model,
      run && (run.dryRun || run.auditExisting) ? ' ' : null,
      run && run.auditExisting ? el('span', { class: 'badge' }, t('consolidate.auditBadge')) : null,
      run && run.dryRun ? ' ' : null,
      run && run.dryRun ? el('span', { class: 'badge' }, t('consolidate.badgeDryRun')) : null
    )
  )
  const metaParts = [
    `+${numberOr0(run && run.added)}`,
    `~${numberOr0(run && run.updated)}`,
    `-${numberOr0(run && run.deleted)}`,
    t('run.expiredPart', { n: numberOr0(run && run.expired) }),
    t('run.skippedPart', { n: numberOr0(run && run.skipped) }),
    t('run.tokensPart', { n: tokens.total })
  ]
  if (run && run.commit) {
    metaParts.push(t('run.commitPart', { sha: shortSha(run.commit) || run.commit }))
  }
  const meta = el(
    'div',
    { class: 'run-meta' },
    ...metaParts.map((part) => el('span', {}, part))
  )
  const summary =
    run && typeof run.summary === 'string' ? localizeRunSummary(state.locale, run.summary) : ''
  const error =
    run && typeof run.error === 'string' && run.error
      ? localizeErrorMessage(state.locale, run.error)
      : ''
  const children = [head, meta]
  if (summary) children.push(el('p', { class: 'run-summary' }, summary))
  if (error) children.push(el('p', { class: 'run-error' }, error))
  return el('li', { class: 'run-item' }, ...children)
}

function buildGitCard(detail) {
  const card = el(
    'section',
    { class: 'card git-card', 'aria-label': t('git.historyHeading') },
    el('div', { class: 'card-head' }, el('h2', { class: 'card-title' }, t('git.historyHeading')))
  )
  const history = detail && Array.isArray(detail.history) ? detail.history : []
  const commits = history.filter((commit) => commit && typeof commit.sha === 'string' && commit.sha)
  if (commits.length === 0) {
    card.append(el('div', { class: 'empty-inline' }, t('git.noCommits')))
    return card
  }
  const list = el(
    'ul',
    { class: 'commit-list', 'aria-label': t('git.historyListLabel') },
    ...commits.map((commit) => buildCommitItem(commit))
  )
  card.append(list)
  return card
}

function buildCommitItem(commit) {
  const sha = commit.sha
  const short = commit.shortSha || shortSha(sha) || sha
  const subject = localizeCommitSubject(state.locale, commit.subject) || short
  const metaParts = [short, formatDateTime(commit.date), typeof commit.author === 'string' ? commit.author : '']
    .filter(Boolean)
  const head = el(
    'div',
    { class: 'commit-head' },
    el('span', { class: 'commit-subject' }, subject),
    el('span', { class: 'commit-meta' }, metaParts.join(' · '))
  )

  const actions = el('div', { class: 'commit-actions' })
  const confirming = state.rollbackConfirmSha === sha
  const rollbackBusy = state.rollbackBusy

  if (confirming) {
    actions.append(
      el(
        'div',
        { class: 'confirm-row' },
        el('span', { class: 'confirm-label' }, t('git.confirmRollback')),
        el(
          'button',
          {
            type: 'button',
            id: `rollback-confirm-${sha}`,
            class: 'btn-text danger-text',
            disabled: rollbackBusy,
            onclick: () => void confirmRollback(sha)
          },
          rollbackBusy ? spinnerEl() : svgIcon('undo'),
          rollbackBusy ? t('git.rollingBack') : t('git.rollback')
        ),
        el(
          'button',
          {
            type: 'button',
            class: 'btn-text',
            disabled: rollbackBusy,
            onclick: () => {
              state.rollbackConfirmSha = null
              renderPreservingFocus()
            }
          },
          t('git.cancel')
        )
      )
    )
  } else {
    const loading = state.diffLoadingSha === sha
    const open = isDiffOpenFor(commit)
    const chevron = svgIcon('chevron-right', 14)
    if (open) chevron.style.transform = 'rotate(90deg)'
    actions.append(
      el(
        'button',
        {
          type: 'button',
          id: `diff-toggle-${sha}`,
          class: 'btn-text',
          'aria-expanded': String(open),
          disabled: loading || Boolean(state.diffLoadingSha) || rollbackBusy,
          onclick: () => void toggleDiff(sha)
        },
        loading ? spinnerEl() : chevron,
        loading ? t('diff.spinner') : open ? t('git.hideDiff') : t('git.viewDiff')
      ),
      el(
        'button',
        {
          type: 'button',
          id: `rollback-btn-${sha}`,
          class: 'btn-text danger-text',
          disabled: rollbackBusy || Boolean(state.diffLoadingSha),
          title: t('diff.rollbackHelp'),
          onclick: () => {
            state.rollbackConfirmSha = sha
            renderPreservingFocus()
          }
        },
        svgIcon('undo'),
        t('git.rollback')
      )
    )
  }

  const children = [head, actions]
  if (state.diff && isDiffOpenFor(commit)) children.push(buildCommitDiff(state.diff))
  return el('li', { class: 'commit-item' }, ...children)
}

function isDiffOpenFor(commit) {
  if (!state.diff || !commit) return false
  return state.diff.sha === commit.sha
}

function buildCommitDiff(diff) {
  const subject = localizeCommitSubject(state.locale, diff.subject) || t('diff.fallbackSubject')
  const short = diff.shortSha || shortSha(diff.sha) || ''
  const head = el(
    'div',
    { class: 'diff-head' },
    el('span', { class: 'ellipsis' }, short ? `${subject} · ${short}` : subject),
    el(
      'button',
      {
        type: 'button',
        class: 'icon-btn',
        title: t('diff.close'),
        'aria-label': t('diff.close'),
        onclick: closeDiff
      },
      svgIcon('x')
    )
  )
  const metaBits = [localizeGitStat(state.locale, diff.stat || ''), formatDateTime(diff.date)].filter(Boolean)
  const meta = el('div', { class: 'diff-meta' }, metaBits.join(' · '))
  const wrap = el('div', { class: 'commit-diff' }, head, meta)

  const lines = parseDiffLines(typeof diff.diff === 'string' ? diff.diff : '')
  if (lines.length === 0) {
    wrap.append(el('div', { class: 'empty-inline' }, t('diff.empty')))
  } else {
    const block = el('div', {
      class: 'diff-block',
      role: 'region',
      'aria-label': t('diff.codeLabel')
    })
    for (const line of lines) {
      const type = line && typeof line.type === 'string' ? line.type : 'meta'
      const prefix =
        line && typeof line.prefix === 'string' && line.prefix.length > 0 ? line.prefix : ' '
      const text = line && typeof line.text === 'string' && line.text.length > 0 ? line.text : ' '
      block.append(
        el(
          'div',
          { class: `diff-line is-${type}` },
          el('span', { class: 'diff-prefix' }, prefix),
          el('span', { class: 'diff-text' }, text)
        )
      )
    }
    wrap.append(block)
  }
  wrap.append(el('p', { class: 'field-help diff-note' }, t('diff.rollbackHelp')))
  return wrap
}

// ---------------------------------------------------------------------------------------------
// Consolidate handlers
// ---------------------------------------------------------------------------------------------

function clearPlanState() {
  state.planSelected = {}
  state.planIgnored = {}
  state.expandedPlans = new Set()
  state.rejectingPlanKey = null
}

async function finishConsolidationJob(projectId, job) {
  if (state.selectedProjectId !== projectId) {
    if (state.consolidationJobId === job.jobId) stopConsolidationPolling()
    return
  }
  if (state.consolidationPollTimer) {
    clearTimeout(state.consolidationPollTimer)
    state.consolidationPollTimer = null
  }
  state.consolidationJobId = null
  state.consolidationPollAttempt = 0
  const result = consolidationJobResult(job)
  if (job.status === 'failed' || !result) {
    state.consolidating = null
    const message = consolidationJobError(job)
    state.consolidateResult = null
    state.consolidateError = message || t('common.error')
    if (message) showError(localizeErrorMessage(state.locale, message))
    renderPreservingFocus()
    return
  }
  state.consolidateError = ''
  const dryRun = Boolean(result.dryRun) || job.request?.dryRun === true
  const auditExisting = Boolean(result.auditExisting) || job.request?.auditExisting === true
  try {
    state.consolidateResult = result
    if (result.status === 'preview') {
      state.planSelected = initialPlanSelection(result)
      state.planIgnored = {}
      state.expandedPlans = new Set()
      state.rejectingPlanKey = null
    } else {
      clearPlanState()
    }
    const counts = normalizeCounts(result.counts)
    if (dryRun) {
      if (result.status === 'skipped') showToast(t('notice.consolidateSkipped'))
      else {
        showToast(
          t(auditExisting ? 'notice.auditDryRunComplete' : 'notice.dryRunComplete', {
            added: counts.added,
            updated: counts.updated,
            deleted: counts.deleted
          })
        )
      }
    } else if (result.status === 'completed') {
      showToast(
        t('notice.consolidateComplete', {
          added: counts.added,
          updated: counts.updated,
          deleted: counts.deleted,
          expired: counts.expired
        })
      )
      await refreshOverviewForProject(projectId, { silent: false })
    } else if (result.status === 'skipped') {
      showToast(t('notice.consolidateSkipped'))
      await refreshOverviewForProject(projectId, { silent: true })
    } else {
      const errorText = result.error ? `: ${localizeErrorMessage(state.locale, result.error)}` : ''
      showToast(
        t('notice.consolidateStatus', {
          status: resultStatusLabel(state.locale, result.status),
          error: errorText
        })
      )
      await refreshOverviewForProject(projectId, { silent: true })
    }
  } finally {
    state.consolidating = null
    renderPreservingFocus()
  }
}

function scheduleConsolidationPoll(projectId, jobId, attempt) {
  if (state.consolidationPollTimer) clearTimeout(state.consolidationPollTimer)
  // Delays are capped, but polling continues until the worker reports a terminal job state, so a
  // 2-hour model request or a multi-group two-stage audit is never treated as a client timeout.
  const delay = consolidationPollDelayMs(attempt)
  state.consolidationPollTimer = setTimeout(() => {
    state.consolidationPollTimer = null
    void pollConsolidationJob(projectId, jobId, attempt)
  }, delay)
}

async function pollConsolidationJob(projectId, jobId, attempt) {
  if (state.selectedProjectId !== projectId) {
    if (state.consolidationJobId === jobId) stopConsolidationPolling()
    return
  }
  let job = null
  try {
    job = await req(
      'pm.getConsolidateJob',
      { ...projectRef(projectId), jobId },
      { silent: true }
    )
  } catch {
    // Timeout or disconnect: keep the buttons disabled and retry polling instead of losing the job.
    if (state.selectedProjectId === projectId && state.consolidationJobId === jobId) {
      scheduleConsolidationPoll(projectId, jobId, attempt + 1)
    }
    return
  }
  if (state.selectedProjectId !== projectId) return
  if (!job) {
    try {
      job = await req('pm.getConsolidateJob', projectRef(projectId), { silent: true })
    } catch {
      if (state.consolidationJobId === jobId) scheduleConsolidationPoll(projectId, jobId, attempt + 1)
      return
    }
  }
  if (!job) {
    stopConsolidationPolling()
    renderPreservingFocus()
    return
  }
  if (!isConsolidationJobTerminal(job)) {
    state.consolidationJobId = job.jobId
    state.consolidationPollAttempt = attempt + 1
    scheduleConsolidationPoll(projectId, job.jobId, attempt + 1)
    return
  }
  await finishConsolidationJob(projectId, job)
}

async function hydrateConsolidationJob(projectId) {
  if (!hostApi() || !projectId) return
  if (state.consolidating || state.consolidationJobId) return
  try {
    const job = await req('pm.getConsolidateJob', projectRef(projectId), { silent: true })
    if (!job || state.selectedProjectId !== projectId) return
    if (job.status === 'running') {
      state.consolidating = job.request?.dryRun
        ? job.request?.auditExisting
          ? 'audit'
          : 'dry'
        : 'run'
      state.consolidationJobId = job.jobId
      state.consolidationPollAttempt = 1
      renderPreservingFocus()
      scheduleConsolidationPoll(projectId, job.jobId, 1)
      return
    }
    const result = consolidationJobResult(job)
    if (job.status === 'failed') {
      const message = consolidationJobError(job)
      if (message && !state.consolidateResult) {
        state.consolidateError = message
        renderPreservingFocus()
      }
      return
    }
    if (result && result.status === 'preview') {
      if (state.consolidateResult && state.consolidateResult.previewId === result.previewId) return
      state.consolidateError = ''
      state.consolidateResult = result
      state.planSelected = initialPlanSelection(result)
      state.planIgnored = {}
      state.expandedPlans = new Set()
      state.rejectingPlanKey = null
      renderPreservingFocus()
    } else if (result && !state.consolidateResult) {
      state.consolidateError = ''
      state.consolidateResult = result
      renderPreservingFocus()
    }
  } catch {
    // Hydration is best effort; no pending job simply means nothing to restore.
  }
}

async function runConsolidate(dryRun, auditExisting = false) {
  const projectId = state.selectedProjectId
  if (!projectId || state.consolidating || state.applyingPlan) return
  clearMessages()
  stopConsolidationPolling()
  state.consolidating = dryRun ? (auditExisting ? 'audit' : 'dry') : 'run'
  state.consolidateResult = null
  state.consolidateError = ''
  clearPlanState()
  renderPreservingFocus()
  const startedAtMs = Date.now()
  try {
    const job = await withMutation(() =>
      req(
        'pm.startConsolidate',
        {
          ...projectRef(projectId),
          dryRun: Boolean(dryRun),
          trigger: dryRun ? 'preview' : 'manual',
          ...(auditExisting ? { auditExisting: true } : {})
        },
        { timeoutMs: 30000 }
      )
    )
    if (state.selectedProjectId !== projectId) {
      stopConsolidationPolling()
      return
    }
    if (!job || typeof job !== 'object' || typeof job.jobId !== 'string') {
      throw new Error(t('common.error'))
    }
    if (!isConsolidationJobTerminal(job)) {
      state.consolidationJobId = job.jobId
      state.consolidationPollAttempt = 1
      scheduleConsolidationPoll(projectId, job.jobId, 1)
      return
    }
    await finishConsolidationJob(projectId, job)
  } catch {
    // The start RPC may time out or disconnect after the worker accepted the job: recover it
    // from the persisted worker state instead of releasing the buttons for a duplicate click.
    if (state.selectedProjectId === projectId) {
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          const job = await req('pm.getConsolidateJob', projectRef(projectId), { silent: true })
          const startedMs = job && typeof job.startedAt === 'string' ? Date.parse(job.startedAt) : Number.NaN
          const fresh = Number.isFinite(startedMs) && startedMs >= startedAtMs - 2000
          if (job && fresh && job.status === 'running') {
            state.consolidationJobId = job.jobId
            state.consolidationPollAttempt = 1
            renderPreservingFocus()
            scheduleConsolidationPoll(projectId, job.jobId, 1)
            return
          }
          if (job && fresh && isConsolidationJobTerminal(job)) {
            await finishConsolidationJob(projectId, job)
            return
          }
          break
        } catch {
          if (attempt < 3) {
            await new Promise((resolve) => setTimeout(resolve, attempt * 800))
          }
        }
      }
    }
    state.consolidating = null
    renderPreservingFocus()
  }
}

async function refreshOverviewForProject(projectId, { silent = true } = {}) {
  if (!hostApi() || !projectId) return
  const seq = ++state.refreshSeq
  try {
    const overview = await req('pm.overview', { projectId }, { silent })
    if (seq !== state.refreshSeq) return
    if (state.selectedProjectId !== projectId) return
    await adoptOverview(overview, seq, { forceDrafts: false })
  } catch {
    // Best-effort refresh after a mutation.
  }
}

function togglePlanExpanded(index) {
  const key = String(index)
  if (state.expandedPlans.has(key)) state.expandedPlans.delete(key)
  else state.expandedPlans.add(key)
  renderPreservingFocus()
}

function togglePlanChecked(index, checked) {
  if (state.applyingPlan) return
  state.planSelected = togglePlanSelection(state.planSelected, index, checked)
  renderPreservingFocus()
}

async function ignorePlanSuggestion(action, index) {
  const projectId = state.selectedProjectId
  if (!projectId || state.rejectingPlanKey || state.applyingPlan || state.consolidating) return
  const title = planRejectTitle(action)
  if (!title) return
  clearMessages()
  const key = String(index)
  state.rejectingPlanKey = key
  renderPreservingFocus()
  try {
    const response = await withMutation(() =>
      req('pm.addRejected', {
        ...projectRef(projectId),
        title,
        description: action && typeof action.description === 'string' ? action.description : ''
      })
    )
    if (state.selectedProjectId !== projectId) return
    if (response && response.detail) absorbDetail(response.detail)
    const next = markPlanIgnored(state.planSelected, state.planIgnored, index)
    state.planSelected = next.selection
    state.planIgnored = next.ignored
    showToast(t('notice.planIgnored', { title }))
  } catch {
    // req already displayed the error banner.
  } finally {
    state.rejectingPlanKey = null
    renderPreservingFocus()
  }
}

async function applySelectedPlan() {
  const projectId = state.selectedProjectId
  const result = state.consolidateResult
  if (!projectId || !result || state.applyingPlan || state.consolidating) return
  const selected = selectedPlanActions(result, state.planSelected, state.planIgnored)
  if (selected.length === 0) {
    showToast(t('plan.noSelection'), 'error')
    return
  }
  clearMessages()
  state.applyingPlan = true
  renderPreservingFocus()
  try {
    const response = await withMutation(() =>
      req('pm.applyPlan', {
        ...projectRef(projectId),
        plan: selected,
        context: buildApplyContext(result)
      })
    )
    if (state.selectedProjectId !== projectId) return
    if (response && response.detail) absorbDetail(response.detail)
    state.consolidateResult = response && response.result ? response.result : null
    clearPlanState()
    const counts = normalizeCounts(response && response.result && response.result.counts)
    const applied = counts.added + counts.updated + counts.deleted
    showToast(t('notice.planApplied', { count: applied || selected.length }))
    await refreshOverviewForProject(projectId, { silent: true })
  } catch {
    // req already displayed the error banner; keep the preview so the user can retry.
  } finally {
    state.applyingPlan = false
    renderPreservingFocus()
  }
}

async function toggleDiff(sha) {
  if (!sha) return
  if (state.diff && state.diff.sha === sha) {
    state.diff = null
    renderPreservingFocus()
    return
  }
  const projectId = state.selectedProjectId
  if (!projectId || state.diffLoadingSha || state.rollbackBusy) return
  clearMessages()
  state.diffLoadingSha = sha
  renderPreservingFocus()
  try {
    const diff = await req('pm.commitDiff', { projectId, sha })
    if (state.selectedProjectId !== projectId || state.diffLoadingSha !== sha) return
    state.diff = diff && typeof diff === 'object' ? diff : null
  } catch {
    // req already displayed the error banner.
  } finally {
    if (state.diffLoadingSha === sha) state.diffLoadingSha = null
    renderPreservingFocus()
  }
}

function closeDiff() {
  state.diff = null
  renderPreservingFocus()
}

async function confirmRollback(sha) {
  const projectId = state.selectedProjectId
  if (!projectId || !sha || state.rollbackBusy) return
  clearMessages()
  state.rollbackBusy = true
  renderPreservingFocus()
  try {
    const response = await withMutation(() =>
      req('pm.rollback', { ...projectRef(projectId), sha })
    )
    if (state.selectedProjectId !== projectId) return
    if (response && response.detail) absorbDetail(response.detail)
    state.diff = null
    state.rollbackConfirmSha = null
    const newSha = shortSha(response && response.commit)
    showToast(
      newSha ? t('notice.rollbackWithSha', { sha: newSha }) : t('notice.rollbackNoSha')
    )
    await refreshOverviewSnapshot()
  } catch {
    // req already displayed the error banner; keep the detail state.
  } finally {
    state.rollbackBusy = false
    state.rollbackConfirmSha = null
    renderPreservingFocus()
  }
}

// ---------------------------------------------------------------------------------------------
// Project tab (current-project overrides, rejected list & maintenance)
// ---------------------------------------------------------------------------------------------

function currentProjectName(detail) {
  if (detail && detail.project && typeof detail.project.name === 'string' && detail.project.name.trim()) {
    return detail.project.name.trim()
  }
  const pid = (detail && detail.project && detail.project.id) || state.selectedProjectId || ''
  const summary = projectsList().find((project) => project && project.id === pid)
  if (summary) {
    const label = projectOptionLabel(summary)
    if (label) return label
  }
  return pid || t('common.thisProject')
}

function renderProjectTab() {
  const host = $id('tab-project')
  if (!host) return
  if (state.loading && !state.overview) {
    host.replaceChildren(buildEmpty({ title: t('common.loadingOverview'), loading: true }))
    return
  }
  if (!state.overview) {
    host.replaceChildren(
      buildEmpty({
        iconName: 'alert',
        title: t('common.overviewUnavailableTitle'),
        desc: t('common.overviewUnavailableDesc'),
        actions: [refreshActionButton()]
      })
    )
    return
  }
  if (!state.selectedProjectId) {
    host.replaceChildren(
      buildEmpty({
        iconName: 'folder',
        title: t('project.noProject'),
        actions: [refreshActionButton()]
      })
    )
    return
  }
  const detail = currentDetail()
  if (state.detailLoading && !detail) {
    host.replaceChildren(buildEmpty({ title: t('common.loadingProjectDetails'), loading: true }))
    return
  }
  if (!detail) {
    host.replaceChildren(
      buildEmpty({
        iconName: 'alert',
        title: t('project.unavailableTitle'),
        desc: t('project.unavailableDesc'),
        actions: [refreshActionButton()]
      })
    )
    return
  }
  const projectName = currentProjectName(detail)
  host.replaceChildren(
    el('p', { class: 'scope-note' }, t('project.intro', { name: projectName })),
    el('p', { class: 'project-sources' }, projectSourcesText(state.locale, detail.linkedBots)),
    buildModelOverrideCard(detail),
    buildScheduleOverrideCard(detail),
    buildMaxNotesOverrideCard(detail),
    buildRulesOverrideCard(detail),
    buildProjectRejectedCard(detail)
  )
}

function buildOverrideHead(title, toggle) {
  return el('div', { class: 'override-head' }, el('h2', { class: 'override-title' }, title), toggle)
}

function buildOverrideToggle(id, checked, disabled, onChange) {
  return el(
    'label',
    { class: 'override-switch' },
    el('span', {}, t('project.overrideToggle')),
    el(
      'span',
      { class: 'switch' },
      el('input', {
        id,
        type: 'checkbox',
        checked: Boolean(checked),
        'aria-label': t('project.overrideToggle'),
        disabled: Boolean(disabled),
        onchange: (event) => onChange(Boolean(event.currentTarget.checked))
      }),
      el('span', { class: 'switch-track', 'aria-hidden': 'true' })
    )
  )
}

function buildModelOverrideCard(detail) {
  const overrideActive = modelOverrideActive(detail)
  const checked = overrideActive || state.modelEditing
  const saving = state.modelSaving
  const statusText = projectModelCurrentText(state.locale, effectiveModelSummary(detail))
  let draft = state.modelDraft
  if (!draft) {
    draft = createModelOverrideDraft(
      globalExecutionConfig(),
      detail.project ? detail.project.modelOverride ?? null : null
    )
    if (checked) state.modelDraft = draft
  }
  const toggle = buildOverrideToggle('project-model-toggle', checked, saving, (next) => {
    void onModelOverrideToggle(next)
  })
  const children = [
    buildOverrideHead(t('project.modelCard'), toggle),
    el('p', { class: 'card-desc' }, t('project.modelDesc')),
    el('div', { class: 'override-status' }, statusText)
  ]
  if (checked) children.push(buildModelOverrideBody(draft, saving))
  return el(
    'section',
    { class: 'card override-card', 'aria-label': t('project.modelCard') },
    ...children
  )
}

function buildModelOverrideBody(draft, saving) {
  const mode = draft.mode === 'agent-cli' ? 'agent-cli' : 'openai-http'
  const seg = el('div', {
    class: 'segmented',
    role: 'group',
    'aria-label': t('settings.executionModeLabel')
  })
  for (const value of ['openai-http', 'agent-cli']) {
    const active = mode === value
    seg.append(
      el(
        'button',
        {
          type: 'button',
          id: `project-model-mode-${value}`,
          class: cx('seg-btn', active && 'is-active'),
          'aria-pressed': String(active),
          disabled: saving,
          onclick: () => onModelDraftModeChange(value)
        },
        modeLabel(state.locale, value)
      )
    )
  }

  const children = [seg]

  if (mode === 'agent-cli') {
    const agents = availableAgents()
    const currentAgent = typeof draft.agent === 'string' ? draft.agent.trim() : ''
    if (agents.length > 0) {
      const agentSelect = el('select', {
        id: 'project-model-agent',
        class: 'select',
        disabled: saving,
        'aria-label': t('agent.agentLabel'),
        onchange: (event) => {
          const value = event.currentTarget.value
          if (!value) return
          patchModelDraftField('agent', value)
        }
      })
      agentSelect.append(el('option', { value: '', disabled: true }, t('agent.agentPlaceholder')))
      const seen = new Set()
      for (const agent of agents) {
        if (!agent || !agent.id || seen.has(agent.id)) continue
        seen.add(agent.id)
        agentSelect.append(
          el(
            'option',
            { value: agent.id },
            formatAgentInstallLabel(state.locale, agent.id, agent.installed === true) || agent.id
          )
        )
      }
      if (currentAgent && !seen.has(currentAgent)) {
        agentSelect.append(
          el('option', { value: currentAgent }, t('agent.agentConfigured', { id: currentAgent }))
        )
      }
      agentSelect.value = currentAgent
      if (agentSelect.value !== currentAgent) agentSelect.selectedIndex = 0
      children.push(
        el(
          'div',
          { class: 'field' },
          el('label', { class: 'field-label', for: 'project-model-agent' }, t('agent.agentLabel')),
          agentSelect
        )
      )
    } else {
      children.push(
        el(
          'div',
          { class: 'field' },
          el('label', { class: 'field-label', for: 'project-model-agent' }, t('agent.agentLabel')),
          el('input', {
            id: 'project-model-agent',
            class: 'input',
            type: 'text',
            value: draft.agent || '',
            placeholder: t('agent.agentPlaceholder'),
            autocomplete: 'off',
            spellcheck: 'false',
            disabled: saving,
            oninput: (event) => patchModelDraftField('agent', event.currentTarget.value)
          }),
          el('div', { class: 'empty-inline' }, `${t('agent.noCompatible')} ${t('agent.notInstalledHint')}`)
        )
      )
    }
  } else {
    children.push(
      el(
        'div',
        { class: 'field' },
        el('label', { class: 'field-label', for: 'project-model-base-url' }, t('settings.baseUrlLabel')),
        el('input', {
          id: 'project-model-base-url',
          class: 'input',
          type: 'text',
          value: draft.baseUrl || '',
          placeholder: t('settings.baseUrlPlaceholder'),
          autocomplete: 'off',
          spellcheck: 'false',
          disabled: saving,
          oninput: (event) => patchModelDraftField('baseUrl', event.currentTarget.value)
        })
      )
    )
  }

  const agentModels = mode === 'agent-cli' ? modelsForAgent(state.agentDiscovery, draft.agent || '') : []
  const datalist =
    agentModels.length > 0
      ? el(
          'datalist',
          { id: 'project-agent-models' },
          ...agentModels.map((model) => el('option', { value: model }, model))
        )
      : null
  const modelInput = el('input', {
    id: 'project-model-name',
    class: 'input',
    type: 'text',
    value: draft.model || '',
    placeholder: t('settings.modelPlaceholder'),
    autocomplete: 'off',
    spellcheck: 'false',
    disabled: saving,
    list: mode === 'agent-cli' && agentModels.length > 0 ? 'project-agent-models' : null,
    oninput: (event) => patchModelDraftField('model', event.currentTarget.value)
  })
  children.push(
    el(
      'div',
      { class: 'field' },
      el(
        'label',
        { class: 'field-label', for: 'project-model-name' },
        mode === 'agent-cli' ? t('agent.modelLabel') : t('settings.modelLabel')
      ),
      modelInput,
      datalist
    )
  )

  children.push(
    el(
      'div',
      { class: 'override-actions' },
      el(
        'button',
        {
          type: 'button',
          id: 'btn-project-model-save',
          class: 'btn outline sm',
          disabled: saving,
          onclick: () => void saveProjectModelOverride()
        },
        saving ? spinnerEl() : svgIcon('check'),
        saving ? t('common.saving') : t('common.save')
      ),
      el(
        'button',
        {
          type: 'button',
          id: 'btn-project-model-cancel',
          class: 'btn ghost sm',
          disabled: saving,
          onclick: cancelModelOverrideEdit
        },
        t('common.cancel')
      )
    )
  )

  return el('div', { class: 'override-body' }, ...children)
}

function ensureModelDraft(detail) {
  if (!state.modelDraft) {
    state.modelDraft = createModelOverrideDraft(
      globalExecutionConfig(),
      detail && detail.project ? detail.project.modelOverride ?? null : null
    )
  }
  return state.modelDraft
}

function patchModelDraftField(field, value) {
  const detail = currentDetail()
  const draft = ensureModelDraft(detail)
  state.modelEditing = true
  state.modelDraft = { ...draft, [field]: value }
}

function onModelDraftModeChange(mode) {
  if (mode !== 'openai-http' && mode !== 'agent-cli') return
  const detail = currentDetail()
  const draft = ensureModelDraft(detail)
  state.modelEditing = true
  if (draft.mode === mode) return
  let next = { ...draft, mode }
  if (mode === 'agent-cli' && !String(next.agent || '').trim()) {
    const agents = availableAgents()
    if (agents.length > 0) next = { ...next, agent: agents[0].id }
  }
  state.modelDraft = next
  renderPreservingFocus()
}

async function onModelOverrideToggle(checked) {
  const projectId = state.selectedProjectId
  const detail = currentDetail()
  if (!projectId || !detail || state.modelSaving) {
    renderPreservingFocus()
    return
  }
  clearMessages()
  if (checked) {
    ensureModelDraft(detail)
    state.modelEditing = true
    renderPreservingFocus()
    return
  }
  if (!modelOverrideActive(detail)) {
    state.modelEditing = false
    state.modelDraft = null
    renderPreservingFocus()
    return
  }
  state.modelSaving = true
  renderPreservingFocus()
  try {
    const response = await withMutation(() =>
      req('pm.saveProjectSettings', { ...projectRef(projectId), patch: { modelOverride: null } })
    )
    if (state.selectedProjectId !== projectId) return
    if (response) absorbDetail(response)
    state.modelEditing = false
    state.modelDraft = null
    showToast(t('notice.projectModelCleared'))
    await refreshOverviewSnapshot()
  } catch {
    // req already displayed the error banner; keep the persisted override.
  } finally {
    state.modelSaving = false
    if (state.selectedProjectId === projectId) renderPreservingFocus()
  }
}

async function saveProjectModelOverride() {
  const projectId = state.selectedProjectId
  const detail = currentDetail()
  if (!projectId || !detail || state.modelSaving) return
  const draft = ensureModelDraft(detail)
  if (draft.mode !== 'agent-cli' && !String(draft.model || '').trim()) {
    showError(localizeErrorMessage(state.locale, 'Model is required for openai-http mode.'))
    return
  }
  clearMessages()
  state.modelSaving = true
  renderPreservingFocus()
  try {
    const patch = buildModelOverridePatch(draft, true)
    const response = await withMutation(() =>
      req('pm.saveProjectSettings', { ...projectRef(projectId), patch: { modelOverride: patch } })
    )
    if (state.selectedProjectId !== projectId) return
    if (response) absorbDetail(response)
    state.modelEditing = false
    state.modelDraft = null
    showToast(t('notice.projectModelSaved'))
    await refreshOverviewSnapshot()
  } catch {
    // Keep the draft so the user can retry.
  } finally {
    state.modelSaving = false
    if (state.selectedProjectId === projectId) renderPreservingFocus()
  }
}

function cancelModelOverrideEdit() {
  const detail = currentDetail()
  if (!detail || state.modelSaving) return
  if (modelOverrideActive(detail)) {
    state.modelDraft = createModelOverrideDraft(
      globalExecutionConfig(),
      detail.project ? detail.project.modelOverride ?? null : null
    )
    state.modelEditing = false
  } else {
    state.modelEditing = false
    state.modelDraft = null
  }
  renderPreservingFocus()
}

function normalizeRealtimeDraftField(source, field, rawValue) {
  const keyMap = {
    realtimeMinItems: 'minItems',
    realtimeIdleMinutes: 'idleMinutes',
    realtimeCooldownMinutes: 'cooldownMinutes'
  }
  const key = keyMap[field]
  if (!key) return null
  const base = normalizeRealtimeSchedule({
    enabled: source.realtimeEnabled === true,
    minItems: source.realtimeMinItems,
    idleMinutes: source.realtimeIdleMinutes,
    cooldownMinutes: source.realtimeCooldownMinutes
  })
  const normalized = normalizeRealtimeSchedule({ [key]: rawValue }, base)
  return normalized[key]
}

function buildRealtimeBlock(options) {
  const idPrefix = options.idPrefix
  const normalized = normalizeRealtimeSchedule({
    enabled: options.enabled === true,
    minItems: options.minItems,
    idleMinutes: options.idleMinutes,
    cooldownMinutes: options.cooldownMinutes
  })
  const disabled = Boolean(options.disabled)
  const toggle = el(
    'div',
    { class: 'setting-row' },
    el(
      'div',
      { class: 'setting-text' },
      el('span', { class: 'setting-label' }, t('settings.realtimeEnable'))
    ),
    el(
      'label',
      { class: 'switch', title: t('settings.realtimeEnable') },
      el('input', {
        id: `${idPrefix}-enabled`,
        type: 'checkbox',
        checked: normalized.enabled,
        'aria-label': t('settings.realtimeEnable'),
        disabled,
        onchange: (event) => options.onToggle(Boolean(event.currentTarget.checked))
      }),
      el('span', { class: 'switch-track', 'aria-hidden': 'true' })
    )
  )
  const fieldDefs = [
    ['realtimeMinItems', 'minItems', t('settings.realtimeMinItemsLabel'), 1, 20],
    ['realtimeIdleMinutes', 'idleMinutes', t('settings.realtimeIdleMinutesLabel'), 5, 180],
    ['realtimeCooldownMinutes', 'cooldownMinutes', t('settings.realtimeCooldownMinutesLabel'), 5, 360]
  ]
  const grid = el(
    'div',
    { class: 'realtime-grid' },
    ...fieldDefs.map(([field, key, label, min, max]) =>
      el(
        'div',
        { class: 'field' },
        el('label', { class: 'field-label', for: `${idPrefix}-${key}` }, label),
        el('input', {
          id: `${idPrefix}-${key}`,
          class: 'input',
          type: 'number',
          min: String(min),
          max: String(max),
          step: '1',
          value: String(normalized[key]),
          'aria-label': label,
          disabled,
          onchange: (event) => options.onNumberChange(field, event.currentTarget.value, event.currentTarget)
        })
      )
    )
  )
  return el(
    'div',
    { class: 'realtime-block' },
    el(
      'div',
      { class: 'realtime-head' },
      el('span', { class: 'field-label' }, t('settings.realtimeHeading')),
      el('span', { class: 'realtime-desc' }, t('settings.realtimeDesc'))
    ),
    toggle,
    grid,
    el(
      'p',
      { class: cx('realtime-summary', normalized.enabled && 'is-on') },
      describeRealtimeSchedule(state.locale, normalized)
    ),
    el('p', { class: 'field-help' }, t('settings.realtimeHelp'))
  )
}

function onProjectRealtimeToggle(checked) {
  const detail = currentDetail()
  const draft = ensureScheduleDraft(detail)
  clearMessages()
  state.scheduleEditing = true
  state.scheduleDraft = { ...draft, realtimeEnabled: Boolean(checked) }
  renderPreservingFocus()
}

function onProjectRealtimeFieldChange(field, rawValue, input) {
  const detail = currentDetail()
  const draft = ensureScheduleDraft(detail)
  const value = normalizeRealtimeDraftField(draft, field, rawValue)
  if (value === null) return
  clearMessages()
  state.scheduleEditing = true
  state.scheduleDraft = { ...draft, [field]: String(value) }
  if (input) input.value = String(value)
  renderPreservingFocus()
}

function buildScheduleOverrideCard(detail) {
  const overrideActive = scheduleOverrideActive(detail)
  const checked = overrideActive || state.scheduleEditing
  const saving = state.scheduleSaving
  const statusText = projectScheduleCurrentText(state.locale, effectiveScheduleSummary(detail))
  let draft = state.scheduleDraft
  if (!draft) {
    draft = createScheduleOverrideDraft(
      globalScheduleConfig(),
      detail.project ? detail.project.scheduleOverride ?? null : null
    )
    if (checked) state.scheduleDraft = draft
  }
  const toggle = buildOverrideToggle('project-schedule-toggle', checked, saving, (next) => {
    void onScheduleOverrideToggle(next)
  })
  const children = [
    buildOverrideHead(t('project.scheduleCard'), toggle),
    el('p', { class: 'card-desc' }, t('project.scheduleDesc')),
    el('div', { class: 'override-status' }, statusText)
  ]
  if (checked) children.push(buildScheduleOverrideBody(draft, saving))
  return el(
    'section',
    { class: 'card override-card', 'aria-label': t('project.scheduleCard') },
    ...children
  )
}

function ensureScheduleDraft(detail) {
  if (!state.scheduleDraft) {
    state.scheduleDraft = createScheduleOverrideDraft(
      globalScheduleConfig(),
      detail && detail.project ? detail.project.scheduleOverride ?? null : null
    )
  }
  return state.scheduleDraft
}

function patchScheduleDraftField(field, value) {
  const detail = currentDetail()
  const draft = ensureScheduleDraft(detail)
  state.scheduleEditing = true
  state.scheduleDraft = { ...draft, [field]: value }
}

function onScheduleDraftTimeChange(input) {
  const detail = currentDetail()
  const draft = ensureScheduleDraft(detail)
  const value = input && typeof input.value === 'string' ? input.value.trim() : ''
  if (!isValidTimeOfDay(value)) {
    showError(t('settings.timeOfDayError'))
    if (input) input.value = draft.timeOfDay || ''
    return
  }
  clearMessages()
  state.scheduleEditing = true
  state.scheduleDraft = { ...draft, timeOfDay: value }
}

function buildScheduleOverrideBody(draft, saving) {
  const frequency = FREQUENCIES.includes(draft.frequency) ? draft.frequency : 'daily'
  const fields = []

  const freqSelect = el('select', {
    id: 'project-schedule-frequency',
    class: 'select',
    disabled: saving,
    onchange: (event) => {
      const value = event.currentTarget.value
      if (!FREQUENCIES.includes(value)) return
      const detail = currentDetail()
      const current = ensureScheduleDraft(detail)
      state.scheduleEditing = true
      state.scheduleDraft = { ...current, frequency: value }
      renderPreservingFocus()
    }
  })
  for (const value of FREQUENCIES) {
    freqSelect.append(el('option', { value }, frequencyLabel(state.locale, value)))
  }
  freqSelect.value = frequency
  fields.push(
    el(
      'div',
      { class: 'field' },
      el('label', { class: 'field-label', for: 'project-schedule-frequency' }, t('settings.frequencyLabel')),
      freqSelect
    )
  )

  fields.push(
    el(
      'div',
      { class: 'field' },
      el('label', { class: 'field-label', for: 'project-schedule-time' }, t('settings.timeOfDayLabel')),
      el('input', {
        id: 'project-schedule-time',
        class: 'input',
        type: 'time',
        value: draft.timeOfDay || '',
        'aria-label': t('settings.timeOfDayLabel'),
        disabled: saving,
        onchange: (event) => onScheduleDraftTimeChange(event.currentTarget)
      })
    )
  )

  if (frequency === 'weekly') {
    const weekdaySelect = el('select', {
      id: 'project-schedule-weekday',
      class: 'select',
      disabled: saving,
      onchange: (event) => {
        const value = event.currentTarget.value
        const day = Number(value)
        if (!Number.isInteger(day) || day < 0 || day > 6) return
        patchScheduleDraftField('weekday', String(day))
      }
    })
    for (const day of WEEKDAYS) {
      weekdaySelect.append(el('option', { value: String(day) }, weekdayLabel(state.locale, day)))
    }
    weekdaySelect.value = String(draft.weekday ?? '0')
    if (weekdaySelect.value !== String(draft.weekday ?? '0')) weekdaySelect.selectedIndex = 0
    fields.push(
      el(
        'div',
        { class: 'field' },
        el('label', { class: 'field-label', for: 'project-schedule-weekday' }, t('settings.weekdayLabel')),
        weekdaySelect,
        el('span', { class: 'field-help' }, t('settings.weekdayHelp'))
      )
    )
  }

  const missedSelect = el('select', {
    id: 'project-schedule-missed',
    class: 'select',
    disabled: saving,
    onchange: (event) => {
      const value = event.currentTarget.value
      if (!MISSED_POLICIES.includes(value)) return
      patchScheduleDraftField('missedRunPolicy', value)
    }
  })
  for (const value of MISSED_POLICIES) {
    missedSelect.append(el('option', { value }, missedPolicyLabel(state.locale, value)))
  }
  missedSelect.value = MISSED_POLICIES.includes(draft.missedRunPolicy) ? draft.missedRunPolicy : 'catch-up'
  fields.push(
    el(
      'div',
      { class: cx('field', frequency !== 'weekly' && 'span-2') },
      el(
        'label',
        { class: 'field-label', for: 'project-schedule-missed' },
        t('settings.missedPolicyLabel')
      ),
      missedSelect
    )
  )

  const realtimeBlock = buildRealtimeBlock({
    idPrefix: 'project-realtime',
    enabled: draft.realtimeEnabled === true,
    minItems: draft.realtimeMinItems,
    idleMinutes: draft.realtimeIdleMinutes,
    cooldownMinutes: draft.realtimeCooldownMinutes,
    disabled: saving,
    onToggle: onProjectRealtimeToggle,
    onNumberChange: onProjectRealtimeFieldChange
  })

  return el(
    'div',
    { class: 'override-body' },
    el('div', { class: 'schedule-grid' }, ...fields),
    realtimeBlock,
    el(
      'div',
      { class: 'override-actions' },
      el(
        'button',
        {
          type: 'button',
          id: 'btn-project-schedule-save',
          class: 'btn outline sm',
          disabled: saving,
          onclick: () => void saveProjectScheduleOverride()
        },
        saving ? spinnerEl() : svgIcon('check'),
        saving ? t('common.saving') : t('common.save')
      ),
      el(
        'button',
        {
          type: 'button',
          id: 'btn-project-schedule-cancel',
          class: 'btn ghost sm',
          disabled: saving,
          onclick: cancelScheduleOverrideEdit
        },
        t('common.cancel')
      )
    )
  )
}

async function onScheduleOverrideToggle(checked) {
  const projectId = state.selectedProjectId
  const detail = currentDetail()
  if (!projectId || !detail || state.scheduleSaving) {
    renderPreservingFocus()
    return
  }
  clearMessages()
  if (checked) {
    ensureScheduleDraft(detail)
    state.scheduleEditing = true
    renderPreservingFocus()
    return
  }
  if (!scheduleOverrideActive(detail)) {
    state.scheduleEditing = false
    state.scheduleDraft = null
    renderPreservingFocus()
    return
  }
  state.scheduleSaving = true
  renderPreservingFocus()
  try {
    const response = await withMutation(() =>
      req('pm.saveProjectSettings', { ...projectRef(projectId), patch: { scheduleOverride: null } })
    )
    if (state.selectedProjectId !== projectId) return
    if (response) absorbDetail(response)
    state.scheduleEditing = false
    state.scheduleDraft = null
    showToast(t('notice.projectScheduleCleared'))
    await refreshOverviewSnapshot()
  } catch {
    // req already displayed the error banner; keep the persisted override.
  } finally {
    state.scheduleSaving = false
    if (state.selectedProjectId === projectId) renderPreservingFocus()
  }
}

async function saveProjectScheduleOverride() {
  const projectId = state.selectedProjectId
  const detail = currentDetail()
  if (!projectId || !detail || state.scheduleSaving) return
  const draft = ensureScheduleDraft(detail)
  const time = typeof draft.timeOfDay === 'string' ? draft.timeOfDay.trim() : ''
  if (!isValidTimeOfDay(time)) {
    showError(t('settings.timeOfDayError'))
    return
  }
  clearMessages()
  state.scheduleSaving = true
  renderPreservingFocus()
  try {
    const patch = buildScheduleOverridePatch(draft, true)
    const response = await withMutation(() =>
      req('pm.saveProjectSettings', { ...projectRef(projectId), patch: { scheduleOverride: patch } })
    )
    if (state.selectedProjectId !== projectId) return
    if (response) absorbDetail(response)
    state.scheduleEditing = false
    state.scheduleDraft = null
    showToast(t('notice.projectScheduleSaved'))
    await refreshOverviewSnapshot()
  } catch {
    // Keep the draft so the user can retry.
  } finally {
    state.scheduleSaving = false
    if (state.selectedProjectId === projectId) renderPreservingFocus()
  }
}

function cancelScheduleOverrideEdit() {
  const detail = currentDetail()
  if (!detail || state.scheduleSaving) return
  if (scheduleOverrideActive(detail)) {
    state.scheduleDraft = createScheduleOverrideDraft(
      globalScheduleConfig(),
      detail.project ? detail.project.scheduleOverride ?? null : null
    )
    state.scheduleEditing = false
  } else {
    state.scheduleEditing = false
    state.scheduleDraft = null
  }
  renderPreservingFocus()
}

function buildMaxNotesOverrideCard(detail) {
  const overrideActive = maxNotesOverrideActive(detail)
  const checked = overrideActive || state.maxNotesEditing
  const saving = state.maxNotesSaving
  const statusText = projectMaxNotesCurrentText(state.locale, effectiveLimitsSummary(detail))
  let draft = state.maxNotesDraft
  if (!draft) {
    draft = createMaxNotesOverrideDraft(
      globalMaxNotesConfig(),
      detail.project && typeof detail.project.maxNotes === 'number' ? detail.project.maxNotes : null
    )
    if (checked) state.maxNotesDraft = draft
  }
  const toggle = buildOverrideToggle('project-max-notes-toggle', checked, saving, (next) => {
    void onMaxNotesOverrideToggle(next)
  })
  const children = [
    buildOverrideHead(t('project.maxNotesCard'), toggle),
    el('p', { class: 'card-desc' }, t('project.maxNotesDesc')),
    el('div', { class: 'override-status' }, statusText)
  ]
  if (checked) children.push(buildMaxNotesOverrideBody(draft, saving))
  return el(
    'section',
    { class: 'card override-card', 'aria-label': t('project.maxNotesCard') },
    ...children
  )
}

function buildMaxNotesOverrideBody(draft, saving) {
  return el(
    'div',
    { class: 'override-body' },
    el(
      'div',
      { class: 'field' },
      el('label', { class: 'field-label', for: 'project-max-notes' }, t('settings.maxNotesLabel')),
      el('input', {
        id: 'project-max-notes',
        class: 'input',
        type: 'number',
        min: '0',
        max: String(MAX_MAX_NOTES),
        step: '1',
        inputmode: 'numeric',
        value: draft && draft.value !== undefined ? String(draft.value) : '0',
        placeholder: '0',
        disabled: saving,
        onchange: (event) => onMaxNotesDraftChange(event.currentTarget.value)
      }),
      el('p', { class: 'field-help' }, t('settings.maxNotesHelp'))
    ),
    el(
      'div',
      { class: 'override-actions' },
      el(
        'button',
        {
          type: 'button',
          id: 'btn-project-max-notes-save',
          class: 'btn outline sm',
          disabled: saving,
          onclick: () => void saveProjectMaxNotesOverride()
        },
        saving ? spinnerEl() : svgIcon('check'),
        saving ? t('common.saving') : t('common.save')
      ),
      el(
        'button',
        {
          type: 'button',
          id: 'btn-project-max-notes-cancel',
          class: 'btn ghost sm',
          disabled: saving,
          onclick: cancelMaxNotesOverrideEdit
        },
        t('common.cancel')
      )
    )
  )
}

function ensureMaxNotesDraft(detail) {
  if (!state.maxNotesDraft) {
    state.maxNotesDraft = createMaxNotesOverrideDraft(
      globalMaxNotesConfig(),
      detail && detail.project && typeof detail.project.maxNotes === 'number'
        ? detail.project.maxNotes
        : null
    )
  }
  return state.maxNotesDraft
}

function onMaxNotesDraftChange(rawValue) {
  const detail = currentDetail()
  const draft = ensureMaxNotesDraft(detail)
  clearMessages()
  state.maxNotesEditing = true
  state.maxNotesDraft = {
    ...draft,
    value: typeof rawValue === 'string' ? rawValue.trim() : String(rawValue ?? '')
  }
}

async function onMaxNotesOverrideToggle(checked) {
  const projectId = state.selectedProjectId
  const detail = currentDetail()
  if (!projectId || !detail || state.maxNotesSaving) {
    renderPreservingFocus()
    return
  }
  clearMessages()
  if (checked) {
    ensureMaxNotesDraft(detail)
    state.maxNotesEditing = true
    renderPreservingFocus()
    return
  }
  if (!maxNotesOverrideActive(detail)) {
    state.maxNotesEditing = false
    state.maxNotesDraft = null
    renderPreservingFocus()
    return
  }
  state.maxNotesSaving = true
  renderPreservingFocus()
  try {
    const response = await withMutation(() =>
      req('pm.saveProjectSettings', { ...projectRef(projectId), patch: { maxNotes: null } })
    )
    if (state.selectedProjectId !== projectId) return
    if (response) absorbDetail(response)
    state.maxNotesEditing = false
    state.maxNotesDraft = null
    showToast(t('notice.projectMaxNotesCleared'))
    await refreshOverviewSnapshot()
  } catch {
    // req already displayed the error banner; keep the persisted override.
  } finally {
    state.maxNotesSaving = false
    if (state.selectedProjectId === projectId) renderPreservingFocus()
  }
}

async function saveProjectMaxNotesOverride() {
  const projectId = state.selectedProjectId
  const detail = currentDetail()
  if (!projectId || !detail || state.maxNotesSaving) return
  const draft = ensureMaxNotesDraft(detail)
  const value = buildMaxNotesOverridePatch(draft, true)
  if (value === null) {
    showError(t('settings.maxNotesError'))
    return
  }
  clearMessages()
  state.maxNotesSaving = true
  renderPreservingFocus()
  try {
    const response = await withMutation(() =>
      req('pm.saveProjectSettings', { ...projectRef(projectId), patch: { maxNotes: value } })
    )
    if (state.selectedProjectId !== projectId) return
    if (response) absorbDetail(response)
    state.maxNotesEditing = false
    state.maxNotesDraft = null
    showToast(t('notice.projectMaxNotesSaved'))
    await refreshOverviewSnapshot()
  } catch {
    // Keep the draft so the user can retry.
  } finally {
    state.maxNotesSaving = false
    if (state.selectedProjectId === projectId) renderPreservingFocus()
  }
}

function cancelMaxNotesOverrideEdit() {
  const detail = currentDetail()
  if (!detail || state.maxNotesSaving) return
  if (maxNotesOverrideActive(detail)) {
    state.maxNotesDraft = createMaxNotesOverrideDraft(
      globalMaxNotesConfig(),
      typeof detail.project?.maxNotes === 'number' ? detail.project.maxNotes : null
    )
    state.maxNotesEditing = false
  } else {
    state.maxNotesEditing = false
    state.maxNotesDraft = null
  }
  renderPreservingFocus()
}

function buildRulesOverrideCard(detail) {
  const overrideActive = rulesOverrideActive(detail)
  const checked = overrideActive || state.rulesEditing
  const saving = state.savingRules
  const statusText = projectRulesCurrentText(state.locale, effectiveRulesSummary(detail))
  const toggle = buildOverrideToggle('project-rules-toggle', checked, saving, (next) => {
    void onRulesOverrideToggle(next)
  })
  const children = [
    buildOverrideHead(t('project.rulesCard'), toggle),
    el('p', { class: 'card-desc' }, t('project.rulesDesc')),
    el('div', { class: 'override-status' }, statusText)
  ]
  if (checked) {
    const textarea = el(
      'textarea',
      {
        id: 'project-rules-editor',
        class: 'rules-editor',
        spellcheck: 'false',
        'aria-label': t('rules.projectLabel'),
        placeholder: t('rules.projectPlaceholder'),
        disabled: saving,
        oninput: (event) => {
          state.rulesEditing = true
          state.rulesDraft = event.currentTarget.value
          state.rulesDirty = true
          if (state.rulesProjectId !== state.selectedProjectId) {
            state.rulesProjectId = state.selectedProjectId
          }
        }
      },
      state.rulesDraft || ''
    )
    const saveBtn = el(
      'button',
      {
        type: 'button',
        id: 'btn-project-rules-save',
        class: 'btn outline sm',
        disabled: saving,
        onclick: () => void saveProjectRulesOverride()
      },
      saving ? spinnerEl() : svgIcon('check'),
      saving ? t('rules.saving') : t('rules.saveProject')
    )
    const restoreBtn = el(
      'button',
      {
        type: 'button',
        id: 'btn-project-rules-restore',
        class: 'btn ghost sm',
        disabled: saving,
        onclick: () => void restoreProjectRules()
      },
      svgIcon('rotate'),
      t('project.restoreInheritance')
    )
    const cancelBtn = el(
      'button',
      {
        type: 'button',
        id: 'btn-project-rules-cancel',
        class: 'btn ghost sm',
        disabled: saving,
        onclick: cancelRulesOverrideEdit
      },
      t('common.cancel')
    )
    children.push(
      el(
        'div',
        { class: 'override-body' },
        textarea,
        el('p', { class: 'field-help' }, t('rules.projectHelp')),
        el('div', { class: 'override-actions' }, restoreBtn, cancelBtn, saveBtn)
      )
    )
  }
  return el(
    'section',
    { class: 'card override-card', 'aria-label': t('project.rulesCard') },
    ...children
  )
}

async function onRulesOverrideToggle(checked) {
  const projectId = state.selectedProjectId
  const detail = currentDetail()
  if (!projectId || !detail || state.savingRules) {
    renderPreservingFocus()
    return
  }
  clearMessages()
  if (checked) {
    state.rulesEditing = true
    state.rulesProjectId = projectId
    state.rulesDraft = typeof detail.project?.rulesOverride === 'string' ? detail.project.rulesOverride : ''
    state.rulesDirty = false
    renderPreservingFocus()
    return
  }
  if (!rulesOverrideActive(detail)) {
    state.rulesEditing = false
    state.rulesDraft = ''
    state.rulesDirty = false
    state.rulesProjectId = projectId
    renderPreservingFocus()
    return
  }
  await restoreProjectRules()
}

async function saveProjectRulesOverride() {
  const projectId = state.selectedProjectId
  if (!projectId || state.savingRules) return
  clearMessages()
  state.savingRules = true
  renderPreservingFocus()
  const draft = state.rulesDraft || ''
  const projectRules = draft.trim() ? draft : null
  try {
    const response = await withMutation(() =>
      req('pm.saveRules', { ...projectRef(projectId), projectRules })
    )
    if (state.selectedProjectId !== projectId) return
    applyRulesResponse(response, { scope: 'project', projectId })
    const hasOverride = Boolean(
      response && typeof response.projectRules === 'string' && response.projectRules.trim().length > 0
    )
    if (hasOverride) {
      state.rulesDirty = false
    } else {
      state.rulesEditing = false
      state.rulesDraft = ''
      state.rulesDirty = false
    }
    showToast(t(hasOverride ? 'notice.projectRulesSaved' : 'notice.projectRuleCleared'))
    await refreshOverviewSnapshot()
  } catch {
    // req already displayed the error banner; keep the draft.
  } finally {
    state.savingRules = false
    if (state.selectedProjectId === projectId) renderPreservingFocus()
  }
}

async function restoreProjectRules() {
  const projectId = state.selectedProjectId
  if (!projectId || state.savingRules) return
  clearMessages()
  state.savingRules = true
  renderPreservingFocus()
  try {
    const response = await withMutation(() =>
      req('pm.saveRules', { ...projectRef(projectId), projectRules: null })
    )
    if (state.selectedProjectId !== projectId) return
    applyRulesResponse(response, { scope: 'project', projectId })
    state.rulesEditing = false
    state.rulesDraft = ''
    state.rulesDirty = false
    state.rulesProjectId = projectId
    showToast(t('notice.projectRulesRestored'))
    await refreshOverviewSnapshot()
  } catch {
    // req already displayed the error banner.
  } finally {
    state.savingRules = false
    if (state.selectedProjectId === projectId) renderPreservingFocus()
  }
}

function cancelRulesOverrideEdit() {
  const detail = currentDetail()
  if (!detail || state.savingRules) return
  if (rulesOverrideActive(detail)) {
    state.rulesEditing = false
    state.rulesDirty = false
    state.rulesDraft = typeof detail.project?.rulesOverride === 'string' ? detail.project.rulesOverride : ''
    state.rulesProjectId = state.selectedProjectId
  } else {
    state.rulesEditing = false
    state.rulesDirty = false
    state.rulesDraft = ''
    state.rulesProjectId = state.selectedProjectId
  }
  renderPreservingFocus()
}

function buildProjectRejectedCard(detail) {
  const rejected = detail && Array.isArray(detail.rejected) ? detail.rejected : []
  const expanded = Boolean(state.rejectedOpen)
  const toggle = el(
    'button',
    {
      type: 'button',
      id: 'rejected-toggle',
      class: 'rejected-toggle',
      'aria-expanded': String(expanded),
      onclick: () => {
        state.rejectedOpen = !state.rejectedOpen
        renderPreservingFocus()
      }
    },
    el('span', {}, t('project.rejectedCard')),
    el(
      'span',
      { class: 'count-pill', title: t('rules.rejectedCount', { n: rejected.length }) },
      String(rejected.length)
    ),
    el(
      'span',
      { class: cx('rejected-chevron', expanded && 'is-open'), 'aria-hidden': 'true' },
      svgIcon('chevron-right')
    )
  )
  const card = el(
    'section',
    { class: cx('card rejected-card', expanded && 'is-open'), 'aria-label': t('project.rejectedCard') },
    toggle,
    el('p', { class: 'field-help' }, t('project.rejectedDesc'))
  )

  if (expanded) {
    const body = el('div', { class: 'rejected-body' })
    if (rejected.length === 0) {
      body.append(el('div', { class: 'empty-inline' }, t('rules.rejectedEmpty')))
    } else {
      const list = el('ul', {
        class: 'rejected-list',
        'aria-label': t('rules.rejectedListLabel')
      })
      for (const entry of rejected) {
        if (!entry || typeof entry !== 'object') continue
        const removing = state.removingRejectedId === entry.id
        const title =
          typeof entry.title === 'string' && entry.title.trim() ? entry.title : t('common.untitled')
        const description = typeof entry.description === 'string' ? entry.description.trim() : ''
        const date = formatDateTime(entry.rejectedAt)
        const main = el(
          'div',
          { class: 'rejected-main' },
          el('span', { class: 'rejected-title' }, title),
          description ? el('p', { class: 'rejected-desc' }, description) : null,
          date ? el('span', { class: 'rejected-meta' }, t('rules.rejectedAt', { date })) : null
        )
        const removeBtn = el(
          'button',
          {
            type: 'button',
            id: `rejected-remove-${entry.id}`,
            class: 'btn-text danger-text rejected-remove',
            title: t('rules.removeRejectedTooltip'),
            'aria-label': t('rules.removeRejectedTooltip'),
            disabled: removing,
            onclick: () => void removeRejectedEntry(entry)
          },
          removing ? spinnerEl() : svgIcon('x'),
          t('rules.removeRejected')
        )
        list.append(el('li', { class: 'rejected-item' }, main, removeBtn))
      }
      body.append(list)
    }
    body.append(el('p', { class: 'field-help' }, t('rules.rejectedHelp')))
    card.append(body)
  }

  const sweepBtn = el(
    'button',
    {
      type: 'button',
      id: 'btn-project-sweep',
      class: 'btn outline sm',
      disabled: !state.selectedProjectId || state.sweepBusy,
      onclick: () => void sweepExpired()
    },
    state.sweepBusy ? spinnerEl() : svgIcon('trash'),
    state.sweepBusy ? t('project.sweeping') : t('project.sweepButton')
  )
  card.append(
    el(
      'div',
      { class: 'maintenance-row' },
      el('div', { class: 'setting-text' }, el('span', { class: 'field-help' }, t('settings.sweepHelp'))),
      sweepBtn
    )
  )
  return card
}

function applyRulesResponse(response, { scope, projectId } = {}) {
  const resp = response && typeof response === 'object' ? response : {}
  const globalRules = typeof resp.globalRules === 'string' ? resp.globalRules : null
  if (globalRules !== null && state.overview && state.overview.config) {
    state.overview = {
      ...state.overview,
      config: { ...state.overview.config, globalRules }
    }
  }
  if (scope === 'global') {
    if (globalRules !== null) state.globalRulesDraft = globalRules
    state.globalRulesDirty = false
    if (globalRules !== null && state.detail && state.detail.project) {
      const rawOverride = state.detail.project.rulesOverride
      const hasOverride = Boolean(typeof rawOverride === 'string' && rawOverride.trim())
      if (!hasOverride) {
        state.detail = mergeDetailEffective(
          { ...state.detail, effectiveRules: globalRules },
          { rules: { inherited: true, hasOverride: false } }
        )
      }
    }
    return
  }
  if (scope !== 'project' || !projectId) return
  const nextProjectRules = typeof resp.projectRules === 'string' ? resp.projectRules : null
  const hasOverride = Boolean(nextProjectRules && nextProjectRules.trim())
  const effectiveRules =
    nextProjectRules !== null
      ? nextProjectRules
      : globalRules !== null
        ? globalRules
        : state.detail && state.detail.effectiveRules
  if (state.detail && state.detail.project && state.detail.project.id === projectId) {
    state.detail = mergeDetailEffective(
      { ...state.detail, project: { ...state.detail.project, rulesOverride: nextProjectRules }, effectiveRules },
      { rules: { inherited: !hasOverride, hasOverride } }
    )
  }
  if (state.overview) {
    state.overview = {
      ...state.overview,
      projects: projectsList().map((project) =>
        project && project.id === projectId
          ? {
              ...project,
              hasRulesOverride: hasOverride,
              effective: project.effective
                ? { ...project.effective, rules: { inherited: !hasOverride, hasOverride } }
                : project.effective
            }
          : project
      )
    }
  }
  if (state.selectedProjectId === projectId) {
    state.rulesProjectId = projectId
    state.rulesDraft = nextProjectRules !== null ? nextProjectRules : ''
    state.rulesDirty = false
  }
  if (!state.globalRulesDirty && globalRules !== null && globalRules !== state.globalRulesDraft) {
    state.globalRulesDraft = globalRules
  }
}

async function saveGlobalRulesDraft() {
  if (state.savingRules) return
  clearMessages()
  state.savingRules = true
  renderPreservingFocus()
  try {
    const response = await withMutation(() =>
      req('pm.saveRules', { globalRules: state.globalRulesDraft })
    )
    applyRulesResponse(response, { scope: 'global' })
    showToast(t('notice.globalRulesSaved'))
    await refreshOverviewSnapshot()
  } catch {
    // req already displayed the error banner.
  } finally {
    state.savingRules = false
    renderPreservingFocus()
  }
}

async function resetGlobalRules() {
  if (state.savingRules) return
  clearMessages()
  state.savingRules = true
  renderPreservingFocus()
  try {
    // No projectId: restore only the global defaults, leave project overrides untouched.
    const response = await withMutation(() => req('pm.resetRules', {}))
    applyRulesResponse(response, { scope: 'global' })
    showToast(t('notice.rulesRestored'))
    await refreshOverviewSnapshot()
  } catch {
    // req already displayed the error banner.
  } finally {
    state.savingRules = false
    renderPreservingFocus()
  }
}

async function removeRejectedEntry(entry) {
  const projectId = state.selectedProjectId
  const id = entry && typeof entry.id === 'string' ? entry.id : ''
  if (!projectId || !id || state.removingRejectedId) return
  clearMessages()
  state.removingRejectedId = id
  renderPreservingFocus()
  try {
    const detail = await withMutation(() =>
      req('pm.removeRejected', { ...projectRef(projectId), id })
    )
    if (state.selectedProjectId !== projectId) return
    if (detail) absorbDetail(detail)
    const title = (typeof entry.title === 'string' && entry.title) || id
    showToast(t('notice.rejectedRemoved', { title }))
    await refreshOverviewSnapshot()
  } catch {
    // req already displayed the error banner.
  } finally {
    state.removingRejectedId = null
    renderPreservingFocus()
  }
}

// ---------------------------------------------------------------------------------------------
// Global runs & usage view
// ---------------------------------------------------------------------------------------------

function runsProjectOptions(data) {
  const options = []
  const seen = new Set()
  const add = (id, name) => {
    const key = typeof id === 'string' ? id.trim() : ''
    if (!key || seen.has(key)) return
    seen.add(key)
    options.push({ value: key, label: (typeof name === 'string' && name.trim()) || key })
  }
  if (data && Array.isArray(data.byProject)) {
    for (const entry of data.byProject) {
      if (!entry || typeof entry !== 'object') continue
      add(entry.projectId, entry.projectName)
    }
  }
  if (state.runs.projectId && !seen.has(state.runs.projectId)) {
    let name = ''
    const summary = projectsList().find((project) => project && project.id === state.runs.projectId)
    if (summary) name = projectOptionLabel(summary)
    if (!name && data && Array.isArray(data.runs)) {
      const match = data.runs.find((run) => run && run.projectId === state.runs.projectId)
      if (match) name = match.projectName || ''
    }
    add(state.runs.projectId, name)
  }
  return options
}

function toggleRunExpanded(runId) {
  if (!runId) return
  state.expandedRunId = state.expandedRunId === runId ? null : runId
  renderPreservingFocus()
}

function buildRunCard(run) {
  const source = run && typeof run === 'object' ? run : {}
  const runId = typeof source.id === 'string' ? source.id : ''
  const expanded = Boolean(runId && state.expandedRunId === runId)
  const projectName =
    typeof source.projectName === 'string' && source.projectName.trim()
      ? source.projectName.trim()
      : typeof source.projectId === 'string'
        ? source.projectId
        : t('common.untitled')
  const trigger = typeof source.trigger === 'string' ? source.trigger : ''
  const status = typeof source.status === 'string' ? source.status : ''
  const ranAt = formatDateTime(source.ranAt) || '—'
  const chevron = svgIcon('chevron-right', 14)
  if (expanded) chevron.style.transform = 'rotate(90deg)'
  const toggle = el(
    'button',
    {
      type: 'button',
      class: 'btn-text run-card-toggle',
      'aria-expanded': String(expanded),
      disabled: !runId,
      onclick: () => toggleRunExpanded(runId)
    },
    chevron,
    expanded ? t('runs.collapse') : t('runs.expand')
  )
  const card = el(
    'article',
    {
      class: cx('run-card', expanded && 'is-open'),
      'data-run-id': source.id || null,
      'data-status': status || null
    },
    el(
      'div',
      { class: 'run-card-head' },
      el('span', { class: 'run-project', title: projectName }, projectName),
      el('span', { class: 'run-trigger-badge' }, runTriggerLabel(state.locale, trigger)),
      source.auditExisting === true
        ? el('span', { class: 'badge' }, t('runs.auditBadge'))
        : null,
      el('span', { class: 'run-time' }, ranAt)
    ),
    el(
      'div',
      { class: 'run-card-meta' },
      el(
        'span',
        { class: cx('run-status-badge', status && `is-${status}`) },
        runStatusLabel(state.locale, status)
      ),
      el('span', { class: 'run-model' }, runModelText(state.locale, source)),
      el('span', { class: 'run-duration' }, formatDurationMs(source.durationMs))
    ),
    el(
      'div',
      { class: 'run-card-bottom' },
      el('span', {}, runTokenText(state.locale, source)),
      el('span', {}, runCountsText(state.locale, source)),
      toggle
    )
  )
  const errorRaw = typeof source.error === 'string' ? source.error.trim() : ''
  if (errorRaw) {
    const clipped = errorRaw.length > 300 ? `${errorRaw.slice(0, 300)}…` : errorRaw
    card.append(
      el(
        'p',
        { class: 'run-card-error' },
        t('runs.errorReason', { error: localizeErrorMessage(state.locale, clipped) })
      )
    )
  } else if (status === 'error') {
    card.append(
      el(
        'p',
        { class: 'run-card-error' },
        t('runs.errorReason', { error: runStatusLabel(state.locale, status) })
      )
    )
  }
  if (expanded) {
    const summaryRaw = typeof source.summary === 'string' ? source.summary : ''
    const summary = localizeRunSummary(state.locale, summaryRaw)
    const rows = runDetailRows(state.locale, source)
    card.append(
      el(
        'div',
        { class: 'run-card-details' },
        el(
          'div',
          { class: 'run-detail-block' },
          el('span', { class: 'field-label' }, t('runs.detail.summary')),
          el('p', { class: 'run-detail-summary' }, summary || t('consolidate.noSummary'))
        ),
        el(
          'div',
          { class: 'run-detail-grid' },
          ...rows.map((row) =>
            el(
              'div',
              { class: 'run-detail-row', 'data-detail': row.key },
              el('span', { class: 'run-detail-label' }, row.label),
              el(
                'span',
                { class: cx('run-detail-value', row.key === 'commit' && 'is-mono') },
                row.value
              )
            )
          )
        )
      )
    )
  }
  return card
}

function renderRunsView() {
  if (typeof document === 'undefined') return
  const host = $id('view-runs')
  if (!host) return
  const wrap = el('div', { class: 'runs-view' })

  const rangeRow = el('div', {
    id: 'runs-range-row',
    class: 'runs-range-row',
    role: 'group',
    'aria-label': t('runs.title')
  })
  for (const range of RUN_RANGES) {
    const active = state.runs.range === range
    rangeRow.append(
      el(
        'button',
        {
          type: 'button',
          id: `runs-range-${range}`,
          class: cx('pill', active && 'is-active'),
          'data-range': range,
          'aria-pressed': String(active),
          onclick: () => {
            if (state.runs.range === range) return
            state.runs.range = range
            void loadRuns()
          }
        },
        runRangeLabel(state.locale, range)
      )
    )
  }
  wrap.append(rangeRow)

  const data = state.runsData
  if (!data) {
    if (state.runsLoading || !state.runsError) {
      wrap.append(el('div', { class: 'runs-loading' }, spinnerEl(), t('runs.loading')))
    } else {
      wrap.append(
        buildEmpty({
          iconName: 'alert',
          title: t('runs.errorTitle'),
          desc: t('runs.errorDesc'),
          actions: [
            el(
              'button',
              {
                type: 'button',
                class: 'btn outline',
                onclick: () => void loadRuns({ manual: true })
              },
              svgIcon('refresh'),
              t('header.refresh')
            )
          ]
        })
      )
    }
    host.replaceChildren(wrap)
    return
  }

  if (state.runsLoading) {
    wrap.append(el('div', { class: 'runs-loading' }, spinnerEl(), t('runs.loading')))
  }

  const schedule =
    data.scheduleStatus && typeof data.scheduleStatus === 'object' ? data.scheduleStatus : null
  if (schedule) {
    const on = schedule.enabled === true
    wrap.append(
      el(
        'div',
        { id: 'runs-schedule-bar', class: cx('runs-schedule-bar', on && 'is-on') },
        el('span', { class: cx('status-dot', on && 'is-on'), 'aria-hidden': 'true' }),
        el(
          'span',
          { class: 'runs-schedule-text' },
          describeGlobalScheduleStatus(state.locale, schedule, Date.now())
        ),
        el(
          'button',
          { type: 'button', class: 'link-btn', onclick: () => openGlobalSettings() },
          t('runs.schedule.openSettings')
        )
      )
    )
  }

  const metrics = formatRunMetrics(state.locale, data.summary)
  wrap.append(
    el(
      'div',
      { id: 'metrics-grid', class: 'metrics-grid' },
      ...metrics.map((metric) =>
        el(
          'div',
          { class: 'metric-card', 'data-metric': metric.key },
          el('span', { class: 'metric-label' }, metric.label),
          el('span', { class: 'metric-value' }, metric.value),
          el('span', { class: 'metric-hint' }, metric.hint || '')
        )
      )
    )
  )

  const usageRows = buildProjectUsageRows(state.locale, data.byProject)
  if (usageRows.length > 1) {
    const list = el(
      'ul',
      { class: 'usage-list', 'aria-label': t('runs.usage.heading') },
      ...usageRows.map((row) => {
        const name = row.projectName || row.projectId || t('common.untitled')
        return el(
          'li',
          { class: 'usage-row' },
          el(
            'div',
            { class: 'usage-head' },
            el('span', { class: 'usage-name', title: name }, name),
            el(
              'span',
              { class: 'usage-stats' },
              `${row.metaText} · ${t('run.tokensPart', { n: row.tokensText })}`
            )
          ),
          el(
            'div',
            { class: 'usage-bar' },
            el('div', { class: 'usage-fill', style: { width: `${row.percent}%` } })
          )
        )
      })
    )
    wrap.append(
      el(
        'section',
        { id: 'usage-card', class: 'card usage-card', 'aria-label': t('runs.usage.heading') },
        el('div', { class: 'card-head' }, el('h2', { class: 'card-title' }, t('runs.usage.heading'))),
        list
      )
    )
  }

  const filters = el('div', { id: 'runs-filters', class: 'runs-filters' })
  const projectSelect = el('select', {
    id: 'runs-filter-project',
    class: 'runs-filter-select',
    'aria-label': t('runs.filter.projectLabel'),
    onchange: (event) => {
      const value = event.currentTarget.value
      if (state.runs.projectId === value) return
      state.runs.projectId = value
      void loadRuns()
    }
  })
  projectSelect.append(el('option', { value: '' }, t('runs.filter.allProjects')))
  for (const option of runsProjectOptions(data)) {
    projectSelect.append(el('option', { value: option.value }, option.label))
  }
  projectSelect.value = state.runs.projectId || ''
  if (projectSelect.value !== (state.runs.projectId || '')) projectSelect.selectedIndex = 0
  filters.append(projectSelect)

  const triggerRow = el('div', {
    class: 'pill-row',
    role: 'group',
    'aria-label': t('runs.filter.triggerLabel')
  })
  for (const trigger of RUN_TRIGGERS) {
    const active = state.runs.trigger === trigger
    triggerRow.append(
      el(
        'button',
        {
          type: 'button',
          id: `runs-trigger-${trigger}`,
          class: cx('pill', active && 'is-active'),
          'data-trigger': trigger,
          'aria-pressed': String(active),
          onclick: () => {
            if (state.runs.trigger === trigger) return
            state.runs.trigger = trigger
            void loadRuns()
          }
        },
        runTriggerFilterLabel(state.locale, trigger)
      )
    )
  }
  filters.append(triggerRow)
  wrap.append(filters)

  wrap.append(el('h2', { class: 'card-title' }, t('runs.timelineHeading')))
  const runs = Array.isArray(data.runs) ? data.runs : []
  if (runs.length === 0) {
    wrap.append(
      buildEmpty({
        iconName: 'clock',
        title: t('runs.emptyTitle'),
        desc: t('runs.emptyDesc')
      })
    )
  } else {
    wrap.append(
      el(
        'div',
        { id: 'run-timeline', class: 'run-timeline' },
        ...runs.map((run) => buildRunCard(run))
      )
    )
  }

  host.replaceChildren(wrap)
}

async function loadRuns({ manual = false, silent = false } = {}) {
  if (!silent) clearMessages()
  const seq = ++state.runsSeq
  state.runsLoading = true
  state.runsError = ''
  if (state.view === 'runs') {
    renderShell()
    renderRunsView()
  }
  try {
    const query = buildRunsQuery({
      range: state.runs.range,
      projectId: state.runs.projectId,
      trigger: state.runs.trigger
    })
    const response = await req('pm.runs', query, { silent })
    if (seq !== state.runsSeq) return
    state.runsData = response && typeof response === 'object' ? response : null
    state.runsError = ''
  } catch (error) {
    if (seq !== state.runsSeq) return
    state.runsError = error && error.message ? error.message : t('common.error')
  } finally {
    if (seq === state.runsSeq) {
      state.runsLoading = false
      if (state.view === 'runs') renderPreservingFocus()
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Global default settings view
// ---------------------------------------------------------------------------------------------

function renderGlobalSettingsView() {
  const host = $id('view-global-settings')
  if (!host) return
  if (state.loading && !state.overview) {
    host.replaceChildren(buildEmpty({ title: t('global.loading'), loading: true }))
    return
  }
  if (!state.overview) {
    host.replaceChildren(
      buildEmpty({
        iconName: 'alert',
        title: t('global.errorTitle'),
        desc: t('global.errorDesc'),
        actions: [refreshActionButton()]
      })
    )
    return
  }
  if (!state.settings) state.settings = settingsDraftFromConfig(state.overview.config || {})
  seedGlobalRulesFromOverview(state.overview, { force: false })
  host.replaceChildren(
    el('p', { class: 'scope-note global-scope-note' }, t('global.intro')),
    buildExecutionCard(),
    buildLimitsCard(),
    buildScheduleCard(),
    buildGlobalRulesCard(),
    buildLanguageCard()
  )
  if (state.settings.mode === 'agent-cli') scheduleAutoDiscovery()
}

function scheduleAutoDiscovery() {
  if (state.discoveryStarted || state.discovering) return
  setTimeout(() => {
    if (state.view !== 'global-settings' || state.discoveryStarted || state.discovering) return
    void discoverAgents({ manual: false })
  }, 0)
}

function buildSelectControl(id, options, value, onChange) {
  const select = el('select', {
    id,
    class: 'select',
    onchange: (event) => onChange(event.currentTarget.value)
  })
  for (const option of options) {
    select.append(el('option', { value: option.value }, option.label))
  }
  select.value = value
  return select
}

function buildExecutionCard() {
  const settings = state.settings
  const mode = settings.mode === 'agent-cli' ? 'agent-cli' : 'openai-http'
  const seg = el('div', {
    class: 'segmented',
    role: 'group',
    'aria-label': t('settings.executionModeLabel')
  })
  for (const value of ['openai-http', 'agent-cli']) {
    const active = mode === value
    seg.append(
      el(
        'button',
        {
          type: 'button',
          id: `mode-${value}`,
          class: cx('seg-btn', active && 'is-active'),
          'aria-pressed': String(active),
          onclick: () => onSettingsModeChange(value)
        },
        modeLabel(state.locale, value)
      )
    )
  }
  const timeoutField = el(
    'div',
    { class: 'field' },
    el('label', { class: 'field-label', for: 'settings-timeout-seconds' }, t('settings.timeoutLabel')),
    el('input', {
      id: 'settings-timeout-seconds',
      class: 'input',
      type: 'number',
      min: String(SETTINGS_TIMEOUT_MIN_SECONDS),
      max: String(SETTINGS_TIMEOUT_MAX_SECONDS),
      step: '1',
      inputmode: 'numeric',
      value: String(timeoutMsToSeconds(settings.timeoutMs)),
      placeholder: t('settings.timeoutPlaceholder'),
      onchange: (event) => onSettingsTimeoutSecondsChange(event.currentTarget.value)
    }),
    el('p', { class: 'field-help' }, t('settings.timeoutHelp'))
  )
  return el(
    'section',
    { class: 'card settings-group', 'aria-label': t('global.executionHeading') },
    el('h2', { class: 'group-title' }, t('global.executionHeading')),
    seg,
    timeoutField,
    mode === 'agent-cli' ? buildAgentBody() : buildHttpBody()
  )
}

function buildLimitsCard() {
  const settings = state.settings
  const field = el(
    'div',
    { class: 'field' },
    el('label', { class: 'field-label', for: 'settings-max-notes' }, t('settings.maxNotesLabel')),
    el('input', {
      id: 'settings-max-notes',
      class: 'input',
      type: 'number',
      min: '0',
      max: String(MAX_MAX_NOTES),
      step: '1',
      inputmode: 'numeric',
      value: String(settings.maxNotes ?? String(DEFAULT_MAX_NOTES)),
      placeholder: '0',
      onchange: (event) => onSettingsMaxNotesChange(event.currentTarget.value)
    }),
    el('p', { class: 'field-help' }, t('settings.maxNotesHelp'))
  )
  return el(
    'section',
    { class: 'card settings-group', 'aria-label': t('global.limitsHeading') },
    el('h2', { class: 'group-title' }, t('global.limitsHeading')),
    field
  )
}

function buildHttpBody() {
  const settings = state.settings
  const config = (state.overview && state.overview.config) || {}
  const hasApiKey = Boolean(config.hasApiKey)
  const masked = typeof config.apiKeyMasked === 'string' ? config.apiKeyMasked : ''
  const probing = state.probing
  const savingKey = state.savingKey
  const keyBusyAction = state.keyBusyAction || null

  const children = []

  const baseInput = el('input', {
    id: 'settings-base-url',
    class: 'input',
    type: 'text',
    value: settings.baseUrl || '',
    placeholder: t('settings.baseUrlPlaceholder'),
    autocomplete: 'off',
    spellcheck: 'false',
    oninput: (event) => onSettingsTextInput('baseUrl', event.currentTarget.value),
    onchange: (event) => onSettingsTextChange('baseUrl', event.currentTarget.value)
  })
  const probeBtn = el(
    'button',
    {
      type: 'button',
      id: 'settings-probe-btn',
      class: 'btn outline sm',
      disabled: probing,
      onclick: () => void probeModels()
    },
    probing ? spinnerEl() : svgIcon('sparkles'),
    probing ? t('settings.probing') : t('settings.probeButton')
  )
  children.push(
    el(
      'div',
      { class: 'field' },
      el('label', { class: 'field-label', for: 'settings-base-url' }, t('settings.baseUrlLabel')),
      el('div', { class: 'field-with-action' }, baseInput, probeBtn)
    )
  )

  if (state.probeResult) {
    const probe = state.probeResult
    const models = uniqueModels(probe.models)
    if (probe.error) {
      children.push(
        el(
          'p',
          { class: 'probe-note is-error' },
          localizeErrorMessage(state.locale, probe.error) || t('probe.noModelsDesc')
        )
      )
    } else if (models.length === 0) {
      children.push(el('p', { class: 'probe-note' }, t('probe.noModelsDesc')))
    } else {
      children.push(el('p', { class: 'probe-note' }, tp('probe.found', models.length, { n: models.length })))
    }
  }

  const probedModels = uniqueModels([
    ...(state.probeResult && Array.isArray(state.probeResult.models) ? state.probeResult.models : []),
    ...(settings.model ? [settings.model] : [])
  ])
  const modelDatalist = el(
    'datalist',
    { id: 'probed-models' },
    ...probedModels.map((model) => el('option', { value: model }, model))
  )
  children.push(
    el(
      'div',
      { class: 'field' },
      el('label', { class: 'field-label', for: 'settings-model' }, t('settings.modelLabel')),
      el('input', {
        id: 'settings-model',
        class: 'input',
        type: 'text',
        list: 'probed-models',
        value: settings.model || '',
        placeholder: t('settings.modelPlaceholder'),
        autocomplete: 'off',
        spellcheck: 'false',
        oninput: (event) => onSettingsTextInput('model', event.currentTarget.value),
        onchange: (event) => onSettingsTextChange('model', event.currentTarget.value)
      }),
      modelDatalist
    )
  )

  let saveKeyBtn = null
  const syncSaveKeyButton = () => {
    if (saveKeyBtn) saveKeyBtn.disabled = !state.apiKeyDraft.trim() || state.savingKey
  }
  const keyInput = el('input', {
    id: 'settings-api-key',
    class: 'input',
    type: 'password',
    value: state.apiKeyDraft || '',
    placeholder: hasApiKey ? t('settings.apiKeyPlaceholderNew') : t('settings.apiKeyPlaceholderEmpty'),
    autocomplete: 'new-password',
    spellcheck: 'false',
    'aria-label': t('settings.apiKeyLabel'),
    oninput: (event) => {
      state.apiKeyDraft = event.currentTarget.value
      syncSaveKeyButton()
    }
  })
  saveKeyBtn = el(
    'button',
    {
      type: 'button',
      id: 'settings-save-key-btn',
      class: 'btn outline sm',
      disabled: !(state.apiKeyDraft || '').trim() || savingKey,
      onclick: () => void saveApiKey()
    },
    savingKey && keyBusyAction === 'save' ? spinnerEl() : svgIcon('key'),
    t('settings.saveApiKey')
  )
  const keyActions = el('div', { class: 'inline-row api-key-actions' }, saveKeyBtn)
  if (hasApiKey) {
    keyActions.append(
      el(
        'button',
        {
          type: 'button',
          id: 'settings-clear-key-btn',
          class: 'btn ghost sm',
          disabled: savingKey,
          onclick: () => void clearApiKey()
        },
        savingKey && keyBusyAction === 'clear' ? spinnerEl() : svgIcon('trash'),
        t('settings.clearApiKey')
      )
    )
  }
  children.push(
    el(
      'div',
      { class: 'api-key-block' },
      el(
        'div',
        { class: 'key-row' },
        el('span', { class: 'field-label' }, t('settings.apiKeyLabel')),
        el(
          'span',
          { class: 'key-masked' },
          hasApiKey ? t('settings.savedKey', { masked: masked || '••••••••' }) : t('settings.noApiKey')
        )
      ),
      keyInput,
      keyActions,
      el('p', { class: 'field-help' }, t('settings.apiKeyHelp'))
    )
  )

  return el('div', { class: 'engine-body' }, ...children)
}

function buildAgentBody() {
  const settings = state.settings
  const agents = availableAgents()
  const currentAgent = typeof settings.agent === 'string' ? settings.agent.trim() : ''
  const agentOptions = agents.map((agent) => ({
    value: agent.id,
    label: formatAgentInstallLabel(state.locale, agent.id, agent.installed === true) || agent.id
  }))
  if (currentAgent && !agentOptions.some((option) => option.value === currentAgent)) {
    agentOptions.push({
      value: currentAgent,
      label: t('agent.agentConfigured', { id: currentAgent })
    })
  }
  const agentSelect = el('select', {
    id: 'settings-agent',
    class: 'select',
    disabled: agents.length === 0,
    onchange: (event) => {
      const value = event.currentTarget.value
      if (!value) return
      onSettingsTextChange('agent', value)
    }
  })
  agentSelect.append(el('option', { value: '', disabled: true }, t('agent.agentPlaceholder')))
  for (const option of agentOptions) {
    agentSelect.append(el('option', { value: option.value }, option.label))
  }
  agentSelect.value = currentAgent
  if (agentSelect.value !== currentAgent) agentSelect.selectedIndex = 0

  const children = [
    el(
      'div',
      { class: 'field' },
      el('label', { class: 'field-label', for: 'settings-agent' }, t('agent.agentLabel')),
      agentSelect
    )
  ]

  if (agents.length === 0) {
    children.push(
      el('div', { class: 'empty-inline' }, `${t('agent.noCompatible')} ${t('agent.notInstalledHint')}`)
    )
  }

  const agentModels = modelsForAgent(state.agentDiscovery, currentAgent)
  const modelDatalist = el(
    'datalist',
    { id: 'agent-models' },
    ...agentModels.map((model) => el('option', { value: model }, model))
  )
  children.push(
    el(
      'div',
      { class: 'field' },
      el('label', { class: 'field-label', for: 'settings-agent-model' }, t('agent.modelLabel')),
      el('input', {
        id: 'settings-agent-model',
        class: 'input',
        type: 'text',
        list: 'agent-models',
        value: settings.model || '',
        placeholder: t('agent.modelInputPlaceholder'),
        autocomplete: 'off',
        spellcheck: 'false',
        oninput: (event) => onSettingsTextInput('model', event.currentTarget.value),
        onchange: (event) => onSettingsTextChange('model', event.currentTarget.value)
      }),
      modelDatalist,
      state.agentDiscovery && agentModels.length === 0
        ? el('span', { class: 'field-help' }, t('agent.noModels'))
        : null
    )
  )

  let statusText = ''
  if (state.discovering) {
    statusText = t('agent.discovering')
  } else if (state.agentDiscovery) {
    const discovery = state.agentDiscovery
    const agentCount = Array.isArray(discovery.agents) ? discovery.agents.length : 0
    const modelCount = (Array.isArray(discovery.models) ? discovery.models : []).reduce(
      (sum, group) => sum + (group && Array.isArray(group.models) ? group.models.length : 0),
      0
    )
    statusText = t('agent.discoveredSummary', { agents: agentCount, models: modelCount })
    const date = formatDateTime(discovery.discoveredAt)
    if (date) statusText = `${statusText} · ${t('agent.discoveredAt', { date })}`
  }

  const refreshAgentsBtn = el(
    'button',
    {
      type: 'button',
      id: 'settings-refresh-agents',
      class: 'btn outline sm',
      disabled: state.discovering,
      onclick: () => void discoverAgents({ manual: true })
    },
    state.discovering ? spinnerEl() : svgIcon('refresh'),
    state.discovering ? t('agent.discovering') : t('agent.refreshButton')
  )
  children.push(
    el(
      'div',
      { class: 'row-between' },
      el('span', { class: 'field-help' }, statusText),
      refreshAgentsBtn
    )
  )

  const errors =
    state.agentDiscovery && Array.isArray(state.agentDiscovery.errors) ? state.agentDiscovery.errors : []
  if (errors.length > 0) {
    const joined = errors
      .map((error) => localizeErrorMessage(state.locale, error))
      .filter(Boolean)
      .join(' · ')
    if (joined) {
      children.push(el('p', { class: 'probe-note is-error' }, `${t('agent.issuesTitle')}: ${joined}`))
    }
  }

  return el('div', { class: 'engine-body' }, ...children)
}

function buildScheduleCard() {
  const settings = state.settings
  const summaryState = {
    enabled: Boolean(settings.scheduleEnabled),
    frequency: settings.frequency,
    timeOfDay: settings.timeOfDay,
    weekday: Number(settings.weekday),
    missedRunPolicy: settings.missedRunPolicy
  }
  const summary = el(
    'div',
    { class: cx('schedule-summary', settings.scheduleEnabled && 'is-on') },
    el('span', { class: 'status-dot', 'aria-hidden': 'true' }),
    el('span', {}, describeScheduleWithNext(state.locale, summaryState, Date.now()))
  )

  const enableRow = el(
    'div',
    { class: 'setting-row' },
    el(
      'div',
      { class: 'setting-text' },
      el('span', { class: 'setting-label' }, t('settings.scheduleEnable'))
    ),
    el(
      'label',
      { class: 'switch', title: t('settings.scheduleEnable') },
      el('input', {
        id: 'settings-schedule-enabled',
        type: 'checkbox',
        checked: Boolean(settings.scheduleEnabled),
        'aria-label': t('settings.scheduleEnable'),
        onchange: (event) => onScheduleToggle(event.currentTarget.checked)
      }),
      el('span', { class: 'switch-track', 'aria-hidden': 'true' })
    )
  )

  const gridChildren = [
    el(
      'div',
      { class: 'field' },
      el('label', { class: 'field-label', for: 'settings-frequency' }, t('settings.frequencyLabel')),
      buildSelectControl(
        'settings-frequency',
        FREQUENCIES.map((value) => ({ value, label: frequencyLabel(state.locale, value) })),
        settings.frequency,
        (value) => onScheduleFieldChange('frequency', value)
      )
    ),
    el(
      'div',
      { class: 'field' },
      el('label', { class: 'field-label', for: 'settings-time-of-day' }, t('settings.timeOfDayLabel')),
      el('input', {
        id: 'settings-time-of-day',
        class: 'input',
        type: 'time',
        value: settings.timeOfDay || '',
        'aria-label': t('settings.timeOfDayLabel'),
        onchange: (event) => onScheduleTimeChange(event.currentTarget.value)
      })
    )
  ]

  if (settings.frequency === 'weekly') {
    gridChildren.push(
      el(
        'div',
        { class: 'field' },
        el('label', { class: 'field-label', for: 'settings-weekday' }, t('settings.weekdayLabel')),
        buildSelectControl(
          'settings-weekday',
          WEEKDAYS.map((day) => ({ value: String(day), label: weekdayLabel(state.locale, day) })),
          String(settings.weekday ?? '0'),
          (value) => onScheduleFieldChange('weekday', value)
        ),
        el('span', { class: 'field-help' }, t('settings.weekdayHelp'))
      )
    )
  }

  gridChildren.push(
    el(
      'div',
      { class: cx('field', settings.frequency !== 'weekly' && 'span-2') },
      el(
        'label',
        { class: 'field-label', for: 'settings-missed-policy' },
        t('settings.missedPolicyLabel')
      ),
      buildSelectControl(
        'settings-missed-policy',
        MISSED_POLICIES.map((value) => ({ value, label: missedPolicyLabel(state.locale, value) })),
        settings.missedRunPolicy,
        (value) => onScheduleFieldChange('missedRunPolicy', value)
      )
    )
  )

  const realtimeBlock = buildRealtimeBlock({
    idPrefix: 'settings-realtime',
    enabled: settings.realtimeEnabled === true,
    minItems: settings.realtimeMinItems,
    idleMinutes: settings.realtimeIdleMinutes,
    cooldownMinutes: settings.realtimeCooldownMinutes,
    disabled: Boolean(state.savingSettings),
    onToggle: onRealtimeToggle,
    onNumberChange: onRealtimeFieldChange
  })

  return el(
    'section',
    { class: 'card settings-group', 'aria-label': t('global.scheduleHeading') },
    el('h2', { class: 'group-title' }, t('global.scheduleHeading')),
    summary,
    enableRow,
    el('div', { class: 'schedule-grid' }, ...gridChildren),
    realtimeBlock
  )
}

function buildGlobalRulesCard() {
  const saving = state.savingRules
  const textarea = el(
    'textarea',
    {
      id: 'rules-editor',
      class: 'rules-editor',
      spellcheck: 'false',
      'aria-label': t('rules.globalLabel'),
      disabled: saving,
      oninput: (event) => {
        state.globalRulesDraft = event.currentTarget.value
        state.globalRulesDirty = true
      }
    },
    state.globalRulesDraft || ''
  )
  const resetBtn = el(
    'button',
    {
      type: 'button',
      id: 'btn-rules-reset',
      class: 'btn-text',
      disabled: saving,
      onclick: () => void resetGlobalRules()
    },
    svgIcon('rotate'),
    t('rules.resetDefault')
  )
  const saveBtn = el(
    'button',
    {
      type: 'button',
      id: 'btn-rules-save',
      class: 'btn primary',
      disabled: saving,
      onclick: () => void saveGlobalRulesDraft()
    },
    saving ? spinnerEl() : svgIcon('check'),
    saving ? t('rules.saving') : t('rules.save')
  )
  return el(
    'section',
    { class: 'card rules-card', 'aria-label': t('global.rulesHeading') },
    el('div', { class: 'card-head' }, el('h2', { class: 'card-title' }, t('global.rulesHeading'))),
    el('p', { class: 'rules-help' }, t('rules.globalHelp')),
    textarea,
    el('div', { class: 'rules-actions' }, resetBtn, saveBtn)
  )
}

function buildLanguageCard() {
  const seg = el('div', {
    class: 'segmented',
    role: 'group',
    'aria-label': t('settings.languageLabel')
  })
  for (const value of LANGUAGE_SETTINGS) {
    const active = state.localeSetting === value
    seg.append(
      el(
        'button',
        {
          type: 'button',
          id: `lang-${value}`,
          class: cx('seg-btn', active && 'is-active'),
          'aria-pressed': String(active),
          onclick: () => void changeLanguageSetting(value)
        },
        t(`language.${value}`)
      )
    )
  }
  return el(
    'section',
    { class: 'card settings-group', 'aria-label': t('global.languageHeading') },
    el('h2', { class: 'group-title' }, t('global.languageHeading')),
    seg,
    el('p', { class: 'field-help language-help' }, t('settings.languageHelp'))
  )
}

// ---------------------------------------------------------------------------------------------
// Settings handlers
// ---------------------------------------------------------------------------------------------

function onSettingsModeChange(mode) {
  if (!state.settings || (mode !== 'openai-http' && mode !== 'agent-cli')) return
  if (state.settings.mode === mode) return
  clearMessages()
  state.settings.mode = mode
  state.settingsDirty = true
  renderPreservingFocus()
  if (mode === 'agent-cli') {
    // If discovery already ran earlier (e.g. when entering Settings in HTTP mode), pick the
    // first installed agent now so switching to CLI mode starts with a usable selection.
    const installed = availableAgents()
    if (!state.settings.agent.trim() && installed.length > 0) {
      state.settings.agent = installed[0].id
      renderPreservingFocus()
    }
    if (!state.discoveryStarted && !state.discovering) {
      void discoverAgents({ manual: false })
    }
  }
  void persistSettings()
}

function onSettingsTextInput(field, value) {
  if (!state.settings) return
  state.settings[field] = value
  state.settingsDirty = true
}

function onSettingsTextChange(field, value) {
  if (!state.settings) return
  clearMessages()
  state.settings[field] = value
  state.settingsDirty = true
  void persistSettings()
}

function onSettingsTimeoutSecondsChange(rawValue) {
  if (!state.settings) return
  clearMessages()
  const ms = timeoutSecondsToMs(rawValue)
  if (ms === null) {
    showError(t('settings.timeoutError'))
    const input = $id('settings-timeout-seconds')
    if (input) input.value = String(timeoutMsToSeconds(state.settings.timeoutMs))
    return
  }
  state.settings.timeoutMs = String(ms)
  state.settingsDirty = true
  renderPreservingFocus()
  void persistSettings()
}

function onSettingsMaxNotesChange(rawValue) {
  if (!state.settings) return
  clearMessages()
  const parsed = parseMaxNotesInput(rawValue)
  if (parsed === null) {
    showError(t('settings.maxNotesError'))
    const input = $id('settings-max-notes')
    if (input) input.value = String(state.settings.maxNotes ?? String(DEFAULT_MAX_NOTES))
    return
  }
  state.settings.maxNotes = String(parsed)
  state.settingsDirty = true
  renderPreservingFocus()
  void persistSettings()
}

function onRealtimeToggle(checked) {
  if (!state.settings) return
  clearMessages()
  state.settings.realtimeEnabled = Boolean(checked)
  state.settingsDirty = true
  renderPreservingFocus()
  void persistSettings()
}

function onRealtimeFieldChange(field, rawValue, input) {
  if (!state.settings) return
  const value = normalizeRealtimeDraftField(state.settings, field, rawValue)
  if (value === null) return
  clearMessages()
  state.settings[field] = String(value)
  state.settingsDirty = true
  if (input) input.value = String(value)
  renderPreservingFocus()
  void persistSettings()
}

function onScheduleToggle(checked) {
  if (!state.settings) return
  clearMessages()
  state.settings.scheduleEnabled = Boolean(checked)
  state.settingsDirty = true
  renderPreservingFocus()
  void persistSettings()
}

function onScheduleFieldChange(field, value) {
  if (!state.settings) return
  let next = value
  if (field === 'frequency' && !FREQUENCIES.includes(value)) return
  if (field === 'missedRunPolicy' && !MISSED_POLICIES.includes(value)) return
  if (field === 'weekday') {
    const day = Number(value)
    if (!Number.isInteger(day) || day < 0 || day > 6) return
    next = String(day)
  }
  clearMessages()
  state.settings[field] = next
  state.settingsDirty = true
  renderPreservingFocus()
  void persistSettings()
}

function onScheduleTimeChange(rawValue) {
  if (!state.settings) return
  const value = typeof rawValue === 'string' ? rawValue.trim() : ''
  if (!isValidTimeOfDay(value)) {
    showError(t('settings.timeOfDayError'))
    const input = $id('settings-time-of-day')
    if (input) input.value = state.settings.timeOfDay || ''
    return
  }
  clearMessages()
  state.settings.timeOfDay = value
  state.settingsDirty = true
  renderPreservingFocus()
  void persistSettings()
}

async function persistSettings({ silent = false } = {}) {
  if (!state.settings || !state.overview) return
  if (settingsSaveRunning) {
    settingsSaveAgain = true
    return
  }
  settingsSaveRunning = true
  let saved = false
  let failed = false
  try {
    do {
      settingsSaveAgain = false
      const payload = buildSettingsPayload(state.settings)
      state.savingSettings = true
      state.settingsDirty = true
      try {
        const overview = await withMutation(() => req('pm.saveGlobalSettings', payload))
        state.overview = overview
        saved = true
        const latest = buildSettingsPayload(state.settings)
        if (JSON.stringify(latest) === JSON.stringify(payload)) {
          state.settings = settingsDraftFromConfig((overview && overview.config) || {})
          state.settingsDirty = false
        } else {
          settingsSaveAgain = true
        }
      } catch {
        settingsSaveAgain = false
        failed = true
        // Align the draft with the backend so the UI never drifts from persisted state.
        try {
          const fresh = await req(
            'pm.overview',
            state.selectedProjectId ? { projectId: state.selectedProjectId } : undefined,
            { silent: true }
          )
          state.overview = fresh
          state.settings = settingsDraftFromConfig((fresh && fresh.config) || {})
          state.settingsDirty = false
        } catch {
          // Keep the local draft if the recovery refresh also fails.
        }
        break
      }
    } while (settingsSaveAgain)
    if (saved && !failed && !silent) showToast(t('notice.settingsSaved'))
  } finally {
    settingsSaveRunning = false
    state.savingSettings = false
    if (state.pendingRefresh && state.mutating === 0 && !state.refreshing) {
      state.pendingRefresh = false
      schedulePmRefresh(60)
    }
    renderPreservingFocus()
  }
}

async function probeModels() {
  if (!state.settings || state.probing) return
  clearMessages()
  state.probing = true
  renderPreservingFocus()
  const payload = { baseUrl: state.settings.baseUrl }
  const keyDraft = (state.apiKeyDraft || '').trim()
  if (keyDraft) payload.apiKey = keyDraft
  try {
    const response = await req('pm.probeModels', payload)
    state.probeResult = response && typeof response === 'object' ? response : null
    const models = uniqueModels(response && response.models)
    let changed = false
    if (
      response &&
      typeof response.baseUrl === 'string' &&
      response.baseUrl &&
      !state.settings.baseUrl.trim()
    ) {
      state.settings.baseUrl = response.baseUrl
      changed = true
    }
    if (!state.settings.model.trim() && models.length > 0) {
      state.settings.model = models[0]
      changed = true
    }
    if (response && !response.error && models.length > 0) {
      showToast(t('notice.modelsFound', { n: models.length }))
    }
    if (changed) {
      state.settingsDirty = true
      void persistSettings({ silent: true })
    }
  } catch {
    // req already displayed the error banner.
  } finally {
    state.probing = false
    renderPreservingFocus()
  }
}

async function saveApiKey() {
  const apiKey = (state.apiKeyDraft || '').trim()
  if (!apiKey || state.savingKey) return
  clearMessages()
  state.savingKey = true
  state.keyBusyAction = 'save'
  renderPreservingFocus()
  try {
    const overview = await withMutation(() => req('pm.setApiKey', { apiKey }))
    state.overview = overview
    state.apiKeyDraft = ''
    showToast(t('notice.apiKeySaved'))
  } catch {
    // Never surface the typed key; req already localized/redacted the error message.
    if (state.error && (state.error.includes(apiKey) || (state.apiKeyDraft && state.error.includes(state.apiKeyDraft)))) {
      showError(t('common.error'))
    }
  } finally {
    state.savingKey = false
    state.keyBusyAction = null
    renderPreservingFocus()
  }
}

async function clearApiKey() {
  if (state.savingKey) return
  clearMessages()
  state.savingKey = true
  state.keyBusyAction = 'clear'
  renderPreservingFocus()
  try {
    const overview = await withMutation(() => req('pm.clearApiKey'))
    state.overview = overview
    state.apiKeyDraft = ''
    showToast(t('notice.apiKeyCleared'))
  } catch {
    // req already displayed the error banner.
  } finally {
    state.savingKey = false
    state.keyBusyAction = null
    renderPreservingFocus()
  }
}

async function discoverAgents({ manual = false } = {}) {
  if (state.discovering) return
  if (manual) clearMessages()
  state.discovering = true
  state.discoveryStarted = true
  if (state.view === 'global-settings') renderPreservingFocus()
  let shouldAutoSave = false
  try {
    const response = await req('pm.discoverAgents', undefined, { silent: !manual })
    state.agentDiscovery = filterAgentDiscovery(response)
    const discovery = state.agentDiscovery
    if (manual) {
      const agentCount = discovery.agents.length
      const installedCount = discovery.agents.filter((agent) => agent && agent.installed === true).length
      const modelCount = discovery.models.reduce(
        (sum, group) => sum + (group && Array.isArray(group.models) ? group.models.length : 0),
        0
      )
      showToast(
        t('notice.agentsFound', {
          n: agentCount,
          installed: installedCount,
          models: modelCount
        })
      )
    }
    const installed = availableAgents()
    if (
      state.settings &&
      state.settings.mode === 'agent-cli' &&
      !state.settings.agent.trim() &&
      installed.length > 0
    ) {
      state.settings.agent = installed[0].id
      state.settingsDirty = true
      shouldAutoSave = true
    }
  } catch {
    // Background discovery stays quiet; manual failures go through req's error banner.
  } finally {
    state.discovering = false
    if (state.view === 'global-settings') renderPreservingFocus()
  }
  if (shouldAutoSave) void persistSettings({ silent: true })
}

async function sweepExpired() {
  const projectId = state.selectedProjectId
  if (!projectId || state.sweepBusy) return
  clearMessages()
  state.sweepBusy = true
  renderPreservingFocus()
  try {
    const response = await withMutation(() => req('pm.sweep', { ...projectRef(projectId) }))
    if (state.selectedProjectId !== projectId) return
    if (response && response.detail) absorbDetail(response.detail)
    state.diff = null
    const removed = response && Array.isArray(response.removed) ? response.removed.length : 0
    showToast(t('notice.projectSweepDone', { n: removed }))
    await refreshOverviewSnapshot()
  } catch {
    // req already displayed the error banner.
  } finally {
    state.sweepBusy = false
    renderPreservingFocus()
  }
}

// ---------------------------------------------------------------------------------------------
// Project selection & topbar enable toggle
// ---------------------------------------------------------------------------------------------

async function onProjectChange(projectId) {
  if (!projectId) {
    renderTopbar()
    return
  }
  if (projectId === state.selectedProjectId) return
  const known = projectsList().some((project) => project && project.id === projectId)
  if (!known) {
    renderTopbar()
    return
  }
  const prevId = state.selectedProjectId
  const prevDetail = state.detail
  clearMessages()
  const seq = ++state.refreshSeq
  state.selectedProjectId = projectId
  state.detail = null
  state.detailLoading = true
  state.detailError = ''
  resetProjectScopedState()
  if (state.overview) state.overview = { ...state.overview, selectedProjectId: projectId }
  renderPreservingFocus()
  refreshSearchIfActive({ immediate: true })
  try {
    const detail = await req('pm.getProject', projectRef(projectId))
    if (seq !== state.refreshSeq || state.selectedProjectId !== projectId) return
    absorbDetail(detail, { skipSearchRefresh: true })
  } catch {
    if (seq === state.refreshSeq && state.selectedProjectId === projectId) {
      state.detailLoading = false
      state.selectedProjectId = prevId
      state.detail = prevDetail && prevDetail.project && prevDetail.project.id === prevId ? prevDetail : null
      if (state.overview) state.overview = { ...state.overview, selectedProjectId: prevId }
      if (state.detail) {
        syncOverrideDraftsFromDetail(state.detail, { force: true })
      }
      resetSearchState({ resetIncludeExpired: true })
      refreshSearchIfActive({ immediate: true })
    }
  } finally {
    if (seq === state.refreshSeq && state.selectedProjectId === projectId) state.detailLoading = false
    renderPreservingFocus()
  }
}

async function onToggleProjectEnabled(checked) {
  const projectId = state.selectedProjectId
  const detail = currentDetail()
  if (!projectId || !detail || state.projectEnableBusy) {
    renderTopbar()
    return
  }
  const previous = Boolean(detail.project && detail.project.enabled)
  const projectName = (detail.project && detail.project.name) || ''
  const focusInfo = captureFocusInfo()
  clearMessages()
  state.projectEnableBusy = true
  state.detail = {
    ...state.detail,
    project: { ...state.detail.project, enabled: Boolean(checked) }
  }
  render()
  try {
    const response = await withMutation(() =>
      req('pm.saveProjectSettings', { ...projectRef(projectId), patch: { enabled: Boolean(checked) } })
    )
    if (state.selectedProjectId !== projectId) return
    if (response) absorbDetail(response)
    if (state.overview) {
      const name = (response && response.project && response.project.name) || projectName || t('common.thisProject')
      state.overview = {
        ...state.overview,
        projects: projectsList().map((project) =>
          project && project.id === projectId ? { ...project, enabled: Boolean(checked) } : project
        )
      }
      showToast(t(checked ? 'notice.projectEnabled' : 'notice.projectDisabled', { name }))
    }
  } catch {
    if (state.selectedProjectId === projectId && state.detail && state.detail.project) {
      state.detail = {
        ...state.detail,
        project: { ...state.detail.project, enabled: previous }
      }
    }
  } finally {
    state.projectEnableBusy = false
    render()
    restoreFocusInfo(focusInfo)
  }
}

// ---------------------------------------------------------------------------------------------
// Static shell event bindings & boot
// ---------------------------------------------------------------------------------------------

function bindStaticListeners() {
  if (typeof document === 'undefined') return
  const tabs = $id('tabs')
  if (tabs) {
    tabs.addEventListener('click', (event) => {
      const target =
        event.target && typeof event.target.closest === 'function'
          ? event.target.closest('.tab[data-tab]')
          : null
      if (!target) return
      if (state.view !== 'project') return
      const tab = target.getAttribute('data-tab')
      if (!tab || !TABS.includes(tab) || state.tab === tab) return
      if (tab !== 'memories') resetNoteBatchState()
      state.tab = tab
      render()
    })
  }
  const newBtn = $id('btn-new-memory')
  if (newBtn) newBtn.addEventListener('click', openNewMemoryFromHeader)
  const openRunsBtn = $id('btn-open-runs')
  if (openRunsBtn) openRunsBtn.addEventListener('click', () => openRunsView())
  const openGlobalBtn = $id('btn-open-global')
  if (openGlobalBtn) openGlobalBtn.addEventListener('click', () => openGlobalSettings())
  const backBtn = $id('btn-back-project')
  if (backBtn) backBtn.addEventListener('click', () => goBackToProject())
  const globalRefreshBtn = $id('btn-global-refresh')
  if (globalRefreshBtn) {
    globalRefreshBtn.addEventListener('click', () => {
      clearMessages()
      void loadRuns({ manual: true })
    })
  }
  const refreshBtn = $id('btn-refresh')
  if (refreshBtn) refreshBtn.addEventListener('click', () => void handleRefreshClick())
  const select = $id('project-select')
  if (select) select.addEventListener('change', () => void onProjectChange(select.value))
  const enable = $id('project-enable')
  if (enable) enable.addEventListener('change', () => void onToggleProjectEnabled(enable.checked))
  const errorDismiss = $id('error-dismiss')
  if (errorDismiss) errorDismiss.addEventListener('click', clearError)
  const noticeDismiss = $id('notice-dismiss')
  if (noticeDismiss) noticeDismiss.addEventListener('click', clearNotice)
  const toast = $id('toast')
  if (toast) toast.addEventListener('click', hideToast)
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('scroll', updateTopbarScroll, { passive: true })
  }
  updateTopbarScroll()
}

async function boot() {
  if (booted) return
  booted = true
  initTheme()
  bindStaticListeners()
  try {
    state.localeSetting = await loadStoredLanguageSetting()
  } catch {
    state.localeSetting = 'auto'
  }
  state.locale = computeLocale()
  applyDocumentLocale()
  render()
  if (!hostApi()) {
    state.loading = false
    state.error = t('common.overviewUnavailableDesc')
    render()
    return
  }
  bindHostEvents()
  await initialLoad()
}

if (typeof document !== 'undefined') {
  boot().catch((error) => {
    try {
      state.loading = false
      const message =
        localizeErrorMessage(state.locale, error && error.message ? error.message : String(error)) ||
        t('common.error')
      state.error = message
      render()
    } catch {
      // If the DOM itself is unavailable there is nothing else to report.
    }
  })
}
