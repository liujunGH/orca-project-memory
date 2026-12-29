// Pure logic and bilingual copy for the Project Memory HTML panel.
// No Node imports, no DOM access, no third-party dependencies: this module can be imported
// directly by the browser panel (as ESM) and by Node tests.

// ---------------------------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------------------------

export const CATEGORIES = ['reference', 'convention', 'temp']
export const CATEGORY_FILTERS = ['all', 'reference', 'convention', 'temp']
export const TABS = ['memories', 'consolidate', 'project']
export const VIEWS = ['project', 'runs', 'global-settings']
export const RUN_RANGES = ['today', '7d', 'all']
export const RUN_TRIGGERS = ['all', 'scheduled', 'catch-up', 'debounce', 'manual', 'preview']
export const RUN_STATUSES = ['completed', 'skipped', 'preview', 'error']
export const FREQUENCIES = ['daily', 'every-2-days', 'weekly']
export const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6]
export const MISSED_POLICIES = ['catch-up', 'skip']
export const EXECUTION_MODES = ['openai-http', 'agent-cli']
export const LANGUAGE_SETTINGS = ['auto', 'zh-CN', 'en']
export const DEFAULT_REALTIME_SCHEDULE = {
  enabled: false,
  minItems: 3,
  idleMinutes: 20,
  cooldownMinutes: 30
}
export const DEFAULT_TIMEOUT_MS = 120000
export const MIN_TIMEOUT_MS = 10000
export const MAX_TIMEOUT_MS = 7200000
export const LEGACY_DEFAULT_TIMEOUT_MS = 60000
export const SETTINGS_TIMEOUT_MIN_SECONDS = 30
export const SETTINGS_TIMEOUT_MAX_SECONDS = 7200
export const SETTINGS_TIMEOUT_DEFAULT_SECONDS = 120
export const DEFAULT_MAX_NOTES = 0
export const MIN_MAX_NOTES = 20
export const MAX_MAX_NOTES = 1000
export const SOFT_NOTE_REMINDER_THRESHOLD = 80
export const TRASH_RETENTION_DAYS = 7

// ---------------------------------------------------------------------------------------------
// Dictionaries
// ---------------------------------------------------------------------------------------------

const EN = {
  // App & header
  'app.title': 'Project Memory',
  'header.projects': '{n} project|{n} projects',
  'header.loading': 'loading',
  'header.newMemory': 'New memory',
  'header.newMemoryTooltip': 'New memory for the current project',
  'header.runs': 'Runs',
  'header.runsTooltip': 'Open async runs and token usage',
  'header.global': 'Global',
  'header.globalTooltip': 'Open global defaults',
  'header.refresh': 'Refresh',
  'header.refreshTooltip': 'Reload projects, memories and settings',
  'header.errorTitle': 'Error',
  'header.noticeTitle': 'Notice',
  'header.projectSelectLabel': 'Project',
  'header.projectSelectPlaceholder': 'Choose a project',
  'header.statusScheduled': '{n} memory · Inherited ({short})|{n} memories · Inherited ({short})',
  'header.statusManual': '{n} memory · Manual only|{n} memories · Manual only',
  'header.statusProject': '{n} memory · Project ({short})|{n} memories · Project ({short})',
  'header.scheduleToggleLabel': 'Auto sync',
  'header.scheduleToggleOn': 'Turn off auto sync for this project',
  'header.scheduleToggleOff': 'Turn on auto sync for this project',
  'header.tabsLabel': 'Project Memory sections',
  'tabs.label': 'Project Memory sections',
  'tab.memories': 'Notes',
  'tab.consolidate': 'Sync',
  'tab.rules': 'Rules',
  'tab.settings': 'Settings',
  'tab.notes': 'Notes',
  'tab.sync': 'Sync',
  'tab.project': 'Project',
  'tab.setup': 'Settings',

  // Common
  'common.loading': 'Loading…',
  'common.saving': 'Saving…',
  'common.error': 'Error',
  'common.notice': 'Notice',
  'common.cancel': 'Cancel',
  'common.confirm': 'Confirm',
  'common.close': 'Close',
  'common.save': 'Save',
  'common.retry': 'Retry',
  'common.copied': 'Copied',
  'common.copyFailed': 'Copy failed',
  'common.untitled': '(untitled)',
  'common.thisProject': 'this project',
  'common.unknownPath': 'unknown path',
  'common.notFound': 'not found',
  'common.notSet': 'Not set',
  'common.expand': 'Expand',
  'common.collapse': 'Collapse',
  'common.loadingOverview': 'Loading project overview',
  'common.loadingProjectDetails': 'Loading project details',
  'common.loadingSettings': 'Loading settings',
  'common.overviewUnavailableTitle': 'Project memory unavailable',
  'common.overviewUnavailableDesc': 'The project overview could not be loaded. Press Refresh to try again.',
  'common.projectDetailsUnavailableTitle': 'Project details unavailable',
  'common.projectDetailsUnavailableDesc': 'The selected project could not be loaded. Press Refresh to try again.',
  'common.noProjectsTitle': 'No projects yet',
  'common.noProjectsDesc': 'Open a project in Orca, then press Refresh to manage its memories.',
  'common.noMemoriesTitle': 'No memories yet',
  'common.noMemoriesDesc':
    'Add one manually with New memory, or run Consolidate to extract memories from recent work.',
  'common.noMatchingTitle': 'No matching memories',
  'common.noMatchingDesc': 'No memories match the current search and category filter.',
  'common.noProjectSelectedTitle': 'No project selected',
  'common.noProjectSelectedDesc': 'Pick a project in Memories to consolidate its memories.',
  'common.settingsUnavailableTitle': 'Settings unavailable',
  'common.settingsUnavailableDesc': 'The project overview could not be loaded. Press Refresh to try again.',

  // Categories & sources
  'category.all': 'All',
  'category.reference': 'Stable fact',
  'category.convention': 'Team convention',
  'category.temp': 'Temp memory',
  'category.short.reference': 'Fact',
  'category.short.convention': 'Convention',
  'category.short.temp': 'Temp',
  'category.filterLabel': 'Category filter',
  'category.label': 'Category',
  'source.prefix': 'source: {source}',
  'source.manual': 'manual',
  'source.auto': 'auto',
  'badge.expired': 'expired',

  // Expiry & relative time
  'expiry.expired': 'Expired',
  'expiry.inDays': 'expires in {n}d',
  'expiry.inHours': 'expires in {n}h',
  'expiry.inMinutes': 'expires in {n}m',
  'expiry.inLessMinute': 'expires in <1m',
  'expiry.unknown': 'expires {date}',
  'expiry.expiresAt': 'Expires {date}',
  'expiry.doesNotExpire': 'Does not expire',
  'time.justNow': 'just now',
  'time.minutesAgo': '{n}m ago',
  'time.hoursAgo': '{n}h ago',
  'time.daysAgo': '{n}d ago',

  // Memories tab
  'note.newButton': 'New memory',
  'note.newTitle': 'New memory',
  'note.editTitle': 'Edit memory',
  'note.editTitleWithSlug': 'Edit memory · {slug}',
  'note.slugReadOnly': 'Slug: {slug} (read-only)',
  'note.limitUnlimited': 'Unlimited',
  'note.limitSoftWarning':
    'You currently have {n} memories. Consider running an existing-memory audit to merge duplicates.',
  'note.titleLabel': 'Title',
  'note.titlePlaceholder': 'Short, specific title',
  'note.descriptionLabel': 'Summary',
  'note.descriptionPlaceholder': 'One sentence on what this memory says',
  'note.whyLabel': 'Why',
  'note.whyPlaceholder': 'Why it matters and what mistakes it prevents',
  'note.howLabel': 'How to apply',
  'note.howPlaceholder': 'When and how to apply this memory',
  'note.expiresLabel': 'Expires at (optional)',
  'note.expiresPlaceholder': '2026-01-31T00:00:00.000Z',
  'note.expiresHelp': 'Required for temp memories (ISO 8601). Leave blank for other categories.',
  'note.save': 'Save memory',
  'note.cancel': 'Cancel',
  'note.saving': 'Saving…',
  'note.edit': 'Edit',
  'note.delete': 'Delete',
  'note.close': 'Close',
  'note.deleting': 'Deleting memory',
  'note.confirmDelete': 'Delete this memory?',
  'note.confirmDeleteButton': 'Delete',
  'note.deleteReject': 'Ignore & reject',
  'note.deleteRejectHelp':
    'Ignore & reject also adds the memory to the rejected list so consolidation will not recreate it.',
  'note.copyPrompt': 'Copy worker prompt',
  'note.promptCopied': 'Worker prompt copied to clipboard.',
  'note.promptEmpty': 'The worker returned an empty prompt block.',
  'note.copyFailed': 'Copy failed. Please try again.',
  'note.searchLabel': 'Search memories',
  'note.searchPlaceholder': 'Search title, slug or text',
  'note.listLabel': 'Memories',
  'search.includeHistory': 'Include history revisions',
  'search.searching': 'Searching…',
  'search.error': 'Search failed: {message}',
  'search.matchedHistory': 'History',
  'search.matchedBoth': '+History',
  'search.expiredHidden': '{n} expired temp memories hidden · Show',
  'search.expiredIncluded': 'Expired temp memories included · Hide',
  'search.readOnlyNotice': 'Incomplete note: read-only view (edit the Markdown file directly to change it)',
  'note.projectLabel': 'Project',
  'note.projectPlaceholder': 'Choose a project',
  'note.projectPath': 'Project path: {path}',
  'note.enableSwitch': 'Enable scheduled consolidation for this project',
  'note.why': 'Why',
  'note.how': 'How to apply',
  'note.description': 'Summary',
  'note.rawMarkdown': 'Raw markdown',
  'note.updatedMeta': 'Updated {date} · Slug {slug} · History {count}',
  'note.expiresMeta': 'Expires {date} ({label})',
  'note.previewConsolidation': 'Preview consolidation',
  'note.promptCardTitle': 'Worker prompt',
  'note.promptCardDesc': 'Paste this into a worker session, or save it as a file.',
  'note.promptBlockLabel': 'Worker prompt block',
  'note.savePromptFile': 'Save prompt as file',

  // Actions, statuses & plan labels
  'action.add': 'Add',
  'action.update': 'Update',
  'action.delete': 'Delete',
  'action.noop': 'No-op',
  'planStatus.apply': 'Apply',
  'planStatus.skip': 'Skip',
  'planStatus.noop': 'No-op',
  'planStatus.applied': 'Applied',
  'resultStatus.completed': 'Completed',
  'resultStatus.preview': 'Preview',
  'resultStatus.skipped': 'Skipped',
  'mode.openai-http': 'OpenAI HTTP',
  'mode.agent-cli': 'Agent CLI',
  'plan.statusIgnored': 'Ignored',
  'plan.selectedSummary': 'Selected {selected}/{total}',
  'plan.selectedWithTokens': 'Selected {selected}/{total} · {tokens} tok',
  'plan.selectedNoTokens': 'Selected {selected}/{total}',
  'plan.applySelected': 'Apply selected to disk',
  'plan.applying': 'Applying…',
  'plan.ignoreReject': 'Ignore & reject',
  'plan.ignoreRejectHelp':
    'Adds this suggestion to the rejected list, so consolidation will not recreate it.',
  'plan.ignoredHelp': 'Added to the rejected list; consolidation will not recreate it.',
  'plan.whyLine': 'Why: {text}',
  'plan.howLine': 'How to apply: {text}',
  'plan.expiresLine': 'Expires: {date}',
  'plan.reasonLine': 'Reason: {reason}',
  'plan.expand': 'Show details',
  'plan.collapse': 'Hide details',
  'plan.noActions': 'No actionable suggestions.',
  'plan.noSelection': 'Select at least one suggestion to apply.',

  // Consolidate tab
  'consolidate.heading': 'Consolidate memories',
  'consolidate.desc': 'Extract long-term memories from recent Orca tasks and sessions.',
  'consolidate.descLastRun': 'Last run: {status} · {date}',
  'consolidate.descNoNew': 'No new work items since the last run.',
  'consolidate.descSkipped': 'No new work items; model call skipped.',
  'consolidate.dryRun': 'Dry run preview',
  'consolidate.runNow': 'Consolidate now',
  'consolidate.auditExisting': 'Audit existing (Dry Run)',
  'consolidate.auditing': 'Auditing existing…',
  'consolidate.auditBadge': 'existing audit',
  'consolidate.consolidating': 'Consolidating…',
  'consolidate.previewing': 'Running dry run…',
  'consolidate.spinner': 'Consolidating memories',
  'consolidate.reviewTitle': 'Review suggestions',
  'consolidate.resultTitle': 'Last consolidation result',
  'consolidate.dryRunDesc': 'Dry run — nothing was written',
  'consolidate.badgeDryRun': 'dry run',
  'consolidate.badgeError': 'error',
  'consolidate.errorTitle': 'Error',
  'consolidate.noSummary': 'No summary returned.',
  'consolidate.modelLine': 'Model: {model} · Mode: {mode} · Collected {count} item(s)',
  'consolidate.countsLine':
    'Added {added} · Updated {updated} · Deleted {deleted} · Expired {expired} · Skipped {skipped}',
  'consolidate.tokensLine': 'Tokens: prompt {prompt}, completion {completion}, total {total}',
  'consolidate.commitLine': 'Commit {sha}',
  'consolidate.noActions': 'No actions planned.',
  'consolidate.actionLine': '{action} · {status} · {title}',
  'consolidate.slugBit': 'slug: {slug}',
  'consolidate.reasonBit': 'reason: {reason}',
  'consolidate.noReason': 'No reason given',
  'consolidate.plannedTitle': 'Planned actions',
  'consolidate.plannedListLabel': 'Planned actions',
  'consolidate.noRuns': 'No runs recorded yet.',
  'consolidate.recentRunsList': 'Recent runs',
  'consolidate.recentRunsHeading': 'Recent runs',
  'consolidate.unknownModel': 'unknown model',
  'consolidate.dryRunSuffix': 'dry run',
  'consolidate.noCommits': 'No commits yet.',
  'consolidate.projectLine': 'Project: {name}',
  'consolidate.pathLine': 'Path: {path}',
  'consolidate.viewAllRuns': 'View all async runs and token usage →',
  'consolidate.lastRunSummary':
    'Last run {time} · Added {added}, updated {updated}, deleted {deleted}',
  'consolidate.lastRunSkipped': 'Last run {time} · No new work items (0 tokens)',
  'consolidate.lastRunPreview':
    'Last run {time} · Preview: added {added}, updated {updated}, deleted {deleted}',
  'consolidate.lastRunFailed': 'Last run {time} · Failed',

  // Run history
  'run.expiredPart': 'expired {n}',
  'run.skippedPart': 'skipped {n}',
  'run.tokensPart': 'tokens {n}',
  'run.commitPart': 'commit {sha}',
  'run.errorPart': 'error: {error}',
  'run.title': '{date} · {model}{dryRun}',

  // Git history & diff
  'git.historyHeading': 'Git history',
  'git.historyListLabel': 'Git history',
  'git.noCommits': 'No commits yet.',
  'git.viewDiff': 'View diff',
  'git.hideDiff': 'Hide diff',
  'git.rollback': 'Rollback',
  'git.confirmRollback': 'Roll back to this commit?',
  'git.rollingBack': 'Rolling back…',
  'git.cancel': 'Cancel',
  'diff.spinner': 'Loading commit diff',
  'diff.empty': 'No diff to show.',
  'diff.commitTitle': 'Commit {sha}',
  'diff.commitMessage': 'Commit message',
  'diff.fallbackSubject': 'Commit diff',
  'diff.codeLabel': 'Commit diff',
  'diff.rollback': 'Rollback to this commit',
  'diff.close': 'Close diff',
  'diff.rollbackHelp':
    'Rollback restores the project memory files to this commit and records a new commit. It only runs when you press the button.',

  // Notices
  'notice.projectEnabled': 'Scheduled consolidation enabled for {name}.',
  'notice.projectDisabled': 'Scheduled consolidation disabled for {name}.',
  'notice.memoryCreated': 'Memory created: {title}',
  'notice.memoryUpdated': 'Memory updated: {title}',
  'notice.memoryDeleted': 'Memory deleted: {title}',
  'notice.memoryDeletedRejected': 'Memory deleted and rejected: {title}',
  'notice.promptEmpty': 'The worker returned an empty prompt block.',
  'notice.promptCopied': 'Worker prompt copied to clipboard.',
  'notice.copyFailed': 'Copy failed. Please try again.',
  'notice.promptReady': 'Prompt block ready — copy from the box below',
  'notice.promptSaved': 'Prompt file saved.',
  'notice.promptSaveCancelled': 'Prompt file save cancelled.',
  'notice.planIgnored': 'Added "{title}" to rejected entries.',
  'notice.planApplied': 'Applied {count} selected suggestion(s) and committed.',
  'notice.dryRunComplete': 'Dry run complete: {added} to add, {updated} to update, {deleted} to delete.',
  'notice.auditDryRunComplete':
    'Existing-memory audit preview ready: {added} to add, {updated} to update, {deleted} to delete.',
  'notice.consolidateComplete':
    'Consolidation complete: {added} added, {updated} updated, {deleted} deleted, {expired} expired.',
  'notice.consolidateSkipped': 'No new work items; skipped (0 tokens).',
  'notice.consolidateStatus': 'Consolidation {status}{error}',
  'notice.rollbackWithSha': 'Rolled back. New commit {sha}.',
  'notice.rollbackNoSha': 'Rolled back to the selected commit.',
  'notice.globalRulesSaved': 'Global rules saved.',
  'notice.rulesSaved': 'Rules saved.',
  'notice.rulesRestored': 'Rules restored to default.',
  'notice.projectRulesSaved': 'Project rules saved.',
  'notice.projectRuleCleared': 'Project rule override cleared.',
  'notice.projectRulesRestored': 'Restored global default rules.',
  'notice.projectModelSaved': 'Project model override saved.',
  'notice.projectModelCleared': 'Restored global model inheritance.',
  'notice.projectScheduleSaved': 'Project schedule override saved.',
  'notice.projectScheduleCleared': 'Restored global schedule inheritance.',
  'notice.projectMaxNotesSaved': 'Project memory limit override saved.',
  'notice.projectMaxNotesCleared': 'Restored global memory limit inheritance.',
  'notice.projectSweepDone': 'Removed {n} expired memories from this project.',
  'notice.rejectedRemoved': 'Removed "{title}" from rejected entries.',
  'notice.settingsSaved': 'Settings saved',
  'notice.apiKeySaved': 'API key saved (masked)',
  'notice.apiKeyCleared': 'API key cleared.',
  'notice.modelsFound': 'Model probe found {n} model(s).',
  'notice.agentsFound': 'Found {n} agents, {installed} installed, {models} models.',
  'notice.languageChanged': 'Language changed.',
  'notice.sweepDone': 'Removed {n} expired memories',
  'notice.cliInstalled': 'CLI helper installed at {path}.',
  'notice.cliNotInstalled': 'CLI helper was not installed at {path}.',
  'notice.trashRestored': 'Restored memory: {title}',
  'notice.trashPurged': 'Permanently deleted: {title}',
  'notice.trashRestoredBatch': 'Restored {n} memories',
  'notice.trashRestoreFailed': '{n} could not be restored',
  'notice.trashPurgedBatch': 'Permanently deleted {n} memories',
  'notice.trashCleared': 'Emptied trash ({n} items)',
  'notice.notesTrashedBatch': 'Moved {n} memories to trash',
  'notice.notesTrashMissing': '{n} no longer existed',

  // Rules tab
  'rules.heading': 'Extraction rules',
  'rules.globalCard': 'Global default rules',
  'rules.globalTab': 'Global defaults',
  'rules.projectCard': 'Project override rules',
  'rules.projectTab': 'Project override',
  'rules.globalLabel': 'Global extraction rules',
  'rules.globalHelp':
    'These rules are sent to the extraction model on every consolidation, unless the current project overrides them.',
  'rules.saveGlobal': 'Save global rules',
  'rules.saveProject': 'Save project rules',
  'rules.save': 'Save rules',
  'rules.saving': 'Saving…',
  'rules.resetDefault': 'Restore defaults',
  'rules.resetHelp':
    "Restore defaults replaces the global rules with the built-in defaults and clears the selected project's override.",
  'rules.projectSelectHint': 'Select a project in Memories to override its rules.',
  'rules.projectLabel': 'Project rule override',
  'rules.projectPlaceholder': 'Leave empty to use global rules',
  'rules.projectHelp': 'Leave empty to use global rules.',
  'rules.clearOverride': 'Clear override',
  'rules.rejectedCard': 'Rejected entries',
  'rules.rejectedTitle': 'Rejected entries',
  'rules.rejectedCount': 'Rejected ({n})',
  'rules.rejectedSelectHint': 'Select a project in Memories to manage rejected entries.',
  'rules.rejectedEmpty': 'No rejected entries.',
  'rules.rejectedHelp': 'Consolidation will not recreate these memories. Remove an entry to allow it again.',
  'rules.rejectedListLabel': 'Rejected entries list',
  'rules.rejectedAt': 'Rejected {date}',
  'rules.removeRejected': 'Remove',
  'rules.removeRejectedTooltip': 'Remove from rejected list',

  // Settings tab
  'settings.heading': 'Settings',
  'settings.executionCard': 'Execution engine',
  'settings.executionModeLabel': 'Execution mode',
  'settings.timeoutLabel': 'Model timeout (seconds)',
  'settings.timeoutPlaceholder': '120',
  'settings.timeoutHelp': 'Model request timeout, 30–7200 seconds (default 120). Applies to HTTP requests and Agent CLI runs, supporting up to a 2-hour (7200s) single request. Background jobs poll asynchronously without a client-side timeout.',
  'settings.timeoutError': 'Timeout must be a whole number between 30 and 7200 seconds.',
  'settings.maxNotesLabel': 'Max memories per project (0 = unlimited)',
  'settings.maxNotesHelp':
    '0 means no hard limit on active memories. A positive value between 20 and 1000 becomes a hard cap. When unlimited or far above 80, 80+ active memories show a soft reminder only and never block new additions.',
  'settings.maxNotesError':
    'Max memories must be 0 (unlimited) or a whole number between 20 and 1000.',
  'settings.openaiCard': 'OpenAI-compatible API',
  'settings.baseUrlLabel': 'Base URL',
  'settings.baseUrlPlaceholder': 'http://127.0.0.1:11434/v1',
  'settings.probeButton': 'Probe models',
  'settings.probing': 'Probing…',
  'settings.modelLabel': 'Model',
  'settings.modelPlaceholder': 'Model name, e.g. qwen2.5-coder:14b',
  'settings.detectedModelLabel': 'Detected models',
  'settings.detectedModelPlaceholder': 'Choose a probed model',
  'settings.savedKey': 'Saved key: {masked}',
  'settings.noApiKey': 'No API key saved',
  'settings.apiKeyLabel': 'API key',
  'settings.apiKeyPlaceholderNew': 'Enter a new key to replace',
  'settings.apiKeyPlaceholderEmpty': 'Paste API key',
  'settings.saveApiKey': 'Save key',
  'settings.clearApiKey': 'Clear key',
  'settings.apiKeyHelp': 'The API key is stored by the plugin worker and shown only as a masked value.',
  'settings.scheduleCard': 'Scheduled consolidation',
  'settings.scheduleEnable': 'Enable schedule',
  'settings.frequencyLabel': 'Frequency',
  'settings.timeOfDayLabel': 'Time',
  'settings.timeOfDayPlaceholder': 'HH:MM',
  'settings.timeOfDayError': 'Enter a time as HH:MM (24-hour).',
  'settings.weekdayLabel': 'Weekday',
  'settings.weekdayHelp': 'Weekday applies only when frequency is Weekly.',
  'settings.missedPolicyLabel': 'Missed run policy',
  'settings.realtimeHeading': 'Realtime debounce',
  'settings.realtimeDesc':
    'A local 0-token probe checks for new work every 2 minutes and consolidates once the threshold or idle time is reached.',
  'settings.realtimeEnable': 'Enable realtime debounce',
  'settings.realtimeMinItemsLabel': 'New item threshold',
  'settings.realtimeIdleMinutesLabel': 'Idle minutes',
  'settings.realtimeCooldownMinutesLabel': 'Cooldown minutes',
  'settings.realtimeHelp':
    'Triggers when new items reach the threshold, or after the latest item has been idle long enough. Cooldown spaces automatic runs apart.',
  'settings.sweepButton': 'Sweep expired now',
  'settings.sweeping': 'Sweeping…',
  'settings.sweepHelp': 'Sweep removes expired temp memories immediately.',
  'settings.languageCard': 'Language',
  'settings.languageLabel': 'Language',
  'settings.languageHelp': 'Auto follows Orca and the system language. You can also choose a language manually.',
  'settings.saveButton': 'Save settings',
  'settings.saving': 'Saving…',
  'settings.maintenanceCard': 'Maintenance',
  'settings.maintenanceHelp':
    'Sweep removes expired temp memories. Reinstall writes the CLI helper to the plugin root.',
  'settings.cliHelperLine': 'CLI helper: {path}',
  'settings.reinstallCli': 'Reinstall CLI helper',

  // Frequencies, weekdays, language, schedule
  'frequency.daily': 'Daily',
  'frequency.every-2-days': 'Every 2 days',
  'frequency.weekly': 'Weekly',
  'weekday.0': 'Sunday',
  'weekday.1': 'Monday',
  'weekday.2': 'Tuesday',
  'weekday.3': 'Wednesday',
  'weekday.4': 'Thursday',
  'weekday.5': 'Friday',
  'weekday.6': 'Saturday',
  'weekday.short.0': 'Sun',
  'weekday.short.1': 'Mon',
  'weekday.short.2': 'Tue',
  'weekday.short.3': 'Wed',
  'weekday.short.4': 'Thu',
  'weekday.short.5': 'Fri',
  'weekday.short.6': 'Sat',
  'missed.catch-up': 'Catch up after sleep',
  'missed.skip': 'Skip missed run',
  'language.auto': 'Auto',
  'language.zh-CN': '简体中文',
  'language.en': 'English',
  'schedule.policySummary.catch-up': 'Catch up after sleep',
  'schedule.policySummary.skip': 'Skip missed runs',
  'schedule.shortWeekly': '{day} {time}',
  'schedule.describeOn': 'On · {short} · {policy}',
  'schedule.describeOff': 'Off — manual only',
  'schedule.realtimeOn':
    'Realtime on: triggers at {minItems} new items or after {idleMinutes} min idle (cooldown {cooldownMinutes} min)',
  'schedule.realtimeOff': 'Realtime off',

  // Model probe & local agents
  'probe.issueTitle': 'Model probe issue',
  'probe.baseUrlLine': 'Probe base URL: {url}',
  'probe.gatewaysLine': 'Gateways: {list}',
  'probe.gatewayItem': '{url} ({n} models)',
  'probe.noModelsTitle': 'No models found',
  'probe.noModelsDesc': 'The probe returned no models. Check the base URL or type the model name manually.',
  'probe.found': 'Found {n} model|Found {n} models',
  'agent.cardTitle': 'Local agent CLI',
  'agent.agentLabel': 'Agent',
  'agent.agentPlaceholder': 'Choose an agent',
  'agent.agentInstalled': '{id} (installed)',
  'agent.agentNotInstalled': '{id} (not installed)',
  'agent.agentConfigured': '{id} (configured)',
  'agent.modelLabel': 'Agent model',
  'agent.modelPlaceholder': 'Choose a detected model',
  'agent.modelInputPlaceholder': 'Custom model name for the selected agent',
  'agent.refreshButton': 'Refresh agents',
  'agent.discovering': 'Discovering…',
  'agent.issuesTitle': 'Agent discovery issues',
  'agent.discoveredAt': 'Discovered {date}',
  'agent.discoveredSummary': 'Found {agents} agents · {models} models',
  'agent.noCompatible': 'No compatible agents available.',
  'agent.notInstalledHint': 'Install kimi, codex or opencode, then refresh.',
  'agent.noModels': 'No detected models; type a model name manually.',

  // Project tab (project-level overrides)
  'project.intro':
    'Applies only to the current project “{name}”. Anything not overridden inherits the global defaults.',
  'project.sourcesNoBot': 'Collection sources: Orca tasks + project chats',
  'project.sourcesBot': 'Collection sources: Orca tasks + project chats + linked Bot decisions ({bots})',
  'project.modelCard': 'Model override',
  'project.modelDesc':
    'Use a separate engine and model for this project; turn off to inherit the global default.',
  'project.scheduleCard': 'Schedule override',
  'project.scheduleDesc':
    'Use a separate schedule for this project; turn off to inherit the global schedule.',
  'project.rulesCard': 'Extraction rules override',
  'project.rulesDesc':
    'Use separate extraction rules for this project; turn off or leave empty to inherit the global default rules.',
  'project.maxNotesCard': 'Memory limit override',
  'project.maxNotesDesc':
    'Set a separate active-memory limit for this project; turn off to inherit the global limit. 0 means unlimited.',
  'project.rejectedCard': 'Rejected entries & maintenance',
  'project.rejectedDesc':
    'Manage memories this project will not recreate, and sweep expired temp memories.',
  'project.overrideToggle': 'Custom override',
  'project.currentInherited': 'Current: Inheriting global ({value})',
  'project.currentOverride': 'Current: Project override ({value})',
  'project.rulesInherited': 'Current: Inheriting global default rules',
  'project.rulesOverride': 'Current: Project rules override',
  'project.restoreInheritance': 'Restore global inheritance',
  'project.clearOverride': 'Clear override',
  'project.sweepButton': 'Sweep expired memories for this project',
  'project.sweeping': 'Sweeping…',
  'project.noProject': 'Select a project first.',
  'project.unavailableTitle': 'Project settings unavailable',
  'project.unavailableDesc':
    "The current project's overrides could not be loaded. Press Refresh to try again.",

  // Global runs & usage view
  'runs.back': '← Back to project',
  'runs.title': 'Runs & usage',
  'runs.refreshTooltip': 'Reload runs and token usage',
  'runs.range.today': 'Today',
  'runs.range.7d': 'Last 7 days',
  'runs.range.all': 'All',
  'runs.schedule.statusOff': 'Global schedule off — manual runs only',
  'runs.schedule.statusOn':
    'Global schedule on · {short} · {n} project enabled|Global schedule on · {short} · {n} projects enabled',
  'runs.schedule.nextRun': 'Next run {next}',
  'runs.schedule.openSettings': 'Open settings',
  'runs.metrics.apiCalls': 'Model calls',
  'runs.metrics.skipped': 'Zero-token skips',
  'runs.metrics.tokens': 'Token usage',
  'runs.metrics.duration': 'Avg duration / failures',
  'runs.metrics.calls': '{n} call|{n} calls',
  'runs.metrics.skippedCalls': '{n} call(s)',
  'runs.metrics.cliUnmeasured': '{n} CLI call(s) without token counts',
  'runs.metrics.skippedHint': 'Model not called',
  'runs.metrics.tokenHint': '↑{prompt} in ↓{completion} out',
  'runs.metrics.durationValue': '{duration} · {failed} failed',
  'runs.usage.heading': 'Usage by project',
  'runs.usage.meta': '{apiCalls} call · {skipped} skipped|{apiCalls} calls · {skipped} skipped',
  'runs.usage.empty': 'No project usage yet.',
  'runs.filter.projectLabel': 'Project',
  'runs.filter.allProjects': 'All projects',
  'runs.filter.triggerLabel': 'Trigger',
  'runs.filter.triggerAll': 'All',
  'runs.timelineHeading': 'Async run timeline',
  'runs.trigger.scheduled': 'Scheduled',
  'runs.trigger.catch-up': 'Catch-up',
  'runs.trigger.debounce': 'Realtime',
  'runs.trigger.manual': 'Manual',
  'runs.trigger.preview': 'Preview',
  'runs.status.completed': 'Completed',
  'runs.status.skipped': '0-tok skipped',
  'runs.status.preview': 'Preview',
  'runs.status.error': 'Failed',
  'runs.auditBadge': 'audit',
  'runs.token.zero': '0 tok (no new work)',
  'runs.token.cliUnmeasured': 'CLI unmeasured',
  'runs.token.detail': 'prompt {prompt} · completion {completion} · total {total}',
  'runs.expand': 'Show details',
  'runs.collapse': 'Hide details',
  'runs.detail.summary': 'Summary',
  'runs.detail.model': 'Model',
  'runs.detail.mode': 'Mode',
  'runs.detail.collected': 'Collected',
  'runs.detail.tokens': 'Tokens',
  'runs.detail.counts': 'Changes',
  'runs.detail.duration': 'Duration',
  'runs.detail.commit': 'Commit',
  'runs.errorReason': 'Error: {error}',
  'runs.emptyTitle': 'No runs yet',
  'runs.emptyDesc':
    'No async runs in this range. Run Sync or enable the global schedule and check back later.',
  'runs.errorTitle': 'Runs unavailable',
  'runs.errorDesc': 'Runs and token usage could not be loaded. Press Refresh to try again.',
  'runs.loading': 'Loading runs & usage',
  'runs.next.today': 'Today {time}',
  'runs.next.tomorrow': 'Tomorrow {time}',

  // Global defaults view
  'global.back': '← Back to project',
  'global.title': 'Global defaults',
  'global.intro': 'These are the global defaults. Projects without an override inherit them.',
  'global.executionHeading': 'Execution engine & default model',
  'global.scheduleHeading': 'Global schedule',
  'global.limitsHeading': 'Memory limits',
  'global.rulesHeading': 'Global extraction rules',
  'global.languageHeading': 'Language',
  'global.defaultModelLabel': 'Default model',
  'global.loading': 'Loading global defaults',
  'global.errorTitle': 'Global defaults unavailable',
  'global.errorDesc': 'Global defaults could not be loaded. Press Refresh to try again.',

  // Recycle bin
  'trash.heading': 'Recycle bin (recoverable within 7 days)',
  'trash.countLabel': '{n} recoverable',
  'trash.empty': 'No deleted memories in the last 7 days.',
  'trash.daysLeft': 'Recoverable for {n} more day(s)',
  'trash.deletedAt': 'Deleted {date}',
  'trash.reasonLabel': 'Reason: {reason}',
  'trash.reasonManual': 'Manual deletion',
  'trash.reasonRejected': 'Deleted & rejected',
  'trash.reasonUnknown': 'Not recorded',
  'trash.showContent': 'Show content',
  'trash.hideContent': 'Hide content',
  'trash.restore': 'Restore',
  'trash.restoring': 'Restoring…',
  'trash.purge': 'Delete permanently',
  'trash.purging': 'Deleting…',
  'trash.contentLabel': 'Deleted content',
  'trash.listLabel': 'Recycled memories',
  'trash.open': 'Trash',
  'trash.back': 'Back',
  'trash.viewDesc': 'Deleted memories stay here for 7 days and can be restored anytime.',
  'trash.emptyTitle': 'Trash is empty',
  'trash.restoreSelected': 'Restore selected',
  'trash.purgeSelected': 'Delete selected',
  'trash.purgeAll': 'Empty trash',
  'trash.confirmPurgeSelected': 'Permanently delete the selected {n} memories? This cannot be undone.',
  'trash.confirmPurgeSelectedButton': 'Confirm delete',
  'trash.confirmPurgeAll': 'Empty all {n} items from trash? Everything is permanently deleted.',
  'trash.confirmPurgeAllButton': 'Empty all',

  // Selection & batch actions
  'batch.selectAll': 'Select all',
  'batch.selected': '{n} selected',
  'batch.selectItem': 'Select {title}',
  'noteBatch.toggle': 'Select',
  'noteBatch.label': 'Batch actions',
  'noteBatch.cancel': 'Cancel select',
  'noteBatch.delete': 'Move to trash',
  'noteBatch.confirmDelete': 'Move the selected {n} memories to trash (recoverable for 7 days).',
  'noteBatch.confirmDeleteButton': 'Move to trash',

  // Note form validation
  'noteForm.errorTitleRequired': 'Title is required.',
  'noteForm.errorTitleTooLong': 'Title must be 200 characters or fewer.',
  'noteForm.errorCategory': 'Category must be a valid category.',
  'noteForm.errorDescriptionRequired': 'Description is required.',
  'noteForm.errorDescriptionTooLong': 'Description must be 500 characters or fewer.',
  'noteForm.errorWhyRequired': 'Why is required.',
  'noteForm.errorHowRequired': 'How to apply is required.',
  'noteForm.errorExpiresRequired': 'Temp memories need an expiry time.',
  'noteForm.errorExpiresInvalid': 'Invalid expiry time. Use ISO 8601, e.g. 2026-01-31T00:00:00.000Z.'
}

