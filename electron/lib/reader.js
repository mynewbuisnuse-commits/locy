// LOCY — this app was made by Abalayla (Ammar)

import path from 'node:path'
import crypto from 'node:crypto'
import { promises as fs } from 'node:fs'
import { houseRules } from './answering.js'
import { parseRouterReply, parseBinaryRoute, talkRoute, mergeBinaryRoute, routeFromReply, resolveRouterScope } from './router.js'
import { makeTool, toolPrompt, runReadingLoop } from './agent.js'
import { runStudyLoop, StudyNotes } from './study.js'
import { acknowledgementReply, earlierMessages, looksLikeAcknowledgement, looksLikeBookFollowUp, sanitizeAnswer, withoutTrailingQuestion } from './answer-guard.js'

import { completeText } from './inference.js'
import { withChatExclusive, isMetaTransformRequest, metaTransformAddsNewTopic } from './sources.js'
import { writePdf } from './pdf-export.js'
import { optimizeBlocks, budgetFor, maxTokensFor, compactPrompt, fitText } from './optimizer.js'
import { readSettings } from './store.js'
import { filePath, ensureDir } from './paths.js'
import {
  listSources,
  getSource,
  getPage,
  getPages,
  getSourceDigest,
  getQuestionPages,
  findChapter,
  searchSources,
  ensureRangeSummary,
  saveChapterSummary,
  saveBookSummary,
  readSummaries,
  cleanQuery,
  buildChapterRanges,
  sourcePath,
  readJson,
} from './reader-store.js'

const NUM = '(\\d+|[٠-٩]+)'
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩'

function toInt(value) {
  return Number(String(value || '').replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d))))
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value))
}

function uniqueBy(list, key) {
  const seen = new Set()
  const out = []
  for (const item of list) {
    const id = key(item)
    if (seen.has(id)) continue
    seen.add(id)
    out.push(item)
  }
  return out
}

function wordCount(text) {
  const trimmed = String(text || '').trim()
  return trimmed ? trimmed.split(/\s+/).length : 0
}

const HEAD_SCAN_CACHE = new Map()

async function scanForSection({ sourceId, n, cap = 100000 }) {
  const source = await getSource(sourceId, { withChunks: false, withPages: false })
  const total = source?.meta?.pageCount || 0
  const limit = Math.min(total, cap)
  const cachePrefix = `${sourceId}@${source?.meta?.updatedAt || ''}`
  const number = Number(n)
  if (!total || !Number.isFinite(number) || number < 1) return null
  const toLatin = (s) => String(s ?? '').replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d)))
  const sectionWords = 'unit|chapter|الوحدة|وحدة|الفصل|فصل'
  const isNumbered = new RegExp(`(?:${sectionWords})\\s*\\d{1,2}`, 'i')
  const ownPattern = new RegExp(`(?:${sectionWords})[\\s\\u00a0\\u200f\\u200e]{0,4}${number}\\b`, 'i')
  const nextNumber = (line) => {
    const match = toLatin(line).match(new RegExp(`(?:${sectionWords})\\s*(\\d{1,2})`, 'i'))
    return match ? Number(match[1]) : null
  }
  const headPage = async (pageNumber) => {
    const cacheKey = `${cachePrefix}#${pageNumber}`
    const hit = HEAD_SCAN_CACHE.get(cacheKey)
    if (hit) return hit
    let text = ''
    try {
      const page = await getPage(sourceId, pageNumber)
      text = toLatin(String(page?.text || ''))
    } catch {  }
    const headings = text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && line.length < 90 && isNumbered.test(line))
    const numbers = new Set(headings.map((line) => nextNumber(line)).filter((num) => num !== null))
    const result = { tocLike: numbers.size >= 2, headings }
    if (HEAD_SCAN_CACHE.size > 4000) HEAD_SCAN_CACHE.clear()
    HEAD_SCAN_CACHE.set(cacheKey, result)
    return result
  }
  for (let p = 1; p <= limit; p += 1) {
    const { tocLike, headings } = await headPage(p)
    if (tocLike) continue
    if (!headings.some((line) => ownPattern.test(line))) continue
    let end = total
    for (let q = p + 1; q <= limit; q += 1) {
      const next = await headPage(q)
      if (next.tocLike || !next.headings.length) continue
      const m = nextNumber(next.headings[0])
      if (m === null || m === number) continue
      end = Math.max(p, q - 1)
      break
    }
    return { startPage: p, endPage: end, scanned: true }
  }
  return null
}

export async function resolveScope(text, toc = [], ranges = [], sourceId = null) {
  const q = String(text || '').toLowerCase()

  const total = Math.max(1, ...((toc || []).map((entry) => Number(entry?.endPage) || 0)), ...((ranges || []).map((entry) => Number(entry?.endPage) || 0)))
  const real = (entries) => (Array.isArray(entries) ? entries : [])
    .filter((entry) => Number(entry?.endPage) - Number(entry?.startPage) + 1 <= Math.max(1, Math.floor(total * 0.55)))

  const range = q.match(new RegExp(`(?:pages?|صفحة|صفحات|ص)\\s*${NUM}\\s*(?:to|–|-|إلى|الي|ل)\\s*${NUM}`))
  if (range) {
    const a = toInt(range[1])
    const b = toInt(range[2])
    return { kind: 'range', startPage: Math.min(a, b), endPage: Math.max(a, b), label: `pages ${Math.min(a, b)}–${Math.max(a, b)}` }
  }

  const page = q.match(new RegExp(`(?:page|صفحة|ص)\\s*${NUM}`))
  if (page) {
    const p = toInt(page[1])
    return { kind: 'page', startPage: p, endPage: p, label: `page ${p}` }
  }

  const chapterNum = q.match(/(?:chapter|فصل|الفصل)\s*(\d+|[٠-٩]+|one|two|three|four|five|six|seven|eight|nine|ten|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)/)
    || q.match(/(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)\s+(?:chapter|فصل)/)
  if (chapterNum) {
    const wordIndex = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'].indexOf(chapterNum[1])
    const ordinal = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'].indexOf(chapterNum[1])
    const n = wordIndex >= 0 ? wordIndex + 1 : ordinal >= 0 ? ordinal + 1 : toInt(chapterNum[1])
    const realToc = real(toc)
    const realRanges = real(ranges)
    const chapterEntries = realToc.length ? realToc : realRanges.map((range) => ({ title: range.title, startPage: range.startPage, endPage: range.endPage }))
    const topChapters = chapterEntries.filter((entry) => entry.level !== 1)
    const chapterTitleHit = chapterEntries.find((entry) => entry.level !== 1
      && new RegExp('\\b(?:chapter|unit|part|فصل|الوحدة|وحدة)\\s*' + n + '\\b', 'i').test(entry.title || ''))
    const hit = chapterTitleHit || topChapters[n - 1]
    if (hit) return { kind: 'chapter', startPage: hit.startPage, endPage: hit.endPage, chapter: hit.title, label: hit.title }
    if (sourceId) {
      const found = await scanForSection({ sourceId, n })
      if (found) return { kind: 'chapter', startPage: found.startPage, endPage: found.endPage, chapter: `chapter ${n}`, label: `chapter ${n} (found in the book)`, scanned: true }
      return { kind: 'chapter', chapter: `chapter ${n}`, label: `chapter ${n}`, unresolved: true, notFound: true, reason: `chapter ${n} is not in this book — its heading is not on any page of the source` }
    }
  }

  if (/entire|whole|all pages|every page|الكتاب كله|كل الكتاب|كل الصفحات/.test(q)) {
    return { kind: 'all', label: 'the whole source' }
  }

  const unit = q.match(/(?:uni+t|الوحدة|وحدة)\s*(\d{1,2}|[٠-٩]{1,2})/)
  if (unit) {
    const n = toInt(unit[1])
    const unitEntries = real(toc).length
      ? real(toc).map((entry) => ({ title: entry.title, startPage: entry.startPage, endPage: entry.endPage, level: entry.level }))
      : real(ranges).map((range) => ({ title: range.title, startPage: range.startPage, endPage: range.endPage, level: range.level }))
    const topUnits = unitEntries.filter((entry) => entry.level !== 1)
    const hit = unitEntries.find((entry) => entry.level !== 1
      && (new RegExp('\\b(?:unit|الوحدة|وحدة)\\s*' + n + '\\b', 'i').test(entry.title || '')
        || (/unit|وحدة|chapter|الفصل/i.test(entry.title || '') && new RegExp('\\b' + n + '\\b', 'i').test(entry.title || '')))) || topUnits[n - 1]
    if (hit) return { kind: 'unit', startPage: hit.startPage, endPage: hit.endPage, chapter: hit.title, label: hit.title }
    if (sourceId) {
      const found = await scanForSection({ sourceId, n })
      if (found) return { kind: 'unit', startPage: found.startPage, endPage: found.endPage, chapter: `unit ${n}`, label: `unit ${n} (found in the book)`, scanned: true }
      return { kind: 'unit', chapter: `unit ${n}`, label: `unit ${n}`, unresolved: true, notFound: true, reason: `unit ${n} is not in this book — no page carries that unit's heading` }
    }
    return { kind: 'unit', chapter: `unit ${n}`, label: `unit ${n}`, unresolved: true }
  }

  return { kind: 'unknown', label: '' }
}

const SIGNALS = {
  summarize: /summari[sz]e|summary|overview|outline|tl;?dr|what(?:'s| is) (?:this|the) (?:book|pdf|document)|لخص|ملخص|تلخيص|نبذة|عن ايه|بيتكلم عن|محتوى الكتاب|عرفني على/i,
  solve: /solve|answer (?:the |these )?questions|work (?:out|through)|حل|اجب|أجب|حل الامتحان|حل الاسئلة|حل الأسئلة/i,
  exam: /\bexam\b|\btest\b|امتحان|اختبار/i,
  quiz: /quiz me|make (?:a )?quiz|create (?:a )?quiz|flashcards?|practice questions|اختبرني|اعمل اختبار|اسئلة تدريب|بطاقات/i,
  export: /\bpdf\b|export|print|save as|اطبع|صدّر|صدر|ورقة/i,
  explain: /explain|why|how does|how do|what does .* mean|اشرح|لماذا|كيف|ازاي|ما معنى|فسر/i,
  lookup: /\b(who|what|when|where|which|how many|define|list|mention)\b|اذكر|عدد|من هو|ما هو|ما هي|عرّف|عدّد/i,
}

const BARE = /^(?:summari[sz]e|summary|solve|explain|quiz(?:\s+me)?|overview|لخص|لخصلي|حل|حللي|اشرح|اشرحلي|اختبرني|ملخص)\s*[.!?]*$/i

function classifyIntent({ text = '', scope = { kind: 'unknown' }, focus = null, sources = [], hasQuestionPages =  false } = {}) {
  const q = String(text || '')
  const bare = BARE.test(q.trim())
  const explicitScope = scope.kind === 'page' || scope.kind === 'range' || scope.kind === 'chapter' || scope.kind === 'pages' || focus?.kind === 'pages'
  const wantsExport = SIGNALS.export.test(q)
  const wantsQuiz = SIGNALS.quiz.test(q)
  const wantsExam = SIGNALS.exam.test(q) || (SIGNALS.solve.test(q) && hasQuestionPages)
  const wantsSolve = SIGNALS.solve.test(q)
  const wantsSummary = SIGNALS.summarize.test(q)
  const wantsExplain = SIGNALS.explain.test(q)
  const wantsLookup = SIGNALS.lookup.test(q)

  let intent = 'chat'
  let mode = 'chat'
  let confidence = 0.35
  let reason = 'general conversation'

  if (!sources.length) {
    return { intent: 'chat', mode: 'chat', confidence: 1, reason: 'no study source is attached', bare }
  }

  if (wantsExport) {
    intent = 'export'; mode = 'job'; confidence = 0.92; reason = 'the user asked for a PDF/export'
  } else if (wantsQuiz) {
    intent = 'quiz'; mode = 'job'; confidence = 0.92; reason = 'the user asked to be quizzed'
  } else if (wantsExam) {
    intent = 'exam'; mode = 'job'; confidence = 0.9; reason = 'the user asked about exam questions'
  } else if (wantsSolve) {
    intent = 'solve'; mode = hasQuestionPages ? 'job' : 'chat'; confidence = 0.82; reason = 'the user asked to solve something'
  } else if (wantsSummary && (scope.kind === 'all' || /whole|entire|book|الكتاب|كله/i.test(q))) {
    intent = 'summarize'; mode = 'job'; confidence = 0.9; reason = 'the user asked to summarise the whole source'
  } else if (wantsSummary) {
    intent = 'overview'; mode = 'chat'; confidence = 0.85; reason = 'the user asked for an overview/summary'
  } else if (explicitScope) {
    intent = scope.kind === 'chapter' ? 'chapter' : 'page'
    confidence = 0.95
    reason = `the user named a ${scope.kind}`
  } else if (wantsExplain) {
    intent = 'explain'; confidence = 0.78; reason = 'the user asked for an explanation'
  } else if (wantsLookup) {
    intent = 'lookup'; confidence = 0.68; reason = 'the user asked a factual question'
  } else if (bare && focus) {
    intent = 'explain'; confidence = 0.7; reason = 'a bare command acts on the current focus'
  }

  return { intent, mode, confidence, reason, bare }
}

async function loadSourceList(sourceIds = []) {
  const all = await listSources()
  if (!sourceIds.length) return all
  const wanted = new Set(sourceIds)
  return all.filter((source) => wanted.has(source.id))
}

function pagesFromCitations(text = '') {
  const pages = new Set()
  const source = String(text || '')
  const patterns = [
    /(?:p\.?|page|pages|صفحة|صفحات|ص)\s*([0-9٠-٩]{1,4})/gi,
    /\[([0-9٠-٩]{1,4})\]/g,
  ]
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) {
      const n = toInt(match[1])
      if (n > 0) pages.add(n)
    }
  }
  return Array.from(pages).sort((a, b) => a - b)
}

 function citedPageNumbers(entries, sourceId = '') {
  if (!Array.isArray(entries)) return []
  const pages = []
  for (const entry of entries) {
    if (typeof entry === 'number') { if (entry > 0) pages.push(entry); continue }
    if (entry && typeof entry === 'object') {
      const page = Number(entry.page) || 0
      if (page > 0 && (!sourceId || !entry.sourceId || entry.sourceId === sourceId)) pages.push(page)
      continue
    }
    const page = Number(entry) || 0
    if (page > 0) pages.push(page)
  }
  return pages
}

