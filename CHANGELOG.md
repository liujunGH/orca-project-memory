# Changelog

All notable changes to Project Memory are documented in this file. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [1.2.10] - 2026-12-31

### Added

- **跨项目全局单飞 FIFO 串行队列** — 新增 `src/consolidation-queue.ts`（`ConsolidationQueue` / `createConsolidationQueue`），将 `scheduler`（`scheduled` / `catch-up`）、实时 `debounce` 探针、`pm.consolidate`、`pm.startConsolidate`（异步 job）、命令 `project-memory.consolidateNow` 与 `pm.applyPlan`（`applyConsolidationPlan`）全部整合/审计入口统一收口到全插件唯一队列：任意时刻跨项目最多只有 1 个整合/审计任务在执行（`maxActive === 1`）；优先级为 `manual / preview (0)` > `scheduled / catch-up (1)` > `debounce (2)`，同优先级 FIFO，并带等待老化避免低优先级长期饿死（老化不会越过 `manual`）。
- **同项目排队去重与升级** — 同项目已有 pending 任务时，新 `debounce` 直接合并/跳过并复用同一 Promise；新 `scheduled` / `catch-up` 将 pending 项升级为 `auditExisting: true` 并复用同一 Promise（后续 `manual` 合入也不会吞掉已排队的审计标记）；`applyPlan` 以 `manual` 优先级且不参与合并独立入队（仍严格串行）。队列保证槽位在任务结束（成功或异常）后释放，单个任务抛错绝不阻塞后续任务。
- **排队状态与停用处理** — `activeConsolidationJobs` / `pm.getConsolidateJob` 将排队中的异步任务视为活跃（轮询保持 `running`，不再误判 interrupted/failed）；`deactivate()` 清理尚未开始的排队项并以 `ConsolidationQueueClearedError` 释放等待方，但不强杀已开始执行的任务；`buildProjectDetail.consolidating` 同样覆盖排队任务。
- **实时探针非阻塞** — `runRealtimeProbe` 触发 `debounce` 后不再等待队列执行完成，长队列不会卡住探针或 scheduler tick；排队任务实际开跑时使用新的当前时间，不再复用探针采集时的旧 `now`。

### Fixed

- **`ranAt` 时间戳失真** — `consolidate`（含 skipped / completed / preview / error 全局运行记录与返回值）与 `applyConsolidationPlan` 的 `ranAt` 改为该次任务实际开始执行时的真实墙上时钟时间（`Date.now()` 捕获），不再复用调用方传入的逻辑时钟 `now`；不同项目经全局队列连续串行后各自记录真实执行起点，不再出现相同的 `ranAt` 造成看似并发的假象（`now` 继续用于过期判断、水位线等业务逻辑）。

### Tests

- 新增 `src/consolidation-queue.test.ts`（6 组用例）：两项目混合入口并发时 `maxActive === 1` 与优先级/FIFO 串行、等待老化、同项目 debounce 合并与 scheduled 升级复用同一 Promise（含 manual 不吞 scheduled 审计）、首任务抛错后队列继续、deactivate 取消 pending 放行 running，以及 worker 层两项目自动+手动混合入口串行、排队异步 job 状态保持 `running`、串行项目 `ranAt` 为真实执行起点且互不重叠。
- 更新 `src/consolidator.test.ts` 中 3 处原固定 `now` 的 `ranAt` 断言为真实执行时间区间校验；`orca plugin test .` 全量 **426/426 passed**（12 个测试文件，0 fail / 0 skip）。

## [1.2.9] - 2026-12-30

### Changed

- **回收站独立视图与批量操作面板** — 「记忆」页底部不再平铺已删除回收站区块，改为工具栏「回收站 (N)」按钮进入独立的已删除内容视图（带返回按钮）；支持逐条勾选、全选（含半选态）、批量恢复/追回所选、批量彻底删除所选与一键清空回收站（不可逆操作采用内联确认，单次批量恢复仅产生一个 Git 提交）。正常记忆列表新增可收起的「多选」模式，支持全选当前可见列表并批量软删进 7 天回收站（单次 Git 提交）；仅搜索或 `pm.getNote` 取回的格式残缺条目以只读详情展示，不提供编辑/删除按钮以避免误生成重复笔记。

