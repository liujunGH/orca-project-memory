// Shared pure core for Project Memory. Zero Node/DOM dependencies; deployed alongside pmem.mjs into <root>/bin/.
// Compatibility rule: exports are append-only. Never remove or break existing exports relied on by older pmem.mjs entrypoints.

export const CATEGORIES = ['reference', 'convention', 'temp']
export const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/
export const MAX_HISTORY = 3
export const INDEX_START =
  '<!-- project-memory:index:start (auto-generated; do not edit; edit topics/<slug>.md instead) -->'
export const INDEX_END = '<!-- project-memory:index:end -->'

const DEFAULT_MAX_NOTES = 0
const MIN_MAX_NOTES = 20
const MAX_MAX_NOTES = 1000

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

function cleanSingleLine(value) {
  return String(value)
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
}

function countIndexEntries(text) {
  let count = 0
  for (const line of String(text).split('\n')) {
    if (line.startsWith('- **')) count++
  }
  return count
}

function flattenIndexLine(value) {
  const text = String(value)
  if (!/[\r\n]/.test(text)) return text
  return text.replace(/\s*\r?\n\s*/g, ' ').trim()
}

export function isExpiredNote(note, nowMs) {
  if (!note || note.category !== 'temp' || !note.expiresAt) return false
  const t = Date.parse(note.expiresAt)
  return Number.isFinite(t) && t <= nowMs
}

export function stripFrontmatterBody(raw) {
  const text = String(raw).replace(/\r\n?/g, '\n')
  if (!text.startsWith('---\n')) return text
  const end = text.indexOf('\n---', 4)
  if (end === -1) return text
  return text.slice(end + 4).replace(/^\s+/, '')
}

// ---------------------------------------------------------------------------
// Lenient topic parsing (CLI index / prompt-block / save / sweep / search)
// ---------------------------------------------------------------------------

