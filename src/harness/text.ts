// LOCY — this app was made by Abalayla (Ammar)

import type { BookSource, Intent, StudentTurn, TurnResult } from './types'

export function numberIn(text: string): number | null {
  const match = /(\d{1,3})/.exec(text)
  return match ? Number(match[1]) : null
}

export function kindIn(text: string): 'unit' | 'lesson' | 'chapter' | null {
  if (/\bunit\b|وحدة/.test(text)) return 'unit'
  if (/\bless?on\b|درس/.test(text)) return 'lesson'
  if (/\bchapter\b|فصل/.test(text)) return 'chapter'
  return null
}

export function firstSentence(text: string): string {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim()
  const stop = /[.!?]/.exec(flat.slice(0, 220))
  return stop ? flat.slice(0, stop.index + 1) : flat.slice(0, 160)
}

function stripExerciseBlocks(text: string): string {
  return String(text).split(/\n{2,}/).map((paragraph) => {
    const letters = [...paragraph.matchAll(/(?:^|\s|\n)([a-dأبجد])[.)]\s+/gi)].map((hit) => hit[1].toLowerCase())
    const distinct = new Set(letters)
    return letters.length >= 3 && distinct.size >= 3
      ? '_The lesson ends with exercises on this topic — try them in the book._'
      : paragraph
  }).join('\n\n')
}

export function looksLikeExercisePage(text: string): boolean {
  const value = String(text || '')
  const options = new Set([...value.matchAll(/(?:^|\s)[(]?([a-dأبجد])[.)]\s+/gi)].map((hit) => hit[1].toLowerCase()))
  if (options.size >= 3) return true
  const instructions = /\b(choose the correct|put\s*\(?t\)?\s*(?:or|\/)\s*\(?f|true\s*(?:or|\/)\s*false|complete the sentences?|match each|correct the (?:false|wrong)|find the mistake|answer the following|what are the consequences|give reasons? for|compare between|write what indicates|test on lesson|exercises?)\b/i.test(value)
    || /(اختر\s*(?:الإجابة|الاجابة)|صح\s*أم\s*خطأ|صح\s*أم\s*خطا|أكمل\s*(?:الفراغات|الجمل|ما\s*يلي)|صوّ?ب\s*(?:الخطأ|الجمل)|تدريبات|ضع\s*(?:علامة|√))/.test(value)
  const blanks = (value.match(/\.{4,}|…{2,}/g) || []).length
  const numberedLines = value.split(/\n+/).filter((line) => /^\s*(?:\d{1,3}[.)]|\(\d{1,3}\))\s+/.test(line)).length
  return (instructions && (blanks >= 2 || options.size >= 2 || numberedLines >= 2))
    || (options.size >= 2 && numberedLines >= 3)
}

// A unit opener / front-matter page lists learning outcomes, terminology, objectives
// or skills - it names topics without teaching them. Feeding it to a model produces
// invented "facts" cited to the opener page, so it is skipped before reading.
export function looksLikeFrontMatterPage(text: string): boolean {
  const value = String(text || '')
  let score = 0
  if (/\blearning outcomes?\b/i.test(value)) score += 2
  if (/\blesson terminology\b/i.test(value)) score += 2
  if (/\bglossary\b/i.test(value)) score += 2
  if (/\bby the end of (?:this|the) (?:unit|lesson|chapter)\b/i.test(value)) score += 1
  if (/\blesson objectives?\b/i.test(value)) score += 1
  if (/\bincluded skills\b|\bskills, values and issues\b/i.test(value)) score += 1
  if (/\bcross[- ]cutting concepts?\b/i.test(value)) score += 1
  return score >= 2
}

// A cover or printed contents page lists the units and "page N" for each lesson without
// teaching any of them. A weak model turns that list into an invented mini-summary of
// topics it never read, so it is skipped like exercise pages.
export function looksLikeTableOfContentsPage(text: string): boolean {
  const value = String(text || '')
  const pageRefs = (value.match(/\bpage\s+\d+\b/gi) || []).length + (value.match(/\.{3,}\s*\d+/g) || []).length
  const lessonLines = (value.match(/^\s*(?:unit|lesson|chapter)\s+\d+\b/gim) || []).length
  if (pageRefs >= 3 && lessonLines >= 2) return true
  const cover = /\b(?:units?\s+\d+\s*(?:to|–|-|—)\s*\d+|study notes|revision notes|your notes)\b/i.test(value)
  return cover && pageRefs >= 2 && lessonLines >= 1
}