const ZH = {
  // App & header
  'app.title': '项目记忆',
  'header.projects': '{n} 个项目|{n} 个项目',
  'header.loading': '加载中',
  'header.newMemory': '新建记忆',
  'header.newMemoryTooltip': '为当前项目新建记忆',
  'header.runs': '记录',
  'header.runsTooltip': '查看异步调用记录与 Token 消耗',
  'header.global': '全局',
  'header.globalTooltip': '打开全局默认设置',
  'header.refresh': '刷新',
  'header.refreshTooltip': '重新加载项目、记忆与设置',
  'header.errorTitle': '出错了',
  'header.noticeTitle': '提示',
  'header.projectSelectLabel': '项目',
  'header.projectSelectPlaceholder': '选择项目',
  'header.statusScheduled': '{n} 条记忆 · 继承全局（{short}）|{n} 条记忆 · 继承全局（{short}）',
  'header.statusManual': '{n} 条记忆 · 仅手动|{n} 条记忆 · 仅手动',
  'header.statusProject': '{n} 条记忆 · 本项目（{short}）|{n} 条记忆 · 本项目（{short}）',
  'header.scheduleToggleLabel': '定时整理',
  'header.scheduleToggleOn': '关闭本项目的定时整理',
  'header.scheduleToggleOff': '开启本项目的定时整理',
  'header.tabsLabel': '项目记忆功能分区',
  'tabs.label': '项目记忆功能分区',
  'tab.memories': '记忆',
  'tab.consolidate': '整理',
  'tab.rules': '规则',
  'tab.settings': '设置',
  'tab.notes': '记忆',
  'tab.sync': '整理',
  'tab.project': '本项目',
  'tab.setup': '设置',

  // Common
  'common.loading': '加载中…',
  'common.saving': '正在保存…',
  'common.error': '出错',
  'common.notice': '提示',
  'common.cancel': '取消',
  'common.confirm': '确认',
  'common.close': '关闭',
  'common.save': '保存',
  'common.retry': '重试',
  'common.copied': '已复制',
  'common.copyFailed': '复制失败',
  'common.untitled': '（未命名）',
  'common.thisProject': '此项目',
  'common.unknownPath': '未知路径',
  'common.notFound': '未找到',
  'common.notSet': '未设置',
  'common.expand': '展开',
  'common.collapse': '收起',
  'common.loadingOverview': '正在加载项目概览',
  'common.loadingProjectDetails': '正在加载项目详情',
  'common.loadingSettings': '正在加载设置',
  'common.overviewUnavailableTitle': '项目记忆暂不可用',
  'common.overviewUnavailableDesc': '无法加载项目概览，请点击「刷新」重试。',
  'common.projectDetailsUnavailableTitle': '项目详情暂不可用',
  'common.projectDetailsUnavailableDesc': '无法加载所选项目，请点击「刷新」重试。',
  'common.noProjectsTitle': '还没有项目',
  'common.noProjectsDesc': '在 Orca 中打开一个项目后点击「刷新」，即可管理它的记忆。',
  'common.noMemoriesTitle': '还没有记忆',
  'common.noMemoriesDesc': '点击「新建记忆」手动添加，或到「整理」页从近期工作中提炼记忆。',
  'common.noMatchingTitle': '没有匹配的记忆',
  'common.noMatchingDesc': '当前搜索条件和分类筛选没有匹配结果。',
  'common.noProjectSelectedTitle': '尚未选择项目',
  'common.noProjectSelectedDesc': '请先在「记忆」页选择一个项目，再整理它的记忆。',
  'common.settingsUnavailableTitle': '设置暂不可用',
  'common.settingsUnavailableDesc': '无法加载项目概览，请点击「刷新」重试。',

  // Categories & sources
  'category.all': '全部',
  'category.reference': '稳定事实',
  'category.convention': '团队约定',
  'category.temp': '临时记忆',
  'category.short.reference': '事实',
  'category.short.convention': '约定',
  'category.short.temp': '临时',
  'category.filterLabel': '分类筛选',
  'category.label': '分类',
  'source.prefix': '来源：{source}',
  'source.manual': '手动',
  'source.auto': '自动',
  'badge.expired': '已过期',

  // Expiry & relative time
  'expiry.expired': '已过期',
  'expiry.inDays': '{n} 天后过期',
  'expiry.inHours': '{n} 小时后过期',
  'expiry.inMinutes': '{n} 分钟后过期',
  'expiry.inLessMinute': '不到 1 分钟后过期',
  'expiry.unknown': '到期时间 {date}',
  'expiry.expiresAt': '到期时间：{date}',
  'expiry.doesNotExpire': '永不过期',
  'time.justNow': '刚刚',
  'time.minutesAgo': '{n} 分钟前',
  'time.hoursAgo': '{n} 小时前',
  'time.daysAgo': '{n} 天前',

  // Memories tab
  'note.newButton': '新建记忆',
  'note.newTitle': '新建记忆',
  'note.editTitle': '编辑记忆',
  'note.editTitleWithSlug': '编辑记忆 · {slug}',
  'note.slugReadOnly': '标识：{slug}（只读）',
  'note.limitUnlimited': '不限',
  'note.limitSoftWarning': '当前已有 {n} 条记忆，建议定期运行存量巡检合并去重。',
  'note.titleLabel': '标题',
  'note.titlePlaceholder': '简洁、具体的标题',
  'note.descriptionLabel': '一句话摘要',
  'note.descriptionPlaceholder': '用一句话说明这条记忆的内容',
  'note.whyLabel': '为什么',
  'note.whyPlaceholder': '为什么重要，能避免什么错误',
  'note.howLabel': '怎么用',
  'note.howPlaceholder': '什么时候、怎么使用这条记忆',
  'note.expiresLabel': '到期时间（可选）',
  'note.expiresPlaceholder': '2026-01-31T00:00:00.000Z',
  'note.expiresHelp': '临时记忆必填（ISO 8601），其他分类可留空。',
  'note.save': '保存记忆',
  'note.cancel': '取消',
  'note.saving': '正在保存…',
  'note.edit': '编辑',
  'note.delete': '删除',
  'note.close': '关闭',
  'note.deleting': '正在删除记忆',
  'note.confirmDelete': '确认删除这条记忆？',
  'note.confirmDeleteButton': '删除',
  'note.deleteReject': '忽略并拒绝',
  'note.deleteRejectHelp': '「忽略并拒绝」会同时把它加入拒绝名单，后续整理不会再生成这条记忆。',
  'note.copyPrompt': '复制接入提示词',
  'note.promptCopied': '接入提示词已复制到剪贴板。',
  'note.promptEmpty': '接入提示词为空。',
  'note.copyFailed': '复制失败，请重试。',
  'note.searchLabel': '搜索记忆',
  'note.searchPlaceholder': '按标题、标识或正文搜索',
  'note.listLabel': '记忆列表',
  'search.includeHistory': '含历史修订',
  'search.searching': '搜索中…',
  'search.error': '搜索失败：{message}',
  'search.matchedHistory': '历史',
  'search.matchedBoth': '含历史',
  'search.expiredHidden': '已隐藏 {n} 条已过期临时记忆 · 点击显示',
  'search.expiredIncluded': '已显示过期临时记忆 · 点击隐藏',
  'search.readOnlyNotice': '格式不完整的条目仅支持只读查看（如需修改请直接编辑对应 Markdown 文件）',
  'note.projectLabel': '项目',
  'note.projectPlaceholder': '选择项目',
  'note.projectPath': '项目路径：{path}',
  'note.enableSwitch': '启用本项目的定时整理',
  'note.why': '为什么',
  'note.how': '怎么用',
  'note.description': '一句话摘要',
  'note.rawMarkdown': '原始 Markdown',
  'note.updatedMeta': '更新于 {date} · 标识 {slug} · 历史 {count} 条',
  'note.expiresMeta': '到期时间：{date}（{label}）',
  'note.previewConsolidation': '预览整理',
  'note.promptCardTitle': 'Worker 接入提示词',
  'note.promptCardDesc': '可粘贴到 Worker 会话中，或另存为文件。',
  'note.promptBlockLabel': 'Worker 提示词片段',
  'note.savePromptFile': '保存提示词为文件',

  // Actions, statuses & plan labels
  'action.add': '新增',
  'action.update': '更新',
  'action.delete': '删除',
  'action.noop': '无操作',
  'planStatus.apply': '可应用',
  'planStatus.skip': '跳过',
  'planStatus.noop': '无操作',
  'planStatus.applied': '已应用',
  'resultStatus.completed': '已完成',
  'resultStatus.preview': '预览',
  'resultStatus.skipped': '已跳过',
  'mode.openai-http': 'OpenAI 兼容接口',
  'mode.agent-cli': '本机 Agent CLI',
  'plan.statusIgnored': '已忽略',
  'plan.selectedSummary': '已选 {selected}/{total}',
  'plan.selectedWithTokens': '已选 {selected}/{total} · 消耗 {tokens} tok',
  'plan.selectedNoTokens': '已选 {selected}/{total}',
  'plan.applySelected': '应用已选落盘',
  'plan.applying': '落盘中…',
  'plan.ignoreReject': '忽略并拒绝',
  'plan.ignoreRejectHelp': '加入拒绝名单后，后续整理不会再生成这条记忆。',
  'plan.ignoredHelp': '已加入拒绝名单，后续整理不会再生成。',
  'plan.whyLine': '为什么：{text}',
  'plan.howLine': '怎么用：{text}',
  'plan.expiresLine': '到期：{date}',
  'plan.reasonLine': '原因：{reason}',
  'plan.expand': '展开',
  'plan.collapse': '收起',
  'plan.noActions': '没有可执行建议。',
  'plan.noSelection': '请至少选择一条可执行的建议。',

  // Consolidate tab
  'consolidate.heading': '整理记忆',
  'consolidate.desc': '从近期的 Orca 任务与会话中提炼长期记忆。',
  'consolidate.descLastRun': '最近整理：{status} · {date}',
  'consolidate.descNoNew': '自上次整理以来没有新的工作内容。',
  'consolidate.descSkipped': '没有新的工作内容，已跳过模型调用。',
  'consolidate.dryRun': '预览整理（Dry Run）',
  'consolidate.runNow': '直接整理落盘',
  'consolidate.auditExisting': '巡检存量（预览）',
  'consolidate.auditing': '巡检存量中…',
  'consolidate.auditBadge': '存量巡检',
  'consolidate.consolidating': '整理中…',
  'consolidate.previewing': '预览中…',
  'consolidate.spinner': '正在整理记忆',
  'consolidate.reviewTitle': '审阅建议',
  'consolidate.resultTitle': '最近一次整理结果',
  'consolidate.dryRunDesc': '预览模式 — 未写入任何内容',
  'consolidate.badgeDryRun': '预览',
  'consolidate.badgeError': '出错',
  'consolidate.errorTitle': '错误',
  'consolidate.noSummary': '未返回摘要。',
  'consolidate.modelLine': '模型：{model} · 模式：{mode} · 采集 {count} 条',
  'consolidate.countsLine': '新增 {added} · 更新 {updated} · 删除 {deleted} · 过期 {expired} · 跳过 {skipped}',
  'consolidate.tokensLine': 'Token：输入 {prompt} · 输出 {completion} · 合计 {total}',
  'consolidate.commitLine': '提交 {sha}',
  'consolidate.noActions': '没有建议变更。',
  'consolidate.actionLine': '{action} · {status} · {title}',
  'consolidate.slugBit': '标识：{slug}',
  'consolidate.reasonBit': '原因：{reason}',
  'consolidate.noReason': '未说明原因',
  'consolidate.plannedTitle': '建议变更',
  'consolidate.plannedListLabel': '建议变更列表',
  'consolidate.noRuns': '暂无整理记录。',
  'consolidate.recentRunsList': '最近运行记录',
  'consolidate.recentRunsHeading': '最近运行记录',
  'consolidate.unknownModel': '未知模型',
  'consolidate.dryRunSuffix': '预览',
  'consolidate.noCommits': '暂无提交记录。',
  'consolidate.projectLine': '项目：{name}',
  'consolidate.pathLine': '路径：{path}',
  'consolidate.viewAllRuns': '查看全部异步调用记录与 Token 消耗 →',
  'consolidate.lastRunSummary': '上次整理 {time} · 新增 {added}、更新 {updated}、删除 {deleted}',
  'consolidate.lastRunSkipped': '上次整理 {time} · 没有新的工作内容（0 Token）',
  'consolidate.lastRunPreview': '上次整理 {time} · 预览：新增 {added}、更新 {updated}、删除 {deleted}',
  'consolidate.lastRunFailed': '上次整理 {time} · 失败',

  // Run history
  'run.expiredPart': '过期 {n}',
  'run.skippedPart': '跳过 {n}',
  'run.tokensPart': 'Token {n}',
  'run.commitPart': '提交 {sha}',
  'run.errorPart': '错误：{error}',
  'run.title': '{date} · {model}{dryRun}',

  // Git history & diff
  'git.historyHeading': '本地 Git 历史',
  'git.historyListLabel': 'Git 历史',
  'git.noCommits': '暂无提交记录。',
  'git.viewDiff': '查看 Diff',
  'git.hideDiff': '收起 Diff',
  'git.rollback': '回滚',
  'git.confirmRollback': '确认回滚到此提交？',
  'git.rollingBack': '回滚中…',
  'git.cancel': '取消',
  'diff.spinner': '正在加载差异',
  'diff.empty': '无差异。',
  'diff.commitTitle': '提交 {sha}',
  'diff.commitMessage': '提交信息',
  'diff.fallbackSubject': '提交差异',
  'diff.codeLabel': '提交差异',
  'diff.rollback': '回滚到此提交',
  'diff.close': '关闭差异',
  'diff.rollbackHelp': '回滚会把项目记忆文件恢复到该提交并生成一条新提交，只有点击按钮时才会执行。',

  // Notices
  'notice.projectEnabled': '已为 {name} 开启定时整理。',
  'notice.projectDisabled': '已为 {name} 关闭定时整理。',
  'notice.memoryCreated': '已创建记忆：{title}',
  'notice.memoryUpdated': '已更新记忆：{title}',
  'notice.memoryDeleted': '已删除记忆：{title}',
  'notice.memoryDeletedRejected': '已删除并加入拒绝名单：{title}',
  'notice.promptEmpty': '接入提示词为空。',
  'notice.promptCopied': '已复制接入提示词到剪贴板。',
  'notice.copyFailed': '复制失败，请重试。',
  'notice.promptReady': '提示词片段已生成，请在下方文本框中复制。',
  'notice.promptSaved': '提示词文件已保存。',
  'notice.promptSaveCancelled': '已取消保存提示词文件。',
  'notice.planIgnored': '已将“{title}”加入拒绝名单。',
  'notice.planApplied': '已应用 {count} 条所选建议并落盘提交。',
  'notice.dryRunComplete': '预览完成：将新增 {added} 条、更新 {updated} 条、删除 {deleted} 条。',
  'notice.auditDryRunComplete': '存量巡检预览完成：将新增 {added} 条、更新 {updated} 条、删除 {deleted} 条。',
  'notice.consolidateComplete': '整理完成：新增 {added} 条、更新 {updated} 条、删除 {deleted} 条、过期 {expired} 条。',
  'notice.consolidateSkipped': '没有新的工作内容，已跳过（0 Token）。',
  'notice.consolidateStatus': '整理状态：{status}{error}',
  'notice.rollbackWithSha': '已回滚，新提交 {sha}。',
  'notice.rollbackNoSha': '已回滚到所选提交。',
  'notice.globalRulesSaved': '全局规则已保存。',
  'notice.rulesSaved': '规则已保存。',
  'notice.rulesRestored': '已恢复默认规则。',
  'notice.projectRulesSaved': '项目规则已保存。',
  'notice.projectRuleCleared': '项目规则覆盖已清除。',
  'notice.projectRulesRestored': '已恢复继承全局默认规则。',
  'notice.projectModelSaved': '已保存本项目的模型覆写。',
  'notice.projectModelCleared': '已恢复继承全局模型。',
  'notice.projectScheduleSaved': '已保存本项目的定时覆写。',
  'notice.projectScheduleCleared': '已恢复继承全局定时。',
  'notice.projectMaxNotesSaved': '已保存本项目的记忆上限覆写。',
  'notice.projectMaxNotesCleared': '已恢复继承全局记忆上限。',
  'notice.projectSweepDone': '已清理本项目 {n} 条过期记忆。',
  'notice.rejectedRemoved': '已将“{title}”移出拒绝名单。',
  'notice.settingsSaved': '设置已保存',
  'notice.apiKeySaved': '密钥已保存（仅显示脱敏值）',
  'notice.apiKeyCleared': '密钥已清除。',
  'notice.modelsFound': '模型探测到 {n} 个模型。',
  'notice.agentsFound': '发现 {n} 个 Agent，{installed} 个已安装，{models} 个模型。',
  'notice.languageChanged': '界面语言已切换。',
  'notice.sweepDone': '已清理 {n} 条过期记忆',
  'notice.cliInstalled': 'CLI 助手已安装到 {path}。',
  'notice.cliNotInstalled': 'CLI 助手未安装到 {path}。',
  'notice.trashRestored': '已恢复记忆：{title}',
  'notice.trashPurged': '已彻底删除：{title}',
  'notice.trashRestoredBatch': '已恢复 {n} 条记忆',
  'notice.trashRestoreFailed': '{n} 条未能恢复',
  'notice.trashPurgedBatch': '已彻底删除 {n} 条记忆',
  'notice.trashCleared': '已清空回收站（{n} 条）',
  'notice.notesTrashedBatch': '已将 {n} 条移入回收站',
  'notice.notesTrashMissing': '{n} 条已不存在',

  // Rules tab
  'rules.heading': '提炼规则',
  'rules.globalCard': '全局默认规则',
  'rules.globalTab': '全局默认规则',
  'rules.projectCard': '当前项目覆盖规则',
  'rules.projectTab': '当前项目覆盖规则',
  'rules.globalLabel': '全局提炼规则',
  'rules.globalHelp': '每次整理都会把这些规则发给提炼模型；当前项目设置覆盖规则时优先使用项目规则。',
  'rules.saveGlobal': '保存全局规则',
  'rules.saveProject': '保存项目规则',
  'rules.save': '保存规则',
  'rules.saving': '保存中…',
  'rules.resetDefault': '恢复默认',
  'rules.resetHelp': '「恢复默认」会把全局规则恢复为内置默认值，并清除当前项目的覆盖规则。',
  'rules.projectSelectHint': '请先在「记忆」页选择一个项目，再设置项目规则覆盖。',
  'rules.projectLabel': '项目规则覆盖',
  'rules.projectPlaceholder': '留空则使用全局规则',
  'rules.projectHelp': '留空则使用全局规则。',
  'rules.clearOverride': '清除覆盖',
  'rules.rejectedCard': '拒绝名单',
  'rules.rejectedTitle': '拒绝名单',
  'rules.rejectedCount': '拒绝名单（{n}）',
  'rules.rejectedSelectHint': '请先在「记忆」页选择一个项目，再管理拒绝名单。',
  'rules.rejectedEmpty': '拒绝名单为空。',
  'rules.rejectedHelp': '整理时不会重新生成这些记忆；移出后即可允许再次生成。',
  'rules.rejectedListLabel': '拒绝名单列表',
  'rules.rejectedAt': '加入于 {date}',
  'rules.removeRejected': '移出',
  'rules.removeRejectedTooltip': '移出拒绝名单',

  // Settings tab
  'settings.heading': '设置',
  'settings.executionCard': '执行引擎',
  'settings.executionModeLabel': '执行方式',
  'settings.timeoutLabel': '模型超时（秒）',
  'settings.timeoutPlaceholder': '120',
  'settings.timeoutHelp': '模型请求超时时间，范围 30–7200 秒（默认 120 秒），适用于 HTTP 请求与 Agent CLI；单次请求最长支持 2 小时（7200 秒），后台任务异步轮询且不会在客户端提前超时。',
  'settings.timeoutError': '模型超时必须是 30 到 7200 之间的整数（秒）。',
  'settings.maxNotesLabel': '单项目记忆上限（0 = 不限）',
  'settings.maxNotesHelp':
    '0 表示不设活跃记忆硬上限；填写 20–1000 的正整数会作为硬性上限。设为不限或远大于 80 时，活跃记忆达到 80 条后仅显示不阻塞的软提醒，绝不拦截新增。',
  'settings.maxNotesError': '单项目记忆上限必须是 0（不限）或 20 到 1000 之间的整数。',
  'settings.openaiCard': 'OpenAI 兼容接口',
  'settings.baseUrlLabel': '接口地址（Base URL）',
  'settings.baseUrlPlaceholder': 'http://127.0.0.1:11434/v1',
  'settings.probeButton': '探测模型',
  'settings.probing': '探测中…',
  'settings.modelLabel': '模型',
  'settings.modelPlaceholder': '模型名称，例如 qwen2.5-coder:14b',
  'settings.detectedModelLabel': '探测到的模型',
  'settings.detectedModelPlaceholder': '选择探测到的模型',
  'settings.savedKey': '已保存密钥：{masked}',
  'settings.noApiKey': '尚未保存 API 密钥',
  'settings.apiKeyLabel': 'API 密钥',
  'settings.apiKeyPlaceholderNew': '输入新密钥以替换',
  'settings.apiKeyPlaceholderEmpty': '粘贴 API 密钥',
  'settings.saveApiKey': '保存密钥',
  'settings.clearApiKey': '清空密钥',
  'settings.apiKeyHelp': 'API 密钥由插件 Worker 保存，界面仅显示脱敏值。',
  'settings.scheduleCard': '后台定时整理',
  'settings.scheduleEnable': '启用定时整理',
  'settings.frequencyLabel': '周期',
  'settings.timeOfDayLabel': '时间',
  'settings.timeOfDayPlaceholder': 'HH:MM（24 小时制）',
  'settings.timeOfDayError': '请输入 24 小时制时间（HH:MM）。',
  'settings.weekdayLabel': '星期',
  'settings.weekdayHelp': '星期仅在周期为「每周」时生效。',
  'settings.missedPolicyLabel': '休眠漏跑策略',
  'settings.realtimeHeading': '准实时防抖整理',
  'settings.realtimeDesc':
    '每 2 分钟本地只读探测一次新增内容（0 Token）；达到阈值或空闲静默后自动触发整理。',
  'settings.realtimeEnable': '启用准实时防抖整理',
  'settings.realtimeMinItemsLabel': '新增条数阈值',
  'settings.realtimeIdleMinutesLabel': '空闲静默（分钟）',
  'settings.realtimeCooldownMinutesLabel': '冷却（分钟）',
  'settings.realtimeHelp':
    '新增内容达到阈值，或最新一条空闲满设定分钟后触发；两次自动整理之间至少间隔冷却时间。',
  'settings.sweepButton': '清理过期条目',
  'settings.sweeping': '清理中…',
  'settings.sweepHelp': '「清理过期条目」会立即删除已到期的临时记忆。',
  'settings.languageCard': '界面语言',
  'settings.languageLabel': '语言',
  'settings.languageHelp': '自动跟随 Orca 与系统语言，也可以手动选择界面语言。',
  'settings.saveButton': '保存设置',
  'settings.saving': '保存中…',
  'settings.maintenanceCard': '维护',
  'settings.maintenanceHelp': '「清理过期条目」会删除已到期的临时记忆；「重新安装 CLI 助手」会把 CLI 助手写入插件根目录。',
  'settings.cliHelperLine': 'CLI 助手：{path}',
  'settings.reinstallCli': '重新安装 CLI 助手',

  // Frequencies, weekdays, language, schedule
  'frequency.daily': '每天',
  'frequency.every-2-days': '每两天',
  'frequency.weekly': '每周',
  'weekday.0': '星期日',
  'weekday.1': '星期一',
  'weekday.2': '星期二',
  'weekday.3': '星期三',
  'weekday.4': '星期四',
  'weekday.5': '星期五',
  'weekday.6': '星期六',
  'weekday.short.0': '周日',
  'weekday.short.1': '周一',
  'weekday.short.2': '周二',
  'weekday.short.3': '周三',
  'weekday.short.4': '周四',
  'weekday.short.5': '周五',
  'weekday.short.6': '周六',
  'missed.catch-up': '休眠补跑',
  'missed.skip': '跳过',
  'language.auto': '自动',
  'language.zh-CN': '简体中文',
  'language.en': 'English',
  'schedule.policySummary.catch-up': '休眠错过时补跑',
  'schedule.policySummary.skip': '跳过漏跑',
  'schedule.shortWeekly': '每{day} {time}',
  'schedule.describeOn': '已开启 · {short} 自动整理 · {policy}',
  'schedule.describeOff': '未开启，仅手动整理',
  'schedule.realtimeOn': '准实时已开：满 {minItems} 条或空闲 {idleMinutes} 分钟触发（冷却 {cooldownMinutes} 分钟）',
  'schedule.realtimeOff': '准实时未开启',

  // Model probe & local agents
  'probe.issueTitle': '模型探测提示',
  'probe.baseUrlLine': '探测地址：{url}',
  'probe.gatewaysLine': '可用网关：{list}',
  'probe.gatewayItem': '{url}（{n} 个模型）',
  'probe.noModelsTitle': '未发现模型',
  'probe.noModelsDesc': '探测没有返回任何模型，请检查接口地址，或直接手动填写模型名称。',
  'probe.found': '发现 {n} 个模型|发现 {n} 个模型',
  'agent.cardTitle': '本机 Agent CLI',
  'agent.agentLabel': '本机 Agent',
  'agent.agentPlaceholder': '选择 Agent',
  'agent.agentInstalled': '{id}（已安装）',
  'agent.agentNotInstalled': '{id}（未安装）',
  'agent.agentConfigured': '{id}（已配置）',
  'agent.modelLabel': 'Agent 模型',
  'agent.modelPlaceholder': '选择探测到的模型',
  'agent.modelInputPlaceholder': '为所选 Agent 输入自定义模型名',
  'agent.refreshButton': '刷新 Agent',
  'agent.discovering': '探测中…',
  'agent.issuesTitle': 'Agent 探测提示',
  'agent.discoveredAt': '探测时间：{date}',
  'agent.discoveredSummary': '已发现 {agents} 个 Agent · {models} 个模型',
  'agent.noCompatible': '没有可用的兼容 Agent。',
  'agent.notInstalledHint': '请安装 kimi、codex 或 opencode 后刷新。',
  'agent.noModels': '未发现可用模型，可手动填写模型名。',

  // Project tab (project-level overrides)
  'project.intro': '仅作用于当前项目「{name}」；未自定义项自动继承全局默认配置。',
  'project.sourcesNoBot': '采集源：Orca 任务 + 项目对话',
  'project.sourcesBot': '采集源：Orca 任务 + 项目对话 + 关联 Bot（{bots}）拍板',
  'project.modelCard': '模型覆写',
  'project.modelDesc': '为本项目单独指定执行引擎与模型；关闭即恢复继承全局。',
  'project.scheduleCard': '定时频率覆写',
  'project.scheduleDesc': '为本项目单独指定整理周期、时间与休眠策略；关闭即恢复继承全局。',
  'project.rulesCard': '提炼规则覆写',
  'project.rulesDesc': '为本项目单独指定提炼规则；关闭或留空时继承全局默认规则。',
  'project.maxNotesCard': '记忆上限覆写',
  'project.maxNotesDesc': '为本项目单独设置活跃记忆上限；关闭即继承全局上限。0 表示不限。',
  'project.rejectedCard': '拒绝名单与维护',
  'project.rejectedDesc': '管理本项目不再生成的记忆，并清理到期的临时记忆。',
  'project.overrideToggle': '自定义覆写',
  'project.currentInherited': '当前：继承全局（{value}）',
  'project.currentOverride': '当前：本项目自定义（{value}）',
  'project.rulesInherited': '当前：继承全局默认规则',
  'project.rulesOverride': '当前：本项目自定义规则',
  'project.restoreInheritance': '恢复继承全局',
  'project.clearOverride': '清除覆写',
  'project.sweepButton': '清理本项目过期临时记忆',
  'project.sweeping': '清理中…',
  'project.noProject': '请先选择一个项目。',
  'project.unavailableTitle': '本项目设置暂不可用',
  'project.unavailableDesc': '无法加载当前项目的覆写信息，请点击刷新重试。',

  // Global runs & usage view
  'runs.back': '← 返回项目',
  'runs.title': '运行记录与消耗',
  'runs.refreshTooltip': '重新加载运行记录与 Token 消耗',
  'runs.range.today': '今日',
  'runs.range.7d': '近 7 天',
  'runs.range.all': '全部',
  'runs.schedule.statusOff': '全局定时未开启，仅手动整理',
  'runs.schedule.statusOn': '全局定时已开 · {short} · {n} 个项目启用|全局定时已开 · {short} · {n} 个项目启用',
  'runs.schedule.nextRun': '下次预计 {next}',
  'runs.schedule.openSettings': '去设置',
  'runs.metrics.apiCalls': '真实调用',
  'runs.metrics.skipped': '0-Token 跳过',
  'runs.metrics.tokens': 'Token 消耗',
  'runs.metrics.duration': '平均耗时 / 失败',
  'runs.metrics.calls': '{n} 次|{n} 次',
  'runs.metrics.skippedCalls': '{n} 次',
  'runs.metrics.cliUnmeasured': '其中 {n} 次 CLI 无法统计 Token',
  'runs.metrics.skippedHint': '未触发模型',
  'runs.metrics.tokenHint': '↑输入 {prompt} ↓输出 {completion}',
  'runs.metrics.durationValue': '{duration} · {failed} 失败',
  'runs.usage.heading': '按项目消耗分布',
  'runs.usage.meta': '{apiCalls} 次调用 · {skipped} 次跳过|{apiCalls} 次调用 · {skipped} 次跳过',
  'runs.usage.empty': '暂无项目消耗记录。',
  'runs.filter.projectLabel': '项目',
  'runs.filter.allProjects': '全部项目',
  'runs.filter.triggerLabel': '触发源',
  'runs.filter.triggerAll': '全部',
  'runs.timelineHeading': '异步执行流水',
  'runs.trigger.scheduled': '定时',
  'runs.trigger.catch-up': '补跑',
  'runs.trigger.debounce': '准实时',
  'runs.trigger.manual': '手动',
  'runs.trigger.preview': '预览',
  'runs.status.completed': '完成',
  'runs.status.skipped': '0-tok 跳过',
  'runs.status.preview': '预览',
  'runs.status.error': '失败',
  'runs.auditBadge': '存量巡检',
  'runs.token.zero': '0 tok（无新增任务）',
  'runs.token.cliUnmeasured': 'CLI 无法统计',
  'runs.token.detail': '输入 {prompt} · 输出 {completion} · 合计 {total}',
  'runs.expand': '展开明细',
  'runs.collapse': '收起明细',
  'runs.detail.summary': '摘要',
  'runs.detail.model': '模型',
  'runs.detail.mode': '模式',
  'runs.detail.collected': '采集条数',
  'runs.detail.tokens': 'Token 消耗',
  'runs.detail.counts': '变更',
  'runs.detail.duration': '耗时',
  'runs.detail.commit': '提交',
  'runs.errorReason': '错误：{error}',
  'runs.emptyTitle': '暂无运行记录',
  'runs.emptyDesc': '当前时间范围内没有异步整理记录。执行一次整理或开启全局定时整理后再来查看。',
  'runs.errorTitle': '运行记录暂不可用',
  'runs.errorDesc': '无法加载运行记录与 Token 消耗，请点击刷新重试。',
  'runs.loading': '正在加载运行记录',
  'runs.next.today': '今天 {time}',
  'runs.next.tomorrow': '明日 {time}',

  // Global defaults view
  'global.back': '← 返回项目',
  'global.title': '全局默认设置',
  'global.intro': '以下配置为全局默认，对所有未单独覆写的项目生效。',
  'global.executionHeading': '执行引擎与默认模型',
  'global.scheduleHeading': '全局定时调度',
  'global.limitsHeading': '记忆上限',
  'global.rulesHeading': '全局默认提炼规则',
  'global.languageHeading': '界面语言',
  'global.defaultModelLabel': '默认模型',
  'global.loading': '正在加载全局默认设置',
  'global.errorTitle': '全局默认设置加载失败',
  'global.errorDesc': '无法加载全局默认设置，请点击刷新重试。',

  // Recycle bin
  'trash.heading': '回收站（7 天内可找回）',
  'trash.countLabel': '{n} 条可找回',
  'trash.empty': '近 7 天没有可找回的已删除记忆。',
  'trash.daysLeft': '剩余 {n} 天可找回',
  'trash.deletedAt': '删除于 {date}',
  'trash.reasonLabel': '删除原因：{reason}',
  'trash.reasonManual': '手动删除',
  'trash.reasonRejected': '删除并拒绝',
  'trash.reasonUnknown': '未记录',
  'trash.showContent': '展开正文',
  'trash.hideContent': '收起正文',
  'trash.restore': '恢复',
  'trash.restoring': '恢复中…',
  'trash.purge': '彻底删除',
  'trash.purging': '删除中…',
  'trash.contentLabel': '已删除正文',
  'trash.listLabel': '回收站条目',
  'trash.open': '回收站',
  'trash.back': '返回',
  'trash.viewDesc': '已删除的记忆会保留 7 天，可随时恢复找回。',
  'trash.emptyTitle': '回收站为空',
  'trash.restoreSelected': '恢复所选',
  'trash.purgeSelected': '删除所选',
  'trash.purgeAll': '清空回收站',
  'trash.confirmPurgeSelected': '确认彻底删除所选 {n} 条？删除后不可恢复。',
  'trash.confirmPurgeSelectedButton': '确认删除',
  'trash.confirmPurgeAll': '确认清空回收站全部 {n} 条？全部永久删除、不可恢复。',
  'trash.confirmPurgeAllButton': '确认清空全部',

  // Selection & batch actions
  'batch.selectAll': '全选',
  'batch.selected': '已选 {n}',
  'batch.selectItem': '选择 {title}',
  'noteBatch.toggle': '多选',
  'noteBatch.label': '批量操作',
  'noteBatch.cancel': '取消多选',
  'noteBatch.delete': '移入回收站',
  'noteBatch.confirmDelete': '将所选 {n} 条移入回收站（7 天内可找回）。',
  'noteBatch.confirmDeleteButton': '确认移入',

  // Note form validation
  'noteForm.errorTitleRequired': '请填写标题。',
  'noteForm.errorTitleTooLong': '标题不能超过 200 个字符。',
  'noteForm.errorCategory': '请选择有效的分类。',
  'noteForm.errorDescriptionRequired': '请填写描述。',
  'noteForm.errorDescriptionTooLong': '描述不能超过 500 个字符。',
  'noteForm.errorWhyRequired': '请填写为什么重要。',
  'noteForm.errorHowRequired': '请填写怎么用。',
  'noteForm.errorExpiresRequired': '临时记忆需要填写到期时间。',
  'noteForm.errorExpiresInvalid': '到期时间格式无效，请使用 ISO 8601 格式（例如 2026-01-31T00:00:00.000Z）。'
}