async function resolveFocus({
  sourceIds = [],
  text = '',
  recentMessages = [],
  lastCitedPages = [],
  selectedText = '',
  viewedPage = null,
  lastSourceId = null,
  preferredSourceId = null,
} = {}) {
  const loaded = await loadSourceList(sourceIds)
  if (!loaded.length) return { kind: 'none', sourceId: null, sourceName: null, reason: 'no sources' }
  const sources = preferredSourceId
    ? [...loaded].sort((a, b) => (a.id === preferredSourceId ? -1 : b.id === preferredSourceId ? 1 : 0))
    : loaded
  const citedRefs = (Array.isArray(lastCitedPages) ? lastCitedPages : []).map((entry) => {
    if (typeof entry === 'number') return { sourceId: '', page: entry }
    if (entry && typeof entry === 'object') return { sourceId: String(entry.sourceId || ''), page: Number(entry.page) || 0 }
    return { sourceId: '', page: Number(entry) || 0 }
  }).filter((ref) => ref.page > 0)

  let preferred = sources.find((source) => source.id === preferredSourceId) || sources.find((source) => source.id === lastSourceId) || sources.find((source) => citedRefs.some((ref) => ref.sourceId && ref.sourceId === source.id)) || sources[0]
  const metaById = new Map(sources.map((source) => [source.id, source]))
  const q = String(text || '')
  const examWord = /\bexam\b|\btest\b|امتحان|اختبار/i.test(q)
  const bookWord = /\bbook\b|\btextbook\b|الكتاب|كتاب/i.test(q)
  if (sources.length > 1 && !preferredSourceId) {
    const named = examWord
      ? sources.find((source) => /exam|test|امتحان|اختبار/i.test(source.name))
      : bookWord
        ? sources.find((source) => /book|textbook|كتاب/i.test(source.name))
        : null
    if (named) preferred = named
  }

  const recordFor = async (id) => {
    if (!id) return null
    return await getSource(id, { withChunks: false, withPages: false })
  }

  if (String(selectedText || '').trim().length >= 12) {
    return {
      kind: 'selection',
      sourceId: preferred.id,
      sourceName: preferred.name,
      selectedText: String(selectedText).slice(0, 4000),
      reason: 'the user selected this text',
    }
  }

  const preferredRecord = await recordFor(preferred.id)
  const scope = await resolveScope(text, preferredRecord?.toc || [], preferredRecord?.id ? (await buildChapterRanges(preferredRecord.id).catch(() => [])) : [], preferred.id)
  if ((scope.kind === 'unit' || scope.kind === 'chapter') && scope.unresolved) {
    return {
      kind: scope.kind,
      sourceId: preferred.id,
      sourceName: preferred.name,
      chapter: scope.chapter,
      label: scope.label,
      unresolved: true,
      notFound: Boolean(scope.notFound),
      reason: scope.reason || `no match for ${scope.label} in the table of contents; locate it by searching the pages`,
    }
  }
  if (scope.kind === 'page' || scope.kind === 'range' || (scope.kind === 'chapter' && scope.startPage) || (scope.kind === 'unit' && scope.startPage)) {
    let chosen = preferred
    if (scope.startPage && sources.length > 1) {
      for (const source of sources) {
        if (scope.startPage <= (source.pageCount || 0)) { chosen = source; break }
      }
    }
    return {
      kind: scope.kind,
      sourceId: chosen.id,
      sourceName: chosen.name,
      startPage: scope.startPage,
      endPage: scope.endPage,
      chapter: scope.chapter,
      label: scope.label,
      reason: `the user named ${scope.label}`,
    }
  }

  if (viewedPage && Number(viewedPage) > 0) {
    return {
      kind: 'page',
      sourceId: preferred.id,
      sourceName: preferred.name,
      startPage: Number(viewedPage),
      endPage: Number(viewedPage),
      label: `page ${viewedPage}`,
      reason: 'the page open in the viewer',
    }
  }

  const cited = citedRefs.length ? citedRefs.map((ref) => ref.page) : pagesFromCitations(recentMessages.filter((m) => m.role === 'assistant').slice(-1)[0]?.content || '')
  if (cited.length) {
    const start = Math.min(...cited)
    const end = Math.max(...cited)
    if (cited.length === 1) {
      return {
        kind: 'page',
        sourceId: preferred.id,
        sourceName: preferred.name,
        startPage: start,
        endPage: start,
        label: `page ${start}`,
        reason: 'the page Locy just cited',
      }
    }
    if (end - start <= 5) {
      return {
        kind: 'range',
        sourceId: preferred.id,
        sourceName: preferred.name,
        startPage: start,
        endPage: end,
        label: `pages ${start}–${end}`,
        reason: 'the pages Locy just cited',
      }
    }
    const pages = cited.slice(0, 12)
    return {
      kind: 'pages',
      sourceId: preferred.id,
      sourceName: preferred.name,
      pages,
      startPage: start,
      endPage: end,
      label: pages.map((n) => `p. ${n}`).join(', '),
      reason: 'the pages Locy just cited',
    }
  }

  if (sources.length > 1 && (examWord || bookWord) && preferred) {
    return {
      kind: 'source',
      sourceId: preferred.id,
      sourceName: preferred.name,
      reason: examWord ? 'the exam source' : 'the textbook source',
    }
  }

  if (lastSourceId && metaById.has(lastSourceId)) {
    const source = metaById.get(lastSourceId)
    return { kind: 'source', sourceId: source.id, sourceName: source.name, reason: 'the most recently used source' }
  }
  if (sources.length === 1) {
    return { kind: 'source', sourceId: sources[0].id, sourceName: sources[0].name, reason: 'the only attached source' }
  }
  return {
    kind: 'library',
    sourceId: null,
    sourceName: sources.map((source) => source.name).join(', '),
    sources: sources.map((source) => source.id),
    reason: 'the attached library',
  }
}

function pageBlock(source, page) {
  return {
    sourceId: source.id,
    sourceName: source.name,
    pageStart: page.pageNumber,
    pageEnd: page.pageNumber,
    text: String(page.text || '').trim(),
    label: `${source.name} · p. ${page.pageNumber}`,
  }
}

