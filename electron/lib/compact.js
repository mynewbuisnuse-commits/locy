// LOCY — this app was made by Abalayla (Ammar)

const HISTORY_NOTES_NAME = 'earlier_conversation_notes'
const NOTES_RULE = 'Background from earlier in this chat. Never mention, quote or acknowledge these notes, or that anything was shortened. Just answer the latest message naturally.'
const CUT_MARK = '[…]'
const IMAGE_TOKENS = 320

export function estimateTokens(text) {
  const value = String(text || '')
  let total = 0
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    total += code < 128 ? 0.27 : code >= 0x2e80 ? 0.9 : 0.5
  }
  return Math.max(1, Math.ceil(total))
}

function contentText(content) {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content.map((part) => {
      if (typeof part === 'string') return part
      if (part?.type === 'text') return part.text || ''
      return ''
    }).join('\n')
  }
  return ''
}

function messageTokens(message) {
  let count = 4
  if (typeof message.content === 'string') return count + estimateTokens(message.content)
  if (Array.isArray(message.content)) {
    for (const part of message.content) {
      if (part?.type === 'text') count += estimateTokens(part.text)
      else if (part?.type === 'image_url') count += IMAGE_TOKENS
    }
  }
  return count
}

export function promptTokenEstimate(messages) {
  let count = 0
  for (const message of messages) count += messageTokens(message)
  return count
}

function cutAtBoundary(text, index, direction) {
  const window = 80
  if (direction === 'forward') {
    const slice = text.slice(index, index + window)
    const edge = slice.search(/[\n ]/)
    return edge === -1 ? index : index + edge + 1
  }
  const slice = text.slice(Math.max(0, index - window), index)
  const edge = Math.max(slice.lastIndexOf('\n'), slice.lastIndexOf(' '))
  return edge === -1 ? index : index - (slice.length - edge)
}

function middleOut(text, maxTokens, headRatio = 0.6) {
  const value = String(text || '')
  const tokens = estimateTokens(value)
  if (tokens <= maxTokens) return value
  const keep = Math.max(40, Math.floor(value.length * (maxTokens / tokens) * 0.94) - CUT_MARK.length - 2)
  const headChars = Math.floor(keep * headRatio)
  const tailChars = keep - headChars
  const head = value.slice(0, cutAtBoundary(value, headChars, 'back')).trimEnd()
  const tail = value.slice(cutAtBoundary(value, value.length - tailChars, 'forward')).trimStart()
  return `${head}\n${CUT_MARK}\n${tail}`
}

function tailOnly(text, maxTokens) {
  const value = String(text || '')
  const tokens = estimateTokens(value)
  if (tokens <= maxTokens) return value
  const keep = Math.max(40, Math.floor(value.length * (maxTokens / tokens) * 0.94))
  const start = cutAtBoundary(value, value.length - keep, 'forward')
  return value.slice(start)
}

function withText(message, text) {
  if (typeof message.content === 'string') return { ...message, content: text }
  if (!Array.isArray(message.content)) return { ...message, content: text }
  let placed = false
  const content = []
  for (const part of message.content) {
    if (part?.type === 'text') {
      if (!placed) { content.push({ ...part, text }); placed = true }
      continue
    }
    content.push(part)
  }
  if (!placed) content.unshift({ type: 'text', text })
  return { ...message, content }
}

function shrinkMessage(message, maxTokens) {
  const overhead = message.content && Array.isArray(message.content)
    ? message.content.filter((part) => part?.type === 'image_url').length * IMAGE_TOKENS
    : 0
  const room = Math.max(48, maxTokens - 4 - overhead)
  const text = contentText(message.content)
  const next = message.role === 'assistant' ? tailOnly(text, room) : middleOut(text, room)
  return next === text ? message : withText(message, next)
}

function oneLine(text, limit) {
  const flat = String(text || '')
    .replace(/<attached_files>[\s\S]*?<\/attached_files>/g, '[attached files]')
    .replace(/```[\s\S]*?(```|$)/g, '[code]')
    .replace(/\s+/g, ' ')
    .trim()
  if (flat.length <= limit) return flat
  const cut = flat.slice(0, limit)
  const space = cut.lastIndexOf(' ')
  return `${(space > limit * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`
}

