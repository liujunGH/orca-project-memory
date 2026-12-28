# Changelog

All notable changes to Project Memory are documented in this file. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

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
