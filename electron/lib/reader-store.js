// LOCY — this app was made by Abalayla (Ammar)

import path from 'node:path'
import crypto from 'node:crypto'
import { promises as fs } from 'node:fs'
import { filePath, ensureDir } from './paths.js'
import { listSources, getSource, reindex, normalizeArabic } from './sources.js'

const SOURCES_DIR = 'sources'
const CACHE_LIMIT = 3

export function sourcePath(sourceId, ...parts) {
  if (!/^[a-f0-9-]{36}$/i.test(String(sourceId))) throw new Error('Invalid source id.')
  return path.join(ensureDir(filePath(SOURCES_DIR)), String(sourceId), ...parts)
}

export async function readJson(file, fallback = null) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'))
  } catch {
    return fallback
  }
}

async function writeJsonAtomic(file, data) {
  ensureDir(path.dirname(file))
  const temp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`
  try {
    await fs.writeFile(temp, JSON.stringify(data), 'utf8')
    await fs.rename(temp, file)
  } finally {
    await fs.rm(temp, { force: true }).catch(() => {})
  }
}

const STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'if', 'then', 'so', 'of', 'to', 'in', 'on', 'at', 'for',
  'from', 'by', 'with', 'about', 'into', 'over', 'after', 'before', 'is', 'are', 'was', 'were', 'be',
  'been', 'being', 'do', 'does', 'did', 'have', 'has', 'had', 'can', 'could', 'would', 'should', 'will',
  'shall', 'may', 'might', 'must', 'i', 'me', 'my', 'we', 'our', 'you', 'your', 'he', 'she', 'it', 'they',
  'them', 'this', 'that', 'these', 'those', 'what', 'which', 'who', 'whom', 'whose', 'when', 'where',
  'why', 'how', 'please', 'explain', 'tell', 'show', 'give', 'find', 'want', 'need', 'pdf',
  'page', 'book', 'document', 'file', 'source', 'text', 'mean', 'means', 'meaning', 'again',
  'في', 'من', 'على', 'عن', 'الى', 'إلى', 'مع', 'هو', 'هي', 'هم', 'انا', 'أنا', 'انت', 'أنت', 'احنا',
  'هذا', 'هذه', 'ذلك', 'تلك', 'التي', 'الذي', 'الذين', 'ما', 'ماذا', 'لماذا', 'كيف', 'اين', 'أين',
  'متى', 'هل', 'و', 'او', 'أو', 'ثم', 'لكن', 'كل', 'بعض', 'اي', 'أي', 'ان', 'أن', 'كان', 'كانت',
  'يكون', 'تكون', 'لي', 'لنا', 'لك', 'لكم', 'منه', 'منها', 'فيه', 'فيها', 'عليه', 'عليها',
  'اشرح', 'اشرحلي', 'وضح', 'وضحلي', 'قولي', 'قل', 'عرف', 'عرفني', 'بين', 'بينلي', 'لخص', 'لخصلي',
  'ملخص', 'الملف', 'الكتاب', 'الصفحة', 'صفحة', 'درس', 'الفصل', 'فصل', 'محتوى', 'موضوع',
])

export function cleanQuery(text) {
  const normalized = normalizeArabic(text)
  const raw = normalized.match(/[\p{L}\p{N}]+/gu) || []
  const out = []
  for (let token of raw) {
    if (token.length < 2) continue
    if (/^[0-9]+$/.test(token)) { out.push(token); continue }
    if (STOPWORDS.has(token)) continue
    if (/[\u0600-\u06FF]/.test(token) && token.length > 3) {
      const stripped = token.replace(/^(?:وال|بال|كال|فال|لل|ال|و|ب|ل|ك|ف)/, '')
      if (stripped.length >= 2) token = stripped
    }
    if (STOPWORDS.has(token)) continue
    out.push(token)
  }
  return Array.from(new Set(out)).join(' ')
}

function tokenize(normalized) {
  return String(normalized || '').split(' ').filter(Boolean)
}

const CACHE = new Map()

async function loadIndex(sourceId) {
  const chunksFile = sourcePath(sourceId, 'chunks.json')
  const stat = await fs.stat(chunksFile).catch(() => null)
  const mtime = stat?.mtimeMs || 0
  const hit = CACHE.get(sourceId)
  if (hit && hit.mtime === mtime) {
    CACHE.delete(sourceId)
    CACHE.set(sourceId, hit)
    return hit
  }
  let chunks = await readJson(chunksFile, [])
  if (!chunks.length) {
    await reindex(sourceId).catch(() => {})
    chunks = await readJson(chunksFile, [])
  }
  const index = await readJson(sourcePath(sourceId, 'index.json'), { documentCount: chunks.length, avgdl: 1, df: {} })
  const tokenized = chunks.map((chunk) => tokenize(chunk.normalizedText || normalizeArabic(chunk.text)))
  const entry = { mtime, chunks, index, tokenized }
  CACHE.set(sourceId, entry)
  while (CACHE.size > CACHE_LIMIT) CACHE.delete(CACHE.keys().next().value)
  return entry
}

function searchEntry(entry, query, limit = 5) {
  const queryTokens = tokenize(normalizeArabic(cleanQuery(query) || query))
  if (!queryTokens.length) return []
  const k1 = 1.5
  const b = 0.75
  const { chunks, index, tokenized } = entry
  const n = index.documentCount || chunks.length || 1
  const avgdl = index.avgdl || 1
  const terms = [...new Set(queryTokens)]
  let distinctive = null
  if (terms.length > 1) {
    const freq = new Map(terms.map((term) => [term, 0]))
    for (const tokens of tokenized) {
      for (const term of terms) {
        if (tokens.includes(term)) freq.set(term, freq.get(term) + 1)
      }
    }
    const present = terms.filter((term) => freq.get(term) > 0)
    if (present.length) {
      const share = Math.max(1, Math.floor((chunks.length || 1) * 0.05))
      let picks = present.filter((term) => freq.get(term) <= share)
      if (!picks.length) {
        const rarest = Math.min(...present.map((term) => freq.get(term)))
        picks = present.filter((term) => freq.get(term) === rarest)
      }
      distinctive = new Set(picks)
    }
  }
  const scored = []
  const distinctiveHits = []
  for (let i = 0; i < chunks.length; i += 1) {
    const tokens = tokenized[i]
    if (!tokens.length) continue
    const tf = new Map()
    for (const token of tokens) tf.set(token, (tf.get(token) || 0) + 1)
    let score = 0
    let matched = false
    for (const term of terms) {
      const termFreq = tf.get(term) || 0
      if (!termFreq) continue
      if (distinctive?.has(term)) matched = true
      const docFreq = index.df?.[term] || 0
      const idf = Math.log(1 + (n - docFreq + 0.5) / (docFreq + 0.5))
      score += idf * ((termFreq * (k1 + 1)) / (termFreq + k1 * (1 - b + (b * tokens.length) / avgdl)))
    }
    if (score > 0) {
      const item = { chunk: chunks[i], score }
      scored.push(item)
      if (matched) distinctiveHits.push(item)
    }
  }
  const ranked = distinctive && distinctiveHits.length ? distinctiveHits : scored
  ranked.sort((a, b2) => b2.score - a.score)
  return ranked.slice(0, Math.max(1, Math.min(40, limit))).map((item) => ({
    ...item.chunk,
    score: Number(item.score.toFixed(4)),
  }))
}

export async function searchSources(sourceIds, query, perSource = 5) {
  const ids = Array.isArray(sourceIds) && sourceIds.length ? sourceIds : (await listSources()).map((source) => source.id)
  const results = []
  for (const id of ids) {
    let entry
    try {
      entry = await loadIndex(id)
    } catch {
      continue
    }
    if (!entry.chunks.length) continue
    const meta = await readJson(sourcePath(id, 'meta.json'))
    for (const hit of searchEntry(entry, query, perSource)) {
      results.push({ ...hit, sourceName: meta?.name || 'source' })
    }
  }
  results.sort((a, b) => b.score - a.score)
  return results.slice(0, Math.max(1, Math.min(40, perSource * Math.max(1, ids.length))))
}

export async function getPage(sourceId, pageNumber) {
  const page = await readJson(sourcePath(sourceId, 'pages', `${Number(pageNumber)}.json`))
  return page || null
}

export async function getPages(sourceId, startPage, endPage) {
  const from = Math.max(1, Math.floor(Number(startPage) || 1))
  const meta = await readJson(sourcePath(sourceId, 'meta.json'), {})
  const cap = Number(meta?.pageCount) || 0
  const requested = Math.floor(Number(endPage) || from)
  const to = Math.max(from, cap ? Math.min(requested, cap) : requested)
  const pages = []
  for (let n = from; n <= to; n += 1) {
    const page = await readJson(sourcePath(sourceId, 'pages', `${n}.json`))
    if (page) pages.push(page)
  }
  return pages
}

export async function getSourceDigest(sourceId) {
  const meta = await readJson(sourcePath(sourceId, 'meta.json'))
  if (!meta?.id) return null
  if (!meta.kinds) await reindex(sourceId).catch(() => {})
  const fresh = await readJson(sourcePath(sourceId, 'meta.json'), meta)
  const toc = await readJson(sourcePath(sourceId, 'toc.json'), [])
  const pageCount = fresh.pageCount || 0
  const opening = await getPages(sourceId, 1, Math.min(pageCount || 8, 8))
  const firstReadable = opening
    .filter((page) => String(page.text || '').trim().length >= 40 && page.pageKind !== 'cover')
    .slice(0, 3)
    .map((page) => ({ pageNumber: page.pageNumber, text: String(page.text).trim() }))
  return {
    id: fresh.id,
    name: fresh.name,
    pageCount,
    chunkCount: fresh.chunkCount || 0,
    textPages: fresh.textPages || 0,
    kinds: fresh.kinds || {},
    questionPages: fresh.questionPages || [],
    toc,
    firstReadable,
  }
}

export async function getQuestionPages(sourceId) {
  const meta = await readJson(sourcePath(sourceId, 'meta.json'))
  if (!meta?.id) return []
  if (!meta.questionPages) await reindex(sourceId).catch(() => {})
  const fresh = await readJson(sourcePath(sourceId, 'meta.json'), meta)
  return Array.isArray(fresh.questionPages) ? fresh.questionPages : []
}

const CHAPTER_CACHE = new Map()

export async function buildChapterRanges(sourceId) {
  const chunksFile = sourcePath(sourceId, 'chunks.json')
  const stat = await fs.stat(chunksFile).catch(() => null)
  const cacheKey = `${stat?.mtimeMs || 0}:${stat?.size || 0}`
  const hit = CHAPTER_CACHE.get(sourceId)
  if (hit && hit.key === cacheKey && hit.ranges.length) return hit.ranges
  const cached = []
  let chunks = []
  try {
    chunks = (await readJson(sourcePath(sourceId, 'chunks.json'), []))
  } catch {
    chunks = []
  }
  const ranges = []
  const order = []
  const byTitle = new Map()
  for (const chunk of chunks) {
    const title = String(chunk.chapter || '').trim()
    if (!title) continue
    if (!byTitle.has(title)) {
      byTitle.set(title, { title, startPage: chunk.pageStart, endPage: chunk.pageEnd, seen: new Set() })
      order.push(title)
    }
    const range = byTitle.get(title)
    range.startPage = Math.min(range.startPage, chunk.pageStart)
    range.endPage = Math.max(range.endPage, chunk.pageEnd)
    range.seen.add(chunk.pageStart)
  }
  const meta = await readJson(sourcePath(sourceId, 'meta.json'), {})
  const pageCount = meta?.pageCount || 0
  let valid = order.map((title) => byTitle.get(title))
  if (pageCount > 0) {
    const dominant = valid
      .filter((range) => range.seen.size >= Math.max(12, Math.floor(pageCount * 0.55)))
      .map((range) => range.title)
    if (dominant.length) valid = valid.filter((range) => !dominant.includes(range.title))
  }
  const result = valid
    .sort((a, b) => a.startPage - b.startPage)
    .map((range) => ({ title: range.title, startPage: range.startPage, endPage: range.endPage }))
  if (result.length) CHAPTER_CACHE.set(sourceId, { key: cacheKey, ranges: result })
  return result
}

export function findChapter(toc = [], query = '') {
  const terms = tokenize(normalizeArabic(cleanQuery(query) || query))
  if (!terms.length || !toc.length) return null
  let best = null
  for (const entry of toc) {
    const titleTerms = tokenize(normalizeArabic(entry.title))
    if (!titleTerms.length) continue
    let hits = 0
    for (const term of terms) {
      if (titleTerms.some((title) => title.includes(term) || term.includes(title))) hits += 1
    }
    const score = hits / Math.max(1, terms.length) + hits / Math.max(1, titleTerms.length)
    if (hits > 0 && (!best || score > best.score)) best = { ...entry, score }
  }
  return best
}

function summariesFile(sourceId) {
  return sourcePath(sourceId, 'summaries.json')
}

export async function readSummaries(sourceId) {
  return await readJson(summariesFile(sourceId), { windows: {}, chapters: {}, book: null })
    || { windows: {}, chapters: {}, book: null }
}

export async function ensureRangeSummary(sourceId, startPage, endPage, { summarize, windowSize = 5, onProgress, signal } = {}) {
  if (typeof summarize !== 'function') throw new Error('A summarizer is required.')
  const meta = await readJson(sourcePath(sourceId, 'meta.json'))
  if (!meta?.id) throw new Error('Source not found.')
  const from = Math.max(1, Math.floor(Number(startPage) || 1))
  const to = Math.min(meta.pageCount || from, Math.max(from, Math.floor(Number(endPage) || from)))
  const store = await readSummaries(sourceId)
  const windows = []
  const total = Math.ceil((to - from + 1) / windowSize)
  let done = 0
  for (let start = from; start <= to; start += windowSize) {
    if (signal?.cancelled) break
    const end = Math.min(to, start + windowSize - 1)
    const key = `${start}-${end}`
    let entry = store.windows[key]
    if (!entry) {
      const pages = await getPages(sourceId, start, end)
      const text = pages
        .filter((page) => String(page.text || '').trim().length >= 40)
        .map((page) => `[p. ${page.pageNumber}]\n${page.text}`)
        .join('\n\n')
      if (text.trim()) {
        const summary = String(await summarize(text, { startPage: start, endPage: end, sourceName: meta.name }) || '').trim()
        if (summary) {
          entry = { startPage: start, endPage: end, summary, builtAt: new Date().toISOString() }
          const fresh = await readSummaries(sourceId)
          fresh.windows[key] = entry
          await writeJsonAtomic(summariesFile(sourceId), fresh)
          store.windows = fresh.windows
        }
      }
    }
    if (entry) windows.push(entry)
    done += 1
    onProgress?.({ processed: done, total, startPage: start, endPage: end })
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  return windows
}

export async function saveChapterSummary(sourceId, chapterTitle, summary, range) {
  const store = await readSummaries(sourceId)
  store.chapters[chapterTitle] = { ...range, summary, builtAt: new Date().toISOString() }
  await writeJsonAtomic(summariesFile(sourceId), store)
}

export async function saveBookSummary(sourceId, summary) {
  const store = await readSummaries(sourceId)
  store.book = { summary, builtAt: new Date().toISOString() }
  await writeJsonAtomic(summariesFile(sourceId), store)
}

export async function deskFor({ sourceIds = [], lastSourceId = null } = {}) {
  const all = await listSources()
  const wanted = sourceIds.length ? all.filter((source) => sourceIds.includes(source.id)) : all
  if (!wanted.length) return null
  const source = wanted.find((item) => item.id === lastSourceId) || wanted[0]
  const digest = await getSourceDigest(source.id)
  if (!digest) return null
  return {
    id: digest.id,
    name: digest.name,
    pageCount: digest.pageCount,
    chapters: digest.toc?.length || 0,
    questionPages: (digest.questionPages || []).length,
    kinds: digest.kinds,
    toc: (digest.toc || []).slice(0, 8),
  }
}

export { listSources, getSource }