export { EN, ZH }

export const MESSAGES = {
  en: EN,
  'zh-CN': ZH
}

export const MESSAGE_KEYS = Object.keys(EN)

// ---------------------------------------------------------------------------------------------
// i18n core
// ---------------------------------------------------------------------------------------------

function isZhLocale(locale) {
  return locale === 'zh-CN'
}

function interpolate(template, vars) {
  if (!vars || typeof vars !== 'object') return template
  let out = template
  for (const [key, value] of Object.entries(vars)) {
    const replacement = value === undefined || value === null ? '' : String(value)
    out = out.split(`{${key}}`).join(replacement)
  }
  return out
}

export function translate(locale, key, vars) {
  const table = isZhLocale(locale) ? ZH : EN
  const lookupKey = typeof key === 'string' ? key : String(key ?? '')
  let template = table[lookupKey]
  if (typeof template !== 'string' || template.length === 0) template = EN[lookupKey]
  if (typeof template !== 'string' || template.length === 0) return lookupKey
  return interpolate(template, vars)
}

export function translatePlural(locale, key, count, vars) {
  const table = isZhLocale(locale) ? ZH : EN
  const lookupKey = typeof key === 'string' ? key : String(key ?? '')
  let raw = table[lookupKey]
  if (typeof raw !== 'string' || raw.length === 0) raw = EN[lookupKey]
  if (typeof raw !== 'string' || raw.length === 0) return lookupKey
  const parts = raw.split('|')
  const form = parts.length > 1 ? (count === 1 ? parts[0] : parts[1]) : raw
  return interpolate(form, { n: count, ...(vars && typeof vars === 'object' ? vars : {}) })
}

