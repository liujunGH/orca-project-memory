// Tests for the standalone Project Memory CLI helper (scripts/pmem.mjs).
// Uses only node:test + node:assert/strict and spawns the real script in temp dirs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import * as core from './pmem-core.mjs'

const scriptPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'pmem.mjs')

function createEnv(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'pmem-cli-test-'))
  t.after(() => {
    try {
      fs.rmSync(base, { recursive: true, force: true })
    } catch {}
  })
  const root = path.join(base, 'root')
  const home = path.join(base, 'home')
  const project = path.join(base, 'project')
  fs.mkdirSync(home, { recursive: true })
  fs.mkdirSync(project, { recursive: true })
  const env = { ...process.env, ORCA_PROJECT_MEMORY_HOME: root, HOME: home, USERPROFILE: home }
  const run = (args, options = {}) =>
    spawnSync(process.execPath, [scriptPath, ...args], {
      cwd: options.cwd || base,
      encoding: 'utf8',
      env: { ...env, ...(options.env || {}) },
      timeout: 30000,
      windowsHide: true
    })
  return { base, root, home, project, env, run }
}

function assertOk(result) {
  assert.equal(
    result.status,
    0,
    `expected exit 0, got ${result.status}\nstdout: ${result.stdout}\nstderr: ${result.stderr}`
  )
  return result
}

function assertFail(result) {
  assert.equal(
    result.status,
    1,
    `expected exit 1, got ${result.status}\nstdout: ${result.stdout}\nstderr: ${result.stderr}`
  )
  assert.match(result.stderr, /^pmem: /)
  return result
}

function normalizedProject(project) {
  try {
    return fs.realpathSync.native(project)
  } catch {
    return path.resolve(project)
  }
}

function storageDir(root, project) {
  const real = normalizedProject(project)
  const safe =
    path
      .basename(real)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40)
      .replace(/-+$/g, '') || 'project'
  const id = `${safe}-${crypto.createHash('sha256').update(real, 'utf8').digest('hex').slice(0, 8)}`
  return { dir: path.join(root, id), id, real }
}

function saveNote(env, project, opts) {
  const args = [
    'save',
    '--project',
    project,
    '--title',
    opts.title,
    '--category',
    opts.category,
    '--description',
    opts.description ?? 'A one line description',
    '--why',
    opts.why ?? 'Because it matters',
    '--how',
    opts.how ?? 'Follow these steps'
  ]
  if (opts.expires !== undefined) args.push('--expires', opts.expires)
  if (opts.slug !== undefined) args.push('--slug', opts.slug)
  if (opts.source !== undefined) args.push('--source', opts.source)
  if (opts.json) args.push('--json')
  return env.run(args)
}

function git(dir, env, args) {
  return spawnSync('git', args, {
    cwd: dir,
    encoding: 'utf8',
    env: { ...env, GIT_TERMINAL_PROMPT: '0' },
    timeout: 30000,
    windowsHide: true
  })
}

test('save creates project storage, topic markdown, MEMORY.md and a git commit', (t) => {
  const env = createEnv(t)
  const res = saveNote(env, env.project, {
    title: 'Use pnpm for workspace installs',
    category: 'convention',
    description: 'Use pnpm in this repository',
    why: 'The lockfile is pnpm-only',
    how: 'Run pnpm install at the repo root'
  })
  assertOk(res)
  assert.equal(res.stdout.trim(), 'Saved use-pnpm-for-workspace-installs (created)')

  const { dir, id, real } = storageDir(env.root, env.project)
  assert.ok(fs.existsSync(dir))
  assert.equal(path.basename(dir), id)

  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'project.json'), 'utf8'))
  assert.equal(meta.id, id)
  assert.equal(meta.name, path.basename(real))
  assert.equal(meta.path, real)
  assert.deepEqual(meta.worktreePaths, [])
  assert.equal(meta.enabled, false)
  assert.equal(meta.rulesOverride, null)
  assert.equal(meta.scheduleOverride, null)
  assert.equal(meta.modelOverride, null)
  assert.equal(meta.lastConsolidatedAt, null)
  assert.equal(typeof meta.createdAt, 'string')
  assert.equal(typeof meta.updatedAt, 'string')

  const topicPath = path.join(dir, 'topics', 'use-pnpm-for-workspace-installs.md')
  const topic = fs.readFileSync(topicPath, 'utf8')
  assert.ok(topic.startsWith('---\n'))
  assert.match(topic, /^id: "note_[0-9a-f]{12}"$/m)
  assert.match(topic, /^title: "Use pnpm for workspace installs"$/m)
  assert.match(topic, /^category: "convention"$/m)
  assert.match(topic, /^description: "Use pnpm in this repository"$/m)
  assert.match(topic, /^updated: "\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z"$/m)
  assert.match(topic, /^source: "manual"$/m)
  assert.doesNotMatch(topic, /^expiresAt:/m)
  assert.ok(
    topic.includes(
      '\n# Use pnpm for workspace installs\n\n[Current Memory]\nWhy:\nThe lockfile is pnpm-only\n\nHow to apply:\nRun pnpm install at the repo root\n'
    )
  )
  assert.ok(!topic.includes('[Memory History]'))

  const index = fs.readFileSync(path.join(dir, 'MEMORY.md'), 'utf8')
  const indexLines = index.split('\n')
  assert.equal(
    indexLines[0],
    '<!-- project-memory:index:start (auto-generated; do not edit; edit topics/<slug>.md instead) -->'
  )
  assert.equal(indexLines[1], '')
  assert.equal(indexLines[2], '# Project Memory Index')
  assert.equal(indexLines[3], '')
  assert.ok(index.includes('## [convention]'))
  assert.ok(
    index.includes(
      '- **Use pnpm for workspace installs** — `use-pnpm-for-workspace-installs` — Use pnpm in this repository'
    )
  )
  assert.ok(!index.includes('## [reference]'))
  assert.ok(!index.includes('## [temp]'))
  assert.ok(!index.includes('expiresAt'))
  assert.equal(index.trimEnd().split('\n').at(-1), '<!-- project-memory:index:end -->')

  const tempRes = saveNote(env, env.project, {
    title: 'Temporary migration flag',
    category: 'temp',
    description: 'Flag is on during the migration',
    why: 'Migration needs it',
    how: 'Remove once the migration lands',
    expires: '2999-01-01T00:00:00.000Z'
  })
  assertOk(tempRes)
  const index2 = fs.readFileSync(path.join(dir, 'MEMORY.md'), 'utf8')
  assert.ok(index2.includes('## [temp]'))
  assert.ok(
    index2.includes(
      '- **Temporary migration flag** — `temporary-migration-flag` — Flag is on during the migration — expiresAt: 2999-01-01T00:00:00.000Z'
    )
  )
  assert.ok(!index2.includes('## [reference]'))
  assert.ok(index2.includes('## [convention]'))

  const ignorePath = path.join(dir, '.gitignore')
  assert.ok(fs.existsSync(ignorePath))
  assert.match(fs.readFileSync(ignorePath, 'utf8'), /^watermark\.json$/m)

  const log = git(dir, env.env, ['log', '--oneline'])
  assert.equal(log.status, 0, log.stderr)
  const subjects = log.stdout
    .trim()
    .split('\n')
    .map((line) => line.replace(/^[0-9a-f]+ /, ''))
  assert.deepEqual(subjects, [
    'mem: add temporary-migration-flag',
    'mem: add use-pnpm-for-workspace-installs'
  ])
  const author = git(dir, env.env, ['log', '-1', '--format=%an <%ae>'])
  assert.equal(author.stdout.trim(), 'Project Memory <project-memory@local>')
  assert.equal(git(dir, env.env, ['config', 'user.name']).stdout.trim(), 'Project Memory')
  assert.equal(git(dir, env.env, ['config', 'user.email']).stdout.trim(), 'project-memory@local')
  assert.equal(git(dir, env.env, ['config', 'commit.gpgsign']).stdout.trim(), 'false')
  assert.equal(git(dir, env.env, ['status', '--porcelain']).stdout.trim(), '')
})

test('slugs: Chinese titles, English kebab-case and duplicate dedup', (t) => {
  const env = createEnv(t)
  const title = '部署流程说明'
  const expectedHash = crypto
    .createHash('sha256')
    .update(title.normalize('NFKC').trim(), 'utf8')
    .digest('hex')
    .slice(0, 8)
  const chinese = saveNote(env, env.project, { title, category: 'reference' })
  assertOk(chinese)
  assert.equal(chinese.stdout.trim(), `Saved topic-${expectedHash} (created)`)
  const { dir } = storageDir(env.root, env.project)
  assert.ok(fs.existsSync(path.join(dir, 'topics', `topic-${expectedHash}.md`)))

  const english = saveNote(env, env.project, {
    title: '  API Design & Review Guidelines!! ',
    category: 'convention'
  })
  assertOk(english)
  assert.equal(english.stdout.trim(), 'Saved api-design-review-guidelines (created)')

  const dup2 = saveNote(env, env.project, {
    title: 'API Design & Review Guidelines',
    category: 'convention'
  })
  assertOk(dup2)
  assert.equal(dup2.stdout.trim(), 'Saved api-design-review-guidelines-2 (created)')

  const dup3 = saveNote(env, env.project, {
    title: 'API Design & Review Guidelines',
    category: 'convention'
  })
  assertOk(dup3)
  assert.equal(dup3.stdout.trim(), 'Saved api-design-review-guidelines-3 (created)')

  const chineseDup = saveNote(env, env.project, { title, category: 'reference' })
  assertOk(chineseDup)
  assert.equal(chineseDup.stdout.trim(), `Saved topic-${expectedHash}-2 (created)`)

  const bad = saveNote(env, env.project, {
    title: 'Bad slug',
    category: 'reference',
    slug: 'Bad Slug'
  })
  assertFail(bad)
  const traversal = saveNote(env, env.project, {
    title: 'Bad slug',
    category: 'reference',
    slug: '../escape'
  })
  assertFail(traversal)
  assert.ok(!fs.existsSync(path.join(dir, 'topics', 'Bad Slug.md')))
})

test('secret-like values are rejected without writing notes or echoing the secret', (t) => {
  const env = createEnv(t)
  const secrets = [
    'sk-' + 'A1b2C3d4E5f6G7h8I9j0',
    'ghp_' + 'A1b2C3d4E5f6G7h8I9j0K1l2',
    'github_pat_' + 'A'.repeat(24),
    'AKIA' + 'ABCDEFGHIJKLMNOP',
    'Bearer ' + 'abcDEF1234567890._-',
    '-----BEGIN RSA PRIVATE KEY-----',
    'xoxb-' + '1234567890-abcdef',
    'glpat-' + 'AbCdEfGhIjKlMnOp',
    'AIza' + 'SyA1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p'
  ]
  for (const secret of secrets) {
    const res = saveNote(env, env.project, {
      title: 'Leaked credential',
      category: 'reference',
      why: `token: ${secret} end`
    })
    assertFail(res)
    assert.ok(!res.stderr.includes(secret), `stderr must not echo the secret: ${res.stderr}`)
    assert.ok(!res.stdout.includes(secret), 'stdout must not echo the secret')
  }
  const titleSecret = saveNote(env, env.project, {
    title: 'Key sk-' + 'Z'.repeat(20),
    category: 'reference'
  })
  assertFail(titleSecret)
  assert.ok(!titleSecret.stderr.includes('sk-ZZZZ'))
  const howSecret = saveNote(env, env.project, {
    title: 'Clean title',
    category: 'reference',
    how: 'Run with Bearer ' + 'x'.repeat(16)
  })
  assertFail(howSecret)
  assert.ok(!howSecret.stderr.includes('Bearer'))

  assert.equal(fs.existsSync(env.root), false, 'rejected saves must not create the storage root')
  assert.equal(fs.readdirSync(env.project).length, 0, 'rejected saves must not touch the project')

  const ok = saveNote(env, env.project, { title: 'Clean note', category: 'reference' })
  assertOk(ok)
})

test('16384-byte rendered note limit is enforced while merged notes above 3KB save', (t) => {
  const env = createEnv(t)
  const rejected = saveNote(env, env.project, {
    title: 'Oversized note',
    category: 'reference',
    how: 'x'.repeat(20000)
  })
  assertFail(rejected)
  assert.match(rejected.stderr, /16384/)
  assert.match(rejected.stderr, /single-topic notes/)
  assert.match(rejected.stderr, /ticket IDs/)
  assert.equal(fs.existsSync(env.root), false)

  const merged = saveNote(env, env.project, {
    title: 'Merged module note',
    category: 'reference',
    how: 'm'.repeat(5000)
  })
  assertOk(merged)
  const { dir } = storageDir(env.root, env.project)
  const mergedBytes = fs.statSync(path.join(dir, 'topics', 'merged-module-note.md')).size
  assert.ok(mergedBytes > 3072, `expected > 3072 bytes, got ${mergedBytes}`)
  assert.ok(mergedBytes <= 16384, `expected <= 16384 bytes, got ${mergedBytes}`)

  const accepted = saveNote(env, env.project, {
    title: 'Fits fine',
    category: 'reference',
    how: 'y'.repeat(2000)
  })
  assertOk(accepted)
  const bytes = fs.statSync(path.join(dir, 'topics', 'fits-fine.md')).size
  assert.ok(bytes <= 16384, `expected <= 16384 bytes, got ${bytes}`)
})

