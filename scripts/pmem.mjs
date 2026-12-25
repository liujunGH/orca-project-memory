#!/usr/bin/env node
// Project Memory one-shot CLI helper.
// Self-contained: Node >= 22 built-ins only, no imports from the plugin tree.
// Copied to <root>/bin/pmem.mjs and run as `node <root>/bin/pmem.mjs <command> ...`.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'

const CATEGORIES = ['reference', 'convention', 'temp']
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/
const DEFAULT_MAX_NOTES = 0
const MIN_MAX_NOTES = 20
const MAX_MAX_NOTES = 1000
const MAX_NOTE_BYTES = 16384
const MAX_HISTORY = 3
const INDEX_START =
  '<!-- project-memory:index:start (auto-generated; do not edit; edit topics/<slug>.md instead) -->'
const INDEX_END = '<!-- project-memory:index:end -->'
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
      Print the project memory index rendered from topics for the effective maxNotes limit
      (0 = unlimited). "list" is an alias of "index".
  read --project <path> <slug> [--json]
  read --project <path> --slug <slug> [--json]
      Print one topic markdown file; the slug may be given positionally or with --slug.
  search --project <path> --query <keywords> [--limit 10] [--json]
      Search memories by keywords across title, slug, category, description, Why, How and body.
  save --project <path> --title <title> --category <reference|convention|temp>
       --description <description> --why <why> --how <how>
       [--expires <ISO>] [--slug <slug>] [--source manual|auto] [--json]
      Create or update a memory, rebuild MEMORY.md and commit it. --expires is required for temp.
  prompt-block --project <path> [--lang <auto|zh-CN|en>]
      Print the compact <project-memory-index> block for agent prompts.
      --lang defaults to auto: LANG/LC_* containing zh outputs Simplified Chinese.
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
  'limit'
])
const BOOLEAN_FLAGS = new Set(['json'])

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