async function blindHits(sources, query, limit = 8) {
  const terms = String(query || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((term) => term.length >= 3)
    .slice(0, 12)
  if (terms.length < 2) return []
  const hits = []
  for (const source of sources) {
    let chunks = []
    try {
      chunks = await readJson(sourcePath(source.id, 'chunks.json'), [])
    } catch {
      chunks = []
    }
    for (const chunk of chunks || []) {
      const text = String(chunk.text || '')
      const lower = text.toLowerCase()
      let score = 0
      for (const term of terms) if (lower.includes(term)) score += 1
      if (score >= Math.max(2, Math.ceil(terms.length * 0.4))) {
        hits.push({ sourceId: source.id, sourceName: source.name, pageStart: chunk.pageStart, pageEnd: chunk.pageEnd, text, score })
      }
    }
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit)
}

function digestText(digest, maxChars = 2600) {
  if (!digest) return ''
  const kinds = digest.kinds || {}
  const chapterLines = (digest.toc || [])
    .slice(0, 60)
    .map((entry) => `- ${entry.title} (pp. ${entry.startPage}–${entry.endPage})`)
  const opening = (digest.firstReadable || [])
    .map((page) => `[${digest.name} · p. ${page.pageNumber}]\n${page.text.slice(0, 700)}`)
  const parts = [
    `Source digest: ${digest.name}`,
    `Pages: ${digest.pageCount}. Text pages: ${digest.textPages}. Questions pages: ${(digest.questionPages || []).length}.`,
    `Page kinds: ${Object.entries(kinds).map(([kind, count]) => `${kind}=${count}`).join(', ') || 'unknown'}.`,
    chapterLines.length ? `Contents:\n${chapterLines.join('\n')}` : 'No chapter headings were detected.',
    opening.length ? `Opening pages:\n${opening.join('\n\n')}` : '',
  ]
  return parts.filter(Boolean).join('\n').slice(0, maxChars)
}

async function retrievalBlocks(sources, { query, scope, budgetChars }) {
  if (scope?.startPage) {
    const start = clamp(Math.floor(scope.startPage), 1, Number.MAX_SAFE_INTEGER)
    const end = clamp(Math.floor(scope.endPage || start), start, start + 11)
    const blocks = []
    let chars = 0
    for (const source of sources) {
      const total = source.pageCount || 0
      const from = start
      const to = Math.min(end, total || end)
      for (let pageNumber = from; pageNumber <= to; pageNumber += 1) {
        const page = await getPage(source.id, pageNumber)
        if (!page) continue
        const text = String(page.text || '').trim()
        if (text.length < 20) continue
        blocks.push(pageBlock(source, page))
        chars += text.length
        if (chars >= budgetChars) break
      }
      if (chars >= budgetChars) break
    }
    if (blocks.length) return blocks
  }

  const ids = sources.map((source) => source.id)
  const cleaned = cleanQuery(query)
  const searchQuery = cleaned || query
  let hits = await searchSources(ids, searchQuery, 8)
  if (!hits.length && cleaned !== query) hits = await searchSources(ids, query, 8)
  const scanned = await blindHits(sources, searchQuery)
  if (scanned.length) hits = uniqueBy([...scanned, ...hits], (hit) => `${hit.sourceId}:${hit.pageStart}`)

  if (scope?.startPage) {
    const start = scope.startPage
    const end = scope.endPage || start
    hits = hits.filter((hit) => hit.pageEnd >= start && hit.pageStart <= end)
  }

  const blocks = []
  for (const hit of hits.slice(0, 6)) {
    blocks.push({
      sourceId: hit.sourceId,
      sourceName: hit.sourceName,
      pageStart: hit.pageStart,
      pageEnd: hit.pageEnd,
      text: String(hit.text || '').trim(),
      label: `${hit.sourceName} · p. ${hit.pageStart}${hit.pageEnd !== hit.pageStart ? `–${hit.pageEnd}` : ''}`,
      score: hit.score,
    })
  }

  const expanded = []
  for (const block of blocks.slice(0, 3)) {
    const source = sources.find((item) => item.id === block.sourceId)
    if (!source) continue
    for (const offset of [-1, 1]) {
      const pageNumber = block.pageStart + offset
      if (pageNumber < 1 || pageNumber > (source.pageCount || 0)) continue
      if (scope?.startPage && (pageNumber < scope.startPage || pageNumber > (scope.endPage || scope.startPage))) continue
      if (blocks.some((item) => item.sourceId === block.sourceId && item.pageStart === pageNumber)) continue
      const page = await getPage(block.sourceId, pageNumber)
      if (page && String(page.text || '').trim().length >= 40) expanded.push(pageBlock(source, page))
    }
  }

  let all = uniqueBy([...blocks, ...expanded], (block) => `${block.sourceId}:${block.pageStart}`)

  if (!all.length) {
    for (const source of sources) {
      const record = await getSource(source.id, { withChunks: false })
      const chapter = findChapter(record?.toc || [], query)
      if (chapter) {
        const pages = await getPages(source.id, chapter.startPage, Math.min(chapter.endPage, chapter.startPage + 2))
        all.push(...pages.map((page) => pageBlock(source, page)))
      }
    }
  }

  if (!all.length) {
    for (const source of sources) {
      const digest = await getSourceDigest(source.id)
      if (digest) all.push({
        sourceId: source.id,
        sourceName: source.name,
        pageStart: 1,
        pageEnd: 1,
        text: digestText(digest, 1800),
        label: `${source.name} · digest`,
      })
    }
  }

  const packed = []
  let used = 0
  for (const block of all) {
    const heading = `[${block.label}]\n`
    const room = budgetChars - used
    if (room < heading.length + 60) break
    const text = block.text.length <= room - heading.length
      ? block.text
      : `${block.text.slice(0, Math.max(60, room - heading.length - 1)).trimEnd()}…`
    packed.push({ ...block, text })
    used += heading.length + text.length
  }
  return packed
}

async function gatherEvidence({ intent, focus, text, recentMessages, sources, budgetChars, searchQuery = '' }) {
  const targets = focus.sourceId
    ? sources.filter((source) => source.id === focus.sourceId)
    : sources
  const active = targets.length ? targets : sources

  if (intent === 'overview' || intent === 'summarize') {
    const blocks = []
    for (const source of active) {
      const digest = await getSourceDigest(source.id)
      if (!digest) continue
      blocks.push({
        sourceId: source.id,
        sourceName: source.name,
        pageStart: 1,
        pageEnd: 1,
        text: digestText(digest, 2600),
        label: `${source.name} · digest`,
      })
      const summaries = await readSummaries(source.id).catch(() => null)
      if (summaries?.book?.summary) {
        blocks.push({
          sourceId: source.id,
          sourceName: source.name,
          pageStart: 1,
          pageEnd: 1,
          text: `Book summary (built earlier):\n${summaries.book.summary}`,
          label: `${source.name} · summary`,
        })
      }
    }
    return blocks
  }

  if (intent === 'page' || intent === 'chapter' || intent === 'range' || focus.kind === 'pages') {
    const blocks = []
    for (const source of active) {
      let pages
      if (focus.kind === 'pages' && Array.isArray(focus.pages) && focus.pages.length) {
        pages = []
        for (const pageNumber of focus.pages) {
          const page = await getPage(source.id, pageNumber)
          if (page) pages.push(page)
        }
      } else {
        const start = focus.startPage || 1
        const end = focus.endPage || start
        pages = await getPages(source.id, start, end)
      }
      for (const page of pages) {
        if (String(page.text || '').trim().length < 20) continue
        blocks.push(pageBlock(source, page))
      }
    }
    return blocks
  }

  if (intent === 'exam' || intent === 'quiz' || intent === 'export' || intent === 'solve') {
    const blocks = []
    for (const source of active) {
      const digest = await getSourceDigest(source.id)
      if (digest) blocks.push({
        sourceId: source.id,
        sourceName: source.name,
        pageStart: 1,
        pageEnd: 1,
        text: digestText(digest, 2200),
        label: `${source.name} · digest`,
      })
    }
    return blocks
  }

  const recentUser = recentMessages
    .filter((message) => message.role === 'user')
    .slice(-2)
    .map((message) => message.content)
    .join(' ')
  const query = String(searchQuery || '').trim() || `${recentUser} ${text}`.trim()
  return await retrievalBlocks(active, { query, scope: focus, budgetChars })
}

const INTENT_RULES = {
  overview: 'Describe the source for the student: what it is, what it covers, its main chapters with page ranges, and where to start. Use the digest and opening pages. Do not invent chapters.',
  page: 'Answer using the requested page(s) below. Quote or paraphrase them. Cite the page number for every claim.',
  chapter: 'Answer using the requested chapter pages below. Stay inside the chapter. Cite page numbers.',
  range: 'Answer using the requested page range below. Cite page numbers.',
  lookup: 'Answer the question from the passages below. If the passages do not contain the answer, say so and name the closest chapters from the digest. Never invent.',
  explain: 'Explain the topic using the passages below. Build a clear explanation with an example when the passage gives one. Cite the pages you used.',
  solve: 'Solve the problem using the passages below. Show the steps. Cite the page that supports the method or answer.',
  exam: 'This is an exam task. Use the exam pages to read the questions and the textbook passages to solve them. Solve every question; never skip one silently.',
  quiz: 'This is a quiz task. Use the material below to write questions and answers. Every answer must be supported by the material.',
  export: 'This is an export task. Assemble the content the student asked for and save it as a PDF.',
  chat: 'Answer normally. If the student asks about their material, use the evidence below.',
}

function identityOf(payload = {}) {
  const explicit = String(payload.modelLabel || '').trim()
  const raw = String(explicit || payload.modelId || '').trim()
  if (!raw) return {}
  const label = explicit || raw.split(/[\\/]/).pop().replace(/\.gguf$/i, '')
  return { modelLabel: label, placement: payload.providerId === 'cloud' ? 'cloud' : 'device' }
}

function composeSystem({ intent, focus, blocks, language = 'auto', agent = {}, contextLabel = '', identity = {}, englishOnly = false }) {
  const rules = houseRules({ agent, language, englishOnly, intent: intent === 'export' ? 'write' : 'chat', ...identity })
  const evidence = blocks
    .map((block) => `[${block.label}]\n${block.text}`)
    .join('\n\n')
  const focusLine = focus?.sourceName
    ? `Focus: ${focus.sourceName}${focus.startPage ? ` · ${focus.startPage === focus.endPage ? `p. ${focus.startPage}` : `pp. ${focus.startPage}–${focus.endPage}`}` : ''}${focus.chapter ? ` · ${focus.chapter}` : ''}.`
    : 'Focus: the attached library.'
  const rulesForIntent = INTENT_RULES[intent] || INTENT_RULES.chat
  return [
    rules,
    '',
    'READER MODE',
    focusLine,
    contextLabel ? `Scope: ${contextLabel}.` : '',
    rulesForIntent,
    'Ground every factual claim in the evidence. Cite a page only as (p. N) and only when that exact page label appears in the evidence. Never write a page range like (p. 130-140) unless the evidence contains those pages; if unsure, leave the citation out. If the evidence is insufficient, say exactly what is missing and offer the closest chapter from the digest. Never invent page contents, questions, choices, or citations.',
    'If the student asks for a whole-book summary and only a digest is available, say that this is an overview and offer to summarise a chapter in depth.',
    '',
    evidence ? `EVIDENCE\n${evidence}` : 'EVIDENCE\n(no readable passage was found; do not pretend to have read the source)',
  ].filter(Boolean).join('\n')
}

const ROUTER_SYSTEM = [
  'You route one message in LOCY, a study app where a session has one book (sometimes a few).',
  'Reply ONLY with these lines, one value each, and nothing else:',
  'KIND: talk|explain|solve|exam|quiz|summary|study|agent|export',
  'ABOUT_BOOK: yes|no',
  'FOLLOW_UP: yes|no',
  'META: none|shorten|expand|simplify|keypoints',
  'NEW_TOPIC: yes|no',
  'TARGET: unit|lesson|chapter|page|whole|none',
  'NUMBER: <number or none>',
  'TITLE: <short title from the book, or none>',
  'SOURCE: <book name, or none>',
  'SEARCH: <3-6 words to search in the book, or none>',
  'KIND = what the student wants. META = they want the previous answer transformed. NEW_TOPIC = the meta request is really a new subject. TARGET/NUMBER/TITLE = the unit, lesson, chapter or page they name. SOURCE = which book when several are attached. SEARCH = the words to find the right pages.',
  'Examples:',
  '"ok thanks" -> KIND: talk, ABOUT_BOOK: no',
  '"explain lesson one in the first unit" -> KIND: explain, TARGET: lesson, NUMBER: 1, TITLE: lesson one, SEARCH: lesson one',
].join('\n')

const ROUTER_GATE_SYSTEM = [
  'You classify one student message in a study app that has books attached.',
  'Reply with ONE word only:',
  'TALK - the message is only a greeting, thanks, acknowledgement or chit-chat (nothing to look up).',
  'WORK - the student asks anything about the books, wants an explanation, wants something solved, or continues an earlier book answer.',
  'Examples:',
  "'ok thanks' -> TALK",
  "'ayo ma man' -> TALK",
  "'hi' -> TALK",
  "'شكرا' -> TALK",
  "'explain lesson one' -> WORK",
  "'what about page 5' -> WORK",
  "'solve the exam' -> WORK",
  "'اشرح الدرس الأول' -> WORK",
  'Reply with TALK or WORK only.',
].join('\n')

const ROUTER_TIMEOUT_MS = 15_000

function routerUser({ message = '', recentMessages = [], sources = [] }) {
  const books = sources.slice(0, 3).map((source) => source.name).join(', ')
  const turns = recentMessages
    .filter((entry) => entry && (entry.role === 'user' || entry.role === 'assistant'))
    .slice(-2)
    .map((entry) => `${entry.role === 'user' ? 'Student' : 'Locy'}: ${String(entry.content || '').replace(/\s+/g, ' ').slice(0, 240)}`)
  return [
    `Books: ${books}`,
    ...turns,
    `Student: ${String(message || '').replace(/\s+/g, ' ').slice(0, 600)}`,
  ].join('\n')
}

async function completeRouter(payload, { system, user, maxTokens }) {
  const controller = new AbortController()
  let timer
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => {
      controller.abort()
      resolve(null)
    }, ROUTER_TIMEOUT_MS)
  })
  try {
    const signal = payload.signal ? AbortSignal.any([controller.signal, payload.signal]) : controller.signal
    return await Promise.race([
      complete(payload, { system, user, maxTokens, temperature: 0, signal }),
      timeout,
    ])
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

async function routeMessage(payload, { message, recentMessages, sources }) {
  const user = routerUser({ message, recentMessages, sources })
  const binary = parseBinaryRoute(await completeRouter(payload, { system: ROUTER_GATE_SYSTEM, user, maxTokens: 8 }))
  if (binary === 'talk') return talkRoute()
  const parsed = parseRouterReply(await completeRouter(payload, { system: ROUTER_SYSTEM, user, maxTokens: 90 }))
  return mergeBinaryRoute(binary, parsed.kind ? parsed : null)
}

function sourceIdByName(sources = [], name = '') {
  const q = String(name || '').trim().toLowerCase()
  if (!q || q === 'none') return null
  const exact = sources.find((source) => String(source.name || '').trim().toLowerCase() === q)
  if (exact) return exact.id
  const partial = sources.find((source) => {
    const n = String(source.name || '').trim().toLowerCase()
    return n && (n.includes(q) || q.includes(n))
  })
  return partial?.id || null
}

export async function planTurn(payload = {}) {
  const {
    sourceIds = [],
    message = '',
    recentMessages = [],
    lastCitedPages = [],
    selectedText = '',
    viewedPage = null,
    lastSourceId = null,
    language = 'auto',
    agent = {},
    contextTokens = 4096,
    modelLabel = '',
    placement = '',
    providerId = '',
    modelId = '',
  } = payload
  const englishOnly = Boolean(readSettings()?.locale?.englishOnly) && providerId !== 'cloud'

  const sources = await loadSourceList(sourceIds)
  if (!sources.length) {
    return {
      intent: 'chat',
      mode: 'chat',
      confidence: 1,
      reason: 'no source attached',
      focus: null,
      systemPrompt: houseRules({ agent, language, englishOnly, intent: 'chat', modelLabel, placement: placement || undefined }),
      evidence: { pages: [], blocks: 0 },
      chips: [],
    }
  }

  const router = await routeMessage(payload, { message, recentMessages, sources })
  const priorUserMessage = [...recentMessages].reverse().find((entry) => entry?.role === 'user' && String(entry.content || '') !== String(message))?.content || ''
  const priorAssistantMessage = [...recentMessages].reverse().find((entry) => entry?.role === 'assistant')?.content || ''
  const metaRequest = router ? router.meta !== 'none' : isMetaTransformRequest(message)
  const newTopic = router
    ? router.newTopic
    : metaRequest && metaTransformAddsNewTopic(message, `${priorUserMessage}\n${priorAssistantMessage}`)
  const citedPages = newTopic ? [] : lastCitedPages

  let focus = await resolveFocus({
    sourceIds,
    text: message,
    recentMessages,
    lastCitedPages: citedPages,
    selectedText,
    viewedPage,
    lastSourceId,
    preferredSourceId: sourceIdByName(sources, router?.source),
  })

  let hasQuestionPages = false
  if (focus.sourceId) {
    hasQuestionPages = (await getQuestionPages(focus.sourceId)).length > 0
  }

  const record = focus.sourceId ? await getSource(focus.sourceId, { withChunks: false, withPages: false }) : null
  const ranges = record?.id ? await buildChapterRanges(record.id).catch(() => []) : []
  let scope = await resolveScope(message, record?.toc || [], ranges, record?.id || null)
  const metaFollowUp = metaRequest && !newTopic && (citedPages.length > 0 || Boolean(priorAssistantMessage))
  const explicitScope = scope.kind === 'page' || scope.kind === 'range' || scope.kind === 'all'
  if (!explicitScope && !metaFollowUp && router && focus.kind !== 'selection') {
    const routedScope = resolveRouterScope(router, record?.toc?.length ? record.toc : ranges)
    if (routedScope) {
      scope = { ...routedScope, fromRouter: true }
      focus = {
        ...focus,
        kind: routedScope.kind,
        startPage: routedScope.startPage,
        endPage: routedScope.endPage,
        chapter: routedScope.chapter || focus.chapter,
        label: routedScope.label,
        unresolved: false,
        notFound: false,
        reason: `the model named ${routedScope.label}`,
      }
    }
  }
  const heuristic = classifyIntent({ text: message, scope, focus, sources, hasQuestionPages })
  const classification = router ? routeFromReply(router, heuristic, { hasQuestionPages }) : heuristic

  const budgetChars = clamp(Math.floor(contextTokens * 3.2), 2400, 14_000)
  const gathered = await gatherEvidence({
    intent: classification.intent,
    focus,
    text: message,
    searchQuery: router?.search || '',
    recentMessages,
    sources,
    budgetChars,
  })

  const optimized = optimizeBlocks(gathered, {
    query: cleanQuery(message) || message,
    budgetTokens: budgetFor({ contextTokens, intent: classification.intent }),
  })
  const blocks = optimized.blocks.length ? optimized.blocks : gathered

  const contextLabel = focus.chapter || (focus.kind === 'pages'
    ? (focus.label || 'the cited pages')
    : focus.startPage
      ? (focus.startPage === focus.endPage ? `page ${focus.startPage}` : `pages ${focus.startPage}–${focus.endPage}`)
      : 'whole source')

  const systemPrompt = composeSystem({
    intent: classification.intent,
    focus,
    blocks,
    language,
    agent,
    contextLabel,
    identity: { modelLabel, placement: placement || undefined },
    englishOnly,
  })

  const pages = uniqueBy(
    blocks.flatMap((block) => {
      const out = []
      for (let n = block.pageStart; n <= block.pageEnd && n - block.pageStart < 20; n += 1) out.push(n)
      return out
    }),
    (n) => n,
  )

  return {
    intent: classification.intent,
    mode: classification.mode,
    ...(classification.talk ? { talk: true } : {}),
    jobKind: classification.mode === 'job' ? classification.intent : null,
    confidence: classification.confidence,
    reason: classification.reason,
    focus,
    systemPrompt,
    evidenceText: blocks.map((block) => `[${block.label}]\n${block.text}`).join('\n\n'),
    evidence: { pages, blocks: blocks.length, chars: blocks.reduce((sum, block) => sum + block.text.length, 0), tokens: optimized.stats.tokensAfter, tokensSaved: optimized.stats.saved },
    maxTokens: maxTokensFor(classification.intent, contextTokens),
    chips: suggestChips(classification.intent, focus, hasQuestionPages),
  }
}

function suggestChips(intent, focus, hasQuestionPages) {
  const chips = []
  if (intent !== 'overview' && intent !== 'summarize') chips.push({ id: 'summarize', label: 'Summarize' })
  if (hasQuestionPages) chips.push({ id: 'solve', label: 'Solve' })
  chips.push({ id: 'quiz', label: 'Quiz me' })
  if (focus?.chapter) chips.push({ id: 'chapter', label: focus.chapter })
  return chips.slice(0, 3)
}

function citedPages(answer) {
  return pagesFromCitations(answer)
}

function verifyCitations(answer, allowedPages) {
  const allowed = new Set((allowedPages || []).map(Number))
  const cited = citedPages(answer)
  const unsupported = cited.filter((page) => !allowed.has(page))
  return { ok: unsupported.length === 0, unsupported }
}

function stripUnsupportedCitations(text, allowedPages) {
  const allowed = new Set((allowedPages || []).map(Number))
  return String(text || '')
    .replace(/\((?:pp?\.?|pages?|صفحة|صفحات|ص)\s*([0-9٠-٩]{1,4})(?:\s*[-–—]\s*([0-9٠-٩]{1,4}))?\)/gi, (match, a, b) => {
      const s = toInt(a); const e = b ? toInt(b) : s
      return allowed.has(s) && allowed.has(e) ? match : ''
    })
    .replace(/\[([0-9٠-٩]{1,4})\]/g, (match, a) => (allowed.has(toInt(a)) ? match : ''))
}

async function repairCitations({ text, allowedPages, payload }) {
  const check = verifyCitations(text, allowedPages)
  if (check.ok) return { text, unsupported: [] }
  const allowed = allowedPages.slice(0, 80).join(', ')
  const repaired = await complete(payload, {
    system: 'You repair citations in a study answer. Rewrite the answer so every page citation is one of the allowed pages. If a claim has no allowed page, remove the page number or say the page is uncertain. Do not change the facts or add new ones. Return only the rewritten answer.',
    user: `Allowed pages: ${allowed}\n\nAnswer to repair:\n${text.slice(0, 8000)}`,
    maxTokens: 1800,
  })
  if (!repaired?.trim()) {
    const stripped = stripUnsupportedCitations(text, allowedPages)
    return { text: stripped, unsupported: verifyCitations(stripped, allowedPages).unsupported }
  }
  const cleaned = stripUnsupportedCitations(repaired.trim(), allowedPages)
  return { text: cleaned, unsupported: verifyCitations(cleaned, allowedPages).unsupported }
}

async function complete(payload, { system, user, maxTokens = 1200, temperature = 0.2, signal = payload?.signal, responseFormat } = {}) {
  const text = await completeText({
    providerId: payload.providerId,
    modelId: payload.modelId,
    systemPrompt: compactPrompt(system),
    messages: [{ role: 'user', content: compactPrompt(user) }],
    temperature,
    topP: 0.9,
    maxTokens,
    ...(responseFormat ? { responseFormat } : {}),
  }, { signal })
  return String(text || '').trim()
}

function splitQuestions(text) {
  const body = String(text || '').replace(/\r\n/g, '\n').trim()
  if (!body) return []
  const marker = /(?:^|[\s\n])(?:q\s*|س\s*|سؤال\s*)?(\d{1,3}|[٠-٩]{1,3})\s*[).:-]\s+/gi
  const candidates = []
  for (const match of body.matchAll(marker)) {
    const number = toInt(match[1])
    if (!Number.isFinite(number) || number < 1) continue
    candidates.push({ index: match.index + match[0].indexOf(match[1]), number })
  }
  const runs = []
  let current = []
  for (const candidate of candidates) {
    if (!current.length || candidate.number === current[current.length - 1].number + 1) {
      current.push(candidate)
    } else if (candidate.number === 1) {
      runs.push(current)
      current = [candidate]
    }
  }
  if (current.length) runs.push(current)
  const starts = runs.filter((run) => run.length >= 2).flat()
  if (starts.length >= 2) {
    return starts
      .map((start, i) => ({
        number: start.number,
        text: body.slice(start.index, i + 1 < starts.length ? starts[i + 1].index : body.length).trim(),
      }))
      .filter((question) => wordCount(question.text) >= 4)
  }
  const paragraphs = body.split(/\n{2,}/).map((part) => part.trim()).filter(Boolean)
  return paragraphs.map((part, index) => ({ number: index + 1, text: part }))
}

