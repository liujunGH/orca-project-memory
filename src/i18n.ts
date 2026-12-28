// Lightweight bilingual copy for the Project Memory panel. No Node imports.

export type LanguageSetting = 'auto' | 'zh-CN' | 'en'
export type ResolvedLocale = 'zh-CN' | 'en'

export const LANGUAGE_SETTINGS: readonly LanguageSetting[] = ['auto', 'zh-CN', 'en']

export interface LocaleHints {
  orcaLocale?: string
  navigatorLanguage?: string
  env?: Record<string, string | undefined>
}

const EN = {
  'app.title': 'Project Memory',
  'header.projects': '{n} project|{n} projects',
  'header.loading': 'loading',
  'header.refresh': 'Refresh',
  'header.refreshTooltip': 'Reload projects, memories and settings',
  'header.errorTitle': 'Error',
  'header.noticeTitle': 'Notice',
  'tabs.label': 'Project Memory sections',
  'tab.notes': 'Notes',
  'tab.sync': 'Sync',
  'tab.rules': 'Rules',
  'tab.setup': 'Setup',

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
  'common.noMemoriesDesc': 'Add one manually with New memory above, or run Consolidate to extract memories from recent work.',
  'common.noMatchingTitle': 'No matching memories',
  'common.noMatchingDesc': 'No memories match the current search and category filter.',
  'common.noProjectSelectedTitle': 'No project selected',
  'common.noProjectSelectedDesc': 'Choose a project in the Memories tab to consolidate its memories.',
  'common.settingsUnavailableTitle': 'Settings unavailable',
  'common.settingsUnavailableDesc': 'The project overview could not be loaded. Press Refresh to try again.',
  'common.untitled': '(untitled)',
  'common.thisProject': 'this project',
  'common.unknownPath': 'unknown path',
  'common.notFound': 'not found',

  'category.all': 'All',
  'category.reference': 'reference',
  'category.convention': 'convention',
  'category.temp': 'temp',
  'category.filterLabel': 'Category filter',
  'category.label': 'Category',
  'source.prefix': 'source: {source}',
  'source.manual': 'manual',
  'source.auto': 'auto',
  'badge.expired': 'expired',

  'expiry.expired': 'expired',
  'expiry.inDays': 'expires in {n}d',
  'expiry.inHours': 'expires in {n}h',
  'expiry.inMinutes': 'expires in {n}m',
  'expiry.inLessMinute': 'expires in <1m',
  'expiry.unknown': 'expires {date}',
  'expiry.expiresAt': 'Expires {date}',
  'expiry.doesNotExpire': 'Does not expire',
  'note.updatedMeta': 'Updated {date} · Slug {slug} · History {count}',
  'note.expiresMeta': 'Expires {date} ({label})',
  'note.description': 'Description',
  'note.why': 'Why',
  'note.how': 'How to apply',
  'note.rawMarkdown': 'Raw markdown',
  'note.edit': 'Edit',
  'note.delete': 'Delete',
  'note.deleteReject': 'Delete & reject',
  'note.close': 'Close',
  'note.deleteRejectHelp': 'Delete & reject also adds the memory to the rejected list so consolidation will not re-create it.',
  'note.slugReadOnly': 'Slug: {slug} (read-only)',
  'note.editTitle': 'Edit memory: {slug}',
  'note.newTitle': 'New memory draft',
  'note.titleLabel': 'Title',
  'note.titlePlaceholder': 'Short, specific title',
  'note.descriptionLabel': 'Description',
  'note.whyLabel': 'Why',
  'note.howLabel': 'How to apply',
  'note.expiresLabel': 'Expires at (ISO, optional)',
  'note.expiresPlaceholder': '2026-01-31T00:00:00.000Z',
  'note.expiresHelp': 'Required for temp memories (ISO 8601). Leave blank for other categories.',
  'note.save': 'Save memory',
  'note.cancel': 'Cancel',
  'note.newButton': 'New memory',
  'note.copyPrompt': 'Copy worker prompt',
  'note.promptCardTitle': 'Worker prompt',
  'note.promptCardDesc': 'Paste this into a worker session, or save it as a file.',
  'note.promptBlockLabel': 'Worker prompt block',
  'note.savePromptFile': 'Save prompt as file',
  'note.searchLabel': 'Search memories',
  'note.searchPlaceholder': 'Filter by title, slug, or text',
  'note.listLabel': 'Memories',
  'note.deleting': 'Deleting memory',
  'note.projectLabel': 'Project',
  'note.projectPlaceholder': 'Choose a project',
  'note.projectPath': 'Project path: {path}',
  'note.enableSwitch': 'Enable this project for scheduled consolidation',
  'notice.projectEnabled': 'Scheduled consolidation enabled for {name}.',
  'notice.projectDisabled': 'Scheduled consolidation disabled for {name}.',
  'notice.memoryCreated': 'Memory created: {title}',
  'notice.memoryUpdated': 'Memory updated: {title}',
  'notice.memoryDeleted': 'Memory deleted: {title}',
  'notice.memoryDeletedRejected': 'Memory deleted and rejected: {title}',
  'notice.promptEmpty': 'The worker returned an empty prompt block.',
  'notice.promptCopied': 'Worker prompt copied to clipboard.',
  'notice.promptReady': 'Prompt block ready — copy from the box below',
  'notice.promptSaved': 'Prompt file saved.',
  'notice.promptSaveCancelled': 'Prompt file save cancelled.',

  'consolidate.projectLine': 'Project: {name}',
  'consolidate.pathLine': 'Path: {path}',
  'consolidate.runNow': 'Consolidate now',
  'consolidate.dryRun': 'Dry run preview',
  'consolidate.spinner': 'Consolidating memories',
  'consolidate.resultTitle': 'Last consolidation result',
  'consolidate.dryRunDesc': 'Dry run — nothing was written',
  'consolidate.badgeDryRun': 'dry run',
  'consolidate.badgeError': 'error',
  'consolidate.noSummary': 'No summary returned.',
  'consolidate.modelLine': 'Model: {model} · Mode: {mode} · Collected {count} item(s)',
  'consolidate.countsLine': 'Added {added} · Updated {updated} · Deleted {deleted} · Expired {expired} · Skipped {skipped}',
  'consolidate.tokensLine': 'Tokens: prompt {prompt}, completion {completion}, total {total}',
  'consolidate.commitLine': 'Commit {sha}',
  'consolidate.plannedTitle': 'Planned actions',
  'consolidate.plannedListLabel': 'Planned actions',
  'consolidate.actionLine': '{action} · {status} · {title}',
  'consolidate.slugBit': 'slug: {slug}',
  'consolidate.reasonBit': 'reason: {reason}',
  'consolidate.noReason': 'No reason given',
  'consolidate.noActions': 'No actions planned.',
  'consolidate.reviewTitle': 'Review suggestions',
  'plan.selectedSummary': '{selected} of {total} actionable suggestions selected',
  'plan.applySelected': 'Apply selected to disk',
  'plan.ignoreReject': 'Ignore & add to rejected',
  'plan.statusIgnored': 'Ignored',
  'plan.whyLine': 'Why: {text}',
  'plan.howLine': 'How to apply: {text}',
  'plan.expiresLine': 'Expires: {date}',
  'plan.reasonLine': 'Reason: {reason}',
  'plan.ignoredHelp': 'Added to the rejected list; consolidation will not re-create it.',
  'notice.planIgnored': 'Added "{title}" to rejected entries.',
  'notice.planApplied': 'Applied {count} selected suggestion(s) and committed.',
  'action.add': 'add',
  'action.update': 'update',
  'action.delete': 'delete',
  'action.noop': 'noop',
  'planStatus.apply': 'apply',
  'planStatus.skip': 'skip',
  'planStatus.noop': 'noop',
  'planStatus.applied': 'applied',
  'resultStatus.completed': 'completed',
  'resultStatus.preview': 'preview',
  'resultStatus.skipped': 'skipped',
  'mode.openai-http': 'OpenAI HTTP',
  'mode.agent-cli': 'Agent CLI',
  'consolidate.noRuns': 'No runs recorded yet.',
  'consolidate.recentRunsList': 'Recent runs',
  'consolidate.recentRunsHeading': 'Recent runs',
  'consolidate.unknownModel': 'unknown model',
  'consolidate.dryRunSuffix': 'dry run',
  'run.expiredPart': 'expired {n}',
  'run.skippedPart': 'skipped {n}',
  'run.tokensPart': 'tokens {n}',
  'run.commitPart': 'commit {sha}',
  'run.errorPart': 'error: {error}',
  'run.title': '{date} · {model}{dryRun}',
  'consolidate.noCommits': 'No commits yet.',
  'git.historyHeading': 'Git history',
  'git.historyListLabel': 'Git history',
  'diff.spinner': 'Loading commit diff',
  'diff.commitTitle': 'Commit {sha}',
  'diff.fallbackSubject': 'Commit diff',
  'diff.codeLabel': 'Commit diff',
  'diff.rollback': 'Rollback to this commit',
  'diff.close': 'Close diff',
  'diff.rollbackHelp': 'Rollback restores the project memory files to this commit and records a new commit. It only runs when you press the button.',
  'notice.dryRunComplete': 'Dry run complete: {added} to add, {updated} to update, {deleted} to delete.',
  'notice.consolidateComplete': 'Consolidation complete: {added} added, {updated} updated, {deleted} deleted, {expired} expired.',
  'notice.consolidateStatus': 'Consolidation {status}{error}',
  'notice.rollbackWithSha': 'Rolled back. New commit {sha}.',
  'notice.rollbackNoSha': 'Rolled back to the selected commit.',

  'rules.globalCard': 'Global rules',
  'rules.globalLabel': 'Global extraction rules',
  'rules.globalHelp': 'These rules are sent to the extraction model on every consolidation, unless a project overrides them.',
  'rules.saveGlobal': 'Save global rules',
  'rules.resetDefault': 'Restore default rules',
  'rules.resetHelp': "Restore default rules replaces the global rules with the built-in defaults and clears the selected project's override.",
  'rules.projectCard': 'Project rules',
  'rules.projectSelectHint': 'Select a project in Memories to override rules.',
  'rules.projectLabel': 'Project rule override',
  'rules.projectPlaceholder': 'Leave empty to use global rules',
  'rules.projectHelp': 'Leave empty to use global rules.',
  'rules.saveProject': 'Save project rules',
  'rules.clearOverride': 'Clear override',
  'rules.rejectedCard': 'Rejected entries',
  'rules.rejectedSelectHint': 'Select a project in Memories to manage rejected entries.',
  'rules.rejectedEmpty': 'No rejected entries.',
  'rules.rejectedHelp': 'Consolidation will not re-create these memories. Remove an entry to allow it again.',
  'rules.rejectedListLabel': 'Rejected entries list',
  'rules.rejectedAt': 'Rejected {date}',
  'rules.removeRejected': 'Remove from rejected',
  'notice.globalRulesSaved': 'Global rules saved.',
  'notice.rulesRestored': 'Rules restored to default.',
  'notice.projectRulesSaved': 'Project rules saved.',
  'notice.projectRuleCleared': 'Project rule override cleared.',
  'notice.rejectedRemoved': 'Removed "{title}" from rejected entries.',

  'settings.languageCard': 'Language',
  'settings.languageLabel': 'Language',
  'settings.languageHelp': 'Auto follows Orca and the system language. You can also choose a language manually.',
  'language.auto': 'Auto',
  'language.zh-CN': '简体中文',
  'language.en': 'English',
  'settings.executionCard': 'Execution',
  'settings.executionModeLabel': 'Execution mode',
  'settings.timeoutLabel': 'Timeout (ms)',
  'settings.timeoutPlaceholder': '120000',
  'settings.timeoutHelp': 'Request timeout for consolidation, between 10000 and 7200000 ms (default 120000).',
  'settings.timeoutError': 'Timeout must be a whole number between 10000 and 7200000 ms.',
  'settings.openaiCard': 'OpenAI HTTP',
  'settings.baseUrlLabel': 'Base URL',
  'settings.probeButton': 'Probe local models',
  'settings.probing': 'Probing local models',
  'settings.modelLabel': 'Model',
  'settings.modelPlaceholder': 'Model name, e.g. qwen2.5-coder:14b',
  'settings.detectedModelLabel': 'Detected model',
  'settings.detectedModelPlaceholder': 'Choose a probed model',
  'settings.savedKey': 'Saved key: {masked}',
  'settings.noApiKey': 'No API key saved',
  'settings.apiKeyLabel': 'API Key',
  'settings.apiKeyPlaceholderNew': 'Enter a new key to replace',
  'settings.apiKeyPlaceholderEmpty': 'Paste API key',
  'settings.saveApiKey': 'Save API key',
  'settings.clearApiKey': 'Clear API key',
  'settings.apiKeyHelp': 'The API key is stored by the plugin worker and is only shown masked.',
  'probe.issueTitle': 'Model probe issue',
  'probe.baseUrlLine': 'Probe base URL: {url}',
  'probe.gatewaysLine': 'Gateways: {list}',
  'probe.gatewayItem': '{url} ({n} models)',
  'probe.noModelsTitle': 'No models found',
  'probe.noModelsDesc': 'The probe returned no models. Check the base URL or type the model name manually.',
  'probe.found': 'Found {n} model(s).',
  'agent.cardTitle': 'Agent CLI',
  'agent.agentLabel': 'Agent',
  'agent.agentPlaceholder': 'Choose an agent',
  'agent.agentInstalled': '{id} (installed)',
  'agent.agentNotInstalled': '{id} (not installed)',
  'agent.agentConfigured': '{id} (configured)',
  'agent.modelLabel': 'Agent model',
  'agent.modelPlaceholder': 'Choose a detected model',
  'agent.modelInputPlaceholder': 'Custom model name for the selected agent',
  'agent.refreshButton': 'Refresh agents and models',
  'agent.discovering': 'Discovering agents and models',
  'agent.issuesTitle': 'Agent discovery issues',
  'agent.discoveredAt': 'Discovered {date}',
  'settings.scheduleCard': 'Schedule',
  'settings.scheduleEnable': 'Enable schedule',
  'settings.frequencyLabel': 'Frequency',
  'frequency.daily': 'Daily',
  'frequency.every-2-days': 'Every 2 days',
  'frequency.weekly': 'Weekly',
  'settings.timeOfDayLabel': 'Time of day',
  'settings.timeOfDayPlaceholder': 'HH:MM',
  'settings.weekdayLabel': 'Weekday',
  'settings.weekdayHelp': 'Weekday applies only when frequency is Weekly.',
  'weekday.0': 'Sunday',
  'weekday.1': 'Monday',
  'weekday.2': 'Tuesday',
  'weekday.3': 'Wednesday',
  'weekday.4': 'Thursday',
  'weekday.5': 'Friday',
  'weekday.6': 'Saturday',
  'settings.missedPolicyLabel': 'Missed run policy',
  'missed.catch-up': 'Catch up after sleep',
  'missed.skip': 'Skip missed run',
  'inherit.label': 'Inherit global',
  'settings.saveButton': 'Save settings',
  'notice.settingsSaved': 'Settings saved',
  'notice.apiKeySaved': 'API key saved (masked)',
  'notice.apiKeyCleared': 'API key cleared.',
  'notice.modelsFound': 'Model probe found {n} model(s).',
  'notice.agentsFound': 'Found {n} agent(s), {installed} installed, {models} model(s).',
  'overrides.cardTitle': 'Project overrides',
  'overrides.loading': 'Loading project details…',
  'overrides.rulesHint': 'Rules override is in the Rules tab.',
  'overrides.modelSwitch': 'Override model settings for this project',
  'overrides.modeLabel': 'Project override mode',
  'overrides.baseUrlLabel': 'Project override base URL',
  'overrides.modelLabel': 'Project override model',
  'overrides.agentLabel': 'Project override agent',
  'overrides.inheritPlaceholder': 'Inherit global',
  'overrides.modelHelp': 'Leave a field empty to inherit the global setting.',
  'overrides.scheduleSwitch': 'Override schedule for this project',
  'overrides.frequencyLabel': 'Project override frequency',
  'overrides.timeOfDayLabel': 'Project override time of day',
  'overrides.timeOfDayPlaceholder': 'Inherit global (HH:MM)',
  'overrides.weekdayLabel': 'Project override weekday',
  'overrides.missedPolicyLabel': 'Project override missed run policy',
  'overrides.scheduleHelp': 'Leave a field set to Inherit global to use the global setting.',
  'overrides.saveButton': 'Save project overrides',
  'notice.overridesSaved': 'Project overrides saved',
  'settings.maintenanceCard': 'Maintenance',
  'settings.cliHelperLine': 'CLI helper: {path}',
  'settings.sweepButton': 'Sweep expired now',
  'settings.reinstallCli': 'Reinstall CLI helper',
  'settings.maintenanceHelp': 'Sweep removes expired temp memories. Reinstall writes the CLI helper to the plugin root.',
  'notice.sweepDone': 'Removed {n} expired memories',
  'notice.cliInstalled': 'CLI helper installed at {path}.',
  'notice.cliNotInstalled': 'CLI helper was not installed at {path}.',
  'notice.trashRestored': 'Restored memory: {title}',
  'notice.trashPurged': 'Permanently deleted: {title}',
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
  'trash.listLabel': 'Recycled memories'
} as const

