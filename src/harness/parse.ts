// LOCY — this app was made by Abalayla (Ammar)

import type { Intent, NextAction, ThinkResult } from './types'

const INTENTS: readonly Intent[] = [
  'smalltalk', 'explain', 'study', 'quiz', 'solve', 'exam', 'summarize', 'export',
]

function structuredChoice(reply: string): string {
  const match = /"choice"\s*:\s*"([^"]+)"/.exec(String(reply ?? ''))
  return match ? match[1].trim().toLowerCase() : ''
}

export function parseYesNo(reply: string): boolean | null {
  const choice = structuredChoice(reply)
  if (choice === 'yes') return true
  if (choice === 'no') return false
  const words = String(reply ?? '').toLowerCase().match(/[a-zأ-ي]+/g) || []
  const first = words[0] || ''
  if (['yes', 'yep', 'yeah', 'true', 'نعم'].includes(first)) return true
  if (['no', 'nope', 'false', 'لا'].includes(first)) return false
  return null
}

export function parseBookOrChat(reply: string): 'chat' | 'book' {
  const choice = structuredChoice(reply)
  if (choice) return choice === 'book' ? 'book' : 'chat'
  const text = String(reply ?? '').toLowerCase().trim()
  if (text.startsWith('book')) return 'book'
  if (text.startsWith('chat')) return 'chat'
  const hits = text.match(/\b(book|chat)\b/g) || []
  return hits[hits.length - 1] === 'book' ? 'book' : 'chat'
}

const PURPOSES: readonly Intent[] = ['explain', 'study', 'quiz', 'solve', 'summarize', 'export']

export function parsePurpose(reply: string): Intent {
  const choice = structuredChoice(reply)
  if (choice) return (PURPOSES.find((purpose) => purpose === choice) || 'explain') as Intent
  const text = String(reply ?? '').toLowerCase()
  const hits = [...text.matchAll(/\b(explain|study|quiz|solve|summarize|export)\b/g)].map((m) => m[1])
  return (hits[hits.length - 1] as Intent) || 'explain'
}

export function parseScope(reply: string): import('./types').ScopeAsk {
  const hits = String(reply ?? '').toLowerCase().match(/whole book|whole unit|one lesson|one page|book|unit|lesson|page/g) || []
  const word = hits[hits.length - 1] || ''
  if (word.includes('book')) return 'book'
  if (word.includes('unit')) return 'unit'
  if (word.includes('lesson')) return 'lesson'
  if (word.includes('page')) return 'page'
  return 'unknown'
}

export function parseWholeBook(reply: string): 'whole' | 'section' | 'unknown' {
  const choice = structuredChoice(reply)
  if (choice === 'whole' || choice === 'entire') return 'whole'
  if (choice === 'section' || choice === 'part') return 'section'
  if (choice) return 'unknown'
  const hits = String(reply ?? '').toLowerCase().match(/\b(whole|entire|section|part)\b/g) || []
  const word = hits[hits.length - 1] || ''
  if (word === 'whole' || word === 'entire') return 'whole'
  if (word === 'section' || word === 'part') return 'section'
  return 'unknown'
}

export function parseUnitScope(reply: string): 'unit' | 'section' | 'unknown' {
  const choice = structuredChoice(reply)
  if (choice === 'whole' || choice === 'whole unit' || choice === 'unit') return 'unit'
  if (choice === 'lesson' || choice === 'section') return 'section'
  if (choice) return 'unknown'
  const hits = String(reply ?? '').toLowerCase().match(/\b(whole unit|whole|unit|section|lesson)\b/g) || []
  const word = hits[hits.length - 1] || ''
  if (word === 'unit' || word === 'whole unit' || word === 'whole') return 'unit'
  if (word === 'section' || word === 'lesson') return 'section'
  return 'unknown'
}

