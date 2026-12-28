# Agent Operations & Maintenance Guide (Project Memory)

This guide is designed for coordinating agents, project bots, and coding/QA workers operating **Project Memory** inside Orca. The plugin uses zero background MCP servers and never modifies `~/.agents/skills/` or repository `AGENTS.md` files, keeping full isolation from external coding tools that maintain their own memory systems.

---

## 1. Roles & Memory Boundaries

| Role | Responsibilities | Hard Boundaries |
|---|---|---|
| **Coordinator Agent** | Configure global/project settings, inspect async runs & token usage, preview/review consolidations, inspect Git diffs & rollbacks, tune extraction rules, wire project bots | Never modify business code without authorization; never mix personal preferences into project memory; never expose secrets |
| **Project Bot** | Keep personal collaboration habits in its own `MEMORY.md`; include project memory instructions in new worker `--spec` prompts | Never dump one-off task logs into project memory |
| **Coding / QA Worker** | Check project memory index before starting and `read` relevant topics; before sending `worker_done`, call `pmem.mjs save` only if a high-value pitfall-prevention rule or coordinate emerged | Latest code always overrides stale memory; never save acceptance reports, `/tmp/` scratch todos, transient state, or secrets |
| **Read-Only Review Worker** | Read the project memory index to avoid reporting false bugs on already-approved conventions | Strictly read-only — never write to project memory |

---

## 2. Storage Layout (Outside Git Repositories)

Default root: `~/.orca/project-memory/` (override with `ORCA_PROJECT_MEMORY_HOME`):

```text
~/.orca/project-memory/
├── config.json                # Global defaults (execution engine, schedule, max notes, audit auto-delete, global rules)
├── secrets.json               # Restricted API key store (0600; never log or commit)
├── runs.json                  # Cross-project async run & token ledger (latest 200 entries)
├── bin/pmem.mjs               # Zero-dependency one-shot CLI (not a persistent MCP server)
└── <projectId>/               # Per-project isolation (with local .git history)
    ├── project.json           # Per-project toggle and model/schedule/rules/memory-limit overrides
    ├── MEMORY.md              # Auto-generated compact index (do not hand-edit)
    ├── topics/<slug>.md       # Topic notes (≤16KB each, with Why / How to apply)
    ├── rejected.json          # Blocklist preventing consolidation from re-adding deleted notes
    ├── trash/                 # 7-day recycle bin (<trashId>.json metadata + <trashId>.md backup)
    └── watermark.json         # Incremental collection watermark (ignored by local .git)
```

---

## 3. Daily Bot & Worker CLI (`pmem.mjs`)

Synced automatically to `~/.orca/project-memory/bin/pmem.mjs`:

```bash
# 1) Read the project memory index before starting work ("list" is an alias of "index")
node ~/.orca/project-memory/bin/pmem.mjs index --project '<repo-path>'

# 2) Read a specific topic on demand (--slug or positional slug)
node ~/.orca/project-memory/bin/pmem.mjs read --project '<repo-path>' --slug '<slug>'
node ~/.orca/project-memory/bin/pmem.mjs read '<slug>' --project '<repo-path>'

# 3) Search memories by keywords (multi-term, case-insensitive, weighted title/slug/summary/Why/How/body)
node ~/.orca/project-memory/bin/pmem.mjs search --project '<repo-path>' --query '<keywords>' [--limit 10] [--json]

# 4) Save or update a durable memory in real time (validates secrets/limits, rebuilds index, commits to local Git)
node ~/.orca/project-memory/bin/pmem.mjs save \
  --project '<repo-path>' \
  --title '<concise title>' \
  --category '<reference|convention|temp>' \
  --description '<one-line summary>' \
  --why '<why this matters / what breaks if ignored>' \
  --how '<concrete steps, commands, or boundaries to apply>' \
  [--slug '<semantic-kebab-slug>'] \
  [--expires '<ISO-8601, required for temp>']

# 5) Emit a compact prompt block (--lang auto|en|zh-CN)
node ~/.orca/project-memory/bin/pmem.mjs prompt-block --project '<repo-path>' --lang en

# 6) Sweep expired temp notes
node ~/.orca/project-memory/bin/pmem.mjs sweep --project '<repo-path>' --json
```