function normalizeMaxNotes(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return DEFAULT_MAX_NOTES
  return Math.min(MAX_MAX_NOTES, Math.max(MIN_MAX_NOTES, Math.trunc(value)))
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
// Markdown / frontmatter format
// ---------------------------------------------------------------------------

function parseFrontmatterValue(raw) {
  const value = raw.trim()
  if (value.startsWith('"')) {
    try {
      const parsed = JSON.parse(value)
      if (typeof parsed === 'string') return parsed
    } catch {}
    if (value.length >= 2 && value.endsWith('"')) return value.slice(1, -1)
  }
  return value
}

function parseWhyHow(block) {
  const text = String(block || '')
    .replace(/\r\n/g, '\n')
    .replace(/^\n+/, '')
    .replace(/\n+$/, '')
  const whyMatch = /(?:^|\n)Why:\n/.exec(text)
  if (!whyMatch) return { why: '', how: '' }
  const afterWhy = text.slice(whyMatch.index + whyMatch[0].length)
  const howMatch = /(?:^|\n)How to apply:\n/.exec(afterWhy)
  if (!howMatch) return { why: afterWhy.replace(/\n+$/, ''), how: '' }
  const why = afterWhy.slice(0, howMatch.index).replace(/\n+$/, '')
  const how = afterWhy.slice(howMatch.index + howMatch[0].length).replace(/\n+$/, '')
  return { why, how }
}

function parseHistory(block) {
  const text = String(block || '').replace(/\r\n/g, '\n')
  const headingRe = /^### (.+)$/gm
  const marks = []
  let m
  while ((m = headingRe.exec(text)) !== null) {
    marks.push({ start: m.index, end: m.index + m[0].length, updated: m[1].trim() })
  }
  const entries = []
  for (let i = 0; i < marks.length; i++) {
    const end = i + 1 < marks.length ? marks[i + 1].start : text.length
    const chunk = text.slice(marks[i].end, end)
    const { why, how } = parseWhyHow(chunk)
    entries.push({ updated: marks[i].updated, why, how })
  }
  return entries
}

function parseTopic(raw, slug) {
  const text = String(raw).replace(/\r\n/g, '\n')
  const lines = text.split('\n')
  const fm = {}
  let i = 0
  if (lines[0] === '---') {
    i = 1
    while (i < lines.length && lines[i] !== '---') {
      const line = lines[i]
      const colon = line.indexOf(':')
      if (colon > 0) {
        const key = line.slice(0, colon).trim()
        const value = line.slice(colon + 1).trim()
        fm[key] = parseFrontmatterValue(value)
      }
      i++
    }
    if (i < lines.length) i++
  }
  const body = lines.slice(i).join('\n')

  const headingMatch = /^# (.*)$/m.exec(body)
  const title =
    typeof fm.title === 'string' && fm.title !== ''
      ? fm.title
      : headingMatch
        ? headingMatch[1].trim()
        : slug

  const currentIdx = body.indexOf('[Current Memory]')
  const historyIdx = body.indexOf('[Memory History]')
  let currentBlock = ''
  let historyBlock = ''
  if (currentIdx !== -1) {
    const start = currentIdx + '[Current Memory]'.length
    const end = historyIdx !== -1 && historyIdx > currentIdx ? historyIdx : body.length
    currentBlock = body.slice(start, end)
  } else if (historyIdx === -1) {
    currentBlock = body
  }
  if (historyIdx !== -1) {
    historyBlock = body.slice(historyIdx + '[Memory History]'.length)
  }
  const { why, how } = parseWhyHow(currentBlock)
  const history = parseHistory(historyBlock)

  let expiresAt = null
  if (
    typeof fm.expiresAt === 'string' &&
    fm.expiresAt !== '' &&
    fm.expiresAt !== 'null'
  ) {
    expiresAt = fm.expiresAt
  }

  return {
    id: typeof fm.id === 'string' ? fm.id : '',
    slug,
    title,
    category: typeof fm.category === 'string' && fm.category ? fm.category : 'reference',
    description: typeof fm.description === 'string' ? fm.description : '',
    updated: typeof fm.updated === 'string' ? fm.updated : '',
    expiresAt,
    source: fm.source === 'auto' ? 'auto' : 'manual',
    why,
    how,
    history
  }
}

function renderTopic(note) {
  const fm = [
    '---',
    `id: ${JSON.stringify(note.id)}`,
    `title: ${JSON.stringify(note.title)}`,
    `category: ${JSON.stringify(note.category)}`,
    `description: ${JSON.stringify(note.description)}`,
    `updated: ${JSON.stringify(note.updated)}`
  ]
  if (note.expiresAt != null) fm.push(`expiresAt: ${JSON.stringify(note.expiresAt)}`)
  fm.push(`source: ${JSON.stringify(note.source)}`, '---')

  let out = `${fm.join('\n')}\n\n`
  out += `# ${note.title}\n\n`
  out += `[Current Memory]\nWhy:\n${note.why}\n\nHow to apply:\n${note.how}\n`
  if (Array.isArray(note.history) && note.history.length > 0) {
    out += '\n[Memory History]\n'
    out += note.history
      .map((h) => `### ${h.updated}\nWhy:\n${h.why}\n\nHow to apply:\n${h.how}`)
      .join('\n\n')
    out += '\n'
  }
  return out
}

function indexOverflowNote(shown, total, maxNotes) {
  return `_Showing ${shown} of ${total} memories (maxNotes=${maxNotes}). Use \`pmem search --project <path> --query "<keywords>"\` to find the rest._`
}

function compareNotesForIndex(a, b) {
  const ta = Date.parse(a.updated)
  const tb = Date.parse(b.updated)
  if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return tb - ta
  const ua = String(a.updated || '')
  const ub = String(b.updated || '')
  if (ua !== ub) return ua < ub ? 1 : -1
  if (a.slug !== b.slug) return a.slug < b.slug ? -1 : 1
  return 0
}

function renderIndex(notes, maxNotes = DEFAULT_MAX_NOTES) {
  const buckets = { reference: [], convention: [], temp: [] }
  for (const note of notes) {
    if (CATEGORIES.includes(note.category)) buckets[note.category].push(note)
  }
  const total = CATEGORIES.reduce((sum, category) => sum + buckets[category].length, 0)
  const limit = normalizeMaxNotes(maxNotes)
  const visible = limit > 0 ? Math.min(limit, total) : total

  const lines = [INDEX_START, '', '# Project Memory Index', '']
  let emitted = 0
  let firstSection = true
  for (const category of CATEGORIES) {
    const remaining = visible - emitted
    if (remaining <= 0) break
    const entries = buckets[category].slice().sort(compareNotesForIndex).slice(0, remaining)
    if (entries.length === 0) continue
    if (!firstSection) lines.push('')
    firstSection = false
    lines.push(`## [${category}]`)
    for (const note of entries) {
      let entry = `- **${note.title}** — \`${note.slug}\` — ${note.description}`
      if (note.expiresAt) entry += ` — expiresAt: ${note.expiresAt}`
      lines.push(entry)
      emitted++
    }
  }
  if (emitted === 0) lines.push('_No memories yet._')
  if (emitted < total) lines.push('', indexOverflowNote(emitted, total, limit))
  lines.push('', INDEX_END)
  return `${lines.join('\n')}\n`
}

function stripIndexBoundary(content) {
  const lines = String(content)
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter(
      (line) =>
        !line.startsWith('<!-- project-memory:index:start') && line.trim() !== INDEX_END
    )
  return lines.join('\n').trim()
}

// ---------------------------------------------------------------------------
// Topics on disk
// ---------------------------------------------------------------------------

function listTopics(dir) {
  const topicsDir = path.join(dir, 'topics')
  let entries
  try {
    entries = fs.readdirSync(topicsDir, { withFileTypes: true })
  } catch {
    return []
  }
  const notes = []
  for (const entry of entries) {
    if (!entry.isFile()) continue
    const name = entry.name
    if (!name.endsWith('.md')) continue
    const slug = name.slice(0, -3)
    if (!SLUG_RE.test(slug)) continue
    let raw
    try {
      raw = fs.readFileSync(path.join(topicsDir, name), 'utf8')
    } catch {
      continue
    }
    notes.push(parseTopic(raw, slug))
  }
  notes.sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
  return notes
}

function isExpiredNote(note, nowMs) {
  if (note.category !== 'temp' || !note.expiresAt) return false
  const t = Date.parse(note.expiresAt)
  return Number.isFinite(t) && t <= nowMs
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
    }
    runGit(dir, ['config', 'user.name', GIT_NAME])
    runGit(dir, ['config', 'user.email', GIT_EMAIL])
    runGit(dir, ['config', 'commit.gpgsign', 'false'])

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
  const notes = listTopics(project.dir)
  const index = renderIndex(notes, resolveEffectiveMaxNotes(project))
  if (flags.json) {
    printJson({
      projectId: project.projectId,
      projectPath: project.projectPath,
      exists,
      noteCount: notes.length,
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
    const note = parseTopic(content, slug)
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

function stripTopicFrontmatter(raw) {
  const text = String(raw).replace(/\r\n?/g, '\n')
  if (!text.startsWith('---\n')) return text
  const end = text.indexOf('\n---', 4)
  if (end === -1) return text
  return text.slice(end + 4).replace(/^\s+/, '')
}

function searchSnippet(note, body, terms) {
  const candidates = [note.description, note.why, note.how, body, note.title]
  for (const raw of candidates) {
    const text = cleanSingleLine(raw || '')
    if (!text) continue
    const lower = text.toLowerCase()
    let index = -1
    for (const term of terms) {
      const pos = lower.indexOf(term)
      if (pos !== -1 && (index === -1 || pos < index)) index = pos
    }
    if (index === -1) continue
    const windowSize = 120
    let start = Math.max(0, index - 40)
    let end = Math.min(text.length, start + windowSize)
    if (end - start < windowSize && start > 0) start = Math.max(0, end - windowSize)
    let snippet = text.slice(start, end).trim()
    if (start > 0) snippet = `…${snippet}`
    if (end < text.length) snippet = `${snippet}…`
    return snippet
  }
  return cleanSingleLine(note.description || note.title || '')
}

function scoreNote(note, body, terms) {
  const fields = [
    ['title', note.title, 12],
    ['slug', note.slug, 10],
    ['description', note.description, 6],
    ['category', note.category, 4],
    ['why', note.why, 3],
    ['how', note.how, 3],
    ['body', body, 1]
  ]
  let score = 0
  let matchedTerms = 0
  for (const term of terms) {
    let matched = false
    for (const [, value, weight] of fields) {
      const text = String(value || '').toLowerCase()
      if (text && text.includes(term)) {
        score += weight
        matched = true
      }
    }
    if (matched) matchedTerms += 1
  }
  if (matchedTerms === 0) return 0
  return score + matchedTerms * 2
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

  const notes = listTopics(project.dir)
  const scored = []
  for (const note of notes) {
    let raw = ''
    try {
      raw = fs.readFileSync(path.join(project.dir, 'topics', `${note.slug}.md`), 'utf8')
    } catch {
      raw = ''
    }
    const body = stripTopicFrontmatter(raw)
    const score = scoreNote(note, body, terms)
    if (score <= 0) continue
    scored.push({
      slug: note.slug,
      title: note.title,
      category: note.category,
      score,
      snippet: searchSnippet(note, body, terms),
      expiresAt: note.expiresAt,
      updated: note.updated
    })
  }
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    const ta = Date.parse(a.updated)
    const tb = Date.parse(b.updated)
    if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return tb - ta
    if (a.slug !== b.slug) return a.slug < b.slug ? -1 : 1
    return 0
  })
  const results = scored.slice(0, limit).map(({ updated: _updated, ...entry }) => entry)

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

  const existingNotes = listTopics(project.dir)
  const existingBySlug = new Map(existingNotes.map((n) => [n.slug, n]))
  const nowIso = new Date().toISOString()
  const nowMs = Date.parse(nowIso)

  let slug
  let created
  let existing = null
  if (explicitSlug) {
    existing = existingBySlug.get(explicitSlug) || null
    slug = explicitSlug
    created = !existing
  } else {
    slug = uniqueSlug(autoSlugBase(title), new Set(existingBySlug.keys()))
    created = true
  }

  if (created) {
    const maxNotes = resolveEffectiveMaxNotes(project)
    if (maxNotes > 0) {
      const activeCount = existingNotes.filter((n) => !isExpiredNote(n, nowMs)).length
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

  const updatedNotes = listTopics(project.dir)
  writeIfChanged(
    path.join(project.dir, 'MEMORY.md'),
    renderIndex(updatedNotes, resolveEffectiveMaxNotes(project))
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

function escapeXmlAttr(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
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

function promptBlockGuidance(language, cliPath, projectPath) {
  if (language === 'zh-CN') {
    return [
      '## 开工先查',
      '- 先看上方项目记忆索引（MEMORY.md）；需要查看完整索引时运行：',
      `  node ${cliPath} index --project "${projectPath}"`,
      '- 遇到相关主题，用以下命令读取详情（slug 取自上方的 `slug`）：',
      `  node ${cliPath} read --project "${projectPath}" --slug <slug>`,
      '- 记不清主题或想按关键词查找时，运行：',
      `  node ${cliPath} search --project "${projectPath}" --query "<关键词>"`,
      '- 历史记忆与最新代码冲突时，以代码为准。',
      '',
      '## 收口实时记',
      '- 发 worker_done 前自查一次：仅当本轮产生了「后续 Worker 不知道就会写错代码、踩环境坑或报假 Bug」的长期规则、权威坐标或短期发版技术门禁时，才运行下方命令实时落盘：',
      `  node ${cliPath} save --project "${projectPath}" --title "<标题>" --category <reference|convention|temp> --description "<一句话摘要>" --why "<为什么>" --how "<怎么应用>" [--expires <ISO>]`,
      '- 一条记忆只讲 1 个稳定主题（尽量不超过 500 字）；已有同主题优先复用同名 slug 更新合并，不另开新条。',
      '- 严禁按日期、验收批次或 Lane 打包成大杂烩，也严禁记录具体测试单号（如 OP... / EXP... / FC... / TC-...）、还原时间戳或待修缺陷清单。',
      '- 严禁写入验收战报、/tmp/ 临时待办、瞬时环境状态或密钥；没有就不写。'
    ]
  }
  return [
    '## Check before starting',
    '- Start with the project memory index above (MEMORY.md); to view the full index, run:',
    `  node ${cliPath} index --project "${projectPath}"`,
    '- When a topic looks relevant, read it with:',
    `  node ${cliPath} read --project "${projectPath}" --slug <slug>`,
    '- To look up memories by keyword when the topic is unclear, run:',
    `  node ${cliPath} search --project "${projectPath}" --query "<keywords>"`,
    '- If stored memories conflict with the latest code, follow the code.',
    '',
    '## Record before finishing',
    '- Before sending worker_done, check once: only when this run produced a durable rule, authoritative location, or short-term release gate that a future Worker must know to avoid writing wrong code, hitting environment pitfalls, or reporting false bugs, save it immediately with:',
    `  node ${cliPath} save --project "${projectPath}" --title "<title>" --category <reference|convention|temp> --description "<one line>" --why "<why>" --how "<how>" [--expires <ISO>]`,
    '- Keep one memory to one durable topic (at most ~500 characters); when the topic already exists, update that same slug instead of opening a new note.',
    '- Never bundle by date, acceptance batch, or Lane, and never record test IDs (e.g. OP... / EXP... / FC... / TC-...), restore timestamps, or to-fix defect lists.',
    '- Never write acceptance reports, /tmp/ scratch todos, transient environment state, or secrets; if nothing qualifies, write nothing.'
  ]
}

function cmdPromptBlock(flags) {
  const project = resolveProject(flags)
  const language = resolvePromptLanguage(flags)
  const emptyPlaceholder = language === 'zh-CN' ? '（暂无记忆）' : '(no memories yet)'
  const meta = readProjectMeta(project.dir)
  const name =
    meta && typeof meta.name === 'string' && meta.name
      ? meta.name
      : path.basename(project.projectPath) || safeProjectName(project.projectPath)
  const notes = listTopics(project.dir)
  const nowMs = Date.now()
  const activeCount = notes.filter((n) => !isExpiredNote(n, nowMs)).length

  let indexContent
  if (notes.length === 0) {
    indexContent = emptyPlaceholder
  } else {
    const rendered = stripIndexBoundary(renderIndex(notes, resolveEffectiveMaxNotes(project)))
    indexContent = /^## \[/m.test(rendered) ? rendered : emptyPlaceholder
  }

  const projectPath = path.resolve(project.projectPath)
  const cliPath = path.resolve(project.root, 'bin', 'pmem.mjs')
  const block = [
    `<project-memory-index project="${escapeXmlAttr(name)}" path="${escapeXmlAttr(projectPath)}" notes="${activeCount}">`,
    indexContent,
    '',
    ...promptBlockGuidance(language, cliPath, projectPath),
    '</project-memory-index>'
  ].join('\n')
  process.stdout.write(`${block}\n`)
}

function cmdSweep(flags) {
  const project = resolveProject(flags)
  let nowMs = Date.now()
  if (flags.now !== undefined) {
    const iso = validateIso(flags.now, '--now')
    nowMs = Date.parse(iso)
  }

  const notes = listTopics(project.dir)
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
  const remaining = listTopics(project.dir)
  writeIfChanged(
    path.join(project.dir, 'MEMORY.md'),
    renderIndex(remaining, resolveEffectiveMaxNotes(project))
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