function parseLessonPick(reply: string): string {
  const text = String(reply ?? '').replace(/\r/g, '')
  const matches = [...text.matchAll(/LESSON\s*[:：]\s*(.+)$/gim)]
  if (!matches.length) return ''
  const title = matches[matches.length - 1][1]
    .replace(/\s+/g, ' ')
    .replace(/^["“”']+|["“”']+$/g, '')
    .replace(/\s*\((?:pp?\.?|pages?)\s*[\d–\-—\s]+\)\s*$/i, '')
    .replace(/\s+(?:pp?\.?|pages?)\s*\d[\d–\-—\s]*$/i, '')
    .trim()
  if (!title || /^none\b/i.test(title)) return ''
  return title
}

export function parseLessonChoice(reply: string): { kind: 'whole' } | { kind: 'lesson'; title: string } | { kind: 'none' } {
  const text = String(reply ?? '').replace(/\r/g, '')
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  const exactWhole = (line: string) => /^whole[.!:]?$/i.test(line)
  if (exactWhole(lines[0] || '')) return { kind: 'whole' }
  const title = parseLessonPick(text)
  if (title) return { kind: 'lesson', title }
  const last = lines[lines.length - 1] || ''
  if (/\bwhole[.!:]?\s*$/i.test(last)) return { kind: 'whole' }
  return { kind: 'none' }
}

export function parseMenuChoice(reply: string, ids: string[]): string | null {
  const valid = new Set(ids.map((id) => id.toUpperCase()))
  const text = String(reply ?? '').replace(/[٠-٩۰-۹]/g, (d) => String(d.charCodeAt(0) & 0x0f))
  const jsonId = /"id"\s*:\s*"([^"]+)"/.exec(text)?.[1]?.trim().toUpperCase()
  if (jsonId) return valid.has(jsonId) ? jsonId : null
  const bare = text.trim().replace(/[.!:]$/, '').toUpperCase()
  if ((bare === 'ALL' || bare === 'NONE') && valid.has(bare)) return bare
  const candidates: Array<{ id: string; at: number }> = []
  for (const m of text.matchAll(/\b(\d+\.\d+)\b/g)) {
    if (valid.has(m[1])) candidates.push({ id: m[1], at: m.index })
  }
  for (const m of text.matchAll(/(?<![\d.])(\d{1,3})(?![\d.])/g)) {
    if (valid.has(m[1])) candidates.push({ id: m[1], at: m.index })
  }
  if (!candidates.length) return null
  candidates.sort((a, b) => a.at - b.at)
  return candidates[candidates.length - 1].id
}

export function parseFollowUpVote(reply: string): boolean | null {
  const choice = structuredChoice(reply)
  if (choice === 'followup' || choice === 'follow-up' || choice === 'follow') return true
  if (choice === 'new' || choice === 'newtopic' || choice === 'new-topic') return false
  if (choice) return null
  const word = String(reply ?? '').toLowerCase().match(/[a-z-]+/)?.[0] || ''
  if (word.startsWith('follow')) return true
  if (word === 'new' || word.startsWith('newtopic')) return false
  return null
}

export function parseThink(reply: string): ThinkResult {
  const text = String(reply ?? '').replace(/\r/g, '')
  const field = (name: string) => {
    const match = new RegExp(`^\\s*${name}\\s*[:：]\\s*(.+)$`, 'im').exec(text)
    return match ? match[1].trim() : ''
  }
  const rawIntent = field('INTENT').toLowerCase()
  const intent: Intent = (INTENTS.find((candidate) => rawIntent.startsWith(candidate)) || 'explain')
  const where = field('WHERE')
  return {
    intent,
    wants: field('WANTS'),
    where: /^unknown\b/i.test(where) ? '' : where,
    plan: field('PLAN'),
    notInBook: /^unknown\b/i.test(where) && /not (in|on)|does not (contain|cover)|no page/i.test(`${field('WANTS')} ${field('PLAN')}`),
  }
}

