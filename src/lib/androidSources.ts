// LOCY — this app was made by Abalayla (Ammar)

import { isCapacityError } from '@/lib/cloud'
import { t } from '@/lib/i18n'
import { ocrPageWithFallback } from '@/lib/ocr'
import type { SourceChunk, SourceMeta, SourcePage, SourceRecord } from '@/types'

type NativeCall = <T>(method: string, payload?: Record<string, unknown>, timeoutMs?: number) => Promise<T>

interface StoredPage {
  key: string
  id: string
  pageNumber: number
  text: string
  extractionMethod: string
  blank?: boolean
  ocrAttempted?: boolean
  pageKind?: string
  confidence?: number
  headings?: string[]
}

interface AndroidSourceMeta extends SourceMeta {
  ocrPending?: number
  ocrDone?: boolean
}

const DB_NAME = 'locy-sources'
const MIN_TEXT = 40
const PAGE_WIDTH = 1400
const PAGE_ATTEMPTS = 4
const BLANK_INK = 0.0015

export const SOURCE_REQUEST_TIMEOUT_MS = 120_000
export const SOURCE_TIMEOUT_MESSAGE = 'Reading timed out - try again.'
export const SOURCE_CANCELED_MESSAGE = 'Reading stopped.'

export interface GuardedFetchOptions {
  timeoutMs?: number
  fetchImpl?: typeof fetch
  isCancelled?: () => boolean
  register?: (controller: AbortController) => () => void
}

export async function fetchWithTimeoutAndCancel(url: string, options: GuardedFetchOptions = {}): Promise<Response> {
  const timeoutMs = options.timeoutMs ?? SOURCE_REQUEST_TIMEOUT_MS
  const fetchImpl = options.fetchImpl ?? fetch
  if (options.isCancelled?.()) throw new Error(SOURCE_CANCELED_MESSAGE)

  const controller = new AbortController()
  const unregister = options.register?.(controller)
  let timer: ReturnType<typeof setTimeout> | undefined
  let onAbort: (() => void) | undefined
  let timedOut = false

  try {
    return await new Promise<Response>((resolve, reject) => {
      let settled = false
      const fail = (message: string) => {
        if (settled) return
        settled = true
        reject(new Error(message))
      }
      onAbort = () => fail(timedOut ? SOURCE_TIMEOUT_MESSAGE : SOURCE_CANCELED_MESSAGE)
      controller.signal.addEventListener('abort', onAbort, { once: true })
      timer = setTimeout(() => {
        timedOut = true
        controller.abort()
        fail(SOURCE_TIMEOUT_MESSAGE)
      }, timeoutMs)
      let request: Promise<Response>
      try {
        request = Promise.resolve(fetchImpl(url, { signal: controller.signal }))
      } catch (error) {
        if (settled) return
        settled = true
        reject(error)
        return
      }
      request.then(
        (response) => {
          if (settled) return
          settled = true
          resolve(response)
        },
        (error) => {
          if (settled) return
          if (options.isCancelled?.()) { fail(SOURCE_CANCELED_MESSAGE); return }
          settled = true
          reject(error)
        },
      )
    })
  } finally {
    if (timer !== undefined) clearTimeout(timer)
    if (onAbort) controller.signal.removeEventListener('abort', onAbort)
    unregister?.()
  }
}

let dbPromise: Promise<IDBDatabase> | null = null

function db(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const open = indexedDB.open(DB_NAME, 1)
      open.onupgradeneeded = () => {
        const store = open.result.createObjectStore('meta', { keyPath: 'id' })
        void store
        const pages = open.result.createObjectStore('pages', { keyPath: 'key' })
        pages.createIndex('byId', 'id', { unique: false })
      }
      open.onsuccess = () => resolve(open.result)
      open.onerror = () => reject(open.error)
    })
  }
  return dbPromise
}

