// LOCY — this app was made by Abalayla (Ammar)

import path from 'node:path'
import { promises as fs } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { fileURLToPath } from 'node:url'
import { getPages, getSourceDigest, searchSources, buildChapterRanges, cleanQuery } from './reader-store.js'
import { getPage } from './reader-store.js'
import { completeText } from './inference.js'
import { beginChatWork, endChatWork, pagesNeedingOcr, resolveUnitRequest, isMetaTransformRequest, metaTransformAddsNewTopic, stripMetaTransformWords } from './sources.js'
import { embedLocalQuery, LOCAL_EMBEDDING_MODEL } from './embed-local.js'
import { filePath, ensureDir } from './paths.js'
import { readSettings } from './store.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const HARNESS_DIR = path.resolve(here, '..', '..', 'dist', 'harness')
const HARNESS_ENTRY = path.join(HARNESS_DIR, 'index.js')

let enginePromise = null

 async function loadHarness() {
  if (enginePromise) return enginePromise
  enginePromise = (async () => {
    try {
      await fs.access(HARNESS_ENTRY)
      const module = await import(pathToFileURL(HARNESS_ENTRY).href)
      if (!module?.runTurn) enginePromise = null
      return module?.runTurn ? module : null
    } catch {
      enginePromise = null
      return null
    }
  })()
  return enginePromise
}

export async function harnessAvailable() {
  return Boolean(await loadHarness())
}

export async function runHarnessJob(payload, emit, job, overrides = {}) {
  const engine = overrides.engine || await loadHarness()
  if (!engine) return null

  const sourceIds = (payload.sourceIds || []).slice(0, 4)
  if (!sourceIds.length) return null
  const tasks = splitTasks(payload.message)
  if (tasks.length === 1) return runSourceIds(payload, emit, job, engine, sourceIds)
  return runTasks(payload, emit, job, engine, sourceIds, tasks)
}

const TASK_MARKER = /(?:^|\s)([0-9٠-٩۰-۹]{1,2})\s*[).\-–]\s+/g
const TASK_DIGIT = /[0-9٠-٩۰-۹]/

function splitTasks(message) {
  const text = String(message || '')
  const markers = []
  TASK_MARKER.lastIndex = 0
  let match
  while ((match = TASK_MARKER.exec(text))) {
    const contentStart = match.index + match[0].length
    const after = text.slice(contentStart).trimStart()
    if (TASK_DIGIT.test(after[0] || '')) continue
    markers.push({ start: match.index + match[0].indexOf(match[1]), contentStart })
  }
  if (markers.length < 2) return [text]
  const trimmedStart = text.length - text.trimStart().length
  const atLineStart = (index) => {
    for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
      const char = text[cursor]
      if (char === '\n') return true
      if (!/\s/.test(char)) return false
    }
    return true
  }
  if (markers[0].start !== trimmedStart && !markers.every((marker) => atLineStart(marker.start))) return [text]
  const items = []
  for (let index = 0; index < markers.length; index += 1) {
    const end = index + 1 < markers.length ? markers[index + 1].start : text.length
    const content = text.slice(markers[index].contentStart, end).trim()
    if (content.length >= 8) items.push(content)
  }
  if (items.length < 2) return [text]
  return items.slice(0, 4)
}

async function runTasks(payload, emit, job, engine, sourceIds, tasks) {
  const results = []
  let stopped = null
  const recentMessages = (payload.recentMessages || []).filter((message) => !(message && message.role === 'user' && String(message.content || '').trim() === String(payload.message || '').trim()))
  for (const task of tasks) {
    if (job?.cancelled) break
    let result
    try {
      result = await runSourceIds({ ...payload, message: task, recentMessages, lastCitedPages: [] }, emit, job, engine, sourceIds)
    } catch (error) {
      if (!results.length) throw error
      stopped = stopped || { stopped: true }
      break
    }
    if (!result) continue
    if (result.stopped) {
      stopped = result
      break
    }
    results.push(result)
  }
  if (!results.length) return stopped
  const intent = (results.find((result) => result.intent && result.intent !== 'chat' && result.intent !== 'smalltalk') || results[0]).intent
  return {
    text: results.map((result, index) => `**${index + 1}.** ${result.text}`).join('\n\n'),
    ...(intent ? { intent } : {}),
    citations: mergeCitations(results),
    artifacts: results.flatMap((result) => result.artifacts || []),
    plan: results.map((result) => result.plan || '').filter(Boolean).join(' | '),
    ...((stopped || job?.cancelled) ? { stopped: true } : {}),
  }
}