export function parseNext(reply: string): NextAction {
  const line = String(reply ?? '').trim().split(/\r?\n/).map((part) => part.trim()).filter(Boolean)[0] || ''
  if (/^done\b/i.test(line)) return { kind: 'done' }
  if (/^contents?\b/i.test(line)) return { kind: 'contents' }

  const exercises = /^exercises?(?:\s+(\d{1,4})\s*(?:-|–|to)\s*(\d{1,4}))?\b/i.exec(line)
  if (exercises) {
    return exercises[1]
      ? { kind: 'exercises', start: Math.min(Number(exercises[1]), Number(exercises[2])), end: Math.max(Number(exercises[1]), Number(exercises[2])) }
      : { kind: 'exercises' }
  }

  const outline = /^outline\s*[:：]?\s*(\d{1,4})\s*(?:-|–|to)\s*(\d{1,4})\b/i.exec(line)
  if (outline) {
    const a = Number(outline[1])
    const b = Number(outline[2])
    return { kind: 'outline', start: Math.min(a, b), end: Math.max(a, b) }
  }

  const headings = /^headings?\s*[:：]?\s*(.+)$/i.exec(line)
  if (headings && headings[1].trim()) return { kind: 'headings', query: headings[1].trim() }

  const snippets = /^snippets?\s*[:：]?\s*(.+)$/i.exec(line)
  if (snippets && snippets[1].trim()) return { kind: 'snippets', query: snippets[1].trim() }

  const calculate = /^calculat(?:e|or)?\s*[:：]?\s*(.+)$/i.exec(line)
  if (calculate && calculate[1].trim()) return { kind: 'calculate', expression: calculate[1].trim() }

  const glossary = /^glossary\s*[:：]?\s*(.+)$/i.exec(line)
  if (glossary && glossary[1].trim()) return { kind: 'glossary', query: glossary[1].trim() }

  const examples = /^examples?\s*[:：]?\s*(.+)$/i.exec(line)
  if (examples && examples[1].trim()) return { kind: 'examples', query: examples[1].trim() }

  const rangeTool = /^(formulas?|quiz|questions?|summary|summari[sz]e)\s*[:：]?\s*(\d{1,4})\s*(?:-|–|to)\s*(\d{1,4})\b/i.exec(line)
  if (rangeTool) {
    const a = Number(rangeTool[2])
    const b = Number(rangeTool[3])
    const range = { start: Math.min(a, b), end: Math.max(a, b) }
    const name = rangeTool[1].toLowerCase()
    if (name.startsWith('formula')) return { kind: 'formulas', ...range }
    if (name.startsWith('summar')) return { kind: 'summary', ...range }
    return { kind: 'quiz', ...range }
  }

  const nextPage = /^next\s+(\d{1,4})\b/i.exec(line)
  if (nextPage) return { kind: 'next', page: Number(nextPage[1]) }
  const prevPage = /^prev(?:ious)?\s+(\d{1,4})\b/i.exec(line)
  if (prevPage) return { kind: 'prev', page: Number(prevPage[1]) }

  const compare = /^compare\s+(\d{1,4})\s*(?:-|–|to)\s*(\d{1,4})\s+(\d{1,4})\s*(?:-|–|to)\s*(\d{1,4})\b/i.exec(line)
  if (compare) {
    const a = Number(compare[1]); const b = Number(compare[2]); const c = Number(compare[3]); const d = Number(compare[4])
    return { kind: 'compare', aStart: Math.min(a, b), aEnd: Math.max(a, b), bStart: Math.min(c, d), bEnd: Math.max(c, d) }
  }

  const read = /^(?:read\s*)?(\d{1,4})\s*(?:-|–|to)\s*(\d{1,4})\b/i.exec(line)
  if (read) {
    const a = Number(read[1])
    const b = Number(read[2])
    if (a >= 1 && b >= 1) return { kind: 'read', start: Math.min(a, b), end: Math.max(a, b) }
  }
  const readOne = /^(?:read|p(?:age)?\.?)\s*(\d{1,4})$/i.exec(line)
  if (readOne) {
    const page = Number(readOne[1])
    return { kind: 'read', start: page, end: page }
  }

  const search = /^(?:search|find)\s*[:：]?\s*(.+)$/i.exec(line)
  if (search && search[1].trim()) return { kind: 'search', query: search[1].trim() }

  return { kind: 'done' }
}