function tx<T>(storeNames: string[], mode: IDBTransactionMode, run: (stores: Record<string, IDBObjectStore>) => IDBRequest<T> | void): Promise<T> {
  return db().then((database) => new Promise<T>((resolve, reject) => {
    const transaction = database.transaction(storeNames, mode)
    const stores: Record<string, IDBObjectStore> = {}
    for (const name of storeNames) stores[name] = transaction.objectStore(name)
    let request: IDBRequest<T> | undefined
    try { request = run(stores) as IDBRequest<T> | undefined } catch (error) { reject(error); return }
    transaction.oncomplete = () => resolve(request?.result as T)
    transaction.onerror = () => reject(transaction.error)
    transaction.onabort = () => reject(transaction.error || new Error('Storage was interrupted.'))
    if (!request) transaction.oncomplete = () => resolve(undefined as T)
  }))
}

const metaPut = (meta: SourceMeta) => tx<SourceMeta>(['meta'], 'readwrite', (s) => s.meta.put(meta) as unknown as IDBRequest<SourceMeta>)
const metaGet = (id: string) => tx<SourceMeta | undefined>(['meta'], 'readonly', (s) => s.meta.get(id) as IDBRequest<SourceMeta | undefined>)
const metaAll = () => tx<SourceMeta[]>(['meta'], 'readonly', (s) => s.meta.getAll() as IDBRequest<SourceMeta[]>)
const pagePut = (page: StoredPage) => tx<StoredPage>(['pages'], 'readwrite', (s) => s.pages.put(page) as unknown as IDBRequest<StoredPage>)
const pageGet = (id: string, pageNumber: number) =>
  tx<StoredPage | undefined>(['pages'], 'readonly', (s) => s.pages.get(`${id}:${pageNumber}`) as IDBRequest<StoredPage | undefined>)
const pagesOf = (id: string) =>
  tx<StoredPage[]>(['pages'], 'readonly', (s) => s.pages.index('byId').getAll(id) as IDBRequest<StoredPage[]>)

async function deleteStored(id: string): Promise<void> {
  const existing = await pagesOf(id).catch(() => [] as StoredPage[])
  await tx(['meta', 'pages'], 'readwrite', (s) => {
    s.meta.delete(id)
    for (const page of existing) s.pages.delete(page.key)
  }).catch(() => {})
}

function emit(channel: string, payload: Record<string, unknown>): void {
  try {
    window.dispatchEvent(new CustomEvent('locy:app-event', { detail: { channel, payload } }))
  } catch {  }
}

function emitOcr(sourceId: string, processed: number, total: number, finishing = false): void {
  emit('sources:event', { type: 'ocr', sourceId, processed, total, finishing })
}

export function inkFromHeader(value: string | null | undefined): number {
  const parsed = Number.parseFloat(String(value ?? ''))
  if (!Number.isFinite(parsed)) return 1
  return Math.min(1, Math.max(0, parsed))
}

export function pageIsDone(
  page?: { blank?: boolean; ocrAttempted?: boolean; pageKind?: string; text?: string } | null,
): boolean {
  if (!page) return false
  if (page.blank || page.ocrAttempted || page.pageKind === 'blank') return true
  return String(page.text || '').trim().length >= MIN_TEXT
}

export function headingsFromMarkdown(text: string): string[] {
  const headings: string[] = []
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

export function capacityRetryDelayMs(attempt: number, retryAfterMs?: number): number {
  const base = 2000 * 3 ** Math.max(0, attempt - 1)
  if (Number.isFinite(retryAfterMs)) return Math.max(base, Number(retryAfterMs))
  return base + Math.random() * 2000
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '')
    reader.onerror = () => reject(reader.error || new Error('The page image could not be read.'))
    reader.readAsDataURL(blob)
  })
}

function toSourcePage(stored: StoredPage): SourcePage {
  return {
    pageNumber: stored.pageNumber,
    text: stored.text || '',
    extractionMethod: (stored.extractionMethod || 'none') as SourcePage['extractionMethod'],
    reviewStatus: 'unreviewed',
    needsOcr: !pageIsDone(stored),
    confidence: stored.confidence,
  }
}

function toChunk(page: StoredPage): SourceChunk {
  return {
    id: `${page.id}:${page.pageNumber}`,
    sourceId: page.id,
    pageStart: page.pageNumber,
    pageEnd: page.pageNumber,
    text: page.text || '',
    wordCount: (page.text || '').trim().split(/\s+/).filter(Boolean).length,
    order: page.pageNumber,
  }
}

