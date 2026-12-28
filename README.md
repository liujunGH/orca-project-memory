<div align="center">

<img src="assets/icon.png" width="112" height="112" alt="Project Memory icon" />

<h1>Project Memory</h1>

<p><strong>Zero-MCP, per-project long-term memory for <a href="https://github.com/stablyai/orca">Orca</a>.</strong></p>

<p>
  <img alt="LicenseRef-MITNC-1.0" src="https://img.shields.io/badge/LicenseRef--MITNC--1.0-4f46e5?style=flat-square" />
  <img alt="0 MCP servers · 0 idle processes" src="https://img.shields.io/badge/MCP-0%20servers%20%C2%B7%200%20idle%20processes-0f766e?style=flat-square" />
  <img alt="Execution: trusted-worker" src="https://img.shields.io/badge/execution-trusted--worker-6366f1?style=flat-square" />
  <img alt="Node >= 22 · zero runtime dependencies" src="https://img.shields.io/badge/Node-%E2%89%A522%20%C2%B7%200%20runtime%20deps-334155?style=flat-square" />
</p>

<img src="assets/cover.png" alt="Project Memory — 项目长期记忆：零 MCP 无常驻进程，真实面板亮暗双主题预览" width="100%" />

</div>

<p align="center">English | <a href="./README.zh-CN.md">简体中文</a></p>

Project Memory gives every project a compact, agent-readable memory that survives new chats, worktrees and restarts. It combines a **Claude-style Markdown skeleton** (`MEMORY.md` index + `topics/<slug>.md`, with `Why` and `How to apply` on every note) with a **Codex-style offline consolidation loop** that runs on a schedule, previews changes with Dry Run, and keeps a full local Git history you can roll back.

## Why choose Project Memory

Project Memory is built for teams that want durable, reviewable agent memory **without** adding an MCP server to every conversation.

| | Typical MCP memory plugin | Project Memory |
| --- | --- | --- |
| Resident processes | Starts an MCP Node server for every session | **0 MCP servers · 0 idle Node processes** |
| When memory is written | Manual tool calls during chat, or nothing | **Real-time `save` + scheduled offline consolidation** |
| Scope & boundaries | One flat store, or project-only | **Per-project memory with global defaults + project overrides** |
| Recovery | Overwrite in place, no audit trail | **Local Git commit per change, Diff viewer & one-click rollback** |
| Interference | Extra MCP tool schemas in every conversation | **Zero MCP tools injected; a one-shot CLI helper only when needed** |

- **0 MCP, 0 idle processes** — the manifest never declares `mcpServers`; only one trusted worker plus a native HTML panel run on demand, using Node >= 22 built-ins with zero third-party runtime dependencies.
- **Real-time writes + asynchronous consolidation** — notes save immediately when a Worker finishes (or via `pmem save`), while scheduled, realtime-debounced or manual consolidation refines new Orca tasks, project/worktree chats, Kimi Code sessions and linked Bot owner decisions into durable rules.
- **Clear two-layer isolation** — model, schedule and extraction rules can be overridden per project; everything else inherits global defaults, and every card states “Inherited” vs “Project override”.
- **Git Diff & one-click rollback** — every project directory is its own Git repository with local author config; each change commits automatically and rollback restores files in a new commit (never `git reset --hard`).
- **Zero interference with other tools** — no extra MCP schemas, no global `npm install`, no background daemon; disabling or uninstalling leaves no resident process behind.

### Zero MCP, zero idle processes

- **No `mcpServers` in the manifest.** Installing this plugin never adds an MCP server to your agents, so there are **0 per-session resident Node processes** and no extra tool schemas in every conversation.
- **One trusted worker, one lightweight panel.** The Orca worker runs only while Orca uses the plugin and uses Node's built-ins; the native HTML panel (`panel/index.html` + plain CSS and ES modules) renders inside Orca's HTML panel frame with no bundler or web build step.
- **On-demand CLI helper.** A single-file, dependency-free `pmem.mjs` is copied to `~/.orca/project-memory/bin/pmem.mjs` so workers and scripts can read/save memories in one short-lived command. It exits immediately and is never a daemon.
- **Zero third-party runtime dependencies.** Only Node >= 22 built-ins (`node:fs`, `node:path`, `node:crypto`, `node:child_process`, `node:sqlite`, ...) and the Orca plugin SDK. No `npm install` is needed to install or run the plugin.