async function runSourceIds(payload, emit, job, engine, sourceIds) {
  const focusedId = payload.focus?.sourceId
  const ordered = focusedId && sourceIds.includes(focusedId)
    ? [focusedId, ...sourceIds.filter((sourceId) => sourceId !== focusedId)]
    : sourceIds
  if (ordered.length === 1) return runOneSource(payload, emit, job, engine, ordered[0])

  const results = []
  for (const sourceId of ordered) {
    if (job?.cancelled) break
    const one = await runOneSource(payload, emit, job, engine, sourceId).catch(() => null)
    if (!one) continue
    if (one.stopped) return one
    results.push(one)
  }
  if (!results.length) return null
  if (results.length === 1) return results[0]
  const bookish = results.filter((r) => r.intent && r.intent !== 'chat' && r.intent !== 'smalltalk')
  const chosen = bookish.length ? bookish : results
  if (chosen.length === 1) return chosen[0]
  const answering = chosen.filter((result) => !looksLikeRefusal(result))
  if (answering.length === 1) return answering[0]
  if (answering.length > 1 && !job?.cancelled) {
    const synthesized = await synthesizeAnswers(payload, emit, answering)
    if (synthesized && !job?.cancelled) return { text: synthesized, ...mergeResults(answering) }
  }
  return {
    text: chosen.map((r) => `## ${r.sourceName}\n\n${r.text}`).join('\n\n'),
    ...mergeResults(chosen),
  }
}

function mergeResults(results) {
  return {
    intent: results[0]?.intent,
    citations: mergeCitations(results),
    artifacts: results.flatMap((result) => result.artifacts || []),
    plan: results.map((result) => result.plan || '').filter(Boolean).join(' | '),
  }
}

function mergeCitations(results) {
  const seen = new Set()
  const merged = []
  for (const result of results) {
    for (const citation of result.citations || []) {
      const key = `${citation.sourceId}:${citation.page}`
      if (seen.has(key)) continue
      seen.add(key)
      merged.push(citation)
    }
  }
  return merged
}

function pageRangesLabel(citations) {
  const pages = uniquePages((citations || []).map((citation) => citation?.page)).sort((a, b) => a - b)
  const ranges = []
  for (const page of pages) {
    const last = ranges[ranges.length - 1]
    if (last && page === last[1] + 1) last[1] = page
    else ranges.push([page, page])
  }
  return ranges.map(([start, end]) => (start === end ? String(start) : `${start}-${end}`)).join(', ')
}

async function synthesizeAnswers(payload, emit, results) {
  const message = String(payload.message || '').trim()
  const sections = results.map((result) => {
    const pages = pageRangesLabel(result.citations)
    const answer = String(result.text || '').trim().slice(0, 6000)
    return `Book: ${result.sourceName || 'Book'}\nPages: ${pages || 'none'}\nAnswer: ${answer}`
  })
  const complete = buildComplete(payload, emit)
  let reply = ''
  try {
    reply = await complete({
      system: 'You combine answers from several books into one coherent answer. Keep every page citation (p. N) that supports a claim, drop duplicates, and say which book a page comes from only when it matters. Use only the facts in the book answers.',
      user: `Student asked: ${message}\n\n${sections.join('\n\n')}\n\nWrite one combined answer for the student.`,
      maxTokens: 1200,
      temperature: 0.2,
    })
  } catch { reply = '' }
  return String(reply || '').trim()
}

