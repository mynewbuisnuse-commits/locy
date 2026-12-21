// LOCY — this app was made by Abalayla (Ammar)
import { existsSync, copyFileSync, statSync, promises as fs } from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import os from 'node:os'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { filePath, ensureDir } from './paths.js'
import { embedLocalDocuments, localEmbeddingAvailable, stopLocalEmbedding, LOCAL_EMBEDDING_MODEL } from './embed-local.js'
import { cloudAvailable, resolveCloudModel, resolveVisionModel } from './cloud.js'
import * as cloudApi from './cloud.js'

const execFileAsync = promisify(execFile)
const moduleDir = path.dirname(fileURLToPath(import.meta.url))

const SOURCES_DIR = 'sources'
const CHUNK_TARGET_WORDS = 350
const CHUNK_MIN_WORDS = 40
const MIN_TEXT_LAYER_CHARS = 40

function sourcesDir() {
  return ensureDir(filePath(SOURCES_DIR))
}

function sourceDir(sourceId) {
  if (!/^[a-f0-9-]{36}$/i.test(sourceId)) throw new Error('Invalid source id.')
  return path.join(sourcesDir(), sourceId)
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

async function readJson(file, fallback = null) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'))
  } catch {
    return fallback
  }
}

function contentHashOf(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex')
}

export function normalizeArabic(text) {
  return String(text || '')
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/\u0623|\u0625|\u0622/g, '\u0627')
    .replace(/\u0649/g, '\u064A')
    .replace(/\u0629/g, '\u0647')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

function tokenize(normalized) {
  return normalized.split(' ').filter(Boolean)
}

function classifyPageKind(text, pageNumber = 1, pageCount = 1) {
  const body = String(text || '').trim()
  if (!body) return 'blank'
  const lines = body.split(/\n+/).map((line) => line.trim()).filter(Boolean)
  const questionMarks = (body.match(/[?؟]/g) || []).length
  const numbered = lines.filter((line) =>
    /^\s*(?:\(?\d{1,3}[).:-]|q\s*\d+|س\s*[\d٠-٩]+|[٠-٩]{1,3}[).:-])\s+/i.test(line)).length
  const choices = (body.match(/(?:^|\s)[a-dA-D][).-]\s/g) || []).length
    + (body.match(/(?:^|\s)[أ-د][).-]\s/g) || []).length
  const tocLines = lines.filter((line) => /\.{3,}\s*[\d٠-٩]+$/.test(line)).length
  const looksToc = /(?:table of contents|^contents\b|فهرس\s*(?:المحتويات|الكتاب)?)/im.test(body) || tocLines >= 3
  if (looksToc && pageNumber <= Math.max(15, Math.round(pageCount * 0.08))) return 'toc'
  if (pageNumber <= 2 && body.length < 700) return 'cover'
  const score = questionMarks * 1.4 + numbered * 2 + choices * 1.2
  if ((questionMarks >= 4 || numbered >= 3 || (numbered >= 1 && choices >= 2)) && score >= 5) return 'questions'
  return 'theory'
}

async function loadPdfjs() {
  const mod = await import('pdfjs-dist/legacy/build/pdf.mjs')
  return mod
}

function standardFontsDir() {
  try {
    const here = new URL('../../node_modules/pdfjs-dist/standard_fonts/', import.meta.url)
    return decodeURIComponent(here.pathname).replace(/^\/([A-Za-z]:)/, '$1') + '/'
  } catch {
    return undefined
  }
}

function wasmDir() {
  try {
    const here = new URL('../../node_modules/pdfjs-dist/wasm/', import.meta.url)
    return decodeURIComponent(here.pathname).replace(/^\/([A-Za-z]:)/, '$1') + '/'
  } catch {
    return undefined
  }
}

async function extractPdfPage(doc, pageNumber, pageCount) {
  const page = await doc.getPage(pageNumber)
  try {
    const content = await page.getTextContent()
    let text = ''
    let lastY = null
    for (const item of content.items) {
      if (typeof item.str !== 'string') continue
      const y = Array.isArray(item.transform) ? item.transform[5] : null
      if (text && !text.endsWith('\n') && y !== null && lastY !== null && Math.abs(y - lastY) > 2) text += '\n'
      text += item.str
      if (item.hasEOL) text += '\n'
      else if (item.str && !/\s$/.test(item.str)) text += ' '
      if (y !== null) lastY = y
    }
    text = text
      .split('\n')
      .map((line) => line.replace(/[ \t]{2,}/g, ' ').trim())
      .join('\n')
      .trim()
    const meaningful = text
      .replace(/camscanner|scanned by[^\n]*|cs\s*$/gi, '')
      .replace(/\s+/g, '')
    const needsOcr = meaningful.length < MIN_TEXT_LAYER_CHARS
    return {
      pageNumber,
      text,
      extractionMethod: needsOcr ? 'none' : 'text-layer',
      reviewStatus: 'unreviewed',
      needsOcr,
      pageKind: needsOcr ? 'scanned' : classifyPageKind(text, pageNumber, pageCount),
    }
  } finally {
    try { page.cleanup?.() } catch {  }
  }
}

 async function extractPdf(filePathOnDisk, onProgress) {
  const pdfjs = await loadPdfjs()
  const buffer = await fs.readFile(filePathOnDisk)
  const data = new Uint8Array(buffer)
  if (!data.length) throw new Error('This PDF file is empty.')

  const loadingTask = pdfjs.getDocument({
    data,
    useSystemFonts: true,
    isEvalSupported: false,
    standardFontDataUrl: standardFontsDir(),
    wasmUrl: wasmDir(),
  })
  const doc = await loadingTask.promise
  const pageCount = doc.numPages
  const pages = []
  let textPages = 0

  for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
    try {
      const page = await extractPdfPage(doc, pageNumber, pageCount)
      if (!page.needsOcr) textPages += 1
      pages.push(page)
    } catch (error) {
      pages.push({
        pageNumber,
        text: '',
        extractionMethod: 'none',
        reviewStatus: 'unreviewed',
        needsOcr: true,
        pageKind: 'scanned',
        error: String(error?.message || error).slice(0, 200),
      })
    }
    onProgress?.({ processed: pageNumber, total: pageCount })
  }

  await loadingTask.destroy().catch(() => {})
  return { pageCount, pages, textPages }
}

const HEADING_PATTERNS = [
  /^(الباب|الفصل|الوحدة|الفصل الدراسي|الملحق|الخاتمة|المقدمة)\s+[\S\d]+/,
  /^(chapter|section|unit|part|appendix|introduction|conclusion|preface)\s+[\dIVXLC]+/i,
  /^\d{1,2}[.)]\s+\S{2,60}$/,
]

function looksLikeHeading(line) {
  const trimmed = line.trim()
  if (!trimmed || trimmed.length > 90) return false
  return HEADING_PATTERNS.some((pattern) => pattern.test(trimmed))
}

function capsChapterTitle(line) {
  const trimmed = String(line || '').trim()
  if (trimmed.length < 8 || trimmed.length > 90) return false
  if (/[.!?]$/.test(trimmed)) return false
  const letters = trimmed.replace(/[^A-Za-z]/g, '')
  if (letters.length < 6) return false
  const lowercase = trimmed.replace(/[^a-z]/g, '')
  if (lowercase.length > Math.max(1, Math.floor(letters.length * 0.05))) return false
  const words = trimmed.split(/\s+/).filter((word) => /[A-Za-z]/.test(word))
  return words.length >= 3
}

function collapseSpacedCaps(title) {
  const tokens = String(title || '').split(/\s+/).filter(Boolean)
  if (tokens.length < 4) return title
  if (tokens.filter((token) => /^[A-Z]$/.test(token)).length < 2) return title
  const PUNCTUATION = /^[.,’'()\-–—:;!?]+$/
  const TWO_LETTER = new Set(['AT', 'IN', 'ON', 'OF', 'TO', 'BY', 'OR', 'IS', 'IT', 'AS', 'AN', 'WE', 'HE', 'ME', 'MY', 'NO', 'SO', 'UP', 'BE', 'DO', 'IF', 'GO'])
  const merged = []
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]
    if (PUNCTUATION.test(token) && merged.length) { merged[merged.length - 1] += token; continue }
    if (/^[A-Z]$/.test(token)) {
      if (merged.length && /[’']$/.test(merged[merged.length - 1])) { merged[merged.length - 1] += token; continue }
      const next = tokens[i + 1]
      if (next && /^[A-Z]$/.test(next) && TWO_LETTER.has(token + next)) {
        merged.push(token + next)
        i += 1
        continue
      }
      if (next) {
        merged.push(token + next)
        i += 1
        continue
      }
    }
    merged.push(token)
  }
  return merged.join(' ')
}

function detectStructure(pages) {
  const toc = []
  const capsCounts = new Map()
  for (const page of pages) {
    const first = String(page.text || '').split(/\n+/).map((line) => line.trim()).filter(Boolean)[0]
    if (first && capsChapterTitle(first)) {
      const title = first.replace(/\s+/g, ' ')
      capsCounts.set(title, (capsCounts.get(title) || 0) + 1)
    }
  }
  const uniqueCaps = [...capsCounts.entries()].filter(([, count]) => count === 1).map(([title]) => title)
  const capsTitles = uniqueCaps.length >= 3 ? new Set(uniqueCaps) : new Set()
  const capsEntries = new Set()
  const ROMAN_VALUES = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 }
  const romanValue = (roman) => {
    let value = 0
    let previous = 0
    for (let i = roman.length - 1; i >= 0; i -= 1) {
      const current = ROMAN_VALUES[roman[i]] || 0
      value += current < previous ? -current : current
      previous = Math.max(previous, current)
    }
    return value
  }
  const bareRomanByNumber = new Map()
  for (const page of pages) {
    const first = String(page.text || '').split(/\n+/).map((line) => line.trim()).filter(Boolean)[0] || ''
    const m = /^([IVXLCDM]{1,7})\.?$/.exec(first)
    if (!m) continue
    const value = romanValue(m[1])
    if (value < 1 || value > 60 || bareRomanByNumber.has(value)) continue
    bareRomanByNumber.set(value, { page: page.pageNumber, roman: m[1] })
  }
  const romanChapterByPage = new Map()
  {
    let expect = 1
    let lastPage = 0
    while (bareRomanByNumber.has(expect)) {
      const entry = bareRomanByNumber.get(expect)
      if (entry.page <= lastPage) break
      romanChapterByPage.set(entry.page, `Chapter ${entry.roman}`)
      lastPage = entry.page
      expect += 1
    }
    if (romanChapterByPage.size < 3) romanChapterByPage.clear()
  }
  let currentChapter = null
  for (const page of pages) {
    const lines = String(page.text || '').split(/\n+/).map((line) => line.trim()).filter(Boolean)
    let heading = lines.slice(0, 12).find((line) => looksLikeHeading(line))
    let headingIsCaps = false
    if (!heading && lines.length) {
      const first = lines[0].replace(/\s+/g, ' ')
      if (capsTitles.has(first)) { heading = first; headingIsCaps = true }
    }
    if (!heading && lines.length) {
      const romanTitle = romanChapterByPage.get(page.pageNumber)
      if (romanTitle) heading = romanTitle
    }
    if (!heading && lines.length) {
      const first = lines[0]
      const m = first.match(/^(الباب|الفصل|الوحدة|chapter|section|unit|part)\s+[\dIVXLC٠-٩]+\s*([A-Z][a-z]+(?:\s+(?:of|and|the|in)?\s*[A-Z][a-z]+){0,3})?/i)
      if (m) {
        const title = m[0].replace(/\s+/g, ' ').trim()
        if (title.length >= 5 && title.length <= 90) heading = title
      }
    }
    if (heading) {
      const title = headingIsCaps ? collapseSpacedCaps(heading.replace(/\s+/g, ' ')) : heading.replace(/\s+/g, ' ')
      if (currentChapter && currentChapter.title !== title) {
        currentChapter.endPage = Math.max(currentChapter.startPage, page.pageNumber - 1)
      }
      const existing = toc.find((entry) => entry.title === title)
      if (existing) {
        if (currentChapter !== existing) currentChapter = null
      } else {
        currentChapter = { title, level: 0, startPage: page.pageNumber, endPage: page.pageNumber }
        toc.push(currentChapter)
        if (headingIsCaps) capsEntries.add(title)
      }
    }
    if (currentChapter) {
      page.chapter = currentChapter.title
      currentChapter.endPage = page.pageNumber
    }
  }
  if (capsEntries.size >= 4 && toc.length && capsEntries.has(toc[0].title) && toc[0].endPage <= 5) {
    toc.shift()
  }
  return toc
}

const words = (text) => (String(text || '').trim() ? String(text).trim().split(/\s+/).length : 0)
const chunkId = () => crypto.randomBytes(8).toString('hex')

function chunkPages(pages, sourceId) {
  const chunks = []
  for (const page of pages) {
    const text = String(page.text || '').trim()
    if (!text) continue
    const pageWords = words(text)
    const chapter = page.chapter

    if (pageWords <= CHUNK_TARGET_WORDS * 1.6) {
      const last = chunks[chunks.length - 1]
      const canMerge = last
        && last.chapter === chapter
        && last.pageEnd === page.pageNumber - 1
        && last.wordCount + pageWords <= CHUNK_TARGET_WORDS
        && last.wordCount < CHUNK_MIN_WORDS
      if (canMerge) {
        last.text += `\n\n${text}`
        last.pageEnd = page.pageNumber
        last.wordCount += pageWords
        last.normalizedText = normalizeArabic(last.text)
        continue
      }
      chunks.push({
        id: chunkId(),
        sourceId,
        pageStart: page.pageNumber,
        pageEnd: page.pageNumber,
        chapter,
        text,
        normalizedText: normalizeArabic(text),
        wordCount: pageWords,
        order: chunks.length,
      })
      continue
    }

    const paragraphs = text.split(/\n{2,}/).filter(Boolean)
    let buffer = ''
    let bufferWords = 0
    const flush = (pageEnd) => {
      if (!buffer.trim()) return
      chunks.push({
        id: chunkId(),
        sourceId,
        pageStart: page.pageNumber,
        pageEnd,
        chapter,
        text: buffer.trim(),
        normalizedText: normalizeArabic(buffer),
        wordCount: bufferWords,
        order: chunks.length,
      })
      buffer = ''
      bufferWords = 0
    }
    for (const paragraph of paragraphs) {
      const paragraphWords = words(paragraph)
      if (bufferWords && bufferWords + paragraphWords > CHUNK_TARGET_WORDS) flush(page.pageNumber)
      buffer += (buffer ? '\n\n' : '') + paragraph
      bufferWords += paragraphWords
    }
    flush(page.pageNumber)
  }
  return chunks
}

function buildIndex(chunks) {
  const documents = chunks.map((chunk) => tokenize(chunk.normalizedText))
  const df = new Map()
  for (const tokens of documents) {
    for (const token of new Set(tokens)) df.set(token, (df.get(token) || 0) + 1)
  }
  const avgdl = documents.length
    ? documents.reduce((sum, tokens) => sum + tokens.length, 0) / documents.length
    : 0
  return {
    version: 1,
    documentCount: documents.length,
    avgdl,
    df: Object.fromEntries(df),
  }
}