const TRUE_FALSE = /\b(?:true|false|صحيح|خطأ|صح|غلط)\b/i

const STOP = new Set(['the', 'and', 'for', 'that', 'this', 'with', 'from', 'have', 'are', 'was', 'not', 'you', 'your', 'what', 'which', 'when', 'where', 'does', 'were', 'been', 'has', 'had', 'will', 'can', 'the', 'a', 'an', 'of', 'in', 'on', 'to', 'is', 'it', 'as', 'at', 'by', 'or', 'be'])

function tokenSet(text) {
  const out = new Set()
  for (const word of String(text || '').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []) {
    if (!STOP.has(word)) out.add(word)
  }
  return out
}

function overlap(a, b) {
  if (!a.size) return 0
  let hit = 0
  for (const word of a) if (b.has(word)) hit += 1
  return hit / a.size
}

function verifySourcePage({ claimed, passages = [], answer = '' }) {
  const page = toInt(claimed)
  if (!page || !passages.length) return { page: 0, label: '' }
  const exact = passages.find((passage) => passage.pageStart === page && passage.pageEnd === page)
  if (exact) return { page, label: exact.label }
  const answerTokens = tokenSet(answer)
  let best = null
  let bestScore = 0
  for (const passage of passages) {
    const q = tokenSet(passage.query || '')
    const text = tokenSet(String(passage.text || '').slice(0, 1200))
    const score = overlap(q, text) * 0.7 + overlap(answerTokens, text) * 0.3
    if (score > bestScore) { bestScore = score; best = passage }
  }
  if (!best || bestScore < 0.18) return { page: 0, label: '' }
  return { page: best.pageStart, label: best.label, corrected: true }
}

function questionType(text) {
  const body = String(text || '')
  if (/\b[a-dA-D][).]\s+\S/.test(body) && /\b[a-dA-D][).]\s+\S[\s\S]*\b[b-dB-D][).]\s+\S/.test(body)) return 'multiple-choice'
  if (/put\s*\(?t\)?\s*or\s*\(?f\)?|true or false|صح أو خطأ|صح ام خطأ|\bT\s*\/\s*F\b/i.test(body)) return 'true-false'
  if (/_{3,}|complete|\bfill\b|اكم|أكمل|اكمل|فراغ|blank/i.test(body)) return 'fill-blank'
  return 'short'
}

function sentenceOf(text) {
  return String(text || '')
    .replace(/^\s*(?:\d{1,3}|[٠-٩]{1,3})\s*[).:-]\s*/, '')
    .split(/\s+[a-dA-D][).]\s+/)[0]
    .replace(/\s+/g, ' ')
    .trim()
}

function questionQuery(text) {
  return String(text || '')
    .replace(/^\s*(?:\d{1,3}|[٠-٩]{1,3})\s*[).:-]\s*/, '')
    .replace(/\s+[a-d][).]\s+[\s\S]*$/i, ' ')
    .replace(/\(\s*_{2,}\s*\)/g, ' ')
    .replace(/_{3,}/g, ' ')
    .replace(/\b(?:choose the correct answer|true or false|complete the following sentences?)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function questionPrompt(question, passages, type = 'short') {
  const options = extractOptions(question.text)
  const stem = options.length ? question.text.replace(/\s+[a-dA-D][).]\s+[\s\S]*$/, '').trim() : question.text
  const optionLines = options.map((option) => `${option.letter}) ${option.text}`).join('\n')
  const answerRule = type === 'multiple-choice'
    ? 'ANSWER: <the letter of the one correct option, like "c" (you may add its text)>'
    : type === 'true-false'
      ? 'ANSWER: true or false'
      : type === 'fill-blank'
        ? 'ANSWER: <only the missing word(s) that belong in the blank>'
        : 'ANSWER: <a short direct answer>'
  return [
    `Exam question (${type}):\n${stem}`,
    options.length ? `Options (exactly one is correct):\n${optionLines}` : '',
    passages ? `Textbook passages:\n${passages}` : 'No matching textbook passage was found.',
    'Answer in exactly this format:',
    answerRule,
    'WHY: <one or two sentences of reasoning>',
    'PAGE: <the page number you used, or none>',
    type === 'multiple-choice'
      ? 'Match the letter to the option text you chose.'
      : type === 'true-false'
        ? 'Read the statement as one sentence: if any part of it is wrong, the answer is false.'
        : '',
    'If the passages do not support an answer, write ANSWER: I could not find this in the book.',
  ].filter(Boolean).join('\n\n')
}

function extractOptions(text) {
  const body = String(text || '')
  const out = []
  const pattern = /(?:^|\s)([a-d])[).]\s+([\s\S]*?)(?=\s+[a-d][).]\s+|$)/gi
  for (const match of body.matchAll(pattern)) {
    const option = match[2].trim()
    if (option) out.push({ letter: match[1].toLowerCase(), text: option })
  }
  return out
}