function buildNotes(dropped, maxTokens) {
  let lines = []
  for (const message of dropped) {
    if (!message || message.role === 'system') continue
    const text = contentText(message.content)
    if (!text.trim()) continue
    if (message.role === 'user') {
      lines.push(`User: ${oneLine(text, 220)}`)
    } else {
      const flat = oneLine(text, 100000)
      const body = flat.length > 220 ? `${oneLine(flat, 140)} … ${flat.slice(-70).trimStart()}` : flat
      lines.push(`Assistant: ${body}`)
    }
  }
  if (!lines.length) return ''
  const assemble = (head, tail, cut) => [...head, ...(cut ? [CUT_MARK] : []), ...tail]
  const head = lines.slice(0, 2)
  const tail = lines.slice(2)
  let cut = false
  while (estimateTokens(assemble(head, tail, cut).join('\n')) > maxTokens && tail.length > 2) {
    tail.shift()
    cut = true
  }
  lines = assemble(head, tail, cut)
  if (estimateTokens(lines.join('\n')) > maxTokens) {
    const each = Math.max(40, Math.floor((maxTokens * 3) / Math.max(1, lines.length)))
    lines = lines.map((line) => oneLine(line, each))
  }
  let notes = lines.join('\n')
  if (estimateTokens(notes) > maxTokens) notes = middleOut(notes, maxTokens, 0.4)
  return notes
}

function wrapNotes(notes) {
  return `<${HISTORY_NOTES_NAME}>\n${NOTES_RULE}\n${notes}\n</${HISTORY_NOTES_NAME}>`
}

const NOTES_OVERHEAD = estimateTokens(wrapNotes('')) + 8

export function compactMessages(messages, { contextTokens, replyTokens, pinTail = 1 } = {}) {
  const context = Math.max(512, Number(contextTokens) || 4096)
  const reply = Math.max(64, Number(replyTokens) || 512)
  const budget = Math.max(384, context - Math.min(reply, Math.floor(context / 2)) - 64)
  if (promptTokenEstimate(messages) <= budget) return messages

  const systems = messages.filter((message) => message?.role === 'system')
  const rest = messages.filter((message) => message && message.role !== 'system')

  let systemText = systems.map((message) => contentText(message.content)).filter(Boolean).join('\n\n')
  const systemCap = Math.floor(budget * 0.55)
  systemText = middleOut(systemText, systemCap, 0.38)
  const systemTokens = systemText ? estimateTokens(systemText) + 4 : 0

  let lastUser = -1
  for (let i = rest.length - 1; i >= 0; i -= 1) {
    if (rest[i].role === 'user') { lastUser = i; break }
  }
  const pinStart = Math.max(0, Math.min(rest.length - Math.max(1, pinTail), lastUser === -1 ? rest.length : lastUser))
  let pinned = rest.slice(pinStart)
  const history = rest.slice(0, pinStart)

  const tailRoom = budget - systemTokens - NOTES_OVERHEAD - Math.min(160, Math.floor(budget * 0.12))
  for (let pass = 0; pass < 8; pass += 1) {
    const total = promptTokenEstimate(pinned)
    if (total <= tailRoom) break
    let biggest = 0
    pinned.forEach((message, index) => {
      if (messageTokens(message) > messageTokens(pinned[biggest])) biggest = index
    })
    const excess = total - tailRoom
    const target = Math.max(64, messageTokens(pinned[biggest]) - excess)
    const shrunk = shrinkMessage(pinned[biggest], target)
    if (shrunk === pinned[biggest]) break
    pinned = pinned.map((message, index) => (index === biggest ? shrunk : message))
  }

  const historyRoom = Math.max(0, budget - systemTokens - promptTokenEstimate(pinned))
  const perMessage = Math.max(120, Math.floor(historyRoom * 0.4))
  const capped = history.map((message) => (messageTokens(message) > perMessage ? shrinkMessage(message, perMessage) : message))

  let kept = capped
  let dropped = []
  let notes = ''
  if (promptTokenEstimate(capped) > historyRoom) {
    const notesCap = Math.max(60, Math.min(Math.floor(budget * 0.12), historyRoom - NOTES_OVERHEAD))
    const room = Math.max(0, historyRoom - notesCap - NOTES_OVERHEAD)
    kept = []
    let used = 0
    for (let i = capped.length - 1; i >= 0; i -= 1) {
      const cost = messageTokens(capped[i])
      if (used + cost > room) break
      used += cost
      kept.unshift(capped[i])
    }
    while (kept.length && kept[0].role !== 'user') kept.shift()
    dropped = history.slice(0, history.length - kept.length)
    notes = buildNotes(dropped, Math.max(60, notesCap))
  }

  const systemContent = [systemText, notes ? wrapNotes(notes) : ''].filter(Boolean).join('\n\n')
  const out = []
  if (systemContent) out.push({ role: 'system', content: systemContent })
  return [...out, ...kept, ...pinned]
}