function metaFile(sourceId) { return path.join(sourceDir(sourceId), 'meta.json') }
function pagesDir(sourceId) { return ensureDir(path.join(sourceDir(sourceId), 'pages')) }
function pageFile(sourceId, pageNumber) { return path.join(pagesDir(sourceId), `${pageNumber}.json`) }
function chunksFile(sourceId) { return path.join(sourceDir(sourceId), 'chunks.json') }
function indexFile(sourceId) { return path.join(sourceDir(sourceId), 'index.json') }
function tocFile(sourceId) { return path.join(sourceDir(sourceId), 'toc.json') }
function labelCacheFile(sourceId) { return path.join(sourceDir(sourceId), 'label-cache.json') }
function embeddingsFile(sourceId) { return path.join(sourceDir(sourceId), 'embeddings.json') }

async function readPageList(sourceId) {
  const files = await pageJsonFiles(pageDirPath(sourceId))
  const pages = []
  for (const file of files.sort((a, b) => parseInt(a, 10) - parseInt(b, 10))) {
    const page = await readJson(path.join(pageDirPath(sourceId), file))
    if (page) pages.push(page)
  }
  return pages
}

let chatDepth = 0
let embedBatchActive = false
const chatWaiters = []
const batchWaiters = []
const embedWaiters = []

function flushWaiters(list) {
  const waiters = list.splice(0)
  for (const wake of waiters) wake()
}

export function isChatActive() {
  return chatDepth > 0
}

export async function beginChatWork() {
  chatDepth += 1
  while (embedBatchActive) await new Promise((resolve) => chatWaiters.push(resolve))
}

export function endChatWork() {
  if (chatDepth === 0) return
  chatDepth -= 1
  if (chatDepth === 0) flushWaiters(embedWaiters)
}

export async function withChatExclusive(work) {
  await beginChatWork()
  try {
    return await work()
  } finally {
    endChatWork()
  }
}

async function beginEmbedBatch() {
  while (chatDepth > 0 || embedBatchActive) {
    await new Promise((resolve) => (chatDepth > 0 ? embedWaiters : batchWaiters).push(resolve))
  }
  embedBatchActive = true
}

function endEmbedBatch() {
  embedBatchActive = false
  flushWaiters(batchWaiters)
  flushWaiters(chatWaiters)
}

function embeddingTextOf(page) {
  return String(page?.text || '').replace(/\s+/g, ' ').trim().slice(0, 3000)
}

function embeddingHashOf(text) {
  return crypto.createHash('sha256').update(String(text)).digest('hex')
}

async function invalidateEmbedding(sourceId, pageNumber) {
  const file = embeddingsFile(sourceId)
  const doc = await readJson(file, null)
  if (!doc || !Array.isArray(doc.items) || !doc.items.length) return false
  const items = doc.items.filter((item) => Number(item?.page) !== Number(pageNumber))
  if (items.length === doc.items.length) return false
  await writeJsonAtomic(file, { ...doc, items, builtAt: new Date().toISOString() }).catch(() => {})
  return true
}

async function pruneStaleEmbeddings(sourceId, pages) {
  const doc = await readJson(embeddingsFile(sourceId), null)
  if (!doc || !Array.isArray(doc.items) || !doc.items.length) return
  const readable = new Map(pages
    .filter((page) => String(page.text || '').trim().length >= 12 && !page.blank)
    .map((page) => [Number(page.pageNumber), embeddingTextOf(page)]))
  const items = doc.items.filter((item) => {
    const text = readable.get(Number(item?.page))
    return text !== undefined && item?.hash === embeddingHashOf(text)
  })
  if (items.length === doc.items.length) return
  await writeJsonAtomic(embeddingsFile(sourceId), { ...doc, items, builtAt: new Date().toISOString() }).catch(() => {})
}

async function writeEmbeddingMeta(sourceId, fallbackMeta, count, total) {
  const freshMeta = await readJson(metaFile(sourceId), fallbackMeta)
  if (!freshMeta) return
  freshMeta.embeddingCount = count
  freshMeta.embeddingTotal = total
  await writeJsonAtomic(metaFile(sourceId), freshMeta).catch(() => {})
}

const EMBEDDING_CHAINS = new Map()

export function buildEmbeddings(sourceId, pageList = null, options = {}) {
  const previous = EMBEDDING_CHAINS.get(sourceId) || Promise.resolve()
  const run = previous.catch(() => {}).then(() => buildEmbeddingsNow(sourceId, pageList, options))
  const tracked = run.catch(() => {})
  EMBEDDING_CHAINS.set(sourceId, tracked)
  tracked.then(() => {
    if (EMBEDDING_CHAINS.get(sourceId) === tracked) EMBEDDING_CHAINS.delete(sourceId)
  })
  return run
}

async function buildEmbeddingsNow(sourceId, pageList = null, { onProgress, signal } = {}) {
  const meta = await readJson(metaFile(sourceId))
  if (!meta) return { embedded: 0, total: 0 }
  if (!localEmbeddingAvailable()) {
    console.warn('LOCY: embedding model unavailable, embeddings skipped')
    return { embedded: 0, total: 0, unavailable: true }
  }
  const pages = pageList || await readPageList(sourceId)
  const existing = await readJson(embeddingsFile(sourceId), null)
  const existingItems = existing?.model === LOCAL_EMBEDDING_MODEL && Array.isArray(existing.items)
    ? existing.items.filter((item) => Number(item?.page) > 0 && Array.isArray(item?.vector) && item.vector.length && typeof item?.hash === 'string')
    : []
  const readable = pages.filter((page) => {
    const text = String(page.text || '').trim()
    return text.length >= 12 && !page.blank && page.pageKind !== 'blank'
  })
  const wanted = new Map(readable.map((page) => [Number(page.pageNumber), embeddingTextOf(page)]))
  const freshItems = new Map()
  for (const item of existingItems) {
    const text = wanted.get(Number(item.page))
    if (text === undefined) continue
    if (item.hash !== embeddingHashOf(text)) continue
    freshItems.set(Number(item.page), item)
  }
  const missing = readable.filter((page) => !freshItems.has(Number(page.pageNumber)))
  if (!missing.length) {
    let items = [...freshItems.values()].sort((a, b) => a.page - b.page)
    if (items.length !== (existing?.items?.length || 0)) {
      await writeJsonAtomic(embeddingsFile(sourceId), { model: LOCAL_EMBEDDING_MODEL, builtAt: new Date().toISOString(), items }).catch(() => {})
    }
    if (meta.embeddingCount !== items.length || meta.embeddingTotal !== readable.length) {
      await writeEmbeddingMeta(sourceId, meta, items.length, readable.length)
    }
    return { embedded: items.length, total: readable.length, added: 0 }
  }
  let added = 0
  let items = [...freshItems.values()].sort((a, b) => a.page - b.page)
  let lastError = ''
  for (let i = 0; i < missing.length; i += 12) {
    if (signal?.aborted) break
    const batch = missing.slice(i, i + 12)
    let vectors
    await beginEmbedBatch()
    try {
      vectors = await embedLocalDocuments(batch.map((page) => embeddingTextOf(page)))
    } finally {
      endEmbedBatch()
    }
    if (!vectors || vectors.length !== batch.length) {
      lastError = 'embedder unavailable'
      break
    }
    batch.forEach((page, j) => {
      if (Array.isArray(vectors[j]) && vectors[j].length) {
        const text = embeddingTextOf(page)
        items.push({ page: page.pageNumber, hash: embeddingHashOf(text), vector: vectors[j] })
        added += 1
      }
    })
    items = items.sort((a, b) => a.page - b.page)
    await writeJsonAtomic(embeddingsFile(sourceId), {
      model: LOCAL_EMBEDDING_MODEL,
      builtAt: new Date().toISOString(),
      items,
    })
    onProgress?.({ embedded: items.length, total: readable.length })
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  const written = items.filter((item) => wanted.has(Number(item.page)))
  await writeEmbeddingMeta(sourceId, meta, written.length, readable.length)
  return { embedded: written.length, total: readable.length, added, ...(lastError ? { error: lastError } : {}) }
}

export async function buildAllEmbeddings({ delayMs = 0 } = {}) {
  if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs))
  let added = 0
  for (const meta of await listSources()) {
    if (meta.kind !== 'pdf') continue
    const result = await buildEmbeddings(meta.id).catch(() => null)
    added += Number(result?.added) || 0
  }
  if (added > 0 && !isChatActive()) await stopLocalEmbedding().catch(() => {})
  return { added }
}

const LABEL_BATCH_SIZE = 8
const LABEL_MAX_BATCHES = 6
const LABEL_CACHE_LIMIT = 2000
const LABEL_EXCERPT_CHARS = 1200
const LABEL_PROMPT_CHARS = 12_000
const LABEL_TIMEOUT_MS = 75_000
const LABEL_COOLDOWN_MS = 5 * 60_000
const LABEL_CHAINS = new Map()
const LABEL_COOLDOWNS = new Map()

const LABEL_SYSTEM_PROMPT = [
  'You label sections of a study book table of contents.',
  'Reply with one JSON object: {"labels": [...]}.',
  'Each item: {"startPage": number, "endPage": number, "label": string, "topics": string[], "keywords": string[], "description": string, "explanation": string}.',
  'Keep startPage and endPage exactly as given for the section.',
  'label: 2 to 80 characters on one line, a clear section name, never the section title itself.',
  'topics: up to 8 short topic names.',
  'keywords: up to 12 search terms, in English and Arabic for Arabic sections.',
  'description: one short sentence, at most 15 words, saying what the section is about.',
  'explanation: 10 to 240 characters about what the section teaches.',
  'Use the language of the section text.',
].join('\n')