- **当前有效记忆优先 / 历史与过期显式召回** — `pmem search` 默认只检索当前有效记忆（排除已过期 `temp` 与 `[Memory History]` 历史修订）；新增 `--include-history`（结果附 `matchedIn: current|both|history`，历史命中时摘要取自历史段）、`--include-expired` 与 `--category <all|reference|convention|temp>`。`index` / `list`、`prompt-block` 与 `save` 生成的 `MEMORY.md` 默认不再包含已过期 `temp` 记忆（`sweep` 之前即生效）；`search` 文本输出在隐藏过期 `temp` 时追加提示，JSON 维持原有 6 个字段（`--include-history` 时增加 `matchedIn`）。`prompt-block` 与 `store.buildPromptBlock` 统一采用 CLI 的完整 zh-CN / en 引导文案。
- **prompt-block 注入预算** — `prompt-block` 默认限制为 200 行 / 25,000 字符（`--max-lines`、`--max-chars`，0 表示该项不限），超限时按完整条目边界截断（索引渲染会把 title/description 中的换行折成单行，保证一条目一行）并在块内追加中英文 `WARNING` / `提示`，其中总数取全部活跃记忆数 `active.length`、已载入数为完整保留条目数、省略数为两者之差；未超限时输出与旧版逐字节一致。
- **共享纯核心与单遍扫描** — 新增零依赖纯 ESM 核心 `scripts/pmem-core.mjs`（附类型声明 `scripts/pmem-core.d.mts`），统一 CLI 与 worker 的解析、评分、索引、提示块渲染逻辑。CLI `search` 改为单遍扫描且每文件只读一次（旧版为 2N 次；`searchNotes` 接受同步 `Iterable`，CLI/worker 以生成器流式送入，避免一次性持有全部正文数组），`index` / `prompt-block` / `save` / `sweep` 使用轻量元数据 `parseTopicMeta` 快路径；`save` 更新路径仅额外读取目标文件一次（N+1），并按全量 slug 查重（未清理的过期 `temp` slug 仍保留占用）。
- **视图实时化与 RPC 扩展** — `MEMORY.md` 与 `detail.index` 改为纯生成视图：`store.rebuildIndex`、`detail.index` 与 `store.buildPromptBlock` 实时从 `topics/` 渲染（过期 `temp` 不写入，畸形主题按 CLI lenient 口径可见；面板浏览列表 `listNotes` 保持 strict 解析）。新增只读 RPC `pm.search`（支持 `limit` 1–500、`includeHistory`、`includeExpired`、`category`，返回 `items/total/expiredHidden`）与 `pm.getNote`（按 slug lenient 读取原始内容，含 `expired` 标记；仅接受 `topics/` 内普通文件，`lstat` 拒绝 symlink/目录，与 `search` 的 `isFile` 过滤集合一致），均不写盘、不发 `pm.changed`。
- **回收站独立视图与批量删除/恢复 RPC** — 新增 `pm.deleteNotesBatch`（一次批量软删、逐条容错并汇总 `missingSlugs`，整批只重建一次索引并提交一个 `mem: delete N notes` commit）、`pm.restoreTrashBatch`（`trashIds` 去重或 `all:true` 全量恢复，自动冲突改名并清除 rejected 指纹，整批只提交一个 `restore: N memories` commit）与 `pm.purgeTrashBatch`（按 id 批量彻底删除或 `all:true` 清空回收站并顺带清理过期/孤儿文件，保持不提交 git 语义）；`deleteNote` 新增可选 `deferIndex`、`restoreTrashNote` 新增第 5 个可选 `{ commit: false }` 参数，默认行为保持 100% 原样；三个新 RPC 校验 `trashIds`/`slugs` 上限 500 与合法字符集，且仅在发生实际数据变更时广播一次 `pm.changed`。
- **CLI 部署与 Git 子进程精简** — `installCliHelper` 同时部署 `bin/pmem-core.mjs` 与 `bin/pmem.mjs`，先写核心再写入口，任一失败不覆盖旧入口；`pm.installCli` 的 `installed` 表示本次是否实际写入。`gitCommit` 仅在 `git init` 时写入 3 条 `git config`，后续提交依靠 `-c` 参数，单次更新由 7 次 git 子进程降至 4 次（仍禁用 gpgsign 与 hooks）。