export function missingTranslations() {
  const missing = []
  const keys = new Set([...Object.keys(EN), ...Object.keys(ZH)])
  for (const key of keys) {
    const en = EN[key]
    const zh = ZH[key]
    if (typeof en !== 'string' || en.length === 0) missing.push(key)
    else if (typeof zh !== 'string' || zh.length === 0) missing.push(key)
  }
  return missing
}

function containsChineseTag(tag) {
  if (typeof tag !== 'string') return false
  const lower = tag.trim().toLowerCase()
  if (!lower) return false
  return /(^|[^a-z])zh([^a-z]|$)/.test(lower) || lower.includes('zh_') || lower.includes('zh-')
}

function explicitLocale(setting) {
  if (typeof setting !== 'string') return null
  const normalized = setting.trim().toLowerCase().replace(/_/g, '-')
  if (!normalized || normalized === 'auto') return null
  if (normalized === 'zh' || normalized.startsWith('zh-')) return 'zh-CN'
  if (normalized === 'en' || normalized.startsWith('en-')) return 'en'
  return null
}

export function resolveLocale(setting, hints = {}) {
  const explicit = explicitLocale(setting)
  if (explicit) return explicit
  const source = hints && typeof hints === 'object' ? hints : {}
  const candidates = []
  if (typeof source.orcaLocale === 'string' && source.orcaLocale.trim()) {
    candidates.push(source.orcaLocale)
  }
  if (typeof source.navigatorLanguage === 'string' && source.navigatorLanguage.trim()) {
    candidates.push(source.navigatorLanguage)
  }
  const env = source.env && typeof source.env === 'object' ? source.env : null
  if (env) {
    for (const key of ['LC_ALL', 'LC_MESSAGES', 'LANG', 'LANGUAGE']) {
      const value = env[key]
      if (typeof value === 'string' && value.trim()) candidates.push(value)
    }
  }
  if (candidates.some(containsChineseTag)) return 'zh-CN'
  if (candidates.length > 0) return 'en'
  return 'zh-CN'
}

// ---------------------------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------------------------

export function categoryLabel(locale, category) {
  if (category === 'reference' || category === 'convention' || category === 'temp') {
    return translate(locale, `category.${category}`)
  }
  return typeof category === 'string' ? category : ''
}

export function categoryShortLabel(locale, category) {
  if (category === 'reference' || category === 'convention' || category === 'temp') {
    return translate(locale, `category.short.${category}`)
  }
  return typeof category === 'string' ? category : ''
}

export function modeLabel(locale, mode) {
  if (mode === 'openai-http') return translate(locale, 'mode.openai-http')
  if (mode === 'agent-cli') return translate(locale, 'mode.agent-cli')
  return '—'
}

export function actionLabel(locale, action) {
  if (action === 'add' || action === 'update' || action === 'delete' || action === 'noop') {
    return translate(locale, `action.${action}`)
  }
  return typeof action === 'string' ? action : ''
}

export function planStatusLabel(locale, status) {
  if (status === 'apply' || status === 'skip' || status === 'noop' || status === 'applied') {
    return translate(locale, `planStatus.${status}`)
  }
  return typeof status === 'string' ? status : ''
}

export function resultStatusLabel(locale, status) {
  if (status === 'completed' || status === 'preview' || status === 'skipped') {
    return translate(locale, `resultStatus.${status}`)
  }
  return typeof status === 'string' ? status : ''
}

export function frequencyLabel(locale, frequency) {
  if (frequency === 'daily' || frequency === 'every-2-days' || frequency === 'weekly') {
    return translate(locale, `frequency.${frequency}`)
  }
  return typeof frequency === 'string' ? frequency : ''
}

function weekdayNumber(value) {
  const n = typeof value === 'string' && value.trim() ? Number(value) : value
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 6 ? n : null
}

export function weekdayLabel(locale, weekday) {
  const day = weekdayNumber(weekday)
  if (day === null) return ''
  return translate(locale, `weekday.${day}`)
}

export function weekdayShortLabel(locale, weekday) {
  const day = weekdayNumber(weekday)
  if (day === null) return ''
  return translate(locale, `weekday.short.${day}`)
}

export function missedPolicyLabel(locale, policy) {
  if (policy === 'catch-up' || policy === 'skip') {
    return translate(locale, `missed.${policy}`)
  }
  return typeof policy === 'string' ? policy : ''
}

export function formatAgentInstallLabel(locale, id, installed) {
  const value = typeof id === 'string' ? id.trim() : ''
  if (!value) return ''
  return translate(locale, installed ? 'agent.agentInstalled' : 'agent.agentNotInstalled', { id: value })
}

// ---------------------------------------------------------------------------------------------
// Backend message localization
// ---------------------------------------------------------------------------------------------

const SECRET_REDACTIONS = [
  { pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g, replacement: '[redacted]' },
  { pattern: /sk-[A-Za-z0-9_-]{16,}/g, replacement: '[redacted]' },
  { pattern: /gh[pousr]_[A-Za-z0-9]{20,}/g, replacement: '[redacted]' },
  { pattern: /github_pat_[A-Za-z0-9_]{20,}/g, replacement: '[redacted]' },
  { pattern: /(?:AKIA|ASIA)[0-9A-Z]{16}/g, replacement: '[redacted]' },
  { pattern: /Bearer\s+[A-Za-z0-9._~+/-]{12,}=*/g, replacement: 'Bearer [redacted]' },
  { pattern: /xox[baprs]-[A-Za-z0-9-]{10,}/g, replacement: '[redacted]' },
  { pattern: /glpat-[A-Za-z0-9_-]{16,}/g, replacement: '[redacted]' },
  { pattern: /AIza[0-9A-Za-z_-]{30,}/g, replacement: '[redacted]' }
]

function redactSecrets(text) {
  let out = typeof text === 'string' ? text : ''
  for (const entry of SECRET_REDACTIONS) out = out.replace(entry.pattern, entry.replacement)
  return out
}

const CREDENTIAL_KINDS_ZH = {
  'OpenAI/Anthropic-style API key': 'API 密钥',
  'GitHub token': 'GitHub 令牌',
  'GitHub fine-grained token': 'GitHub 细粒度令牌',
  'AWS access key id': 'AWS 访问密钥 ID',
  'AWS access key': 'AWS 访问密钥',
  'Bearer token': 'Bearer 令牌',
  'private key header': '私钥',
  'Private key': '私钥',
  'Slack token': 'Slack 令牌',
  'GitLab token': 'GitLab 令牌',
  'Google API key': 'Google API 密钥'
}

const MODEL_OUTPUT_DETAILS_ZH = {
  'empty response': '响应为空',
  '"actions" must be an array or object': '"actions" 必须是数组或对象',
  'missing "actions" array': '缺少 "actions" 数组',
  'expected a JSON object or array': '应为 JSON 对象或数组',
  'unrecognized JSON': '无法识别的 JSON',
  'invalid JSON': '无效的 JSON'
}

const REQUIRED_FIELD_ZH = {
  title: '请填写标题。',
  description: '请填写描述。',
  why: '请填写为什么重要。',
  how: '请填写如何应用。'
}