const LABEL_REFUSAL = /^(?:i (?:can(?:no|')t|cannot|won't|am unable|don't)|sorry\b|unable to\b|no label\b|none\b|n\/a\b|as an (?:ai|assistant)\b|لا أستطيع|عذرا|عذرًا|غير قادر)/i

function labelHashOf(entry) {
  return crypto.createHash('sha256')
    .update(`${String(entry?.title || '')}\n${Number(entry?.startPage) || 0}\n${Number(entry?.endPage) || 0}`)
    .digest('hex')
}

async function readLabelCache(sourceId) {
  const doc = await readJson(labelCacheFile(sourceId), null)
  const items = Array.isArray(doc?.items) ? doc.items : []
  const cache = new Map()
  for (const item of items) {
    if (!item || typeof item.hash !== 'string' || !String(item.label || '').trim()) continue
    cache.set(item.hash, item)
  }
  return cache
}

async function writeLabelCache(sourceId, cache) {
  const items = [...cache.values()]
    .sort((a, b) => String(a.savedAt || '').localeCompare(String(b.savedAt || '')))
    .slice(-LABEL_CACHE_LIMIT)
  await writeJsonAtomic(labelCacheFile(sourceId), { version: 1, items })
}

function cacheLabel(cache, entry, result) {
  const hash = labelHashOf(entry)
  cache.delete(hash)
  cache.set(hash, {
    hash,
    title: String(entry.title || '').slice(0, 200),
    startPage: Number(entry.startPage),
    endPage: Number(entry.endPage),
    label: result.label,
    topics: result.topics,
    keywords: result.keywords,
    description: result.description,
    explanation: result.explanation,
    savedAt: new Date().toISOString(),
  })
}

async function labelExcerpt(sourceId, entry) {
  const start = Math.max(1, Number(entry.startPage) || 1)
  const end = Math.max(start, Number(entry.endPage) || start)
  const picks = [...new Set([start, Math.floor((start + end) / 2), end])].sort((a, b) => a - b)
  const parts = []
  let budget = LABEL_EXCERPT_CHARS
  for (const pageNumber of picks) {
    if (budget <= 24) break
    const page = await readJson(pageFile(sourceId, pageNumber), null)
    if (!page || page.blank) continue
    const text = String(page.text || '').replace(/\s+/g, ' ').trim()
    if (!text) continue
    const prefix = `[p. ${pageNumber}] `
    const slice = text.slice(0, Math.max(0, budget - prefix.length))
    if (!slice) continue
    parts.push(prefix + slice)
    budget -= prefix.length + slice.length + 1
  }
  return parts.join('\n')
}

function labelPromptFor(batch, excerpts) {
  const lines = ['Sections:']
  let used = LABEL_SYSTEM_PROMPT.length + 200
  batch.forEach((entry, index) => {
    const title = String(entry.title || '').replace(/\s+/g, ' ').slice(0, 160)
    const excerpt = excerpts[index] || ''
    const block = [
      `${index + 1}. startPage=${Number(entry.startPage)} endPage=${Number(entry.endPage)} title="${title}"`,
      excerpt ? `Excerpt:\n${excerpt}` : 'Excerpt: (no readable text)',
    ].join('\n')
    if (used + block.length > LABEL_PROMPT_CHARS) return
    used += block.length + 2
    lines.push(block)
  })
  return lines.join('\n\n')
}

function labelReplyItems(reply) {
  const text = String(reply || '').trim()
  if (!text) return []
  const candidates = [text]
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)
  if (fenced) candidates.unshift(fenced[1].trim())
  const arrayStart = text.indexOf('[')
  const arrayEnd = text.lastIndexOf(']')
  if (arrayStart >= 0 && arrayEnd > arrayStart) candidates.push(text.slice(arrayStart, arrayEnd + 1))
  const objectStart = text.indexOf('{')
  const objectEnd = text.lastIndexOf('}')
  if (objectStart >= 0 && objectEnd > objectStart) candidates.push(text.slice(objectStart, objectEnd + 1))
  for (const candidate of candidates) {
    try {
      const data = JSON.parse(candidate)
      if (Array.isArray(data)) return data
      for (const key of ['labels', 'entries', 'items', 'sections', 'results', 'toc', 'data']) {
        if (Array.isArray(data?.[key])) return data[key]
      }
    } catch {  }
  }
  return []
}

function cleanLabel(value, title) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim()
  if (text.length < 2 || text.length > 80) return ''
  if (!/\p{L}/u.test(text)) return ''
  if (LABEL_REFUSAL.test(text)) return ''
  const squash = (input) => String(input || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  if (squash(text) === squash(title)) return ''
  return text
}

function stringList(value, max, maxLength) {
  const list = Array.isArray(value) ? value : value == null ? [] : [value]
  const out = []
  for (const item of list) {
    if (typeof item !== 'string' && typeof item !== 'number') continue
    const text = String(item).replace(/\s+/g, ' ').trim()
    if (!text || text.length > maxLength) continue
    if (!out.includes(text)) out.push(text)
    if (out.length >= max) break
  }
  return out
}

export function parseLabelReply(reply, entries = []) {
  try {
    const byRange = new Map()
    for (const entry of Array.isArray(entries) ? entries : []) {
      byRange.set(`${Number(entry.startPage)}-${Number(entry.endPage)}`, entry)
    }
    const seen = new Set()
    const out = []
    for (const item of labelReplyItems(reply)) {
      if (!item || typeof item !== 'object') continue
      const startPage = Number(item.startPage ?? item.start ?? item.from)
      const endPage = Number(item.endPage ?? item.end ?? item.to)
      if (!Number.isInteger(startPage) || !Number.isInteger(endPage)) continue
      const key = `${startPage}-${endPage}`
      const entry = byRange.get(key)
      if (!entry || seen.has(key)) continue
      const label = cleanLabel(item.label, entry.title)
      if (!label) continue
      seen.add(key)
      const topics = stringList(item.topics ?? item.topic, 8, 60)
      const keywords = stringList(item.keywords ?? item.keyword ?? item.tags, 12, 40)
      let explanation = String(item.explanation ?? item.summary ?? '').replace(/\s+/g, ' ').trim()
      if (explanation.length < 10 || explanation.length > 240) explanation = ''
      else if (explanation.length > 200) explanation = explanation.slice(0, 200).trim()
      let description = String(item.description ?? '').replace(/\s+/g, ' ').trim()
      if (description.length < 8 || description.length > 240) description = ''
      else if (description.length > 200) description = description.slice(0, 200).trim()
      if (!description) description = explanation
      out.push({ startPage, endPage, label, topics, keywords, description, explanation })
    }
    return out
  } catch {
    return []
  }
}

function tocEntryLabelsComplete(entry) {
  return Boolean(entry && String(entry.label || '').trim() && String(entry.description || '').trim())
}

export function tocLabelsComplete(toc) {
  return Array.isArray(toc) && toc.every((entry) => tocEntryLabelsComplete(entry))
}

export async function sourceNeedsTocLabels(sourceId) {
  const toc = await readJson(tocFile(sourceId), [])
  return Array.isArray(toc) && toc.length > 0 && !tocLabelsComplete(toc)
}

async function applyLabelResults(sourceId, results) {
  if (!results.length) return 0
  if (!(await readJson(metaFile(sourceId)))?.id) return 0
  const toc = await readJson(tocFile(sourceId), [])
  if (!Array.isArray(toc) || !toc.length) return 0
  const byRange = new Map(results.map((item) => [`${item.startPage}-${item.endPage}`, item]))
  let changed = 0
  const next = toc.map((entry) => {
    const item = byRange.get(`${Number(entry.startPage)}-${Number(entry.endPage)}`)
    if (!item) return entry
    changed += 1
    const merged = { ...entry, label: item.label }
    if (item.topics.length) merged.topics = item.topics
    if (item.keywords.length) merged.keywords = item.keywords
    if (item.description) merged.description = item.description
    if (item.explanation) merged.explanation = item.explanation
    return merged
  })
  if (!changed) return 0
  if (!(await readJson(metaFile(sourceId)))?.id) return 0
  await writeJsonAtomic(tocFile(sourceId), next)
  const freshMeta = await readJson(metaFile(sourceId))
  if (freshMeta?.id) {
    freshMeta.structure = {
      ...(freshMeta.structure && typeof freshMeta.structure === 'object' ? freshMeta.structure : {}),
      labels: next.filter((entry) => tocEntryLabelsComplete(entry)).length,
    }
    freshMeta.updatedAt = new Date().toISOString()
    await writeJsonAtomic(metaFile(sourceId), freshMeta).catch(() => {})
  }
  return changed
}

function isLabelCapacityError(error) {
  if (Number(error?.status) === 402 || Number(error?.status) === 429) return true
  return /429|quota|capacity|too many requests/i.test(String(error?.message || ''))
}

function isLabelTimeout(error) {
  const name = String(error?.name || '')
  if (name === 'TimeoutError' || name === 'AbortError') return true
  return /timed? ?out|took too long|did not answer in time/i.test(String(error?.message || ''))
}

export async function labelTocNow(sourceId) {
  const stats = { labeled: 0, batches: 0 }
  try {
    if (!cloudAvailable()) return stats
    if (isChatActive()) return stats
    if (typeof cloudApi.cloudComplete !== 'function') return stats
    if ((LABEL_COOLDOWNS.get(sourceId) || 0) > Date.now()) return stats
    if (!(await readJson(metaFile(sourceId)))?.id) return stats
    const toc = await readJson(tocFile(sourceId), [])
    if (!Array.isArray(toc) || !toc.length) return stats
    const cache = await readLabelCache(sourceId)
    const pending = toc
      .filter((entry) => {
        if (!entry || tocEntryLabelsComplete(entry)) return false
        const cached = cache.get(labelHashOf(entry))
        return !cached || !String(cached.description || '').trim()
      })
      .sort((a, b) => (Number(a.level ?? 0) - Number(b.level ?? 0)) || (Number(a.startPage) - Number(b.startPage)))
    if (!pending.length) return stats
    for (let round = 0; round < LABEL_MAX_BATCHES; round += 1) {
      const batch = pending.slice(round * LABEL_BATCH_SIZE, (round + 1) * LABEL_BATCH_SIZE)
      if (!batch.length) break
      if (isChatActive()) break
      if (!(await readJson(metaFile(sourceId)))?.id) break
      const excerpts = []
      for (const entry of batch) excerpts.push(await labelExcerpt(sourceId, entry))
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(new DOMException('The label request took too long.', 'TimeoutError')), LABEL_TIMEOUT_MS)
      timer.unref?.()
      let reply = ''
      try {
        reply = await cloudApi.cloudComplete({
          systemPrompt: LABEL_SYSTEM_PROMPT,
          messages: [{ role: 'user', content: labelPromptFor(batch, excerpts) }],
          temperature: 0,
          maxTokens: 1500,
          responseFormat: { type: 'json_object' },
          signal: controller.signal,
        })
        stats.batches += 1
      } catch (error) {
        if (isLabelCapacityError(error) || isLabelTimeout(error)) LABEL_COOLDOWNS.set(sourceId, Date.now() + LABEL_COOLDOWN_MS)
        break
      } finally {
        clearTimeout(timer)
      }
      const results = parseLabelReply(reply, batch)
      if (!results.length) continue
      if (!(await readJson(metaFile(sourceId)))?.id) break
      for (const result of results) {
        const entry = batch.find((candidate) => Number(candidate.startPage) === result.startPage && Number(candidate.endPage) === result.endPage)
        if (entry) cacheLabel(cache, entry, result)
      }
      await writeLabelCache(sourceId, cache).catch(() => {})
      stats.labeled += await applyLabelResults(sourceId, results).catch(() => 0)
    }
  } catch {  }
  return stats
}

export function scheduleTocLabels(sourceId) {
  const previous = LABEL_CHAINS.get(sourceId) || Promise.resolve()
  const run = previous.catch(() => {}).then(() => labelTocNow(sourceId))
  const tracked = run.catch(() => {})
  LABEL_CHAINS.set(sourceId, tracked)
  tracked.then(() => {
    if (LABEL_CHAINS.get(sourceId) === tracked) LABEL_CHAINS.delete(sourceId)
  })
  return run
}

export async function whenTocLabelsIdle(sourceId) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const pending = LABEL_CHAINS.get(sourceId)
    if (pending) {
      await pending.catch(() => {})
      continue
    }
    await new Promise((resolve) => setTimeout(resolve, 0))
    if (!LABEL_CHAINS.get(sourceId)) return
  }
}

async function pageJsonFiles(dir) {
  const files = await fs.readdir(dir).catch(() => [])
  return files.filter((file) => /^\d+\.json$/i.test(file))
}

export async function listSources() {
  await sourcesDir()
  const entries = await fs.readdir(sourcesDir(), { withFileTypes: true }).catch(() => [])
  const sources = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    if (!/^[a-f0-9-]{36}$/i.test(entry.name)) continue
    const meta = await readJson(metaFile(entry.name))
    if (meta?.id) sources.push(meta)
  }
  return sources.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
}

const PAGE_READ_BATCH = 32

async function readPagesParallel(dir, files) {
  const pages = []
  const sorted = [...files].sort((a, b) => parseInt(a, 10) - parseInt(b, 10))
  for (let index = 0; index < sorted.length; index += PAGE_READ_BATCH) {
    const batch = sorted.slice(index, index + PAGE_READ_BATCH)
    const read = await Promise.all(batch.map((file) => readJson(path.join(dir, file))))
    for (const page of read) if (page) pages.push(page)
  }
  return pages
}

export async function getSource(sourceId, { withChunks = true, withPages = true } = {}) {
  const meta = await readJson(metaFile(sourceId))
  if (!meta?.id) return null
  const toc = await readJson(tocFile(sourceId), [])
  const dir = pageDirPath(sourceId)
  const pageFiles = await pageJsonFiles(dir)
  const pages = withPages ? await readPagesParallel(dir, pageFiles) : []
  const chunks = withChunks ? await readJson(chunksFile(sourceId), []) : []
  if (Array.isArray(toc) && toc.length && !tocLabelsComplete(toc)) void scheduleTocLabels(sourceId)
  return { meta, pages, toc, chunks }
}

export async function getSourcePage(sourceId, pageNumber) {
  const number = Number(pageNumber)
  if (!Number.isInteger(number) || number < 1) return null
  const page = await readJson(pageFile(sourceId, number))
  return page && String(page.text || '').trim() ? page : null
}

function pageDirPath(sourceId) {
  return path.join(sourceDir(sourceId), 'pages')
}

export async function deleteSource(sourceId) {
  cancelOcr(sourceId)
  await fs.rm(sourceDir(sourceId), { recursive: true, force: true }).catch(() => {})
  return { deleted: true }
}

export async function updatePageText(sourceId, pageNumber, text) {
  const meta = await readJson(metaFile(sourceId))
  if (!meta) throw new Error('Source not found.')
  const file = pageFile(sourceId, pageNumber)
  const page = await readJson(file) || { pageNumber, text: '', extractionMethod: 'none' }
  page.text = String(text || '')
  page.reviewStatus = 'corrected'
  page.extractionMethod = page.extractionMethod === 'none' ? 'manual' : page.extractionMethod
  page.needsOcr = false
  page.pageKind = classifyPageKind(page.text, pageNumber, meta.pageCount || pageNumber)
  await writeJsonAtomic(file, page)
  await invalidateEmbedding(sourceId, pageNumber)
  meta.updatedAt = new Date().toISOString()
  await writeJsonAtomic(metaFile(sourceId), meta)
  await reindex(sourceId)
  const pendingPages = await pagesNeedingOcr(sourceId).catch(() => null)
  if (pendingPages) {
    const freshMeta = await readJson(metaFile(sourceId), meta)
    freshMeta.ocrPending = pendingPages.length
    freshMeta.ocrDone = pendingPages.length === 0
    freshMeta.updatedAt = new Date().toISOString()
    await writeJsonAtomic(metaFile(sourceId), freshMeta).catch(() => {})
  }
  return page
}

export async function reindex(sourceId) {
  const meta = await readJson(metaFile(sourceId))
  if (!meta) throw new Error('Source not found.')
  const pageFiles = await pageJsonFiles(pageDirPath(sourceId))
  const pages = []
  for (const file of pageFiles.sort((a, b) => parseInt(a, 10) - parseInt(b, 10))) {
    const page = await readJson(path.join(pageDirPath(sourceId), file))
    if (page) pages.push(page)
  }
  const kinds = { cover: 0, toc: 0, questions: 0, theory: 0, blank: 0 }
  const questionPages = []
  for (const page of pages) {
    if (!page.pageKind) page.pageKind = classifyPageKind(page.text, page.pageNumber, pages.length)
    kinds[page.pageKind] = (kinds[page.pageKind] || 0) + 1
    if (page.pageKind === 'questions') questionPages.push(page.pageNumber)
  }
  const toc = detectStructure(pages)
  const chunks = chunkPages(pages, sourceId)
  const index = buildIndex(chunks)
  const structure = tocFromContentsPage(pages, toc)
  const freshChapters = toc.filter((entry) => (entry.level ?? 0) === 0)
  const storedToc = await readJson(tocFile(sourceId), [])
  const structuredPrior = storedToc.some((entry) => entry.level === 1)
  const trustPrior = structuredPrior || Boolean(structure.contentsPage) || freshChapters.length < 2
  const priorToc = trustPrior ? storedToc : []
  let unitToc = null
  try {
    const harness = await import('../../dist/harness/index.js')
    if (typeof harness.buildStructure === 'function') {
      const built = harness.buildStructure(
        pages.map((page) => ({ pageNumber: page.pageNumber, text: page.text || '' })),
        { priorToc: Array.isArray(priorToc) ? priorToc : [], contentsPage: structure.contentsPage || null },
      )
      if (built?.ranges?.length) unitToc = built.ranges
      if (built?.contentsPage) structure.contentsPage = built.contentsPage
    }
  } catch { unitToc = null }
  if (!unitToc?.length) unitToc = structure.toc
  if (unitToc?.length && !unitToc.some((entry) => entry.level === 0)
    && toc.filter((entry) => entry.level === 0).length >= 2) {
    unitToc = toc
  }
  const pageCount = Number(meta.pageCount) || pages.length
  if (!isPlausibleStructure(unitToc, pageCount)) {
    const fallback = parseContentsStructure(pages, pageCount)
    if (fallback.toc.length && isPlausibleStructure(fallback.toc, pageCount)) {
      unitToc = fallback.toc
      if (!structure.contentsPage && fallback.contentsPage) structure.contentsPage = fallback.contentsPage
      structure.fallback = true
    } else {
      unitToc = []
    }
  }
  unitToc = Array.isArray(unitToc) ? unitToc : []
  if (!unitToc.length) {
    const synthesized = rangesFromContentsTargets(structure.lessonStarts, pageCount)
    if (synthesized.length) {
      unitToc = synthesized
      structure.fallback = true
    }
  }
  if (!unitToc.length) structure.contentsPage = null
  {
    const priorByWindow = new Map((storedToc || []).map((entry) => [`${entry.startPage}-${entry.endPage}`, entry]))
    const labelCache = await readLabelCache(sourceId).catch(() => new Map())
    unitToc = (unitToc || []).map((entry) => {
      const prior = priorByWindow.get(`${entry.startPage}-${entry.endPage}`)
      const cached = labelCache.get(labelHashOf(entry))
      if (!prior && !cached) return entry
      return {
        ...entry,
        label: entry.label || prior?.label || cached?.label,
        description: entry.description || prior?.description || cached?.description,
        explanation: entry.explanation || prior?.explanation || cached?.explanation,
        keywords: entry.keywords?.length ? entry.keywords : (prior?.keywords?.length ? prior.keywords : cached?.keywords),
        topics: entry.topics?.length ? entry.topics : cached?.topics,
      }
    })
  }
  await writeJsonAtomic(tocFile(sourceId), unitToc)
  await writeJsonAtomic(chunksFile(sourceId), chunks)
  await writeJsonAtomic(indexFile(sourceId), index)
  meta.updatedAt = new Date().toISOString()
  meta.chunkCount = chunks.length
  meta.kinds = kinds
  meta.questionPages = questionPages
  meta.contentsPage = structure.contentsPage || null
  meta.structure = {
    units: unitToc.filter((entry) => entry.level === 0).length,
    lessons: unitToc.filter((entry) => entry.level === 1).length,
    topics: unitToc.reduce((sum, entry) => sum + (entry.topics?.length || 0), 0),
    labels: unitToc.filter((entry) => tocEntryLabelsComplete(entry)).length,
    valid: unitToc.length > 0,
    fallback: Boolean(structure.fallback),
    builtAt: new Date().toISOString(),
  }
  meta.ready = true
  await writeJsonAtomic(metaFile(sourceId), meta)
  await pruneStaleEmbeddings(sourceId, pages).catch(() => {})
  void buildEmbeddings(sourceId, pages).catch(() => {})
  void scheduleTocLabels(sourceId)
  return { chunks: chunks.length, toc: unitToc.length, lessons: meta.structure.lessons, topics: meta.structure.topics, labels: meta.structure.labels || 0, embeddings: meta.embeddingCount || 0, questionPages: questionPages.length, contentsPage: structure.contentsPage || null }
}

