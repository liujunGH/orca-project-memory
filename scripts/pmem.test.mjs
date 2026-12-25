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
