// LOCY — this app was made by Abalayla (Ammar)
import type { SourceChunk } from '@/types'

function formatCitation(chunk: SourceChunk): string {
  const pages = chunk.pageStart === chunk.pageEnd ? `${chunk.pageStart}` : `${chunk.pageStart}–${chunk.pageEnd}`
  return `p. ${pages}`
}

export function buildSourceContext(chunks: SourceChunk[], maxChars = 2400): string {
  const parts: string[] = []
  let used = 0
  for (const chunk of chunks) {
    const heading = `[${chunk.sourceName || 'source'} · ${formatCitation(chunk)}${chunk.chapter ? ` · ${chunk.chapter}` : ''}]\n`
    const remaining = maxChars - used
    if (remaining <= heading.length + 24) break
    const text = String(chunk.text || '').trim()
    const block = `${heading}${text}`
    if (block.length <= remaining) {
      parts.push(block)
      used += block.length
      continue
    }
    const excerpt = text.slice(0, Math.max(24, remaining - heading.length - 1)).trimEnd()
    if (excerpt) {
      parts.push(`${heading}${excerpt}…`)
      used = maxChars
    }
    break
  }
  return parts.join('\n\n')
}

type QuestionType = 'multiple-choice' | 'true-false' | 'fill-blank' | 'essay'

export interface ExamQuestion {
  id: string
  type: QuestionType
  prompt: string
  options?: string[]
  answer: string
  accepted?: string[]
  explanation?: string
  pageStart?: number
  pageEnd?: number
  sourceName?: string
}

function normalizeAnswer(value: string): string {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
}

export function gradeObjective(question: ExamQuestion, given: string): { correct: boolean | null; expected: string } {
  if (question.type === 'essay') return { correct: null, expected: question.answer }
  const norm = normalizeAnswer(given)
  const expected = normalizeAnswer(question.answer)
  const candidates = [expected, ...(question.accepted || []).map(normalizeAnswer)]
  if (question.type === 'multiple-choice') {
    const letter = norm.slice(0, 1)
    const byLetter = /^[a-d]$/.test(letter) && question.options
      ? normalizeAnswer(question.options['abcd'.indexOf(letter)] || '')
      : ''
    return { correct: candidates.includes(norm) || Boolean(byLetter && byLetter === expected), expected: question.answer }
  }
  return { correct: candidates.includes(norm), expected: question.answer }
}

export interface ReviewItem {
  id: string
  question: string
  correct: string
  given: string
  sourceName?: string
  pageStart?: number
  pageEnd?: number
  createdAt: string
  dueAt: string
  intervalDays: number
  reviews: number
}


export function dueDate(from: Date, intervalDays: number): string {
  const date = new Date(from.getTime() + intervalDays * 86_400_000)
  return date.toISOString()
}

export function isDue(item: ReviewItem, now = new Date()): boolean {
  return new Date(item.dueAt).getTime() <= now.getTime()
}

export interface Flashcard {
  id: string
  front: string
  back: string
  sourceName?: string
  pageStart?: number
  pageEnd?: number
}