function tocFromContentsPage(pages, headingToc = []) {
  if (!pages.length) return { toc: headingToc, contentsPage: null, lessonStarts: [] }

  let contentsPage = null
  const dotted = []
  for (const page of pages) {
    const lines = String(page.text || '').split(/\n+/).map((line) => line.trim()).filter(Boolean)
    for (const line of lines) {
      const m = /^(.+?)[\s.·…]{2,}(\d{1,4})\s*$/.exec(line)
      if (!m) continue
      dotted.push({ title: m[1].replace(/\s+/g, ' ').trim(), target: Number(m[2]), page: page.pageNumber })
      if (contentsPage == null) contentsPage = page.pageNumber
    }
  }

  const total = pages.length
  const revisionStarts = []
  for (const page of pages) {
    if (contentsPage && page.pageNumber <= contentsPage) continue
    const head = String(page.text || '').split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 4).join(' ')
    if (/rev(?:ision)?\s*(?:on\s*)?unit|rev\.?\s*\(?\s*\d/i.test(head) || /^revision\b/i.test(String(page.text || '').trim())) {
      revisionStarts.push(page.pageNumber)
    }
  }

  const lessonPageHints = new Set(dotted.map((entry) => entry.target))
  const dottedTitle = new Map(dotted.map((entry) => [entry.target, entry.title]))
  const lessonTitles = new Map()
  const lessonStarts = []
  for (const page of pages) {
    if (contentsPage && page.pageNumber <= contentsPage) continue
    if (lessonPageHints.has(page.pageNumber)) {
      lessonStarts.push(page.pageNumber)
      if (dottedTitle.has(page.pageNumber)) lessonTitles.set(page.pageNumber, dottedTitle.get(page.pageNumber))
      continue
    }
    const head = String(page.text || '').split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 3).join(' ')
    if (/^\W*less?on\s*[(\[]?\s*\w/i.test(head)) {
      lessonStarts.push(page.pageNumber)
      if (!lessonTitles.has(page.pageNumber)) lessonTitles.set(page.pageNumber, head.slice(0, 80))
    }
  }
  const lessons = [...new Set(lessonStarts)].sort((a, b) => a - b)
  const lessonStartsList = lessons.map((n) => ({ start: n, title: lessonTitles.get(n) || '' }))
  if (!lessons.length) return { toc: headingToc, contentsPage, lessonStarts: [] }
  if (!revisionStarts.length) {
    const entries = lessons.map((n, i) => ({
      title: lessonTitles.get(n) || `Lesson ${i + 1}`,
      level: 1,
      startPage: n,
      endPage: Math.min(total, (lessons[i + 1] || total + 1) - 1),
    })).filter((e) => e.endPage >= e.startPage)
    return { toc: entries.length ? entries : headingToc, contentsPage, lessonStarts: lessonStartsList }
  }

  const events = [
    ...lessons.map((n) => ({ n, kind: 'lesson' })),
    ...[...new Set(revisionStarts)].sort((a, b) => a - b).map((n) => ({ n, kind: 'revision' })),
  ].sort((a, b) => a.n - b.n || (a.kind === 'lesson' ? -1 : 1))

  const units = []
  let open = null
  let unitNumber = 1
  for (const event of events) {
    if (event.kind === 'lesson' && !open) {
      open = event.n
    } else if (event.kind === 'revision' && open) {
      units.push({ number: unitNumber, start: open, end: Math.max(open, event.n - 1) })
      unitNumber += 1
      open = null
    }
  }
  if (open) units.push({ number: unitNumber, start: open, end: total })

  const plausible = units.filter((unit) => unit.start >= 1 && unit.end >= unit.start + 1 && unit.start <= total)
  if (!plausible.length) return { toc: headingToc, contentsPage, lessonStarts: lessonStartsList }
  const result = plausible.map((unit) => ({
    title: `Unit ${unit.number}`,
    level: 0,
    startPage: unit.start,
    endPage: Math.min(unit.end, total),
  }))
  return { toc: result, contentsPage, lessonStarts: lessonStartsList }
}

export function rangesFromContentsTargets(starts, pageCount) {
  const total = Math.floor(Number(pageCount) || 0)
  if (total < 1 || !Array.isArray(starts)) return []
  const titles = new Map()
  for (const item of starts) {
    const isEntry = item && typeof item === 'object'
    const start = Number(isEntry ? item.start : item)
    if (!Number.isInteger(start) || start < 1 || start > total) continue
    const title = isEntry ? String(item.title || '').trim() : ''
    if (!titles.has(start) || (!titles.get(start) && title)) titles.set(start, title)
  }
  const points = [...titles.keys()].sort((a, b) => a - b).slice(0, 60)
  if (points.length < 2) return []
  return points.map((start, index) => ({
    title: isPlausibleTitle(titles.get(start)) ? titles.get(start) : `Section ${index + 1}`,
    level: 0,
    startPage: start,
    endPage: index + 1 < points.length ? points[index + 1] - 1 : total,
  }))
}

const CONTENTS_TITLE_BLOCKLIST = /^(contents|table of contents|index|page|p\.?)\s*\d*$/i

export function isPlausibleTitle(title) {
  const text = String(title || '').replace(/\s+/g, ' ').trim()
  if (text.length < 2 || text.length > 140) return false
  const letters = (text.match(/[\p{L}\p{N}]/gu) || []).length
  if (letters < 2) return false
  const nonSpace = text.replace(/\s+/g, '').length
  if (letters / Math.max(1, nonSpace) < 0.45) return false
  const tokens = text.split(' ').filter(Boolean)
  if (tokens.length > 16) return false
  const junk = tokens.filter((token) => !/[\p{L}\p{N}]/u.test(token)).length
  if (junk > Math.max(1, Math.floor(tokens.length / 2))) return false
  if (/(.)\1{5,}/.test(text)) return false
  if (/[{}<>|\\]{2,}/.test(text)) return false
  if (CONTENTS_TITLE_BLOCKLIST.test(text)) return false
  return true
}

export function isPlausibleStructure(toc, pageCount) {
  const total = Number(pageCount) || 0
  if (!Array.isArray(toc) || !toc.length || total < 1) return false
  if (toc.length > 400) return false
  for (const entry of toc) {
    if (!entry || typeof entry !== 'object') return false
    const start = Number(entry.startPage)
    const end = Number(entry.endPage)
    if (!Number.isInteger(start) || !Number.isInteger(end)) return false
    if (start < 1 || end < start || end > total) return false
    if (entry.level !== undefined && entry.level !== 0 && entry.level !== 1) return false
    if (!isPlausibleTitle(entry.title)) return false
  }
  const sorted = [...toc].sort((a, b) => Number(a.startPage) - Number(b.startPage) || (Number(a.level) || 0) - (Number(b.level) || 0))
  const topLevel = sorted.filter((entry) => (entry.level ?? 0) === 0)
  const scope = topLevel.length ? topLevel : sorted
  for (let i = 1; i < scope.length; i += 1) {
    if (Number(scope[i].startPage) < Number(scope[i - 1].startPage)) return false
    if (Number(scope[i].startPage) <= Number(scope[i - 1].startPage)) return false
  }
  const first = Math.min(...scope.map((entry) => Number(entry.startPage)))
  const covered = scope.reduce((sum, entry) => sum + (Number(entry.endPage) - Number(entry.startPage) + 1), 0)
  if (scope.length === 1) {
    const span = Number(scope[0].endPage) - Number(scope[0].startPage) + 1
    if (total > 40 && span < Math.max(8, Math.floor(total * 0.2))) return false
    if (total > 40 && toc.length === 1 && span > Math.floor(total * 0.9)) return false
    if (first > Math.max(5, Math.floor(total * 0.5))) return false
  }
  if (first > Math.max(10, Math.floor(total * 0.6))) return false
  if (total > 80 && covered < Math.max(10, Math.floor(total * 0.15))) return false
  return true
}

const UNIT_KIND_WORDS = new Map()
{
  const add = (kind, words) => {
    for (const word of words) UNIT_KIND_WORDS.set(normalizeArabic(word), kind)
  }
  add('section', [
    'unit', 'units', 'chapter', 'chapters', 'part', 'parts', 'section', 'sections', 'module', 'modules',
    'الوحدة', 'وحدة', 'الوحدات', 'وحدات', 'الفصل', 'فصل', 'فصول', 'الباب', 'باب', 'ابواب',
    'الجزء', 'جزء', 'القسم', 'قسم', 'المحور', 'محور',
  ])
  add('lesson', ['lesson', 'lessons', 'الدرس', 'درس', 'دروس'])
}

const UNIT_NUMBER_WORDS = new Map()
{
  const english = [
    ['one', 'first'], ['two', 'second'], ['three', 'third'], ['four', 'fourth'],
    ['five', 'fifth'], ['six', 'sixth'], ['seven', 'seventh'], ['eight', 'eighth'],
    ['nine', 'ninth'], ['ten', 'tenth'], ['eleven', 'eleventh'], ['twelve', 'twelfth'],
    ['thirteen', 'thirteenth'], ['fourteen', 'fourteenth'], ['fifteen', 'fifteenth'],
    ['sixteen', 'sixteenth'], ['seventeen', 'seventeenth'], ['eighteen', 'eighteenth'],
    ['nineteen', 'nineteenth'], ['twenty', 'twentieth'],
  ]
  english.forEach(([cardinal, ordinal], index) => {
    UNIT_NUMBER_WORDS.set(cardinal, index + 1)
    UNIT_NUMBER_WORDS.set(ordinal, index + 1)
  })
  const arabic = [
    ['واحد', 'اول', 'اولي', 'الاول', 'الاولي'],
    ['اثنين', 'اتنين', 'ثاني', 'ثانيه', 'الثاني', 'الثانيه'],
    ['ثلاثة', 'ثلاث', 'تلاتة', 'ثالث', 'ثالثة', 'الثالث', 'الثالثة'],
    ['اربعة', 'اربع', 'رابع', 'رابعة', 'الرابع', 'الرابعة'],
    ['خمسة', 'خمس', 'خامس', 'خامسة', 'الخامس', 'الخامسة'],
    ['ستة', 'ست', 'سادس', 'سادسة', 'السادس', 'السادسة'],
    ['سبعة', 'سبع', 'سابع', 'سابعة', 'السابع', 'السابعة'],
    ['ثمانية', 'تمانية', 'ثمان', 'ثامن', 'ثامنة', 'الثامن', 'الثامنة'],
    ['تسعة', 'تسع', 'تاسع', 'تاسعة', 'التاسع', 'التاسعة'],
    ['عشرة', 'عشر', 'عاشر', 'عاشرة', 'العاشر', 'العاشرة'],
  ]
  arabic.forEach((forms, index) => {
    for (const form of forms) UNIT_NUMBER_WORDS.set(normalizeArabic(form), index + 1)
  })
}

const UNIT_REFERENT_WORDS = new Set([
  'that', 'this', 'same', 'previous', 'last', 'above', 'aforementioned',
  'ده', 'دي', 'ديه', 'هذا', 'هذه', 'ذلك', 'تلك', 'السابق', 'السابقه', 'المذكور', 'المذكوره',
  'نفس', 'نفسه', 'نفسها',
])

const UNIT_TITLE_STOP = new Set([
  'the', 'and', 'for', 'that', 'this', 'with', 'from', 'of', 'to', 'in', 'on', 'at', 'by', 'a', 'an',
  'unit', 'units', 'chapter', 'chapters', 'lesson', 'lessons', 'part', 'parts', 'section', 'sections',
  'module', 'modules', 'book', 'الوحده', 'وحده', 'الفصل', 'فصل', 'الدرس', 'درس', 'الباب', 'باب',
  'الجزء', 'جزء', 'القسم', 'قسم', 'المحور', 'محور',
])

function unitMessageTokens(text) {
  return normalizeArabic(String(text || '')
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0)))
    .replace(/(\p{L})(\d)/gu, '$1 $2')
    .replace(/(\d)(\p{L})/gu, '$1 $2')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
}

function unitNumberFromToken(token) {
  const text = String(token || '')
  if (/^\d+$/.test(text)) {
    const value = Number(text)
    return value >= 1 && value <= 200 ? value : null
  }
  return UNIT_NUMBER_WORDS.get(text) || null
}

function unitTitleTerms(title) {
  return [...new Set(unitMessageTokens(title)
    .filter((token) => token.length >= 3 && !UNIT_TITLE_STOP.has(token) && !/^\d+$/.test(token)))]
}

function unitTokenMatchesTerm(token, term) {
  if (token === term) return true
  if (term.length >= 4 && token.length >= 4 && (token.startsWith(term) || term.startsWith(token))) return true
  return false
}

function requestedUnit(tokens) {
  for (let i = 0; i < tokens.length; i += 1) {
    const kind = UNIT_KIND_WORDS.get(tokens[i])
    if (!kind) continue
    let number = null
    for (let j = i + 1; j < Math.min(tokens.length, i + 4) && !number; j += 1) {
      number = unitNumberFromToken(tokens[j])
    }
    for (let j = i - 1; j >= Math.max(0, i - 3) && !number; j -= 1) {
      number = unitNumberFromToken(tokens[j])
    }
    return { kind, number }
  }
  return { kind: null, number: null }
}

function matchUnitEntries(list, message) {
  const tokens = unitMessageTokens(message)
  if (!tokens.length) return []
  const request = requestedUnit(tokens)

  if (request.number) {
    const numeric = list.filter((entry) => {
      const titleTokens = unitMessageTokens(entry.title)
      const entryKind = titleTokens.map((token) => UNIT_KIND_WORDS.get(token)).find(Boolean) || null
      const entryNumber = titleTokens.map(unitNumberFromToken).find(Boolean) || null
      if (entryNumber !== request.number) return false
      if (!entryKind) return request.kind === 'section' && Number(entry.level ?? 0) === 0
      if (request.kind === 'lesson') return entryKind === 'lesson'
      return entryKind === 'section'
    })
    if (numeric.length) return numeric
  }

  const titled = list.filter((entry) => {
    const terms = unitTitleTerms(entry.title)
    if (!terms.length) return false
    const hits = terms.filter((term) => tokens.some((token) => unitTokenMatchesTerm(token, term))).length
    return hits === terms.length && (terms.length >= 2 || terms[0].length >= 4)
  })
  if (titled.length) return titled

  if (request.number && request.kind === 'section') {
    const tops = list
      .filter((entry) => Number(entry.level ?? 0) === 0)
      .sort((a, b) => Number(a.startPage) - Number(b.startPage))
    const numbered = tops.some((entry) => unitMessageTokens(entry.title).some((token) => unitNumberFromToken(token)))
    if (!numbered && tops.length >= request.number) return [tops[request.number - 1]]
  }
  return []
}

function inheritUnitEntries(list, inherited, requestedKind) {
  if (requestedKind === 'lesson') return inherited
  const out = []
  for (const entry of inherited) {
    const parent = list
      .filter((candidate) => Number(candidate.level ?? 0) === 0
        && Number(candidate.startPage) <= Number(entry.startPage)
        && Number(candidate.endPage) >= Number(entry.endPage))
      .sort((a, b) => (a.endPage - a.startPage) - (b.endPage - b.startPage))[0]
    out.push(parent || entry)
  }
  return out
}