const PROMPT_ECHO = /(?:Teach the subject of these pages directly|The pages to teach now:|Use ONLY facts from these pages|Already taught - do not repeat|Start directly with the first idea on these pages|Write short paragraphs, \*\*bold\*\* key terms|This is part \d+ of \d+|Write revision notes that teach these pages|Do not copy the pages\. Do not mention the student|Request: [^\n]*\n\nWrite short paragraphs)/i

// True when a reply copies the given pages (long verbatim runs) or echoes our prompt
// instructions instead of teaching. Small models sometimes fall into autocomplete mode
// on noisy pages; the caller then regenerates page by page.
export function looksLikeEchoedPages(reply: string, sourceText: string): boolean {
  const value = String(reply || '').trim()
  if (!value) return false
  if (PROMPT_ECHO.test(value)) return true
  const normalise = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  const source = normalise(sourceText)
  if (source.length < 200) return false
  const units = value.split(/\n+|(?<=[.!?])\s+/).map(normalise).filter((unit) => unit.length >= 35)
  if (units.length < 2) return false
  let total = 0
  let copied = 0
  for (const unit of units) {
    total += unit.length
    if (source.includes(unit)) copied += unit.length
  }
  return total > 0 && copied / total >= 0.45
}

// Replies that start with an orphan citation fragment ("17). ...") or repeat the
// fragment ("18). 18). 18).") are damage from the model restarting with old notes.
// Regenerate those page by page instead of showing them to the student.
export function looksBrokenStudyText(reply: string): boolean {
  const value = String(reply || '').trim()
  if (!value) return false
  if (/^\s*\d{1,3}\)\.(?:\s|$)/.test(value)) return true
  if (/(?:^|\n)\s*\d{1,3}\)\.\s+\d{1,3}\)\./.test(value)) return true
  return false
}

function tidyNumbers(text: string): string {
  let out = String(text)
  out = out.replace(/(\*\*TL;DR\*\*\s*){1,}/gi, '**TL;DR** ')
  out = out.replace(/\b(TL;DR:?\s*){2,}/gi, 'TL;DR: ')
  out = out.replace(/return\s+([A-Za-z_]\w*)\s*=\s*/g, 'return ')
  return out
}

const TEMPLATE_LABEL = /^(?:\*\*)?\s*(formulas?|laws?|key ideas?|key points?|key terms?|key takeaways?|definitions?|formulas? and definitions|important|in summary|summary(?:\s+of\s+pages?[^*:\n]*)?|overview|recap|tl;?dr|flashcards?|flash cards|quiz)\s*:?\s*(?:\*\*)?\s*:?\s*$/i
const TEMPLATE_INLINE = /^(\s*(?:>\s*)?)(?:\*\*)?\s*(formulas?|laws?|key ideas?|key points?|key terms?|definitions?|key takeaways?)\s*(?::\s*(?:\*\*)?|(?:\*\*)?\s*:)\s*/i
const CITATION_HEADING = /^(?:\*\*)?\s*(citations?|references?|sources?)\s*:?\s*(?:\*\*)?\s*:?\s*$/i
// Weak local models like to open a page reply with "Here are my revision notes for
// that page:". It is pure narration, not book content, so it is cut before the text.
const META_NOTES_PREFIX = /^\s*here (?:are|is)\s+(?:my\s+|the\s+|some\s+|a\s+)?(?:short\s+|quick\s+)?(?:(?:revision|study)\s+notes\b[^:\n]{0,60}?|notes\b[^:\n]{0,60}?|summary of (?:that|this|the) pages?\b[^:\n]{0,30}?)(?::|\.(?=\s+[A-Z]|$))\s*/i
const RANGE_PREFIX = /^\(\s*pp?\.?\s*\d+\s*[-–—]\s*\d+\s*\)\s*/i
const BOOK_META_PREFIX = /^(?:the|these) (?:book|pages?) covers\b[^\n]*?[.!?](?:\s*here (?:is|are)[^:\n]*:\s*)?/i
const HERE_EXPLANATION = /^here (?:is|are) the (?:explanation|notes|summary|answer)\s*:\s*/i