function buildComplete(payload, emit, callLog = []) {
  const signal = payload.signal
  return ({ system, user, maxTokens, temperature, responseFormat, signal: local }) => {
    const controller = new AbortController()
    const abort = () => controller.abort()
    if (local?.aborted || signal?.aborted) controller.abort()
    local?.addEventListener?.('abort', abort, { once: true })
    signal?.addEventListener?.('abort', abort, { once: true })
    let lastTypingAt = 0
    const promise = completeText({
      providerId: payload.providerId,
      modelId: payload.modelId,
      systemPrompt: system,
      messages: [{ role: 'user', content: user }],
      maxTokens,
      temperature,
      ...(responseFormat ? { responseFormat } : {}),
    }, {
      signal: controller.signal,
      onReasoning: (chunk) => {
        emit({ type: 'progress', phase: 'model', stage: 'draft', message: 'Reasoning', raw: chunk })
      },
      ...(responseFormat || maxTokens < 600 ? {} : { onToken: (accumulated) => {
        const now = Date.now()
        if (now - lastTypingAt < 120) return
        lastTypingAt = now
        emit({ type: 'progress', phase: 'typing', message: 'Locy is typing…', processed: 0, total: 0, text: accumulated })
      } }),
    })
    return Promise.resolve(promise).then((reply) => {
      callLog.push({
        sys: String(system).replace(/\s+/g, ' ').slice(0, 60),
        temp: temperature,
        mt: maxTokens,
        reply: String(reply || '').replace(/\s+/g, ' ').slice(0, 240),
      })
      return reply
    }).finally(() => {
      local?.removeEventListener?.('abort', abort)
      signal?.removeEventListener?.('abort', abort)
    })
  }
}

function uniquePages(list) {
  return [...new Set((list || []).map(Number).filter((page) => Number.isInteger(page) && page > 0))]
}

function citedPagesFromMessages(messages) {
  const pages = []
  for (const message of messages || []) {
    if (!message || message.role !== 'assistant') continue
    const text = String(message.content || '')
    const pattern = /(?:\bpp?\.?\s*|\bpages?\s+|[صص]\s*|صفحة\s*)(\d{1,4})(?:\s*[-–]\s*(\d{1,4}))?/gi
    let match
    while ((match = pattern.exec(text))) {
      const start = Number(match[1])
      if (!(start > 0)) continue
      const end = match[2] ? Number(match[2]) : start
      const last = Math.min(Math.max(start, end), start + 50)
      for (let page = start; page <= last; page += 1) pages.push(page)
    }
  }
  return uniquePages(pages)
}

function unitHintPages(ranges) {
  if (!Array.isArray(ranges) || !ranges.length) return []
  const topLevel = ranges.filter((entry) => Number(entry.level ?? 0) === 0)
  const distinctTop = new Set(topLevel.map((entry) => `${entry.startPage}-${entry.endPage}`))
  if (distinctTop.size > 1) return []
  const pages = []
  for (const entry of ranges) {
    const start = Number(entry.startPage) || 0
    const end = Number(entry.endPage) || start
    if (!(start > 0)) continue
    for (let page = start; page <= Math.max(start, end); page += 1) pages.push(page)
  }
  return uniquePages(pages)
}

async function loadFreshEmbeddings(sourceId, meta) {
  const total = Number(meta?.embeddingTotal) || 0
  if (!total) return []
  const ignore = (reason) => {
    console.warn(`LOCY: embeddings ignored for ${sourceId}: ${reason}`)
    return []
  }
  const doc = await fs.readFile(filePath('sources', sourceId, 'embeddings.json'), 'utf8')
    .then((raw) => JSON.parse(raw))
    .catch(() => null)
  if (!doc || typeof doc !== 'object') return ignore('embeddings file is missing or unreadable')
  if (doc.model !== LOCAL_EMBEDDING_MODEL) return ignore('model does not match')
  if (!Array.isArray(doc.items)) return ignore('items are missing')
  if (doc.items.length < total || Number(meta?.embeddingCount) !== doc.items.length) return ignore('item count does not match the book metadata')
  const items = []
  let width = 0
  for (const item of doc.items) {
    const page = Number(item?.page)
    if (!Number.isInteger(page) || page <= 0) return ignore('a page number is invalid')
    if (item?.hash !== undefined && typeof item.hash !== 'string') return ignore('a hash is invalid')
    if (!Array.isArray(item?.vector) || !item.vector.length) return ignore('a vector is empty')
    const vector = item.vector.map(Number)
    if (!vector.every((value) => Number.isFinite(value))) return ignore('a vector has a non-numeric value')
    if (!width) width = vector.length
    else if (vector.length !== width) return ignore('vector lengths differ')
    items.push({ page, vector })
  }
  return items
}