export interface RankedPageMatch<T> {
  page: T
  score: number
  at: number
}

export function rankPageMatches<T extends { pageNumber: number; text: string }>(
  pages: T[],
  query: string,
  perSource = 5,
): Array<RankedPageMatch<T>> {
  const normalized = String(query || '').trim().toLowerCase()
  if (!normalized) return []
  const terms = [...new Set(normalized.split(/[^\p{L}\p{N}]+/gu).filter((term) => term.length >= 3))]
  const phrases = terms.length > 1 ? [normalized, ...terms] : [normalized]
  let distinctive: Set<string> | null = null
  if (terms.length > 1) {
    const freq = new Map(terms.map((term) => [term, 0]))
    for (const page of pages) {
      const lower = String(page.text || '').toLowerCase()
      for (const term of terms) {
        if (lower.includes(term)) freq.set(term, (freq.get(term) || 0) + 1)
      }
    }
    const present = terms.filter((term) => (freq.get(term) || 0) > 0)
    if (present.length) {
      const share = Math.max(1, Math.floor((pages.length || 1) * 0.05))
      let picks = present.filter((term) => (freq.get(term) || 0) <= share)
      if (!picks.length) {
        const rarest = Math.min(...present.map((term) => freq.get(term) || 0))
        picks = present.filter((term) => freq.get(term) === rarest)
      }
      distinctive = new Set(picks)
    }
  }
  const scored: Array<RankedPageMatch<T> & { distinctive: boolean }> = []
  for (const page of pages) {
    const lower = String(page.text || '').toLowerCase()
    let score = 0
    let at = -1
    for (const phrase of phrases) {
      let from = 0
      let hits = 0
      while (hits < 8) {
        const hit = lower.indexOf(phrase, from)
        if (hit < 0) break
        if (at < 0) at = hit
        hits += 1
        from = hit + phrase.length
      }
      score += hits * (phrase === normalized ? 4 : 1)
    }
    if (score > 0) {
      scored.push({
        page,
        score,
        at,
        distinctive: distinctive ? [...distinctive].some((term) => lower.includes(term)) : false,
      })
    }
  }
  const ranked = distinctive && scored.some((item) => item.distinctive)
    ? scored.filter((item) => item.distinctive)
    : scored
  ranked.sort((a, b) => b.score - a.score || a.page.pageNumber - b.page.pageNumber)
  return ranked.slice(0, Math.max(1, perSource)).map(({ page, score, at }) => ({ page, score, at }))
}