export type MessageKey = keyof typeof EN

export const MESSAGE_KEYS = Object.keys(EN) as MessageKey[]

export function missingTranslations(): string[] {
  const missing: string[] = []
  for (const key of MESSAGE_KEYS) {
    const value = (ZH as Record<string, string>)[key]
    if (typeof value !== 'string' || value.length === 0) missing.push(key)
  }
  return missing
}

const ZH: Record<MessageKey, string> = {
  'app.title': '项目记忆',
  'header.projects': '{n} 个项目|{n} 个项目',
  'header.loading': '加载中',
  'header.refresh': '刷新',
  'header.refreshTooltip': '重新加载项目、记忆与设置',
  'header.errorTitle': '出错了',
  'header.noticeTitle': '提示',
  'tabs.label': '项目记忆功能分区',
  'tab.notes': '记忆',
  'tab.sync': '整理',
  'tab.rules': '规则',
  'tab.setup': '设置',

  'common.loadingOverview': '正在加载项目概览',
  'common.loadingProjectDetails': '正在加载项目详情',
  'common.loadingSettings': '正在加载设置',
  'common.overviewUnavailableTitle': '项目记忆暂不可用',
  'common.overviewUnavailableDesc': '无法加载项目概览，请点击「刷新」重试。',
  'common.projectDetailsUnavailableTitle': '项目详情不可用',
  'common.projectDetailsUnavailableDesc': '无法加载所选项目，请点击「刷新」重试。',
  'common.noProjectsTitle': '还没有项目',
  'common.noProjectsDesc': '在 Orca 中打开一个项目后点击「刷新」，即可管理它的记忆。',
  'common.noMemoriesTitle': '还没有记忆',
  'common.noMemoriesDesc': '可点击上方「新建记忆」手动添加，或在「整理」页从近期工作中提炼记忆。',
  'common.noMatchingTitle': '没有匹配的记忆',
  'common.noMatchingDesc': '当前搜索条件和分类筛选没有匹配结果。',
  'common.noProjectSelectedTitle': '尚未选择项目',
  'common.noProjectSelectedDesc': '请先在「记忆」页选择一个项目，再整理它的记忆。',
  'common.settingsUnavailableTitle': '设置暂不可用',
  'common.settingsUnavailableDesc': '无法加载项目概览，请点击「刷新」重试。',
  'common.untitled': '（未命名）',
  'common.thisProject': '此项目',
  'common.unknownPath': '未知路径',
  'common.notFound': '未安装',

  'category.all': '全部',
  'category.reference': '稳定事实 (reference)',
  'category.convention': '团队约定 (convention)',
  'category.temp': '临时记忆 (temp)',
  'category.filterLabel': '分类筛选',
  'category.label': '分类',
  'source.prefix': '来源：{source}',
  'source.manual': '手动',
  'source.auto': '自动',
  'badge.expired': '已过期',

  'expiry.expired': '已过期',
  'expiry.inDays': '{n} 天后过期',
  'expiry.inHours': '{n} 小时后过期',
  'expiry.inMinutes': '{n} 分钟后过期',
  'expiry.inLessMinute': '不到 1 分钟后过期',
  'expiry.unknown': '到期时间 {date}',
  'expiry.expiresAt': '到期时间：{date}',
  'expiry.doesNotExpire': '永不过期',
  'note.updatedMeta': '更新于 {date} · 标识 {slug} · 历史 {count} 条',
  'note.expiresMeta': '到期时间：{date}（{label}）',
  'note.description': '描述',
  'note.why': '为什么重要',
  'note.how': '如何应用',
  'note.rawMarkdown': '原始 Markdown',
  'note.edit': '编辑',
  'note.delete': '删除',
  'note.deleteReject': '删除并加入拒绝名单',
  'note.close': '关闭',
  'note.deleteRejectHelp': '「删除并加入拒绝名单」会把它记入拒绝名单，后续整理不会再生成这条记忆。',
  'note.slugReadOnly': '标识：{slug}（只读）',
  'note.editTitle': '编辑记忆：{slug}',
  'note.newTitle': '新建记忆草稿',
  'note.titleLabel': '标题',
  'note.titlePlaceholder': '简洁、具体的标题',
  'note.descriptionLabel': '描述',
  'note.whyLabel': '为什么重要',
  'note.howLabel': '如何应用',
  'note.expiresLabel': '过期时间（ISO，可选）',
  'note.expiresPlaceholder': '2026-01-31T00:00:00.000Z',
  'note.expiresHelp': '临时记忆需要填写 ISO 8601 时间，其他分类可以留空。',
  'note.save': '保存记忆',
  'note.cancel': '取消',
  'note.newButton': '新建记忆',
  'note.copyPrompt': '复制 Worker 接入提示词',
  'note.promptCardTitle': 'Worker 接入提示词',
  'note.promptCardDesc': '可粘贴到 Worker 会话中，或另存为文件。',
  'note.promptBlockLabel': 'Worker 提示词片段',
  'note.savePromptFile': '保存提示词为文件',
  'note.searchLabel': '搜索记忆',
  'note.searchPlaceholder': '按标题、标识或正文筛选',
  'note.listLabel': '记忆列表',
  'note.deleting': '正在删除记忆',
  'note.projectLabel': '项目',
  'note.projectPlaceholder': '选择项目',
  'note.projectPath': '项目路径：{path}',
  'note.enableSwitch': '启用本项目的定时整理',
  'notice.projectEnabled': '已为 {name} 启用定时整理。',
  'notice.projectDisabled': '已为 {name} 关闭定时整理。',
  'notice.memoryCreated': '已创建记忆：{title}',
  'notice.memoryUpdated': '已更新记忆：{title}',
  'notice.memoryDeleted': '已删除记忆：{title}',
  'notice.memoryDeletedRejected': '已删除并加入拒绝名单：{title}',
  'notice.promptEmpty': 'Worker 返回了空的提示词片段。',
  'notice.promptCopied': '已复制 Worker 接入提示词到剪贴板。',
  'notice.promptReady': '提示词片段已生成，请在下方文本框中复制。',
  'notice.promptSaved': '提示词文件已保存。',
  'notice.promptSaveCancelled': '已取消保存提示词文件。',

  'consolidate.projectLine': '项目：{name}',
  'consolidate.pathLine': '路径：{path}',
  'consolidate.runNow': '立即整理',
  'consolidate.dryRun': '预览（不写入）',
  'consolidate.spinner': '正在整理记忆',
  'consolidate.resultTitle': '最近一次整理结果',
  'consolidate.dryRunDesc': '预览模式 — 未写入任何内容',
  'consolidate.badgeDryRun': '预览',
  'consolidate.badgeError': '出错',
  'consolidate.noSummary': '未返回摘要。',
  'consolidate.modelLine': '模型：{model} · 模式：{mode} · 采集 {count} 条',
  'consolidate.countsLine': '新增 {added} · 更新 {updated} · 删除 {deleted} · 过期 {expired} · 跳过 {skipped}',
  'consolidate.tokensLine': 'Token：输入 {prompt} · 输出 {completion} · 合计 {total}',
  'consolidate.commitLine': '提交 {sha}',
  'consolidate.plannedTitle': '建议变更',
  'consolidate.plannedListLabel': '建议变更列表',
  'consolidate.actionLine': '{action} · {status} · {title}',
  'consolidate.slugBit': '标识：{slug}',
  'consolidate.reasonBit': '原因：{reason}',
  'consolidate.noReason': '未说明原因',
  'consolidate.noActions': '没有建议变更。',
  'consolidate.reviewTitle': '审阅建议',
  'plan.selectedSummary': '已选 {selected} / {total} 条可执行建议',
  'plan.applySelected': '应用已选条目落盘',
  'plan.ignoreReject': '忽略并加入拒绝名单',
  'plan.statusIgnored': '已忽略',
  'plan.whyLine': '为什么：{text}',
  'plan.howLine': '如何应用：{text}',
  'plan.expiresLine': '到期时间：{date}',
  'plan.reasonLine': '跳过原因：{reason}',
  'plan.ignoredHelp': '已加入拒绝名单，后续整理不会再次生成。',
  'notice.planIgnored': '已将“{title}”加入拒绝名单。',
  'notice.planApplied': '已应用 {count} 条所选建议并提交。',
  'action.add': '新增',
  'action.update': '更新',
  'action.delete': '删除',
  'action.noop': '无操作',
  'planStatus.apply': '将执行',
  'planStatus.skip': '跳过',
  'planStatus.noop': '无操作',
  'planStatus.applied': '已执行',
  'resultStatus.completed': '已完成',
  'resultStatus.preview': '预览',
  'resultStatus.skipped': '已跳过',
  'mode.openai-http': 'OpenAI 兼容接口',
  'mode.agent-cli': '本机 Agent CLI',
  'consolidate.noRuns': '暂无整理记录。',
  'consolidate.recentRunsList': '最近整理记录',
  'consolidate.recentRunsHeading': '最近整理记录',
  'consolidate.unknownModel': '未知模型',
  'consolidate.dryRunSuffix': '预览',
  'run.expiredPart': '过期 {n}',
  'run.skippedPart': '跳过 {n}',
  'run.tokensPart': 'Token {n}',
  'run.commitPart': '提交 {sha}',
  'run.errorPart': '错误：{error}',
  'run.title': '{date} · {model}{dryRun}',
  'consolidate.noCommits': '暂无提交记录。',
  'git.historyHeading': 'Git 历史',
  'git.historyListLabel': 'Git 历史',
  'diff.spinner': '正在加载提交差异',
  'diff.commitTitle': '提交 {sha}',
  'diff.fallbackSubject': '提交差异',
  'diff.codeLabel': '提交差异',
  'diff.rollback': '回滚到此提交',
  'diff.close': '关闭差异',
  'diff.rollbackHelp': '回滚会把项目记忆文件恢复到该提交并生成一条新提交，只有点击按钮时才会执行。',
  'notice.dryRunComplete': '预览完成：将新增 {added} 条、更新 {updated} 条、删除 {deleted} 条。',
  'notice.consolidateComplete': '整理完成：新增 {added} 条、更新 {updated} 条、删除 {deleted} 条、过期 {expired} 条。',
  'notice.consolidateStatus': '整理状态：{status}{error}',
  'notice.rollbackWithSha': '已回滚，新提交 {sha}。',
  'notice.rollbackNoSha': '已回滚到所选提交。',

  'rules.globalCard': '全局规则',
  'rules.globalLabel': '全局提炼规则',
  'rules.globalHelp': '每次整理都会把这些规则发给提炼模型；如果当前项目设置了覆盖规则，则优先使用项目规则。',
  'rules.saveGlobal': '保存全局规则',
  'rules.resetDefault': '恢复默认规则',
  'rules.resetHelp': '「恢复默认规则」会把全局规则恢复为内置默认值，并清除当前项目的覆盖规则。',
  'rules.projectCard': '项目规则',
  'rules.projectSelectHint': '请先在「记忆」页选择一个项目，再设置规则覆盖。',
  'rules.projectLabel': '项目规则覆盖',
  'rules.projectPlaceholder': '留空则使用全局规则',
  'rules.projectHelp': '留空则使用全局规则。',
  'rules.saveProject': '保存项目规则',
  'rules.clearOverride': '清除覆盖',
  'rules.rejectedCard': '拒绝名单',
  'rules.rejectedSelectHint': '请先在「记忆」页选择一个项目，再管理拒绝名单。',
  'rules.rejectedEmpty': '拒绝名单为空。',
  'rules.rejectedHelp': '整理时不会重新生成这些记忆；移出后即可允许再次生成。',
  'rules.rejectedListLabel': '拒绝名单列表',
  'rules.rejectedAt': '加入于 {date}',
  'rules.removeRejected': '移出拒绝名单',
  'notice.globalRulesSaved': '全局规则已保存。',
  'notice.rulesRestored': '已恢复默认规则。',
  'notice.projectRulesSaved': '项目规则已保存。',
  'notice.projectRuleCleared': '项目规则覆盖已清除。',
  'notice.rejectedRemoved': '已将“{title}”移出拒绝名单。',

  'settings.languageCard': '界面语言',
  'settings.languageLabel': '语言',
  'settings.languageHelp': '默认自动跟随 Orca 与系统语言，也可以手动选择界面语言。',
  'language.auto': '自动',
  'language.zh-CN': '简体中文',
  'language.en': 'English',
  'settings.executionCard': '执行方式',
  'settings.executionModeLabel': '执行模式',
  'settings.timeoutLabel': '超时时间（毫秒）',
  'settings.timeoutPlaceholder': '120000',
  'settings.timeoutHelp': '整理请求的超时时间，范围为 10000–7200000 毫秒（默认 120000）。',
  'settings.timeoutError': '超时时间必须是 10000 到 7200000 之间的整数（毫秒）。',
  'settings.openaiCard': 'OpenAI 兼容接口',
  'settings.baseUrlLabel': '接口地址（Base URL）',
  'settings.probeButton': '探测本机模型',
  'settings.probing': '正在探测本机模型',
  'settings.modelLabel': '模型',
  'settings.modelPlaceholder': '模型名称，例如 qwen2.5-coder:14b',
  'settings.detectedModelLabel': '探测到的模型',
  'settings.detectedModelPlaceholder': '选择探测到的模型',
  'settings.savedKey': '已保存密钥：{masked}',
  'settings.noApiKey': '尚未保存 API 密钥',
  'settings.apiKeyLabel': 'API 密钥',
  'settings.apiKeyPlaceholderNew': '输入新密钥以替换',
  'settings.apiKeyPlaceholderEmpty': '粘贴 API 密钥',
  'settings.saveApiKey': '保存 API 密钥',
  'settings.clearApiKey': '清除 API 密钥',
  'settings.apiKeyHelp': 'API 密钥由插件 Worker 保存，界面仅显示脱敏值。',
  'probe.issueTitle': '模型探测提示',
  'probe.baseUrlLine': '探测地址：{url}',
  'probe.gatewaysLine': '可用网关：{list}',
  'probe.gatewayItem': '{url}（{n} 个模型）',
  'probe.noModelsTitle': '未发现模型',
  'probe.noModelsDesc': '探测没有返回任何模型，请检查接口地址，或直接手动填写模型名称。',
  'probe.found': '发现 {n} 个模型。|发现 {n} 个模型。',
  'agent.cardTitle': '本机 Agent CLI',
  'agent.agentLabel': 'Agent CLI 工具',
  'agent.agentPlaceholder': '选择 Agent CLI',
  'agent.agentInstalled': '{id}（已安装）',
  'agent.agentNotInstalled': '{id}（未安装）',
  'agent.agentConfigured': '{id}（已配置）',
  'agent.modelLabel': 'Agent 模型',
  'agent.modelPlaceholder': '选择探测到的模型',
  'agent.modelInputPlaceholder': '为所选 Agent 输入自定义模型名',
  'agent.refreshButton': '刷新本机 Agent 与模型',
  'agent.discovering': '正在探测本机 Agent 与模型',
  'agent.issuesTitle': 'Agent 探测提示',
  'agent.discoveredAt': '探测时间：{date}',
  'settings.scheduleCard': '定时整理',
  'settings.scheduleEnable': '启用定时整理',
  'settings.frequencyLabel': '整理周期',
  'frequency.daily': '每天',
  'frequency.every-2-days': '每两天',
  'frequency.weekly': '每周',
  'settings.timeOfDayLabel': '执行时间',
  'settings.timeOfDayPlaceholder': 'HH:MM（24 小时制）',
  'settings.weekdayLabel': '星期',
  'settings.weekdayHelp': '星期仅在周期为「每周」时生效。',
  'weekday.0': '星期日',
  'weekday.1': '星期一',
  'weekday.2': '星期二',
  'weekday.3': '星期三',
  'weekday.4': '星期四',
  'weekday.5': '星期五',
  'weekday.6': '星期六',
  'settings.missedPolicyLabel': '休眠漏跑策略',
  'missed.catch-up': '休眠补跑',
  'missed.skip': '跳过',
  'inherit.label': '继承全局',
  'settings.saveButton': '保存设置',
  'notice.settingsSaved': '设置已保存',
  'notice.apiKeySaved': 'API 密钥已保存（仅显示脱敏值）',
  'notice.apiKeyCleared': 'API 密钥已清除。',
  'notice.modelsFound': '模型探测到 {n} 个模型。',
  'notice.agentsFound': '发现 {n} 个 Agent，{installed} 个已安装，{models} 个模型。',
  'overrides.cardTitle': '项目级覆盖',
  'overrides.loading': '正在加载项目详情…',
  'overrides.rulesHint': '规则覆盖请在「规则」页设置。',
  'overrides.modelSwitch': '覆盖本项目的模型设置',
  'overrides.modeLabel': '项目模型模式',
  'overrides.baseUrlLabel': '项目覆盖接口地址',
  'overrides.modelLabel': '项目覆盖模型',
  'overrides.agentLabel': '项目覆盖 Agent',
  'overrides.inheritPlaceholder': '继承全局',
  'overrides.modelHelp': '留空则继承全局设置。',
  'overrides.scheduleSwitch': '覆盖本项目的定时设置',
  'overrides.frequencyLabel': '项目整理周期',
  'overrides.timeOfDayLabel': '项目执行时间',
  'overrides.timeOfDayPlaceholder': '继承全局（HH:MM）',
  'overrides.weekdayLabel': '项目整理星期',
  'overrides.missedPolicyLabel': '项目休眠漏跑策略',
  'overrides.scheduleHelp': '保持「继承全局」即使用全局设置。',
  'overrides.saveButton': '保存项目覆盖',
  'notice.overridesSaved': '项目覆盖已保存',
  'settings.maintenanceCard': '维护',
  'settings.cliHelperLine': 'CLI 助手：{path}',
  'settings.sweepButton': '立即清理过期记忆',
  'settings.reinstallCli': '重新安装 CLI 助手',
  'settings.maintenanceHelp': '「立即清理过期记忆」会删除已到期的临时记忆；「重新安装 CLI 助手」会把 CLI 助手写入插件根目录。',
  'notice.sweepDone': '已清理 {n} 条过期记忆',
  'notice.cliInstalled': 'CLI 助手已安装到 {path}。',
  'notice.cliNotInstalled': 'CLI 助手未安装到 {path}。',
  'notice.trashRestored': '已恢复记忆：{title}',
  'notice.trashPurged': '已彻底删除：{title}',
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
  'trash.listLabel': '回收站条目'
}