## Features

- **Small Markdown memory per project** — no hard cap on active notes by default (configurable globally or per project via `maxNotes`: `0` = unlimited, or 20–1000; a non-blocking soft reminder appears at 80+ notes and existing-memory audits merge duplicates), each at most 16384 UTF-8 bytes (16 KB), stored as plain Markdown with YAML-style frontmatter. Every note carries `Why` and `How to apply`; updates fold the previous `[Current Memory]` into `[Memory History]` (last 3 kept).
- **Auto-generated index** — `MEMORY.md` is rebuilt after every change, with a fixed boundary comment and `[reference]` / `[convention]` / `[temp]` sections showing title, slug, one-line description and `expiresAt`. The index follows the effective `maxNotes` setting: `0` (unlimited) lists every active note with no 50-entry cap; a positive limit lists that many and appends a `Showing X of Y` line pointing to `pmem search` for the remaining notes.
- **0-token incremental collection** — reads only new completed Orca orchestration tasks (`worker_done` conclusion + truncated spec), lightweight Kimi Code session metadata (first/last state, never full logs) and paired owner decisions from linked Orca Bots as well as ordinary project/worktree chats. Kimi sessions whose first prompt is an Orca worker template are skipped (they are already in the authoritative orchestration DB), same-repoId and child worktrees are aggregated, `worker_done` reports are paired strictly by payload `taskId`/`dispatchId`, and `multi-agent-mode` boilerplate plus probe/repost noise is stripped. When there are no new items, the model call is skipped at zero token cost. Incremental batches are capped at 30 items / 32 KB, and Bot + project chat turns share a reserved conversation budget (up to 10 items / 8 KB, mixed newest-first).
- **Dual consolidation backends** —
  - `OpenAI HTTP` (default): any OpenAI-compatible `/chat/completions` endpoint, with real `usage` (`prompt_tokens` / `completion_tokens` / `total_tokens`) recorded. One-click probing discovers models from local gateways such as Magpie (`http://127.0.0.1:3425/v1`) and Ollama (`http://127.0.0.1:11434/v1`).
  - `Agent CLI` (optional): reuses locally installed compatible CLIs (`kimi`, `codex`, `opencode`) and models discovered from `orca agent models`, run non-interactively with timeout protection.