function normalizeOption(value) {
  return String(value || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

function alignAnswer(answer, questionText) {
  const options = extractOptions(questionText)
  if (!options.length) return answer
  const statedLetter = (String(answer).match(/^\s*([a-d])\b/i)?.[1] || '').toLowerCase()
  const normalizedAnswer = normalizeOption(answer)
  const byText = options.find((option) => {
    const text = normalizeOption(option.text).slice(0, 24)
    return text.length >= 4 && normalizedAnswer.includes(text)
  })
  const chosen = byText || options.find((option) => option.letter === statedLetter)
  if (!chosen) return answer
  return `${chosen.letter}) ${chosen.text}`
}

function parseSolved(raw) {
  const text = String(raw || '')
  const answer = /ANSWER:\s*([\s\S]*?)(?=\n(?:WHY|PAGE):|$)/i.exec(text)?.[1]?.trim() || ''
  const why = /WHY:\s*([\s\S]*?)(?=\nPAGE:|$)/i.exec(text)?.[1]?.trim() || ''
  const page = /PAGE:\s*([0-9٠-٩]+|none)/i.exec(text)?.[1]?.trim() || ''
  return { answer: answer || text.trim(), why, page }
}

async function solveExamJob(payload, emit, job) {
  const { sourceIds = [], providerId, modelId } = payload
  const sources = await loadSourceList(sourceIds)
  const focus = payload.focus || await resolveFocus({ sourceIds, text: payload.message, recentMessages: payload.recentMessages, lastCitedPages: payload.lastCitedPages })
  const examSource = sources.find((source) => source.id === focus.sourceId) || sources[0]
  if (!examSource) throw new Error('No exam source is attached.')

  const questionPages = await getQuestionPages(examSource.id)
  const pagesToRead = questionPages.length ? [...questionPages] : []
  const record = await getSource(examSource.id, { withChunks: false })
  const pageCount = record?.meta?.pageCount || 0
  if (pageCount > 0 && pageCount <= 80) {
    for (let n = 1; n <= pageCount; n += 1) {
      if (pagesToRead.includes(n)) continue
      const page = await getPage(examSource.id, n)
      if (!page) continue
      const text = String(page.text || '')
      const numbered = (text.match(/(?:^|\s)\d{1,3}[).]\s+/g) || []).length
      const marks = (text.match(/[?؟]/g) || []).length
      if (page.pageKind === 'questions' || numbered >= 3 || marks >= 3) pagesToRead.push(n)
    }
  }
  pagesToRead.sort((a, b) => a - b)
  if (!pagesToRead.length) {
    const digest = await getSourceDigest(examSource.id)
    return {
      text: `I read **${examSource.name}**, but I could not find a page that looks like an exam. The source has ${digest?.pageCount || 0} pages and ${digest?.toc?.length || 0} detected chapters. Tell me the page range of the questions, or open the exam pages in the viewer, and I will solve them.`,
      intent: 'exam',
      citations: [],
      artifacts: [],
    }
  }

  const questions0 = []
  for (const pageNumber of pagesToRead) {
    const page = await getPage(examSource.id, pageNumber)
    if (!page) continue
    for (const question of splitQuestions(page.text)) {
      questions0.push({ ...question, pageNumber })
    }
  }
  const wanted = Array.isArray(payload.questionNumbers)
    ? payload.questionNumbers.map(toInt).filter((n) => Number.isFinite(n) && n > 0)
    : []
  const scoped = wanted.length ? questions0.filter((question) => wanted.includes(toInt(question.number))) : []
  if (wanted.length && !scoped.length && questions0.length) {
    const available = [...new Set(questions0.map((question) => toInt(question.number)).filter((n) => n > 0))].sort((a, b) => a - b)
    return { text: `Question ${wanted.join(', ')} is not in **${examSource.name}** — the questions I can see are numbered ${available.slice(0, 20).join(', ')}${available.length > 20 ? '…' : ''}. Ask for one of those numbers.`, intent: 'exam', citations: [], artifacts: [] }
  }
  const questions = scoped.length ? scoped : questions0
  if (!questions.length) {
    return { text: `I found question-looking pages in **${examSource.name}**, but could not split them into individual questions. Open the page in the viewer and ask me to solve that page.`, intent: 'exam', citations: [], artifacts: [] }
  }

  const solved = []
  for (let i = 0; i < questions.length; i += 1) {
    if (job.cancelled) break
    const question = questions[i]
    emit({ type: 'progress', phase: 'solving', processed: i, total: questions.length, page: question.pageNumber, message: `Answering question ${i + 1} of ${questions.length}` })
    const core = questionQuery(question.text) || question.text
    const query = `${core} ${examSource.name}`
    let passages = ''
    let usable = []
    try {
      const hits = await searchSources(sources.map((source) => source.id), cleanQuery(core) || core, 4)
      usable = hits.filter((hit) => hit.sourceId !== examSource.id).slice(0, 3)
      passages = usable.map((hit) => `[${hit.sourceName} · p. ${hit.pageStart}]\n${String(hit.text || '').slice(0, 1000)}`).join('\n\n')
    } catch {  }
    const type = questionType(question.text)
    let raw = ''
    try {
      raw = await complete(payload, {
        system: 'You are solving an exam from the student\'s own textbook. Use only the provided passages. Be precise and brief. Never invent an answer that the passages do not support.',
        user: questionPrompt(question, passages, type),
        maxTokens: 320,
        temperature: 0.1,
      })
    } catch (error) {
      raw = 'ANSWER: I could not solve this one.'
    }
    const parsed = parseSolved(raw)
    if (type === 'multiple-choice') parsed.answer = alignAnswer(parsed.answer, question.text)
    if (type === 'true-false') {
      const verdict = /\b(true|false)\b/i.exec(parsed.answer)?.[1]
      if (verdict) parsed.answer = verdict.toLowerCase() === 'true' ? 'True' : 'False'
    }
    const source = verifySourcePage({
      claimed: parsed.page,
      answer: `${parsed.answer} ${parsed.why}`,
      passages: usable.map((hit) => ({ ...hit, query: core })),
    })
    solved.push({ ...question, type, ...parsed, page: source.page ? String(source.page) : '', query })
  }

  const allowedPages = uniqueBy(
    solved.flatMap((item) => {
      const page = toInt(item.page)
      return page ? [page] : []
    }),
    (n) => n,
  )
  let text = [
    `## Exam solved — ${examSource.name}`,
    `I read ${pagesToRead.length} question page${pagesToRead.length === 1 ? '' : 's'} and solved ${solved.length} question${solved.length === 1 ? '' : 's'}. The page shown under an answer is the textbook page that answer rests on.`,
    '',
    ...solved.map((item, index) => {
      const label = item.number != null && String(item.number).trim() ? `Q${item.number}` : `Q${(toInt(solved[0]?.number) || 1) + index}`
      const clean = item.text.replace(/^\s*(?:\d{1,3}|[٠-٩]{1,3})\s*[).:-]\s*/, '').trim()
      const options = extractOptions(clean)
      const stem = options.length
        ? clean.replace(/\s+[a-d][).]\s+[\s\S]*$/i, '').trim()
        : sentenceOf(clean)
      return [
        `### ${label}. ${stem.slice(0, 220)}`,
        ...options.map((option) => `   ${option.letter}) ${option.text}`),
        `**Answer:** ${item.answer}`,
        item.why ? `**Why:** ${item.why}` : '',
        item.page && item.page.toLowerCase() !== 'none' ? `**Source:** p. ${item.page}` : '',
      ].filter(Boolean).join('\n\n')
    }),
  ].join('\n')

  const repaired = await repairCitations({ text, allowedPages, payload })
  text = repaired.text
  emit({ type: 'progress', phase: 'done', processed: questions.length, total: questions.length, message: 'Ready' })
  return { text, intent: 'exam', citations: allowedPages, artifacts: [] }
}

function extractJsonArray(text) {
  const raw = String(text || '')
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const body = fenced ? fenced[1] : raw
  const start = body.indexOf('[')
  const end = body.lastIndexOf(']')
  if (start < 0 || end <= start) return null
  try {
    const parsed = JSON.parse(body.slice(start, end + 1))
    return Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

async function quizJob(payload, emit, job) {
  const { sourceIds = [] } = payload
  const sources = await loadSourceList(sourceIds)
  const focus = payload.focus || await resolveFocus({ sourceIds, text: payload.message, recentMessages: payload.recentMessages })
  const target = sources.find((source) => source.id === focus.sourceId) || sources[0]
  if (!target) throw new Error('No source is attached.')

  let pages = []
  if (focus.startPage) {
    pages = await getPages(target.id, focus.startPage, focus.endPage || focus.startPage)
  } else {
    const digest = await getSourceDigest(target.id)
    const total = digest?.pageCount || 0
    const sample = uniqueBy([
      1, 2,
      Math.max(1, Math.floor(total * 0.25)),
      Math.max(1, Math.floor(total * 0.5)),
      Math.max(1, Math.floor(total * 0.75)),
      total,
    ].filter((n) => n >= 1 && n <= total), (n) => n)
    for (const n of sample) {
      const page = await getPage(target.id, n)
      if (page && page.pageKind !== 'blank') pages.push(page)
    }
  }

  const context = pages
    .filter((page) => String(page.text || '').trim().length >= 40)
    .map((page) => `[p. ${page.pageNumber}]\n${String(page.text).slice(0, 2200)}`)
    .join('\n\n')
  if (!context.trim()) throw new Error('This source has no readable text to quiz.')

  emit({ type: 'progress', phase: 'writing', processed: 0, total: 1, message: 'Writing the questions' })
  const prompt = [
    `Write 8 exam questions from the material below${focus.chapter ? ` (${focus.chapter})` : ''}.`,
    'Use a mix of multiple-choice, true-false, and fill-blank.',
    'Return ONLY a JSON array. Each item: {"type":"multiple-choice|true-false|fill-blank","prompt":"...","options":["...","..."],"answer":"exact answer","explanation":"why","page":<page number>}.',
    'For multiple-choice give 4 options and make the answer match one option exactly. For true-false the answer is "true" or "false".',
    'Every answer must be supported by the material. Do not invent.',
    '',
    context,
  ].join('\n')

  const quizSchema = {
    type: 'json_schema',
    json_schema: {
      name: 'quiz_questions',
      strict: true,
      schema: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            type: { type: 'string', enum: ['multiple-choice', 'true-false', 'fill-blank'] },
            prompt: { type: 'string' },
            options: { type: 'array', items: { type: 'string' } },
            answer: { type: 'string' },
            explanation: { type: 'string' },
            page: { type: 'integer' },
          },
          required: ['type', 'prompt', 'options', 'answer', 'explanation', 'page'],
          additionalProperties: false,
        },
      },
    },
  }
  let raw = ''
  let list = null
  try {
    raw = await complete(payload, { system: 'You write study quizzes from a student\'s own textbook. Return only valid JSON.', user: prompt, maxTokens: 2600, temperature: 0.3, responseFormat: quizSchema })
    list = extractJsonArray(raw)
  } catch {
    list = null
  }
  if (!list) {
    raw = await complete(payload, { system: 'You write study quizzes. Return only a valid JSON array with no markdown fences.', user: prompt, maxTokens: 2600, temperature: 0.1 })
    list = extractJsonArray(raw)
  }
  if (!list?.length) throw new Error('The model could not produce a valid quiz. Try again.')
  const sampledPages = new Set(pages.map((page) => page.pageNumber))

  const questions = list.slice(0, 40).map((item, index) => {
    let type = String(item.type || 'multiple-choice')
    let options = Array.isArray(item.options) ? item.options.map(String).filter(Boolean) : []
    let answer = String(item.answer || '').trim()
    if (type === 'true-false') {
      options = []
      if (/^(true|t|صح)$/i.test(answer)) answer = 'true'
      else if (/^(false|f|خطأ|خطا)$/i.test(answer)) answer = 'false'
    }
    if (type === 'fill-blank') options = []
    if (type === 'multiple-choice' && options.length < 2) type = 'short'
    const prompt = String(item.prompt || item.question || '').trim()
    if (type === 'multiple-choice') {
      answer = alignAnswer(answer, `${prompt} ${options.map((option, i) => `${'abcd'[i] || i + 1}) ${option}`).join(' ')}`)
    }
    return {
      number: index + 1,
      type,
      prompt,
      options,
      answer,
      explanation: String(item.explanation || '').trim(),
      page: sampledPages.has(Number(item.page)) ? Number(item.page) : null,
    }
  }).filter((item) => item.prompt && item.answer)
  if (!questions.length) throw new Error('The model could not produce a valid quiz. Try again.')

  const text = [
    `## Quiz — ${target.name}${focus.chapter ? ` · ${focus.chapter}` : ''}`,
    '',
    ...questions.map((item) => [
      `**${item.number}.** ${item.prompt}`,
      ...item.options.map((option, index) => `   ${'abcd'[index] || index + 1}) ${option}`),
    ].join('\n')),
    '',
    '---',
    '### Answers',
    ...questions.map((item) => `**${item.number}.** ${item.answer}${item.page ? ` — p. ${item.page}` : ''}${item.explanation ? `\n   ${item.explanation}` : ''}`),
  ].join('\n')

  const allowedPages = uniqueBy(questions.map((item) => item.page).filter(Boolean), (n) => n)
  const repaired = await repairCitations({ text, allowedPages, payload })
  emit({ type: 'progress', phase: 'done', processed: 1, total: 1, message: 'Ready' })
  return { text: repaired.text, intent: 'quiz', citations: allowedPages, artifacts: [], quiz: questions }
}

function chunkRanges(start, end, size) {
  const ranges = []
  for (let from = start; from <= end; from += size) {
    ranges.push({ startPage: from, endPage: Math.min(end, from + size - 1) })
  }
  return ranges
}

