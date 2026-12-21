// LOCY — this app was made by Abalayla (Ammar)

const ROUTER_LABELS = ['TALK', 'EXPLAIN', 'SOLVE', 'EXAM', 'QUIZ', 'SUMMARY', 'CONTINUE', 'OTHER']

const ROUTER_KINDS = ['talk', 'explain', 'solve', 'exam', 'quiz', 'summary', 'study', 'agent', 'export']
const ROUTER_META = ['none', 'shorten', 'expand', 'simplify', 'keypoints']
const ROUTER_TARGETS = ['unit', 'lesson', 'chapter', 'page', 'whole', 'none']
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩'

function latinDigits(value) {
  return String(value ?? '').replace(/[٠-٩]/g, (digit) => String(ARABIC_DIGITS.indexOf(digit)))
}

function fieldOf(text, name) {
  const match = String(text ?? '').match(new RegExp(`^\\s*(?:[-*•]\\s*)?\\**\\s*${name}\\s*\\**\\s*[:：]\\s*\\**\\s*(.*)$`, 'im'))
  return match ? match[1].trim() : null
}

function firstToken(value) {
  const match = String(value ?? '').toLowerCase().match(/[a-z_]+/)
  return match ? match[0] : ''
}

function enumField(text, name, allowed, fallback) {
  const value = fieldOf(text, name)
  if (value === null) return fallback
  const token = firstToken(value)
  return allowed.includes(token) ? token : fallback
}

function boolField(text, name) {
  const value = fieldOf(text, name)
  if (value === null) return false
  const token = firstToken(value)
  return token === 'yes' || token === 'true' || token === '1' || token === 'نعم'
}

function textField(text, name) {
  const value = fieldOf(text, name)
  if (value === null) return null
  const cleaned = value
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned || /^none[.\s]*$/i.test(cleaned)) return null
  return cleaned
}

function numberField(text, name) {
  const value = fieldOf(text, name)
  if (value === null) return null
  const match = latinDigits(value).match(/\d+/)
  return match ? match[0] : null
}

function scanKind(text) {
  const lower = String(text ?? '').toLowerCase()
  let best = null
  let at = Infinity
  for (const kind of ROUTER_KINDS) {
    const index = lower.search(new RegExp(`\\b${kind}\\b`))
    if (index >= 0 && index < at) {
      at = index
      best = kind
    }
  }
  return best
}

export function parseRouterReply(reply) {
  const text = String(reply ?? '')
  const kindValue = fieldOf(text, 'KIND')
  const kindToken = kindValue === null ? scanKind(text) : firstToken(kindValue)
  const kind = kindToken && ROUTER_KINDS.includes(kindToken) ? kindToken : null
  return {
    kind,
    aboutBook: boolField(text, 'ABOUT_BOOK'),
    followUp: boolField(text, 'FOLLOW_UP'),
    meta: enumField(text, 'META', ROUTER_META, 'none'),
    newTopic: boolField(text, 'NEW_TOPIC'),
    target: enumField(text, 'TARGET', ROUTER_TARGETS, 'none'),
    number: numberField(text, 'NUMBER'),
    title: textField(text, 'TITLE'),
    source: textField(text, 'SOURCE'),
    search: textField(text, 'SEARCH'),
  }
}

export function parseBinaryRoute(reply) {
  const match = String(reply ?? '').match(/\b(TALK|WORK)\b/i)
  return match ? match[1].toLowerCase() : null
}

export function talkRoute() {
  return {
    kind: 'talk',
    aboutBook: false,
    followUp: false,
    meta: 'none',
    newTopic: false,
    target: 'none',
    number: null,
    title: null,
    source: null,
    search: null,
  }
}

export function mergeBinaryRoute(binary, parsed) {
  if (binary === 'talk') return talkRoute()
  if (binary === 'work' && parsed?.kind === 'talk') return { ...parsed, kind: 'explain' }
  return parsed
}

export function parseRouterLabel(reply) {
  const kind = parseRouterReply(reply).kind
  if (kind) return kind.toUpperCase()
  const text = String(reply || '').toUpperCase()
  let best = ''
  let at = Infinity
  for (const label of ROUTER_LABELS) {
    const index = text.search(new RegExp(`\\b${label}\\b`))
    if (index >= 0 && index < at) {
      at = index
      best = label
    }
  }
  return best
}