function expandUnitEntries(list, matched) {
  const out = []
  const seen = new Set()
  const push = (entry) => {
    const key = `${entry.startPage}-${entry.endPage}-${entry.title}`
    if (seen.has(key)) return
    seen.add(key)
    out.push(entry)
  }
  for (const entry of matched) {
    push(entry)
    const entryLevel = Number(entry.level ?? 0)
    for (const candidate of list) {
      if (candidate === entry) continue
      if (entryLevel === 1 && Number(candidate.level ?? 0) === 0) continue
      const contained = Number(candidate.startPage) >= Number(entry.startPage)
        && Number(candidate.endPage) <= Number(entry.endPage)
      if (contained) push(candidate)
    }
  }
  return out.sort((a, b) => Number(a.startPage) - Number(b.startPage) || Number(a.level ?? 0) - Number(b.level ?? 0))
}

export function resolveUnitRequest(toc, message, previousMessage = '') {
  const list = (Array.isArray(toc) ? toc : [])
    .filter((entry) => entry && String(entry.title || '').trim()
      && Number.isFinite(Number(entry.startPage)) && Number(entry.startPage) >= 1)
    .map((entry) => ({
      ...entry,
      title: String(entry.title).trim(),
      startPage: Number(entry.startPage),
      endPage: Number.isFinite(Number(entry.endPage)) ? Number(entry.endPage) : Number(entry.startPage),
    }))
  if (!list.length) return []

  const direct = matchUnitEntries(list, message)
  if (direct.length) return expandUnitEntries(list, direct)

  const tokens = unitMessageTokens(message)
  const refersBack = tokens.some((token) => UNIT_REFERENT_WORDS.has(token))
    && tokens.some((token) => UNIT_KIND_WORDS.has(token))
  if (refersBack && String(previousMessage || '').trim()) {
    const inherited = matchUnitEntries(list, previousMessage)
    if (inherited.length) {
      const requestedKind = tokens.map((token) => UNIT_KIND_WORDS.get(token)).find(Boolean) || 'section'
      return expandUnitEntries(list, inheritUnitEntries(list, inherited, requestedKind))
    }
  }

  const request = requestedUnit(tokens)
  if (request.kind && !request.number) {
    const tops = list
      .filter((entry) => Number(entry.level ?? 0) === 0)
      .sort((a, b) => Number(a.startPage) - Number(b.startPage))
    const pool = tops.length ? tops : list
    return pool.length === 1 ? expandUnitEntries(list, pool) : pool
  }
  return []
}

const META_TRANSFORM_PATTERN = /(conclusion|conclude|summary|summarize|summarise|shorter|shorten|brief|simplify|key points|takeaway|not (?:an )?explanation|instead of (?:an? )?explanation|just the (?:answer|result)|tl;?dr|خلاصه|ملخص|لخص|اختصر|مختصر|اقصر|ابسط|النقاط|اهم النقاط|مش شرح|بدل الشرح|مش تفسير|النتيجه|نتيجه|باختصار)/i

export const META_TRANSFORM_WORDS = new Set([
  'conclusion', 'conclude', 'summary', 'summarize', 'summarise', 'shorter', 'shorten', 'brief',
  'simplify', 'key', 'points', 'takeaway', 'tl', 'dr', 'explanation', 'explain', 'answer',
  'result', 'told', 'said', 'say', 'not', 'just', 'only', 'again', 'more', 'less', 'above',
  'previous', 'same', 'write', 'make', 'put', 'give',
  'خلاصه', 'ملخص', 'لخص', 'اختصر', 'مختصر', 'اقصر', 'ابسط', 'النقاط', 'اهم', 'الشرح',
  'النتيجه', 'نتايج', 'باختصار',
])

const META_STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'of', 'to', 'in', 'on', 'at', 'for', 'from', 'by', 'with',
  'about', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'do', 'does', 'did', 'have', 'has',
  'had', 'can', 'could', 'would', 'should', 'will', 'i', 'me', 'my', 'we', 'our', 'you', 'your',
  'he', 'she', 'it', 'they', 'them', 'this', 'that', 'these', 'those', 'what', 'which', 'who',
  'when', 'where', 'why', 'how', 'please', 'tell', 'show',
  'في', 'من', 'على', 'عن', 'الى', 'مع', 'هو', 'هي', 'هم', 'انا', 'انت', 'هذا', 'هذه', 'ذلك',
  'التي', 'الذي', 'ما', 'ماذا', 'لماذا', 'كيف', 'اين', 'هل', 'و', 'او', 'ثم', 'لكن', 'كل', 'بعض',
  'اي', 'ان', 'كان', 'كانت', 'لي', 'لنا', 'لك', 'لكم', 'منه', 'منها', 'فيه', 'فيها',
])

function metaTopicTokens(text) {
  return (normalizeArabic(text).match(/[\p{L}\p{N}]+/gu) || [])
    .filter((token) => !/^[0-9]+$/.test(token) && !META_TRANSFORM_WORDS.has(token) && !META_STOPWORDS.has(token))
}

export function metaTransformAddsNewTopic(message, previousText = '') {
  const previous = new Set(metaTopicTokens(previousText))
  return metaTopicTokens(message).some((token) => token.length >= 3 && !previous.has(token))
}

export function stripMetaTransformWords(message) {
  return (normalizeArabic(message).match(/[\p{L}\p{N}]+/gu) || [])
    .filter((token) => !META_TRANSFORM_WORDS.has(token))
    .join(' ')
}

export function isMetaTransformRequest(message) {
  return META_TRANSFORM_PATTERN.test(normalizeArabic(message))
}

function fingerprintTitle(title) {
  const stop = new Set(['the', 'and', 'for', 'that', 'this', 'with', 'from', 'have', 'are', 'was', 'not', 'you', 'your', 'what', 'which', 'when', 'where', 'unit', 'chapter', 'part', 'section', 'lesson'])
  return [...new Set(String(title || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(/\s+/)
    .filter((word) => word.length >= 4 && !stop.has(word)))]
}

function alignContentsTargets(entries, pages, total) {
  if (entries.length < 2 || !pages.length) return entries
  const normalized = pages.map((page) => ({
    pageNumber: Number(page.pageNumber) || 0,
    text: String(page.text || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\s+/g, ' '),
  })).filter((page) => page.pageNumber > 0)
  if (!normalized.length) return entries
  const deltas = []
  for (const entry of entries.slice(0, 30)) {
    const words = fingerprintTitle(entry.title)
    if (words.length < 2) continue
    let best = null
    for (const page of normalized) {
      if (page.pageNumber < entry.target - 5 || page.pageNumber > entry.target + 15) continue
      const hits = words.filter((word) => page.text.includes(word) || page.text.includes(word.slice(0, Math.max(4, word.length - 2)))).length
      const score = hits / words.length
      if (!best || score > best.score) best = { page: page.pageNumber, score }
    }
    if (best && best.score >= 0.6) deltas.push(best.page - entry.target)
  }
  if (deltas.length < 2) return entries
  const counts = new Map()
  for (const delta of deltas) counts.set(delta, (counts.get(delta) || 0) + 1)
  const [mode, support] = [...counts.entries()].sort((a, b) => b[1] - a[1] || Math.abs(a[0]) - Math.abs(b[0]))[0]
  if (support < Math.max(2, Math.ceil(deltas.length * 0.6))) return entries
  if (!mode) return entries
  return entries.map((entry) => ({ ...entry, target: entry.target + mode }))
}

function longestIncreasingTargets(entries) {
  if (entries.length < 2) return entries
  const best = entries.map(() => 1)
  const prev = entries.map(() => -1)
  for (let i = 0; i < entries.length; i += 1) {
    for (let j = 0; j < i; j += 1) {
      if (entries[j].target < entries[i].target && best[j] + 1 > best[i]) {
        best[i] = best[j] + 1
        prev[i] = j
      }
    }
  }
  let index = 0
  for (let i = 1; i < best.length; i += 1) if (best[i] > best[index]) index = i
  const out = []
  while (index >= 0) {
    out.push(entries[index])
    index = prev[index]
  }
  return out.reverse()
}

export function parseContentsStructure(pages, pageCount = 0) {
  const total = Number(pageCount) || (Array.isArray(pages) ? pages.length : 0)
  if (!Array.isArray(pages) || !pages.length) return { toc: [], contentsPage: null }
  const ordered = [...pages].sort((a, b) => Number(a.pageNumber) - Number(b.pageNumber))
  const raw = []
  const contentsPages = new Set()
  for (const page of ordered) {
    const number = Number(page.pageNumber) || 0
    if (!number) continue
    const text = String(page.text || '')
    const earlyPage = number <= 20
    const tocLike = page.pageKind === 'toc' || /(?:table of contents|\bcontents\b|المحتويات|الفهرس|فهرس)/i.test(text.slice(0, 500))
    if (!earlyPage && !tocLike) continue
    const pageCandidates = []
    for (const line of text.split(/\r?\n/)) {
      const compact = String(line).replace(/\s+/g, ' ').trim()
      if (!compact || compact.length > 160) continue
      const match = /^(.*?)\s+(\d{1,4})\s*$/.exec(compact)
      if (!match) continue
      const dotted = /[.·…]{2,}\s*\d{1,4}\s*$/.test(compact)
      const title = match[1]
        .replace(/^[\s\d.)\-•·|]+/, '')
        .replace(/[\s.·…•_\-–—:;]+$/, '')
        .replace(/\s+/g, ' ')
        .trim()
      const target = Number(match[2])
      if (!Number.isFinite(target) || target < 1) continue
      if (total && target > total + 60) continue
      if (!isPlausibleTitle(title)) continue
      if (!/[\p{L}]{2}/u.test(title)) continue
      if (!dotted && /[.!?]$/.test(title)) continue
      pageCandidates.push({ title, target, page: number, order: raw.length + pageCandidates.length, dotted })
    }
    const strongPage = page.pageKind === 'toc' || tocLike || pageCandidates.some((entry) => entry.dotted)
    if (pageCandidates.length >= 2) contentsPages.add(number)
    if (pageCandidates.length >= 2 || (strongPage && pageCandidates.length === 1)) raw.push(...pageCandidates)
  }
  if (!raw.length) return { toc: [], contentsPage: null }
  const byTarget = new Map()
  for (const entry of raw) {
    const existing = byTarget.get(entry.target)
    if (!existing) { byTarget.set(entry.target, entry); continue }
    const score = (candidate) => (candidate.title.match(/[\p{L}\p{N}]/gu) || []).length + Math.min(candidate.title.length, 60) / 100
    if (score(entry) > score(existing)) byTarget.set(entry.target, entry)
  }
  let kept = [...byTarget.values()].sort((a, b) => a.order - b.order)
  kept = longestIncreasingTargets(kept)
  kept = alignContentsTargets(kept, ordered, total)
  kept = kept
    .map((entry) => ({ ...entry, target: Math.max(1, Math.min(total || entry.target, Math.round(entry.target))) }))
    .filter((entry, index, list) => index === 0 || entry.target > list[index - 1].target)
  if (kept.length < 2 && !(kept.length === 1 && total <= 40)) return { toc: [], contentsPage: null }
  if (kept.length > 400) kept = kept.slice(0, 400)
  const unitLike = (title) => /^(unit|chapter|part|section|book|الوحدة|الفصل|الباب)\b/i.test(String(title || '').trim())
  const hasUnits = kept.some((entry) => unitLike(entry.title))
  const entries = kept.map((entry) => ({ ...entry, level: hasUnits && unitLike(entry.title) ? 0 : 0 }))
  if (hasUnits) {
    for (const entry of entries) if (!unitLike(entry.title)) entry.level = 1
  }
  const toc = entries.map((entry, index) => {
    const nextTop = entries.slice(index + 1).find((candidate) => candidate.level === 0)
    const topEnd = nextTop ? nextTop.target - 1 : (total || entries[entries.length - 1].target)
    let endPage = topEnd
    if (entry.level === 1) {
      const host = [...entries.slice(0, index)].reverse().find((candidate) => candidate.level === 0)
      const next = entries[index + 1]
      endPage = Math.min(next ? next.target - 1 : topEnd, topEnd)
      if (host && endPage < entry.target) endPage = entry.target
    }
    return {
      title: entry.title,
      level: entry.level,
      startPage: entry.target,
      endPage: Math.max(entry.target, Math.min(endPage, total || endPage)),
    }
  }).filter((entry) => entry.endPage >= entry.startPage)
  return {
    toc,
    contentsPage: contentsPages.size ? Math.min(...contentsPages) : kept[0].page,
  }
}

export async function ingestSource(filePathOnDisk, options = {}) {
  const stat = await fs.stat(filePathOnDisk)
  if (!stat.isFile()) throw new Error('The selected source is not a file.')
  const buffer = await fs.readFile(filePathOnDisk)
  const hash = contentHashOf(buffer)
  const name = path.basename(filePathOnDisk)
  const ext = path.extname(name).toLowerCase()

  for (const meta of await listSources()) {
    if (meta.hash === hash) {
      const missing = await pagesNeedingOcr(meta.id).catch(() => [])
      if (Array.isArray(missing) && missing.length) ocrSource(meta.id).catch(() => {})
      return { meta, duplicate: true }
    }
  }

  const id = crypto.randomUUID()
  const timestamp = new Date().toISOString()
  const meta = {
    id,
    hash,
    name,
    filename: name,
    path: filePathOnDisk,
    ext,
    kind: ext === '.pdf' ? 'pdf' : ext === '.txt' ? 'text' : 'other',
    sizeBytes: stat.size,
    createdAt: timestamp,
    updatedAt: timestamp,
    ready: false,
    pageCount: 0,
    chunkCount: 0,
    status: 'processing',
  }
  await writeJsonAtomic(metaFile(id), meta)

  if (ext !== '.pdf' && ext !== '.txt') {
    meta.status = 'unsupported'
    meta.statusMessage = 'Only PDF and text files can be read right now.'
    await writeJsonAtomic(metaFile(id), meta)
    return { meta, duplicate: false }
  }

  try {
  if (ext === '.txt') {
    let text
    if (buffer[0] === 0xff && buffer[1] === 0xfe) text = new TextDecoder('utf-16le').decode(buffer)
    else if (buffer[0] === 0xfe && buffer[1] === 0xff) text = new TextDecoder('utf-16be').decode(buffer)
    else text = buffer.toString('utf8').replace(/^﻿/, '')
    const page = { pageNumber: 1, text, extractionMethod: 'text-layer', reviewStatus: 'unreviewed', needsOcr: false }
    await writeJsonAtomic(pageFile(id, 1), page)
    meta.pageCount = 1
  } else {
    let lastEmit = 0
    const result = await extractPdf(filePathOnDisk, ({ processed, total }) => {
      const now = Date.now()
      if (now - lastEmit > 250 || processed === total) {
        lastEmit = now
        meta.pageCount = total
        options.onProgress?.({ sourceId: id, processed, total })
      }
    })
    for (const page of result.pages) {
      await writeJsonAtomic(pageFile(id, page.pageNumber), page)
    }
    meta.pageCount = result.pageCount
    meta.textPages = result.textPages
  }
  await writeJsonAtomic(metaFile(id), meta)

  const unread = await pagesNeedingOcr(id)
  if (unread.length) {
    try {
      await ocrSource(id, {
        priority: true,
        onProgress: (progress) => options.onProgress?.({ sourceId: id, phase: 'ocr', ...progress }),
      })
    } catch (error) {
      if (!meta.textPages) throw error
      options.onProgress?.({ sourceId: id, phase: 'ocr', error: String(error?.message || error) })
    }
    const stillUnread = await pagesNeedingOcr(id)
    if (stillUnread.length && stillUnread.length >= (meta.pageCount || stillUnread.length)) {
      await fs.rm(sourceDir(id), { recursive: true, force: true }).catch(() => {})
      throw new Error(`This PDF could not be read completely (${stillUnread.length} of ${meta.pageCount} pages were not read). It was not added.`)
    }
  }

  const built = await reindex(id)
  const stored = await readJson(metaFile(id), meta)
  stored.status = 'ready'
  stored.ready = true
  stored.updatedAt = new Date().toISOString()
  await writeJsonAtomic(metaFile(id), stored)
  return { meta: stored, duplicate: false, ...built }
  } catch (error) {
    try {
      const failed = await readJson(metaFile(id), null)
      if (failed?.id) {
        failed.status = 'failed'
        failed.statusMessage = String(error?.message || error).slice(0, 300)
        failed.updatedAt = new Date().toISOString()
        await writeJsonAtomic(metaFile(id), failed)
      }
    } catch {  }
    throw error
  }
}