- **Customizable extraction rules** — the built-in default prompt is a restrained, Claude/Codex-inspired gate: `noop` is the expected outcome for most routine rounds; single-point details that source code or docs already answer (a single formula/threshold, column color/header/blank/style, a button's normal logic, an API field add/remove, one-off bug-fix logs) are explicitly banned; only four kinds of cross-task pitfalls qualify — environment/build/deploy/release pitfalls and external authoritative coordinates (`reference`), cross-module architecture red lines (`convention`), counter-intuitive design trade-offs / dead-code boundaries and repeatedly corrected team rules (`convention`), and short-term release gates (`temp`, `expiresAt` required). It pushes module-level aggregation (at most 1–2 high-level topics per module) and bidirectional maintenance (`update` to merge, `delete` outdated or redundant notes, all recoverable from the 7-day trash), requires `Why / How to apply`, and rejects one-off acceptance reports/statistics, `/tmp/` reports, todo lists, transient snapshots and probes. Legacy built-in defaults in an existing `config.json` upgrade automatically while custom rules are preserved. Edit the global rules and add a per-project override.
- **Dry Run review, selective apply and mutual exclusion** — preview full suggestion details (action, category, title, summary, Why, How, expiry) without touching disk, toggle each suggestion, apply only the selected entries directly to notes/Git/watermark without re-calling the model, or ignore a suggestion into the rejected list. Only one consolidation can run per project at a time.
- **Existing-memory health audit (two-stage)** — scheduled and catch-up runs (`trigger: "scheduled"` / `"catch-up"`) default to `auditExisting: true` and **auto-apply** compliant deletes and merges with a single Git commit; when new items also exist, a normal single-stage incremental pass runs first and the updated notes are then audited. **Stage 1 (global light planning)** sends only a thin index of every existing note (`slug | category | title | description ≤160 chars | expiresAt`, never `why`/`how`) plus the current extraction rules and asks for a lightweight plan: `deletes` with a non-empty `reason` (polluted notes with dates, acceptance batches, Lane numbers, test IDs such as OP/EXP/FC/TC, artifact paths, acceptance reports, transient snapshots; source/SQL/config/doc single-point details; redundant fragments) and `mergeGroups` of 2–8 related notes (`targetSlug` + `sourceSlugs`). **Stage 2 (per-group local merge)** reads only the full text (`title`/`category`/`description`/`why`/`how`/`expiresAt`) of one group at a time and asks for one concise merged note (≤16 KB, credential-scanned); only a valid merge updates `targetSlug` and sends its `sourceSlugs` to the 7-day recycle bin (`merged into <targetSlug>`). A failed, timed-out or oversized group never deletes its source notes and is recorded as skipped while other groups continue. Unexpired `temp` notes are always exempt, delete/merge overlaps and unknown slugs are filtered, every delete (including merged redundant sources) writes a rejected fingerprint, and previews (`dryRun: true` or `auditAutoDelete: false`) return the complete two-stage plan that can be applied selectively without re-calling the model. Set `auditAutoDelete: false` in `config.json` to fall back to the persisted dry-run preview flow (default is `true`). Realtime `debounce` and manual runs stay incremental unless `auditExisting: true` is requested explicitly. The **Sync** view has a compact **Audit existing (Dry Run)** button that reuses the same review, ignore/reject and Apply selected flow; runs and watermarks record `auditExisting: true` (old records remain compatible) and the UI shows an audit badge.
- **7-day recycle bin with one-click restore** — every delete writes a structured recoverable entry under `<project>/trash/` (`<trashId>.json` metadata + `<trashId>.md` backup) recording original id/slug/title/description/category, delete `reason`, `deletedAt`, fixed `expiresAt` (`deletedAt + 7 days`), `trigger` and full Markdown content. The **Memories** tab shows a compact **Recycle bin (recoverable within 7 days)** section with count badge, title, category, reason, remaining days, expandable content, **Restore** and **Delete permanently** actions (`pm.restoreTrash` / `pm.purgeTrash`). Restoring puts the exact markdown back (auto-allocating a non-conflicting slug when needed), removes matching `rejected` fingerprints, rebuilds `MEMORY.md` and commits `restore: <slug>`; entries older than 7 days are purged automatically when project data loads and after consolidation.
- **Configurable model timeout** — the global settings page exposes **Model timeout (seconds)** (30–7200, default 120, auto-saved); backend timeouts are clamped to 10–7200 seconds (up to a 2-hour single request), the legacy 60-second default upgrades smoothly to 120 seconds, and background scheduled/realtime runs keep the full 7200-second model timeout inside the worker. Panel consolidations run through the async job API (`pm.startConsolidate` / `pm.getConsolidateJob`) and poll with capped backoff until a terminal state, so a long request (up to 2 hours) or a multi-group two-stage audit is never cut off early; the running job record stays persisted until the final result is written.
- **Rejection list** — "Ignore & reject" (on memories and on preview suggestions) stores title/description fingerprints so offline consolidation will not recreate the same memory under a new title.
- **Local Git history and safe rollback** — every project directory lazily initializes its own repository with local `user.name`/`user.email` (no global git config needed), commits each save/delete/consolidation, shows diffs, and rolls back by restoring files in a new commit — never `git reset --hard`. Consolidation and applied plans finish with a best-effort `git gc --auto --quiet` (short timeout, silent fallback) so loose objects stay bounded without rewriting history.
- **Guardrails built in** — credential scanning before writes (OpenAI/GitHub/AWS/Bearer/private keys and more), CJK-safe slugs (`topic-<8hex>` for pure CJK titles, and `<ascii>-<6hex>` when a mixed CJK title yields a very short ASCII stem; models are also prompted for semantic kebab-case slugs), configurable note cap (default unlimited, soft reminder at 80+), 16384-byte (16 KB) cap, automatic expiry sweep for `temp` notes, and atomic file writes.
- **Scheduling with sleep awareness** — daily, every 2 days, or weekly at a local `HH:MM`; `weekday` for weekly; `catch-up` or `skip` when a Mac wakes up after a missed slot. Timers are cleared on plugin deactivation.
- **Realtime debounce consolidation (opt-in, 0-token probe)** — per global or per-project settings you can enable `realtime` with a threshold (`minItems`, default 3), idle window (`idleMinutes`, default 20) and cooldown (`cooldownMinutes`, default 30). A lightweight read-only probe every 2 minutes counts new items locally at zero token cost and only calls the model when the threshold or idle rule is met; quiet probes never append `skipped` entries to `runs.json`, and real triggers are recorded as `debounce`. The probe stores per-session `sessionWatermarks` (`journal_chat_state.last_sequence`) plus lightweight Orca/Kimi source signatures in `watermark.json` (legacy files without these fields stay compatible): when every matched session and source is unchanged it returns immediately without touching `journal_items`. Changed sessions are queried incrementally with `sequence > lastSeenSequence`, splitting prompt and assistant-prose reads onto Orca's partial indexes (`journal_items_status_prompt` / `journal_items_status_prose`) plus a boundary pass for `root != 1` or `command_entry != 0`, then deduplicating and sorting in memory so reasoning rows are skipped. Collection runs in an isolated Node worker thread, and a debounce consolidation reuses the probe's collected items instead of scanning twice, keeping panel RPCs such as `pm.overview` responsive.
- **Keyword search in `pmem`** — `pmem.mjs search --project <path> --query "<keywords>"` ranks topics by title/slug/description/Why/How/body weights with case-insensitive multi-term matching in Chinese and English, returns concise snippets (or `--json` structured results), and is documented in the generated prompt block.
- **Global runs & usage ledger** — every consolidation run (manual, preview, scheduled, catch-up, realtime `debounce`, zero-token skip or failure) appends a `GlobalRunRecord` to `<root>/runs.json` (last 200, newest first) with trigger, status, duration, collected count, exact HTTP tokens (or `null` when a CLI cannot report usage), counts, commit, summary and an optional `auditExisting` flag for existing-memory audits. The **Runs** view summarizes real model calls, zero-token skips, token usage, average duration/failures, per-project distribution, schedule status with the next expected run, and a filterable async timeline; each timeline card expands to show the full summary, model, mode, collected count, prompt/completion/total tokens, change counts, duration and full commit SHA, so it is the single home for execution details; `pm.applyPlan` does not double-record a model call.
- **Native Orca HTML panel with clear project vs global scopes** — a Linear/Raycast-style custom panel (`panel/index.html`, `panel/panel.css`, `panel/panel.js`, plus pure `panel/model.mjs` view logic covered by `src/panel-model.test.ts`) that fits 320–360px sidebars with light/dark design tokens. The main surface is 100% current-project: sticky header with `+`, **Runs** (`记录`), **Global** (`全局`) and refresh actions; pure project dropdown; status line showing note count plus inherited/project/manual schedule summary and the **Auto sync** (`定时整理`) switch; and three project tabs **Memories / Sync / Project** (`记忆` / `整理` / `本项目`). Memories keeps collapsible cards with Why/How, inline editing and delete/reject, plus the bottom **Recycle bin (recoverable within 7 days)** section for restoring or permanently deleting removed notes; Sync keeps the Dry Run review sheet with per-suggestion checkboxes, a compact **Audit existing (Dry Run)** button, sticky "Apply selected" (no second model call), a shortcut to the global runs ledger, and Git commits with red/green diffs and inline-confirmed rollback — completed runs collapse to a single compact status line (time plus added/updated/deleted counts) with Git history right below, while the detailed result card appears only for dry-run previews and error/warning states; Project holds only per-project overrides (model, schedule, memory limit, extraction rules), the rejected list and expired-temp sweep. **Runs** (`记录`) and **Global** (`全局`) are physically separate views that hide the project switcher and tabs: Runs shows range pills, schedule posture with next run, 2×2 usage metrics, per-project distribution, project/trigger filters (including **Realtime** / `准实时`) and the async run timeline; Global defaults edits the execution engine (OpenAI HTTP probe/model/masked API key, or installed Agent CLI discovery without Claude), the **Model timeout (seconds)** input (30–7200, default 120), the **Max memories per project (0 = unlimited)** input, global schedule with next-run summary, global extraction rules and language (Auto / 简体中文 / English). Both global and project schedule cards include a **Realtime debounce** (`准实时防抖整理`) sub-block: switch, new-item threshold, idle minutes, cooldown minutes and a natural-language summary such as `Realtime on: trigger at 3 new items or 20 min idle (cooldown 30 min)`. The UI ships in Simplified Chinese and English and follows Orca/locale automatically.

## Screenshots

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="assets/screenshots/01-memories.png" alt="Project Memory Memories view: three categories, search filter, expiry countdown and expanded Why / How card" />
      <br/><sub><strong>Memories</strong> — stable facts, team conventions and temp notices with colored dots, expiry countdown, instant search and expandable Why / How cards.</sub>
    </td>
    <td width="50%" valign="top">
      <img src="assets/screenshots/02-consolidate-diff.png" alt="Project Memory Sync view: Dry-Run review checkboxes, sticky Apply selected bar and red/green Git Diff with rollback" />
      <br/><sub><strong>Sync &amp; history</strong> — Dry-Run checkboxes, sticky “Apply selected” (no second model call), soft red/green Git Diff and one-click rollback.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="assets/screenshots/03-runs-cost.png" alt="Project Memory Runs view: 2×2 metric cards, per-project usage bars, next scheduled run and async timeline" />
      <br/><sub><strong>Runs &amp; cost</strong> — real calls vs 0-token skips, exact token usage, failures, per-project bars, next expected run and async timeline.</sub>
    </td>
    <td width="50%" valign="top">
      <img src="assets/screenshots/04-two-layer-settings.png" alt="Project Memory two-layer settings: per-project overrides beside global defaults" />
      <br/><sub><strong>Two layers</strong> — per-project overrides beside global defaults: engine, sleep-aware schedule and extraction rules stay cleanly separated.</sub>
    </td>
  </tr>
</table>

## Install

Requirements: Orca `>= 1.4.248` and Node `>= 22` on the Orca host (Orca ships its own Node for plugins).

From Orca's plugin UI or the CLI:

```sh
orca plugin install liujunGH/orca-project-memory
# Re-run with --approve <fingerprint> as printed; the plugin runs as a trusted worker
# with only storage:own and workspace:read.
```

For local development:

```sh
git clone https://github.com/liujunGH/orca-project-memory.git
cd orca-project-memory
orca plugin validate .
orca plugin test .
orca plugin check .
orca plugin dev watch .
```

## Quick start

1. Open **Project Memory** from Orca's right sidebar (or run the command **Project Memory: Open Panel**).
2. In **Memories**, pick a project in the header dropdown (pure project names) and flip the **Auto sync** (`定时整理`) switch on the right of the status row. When on, the green dot shows the note count plus `Inherited (Daily 03:00)` or `Project (Mon 05:00)` when a project schedule override exists; when off, the gray dot shows `Manual only`.
3. Click **Global** (`全局`) in the header to edit global defaults: execution engine (OpenAI HTTP Base URL/probe/model/masked API key, or installed Agent CLI without Claude), **Model timeout (seconds)** (30–7200, default 120), global schedule (with next expected run and optional realtime debounce), global extraction rules and language. Changes save automatically; use **Back to project** to return.
4. In **Sync**, press **Preview (Dry Run)** to review every suggestion, tick/untick items, ignore noisy ones into the rejected list, then press **Apply selected** (or use **Consolidate now** directly). Press **Audit existing (Dry Run)** to inspect and clean polluted, duplicate, contradictory or outdated existing notes through the same review/apply flow. Click the shortcut or **Runs** (`记录`) in the header to open the global runs & token usage ledger (today / last 7 days / all, project and trigger filters, per-project distribution), and inspect Git diffs / roll back with inline confirmation.
5. In **Project** (`本项目`), set per-project model, schedule (including realtime overrides) or extraction-rule overrides (turn off to inherit global defaults), manage the rejected list and sweep expired temp memories for this project.
6. In **Memories**, press **Copy agent prompt** and include the `<project-memory-index>` block in a Worker spec (or let agents call `pmem`). The block follows the panel language (Simplified Chinese or English), starts with the compact `MEMORY.md` index, and adds two actionable rules: **check before starting** (`index` / `read`, with code taking precedence over stale memories) and **record before finishing** (only durable error-prevention rules, authoritative locations, or short-term release gates via `save`; never reports, `/tmp/` todos, transient state, or secrets).

Every consolidation updates `MEMORY.md`, commits the change to the project's Git history, records token usage and a commit SHA in `watermark.json`, and appends a cross-project entry to `<root>/runs.json` for the global Runs view.

## Using the lightweight CLI

The worker atomically syncs `scripts/pmem.mjs` to `~/.orca/project-memory/bin/pmem.mjs` on startup. Commands are one-shot and exit immediately. `index` (also available as the alias `list`) renders the index from topics for the effective `maxNotes` limit, so unlimited projects list every active note; `read` accepts the slug positionally (`pmem read <slug> --project <path>`) or via `--slug`. When `--project` is omitted for `index`, `read`, `search`, `save` or `prompt-block`, `pmem` walks up from the current directory and matches stored project paths (including worktrees), preferring the longest prefix. Oversized notes return an actionable hint to split into single-topic notes or remove specific ticket IDs and large lists:

```sh
# Print the generated index for a project ("list" is an alias of "index")
node ~/.orca/project-memory/bin/pmem.mjs index --project /path/to/repo

# Read one full topic (--slug or positional slug)
node ~/.orca/project-memory/bin/pmem.mjs read --project /path/to/repo --slug some-topic
node ~/.orca/project-memory/bin/pmem.mjs read some-topic --project /path/to/repo

# Keyword search across titles, slugs, summaries, Why/How and bodies (--limit 10, --json optional)
node ~/.orca/project-memory/bin/pmem.mjs search --project /path/to/repo --query "build cache" --limit 10

# Save a manual memory (same guardrails, history and Git commit as the panel)
node ~/.orca/project-memory/bin/pmem.mjs save --project /path/to/repo \
  --title "Build uses pnpm" --category convention \
  --description "Use pnpm, not npm, for workspace installs" \
  --why "The lockfile is pnpm-only; npm install breaks resolution" \
  --how "Run pnpm install at the repo root before building or testing"

# Compact block to splice into a Worker --spec-file (--lang auto|zh-CN|en, default auto-detects LANG)
node ~/.orca/project-memory/bin/pmem.mjs prompt-block --project /path/to/repo --lang zh-CN

# Delete expired [temp] notes and rebuild the index
node ~/.orca/project-memory/bin/pmem.mjs sweep --project /path/to/repo
```

## How storage is laid out

Default root: `~/.orca/project-memory/` (override with `ORCA_PROJECT_MEMORY_HOME`).

```
~/.orca/project-memory/
├── config.json                 # global rules, backend, schedule, max notes, audit auto-delete (never stores API keys)
├── secrets.json                # optional API key, mode 0600
├── runs.json                   # global async run ledger (last 200, newest first)
├── bin/pmem.mjs                # synced one-shot CLI helper
└── <projectId>/                # <safe-ascii-name>-<sha256(repoPath)[0:8]>
    ├── .git/                   # local history, local user config
    ├── project.json            # metadata, enabled flag, per-project overrides
    ├── MEMORY.md               # generated compact index
    ├── rejected.json           # rejected title/description fingerprints
    ├── trash/                  # 7-day recoverable deletes (<trashId>.json + <trashId>.md)
    ├── watermark.json          # processed IDs (last 500) + last 20 runs
    └── topics/<slug>.md        # one memory per file
```

Project notes live in plain files, so they are easy to back up, review or read with any editor. API keys are kept out of `config.json`; the panel only ever displays a masked value.

### Memory categories

| Category | Use for | Notes |
| --- | --- | --- |
| `reference` | Stable facts: architecture, entry points, interfaces, commands, data models, environment constraints | No expiry |
| `convention` | Team rules: naming, review, workflow, business boundaries, confirmed decisions and their reasons | No expiry |
| `temp` | Short-lived switches, workarounds, temporary compatibility layers | Set `expiresAt`; auto-swept after expiry |

### Hard limits

- **No hard cap by default** on active notes per project. Set `maxNotes` globally in `config.json` or per project in `project.json` (`0` = unlimited, or 20–1000). When unlimited or far above 80, 80+ active notes show a non-blocking soft reminder; run the existing-memory audit to merge duplicates.
- At most **16384 UTF-8 bytes (16 KB)** per rendered note; oversized writes are rejected with a clear error.
- Credential-like text (`sk-...`, `ghp_...`, `gho_...`, `AKIA...`, `Bearer ...`, `-----BEGIN ... PRIVATE KEY-----`, and similar) is blocked before writing; error messages never echo the secret.
- Model `add` actions supply semantic English kebab-case slugs. Local fallback: titles with no ASCII letters/digits get deterministic `topic-<8hex>`; mixed CJK titles whose ASCII stem is 8 characters or shorter get a `<stem>-<6hex>` hash; collisions auto-avoid with `-2`, `-3`, ...
- `watermark.json` is ignored by the project's Git repository so history stays about memory changes.

## Permissions & Privacy

- **Permissions requested**: only `storage:own` (the plugin's own `~/.orca/project-memory/` directory) and `workspace:read` (list registered Orca projects and their names/paths so memories can be scoped per project, and receive the lightweight `workspace.changed` wake event on startup/workspace switches). No MCP server or network server is started.
- **Read-only local SQLite access**: to collect recent work, the worker reads two Orca databases — `orchestration.db` (completed tasks and `worker_done` reports) and `agent-session-domain.db` (paired owner decisions and project/Bot chat turns) — strictly read-only through Node's built-in `node:sqlite` (`DatabaseSync(..., { readOnly: true })`), with collection isolated in a short-lived worker thread so panel RPCs stay responsive. This direct access is necessary because Orca does not currently expose a public Host API for this data; once an official Host API for tasks and chat history is available, the collector will migrate to that public API and remove the direct database reads.
- **Local child processes**: the plugin starts only the following local processes, all with `windowsHide: true` and without a shell except for verified Windows `.cmd`/`.bat` shims that never receive untrusted arguments:
  - `git` — maintains the per-project memory history and lossless rollback commits inside `~/.orca/project-memory/<projectId>/` (never `git reset --hard`).
  - `orca agent models` — discovers locally installed Agent CLI models when you refresh model discovery.
  - The local Agent CLI you explicitly select (`kimi`, `codex` or `opencode`) — runs only when the `Agent CLI` execution backend is chosen; prompts are passed on stdin where the CLI supports it, and model names are strictly validated before invocation.
- **Credentials**: API keys are stored only in `secrets.json` (mode `0600`) under `~/.orca/project-memory/`, never in `config.json`, logs or the panel, which shows only a masked value. During model probing, a saved key is sent only to the exact origin of the configured Base URL and never to fallback local gateway ports; Base URLs must use `http://` or `https://`.

## Collector sources

- **Orca orchestration database** — auto-detected at `~/Library/Application Support/orca/orchestration.db` (macOS), `~/.config/orca/orchestration.db` (Linux) or `%LOCALAPPDATA%\orca\orchestration.db` (Windows), opened strictly read-only with `node:sqlite` (`DatabaseSync(..., { readOnly: true })`). Only completed tasks with `worker_done` reports matching the project or its worktrees are read, trimmed to the task title, first 400 chars of spec and first 1200 chars of the conclusion. Failures degrade silently. Internal `~/.orca/bots/*` homes are filtered out of project discovery unless explicitly stored; `orca agent models` discovery drops Claude/Anthropic entries to match MITNC-1.0.
- **Kimi Code sessions** — optional: matches `~/.kimi-code/projects.json` roots and reads only each session's tiny `state.json` (title, last prompt, timestamps). Full transcripts and logs are never read.
- **Linked Orca Bots & project/worktree chats** — discovers project Bots from `~/.orca/bots/*/bot.json` (`skillProjects`) with a guarded `SOUL.md` fallback, then reads Orca's `agent-session-domain.db` strictly read-only and matches both linked Bot workspaces and the current project / worktree workspaces. Per-session watermarks skip unchanged chats; changed chats are read incrementally (`sequence > lastSeenSequence`) with prompt and prose queries split onto Orca's partial indexes plus a boundary-row pass, merged in memory. Only real owner messages (`hidden = 0`, `prompt = 1`, no `body.from`) are paired with the last `assistant_prose` reply before the next prompt; titles distinguish `[Owner decision · <botName>]` from `[Project chat · <projectName>]`, and Bot + project chat turns share one conversation budget (10 items / 8 KB, newest first). Agent Mail, worker templates/reports and tool logs are naturally excluded. Failures degrade silently.

## Scheduled consolidation

The worker polls once every 60 seconds. Scheduling is off by default. Configure frequency (`daily`, `every-2-days`, `weekly`), local `timeOfDay` (`HH:MM`), `weekday` (`0` Sunday – `6` Saturday) and missed-run policy:

- `catch-up`: run once after waking, even if the slot was missed.
- `skip`: skip a missed slot (beyond a 15-minute grace window) and wait for the next one.

Only stored projects with `enabled` set are processed, sequentially. Per-project schedule/model/memory-limit overrides stored in `project.json` still refine or disable the global settings. Deactivating the plugin clears every timer. On Orca startup or when the focused workspace changes, the declared `workspace.changed` event wakes the worker so the 60-second timer (including scheduled catch-up and realtime debounce) starts again after a restart.

### Existing-memory health audit

Nightly `scheduled` and `catch-up` runs default to `auditExisting: true` and **auto-apply** compliant deletes and merges directly (one Git commit); there is no manual preview step unless `config.json` explicitly sets `"auditAutoDelete": false` (default `true`). When new items also exist, the run first consumes them with the normal single-stage incremental pass, then audits the updated notes. **Stage 1** sends only a thin global index (`slug | category | title | description ≤160 chars | expiresAt`, never `why`/`how`) and asks for a lightweight plan of `deletes` (non-empty `reason`) and `mergeGroups` (2–8 notes each). **Stage 2** reads only one group's full text at a time and asks for one concise merged note (≤16 KB, credential-scanned); only a valid merge updates `targetSlug` and moves `sourceSlugs` to the 7-day `trash/` recycle bin. A failed, timed-out or oversized group is skipped without deleting its sources, while other groups continue. Hard guardrails stay in force: unexpired `temp` notes are protected, deletes require a non-empty `reason`, non-audit runs keep the 3-day recent-note protection, and commit failures never advance the watermark. Delete/merge overlaps and unknown slugs are filtered; every delete (including merged redundant sources) writes a rejected fingerprint. Dry-run previews carry the full two-stage plan and can be applied selectively without re-calling the model. Realtime `debounce` and manual runs stay incremental unless `auditExisting: true` is passed explicitly. Audit runs carry `auditExisting: true` in `runs.json` and project watermarks (older records without the flag remain valid).

### Realtime debounce (optional)

Enable `schedule.realtime` globally or override it per project:

```json
{
  "enabled": true,
  "minItems": 3,
  "idleMinutes": 20,
  "cooldownMinutes": 30
}
```

- A local-only probe runs every 2 minutes on enabled projects (the existing 60-second tick throttles it) and counts new items at zero token cost; it never calls a model when nothing is new.
- Triggers when at least `minItems` new items accumulate, or when at least one new item has been idle for `idleMinutes`; a cooldown prevents back-to-back automatic runs.
- Quiet probes never write `skipped` rows to `runs.json`; actual runs are recorded with trigger `debounce`, and the per-project mutual-exclusion lock still serializes realtime, scheduled and manual runs.

## Links

- Agent Operations & Maintenance Guide: [docs/AGENT-GUIDE.md](./docs/AGENT-GUIDE.md) ([简体中文](./docs/AGENT-GUIDE.zh-CN.md))
- Changelog: [CHANGELOG.md](./CHANGELOG.md)
- Repository: https://github.com/liujunGH/orca-project-memory
- Orca plugin authoring guide: https://github.com/stablyai/orca/blob/main/docs/reference/plugin-authoring.md

## License

[LicenseRef-MITNC-1.0](./LICENSE) — MIT + NO CLAUDE License (MITNC-1.0). The license grants broad MIT-style rights except to excluded parties defined in Section 2 (Anthropic and its affiliates, including Claude and Claude Code). This plugin does not depend on Claude Code; the optional `Agent CLI` backend works with `kimi`, `codex`, `opencode` and other local CLIs.