const ERROR_EXACT_ZH = {
  'Invalid date.': '日期无效。',
  'Project path is required.': '需要项目路径。',
  'Project path is invalid.': '项目路径无效。',
  'Invalid project id.': '项目 ID 无效。',
  'Slug must be 1-64 lowercase letters, digits or hyphens.': 'Slug 只能包含 1–64 位小写字母、数字或连字符。',
  'title is required.': '请填写标题。',
  'description is required.': '请填写描述。',
  'why is required.': '请填写为什么重要。',
  'how is required.': '请填写如何应用。',
  'Title is required': '请填写标题。',
  'Title is required.': '请填写标题。',
  'Description is required': '请填写描述。',
  'Description is required.': '请填写描述。',
  'Why is required': '请填写为什么重要。',
  'Why is required.': '请填写为什么重要。',
  'How is required': '请填写如何应用。',
  'How is required.': '请填写如何应用。',
  'title must be 200 characters or fewer.': '标题不能超过 200 个字符。',
  'description must be 500 characters or fewer.': '描述不能超过 500 个字符。',
  'category must be reference, convention or temp.': '分类必须是 reference、convention 或 temp。',
  'Note input is required.': '需要记忆内容。',
  'expiresAt must be an ISO date string.': '过期时间必须是 ISO 日期字符串。',
  'source must be manual or auto.': '来源必须是 manual 或 auto。',
  'API key is required.': '需要 API 密钥。',
  'API key must not be empty': 'API 密钥不能为空。',
  'Project input is required.': '需要项目信息。',
  'Project has no stored memories yet': '该项目尚未保存任何记忆。',
  'Project has no stored memories yet.': '该项目尚未保存任何记忆。',
  'Project has no Git history yet': '该项目暂无 Git 历史。',
  'Project has no Git history yet.': '该项目暂无 Git 历史。',
  'A consolidation is already running for this project.': '该项目已有整理任务在运行。',
  'Model is required for openai-http mode.': 'OpenAI 兼容接口模式需要填写模型。',
  'Base URL is required for openai-http mode.': 'OpenAI 兼容接口模式需要填写接口地址。',
  'Base URL is required.': '需要接口地址。',
  'Model response did not contain message content.': '模型响应中没有消息内容。',
  'Model request was aborted.': '模型请求已取消。',
  'Agent CLI run was aborted.': 'Agent CLI 执行已取消。',
  'Git history is unavailable.': 'Git 历史不可用。',
  'Invalid commit reference.': '提交引用无效。',
  'Rollback commit failed.': '回滚提交失败。',
  'Project storage is unreadable': '无法读取项目存储。',
  'Consolidation input is required.': '需要整理参数。',
  'Project id is required.': '需要项目 ID。',
  'Trash id is required.': '需要回收站条目 ID。',
  'Invalid trash id.': '回收站条目 ID 无效。',
  'Trash entry content is not restorable.': '回收站条目内容无法恢复。',
  'scheduleOverride must be an object or null': '定时覆盖必须是对象或 null。',
  'modelOverride must be an object or null': '模型覆盖必须是对象或 null。',
  'maxNotes must be 0 (unlimited) or an integer between 20 and 1000.':
    '单项目记忆上限必须是 0（不限）或 20 到 1000 之间的整数。',
  'No applicable plan actions selected.': '请至少选择一条可执行的建议。',
  'Apply plan input is required.': '需要应用计划的参数。',
  'No models found. Check the Base URL or start a local OpenAI-compatible gateway.':
    '未发现任何模型。请检查接口地址，或先启动本地 OpenAI 兼容网关。',
  'Agent CLI output exceeded 4MB': 'Agent CLI 输出超过 4 MB。',
  'response body is not readable': '响应体无法读取。'
}

function localizeErrorMessageInner(locale, message, depth) {
  const value =
    typeof message === 'string'
      ? message
      : message instanceof Error
        ? message.message || ''
        : message === null || message === undefined
          ? ''
          : String(message)
  if (!value) return ''
  if (!isZhLocale(locale)) return redactSecrets(value)
  const trimmed = value.trim()
  if (!trimmed) return value

  if (Object.prototype.hasOwnProperty.call(ERROR_EXACT_ZH, trimmed)) {
    return redactSecrets(ERROR_EXACT_ZH[trimmed])
  }

  let match

  match = /^Project not found:\s*(.+?)\.?\s*Select a registered project or pass its path\.\s*$/.exec(trimmed)
  if (match) return redactSecrets(`未找到项目：${match[1]}。请选择一个已注册的项目，或传入项目路径。`)

  match = /^Project not found:\s*(.+)$/.exec(trimmed)
  if (match) return redactSecrets(`未找到项目：${match[1]}`)

  match = /^Note not found:\s*(.+)$/.exec(trimmed)
  if (match) return redactSecrets(`未找到记忆：${match[1]}`)

  match = /^Trash entry not found:\s*(.+)$/.exec(trimmed)
  if (match) return redactSecrets(`未找到回收站条目：${match[1]}`)

  match = /^Trash entry has expired:\s*(.+)$/.exec(trimmed)
  if (match) return redactSecrets(`回收站条目已过期：${match[1]}`)

  match = /^Unknown commit:\s*(.+)$/.exec(trimmed)
  if (match) return redactSecrets(`未知提交：${match[1]}`)

  match = /^Invalid expiresAt:\s*(.*)$/.exec(trimmed)
  if (match) return redactSecrets(`过期时间无效：${match[1]}`)

  match = /^Unable to allocate a unique slug for "(.*)"\.?$/.exec(trimmed)
  if (match) return redactSecrets(`无法为“${match[1]}”生成唯一 slug。`)

  match = /^Unable to read commit:\s*(.*)$/.exec(trimmed)
  if (match) return redactSecrets(`无法读取提交：${match[1]}`)

  match = /^Unable to rollback to commit:\s*(.+)$/.exec(trimmed)
  if (match) return redactSecrets(`无法回滚到提交：${match[1]}`)

  match = /^Model request timed out after (\d+)ms\.?$/.exec(trimmed)
  if (match) return `模型请求超时（${match[1]} ms）。`

  match = /^Agent CLI timed out after (\d+)ms\.?$/.exec(trimmed)
  if (match) return `Agent CLI 执行超时（${match[1]} ms）。`

  match = /^Agent CLI failed:\s*(.*)$/.exec(trimmed)
  if (match) return redactSecrets(`Agent CLI 执行失败：${match[1]}`)

  match = /^Agent CLI exited with code (null|\d+)(?:\s*\(([^)]+)\))?(?::\s*(.*))?$/.exec(trimmed)
  if (match) {
    const code = match[1]
    const signal = match[2]
    const tail = match[3] ? `：${match[3]}` : ''
    if (code === 'null') {
      return redactSecrets(signal ? `Agent CLI 被信号 ${signal} 终止${tail}` : `Agent CLI 未正常退出${tail}`)
    }
    return redactSecrets(`Agent CLI 退出码为 ${code}${signal ? `（${signal}）` : ''}${tail}`)
  }

  match = /^Model request failed:\s*(.*)$/.exec(trimmed)
  if (match) return redactSecrets(`模型请求失败：${match[1]}`)

  match = /^Model response was not valid JSON:\s*(.*)$/.exec(trimmed)
  if (match) return redactSecrets(`模型响应不是有效的 JSON：${match[1]}`)

  match = /^Unsupported execution mode:\s*(.*)$/.exec(trimmed)
  if (match) return redactSecrets(`不支持的执行模式：${match[1]}`)

  match = /^Unsupported agent CLI:\s*(.*)$/.exec(trimmed)
  if (match) {
    const raw = match[1] === '(empty)' ? '（空）' : match[1]
    return redactSecrets(`不支持的 Agent CLI：${raw}`)
  }

  match = /^Model discovery failed for (.*)$/.exec(trimmed)
  if (match) return redactSecrets(`模型探测失败：${match[1]}`)

  match = /^Model did not return valid JSON actions:\s*(.*)$/.exec(trimmed)
  if (match) {
    const rawDetail = match[1].trim()
    const detail = MODEL_OUTPUT_DETAILS_ZH[rawDetail] ?? rawDetail
    return redactSecrets(`模型未返回有效的 JSON 操作：${detail}`)
  }

  match = /^Model endpoint returned HTTP (\d+)(?::\s*(.*))?$/.exec(trimmed)
  if (match) {
    return redactSecrets(`模型接口返回 HTTP ${match[1]}${match[2] ? `：${match[2]}` : ''}`)
  }

  match = /^orca agent models --json exited with code (\d+)$/.exec(trimmed)
  if (match) return `orca agent models --json 退出码为 ${match[1]}`

  match = /^orca agent models exited with code (\d+)$/.exec(trimmed)
  if (match) return `orca agent models 退出码为 ${match[1]}`

  match = /^orca agent models --json failed:\s*(.*)$/.exec(trimmed)
  if (match) return redactSecrets(`orca agent models --json 执行失败：${match[1]}`)

  match = /^orca agent models failed:\s*(.*)$/.exec(trimmed)
  if (match) return redactSecrets(`orca agent models 执行失败：${match[1]}`)

  match = /^Note is (\d+) bytes; the limit is 16384 bytes.*$/.exec(trimmed)
  if (match) return `记忆内容为 ${match[1]} 字节，超过 16384 字节上限，请精简后再保存。`

  match = /^This project already has (\d+) active memories.*$/.exec(trimmed)
  if (match) return `该项目已有 ${match[1]} 条活跃记忆，请先删除或清理后再保存。`

  match = /^Potential credential detected \((.*?)\).*$/.exec(trimmed)
  if (match) {
    const kind = CREDENTIAL_KINDS_ZH[match[1]] ?? '疑似密钥'
    return `检测到疑似凭据（${kind}），请移除后再保存。`
  }

  match = /^Project Memory consolidation failed:\s*(.*)$/.exec(trimmed)
  if (match) {
    const detail = depth < 2 ? localizeErrorMessageInner(locale, match[1], depth + 1) : match[1]
    return redactSecrets(`项目记忆整理失败：${detail}`)
  }

  match = /^(title|description|why|how) is required\.?$/i.exec(trimmed)
  if (match) {
    const field = match[1].toLowerCase()
    return REQUIRED_FIELD_ZH[field] ?? `请填写${field}。`
  }

  match = /^Project has no stored memories yet\.?$/i.exec(trimmed)
  if (match) return '该项目尚未保存任何记忆。'

  match = /^Project has no Git history yet\.?$/i.exec(trimmed)
  if (match) return '该项目暂无 Git 历史。'

  match = /^A consolidation is already running for this project\.?$/i.exec(trimmed)
  if (match) return '该项目已有整理任务在运行。'

  match = /^No applicable plan actions selected\.?$/i.exec(trimmed)
  if (match) return '请至少选择一条可执行的建议。'

  match = /^Apply plan input is required\.?$/i.exec(trimmed)
  if (match) return '需要应用计划的参数。'

  match = /^API key must not be empty\.?$/i.exec(trimmed)
  if (match) return 'API 密钥不能为空。'

  match = /^No models found\. Check the Base URL or start a local OpenAI-compatible gateway\.?$/i.exec(trimmed)
  if (match) return '未发现任何模型。请检查接口地址，或先启动本地 OpenAI 兼容网关。'

  match = /^Project storage is unreadable.*$/i.exec(trimmed)
  if (match) return '无法读取项目存储。'

  match = /^Invalid date\.?$/i.exec(trimmed)
  if (match) return '日期无效。'

  match = /^Project path is required\.?$/i.exec(trimmed)
  if (match) return '需要项目路径。'

  return redactSecrets(value)
}

export function localizeErrorMessage(locale, message) {
  return localizeErrorMessageInner(locale, message, 0)
}

const PLAN_REASON_EXACT_ZH = {
  'missing-title': '缺少标题',
  'invalid-category': '分类无效',
  'missing-description': '缺少描述',
  'missing-why': '缺少原因（Why）',
  'missing-how': '缺少应用方式（How）',
  'title-too-long': '标题过长',
  'description-too-long': '描述过长',
  'invalid-expires-at': '过期时间格式无效',
  'secret-detected': '检测到疑似凭据',
  rejected: '已在拒绝名单中',
  'limit-reached': '已达到活跃记忆上限',
  'note-too-large': '超过 16384 字节上限',
  'not-found': '未找到目标记忆',
  'missing-slug': '缺少目标 slug',
  'save-failed': '保存失败'
}

export function localizePlanReason(locale, reason) {
  const value = typeof reason === 'string' ? reason.trim() : ''
  if (!value) return ''
  if (!isZhLocale(locale)) return value
  if (Object.prototype.hasOwnProperty.call(PLAN_REASON_EXACT_ZH, value)) {
    return PLAN_REASON_EXACT_ZH[value]
  }
  let match = /^Action limit reached \(max (\d+) per run\)$/.exec(value)
  if (match) return `已达到单次操作上限（最多 ${match[1]} 条）`
  match = /^Unsupported action type:\s*(.*)$/.exec(value)
  if (match) return `不支持的操作类型：${match[1]}`
  match = /^Unsupported action:\s*(.*)$/.exec(value)
  if (match) return `不支持的操作：${match[1]}`
  return localizeErrorMessageInner(locale, value, 0)
}

export function localizeCommitSubject(locale, subject) {
  const value = typeof subject === 'string' ? subject : ''
  if (!value || !isZhLocale(locale)) return value
  let match = /^mem: add (.+)$/.exec(value)
  if (match) return `记忆：新增 ${match[1]}`
  match = /^mem: update watermark$/.exec(value)
  if (match) return '记忆：更新整理进度'
  match = /^mem: update (.+)$/.exec(value)
  if (match) return `记忆：更新 ${match[1]}`
  match = /^mem: delete (.+)$/.exec(value)
  if (match) return `记忆：删除 ${match[1]}`
  match = /^mem: expire (.+)$/.exec(value)
  if (match) return `记忆：清理过期 ${match[1]}`
  if (value === 'mem: rebuild index') return '记忆：重建索引'
  match = /^mem: reject (.+)$/.exec(value)
  if (match) return `记忆：加入拒绝名单 ${match[1]}`
  match = /^mem: unreject (.+)$/.exec(value)
  if (match) return `记忆：移出拒绝名单 ${match[1]}`
  match = /^consolidate: \+(\d+) ~(\d+) -(\d+) !(\d+)$/.exec(value)
  if (match) {
    return `整理：新增 ${match[1]}、更新 ${match[2]}、删除 ${match[3]}、过期 ${match[4]}`
  }
  match = /^project: update (.+)$/.exec(value)
  if (match) return `项目：更新 ${match[1]}`
  match = /^rollback: restore to (.+)$/.exec(value)
  if (match) return `回滚：恢复到 ${match[1]}`
  return value
}

const RUN_SUMMARY_ZH = {
  'No new work items; model call skipped.': '没有新的工作内容，已跳过模型调用。',
  'No new work items; model call skipped': '没有新的工作内容，已跳过模型调用。',
  'No new work items; skipped model call.': '没有新的工作内容，已跳过模型调用。',
  'No new work items; skipped model call': '没有新的工作内容，已跳过模型调用。',
  'Consolidation completed.': '整理完成。',
  'Consolidation completed': '整理完成。',
  'Consolidated incremental work.': '已完成本次增量整理。',
  'Consolidated incremental work': '已完成本次增量整理。',
  'Dry run preview.': '预览完成。',
  'Dry run preview': '预览完成。',
  'Existing-memory audit completed.': '存量巡检完成。',
  'Existing-memory audit completed': '存量巡检完成。',
  'Existing-memory audit preview.': '存量巡检预览完成。',
  'Existing-memory audit preview': '存量巡检预览完成。',
  'Applied selected audit plan.': '已应用所选巡检建议。',
  'Consolidation failed': '整理失败',
  'Consolidation failed.': '整理失败'
}

export function localizeRunSummary(locale, summary) {
  const value = typeof summary === 'string' ? summary : ''
  if (!value || !isZhLocale(locale)) return value
  if (Object.prototype.hasOwnProperty.call(RUN_SUMMARY_ZH, value)) return RUN_SUMMARY_ZH[value]
  return value
}

export function consolidateStatusLine(locale, source) {
  const item = source && typeof source === 'object' ? source : null
  if (!item) return ''
  const countsSource =
    item.counts && typeof item.counts === 'object' && !Array.isArray(item.counts)
      ? item.counts
      : item
  const added = safeNonNegativeCount(countsSource.added)
  const updated = safeNonNegativeCount(countsSource.updated)
  const deleted = safeNonNegativeCount(countsSource.deleted)
  const time = formatClockTime(item.ranAt || item.at) || '—'
  const status = typeof item.status === 'string' ? item.status : ''
  const hasError = typeof item.error === 'string' && item.error.trim().length > 0
  if (hasError || status === 'error') {
    return translate(locale, 'consolidate.lastRunFailed', { time })
  }
  if (status === 'skipped' || (typeof item.skippedReason === 'string' && item.skippedReason.trim())) {
    return translate(locale, 'consolidate.lastRunSkipped', { time })
  }
  if (item.dryRun === true || status === 'preview') {
    return translate(locale, 'consolidate.lastRunPreview', { time, added, updated, deleted })
  }
  return translate(locale, 'consolidate.lastRunSummary', { time, added, updated, deleted })
}

export function localizeGitStat(locale, stat) {
  const value = typeof stat === 'string' ? stat : ''
  if (!value || !isZhLocale(locale)) return value
  return value.replace(
    /(\d+) files? changed(?:, (\d+) insertions?\(\+\))?(?:, (\d+) deletions?\(-\))?/g,
    (_all, files, insertions, deletions) => {
      const bits = [`${files} 个文件变更`]
      if (insertions !== undefined) bits.push(`新增 ${insertions} 行`)
      if (deletions !== undefined) bits.push(`删除 ${deletions} 行`)
      return bits.join('，')
    }
  )
}

// ---------------------------------------------------------------------------------------------
// Date, expiry & schedule formatting
// ---------------------------------------------------------------------------------------------

function pad2(value) {
  return String(value).padStart(2, '0')
}

function toDate(value) {
  if (value instanceof Date) {
    const time = value.getTime()
    return Number.isFinite(time) ? value : null
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? null : date
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return null
    const date = new Date(trimmed)
    return Number.isNaN(date.getTime()) ? null : date
  }
  return null
}

function toTimestamp(value) {
  const date = toDate(value)
  return date ? date.getTime() : NaN
}

function normalizeNow(now) {
  if (now instanceof Date) {
    const time = now.getTime()
    return Number.isFinite(time) ? time : Date.now()
  }
  if (typeof now === 'number' && Number.isFinite(now)) return now
  if (typeof now === 'string' && now.trim()) {
    const parsed = Date.parse(now)
    if (Number.isFinite(parsed)) return parsed
  }
  return Date.now()
}