`--project` may be omitted for `index` (alias `list`), `read`, `search`, `save` and `prompt-block` when the current directory is inside a stored project or worktree; `pmem` auto-detects the longest matching path. `index` renders every active note when the effective `maxNotes` is `0` (unlimited, no 50-entry cap); with a positive `maxNotes` it lists that many and ends with a `Showing X of Y` line pointing to `search` for the rest.

### Admission Gate (Pitfall-Prevention Standard)
- **Allow**: `reference` (environment/build/deploy/data-sharding/release pitfalls and authoritative systems/docs outside the repo), `convention` (cross-module architecture red lines, non-obvious design trade-offs/dead-code boundaries, repeatedly corrected team rules and owner-approved non-bug boundaries), `temp` (short-term release/code gates with mandatory `expiresAt`).
- **Forbid**: single-point details that source code or docs already answer (a single formula/threshold, column color/header/blank/style, a button's normal logic, an API field add/remove, one-off bug-fix logs), credentials/tokens, one-off acceptance metrics/reports, `/tmp/` scratch todo lists, transient runtime snapshots, and probe experiments.
- **`noop` is normal**: most routine coding, single-feature and bug-fix rounds should return `noop`; keep at most 1–2 high-level topics per module, prefer `update` to merge, and `delete` outdated or redundant notes (all deletes go to the 7-day trash).
- **Check before starting**: the generated `prompt-block` includes both `read --slug` and `search --query` examples, so workers can jump straight to relevant notes without loading the whole index.

---

## 4. Coordinator Maintenance RPCs (Development Mode)

When loaded as a dev plugin (`local.project-memory`), a coordinator agent can inspect and manage settings, runs, diffs, and rollbacks via `orca plugin dev request`:

```bash
# Overview of discovered projects, global config, and selected project detail
orca plugin dev request local.project-memory pm.overview --json

# Probe local OpenAI-compatible gateway models (e.g., local proxy or Ollama)
orca plugin dev request local.project-memory pm.probeModels \
  --data '{"baseUrl":"http://127.0.0.1:<port>/v1"}' --json

# Save global defaults (engine + daily schedule with catch-up after sleep; optional schedule.realtime debounce)
orca plugin dev request local.project-memory pm.saveGlobalSettings \
  --data '{"execution":{"mode":"openai-http","baseUrl":"http://127.0.0.1:<port>/v1","model":"<model-id>"},"schedule":{"enabled":true,"frequency":"daily","timeOfDay":"03:30","missedRunPolicy":"catch-up","realtime":{"enabled":true,"minItems":3,"idleMinutes":20,"cooldownMinutes":30}}}' --json

# Enable scheduled consolidation for a project (with optional scheduleOverride/modelOverride/rulesOverride)
orca plugin dev request local.project-memory pm.saveProjectSettings \
  --data '{"projectId":"<project-id>","path":"<repo-path>","name":"<project-name>","patch":{"enabled":true}}' --json

# Inspect cross-project async runs, zero-token skips, exact token totals, and nextRunAt
orca plugin dev request local.project-memory pm.runs --data '{"range":"7d"}' --json

# Preview consolidation without writing files (recommended before applying)
orca plugin dev request local.project-memory pm.consolidate \
  --data '{"projectId":"<project-id>","path":"<repo-path>","name":"<project-name>","dryRun":true}' \
  --timeout-ms 7200000 --json

# Audit and tidy existing memories without writing files
orca plugin dev request local.project-memory pm.consolidate \
  --data '{"projectId":"<project-id>","path":"<repo-path>","name":"<project-name>","dryRun":true,"auditExisting":true}' \
  --timeout-ms 7200000 --json

# Inspect local Git diff or safely roll back (creates a forward rollback commit; never reset --hard)
orca plugin dev request local.project-memory pm.commitDiff \
  --data '{"projectId":"<project-id>","sha":"<commit-sha>"}' --json
orca plugin dev request local.project-memory pm.rollback \
  --data '{"projectId":"<project-id>","path":"<repo-path>","name":"<project-name>","sha":"<target-sha>"}' --json

# Delete a note and blocklist it so future consolidations never re-add it
orca plugin dev request local.project-memory pm.deleteNote \
  --data '{"projectId":"<project-id>","path":"<repo-path>","name":"<project-name>","slug":"<slug>","reject":true}' --json

# Restore a deleted note (within 7 days) or permanently purge a trash entry
orca plugin dev request local.project-memory pm.restoreTrash \
  --data '{"projectId":"<project-id>","path":"<repo-path>","name":"<project-name>","trashId":"<trash-id>"}' --json
orca plugin dev request local.project-memory pm.purgeTrash \
  --data '{"projectId":"<project-id>","path":"<repo-path>","name":"<project-name>","trashId":"<trash-id>"}' --json
```

Scheduled and catch-up audits (`trigger: "scheduled"` / `"catch-up"`) auto-apply compliant deletes and merges by default (`auditAutoDelete` defaults to `true`); set `"auditAutoDelete": false` in `config.json` only when a persisted dry-run preview is explicitly wanted. Audits run in two stages: stage 1 sends only a thin index (`slug | category | title | description ≤160 chars | expiresAt`, never `why`/`how`) and plans `deletes` plus `mergeGroups` (2–8 notes each); stage 2 reads one group's full text at a time and merges it into one note (≤16 KB, credential-scanned), updating `targetSlug` and moving `sourceSlugs` to the 7-day recycle bin only when the merge is valid. Failed or oversized groups are skipped without deleting their sources. When new items also exist, the normal incremental pass runs first. Deleted notes stay recoverable for 7 days in `<project>/trash/`, and expired entries are purged automatically on project loads and after consolidation. Compliant deletes are allowed in every consolidation mode (including realtime `debounce` and manual runs); guardrails stay in place — unexpired `temp` notes are exempt, every delete needs a non-empty `reason`, delete/merge overlaps and unknown slugs are filtered, and non-audit runs keep the 3-day recent-note protection (explicit `auditExisting: true` audits may also remove recent notes that clearly violate the rules). Consolidation finishes with a best-effort `git gc --auto --quiet` so loose objects stay bounded without rewriting history.

---

## 5. Recommended Bot `SOUL.md` Snippets

**Project Delivery Bot**:
```markdown
- **Shared Project Memory**: Keep personal collaboration habits in this bot's `MEMORY.md`; store project technical conventions, environment pitfalls, and release gates in `~/.orca/project-memory/`. Include two instructions in every new worker `--spec`: (1) run `node ~/.orca/project-memory/bin/pmem.mjs index --project '<repo-path>'` before starting and `read --slug <slug>` when relevant (latest code overrides stale memory); (2) before sending `worker_done`, save a note via `pmem.mjs save` only if this run surfaced a durable rule, authoritative location, or short-term release gate (`expiresAt` required) that prevents future mistakes — never save reports, `/tmp/` todos, transient state, or secrets.
```

**Read-Only Review / QA Bot**:
```markdown
- **Read-Only Project Memory**: Ask new review/QA workers to check `node ~/.orca/project-memory/bin/pmem.mjs index --project '<target-repo-path>'` (and `read` relevant topics) to avoid filing false bugs on approved conventions; never write to project memory.
```

---

## 6. Operational SOP & Safety Guardrails

1. **Onboarding**: Configure the global engine → verify models with `pm.probeModels` → run one `dryRun: true` preview on a target project to verify quality → enable global schedule and opt-in active projects (`daily` for active repos, `weekly` override for low-frequency repos).
2. **Routine Audit**: Check `pm.runs` to confirm scheduled runs fire on time, idle projects record `skipped` (0 tokens), realtime `debounce` probes stay quiet (no `skipped` noise when nothing is new), and token usage stays bounded; review recent Git diffs and reject noisy notes while tightening extraction rules.
3. **Safety**: Never log or print `secrets.json` or API keys; always preview (`dryRun: true`) before bulk changes; never disable unrelated running plugins; never push or tag the plugin repository without explicit user approval.