export function openFence(text) {
  let open = null
  for (const line of String(text || '').split('\n')) {
    const match = line.match(/^\s*```(\S*)/)
    if (!match) continue
    open = open === null ? match[1] : null
  }
  return open
}

function tailOfReply(text, maxTokens) {
  let slice = String(text || '').slice(-maxTokens * 4)
  while (estimateTokens(slice) > maxTokens && slice.length > 200) slice = slice.slice(Math.ceil(slice.length * 0.15))
  if (slice.length < text.length) {
    const edge = slice.indexOf('\n')
    if (edge !== -1 && edge < slice.length * 0.3) slice = slice.slice(edge + 1)
  }
  return slice
}

export function buildContinuation(baseMessages, partial, { contextTokens, replyTokens, final = false } = {}) {
  const context = Math.max(512, Number(contextTokens) || 4096)
  const tail = tailOfReply(partial, Math.max(200, Math.floor(context * 0.2)))
  const fence = openFence(partial)
  const instruction = [
    'Your previous reply hit the length limit and stopped part-way. Continue it from the exact point where it stopped, beginning with the very next word. Do not repeat anything already written. Do not greet, apologize, or mention this instruction. Keep the same language and formatting.',
    fence !== null ? `You are inside an open ${fence ? `${fence} ` : ''}code block: keep writing the code and do not open a new code fence.` : '',
    final ? 'This is the last part: finish concisely and close any open code block.' : '',
  ].filter(Boolean).join(' ')
  return compactMessages([
    ...baseMessages,
    { role: 'assistant', content: tail },
    { role: 'user', content: instruction },
  ], { contextTokens, replyTokens, pinTail: 3 })
}

const PREAMBLE_START = /^\W*(sure|certainly|of course|okay|ok|alright|all right|got it|absolutely|continuing|continued|here(?:'s| is)|picking up|resuming|as requested|apolog\w*|sorry|تمام|حاضر|أكيد|اكيد|طبعا|طبعًا|ماشي|معلش|آسف|اسف|كمّل|كمل|استكمالا|استكمالًا|بكمل|هكمل|هكمّل)/i
const PREAMBLE_MEANING = /(continu|resum|pick(?:ing)? up|where (?:i|we|it) (?:left|stopped)|rest of|cut off|apolog|sorry|as requested|كمل|كمّل|استكمال|تكملة|أكمل|اكمل|آسف|اسف|معلش|قطع|وقف)/i
const LABEL_LINE = /^\s*[[(*_]*\s*(?:continued|continuation|تكملة|استكمال)\s*[\])*_]*\s*:?\s*(?:\n|$)/i

const HEAD_CHARS = 40

function normalized(text) {
  return String(text || '').replace(/\s+/g, ' ').trim()
}

export function cleanContinuation(raw, prior) {
  const before = String(prior || '')
  let text = String(raw || '')

  const a = normalized(before.slice(0, 200)).slice(0, HEAD_CHARS)
  const b = normalized(text.slice(0, 200)).slice(0, HEAD_CHARS)
  if (a.length >= HEAD_CHARS && a === b) return { text: '', restarted: true }

  text = text.replace(/^\s*(?:\.{2,}|…)\s*/, '')
  const firstEnd = text.indexOf('\n')
  const firstLine = firstEnd === -1 ? text : text.slice(0, firstEnd)
  if (firstLine.length <= 160 && PREAMBLE_START.test(firstLine) && PREAMBLE_MEANING.test(firstLine)) {
    text = firstEnd === -1 ? '' : text.slice(firstEnd + 1)
  }
  text = text.replace(LABEL_LINE, '')

  if (openFence(before) !== null) text = text.replace(/^\s*```\S*[ \t]*\n/, '')

  const maxOverlap = Math.min(400, text.length, before.length)
  for (let size = maxOverlap; size >= 12; size -= 1) {
    if (before.endsWith(text.slice(0, size))) { text = text.slice(size); break }
  }
  const head = text.slice(0, 48)
  if (head.trim().length >= 24) {
    const window = before.slice(-2000)
    const at = window.lastIndexOf(head)
    if (at !== -1) {
      const repeated = window.slice(at)
      if (text.startsWith(repeated)) text = text.slice(repeated.length)
      else if (repeated.startsWith(text)) text = ''
    }
  }

  if (/[ \t]$/.test(before)) text = text.replace(/^[ \t]+/, '')
  if (/\n$/.test(before)) text = text.replace(/^(?:[ \t]*\n)+/, '')
  if (/[.!?؟:]$/.test(before) && /^[\p{Lu}\p{Lo}]/u.test(text)) text = ` ${text}`
  return { text, restarted: false }
}

const GATE_HOLD = 240

export class ContinuationGate {
  constructor(prior) {
    this.prior = String(prior || '')
    this.buffer = ''
    this.settled = false
    this.restarted = false
  }

  push(piece) {
    if (this.restarted) return ''
    if (this.settled) return piece
    this.buffer += piece
    if (this.buffer.length < GATE_HOLD) return ''
    return this.settle()
  }

  flush() {
    if (this.restarted || this.settled || !this.buffer) return ''
    return this.settle()
  }

  settle() {
    const result = cleanContinuation(this.buffer, this.prior)
    this.buffer = ''
    if (result.restarted) {
      this.restarted = true
      return ''
    }
    this.settled = true
    return result.text
  }
}