export function makeAndroidSources(callNative: NativeCall) {
  const cancels = new Map<string, boolean>()
  const activeRequests = new Map<string, Set<AbortController>>()

  const trackRequest = (id: string, controller: AbortController): (() => void) => {
    let active = activeRequests.get(id)
    if (!active) {
      active = new Set()
      activeRequests.set(id, active)
    }
    active.add(controller)
    return () => {
      const current = activeRequests.get(id)
      if (!current) return
      current.delete(controller)
      if (current.size === 0) activeRequests.delete(id)
    }
  }

  const sourceFetch = (id: string, url: string): Promise<Response> =>
    fetchWithTimeoutAndCancel(url, {
      isCancelled: () => Boolean(cancels.get(id)),
      register: (controller) => trackRequest(id, controller),
    })

  const notifyProgress = (name: string, processed: number, total: number) => {
    if (total <= 0) return
    void callNative('system.fgUpdate', {
      title: name,
      body: `${t('Reading')} ${processed}/${total}`,
      done: processed,
      total,
    }).catch(() => {})
  }
  const notifyDone = (name: string) => {
    if (typeof document !== 'undefined' && document.hidden) {
      void callNative('system.notify', { title: name, body: t('Locy finished reading the pages') }).catch(() => {})
    }
  }

  async function pagesNeedingOcrList(id: string): Promise<number[]> {
    const meta = await metaGet(id)
    const total = Number(meta?.pageCount) || 0
    const stored = await pagesOf(id).catch(() => [] as StoredPage[])
    const byNumber = new Map(stored.map((p) => [p.pageNumber, p]))
    const missing: number[] = []
    for (let n = 1; n <= total; n += 1) {
      const page = byNumber.get(n)
      if (!page) { missing.push(n); continue }
      if (pageIsDone(page)) continue
      missing.push(n)
    }
    return missing
  }

  async function detectContentsPage(id: string, total: number): Promise<number | null> {
    for (let n = 1; n <= Math.min(15, total); n += 1) {
      const stored = await pageGet(id, n).catch(() => null)
      const dotted = String(stored?.text || '').match(/[.·…]{2,}\s*\d{1,4}/g) || []
      if (dotted.length >= 3) return n
    }
    return null
  }

  async function readSource(
    id: string,
    name: string,
    sizeBytes: number,
    onlyMissing: boolean,
  ): Promise<{ meta: SourceMeta; processed: number; failed: Array<{ pageNumber: number; error: string }> }> {
    const infoResponse = await sourceFetch(id, `/source-meta/${id}`)
    if (!infoResponse.ok) throw new Error(t('The book file could not be opened.'))
    const info = await infoResponse.json().catch(() => ({})) as { pageCount?: number }
    const total = Math.max(0, Math.floor(Number(info?.pageCount) || 0))

    void callNative('system.fgStart', {
      title: name,
      body: `${t('Reading')} 0/${total}`,
      done: 0,
      total,
    }).catch(() => {})

    const now = new Date().toISOString()
    const previousMeta = await metaGet(id).catch(() => null)
    const meta: AndroidSourceMeta = {
      ...(previousMeta || {}),
      id,
      hash: previousMeta?.hash || id,
      name,
      filename: name,
      path: null,
      ext: '.pdf',
      kind: 'pdf',
      sizeBytes: sizeBytes || previousMeta?.sizeBytes || 0,
      createdAt: previousMeta?.createdAt || now,
      updatedAt: now,
      ready: false,
      pageCount: total,
      chunkCount: 0,
      status: 'processing',
      ocrPending: total,
      ocrDone: false,
    }
    await metaPut(meta)

    const restorePreviousMeta = async (processedCount: number) => {
      try {
        const remaining = await pagesNeedingOcrList(id).catch(() => [] as number[])
        const base: AndroidSourceMeta = previousMeta
          ? { ...previousMeta }
          : { ...meta, status: 'error' as const, ready: false }
        const next: AndroidSourceMeta = {
          ...base,
          updatedAt: new Date().toISOString(),
          ready: remaining.length === 0,
          status: remaining.length === 0 ? 'ready' : previousMeta ? 'processing' : 'error',
          ocrPending: remaining.length,
          ocrDone: remaining.length === 0,
          textPages: Math.max(Number(base.textPages) || 0, processedCount),
        }
        await metaPut(next)
      } catch {  }
    }

    const failed: Array<{ pageNumber: number; error: string }> = []
    let processed = 0
    let completed = 0
    let lastPercent = -1

    const tick = async () => {
      completed += 1
      emitOcr(id, completed, total)
      const percent = total ? Math.floor((completed / total) * 100) : 100
      if (completed === 1 || percent !== lastPercent) {
        lastPercent = percent
        notifyProgress(name, completed, total)
      }
    }

    const processPage = async (n: number) => {
      if (cancels.get(id)) throw new Error('Reading stopped.')
      if (onlyMissing) {
        const existing = await pageGet(id, n).catch(() => null)
        if (existing && pageIsDone(existing)) {
          processed += 1
          await tick()
          return
        }
      }
      const response = await sourceFetch(id, `/source-page/${id}/${n}?width=${PAGE_WIDTH}`)
      if (!response.ok) throw new Error(`Page ${n} could not be opened.`)
      const ink = inkFromHeader(response.headers.get('X-Page-Ink'))
      if (ink < BLANK_INK) {
        await pagePut({
          key: `${id}:${n}`,
          id,
          pageNumber: n,
          text: '',
          extractionMethod: 'none',
          blank: true,
          ocrAttempted: true,
          pageKind: 'blank',
        })
      } else {
        const dataUrl = await blobToDataUrl(await response.blob())
        const { text, method } = await ocrPageWithFallback(dataUrl, `page-${n}.jpg`)
        await pagePut({
          key: `${id}:${n}`,
          id,
          pageNumber: n,
          text,
          extractionMethod: method,
          ocrAttempted: true,
          headings: headingsFromMarkdown(text),
        })
      }
      processed += 1
      await tick()
    }

    const waitBeforeRetry = (attempt: number, error: unknown): Promise<void> =>
      new Promise<void>((resolve, reject) => {
        const controller = new AbortController()
        const unregister = trackRequest(id, controller)
        const timer = setTimeout(() => {
          unregister()
          if (cancels.get(id)) reject(new Error('Reading stopped.'))
          else resolve()
        }, capacityRetryDelayMs(attempt, Number((error as { retryAfterMs?: unknown } | null)?.retryAfterMs)))
        controller.signal.addEventListener('abort', () => {
          clearTimeout(timer)
          unregister()
          reject(new Error('Reading stopped.'))
        }, { once: true })
      })

    const runPage = async (n: number): Promise<void> => {
      for (let attempt = 1; ; attempt += 1) {
        try {
          await processPage(n)
          return
        } catch (error) {
          if (cancels.get(id)) throw error
          if (isCapacityError(error) && attempt < PAGE_ATTEMPTS) {
            await waitBeforeRetry(attempt, error)
            continue
          }
          failed.push({ pageNumber: n, error: error instanceof Error ? error.message : String(error) })
          const existing = await pageGet(id, n).catch(() => null)
          if (!existing || !pageIsDone(existing)) {
            await pagePut({
              key: `${id}:${n}`,
              id,
              pageNumber: n,
              text: '',
              extractionMethod: 'none',
              ocrAttempted: false,
            }).catch(() => {})
          }
          await tick()
          return
        }
      }
    }

    try {
      for (let n = 1; n <= total; n += 1) {
        if (cancels.get(id)) throw new Error('Reading stopped.')
        await runPage(n)
      }
      if (cancels.get(id)) throw new Error('Reading stopped.')
    } catch (error) {
      await restorePreviousMeta(processed)
      emitOcr(id, completed, total, true)
      throw error
    } finally {
      void callNative('system.fgStop').catch(() => {})
      cancels.delete(id)
    }

    const remaining = await pagesNeedingOcrList(id)
    const contentsPage = remaining.length
      ? (previousMeta?.contentsPage ?? meta.contentsPage ?? null)
      : await detectContentsPage(id, total)
    const finished: AndroidSourceMeta = {
      ...meta,
      contentsPage,
      updatedAt: new Date().toISOString(),
      ready: remaining.length === 0,
      status: remaining.length === 0 ? 'ready' : 'processing',
      chunkCount: total,
      textPages: remaining.length === 0 ? total : processed,
      ocrPending: remaining.length,
      ocrDone: remaining.length === 0,
    }
    await metaPut(finished)
    emitOcr(id, completed, total, true)
    if (remaining.length === 0) {
      emit('sources:changed', {})
      notifyDone(name)
    }
    return { meta: finished, processed, failed }
  }

  async function removeStored(id: string): Promise<void> {
    await deleteStored(id)
    await callNative('sources.removeFile', { id }).catch(() => {})
  }

  return {
    list: async (): Promise<SourceMeta[]> => {
      const all = await metaAll().catch(() => [] as SourceMeta[])
      return all.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
    },

    get: async (id: string, options?: { withChunks?: boolean; withPages?: boolean }): Promise<SourceRecord | null> => {
      const meta = await metaGet(id)
      if (!meta) return null
      const stored = (await pagesOf(id).catch(() => [] as StoredPage[])).sort((a, b) => a.pageNumber - b.pageNumber)
      return {
        meta,
        pages: options?.withPages === false ? [] : stored.map(toSourcePage),
        toc: [],
        chunks: options?.withChunks ? stored.map(toChunk) : [],
      }
    },

    getPage: async (id: string, pageNumber: number): Promise<SourcePage | null> => {
      const stored = await pageGet(id, pageNumber)
      return stored ? toSourcePage(stored) : null
    },

    pick: async (): Promise<{ canceled: boolean; sources: Array<Record<string, unknown>> }> => {
      const picked = await callNative<{ canceled?: boolean; id?: string; name?: string; sizeBytes?: number }>('sources.pick', {}, 600_000)
      if (picked?.canceled || !picked?.id) return { canceled: true, sources: [] }
      try {
        const { meta, processed, failed } = await readSource(picked.id, picked.name || 'book.pdf', Number(picked.sizeBytes) || 0, false)
        if (processed === 0 && !meta.ready) {
          return { canceled: false, sources: [{ ok: false, error: failed[0]?.error || t('No page could be read.') }] }
        }
        return { canceled: false, sources: [{ ok: true, meta }] }
      } catch (error) {
        return {
          canceled: false,
          sources: [{ ok: false, error: error instanceof Error ? error.message : String(error) }],
        }
      }
    },

    ingest: async (paths: string[]): Promise<{ results: Array<Record<string, unknown>> }> => {
      const results: Array<Record<string, unknown>> = []
      for (const id of paths || []) {
        try {
          const { meta, processed, failed } = await readSource(id, `${id}.pdf`, 0, false)
          if (processed === 0 && !meta.ready) results.push({ ok: false, error: failed[0]?.error || t('No page could be read.') })
          else results.push({ ok: true, meta })
        } catch (error) {
          results.push({ ok: false, error: error instanceof Error ? error.message : String(error) })
        }
      }
      return { results }
    },

    delete: async (id: string): Promise<{ deleted: boolean }> => {
      await removeStored(id)
      return { deleted: true }
    },

    updatePage: async (payload: { id: string; pageNumber: number; text: string }): Promise<SourcePage> => {
      const stored: StoredPage = {
        key: `${payload.id}:${payload.pageNumber}`,
        id: payload.id,
        pageNumber: payload.pageNumber,
        text: String(payload.text || ''),
        extractionMethod: 'manual',
        ocrAttempted: true,
      }
      await pagePut(stored)
      return toSourcePage(stored)
    },

    reindex: async (id: string): Promise<{ chunks: number; toc: number }> => {
      const stored = await pagesOf(id).catch(() => [] as StoredPage[])
      return { chunks: stored.length, toc: 0 }
    },

    search: async (payload: { ids?: string[]; query: string; perSource?: number }): Promise<SourceChunk[]> => {
      const query = String(payload?.query || '').trim().toLowerCase()
      if (!query) return []
      const ids = payload.ids?.length ? payload.ids : (await metaAll().catch(() => [] as SourceMeta[])).map((m) => m.id)
      const perSource = Math.max(1, Number(payload.perSource) || 5)
      const terms = [...new Set(query.split(/[^\p{L}\p{N}]+/gu).filter((term) => term.length >= 3))]
      const out: SourceChunk[] = []
      for (const id of ids) {
        const stored = (await pagesOf(id).catch(() => [] as StoredPage[])).sort((a, b) => a.pageNumber - b.pageNumber)
        for (const { page, score, at } of rankPageMatches(stored, query, perSource)) {
          const text = String(page.text || '')
          const start = Math.max(0, at - 400)
          const chunk = toChunk(page)
          chunk.text = text.slice(start, start + 1200)
          chunk.score = Math.round((score / (terms.length * 4)) * 10_000) / 10_000
          out.push(chunk)
        }
      }
      out.sort((a, b) => (b.score || 0) - (a.score || 0))
      return out
    },

    pagesNeedingOcr: async (id: string): Promise<number[]> => pagesNeedingOcrList(id),

    ocr: async (id: string): Promise<{ processed: number; total: number; failed: Array<{ pageNumber: number; error: string }>; pagesToProcess?: number }> => {
      const meta = await metaGet(id)
      if (!meta) throw new Error('This book is not in the library.')
      const { meta: next, processed, failed } = await readSource(id, meta.name, meta.sizeBytes, true)
      const remaining = await pagesNeedingOcrList(id)
      return { processed, total: next.pageCount, failed, pagesToProcess: remaining.length }
    },

    cancelOcr: async (id: string): Promise<{ canceled: boolean }> => {
      cancels.set(id, true)
      const active = activeRequests.get(id)
      if (active) {
        for (const controller of [...active]) controller.abort()
      }
      return { canceled: true }
    },

    ocrStatus: async (): Promise<Record<string, unknown>> => ({}),
  }
}