type LocateResult =
  | { kind: 'pages'; start: number; end: number }
  | { kind: 'section'; name: string }
  | { kind: 'number'; n: number; sectionKind?: 'unit' | 'lesson' | null }
  | { kind: 'notfound' }
  | { kind: 'unknown' }

function locateSectionKind(word: string): 'unit' | 'lesson' | null {
  const w = word.toLowerCase()
  if (w === 'lesson' || w === 'درس') return 'lesson'
  if (['unit', 'chapter', 'section', 'part', 'الوحدة', 'وحدة', 'فصل'].includes(w)) return 'unit'
  return null
}

export function parseLocate(reply: string): LocateResult {
  const line = String(reply ?? '')
    .replace(/[٠-٩۰-۹]/g, (d) => String(d.charCodeAt(0) & 0x0f))
    .trim().split(/\r?\n/).map((part) => part.trim()).filter(Boolean)[0] || ''
  if (/^notfound\b/i.test(line)) return { kind: 'notfound' }
  if (/\bnotfound\b/i.test(line)) return { kind: 'notfound' }

  const section = /^(section|part|chapter|unit|lesson)\s*[:：]\s*(.+)$/i.exec(line)
  if (section) {
    const name = section[2].trim().replace(/^["'`]|["'`]$/g, '')
    if (/^\d{1,3}$/.test(name)) return { kind: 'number', n: Number(name), sectionKind: locateSectionKind(section[1]) }
    const positional = /^(unit|lesson|chapter|section|part|الوحدة|وحدة|درس|فصل)\s*[:：]?\s*(\d{1,3})$/i.exec(name)
    if (positional) return { kind: 'number', n: Number(positional[2]), sectionKind: locateSectionKind(positional[1]) }
    if (name) return { kind: 'section', name }
  }

  const pages = /^pages?\s*[:：]?\s*(\d{1,4})\s*(?:-|–|to)\s*(\d{1,4})/i.exec(line)
  if (pages) {
    const a = Number(pages[1])
    const b = Number(pages[2])
    if (a >= 1 && b >= 1) return { kind: 'pages', start: Math.min(a, b), end: Math.max(a, b) }
  }
  const onePage = /^(?:pages?|p\.?)\s*[:：]?\s*(\d{1,4})\s*$/i.exec(line)
  if (onePage) {
    const page = Number(onePage[1])
    if (page >= 1) return { kind: 'pages', start: page, end: page }
  }

  const numbered = /^(unit|lesson|chapter|section|part|الوحدة|وحدة|درس|فصل)\s*[:：]?\s*(\d{1,3})\b/i.exec(line)
  if (numbered) return { kind: 'number', n: Number(numbered[2]), sectionKind: locateSectionKind(numbered[1]) }

  if (/^\d{1,4}$/.test(line)) return { kind: 'number', n: Number(line) }

  if (/\bnotfound\b/i.test(String(reply ?? ''))) return { kind: 'notfound' }

  return { kind: 'unknown' }
}

export function looksLikeAcknowledgement(message: string): boolean {
  const text = String(message ?? '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim()
  if (!text) return false
  if (text.length > 24) return false
  if (/\d/.test(text)) return false
  const words = text.split(' ')
  const allowed = new Set([
    'ok', 'okay', 'k', 'kk', 'thx', 'thanks', 'thank', 'you', 'u', 'ty', 'nice', 'cool', 'great',
    'yes', 'no', 'sure', 'got', 'it', 'anyway', 'a', 'lot', 'much', 'my', 'bro', 'brother', 'so', 'really', 'very',
    'locy', 'لوسي', 'لووسي', 'يا', 'يالوسي',
    'شكرا', 'شكرًا', 'شكر', 'تمام', 'ماشي', 'أوكي', 'اوكي', 'اوك', 'طيب', 'حلو', 'بس',
  ])
  if (!allowed.has(words[0])) return false
  return words.every((word) => allowed.has(word) || word.length <= 2)
}
