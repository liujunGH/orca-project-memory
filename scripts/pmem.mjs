#!/usr/bin/env node
// Project Memory one-shot CLI helper.
// Self-contained CLI: uses only Node built-ins and sibling ./pmem-core.mjs (no plugin-tree imports, no npm deps).
// Copied to <root>/bin/pmem.mjs alongside <root>/bin/pmem-core.mjs and run as `node <root>/bin/pmem.mjs <command> ...`.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import {
  CATEGORIES,
  SLUG_RE,
  MAX_HISTORY,
  isExpiredNote,
  normalizeMaxNotes,
  parseTopicMeta,
  parseTopicFull,
  searchNotes,
  renderIndex,
  renderActiveIndex,
  renderTopic,
  renderPromptBlock
} from './pmem-core.mjs'

const MAX_NOTE_BYTES = 16384
const GIT_NAME = 'Project Memory'
const GIT_EMAIL = 'project-memory@local'
const GIT_TIMEOUT_MS = 15000
const ISO_RE =
  /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/

// Credential-like text that must never be written into a memory note.
// Error messages name only the field and never echo the matched value.
const SECRET_PATTERNS = [
  /sk-[A-Za-z0-9_-]{16,}/,
  /gh[pousr]_[A-Za-z0-9]{20,}/,
  /github_pat_[A-Za-z0-9_]{20,}/,
  /(?:AKIA|ASIA)[0-9A-Z]{16}/,
  /Bearer\s+[A-Za-z0-9._~+/-]{12,}=*/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /xox[baprs]-[A-Za-z0-9-]{10,}/,
  /glpat-[A-Za-z0-9_-]{16,}/,
  /AIza[0-9A-Za-z_-]{30,}/
]

const USAGE = `Usage: pmem <command> [options]

Commands:
  index --project <path> [--json]
      Print the project memory index rendered from active topics (expired temp notes are excluded)
      for the effective maxNotes limit (0 = unlimited). "list" is an alias of "index".
  read --project <path> <slug> [--json]
  read --project <path> --slug <slug> [--json]
      Print one topic markdown file; the slug may be given positionally or with --slug.
  search --project <path> --query <keywords> [--limit 10] [--json]
         [--include-history] [--include-expired] [--category <all|reference|convention|temp>]
      Search active memories by keywords across title, slug, category, description, Why, How and body.
      By default only current memory content of active notes is searched; --include-history also searches
      [Memory History] revisions and adds matchedIn; --include-expired also includes expired temp notes;
      --category filters by category (default: all).
  save --project <path> --title <title> --category <reference|convention|temp>
       --description <description> --why <why> --how <how>
       [--expires <ISO>] [--slug <slug>] [--source manual|auto] [--json]
      Create or update a memory, rebuild MEMORY.md and commit it. --expires is required for temp.
  prompt-block --project <path> [--lang <auto|zh-CN|en>] [--max-lines 200] [--max-chars 25000]
      Print the compact <project-memory-index> block for agent prompts (expired temp notes excluded).
      --lang defaults to auto: LANG/LC_* containing zh outputs Simplified Chinese.
      --max-lines / --max-chars cap the injected index (0 = unlimited for that limit).
  sweep --project <path> [--now <ISO>] [--json]
      Delete expired temp memories, rebuild MEMORY.md and commit the removal.
  help, --help, -h
      Show this help.

Options:
  --root <dir>   Override the storage root (also ORCA_PROJECT_MEMORY_HOME).
  --project <path>   Project root or worktree; optional for index/read/search/save/prompt-block/sweep
      when the current directory is inside a stored project (longest matching path wins).
  --lang <auto|zh-CN|en>   Language for prompt-block guidance (default: auto).
  --json         Print machine-readable JSON where supported.

Environment:
  ORCA_PROJECT_MEMORY_HOME   Storage root (default: ~/.orca/project-memory)
`

class CliError extends Error {}

function fail(message) {
  throw new CliError(message)
}

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------

function sha256Hex(text) {
  return crypto.createHash('sha256').update(String(text), 'utf8').digest('hex')
}