async function summarizeJob(payload, emit, job) {
  const { sourceIds = [] } = payload
  const sources = await loadSourceList(sourceIds)
  const focus = payload.focus || await resolveFocus({ sourceIds, text: payload.message, recentMessages: payload.recentMessages })
  const target = sources.find((source) => source.id === focus.sourceId) || sources[0]
  if (!target) throw new Error('No source is attached.')

  const digest = await getSourceDigest(target.id)
  if (!digest) throw new Error('Source not found.')

  const summarize = async (text, info) => await complete(payload, {
    system: 'You summarise a student\'s textbook. Keep the author\'s facts, terms and page numbers. Write 3–5 tight bullet points. Do not add outside knowledge.',
    user: `Summarise these pages of "${info.sourceName}" (pp. ${info.startPage}–${info.endPage}):\n\n${text.slice(0, 9000)}`,
    maxTokens: 420,
    temperature: 0.2,
  })

  const chapters = digest.toc?.length
    ? digest.toc
    : chunkRanges(1, digest.pageCount || 1, 50).map((range, index) => ({ title: `Pages ${range.startPage}–${range.endPage}`, ...range }))

  const chapterSummaries = []
  for (let i = 0; i < chapters.length; i += 1) {
    if (job.cancelled) break
    const chapter = chapters[i]
    emit({ type: 'progress', phase: 'summarising', processed: i, total: chapters.length, page: chapter.startPage, message: `Summarising ${chapter.title}` })
    const windows = await ensureRangeSummary(target.id, chapter.startPage, chapter.endPage, {
      summarize,
      windowSize: 8,
      signal: job,
      onProgress: (progress) => emit({
        type: 'progress',
        phase: 'reading',
        processed: progress.processed,
        total: progress.total,
        page: progress.startPage,
        message: `Reading ${chapter.title} · page ${progress.startPage}`,
      }),
    })
    if (!windows.length) continue
    const combined = windows.map((window) => `[pp. ${window.startPage}–${window.endPage}]\n${window.summary}`).join('\n\n')
    const summary = await complete(payload, {
      system: 'You combine page summaries into one chapter summary. Keep key facts and page references. Do not add outside knowledge.',
      user: `Chapter: ${chapter.title} (pp. ${chapter.startPage}–${chapter.endPage})\n\n${combined.slice(0, 9000)}`,
      maxTokens: 700,
      temperature: 0.2,
    })
    if (summary) {
      chapterSummaries.push({ ...chapter, summary })
      await saveChapterSummary(target.id, chapter.title, summary, { startPage: chapter.startPage, endPage: chapter.endPage })
    }
  }

  const bookSummary = chapterSummaries.length
    ? await complete(payload, {
      system: 'You write a book overview from chapter summaries. Give the big picture, the main themes, and a short study order. Do not add outside knowledge.',
      user: chapterSummaries.map((chapter) => `## ${chapter.title} (pp. ${chapter.startPage}–${chapter.endPage})\n${chapter.summary}`).join('\n\n').slice(0, 12000),
      maxTokens: 900,
      temperature: 0.25,
    })
    : ''

  if (bookSummary) await saveBookSummary(target.id, bookSummary)

  const text = [
    `## Summary — ${target.name}`,
    bookSummary || 'I could not build a book summary from the readable pages.',
    '',
    ...chapterSummaries.map((chapter) => `### ${chapter.title} (pp. ${chapter.startPage}–${chapter.endPage})\n${chapter.summary}`),
    '',
    '_Built from the readable pages of this source. Page numbers refer to the PDF._',
  ].join('\n')
  emit({ type: 'progress', phase: 'done', processed: chapters.length, total: chapters.length, message: 'Ready' })
  return { text, intent: 'summarize', citations: [], artifacts: [] }
}

async function runAgentTool(action, source) {
  if (action.action === 'toc') {
    const digest = await getSourceDigest(source.id)
    const chapters = (digest?.toc || []).slice(0, 40)
      .map((entry) => `- ${entry.title} (pp. ${entry.startPage}–${entry.endPage})`)
    const kinds = Object.entries(digest?.kinds || {}).map(([kind, count]) => `${kind}=${count}`).join(', ')
    return {
      pages: [],
      text: [
        `Source: ${digest?.name || source.name} · ${digest?.pageCount || source.pageCount || 0} pages`,
        kinds ? `Page kinds: ${kinds}` : '',
        chapters.length ? `Chapters:\n${chapters.join('\n')}` : 'No chapter headings were detected. Use search.',
      ].filter(Boolean).join('\n'),
    }
  }
  if (action.action === 'chapter') {
    const digest = await getSourceDigest(source.id)
    const chapter = findChapter(digest?.toc || [], action.title)
    if (!chapter) return { pages: [], text: `No chapter matches "${action.title}". Use toc to see the chapter names, or search.` }
    const start = chapter.startPage
    const end = Math.min(chapter.endPage || start, start + 3)
    const pages = await getPages(source.id, start, end)
    const text = pages
      .filter((page) => String(page.text || '').trim().length >= 20)
      .map((page) => `[p. ${page.pageNumber}]\n${String(page.text).slice(0, 1400)}`)
      .join('\n\n')
    return {
      pages: pages.map((page) => page.pageNumber),
      text: `Chapter "${chapter.title}" (pp. ${chapter.startPage}–${chapter.endPage}), first pages:\n\n${text || 'No readable text.'}`,
    }
  }
  if (action.action === 'search') {
    const cleaned = cleanQuery(action.query) || action.query
    const hits = await searchSources([source.id], cleaned, 8)
    const byPage = new Map()
    for (const hit of hits) if (!byPage.has(hit.pageStart)) byPage.set(hit.pageStart, hit)
    const unique = Array.from(byPage.values()).slice(0, 6)
    const text = unique.map((hit) => {
      const snippet = String(hit.text || '').replace(/\s+/g, ' ').trim().slice(0, 420)
      return `[p. ${hit.pageStart}] ${snippet}`
    }).join('\n\n')
    return { pages: unique.map((hit) => hit.pageStart), text: `Search "${action.query}":\n${text || 'No matches. Try different words.'}` }
  }
  const total = source.pageCount || 1
  const start = clamp(toInt(action.startPage) || 1, 1, total)
  const end = clamp(toInt(action.endPage) || start, start, Math.min(total, start + 7))
  const pages = await getPages(source.id, start, end)
  const text = pages
    .filter((page) => String(page.text || '').trim().length >= 20)
    .map((page) => `[p. ${page.pageNumber}]\n${String(page.text).slice(0, 1400)}`)
    .join('\n\n')
  return { pages: pages.map((page) => page.pageNumber), text: text || `Pages ${start}–${end} have no readable text.` }
}

async function finalizeAgentAnswer({ answer, seenPages, payload }) {
  const allowed = Array.from(seenPages).sort((a, b) => a - b)
  let text = String(answer || '').trim()
  const check = verifyCitations(text, allowed)
  if (!check.ok) {
    const repaired = await repairCitations({ text, allowedPages: allowed, payload })
    text = repaired.text
  }
  if (!citedPages(text).length && allowed.length) {
    text += `\n\nSources: ${allowed.slice(0, 10).map((n) => `p. ${n}`).join(', ')}`
  }
  return { text, intent: 'agent', citations: allowed, artifacts: [] }
}

const AGENT_INTRO = `You are Locy (لوسي), a warm study companion who lives on the student's device. Match the student's language.
You are also the reading agent for their PDF, working through it one step at a time.
You cannot run commands or touch the internet. You can only use these read-only tools on the attached source:`

const AGENT_RULES = `Rules:
- Think about what you still need, then call exactly one tool.
- Answer the student request. If they are asking about something you just said, answer that — do not start the task over.
- Read the pages that answer the request before you answer. If the request names a unit, chapter or page, read that area.
- If a page is not useful, search again with better words or read a neighbouring page.
- Never repeat a step you already did. Use the earlier steps list.
- When you have enough evidence, use ACTION: finish.
- Cite pages in the answer as (p. N). Only cite pages you actually read.
- The notes you see are private working notes, not text to show. Never mention, quote or imitate how you search, read, plan or keep notes — the student should only ever see the answer, in your own voice.
- Reply with one ACTION block and nothing else.`

function buildAgentTools(source) {
  const total = source.pageCount || 1
  return [
    makeTool({
      name: 'toc',
      aliases: ['contents', 'outline'],
      usage: 'ACTION: toc\n  List the chapters and page ranges.',
      parse: () => ({}),
      key: () => 'toc',
      label: () => 'toc',
      run: () => runAgentTool({ action: 'toc' }, source),
    }),
    makeTool({
      name: 'chapter',
      aliases: ['section', 'open_chapter'],
      usage: 'ACTION: chapter\n  CHAPTER: <chapter title or words from it>\n  Read the opening pages of that chapter.',
      parse: (f) => {
        const title = String(f.chapter || f.title || f.query || '').trim()
        return title ? { title } : null
      },
      key: (a) => `chapter:${cleanQuery(a.title) || a.title}`,
      label: (a) => `chapter "${a.title}"`,
      reads: true,
      run: (a) => runAgentTool({ action: 'chapter', title: a.title }, source),
    }),
    makeTool({
      name: 'search',
      aliases: ['find', 'lookup', 'grep'],
      usage: 'ACTION: search\n  QUERY: <words to find>\n  Find the pages that mention those words.',
      parse: (f) => {
        const query = String(f.query || f.q || '').trim()
        return query ? { query } : null
      },
      key: (a) => `search:${cleanQuery(a.query) || a.query}`,
      label: (a) => `search "${a.query}"`,
      run: (a) => runAgentTool({ action: 'search', query: a.query }, source),
    }),
    makeTool({
      name: 'read',
      aliases: ['open', 'page', 'pages', 'view'],
      usage: `ACTION: read\n  PAGES: <start>-<end>\n  Read those pages (1-${total}). Read at most 8 pages at a time.`,
      reads: true,
      parse: (f) => {
        const text = String(f.pages ?? f.page ?? '')
        const range = /([0-9٠-٩]+)\s*(?:-|–|to|الى|إلى|ل)\s*([0-9٠-٩]+)/i.exec(text)
        if (range) return { startPage: toInt(range[1]), endPage: toInt(range[2]) }
        const single = /([0-9٠-٩]+)/.exec(text) || /([0-9٠-٩]+)/.exec(String(f.start ?? ''))
        if (!single) return null
        const start = toInt(single[1])
        const end = f.end ? toInt(f.end) : start
        return { startPage: start, endPage: end }
      },
      key: (a) => {
        const start = clamp(a.startPage || 1, 1, total)
        return `read:${start}-${clamp(a.endPage || start, start, Math.min(total, start + 7))}`
      },
      label: (a) => `read p. ${a.startPage}${a.endPage && a.endPage !== a.startPage ? `–${a.endPage}` : ''}`,
      run: (a) => runAgentTool({ action: 'read', ...a }, source),
    }),
  ]
}

 async function runAgentTurn(payload = {}, emit = () => {}, job = {}) {
  const sources = await loadSourceList(payload.sourceIds || [])
  if (!sources.length) throw new Error('No source is attached.')
  const focus = payload.focus || await resolveFocus({
    sourceIds: payload.sourceIds,
    text: payload.message,
    recentMessages: payload.recentMessages,
    lastCitedPages: payload.lastCitedPages,
  })
  const source = sources.find((item) => item.id === focus?.sourceId) || sources[0]
  const digest = await getSourceDigest(source.id)
  const tools = buildAgentTools(source)

  const system = [
    AGENT_INTRO,
    toolPrompt([...tools, makeTool({ name: 'finish', usage: 'ACTION: finish\n  ANSWER: <your answer to the student>', parse: () => ({}) })]),
    AGENT_RULES,
    `Source: ${source.name} (${digest?.pageCount || source.pageCount || 0} pages)`,
    focus?.startPage
      ? `The student is focused on ${focus.chapter || `pages ${focus.startPage}–${focus.endPage || focus.startPage}`}.`
      : focus?.unresolved && focus?.notFound
        ? `The student is asking about "${focus.chapter || focus.label}". The book's table of contents lists no such part, and a scan of the book's printed page headings found no "${focus.chapter}" heading anywhere. This book does NOT contain that unit/chapter. Say exactly that, plainly, in the student's language, and tell them which parts the book DOES contain. Do not invent its contents and do not answer from other pages.`
        : focus?.unresolved
        ? `The student is asking about "${focus.chapter || focus.label}". The table of contents does not resolve it to pages, so DO NOT answer from the opening, cover or introduction pages. First use the search tool to find where that unit/chapter actually starts in the book, read its pages, and answer from them. If you cannot find it anywhere in the source, say exactly that.`
        : focus?.chapter
          ? `The student is focused on ${focus.chapter}.`
          : '',
    payload.questionNumbers?.length
      ? `The student is asking about question number(s) ${payload.questionNumbers.join(', ')} in the source. Locate that question first (try searching it by number) and answer from its actual text.`
      : '',
  ].filter(Boolean).join('\n\n')

  const earlier = earlierMessages(payload.recentMessages, payload.message)
  const history = earlier
    .slice(-4)
    .map((message) => `${message.role === 'user' ? 'Student' : 'You'}: ${String(message.content || '').replace(/\s+/g, ' ').slice(0, 260)}`)
    .join('\n')

  let seed = null
  if (focus?.startPage) {
    const start = clamp(focus.startPage, 1, source.pageCount || focus.startPage)
    const end = clamp(focus.endPage || start, start, Math.min(source.pageCount || start, start + 1))
    seed = { tool: 'read', args: { startPage: start, endPage: end } }
  }

  return await runReadingLoop({
    request: payload.message || '',
    system,
    history,
    lastAnswer: lastAssistantText(earlier),
    tools,
    seed,
    maxSteps: payload.maxSteps,
    startMessage: `Locy is reading ${source.name}`,
    emit,
    isCancelled: () => Boolean(job.cancelled),
    complete: (args) => complete(payload, args),
    fallbackNotes: async () => {
      const blocks = await retrievalBlocks(sources, { query: payload.message || '', scope: focus, budgetChars: 6000 })
      const pages = []
      for (const block of blocks) {
        for (let n = block.pageStart; n <= block.pageEnd && n - block.pageStart < 20; n += 1) pages.push(n)
      }
      return { notes: blocks.map((block) => `[${block.label}]\n${block.text}`).join('\n\n'), pages }
    },
    synthesize: ({ notes }) => complete(payload, {
      system: 'You are Locy, a warm study companion. Answer the student from the reading notes below. Cite pages as (p. N). If the notes do not contain the answer, say so plainly. Never invent page contents.',
      user: `Reading notes:\n${fitText(notes, { maxTokens: 2400 }) || '(no notes were gathered)'}\n\nThe student's question, which you are answering now: ${payload.message || ''}\n\nWrite the final answer for the student.`,
      maxTokens: 900,
      temperature: 0.3,
    }),
    finalize: ({ answer, seenPages }) => finalizeAgentAnswer({ answer, seenPages, payload }),
  })
}