function parseLenientFrontmatterValue(raw) {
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

function parseLenientFrontmatter(raw) {
  const text = String(raw).replace(/\r\n/g, '\n')
  const lines = text.split('\n')
  const fm = {}
  let i = 0
  let closeIndex = -1
  if (lines[0] === '---') {
    i = 1
    while (i < lines.length && lines[i] !== '---') {
      const line = lines[i]
      const colon = line.indexOf(':')
      if (colon > 0) {
        const key = line.slice(0, colon).trim()
        const value = line.slice(colon + 1).trim()
        fm[key] = parseLenientFrontmatterValue(value)
      }
      i++
    }
    if (i < lines.length) {
      closeIndex = i
      i++
    }
  }
  return { fm, body: lines.slice(i).join('\n'), lines, closeIndex }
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

// ---------------------------------------------------------------------------
// Strict store parsing (store.listNotes / store.parseNoteFile)
// ---------------------------------------------------------------------------

function parseStoreFrontmatterValue(raw) {
  if (!raw) return ''
  if (raw.startsWith('"')) {
    try {
      const parsed = JSON.parse(raw)
      if (typeof parsed === 'string') return parsed
    } catch {}
  }
  return raw
}

function parseStoreHeader(content) {
  if (typeof content !== 'string' || !content) return null
  const lines = content.split(/\r?\n/)
  if (lines[0] !== '---') return null
  let closeIndex = -1
  for (let i = 1; i < lines.length; i++) {
    if (lines[i] === '---') {
      closeIndex = i
      break
    }
  }
  if (closeIndex < 0) return null
  const frontmatter = {}
  for (let i = 1; i < closeIndex; i++) {
    const line = lines[i]
    if (!line.trim()) continue
    const colon = line.indexOf(':')
    if (colon <= 0) continue
    const key = line.slice(0, colon).trim()
    frontmatter[key] = parseStoreFrontmatterValue(line.slice(colon + 1).trim())
  }
  return { frontmatter, bodyLines: lines.slice(closeIndex + 1) }
}

function parseStoreWhyHowBlock(lines) {
  let whyIndex = -1
  let howIndex = -1
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim()
    if (whyIndex < 0 && trimmed === 'Why:') {
      whyIndex = i
    } else if (whyIndex >= 0 && howIndex < 0 && trimmed === 'How to apply:') {
      howIndex = i
      break
    }
  }
  if (whyIndex < 0 || howIndex < 0) return null
  const why = lines.slice(whyIndex + 1, howIndex).join('\n').trim()
  const how = lines.slice(howIndex + 1).join('\n').trim()
  return { why, how }
}

function parseStoreBodyParts(bodyLines) {
  let currentIndex = -1
  let historyIndex = -1
  for (let i = 0; i < bodyLines.length; i++) {
    const trimmed = bodyLines[i].trim()
    if (trimmed === '[Current Memory]' && currentIndex < 0) currentIndex = i
    if (trimmed === '[Memory History]' && currentIndex >= 0 && historyIndex < 0) {
      historyIndex = i
      break
    }
  }
  if (currentIndex < 0) return null
  const currentLines = bodyLines.slice(
    currentIndex + 1,
    historyIndex >= 0 ? historyIndex : bodyLines.length
  )
  const current = parseStoreWhyHowBlock(currentLines)
  if (!current) return null
  const history = []
  if (historyIndex >= 0) {
    const historyLines = bodyLines.slice(historyIndex + 1)
    let i = 0
    while (i < historyLines.length) {
      const trimmed = historyLines[i].trim()
      if (!trimmed.startsWith('### ')) {
        i++
        continue
      }
      const updated = parseStoreFrontmatterValue(trimmed.slice(4).trim())
      let j = i + 1
      while (j < historyLines.length && !historyLines[j].trim().startsWith('### ')) j++
      const parsed = parseStoreWhyHowBlock(historyLines.slice(i + 1, j))
      if (parsed) history.push({ updated, why: parsed.why, how: parsed.how })
      i = j
    }
  }
  return { why: current.why, how: current.how, history }
}

function storeFrontmatterFields(frontmatter) {
  const id = (frontmatter.id ?? '').trim()
  const title = frontmatter.title ?? ''
  const category = (frontmatter.category ?? '').trim()
  const updated = (frontmatter.updated ?? '').trim()
  if (!id || !title.trim() || !updated) return null
  if (!CATEGORIES.includes(category)) return null
  return { id, title, category, updated }
}

export function parseNoteForStore(raw, fallbackSlug) {
  const header = parseStoreHeader(raw)
  if (!header) return null
  const fields = storeFrontmatterFields(header.frontmatter)
  if (!fields) return null
  const body = parseStoreBodyParts(header.bodyLines)
  if (!body) return null
  const expiresRaw = (header.frontmatter.expiresAt ?? '').trim()
  let expiresAt = null
  if (expiresRaw) {
    const time = Date.parse(expiresRaw)
    if (!Number.isNaN(time)) expiresAt = new Date(time).toISOString()
  }
  const note = {
    id: fields.id,
    slug: fallbackSlug ?? '',
    title: fields.title,
    category: fields.category,
    description: header.frontmatter.description ?? '',
    updated: fields.updated,
    expiresAt,
    source: header.frontmatter.source === 'auto' ? 'auto' : 'manual',
    why: body.why,
    how: body.how,
    content: raw,
    historyCount: body.history.length
  }
  return { note, history: body.history }
}

function isStrictStoreNoteFromLines(lines, closeIndex) {
  if (lines.length === 0 || lines[0] !== '---' || closeIndex < 1) return false
  let id = ''
  let title = ''
  let category = ''
  let updated = ''
  for (let i = 1; i < closeIndex; i++) {
    const line = lines[i]
    if (!line.trim()) continue
    const colon = line.indexOf(':')
    if (colon <= 0) continue
    const key = line.slice(0, colon).trim()
    if (key !== 'id' && key !== 'title' && key !== 'category' && key !== 'updated') continue
    const value = parseStoreFrontmatterValue(line.slice(colon + 1).trim())
    if (key === 'id') id = value.trim()
    else if (key === 'title') title = value
    else if (key === 'category') category = value.trim()
    else updated = value.trim()
  }
  if (!id || !title.trim() || !updated) return false
  if (!CATEGORIES.includes(category)) return false
  let currentSeen = false
  let whySeen = false
  for (let i = closeIndex + 1; i < lines.length; i++) {
    const trimmed = lines[i].trim()
    if (!currentSeen) {
      if (trimmed === '[Current Memory]') currentSeen = true
      continue
    }
    if (trimmed === '[Memory History]') return false
    if (!whySeen) {
      if (trimmed === 'Why:') whySeen = true
    } else if (trimmed === 'How to apply:') {
      return true
    }
  }
  return false
}

// ---------------------------------------------------------------------------
// Topic metadata / full lenient parsing
// ---------------------------------------------------------------------------

export function parseTopicMeta(raw, slug) {
  const { fm, body, lines, closeIndex } = parseLenientFrontmatter(raw)
  const headingMatch = /^# (.*)$/m.exec(body)
  const title =
    typeof fm.title === 'string' && fm.title !== ''
      ? fm.title
      : headingMatch
        ? headingMatch[1].trim()
        : slug
  let expiresAt = null
  if (typeof fm.expiresAt === 'string' && fm.expiresAt !== '' && fm.expiresAt !== 'null') {
    expiresAt = fm.expiresAt
  }
  return {
    slug,
    title,
    category: typeof fm.category === 'string' && fm.category ? fm.category : 'reference',
    description: typeof fm.description === 'string' ? fm.description : '',
    updated: typeof fm.updated === 'string' ? fm.updated : '',
    expiresAt,
    strictOk: isStrictStoreNoteFromLines(lines, closeIndex)
  }
}

export function parseTopicFull(raw, slug) {
  const { fm, body } = parseLenientFrontmatter(raw)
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
  if (typeof fm.expiresAt === 'string' && fm.expiresAt !== '' && fm.expiresAt !== 'null') {
    expiresAt = fm.expiresAt
  }

  const fullBody = stripFrontmatterBody(raw)
  const bodyHistoryIdx = fullBody.indexOf('[Memory History]')
  const currentBody = bodyHistoryIdx === -1 ? fullBody : fullBody.slice(0, bodyHistoryIdx)
  const historyBody =
    bodyHistoryIdx === -1 ? '' : fullBody.slice(bodyHistoryIdx + '[Memory History]'.length)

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
    history,
    currentBody,
    fullBody,
    historyBody
  }
}