const OCR_STATE = new Map()

async function renderWithPoppler(filePathOnDisk, pageNumber, scale = 1.5, signal = undefined) {
  const prefix = path.join(os.tmpdir(), `locy-ocr-${process.pid}-${crypto.randomBytes(6).toString('hex')}`)
  const output = `${prefix}.png`
  const dpi = String(Math.max(96, Math.round(96 * scale)))
  try {
    await execFileAsync(pdftoppmBin(), [
      '-f', String(pageNumber), '-l', String(pageNumber), '-r', dpi,
      '-png', '-singlefile', filePathOnDisk, prefix,
    ], { windowsHide: true, timeout: 90_000, maxBuffer: 1024 * 1024, signal })
    return await fs.readFile(output)
  } finally {
    await fs.rm(output, { force: true }).catch(() => {})
  }
}

async function embeddedPageImage(doc, pageNumber) {
  const pdfjs = await loadPdfjs()
  const { OPS } = pdfjs
  const page = await doc.getPage(pageNumber)
  try {
    const ops = await page.getOperatorList()
    let best = null
    for (let index = 0; index < ops.fnArray.length; index += 1) {
      const fn = ops.fnArray[index]
      const args = ops.argsArray[index] || []
      let img = null
      if (fn === OPS.paintImageXObject && args[0]) {
        img = await new Promise((resolve) => {
          const timer = setTimeout(() => resolve(null), 8000)
          try {
            page.objs.get(args[0], (value) => { clearTimeout(timer); resolve(value || null) })
          } catch { clearTimeout(timer); resolve(null) }
        })
      } else if (fn === OPS.paintInlineImageXObject) {
        img = args[0]
      }
      if (!img?.width || !img?.height || !img?.data) continue
      if (!best || img.width * img.height > best.width * best.height) best = img
    }
    return best
  } finally {
    page.cleanup()
  }
}

const MAX_OCR_SIDE = 2600

async function imageToPng(img) {
  const { createCanvas } = await import('@napi-rs/canvas')
  const scale = Math.min(1, MAX_OCR_SIDE / Math.max(img.width, img.height))
  const width = Math.max(1, Math.round(img.width * scale))
  const height = Math.max(1, Math.round(img.height * scale))
  const canvas = createCanvas(width, height)
  const ctx = canvas.getContext('2d')
  const out = ctx.createImageData(width, height)
  const src = img.data
  const kind = img.kind
  const rowBytes = kind === 2 ? img.width * 3 : kind === 3 ? img.width * 4 : Math.ceil(img.width / 8)
  for (let y = 0; y < height; y += 1) {
    const sy = Math.min(img.height - 1, Math.floor(y / scale))
    for (let x = 0; x < width; x += 1) {
      const sx = Math.min(img.width - 1, Math.floor(x / scale))
      const j = (y * width + x) * 4
      if (kind === 2) {
        const i = sy * rowBytes + sx * 3
        out.data[j] = src[i]
        out.data[j + 1] = src[i + 1]
        out.data[j + 2] = src[i + 2]
        out.data[j + 3] = 255
      } else if (kind === 3) {
        const i = sy * rowBytes + sx * 4
        out.data[j] = src[i]
        out.data[j + 1] = src[i + 1]
        out.data[j + 2] = src[i + 2]
        out.data[j + 3] = 255
      } else {
        const bit = (src[sy * rowBytes + (sx >> 3)] >> (7 - (sx & 7))) & 1
        const value = bit ? 0 : 255
        out.data[j] = value
        out.data[j + 1] = value
        out.data[j + 2] = value
        out.data[j + 3] = 255
      }
    }
  }
  ctx.putImageData(out, 0, 0)
  return canvas.toBuffer('image/png')
}

async function inkFractionOfPng(png) {
  const { loadImage, createCanvas } = await import('@napi-rs/canvas')
  const img = await loadImage(png)
  const canvas = createCanvas(img.width, img.height)
  const ctx = canvas.getContext('2d')
  ctx.drawImage(img, 0, 0)
  const { data } = ctx.getImageData(0, 0, img.width, img.height)
  const pixels = data.length / 4
  const step = Math.max(1, Math.floor(pixels / 400_000))
  let dark = 0
  let counted = 0
  for (let p = 0; p < pixels; p += step) {
    const i = p * 4
    const lum = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114
    if (lum < 245) dark += 1
    counted += 1
  }
  return counted ? dark / counted : 0
}

async function readPageForOcr(filePathOnDisk, pageNumber, scale = 1.5, getDoc = null, signal = undefined) {
  try {
    const png = await renderWithPoppler(filePathOnDisk, pageNumber, scale, signal)
    return { png, ink: await inkFractionOfPng(png) }
  } catch (error) {
    if (signal?.aborted) throw error
    const doc = getDoc ? await getDoc() : await openPdf(filePathOnDisk)
    try {
      const img = await embeddedPageImage(doc, pageNumber)
      if (!img) throw new Error('This page has no readable picture or text.')
      const png = await imageToPng(img)
      return { png, ink: await inkFractionOfPng(png) }
    } finally {
      if (!getDoc) doc.destroy?.()
    }
  }
}

async function readPageTextLayer(filePathOnDisk, pageNumber, pageCount, getDoc = null) {
  const doc = getDoc ? await getDoc() : await openPdf(filePathOnDisk)
  try {
    return await extractPdfPage(doc, pageNumber, pageCount || doc.numPages || pageNumber)
  } finally {
    if (!getDoc) doc.destroy?.()
  }
}

 async function openPdf(filePathOnDisk) {
  const pdfjs = await loadPdfjs()
  const buffer = await fs.readFile(filePathOnDisk)
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer), useSystemFonts: true, isEvalSupported: false, standardFontDataUrl: standardFontsDir(), wasmUrl: wasmDir(),
  })
  const doc = await loadingTask.promise
  if (typeof doc.destroy !== 'function') doc.destroy = () => loadingTask.destroy()
  return doc
}

const OCR_LANGS = ['eng', 'ara']

function tessdataDir() {
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, 'tessdata') : '',
    path.resolve(moduleDir, '..', '..', 'vendor', 'tessdata'),
  ].filter(Boolean)
  return candidates.find((dir) => existsSync(path.join(dir, 'eng.traineddata'))) || candidates[0] || ''
}

function seedOcrCache(cacheDir) {
  try {
    for (const lang of OCR_LANGS) {
      const src = tessdataSources(lang).find((file) => existsSync(file))
      if (!src) continue
      const dst = path.join(cacheDir, `${lang}.traineddata`)
      let dstSize = -1
      try { dstSize = statSync(dst).size } catch {  }
      if (dstSize !== statSync(src).size) copyFileSync(src, dst)
    }
  } catch {  }
}

function findNativeTesseract() {
  if (process.env.LOCY_DISABLE_NATIVE_OCR === '1') return ''
  const candidates = [
    process.env.LOCY_TESSERACT || '',
    process.resourcesPath ? path.join(process.resourcesPath, 'tesseract-bin', 'tesseract.exe') : '',
    path.resolve(moduleDir, '..', '..', 'vendor', 'tesseract-bin', 'tesseract.exe'),
    'C:\\Program Files\\Tesseract-OCR\\tesseract.exe',
    'C:\\Program Files (x86)\\Tesseract-OCR\\tesseract.exe',
    'tesseract',
  ].filter(Boolean)
  return candidates.find((bin) => !bin.includes('\\') || existsSync(bin)) || ''
}

export async function ocrEngineStatus() {
  const out = {}
  out.nativeTesseract = findNativeTesseract() || null
  out.pdftoppm = pdftoppmBin() || null
  out.tessdataDir = tessdataDir() || null
  const langs = installedLangs()
  out.langs = langs
  const workerScript = tesseractWorkerPath()
  out.workerScript = workerScript || null
  const coreDir = workerScript
    ? path.resolve(path.dirname(workerScript), '..', '..', '..', '..', 'tesseract.js-core')
    : null
  out.coreDir = coreDir && existsSync(coreDir) ? coreDir : null
  const pkg = (name) => {
    try {
      const p = path.resolve(moduleDir, '..', '..', 'node_modules', name, 'package.json')
      return existsSync(p) ? p : null
    } catch { return null }
  }
  out.tesseractJs = pkg('tesseract.js')
  out.tesseractCore = out.coreDir ? path.join(out.coreDir, 'package.json') : pkg('tesseract.js-core')
  out.canvas = pkg('@napi-rs/canvas')
  out.pdfjs = pkg('pdfjs-dist')
  const cloudOcr = cloudAvailable()
  out.cloudOcr = cloudOcr
  const hasNative = Boolean(out.nativeTesseract && langs.length)
  const hasWasm = Boolean(out.workerScript && out.coreDir && langs.length)
  out.primaryEngine = cloudOcr ? 'cloud' : hasNative ? 'tesseract-native' : hasWasm ? 'tesseract-wasm' : null
  out.ok = Boolean(out.pdfjs && (hasNative || hasWasm || cloudOcr))
  out.missing = []
  if (!hasNative && !hasWasm && !cloudOcr) out.missing.push('tesseract engine')
  if (!langs.length) out.missing.push('language data (none)')
  if (!out.tesseractJs && !hasNative) out.missing.push('tesseract.js package')
  if (!out.pdfjs) out.missing.push('pdfjs-dist')
  return out
}

 async function ensureOcrEngine() {
  const status = await ocrEngineStatus()
  if (!status.ok) {
    throw new Error(`The OCR engine is incomplete on this install (missing: ${status.missing.join(', ') || 'unknown'}). Reinstall LOCY.`)
  }
  return status
}

function pdftoppmBin() {
  const candidates = [
    process.env.LOCY_PDFTOPPM || '',
    process.resourcesPath ? path.join(process.resourcesPath, 'poppler-bin', 'pdftoppm.exe') : '',
    path.resolve(moduleDir, '..', '..', 'vendor', 'poppler-bin', 'pdftoppm.exe'),
    'pdftoppm',
  ].filter(Boolean)
  return candidates.find((bin) => !bin.includes('\\') || existsSync(bin)) || 'pdftoppm'
}

function tessdataSources(lang) {
  const installTessdata = 'C:\\Program Files\\Tesseract-OCR\\tessdata'
  const bundledBin = process.resourcesPath
    ? path.join(process.resourcesPath, 'tesseract-bin', 'tessdata')
    : path.resolve(moduleDir, '..', '..', 'vendor', 'tesseract-bin', 'tessdata')
  return [
    path.join(tessdataDir(), `${lang}.traineddata`),
    path.join(bundledBin, `${lang}.traineddata`),
    path.join(installTessdata, `${lang}.traineddata`),
  ].filter(Boolean)
}

function ensureNativeTessdata() {
  try {
    const mixed = ensureDir(filePath('cache', 'tessdata-mixed'))
    let copied = 0
    for (const lang of OCR_LANGS) {
      const src = tessdataSources(lang).find((file) => existsSync(file))
      if (!src) continue
      const dst = path.join(mixed, `${lang}.traineddata`)
      let dstSize = -1
      try { dstSize = statSync(dst).size } catch {  }
      if (dstSize !== statSync(src).size) copyFileSync(src, dst)
      copied += 1
    }
    return copied ? mixed : ''
  } catch { return '' }
}

function nativeLanguages(prefix) {
  if (!prefix) return []
  return OCR_LANGS.filter((lang) => existsSync(path.join(prefix, `${lang}.traineddata`)))
}

function installedLangs() {
  return OCR_LANGS.filter((lang) => tessdataSources(lang).some((file) => existsSync(file)))
}

export const CLOUD_OCR_CONCURRENCY = 2

export const CLOUD_OCR_RETRY = { delays: [2000, 6000, 18000], jitter: 2000, maxAttempts: 4 }

export function capacityRetryDelay(attempt, retryAfter = 0) {
  const delays = CLOUD_OCR_RETRY.delays
  const base = delays[Math.min(Math.max(0, attempt - 1), delays.length - 1)] || 0
  const retryAfterMs = Number(retryAfter) > 0 ? Number(retryAfter) * 1000 : 0
  return Math.max(base + Math.random() * CLOUD_OCR_RETRY.jitter, retryAfterMs)
}

function isCapacityError(error) {
  const status = Number(error?.status)
  if (status === 402 || status === 429) return true
  return /429|quota|capacity|too many requests/i.test(String(error?.message || ''))
}

async function pngToJpeg(png, quality = 82) {
  const { loadImage, createCanvas } = await import('@napi-rs/canvas')
  const img = await loadImage(png)
  const canvas = createCanvas(img.width, img.height)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, img.width, img.height)
  ctx.drawImage(img, 0, 0)
  return canvas.toBuffer('image/jpeg', quality)
}

async function ocrImageViaProxy(jpeg, { signal } = {}) {
  if (typeof cloudApi.cloudOcrImage !== 'function') throw new Error('The OCR service is not available.')
  const text = await abortable(withTimeout(
    cloudApi.cloudOcrImage(jpeg, { signal, filename: 'page.jpg' }),
    OCR_TIMEOUTS.router,
    'The OCR service took too long.',
  ), signal)
  return normalizeOcrText(text)
}

const VISION_OCR_PROMPT = 'Transcribe this book page exactly as it appears, in reading order. Keep the layout: the page title becomes a markdown heading (#), section headings become ##, tables stay as markdown tables, formulas inline. Do not add commentary, do not summarize, do not guess. If the page has no readable text, output exactly: [no text]'

let visionModelChoice = null
let chatVisionDisabled = false