async function studyJob(payload, emit, job) {
  const { sourceIds = [], folder } = payload
  const sources = await loadSourceList(sourceIds)
  if (!sources.length) throw new Error('No source is attached.')
  const focus = payload.focus || await resolveFocus({ sourceIds, text: payload.message, recentMessages: payload.recentMessages })
  const source = sources.find((item) => item.id === focus?.sourceId) || sources[0]
  const scope = await resolveScope(payload.message || '', (await getSource(source.id, { withChunks: false, withPages: false }))?.toc || [], (await buildChapterRanges(source.id).catch(() => [])), source.id)
  if ((scope.kind === 'unit' || scope.kind === 'chapter') && scope.unresolved && scope.notFound) {
    emit({ type: 'progress', phase: 'done', processed: 1, total: 1, message: 'Checked the book' })
    const answer = `${scope.chapter || scope.label} is not in this book — neither its contents page nor its printed page headings carry it. I won't revise pages that are not it; ask me about one of the sections the book actually has.`
    return { text: answer, intent: 'agent', citations: [], artifacts: [], reason: scope.reason || 'section not found in this book' }
  }
  const pages = scope.startPage
    ? { start: clamp(scope.startPage, 1, source.pageCount || scope.startPage), end: clamp(scope.endPage || scope.startPage, 1, source.pageCount || scope.endPage || scope.startPage) }
    : null
  const directory = folder && path.isAbsolute(folder) ? folder : ensureDir(filePath('notes'))
  const fileName = `study-${slug(source.name)}-${Date.now()}.md`
  const file = {
    target: path.join(directory, fileName),
    async write(text) { await fs.writeFile(this.target, text, 'utf8') },
  }
  const notes = new StudyNotes(file, `Revision notes · ${source.name}`)

  emit({ type: 'progress', phase: 'planning', message: 'Deciding where to start' })
  const markdown = await runStudyLoop({
    source,
    pages: (start, end) => getPages(source.id, start, end),
    digest: () => getSourceDigest(source.id),
    complete: (args) => complete(payload, args),
    notes,
    request: payload.message || '',
    scope: { kind: scope.kind, pages, chapter: scope.chapter, budget: Number(readSettings()?.reader?.studyPartsPerJob) || null },
    partMax: payload.partMax,
    providerId: payload.providerId,
    emit,
    isCancelled: () => Boolean(job.cancelled),
  })
  await notes.flush()
  if (job.cancelled) throw new Error('Study cancelled.')
  await fs.writeFile(file.target, notes.render(), 'utf8')
  emit({ type: 'progress', phase: 'done', processed: 1, total: 1, message: 'Ready' })

  const text = markdown.trim()
    ? `${markdown.trim()}\n\n_Notes saved: \`${file.target}\`_`
    : 'I read this part of the book but couldn\'t find readable text to explain — the pages may be scanned images.'
  return {
    text,
    intent: 'agent',
    citations: [],
    artifacts: [{ kind: 'notes', path: file.target }],
  }
}

async function followUpJob(payload, emit, job) {
  const sources = await loadSourceList(payload.sourceIds || [])
  if (!sources.length) throw new Error('No source is attached.')
  const focus = payload.focus || await resolveFocus({
    sourceIds: payload.sourceIds,
    text: payload.message,
    recentMessages: payload.recentMessages,
    lastCitedPages: payload.lastCitedPages,
  })
  const source = sources.find((item) => item.id === focus?.sourceId) || sources[0]
  const cited = citedPageNumbers(payload.lastCitedPages?.length ? payload.lastCitedPages : (focus?.startPage ? [focus.startPage] : []), source.id)
  if (!cited.length) {
    return await runAgentTurn(payload, emit, job)
  }
  const pageCount = source.pageCount || Math.max(...cited)
  const start = Math.max(1, Math.min(...cited) - 2)
  const end = Math.min(pageCount, Math.max(Math.max(...cited) + 3, Math.min(...cited) + 3))
  const pages = (await getPages(source.id, start, Math.min(end, start + 6)))
    .filter((page) => String(page.text || '').trim().length >= 20)
  if (!pages.length) return await runAgentTurn(payload, emit, job)
  const allowed = pages.map((page) => page.pageNumber)
  const evidence = pages
    .map((page) => `[p. ${page.pageNumber}]\n${String(page.text).slice(0, 2200)}`)
    .join('\n\n')
  const where = allowed.length === 1 ? `page ${allowed[0]}` : `pages ${allowed[0]}-${allowed[allowed.length - 1]}`
  const englishOnly = Boolean(readSettings()?.locale?.englishOnly) && payload.providerId !== 'cloud'
  const system = [
    houseRules({ language: 'auto', englishOnly, intent: 'chat', ...identityOf(payload) }),
    `This is a follow-up to your own previous answer about this lesson (${where}). The student is asking for more on what you just said.`,
    'Answer from the evidence below only. Do not say "based on the provided notes", "from general knowledge", or "I cannot find"; you are the book speaking. If these pages truly do not cover what was asked, say plainly what this lesson does cover and that the specific point is not on these pages.',
    'Cite a page as (p. N) only for a page in the evidence, and give the answer directly.',
    `EVIDENCE\n${evidence}`,
  ].join('\n\n')
  emit({ type: 'progress', phase: 'writing', processed: 0, total: 1, message: 'Writing the answer' })
  if (job.cancelled) throw new Error('Cancelled.')
  const text = await complete(payload, {
    system,
    user: `The student's follow-up: ${payload.message}\n\nWrite the answer now.`,
    maxTokens: 700,
    temperature: 0.25,
  })
  emit({ type: 'progress', phase: 'done', processed: 1, total: 1, message: 'Ready' })
  const cleaned = sanitizeAnswer(text, allowed)
  const answer = citedPages(cleaned).length || !allowed.length
    ? cleaned
    : `${String(cleaned).trim()}\n\nSources: ${allowed.slice(0, 10).map((n) => `p. ${n}`).join(', ')}`
  return { text: answer, intent: 'agent', citations: allowed, artifacts: [] }
}

async function chatReply(payload, emit, job) {
  emit({ type: 'progress', phase: 'writing', processed: 0, total: 1, message: 'Writing the answer' })
  const history = earlierMessages(payload.recentMessages, payload.message)
    .slice(-6)
    .map((message) => {
      const text = String(message.content || '').replace(/\s+/g, ' ')
      return `${message.role === 'user' ? 'Student' : 'You'}: ${(message.role === 'assistant' ? withoutTrailingQuestion(text) : text).slice(0, 400)}`
    })
    .join('\n')
  const englishOnly = Boolean(readSettings()?.locale?.englishOnly) && payload.providerId !== 'cloud'
  const system = [
    houseRules({ language: 'auto', englishOnly, intent: 'chat', ...identityOf(payload) }),
    'The student is talking to you, not asking about their book. Reply to their latest message, in their language, the way a person would: short, warm, and direct. Do not summarise the book, do not re-answer an earlier question, do not repeat what you already said, and do not mention searching or reading.',
    'Write only the words you are saying to the student. Never write a speaker label such as "Locy:" or "Student:", and never continue the conversation on the student\'s behalf.',
  ].join('\n\n')
  const user = [
    history ? `Earlier turns in this chat (background only — do not reply to these lines):\n${history}` : '',
    `The student's latest message, which you are answering now:\n${String(payload.message || '').slice(0, 400)}`,
    'Write only your reply.',
  ].filter(Boolean).join('\n\n')
  if (job.cancelled) throw new Error('Cancelled.')
  const text = await complete(payload, { system, user, maxTokens: 220, temperature: 0.55 })
  emit({ type: 'progress', phase: 'done', processed: 1, total: 1, message: 'Ready' })
  return { text: String(text || '').trim() || 'Here whenever you need me.', intent: 'chat', citations: [], artifacts: [] }
}

function slug(value) {
  return String(value || 'locy')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'locy'
}