### Tests

- 扩展 `scripts/pmem.test.mjs` 覆盖：默认排除历史 / 过期与 `--include-history` 三种 `matchedIn`、`--include-expired` 与 `expiredHidden`、prompt-block 行/字符预算与中英文警告、`save` 单遍扫描与全量重扫 `MEMORY.md` 逐字节一致及过期 slug 查重、全局 `gpgsign=true` 下的提交与 git 子进程计数、独立 `<root>/bin` 副本运行。
- 新增 `src/pmem-core.test.ts` 覆盖畸形样本的 strict/lenient 解析差分与索引渲染、评分权重、历史命中、prompt-block 预算与 `renderTopic` 往返；`src/store.test.ts` 与 `src/worker.test.ts` 覆盖 CLI 与 store 的 `prompt-block` / `search` 逐字节一致、实时 `detail.index`、`pm.search` / `pm.getNote` 只读与参数校验、双文件安装升级及核心写入失败保护；另覆盖回收站批量删除/恢复/彻底删除（单 commit、`all:true` 清空含过期清理、冲突改名、rejected 清理、无效参数与广播次数）。

## [1.2.8] - 2026-12-28

### Changed

- **Model request timeout configurable up to 2 hours (7200s / 7200000ms)** — `MAX_TIMEOUT_MS` is now 7200000 in both the worker (`src/model.ts`, shared by `src/consolidator.ts`, `src/worker.ts` and `src/store.ts`) and the panel (`panel/model.mjs`); the settings input accepts 30–7200 seconds with `min=30` / `max=7200` and matching bilingual help/error copy (`panel/model.mjs`, `panel/panel.js`, `src/i18n.ts`). The 10-second lower bound, 120-second default and legacy 60-second migration are unchanged, and any smaller saved value (for example 600000ms / 10 minutes) remains valid.
- **Async job polling safe for long requests and multi-group audits** — the panel continues polling `pm.getConsolidateJob` with a capped 5-second backoff until the worker reports a terminal state, with no client-side wall-clock timeout, so a long single request (up to 2 hours) or a two-stage audit spanning several merge groups never gets misjudged as timed out. The async job runner now keeps the persisted running job file intact and atomically overwrites it with the completed/failed record (`keepJob`), closing the transient window where polling could previously see a missing job and stop early.
- **Version 1.2.8** — `orca-plugin.json` bumped to `1.2.8`; README (EN/ZH), `docs/AGENT-GUIDE` and panel copy updated for the 30–7200 second range and unbounded async polling.

### Tests

- Updated timeout clamp/normalization expectations to 7200000ms across model, panel, store and worker settings; added 7200s acceptance and >7200s clamp/rejection coverage, panel copy/second-validation coverage, polling backoff/no-wall-clock-timeout assertions, and an end-to-end worker test polling a delayed multi-group two-stage audit job to confirm it stays `running` until completion.

## [1.2.7] - 2026-12-26

### Changed

- **Two-stage existing-memory audit (Codex-style global light plan + per-group local merge)** — `auditExisting: true` no longer sends every note's full body to a single large model request (which timed out on `group/cheap` after 180s with zero writes). **Stage 1** sends only a thin global index (`slug | category | title | description ≤160 chars | expiresAt`, never `why`/`how`) plus the current extraction rules and asks for a lightweight plan of `deletes` (non-empty `reason`) and `mergeGroups` (2–8 notes per group). **Stage 2** reads only one group's full text (`title`/`category`/`description`/`why`/`how`/`expiresAt`) at a time and asks for one concise merged note (≤16 KB, credential-scanned); only a valid merge updates `targetSlug` and moves each `sourceSlug` to the 7-day recycle bin with reason `merged into <targetSlug>`. Failed, timed-out or oversized groups are recorded as skipped and never delete their source notes while other groups continue. Delete/merge overlaps are deduplicated (delete wins), unknown slugs and missing reasons are filtered, and unexpired `temp` notes remain hard-exempt. When a scheduled/catch-up run also has new incremental items, the normal single-stage incremental pass runs first and the updated notes are then audited; all stages are combined into one result, one Git commit and exact summed tokens/counts. Dry-run previews return the complete two-stage plan without touching disk and can be applied selectively without re-calling the model.
- **Version 1.2.7** — `orca-plugin.json` bumped to `1.2.7`; README (EN/ZH) and `docs/AGENT-GUIDE` updated for the two-stage audit.