function extractJson(text: string): unknown | null {
  const raw = String(text || '')
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const body = fenced ? fenced[1] : raw
  const start = body.search(/[[{]/)
  if (start < 0) return null
  const end = Math.max(body.lastIndexOf(']'), body.lastIndexOf('}'))
  if (end < start) return null
  try {
    return JSON.parse(body.slice(start, end + 1))
  } catch {
    return null
  }
}

function coerceQuestion(raw: Record<string, unknown>, index: number): ExamQuestion | null {
  const prompt = String(raw.prompt ?? raw.question ?? '').trim()
  const answer = String(raw.answer ?? raw.correct ?? '').trim()
  if (!prompt || !answer) return null
  const typeRaw = String(raw.type ?? '').toLowerCase()
  const type: QuestionType = /mult|choice|mcq/.test(typeRaw) ? 'multiple-choice'
    : /true|false|tf/.test(typeRaw) ? 'true-false'
    : /essay|short/.test(typeRaw) ? 'essay'
    : Array.isArray(raw.options) ? 'multiple-choice' : /true|false/i.test(answer) ? 'true-false' : 'fill-blank'
  const options = Array.isArray(raw.options) ? raw.options.map((o) => String(o)) : undefined
  return {
    id: String(raw.id ?? `q${index + 1}`),
    type,
    prompt,
    options,
    answer,
    accepted: Array.isArray(raw.accepted) ? raw.accepted.map((a) => String(a)) : undefined,
    explanation: raw.explanation ? String(raw.explanation) : undefined,
    pageStart: Number(raw.pageStart ?? raw.page ?? NaN) || undefined,
    pageEnd: Number(raw.pageEnd ?? raw.page ?? NaN) || undefined,
    sourceName: raw.sourceName ? String(raw.sourceName) : undefined,
  }
}

export function parseExam(text: string): ExamQuestion[] | null {
  const json = extractJson(text)
  const list = Array.isArray(json) ? json : (json && Array.isArray((json as Record<string, unknown>).questions) ? (json as Record<string, unknown>).questions as unknown[] : null)
  if (!list) return null
  const questions: ExamQuestion[] = []
  list.forEach((item, index) => {
    if (item && typeof item === 'object') {
      const q = coerceQuestion(item as Record<string, unknown>, index)
      if (q) questions.push(q)
    }
  })
  return questions.length ? questions : null
}

export function parseFlashcards(text: string): Flashcard[] | null {
  const json = extractJson(text)
  const list = Array.isArray(json) ? json : (json && Array.isArray((json as Record<string, unknown>).cards) ? (json as Record<string, unknown>).cards as unknown[] : null)
  if (!list) return null
  const cards: Flashcard[] = []
  list.forEach((item, index) => {
    if (!item || typeof item !== 'object') return
    const raw = item as Record<string, unknown>
    const front = String(raw.front ?? raw.question ?? raw.q ?? '').trim()
    const back = String(raw.back ?? raw.answer ?? raw.a ?? '').trim()
    if (!front || !back) return
    cards.push({
      id: String(raw.id ?? `c${index + 1}`),
      front,
      back,
      sourceName: raw.sourceName ? String(raw.sourceName) : undefined,
      pageStart: Number(raw.pageStart ?? raw.page ?? NaN) || undefined,
      pageEnd: Number(raw.pageEnd ?? raw.page ?? NaN) || undefined,
    })
  })
  return cards.length ? cards : null
}

export function buildExamPrompt(context: string, opts: { count: number; types?: QuestionType[]; difficulty?: string; scopeLabel?: string }): string {
  const types = opts.types?.length ? opts.types.join(', ') : 'multiple-choice, true-false, fill-blank'
  return [
    `Create ${opts.count} exam questions about ${opts.scopeLabel || 'the material below'}.`,
    `Use only these types: ${types}. Difficulty: ${opts.difficulty || 'normal'}.`,
    `Return ONLY a JSON array. Each item: {"type":"multiple-choice|true-false|fill-blank","prompt":"...","options":["...","..."],"answer":"exact answer or option text","explanation":"why","page":<page number>}.`,
    `For multiple-choice give 4 options and make answer match one option exactly. For true-false the answer is "true" or "false".`,
    `Do not include anything outside the JSON array.`,
    '',
    context,
  ].join('\n')
}

function noteSentences(notes: string): string[] {
  return String(notes).split(/(?<=[.!?؟])\s+(?=[A-Z"«**\u0600-\u06FF])/).filter(Boolean)
}

export function cardsFromNotes(notes: string, opts: { sourceName?: string; max?: number } = {}): Flashcard[] {
  const max = opts.max ?? 12
  const cards: Flashcard[] = []
  const seen = new Set<string>()
  const sentences = noteSentences(notes)
  for (const sentence of sentences) {
    if (cards.length >= max) break
    const term = /\*\*([^*]{3,60})\*\*/.exec(sentence)?.[1]?.trim().replace(/[:.]$/, '')
    if (!term) continue
    const key = term.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    const page = /\(pp?\.?\s*(\d{1,4})/i.exec(sentence)?.[1]
    const definition = sentence.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim()
    cards.push({
      id: `note-${crypto.randomUUID().slice(0, 8)}-${key.slice(0, 24)}`,
      front: `What is ${term}?`,
      back: definition.length > 320 ? `${definition.slice(0, 317)}…` : definition,
      sourceName: opts.sourceName,
      pageStart: page ? Number(page) : undefined,
    })
  }
  return cards
}

export function quizFromNotes(notes: string, opts: { sourceName?: string; max?: number } = {}): ExamQuestion[] {
  const max = opts.max ?? 6
  const questions: ExamQuestion[] = []
  for (const sentence of noteSentences(notes)) {
    if (questions.length >= max) break
    const page = /\(pp?\.?\s*(\d{1,4})/i.exec(sentence)?.[1]
    for (const bold of sentence.matchAll(/\*\*([^*]{4,80})\*\*/g)) {
      if (questions.length >= max) break
      const answer = bold[1].trim()
      if (answer.length < 4) continue
      const prompt = sentence
        .replace(bold[0], '_____')
        .replace(/\*\*/g, '')
        .replace(/\(pp?\.?\s*\d{1,4}(?:\s*[-–—]\s*\d{1,4})?\)/gi, '')
        .replace(/\s+/g, ' ')
        .trim()
      questions.push({
        id: `nq-${crypto.randomUUID().slice(0, 8)}`,
        type: 'fill-blank',
        prompt: prompt.endsWith('?') || prompt.endsWith('.') ? prompt : `${prompt}.`,
        answer,
        explanation: sentence.replace(/\*\*/g, '').trim().slice(0, 240),
        pageStart: page ? Number(page) : undefined,
        sourceName: opts.sourceName,
      } as ExamQuestion)
    }
  }
  return questions
}

export function buildFlashcardPrompt(context: string, opts: { count: number; scopeLabel?: string }): string {
  return [
    `Write ${opts.count} flashcards from ${opts.scopeLabel || 'the material below'}.`,
    `Return ONLY a JSON array. Each item: {"front":"question or term","back":"short answer","page":<page number>}.`,
    `Keep answers short. Do not invent facts that are not in the material.`,
    '',
    context,
  ].join('\n')
}