function containsChinese(tag: string | undefined): boolean {
  if (!tag) return false
  const lower = String(tag).trim().toLowerCase()
  if (!lower) return false
  return /(^|[^a-z])zh([^a-z]|$)/.test(lower) || lower.includes('zh_') || lower.includes('zh-')
}

export function resolveLocale(setting: LanguageSetting | string | null | undefined, hints: LocaleHints = {}): ResolvedLocale {
  if (setting === 'zh-CN') return 'zh-CN'
  if (setting === 'en') return 'en'
  const candidates: string[] = []
  if (hints.orcaLocale) candidates.push(hints.orcaLocale)
  if (hints.navigatorLanguage) candidates.push(hints.navigatorLanguage)
  const env = hints.env ?? {}
  for (const key of ['LC_ALL', 'LC_MESSAGES', 'LANG', 'LANGUAGE']) {
    const value = env[key]
    if (typeof value === 'string' && value.trim()) candidates.push(value)
  }
  if (candidates.some(containsChinese)) return 'zh-CN'
  return 'en'
}

function interpolate(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template
  let out = template
  for (const [key, value] of Object.entries(vars)) {
    out = out.split(`{${key}}`).join(String(value))
  }
  return out
}

export function translate(locale: ResolvedLocale, key: MessageKey, vars?: Record<string, string | number>): string {
  const table = locale === 'zh-CN' ? ZH : EN
  const template = table[key] ?? EN[key] ?? key
  return interpolate(template, vars)
}