### Tests

- Added coverage for the thin stage-1 index prompt (no `why`/`how` bodies), stage-1 deletes plus stage-2 group merge with 7-day trash, rejected fingerprints, exact summed tokens and a single Git commit, failed/oversized groups preserving their source notes while other groups finish, unexpired `temp` exemption and delete/merge overlap/unknown-slug filtering, dry-run preview plus selective apply without re-calling the model, and scheduled runs that combine incremental items with the two-stage audit.

## [1.2.6] - 2026-12-25

### Changed

- **No artificial delete-count or ratio cap** — removed the `5 notes / 20% of existing notes` per-run delete limit and the `delete-limit-reached` skip. With the 7-day recycle bin, full Git history, unexpired-`temp` exemption and mandatory non-empty `reason`, a single audit can clean up every violating single-point fragment and redundant old note. The per-run action cap was raised from 25 to 200 so large existing-memory clean-ups fit in one pass. Non-audit runs keep the 3-day recent-note protection; explicit `auditExisting: true` audits may also remove recent notes that clearly violate the extraction rules.
- **Single-note size limit raised from 3 KB to 16 KB** — `MAX_NOTE_BYTES` is now 16384 in both the plugin store and the `pmem` CLI, so module-level merged notes no longer hit `note-too-large`; writes above 16 KB are still rejected with the same clear error. Localized error messages in the panel/i18n were updated accordingly.
- **Audit prompt aligned with the restrained rules and trimmed for speed** — audit mode now tells the model to delete (1) single-point details already answered by source/SQL/config/docs (a single formula/threshold, column color/header/blank/style, a button's normal logic, a one-off bug-fix log), (2) polluted notes with dates/Lane numbers/test ticket IDs/artifact paths/reports, and (3) redundant old notes already merged into a module-level topic; the stale "at most 5 notes / 20%" wording was removed and replaced with the 7-day-trash recoverability note. Existing-note fields in the audit prompt are trimmed to description ≤200, why ≤240 and how ≤360 characters to keep large audits fast.

### Tests

- Added coverage for deleting more than 5 compliant notes in one run into the 7-day trash, merged notes above 3 KB and up to 16 KB saving normally, >16 KB still rejected as `note-too-large`, temp/reason guardrails, and the aligned/truncated audit prompt.

## [1.2.5] - 2026-12-25

### Changed

- **Restrained default extraction rules (Claude/Codex-inspired)** — `DEFAULT_EXTRACTION_RULES` now treats `noop` as the normal outcome for most rounds: routine coding, single-feature work and ordinary bug fixes should not add memories unless they carry real cross-task error-prevention value. Single-point details that source code or docs already answer are explicitly banned (a single formula/threshold, column color/header/blank/style, a single button's normal business logic, an API field add/remove, one-off bug-fix logs). Only four kinds of hard-won pitfalls qualify: environment/build/deploy/data-sharding/release pitfalls and authoritative systems/docs outside the repo (`reference`), cross-module architecture red lines (`convention`), counter-intuitive design trade-offs / dead-code boundaries and repeatedly corrected team rules (`convention`), and short-term release gates (`temp`, `expiresAt` required). Prompts now push module-level aggregation (at most 1–2 high-level topics per module) and bidirectional maintenance (`update` to merge, `delete` outdated or redundant notes). Previous built-in defaults upgrade automatically on load; custom rules are preserved.
- **Bidirectional deletes in every consolidation mode** — `debounce`, `manual`, `scheduled` and `catch-up` runs can now delete obsolete, contradicted, superseded or duplicate notes after merging. Every delete goes through the 7-day recycle bin (`trash/`) and records a rejection fingerprint. Guardrails still apply: unexpired `temp` notes are exempt, each run deletes at most 5 notes and 20% of existing notes, every delete needs a non-empty `reason`, and non-audit runs keep the 3-day recent-note protection (explicit `auditExisting: true` audits may remove recent notes that clearly violate the extraction rules).
- **Lightweight Git compaction** — consolidation runs and applied plans finish with a best-effort `git gc --auto --quiet` (short timeout, silent fallback) so loose objects stay bounded without rewriting or dropping commits.

### Added

- `CHANGELOG.md` covering releases from v1.0.0 to v1.2.5, linked from `README.md` and `README.zh-CN.md`.

### Tests

- Added coverage for debounce-mode compliant deletes into the 7-day trash, guardrail skips (temp/recent/reason/limit/not-found), `maybeCompactGitRepo` best-effort behavior, and the new default extraction rules.

## [1.2.4] - 2026-12-25

### Fixed

- `MEMORY.md` index no longer truncates at 50 entries: it follows the project's effective `maxNotes` (`0` = unlimited renders every active note; a positive limit renders that many and appends a `Showing X of Y` line pointing to `pmem search`).
- `pmem read <slug>` accepts a positional slug in addition to `--slug`, and `pmem list` is an alias of `pmem index`.

## [1.2.3] - 2026-12-25

### Changed

- Incremental collection short-circuits when watermarks show nothing new, and collection runs in an isolated worker thread so panel RPCs stay responsive while scanning large local databases.

## [1.2.2] - 2026-12-25

### Added

- 7-day recycle bin (`trash/`) with restore and permanent delete; every delete records structured metadata and the full Markdown content.
- Scheduled and catch-up audits auto-apply adds, updates and compliant deletes by default (`auditAutoDelete`); set `auditAutoDelete: false` to fall back to a persisted preview.

### Changed

- Slimmed duplicate report cards in the Sync view and expanded run detail rows.

## [1.2.1] - 2026-12-25

### Added

- Configurable active-note limit (`maxNotes`: `0` = unlimited, or 20–1000) globally and per project, with a soft reminder at 80+ notes.
- `workspace.changed` wake event and configurable model timeout migration (legacy 60-second default upgrades to 120 seconds).

### Changed

- Stricter built-in extraction rules with anti-noise and owner-decision guidance.

## [1.2.0] - 2026-12-24

### Added

- Existing-memory health audit (`auditExisting: true`) for scheduled and catch-up runs: full existing notes are sent to the model to remove polluted notes, merge duplicates and fix stale or contradictory entries.
- Configurable model timeout (30–300 seconds, default 120) and host-compatible RPC timeout caps.
- Security hardening and P0/P1 fixes (credential scrubbing, input validation, safer error handling).

## [1.1.1] - 2026-12-24

### Fixed

- Review security items and added explicit permission and privacy documentation (read-only local SQLite access, local subprocess inventory, credential protection).

## [1.1.0] - 2026-12-24

### Added

- Realtime debounce consolidation (`schedule.realtime`: `minItems`, `idleMinutes`, `cooldownMinutes`) with zero-token local probes and per-project mutual exclusion.
- Project/worktree chat and linked Bot owner-decision collection with a shared conversation budget.
- `pmem search` keyword search with weighted bilingual matching and `--json` output.
- Global runs and usage ledger (`runs.json`) with per-project distribution and an async timeline.

## [1.0.1] - 2026-12-24

### Fixed

- Windows path handling and Agent CLI compatibility.

### Added

- Marketplace showcase assets and bilingual feature documentation.

## [1.0.0] - 2026-12-24

### Added

- Initial release: zero-MCP, per-project Markdown memory (`MEMORY.md` index + `topics/<slug>.md` with `Why` / `How to apply`), auto-generated index, one-shot `pmem` CLI helper, OpenAI HTTP and Agent CLI consolidation backends, Dry Run review with selective apply, rejection list, local Git history with safe rollback, credential and secret guardrails, sleep-aware scheduling, and a native Orca HTML panel with light/dark themes.