function markdownToSections(markdown) {
  const lines = String(markdown || '').split(/\r?\n/)
  const sections = []
  let heading = ''
  let body = []
  const flush = () => {
    const text = body.join('\n').trim()
    if (heading || text) sections.push({ heading: heading || undefined, body: text })
    heading = ''
    body = []
  }
  for (const line of lines) {
    const match = /^(#{1,3})\s+(.*)$/.exec(line)
    if (match) {
      flush()
      heading = match[2].trim()
    } else {
      body.push(line)
    }
  }
  flush()
  return sections.length ? sections : [{ body: String(markdown || '') }]
}

async function exportJob(payload, emit, job) {
  const { sourceIds = [], content = '', folder } = payload
  const sources = await loadSourceList(sourceIds)
  const focus = payload.focus || await resolveFocus({ sourceIds, text: payload.message, recentMessages: payload.recentMessages })
  const target = sources.find((source) => source.id === focus.sourceId) || sources[0]
  let body = String(content || '').trim()
  if (!body) {
    emit({ type: 'progress', phase: 'writing', processed: 0, total: 1, message: 'Writing it up' })
    const summary = await summarizeJob(payload, emit, job)
    body = summary.text
  }
  if (job.cancelled) throw new Error('Export cancelled.')
  const title = target ? `LOCY · ${target.name}` : 'LOCY'
  const directory = folder && path.isAbsolute(folder) ? folder : ensureDir(filePath('exports'))
  const filename = `locy-${slug(target?.name || 'study')}-${Date.now()}.pdf`
  const targetPath = path.join(directory, filename)
  emit({ type: 'progress', phase: 'exporting', processed: 0, total: 1, message: 'Saving the PDF' })
  const result = await writePdf(targetPath, { title, sections: markdownToSections(body) })
  emit({ type: 'progress', phase: 'done', processed: 1, total: 1, message: 'PDF saved' })
  return {
    text: `Saved **${filename}**.\n\n\`${result.path}\`\n\n${body.slice(0, 1200)}${body.length > 1200 ? '\n\n…' : ''}`,
    intent: 'export',
    citations: [],
    artifacts: [{ kind: 'pdf', path: result.path, bytes: result.bytes }],
  }
}

const JOBS = new Map()

export function cancelReaderJob(requestId) {
  const job = JOBS.get(String(requestId))
  if (job) {
    job.cancelled = true
    try { job.controller?.abort() } catch {  }
  }
  return { canceled: Boolean(job) }
}

export function briefHistory(recentMessages = [], limit = 3) {
  return (recentMessages || [])
    .filter((message) => message && (message.role === 'user' || message.role === 'assistant'))
    .slice(-limit)
    .map((message) => `${message.role === 'user' ? 'Student' : 'Locy'}: ${String(message.content || '').replace(/\s+/g, ' ').slice(0, 160)}`)
    .join('\n')
}

const CLASSIFY_SYSTEM = `You are the dispatcher of Locy, a study companion. A source book is attached.
Read the student's latest message and choose what Locy should do.

Reply with ONE line only, exactly like this:
KIND: study NUMBERS: none

KIND is exactly one word:
study = read and explain a part of the book (a unit, a chapter, pages, the whole book)
agent = one question about the book (a fact, a definition, a page, a follow-up)
solve = answer specific numbered questions the student names
exam = solve all questions of the exam
quiz = the student wants to be quizzed
export = save the content as a PDF
summarize = a short summary of a chapter or the book
smalltalk = the message asks nothing from the book — pure greeting, thanks, or reaction, in any language

Understand the meaning before choosing. If the student wants anything from or about the book — a unit, a chapter, a page, a question, a topic, an explanation — it is a book kind, whatever the words or the language. The opposite holds: a short reply that only acknowledges or reacts, without asking anything, is smalltalk. How a message is phrased (casual, mixed languages, short) never changes what it means.

Examples:
Student: hi -> KIND: smalltalk NUMBERS: none
Student: ok -> KIND: smalltalk NUMBERS: none
Student: thanks -> KIND: smalltalk NUMBERS: none
Student: اخويا عامل ايه كويس؟ -> KIND: smalltalk NUMBERS: none
Student: ازيك يا لووسي -> KIND: smalltalk NUMBERS: none
Student: what is unit 1 about -> KIND: study NUMBERS: none
Student: explain pages 20-40 -> KIND: study NUMBERS: none
Student: summarize unit 7 for me -> KIND: summarize NUMBERS: none
Student: give me a summary of chapter 2 -> KIND: summarize NUMBERS: none
Student: explain question 4 -> KIND: agent NUMBERS: none
Student: why is it false though -> KIND: agent NUMBERS: none
Student: solve questions 3 and 4 -> KIND: solve NUMBERS: 3,4
Student: solve the whole exam -> KIND: exam NUMBERS: none
Student: quiz me -> KIND: quiz NUMBERS: none
Student: test me on unit 1 -> KIND: quiz NUMBERS: none

Solve and exam are ONLY for answering questions. Asking to summarise, explain, describe, or asking what a unit/chapter/page is about is study, summarize, or agent — never solve or exam, even when the book contains exam questions.

Remember: page numbers in a range ("pages 40 to 42") are NOT question numbers. NUMBERS stays none unless the student is asking to solve or explain named question numbers.`

const BOOK_JUDGE = `A student is chatting with their study app, and a source book is attached to the conversation.
Read the conversation and the student's latest message, in whatever language it is written, and understand what the student means.

Judgement to make: does the student's message want something that should be answered FROM THE BOOK — a unit, a chapter, a page, a question, a topic, or its content?
The message can be one word, a full sentence, formal or very casual, English, Arabic, or a mix — the meaning decides, never the length or the words.
If the message only greets, thanks, reacts, or merely replies without wanting any of the book's content — it is not asking from the book.

Answer with exactly one word: YES or NO.

Examples of the judgement, so the boundary is clear:
"thanks" -> NO
"ok" -> NO
"اخويا عامل ايه كويس؟" -> NO
"ازيك يا لووسي" -> NO
"what is unit 1 about" -> YES
"solve the whole exam" -> YES
"غايزك تقولي يونيت 1 انتي" -> YES

Conversation so far:
{{HISTORY}}

Student just said: {{MESSAGE}}`

function parseYesNo(raw) {
  const words = String(raw || '').toLowerCase().match(/\b\w+\b/g) || []
  const first = words[0] || ''
  if (['yes', 'yep', 'yeah', 'نعم'].includes(first)) return true
  if (['no', 'nope', 'لا'].includes(first)) return false
  return null
}

async function bookMeaning(payload) {
  const history = briefHistory(payload.recentMessages, 2)
  const user = BOOK_JUDGE
    .replace('{{HISTORY}}', history || '(nothing yet)')
    .replace('{{MESSAGE}}', String(payload.message || '').slice(0, 400))
  const calls = []
  for (let i = 0; i < 3; i++) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 12_000)
    try {
      const signal = payload.signal ? AbortSignal.any([controller.signal, payload.signal]) : controller.signal
      const raw = await complete(payload, { system: 'Answer with exactly one word: YES or NO.', user, maxTokens: 6, temperature: 0, signal })
      const verdict = parseYesNo(raw)
      if (verdict !== null) calls.push(verdict)
    } catch {
    } finally {
      clearTimeout(timer)
    }
  }
  if (!calls.length) return null
  const yes = calls.filter(Boolean).length
  return yes >= Math.ceil(calls.length / 2)
}

 async function decideJobKind(payload, emit, defaultKind) {
  const sourceCount = (payload.sourceIds || []).length
  if (!sourceCount) return { kind: 'chat', questionNumbers: [] }
  if (looksLikeAcknowledgement(payload.message)) return { kind: 'smalltalk', questionNumbers: [] }
  const previousAnswer = lastAssistantText(payload.recentMessages)
  const previousWasGrounded = (payload.lastCitedPages || []).length > 0 || /\(p\.?\s*\d/i.test(previousAnswer)
  if (previousWasGrounded && looksLikeBookFollowUp(payload.message)) return { kind: 'agent', followUp: true, questionNumbers: [] }
  const sourceIds = (payload.sourceIds || []).slice(0, 6)
  let digest = {}
  try {
    digest = (await Promise.all(sourceIds.map((id) => getSourceDigest(id)))).filter(Boolean)[0] || {}
  } catch {
  }
  const history = briefHistory(earlierMessages(payload.recentMessages, payload.message), 3)
  const user = [
    `Source(s): ${digest?.pageCount ? `${digest.pageCount} pages` : 'attached'}`,
    `Conversation so far:\n${history || '(nothing)'}`,
    `Student: ${String(payload.message || '').slice(0, 400)}`,
    'Reply ->',
  ].filter(Boolean).join('\n')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 25_000)
  const signal = payload.signal ? AbortSignal.any([controller.signal, payload.signal]) : controller.signal
  try {
    const raw = await complete(payload, {
      system: CLASSIFY_SYSTEM,
      user,
      maxTokens: 24,
      temperature: 0,
      signal,
    })
    const line = String(raw || '').replace(/\n+/g, ' ').trim()
    const kind = (line.match(/\bKind\s*[:：]\s*(study|agent|solve|exam|quiz|export|summarize|smalltalk)\b/i) || line.match(/\b(study|agent|solve|exam|quiz|export|summarize|smalltalk)\b/i) || [])[1]
    const numbers = (line.match(/\bNUMBERS\s*[:：]\s*([^ ]*)/i) || [])[1] || ''
    const questionNumbers = (numbers.match(/\d{1,3}/g) || []).map(Number).filter(Boolean)
    let resolved = kind?.toLowerCase() === 'chat' ? 'smalltalk' : kind?.toLowerCase()
    if (resolved) {
      const short = String(payload.message || '').trim().length <= 32
      if (resolved === 'smalltalk' || (resolved === 'study' && short)) {
        const isBook = await bookMeaning(payload)
        if (isBook === true) {
          resolved = questionNumbers.length ? 'solve' : 'agent'
        } else if (isBook === false && resolved === 'study') {
          resolved = 'smalltalk'
        }
      }
      emit({ type: 'progress', phase: 'preparing', message: 'Getting ready', processed: 0, total: 0 })
      return { kind: resolved, questionNumbers }
    }
  } catch {
  } finally {
    clearTimeout(timer)
  }
  return { kind: defaultKind, questionNumbers: [] }
}

function lastAssistantText(recentMessages = []) {
  const assistant = [...(recentMessages || [])].reverse().find((message) => message && message.role === 'assistant')
  return String(assistant?.content || '').replace(/\s+/g, ' ').trim().slice(0, 700)
}

async function persistAssistantFailure(payload, error) {
  const conversationId = payload?.conversationId
  if (!conversationId) return
  try {
    const { getConversation, saveConversation } = await import('./conversations.js')
    const conversation = await getConversation(conversationId)
    if (!conversation) return
    const messages = Array.isArray(conversation.messages) ? conversation.messages : []
    const last = messages[messages.length - 1]
    if (!last || last.role !== 'user') return
    const detail = String(error?.message || error || 'The task stopped before an answer was written.').trim()
    messages.push({
      id: crypto.randomUUID(),
      role: 'assistant',
      content: '',
      createdAt: new Date().toISOString(),
      error: detail.slice(0, 2000),
      stopped: true,
      ...(payload?.providerId ? { providerId: payload.providerId } : {}),
      ...(payload?.modelId ? { modelId: payload.modelId } : {}),
    })
    await saveConversation({ ...conversation, messages })
  } catch {  }
}

export async function runJob(payload = {}, emit = () => {}) {
  const requestId = String(payload.requestId || crypto.randomUUID())
  const controller = new AbortController()
  const job = { requestId, cancelled: false, controller }
  JOBS.set(requestId, job)
  payload = { ...payload, signal: controller.signal }
  try {
    return await withChatExclusive(() => withCancelledFallback(job, async () => {
      const result = await runDispatchedJob(payload, emit, job)
      if (result && typeof result.text === 'string') {
        return { ...result, text: sanitizeAnswer(result.text, result.citations) }
      }
      return result
    }))
  } catch (error) {
    await persistAssistantFailure(payload, error)
    throw error
  } finally {
    JOBS.delete(requestId)
  }
}

async function withCancelledFallback(job, run) {
  try {
    return await run()
  } catch (error) {
    if (job.cancelled || String(error?.message || '') === 'Cancelled.') {
      emitStopped()
      return { text: '', stopped: true, citations: [], artifacts: [] }
    }
    throw error
  }
  function emitStopped() {
  }
}

async function notFoundAnswer(payload, focus) {
  const sources = await loadSourceList(payload.sourceIds || [])
  const target = sources.find((source) => source.id === focus.sourceId) || sources[0]
  const digest = target ? await getSourceDigest(target.id).catch(() => null) : null
  const label = focus.chapter || focus.label || 'that part'
  const toc = (digest?.toc || []).filter((part) => part?.title && Number(part.startPage) > 0)
  const contents = toc.length
    ? ` Its table of contents lists ${toc.map((part) => `${part.title} (pp. ${part.startPage}–${part.endPage || part.startPage})`).join(' and ')}.`
    : ''
  const pages = digest?.pageCount || target?.pageCount || 0
  return {
    text: `This book doesn't contain ${label} — there is no "${label}" heading in its ${pages} pages.${contents}`,
    intent: 'notfound',
    citations: [],
    artifacts: [],
  }
}

async function runDispatchedJob(payload, emit, job) {
  emit({ type: 'start', phase: 'reading', message: 'Locy is reading' })
  try {
    const { runHarnessJob, harnessAvailable } = await import('./harness-bridge.js')
    if (!(await harnessAvailable())) throw new Error('harness not built (dist/harness/index.js missing)')
    const harnessed = await runHarnessJob(payload, emit, job)
    if (harnessed) return harnessed
    throw new Error('harness returned nothing')
  } catch (error) {
    try {
      const fs = await import('node:fs')
      const { filePath, ensureDir } = await import('./paths.js')
      const dir = ensureDir(filePath('logs'))
      fs.appendFileSync(`${dir}/harness.log`, `${new Date().toISOString()} FALLBACK ${error?.stack || error?.message || error}\n`)
    } catch {  }
    console.warn('[harness] falling back:', error?.message || error)
  }
  const namedFocus = payload.focus
  if (namedFocus?.unresolved && namedFocus?.notFound) {
    return await notFoundAnswer(payload, namedFocus)
  }
  const { kind, questionNumbers, followUp } = await decideJobKind(payload, emit, 'agent')
  if (job?.cancelled) throw new Error('Cancelled.')
  if (followUp) return await followUpJob(payload, emit, job)
  if (kind === 'quiz') return await quizJob(payload, emit, job)
  if (kind === 'export') return await exportJob(payload, emit, job)
  if (kind === 'summarize') return await summarizeJob(payload, emit, job)
  if (kind === 'study') return await studyJob(payload, emit, job)
  if (kind === 'solve' || kind === 'exam') {
    return await solveExamJob({ ...payload, questionNumbers }, emit, job)
  }
  if (kind === 'smalltalk') {
    if (looksLikeAcknowledgement(payload.message)) {
      return { text: acknowledgementReply(payload.message, Boolean(readSettings()?.locale?.englishOnly) && payload.providerId !== 'cloud'), intent: 'chat', citations: [], artifacts: [] }
    }
    return await chatReply(payload, emit, job)
  }
  return await runAgentTurn({ ...payload, questionNumbers }, emit, job)
}

export function checkAnswer({ answer = '', allowedPages = [] } = {}) {
  return verifyCitations(answer, allowedPages)
}

export async function focusFor(payload = {}) {
  return await resolveFocus(payload)
}

export { deskFor } from './reader-store.js'