async function keywordPagesFor(sourceId, query) {
  if (!String(query || '').trim()) return []
  const hits = await searchSources([sourceId], query, 8).catch(() => [])
  return uniquePages((hits || []).map((hit) => hit.pageStart)).slice(0, 8)
}

function looksLikeRefusal(result) {
  if (!result) return false
  if (result.notInBook) return true
  const text = String(result.text || '').toLowerCase()
  if (!text) return false
  return /doesn't (?:cover|discuss|mention|contain|have)|does not (?:cover|discuss|mention|contain|have)|not (?:covered|mentioned|found|discussed)|nothing in .* answers|couldn't find readable|could not find readable|no readable|not in (?:this|the) book|مش موجود|غير موجود|مفيش|لا يوجد|غير مغطى|لا يتناول|لا يحتوي/.test(text)
}

async function groundedFallback({ source, hitPages, turn, deps }) {
  const pages = uniquePages(hitPages)
  if (!pages.length) return ''
  const from = Math.max(1, Math.min(...pages) - 1)
  const to = Math.min(source.pageCount || Math.max(...pages), Math.max(...pages) + 1)
  const loaded = await getPages(source.id, from, to).catch(() => [])
  const evidence = loaded
    .filter((page) => String(page.text || '').trim().length >= 20)
    .map((page) => `[p. ${page.pageNumber}]\n${String(page.text).trim().slice(0, 1800)}`)
    .join('\n\n')
  if (!evidence) return ''
  let answer = ''
  try {
    answer = String(await deps.complete({
      system: 'Answer the student using only the book pages below. Cite pages as (p. N). If the pages do not answer it, say what they do cover instead of claiming the book does not mention it.',
      user: `Student asked: ${turn.message}\n\nBook pages:\n${evidence}`,
      maxTokens: 700,
      temperature: 0.2,
    }) || '').trim()
  } catch { answer = '' }
  if (answer && !looksLikeRefusal({ text: answer })) return answer
  const first = loaded.find((page) => String(page.text || '').trim().length >= 20)
  const label = pages.map((page) => `p. ${page}`).join(', ')
  return `I found this in ${source.name} on ${label}${first ? `:\n\n${String(first.text).trim().slice(0, 2000)}` : '.'}`
}

