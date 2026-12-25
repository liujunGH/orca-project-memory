# Changelog

All notable changes to Project Memory are documented in this file. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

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
