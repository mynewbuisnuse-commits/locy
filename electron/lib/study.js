// LOCY — this app was made by Abalayla (Ammar)

const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩'

function toInt(value) {
  return Number(String(value || '').replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d))))
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value))
}

export class StudyNotes {
  constructor(file, title) {
    this.file = file
    this.title = title
    this.parts = []
    this.queue = null
    this.warn = ''
  }

  append(part) {
    this.parts.push(part)
    const text = this.render()
    this.queue = (this.queue || Promise.resolve()).then(() => this.file.write(text)).catch(() => {})
    return this.queue
  }

  render() {
    const written = this.parts.filter((part) => part.body).length
    const head = `# ${this.title}\n\n> Locy's revision notes · ${written} of ${this.parts.length} parts\n`
    const warn = this.warn && written ? `\n> ${this.warn}\n` : ''
    const body = this.parts.map((part) => {
      const where = part.pages ? ` · ${part.pages}` : ''
      return `## ${part.index}. ${part.heading || part.title}${where}\n\n${part.body || '_No readable text in these pages._'}\n`
    })
    return [head, warn, ...body].join('\n')
  }

  markdown() {
    const out = []
    for (const part of this.parts) {
      if (!part.body) continue
      if (part.heading) out.push(`\n## ${part.heading}\n`)
      out.push(`\n**${part.index}. Pages ${(part.pages || '').replace(/^pp\.\s*/, '')}**\n\n${part.body}`)
    }
    return out.join('\n')
  }

  flush() {
    return this.queue || Promise.resolve()
  }
}

function fitPart(text, maxChars) {
  const body = String(text || '').trim()
  if (body.length <= maxChars) return body
  const head = Math.ceil(maxChars * 0.65)
  const tail = maxChars - head - 12
  return `${body.slice(0, head).trimEnd()} … ${body.slice(-tail).trimStart()}`
}