export function routeFromLabel(label, heuristic = {}, { hasQuestionPages = false } = {}) {
  const base = heuristic && typeof heuristic === 'object' ? heuristic : {}
  const routed = (tag, intent, mode) => ({ ...base, intent, mode, reason: `the model read the message as ${tag}` })
  switch (String(label || '').toUpperCase()) {
    case 'TALK':
      return { ...routed('TALK', 'chat', 'chat'), talk: true }
    case 'CONTINUE':
      return routed('CONTINUE', 'explain', 'chat')
    case 'EXPLAIN':
      return routed('EXPLAIN', 'explain', 'chat')
    case 'SOLVE':
      return routed('SOLVE', 'solve', hasQuestionPages ? 'job' : 'chat')
    case 'EXAM':
      return routed('EXAM', 'exam', 'job')
    case 'QUIZ':
      return routed('QUIZ', 'quiz', 'job')
    case 'SUMMARY':
      return routed('SUMMARY', 'summarize', 'job')
    default:
      return base
  }
}

export function routeFromReply(parsed, heuristic = {}, { hasQuestionPages = false } = {}) {
  const base = heuristic && typeof heuristic === 'object' ? heuristic : {}
  const kind = String(parsed?.kind || '').toLowerCase()
  const routed = (tag, intent, mode) => ({ ...base, intent, mode, reason: `the model read the message as ${tag}` })
  switch (kind) {
    case 'talk':
      return { ...routed('TALK', 'chat', 'chat'), talk: true }
    case 'explain':
      return routed('EXPLAIN', 'explain', 'chat')
    case 'solve':
      return routed('SOLVE', 'solve', hasQuestionPages ? 'job' : 'chat')
    case 'exam':
      return routed('EXAM', 'exam', 'job')
    case 'quiz':
      return routed('QUIZ', 'quiz', 'job')
    case 'summary':
      return routed('SUMMARY', 'summarize', 'job')
    case 'study':
      return routed('STUDY', 'study', 'job')
    case 'agent':
      return routed('AGENT', 'agent', 'job')
    case 'export':
      return routed('EXPORT', 'export', 'job')
    default:
      return base
  }
}

function scopeOf(target, entry) {
  if (!entry) return null
  const kind = target === 'page' ? 'page' : target === 'unit' ? 'unit' : 'chapter'
  return {
    kind,
    startPage: entry.startPage,
    endPage: entry.endPage,
    chapter: entry.title,
    label: entry.title || target,
  }
}

export function resolveRouterScope(parsed, toc = []) {
  const target = String(parsed?.target || 'none').toLowerCase()
  if (!target || target === 'none' || !ROUTER_TARGETS.includes(target)) return null
  const entries = (Array.isArray(toc) ? toc : [])
    .filter((entry) => entry && Number(entry.startPage) > 0)
    .map((entry) => ({
      title: String(entry.title || '').trim(),
      startPage: Number(entry.startPage),
      endPage: Math.max(Number(entry.startPage), Number(entry.endPage) || Number(entry.startPage)),
    }))
  if (!entries.length) return null

  const number = Number(latinDigits(parsed?.number || '')) || 0
  if (target === 'whole') {
    return { kind: 'all', startPage: 1, endPage: Math.max(...entries.map((entry) => entry.endPage)), label: 'the whole source' }
  }
  if (target === 'page') {
    if (!number) return null
    return { kind: 'page', startPage: number, endPage: number, label: `page ${number}` }
  }

  const title = String(parsed?.title || '').trim().toLowerCase()
  if (title && title !== 'none') {
    const direct = entries.find((entry) => entry.title.toLowerCase().includes(title))
    if (direct) return scopeOf(target, direct)
    const words = title.split(/[^\p{L}\p{N}]+/u).filter((word) => word.length >= 3)
    let best = null
    let bestScore = 0
    for (const entry of entries) {
      const entryTitle = entry.title.toLowerCase()
      const score = words.filter((word) => entryTitle.includes(word)).length
      if (score > bestScore) {
        bestScore = score
        best = entry
      }
    }
    if (best && bestScore >= Math.min(2, words.length)) return scopeOf(target, best)
  }

  if (!number) return null
  const typeWord = target === 'unit'
    ? /unit|الوحدة|وحدة|part/i
    : target === 'lesson'
      ? /lesson|درس/i
      : target === 'chapter'
        ? /chapter|فصل/i
        : /unit|lesson|chapter|درس|وحدة|فصل/i
  const typed = entries.filter((entry) => typeWord.test(entry.title))
  const pool = typed.length ? typed : entries
  const numbered = pool.find((entry) => new RegExp(`(?:^|\\D)${number}(?:\\D|$)`).test(entry.title))
  return scopeOf(target, numbered || pool[number - 1] || null)
}