async function requestVisionOcr(jpeg, model, signal) {
  if (!cloudAvailable()) throw new Error('Cloud key not configured.')
  if (typeof cloudApi.cloudVisionComplete !== 'function') throw new Error('Vision OCR is unavailable.')
  const dataUrl = `data:image/jpeg;base64,${jpeg.toString('base64')}`
  for (let attempt = 0; ; attempt += 1) {
    try {
      const text = await abortable(withTimeout(
        cloudApi.cloudVisionComplete({
          model,
          prompt: VISION_OCR_PROMPT,
          imageDataUrl: dataUrl,
          maxTokens: 4096,
          timeoutMs: OCR_TIMEOUTS.vision,
          signal,
        }),
        OCR_TIMEOUTS.vision,
        'The vision OCR call took too long.',
      ), signal)
      return String(text || '').replace(/ thinking[\s\S]*?<\/think>/gi, '').trim()
    } catch (error) {
      if (signal?.aborted) throw error
      if (isCapacityError(error)) throw error
      const status = Number(error?.status)
        || Number(/(?:error|failed|status)\s*\(?(\d{3})\)?/i.exec(String(error?.message || ''))?.[1])
        || 0
      if (status >= 500 && attempt < 4) {
        const waitMs = Number(error?.retryAfter) * 1000
          || Math.min(30_000, 4_000 * 2 ** attempt)
        await new Promise((resolve, reject) => {
          if (signal?.aborted) { reject(signal.reason || new Error('OCR canceled.')); return }
          const timer = setTimeout(resolve, Math.min(waitMs, 30_000))
          signal?.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason || new Error('OCR canceled.')) }, { once: true })
        })
        continue
      }
      throw error
    }
  }
}