function readTheme(raw, title) {
  const lines = String(raw || '').split('\n').map((line) => line.replace(/^[-*\s]+/, '').trim()).filter(Boolean)
  const pick = (key) => {
    const match = new RegExp(`${key}\\s*[:：]\\s*(.+)`, 'i').exec(raw || '')
    return match ? match[1].replace(/^["'“]|["'”]$/g, '').trim() : ''
  }
  return {
    about: pick('ABOUT') || lines.find((line) => !/^(ABOUT|LOOK|READ)\s*[:：]/i.test(line)) || '',
    look: pick('LOOK') || '',
    read: pick('READ') || '',
    plan: String(raw || '').slice(0, 900),
  }
}

function turnText(page, nextPage) {
  const text = String(page?.text || '')
  const rest = nextPage ? String(nextPage.text || '') : ''
  if (rest.length < 220) return `${text}\n${rest}`.trim()
  return text
}

const MAX_PAGE_CHARS = 2400
const PART_MIN_CHARS = 13000
const PART_MAX_CHARS = 14000

function partConcurrency({ providerId = '', concurrency = null } = {}) {
  const wanted = Number(concurrency)
  if (concurrency != null && Number.isFinite(wanted)) return clamp(Math.floor(wanted), 1, 8)
  return String(providerId || '') === 'llamacpp' ? 1 : 3
}

export async function revisePart({
  complete, title, label, page, next, carry = '', theme = {},
  place = {}, maxTokens = 420, continuation = false,
}) {
  const text = String(page?.text || '').trim()
  if (text.length < 60) return ''
  const body = turnText({ text }, next).slice(0, MAX_PAGE_CHARS)

  const where = []
  if (place.part) where.push(`This is part ${place.part} of ${place.parts} in a running revision of the book.`)
  if (place.start && place.end) {
    where.push(place.start === place.end ? `It covers page ${place.start}.` : `It covers pages ${place.start}–${place.end}.`)
  }
  if (place.unit) where.push(`The book's own table of contents places these pages under "${place.unit}".`)

  const user = [
    `Book: ${title}`,
    theme.about && place.part === 1 ? `What the book is about: ${theme.about}` : '',
    theme.look ? `What the student asked for: ${theme.look}` : '',
    label ? `Chapter heading: ${label}` : '',
    where.length ? where.join(' ') : '',
    carry ? `The last line of the previous part, only to keep a sentence whole — never quote it back:\n${carry}` : '',
    `The pages to explain now:\n${body}`,
    [
      'Write what these pages teach the student, in your own words, in the language of the book — clearly enough to revise from.',
      place.part > 1 || continuation
        ? 'Start with the NEW idea that appears on these pages. Your first sentence must be about something inside "The pages to explain now", not a definition you already gave.'
        : 'This is the opening part. Begin directly with the first idea on these pages.',
      'If a definition is already in what you wrote earlier, do not define it again — move straight to what these pages add. Do not re-explain an idea just because it appears again on these pages; say only what is new about it here.',
      'This is writing, not speaking about writing. Never narrate your own work: no "Let me start with", "Let me continue", "I need to be careful", "The user mentioned", "For now, I\'ll focus", "In summary, this unit teaches". Never mention the revision, the part, the pages you were given, or what you will do next.',
      'Never copy the wording of these instructions, a part number, or any page range into the answer. Never paste the previous page text back.',
      'Do NOT open with "Unit 1", "Unit 2", "Introduction", "Part 1" or a repeat of the book\'s or chapter\'s title. Name a unit only if it is printed as a heading on these pages.',
      'Keep every term the pages define, every rule, and every worked example or piece of code exactly as it appears. Name a concept by what it is called on the page, not by a guessed category name.',
      'Only state facts, definitions and code behaviour that these pages actually state. Do not add general knowledge, do not correct or extend the book, and never guess. If a detail is not on the page, leave it out.',
      'A page header, running title or section name (for example "Artificial Intelligence and Programming Languages") is not a definition — never expand a title into facts the page does not give.',
      'Teach the content; do not tell the student what to do, how to start, or what they "will learn". Do not write instructions to the reader.',
      'Arrange it like a clear teacher, easy to scan: short paragraphs, **bold** key terms and formulas, bullets for lists and numbered steps, a small markdown table when the pages compare two things, and one worked example when they give numbers. Do not summarise the pages, and do not end with an offer to help, a question or a sign-off.',
      'If a page has exercises, say what each one asks in one line. Do not work through the questions, do not pick options, and do not reveal answers the page keeps for the student — that is the student\'s job. Only show the answer when it is printed on the page.',
      'If the text on the page is garbled or unreadable (scanner noise, stray letters and numbers), simply explain the part that is clear and leave the noise out — never quote it or guess what it meant.',
    ].join('\n'),
  ].filter(Boolean).join('\n\n')

  const raw = await complete({
    system: 'You are Locy (لوسي), a patient study companion revising a book part by part. You explain clearly and in order, so the student can revise from your words alone. You are faithful to the page: no facts it does not contain, no invented unit names, no page ranges, and no mention of searching, reading, planning or notes.',
    user,
    maxTokens,
    temperature: 0.15,
  })
  return String(raw || '').trim()
}

export function cleanPart(text) {
  let out = String(text || '')
    .replace(/[\u2018\u2019\u201A\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u2033]/g, '"')
    .replace(/[\u00A0\u2009\u202F\u2007]/g, ' ')
    .replace(/[\u2010\u2011]/g, '-')
  const drop = [
    /^.*\b(part\s+\d+\s+of\s+\d+\s+in\s+the\s+revision|this is part\s+\d+\s+of\s+\d+)\b.*$/gim,
    /^.*\bwrite what these pages teach\b.*$/gim,
    /^.*\bdo not open with\b.*$/gim,
    /^.*\bdo (not|nor) state page ranges\b.*$/gim,
    /^.*\bthe (last line|line before) of the previous part\b.*$/gim,
    /^.*\bhow the previous page ended\b.*$/gim,
    /^.*\bthe earlier parts already explained\b.*$/gim,
    /^.*\bthe pages to explain now\b.*$/gim,
    /^.*\bkeep every term the pages define\b.*$/gim,
    /^.*\bname a concept by what it is called\b.*$/gim,
    /^.*\bcamscanner\b.*$/gim,
    /^.*\bnote:? this is not the start of unit\b.*$/gim,
    /^.*\bhere is my (full )?revision for unit\b.*$/gim,
    /^.*\b(here'?s|here is) (a |my )?(full )?revision for unit\b.*$/gim,
    /^.*\bin the language of the book\b.*$/gim,
    /^.*\bhere (are|is) the (key )?points\b.*$/gim,
    /^.*\bkey points from (these|the) pages\b.*$/gim,
    /^.*\bcontinue the (book|revision)\b.*$/gim,
    /^.*\bdo not restate (earlier parts|what the book)\b.*$/gim,
    /^.*\bstart with the idea on these pages\b.*$/gim,
    /^.*\bwrite what they teach\b.*$/gim,
    /^.*\bthe student should revise these points\b.*$/gim,
    /^.*\blet me know if you'?d like\b.*$/gim,
    /^.*\bspecific .{0,40}details will follow\b.*$/gim,
    /^.*\b(any of these points further|hope this helps|feel free to ask)\b.*$/gim,
    /^.*\b(this|the) (part|section) (is|was) (only|just) (a|an) (general )?(introduction|overview)\b.*$/gim,
    /^.*\bhere (are|is) the pages (i|we) (will|am going to) revise\b.*$/gim,
    /^.*\bi (will|'ll) continue (with )?(the )?(next )?(idea|part|section)\b.*$/gim,
    /^.*\bwithout repeating (any )?(previous|earlier) (content|material|ideas)\b.*$/gim,
    /^.*\blet me know if you have any questions\b.*$/gim,
    /^.*\bif you have (any )?questions\b.*$/gim,
    /^.*\bin your own words,? this (part|section) (teaches|explains|covers)\b.*$/gim,
    /^.*\bstart by thinking about\b.*$/gim,
    /^.*\bhow you would approach (a|the) problem\b.*$/gim,
    /^.*\bthese are the (first|main) ideas from these pages\b.*$/gim,
    /^.*\blet me (start|begin|continue|move|go) (with|on|to)\b.*$/gim,
    /^.*\b(let me continue|i will continue|i'?ll (now )?(continue|move on))\b.*$/gim,
    /^.*\b(the user (mentioned|asked|wants)|for now,? i'?ll|i need to (be careful|identify|complete|fill))\b.*$/gim,
    /^.*\bi'?ll (need to|stick to|focus on|keep to) (the|only|just)\b.*$/gim,
    /^.*\bnot to add anything (beyond|that)|what'?s on the page\b.*$/gim,
    /^.*\blet'?s (start|begin|look|continue) (with|at)\b.*$/gim,
    /^.*\bin summary,? (this|the) (unit|part|section) (teaches|covers)\b.*$/gim,
    /^.*\bnow,? let'?s (look|continue|move)\b.*$/gim,
    /^.*\bPONY\s*[-–]\s*(ICT|IGT)\b.*$/gim,
    /^.*\(camscanner\b.*$/gim,
  ]
  for (const re of drop) out = out.replace(re, '')
  out = out.replace(/[ \t]*\((?:pages?|pp?\.)\s*\d{1,4}\s*[-–—]\s*\d{1,4}\)[ \t]*/gi, ' ')
  out = out.replace(/\b(pages?|pp?\.)\s*\d{1,4}\s*[-–—]\s*\d{1,4}\b/gi, 'these pages')
  out = out.replace(/\bhere'?s what (these pages|this part|this section|this unit|unit\s*\d+|the (book|chapter)|it|this|they)\s+teach(?:es)? you\b[^:\n]*:?\s*/gi, '')
  out = out.replace(/\bhere is what (these pages|this part|this section|this unit|unit\s*\d+|the (book|chapter)|it|this|they)\s+teach(?:es)? you\b[^:\n]*:?\s*/gi, '')
  out = out.replace(/^\s*(now|so|ok(ay)?|next|then)\b[^.\n]{0,40}?,[ \t]*(?=here'?s what|here is what)/gim, '')
  out = out.replace(/\bhere'?s my (full )?revision for (unit|these pages)[:,]?\s*/gi, '')
  out = out.replace(/^\s*in (plain )?english:\s*/gim, '')
  out = out.replace(/[^.]*\b(without naming (any )?(unit|chapter)|do not (name|state) (a )?(unit|chapter)|start directly with the first idea)[^.]*\./gi, '')
  out = out.replace(/([A-Za-z])\?(\w)/g, '$1 $2')
  out = out.replace(/\(\s*[A-Z]{2,}\s+(?:\d\s*){2,}\)/g, '')
  out = out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/^[|\s]+$/gm, '').replace(/[ \t]{2,}/g, ' ').trim()
  return out
}

function unitFor(toc, start, end) {
  for (const entry of toc || []) {
    const a = Number(entry?.startPage)
    const b = Number(entry?.endPage)
    if (!Number.isFinite(a)) continue
    const last = Number.isFinite(b) ? b : a
    if (start >= a && start <= last) return String(entry.title || '').replace(/\s+/g, ' ').trim() || null
  }
  return null
}

function makeParts(total, { pages = null, partMax = 6, budget = null, maxParts = 20 } = {}) {
  let start = pages ? pages.start : 1
  const end = pages ? pages.end : total
  const span = end - start + 1
  let step = clamp(partMax, 2, 10)
  const cap = budget != null ? Math.max(1, Math.round(budget)) : maxParts
  if (span > cap * step) step = clamp(Math.ceil(span / cap), step, 12)
  const parts = []
  while (start <= end) {
    const stop = Math.min(end, start + step - 1)
    parts.push({ index: parts.length + 1, start, end: stop })
    start = stop + 1
  }
  return parts
}

function matchesChapter(toc, chapter) {
  if (!chapter) return null
  let best = null
  let score = 0
  for (const entry of toc || []) {
    const a = String(entry.title || '').toLowerCase().trim()
    const b = String(chapter).toLowerCase().trim()
    if (!a || !b) continue
    const hit = a === b ? 3 : a.includes(b) || b.includes(a) ? 2 : 0
    if (hit > score) { score = hit; best = entry }
  }
  return best
}

export async function runStudyLoop(opts) {
  const {
    source, pages: loadPages, digest = null, complete,
    notes, request = '', scope = { kind: 'whole' }, partMax = 6,
    emit = () => {}, isCancelled = () => false,
    providerId = '', concurrency = null,
  } = opts

  const total = source.pageCount || 0
  let toc = []
  let about = ''
  let kinds = null
  try {
    const info = digest ? await digest() : null
    toc = (info?.toc || []).filter((entry) => entry && Number.isFinite(entry.startPage))
    about = [info?.powerTerms?.slice?.(0, 6)?.join(', ')].filter(Boolean).join(', ')
    kinds = info?.kinds || null
  } catch {  }

  emit({ type: 'progress', phase: 'planning', message: 'Making a plan' })
  let theme = { about, look: request, read: '', plan: '' }
  try {
    const raw = await complete({
      system: 'You are Locy (لوسي). Before you revise a book part by part, you write the plan you will follow. Reply with these lines only:\nABOUT: <what this book is about, one line>\nLOOK: <what the student is asking for, in words that would appear in the book>\nREAD: <the pages that hold it, e.g. pages 10-40; write "whole book" when unsure>',
      user: [
        `Book: ${source.name} (${total} pages)`,
        toc.length ? `Contents:\n${toc.slice(0, 30).map((entry) => `${entry.title} — pp. ${entry.startPage}-${entry.endPage}`).join('\n')}` : '',
        about ? `Recurring terms: ${about}` : '',
        kinds ? `Page kinds: ${Object.entries(kinds).map(([kind, count]) => `${kind}=${count}`).join(', ')}` : '',
        `Student: ${String(request || '').slice(0, 400)}`,
        'READ must name one stretch of this book. When the request is about a part of it, pick where that part is — do not pick the last few pages by habit.',
      ].filter(Boolean).join('\n\n'),
      maxTokens: 140,
      temperature: 0.2,
    })
    const planned = readTheme(raw, source.name)
    theme = { about: planned.about || about, look: planned.look || request, read: planned.read, plan: planned.plan }
  } catch {  }

  const chapter = matchesChapter(toc, scope.chapter)
  let span = scope.pages
  if (!span && chapter) span = { start: chapter.startPage, end: chapter.endPage || chapter.startPage }
  if (!span && scope.kind === 'unit') {
    const spanMatch = /\b(\d{1,3})\s*[-–]\s*(\d{1,4})\b/.exec(`${theme.read} ${request}`)
    if (spanMatch) span = { start: toInt(spanMatch[1]), end: toInt(spanMatch[2]) }
  }
  const parts = makeParts(total, { pages: span, partMax, budget: scope.budget })
  const covered = parts.reduce((n, part) => n + (part.end - part.start + 1), 0)
  if (covered >= 12) {
    notes.warn = `These notes cover ${parts.length} parts of ${covered} pages, part by part — the shape of the material, not a line-by-line reading. Ask for one part to go deeper.`
  }
  emit({ type: 'progress', phase: 'reading', processed: 0, total: parts.length, message: span ? `Revising pages ${span.start}–${span.end}` : `Revising ${source.name}` })

  const parallel = partConcurrency({ providerId, concurrency })
  let carry = ''
  let lastUnit = ''
  const studyStartedAt = Date.now()
  const STUDY_DEADLINE_MS = 600000

  const reviseOne = async (part, carryIn) => {
    let pageList = []
    try { pageList = await loadPages(part.start, part.end) } catch { pageList = [] }
    pageList = (pageList || []).filter((page) => page && String(page.text || '').trim().length >= 40)
    emit({ type: 'progress', phase: 'reading', processed: part.index - 1, total: parts.length, message: `Part ${part.index} of ${parts.length} · pages ${part.start}–${part.end}`, node: part.index })

    const turns = []
    let current = null
    let size = 0
    for (let i = 0; i < pageList.length; i += 1) {
      const page = pageList[i]
      const length = String(page.text).length
      if (current && size + length > PART_MAX_CHARS) { turns.push(current); current = null; size = 0 }
      if (!current) current = { first: page, last: page, text: '', pages: [] }
      current.text += `${current.text ? '\n\n' : ''}${String(page.text).slice(0, MAX_PAGE_CHARS)}`
      current.last = page
      current.pages.push(page.pageNumber)
      size += length
      if (size >= PART_MIN_CHARS) { turns.push(current); current = null; size = 0 }
    }
    if (current) turns.push(current)

    const explanations = []
    for (let t = 0; t < turns.length; t += 1) {
      if (isCancelled()) throw new Error('Cancelled.')
      const turn = turns[t]
      let body = ''
      const turnTokens = clamp(Math.ceil(String(turn.text || '').length / 12), 500, 1200)
      try {
        body = await revisePart({
          complete,
          title: source.name,
          label: '',
          page: { pageNumber: turn.first.pageNumber, text: turn.text },
          next: t + 1 < turns.length ? { text: turns[t + 1].text.slice(0, 320) } : null,
          carry: t === 0 ? carryIn : '',
          theme,
          maxTokens: turnTokens,
          place: {
            part: part.index,
            parts: parts.length,
            start: turn.pages[0],
            end: turn.pages[turn.pages.length - 1],
            unit: unitFor(toc, turn.pages[0], turn.pages[turn.pages.length - 1]),
          },
          continuation: t > 0,
        })
      } catch { body = '' }
      body = cleanPart(body)
      if (body) explanations.push(body)
      if (turns.length > 1) emit({ type: 'progress', phase: 'reading', processed: part.index - 1, total: parts.length, message: `Part ${part.index} · pages ${turn.pages[0]}–${turn.pages[turn.pages.length - 1]}`, node: part.index })
    }

    const body = fitPart(explanations.join('\n\n'), MAX_PAGE_CHARS * Math.max(1, Math.min(3, turns.length)))
    const last = pageList[pageList.length - 1]
    return { body, carry: last ? String(last.text).trim().slice(-260) : carryIn }
  }

  for (let start = 0; start < parts.length; start += parallel) {
    if (isCancelled()) throw new Error('Cancelled.')
    if (Date.now() - studyStartedAt > STUDY_DEADLINE_MS) {
      notes.warn = `${notes.warn ? notes.warn + ' ' : ''}Stopped after part ${start} of ${parts.length} due to time — ask for the next part to continue.`
      break
    }
    const batch = parts.slice(start, start + parallel)
    const batchCarry = carry
    const settled = await Promise.allSettled(batch.map((part, offset) => reviseOne(part, offset === 0 ? batchCarry : '')))
    const stopped = settled.some((entry) => entry.status === 'rejected' && /Cancelled/.test(String(entry.reason?.message || entry.reason)))
    if (stopped || isCancelled()) throw new Error('Cancelled.')
    for (let k = 0; k < batch.length; k += 1) {
      const part = batch[k]
      const done = settled[k]
      const result = done.status === 'fulfilled' ? done.value : { body: '' }
      const unit = unitFor(toc, part.start, part.end) || chapter?.title || ''
      const firstOfUnit = unit && unit !== lastUnit
      if (unit) lastUnit = unit
      await notes.append({
        index: part.index,
        title: `Pages ${part.start}–${part.end}`,
        heading: firstOfUnit ? unit : '',
        pages: `pp. ${part.start}–${part.end}`,
        body: result.body,
      })
      emit({ type: 'progress', phase: 'reading', processed: part.index, total: parts.length, message: `Part ${part.index} done · ${result.body ? 'notes saved' : 'nothing readable'}`, node: part.index })
    }
    const tail = settled[settled.length - 1]
    if (tail.status === 'fulfilled') carry = tail.value.carry
  }

  await notes.flush()
  return notes.markdown()
}