test('updating a slug keeps the id, folds old memory into history and keeps at most 3 entries', (t) => {
  const env = createEnv(t)
  const base = {
    title: 'Deploy notes',
    category: 'convention',
    description: 'Deploy steps',
    slug: 'deploy-notes'
  }
  const first = saveNote(env, env.project, {
    ...base,
    source: 'auto',
    why: 'WHY_ONE_MARKER',
    how: 'HOW_ONE_MARKER'
  })
  assertOk(first)
  assert.equal(first.stdout.trim(), 'Saved deploy-notes (created)')
  const { dir } = storageDir(env.root, env.project)
  const topicPath = path.join(dir, 'topics', 'deploy-notes.md')
  const readTopic = () => fs.readFileSync(topicPath, 'utf8')
  const firstText = readTopic()
  const firstId = /^id: "([^"]+)"$/m.exec(firstText)[1]
  const firstUpdated = /^updated: "([^"]+)"$/m.exec(firstText)[1]
  assert.match(firstText, /^source: "auto"$/m)

  // Unchanged why/how: no history entry, source preserved, id kept.
  const same = saveNote(env, env.project, {
    ...base,
    why: 'WHY_ONE_MARKER',
    how: 'HOW_ONE_MARKER'
  })
  assertOk(same)
  assert.equal(same.stdout.trim(), 'Saved deploy-notes (updated)')
  const sameText = readTopic()
  assert.equal(/^id: "([^"]+)"$/m.exec(sameText)[1], firstId)
  assert.match(sameText, /^source: "auto"$/m)
  assert.ok(!sameText.includes('[Memory History]'))
  const previousUpdated = /^updated: "([^"]+)"$/m.exec(sameText)[1]
  assert.ok(previousUpdated >= firstUpdated)

  // Changed why/how folds the previous current memory with its original updated timestamp.
  const second = saveNote(env, env.project, {
    ...base,
    why: 'WHY_TWO_MARKER',
    how: 'HOW_TWO_MARKER'
  })
  assertOk(second)
  const secondText = readTopic()
  assert.equal(/^id: "([^"]+)"$/m.exec(secondText)[1], firstId)
  assert.match(secondText, /^source: "auto"$/m)
  assert.ok(secondText.includes('[Memory History]'))
  assert.ok(
    secondText.includes(
      `### ${previousUpdated}\nWhy:\nWHY_ONE_MARKER\n\nHow to apply:\nHOW_ONE_MARKER`
    )
  )
  assert.ok(
    secondText.includes(
      '[Current Memory]\nWhy:\nWHY_TWO_MARKER\n\nHow to apply:\nHOW_TWO_MARKER'
    )
  )
  assert.equal((secondText.match(/^### /gm) || []).length, 1)

  // Explicit --source overrides the preserved source.
  const third = saveNote(env, env.project, {
    ...base,
    why: 'WHY_THREE_MARKER',
    how: 'HOW_THREE_MARKER',
    source: 'manual'
  })
  assertOk(third)
  assert.match(readTopic(), /^source: "manual"$/m)

  for (const [why, how] of [
    ['WHY_FOUR_MARKER', 'HOW_FOUR_MARKER'],
    ['WHY_FIVE_MARKER', 'HOW_FIVE_MARKER']
  ]) {
    const res = saveNote(env, env.project, { ...base, why, how })
    assertOk(res)
  }
  const finalText = readTopic()
  assert.equal((finalText.match(/^### /gm) || []).length, 3)
  const idxCurrent = finalText.indexOf('WHY_FIVE_MARKER')
  const idxFour = finalText.indexOf('WHY_FOUR_MARKER')
  const idxThree = finalText.indexOf('WHY_THREE_MARKER')
  const idxTwo = finalText.indexOf('WHY_TWO_MARKER')
  assert.ok(idxCurrent > -1 && idxFour > -1 && idxThree > -1 && idxTwo > -1)
  assert.ok(idxCurrent < idxFour && idxFour < idxThree && idxThree < idxTwo, 'history must be newest first')
  assert.ok(!finalText.includes('WHY_ONE_MARKER'), 'oldest history entry should be dropped')

  // Another unchanged update does not grow or shift history.
  const unchangedAgain = saveNote(env, env.project, {
    ...base,
    why: 'WHY_FIVE_MARKER',
    how: 'HOW_FIVE_MARKER'
  })
  assertOk(unchangedAgain)
  assert.equal((readTopic().match(/^### /gm) || []).length, 3)

  const jsonCreate = saveNote(env, env.project, {
    title: 'JSON result note',
    category: 'reference',
    json: true
  })
  assertOk(jsonCreate)
  const payload = JSON.parse(jsonCreate.stdout)
  assert.equal(payload.ok, true)
  assert.equal(payload.slug, 'json-result-note')
  assert.equal(payload.created, true)
  assert.match(payload.id, /^note_[0-9a-f]{12}$/)
  assert.match(payload.commit, /^[0-9a-f]{40}$/)
  assert.equal(payload.path, path.join(dir, 'topics', 'json-result-note.md'))
  assert.equal(payload.projectId, path.basename(dir))
})

test('sweep removes expired temp notes, keeps others, rebuilds the index and commits', (t) => {
  const env = createEnv(t)
  assertOk(
    saveNote(env, env.project, {
      title: 'Expired temp flag',
      category: 'temp',
      description: 'Old flag',
      why: 'Temporary',
      how: 'Remove it',
      expires: '2020-01-01T00:00:00.000Z'
    })
  )
  assertOk(
    saveNote(env, env.project, {
      title: 'Future temp flag',
      category: 'temp',
      description: 'Future flag',
      why: 'Temporary soon',
      how: 'Remove later',
      expires: '2999-01-01T00:00:00.000Z'
    })
  )
  assertOk(
    saveNote(env, env.project, {
      title: 'Stable fact',
      category: 'reference',
      description: 'Always true',
      why: 'Important',
      how: 'Remember it'
    })
  )
  const { dir } = storageDir(env.root, env.project)
  const topicsDir = path.join(dir, 'topics')
  assert.ok(fs.existsSync(path.join(topicsDir, 'expired-temp-flag.md')))
  assert.ok(fs.existsSync(path.join(topicsDir, 'future-temp-flag.md')))
  assert.ok(fs.existsSync(path.join(topicsDir, 'stable-fact.md')))

  const badNow = env.run(['sweep', '--project', env.project, '--now', 'not-a-date'])
  assertFail(badNow)
  assert.ok(fs.existsSync(path.join(topicsDir, 'expired-temp-flag.md')))

  const swept = env.run([
    'sweep',
    '--project',
    env.project,
    '--now',
    '2026-01-01T00:00:00.000Z',
    '--json'
  ])
  assertOk(swept)
  const payload = JSON.parse(swept.stdout)
  assert.equal(payload.ok, true)
  assert.deepEqual(payload.removed, ['expired-temp-flag'])
  assert.match(payload.commit, /^[0-9a-f]{40}$/)
  assert.equal(fs.existsSync(path.join(topicsDir, 'expired-temp-flag.md')), false)
  assert.ok(fs.existsSync(path.join(topicsDir, 'future-temp-flag.md')))
  assert.ok(fs.existsSync(path.join(topicsDir, 'stable-fact.md')))

  const index = fs.readFileSync(path.join(dir, 'MEMORY.md'), 'utf8')
  assert.ok(!index.includes('Expired temp flag'))
  assert.ok(index.includes('Future temp flag'))
  assert.ok(index.includes('Stable fact'))
  assert.ok(index.includes('## [reference]'))
  assert.ok(index.includes('## [temp]'))
  assert.equal(
    git(dir, env.env, ['log', '-1', '--format=%s']).stdout.trim(),
    'mem: expire expired-temp-flag'
  )
  assert.equal(git(dir, env.env, ['rev-parse', 'HEAD']).stdout.trim(), payload.commit)
  assert.equal(git(dir, env.env, ['status', '--porcelain']).stdout.trim(), '')

  const commitCount = git(dir, env.env, ['rev-list', '--count', 'HEAD']).stdout.trim()

  const none = env.run(['sweep', '--project', env.project])
  assertOk(none)
  assert.equal(none.stdout.trim(), 'No expired memories.')
  const noneJson = env.run(['sweep', '--project', env.project, '--json'])
  assertOk(noneJson)
  assert.deepEqual(JSON.parse(noneJson.stdout), { ok: true, removed: [], commit: null })
  assert.equal(git(dir, env.env, ['rev-list', '--count', 'HEAD']).stdout.trim(), commitCount)
})

test('read, index and prompt-block work for saved and unknown projects', (t) => {
  const env = createEnv(t)
  const saved = saveNote(env, env.project, {
    title: 'Use "strict" mode',
    category: 'reference',
    description: 'Compiler runs in strict mode',
    why: 'Catches unsafe code early',
    how: 'Keep "strict": true in tsconfig.json'
  })
  assertOk(saved)
  const { dir, id, real } = storageDir(env.root, env.project)
  const slug = 'use-strict-mode'
  const topicPath = path.join(dir, 'topics', `${slug}.md`)

  const raw = env.run(['read', '--project', env.project, '--slug', slug])
  assertOk(raw)
  assert.equal(raw.stdout, fs.readFileSync(topicPath, 'utf8'))

  const json = env.run(['read', '--project', env.project, '--slug', slug, '--json'])
  assertOk(json)
  const payload = JSON.parse(json.stdout)
  assert.equal(payload.found, true)
  assert.equal(payload.slug, slug)
  assert.equal(payload.note.title, 'Use "strict" mode')
  assert.equal(payload.note.category, 'reference')
  assert.equal(payload.note.description, 'Compiler runs in strict mode')
  assert.match(payload.note.updated, /^\d{4}-\d{2}-\d{2}T/)
  assert.equal(payload.note.expiresAt, null)
  assert.equal(payload.note.source, 'manual')
  assert.equal(payload.note.why, 'Catches unsafe code early')
  assert.equal(payload.note.how, 'Keep "strict": true in tsconfig.json')
  assert.match(payload.note.id, /^note_[0-9a-f]{12}$/)
  assert.ok(payload.note.content.includes('[Current Memory]'))
  assert.ok(payload.note.content.includes('title: "Use \\"strict\\" mode"'))

  const missing = env.run(['read', '--project', env.project, '--slug', 'does-not-exist'])
  assertFail(missing)
  assert.match(missing.stderr, /not found/)
  const missingJson = env.run([
    'read',
    '--project',
    env.project,
    '--slug',
    'does-not-exist',
    '--json'
  ])
  assertFail(missingJson)
  assert.equal(JSON.parse(missingJson.stdout).found, false)
  assertFail(env.run(['read', '--project', env.project, '--slug', '../project']))
  assertFail(env.run(['read', '--project', env.project, '--slug', 'UPPER']))

  const indexText = fs.readFileSync(path.join(dir, 'MEMORY.md'), 'utf8')
  const idx = env.run(['index', '--project', env.project])
  assertOk(idx)
  assert.equal(idx.stdout, indexText)
  const idxJson = env.run(['index', '--project', env.project, '--json'])
  assertOk(idxJson)
  const idxPayload = JSON.parse(idxJson.stdout)
  assert.equal(idxPayload.projectId, id)
  assert.equal(idxPayload.projectPath, real)
  assert.equal(idxPayload.exists, true)
  assert.equal(idxPayload.noteCount, 1)
  assert.equal(idxPayload.index, indexText)

  const prompt = env.run(['prompt-block', '--project', env.project, '--lang', 'en'])
  assertOk(prompt)
  assert.match(prompt.stdout, /^<project-memory-index project="[^"]+" path="[^"]+" notes="1">\n/)
  assert.ok(prompt.stdout.includes('# Project Memory Index'))
  assert.ok(prompt.stdout.includes('## [reference]'))
  assert.ok(prompt.stdout.includes('use-strict-mode'))
  const cliPath = path.join(env.root, 'bin', 'pmem.mjs')
  assert.ok(prompt.stdout.includes('## Check before starting'))
  assert.ok(prompt.stdout.includes('## Record before finishing'))
  assert.ok(prompt.stdout.includes(`  node ${cliPath} index --project "${real}"`))
  assert.ok(prompt.stdout.includes(`  node ${cliPath} read --project "${real}" --slug <slug>`))
  assert.ok(prompt.stdout.includes(`  node ${cliPath} search --project "${real}" --query "<keywords>"`))
  assert.ok(
    prompt.stdout.includes(
      `  node ${cliPath} save --project "${real}" --title "<title>" --category <reference|convention|temp> --description "<one line>" --why "<why>" --how "<how>" [--expires <ISO>]`
    )
  )
  assert.ok(prompt.stdout.includes('- If stored memories conflict with the latest code, follow the code.'))
  assert.ok(
    prompt.stdout.includes(
      '- Never write acceptance reports, /tmp/ scratch todos, transient environment state, or secrets; if nothing qualifies, write nothing.'
    )
  )
  assert.ok(
    prompt.stdout.includes(
      '- Keep one memory to one durable topic (at most ~500 characters); when the topic already exists, update that same slug instead of opening a new note.'
    )
  )
  assert.ok(
    prompt.stdout.includes(
      '- Never bundle by date, acceptance batch, or Lane, and never record test IDs (e.g. OP... / EXP... / FC... / TC-...), restore timestamps, or to-fix defect lists.'
    )
  )
  assert.ok(!prompt.stdout.includes('project-memory:index:start'))
  assert.ok(!prompt.stdout.includes('project-memory:index:end'))
  assert.ok(!prompt.stdout.includes('## 开工先查'))
  assert.equal(prompt.stdout.trimEnd().split('\n').at(-1), '</project-memory-index>')

  // Expired temp notes are excluded from the active count attribute.
  assertOk(
    saveNote(env, env.project, {
      title: 'Old temp flag',
      category: 'temp',
      description: 'Old flag',
      why: 'Temporary',
      how: 'Remove it',
      expires: '2020-01-01T00:00:00.000Z'
    })
  )
  const promptExpired = env.run(['prompt-block', '--project', env.project, '--lang', 'en'])
  assertOk(promptExpired)
  assert.match(promptExpired.stdout.split('\n')[0], /notes="1"/)

  // Unknown project: no files created by prompt-block / index / read.
  const unknownProject = path.join(env.base, 'unknown-project')
  fs.mkdirSync(unknownProject)
  const unknownStorage = storageDir(env.root, unknownProject)
  const emptyPrompt = env.run(['prompt-block', '--project', unknownProject, '--lang', 'en'])
  assertOk(emptyPrompt)
  assert.ok(emptyPrompt.stdout.includes('notes="0"'))
  assert.ok(emptyPrompt.stdout.includes('\n(no memories yet)\n'))
  const emptyPromptZh = env.run(['prompt-block', '--project', unknownProject, '--lang', 'zh-CN'])
  assertOk(emptyPromptZh)
  assert.ok(emptyPromptZh.stdout.includes('\n（暂无记忆）\n'))
  assert.equal(fs.existsSync(unknownStorage.dir), false)

  const unknownIndex = env.run(['index', '--project', unknownProject, '--json'])
  assertOk(unknownIndex)
  const unknownPayload = JSON.parse(unknownIndex.stdout)
  assert.equal(unknownPayload.exists, false)
  assert.equal(unknownPayload.noteCount, 0)
  assert.ok(unknownPayload.index.includes('_No memories yet._'))
  assert.match(unknownIndex.stderr, /no stored project memory/)
  assert.equal(fs.existsSync(unknownStorage.dir), false)

  const unknownIndexText = env.run(['index', '--project', unknownProject])
  assertOk(unknownIndexText)
  assert.ok(unknownIndexText.stdout.includes('_No memories yet._'))
  assert.match(unknownIndexText.stderr, /no stored project memory/)
  assert.equal(fs.existsSync(unknownStorage.dir), false)

  const missingUnknown = env.run(['read', '--project', unknownProject, '--slug', 'nope'])
  assertFail(missingUnknown)
  assert.equal(fs.existsSync(unknownStorage.dir), false)
})

test('prompt-block XML-escapes attributes only', (t) => {
  const env = createEnv(t)
  const special = path.join(env.base, 'R&D <labs>')
  fs.mkdirSync(special)
  assertOk(
    saveNote(env, special, {
      title: 'Special path note',
      category: 'reference'
    })
  )
  const { real } = storageDir(env.root, special)
  const res = env.run(['prompt-block', '--project', special, '--lang', 'en'])
  assertOk(res)
  const firstLine = res.stdout.split('\n')[0]
  assert.ok(firstLine.includes('project="R&amp;D &lt;labs&gt;"'), firstLine)
  const escapedPath = real
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
  assert.ok(firstLine.includes(`path="${escapedPath}"`), firstLine)
  assert.ok(res.stdout.includes(`--project "${real}"`), 'command lines must keep the raw path')
})

test('prompt-block outputs Simplified Chinese or English via --lang and LANG auto detection', (t) => {
  const env = createEnv(t)
  const cliPath = path.join(env.root, 'bin', 'pmem.mjs')
  const saved = saveNote(env, env.project, {
    title: 'SQL execution boundary',
    category: 'convention',
    description: 'SQL runs only in the execution layer',
    why: 'Avoid cross-layer injection',
    how: 'Call the execution service from mappers'
  })
  assertOk(saved)
  const { real } = storageDir(env.root, env.project)
  const zh = env.run(['prompt-block', '--project', env.project, '--lang', 'zh-CN'], {
    env: { LC_ALL: '', LC_MESSAGES: '', LANGUAGE: '', LANG: 'en_US.UTF-8', ORCA_LOCALE: '' }
  })
  assertOk(zh)
  assert.match(zh.stdout, /^<project-memory-index project="[^"]+" path="[^"]+" notes="1">\n/)
  assert.ok(zh.stdout.includes('# Project Memory Index'))
  assert.ok(zh.stdout.includes('`sql-execution-boundary`'))
  assert.ok(zh.stdout.includes('## 开工先查'))
  assert.ok(zh.stdout.includes(`  node ${cliPath} index --project "${real}"`))
  assert.ok(zh.stdout.includes(`  node ${cliPath} read --project "${real}" --slug <slug>`))
  assert.ok(zh.stdout.includes(`  node ${cliPath} search --project "${real}" --query "<关键词>"`))
  assert.ok(zh.stdout.includes('- 历史记忆与最新代码冲突时，以代码为准。'))
  assert.ok(zh.stdout.includes('## 收口实时记'))
  assert.ok(zh.stdout.includes('发 worker_done 前自查一次'))
  assert.ok(
    zh.stdout.includes(
      `  node ${cliPath} save --project "${real}" --title "<标题>" --category <reference|convention|temp> --description "<一句话摘要>" --why "<为什么>" --how "<怎么应用>" [--expires <ISO>]`
    )
  )
  assert.ok(zh.stdout.includes('- 严禁写入验收战报、/tmp/ 临时待办、瞬时环境状态或密钥；没有就不写。'))
  assert.ok(
    zh.stdout.includes(
      '- 一条记忆只讲 1 个稳定主题（尽量不超过 500 字）；已有同主题优先复用同名 slug 更新合并，不另开新条。'
    )
  )
  assert.ok(
    zh.stdout.includes(
      '- 严禁按日期、验收批次或 Lane 打包成大杂烩，也严禁记录具体测试单号（如 OP... / EXP... / FC... / TC-...）、还原时间戳或待修缺陷清单。'
    )
  )
  assert.ok(!zh.stdout.includes('Check before starting'))
  assert.equal(zh.stdout.trimEnd().split('\n').at(-1), '</project-memory-index>')

  const en = env.run(['prompt-block', '--project', env.project, '--lang=en'], {
    env: { LC_ALL: '', LC_MESSAGES: '', LANGUAGE: '', LANG: 'zh_CN.UTF-8', ORCA_LOCALE: '' }
  })
  assertOk(en)
  assert.ok(en.stdout.includes('## Check before starting'))
  assert.ok(en.stdout.includes('## Record before finishing'))
  assert.ok(en.stdout.includes('follow the code'))
  assert.ok(en.stdout.includes('one durable topic (at most ~500 characters)'))
  assert.ok(en.stdout.includes('Never bundle by date, acceptance batch, or Lane'))
  assert.ok(!en.stdout.includes('## 开工先查'))

  const autoZh = env.run(['prompt-block', '--project', env.project], {
    env: { LC_ALL: '', LC_MESSAGES: '', LANGUAGE: '', LANG: 'zh_CN.UTF-8', ORCA_LOCALE: '' }
  })
  assertOk(autoZh)
  assert.ok(autoZh.stdout.includes('## 开工先查'))
  assert.ok(autoZh.stdout.includes('- 历史记忆与最新代码冲突时，以代码为准。'))

  const autoEn = env.run(['prompt-block', '--project', env.project], {
    env: { LC_ALL: '', LC_MESSAGES: '', LANGUAGE: '', LANG: 'en_US.UTF-8', ORCA_LOCALE: '' }
  })
  assertOk(autoEn)
  assert.ok(autoEn.stdout.includes('## Check before starting'))
  assert.ok(autoEn.stdout.includes('## Record before finishing'))

  const invalid = env.run(['prompt-block', '--project', env.project, '--lang', 'fr'])
  assertFail(invalid)
  assert.match(invalid.stderr, /invalid --lang value/)
})

test('prompt-block expands ~ paths and prints resolved absolute command paths', (t) => {
  const env = createEnv(t)
  const homeProject = path.join(env.home, 'tilde-project')
  fs.mkdirSync(homeProject, { recursive: true })
  const real = normalizedProject(homeProject)
  const cliPath = path.join(path.resolve(env.root), 'bin', 'pmem.mjs')
  const res = env.run(['prompt-block', '--project', '~/tilde-project', '--lang', 'en'], {
    env: { HOME: env.home, USERPROFILE: env.home }
  })
  assertOk(res)
  assert.ok(path.isAbsolute(cliPath))
  assert.ok(path.isAbsolute(real))
  assert.ok(res.stdout.includes(`  node ${cliPath} index --project "${real}"`), res.stdout)
  assert.ok(res.stdout.includes(`  node ${cliPath} read --project "${real}" --slug <slug>`), res.stdout)
  assert.ok(
    res.stdout.includes(
      `  node ${cliPath} save --project "${real}" --title "<title>"`
    ),
    res.stdout
  )
  assert.equal(res.stdout.includes('~/'), false)

  const rootRes = env.run(
    ['prompt-block', '--project', '~/tilde-project', '--lang', 'zh-CN'],
    {
      env: {
        HOME: env.home,
        USERPROFILE: env.home,
        ORCA_PROJECT_MEMORY_HOME: '~/custom-memory-root'
      }
    }
  )
  assertOk(rootRes)
  const tildeCli = path.join(path.resolve(env.home), 'custom-memory-root', 'bin', 'pmem.mjs')
  assert.ok(rootRes.stdout.includes(`  node ${tildeCli} index --project "${real}"`), rootRes.stdout)
  assert.equal(rootRes.stdout.includes('~/'), false)
})

test('50 active-note limit blocks new notes but allows updates; expired temp notes do not count', (t) => {
  const env = createEnv(t)
  fs.mkdirSync(env.root, { recursive: true })
  fs.writeFileSync(
    path.join(env.root, 'config.json'),
    JSON.stringify({ version: 1, maxNotes: 50 })
  )
  assertOk(
    saveNote(env, env.project, {
      title: 'Note 1',
      category: 'reference',
      description: 'Note one',
      why: 'Why one',
      how: 'How one'
    })
  )
  const { dir } = storageDir(env.root, env.project)
  const topicsDir = path.join(dir, 'topics')
  const makeTopic = (n, category = 'reference', expiresAt = null) => `---
id: "note_${String(n).padStart(12, '0')}"
title: "Note ${n}"
category: "${category}"
description: "Direct note ${n}"
updated: "2026-01-01T00:00:${String(n % 60).padStart(2, '0')}.000Z"
${expiresAt ? `expiresAt: "${expiresAt}"\n` : ''}source: "manual"
---

# Note ${n}

[Current Memory]
Why:
Direct why ${n}

How to apply:
Direct how ${n}
`
  for (let n = 2; n <= 50; n++) {
    fs.writeFileSync(path.join(topicsDir, `note-${n}.md`), makeTopic(n))
  }
  assert.equal(
    fs.readdirSync(topicsDir).filter((name) => name.endsWith('.md')).length,
    50
  )

  const blocked = saveNote(env, env.project, {
    title: 'Overflow note',
    category: 'reference'
  })
  assertFail(blocked)
  assert.match(blocked.stderr, /50/)
  assert.ok(!fs.existsSync(path.join(topicsDir, 'overflow-note.md')))

  const update = saveNote(env, env.project, {
    title: 'Note 1',
    category: 'reference',
    description: 'Updated note one',
    why: 'Updated why',
    how: 'Updated how',
    slug: 'note-1'
  })
  assertOk(update)
  assert.equal(update.stdout.trim(), 'Saved note-1 (updated)')
  assert.ok(fs.existsSync(path.join(topicsDir, 'note-1.md')))

  // Drop one active note and add an expired temp note: active count stays 49, so creation works.
  fs.unlinkSync(path.join(topicsDir, 'note-2.md'))
  fs.writeFileSync(
    path.join(topicsDir, 'old-temp.md'),
    makeTopic(60, 'temp', '2020-01-01T00:00:00.000Z')
  )
  const allowed = saveNote(env, env.project, {
    title: 'Fresh note',
    category: 'convention'
  })
  assertOk(allowed)
  assert.equal(allowed.stdout.trim(), 'Saved fresh-note (created)')
  assert.ok(fs.existsSync(path.join(topicsDir, 'fresh-note.md')))

  const indexText = fs.readFileSync(path.join(dir, 'MEMORY.md'), 'utf8')
  const entries = indexText.split('\n').filter((line) => line.startsWith('- **'))
  assert.ok(entries.length > 0)
  assert.ok(entries.length <= 50, `index must have at most 50 entries, got ${entries.length}`)
})

test('default maxNotes 0 allows saving the 51st memory; legacy config without maxNotes is unlimited', (t) => {
  const env = createEnv(t)
  fs.mkdirSync(env.root, { recursive: true })
  fs.writeFileSync(
    path.join(env.root, 'config.json'),
    JSON.stringify({ version: 1, extractionRules: 'legacy rules without maxNotes' })
  )
  assertOk(
    saveNote(env, env.project, {
      title: 'Note 1',
      category: 'reference',
      description: 'Note one',
      why: 'Why one',
      how: 'How one'
    })
  )
  const { dir } = storageDir(env.root, env.project)
  const topicsDir = path.join(dir, 'topics')
  const makeTopic = (n) => `---
id: "note_${String(n).padStart(12, '0')}"
title: "Note ${n}"
category: "reference"
description: "Direct note ${n}"
updated: "2026-01-01T00:00:${String(n % 60).padStart(2, '0')}.000Z"
source: "manual"
---

# Note ${n}

[Current Memory]
Why:
Direct why ${n}

How to apply:
Direct how ${n}
`
  for (let n = 2; n <= 50; n++) {
    fs.writeFileSync(path.join(topicsDir, `note-${n}.md`), makeTopic(n))
  }
  assert.equal(
    fs.readdirSync(topicsDir).filter((name) => name.endsWith('.md')).length,
    50
  )

  const saved = saveNote(env, env.project, {
    title: 'Note 51',
    category: 'reference',
    description: 'Fifty-first note',
    why: 'Unlimited by default',
    how: 'Save without a hard cap'
  })
  assertOk(saved)
  assert.equal(saved.stdout.trim(), 'Saved note-51 (created)')
  assert.equal(
    fs.readdirSync(topicsDir).filter((name) => name.endsWith('.md')).length,
    51
  )
  const storedIndex = fs.readFileSync(path.join(dir, 'MEMORY.md'), 'utf8')
  assert.equal(storedIndex.split('\n').filter((line) => line.startsWith('- **')).length, 51)
})

test('project.json maxNotes overrides config.json maxNotes in pmem saves', (t) => {
  const env = createEnv(t)
  fs.mkdirSync(env.root, { recursive: true })
  fs.writeFileSync(
    path.join(env.root, 'config.json'),
    JSON.stringify({ version: 1, maxNotes: 50 })
  )
  assertOk(
    saveNote(env, env.project, {
      title: 'Note 1',
      category: 'reference',
      description: 'Note one',
      why: 'Why one',
      how: 'How one'
    })
  )
  const { dir } = storageDir(env.root, env.project)
  const topicsDir = path.join(dir, 'topics')
  const makeTopic = (n) => `---
id: "note_${String(n).padStart(12, '0')}"
title: "Note ${n}"
category: "reference"
description: "Direct note ${n}"
updated: "2026-01-01T00:00:${String(n % 60).padStart(2, '0')}.000Z"
source: "manual"
---

# Note ${n}

[Current Memory]
Why:
Direct why ${n}

How to apply:
Direct how ${n}
`
  for (let n = 2; n <= 50; n++) {
    fs.writeFileSync(path.join(topicsDir, `note-${n}.md`), makeTopic(n))
  }

  const blocked = saveNote(env, env.project, { title: 'Blocked By Global', category: 'reference' })
  assertFail(blocked)
  assert.match(blocked.stderr, /50 active memories/)

  const metaPath = path.join(dir, 'project.json')
  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'))
  meta.maxNotes = 0
  fs.writeFileSync(metaPath, `${JSON.stringify(meta, null, 2)}\n`)

  const allowed = saveNote(env, env.project, { title: 'Allowed By Override', category: 'reference' })
  assertOk(allowed)
  assert.equal(allowed.stdout.trim(), 'Saved allowed-by-override (created)')
  assert.equal(
    fs.readdirSync(topicsDir).filter((name) => name.endsWith('.md')).length,
    51
  )

  meta.maxNotes = 20
  fs.writeFileSync(metaPath, `${JSON.stringify(meta, null, 2)}\n`)
  const blockedByOverride = saveNote(env, env.project, { title: 'Blocked By Override', category: 'reference' })
  assertFail(blockedByOverride)
  assert.match(blockedByOverride.stderr, /20 active memories/)
})

test('index and list render all 60 active notes when maxNotes is unlimited', (t) => {
  const env = createEnv(t)
  assertOk(
    saveNote(env, env.project, {
      title: 'Seed note',
      category: 'reference',
      description: 'Seed note',
      why: 'Seed why',
      how: 'Seed how'
    })
  )
  const { dir } = storageDir(env.root, env.project)
  const topicsDir = path.join(dir, 'topics')
  const makeTopic = (n) => `---
id: "note_${String(n).padStart(12, '0')}"
title: "Note ${n}"
category: "reference"
description: "Direct note ${n}"
updated: "2026-01-01T00:00:${String(n % 60).padStart(2, '0')}.000Z"
source: "manual"
---

# Note ${n}

[Current Memory]
Why:
Direct why ${n}

How to apply:
Direct how ${n}
`
  for (let n = 2; n <= 60; n++) {
    fs.writeFileSync(path.join(topicsDir, `note-${n}.md`), makeTopic(n))
  }

  const index = env.run(['index', '--project', env.project])
  assertOk(index)
  const entries = index.stdout.split('\n').filter((line) => line.startsWith('- **'))
  assert.equal(entries.length, 60)
  assert.ok(index.stdout.includes('`note-60`'))
  assert.ok(index.stdout.includes('`seed-note`'))
  assert.ok(!index.stdout.includes('Showing'))

  const list = env.run(['list', '--project', env.project])
  assertOk(list)
  assert.equal(list.stdout, index.stdout)

  assertOk(
    saveNote(env, env.project, {
      title: 'After cap removal',
      category: 'convention',
      description: 'Written past the old 50-entry cap',
      why: 'Index must list every active note',
      how: 'Rebuild MEMORY.md with all entries'
    })
  )
  const stored = fs.readFileSync(path.join(dir, 'MEMORY.md'), 'utf8')
  const storedEntries = stored.split('\n').filter((line) => line.startsWith('- **'))
  assert.equal(storedEntries.length, 61)
  assert.ok(stored.includes('`after-cap-removal`'))
})

test('index respects maxNotes and appends a total + search hint when notes overflow', (t) => {
  const env = createEnv(t)
  fs.mkdirSync(env.root, { recursive: true })
  fs.writeFileSync(path.join(env.root, 'config.json'), JSON.stringify({ version: 1, maxNotes: 20 }))
  assertOk(
    saveNote(env, env.project, {
      title: 'Seed note',
      category: 'reference',
      description: 'Seed note',
      why: 'Seed why',
      how: 'Seed how'
    })
  )
  const { dir } = storageDir(env.root, env.project)
  const topicsDir = path.join(dir, 'topics')
  const makeTopic = (n) => `---
id: "note_${String(n).padStart(12, '0')}"
title: "Note ${n}"
category: "reference"
description: "Direct note ${n}"
updated: "2026-01-01T00:00:${String(n % 60).padStart(2, '0')}.000Z"
source: "manual"
---

# Note ${n}

[Current Memory]
Why:
Direct why ${n}

How to apply:
Direct how ${n}
`
  for (let n = 2; n <= 25; n++) {
    fs.writeFileSync(path.join(topicsDir, `note-${n}.md`), makeTopic(n))
  }

  const index = env.run(['index', '--project', env.project])
  assertOk(index)
  const entries = index.stdout.split('\n').filter((line) => line.startsWith('- **'))
  assert.equal(entries.length, 20)
  assert.ok(index.stdout.includes('_Showing 20 of 25 memories (maxNotes=20).'))
  assert.match(index.stdout, /pmem search --project <path> --query "<keywords>"/)
  assert.ok(
    index.stdout.indexOf('Showing 20 of 25') < index.stdout.indexOf('<!-- project-memory:index:end -->')
  )
})

test('read accepts a positional slug and list aliases index', (t) => {
  const env = createEnv(t)
  assertOk(
    saveNote(env, env.project, {
      title: 'Positional read note',
      category: 'reference',
      description: 'Read by positional slug',
      why: 'Avoid missing --slug friction',
      how: 'Run pmem read <slug>'
    })
  )
  const { dir } = storageDir(env.root, env.project)
  const slug = 'positional-read-note'
  const expected = fs.readFileSync(path.join(dir, 'topics', `${slug}.md`), 'utf8')

  const positional = env.run(['read', slug, '--project', env.project])
  assertOk(positional)
  assert.equal(positional.stdout, expected)

  const positionalJson = env.run(['read', slug, '--project', env.project, '--json'])
  assertOk(positionalJson)
  const payload = JSON.parse(positionalJson.stdout)
  assert.equal(payload.found, true)
  assert.equal(payload.slug, slug)

  const fromCwd = env.run(['read', slug], { cwd: env.project })
  assertOk(fromCwd)
  assert.equal(fromCwd.stdout, expected)

  const conflicting = env.run(['read', slug, '--project', env.project, '--slug', 'other-slug'])
  assertFail(conflicting)
  assert.match(conflicting.stderr, /unexpected argument/)

  const list = env.run(['list', '--project', env.project])
  assertOk(list)
  const index = env.run(['index', '--project', env.project])
  assertOk(index)
  assert.equal(list.stdout, index.stdout)

  const listJson = env.run(['list', '--project', env.project, '--json'])
  assertOk(listJson)
  assert.equal(JSON.parse(listJson.stdout).noteCount, 1)
})

test('search supports bilingual multi-word queries, weighting, --json and no-hit boundaries', (t) => {
  const env = createEnv(t)
  assertOk(
    saveNote(env, env.project, {
      title: 'SQL 执行边界与跨库查询限制',
      slug: 'sql-execution-boundary',
      category: 'convention',
      description: 'Mapper 禁止跨库查询，统一走 execution 层。',
      why: '跨库查询会绕过租户隔离并拖慢连接池',
      how: '在 execution 层组合查询，Mapper 仅做单表映射'
    })
  )
  assertOk(
    saveNote(env, env.project, {
      title: '退款统计归属原支付时间',
      slug: 'refund-payment-time',
      category: 'convention',
      description: '报表按原支付订单时间归属退款，不按退款成功时间统计。',
      why: '避免跨期退款记到错误账期',
      how: '所有退款聚合使用 paid_at 作为归属时间'
    })
  )
  assertOk(
    saveNote(env, env.project, {
      title: 'pnpm 构建入口',
      slug: 'pnpm-build-entry',
      category: 'reference',
      description: '构建前必须执行 pnpm install --frozen-lockfile。',
      why: 'npm install 会破坏 workspace 锁文件',
      how: '在根目录运行 pnpm --filter demo-app build'
    })
  )
  assertOk(
    saveNote(env, env.project, {
      title: '部署与发布注意事项',
      slug: 'deploy-notes',
      category: 'reference',
      description: '通用部署说明',
      why: 'SQL 查询需要在 execution 层执行并经过审批',
      how: '遵循部署流程并记录变更'
    })
  )

  // Title/slug hits outrank Why/body hits.
  const weighted = env.run(['search', '--project', env.project, '--query', 'sql', '--json'])
  assertOk(weighted)
  const weightedResults = JSON.parse(weighted.stdout)
  assert.ok(Array.isArray(weightedResults))
  assert.equal(weightedResults[0].slug, 'sql-execution-boundary')
  assert.equal(weightedResults[1].slug, 'deploy-notes')
  assert.ok(weightedResults[0].score > weightedResults[1].score)
  assert.deepEqual(Object.keys(weightedResults[0]).sort(), [
    'category',
    'expiresAt',
    'score',
    'slug',
    'snippet',
    'title'
  ])
  assert.equal(weightedResults[0].category, 'convention')
  assert.equal(weightedResults[0].expiresAt, null)
  assert.match(weightedResults[0].snippet, /SQL|sql/i)

  // Multi-word English and Chinese queries are case-insensitive and ranked by total score.
  const multi = env.run(['search', '--project', env.project, '--query', 'SQL 执行', '--json'])
  assertOk(multi)
  const multiResults = JSON.parse(multi.stdout)
  assert.equal(multiResults[0].slug, 'sql-execution-boundary')

  const chinese = env.run(['search', '--project', env.project, '--query', '退款 跨期', '--json'])
  assertOk(chinese)
  const chineseResults = JSON.parse(chinese.stdout)
  assert.equal(chineseResults.length, 1)
  assert.equal(chineseResults[0].slug, 'refund-payment-time')
  assert.match(chineseResults[0].snippet, /退款|跨期/)

  // Human-readable output includes hit count, slug, category, title and a snippet.
  const human = env.run(['search', '--project', env.project, '--query', 'pnpm', '--limit', '1'])
  assertOk(human)
  assert.match(human.stdout, /^Found 1 memory for "pnpm"\./)
  assert.match(human.stdout, /- pnpm-build-entry \[reference\] pnpm 构建入口/)
  assert.match(human.stdout, /pnpm/)

  // No-hit boundaries stay successful and return an empty JSON array.
  const none = env.run(['search', '--project', env.project, '--query', 'zzz-no-such-term'])
  assertOk(none)
  assert.match(none.stdout, /^Found 0 memories for "zzz-no-such-term"\./)
  const noneJson = env.run(['search', '--project', env.project, '--query', 'zzz-no-such-term', '--json'])
  assertOk(noneJson)
  assert.deepEqual(JSON.parse(noneJson.stdout), [])

  // Unknown project yields zero hits and creates nothing.
  const unknownProject = path.join(env.base, 'unknown-search-project')
  fs.mkdirSync(unknownProject, { recursive: true })
  const unknown = env.run(['search', '--project', unknownProject, '--query', 'sql', '--json'])
  assertOk(unknown)
  assert.deepEqual(JSON.parse(unknown.stdout), [])

  assertFail(env.run(['search', '--project', env.project]))
  assertFail(env.run(['search', '--project', env.project, '--query', 'sql', '--limit', '0']))
  assertFail(env.run(['search', '--project', env.project, '--query', 'sql', '--limit', 'abc']))
})

test('temp category requires --expires and rejects missing expiry before writing', (t) => {
  const env = createEnv(t)
  const missing = env.run([
    'save',
    '--project',
    env.project,
    '--title',
    'Never expiring temp',
    '--category',
    'temp',
    '--description',
    'Temp without expiry',
    '--why',
    'Should be rejected',
    '--how',
    'Provide --expires'
  ])
  assertFail(missing)
  assert.match(missing.stderr, /temp memories require --expires/)
  assert.equal(fs.existsSync(env.root), false)
  assert.equal(fs.readdirSync(env.project).length, 0)
})

test('explicit --project maps worktrees by stored paths and git common dir', (t) => {
  const env = createEnv(t)
  const init = git(env.project, env.env, ['init', '-q'])
  assert.equal(init.status, 0, init.stderr)
  fs.writeFileSync(path.join(env.project, 'README.md'), 'hello\n')
  assert.equal(git(env.project, env.env, ['add', '-A']).status, 0)
  const commit = git(
    env.project,
    env.env,
    ['-c', 'user.name=Test', '-c', 'user.email=test@local', 'commit', '-m', 'init']
  )
  assert.equal(commit.status, 0, commit.stderr)
  const worktree = path.join(env.base, 'feature-worktree')
  const added = git(env.project, env.env, ['worktree', 'add', '-b', 'feature', worktree])
  assert.equal(added.status, 0, added.stderr)

  assertOk(
    saveNote(env, env.project, {
      title: 'Main repo note',
      category: 'reference',
      why: 'Main why',
      how: 'Main how'
    })
  )
  const mainStorage = storageDir(env.root, env.project)
  const worktreeStorage = storageDir(env.root, worktree)
  const fromGitWorktree = saveNote(env, worktree, {
    title: 'Git worktree note',
    category: 'reference',
    why: 'Worktree why',
    how: 'Worktree how'
  })
  assertOk(fromGitWorktree)
  assert.equal(fromGitWorktree.stdout.trim(), 'Saved git-worktree-note (created)')
  assert.equal(fs.existsSync(worktreeStorage.dir), false)
  const wtIndex = env.run(['index', '--project', worktree, '--json'])
  assertOk(wtIndex)
  const wtPayload = JSON.parse(wtIndex.stdout)
  assert.equal(wtPayload.projectId, mainStorage.id)
  assert.equal(wtPayload.projectPath, mainStorage.real)
  assert.equal(wtPayload.noteCount, 2)

  const storedWorktree = path.join(env.base, 'stored-worktree')
  fs.mkdirSync(storedWorktree, { recursive: true })
  const metaPath = path.join(mainStorage.dir, 'project.json')
  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'))
  meta.worktreePaths = [normalizedProject(storedWorktree)]
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2))
  const storedSave = saveNote(env, storedWorktree, {
    title: 'Stored worktree note',
    category: 'reference',
    why: 'Stored path why',
    how: 'Stored path how'
  })
  assertOk(storedSave)
  assert.equal(storedSave.stdout.trim(), 'Saved stored-worktree-note (created)')
  assert.equal(fs.existsSync(storageDir(env.root, storedWorktree).dir), false)
  const storedIndex = env.run(['index', '--project', storedWorktree, '--json'])
  assertOk(storedIndex)
  const storedPayload = JSON.parse(storedIndex.stdout)
  assert.equal(storedPayload.projectId, mainStorage.id)
  assert.equal(storedPayload.noteCount, 3)
})

test('help and error handling', (t) => {
  const env = createEnv(t)
  for (const flag of ['--help', '-h', 'help']) {
    const res = env.run([flag])
    assertOk(res)
    assert.match(res.stdout, /Usage: pmem/)
    assert.match(res.stdout, /search --project <path> --query <keywords>/)
  }
  assertFail(env.run(['frobnicate']))
  assertFail(env.run([]))
  assertFail(env.run(['save', '--project', env.project, '--title', 'No category']))
  assertFail(saveNote(env, env.project, { title: 'Bad category', category: 'other' }))
  assertFail(
    saveNote(env, env.project, {
      title: 'Bad expires',
      category: 'temp',
      expires: 'tomorrow'
    })
  )
  assertFail(env.run(['index', '--project', env.project, '--bogus', 'x']))
  assert.equal(fs.existsSync(env.root), false)
})

test('mixed CJK titles with short ASCII tokens include a short hash slug', (t) => {
  const env = createEnv(t)
  const res = saveNote(env, env.project, {
    title: 'SQL 执行边界',
    category: 'convention'
  })
  assertOk(res)
  assert.match(res.stdout.trim(), /^Saved sql-[0-9a-f]{6} \(created\)$/)
  const { dir } = storageDir(env.root, env.project)
  const slug = res.stdout.trim().match(/^Saved (\S+)/)[1]
  assert.ok(fs.existsSync(path.join(dir, 'topics', `${slug}.md`)))
  const latin = saveNote(env, env.project, { title: 'sql', category: 'convention' })
  assertOk(latin)
  assert.equal(latin.stdout.trim(), 'Saved sql (created)')
})

test('project auto-detection from cwd matches nested paths, worktrees and longest prefix', (t) => {
  const env = createEnv(t)
  assertOk(saveNote(env, env.project, { title: 'Root note', category: 'reference', why: 'Root why', how: 'Root how' }))
  const nested = path.join(env.project, 'src', 'deep')
  fs.mkdirSync(nested, { recursive: true })

  const index = env.run(['index', '--json'], { cwd: nested })
  assertOk(index)
  const indexJson = JSON.parse(index.stdout)
  assert.equal(indexJson.exists, true)
  assert.equal(indexJson.noteCount, 1)
  assert.match(indexJson.index, /Root note/)

  const read = env.run(['read', '--slug', 'root-note'], { cwd: nested })
  assertOk(read)
  assert.match(read.stdout, /Root note/)

  const search = env.run(['search', '--query', 'root', '--json'], { cwd: nested })
  assertOk(search)
  assert.equal(JSON.parse(search.stdout).length, 1)

  const prompt = env.run(['prompt-block', '--lang', 'en'], { cwd: nested })
  assertOk(prompt)
  assert.ok(prompt.stdout.includes(normalizedProject(env.project)))
  assert.match(prompt.stdout, /<project-memory-index /)

  const saved = env.run(
    [
      'save',
      '--title',
      'Nested auto saved',
      '--category',
      'reference',
      '--description',
      'Saved from nested cwd',
      '--why',
      'Auto detect',
      '--how',
      'No --project flag'
    ],
    { cwd: nested }
  )
  assertOk(saved)
  assert.match(saved.stdout, /Saved nested-auto-saved/)

  // Worktree paths stored in project.json are matched as well.
  const worktree = path.join(env.base, 'worktree-copy')
  const worktreeSub = path.join(worktree, 'sub')
  fs.mkdirSync(worktreeSub, { recursive: true })
  const { dir } = storageDir(env.root, env.project)
  const metaPath = path.join(dir, 'project.json')
  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'))
  meta.worktreePaths = [normalizedProject(worktree)]
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2))
  const fromWorktree = env.run(['index', '--json'], { cwd: worktreeSub })
  assertOk(fromWorktree)
  const worktreeJson = JSON.parse(fromWorktree.stdout)
  assert.equal(worktreeJson.exists, true)
  assert.equal(worktreeJson.noteCount, 2)

  // Explicit --project paths also reuse an already registered parent project instead of
  // creating a dirty nested project.
  const subproject = path.join(env.project, 'subproj')
  fs.mkdirSync(subproject, { recursive: true })
  const subSave = saveNote(env, subproject, {
    title: 'Nested explicit save',
    category: 'reference',
    why: 'Sub why',
    how: 'Sub how'
  })
  assertOk(subSave)
  assert.equal(subSave.stdout.trim(), 'Saved nested-explicit-save (created)')
  const nestedStorage = storageDir(env.root, subproject)
  assert.equal(fs.existsSync(nestedStorage.dir), false)
  const rootAfterSub = env.run(['index', '--project', env.project, '--json'])
  assertOk(rootAfterSub)
  assert.equal(JSON.parse(rootAfterSub.stdout).noteCount, 3)

  // Nested stored projects: the longest matching prefix wins.
  const env2 = createEnv(t)
  const nestedProject = path.join(env2.project, 'subproj')
  fs.mkdirSync(nestedProject, { recursive: true })
  assertOk(
    saveNote(env2, nestedProject, {
      title: 'Subproject note',
      category: 'reference',
      why: 'Sub why',
      how: 'Sub how'
    })
  )
  assertOk(
    saveNote(env2, env2.project, {
      title: 'Root note',
      category: 'reference',
      why: 'Root why',
      how: 'Root how'
    })
  )
  const fromSubproject = env2.run(['index', '--json'], { cwd: nestedProject })
  assertOk(fromSubproject)
  const subJson = JSON.parse(fromSubproject.stdout)
  assert.equal(subJson.noteCount, 1)
  assert.match(subJson.index, /Subproject note/)
  assert.equal(subJson.index.includes('Root note'), false)

  // Outside every stored project: a clear missing --project error.
  const outside = path.join(env.base, 'outside')
  fs.mkdirSync(outside, { recursive: true })
  const missing = env.run(['index'], { cwd: outside })
  assertFail(missing)
  assert.match(missing.stderr, /missing required option --project/)
  assert.match(missing.stderr, /no stored project matches current directory/)
})


function makeTopicMarkdown(slug, opts = {}) {
  const fm = [
    '---',
    `id: ${JSON.stringify(opts.id ?? `note_${slug.slice(0, 12).padEnd(12, '0')}`)}`,
    `title: ${JSON.stringify(opts.title ?? slug)}`,
    `category: ${JSON.stringify(opts.category ?? 'reference')}`,
    `description: ${JSON.stringify(opts.description ?? `Description for ${slug}`)}`,
    `updated: ${JSON.stringify(opts.updated ?? '2026-01-01T00:00:00.000Z')}`
  ]
  if (opts.expiresAt) fm.push(`expiresAt: ${JSON.stringify(opts.expiresAt)}`)
  fm.push(`source: ${JSON.stringify(opts.source ?? 'manual')}`, '---', '')
  let out = `${fm.join('\n')}\n\n# ${opts.title ?? slug}\n\n[Current Memory]\nWhy:\n${opts.why ?? `Why ${slug}`}\n\nHow to apply:\n${opts.how ?? `How ${slug}`}\n`
  if (Array.isArray(opts.history) && opts.history.length > 0) {
    out += '\n[Memory History]\n'
    out += opts.history
      .map((h) => `### ${h.updated}\nWhy:\n${h.why}\n\nHow to apply:\n${h.how}`)
      .join('\n\n')
    out += '\n'
  }
  return out
}

function writeTopicFile(dir, slug, opts = {}) {
  const topicsDir = path.join(dir, 'topics')
  fs.mkdirSync(topicsDir, { recursive: true })
  fs.writeFileSync(path.join(topicsDir, `${slug}.md`), makeTopicMarkdown(slug, opts))
}

function expectedIndexFromDisk(dir, nowMs = Date.now()) {
  const topicsDir = path.join(dir, 'topics')
  let entries = []
  try {
    entries = fs.readdirSync(topicsDir, { withFileTypes: true })
  } catch {
    return core.renderIndex([], 0)
  }
  const metas = []
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.md')) continue
    const slug = entry.name.slice(0, -3)
    if (!core.SLUG_RE.test(slug)) continue
    const raw = fs.readFileSync(path.join(topicsDir, entry.name), 'utf8')
    metas.push(core.parseTopicMeta(raw, slug))
  }
  return core.renderActiveIndex(metas, 0, nowMs)
}

function findExecutable(name) {
  const pathValue = process.env.PATH || ''
  for (const dir of pathValue.split(path.delimiter)) {
    if (!dir) continue
    const candidate = path.join(dir, name)
    try {
      if (fs.statSync(candidate).isFile()) {
        fs.accessSync(candidate, fs.constants.X_OK)
        return candidate
      }
    } catch {}
  }
  return null
}

test('search excludes [Memory History] by default and reports matchedIn with --include-history', (t) => {
  const env = createEnv(t)
  const baseOpts = { category: 'reference', description: 'Rollover behavior notes' }
  assertOk(
    saveNote(env, env.project, {
      ...baseOpts,
      title: 'Ledger rollover',
      slug: 'ledger-rollover',
      why: 'Legacy quasar guard applies during rollover',
      how: 'Old rollover steps'
    })
  )
  assertOk(
    saveNote(env, env.project, {
      ...baseOpts,
      title: 'Ledger rollover',
      slug: 'ledger-rollover',
      why: 'Modern rollover guard applies',
      how: 'New rollover steps'
    })
  )
  assertOk(
    saveNote(env, env.project, {
      ...baseOpts,
      title: 'Payout scheduler',
      slug: 'payout-scheduler',
      why: 'Initial payout rule',
      how: 'Initial payout steps'
    })
  )
  assertOk(
    saveNote(env, env.project, {
      ...baseOpts,
      title: 'Payout scheduler',
      slug: 'payout-scheduler',
      why: 'Quasar payout rule is current',
      how: 'Current payout steps'
    })
  )
  assertOk(
    saveNote(env, env.project, {
      ...baseOpts,
      title: 'Settlement timer',
      slug: 'settlement-timer',
      why: 'Quasar legacy settlement rule',
      how: 'Legacy settlement steps'
    })
  )
  assertOk(
    saveNote(env, env.project, {
      ...baseOpts,
      title: 'Settlement timer',
      slug: 'settlement-timer',
      why: 'Quasar current settlement rule',
      how: 'Current settlement steps'
    })
  )

  const def = env.run(['search', '--project', env.project, '--query', 'quasar', '--json'])
  assertOk(def)
  const defResults = JSON.parse(def.stdout)
  assert.deepEqual(defResults.map((r) => r.slug).sort(), ['payout-scheduler', 'settlement-timer'])
  for (const item of defResults) {
    assert.deepEqual(Object.keys(item).sort(), [
      'category',
      'expiresAt',
      'score',
      'slug',
      'snippet',
      'title'
    ])
  }
  assert.equal(defResults.some((r) => r.slug === 'ledger-rollover'), false)
  assert.match(defResults.find((r) => r.slug === 'settlement-timer').snippet, /current settlement/i)

  const hist = env.run([
    'search',
    '--project',
    env.project,
    '--query',
    'quasar',
    '--include-history',
    '--json'
  ])
  assertOk(hist)
  const histResults = JSON.parse(hist.stdout)
  assert.deepEqual(histResults.map((r) => r.slug).sort(), [
    'ledger-rollover',
    'payout-scheduler',
    'settlement-timer'
  ])
  for (const item of histResults) {
    assert.deepEqual(Object.keys(item).sort(), [
      'category',
      'expiresAt',
      'matchedIn',
      'score',
      'slug',
      'snippet',
      'title'
    ])
  }
  const bySlug = new Map(histResults.map((r) => [r.slug, r]))
  assert.equal(bySlug.get('ledger-rollover').matchedIn, 'history')
  assert.equal(bySlug.get('payout-scheduler').matchedIn, 'current')
  assert.equal(bySlug.get('settlement-timer').matchedIn, 'both')
  assert.match(bySlug.get('ledger-rollover').snippet, /Legacy quasar guard/)
  assert.match(bySlug.get('settlement-timer').snippet, /current settlement/i)

  // Text output keeps the legacy shape; --include-history does not change the human format.
  const human = env.run(['search', '--project', env.project, '--query', 'quasar'])
  assertOk(human)
  assert.match(human.stdout, /^Found 2 memories for "quasar"\./)
  assert.equal(human.stdout.includes('ledger-rollover'), false)
})

test('expired temp memories are excluded from search, index, prompt-block and save without sweep', (t) => {
  const env = createEnv(t)
  assertOk(
    saveNote(env, env.project, {
      title: 'Active reference rule',
      category: 'reference',
      description: 'Visible zephyr reference note',
      why: 'Zephyr why',
      how: 'Zephyr how'
    })
  )
  assertOk(
    saveNote(env, env.project, {
      title: 'Expired temp note',
      category: 'temp',
      description: 'Hidden zephyr uniqueterm temp note',
      why: 'Temp why',
      how: 'Temp how',
      expires: '2020-01-01T00:00:00.000Z'
    })
  )
  assertOk(
    saveNote(env, env.project, {
      title: 'Future temp note',
      category: 'temp',
      description: 'Future temp note',
      why: 'Future why',
      how: 'Future how',
      expires: '2999-01-01T00:00:00.000Z'
    })
  )
  const { dir } = storageDir(env.root, env.project)
  const topicsDir = path.join(dir, 'topics')
  assert.ok(fs.existsSync(path.join(topicsDir, 'expired-temp-note.md')))

  const savedIndex = fs.readFileSync(path.join(dir, 'MEMORY.md'), 'utf8')
  assert.ok(savedIndex.includes('Active reference rule'))
  assert.ok(savedIndex.includes('Future temp note'))
  assert.equal(savedIndex.includes('Expired temp note'), false)

  const idx = env.run(['index', '--project', env.project, '--json'])
  assertOk(idx)
  const idxPayload = JSON.parse(idx.stdout)
  assert.equal(idxPayload.noteCount, 2)
  assert.equal(idxPayload.index.includes('Expired temp note'), false)
  assert.ok(idxPayload.index.includes('Future temp note'))
  assert.equal(idxPayload.index, savedIndex)

  const prompt = env.run(['prompt-block', '--project', env.project, '--lang', 'en'])
  assertOk(prompt)
  const bodyLines = prompt.stdout.split('\n')
  const entryCount = bodyLines.filter((line) => line.startsWith('- **')).length
  assert.match(prompt.stdout.split('\n')[0], /notes="2"/)
  assert.equal(entryCount, 2)
  assert.equal(prompt.stdout.includes('Expired temp note'), false)
  assert.ok(prompt.stdout.includes('Future temp note'))
  assert.ok(!prompt.stdout.includes('WARNING:'))

  const defSearch = env.run(['search', '--project', env.project, '--query', 'zephyr', '--json'])
  assertOk(defSearch)
  assert.deepEqual(
    JSON.parse(defSearch.stdout).map((r) => r.slug),
    ['active-reference-rule']
  )
  const defText = env.run(['search', '--project', env.project, '--query', 'zephyr'])
  assertOk(defText)
  assert.match(defText.stdout, /^Found 1 memory for "zephyr"\./)
  assert.ok(
    defText.stdout.trimEnd().endsWith(
      'Note: 1 expired temp memories hidden (use --include-expired to include).'
    ),
    defText.stdout
  )

  const onlyExpired = env.run(['search', '--project', env.project, '--query', 'uniqueterm'])
  assertOk(onlyExpired)
  assert.match(onlyExpired.stdout, /^Found 0 memories for "uniqueterm"\./)
  assert.ok(onlyExpired.stdout.includes('Note: 1 expired temp memories hidden'))
  const onlyExpiredJson = env.run([
    'search',
    '--project',
    env.project,
    '--query',
    'uniqueterm',
    '--json'
  ])
  assertOk(onlyExpiredJson)
  assert.deepEqual(JSON.parse(onlyExpiredJson.stdout), [])
  const expiredCategoryOnly = env.run([
    'search',
    '--project',
    env.project,
    '--query',
    'uniqueterm',
    '--category',
    'reference'
  ])
  assertOk(expiredCategoryOnly)
  assert.equal(expiredCategoryOnly.stdout.includes('expired temp memories hidden'), false)

  const withExpired = env.run([
    'search',
    '--project',
    env.project,
    '--query',
    'zephyr',
    '--include-expired',
    '--json'
  ])
  assertOk(withExpired)
  const withExpiredResults = JSON.parse(withExpired.stdout)
  assert.deepEqual(withExpiredResults.map((r) => r.slug).sort(), [
    'active-reference-rule',
    'expired-temp-note'
  ])

  // expiredHidden respects --category and is omitted from text output when it is zero.
  const referenceOnly = env.run([
    'search',
    '--project',
    env.project,
    '--query',
    'zephyr',
    '--category',
    'reference'
  ])
  assertOk(referenceOnly)
  assert.equal(referenceOnly.stdout.includes('expired temp memories hidden'), false)
  const futureOnly = env.run([
    'search',
    '--project',
    env.project,
    '--query',
    'future',
    '--category',
    'temp',
    '--json'
  ])
  assertOk(futureOnly)
  assert.deepEqual(JSON.parse(futureOnly.stdout).map((r) => r.slug), ['future-temp-note'])
  const tempOnly = env.run([
    'search',
    '--project',
    env.project,
    '--query',
    'uniqueterm',
    '--category',
    'temp',
    '--json'
  ])
  assertOk(tempOnly)
  assert.deepEqual(JSON.parse(tempOnly.stdout), [])
  assert.match(
    env.run(['search', '--project', env.project, '--query', 'uniqueterm', '--category', 'temp']).stdout,
    /Note: 1 expired temp memories hidden/
  )
  assertFail(
    env.run(['search', '--project', env.project, '--query', 'zephyr', '--category', 'bogus'])
  )

  // A project with only expired temp notes renders the empty placeholder and notes="0".
  const onlyExpiredProject = path.join(env.base, 'only-expired')
  fs.mkdirSync(onlyExpiredProject)
  assertOk(
    saveNote(env, onlyExpiredProject, {
      title: 'Lone expired temp',
      category: 'temp',
      description: 'Only expired note',
      why: 'Temp',
      how: 'Remove',
      expires: '2020-01-01T00:00:00.000Z'
    })
  )
  const loneDir = storageDir(env.root, onlyExpiredProject).dir
  assert.equal(
    fs.readFileSync(path.join(loneDir, 'MEMORY.md'), 'utf8').includes('Lone expired temp'),
    false
  )
  const emptyEn = env.run(['prompt-block', '--project', onlyExpiredProject, '--lang', 'en'])
  assertOk(emptyEn)
  assert.match(emptyEn.stdout.split('\n')[0], /notes="0"/)
  assert.ok(emptyEn.stdout.includes('\n(no memories yet)\n'))
  assert.equal(emptyEn.stdout.includes('- **'), false)
  const emptyZh = env.run(['prompt-block', '--project', onlyExpiredProject, '--lang', 'zh-CN'])
  assertOk(emptyZh)
  assert.match(emptyZh.stdout.split('\n')[0], /notes="0"/)
  assert.ok(emptyZh.stdout.includes('\n（暂无记忆）\n'))
  const loneIdx = env.run(['index', '--project', onlyExpiredProject, '--json'])
  assertOk(loneIdx)
  assert.equal(JSON.parse(loneIdx.stdout).noteCount, 0)
  assert.ok(JSON.parse(loneIdx.stdout).index.includes('_No memories yet._'))
})

test('prompt-block enforces injection budget with line/char truncation and warnings', (t) => {
  const env = createEnv(t)
  // Seed a stored project, then write topics directly to keep the fixture fast.
  assertOk(saveNote(env, env.project, { title: 'Seed note', category: 'reference' }))
  const { dir, real } = storageDir(env.root, env.project)
  for (let i = 0; i < 210; i++) {
    const slug = `budget-note-${String(i).padStart(3, '0')}`
    writeTopicFile(dir, slug, {
      title: `Budget note ${String(i).padStart(3, '0')}`,
      description: `Budget description ${i}`,
      updated: `2026-01-01T00:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}.000Z`
    })
  }
  // Remove the seed note so only the 210 budget notes remain.
  fs.unlinkSync(path.join(dir, 'topics', 'seed-note.md'))

  const full = env.run([
    'prompt-block',
    '--project',
    env.project,
    '--lang',
    'en',
    '--max-lines',
    '0',
    '--max-chars',
    '0'
  ])
  assertOk(full)
  assert.equal(full.stdout.includes('WARNING:'), false)
  assert.match(full.stdout.split('\n')[0], /notes="210"/)
  assert.equal(full.stdout.split('\n').filter((line) => line.startsWith('- **')).length, 210)

  const clamped = env.run(['prompt-block', '--project', env.project, '--lang', 'en'])
  assertOk(clamped)
  const clampedLines = clamped.stdout.split('\n')
  assert.match(clampedLines[0], /notes="210"/)
  const warningIdx = clampedLines.findIndex((line) => line.startsWith('> WARNING:'))
  assert.ok(warningIdx > 0)
  const bodyBeforeWarning = clampedLines.slice(1, warningIdx - 1)
  assert.equal(bodyBeforeWarning.length, 200, 'index body must be capped at 200 lines before warning')
  assert.equal(clampedLines[warningIdx - 1], '')
  assert.equal(
    clampedLines[warningIdx],
    `> WARNING: This index has 210 memories; only the first 197 are loaded due to the prompt budget (13 omitted). Use pmem search --project "${real}" --query "<keywords>" to find the rest.`
  )
  const keptEntries = bodyBeforeWarning.filter((line) => line.startsWith('- **'))
  assert.equal(keptEntries.length, 197)
  assert.ok(clamped.stdout.includes('## Check before starting'))
  assert.ok(clamped.stdout.includes('## Record before finishing'))
  assert.ok(
    clamped.stdout.includes(
      '- Never write acceptance reports, /tmp/ scratch todos, transient environment state, or secrets; if nothing qualifies, write nothing.'
    )
  )
  assert.equal(clamped.stdout.endsWith('</project-memory-index>\n'), true)
  assert.equal(clamped.stdout.trimEnd().split('\n').at(-1), '</project-memory-index>')
  assert.equal(clamped.stdout.replace(/\n+$/, '').endsWith('</project-memory-index>'), true)

  // Explicit 200/25000 matches the default byte for byte.
  const explicit = env.run([
    'prompt-block',
    '--project',
    env.project,
    '--lang',
    'en',
    '--max-lines',
    '200',
    '--max-chars',
    '25000'
  ])
  assertOk(explicit)
  assert.equal(explicit.stdout, clamped.stdout)

  const zhClamped = env.run([
    'prompt-block',
    '--project',
    env.project,
    '--lang',
    'zh-CN',
    '--max-lines',
    '50'
  ])
  assertOk(zhClamped)
  assert.ok(
    zhClamped.stdout.includes(
      `> 提示：索引共 210 条，受注入预算限制仅载入前 47 条（其余 163 条未显示）；请用 pmem search --project "${real}" --query "<关键词>" 检索其余记忆。`
    ),
    zhClamped.stdout.slice(0, 4000)
  )
  assert.ok(zhClamped.stdout.includes('## 收口实时记'))

  assertFail(
    env.run(['prompt-block', '--project', env.project, '--max-lines', '-1'])
  )
  assertFail(
    env.run(['prompt-block', '--project', env.project, '--max-chars', 'abc'])
  )
  assertFail(
    env.run(['prompt-block', '--project', env.project, '--max-lines', '1.5'])
  )

  // Character budget: 40 notes with long descriptions, cut at a line boundary.
  const charProject = path.join(env.base, 'char-budget-project')
  fs.mkdirSync(charProject)
  assertOk(saveNote(env, charProject, { title: 'Char seed', category: 'reference' }))
  const charDir = storageDir(env.root, charProject).dir
  fs.unlinkSync(path.join(charDir, 'topics', 'char-seed.md'))
  for (let i = 0; i < 40; i++) {
    writeTopicFile(charDir, `char-note-${String(i).padStart(2, '0')}`, {
      title: `Character Budget Note ${i}`,
      description: `Long description ${'x'.repeat(60)} ${i}`,
      updated: `2026-01-02T00:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}.000Z`
    })
  }
  const charFull = env.run([
    'prompt-block',
    '--project',
    charProject,
    '--lang',
    'en',
    '--max-lines',
    '0',
    '--max-chars',
    '0'
  ])
  assertOk(charFull)
  const charBudget = env.run([
    'prompt-block',
    '--project',
    charProject,
    '--lang',
    'en',
    '--max-chars',
    '500'
  ])
  assertOk(charBudget)
  const charWarnIdx = charBudget.stdout.split('\n').findIndex((l) => l.startsWith('> WARNING:'))
  assert.ok(charWarnIdx > 0)
  const charWarning = charBudget.stdout.split('\n')[charWarnIdx]
  const match = /only the first (\d+) are loaded due to the prompt budget \((\d+) omitted\)/.exec(
    charWarning
  )
  assert.ok(match, charWarning)
  assert.equal(Number(match[1]) + Number(match[2]), 40)
  const charKept = charBudget.stdout.split('\n').slice(3, charWarnIdx - 1)
  const fullLines = new Set(charFull.stdout.split('\n').map((line) => line.trim()))
  for (const line of charKept) {
    if (!line) continue
    assert.ok(fullLines.has(line.trim()), `truncated half line: ${line}`)
  }
  const keptEntryCount = charBudget.stdout
    .split('\n')
    .slice(0, charWarnIdx)
    .filter((l) => l.startsWith('- **')).length
  assert.equal(keptEntryCount, Number(match[1]))

  // Hard cut when the very first line exceeds the character budget.
  const tiny = env.run([
    'prompt-block',
    '--project',
    charProject,
    '--lang',
    'en',
    '--max-chars',
    '10'
  ])
  assertOk(tiny)
  const tinyLines = tiny.stdout.split('\n')
  const tinyWarnIdx = tinyLines.findIndex((l) => l.startsWith('> WARNING:'))
  assert.ok(tinyWarnIdx > 0)
  assert.equal(tinyLines[1], '# Project ')
  assert.equal(
    tinyLines[tinyWarnIdx],
    '> WARNING: This index has 40 memories; only the first 0 are loaded due to the prompt budget (40 omitted). Use pmem search --project "' +
      storageDir(env.root, charProject).real +
      '" --query "<keywords>" to find the rest.'
  )
})

test('save metadata fast path matches a full topics rescan and keeps expired slugs reserved', (t) => {
  const env = createEnv(t)
  const base = { title: 'Deploy "quoted" 🚀 note', category: 'convention', slug: 'deploy-notes' }
  assertOk(
    saveNote(env, env.project, {
      ...base,
      description: 'Line one "quoted" 🚀',
      why: '旧原因 🚀 line1\nline2',
      how: '旧步骤 🚀 step1\nstep2',
      expires: undefined
    })
  )
  const { dir } = storageDir(env.root, env.project)
  // Seed an expired temp topic on disk that must stay out of MEMORY.md but keep its slug taken.
  writeTopicFile(dir, 'expired-keep', {
    title: 'Expired Keep',
    category: 'temp',
    expiresAt: '2020-01-01T00:00:00.000Z'
  })
  for (let i = 0; i < 3; i++) {
    assertOk(
      saveNote(env, env.project, {
        ...base,
        // Keep base fields equal so the last update folds history deterministically.
        title: base.title,
        description: base.description,
        why: i % 2 === 0 ? `New why 🚀 ${i}` : 'New why 🚀 stable',
        how: i % 2 === 0 ? `New how 🚀 line1\nline2 ${i}` : 'New how 🚀 stable\nline2'
      })
    )
    const diskIndex = fs.readFileSync(path.join(dir, 'MEMORY.md'), 'utf8')
    assert.equal(diskIndex, expectedIndexFromDisk(dir))
    assert.equal(diskIndex.includes('Expired Keep'), false)
  }
  const topic = fs.readFileSync(path.join(dir, 'topics', 'deploy-notes.md'), 'utf8')
  assert.equal((topic.match(/^### /gm) || []).length, 3)
  assert.ok(topic.includes('旧原因 🚀 line1'))

  assertOk(
    saveNote(env, env.project, {
      title: 'Brand new note',
      category: 'reference',
      description: 'Fresh description',
      why: 'Fresh why',
      how: 'Fresh how'
    })
  )
  assert.equal(fs.readFileSync(path.join(dir, 'MEMORY.md'), 'utf8'), expectedIndexFromDisk(dir))

  // Expired temp slug still participates in unique slug allocation.
  writeTopicFile(dir, 'collision-title', {
    title: 'Collision Title',
    category: 'temp',
    expiresAt: '2020-01-01T00:00:00.000Z'
  })
  const collision = saveNote(env, env.project, {
    title: 'Collision Title',
    category: 'reference',
    description: 'Should get suffix',
    why: 'Why',
    how: 'How'
  })
  assertOk(collision)
  assert.equal(collision.stdout.trim(), 'Saved collision-title-2 (created)')
  assert.equal(fs.readFileSync(path.join(dir, 'MEMORY.md'), 'utf8'), expectedIndexFromDisk(dir))
  assert.equal(fs.readFileSync(path.join(dir, 'MEMORY.md'), 'utf8').includes('Collision Title'), true)
  // Only the active collision title entry is in the index (one line), not the expired one.
  const collisionLines = fs
    .readFileSync(path.join(dir, 'MEMORY.md'), 'utf8')
    .split('\n')
    .filter((line) => line.includes('`collision-title'))
  assert.equal(collisionLines.length, 1)
  assert.match(collisionLines[0], /`collision-title-2`/)
})

test('git commit ignores global gpgsign, configures repo once on init and spawns four git calls per update', (t) => {
  const env = createEnv(t)
  const realGit = findExecutable('git')
  assert.ok(realGit, 'git must be available for CLI tests')
  // Force signing globally in the isolated HOME to prove -c overrides still work.
  fs.writeFileSync(
    path.join(env.home, '.gitconfig'),
    '[user]\n\tname = Global User\n\temail = global@example.com\n[commit]\n\tgpgsign = true\n'
  )
  const wrapperDir = path.join(env.base, 'git-wrapper')
  fs.mkdirSync(wrapperDir)
  const logPath = path.join(env.base, 'git-calls.log')
  const wrapperPath = path.join(wrapperDir, 'git')
  fs.writeFileSync(
    wrapperPath,
    `#!/bin/sh\nprintf '%s\\n' "$*" >> "${logPath}"\nexec "${realGit}" "$@"\n`,
    { mode: 0o755 }
  )
  fs.chmodSync(wrapperPath, 0o755)
  const envWithWrapper = {
    PATH: `${wrapperDir}${path.delimiter}${process.env.PATH || ''}`,
    PMEM_GIT_LOG: logPath
  }
  // Run the CLI directly with the wrapper env so every git invocation is logged.
  const runWrapped = (args) =>
    spawnSync(process.execPath, [scriptPath, ...args], {
      cwd: env.base,
      encoding: 'utf8',
      env: { ...env.env, ...envWithWrapper },
      timeout: 30000,
      windowsHide: true
    })
  const created = runWrapped([
    'save',
    '--project',
    env.project,
    '--title',
    'Signed safe note',
    '--category',
    'reference',
    '--description',
    'Works with global gpgsign',
    '--why',
    'Signing must be disabled',
    '--how',
    'Use -c commit.gpgsign=false'
  ])
  assertOk(created)
  const { dir } = storageDir(env.root, env.project)
  const firstCalls = fs.readFileSync(logPath, 'utf8').trim().split('\n')
  assert.ok(firstCalls.some((line) => line.startsWith('init -q')), firstCalls.join('\n'))
  assert.equal(firstCalls.filter((line) => line.startsWith('config ')).length, 3)
  // 8 storage-repo calls plus one read-only git-common-dir probe while resolving the new project.
  assert.equal(firstCalls.length, 9)
  assert.ok(firstCalls.includes('rev-parse --git-common-dir'))
  assert.equal(firstCalls.filter((line) => line === 'rev-parse --git-common-dir').length, 1)
  assert.equal(firstCalls.filter((line) => line.startsWith('config ')).length, 3)

  fs.writeFileSync(logPath, '')
  const updated = runWrapped([
    'save',
    '--project',
    env.project,
    '--title',
    'Signed safe note',
    '--category',
    'reference',
    '--slug',
    'signed-safe-note',
    '--description',
    'Works with global gpgsign',
    '--why',
    'Signing must stay disabled',
    '--how',
    'Use -c commit.gpgsign=false'
  ])
  assertOk(updated)
  const updateCalls = fs.readFileSync(logPath, 'utf8').trim().split('\n')
  assert.equal(updateCalls.length, 4, updateCalls.join('\n'))
  assert.equal(updateCalls.some((line) => line.startsWith('config ')), false)
  assert.equal(updateCalls[0], 'add -A')
  assert.equal(updateCalls[1], 'diff --cached --name-only')
  assert.ok(updateCalls[2].includes('-c user.name=Project Memory'))
  assert.ok(updateCalls[2].includes('-c user.email=project-memory@local'))
  assert.ok(updateCalls[2].includes('-c commit.gpgsign=false'))
  assert.ok(updateCalls[2].includes('-c core.hooksPath=/dev/null'))
  assert.ok(updateCalls[2].includes('commit --no-verify'))
  assert.equal(updateCalls[3], 'rev-parse HEAD')

  const log = git(dir, env.env, ['log', '--format=%s|%an <%ae>'])
  assert.equal(log.status, 0, log.stderr)
  assert.equal(
    log.stdout.trim().split('\n')[0],
    'mem: update signed-safe-note|Project Memory <project-memory@local>'
  )
  assert.equal(log.stdout.trim().split('\n')[1], 'mem: add signed-safe-note|Project Memory <project-memory@local>')
  assert.equal(git(dir, env.env, ['status', '--porcelain']).stdout.trim(), '')
  assert.match(fs.readFileSync(path.join(dir, '.gitignore'), 'utf8'), /^watermark\.json$/m)
})

test('deployed <root>/bin copy runs standalone with sibling pmem-core.mjs', (t) => {
  const env = createEnv(t)
  const repoScripts = path.dirname(scriptPath)
  const binDir = path.join(env.base, 'standalone-bin')
  fs.mkdirSync(binDir)
  fs.copyFileSync(path.join(repoScripts, 'pmem.mjs'), path.join(binDir, 'pmem.mjs'))
  fs.copyFileSync(path.join(repoScripts, 'pmem-core.mjs'), path.join(binDir, 'pmem-core.mjs'))
  const deployed = path.join(binDir, 'pmem.mjs')
  const run = (args, options = {}) =>
    spawnSync(process.execPath, [deployed, ...args], {
      cwd: options.cwd || env.base,
      encoding: 'utf8',
      env: { ...env.env, ...(options.env || {}) },
      timeout: 30000,
      windowsHide: true
    })

  const saved = run([
    'save',
    '--project',
    env.project,
    '--title',
    'Standalone deploy note',
    '--category',
    'reference',
    '--description',
    'Runs from bin without repo scripts',
    '--why',
    'Distribution only copies two files',
    '--how',
    'Run deployed pmem.mjs'
  ])
  assertOk(saved)
  assert.equal(saved.stdout.trim(), 'Saved standalone-deploy-note (created)')

  const searched = run(['search', '--project', env.project, '--query', 'standalone', '--json'])
  assertOk(searched)
  assert.equal(JSON.parse(searched.stdout)[0].slug, 'standalone-deploy-note')

  const idx = run(['index', '--project', env.project])
  assertOk(idx)
  assert.ok(idx.stdout.includes('Standalone deploy note'))
  const list = run(['list', '--project', env.project])
  assertOk(list)
  assert.equal(list.stdout, idx.stdout)

  const prompt = run(['prompt-block', '--project', env.project, '--lang', 'en'])
  assertOk(prompt)
  assert.ok(prompt.stdout.includes('Standalone deploy note'))
  assert.ok(prompt.stdout.includes('## Check before starting'))

  const read = run(['read', '--project', env.project, '--slug', 'standalone-deploy-note', '--json'])
  assertOk(read)
  assert.equal(JSON.parse(read.stdout).note.title, 'Standalone deploy note')

  const badTemp = run([
    'save',
    '--project',
    env.project,
    '--title',
    'Standalone expired',
    '--category',
    'temp',
    '--description',
    'Old',
    '--why',
    'Old',
    '--how',
    'Old',
    '--expires',
    '2020-01-01T00:00:00.000Z'
  ])
  assertOk(badTemp)
  const hidden = run(['search', '--project', env.project, '--query', 'standalone', '--json'])
  assertOk(hidden)
  assert.deepEqual(JSON.parse(hidden.stdout).map((r) => r.slug), ['standalone-deploy-note'])

  const swept = run(['sweep', '--project', env.project, '--json'])
  assertOk(swept)
  assert.deepEqual(JSON.parse(swept.stdout).removed, ['standalone-expired'])
})

test('prompt-block budget counts all active notes and keeps multiline entries on one line', (t) => {
  const env = createEnv(t)
  assertOk(saveNote(env, env.project, { title: 'Seed note', category: 'reference' }))
  const { dir, real } = storageDir(env.root, env.project)
  fs.unlinkSync(path.join(dir, 'topics', 'seed-note.md'))
  for (let i = 0; i < 30; i++) {
    const category = i < 15 ? 'reference' : 'convention'
    const slug = `budget30-${String(i).padStart(2, '0')}`
    const opts = {
      title: `Budget30 note ${String(i).padStart(2, '0')}`,
      category,
      description: `Description ${i}`,
      updated: `2026-01-03T00:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}.000Z`
    }
    if (i === 0) {
      opts.title = 'Line A\n- **Fake**'
      opts.description = 'Desc A\n- **Fake Desc**'
    }
    if (i === 1) {
      opts.title = 'Double  Space'
      opts.description = 'Desc  Double'
    }
    writeTopicFile(dir, slug, opts)
  }
  // maxNotes=20 keeps the rendered index at 20 visible entries while 30 memories stay active.
  const metaPath = path.join(dir, 'project.json')
  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'))
  meta.maxNotes = 20
  fs.writeFileSync(metaPath, `${JSON.stringify(meta, null, 2)}\n`)

  const full = env.run([
    'prompt-block',
    '--project',
    env.project,
    '--lang',
    'en',
    '--max-lines',
    '0',
    '--max-chars',
    '0'
  ])
  assertOk(full)
  const fullLines = full.stdout.split('\n')
  assert.match(fullLines[0], /notes="30"/)
  const fullEntryLines = fullLines.filter((line) => line.startsWith('- **'))
  assert.equal(fullEntryLines.length, 20)
  assert.ok(
    fullEntryLines.some(
      (line) =>
        line === '- **Line A - **Fake**** — `budget30-00` — Desc A - **Fake Desc**'
    ),
    fullEntryLines.slice(0, 5).join('\n')
  )
  assert.ok(
    fullEntryLines.some((line) => line === '- **Double  Space** — `budget30-01` — Desc  Double')
  )
  assert.equal(fullLines.some((line) => line.trim() === '- **Fake**'), false)
  assert.ok(full.stdout.includes('_Showing 20 of 30 memories (maxNotes=20).'))

  const clamped = env.run([
    'prompt-block',
    '--project',
    env.project,
    '--lang',
    'en',
    '--max-lines',
    '10'
  ])
  assertOk(clamped)
  const clampedLines = clamped.stdout.split('\n')
  const warningIdx = clampedLines.findIndex((line) => line.startsWith('> WARNING:'))
  assert.ok(warningIdx > 0)
  const bodyBeforeWarning = clampedLines.slice(1, warningIdx - 1)
  assert.equal(bodyBeforeWarning.length, 10)
  assert.equal(bodyBeforeWarning.filter((line) => line.startsWith('- **')).length, 7)
  assert.equal(
    clampedLines[warningIdx],
    `> WARNING: This index has 30 memories; only the first 7 are loaded due to the prompt budget (23 omitted). Use pmem search --project "${real}" --query "<keywords>" to find the rest.`
  )

  // Stopping right after a new section header must drop the dangling header and blank line.
  const dangling = env.run([
    'prompt-block',
    '--project',
    env.project,
    '--lang',
    'en',
    '--max-lines',
    '20'
  ])
  assertOk(dangling)
  const danglingLines = dangling.stdout.split('\n')
  const danglingWarnIdx = danglingLines.findIndex((line) => line.startsWith('> WARNING:'))
  assert.ok(danglingWarnIdx > 0)
  const danglingBody = danglingLines.slice(1, danglingWarnIdx - 1)
  assert.equal(danglingBody.filter((line) => line.startsWith('- **')).length, 15)
  assert.ok(danglingBody.includes('## [reference]'))
  assert.equal(danglingBody.includes('## [convention]'), false)
  assert.equal(danglingBody[danglingBody.length - 1].startsWith('- **'), true)
  assert.equal(
    danglingLines[danglingWarnIdx],
    `> WARNING: This index has 30 memories; only the first 15 are loaded due to the prompt budget (15 omitted). Use pmem search --project "${real}" --query "<keywords>" to find the rest.`
  )

  const zhClamped = env.run([
    'prompt-block',
    '--project',
    env.project,
    '--lang',
    'zh-CN',
    '--max-lines',
    '10'
  ])
  assertOk(zhClamped)
  assert.ok(
    zhClamped.stdout.includes(
      `> 提示：索引共 30 条，受注入预算限制仅载入前 7 条（其余 23 条未显示）；请用 pmem search --project "${real}" --query "<关键词>" 检索其余记忆。`
    )
  )

  // Exact character boundary: the full prefix including the first entry fits; one char less drops it whole.
  const fullBody = fullLines.slice(1, fullLines.indexOf('## Check before starting') - 1)
  const exactPrefix = fullBody.slice(0, 4).join('\n')
  const exact = env.run([
    'prompt-block',
    '--project',
    env.project,
    '--lang',
    'en',
    '--max-chars',
    String(exactPrefix.length)
  ])
  assertOk(exact)
  const exactLines = exact.stdout.split('\n')
  const exactWarnIdx = exactLines.findIndex((line) => line.startsWith('> WARNING:'))
  assert.ok(exactWarnIdx > 0)
  assert.equal(exactLines.slice(1, exactWarnIdx - 1).join('\n'), exactPrefix)
  assert.equal(
    exactLines[exactWarnIdx],
    `> WARNING: This index has 30 memories; only the first 1 are loaded due to the prompt budget (29 omitted). Use pmem search --project "${real}" --query "<keywords>" to find the rest.`
  )
  const shortOne = env.run([
    'prompt-block',
    '--project',
    env.project,
    '--lang',
    'en',
    '--max-chars',
    String(exactPrefix.length - 1)
  ])
  assertOk(shortOne)
  const shortLines = shortOne.stdout.split('\n')
  const shortWarnIdx = shortLines.findIndex((line) => line.startsWith('> WARNING:'))
  assert.ok(shortWarnIdx > 0)
  assert.deepEqual(shortLines.slice(1, shortWarnIdx - 1), ['# Project Memory Index'])
  assert.equal(
    shortLines[shortWarnIdx],
    `> WARNING: This index has 30 memories; only the first 0 are loaded due to the prompt budget (30 omitted). Use pmem search --project "${real}" --query "<keywords>" to find the rest.`
  )
})

test('search --include-history classifies [Memory History] marker matches as history hits', (t) => {
  const env = createEnv(t)
  assertOk(
    saveNote(env, env.project, {
      title: 'Marker only A',
      category: 'reference',
      slug: 'marker-only-note',
      description: 'Marker description A',
      why: 'Legacy why A',
      how: 'Legacy how A'
    })
  )
  assertOk(
    saveNote(env, env.project, {
      title: 'Marker only A',
      category: 'reference',
      slug: 'marker-only-note',
      description: 'Marker description A',
      why: 'Fresh why A',
      how: 'Fresh how A'
    })
  )
  assertOk(
    saveNote(env, env.project, {
      title: 'Current aware B',
      category: 'reference',
      slug: 'current-history-note',
      description: 'Current description B',
      why: 'Old why B',
      how: 'Old how B'
    })
  )
  assertOk(
    saveNote(env, env.project, {
      title: 'Current aware B',
      category: 'reference',
      slug: 'current-history-note',
      description: 'Current description B',
      why: 'History aware why B',
      how: 'Use history in B'
    })
  )

  const def = env.run(['search', '--project', env.project, '--query', 'history', '--json'])
  assertOk(def)
  const defResults = JSON.parse(def.stdout)
  assert.deepEqual(defResults.map((r) => r.slug), ['current-history-note'])

  const hist = env.run([
    'search',
    '--project',
    env.project,
    '--query',
    'history',
    '--include-history',
    '--json'
  ])
  assertOk(hist)
  const histResults = JSON.parse(hist.stdout)
  assert.deepEqual(histResults.map((r) => r.slug).sort(), [
    'current-history-note',
    'marker-only-note'
  ])
  const bySlug = new Map(histResults.map((r) => [r.slug, r]))
  assert.equal(bySlug.get('marker-only-note').matchedIn, 'history')
  assert.match(bySlug.get('marker-only-note').snippet, /history/i)
  assert.equal(bySlug.get('current-history-note').matchedIn, 'both')
  assert.match(bySlug.get('current-history-note').snippet, /history/i)
})