function stripTrailingSeparators(input) {
  const root = path.parse(input).root
  let out = input
  while (out.length > root.length && (out.endsWith('/') || out.endsWith(path.sep))) {
    out = out.slice(0, -1)
  }
  return out || root
}

function expandHomePath(input) {
  const trimmed = String(input).trim()
  if (trimmed === '~') return os.homedir()
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return path.join(os.homedir(), trimmed.slice(2))
  }
  return trimmed
}

function normalizeRepoPath(input) {
  const resolved = path.resolve(expandHomePath(input))
  let normalized = resolved
  try {
    normalized = fs.realpathSync.native(resolved)
  } catch {
    try {
      normalized = fs.realpathSync(resolved)
    } catch {
      normalized = resolved
    }
  }
  return stripTrailingSeparators(normalized)
}

function safeProjectName(normalizedPath) {
  const base = path
    .basename(normalizedPath)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '')
  return base || 'project'
}

function projectIdFor(normalizedPath) {
  return `${safeProjectName(normalizedPath)}-${sha256Hex(normalizedPath).slice(0, 8)}`
}

function resolveRoot(override) {
  const raw =
    (typeof override === 'string' && override.trim()) ||
    process.env.ORCA_PROJECT_MEMORY_HOME?.trim() ||
    path.join(os.homedir(), '.orca', 'project-memory')
  return path.resolve(expandHomePath(raw))
}

function atomicWriteFile(filePath, content) {
  const dir = path.dirname(filePath)
  fs.mkdirSync(dir, { recursive: true })
  const tmp = path.join(
    dir,
    `.${path.basename(filePath)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`
  )
  try {
    fs.writeFileSync(tmp, content, 'utf8')
    fs.renameSync(tmp, filePath)
  } catch (err) {
    try {
      fs.unlinkSync(tmp)
    } catch {}
    throw err
  }
}

function writeIfChanged(filePath, content) {
  try {
    if (fs.readFileSync(filePath, 'utf8') === content) return false
  } catch {}
  atomicWriteFile(filePath, content)
  return true
}

