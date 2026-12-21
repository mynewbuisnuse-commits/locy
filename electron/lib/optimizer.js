// LOCY — this app was made by Abalayla (Ammar)


const ARABIC = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/g
const CJK = /[\u3040-\u30FF\u3400-\u9FFF\uAC00-\uD7AF]/g

export function estimateTokens(text) {
  const value = String(text || '')
  if (!value) return 0
  const arabic = (value.match(ARABIC) || []).length
  const cjk = (value.match(CJK) || []).length
  const other = value.length - arabic - cjk
  return Math.ceil(arabic / 2.4 + cjk / 1.1 + other / 3.8)
}

function charsPerToken(text) {
  const tokens = estimateTokens(text)
  return tokens ? Math.max(1, String(text).length / tokens) : 3.8
}

const TATWEEL = /\u0640/g
const ARABIC_MARKS = /[\u064B-\u065F\u0670\u06D6-\u06ED]/g

export function compressText(text, { level = 'light' } = {}) {
  let out = String(text || '')
  if (!out) return ''
  out = out.replace(/\r\n?/g, '\n')
  out = out.replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, '')
  out = out.replace(TATWEEL, '')
  if (level === 'max') out = out.replace(ARABIC_MARKS, '')
  out = out.replace(/([A-Za-z]{2,})-\n([a-z]{2,})/g, '$1$2')
  out = out.replace(/(?:\s?\.){4,}/g, ' … ')
  out = out.replace(/[_=\-–—•·*~]{4,}/g, ' ')
  out = out.replace(/^\s*(?:[-–—]\s*)?(?:page|p\.|صفحة)?\s*[0-9٠-٩]{1,4}(?:\s*(?:of|\/|من)\s*[0-9٠-٩]{1,4})?\s*(?:[-–—]\s*)?$/gimu, '')
  out = out.replace(/([^\n])\n(?!\n)(?![-*•#>\d])/g, '$1 ')
  out = out.replace(/[ \t\u00A0]+/g, ' ')
  out = out.replace(/ ?\n ?/g, '\n')
  out = out.replace(/\n{3,}/g, '\n\n')
  out = out.replace(/([!?.،؟])\1{2,}/g, '$1')
  return out.trim()
}

function lineKey(line) {
  return line.toLowerCase().replace(/[0-9٠-٩]+/g, '#').replace(/\s+/g, ' ').trim()
}

export function stripRunningLines(blocks, { minShare = 0.5 } = {}) {
  if (!Array.isArray(blocks) || blocks.length < 3) return blocks
  const seen = new Map()
  const lines = blocks.map((block) => String(block.text || '').split('\n'))
  for (const set of lines) {
    const unique = new Set()
    if (set.length < 6) continue
    const edges = [...set.slice(0, 2), ...set.slice(-2)]
    for (const raw of edges) {
      const line = raw.trim()
      if (line.length < 4 || line.length > 90) continue
      unique.add(lineKey(line))
    }
    for (const key of unique) seen.set(key, (seen.get(key) || 0) + 1)
  }
  const threshold = Math.max(3, Math.ceil(blocks.length * minShare))
  const repeated = new Set([...seen].filter(([, count]) => count >= threshold).map(([key]) => key))
  if (!repeated.size) return blocks
  return blocks.map((block, i) => {
    if (lines[i].length < 6) return block
    const kept = lines[i].filter((raw, idx, all) => {
      const edge = idx < 2 || idx >= all.length - 2
      return !(edge && repeated.has(lineKey(raw.trim())))
    })
    const text = kept.join('\n').trim()
    return text.length >= 20 ? { ...block, text } : block
  })
}

function shingles(text, size = 5) {
  const words = String(text || '').toLowerCase().split(/\s+/).filter(Boolean)
  const set = new Set()
  if (words.length <= size) {
    if (words.length) set.add(words.join(' '))
    return set
  }
  for (let i = 0; i <= words.length - size; i += 1) set.add(words.slice(i, i + size).join(' '))
  return set
}

function jaccard(a, b) {
  if (!a.size || !b.size) return 0
  let shared = 0
  const [small, large] = a.size <= b.size ? [a, b] : [b, a]
  for (const item of small) if (large.has(item)) shared += 1
  return shared / (a.size + b.size - shared)
}

export function dedupeBlocks(blocks, { threshold = 0.7 } = {}) {
  const kept = []
  const prints = []
  for (const block of blocks || []) {
    const print = shingles(block.text)
    if (prints.some((other) => jaccard(print, other) >= threshold)) continue
    kept.push(block)
    prints.push(print)
  }
  return kept
}

function splitSentences(text) {
  const parts = String(text || '')
    .replace(/\n{2,}/g, ' ¶ ')
    .split(/(?<=[.!?؟…])\s+|\s¶\s/u)
    .map((part) => part.trim())
    .filter(Boolean)
  return parts
}

function queryTerms(query) {
  const raw = String(query || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || []
  return Array.from(new Set(raw.filter((term) => term.length >= 2)))
}

export function trimToBudget(text, { query = '', maxTokens = 400 } = {}) {
  const value = String(text || '').trim()
  if (!value) return ''
  if (estimateTokens(value) <= maxTokens) return value

  const sentences = splitSentences(value)
  if (sentences.length <= 1) {
    const chars = Math.max(60, Math.floor(maxTokens * charsPerToken(value)))
    return `${value.slice(0, chars).trimEnd()}…`
  }

  const terms = queryTerms(query)
  const scored = sentences.map((sentence, index) => {
    const lower = sentence.toLowerCase()
    let score = 0
    for (const term of terms) if (lower.includes(term)) score += 1 + Math.min(1, term.length / 8)
    if (index === 0) score += 1.2
    if (/[0-9٠-٩]/.test(sentence)) score += 0.4
    if (/\b(?:is|are|means|defined|called|known as)\b|يعرف|هو|هي|تعريف/i.test(sentence)) score += 0.5
    score += Math.max(0, 0.3 - index * 0.01)
    return { sentence, index, score, tokens: estimateTokens(sentence) + 1 }
  })

  const order = [...scored].sort((a, b) => b.score - a.score || a.index - b.index)
  const chosen = new Set()
  let used = 0
  for (const item of order) {
    if (used + item.tokens > maxTokens) continue
    chosen.add(item.index)
    used += item.tokens
  }
  if (!chosen.size) {
    const first = scored[0]
    const chars = Math.max(60, Math.floor(maxTokens * charsPerToken(first.sentence)))
    return `${first.sentence.slice(0, chars).trimEnd()}…`
  }

  const out = []
  let gap = false
  for (const item of scored) {
    if (chosen.has(item.index)) {
      if (gap && out.length) out.push('…')
      out.push(item.sentence)
      gap = false
    } else {
      gap = true
    }
  }
  if (gap) out.push('…')
  return out.join(' ')
}

export function optimizeBlocks(blocks, { query = '', budgetTokens = 1400, level = 'light', minBlockTokens = 60 } = {}) {
  const before = (blocks || []).reduce((sum, block) => sum + estimateTokens(block.text) + estimateTokens(block.label) + 2, 0)
  let work = (blocks || [])
    .map((block) => ({ ...block, text: compressText(block.text, { level }) }))
    .filter((block) => block.text.length >= 20)
  work = stripRunningLines(work).filter((block) => String(block.text).length >= 20)
  work = dedupeBlocks(work)

  if (!work.length) return { blocks: [], stats: { tokensBefore: before, tokensAfter: 0, saved: before, dropped: (blocks || []).length } }

  const overhead = work.reduce((sum, block) => sum + estimateTokens(block.label) + 3, 0)
  let room = Math.max(minBlockTokens * Math.min(work.length, 2), budgetTokens - overhead)

  const natural = work.map((block) => estimateTokens(block.text))
  const total = natural.reduce((a, b) => a + b, 0)
  let limits
  if (total <= room) {
    limits = natural
  } else {
    const weights = work.map((block, i) => (Number.isFinite(block.score) ? Math.max(0.2, block.score) : Math.max(0.2, 1 - i * 0.1)))
    const weightSum = weights.reduce((a, b) => a + b, 0)
    limits = weights.map((weight) => Math.max(minBlockTokens, Math.floor((room * weight) / weightSum)))
    let spare = 0
    limits = limits.map((limit, i) => {
      if (natural[i] < limit) { spare += limit - natural[i]; return natural[i] }
      return limit
    })
    if (spare > 0) {
      const hungry = limits.map((limit, i) => natural[i] > limit)
      const count = hungry.filter(Boolean).length || 1
      limits = limits.map((limit, i) => (hungry[i] ? Math.min(natural[i], limit + Math.floor(spare / count)) : limit))
    }
  }

  const out = []
  let used = 0
  for (let i = 0; i < work.length; i += 1) {
    const block = work[i]
    const left = budgetTokens - used - overhead
    if (out.length && left < minBlockTokens) break
    const cap = Math.max(minBlockTokens, Math.min(limits[i], left > 0 ? left : minBlockTokens))
    const text = trimToBudget(block.text, { query, maxTokens: cap })
    if (!text) continue
    out.push({ ...block, text })
    used += estimateTokens(text) + estimateTokens(block.label) + 3
  }

  const after = out.reduce((sum, block) => sum + estimateTokens(block.text) + estimateTokens(block.label) + 2, 0)
  return {
    blocks: out,
    stats: { tokensBefore: before, tokensAfter: after, saved: Math.max(0, before - after), dropped: (blocks || []).length - out.length },
  }
}

const INTENT_SHARE = {
  overview: 0.35,
  summarize: 0.4,
  page: 0.55,
  chapter: 0.5,
  range: 0.5,
  lookup: 0.4,
  explain: 0.45,
  solve: 0.45,
  exam: 0.3,
  quiz: 0.3,
  export: 0.3,
  chat: 0.3,
}

const INTENT_OUTPUT = {
  overview: 500,
  summarize: 700,
  page: 600,
  chapter: 800,
  range: 700,
  lookup: 400,
  explain: 700,
  solve: 900,
  exam: 1400,
  quiz: 1400,
  export: 1400,
  chat: 500,
}

export function budgetFor({ contextTokens = 4096, intent = 'chat', systemTokens = 350, historyTokens = 250 } = {}) {
  const ctx = Math.max(1024, Number(contextTokens) || 4096)
  const output = maxTokensFor(intent, ctx)
  const free = Math.max(300, ctx - systemTokens - historyTokens - output)
  const share = INTENT_SHARE[intent] ?? INTENT_SHARE.chat
  const evidence = Math.floor(free * Math.max(share, 0.35) + (ctx >= 8192 ? 400 : 0))
  return Math.max(400, Math.min(evidence, Math.floor(ctx * 0.6), 3600))
}

export function maxTokensFor(intent = 'chat', contextTokens = 4096, requested = null) {
  const cap = INTENT_OUTPUT[intent] ?? INTENT_OUTPUT.chat
  const window = Math.floor(Math.max(1024, Number(contextTokens) || 4096) / 4)
  const ceiling = Math.max(256, Math.min(cap, window))
  if (Number.isFinite(requested) && requested > 0) return Math.min(requested, Math.max(ceiling, 256))
  return ceiling
}

export function trimHistory(messages, { budgetTokens = 300, keepLast = 4, oldReplyTokens = 80, recentMessageTokens = 120 } = {}) {
  const list = Array.isArray(messages) ? messages.filter((m) => m && typeof m.content === 'string') : []
  if (!list.length) return []
  const recent = list.slice(-keepLast)
  const older = list.slice(0, -keepLast)
  const shortened = older.map((message) => (
    message.role === 'assistant'
      ? { ...message, content: trimToBudget(compressText(message.content), { maxTokens: oldReplyTokens }) }
      : { ...message, content: compressText(message.content) }
  ))
  const ordered = [
    ...shortened,
    ...recent.map((message) => ({
      ...message,
      content: trimToBudget(compressText(message.content), { maxTokens: recentMessageTokens }),
    })),
  ]
  const kept = []
  let used = 0
  for (let i = ordered.length - 1; i >= 0; i -= 1) {
    const cost = estimateTokens(ordered[i].content) + 4
    if (used + cost > budgetTokens) {
      if (!kept.length) {
        kept.unshift({ ...ordered[i], content: trimToBudget(ordered[i].content, { maxTokens: Math.max(40, budgetTokens - 4) }) })
      }
      break
    }
    kept.unshift(ordered[i])
    used += cost
  }
  return kept
}

export function compactPrompt(text) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n')
  const out = []
  let blank = 0
  let last = ''
  for (const raw of lines) {
    const line = raw.replace(/[ \t]+$/g, '')
    if (!line.trim()) {
      blank += 1
      if (blank <= 1 && out.length) out.push('')
      continue
    }
    blank = 0
    if (line === last && line.length > 12) continue
    out.push(line)
    last = line
  }
  while (out.length && !out[out.length - 1]) out.pop()
  return out.join('\n')
}

export function fitText(text, { query = '', maxTokens = 1800, level = 'light' } = {}) {
  const compact = compressText(text, { level })
  return trimToBudget(compact, { query, maxTokens })
}