export function stripTemplateLabels(text: string): string {
  const out: string[] = []
  let droppingCards = false
  let droppingCitations = false
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const trimmed = line.trim()
    if (/^(?:\*\*)?\s*(flashcards?|flash cards)\s*(?:\*\*)?\s*:?$/i.test(trimmed)) {
      droppingCards = true
      droppingCitations = false
      continue
    }
    if (CITATION_HEADING.test(trimmed)) {
      droppingCitations = true
      droppingCards = false
      continue
    }
    if (droppingCards) {
      if (/^>/.test(trimmed)) continue
      droppingCards = false
    }
    if (droppingCitations) {
      if (!trimmed) { droppingCitations = false; continue }
      if (/^(?:[-*•]|\d+[.)])\s+/.test(trimmed) || /^\(?pp?\.?\s*\d/i.test(trimmed)) continue
      droppingCitations = false
    }
    if (/^(?:\*\*)?\s*tl;?dr\s*(?:\*\*)?\s*:/i.test(trimmed)) continue
    if (/^\(\s*\d{1,3}(?:\.\s*\d{1,3})?\s*\)\s*$/.test(trimmed)) continue
    if (TEMPLATE_LABEL.test(trimmed)) continue
    let cleaned = line.replace(TEMPLATE_INLINE, '$1')
      .replace(RANGE_PREFIX, '')
      .replace(BOOK_META_PREFIX, '')
      .replace(HERE_EXPLANATION, '')
      .replace(META_NOTES_PREFIX, '')
      .replace(/\*\*\s*(?:summary(?:\s+of\s+[^*\n:]*?)?|in summary|overview|key points?|key takeaways?|formulas?(?: and definitions)?|definitions?|citations?|references?)\s*:?\s*\*\*/gi, '')
      .replace(/\bthe student (?:is |was )?(?:asked|asking|wants|wanting|needs|revising|summarizing|requested)\b[^\n]*?[.!?](?=[*_'"”’)\]]*(?:\s|$))/gi, '')
      .replace(/\bthe book is\s+["“][^"”\n]+["”][^.!?\n]*[.!?]?/gi, '')
      .replace(/\bthis is part \d+ of \d+[^\n]*?[.!?](?=[*_'"”’)\]]*(?:\s|$))/gi, '')
    cleaned = cleaned.replace(/[ \t]{2,}/g, ' ').trimEnd()
    if (!cleaned.trim()) continue
    out.push(cleaned)
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

export function cleanStudyText(text: string): string {
  const joined = String(text ?? '')
    .split(/\n{2,}/)
    .filter((paragraph) => {
      const trimmed = paragraph.trim()
      return trimmed.toLowerCase() !== 'text'
        && !/^\(note\b/i.test(trimmed)
        && !/text above contains/i.test(trimmed)
        && !/explanation continues from/i.test(trimmed)
        && !/^the student asked for explanations/i.test(trimmed)
        && !/explanation so far ends with/i.test(trimmed)
        && !/^continue directly from there/i.test(trimmed)
        && !/^the plan is to read/i.test(trimmed)
        && !/arrange for scanning|arrange it for scanning/i.test(trimmed)
        && !/only if the pages show/i.test(trimmed)
        && !/then the answer on the next line/i.test(trimmed)
        && !/^formula box:\s*none needed/i.test(trimmed)
        && !/^wait,\s*no\b/i.test(trimmed)
        && !/^(\d{2,3}\)\.\s*)+$/.test(trimmed)
    })
    .join('\n\n')
    .trim()
  const joinedDissolved = stripExerciseBlocks(flattenMalformedPipeRows(dissolveSingleRowTables(joined)))
  const stripped = joinedDissolved.replace(/\b(the student asked for|the student (wants|asks|is asking|needs)|the student's question is answered by|explanation so far ends with|continue directly from there|let me (start|begin|continue|explain|look)|i will (now )?(explain|continue|read|cover)|i would (also )?(say|emphasize|explain|describe|point out)|first,\s*(explain|describe|cover)|wait,\s*no)\b[^.!?\n]*[.!?]/gi, ' ')
  const defragmented = stripped
    .replace(/(^|[\s\n])\(p\.\s+(?=[A-Z])/g, '$1')
    .replace(/\d{2,3}\)\.\s*/g, (match, offset: number, whole: string) => {
      const before = whole.slice(0, offset)
      if (/\(pp?\.?\s*$/.test(before)) return match
      return /(^|\n)[ \t]*$/.test(before) || /[.!?]\s$/.test(before) ? ' ' : match
    })
  const latexFixed = defragmented
    .replace(/(\d+(?:\.\d+)?)\s+text\s+([A-Za-z])\b/g, '$1 \\text{$2}')
    .replace(/\((\d+(?:\.\d+)?)\)\s*\/\s*\((\d+(?:\.\d+)?)\)/g, '$1/$2')
  return tidyNumbers(repairTables(latexFixed.replace(/[ \t]{2,}/g, ' ').trim()))
}

function repairTables(text: string): string {
  const lines = text.split('\n')
  const out: string[] = []
  const cols = (line: string) => (line.includes('\t') ? line.split('\t').length : 0)
  let i = 0
  while (i < lines.length) {
    const width = cols(lines[i])
    if (width >= 2) {
      const run: string[] = []
      let j = i
      while (j < lines.length && cols(lines[j]) === width) { run.push(lines[j]); j += 1 }
      if (run.length >= 3) {
        const rows = run.map((line) => line.split('\t').map((cell) => cell.trim()))
        out.push(`| ${rows[0].join(' | ')} |`)
        out.push(`| ${rows[0].map(() => '---').join(' | ')} |`)
        for (const row of rows.slice(1)) out.push(`| ${row.join(' | ')} |`)
        i = j
        continue
      }
    }
    out.push(lines[i])
    i += 1
  }
  return out.join('\n')
}

export function fixArithmetic(text: string): string {
  return String(text).replace(
    /(\d{1,4}(?:\.\d+)?)\s*([A-Za-z%]*)\s*([+\-*/x×])\s*(\d{1,4}(?:\.\d+)?)\s*([A-Za-z%]*)(?:\s*([+\-*/x×])\s*(\d{1,4}(?:\.\d+)?)\s*([A-Za-z%]*))?\s*=\s*(\d{1,4}(?:\.\d+)?)/g,
    (match, a, _u1, op1, b, _u2, op2, c, _u3, claimed) => {
      const calc = (x: number, op: string, y: number) => op === '+' ? x + y : op === '-' ? x - y : op === '*' || op === 'x' || op === '×' ? x * y : y === 0 ? NaN : x / y
      const terms = [Number(a), Number(b)]
      const ops = [op1]
      if (op2 && c !== undefined) { terms.push(Number(c)); ops.push(op2) }
      for (let i = ops.length - 1; i >= 0; i -= 1) {
        if (ops[i] === '*' || ops[i] === 'x' || ops[i] === '×' || ops[i] === '/') {
          terms[i] = calc(terms[i], ops[i], terms[i + 1])
          terms.splice(i + 1, 1)
          ops.splice(i, 1)
        }
      }
      let value = terms[0]
      for (let i = 0; i < ops.length; i += 1) value = calc(value, ops[i], terms[i + 1])
      if (!Number.isFinite(value)) return match
      if (Math.abs(Number(claimed) - value) <= 0.011) return match
      const rounded = Math.round(value * 100) / 100
      return match.replace(/=\s*\d{1,4}(?:\.\d+)?\s*$/, `= ${rounded}`)
    },
  )
}

export function closeTruncatedCitations(text: string): string {
  return String(text)
    // The model sometimes writes "(Page 6)" or "(Pages 6-7)"; normalise it, don't eat it.
    .replace(/\(\s*pages?\s+(\d{1,4})(?:\s*[-–—]\s*(\d{1,4}))?\s*\)/gi, (_match, start, end) => `(p. ${start}${end ? `–${end}` : ''})`)
    .replace(/\(\s*(?:pp?\.?|pages?)\s*\)/gi, '')
    .replace(/\(\s*(?:pp?\.?|pages?)\s*$/gi, '')
}

function dissolveSingleRowTables(text: string): string {
  const lines = String(text).split('\n')
  const out: string[] = []
  for (let i = 0; i < lines.length; i += 1) {
    const isSep = /^\|[\s:|-]+\|$/.test(lines[i].trim())
    if (isSep && out.length && i + 1 < lines.length && /^\|/.test(lines[i + 1].trim())) {
      const cells = lines[i + 1].split('|').map((cell) => cell.trim()).filter(Boolean)
      const header = out[out.length - 1].split('|').map((cell) => cell.trim()).filter(Boolean)
      if (cells.length && cells.length === header.length) {
        out[out.length - 1] = header.map((h, j) => `**${h}:** ${cells[j]}`).join(' · ')
      } else {
        out.push(lines[i], lines[i + 1])
      }
      i += 1
      continue
    }
    out.push(lines[i])
  }
  return out.join('\n')
}

function flattenMalformedPipeRows(text: string): string {
  const lines = String(text).split('\n')
  const isSep = (line: string) => /^\|[\s:|-]+\|$/.test(line.trim())
  return lines.map((line, idx) => {
    const trimmed = line.trim()
    if (/^\|+$/.test(trimmed)) return ''
    if (!line.includes('|')) return line
    const nearSep = lines.some((other, j) => isSep(other) && Math.abs(j - idx) <= 2)
    if (nearSep) return line
    if (/^\s*\|/.test(line)) {
      const cells = line.split('|').map((cell) => cell.trim()).filter(Boolean)
      if (cells.length === 2) return `**${cells[0]}:** ${cells[1]}`
      if (cells.length > 2) return cells.join(' · ')
    }
    return line.replace(/\s*\|\s*/g, ' · ').replace(/\s{2,}/g, ' ').trim().replace(/^(·\s*)+/, '').replace(/(\s*·\s*)+$/, '')
  }).join('\n')
}

export function stripInvalidCitations(text: string, allowed: Set<number>): string {
  if (!allowed.size) return text
  return String(text).replace(/\((?:pp?\.?|pages?)\s*(\d{1,4})(?:\s*[-–—]\s*(\d{1,4}))?\)/gi, (match, start, end) => {
    const s = Number(start)
    const e = end ? Number(end) : s
    return allowed.has(s) && allowed.has(e) ? match : ''
  })
}

function sentenceKey(sentence: string): string {
  return sentence.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim()
}

export function dedupeSentences(text: string, seen: Set<string>, tokenSets: Set<string>[]): string {
  const paragraphs = String(text ?? '').split(/\n{2,}/)
  const keptParagraphs: string[] = []
  const numbersOf = (key: string) => new Set(key.split(' ').filter((token) => /^\d+(?:\.\d+)?$/.test(token)))
  for (const paragraph of paragraphs) {
    const units: Array<{ text: string; list: boolean }> = []
    for (const line of paragraph.split('\n')) {
      if (/^\s*(?:[-*•+]|\d{1,2}[.)])\s+/.test(line)) {
        units.push({ text: line.trim(), list: true })
      } else {
        for (const sentence of line.split(/(?<=[.!?])\s+/).filter((sentence) => sentence.trim())) {
          units.push({ text: sentence.trim(), list: false })
        }
      }
    }
    const kept: Array<{ text: string; list: boolean }> = []
    for (const unit of units) {
      const key = sentenceKey(unit.text)
      if (key.length >= 25) {
        if (seen.has(key)) continue
        const tokens = new Set(key.split(' ').filter(Boolean))
        const myNumbers = numbersOf(key)
        const isRepeat = tokens.size >= 5 && tokenSets.some((prior) => {
          if (myNumbers.size) {
            const priorNumbers = new Set([...prior].filter((token) => /^\d+(?:\.\d+)?$/.test(token)))
            if (priorNumbers.size && (priorNumbers.size !== myNumbers.size || [...myNumbers].some((n) => !priorNumbers.has(n)))) return false
          }
          let intersection = 0
          for (const token of tokens) if (prior.has(token)) intersection += 1
          const union = tokens.size + prior.size - intersection
          return union > 0 && intersection / union >= 0.5
        })
        if (isRepeat) continue
        seen.add(key)
        if (tokens.size >= 5) tokenSets.push(tokens)
      }
      kept.push(unit)
    }
    if (kept.length) {
      let joined = ''
      kept.forEach((unit, index) => {
        if (index === 0) joined = unit.text
        else joined += (unit.list || kept[index - 1].list ? '\n' : ' ') + unit.text
      })
      keptParagraphs.push(joined)
    }
  }
  return keptParagraphs.join('\n\n').trim()
}

export function clip(text: string, max: number): string {
  const value = String(text ?? '')
  return value.length > max ? `${value.slice(0, max)}…` : value
}

export function majority<T extends string>(values: T[]): T | null {
  const counts = new Map<T, number>()
  for (const value of values) counts.set(value, (counts.get(value) || 0) + 1)
  let best: T | null = null
  let bestCount = 0
  let tied = false
  for (const [value, count] of counts) {
    if (count > bestCount) { best = value; bestCount = count; tied = false }
    else if (count === bestCount && count > 0) tied = true
  }
  return tied ? null : best
}

export function isShortFollowUp(message: string): boolean {
  const words = String(message ?? '').trim().split(/\s+/).filter(Boolean)
  return words.length > 0 && words.length <= 5
}

export function briefHistory(turn: StudentTurn): string {
  return turn.history.slice(-4).map((message) => `${message.role === 'user' ? 'Student' : 'You'}: ${clip(message.content.replace(/\s+/g, ' '), 220)}`).join('\n')
}

export const notThere = (source: BookSource) => `This book doesn't cover that — nothing in "${source.name}" answers it.`
export const noReadable = (source: BookSource) => `I couldn't find readable text there in "${source.name}" — the pages may be scanned images.`

export function build(partial: Partial<TurnResult> & { text: string; intent: Intent; modelCalls: number }): TurnResult {
  return { pages: [], sections: [], notInBook: false, stopped: false, plan: '', ...partial }
}