// ---------------------------------------------------------------------------
// Search scoring / snippet
// ---------------------------------------------------------------------------

function lowerField(value) {
  return String(value || '').toLowerCase()
}

const SCORE_WEIGHTS = [
  ['title', 12],
  ['slug', 10],
  ['description', 6],
  ['category', 4],
  ['why', 3],
  ['how', 3],
  ['body', 1]
]

function buildLowerFields(note, body) {
  return {
    title: lowerField(note.title),
    slug: lowerField(note.slug),
    description: lowerField(note.description),
    category: lowerField(note.category),
    why: lowerField(note.why),
    how: lowerField(note.how),
    body: lowerField(body)
  }
}

function scoreLowerFields(fields, terms) {
  let score = 0
  let matchedTerms = 0
  for (const term of terms) {
    let matched = false
    for (const pair of SCORE_WEIGHTS) {
      const text = fields[pair[0]]
      if (text && text.includes(term)) {
        score += pair[1]
        matched = true
      }
    }
    if (matched) matchedTerms += 1
  }
  if (matchedTerms === 0) return 0
  return score + matchedTerms * 2
}

export function scoreNote(note, body, terms) {
  return scoreLowerFields(buildLowerFields(note, body), terms)
}

export function scoreEntry(note, terms, includeHistory = false) {
  const body = includeHistory ? note.fullBody : note.currentBody
  return scoreNote(note, body, terms)
}