export function translatePlural(
  locale: ResolvedLocale,
  key: MessageKey,
  count: number,
  vars?: Record<string, string | number>
): string {
  const table = locale === 'zh-CN' ? ZH : EN
  const raw = table[key] ?? EN[key] ?? key
  const parts = raw.split('|')
  const form = parts.length > 1 ? (count === 1 ? parts[0] : parts[1]) : raw
  return interpolate(form, { n: count, ...(vars ?? {}) })
}

export function categoryLabel(locale: ResolvedLocale, category: string): string {
  if (category === 'reference') return translate(locale, 'category.reference')
  if (category === 'convention') return translate(locale, 'category.convention')
  if (category === 'temp') return translate(locale, 'category.temp')
  return category
}

export function modeLabel(locale: ResolvedLocale, mode: string | null | undefined): string {
  if (mode === 'openai-http') return translate(locale, 'mode.openai-http')
  if (mode === 'agent-cli') return translate(locale, 'mode.agent-cli')
  return '—'
}

export function actionLabel(locale: ResolvedLocale, action: string): string {
  if (action === 'add') return translate(locale, 'action.add')
  if (action === 'update') return translate(locale, 'action.update')
  if (action === 'delete') return translate(locale, 'action.delete')
  if (action === 'noop') return translate(locale, 'action.noop')
  return action
}