function headingsFromMarkdown(text) {
  const headings = []
  let fenced = false
  for (const line of String(text || '').split(/\r?\n/)) {
    if (/^\s{0,3}(```|~~~)/.test(line)) {
      fenced = !fenced
      continue
    }
    if (fenced) continue
    const match = line.match(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/)
    if (match) headings.push(match[1].trim())
  }
  return headings.filter(Boolean)
}

async function ocrPageViaVision(jpeg, signal) {
  if (!cloudAvailable()) throw new Error('Cloud key not configured.')
  const chatModel = chatVisionDisabled ? '' : await resolveCloudModel().catch(() => '')
  const vlModel = await resolveVisionModel().catch(() => '')
  const candidates = []
  const push = (model, chat) => {
    if (!model || /^qwen3-vl-30b$/i.test(String(model))) return
    if (!candidates.some((candidate) => candidate.model === model)) candidates.push({ model, chat })
  }
  if (visionModelChoice) {
    push(visionModelChoice, visionModelChoice === chatModel)
    push(vlModel, false)
    push(chatModel, true)
  } else {
    push(chatModel, true)
    push(vlModel, false)
  }
  let lastError = null
  for (const candidate of candidates) {
    try {
      const text = await requestVisionOcr(jpeg, candidate.model, signal)
      visionModelChoice = candidate.model
      return { text, model: candidate.model }
    } catch (error) {
      lastError = error
      if (candidate.chat) chatVisionDisabled = true
      if (visionModelChoice === candidate.model) visionModelChoice = null
    }
  }
  throw lastError || new Error('Vision OCR is unavailable.')
}

function tesseractWorkerPath() {
  const candidates = [
    process.resourcesPath
      ? path.join(process.resourcesPath, 'app.asar.unpacked', 'node_modules', 'tesseract.js', 'src', 'worker-script', 'node', 'index.js')
      : '',
    path.resolve(moduleDir, '..', '..', 'node_modules', 'tesseract.js', 'src', 'worker-script', 'node', 'index.js'),
  ].filter(Boolean)
  return candidates.find((file) => existsSync(file)) || ''
}

function normalizeOcrText(text) {
  const lines = String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/\f/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
  const kept = []
  for (const line of lines) {
    if (!line && kept.at(-1) === '') continue
    kept.push(line)
  }
  return kept.join('\n').trim()
}

let ocrWorker = null
let ocrStarting = null
let ocrWorkerBroken = false
let ocrEpoch = 0
let recognizeLock = Promise.resolve()

const OCR_RECOGNIZE_TIMEOUT_MS = 150_000
const OCR_CREATE_TIMEOUT_MS = 90_000
const OCR_RENDER_TIMEOUT_MS = 90_000

export const OCR_TIMEOUTS = {
  vision: 240_000,
  router: 150_000,
}

function withTimeout(promise, ms, message) {
  let timer = null
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms)
    timer.unref?.()
  })
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}

function abortable(promise, signal) {
  if (!signal) return promise
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason || new Error('OCR canceled.'))
    if (signal.aborted) { onAbort(); return }
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => { signal.removeEventListener('abort', onAbort); resolve(value) },
      (error) => { signal.removeEventListener('abort', onAbort); reject(error) },
    )
  })
}

function dropOcrWorker() {
  ocrEpoch += 1
  const worker = ocrWorker
  ocrWorker = null
  ocrStarting = null
  ocrWorkerBroken = false
  recognizeLock = Promise.resolve()
  if (worker) {
    Promise.resolve()
      .then(() => worker.terminate())
      .catch(() => {})
  }
}

function resetOcrEngineState(error) {
  dropOcrWorker()
  ocrStarting = null
  ocrWorkerBroken = true
  if (error) console.error('LOCY OCR engine failed to start:', String(error?.message || error).slice(0, 300))
}

async function getLocalOcrWorker() {
  if (ocrWorker && !ocrWorkerBroken) return ocrWorker
  if (ocrWorkerBroken) dropOcrWorker()
  if (ocrStarting) return ocrStarting
  const epoch = ocrEpoch
  const starting = (async () => {
    let tess
    try {
      tess = await import('tesseract.js')
    } catch (importError) {
      resetOcrEngineState(importError)
      throw new Error(`The OCR engine could not start: ${String(importError?.message || importError).slice(0, 200)}`)
    }
    const cacheDir = ensureDir(filePath('cache', 'tessdata'))
    seedOcrCache(cacheDir)
    const workerLangs = nativeLanguages(cacheDir)
    const workerPath = tesseractWorkerPath()
    let worker
    try {
      worker = await withTimeout(
        tess.createWorker(workerLangs.length ? workerLangs : OCR_LANGS, 1, {
          ...(workerPath ? { workerPath } : {}),
          langPath: tessdataDir(),
          gzip: false,
          cachePath: cacheDir,
          logger: () => {},
          errorHandler: (error) => {
            ocrWorkerBroken = true
            console.error('LOCY OCR worker:', error?.message || error)
          },
        }),
        OCR_CREATE_TIMEOUT_MS,
        'The OCR engine took too long to start.',
      )
    } catch (createError) {
      resetOcrEngineState(createError)
      const detail = String(createError?.message || createError)
      if (/took too long/i.test(detail)) throw createError
      throw new Error(`The OCR engine could not start: ${detail.slice(0, 200)}`)
    }
    if (epoch !== ocrEpoch) {
      Promise.resolve().then(() => worker.terminate()).catch(() => {})
      throw new Error('The OCR engine was restarted.')
    }
    ocrWorker = worker
    return worker
  })()
  ocrStarting = starting
  try {
    return await starting
  } finally {
    if (ocrStarting === starting) ocrStarting = null
  }
}

async function recognizeLocally(png) {
  const worker = await getLocalOcrWorker()
  return withTimeout(
    worker.recognize(png),
    OCR_RECOGNIZE_TIMEOUT_MS,
    'The OCR engine stopped responding.',
  )
}

async function ocrImageLocally(png, shouldAbort) {
  const attempt = () => {
    const run = recognizeLock.then(() => recognizeLocally(png))
    recognizeLock = run.catch(() => {})
    return run
  }
  const normalize = (result) => {
    const text = normalizeOcrText(result?.data?.text || '')
    const confidence = Number(result?.data?.confidence)
    return { text, confidence: Number.isFinite(confidence) ? Math.round(confidence) : 0 }
  }
  try {
    return normalize(await attempt())
  } catch (error) {
    dropOcrWorker()
    if (shouldAbort?.()) throw error
    try {
      return normalize(await attempt())
    } catch (retryError) {
      dropOcrWorker()
      throw retryError
    }
  }
}

export function cancelOcr(sourceId) {
  const state = OCR_STATE.get(sourceId)
  if (!state) return
  state.cancel = true
  state.controller?.abort()
  state.abort?.(new Error('OCR canceled.'))
  if (activeOcrSource === sourceId) dropOcrWorker()
}

let ocrChain = Promise.resolve()
let activeOcrSource = null
let repairToken = 0

const OCR_JOBS = new Map()
const OCR_LISTENERS = new Map()

function attachOcrListeners(sourceId, options = {}) {
  if (typeof options.onProgress !== 'function' && typeof options.onPage !== 'function') return () => {}
  let listeners = OCR_LISTENERS.get(sourceId)
  if (!listeners) { listeners = new Set(); OCR_LISTENERS.set(sourceId, listeners) }
  const listener = { onProgress: options.onProgress, onPage: options.onPage }
  listeners.add(listener)
  return () => {
    const current = OCR_LISTENERS.get(sourceId)
    if (!current) return
    current.delete(listener)
    if (!current.size) OCR_LISTENERS.delete(sourceId)
  }
}

function cancelRepair() {
  repairToken += 1
  if (activeOcrSource) cancelOcr(activeOcrSource)
}

function trackOcrJob(sourceId, job, detach, priority = false) {
  if (priority) job.ocrPriority = true
  OCR_JOBS.set(sourceId, job)
  const clear = () => {
    if (OCR_JOBS.get(sourceId) === job) OCR_JOBS.delete(sourceId)
    detach?.()
  }
  job.then(clear, clear)
  return job
}

export function ocrSource(sourceId, options = {}) {
  const detach = attachOcrListeners(sourceId, options)
  const existing = OCR_JOBS.get(sourceId)
  if (existing) {
    const dying = Boolean(OCR_STATE.get(sourceId)?.cancel)
    if (!options.priority || (existing.ocrPriority && !dying)) {
      const shared = existing.finally(detach)
      shared.catch(() => {})
      return shared
    }
    cancelRepair()
    cancelOcr(sourceId)
    const run = () => ocrSourceNow(sourceId, options)
    const job = existing.catch(() => {}).then(run, run)
    ocrChain = ocrChain.then(() => job.catch(() => {}), () => job.catch(() => {}))
    return trackOcrJob(sourceId, job, detach, true)
  }
  if (options.priority) cancelRepair()
  const run = () => ocrSourceNow(sourceId, options)
  const job = ocrChain.then(run, run)
  ocrChain = job.catch(() => {})
  return trackOcrJob(sourceId, job, detach, Boolean(options.priority))
}

async function ocrSourceNow(sourceId, { onProgress: callerProgress, onPage: callerPage, limit } = {}) {
  const fanOut = (kind, value) => {
    try {
      if (kind === 'onProgress') callerProgress?.(value)
      else callerPage?.(value)
    } catch {  }
    const listeners = OCR_LISTENERS.get(sourceId)
    if (!listeners) return
    for (const listener of [...listeners]) {
      try { listener[kind]?.(value) } catch {  }
    }
  }
  const onProgress = (value) => fanOut('onProgress', value)
  const onPage = (value) => fanOut('onPage', value)
  await ensureOcrEngine()
  const state = { cancel: false }
  OCR_STATE.set(sourceId, state)
  let rejectAbort = null
  const aborted = new Promise((_, reject) => { rejectAbort = reject })
  aborted.catch(() => {})
  state.abort = (error) => rejectAbort(error || new Error('OCR canceled.'))
  const controller = new AbortController()
  state.controller = controller
  const wait = (promise) => Promise.race([promise, aborted])

  activeOcrSource = sourceId
  let meta = null
  let pending = []
  let runTotal = 0
  let pdfDoc = null
  let pdfDocLoading = null
  let done = 0
  const countedPages = new Set()
  const countDone = (pageNumber) => {
    if (!countedPages.has(pageNumber)) { countedPages.add(pageNumber); done += 1 }
  }
  let canceled = false
  let jobError = null
  const failed = []
  try {
    meta = await readJson(metaFile(sourceId))
    if (!meta?.id) throw new Error('Source not found.')
    if (!meta.path) throw new Error('The original file is no longer available.')
    if (state.cancel) {
      canceled = true
      return { processed: 0, total: 0, failed, canceled: true, pagesToProcess: 0 }
    }
    const getDoc = async () => {
      if (pdfDoc) return pdfDoc
      if (!pdfDocLoading) {
        pdfDocLoading = openPdf(meta.path).catch((error) => {
          pdfDocLoading = null
          throw error
        })
      }
      pdfDoc = await pdfDocLoading
      return pdfDoc
    }
    pending = await pagesNeedingOcr(sourceId)
    if (Number.isFinite(limit) && limit > 0) pending = pending.slice(0, Math.floor(limit))
    runTotal = pending.length
    if (!pending.length) {
      if (meta.ocrPending !== 0 || meta.ocrDone !== true) {
        meta.ocrPending = 0
        meta.ocrDone = true
        meta.updatedAt = new Date().toISOString()
        await writeJsonAtomic(metaFile(sourceId), meta).catch(() => {})
      }
      return { processed: 0, total: 0, failed, pagesToProcess: 0 }
    }

    const cloudOcr = cloudAvailable()
    const nativeBin = cloudOcr ? '' : findNativeTesseract()
    const nativePrefix = nativeBin ? ensureNativeTessdata() : ''
    const nativeLangs = nativeLanguages(nativePrefix)
    if (nativeBin && nativeLangs.length && pending.length && !state.cancel) {
      let nativeDir = null
      const rendered = new Map()
      try {
        nativeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'locy-ocr-native-'))
        await execFileAsync(pdftoppmBin(), [
          '-jpeg', '-jpegopt', 'quality=85', '-r', '170',
          '-f', String(Math.min(...pending)), '-l', String(Math.max(...pending)),
          meta.path, path.join(nativeDir, 'p'),
        ], { windowsHide: true, timeout: 900_000, maxBuffer: 4 * 1024 * 1024, signal: controller.signal })
        for (const file of await fs.readdir(nativeDir)) {
          const match = file.match(/(\d+)\.(?:jpg|jpeg|png)$/i)
          if (match) rendered.set(Number(match[1]), path.join(nativeDir, file))
        }
      } catch { rendered.clear() }
      try {
        const nativePending = [...pending]
        let cursor = 0
        const processNativePage = async (pageNumber) => {
          if (state.cancel) return
          let imgPath = rendered.get(pageNumber) || ''
          let ink = 0
          try {
            if (imgPath) {
              ink = await inkFractionOfPng(await fs.readFile(imgPath))
            } else {
              const renderedPage = await wait(withTimeout(
                readPageForOcr(meta.path, pageNumber, 1.75, getDoc, controller.signal),
                OCR_RENDER_TIMEOUT_MS,
                `Page ${pageNumber} took too long to render.`,
              ))
              ink = renderedPage.ink
              imgPath = path.join(nativeDir, `page-${pageNumber}.png`)
              await fs.writeFile(imgPath, renderedPage.png)
            }
          } catch (error) {
            console.warn(`LOCY OCR render page ${pageNumber}:`, String(error?.message || error).slice(0, 160))
            return
          }
          if (state.cancel) return
          if (ink < 0.004) {
            const page = {
              pageNumber, text: '', extractionMethod: 'blank', reviewStatus: 'unreviewed',
              needsOcr: false, blank: true, ocrAttempted: true, pageKind: 'blank',
            }
            await writeJsonAtomic(pageFile(sourceId, pageNumber), page).catch(() => {})
            onPage?.(page)
            countDone(pageNumber)
            onProgress?.({ sourceId, processed: done, total: runTotal, pageNumber, pageCount: meta.pageCount })
            return
          }
          let text = ''
          const runTesseract = async (langs) => {
            const { stdout } = await execFileAsync(nativeBin, [imgPath, 'stdout', '-l', langs, '--oem', '1'], {
              windowsHide: true,
              timeout: 180_000,
              maxBuffer: 16 * 1024 * 1024,
              signal: controller.signal,
              env: { ...process.env, TESSDATA_PREFIX: nativePrefix, OMP_THREAD_LIMIT: '1' },
            })
            return normalizeOcrText(stdout)
          }
          try {
            text = await runTesseract(nativeLangs.join('+'))
          } catch (error) {
            console.warn(`LOCY OCR native page ${pageNumber}:`, String(error?.message || error).slice(0, 160))
          }
          if (text.length < 12 && nativeLangs.length > 1) {
            for (const lang of nativeLangs) {
              try {
                const single = await runTesseract(lang)
                if (single.length > text.length) text = single
                if (text.length >= 12) break
              } catch (error) {
                console.warn(`LOCY OCR native ${lang} page ${pageNumber}:`, String(error?.message || error).slice(0, 160))
              }
            }
          }
          if (state.cancel) return
          const needsOcr = text.length < 12
          const page = {
            pageNumber,
            text,
            extractionMethod: text ? 'ocr-tesseract' : 'none',
            reviewStatus: 'unreviewed',
            needsOcr,
            ocrAttempted: !needsOcr,
            confidence: 0,
            pageKind: needsOcr ? 'scanned' : classifyPageKind(text, pageNumber, meta.pageCount || pageNumber),
          }
          try {
            await writeJsonAtomic(pageFile(sourceId, pageNumber), page)
          } catch (error) {
            console.warn(`LOCY OCR save page ${pageNumber}:`, String(error?.message || error).slice(0, 160))
            return
          }
          onPage?.(page)
          countDone(pageNumber)
          onProgress?.({ sourceId, processed: done, total: runTotal, pageNumber, pageCount: meta.pageCount })
        }
        const workerCount = Math.min(2, nativePending.length)
        await Promise.all(Array.from({ length: workerCount }, async () => {
          while (!state.cancel) {
            const index = cursor++
            if (index >= nativePending.length) return
            await processNativePage(nativePending[index])
          }
        }))
      } finally {
        if (nativeDir) await fs.rm(nativeDir, { recursive: true, force: true }).catch(() => {})
      }
      if (state.cancel) canceled = true
      else pending = await pagesNeedingOcr(sourceId)
    }

    if (cloudOcr && pending.length && !state.cancel) {
      let cloudErrorLogged = false
      const capacityAttempts = new Map()
      const retryAt = new Map()
      const cloudPending = [...pending]
      const processCloudPage = async (pageNumber) => {
        if (state.cancel) return
        let png = null
        let ink = 0
        try {
          const rendered = await wait(withTimeout(
            readPageForOcr(meta.path, pageNumber, 1.5, getDoc, controller.signal),
            OCR_RENDER_TIMEOUT_MS,
            `Page ${pageNumber} took too long to render.`,
          ))
          png = rendered.png
          ink = rendered.ink
        } catch (error) {
          console.warn(`LOCY OCR cloud render page ${pageNumber}:`, String(error?.message || error).slice(0, 160))
          return
        }
        if (state.cancel) return
        if (ink < 0.004) {
          const page = {
            pageNumber, text: '', extractionMethod: 'blank', reviewStatus: 'unreviewed',
            needsOcr: false, blank: true, ocrAttempted: true, pageKind: 'blank',
          }
          await writeJsonAtomic(pageFile(sourceId, pageNumber), page).catch(() => {})
          onPage?.(page)
          countDone(pageNumber)
          onProgress?.({ sourceId, processed: done, total: runTotal, pageNumber, pageCount: meta.pageCount })
          return
        }
        let text = ''
        let method = ''
        let ocrModel = ''
        let capacityHit = false
        let capacityRetryAfter = 0
        const noteCapacity = (error) => {
          if (!isCapacityError(error)) return
          capacityHit = true
          const after = Number(error?.retryAfter) || Number(error?.retryAfterMs) / 1000 || 0
          if (after > capacityRetryAfter) capacityRetryAfter = after
        }
        const jpeg = await pngToJpeg(png, 82).catch(() => null)
        if (jpeg) {
          try {
            const fromVision = await ocrPageViaVision(jpeg, controller.signal)
            if (fromVision.text.length >= 12) {
              text = fromVision.text
              method = 'ocr-qwen'
              ocrModel = fromVision.model
            }
          } catch (error) {
            noteCapacity(error)
            if (!cloudErrorLogged) {
              cloudErrorLogged = true
              console.error('LOCY OCR vision:', String(error?.message || error).slice(0, 160))
            }
          }
          if (text.length < 12) {
            try {
              try {
                text = await ocrImageViaProxy(jpeg, { signal: controller.signal })
              } catch (error) {
                if (!String(error?.message || error).includes('(413)')) throw error
                text = await ocrImageViaProxy(await pngToJpeg(png, 55), { signal: controller.signal })
              }
              if (text.length >= 12) method = 'ocr-cloud'
            } catch (error) {
              noteCapacity(error)
              if (!cloudErrorLogged) {
                cloudErrorLogged = true
                console.error('LOCY OCR cloud:', String(error?.message || error).slice(0, 160))
              }
            }
          }
        }
        if (state.cancel) return
        if (!method || text.length < 12) {
          if (capacityHit) {
            const attempt = (capacityAttempts.get(pageNumber) || 0) + 1
            capacityAttempts.set(pageNumber, attempt)
            if (attempt < CLOUD_OCR_RETRY.maxAttempts) {
              retryAt.set(pageNumber, Date.now() + capacityRetryDelay(attempt, capacityRetryAfter))
              cloudPending.push(pageNumber)
              return
            }
          }
          return
        }
        const page = {
          pageNumber,
          text,
          extractionMethod: method,
          reviewStatus: 'unreviewed',
          needsOcr: false,
          ocrAttempted: true,
          confidence: 0,
          pageKind: classifyPageKind(text, pageNumber, meta.pageCount || pageNumber),
        }
        if (ocrModel) page.ocrModel = ocrModel
        if (method === 'ocr-qwen') page.headings = headingsFromMarkdown(text)
        try {
          await writeJsonAtomic(pageFile(sourceId, pageNumber), page)
        } catch (error) {
          console.warn(`LOCY OCR cloud save page ${pageNumber}:`, String(error?.message || error).slice(0, 160))
          return
        }
        onPage?.(page)
        countDone(pageNumber)
        onProgress?.({ sourceId, processed: done, total: runTotal, pageNumber, pageCount: meta.pageCount })
      }
      const pause = (ms) => new Promise((resolve) => {
        if (state.cancel || ms <= 0) { resolve(); return }
        const done = () => {
          clearTimeout(timer)
          controller.signal.removeEventListener('abort', done)
          resolve()
        }
        const timer = setTimeout(done, ms)
        controller.signal.addEventListener('abort', done, { once: true })
      })
      const workerCount = Math.min(CLOUD_OCR_CONCURRENCY, cloudPending.length)
      await Promise.all(Array.from({ length: workerCount }, async () => {
        while (!state.cancel) {
          const pageNumber = cloudPending.shift()
          if (pageNumber === undefined) return
          const due = retryAt.get(pageNumber) || 0
          if (due > Date.now()) await pause(due - Date.now())
          if (state.cancel) return
          await processCloudPage(pageNumber)
        }
      }))
      if (state.cancel) canceled = true
      else pending = await pagesNeedingOcr(sourceId)
    }

    for (const pageNumber of pending) {
      if (state.cancel) { canceled = true; break }
      let png = null
      let ink = 0
      try {
        const rendered = await wait(withTimeout(
          readPageForOcr(meta.path, pageNumber, 2.0, getDoc, controller.signal),
          OCR_RENDER_TIMEOUT_MS,
          `Page ${pageNumber} took too long to render.`,
        ))
        png = rendered.png
        ink = rendered.ink
      } catch (error) {
        if (state.cancel) { canceled = true; break }
        const fallback = await wait(withTimeout(
          readPageTextLayer(meta.path, pageNumber, meta.pageCount || 0, getDoc),
          OCR_RENDER_TIMEOUT_MS,
          `Page ${pageNumber} took too long to read.`,
        )).catch(() => null)
        if (state.cancel) { canceled = true; break }
        if (fallback?.text) {
          try {
            await writeJsonAtomic(pageFile(sourceId, pageNumber), fallback)
          } catch {  }
          onPage?.(fallback)
          countDone(pageNumber)
          onProgress?.({ sourceId, processed: done, total: runTotal, pageNumber, pageCount: meta.pageCount })
          continue
        }
        failed.push({ pageNumber, error: String(error?.message || error).slice(0, 160) })
        console.error(`LOCY OCR page ${pageNumber}:`, failed.at(-1).error)
        onProgress?.({ sourceId, processed: done, total: runTotal, pageNumber, error: failed.at(-1).error })
        continue
      }
      if (state.cancel) { canceled = true; break }
      if (ink < 0.004) {
        const page = {
          pageNumber,
          text: '',
          extractionMethod: 'blank',
          reviewStatus: 'unreviewed',
          needsOcr: false,
          blank: true,
          ocrAttempted: true,
          pageKind: 'blank',
        }
        try {
          await writeJsonAtomic(pageFile(sourceId, pageNumber), page)
        } catch (error) {
          if (state.cancel) { canceled = true; break }
          failed.push({ pageNumber, error: String(error?.message || error).slice(0, 160) })
          onProgress?.({ sourceId, processed: done, total: runTotal, pageNumber, error: failed.at(-1).error })
          continue
        }
        onPage?.(page)
        countDone(pageNumber)
        onProgress?.({ sourceId, processed: done, total: runTotal, pageNumber, pageCount: meta.pageCount })
        continue
      }
      let text = ''
      let extractionMethod = 'none'
      let confidence = 0
      try {
        const recognized = await wait(ocrImageLocally(png, () => state.cancel))
        text = recognized.text
        confidence = recognized.confidence
        if (text) extractionMethod = 'ocr-tesseract'
      } catch (error) {
        if (state.cancel) { canceled = true; break }
        failed.push({ pageNumber, error: String(error?.message || error).slice(0, 160) })
        console.error(`LOCY OCR page ${pageNumber}:`, failed.at(-1).error)
        onProgress?.({ sourceId, processed: done, total: runTotal, pageNumber, error: failed.at(-1).error })
        continue
      }
      if (state.cancel) { canceled = true; break }
      const needsOcr = !text.trim()
      const page = {
        pageNumber,
        text,
        extractionMethod,
        reviewStatus: 'unreviewed',
        needsOcr,
        ocrAttempted: !needsOcr,
        confidence,
        pageKind: needsOcr ? 'scanned' : classifyPageKind(text, pageNumber, meta.pageCount || pageNumber),
      }
      try {
        await writeJsonAtomic(pageFile(sourceId, pageNumber), page)
      } catch (error) {
        if (state.cancel) { canceled = true; break }
        failed.push({ pageNumber, error: String(error?.message || error).slice(0, 160) })
        onProgress?.({ sourceId, processed: done, total: runTotal, pageNumber, error: failed.at(-1).error })
        continue
      }
      onPage?.(page)
      countDone(pageNumber)
      onProgress?.({ sourceId, processed: done, total: runTotal, pageNumber, pageCount: meta.pageCount })
      await new Promise((resolve) => setTimeout(resolve, 0))
    }

    if (canceled || state.cancel) {
      canceled = true
      const remaining = await pagesNeedingOcr(sourceId).catch(() => pending)
      return { processed: done, total: runTotal, failed, canceled: true, pagesToProcess: remaining.length }
    }
    if (done === 0 && failed.length) {
      const engineNote = failed.some((entry) => /OCR engine|engine was restarted|worker/i.test(String(entry.error || '')))
      ? ' The local OCR engine failed to start — see Settings → Diagnostics.'
      : ''
    throw new Error(`The OCR engine could not read any page: ${failed[0].error}${engineNote}`)
    }
    if (done === 0 && pending.length === 0) {
      return { processed: 0, total: 0, failed, pagesToProcess: 0 }
    }

    await reindex(sourceId)
    const remaining = await pagesNeedingOcr(sourceId).catch(() => pending)
    return { processed: done, total: runTotal, failed, pagesToProcess: remaining.length }
  } catch (error) {
    jobError = error
    throw error
  } finally {
    try { pdfDoc?.destroy?.() } catch {  }
    state.abort = null
    state.controller = null
    if (OCR_STATE.get(sourceId) === state) OCR_STATE.delete(sourceId)
    if (activeOcrSource === sourceId) activeOcrSource = null
    try {
      if (meta?.id) {
        const remaining = await pagesNeedingOcr(sourceId).catch(() => pending)
        const fresh = await readJson(metaFile(sourceId), null)
        if (fresh?.id) {
          fresh.ocrPending = remaining.length
          fresh.ocrDone = !jobError && failed.length === 0 && remaining.length === 0
          fresh.status = jobError && done === 0 ? 'error' : 'ready'
          fresh.ready = fresh.status === 'ready'
          fresh.updatedAt = new Date().toISOString()
          await writeJsonAtomic(metaFile(sourceId), fresh).catch(() => {})
        }
      }
    } catch {  }
    onProgress?.({ sourceId, processed: done, total: runTotal, finishing: true, canceled })
  }
}

export async function pagesNeedingOcr(sourceId) {
  const meta = await readJson(metaFile(sourceId), {})
  const total = Number(meta?.pageCount) || 0
  const dir = pageDirPath(sourceId)
  const pageFiles = await pageJsonFiles(dir)
  const pages = []
  const seen = new Set()
  const loaded = []
  for (let i = 0; i < pageFiles.length; i += 24) {
    loaded.push(...await Promise.all(pageFiles.slice(i, i + 24).map((file) => readJson(path.join(dir, file)))))
  }
  for (const page of loaded) {
    if (!page) continue
    const number = Number(page.pageNumber) || 0
    seen.add(number)
    if (page.blank || page.ocrAttempted) continue
    const body = String(page.text || '').trim()
    const hasText = body.length >= 40
      || (body.length > 0 && !page.needsOcr && page.extractionMethod && page.extractionMethod !== 'none')
    if (!hasText) pages.push(number)
  }
  for (let number = 1; number <= total; number += 1) {
    if (!seen.has(number)) pages.push(number)
  }
  return [...new Set(pages)].filter(Boolean).sort((a, b) => a - b)
}

export async function repairIncompleteSources({ onProgress, onSourceDone } = {}) {
  const token = repairToken
  for (const meta of await listSources()) {
    if (token !== repairToken) return
    if (meta.kind !== 'pdf') continue
    if (meta.status === 'processing' && Date.now() - Date.parse(meta.updatedAt || 0) < 5 * 60_000) continue
    const missing = await pagesNeedingOcr(meta.id)
    if (!missing.length) {
      if (meta.status === 'processing') {
        meta.status = 'ready'
        await writeJsonAtomic(metaFile(meta.id), meta)
      }
      continue
    }
    try {
      const result = await ocrSource(meta.id, { onProgress })
      onSourceDone?.({ sourceId: meta.id, ...result })
    } catch (error) {
      console.error('LOCY OCR repair failed for', meta.name, ':', error?.message || error)
    }
  }
}