export function formatDateTime(iso) {
  const date = toDate(iso)
  if (!date) return ''
  return `${String(date.getFullYear()).padStart(4, '0')}-${pad2(date.getMonth() + 1)}-${pad2(
    date.getDate()
  )} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

export function formatClockTime(iso) {
  const date = toDate(iso)
  if (!date) return ''
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

export function formatDate(iso) {
  const date = toDate(iso)
  if (!date) return ''
  return `${String(date.getFullYear()).padStart(4, '0')}-${pad2(date.getMonth() + 1)}-${pad2(
    date.getDate()
  )}`
}

export function formatRelativeTime(iso, now = Date.now(), locale = 'zh-CN') {
  const then = toTimestamp(iso)
  if (!Number.isFinite(then)) return ''
  const nowMs = normalizeNow(now)
  const rawDiff = nowMs - then
  if (rawDiff < 0) {
    return rawDiff > -86_400_000 ? translate(locale, 'time.justNow') : formatDate(iso) || translate(locale, 'time.justNow')
  }
  const diff = rawDiff
  if (diff < 60_000) return translate(locale, 'time.justNow')
  if (diff < 3_600_000) return translate(locale, 'time.minutesAgo', { n: Math.floor(diff / 60_000) })
  if (diff < 86_400_000) return translate(locale, 'time.hoursAgo', { n: Math.floor(diff / 3_600_000) })
  if (diff < 30 * 86_400_000) return translate(locale, 'time.daysAgo', { n: Math.floor(diff / 86_400_000) })
  return formatDate(iso)
}

export function formatExpiry(expiresAt, now = Date.now(), locale = 'zh-CN') {
  if (expiresAt === null || expiresAt === undefined) return ''
  if (typeof expiresAt === 'string' && !expiresAt.trim()) return ''
  const then = toTimestamp(expiresAt)
  if (!Number.isFinite(then)) return typeof expiresAt === 'string' ? expiresAt : String(expiresAt)
  const nowMs = normalizeNow(now)
  if (then <= nowMs) return translate(locale, 'expiry.expired')
  const diff = then - nowMs
  const days = Math.floor(diff / 86_400_000)
  if (days >= 1) return translate(locale, 'expiry.inDays', { n: days })
  const hours = Math.floor(diff / 3_600_000)
  if (hours >= 1) return translate(locale, 'expiry.inHours', { n: hours })
  const minutes = Math.floor(diff / 60_000)
  if (minutes >= 1) return translate(locale, 'expiry.inMinutes', { n: minutes })
  return translate(locale, 'expiry.inLessMinute')
}

export function trashRemainingDays(entry, now = Date.now()) {
  const source = entry && typeof entry === 'object' ? entry : {}
  const provided = source.remainingDays
  if (typeof provided === 'number' && Number.isFinite(provided)) {
    return Math.max(0, Math.floor(provided))
  }
  const expiresAt =
    typeof source.expiresAt === 'string' && source.expiresAt.trim() ? source.expiresAt : ''
  if (!expiresAt) return 0
  const then = toTimestamp(expiresAt)
  if (!Number.isFinite(then)) return 0
  const nowMs = normalizeNow(now)
  const diff = then - nowMs
  if (diff <= 0) return 0
  return Math.ceil(diff / 86_400_000)
}

export function trashRemainingLabel(locale, entry, now = Date.now()) {
  return translate(locale, 'trash.daysLeft', { n: trashRemainingDays(entry, now) })
}

export function trashReasonLabel(locale, reason) {
  const value = typeof reason === 'string' ? reason.trim() : ''
  if (!value) return translate(locale, 'trash.reasonUnknown')
  if (value === 'manual') return translate(locale, 'trash.reasonManual')
  if (value === 'rejected') return translate(locale, 'trash.reasonRejected')
  return value
}

export function shortSha(sha) {
  if (typeof sha !== 'string') return ''
  const value = sha.trim().toLowerCase()
  if (!value) return ''
  return value.slice(0, 7)
}

const DEFAULT_EFFECTIVE_SCHEDULE = {
  enabled: false,
  frequency: 'daily',
  timeOfDay: '03:00',
  weekday: 1,
  missedRunPolicy: 'catch-up'
}

export function isValidTimeOfDay(value) {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
}

function normalizeTimeOfDay(value, fallback) {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (isValidTimeOfDay(trimmed)) return trimmed
  }
  return fallback
}

function normalizeFrequency(value, fallback) {
  return value === 'daily' || value === 'every-2-days' || value === 'weekly' ? value : fallback
}

function normalizeMissedPolicy(value, fallback) {
  return value === 'catch-up' || value === 'skip' ? value : fallback
}

function normalizeWeekdayValue(value, fallback) {
  const day = weekdayNumber(value)
  return day === null ? fallback : day
}

function clampedRealtimeInt(value, min, max, fallback) {
  const numeric =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim()
        ? Number(value)
        : Number.NaN
  if (!Number.isFinite(numeric)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(numeric)))
}

export function normalizeRealtimeSchedule(value, base) {
  const raw = value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  const source =
    raw.realtime && typeof raw.realtime === 'object' && !Array.isArray(raw.realtime)
      ? raw.realtime
      : raw
  const fallbackSource = base && typeof base === 'object' && !Array.isArray(base) ? base : DEFAULT_REALTIME_SCHEDULE
  const fallback = {
    enabled: typeof fallbackSource.enabled === 'boolean' ? fallbackSource.enabled : false,
    minItems: clampedRealtimeInt(fallbackSource.minItems, 1, 20, DEFAULT_REALTIME_SCHEDULE.minItems),
    idleMinutes: clampedRealtimeInt(
      fallbackSource.idleMinutes,
      5,
      180,
      DEFAULT_REALTIME_SCHEDULE.idleMinutes
    ),
    cooldownMinutes: clampedRealtimeInt(
      fallbackSource.cooldownMinutes,
      5,
      360,
      DEFAULT_REALTIME_SCHEDULE.cooldownMinutes
    )
  }
  return {
    enabled:
      source.enabled === undefined || source.enabled === null
        ? fallback.enabled
        : Boolean(source.enabled),
    minItems: clampedRealtimeInt(source.minItems, 1, 20, fallback.minItems),
    idleMinutes: clampedRealtimeInt(source.idleMinutes, 5, 180, fallback.idleMinutes),
    cooldownMinutes: clampedRealtimeInt(source.cooldownMinutes, 5, 360, fallback.cooldownMinutes)
  }
}

export function effectiveRealtimeSchedule(globalSchedule, override) {
  const base = normalizeRealtimeSchedule(
    globalSchedule && typeof globalSchedule === 'object' ? globalSchedule.realtime : globalSchedule
  )
  if (!override || typeof override !== 'object' || Array.isArray(override)) return base
  if (!override.realtime || typeof override.realtime !== 'object' || Array.isArray(override.realtime)) {
    return base
  }
  return normalizeRealtimeSchedule(override.realtime, base)
}

export function describeRealtimeSchedule(locale, config) {
  const normalized = normalizeRealtimeSchedule(config)
  if (!normalized.enabled) return translate(locale, 'schedule.realtimeOff')
  return translate(locale, 'schedule.realtimeOn', {
    minItems: normalized.minItems,
    idleMinutes: normalized.idleMinutes,
    cooldownMinutes: normalized.cooldownMinutes
  })
}

function normalizeScheduleBase(schedule) {
  const source = schedule && typeof schedule === 'object' ? schedule : {}
  return {
    enabled: typeof source.enabled === 'boolean' ? source.enabled : DEFAULT_EFFECTIVE_SCHEDULE.enabled,
    frequency: normalizeFrequency(source.frequency, DEFAULT_EFFECTIVE_SCHEDULE.frequency),
    timeOfDay: normalizeTimeOfDay(source.timeOfDay, DEFAULT_EFFECTIVE_SCHEDULE.timeOfDay),
    weekday: normalizeWeekdayValue(source.weekday, DEFAULT_EFFECTIVE_SCHEDULE.weekday),
    missedRunPolicy: normalizeMissedPolicy(
      source.missedRunPolicy,
      DEFAULT_EFFECTIVE_SCHEDULE.missedRunPolicy
    )
  }
}

export function effectiveSchedule(schedule, override) {
  const base = normalizeScheduleBase(schedule)
  if (!override || typeof override !== 'object' || Array.isArray(override)) return base
  const result = { ...base }
  if (typeof override.enabled === 'boolean') {
    result.enabled = override.enabled
  }
  if (override.frequency !== undefined && override.frequency !== null) {
    result.frequency = normalizeFrequency(override.frequency, result.frequency)
  }
  if (override.timeOfDay !== undefined && override.timeOfDay !== null) {
    result.timeOfDay = normalizeTimeOfDay(override.timeOfDay, result.timeOfDay)
  }
  if (override.weekday !== undefined && override.weekday !== null) {
    result.weekday = normalizeWeekdayValue(override.weekday, result.weekday)
  }
  if (override.missedRunPolicy !== undefined && override.missedRunPolicy !== null) {
    result.missedRunPolicy = normalizeMissedPolicy(override.missedRunPolicy, result.missedRunPolicy)
  }
  return result
}

export function formatScheduleShort(locale, schedule) {
  const s = effectiveSchedule(schedule)
  if (s.frequency === 'weekly') {
    return translate(locale, 'schedule.shortWeekly', {
      day: weekdayShortLabel(locale, s.weekday),
      time: s.timeOfDay
    })
  }
  return `${frequencyLabel(locale, s.frequency)} ${s.timeOfDay}`
}

export function formatScheduleSummary(locale, schedule) {
  const s = effectiveSchedule(schedule)
  const policy = translate(locale, `schedule.policySummary.${s.missedRunPolicy}`)
  return `${formatScheduleShort(locale, s)} · ${policy}`
}

export function describeSchedule(locale, schedule) {
  const s = effectiveSchedule(schedule)
  if (!s.enabled) return translate(locale, 'schedule.describeOff')
  return translate(locale, 'schedule.describeOn', {
    short: formatScheduleShort(locale, s),
    policy: translate(locale, `schedule.policySummary.${s.missedRunPolicy}`)
  })
}

function localDayNumber(year, month, day) {
  // UTC calendar math keeps the day count immune to local DST shifts.
  return Math.round((Date.UTC(year, month, day) - Date.UTC(2024, 0, 1)) / 86_400_000)
}

function localDayDiff(fromDate, toDateObj) {
  const fromUtc = Date.UTC(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate())
  const toUtc = Date.UTC(toDateObj.getFullYear(), toDateObj.getMonth(), toDateObj.getDate())
  return Math.round((toUtc - fromUtc) / 86_400_000)
}

function timeOfDayParts(value) {
  if (!isValidTimeOfDay(value)) return null
  const [hours, minutes] = value.split(':')
  return { hours: Number(hours), minutes: Number(minutes) }
}

function validWeeklyWeekday(value) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 6
}

export function computeNextRunAt(schedule, now = new Date()) {
  if (!schedule || typeof schedule !== 'object') return null
  if (schedule.enabled !== true) return null
  const time = timeOfDayParts(schedule.timeOfDay)
  if (!time) return null
  const frequency = schedule.frequency === undefined ? 'daily' : schedule.frequency
  if (frequency !== 'daily' && frequency !== 'every-2-days' && frequency !== 'weekly') return null
  if (frequency === 'weekly' && !validWeeklyWeekday(schedule.weekday)) return null

  const nowDate = toDate(now) ?? new Date()
  const nowMs = nowDate.getTime()
  const year = nowDate.getFullYear()
  const month = nowDate.getMonth()
  const day = nowDate.getDate()
  const at = (dayOffset) =>
    new Date(year, month, day + dayOffset, time.hours, time.minutes, 0, 0)

  if (frequency === 'daily') {
    const today = at(0)
    return (today.getTime() > nowMs ? today : at(1)).toISOString()
  }

  if (frequency === 'every-2-days') {
    const dayNumber = localDayNumber(year, month, day)
    if (dayNumber % 2 === 0) {
      const today = at(0)
      return (today.getTime() > nowMs ? today : at(2)).toISOString()
    }
    // Odd days are off days; the next scheduled day is tomorrow (an even day).
    return at(1).toISOString()
  }

  const offset = (schedule.weekday - nowDate.getDay() + 7) % 7
  if (offset === 0) {
    const today = at(0)
    return (today.getTime() > nowMs ? today : at(7)).toISOString()
  }
  return at(offset).toISOString()
}

export function formatNextRunLabel(locale, iso, now = new Date()) {
  const nextDate = toDate(iso)
  if (!nextDate) return ''
  const nowDate = toDate(now) ?? new Date()
  const time = `${pad2(nextDate.getHours())}:${pad2(nextDate.getMinutes())}`
  const diff = localDayDiff(nowDate, nextDate)
  if (diff === 0) return translate(locale, 'runs.next.today', { time })
  if (diff === 1) return translate(locale, 'runs.next.tomorrow', { time })
  if (diff >= 2 && diff <= 6) {
    return `${weekdayShortLabel(locale, nextDate.getDay())} ${time}`
  }
  const monthDay = `${pad2(nextDate.getMonth() + 1)}-${pad2(nextDate.getDate())}`
  if (nextDate.getFullYear() !== nowDate.getFullYear()) {
    return `${String(nextDate.getFullYear()).padStart(4, '0')}-${monthDay} ${time}`
  }
  return `${monthDay} ${time}`
}

export function describeGlobalScheduleStatus(locale, scheduleStatus, now = new Date()) {
  const source = scheduleStatus && typeof scheduleStatus === 'object' ? scheduleStatus : {}
  if (source.enabled !== true) return translate(locale, 'runs.schedule.statusOff')
  const short = formatScheduleShort(locale, source)
  const count = safeNonNegativeCount(source.enabledProjectCount)

  let nextValue = source.nextRunAt
  if (!toDate(nextValue)) nextValue = computeNextRunAt(source, now)
  const nextLabel = formatNextRunLabel(locale, nextValue, now)

  let text = translatePlural(locale, 'runs.schedule.statusOn', count, {
    short,
    n: count
  })
  if (nextLabel) {
    text += ` · ${translate(locale, 'runs.schedule.nextRun', { next: nextLabel })}`
  }
  return text
}

export function describeScheduleWithNext(locale, schedule, now = new Date()) {
  const base = describeSchedule(locale, schedule)
  const s = effectiveSchedule(schedule)
  if (!s.enabled) return base
  const nextLabel = formatNextRunLabel(locale, computeNextRunAt(schedule, now), now)
  if (!nextLabel) return base
  return `${base} · ${translate(locale, 'runs.schedule.nextRun', { next: nextLabel })}`
}

export function headerStatusText(locale, info) {
  const source = info && typeof info === 'object' ? info : {}
  const schedule = effectiveSchedule(source.schedule)
  const rawCount = safeCount(source.noteCount)
  const noteCount = rawCount > 0 ? Math.floor(rawCount) : 0
  if (source.enabled === true) {
    const short = formatScheduleShort(locale, schedule)
    const key = source.scheduleSource === 'project' ? 'header.statusProject' : 'header.statusScheduled'
    return translatePlural(locale, key, noteCount, { n: noteCount, short })
  }
  return translatePlural(locale, 'header.statusManual', noteCount, { n: noteCount })
}

// ---------------------------------------------------------------------------------------------
// Memories view model
// ---------------------------------------------------------------------------------------------

function searchableText(value) {
  return typeof value === 'string' ? value.toLowerCase() : ''
}

export function projectOptionLabel(project) {
  if (!project || typeof project !== 'object') return ''
  const name = typeof project.name === 'string' ? project.name.trim() : ''
  if (name) return name
  const projectPath = typeof project.path === 'string' ? project.path.trim() : ''
  if (projectPath) return projectPath
  return typeof project.id === 'string' ? project.id.trim() : ''
}

export function filterNotes(notes, search, category) {
  if (!Array.isArray(notes)) return []
  const query = typeof search === 'string' ? search.trim().toLowerCase() : ''
  const filter = typeof category === 'string' && category.trim() ? category.trim() : 'all'
  return notes.filter((note) => {
    if (!note || typeof note !== 'object') return false
    if (filter !== 'all' && note.category !== filter) return false
    if (!query) return true
    const fields = [note.title, note.slug, note.description, note.why, note.how]
    return fields.some((value) => searchableText(value).includes(query))
  })
}

// ---------------------------------------------------------------------------------------------
// Remote search (pm.search) view model helpers
// ---------------------------------------------------------------------------------------------

export function isSearchActive(query) {
  return typeof query === 'string' && query.trim().length > 0
}

export function buildSearchRequestPayload(input) {
  const source = input && typeof input === 'object' ? input : {}
  const ref = source.ref && typeof source.ref === 'object' ? source.ref : {}
  const projectId = typeof ref.projectId === 'string' ? ref.projectId.trim() : ''
  const query = typeof source.query === 'string' ? source.query.trim() : ''
  if (!projectId || !query) return null
  const payload = { projectId, query }
  if (typeof ref.path === 'string' && ref.path) payload.path = ref.path
  if (typeof ref.name === 'string' && ref.name) payload.name = ref.name
  const limit =
    typeof source.limit === 'number' && Number.isFinite(source.limit) && source.limit > 0
      ? Math.floor(source.limit)
      : 200
  payload.limit = limit
  payload.includeHistory = source.includeHistory === true
  payload.includeExpired = source.includeExpired === true
  payload.category = CATEGORY_FILTERS.includes(source.category) ? source.category : 'all'
  return payload
}

function normalizeSearchMatchedIn(value) {
  if (value === 'current' || value === 'both' || value === 'history') return value
  return ''
}

function normalizeSearchCategory(value) {
  return CATEGORIES.includes(value) ? value : ''
}

export function normalizeSearchResults(response) {
  const source = response && typeof response === 'object' ? response : {}
  const rawItems = Array.isArray(source.items) ? source.items : []
  const items = []
  for (const raw of rawItems) {
    if (!raw || typeof raw !== 'object') continue
    const slug = typeof raw.slug === 'string' ? raw.slug : ''
    if (!slug) continue
    items.push({
      slug,
      title: typeof raw.title === 'string' ? raw.title : '',
      category: normalizeSearchCategory(raw.category),
      score: typeof raw.score === 'number' && Number.isFinite(raw.score) ? raw.score : 0,
      snippet: typeof raw.snippet === 'string' ? raw.snippet : '',
      expiresAt: typeof raw.expiresAt === 'string' && raw.expiresAt ? raw.expiresAt : null,
      updated: typeof raw.updated === 'string' ? raw.updated : '',
      matchedIn: normalizeSearchMatchedIn(raw.matchedIn)
    })
  }
  const total =
    typeof source.total === 'number' && Number.isFinite(source.total) && source.total >= 0
      ? Math.floor(source.total)
      : items.length
  const expiredHidden =
    typeof source.expiredHidden === 'number' &&
    Number.isFinite(source.expiredHidden) &&
    source.expiredHidden > 0
      ? Math.floor(source.expiredHidden)
      : 0
  return { items, total, expiredHidden }
}

export function noteFromSearchDetail(note, now = Date.now()) {
  if (!note || typeof note !== 'object') return null
  const slug = typeof note.slug === 'string' ? note.slug : ''
  if (!slug) return null
  const expiresAt = typeof note.expiresAt === 'string' && note.expiresAt ? note.expiresAt : null
  const parsed = expiresAt ? Date.parse(expiresAt) : NaN
  const expired =
    typeof note.expired === 'boolean' ? note.expired : Number.isFinite(parsed) && parsed <= now
  return {
    slug,
    title: typeof note.title === 'string' ? note.title : '',
    category: normalizeSearchCategory(note.category),
    description: typeof note.description === 'string' ? note.description : '',
    updated: typeof note.updated === 'string' ? note.updated : '',
    expiresAt,
    why: typeof note.why === 'string' ? note.why : '',
    how: typeof note.how === 'string' ? note.how : '',
    content: typeof note.content === 'string' ? note.content : '',
    expired
  }
}

export function isLocalWritableNote(notes, slug) {
  if (!Array.isArray(notes) || typeof slug !== 'string' || !slug) return false
  return notes.some((note) => note && typeof note === 'object' && note.slug === slug)
}

export function isSearchComposingEvent(composingState, eventIsComposing) {
  if (typeof eventIsComposing === 'boolean') return eventIsComposing
  return composingState === true
}

export function buildSearchItemsView(items, localNotes, fetchedNotes) {
  const localBySlug = new Map()
  if (Array.isArray(localNotes)) {
    for (const note of localNotes) {
      if (note && typeof note === 'object' && typeof note.slug === 'string' && note.slug) {
        localBySlug.set(note.slug, note)
      }
    }
  }
  const fetched = fetchedNotes && typeof fetchedNotes === 'object' ? fetchedNotes : {}
  const out = []
  if (!Array.isArray(items)) return out
  for (const item of items) {
    if (!item || typeof item !== 'object') continue
    const slug = typeof item.slug === 'string' ? item.slug : ''
    if (!slug) continue
    const local = localBySlug.get(slug)
    if (local) {
      out.push({ item, note: local, readOnly: false })
      continue
    }
    // Anything outside the local strict list (search-only or pm.getNote filled in) is read-only:
    // write RPCs resolve slugs against the strict list and would create duplicates or fail.
    const cached =
      fetched[slug] && typeof fetched[slug] === 'object' ? fetched[slug] : null
    out.push({ item, note: cached, readOnly: true })
  }
  return out
}

function uniqueIdList(value) {
  const source = value instanceof Set ? [...value] : Array.isArray(value) ? value : []
  const out = []
  for (const raw of source) {
    if (typeof raw !== 'string' || !raw.trim()) continue
    if (out.includes(raw)) continue
    out.push(raw)
  }
  return out
}

export function nextSelectedIds(currentIds, allIds, action, targetId) {
  const current = uniqueIdList(currentIds)
  const all = uniqueIdList(allIds)
  if (action === 'clear') return []
  if (action === 'toggle-one') {
    const id = typeof targetId === 'string' ? targetId : ''
    if (!id.trim()) return current
    if (current.includes(id)) return current.filter((item) => item !== id)
    return [...current, id]
  }
  if (action === 'toggle-all') {
    if (all.length === 0) return []
    const allSelected = all.every((id) => current.includes(id))
    return allSelected ? [] : all.slice()
  }
  return current
}

export function pruneSelectedIds(currentIds, validIds) {
  const valid = new Set(uniqueIdList(validIds))
  return uniqueIdList(currentIds).filter((id) => valid.has(id))
}

export function getBatchSelectionState(selectedIds, visibleIds) {
  const selected = uniqueIdList(selectedIds)
  const visible = uniqueIdList(visibleIds)
  const visibleSet = new Set(visible)
  const selectedCount = selected.filter((id) => visibleSet.has(id)).length
  const allSelected = visible.length > 0 && selectedCount === visible.length
  const someSelected = selectedCount > 0 && !allSelected
  return {
    selectedCount,
    allSelected,
    someSelected,
    indeterminate: someSelected
  }
}

export function collectBatchableNoteSlugs(input) {
  const source = input && typeof input === 'object' ? input : {}
  const notes = Array.isArray(source.notes) ? source.notes : []
  if (source.searchActive === true) {
    const items = Array.isArray(source.searchItems) ? source.searchItems : []
    const slugs = []
    for (const item of items) {
      if (!item || typeof item !== 'object') continue
      const slug = typeof item.slug === 'string' ? item.slug : ''
      if (!slug || !isLocalWritableNote(notes, slug)) continue
      if (!slugs.includes(slug)) slugs.push(slug)
    }
    return slugs
  }
  const filtered = filterNotes(notes, source.search, source.category)
  const slugs = []
  for (const note of filtered) {
    if (!note || typeof note !== 'object') continue
    const slug = typeof note.slug === 'string' ? note.slug : ''
    if (!slug || slugs.includes(slug)) continue
    slugs.push(slug)
  }
  return slugs
}

export function matchedInLabelKey(matchedIn) {
  if (matchedIn === 'history') return 'search.matchedHistory'
  if (matchedIn === 'both') return 'search.matchedBoth'
  return null
}

export function searchNoticeText(locale, info) {
  const source = info && typeof info === 'object' ? info : {}
  if (source.includeExpired === true) return translate(locale, 'search.expiredIncluded')
  const hidden =
    typeof source.expiredHidden === 'number' && Number.isFinite(source.expiredHidden)
      ? Math.floor(source.expiredHidden)
      : 0
  if (hidden > 0) return translate(locale, 'search.expiredHidden', { n: hidden })
  return null
}

export function emptyNoteDraft() {
  return {
    isEdit: false,
    id: '',
    slug: '',
    title: '',
    category: 'convention',
    description: '',
    why: '',
    how: '',
    expiresAt: ''
  }
}

function stringOrEmpty(value) {
  return typeof value === 'string' ? value : ''
}

export function draftFromNote(note) {
  const source = note && typeof note === 'object' ? note : {}
  const category =
    source.category === 'reference' || source.category === 'convention' || source.category === 'temp'
      ? source.category
      : 'convention'
  return {
    isEdit: true,
    id: stringOrEmpty(source.id),
    slug: stringOrEmpty(source.slug),
    title: stringOrEmpty(source.title),
    category,
    description: stringOrEmpty(source.description),
    why: stringOrEmpty(source.why),
    how: stringOrEmpty(source.how),
    expiresAt: stringOrEmpty(source.expiresAt)
  }
}

export function validateNoteDraft(locale, draft) {
  const source = draft && typeof draft === 'object' ? draft : {}
  const title = typeof source.title === 'string' ? source.title.trim() : ''
  if (!title) return translate(locale, 'noteForm.errorTitleRequired')
  if ([...title].length > 200) return translate(locale, 'noteForm.errorTitleTooLong')

  if (source.category !== 'reference' && source.category !== 'convention' && source.category !== 'temp') {
    return translate(locale, 'noteForm.errorCategory')
  }

  const description = typeof source.description === 'string' ? source.description.trim() : ''
  if (!description) return translate(locale, 'noteForm.errorDescriptionRequired')
  if ([...description].length > 500) return translate(locale, 'noteForm.errorDescriptionTooLong')

  const why = typeof source.why === 'string' ? source.why.replace(/\r\n?/g, '\n').trim() : ''
  if (!why) return translate(locale, 'noteForm.errorWhyRequired')

  const how = typeof source.how === 'string' ? source.how.replace(/\r\n?/g, '\n').trim() : ''
  if (!how) return translate(locale, 'noteForm.errorHowRequired')

  const expiresRaw = typeof source.expiresAt === 'string' ? source.expiresAt.trim() : ''
  if (source.category === 'temp' && !expiresRaw) {
    return translate(locale, 'noteForm.errorExpiresRequired')
  }
  if (expiresRaw) {
    const parsed = Date.parse(expiresRaw)
    if (Number.isNaN(parsed)) return translate(locale, 'noteForm.errorExpiresInvalid')
  }
  return null
}

// ---------------------------------------------------------------------------------------------
// Consolidation plan view model
// ---------------------------------------------------------------------------------------------

export function isSelectablePlanAction(action) {
  if (!action || typeof action !== 'object') return false
  return (
    action.status === 'apply' &&
    (action.action === 'add' || action.action === 'update' || action.action === 'delete')
  )
}

function planActionsOf(result) {
  if (!result || typeof result !== 'object') return []
  return Array.isArray(result.actions) ? result.actions : []
}

function selectionMap(value) {
  return value && typeof value === 'object' ? value : {}
}

export function initialPlanSelection(result) {
  const selection = {}
  planActionsOf(result).forEach((action, index) => {
    if (isSelectablePlanAction(action)) selection[String(index)] = true
  })
  return selection
}

export function togglePlanSelection(selection, index, checked) {
  const base = selectionMap(selection)
  return { ...base, [String(index)]: Boolean(checked) }
}

export function markPlanIgnored(selection, ignored, index) {
  const baseSelection = selectionMap(selection)
  const baseIgnored = selectionMap(ignored)
  const key = String(index)
  return {
    selection: { ...baseSelection, [key]: false },
    ignored: { ...baseIgnored, [key]: true }
  }
}

export function selectedPlanActions(result, selection, ignored) {
  const selected = selectionMap(selection)
  const ignoredMap = selectionMap(ignored)
  const out = []
  planActionsOf(result).forEach((action, index) => {
    if (!isSelectablePlanAction(action)) return
    const key = String(index)
    if (selected[key] === false) return
    if (ignoredMap[key]) return
    out.push(action)
  })
  return out
}

export function computePlanStats(result, selection, ignored) {
  const selected = selectionMap(selection)
  const ignoredMap = selectionMap(ignored)
  const actions = planActionsOf(result)
  let selectable = 0
  let selectedCount = 0
  let ignoredCount = 0
  actions.forEach((action, index) => {
    if (!isSelectablePlanAction(action)) return
    selectable += 1
    const key = String(index)
    const isIgnored = Boolean(ignoredMap[key])
    if (isIgnored) ignoredCount += 1
    else if (selected[key] !== false) selectedCount += 1
  })
  return {
    total: actions.length,
    selectable,
    selected: selectedCount,
    ignored: ignoredCount
  }
}

function safeCount(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0
  if (typeof value === 'string' && value.trim()) {
    const n = Number(value)
    return Number.isFinite(n) ? n : 0
  }
  return 0
}

// Non-negative whole count used by the runs and metrics view models: missing, malformed,
// fractional or negative input collapses to 0 so rendered numbers stay deterministic.
function safeNonNegativeCount(value) {
  const n = safeCount(value)
  return n > 0 ? Math.floor(n) : 0
}

function formatThousands(value) {
  return safeNonNegativeCount(value).toLocaleString('en-US')
}

export function buildApplyContext(result) {
  const source = result && typeof result === 'object' ? result : {}
  const rawTokens = source.tokens && typeof source.tokens === 'object' ? source.tokens : {}
  return {
    ranAt: typeof source.ranAt === 'string' ? source.ranAt : '',
    model: typeof source.model === 'string' ? source.model : '',
    mode: source.mode === 'openai-http' || source.mode === 'agent-cli' ? source.mode : null,
    tokens: {
      prompt: safeCount(rawTokens.prompt),
      completion: safeCount(rawTokens.completion),
      total: safeCount(rawTokens.total)
    },
    summary: typeof source.summary === 'string' ? source.summary : '',
    collected: safeCount(source.collected),
    collectedIds: Array.isArray(source.collectedIds) ? source.collectedIds : [],
    ...(source.auditExisting === true ? { auditExisting: true } : {})
  }
}

// ---------------------------------------------------------------------------------------------
// Diff parsing
// ---------------------------------------------------------------------------------------------

const DIFF_META_PREFIXES = [
  'diff --git ',
  'index ',
  'new file mode',
  'deleted file mode',
  'old mode',
  'new mode',
  'similarity index',
  'dissimilarity index',
  'rename from',
  'rename to',
  'copy from',
  'copy to',
  'Binary files ',
  'Binary files',
  'GIT binary patch',
  'literal ',
  'delta '
]

function isDiffMetaLine(line) {
  for (const prefix of DIFF_META_PREFIXES) {
    if (line.startsWith(prefix)) return true
  }
  return false
}

export function parseDiffLines(text) {
  if (typeof text !== 'string' || text.length === 0) return []
  const rawLines = text.split(/\r?\n/)
  if (rawLines.length > 1 && rawLines[rawLines.length - 1] === '') rawLines.pop()
  if (rawLines.length === 1 && rawLines[0] === '') return []
  let inHunk = false
  return rawLines.map((line) => {
    if (line.startsWith('\\ No newline')) return { type: 'noeol', text: line, prefix: '' }
    if (line.startsWith('diff --git ')) {
      inHunk = false
      return { type: 'meta', text: line, prefix: '' }
    }
    if (line.startsWith('@@')) {
      inHunk = true
      return { type: 'hunk', text: line, prefix: '' }
    }
    // File headers (--- a/x, +++ b/x) only occur outside hunks; inside a hunk the same
    // prefixes are ordinary deleted/added content (e.g. a removed "-- comment" line).
    if (!inHunk && (line.startsWith('--- ') || line.startsWith('+++ '))) {
      return { type: 'meta', text: line, prefix: '' }
    }
    if (isDiffMetaLine(line)) return { type: 'meta', text: line, prefix: '' }
    if (line.startsWith('+')) return { type: 'add', text: line.slice(1), prefix: '+' }
    if (line.startsWith('-')) return { type: 'del', text: line.slice(1), prefix: '-' }
    if (line.startsWith(' ')) return { type: 'context', text: line.slice(1), prefix: ' ' }
    return { type: 'meta', text: line, prefix: '' }
  })
}

export function countDiffStats(input) {
  const lines = typeof input === 'string' ? parseDiffLines(input) : Array.isArray(input) ? input : []
  let additions = 0
  let deletions = 0
  for (const line of lines) {
    if (!line || typeof line !== 'object') continue
    if (line.type === 'add') additions += 1
    else if (line.type === 'del') deletions += 1
  }
  return { additions, deletions }
}

// ---------------------------------------------------------------------------------------------
// Models, agents & settings view model
// ---------------------------------------------------------------------------------------------

export function uniqueModels(models) {
  const out = []
  if (!Array.isArray(models)) return out
  const seen = new Set()
  for (const raw of models) {
    if (typeof raw !== 'string') continue
    const model = raw.trim()
    if (!model || seen.has(model)) continue
    seen.add(model)
    out.push(model)
    if (out.length >= 500) break
  }
  return out
}

function isExcludedAgentName(value) {
  if (typeof value !== 'string') return false
  const lower = value.toLowerCase()
  return lower.includes('claude') || lower.includes('anthropic')
}

function agentIdOf(agent) {
  if (!agent || typeof agent !== 'object') return ''
  return typeof agent.id === 'string' ? agent.id.trim() : ''
}

export function filterInstalledAgents(agents) {
  if (!Array.isArray(agents)) return []
  const out = []
  const seen = new Set()
  for (const agent of agents) {
    if (!agent || typeof agent !== 'object') continue
    if (agent.installed !== true) continue
    const id = agentIdOf(agent)
    if (!id) continue
    if (isExcludedAgentName(id) || isExcludedAgentName(agent.name)) continue
    const key = id.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(agent)
  }
  return out
}

export function filterAgentDiscovery(discovery) {
  const source = discovery && typeof discovery === 'object' ? discovery : {}

  const agents = []
  const seenAgents = new Set()
  if (Array.isArray(source.agents)) {
    for (const agent of source.agents) {
      if (!agent || typeof agent !== 'object') continue
      const id = agentIdOf(agent)
      if (!id) continue
      if (isExcludedAgentName(id) || isExcludedAgentName(agent.name)) continue
      const key = id.toLowerCase()
      if (seenAgents.has(key)) continue
      seenAgents.add(key)
      agents.push({ ...agent })
    }
  }

  const models = []
  const modelGroupIndex = new Map()
  if (Array.isArray(source.models)) {
    for (const group of source.models) {
      if (!group || typeof group !== 'object') continue
      const agent = typeof group.agent === 'string' ? group.agent.trim() : ''
      if (!agent || isExcludedAgentName(agent)) continue
      const rawModels = Array.isArray(group.models) ? group.models : []
      const kept = []
      for (const rawModel of rawModels) {
        if (typeof rawModel !== 'string') continue
        if (isExcludedAgentName(rawModel)) continue
        kept.push(rawModel)
      }
      const cleanModels = uniqueModels(kept)
      if (cleanModels.length === 0) continue
      const groupKey = agent.toLowerCase()
      const existingIndex = modelGroupIndex.get(groupKey)
      if (existingIndex === undefined) {
        modelGroupIndex.set(groupKey, models.length)
        models.push({ ...group, agent, models: cleanModels })
      } else {
        const existing = models[existingIndex]
        existing.models = uniqueModels([...existing.models, ...cleanModels])
      }
    }
  }

  const errors = []
  if (Array.isArray(source.errors)) {
    for (const error of source.errors) {
      if (typeof error === 'string' && error.trim()) errors.push(error)
    }
  }

  return {
    agents,
    models,
    errors,
    discoveredAt: typeof source.discoveredAt === 'string' ? source.discoveredAt : ''
  }
}

export function modelsForAgent(discovery, agentId) {
  const target = typeof agentId === 'string' ? agentId.trim().toLowerCase() : ''
  if (!target) return []
  const cleaned = filterAgentDiscovery(discovery)
  const group = cleaned.models.find((entry) => entry.agent.toLowerCase() === target)
  if (!group) return []
  return uniqueModels(group.models)
}

export function normalizeSettingsTimeoutMs(value, options) {
  const parsed =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim()
        ? Number(value.trim())
        : Number.NaN
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_TIMEOUT_MS
  const rounded = Math.round(parsed)
  if (options && options.explicit === true) {
    return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, rounded))
  }
  if (rounded === LEGACY_DEFAULT_TIMEOUT_MS) return DEFAULT_TIMEOUT_MS
  return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, rounded))
}

export function timeoutMsToSeconds(value) {
  return Math.round(normalizeSettingsTimeoutMs(value, { explicit: true }) / 1000)
}

export function timeoutSecondsToMs(value) {
  const parsed =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim()
        ? Number(value.trim())
        : Number.NaN
  if (
    !Number.isInteger(parsed) ||
    parsed < SETTINGS_TIMEOUT_MIN_SECONDS ||
    parsed > SETTINGS_TIMEOUT_MAX_SECONDS
  ) {
    return null
  }
  return parsed * 1000
}

export function normalizeMaxNotesValue(value) {
  const parsed =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim()
        ? Number(value.trim())
        : Number.NaN
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_MAX_NOTES
  return Math.min(MAX_MAX_NOTES, Math.max(MIN_MAX_NOTES, Math.trunc(parsed)))
}

export function maxNotesToInputValue(value) {
  return String(normalizeMaxNotesValue(value))
}

export function parseMaxNotesInput(value) {
  let parsed
  if (typeof value === 'number') parsed = value
  else if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) parsed = Number(value.trim())
  else return null
  if (!Number.isInteger(parsed)) return null
  if (parsed === 0) return 0
  if (parsed < MIN_MAX_NOTES || parsed > MAX_MAX_NOTES) return null
  return parsed
}

export function maxNotesValueLabel(locale, value) {
  const normalized = normalizeMaxNotesValue(value)
  return normalized === 0 ? translate(locale, 'note.limitUnlimited') : String(normalized)
}

export function noteLimitStatus(noteCount, maxNotes) {
  const count =
    typeof noteCount === 'number' && Number.isFinite(noteCount) && noteCount > 0
      ? Math.floor(noteCount)
      : 0
  const limit = normalizeMaxNotesValue(maxNotes)
  const unlimited = limit === 0
  const atLimit = !unlimited && count >= limit
  const softWarning =
    count >= SOFT_NOTE_REMINDER_THRESHOLD && (unlimited || limit > SOFT_NOTE_REMINDER_THRESHOLD)
  return {
    noteCount: count,
    maxNotes: limit,
    unlimited,
    atLimit,
    softWarning,
    softWarningThreshold: SOFT_NOTE_REMINDER_THRESHOLD
  }
}

export function settingsDraftFromConfig(config) {
  const source = config && typeof config === 'object' ? config : {}
  const execution = source.execution && typeof source.execution === 'object' ? source.execution : {}
  const schedule = source.schedule && typeof source.schedule === 'object' ? source.schedule : {}

  const mode =
    execution.mode === 'openai-http' || execution.mode === 'agent-cli' ? execution.mode : 'openai-http'
  const timeoutExplicit = execution.timeoutExplicit === true
  const timeoutMs = String(normalizeSettingsTimeoutMs(execution.timeoutMs, { explicit: timeoutExplicit }))

  const weekdayRaw = schedule.weekday
  let weekday = '0'
  if (typeof weekdayRaw === 'number' && Number.isInteger(weekdayRaw) && weekdayRaw >= 0 && weekdayRaw <= 6) {
    weekday = String(weekdayRaw)
  } else if (typeof weekdayRaw === 'string' && /^[0-6]$/.test(weekdayRaw.trim())) {
    weekday = weekdayRaw.trim()
  }

  const timeOfDay = normalizeTimeOfDay(schedule.timeOfDay, '03:00')
  const frequency = normalizeFrequency(schedule.frequency, 'daily')
  const missedRunPolicy = normalizeMissedPolicy(schedule.missedRunPolicy, 'catch-up')
  const realtime = normalizeRealtimeSchedule(schedule.realtime)

  return {
    mode,
    baseUrl: stringOrEmpty(execution.baseUrl),
    model: stringOrEmpty(execution.model),
    agent: stringOrEmpty(execution.agent),
    timeoutMs,
    maxNotes: maxNotesToInputValue(source.maxNotes),
    scheduleEnabled: schedule.enabled === true,
    frequency,
    timeOfDay,
    weekday,
    missedRunPolicy,
    realtimeEnabled: realtime.enabled,
    realtimeMinItems: String(realtime.minItems),
    realtimeIdleMinutes: String(realtime.idleMinutes),
    realtimeCooldownMinutes: String(realtime.cooldownMinutes)
  }
}

export function buildSettingsPayload(draft) {
  const source = draft && typeof draft === 'object' ? draft : {}

  const mode = source.mode === 'agent-cli' ? 'agent-cli' : 'openai-http'
  const timeoutMs = normalizeSettingsTimeoutMs(source.timeoutMs, { explicit: true })

  const timeRaw = typeof source.timeOfDay === 'string' ? source.timeOfDay.trim() : ''
  const timeOfDay = isValidTimeOfDay(timeRaw) ? timeRaw : '03:00'

  const weekdayRaw = source.weekday
  let weekday = 0
  if (typeof weekdayRaw === 'number' && Number.isInteger(weekdayRaw) && weekdayRaw >= 0 && weekdayRaw <= 6) {
    weekday = weekdayRaw
  } else if (typeof weekdayRaw === 'string' && /^[0-6]$/.test(weekdayRaw.trim())) {
    weekday = Number(weekdayRaw.trim())
  }

  const schedule = {
    enabled: source.scheduleEnabled === true,
    frequency: normalizeFrequency(source.frequency, 'daily'),
    timeOfDay,
    weekday,
    missedRunPolicy: normalizeMissedPolicy(source.missedRunPolicy, 'catch-up')
  }
  const realtimeKeys = [
    'realtimeEnabled',
    'realtimeMinItems',
    'realtimeIdleMinutes',
    'realtimeCooldownMinutes'
  ]
  if (realtimeKeys.some((key) => source[key] !== undefined)) {
    schedule.realtime = normalizeRealtimeSchedule({
      enabled: source.realtimeEnabled === true,
      minItems: source.realtimeMinItems,
      idleMinutes: source.realtimeIdleMinutes,
      cooldownMinutes: source.realtimeCooldownMinutes
    })
  }

  return {
    execution: {
      mode,
      baseUrl: typeof source.baseUrl === 'string' ? source.baseUrl.trim() : '',
      model: typeof source.model === 'string' ? source.model.trim() : '',
      agent: typeof source.agent === 'string' ? source.agent.trim() : '',
      timeoutMs
    },
    maxNotes: normalizeMaxNotesValue(source.maxNotes),
    schedule
  }
}

// ---------------------------------------------------------------------------------------------
// Async consolidation job polling view model
// ---------------------------------------------------------------------------------------------

// Polling backoff is capped but never stops on elapsed wall time: a single model request may
// take up to 2 hours (7200s) and a two-stage audit may run one request per merge group.
export const CONSOLIDATION_POLL_INTERVAL_MS = 1000
export const CONSOLIDATION_POLL_MAX_DELAY_MS = 5000

export function isConsolidationJobTerminal(job) {
  if (!job || typeof job !== 'object') return true
  return job.status === 'completed' || job.status === 'failed'
}

export function consolidationPollDelayMs(attempt) {
  const n = typeof attempt === 'number' && Number.isFinite(attempt) && attempt > 0 ? Math.floor(attempt) : 1
  return Math.min(CONSOLIDATION_POLL_MAX_DELAY_MS, CONSOLIDATION_POLL_INTERVAL_MS * Math.pow(2, Math.min(3, n - 1)))
}

export function consolidationJobResult(job) {
  if (!job || typeof job !== 'object') return null
  if (job.status !== 'completed') return null
  return job.result && typeof job.result === 'object' ? job.result : null
}

export function consolidationJobError(job) {
  if (!job || typeof job !== 'object') return ''
  if (job.status === 'failed') {
    return typeof job.error === 'string' && job.error.trim() ? job.error.trim() : 'Consolidation failed.'
  }
  if (job.status === 'completed' && job.result && typeof job.result === 'object') {
    return typeof job.result.error === 'string' ? job.result.error : ''
  }
  return ''
}

// ---------------------------------------------------------------------------------------------
// Global runs & usage view model
// ---------------------------------------------------------------------------------------------

export function runStatusLabel(locale, status) {
  if (RUN_STATUSES.includes(status)) return translate(locale, `runs.status.${status}`)
  return typeof status === 'string' ? status : ''
}

export function runTriggerLabel(locale, trigger) {
  if (
    trigger === 'scheduled' ||
    trigger === 'catch-up' ||
    trigger === 'debounce' ||
    trigger === 'manual' ||
    trigger === 'preview'
  ) {
    return translate(locale, `runs.trigger.${trigger}`)
  }
  return typeof trigger === 'string' ? trigger : ''
}

export function runRangeLabel(locale, range) {
  if (range === 'today' || range === '7d' || range === 'all') {
    return translate(locale, `runs.range.${range}`)
  }
  return typeof range === 'string' ? range : ''
}

export function runTriggerFilterLabel(locale, trigger) {
  if (trigger === 'all') return translate(locale, 'runs.filter.triggerAll')
  return runTriggerLabel(locale, trigger)
}

export function formatDurationMs(ms) {
  const n = safeCount(ms)
  if (!(n > 0)) return '0s'
  if (n < 1000) return `${Math.max(1, Math.round(n))}ms`
  if (n < 60_000) return `${(n / 1000).toFixed(1)}s`
  const totalSeconds = Math.round(n / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  if (seconds === 0) return `${minutes}m`
  return `${minutes}m ${pad2(seconds)}s`
}

export function runModelText(locale, run) {
  const source = run && typeof run === 'object' ? run : {}
  const model = typeof source.model === 'string' ? source.model.trim() : ''
  const agent = typeof source.agent === 'string' ? source.agent.trim() : ''
  if (source.mode === 'agent-cli' && agent) return `${agent}/${model || 'default'}`
  return model || translate(locale, 'consolidate.unknownModel')
}

export function runTokenText(locale, run) {
  const source = run && typeof run === 'object' ? run : {}
  if (source.status === 'skipped') return translate(locale, 'runs.token.zero')
  const tokens = source.tokens
  if (source.mode === 'agent-cli' && (tokens === null || tokens === undefined)) {
    return translate(locale, 'runs.token.cliUnmeasured')
  }
  if (tokens && typeof tokens === 'object' && !Array.isArray(tokens)) {
    const prompt = safeNonNegativeCount(tokens.prompt)
    const completion = safeNonNegativeCount(tokens.completion)
    return `↑${prompt} ↓${completion}`
  }
  return '—'
}

export function runTokenDetailText(locale, run) {
  const source = run && typeof run === 'object' ? run : {}
  if (source.status === 'skipped') return translate(locale, 'runs.token.zero')
  const tokens = source.tokens
  if (source.mode === 'agent-cli' && (tokens === null || tokens === undefined)) {
    return translate(locale, 'runs.token.cliUnmeasured')
  }
  if (tokens && typeof tokens === 'object' && !Array.isArray(tokens)) {
    const prompt = safeNonNegativeCount(tokens.prompt)
    const completion = safeNonNegativeCount(tokens.completion)
    const rawTotal = safeNonNegativeCount(tokens.total)
    const total = rawTotal > 0 ? rawTotal : prompt + completion
    return translate(locale, 'runs.token.detail', { prompt, completion, total })
  }
  return '—'
}

export function runDetailRows(locale, run) {
  const source = run && typeof run === 'object' ? run : {}
  const countsSource =
    source.counts && typeof source.counts === 'object' && !Array.isArray(source.counts)
      ? source.counts
      : {}
  return [
    {
      key: 'model',
      label: translate(locale, 'runs.detail.model'),
      value: runModelText(locale, source)
    },
    {
      key: 'mode',
      label: translate(locale, 'runs.detail.mode'),
      value: modeLabel(locale, source.mode)
    },
    {
      key: 'collected',
      label: translate(locale, 'runs.detail.collected'),
      value: String(safeNonNegativeCount(source.collected))
    },
    {
      key: 'tokens',
      label: translate(locale, 'runs.detail.tokens'),
      value: runTokenDetailText(locale, source)
    },
    {
      key: 'counts',
      label: translate(locale, 'runs.detail.counts'),
      value: translate(locale, 'consolidate.countsLine', {
        added: safeNonNegativeCount(countsSource.added),
        updated: safeNonNegativeCount(countsSource.updated),
        deleted: safeNonNegativeCount(countsSource.deleted),
        expired: safeNonNegativeCount(countsSource.expired),
        skipped: safeNonNegativeCount(countsSource.skipped)
      })
    },
    {
      key: 'duration',
      label: translate(locale, 'runs.detail.duration'),
      value: formatDurationMs(source.durationMs)
    },
    {
      key: 'commit',
      label: translate(locale, 'runs.detail.commit'),
      value: typeof source.commit === 'string' && source.commit ? source.commit : '—'
    }
  ]
}

export function runCountsText(_locale, runOrCounts) {
  const source = runOrCounts && typeof runOrCounts === 'object' ? runOrCounts : {}
  const counts =
    source.counts && typeof source.counts === 'object' && !Array.isArray(source.counts)
      ? source.counts
      : source
  const added = safeNonNegativeCount(counts.added)
  const updated = safeNonNegativeCount(counts.updated)
  const deleted = safeNonNegativeCount(counts.deleted)
  return `+${added} ~${updated} -${deleted}`
}

export function formatRunMetrics(locale, summary) {
  const source = summary && typeof summary === 'object' ? summary : {}
  const rawTokens = source.tokens && typeof source.tokens === 'object' ? source.tokens : {}
  const apiCalls = safeNonNegativeCount(source.apiCalls)
  const skipped = safeNonNegativeCount(source.skippedZeroToken)
  const failedRuns = safeNonNegativeCount(source.failedRuns)
  const cliUnmeasured = safeNonNegativeCount(source.cliUnmeasuredCalls)
  const prompt = safeNonNegativeCount(rawTokens.prompt)
  const completion = safeNonNegativeCount(rawTokens.completion)
  const total = safeNonNegativeCount(rawTokens.total)

  return [
    {
      key: 'apiCalls',
      label: translate(locale, 'runs.metrics.apiCalls'),
      value: translatePlural(locale, 'runs.metrics.calls', apiCalls, { n: apiCalls }),
      hint:
        cliUnmeasured > 0
          ? translate(locale, 'runs.metrics.cliUnmeasured', { n: cliUnmeasured })
          : ''
    },
    {
      key: 'skipped',
      label: translate(locale, 'runs.metrics.skipped'),
      value: translate(locale, 'runs.metrics.skippedCalls', { n: skipped }),
      hint: translate(locale, 'runs.metrics.skippedHint')
    },
    {
      key: 'tokens',
      label: translate(locale, 'runs.metrics.tokens'),
      value: formatThousands(total),
      hint: translate(locale, 'runs.metrics.tokenHint', { prompt, completion })
    },
    {
      key: 'duration',
      label: translate(locale, 'runs.metrics.duration'),
      value: translate(locale, 'runs.metrics.durationValue', {
        duration: formatDurationMs(source.avgDurationMs),
        failed: failedRuns
      }),
      hint: ''
    }
  ]
}

export function buildProjectUsageRows(locale, byProject) {
  const list = Array.isArray(byProject) ? byProject : []
  const rows = []
  for (const entry of list) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
    rows.push({
      projectId: typeof entry.projectId === 'string' ? entry.projectId : '',
      projectName: typeof entry.projectName === 'string' ? entry.projectName : '',
      runs: safeNonNegativeCount(entry.runs),
      apiCalls: safeNonNegativeCount(entry.apiCalls),
      skipped: safeNonNegativeCount(entry.skipped),
      totalTokens: safeNonNegativeCount(entry.totalTokens)
    })
  }
  const maxTokens = rows.reduce((max, row) => Math.max(max, row.totalTokens), 0)
  return rows.map((row) => {
    let percent = 0
    if (maxTokens > 0) {
      const raw = Math.round((row.totalTokens / maxTokens) * 100)
      percent = Math.min(100, Math.max(row.totalTokens > 0 ? 1 : 0, raw))
    }
    return {
      ...row,
      tokensText: formatThousands(row.totalTokens),
      metaText: translatePlural(locale, 'runs.usage.meta', row.apiCalls, {
        apiCalls: row.apiCalls,
        skipped: row.skipped
      }),
      percent
    }
  })
}

export function buildRunsQuery(query) {
  const source = query && typeof query === 'object' && !Array.isArray(query) ? query : {}
  const range = RUN_RANGES.includes(source.range) ? source.range : 'all'
  const out = { range }
  const projectId = typeof source.projectId === 'string' ? source.projectId.trim() : ''
  if (projectId) out.projectId = projectId
  if (source.trigger !== 'all' && RUN_TRIGGERS.includes(source.trigger)) {
    out.trigger = source.trigger
  }
  return out
}

export function filterRunsForDisplay(runs, filters) {
  if (!Array.isArray(runs)) return []
  const source = filters && typeof filters === 'object' ? filters : {}
  const projectId = typeof source.projectId === 'string' ? source.projectId.trim() : ''
  const trigger =
    source.trigger !== 'all' && RUN_TRIGGERS.includes(source.trigger) ? source.trigger : ''
  return runs.filter((run) => {
    if (!run || typeof run !== 'object') return false
    if (projectId && run.projectId !== projectId) return false
    if (trigger && run.trigger !== trigger) return false
    return true
  })
}

// ---------------------------------------------------------------------------------------------
// Project-level override view model
// ---------------------------------------------------------------------------------------------

export function formatModelValue(locale, modelInfo) {
  const source = modelInfo && typeof modelInfo === 'object' ? modelInfo : {}
  const model = typeof source.model === 'string' ? source.model.trim() : ''
  const agent = typeof source.agent === 'string' ? source.agent.trim() : ''
  if (source.mode === 'agent-cli' && agent) return `${agent}/${model || 'default'}`
  return model || translate(locale, 'common.notSet')
}

export function projectModelCurrentText(locale, effectiveModel) {
  const source = effectiveModel && typeof effectiveModel === 'object' ? effectiveModel : {}
  const value = formatModelValue(locale, source)
  const key = source.inherited === true ? 'project.currentInherited' : 'project.currentOverride'
  return translate(locale, key, { value })
}

export function projectScheduleCurrentText(locale, effectiveScheduleInfo) {
  const source =
    effectiveScheduleInfo && typeof effectiveScheduleInfo === 'object' ? effectiveScheduleInfo : {}
  const value = formatScheduleSummary(locale, source.schedule)
  const key = source.inherited === true ? 'project.currentInherited' : 'project.currentOverride'
  return translate(locale, key, { value })
}

export function projectRulesCurrentText(locale, effectiveRules) {
  const source = effectiveRules && typeof effectiveRules === 'object' ? effectiveRules : {}
  const inherited = source.inherited === true || source.hasOverride !== true
  return translate(locale, inherited ? 'project.rulesInherited' : 'project.rulesOverride')
}

export function projectMaxNotesCurrentText(locale, effectiveLimits) {
  const source = effectiveLimits && typeof effectiveLimits === 'object' ? effectiveLimits : {}
  const value = maxNotesValueLabel(locale, source.maxNotes)
  const key = source.inherited === true ? 'project.currentInherited' : 'project.currentOverride'
  return translate(locale, key, { value })
}

export function createMaxNotesOverrideDraft(globalMaxNotes, override) {
  const hasOverride =
    typeof override === 'number' && Number.isFinite(override) && override >= 0
  const value = hasOverride ? override : globalMaxNotes
  return { value: maxNotesToInputValue(value) }
}

export function buildMaxNotesOverridePatch(draft, enabled) {
  if (enabled !== true) return null
  const raw = draft && typeof draft === 'object' && !Array.isArray(draft) ? draft.value : draft
  const parsed = parseMaxNotesInput(raw)
  return parsed === null ? null : parsed
}

export function projectSourcesText(locale, linkedBots) {
  const bots = Array.isArray(linkedBots) ? linkedBots : []
  const names = []
  for (const bot of bots) {
    if (!bot || typeof bot !== 'object') continue
    const name = typeof bot.name === 'string' ? bot.name.trim() : ''
    if (name && !names.includes(name)) names.push(name)
  }
  if (names.length === 0) return translate(locale, 'project.sourcesNoBot')
  const separator = isZhLocale(locale) ? '、' : ', '
  return translate(locale, 'project.sourcesBot', { bots: names.join(separator) })
}

export function scheduleOverrideHasValues(override) {
  if (!override || typeof override !== 'object' || Array.isArray(override)) return false
  const fields = ['frequency', 'timeOfDay', 'weekday', 'missedRunPolicy', 'enabled', 'realtime']
  return fields.some((key) => {
    const value = override[key]
    if (value === undefined || value === null) return false
    if (typeof value === 'string' && value.trim() === '') return false
    return true
  })
}

export function createModelOverrideDraft(globalExecution, override) {
  const base =
    globalExecution && typeof globalExecution === 'object' && !Array.isArray(globalExecution)
      ? globalExecution
      : {}
  const over = override && typeof override === 'object' && !Array.isArray(override) ? override : {}
  const baseMode = base.mode === 'agent-cli' || base.mode === 'openai-http' ? base.mode : 'openai-http'
  const draft = {
    mode: baseMode,
    baseUrl: stringOrEmpty(base.baseUrl),
    model: stringOrEmpty(base.model),
    agent: stringOrEmpty(base.agent)
  }
  if (over.mode === 'agent-cli' || over.mode === 'openai-http') draft.mode = over.mode
  for (const key of ['baseUrl', 'model', 'agent']) {
    const value = typeof over[key] === 'string' ? over[key].trim() : ''
    if (value) draft[key] = value
  }
  return draft
}

export function buildModelOverridePatch(draft, enabled) {
  if (enabled !== true) return null
  const source = draft && typeof draft === 'object' && !Array.isArray(draft) ? draft : {}
  const mode =
    source.mode === 'agent-cli' || source.mode === 'openai-http' ? source.mode : 'openai-http'
  const patch = { mode }
  const baseUrl = typeof source.baseUrl === 'string' ? source.baseUrl.trim() : ''
  if (baseUrl) patch.baseUrl = baseUrl
  const model = typeof source.model === 'string' ? source.model.trim() : ''
  if (model) patch.model = model
  const agent = typeof source.agent === 'string' ? source.agent.trim() : ''
  if (agent) patch.agent = agent
  return patch
}

export function createScheduleOverrideDraft(globalSchedule, override) {
  const base =
    globalSchedule && typeof globalSchedule === 'object' && !Array.isArray(globalSchedule)
      ? globalSchedule
      : {}
  const over = override && typeof override === 'object' && !Array.isArray(override) ? override : {}

  let frequency = FREQUENCIES.includes(base.frequency) ? base.frequency : 'daily'
  if (FREQUENCIES.includes(over.frequency)) frequency = over.frequency

  let timeOfDay =
    typeof base.timeOfDay === 'string' && isValidTimeOfDay(base.timeOfDay)
      ? base.timeOfDay
      : '03:00'
  if (typeof over.timeOfDay === 'string' && isValidTimeOfDay(over.timeOfDay.trim())) {
    timeOfDay = over.timeOfDay.trim()
  }

  const baseWeekdayRaw = weekdayNumber(base.weekday)
  let weekday = baseWeekdayRaw === null ? 0 : baseWeekdayRaw
  if (over.weekday !== undefined && over.weekday !== null) {
    const overWeekday = weekdayNumber(over.weekday)
    if (overWeekday !== null) weekday = overWeekday
  }

  let missedRunPolicy = MISSED_POLICIES.includes(base.missedRunPolicy)
    ? base.missedRunPolicy
    : 'catch-up'
  if (MISSED_POLICIES.includes(over.missedRunPolicy)) missedRunPolicy = over.missedRunPolicy
  const realtime = effectiveRealtimeSchedule(base, over)

  return {
    frequency,
    timeOfDay,
    weekday: String(weekday),
    missedRunPolicy,
    realtimeEnabled: realtime.enabled,
    realtimeMinItems: String(realtime.minItems),
    realtimeIdleMinutes: String(realtime.idleMinutes),
    realtimeCooldownMinutes: String(realtime.cooldownMinutes)
  }
}

export function buildScheduleOverridePatch(draft, enabled) {
  if (enabled !== true) return null
  const source = draft && typeof draft === 'object' && !Array.isArray(draft) ? draft : {}
  const frequency = FREQUENCIES.includes(source.frequency) ? source.frequency : 'daily'
  const rawTimeOfDay = typeof source.timeOfDay === 'string' ? source.timeOfDay.trim() : ''
  const timeOfDay = isValidTimeOfDay(rawTimeOfDay) ? rawTimeOfDay : '03:00'
  const parsedWeekday = weekdayNumber(source.weekday)
  const weekday = parsedWeekday === null ? 0 : parsedWeekday
  const missedRunPolicy = MISSED_POLICIES.includes(source.missedRunPolicy)
    ? source.missedRunPolicy
    : 'catch-up'
  const patch = { frequency, timeOfDay, weekday, missedRunPolicy }
  const realtimeKeys = [
    'realtimeEnabled',
    'realtimeMinItems',
    'realtimeIdleMinutes',
    'realtimeCooldownMinutes'
  ]
  if (realtimeKeys.some((key) => source[key] !== undefined)) {
    patch.realtime = normalizeRealtimeSchedule({
      enabled: source.realtimeEnabled === true,
      minItems: source.realtimeMinItems,
      idleMinutes: source.realtimeIdleMinutes,
      cooldownMinutes: source.realtimeCooldownMinutes
    })
  }
  return patch
}