export function planStatusLabel(locale: ResolvedLocale, status: string): string {
  if (status === 'apply') return translate(locale, 'planStatus.apply')
  if (status === 'skip') return translate(locale, 'planStatus.skip')
  if (status === 'noop') return translate(locale, 'planStatus.noop')
  if (status === 'applied') return translate(locale, 'planStatus.applied')
  return status
}

export function resultStatusLabel(locale: ResolvedLocale, status: string): string {
  if (status === 'completed') return translate(locale, 'resultStatus.completed')
  if (status === 'preview') return translate(locale, 'resultStatus.preview')
  if (status === 'skipped') return translate(locale, 'resultStatus.skipped')
  return status
}

export function localizePlanReason(locale: ResolvedLocale, reason: string | undefined | null): string {
  const value = typeof reason === 'string' ? reason.trim() : ''
  if (!value) return ''
  if (locale !== 'zh-CN') return value
  const exact: Record<string, string> = {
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
  if (exact[value]) return exact[value]
  let match = /^Action limit reached \(max (\d+) per run\)$/.exec(value)
  if (match) return `已达到单次操作上限（最多 ${match[1]} 条）`
  match = /^Unsupported action type:\s*(.*)$/.exec(value)
  if (match) return `不支持的操作类型：${match[1]}`
  match = /^Unsupported action:\s*(.*)$/.exec(value)
  if (match) return `不支持的操作：${match[1]}`
  return value
}

export function localizeCommitSubject(locale: ResolvedLocale, subject: string | undefined | null): string {
  const value = typeof subject === 'string' ? subject : ''
  if (locale !== 'zh-CN' || !value) return value
  let match = /^mem: add (.+)$/.exec(value)
  if (match) return `记忆：新增 ${match[1]}`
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

export function localizeRunSummary(locale: ResolvedLocale, summary: string | undefined | null): string {
  const value = typeof summary === 'string' ? summary : ''
  if (locale !== 'zh-CN' || !value) return value
  const exact: Record<string, string> = {
    'No new work items; model call skipped.': '没有新的工作内容，已跳过模型调用。',
    'Consolidation completed.': '整理完成。',
    'Consolidated incremental work.': '已完成本次增量整理。',
    'Dry run preview.': '预览完成。',
    'Consolidation failed': '整理失败'
  }
  return exact[value] ?? value
}

export function localizeGitStat(locale: ResolvedLocale, stat: string | undefined | null): string {
  const value = typeof stat === 'string' ? stat : ''
  if (locale !== 'zh-CN' || !value) return value
  return value.replace(
    /(\d+) files? changed(?:, (\d+) insertions?\(\+\))?(?:, (\d+) deletions?\(-\))?/g,
    (_all, files: string, insertions?: string, deletions?: string) => {
      const bits = [`${files} 个文件变更`]
      if (insertions) bits.push(`新增 ${insertions} 行`)
      if (deletions) bits.push(`删除 ${deletions} 行`)
      return bits.join('，')
    }
  )
}

export function localizeErrorMessage(locale: ResolvedLocale, message: string): string {
  const value = typeof message === 'string' ? message : String(message ?? '')
  if (locale !== 'zh-CN' || !value) return value
  const exact: Record<string, string> = {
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
    'Description is required': '请填写描述。',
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
    'Project has no Git history yet': '该项目暂无 Git 历史。',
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
    'No applicable plan actions selected.': '请至少选择一条可执行的建议。',
    'Apply plan input is required.': '需要应用计划的参数。'
  }
  if (exact[value]) return exact[value]
  let match = /^Project not found:\s*(.+)$/.exec(value)
  if (match) return `未找到项目：${match[1]}`
  match = /^Note not found:\s*(.+)$/.exec(value)
  if (match) return `未找到记忆：${match[1]}`
  match = /^Trash entry not found:\s*(.+)$/.exec(value)
  if (match) return `未找到回收站条目：${match[1]}`
  match = /^Trash entry has expired:\s*(.+)$/.exec(value)
  if (match) return `回收站条目已过期：${match[1]}`
  match = /^Unknown commit:\s*(.+)$/.exec(value)
  if (match) return `未知提交：${match[1]}`
  match = /^Invalid expiresAt:\s*(.*)$/.exec(value)
  if (match) return `过期时间无效：${match[1]}`
  match = /^Unable to allocate a unique slug for "(.*)"\.?$/.exec(value)
  if (match) return `无法为“${match[1]}”生成唯一 slug。`
  match = /^Unable to read commit:\s*(.*)$/.exec(value)
  if (match) return `无法读取提交：${match[1]}`
  match = /^Unable to rollback to commit:\s*(.+)$/.exec(value)
  if (match) return `无法回滚到提交：${match[1]}`
  match = /^Model request timed out after (\d+)ms\.$/.exec(value)
  if (match) return `模型请求超时（${match[1]} ms）。`
  match = /^Agent CLI timed out after (\d+)ms\.$/.exec(value)
  if (match) return `Agent CLI 执行超时（${match[1]} ms）。`
  match = /^Agent CLI failed:\s*(.*)$/.exec(value)
  if (match) return `Agent CLI 执行失败：${match[1]}`
  match = /^Agent CLI exited with code (\d+)(?::\s*(.*))?$/.exec(value)
  if (match) return `Agent CLI 退出码为 ${match[1]}${match[2] ? `：${match[2]}` : ''}`
  match = /^Model request failed:\s*(.*)$/.exec(value)
  if (match) return `模型请求失败：${match[1]}`
  match = /^Model response was not valid JSON:\s*(.*)$/.exec(value)
  if (match) return `模型响应不是有效的 JSON：${match[1]}`
  match = /^Unsupported execution mode:\s*(.*)$/.exec(value)
  if (match) return `不支持的执行模式：${match[1]}`
  match = /^Unsupported agent CLI:\s*(.*)$/.exec(value)
  if (match) return `不支持的 Agent CLI：${match[1]}`
  match = /^Model discovery failed for (.*)$/.exec(value)
  if (match) return `模型探测失败：${match[1]}`
  match = /^Model did not return valid JSON actions:\s*(.*)$/.exec(value)
  if (match) {
    const detail = match[1] === 'empty response' ? '响应为空' : match[1]
    return `模型未返回有效的 JSON 操作：${detail}`
  }
  match = /^Model endpoint returned HTTP (\d+)(?::\s*(.*))?$/.exec(value)
  if (match) return `模型接口返回 HTTP ${match[1]}${match[2] ? `：${match[2]}` : ''}`
  match = /^orca agent models --json exited with code (\d+)$/.exec(value)
  if (match) return `orca agent models --json 退出码为 ${match[1]}`
  match = /^orca agent models exited with code (\d+)$/.exec(value)
  if (match) return `orca agent models 退出码为 ${match[1]}`
  match = /^orca agent models --json failed:\s*(.*)$/.exec(value)
  if (match) return `orca agent models --json 执行失败：${match[1]}`
  match = /^orca agent models failed:\s*(.*)$/.exec(value)
  if (match) return `orca agent models 执行失败：${match[1]}`
  match = /^Note is (\d+) bytes; the limit is 16384 bytes.*$/.exec(value)
  if (match) return `记忆内容为 ${match[1]} 字节，超过 16384 字节上限，请精简后再保存。`
  match = /^This project already has (\d+) active memories.*$/.exec(value)
  if (match) return `该项目已有 ${match[1]} 条活跃记忆，请先删除或清理后再保存。`
  match = /^Potential credential detected \((.*?)\).*$/.exec(value)
  if (match) {
    const kinds: Record<string, string> = {
      'OpenAI/Anthropic-style API key': 'API 密钥',
      'GitHub token': 'GitHub 令牌',
      'AWS access key': 'AWS 访问密钥',
      'Bearer token': 'Bearer 令牌',
      'Private key': '私钥',
      'Slack token': 'Slack 令牌',
      'GitLab token': 'GitLab 令牌',
      'Google API key': 'Google API 密钥'
    }
    const kind = kinds[match[1]] ?? '疑似密钥'
    return `检测到疑似凭据（${kind}），请移除后再保存。`
  }
  return value
}