function printJson(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`)
}

function cleanSingleLine(value) {
  return String(value)
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
}

function cleanMultiline(value) {
  return String(value).replace(/\r\n?/g, '\n').trim()
}

function validateIso(value, label) {
  const text = String(value).trim()
  if (!ISO_RE.test(text) || !Number.isFinite(Date.parse(text))) {
    fail(`invalid ISO 8601 date for ${label}: "${text}"`)
  }
  return text
}

function containsSecret(text) {
  for (const re of SECRET_PATTERNS) {
    if (re.test(text)) return true
  }
  return false
}

// ---------------------------------------------------------------------------
// Argument parsing
// ---------------------------------------------------------------------------

const VALUE_FLAGS = new Set([
  'project',
  'slug',
  'title',
  'category',
  'description',
  'why',
  'how',
  'expires',
  'source',
  'now',
  'root',
  'lang',
  'query',
  'limit',
  'max-lines',
  'max-chars'
])
const BOOLEAN_FLAGS = new Set(['json', 'include-history', 'include-expired'])

function looksLikeFlag(token) {
  if (!token.startsWith('--')) return false
  const name = token.slice(2).split('=')[0]
  return VALUE_FLAGS.has(name) || BOOLEAN_FLAGS.has(name)
}

function parseArgv(argv) {
  let command = null
  const flags = {}
  const positionals = []
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=')
      const name = eq === -1 ? arg.slice(2) : arg.slice(2, eq)
      let value = eq === -1 ? undefined : arg.slice(eq + 1)
      if (BOOLEAN_FLAGS.has(name)) {
        if (value === undefined) flags[name] = true
        else flags[name] = !(value === 'false' || value === '0')
        continue
      }
      if (!VALUE_FLAGS.has(name)) fail(`unknown option: --${name}`)
      if (value === undefined) {
        const next = argv[i + 1]
        if (next === undefined || looksLikeFlag(next)) fail(`missing value for --${name}`)
        value = next
        i++
      }
      flags[name] = value
      continue
    }
    if (command === null) command = arg
    else positionals.push(arg)
  }
  return { command, flags, positionals }
}

function requireOption(flags, name) {
  const value = flags[name]
  if (typeof value !== 'string' || value.trim() === '') {
    fail(`missing required option --${name}`)
  }
  return value
}

function comparePathForMatch(value) {
  return process.platform === 'win32' ? value.toLowerCase() : value
}

function pathMatchesCwd(cwd, candidate) {
  const left = comparePathForMatch(cwd)
  const right = comparePathForMatch(candidate)
  return left === right || left.startsWith(`${right}${path.sep}`)
}

function findStoredProjectForPath(rootDir, targetPath) {
  let entries
  try {
    entries = fs.readdirSync(rootDir, { withFileTypes: true })
  } catch {
    return null
  }
  let best = null
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const dir = path.join(rootDir, entry.name)
    const meta = readProjectMeta(dir)
    if (!meta || typeof meta !== 'object') continue
    const rawCandidates = []
    if (typeof meta.path === 'string' && meta.path.trim()) rawCandidates.push(meta.path)
    if (Array.isArray(meta.worktreePaths)) {
      for (const worktree of meta.worktreePaths) {
        if (typeof worktree === 'string' && worktree.trim()) rawCandidates.push(worktree)
      }
    }
    for (const rawCandidate of rawCandidates) {
      let stored
      try {
        stored = normalizeRepoPath(rawCandidate)
      } catch {
        continue
      }
      if (!pathMatchesCwd(targetPath, stored)) continue
      if (!best || stored.length > best.matchedPath.length) {
        let projectPath = stored
        if (typeof meta.path === 'string' && meta.path.trim()) {
          try {
            projectPath = normalizeRepoPath(meta.path)
          } catch {
            projectPath = stored
          }
        }
        best = { matchedPath: stored, projectPath, projectId: entry.name, dir }
      }
    }
  }
  return best
}

function findStoredProjectForCwd(rootDir, cwd) {
  return findStoredProjectForPath(rootDir, cwd)
}

function findMainRepoPathFromGit(targetPath) {
  if (typeof targetPath !== 'string' || !targetPath) return null
  if (!fs.existsSync(targetPath)) return null
  const common = runGit(targetPath, ['rev-parse', '--git-common-dir'])
  if (!common.ok) return null
  const raw = common.stdout.trim()
  if (!raw) return null
  let commonDir
  try {
    commonDir = path.isAbsolute(raw) ? raw : path.resolve(targetPath, raw)
    commonDir = normalizeRepoPath(commonDir)
  } catch {
    return null
  }
  if (path.basename(commonDir) === '.git') {
    try {
      return normalizeRepoPath(path.dirname(commonDir))
    } catch {
      return null
    }
  }
  return commonDir
}

function findStoredProjectByGitCommonDir(rootDir, targetPath) {
  const mainRepoPath = findMainRepoPathFromGit(targetPath)
  if (!mainRepoPath) return null
  return findStoredProjectForPath(rootDir, mainRepoPath)
}

function readRootConfig(rootDir) {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(rootDir, 'config.json'), 'utf8'))
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
  } catch {}
  return {}
}

function resolveEffectiveMaxNotes(project) {
  const meta = readProjectMeta(project.dir)
  if (meta && typeof meta === 'object') {
    const override = meta.maxNotes
    if (typeof override === 'number' && Number.isFinite(override) && override >= 0) {
      return normalizeMaxNotes(override)
    }
  }
  return normalizeMaxNotes(readRootConfig(project.root).maxNotes)
}

function resolveProject(flags) {
  const root = resolveRoot(flags.root)
  if (flags.project !== undefined) {
    const raw = requireOption(flags, 'project').trim()
    const projectPath = normalizeRepoPath(raw)
    const matched =
      findStoredProjectForPath(root, projectPath) ??
      findStoredProjectByGitCommonDir(root, projectPath)
    if (matched) {
      return {
        projectPath: matched.projectPath,
        projectId: matched.projectId,
        root,
        dir: matched.dir
      }
    }
    const projectId = projectIdFor(projectPath)
    const dir = path.join(root, projectId)
    return { projectPath, projectId, root, dir }
  }
  const cwd = normalizeRepoPath(process.cwd())
  let matched = findStoredProjectForCwd(root, cwd)
  if (!matched) matched = findStoredProjectByGitCommonDir(root, cwd)
  if (!matched) {
    fail(
      `missing required option --project (no stored project matches current directory: ${cwd})`
    )
  }
  return {
    projectPath: matched.projectPath,
    projectId: matched.projectId,
    root,
    dir: matched.dir
  }
}

// ---------------------------------------------------------------------------
// Topics on disk
// ---------------------------------------------------------------------------

function* iterTopicFiles(dir) {
  const topicsDir = path.join(dir, 'topics')
  let entries
  try {
    entries = fs.readdirSync(topicsDir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (!entry.isFile()) continue
    const name = entry.name
    if (!name.endsWith('.md')) continue
    const slug = name.slice(0, -3)
    if (!SLUG_RE.test(slug)) continue
    yield { slug, filePath: path.join(topicsDir, name) }
  }
}

function readTopicFiles(dir, parse) {
  const notes = []
  for (const { slug, filePath } of iterTopicFiles(dir)) {
    let raw
    try {
      raw = fs.readFileSync(filePath, 'utf8')
    } catch {
      continue
    }
    notes.push(parse(raw, slug))
  }
  return notes
}

function listTopicMeta(dir) {
  return readTopicFiles(dir, parseTopicMeta)
}

function* iterTopicFull(dir) {
  for (const { slug, filePath } of iterTopicFiles(dir)) {
    let raw
    try {
      raw = fs.readFileSync(filePath, 'utf8')
    } catch {
      continue
    }
    try {
      yield parseTopicFull(raw, slug)
    } catch {
      continue
    }
  }
}

// ---------------------------------------------------------------------------
// Project metadata & git
// ---------------------------------------------------------------------------

function defaultProjectMeta(projectPath, projectId, nowIso) {
  const safeName = safeProjectName(projectPath)
  return {
    id: projectId,
    name: path.basename(projectPath) || safeName,
    path: projectPath,
    worktreePaths: [],
    createdAt: nowIso,
    updatedAt: nowIso,
    enabled: false,
    rulesOverride: null,
    scheduleOverride: null,
    modelOverride: null,
    maxNotes: null,
    lastConsolidatedAt: null
  }
}

function readProjectMeta(dir) {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(dir, 'project.json'), 'utf8'))
    if (parsed && typeof parsed === 'object') return parsed
  } catch {}
  return null
}

function ensureProjectMeta(projectPath, projectId, dir, nowIso) {
  const existing = readProjectMeta(dir)
  if (existing) return existing
  const meta = defaultProjectMeta(projectPath, projectId, nowIso)
  atomicWriteFile(path.join(dir, 'project.json'), `${JSON.stringify(meta, null, 2)}\n`)
  return meta
}

function runGit(dir, args) {
  try {
    const stdout = execFileSync('git', args, {
      cwd: dir,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: GIT_TIMEOUT_MS,
      windowsHide: true
    })
    return { ok: true, stdout: typeof stdout === 'string' ? stdout : String(stdout ?? '') }
  } catch (err) {
    return { ok: false, stdout: err && err.stdout ? String(err.stdout) : '' }
  }
}

function gitCommit(dir, message) {
  try {
    if (!fs.existsSync(dir)) return null
    if (!fs.existsSync(path.join(dir, '.git'))) {
      const init = runGit(dir, ['init', '-q'])
      if (!init.ok) return null
      runGit(dir, ['config', 'user.name', GIT_NAME])
      runGit(dir, ['config', 'user.email', GIT_EMAIL])
      runGit(dir, ['config', 'commit.gpgsign', 'false'])
    }

    const ignorePath = path.join(dir, '.gitignore')
    let ignore = ''
    try {
      ignore = fs.readFileSync(ignorePath, 'utf8')
    } catch {}
    const hasIgnore = ignore
      .split(/\r?\n/)
      .some((line) => line.trim() === 'watermark.json')
    if (!hasIgnore) {
      const prefix = ignore && !ignore.endsWith('\n') ? `${ignore}\n` : ignore
      atomicWriteFile(ignorePath, `${prefix}watermark.json\n`)
    }

    const add = runGit(dir, ['add', '-A'])
    if (!add.ok) return null
    const staged = runGit(dir, ['diff', '--cached', '--name-only'])
    if (!staged.ok || staged.stdout.trim() === '') return null

    const commit = runGit(dir, [
      '-c',
      `user.name=${GIT_NAME}`,
      '-c',
      `user.email=${GIT_EMAIL}`,
      '-c',
      'commit.gpgsign=false',
      '-c',
      'core.hooksPath=/dev/null',
      'commit',
      '--no-verify',
      '-m',
      message
    ])
    if (!commit.ok) return null

    const head = runGit(dir, ['rev-parse', 'HEAD'])
    if (!head.ok) return null
    const sha = head.stdout.trim()
    return sha || null
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// Slugs
// ---------------------------------------------------------------------------

function autoSlugBase(title) {
  const normalized = String(title ?? '').normalize('NFKC').trim()
  const hasNonAscii = /[^\x00-\x7f]/.test(normalized)
  const base = normalized
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '')
  if (!base) return `topic-${sha256Hex(normalized).slice(0, 8)}`
  if (hasNonAscii && base.length <= 8) return `${base}-${sha256Hex(normalized).slice(0, 6)}`
  return base
}

function uniqueSlug(base, taken) {
  if (!taken.has(base)) return base
  for (let n = 2; n < 100000; n++) {
    const candidate = `${base}-${n}`
    if (!taken.has(candidate)) return candidate
  }
  fail('unable to allocate a unique slug')
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

function cmdIndex(flags) {
  const project = resolveProject(flags)
  const exists = fs.existsSync(project.dir)
  if (!exists) {
    process.stderr.write(
      `pmem: no stored project memory for ${project.projectPath} yet (${project.dir} does not exist); save a memory first to create it.\n`
    )
  }
  const nowMs = Date.now()
  const active = listTopicMeta(project.dir).filter((note) => !isExpiredNote(note, nowMs))
  const index = renderIndex(active, resolveEffectiveMaxNotes(project))
  if (flags.json) {
    printJson({
      projectId: project.projectId,
      projectPath: project.projectPath,
      exists,
      noteCount: active.length,
      index
    })
  } else {
    process.stdout.write(index)
  }
}

function cmdRead(flags) {
  const project = resolveProject(flags)
  const slug = requireOption(flags, 'slug').trim()
  if (!SLUG_RE.test(slug)) {
    fail('invalid slug: must match /^[a-z0-9][a-z0-9-]{0,63}$/')
  }
  const topicPath = path.join(project.dir, 'topics', `${slug}.md`)
  let content
  try {
    content = fs.readFileSync(topicPath, 'utf8')
  } catch {
    if (flags.json) printJson({ found: false, slug })
    fail(`memory not found: ${slug}`)
  }
  if (flags.json) {
    const note = parseTopicFull(content, slug)
    printJson({
      found: true,
      slug,
      note: {
        id: note.id,
        title: note.title,
        category: note.category,
        description: note.description,
        updated: note.updated,
        expiresAt: note.expiresAt,
        source: note.source,
        why: note.why,
        how: note.how,
        content
      }
    })
  } else {
    process.stdout.write(content)
  }
}

function parseSearchCategory(flags) {
  if (flags.category === undefined) return 'all'
  const category = String(flags.category).trim()
  if (category !== 'all' && !CATEGORIES.includes(category)) {
    fail(`invalid --category value: "${flags.category}" (expected all, reference, convention, or temp)`)
  }
  return category
}

function cmdSearch(flags) {
  const project = resolveProject(flags)
  const query = requireOption(flags, 'query').trim()
  const terms = query
    .split(/\s+/)
    .map((term) => term.toLowerCase())
    .filter(Boolean)
  if (terms.length === 0) fail('--query must not be empty')

  let limit = 10
  if (flags.limit !== undefined) {
    const rawLimit = String(flags.limit).trim()
    if (!/^\d+$/.test(rawLimit)) fail(`invalid --limit value: "${flags.limit}"`)
    limit = Number(rawLimit)
    if (!Number.isInteger(limit) || limit < 1) fail(`invalid --limit value: "${flags.limit}"`)
  }

  const includeHistory = flags['include-history'] === true
  const includeExpired = flags['include-expired'] === true
  const category = parseSearchCategory(flags)
  const outcome = searchNotes(iterTopicFull(project.dir), {
    query,
    limit,
    includeHistory,
    includeExpired,
    category,
    nowMs: Date.now()
  })
  const results = outcome.results.map((result) => {
    const entry = {
      slug: result.slug,
      title: result.title,
      category: result.category,
      score: result.score,
      snippet: result.snippet,
      expiresAt: result.expiresAt
    }
    if (includeHistory) entry.matchedIn = result.matchedIn
    return entry
  })

  if (flags.json) {
    printJson(results)
    return
  }
  const lines = [
    `Found ${results.length} ${results.length === 1 ? 'memory' : 'memories'} for "${query}".`
  ]
  for (const result of results) {
    lines.push(`- ${result.slug} [${result.category}] ${result.title}`)
    if (result.snippet) lines.push(`  ${result.snippet}`)
  }
  if (outcome.expiredHidden > 0) {
    lines.push(
      `Note: ${outcome.expiredHidden} expired temp memories hidden (use --include-expired to include).`
    )
  }
  process.stdout.write(`${lines.join('\n')}\n`)
}

function cmdSave(flags) {
  const project = resolveProject(flags)

  const title = cleanSingleLine(requireOption(flags, 'title'))
  if (!title) fail('--title must not be empty')
  const category = requireOption(flags, 'category').trim()
  if (!CATEGORIES.includes(category)) {
    fail(`invalid category "${category}" (expected reference, convention, or temp)`)
  }
  if (category === 'temp' && (flags.expires === undefined || String(flags.expires).trim() === '')) {
    fail('temp memories require --expires <ISO 8601> (temp notes must expire)')
  }
  const description = cleanSingleLine(requireOption(flags, 'description'))
  if (!description) fail('--description must not be empty')
  const why = cleanMultiline(requireOption(flags, 'why'))
  if (!why) fail('--why must not be empty')
  const how = cleanMultiline(requireOption(flags, 'how'))
  if (!how) fail('--how must not be empty')

  let sourceFlag = null
  if (flags.source !== undefined) {
    sourceFlag = String(flags.source).trim()
    if (sourceFlag !== 'manual' && sourceFlag !== 'auto') {
      fail(`invalid source "${sourceFlag}" (expected manual or auto)`)
    }
  }

  let expiresAt = null
  if (flags.expires !== undefined) {
    expiresAt = validateIso(flags.expires, '--expires')
  }

  let explicitSlug = null
  if (flags.slug !== undefined) {
    explicitSlug = String(flags.slug).trim()
    if (!SLUG_RE.test(explicitSlug)) {
      fail('invalid slug: must match /^[a-z0-9][a-z0-9-]{0,63}$/')
    }
  }

  for (const [field, value] of [
    ['title', title],
    ['description', description],
    ['why', why],
    ['how', how]
  ]) {
    if (containsSecret(value)) {
      fail(`refusing to save: potential secret detected in ${field}`)
    }
  }

  const allMeta = listTopicMeta(project.dir)
  const metaBySlug = new Map(allMeta.map((n) => [n.slug, n]))
  const nowIso = new Date().toISOString()
  const nowMs = Date.parse(nowIso)

  let slug
  let created
  let existing = null
  if (explicitSlug) {
    const existingMeta = metaBySlug.get(explicitSlug) || null
    if (existingMeta) {
      try {
        const raw = fs.readFileSync(path.join(project.dir, 'topics', `${explicitSlug}.md`), 'utf8')
        existing = parseTopicFull(raw, explicitSlug)
      } catch {
        existing = null
      }
    }
    slug = explicitSlug
    created = !existing
  } else {
    slug = uniqueSlug(autoSlugBase(title), new Set(metaBySlug.keys()))
    created = true
  }

  if (created) {
    const maxNotes = resolveEffectiveMaxNotes(project)
    if (maxNotes > 0) {
      const activeCount = allMeta.filter((n) => !isExpiredNote(n, nowMs)).length
      if (activeCount >= maxNotes) {
        fail(
          `note limit reached: ${maxNotes} active memories (delete or expire one before saving a new memory)`
        )
      }
    }
  }

  const id = existing && existing.id ? existing.id : `note_${crypto.randomBytes(6).toString('hex')}`
  let history = []
  if (existing) {
    const oldHistory = Array.isArray(existing.history) ? existing.history : []
    const changed = existing.why !== why || existing.how !== how
    history = changed
      ? [{ updated: existing.updated || nowIso, why: existing.why, how: existing.how }, ...oldHistory]
      : [...oldHistory]
    history = history.slice(0, MAX_HISTORY)
  }
  const source = sourceFlag || (existing ? existing.source : 'manual')

  const note = {
    id,
    slug,
    title,
    category,
    description,
    updated: nowIso,
    expiresAt,
    source,
    why,
    how,
    history
  }

  const markdown = renderTopic(note)
  const bytes = Buffer.byteLength(markdown, 'utf8')
  if (bytes > MAX_NOTE_BYTES) {
    fail(
      `note is too large: ${bytes} UTF-8 bytes (maximum ${MAX_NOTE_BYTES}); split it into single-topic notes or remove specific ticket IDs / large lists`
    )
  }

  ensureProjectMeta(project.projectPath, project.projectId, project.dir, nowIso)
  const topicPath = path.join(project.dir, 'topics', `${slug}.md`)
  atomicWriteFile(topicPath, markdown)

  const savedMeta = parseTopicMeta(markdown, slug)
  const existingIndex = allMeta.findIndex((n) => n.slug === slug)
  const updatedMeta =
    existingIndex >= 0
      ? allMeta.map((meta, index) => (index === existingIndex ? savedMeta : meta))
      : [...allMeta, savedMeta]
  writeIfChanged(
    path.join(project.dir, 'MEMORY.md'),
    renderActiveIndex(updatedMeta, resolveEffectiveMaxNotes(project), nowMs)
  )

  const commit = gitCommit(project.dir, created ? `mem: add ${slug}` : `mem: update ${slug}`)

  if (flags.json) {
    printJson({
      ok: true,
      slug,
      id,
      created,
      path: topicPath,
      commit,
      projectId: project.projectId
    })
  } else {
    process.stdout.write(`Saved ${slug} (${created ? 'created' : 'updated'})\n`)
  }
}

function containsChineseLocale(value) {
  if (!value) return false
  const lower = String(value).trim().toLowerCase()
  if (!lower) return false
  return /(^|[^a-z])zh([^a-z]|$)/.test(lower) || lower.includes('zh_') || lower.includes('zh-')
}

function resolvePromptLanguage(flags) {
  const raw = typeof flags.lang === 'string' ? flags.lang.trim().toLowerCase() : 'auto'
  if (raw && raw !== 'auto') {
    if (raw === 'cn' || containsChineseLocale(raw)) return 'zh-CN'
    if (raw === 'en' || raw.startsWith('en-') || raw.startsWith('en_')) return 'en'
    fail(`invalid --lang value: "${flags.lang}" (expected auto, zh-CN or en)`)
  }
  for (const key of ['LC_ALL', 'LC_MESSAGES', 'LANG', 'LANGUAGE', 'ORCA_LOCALE']) {
    if (containsChineseLocale(process.env[key])) return 'zh-CN'
  }
  return 'en'
}

function parseBudgetFlag(flags, name, fallback) {
  if (flags[name] === undefined) return fallback
  const raw = String(flags[name]).trim()
  if (!/^\d+$/.test(raw)) fail(`invalid --${name} value: "${flags[name]}" (expected non-negative integer)`)
  const value = Number(raw)
  if (!Number.isSafeInteger(value)) fail(`invalid --${name} value: "${flags[name]}"`)
  return value
}

function cmdPromptBlock(flags) {
  const project = resolveProject(flags)
  const language = resolvePromptLanguage(flags)
  const maxLines = parseBudgetFlag(flags, 'max-lines', 200)
  const maxChars = parseBudgetFlag(flags, 'max-chars', 25000)
  const meta = readProjectMeta(project.dir)
  const name =
    meta && typeof meta.name === 'string' && meta.name
      ? meta.name
      : path.basename(project.projectPath) || safeProjectName(project.projectPath)
  const projectPath = path.resolve(project.projectPath)
  const cliPath = path.resolve(project.root, 'bin', 'pmem.mjs')
  const block = renderPromptBlock({
    name,
    projectPath,
    cliPath,
    language,
    notes: listTopicMeta(project.dir),
    maxNotes: resolveEffectiveMaxNotes(project),
    nowMs: Date.now(),
    maxLines,
    maxChars
  })
  process.stdout.write(`${block}\n`)
}

function cmdSweep(flags) {
  const project = resolveProject(flags)
  let nowMs = Date.now()
  if (flags.now !== undefined) {
    const iso = validateIso(flags.now, '--now')
    nowMs = Date.parse(iso)
  }

  const notes = listTopicMeta(project.dir)
  const expired = notes.filter((n) => isExpiredNote(n, nowMs))

  if (expired.length === 0) {
    if (flags.json) printJson({ ok: true, removed: [], commit: null })
    else process.stdout.write('No expired memories.\n')
    return
  }

  const removed = []
  for (const note of expired) {
    try {
      fs.unlinkSync(path.join(project.dir, 'topics', `${note.slug}.md`))
      removed.push(note.slug)
    } catch {}
  }
  removed.sort()

  if (removed.length === 0) {
    if (flags.json) printJson({ ok: true, removed: [], commit: null })
    else process.stdout.write('No expired memories.\n')
    return
  }

  const nowIso = new Date().toISOString()
  ensureProjectMeta(project.projectPath, project.projectId, project.dir, nowIso)
  const remaining = listTopicMeta(project.dir)
  writeIfChanged(
    path.join(project.dir, 'MEMORY.md'),
    renderActiveIndex(remaining, resolveEffectiveMaxNotes(project), nowMs)
  )
  const commit = gitCommit(project.dir, `mem: expire ${removed.join(', ')}`)

  if (flags.json) {
    printJson({ ok: true, removed, commit })
  } else {
    process.stdout.write(`Removed ${removed.length} expired memories: ${removed.join(', ')}\n`)
  }
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

function main(argv) {
  if (argv.length === 0) {
    fail('missing command (run "pmem --help" for usage)')
  }
  if (argv[0] === 'help' || argv.includes('--help') || argv.includes('-h')) {
    process.stdout.write(USAGE)
    return 0
  }
  const { command, flags, positionals } = parseArgv(argv)
  if (!command) fail('missing command (run "pmem --help" for usage)')
  const resolvedCommand = command === 'list' ? 'index' : command
  const allowedPositionals = resolvedCommand === 'read' ? 1 : 0
  if (positionals.length > allowedPositionals) {
    fail(`unexpected argument: ${positionals[allowedPositionals]}`)
  }
  if (resolvedCommand === 'read' && positionals.length === 1) {
    const positionalSlug = positionals[0].trim()
    if (flags.slug === undefined) flags.slug = positionalSlug
    else if (String(flags.slug).trim() !== positionalSlug) {
      fail(`unexpected argument: ${positionals[0]}`)
    }
  }

  switch (resolvedCommand) {
    case 'index':
      cmdIndex(flags)
      break
    case 'read':
      cmdRead(flags)
      break
    case 'search':
      cmdSearch(flags)
      break
    case 'save':
      cmdSave(flags)
      break
    case 'prompt-block':
      cmdPromptBlock(flags)
      break
    case 'sweep':
      cmdSweep(flags)
      break
    default:
      fail(`unknown command: ${command}`)
  }
  return 0
}

try {
  process.exitCode = main(process.argv.slice(2))
} catch (err) {
  const message =
    err instanceof CliError ? err.message : err && err.message ? err.message : String(err)
  process.stderr.write(`pmem: ${message}\n`)
  process.exitCode = 1
}