async function runOneSource(payload, emit, job, engine, sourceId) {
  const digest = await getSourceDigest(sourceId).catch(() => null)
  if (!digest) return null

  const meta = await sourceMeta(digest)
  let tocRanges = (digest.toc || [])
    .map((entry) => ({
      title: String(entry?.title || ''),
      startPage: Number(entry?.startPage),
      endPage: Number(entry?.endPage),
      level: typeof entry?.level === 'number' ? entry.level : undefined,
      ...(Array.isArray(entry?.topics) ? { topics: entry.topics.map((t) => String(t || '')).filter(Boolean).slice(0, 12) } : {}),
      ...(typeof entry?.label === 'string' && entry.label.trim() ? { label: entry.label.trim() } : {}),
      ...(typeof entry?.explanation === 'string' && entry.explanation.trim() ? { explanation: entry.explanation.trim() } : {}),
      ...(Array.isArray(entry?.keywords) ? { keywords: entry.keywords.map((k) => String(k || '')).filter(Boolean).slice(0, 12) } : {}),
    }))
    .filter((entry) => entry.title && Number.isFinite(entry.startPage) && entry.startPage >= 1)
  if (!tocRanges.length) {
    tocRanges = (await buildChapterRanges(digest.id).catch(() => []) || [])
      .map((entry) => ({ title: String(entry?.title || ''), startPage: Number(entry?.startPage), endPage: Number(entry?.endPage) }))
      .filter((entry) => entry.title && Number.isFinite(entry.startPage) && entry.startPage >= 1)
  }
  const unread = await pagesNeedingOcr(sourceId).catch(() => [])
  if (Array.isArray(unread) && unread.length) {
    return {
      text: `This book is still being read — ${unread.length} of ${digest.pageCount || '?'} pages are not readable yet, so there is nothing reliable to answer from. Reading finishes in the background; please ask again in a bit. جارٍ قراءة الكتاب لسه — استنى شوية واسأل تاني.`,
      intent: 'explain',
      citations: [],
      sourceName: digest.name,
      artifacts: [],
      plan: 'book still being read (OCR in progress)',
    }
  }
  const pageEmbeddings = await loadFreshEmbeddings(digest.id, meta)
  const currentMessage = String(payload.message || '')
  const recentMessages = (payload.recentMessages || [])
    .filter((message) => message && (message.role === 'user' || message.role === 'assistant'))
  const recentUserMessages = recentMessages
    .filter((message) => message.role === 'user' && String(message.content || '').trim())
    .map((message) => String(message.content))
  let previousUserMessage = ''
  for (let index = recentUserMessages.length - 1; index >= 0; index -= 1) {
    if (recentUserMessages[index] !== currentMessage) {
      previousUserMessage = recentUserMessages[index]
      break
    }
  }
  const citedPages = (payload.lastCitedPages || []).flatMap((entry) => {
    if (typeof entry === 'number') return entry > 0 ? [entry] : []
    if (entry && typeof entry === 'object') {
      const page = Number(entry.page) || 0
      return page > 0 && (!entry.sourceId || entry.sourceId === sourceId) ? [page] : []
    }
    const page = Number(entry) || 0
    return page > 0 ? [page] : []
  })
  const hasTypedRefs = (payload.lastCitedPages || []).some((entry) => entry && typeof entry === 'object' && entry.sourceId)
  const priorCitedPages = uniquePages([...citedPages, ...(hasTypedRefs ? [] : citedPagesFromMessages(recentMessages))])

  const hadToc = tocRanges.length > 0
  const resolvedUnitRanges = hadToc
    ? resolveUnitRequest(tocRanges, stripMetaTransformWords(currentMessage), previousUserMessage)
    : []
  const priorUnitScope = hadToc && previousUserMessage
    ? resolveUnitRequest(tocRanges, previousUserMessage, '')
    : []
  const priorPageScope = hadToc && priorCitedPages.length
    ? tocRanges.filter((entry) => priorCitedPages.some((page) => page >= Number(entry.startPage) && page <= Number(entry.endPage)))
    : []
  const priorBookScope = priorUnitScope.length ? priorUnitScope : priorPageScope
  const metaRequest = isMetaTransformRequest(currentMessage)
  const lastAssistant = [...recentMessages].reverse().find((message) => message.role === 'assistant')?.content || ''
  const addsNewTopic = metaRequest && metaTransformAddsNewTopic(currentMessage, `${previousUserMessage}\n${lastAssistant}`)
  const metaFollowUp = metaRequest && !addsNewTopic && (priorBookScope.length > 0 || priorCitedPages.length > 0)
  const tocWasEmpty = !hadToc

  const queryText = cleanQuery(currentMessage) || currentMessage
  const keywordHits = metaFollowUp ? [] : await keywordPagesFor(sourceId, queryText)
  const unitHint = unitHintPages(resolvedUnitRanges)
  const source = {
    id: digest.id,
    name: digest.name,
    pageCount: digest.pageCount || 0,
    contentsPage: meta?.contentsPage ?? null,
    tocRanges: tocRanges.length ? tocRanges : undefined,
    embeddings: pageEmbeddings.length ? pageEmbeddings : undefined,
  }

  const turn = {
    conversationId: payload.conversationId,
    sourceId: source.id,
    message: currentMessage,
    history: recentMessages
      .map((message) => ({ role: message.role, content: String(message.content || '') })),
    lastCitedPages: uniquePages([
      ...(metaFollowUp ? priorCitedPages : addsNewTopic ? [] : citedPages),
      ...unitHint,
      ...(tocWasEmpty ? keywordHits : []),
    ]),
    language: payload.language || 'auto',
    contextTokens: payload.contextTokens || 4096,
  }

  const notes = await notesFile(payload, source)
  const callLog = []
  const writeDebugLog = async (extra = {}) => {
    if (!readSettings().privacy?.logPrompts) return
    try {
      ensureDir(filePath('logs'))
      const logFile = path.join(filePath('logs'), 'harness-debug.jsonl')
      const logLine = JSON.stringify({
        ts: new Date().toISOString(),
        message: turn.message.slice(0, 200),
        intent: extra.intent || null,
        pages: extra.pages || [],
        plan: String(extra.plan || '').slice(0, 160),
        calls: callLog,
      }) + '\n'
      await fs.appendFile(logFile, logLine, 'utf8')
      const stat = await fs.stat(logFile).catch(() => null)
      if (stat && stat.size > 2_000_000) {
        const kept = (await fs.readFile(logFile, 'utf8')).split('\n').filter(Boolean).slice(-300)
        await fs.writeFile(logFile, kept.join('\n') + '\n', 'utf8')
      }
    } catch {  }
  }

  const deps = {
    loadPages: (start, end) => getPages(source.id, start, end),
    loadPage: (page) => getPage(source.id, page).catch(() => null),
    search: async (query) => {
      const hits = await searchSources([source.id], query, 8)
      return (hits || []).map((hit) => hit.pageStart).filter((n) => n > 0)
    },
    complete: buildComplete(payload, emit, callLog),
    emit: (event) => {
      const carried = {
        ...(event.stage !== undefined ? { stage: event.stage } : {}),
        ...(event.raw !== undefined ? { raw: event.raw } : {}),
        ...(event.call !== undefined ? { call: event.call } : {}),
      }
      if (event.type === 'plan') emit({ type: 'progress', phase: 'planning', message: event.message, ...carried })
      else if (event.type === 'start') emit({ type: 'start', phase: 'reading', message: event.message, ...carried })
      else emit({
        type: 'progress', phase: event.phase || 'reading', message: event.message,
        processed: event.processed || 0, total: event.total || 0,
        ...(event.text ? { text: event.text } : {}),
        ...(event.page ? { page: event.page } : {}),
        ...carried,
      })
    },
    isCancelled: () => Boolean(job?.cancelled),
    simpleLocal: payload.providerId !== 'cloud',
    embedText: async (text) => {
      return embedLocalQuery(text).catch(() => null)
    },
    writeFile: notes ? (markdown) => notes.write(markdown) : undefined,
  }

  emit({ type: 'start', phase: 'reading', message: 'Locy is reading' })
  const focus = payload.focus || {}
  const assumeBook = Boolean(typeof focus.reason === 'string' && focus.reason.startsWith('the user named'))
  let result
  await beginChatWork()
  try {
    try {
      result = await engine.runTurn(turn, source, deps, undefined, { assumeBook })
    } catch (error) {
      if (String(error?.name) === 'CancelledError' || job?.cancelled) {
        await writeDebugLog({ intent: 'stopped' })
        return { text: '', stopped: true, citations: [], artifacts: [] }
      }
      if (String(error?.name) === 'ModelUnavailable') {
        return { text: 'I couldn\'t reach the model for this answer. Nothing was invented — try again in a moment.', intent: 'chat', citations: [], artifacts: [] }
      }
      throw error
    }
  } finally {
    endChatWork()
  }

  emit({ type: 'progress', phase: 'done', processed: 1, total: 1, message: 'Ready' })
  await writeDebugLog({ intent: result.intent, pages: result.pages || [], plan: result.plan || '' })
  return {
    text: result.text,
    intent: result.intent,
    ...(result.notInBook ? { notInBook: true } : {}),
    citations: (result.pages || []).map((page) => ({ sourceId: source.id, page })),
    sourceName: source.name,
    artifacts: notes?.written ? [{ kind: 'notes', path: notes.target }] : [],
    plan: result.plan || '',
    ...(result.trace !== undefined ? { trace: result.trace } : {}),
  }
}

async function sourceMeta(digest) {
  try {
    const raw = await fs.readFile(path.join(filePath('sources'), digest.id, 'meta.json'), 'utf8')
    return JSON.parse(raw)
  } catch {
    return null
  }
}

async function notesFile(payload, source) {
  const directory = filePath('notes')
  try { ensureDir(directory) } catch { return null }
  const name = `study-${slug(source.name)}-${Date.now()}.md`
  const target = path.join(directory, name)
  const notes = {
    target,
    written: false,
    async write(markdown) {
      const temp = `${target}.tmp`
      await fs.writeFile(temp, markdown, 'utf8')
      await fs.rename(temp, target)
      notes.written = true
    },
  }
  return notes
}

function slug(value) {
  return String(value || 'locy').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'locy'
}