export function searchSnippet(note, body, terms) {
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

export function searchNotes(entries, options = {}) {
  const query = typeof options.query === 'string' ? options.query : ''
  const terms = query
    .trim()
    .split(/\s+/)
    .map((term) => term.toLowerCase())
    .filter(Boolean)
  if (terms.length === 0) return { results: [], total: 0, expiredHidden: 0 }

  let limit = 10
  if (options.limit === Infinity) limit = Infinity
  else if (
    typeof options.limit === 'number' &&
    Number.isInteger(options.limit) &&
    options.limit > 0
  ) {
    limit = options.limit
  }
  const includeHistory = options.includeHistory === true
  const includeExpired = options.includeExpired === true
  const category =
    typeof options.category === 'string' && options.category !== 'all' ? options.category : 'all'
  const nowMs = typeof options.nowMs === 'number' ? options.nowMs : Date.now()
  const list = entries && typeof entries[Symbol.iterator] === 'function' ? entries : []

  const scored = []
  let expiredHidden = 0
  for (const note of list) {
    if (!note) continue
    if (category !== 'all' && note.category !== category) continue
    if (!includeExpired && isExpiredNote(note, nowMs)) {
      if (scoreEntry(note, terms, includeHistory) > 0) expiredHidden += 1
      continue
    }
    const body = includeHistory ? note.fullBody : note.currentBody
    const fields = buildLowerFields(note, body)
    const score = scoreLowerFields(fields, terms)
    if (score <= 0) continue

    if (includeHistory) {
      const currentBodyLower = lowerField(note.currentBody)
      let hitCurrent = false
      for (const pair of SCORE_WEIGHTS) {
        const text = pair[0] === 'body' ? currentBodyLower : fields[pair[0]]
        if (!text) continue
        for (const term of terms) {
          if (text.includes(term)) {
            hitCurrent = true
            break
          }
        }
        if (hitCurrent) break
      }
      const fullBody = typeof note.fullBody === 'string' ? note.fullBody : ''
      const historyIndex = fullBody.indexOf('[Memory History]')
      const historySection = historyIndex === -1 ? '' : fullBody.slice(historyIndex)
      const historyText = lowerField(historySection)
      let hitHistory = false
      if (historyText) {
        for (const term of terms) {
          if (historyText.includes(term)) {
            hitHistory = true
            break
          }
        }
      }
      const matchedIn = hitCurrent && hitHistory ? 'both' : hitHistory ? 'history' : 'current'
      const snippetBody = matchedIn === 'history' ? historySection : note.currentBody
      scored.push({
        slug: note.slug,
        title: note.title,
        category: note.category,
        description: note.description,
        score,
        snippet: searchSnippet(note, snippetBody, terms),
        expiresAt: note.expiresAt,
        updated: note.updated,
        matchedIn
      })
    } else {
      scored.push({
        slug: note.slug,
        title: note.title,
        category: note.category,
        description: note.description,
        score,
        snippet: searchSnippet(note, note.currentBody, terms),
        expiresAt: note.expiresAt,
        updated: note.updated
      })
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    const ta = Date.parse(a.updated)
    const tb = Date.parse(b.updated)
    if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return tb - ta
    if (a.slug !== b.slug) return a.slug < b.slug ? -1 : 1
    return 0
  })
  const total = scored.length
  const results = Number.isFinite(limit) ? scored.slice(0, limit) : scored
  return { results, total, expiredHidden }
}

// ---------------------------------------------------------------------------
// Index rendering
// ---------------------------------------------------------------------------

export function normalizeMaxNotes(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return DEFAULT_MAX_NOTES
  return Math.min(MAX_MAX_NOTES, Math.max(MIN_MAX_NOTES, Math.trunc(value)))
}

export function indexOverflowNote(shown, total, maxNotes) {
  return `_Showing ${shown} of ${total} memories (maxNotes=${maxNotes}). Use \`pmem search --project <path> --query "<keywords>"\` to find the rest._`
}

export function compareNotesForIndex(a, b) {
  const ta = Date.parse(a.updated)
  const tb = Date.parse(b.updated)
  if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return tb - ta
  const ua = String(a.updated || '')
  const ub = String(b.updated || '')
  if (ua !== ub) return ua < ub ? 1 : -1
  if (a.slug !== b.slug) return a.slug < b.slug ? -1 : 1
  return 0
}

export function renderIndex(notes, maxNotes = DEFAULT_MAX_NOTES) {
  const list = Array.isArray(notes) ? notes : []
  const buckets = { reference: [], convention: [], temp: [] }
  for (const note of list) {
    if (note && CATEGORIES.includes(note.category)) buckets[note.category].push(note)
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
      let entry = `- **${flattenIndexLine(note.title)}** — \`${note.slug}\` — ${flattenIndexLine(note.description)}`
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

export function renderActiveIndex(notes, maxNotes, nowMs) {
  const list = Array.isArray(notes) ? notes : []
  const now = typeof nowMs === 'number' ? nowMs : Date.now()
  return renderIndex(
    list.filter((note) => note && !isExpiredNote(note, now)),
    maxNotes
  )
}

export function stripIndexBoundary(content) {
  const lines = String(content)
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter(
      (line) =>
        !line.startsWith('<!-- project-memory:index:start') && line.trim() !== INDEX_END
    )
  return lines.join('\n').trim()
}

export function renderTopic(note) {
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

// ---------------------------------------------------------------------------
// Prompt block
// ---------------------------------------------------------------------------

export function escapeXmlAttr(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export function promptBlockGuidance(language, cliPath, projectPath) {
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

export function renderPromptBlock(input = {}) {
  const name = input.name
  const projectPath = input.projectPath
  const cliPath = input.cliPath
  const language = input.language === 'zh-CN' ? 'zh-CN' : 'en'
  const notes = Array.isArray(input.notes) ? input.notes : []
  const maxNotes = input.maxNotes
  const nowMs = typeof input.nowMs === 'number' ? input.nowMs : Date.now()
  const maxLines = input.maxLines === undefined ? 200 : input.maxLines
  const maxChars = input.maxChars === undefined ? 25000 : input.maxChars
  const emptyPlaceholder = language === 'zh-CN' ? '（暂无记忆）' : '(no memories yet)'

  const active = notes.filter((note) => note && !isExpiredNote(note, nowMs))
  const totalActive = active.length
  const rendered = totalActive === 0 ? '' : stripIndexBoundary(renderIndex(active, maxNotes))
  const hasIndex = /^## \[/m.test(rendered)
  let body = hasIndex ? rendered : emptyPlaceholder

  if (hasIndex) {
    const lines = body.split('\n')
    const lineLimit = typeof maxLines === 'number' && maxLines > 0 ? maxLines : 0
    const charLimit = typeof maxChars === 'number' && maxChars > 0 ? maxChars : 0
    const exceeded =
      (lineLimit > 0 && lines.length > lineLimit) ||
      (charLimit > 0 && body.length > charLimit)
    if (exceeded) {
      const kept = []
      let usedChars = 0
      for (const line of lines) {
        if (lineLimit > 0 && kept.length + 1 > lineLimit) break
        const separator = kept.length > 0 ? 1 : 0
        const nextChars = usedChars + separator + line.length
        if (charLimit > 0 && nextChars > charLimit) {
          if (kept.length === 0 && charLimit > 0) {
            kept.push(line.slice(0, charLimit))
          }
          break
        }
        kept.push(line)
        usedChars = nextChars
      }
      while (kept.length > 0) {
        const last = kept[kept.length - 1]
        if (last === '' || last.startsWith('## [')) kept.pop()
        else break
      }
      let keptText = kept.join('\n')
      if (!keptText) {
        keptText = body.split('\n')[0]
        if (charLimit > 0) keptText = keptText.slice(0, charLimit)
      }
      if (keptText !== body) {
        const shownCount = countIndexEntries(keptText)
        const omitted = Math.max(0, totalActive - shownCount)
        const warning =
          language === 'zh-CN'
            ? `> 提示：索引共 ${totalActive} 条，受注入预算限制仅载入前 ${shownCount} 条（其余 ${omitted} 条未显示）；请用 pmem search --project "${projectPath}" --query "<关键词>" 检索其余记忆。`
            : `> WARNING: This index has ${totalActive} memories; only the first ${shownCount} are loaded due to the prompt budget (${omitted} omitted). Use pmem search --project "${projectPath}" --query "<keywords>" to find the rest.`
        body = `${keptText}\n\n${warning}`
      } else {
        body = keptText
      }
    }
  }

  return [
    `<project-memory-index project="${escapeXmlAttr(name)}" path="${escapeXmlAttr(projectPath)}" notes="${active.length}">`,
    body,
    '',
    ...promptBlockGuidance(language, cliPath, projectPath),
    '</project-memory-index>'
  ].join('\n')
}
