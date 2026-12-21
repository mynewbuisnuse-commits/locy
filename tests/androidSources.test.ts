// LOCY — this app was made by Abalayla (Ammar)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  SOURCE_CANCELED_MESSAGE,
  SOURCE_REQUEST_TIMEOUT_MS,
  SOURCE_TIMEOUT_MESSAGE,
  capacityRetryDelayMs,
  fetchWithTimeoutAndCancel,
  headingsFromMarkdown,
  inkFromHeader,
  makeAndroidSources,
  pageIsDone,
  rankPageMatches,
} from '@/lib/androidSources'

function jsonResponse(value: unknown): Response {
  return new Response(JSON.stringify(value), { status: 200, headers: { 'Content-Type': 'application/json' } })
}

class TestStore {
  data = new Map<unknown, any>()
  constructor(private keyPath: string) {}
  put(value: any) {
    this.data.set(value[this.keyPath], value)
    return { result: value }
  }
  get(key: unknown) {
    return { result: this.data.get(key) }
  }
  getAll() {
    return { result: [...this.data.values()] }
  }
  delete(key: unknown) {
    this.data.delete(key)
    return { result: undefined }
  }
  index() {
    return { getAll: (key: unknown) => ({ result: [...this.data.values()].filter((value) => value.id === key) }) }
  }
  createIndex(name: string) {
    return { name }
  }
}

class TestTransaction {
  oncomplete: (() => void) | null = null
  onerror: (() => void) | null = null
  onabort: (() => void) | null = null
  constructor(private stores: Map<string, TestStore>) {
    queueMicrotask(() => this.oncomplete?.())
  }
  objectStore(name: string) {
    return this.stores.get(name)
  }
}

class TestDatabase {
  stores = new Map<string, TestStore>()
  createObjectStore(name: string, options: { keyPath: string }) {
    const store = new TestStore(options.keyPath)
    this.stores.set(name, store)
    return store
  }
  transaction() {
    return new TestTransaction(this.stores)
  }
}

function makeTestIndexedDb() {
  const database = new TestDatabase()
  const indexedDB = {
    open() {
      const request = {
        result: database,
        onupgradeneeded: null as (() => void) | null,
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
      }
      queueMicrotask(() => {
        request.onupgradeneeded?.()
        request.onsuccess?.()
      })
      return request
    },
  }
  return { indexedDB, database }
}

class TestFileReader {
  result: string | ArrayBuffer | null = null
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  readAsDataURL(_blob: Blob) {
    this.result = 'data:image/jpeg;base64,AA=='
    this.onload?.()
  }
}

describe('android source page helpers', () => {
  it('reads the ink header with a safe default', () => {
    expect(inkFromHeader('0.25')).toBe(0.25)
    expect(inkFromHeader('0')).toBe(0)
    expect(inkFromHeader(null)).toBe(1)
    expect(inkFromHeader(undefined)).toBe(1)
    expect(inkFromHeader('')).toBe(1)
    expect(inkFromHeader('not-a-number')).toBe(1)
    expect(inkFromHeader('2')).toBe(1)
    expect(inkFromHeader('-1')).toBe(0)
  })

  it('decides when a stored page no longer needs reading', () => {
    expect(pageIsDone(undefined)).toBe(false)
    expect(pageIsDone(null)).toBe(false)
    expect(pageIsDone({ text: '' })).toBe(false)
    expect(pageIsDone({ text: 'short' })).toBe(false)
    expect(pageIsDone({ text: 'x'.repeat(40) })).toBe(true)
    expect(pageIsDone({ text: '', blank: true })).toBe(true)
    expect(pageIsDone({ text: '', ocrAttempted: true })).toBe(true)
    expect(pageIsDone({ text: '', pageKind: 'blank' })).toBe(true)
  })

  it('collects markdown headings without the hashes and skips code fences', () => {
    expect(headingsFromMarkdown('# One\nbody\n## Two ##\n```\n# code\n```\n### Three')).toEqual(['One', 'Two', 'Three'])
    expect(headingsFromMarkdown('plain text only')).toEqual([])
  })

  it('backs off capacity retries with jitter and honors Retry-After', () => {
    const random = vi.spyOn(Math, 'random').mockReturnValue(0)
    expect(capacityRetryDelayMs(1)).toBe(2000)
    expect(capacityRetryDelayMs(2)).toBe(6000)
    expect(capacityRetryDelayMs(3)).toBe(18000)
    random.mockReturnValue(0.5)
    expect(capacityRetryDelayMs(1)).toBe(3000)
    expect(capacityRetryDelayMs(2, 10_000)).toBe(10_000)
    expect(capacityRetryDelayMs(3, 1_000)).toBe(18_000)
  })
})

describe('android source search ranking', () => {
  it('answers explain deepfake from the deepfake pages first', () => {
    const pages = []
    for (let page = 1; page <= 30; page += 1) {
      pages.push({ pageNumber: page, text: 'explain explain explain explain explain explain explain explain the lesson' })
    }
    pages.push({ pageNumber: 140, text: 'deepfake generation is a media phenomenon' })
    pages.push({ pageNumber: 141, text: 'deepfake detection matters' })

    const ranked = rankPageMatches(pages, 'explain deepfake', 5)

    expect(ranked.slice(0, 2).map((item) => item.page.pageNumber)).toEqual([140, 141])
  })

  it('keeps single-term ranking unchanged', () => {
    const pages = [
      { pageNumber: 3, text: 'deepfake deepfake deepfake' },
      { pageNumber: 1, text: 'deepfake' },
    ]

    expect(rankPageMatches(pages, 'deepfake').map((item) => item.page.pageNumber)).toEqual([3, 1])
  })

  it('falls back to the normal ranking when every term is common', () => {
    const pages = [
      { pageNumber: 1, text: 'lesson notes' },
      { pageNumber: 2, text: 'lesson lesson notes notes notes' },
    ]

    expect(rankPageMatches(pages, 'lesson notes')[0].page.pageNumber).toBe(2)
  })
})

describe('android source request timeout and cancel', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('rejects a stalled request with the timeout error and aborts its signal', async () => {
    vi.useFakeTimers()
    let signal: AbortSignal | null | undefined
    const stalledFetch = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
      signal = init?.signal
      return new Promise<Response>(() => {})
    })
    const result = fetchWithTimeoutAndCancel('/source-meta/book', {
      fetchImpl: stalledFetch as unknown as typeof fetch,
    }).catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(SOURCE_REQUEST_TIMEOUT_MS - 1)
    expect(vi.getTimerCount()).toBe(1)
    await vi.advanceTimersByTimeAsync(1)
    const error = await result
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toBe(SOURCE_TIMEOUT_MESSAGE)
    expect(signal?.aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('cancels an in-flight request early with the cancel path', async () => {
    vi.useFakeTimers()
    let cancelled = false
    let registered: AbortController | undefined
    let signal: AbortSignal | null | undefined
    const unregister = vi.fn()
    const stalledFetch = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
      signal = init?.signal
      return new Promise<Response>(() => {})
    })
    const result = fetchWithTimeoutAndCancel('/source-page/book/1?width=1400', {
      fetchImpl: stalledFetch as unknown as typeof fetch,
      isCancelled: () => cancelled,
      register: (controller) => {
        registered = controller
        return unregister
      },
    }).catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(registered).toBeDefined()
    cancelled = true
    registered?.abort()
    const error = await result
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toBe(SOURCE_CANCELED_MESSAGE)
    expect(signal?.aborted).toBe(true)
    expect(unregister).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('resolves a normal request and clears its timeout timer and registration', async () => {
    vi.useFakeTimers()
    const response = { ok: true, status: 200 } as Response
    const normalFetch = vi.fn(async (_url: string, _init?: RequestInit) => response)
    const unregister = vi.fn()
    const result = await fetchWithTimeoutAndCancel('/source-meta/book', {
      fetchImpl: normalFetch as unknown as typeof fetch,
      register: () => unregister,
    })
    expect(result).toBe(response)
    expect(normalFetch).toHaveBeenCalledTimes(1)
    expect(normalFetch.mock.calls[0][0]).toBe('/source-meta/book')
    expect(unregister).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })
})

const testIndexedDb = makeTestIndexedDb()

describe('android source page reading', () => {
  beforeEach(() => {
    for (const store of testIndexedDb.database.stores.values()) store.data.clear()
    vi.stubGlobal('indexedDB', testIndexedDb.indexedDB)
    vi.stubGlobal('window', { setTimeout, clearTimeout, dispatchEvent: () => {} })
    vi.stubGlobal('FileReader', TestFileReader)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('prefers the vision reply over the /ocr endpoint and stores its headings', async () => {
    const prompts: string[] = []
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/models')) return jsonResponse({ data: [{ id: 'qwen3-vl-30b' }] })
      if (url.endsWith('/ocr')) return jsonResponse({ text: 'tesseract fallback text that is long enough to count as done' })
      if (url.includes('/source-meta/')) return jsonResponse({ pageCount: 1 })
      if (url.includes('/source-page/')) {
        return new Response(new Blob(['jpeg'], { type: 'image/jpeg' }), {
          status: 200,
          headers: { 'X-Page-Ink': '0.4' },
        })
      }
      if (url.endsWith('/chat/completions')) {
        const body = JSON.parse(String(init?.body || '{}')) as { messages?: Array<{ content?: Array<{ text?: string }> }> }
        prompts.push(body.messages?.[0]?.content?.[0]?.text || '')
        return jsonResponse({
          choices: [{ message: { content: '# Chapter One\n\n## Graphs\n\nA body paragraph with enough words to count as a finished page.' } }],
        })
      }
      return new Response('not found', { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const sources = makeAndroidSources(vi.fn(async () => ({})))
    const result = await sources.ingest(['book'])

    expect(result.results[0].ok).toBe(true)
    const stored = testIndexedDb.database.stores.get('pages')?.data.get('book:1') as { extractionMethod: string; headings: string[] }
    expect(stored.extractionMethod).toBe('ocr-qwen')
    expect(stored.headings).toEqual(['Chapter One', 'Graphs'])
    expect(prompts[0]).toContain('markdown heading')
    expect(fetchMock.mock.calls.some(([input]) => String(input).endsWith('/ocr'))).toBe(false)
  })

  it('keeps exactly one page request in flight', async () => {
    const total = 4
    const pending: Array<{ done: boolean; respond: (response: Response) => void }> = []
    let started = 0
    let peak = 0
    const unresolved = () => pending.filter((item) => !item.done).length
    const okPage = () => new Response(new Blob(['jpeg'], { type: 'image/jpeg' }), { status: 200, headers: { 'X-Page-Ink': '0.4' } })
    const okText = () => jsonResponse({ choices: [{ message: { content: 'A page body with enough words to count as a finished page.' } }] })
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/models')) return Promise.resolve(jsonResponse({ data: [{ id: 'SovereignEG/Qwen3.8-27B-FP8' }] }))
      if (url.includes('/source-meta/')) return Promise.resolve(jsonResponse({ pageCount: total }))
      if (url.includes('/source-page/')) return Promise.resolve(okPage())
      if (url.endsWith('/chat/completions')) {
        started += 1
        peak = Math.max(peak, unresolved() + 1)
        return new Promise<Response>((resolve) => {
          pending.push({ done: false, respond: resolve })
        })
      }
      return Promise.resolve(new Response('not found', { status: 404 }))
    })
    vi.stubGlobal('fetch', fetchMock)

    const sources = makeAndroidSources(vi.fn(async () => ({})))
    const run = sources.ingest(['serial'])

    for (let done = 0; done < total; done += 1) {
      await vi.waitFor(() => expect(unresolved()).toBe(1), { interval: 1 })
      const item = pending.find((entry) => !entry.done)
      expect(item).toBeDefined()
      item!.done = true
      item!.respond(okText())
    }

    const result = await run
    expect(result.results[0].ok).toBe(true)
    expect(started).toBe(total)
    expect(peak).toBe(1)
    expect(testIndexedDb.database.stores.get('pages')?.data.size).toBe(total)
  })

  it('retries capacity errors with backoff and leaves the page pending after four attempts', async () => {
    vi.useFakeTimers()
    vi.spyOn(Math, 'random').mockReturnValue(0)
    let chatCalls = 0
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/models')) return Promise.resolve(jsonResponse({ data: [{ id: 'SovereignEG/Qwen3.8-27B-FP8' }] }))
      if (url.includes('/source-meta/')) return Promise.resolve(jsonResponse({ pageCount: 2 }))
      if (url.includes('/source-page/')) {
        return Promise.resolve({
          ok: true,
          headers: new Headers({ 'X-Page-Ink': '0.4' }),
          blob: async () => new Blob(['jpeg'], { type: 'image/jpeg' }),
        } as unknown as Response)
      }
      if (url.endsWith('/ocr')) return Promise.resolve(new Response('busy', { status: 429 }))
      if (url.endsWith('/chat/completions')) {
        chatCalls += 1
        if (chatCalls <= 4) return Promise.resolve(new Response('busy', { status: 429 }))
        return Promise.resolve(jsonResponse({ choices: [{ message: { content: 'A page body with enough words to count as a finished page.' } }] }))
      }
      return Promise.resolve(new Response('not found', { status: 404 }))
    })
    vi.stubGlobal('fetch', fetchMock)

    const sources = makeAndroidSources(vi.fn(async () => ({})))
    const run = sources.ingest(['retry'])
    const flush = async () => {
      for (let i = 0; i < 100; i += 1) await Promise.resolve()
    }

    await flush()
    expect(chatCalls).toBe(1)
    await vi.advanceTimersByTimeAsync(1_999)
    expect(chatCalls).toBe(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(chatCalls).toBe(2)
    await vi.advanceTimersByTimeAsync(5_999)
    expect(chatCalls).toBe(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(chatCalls).toBe(3)
    await vi.advanceTimersByTimeAsync(17_999)
    expect(chatCalls).toBe(3)
    await vi.advanceTimersByTimeAsync(1)
    expect(chatCalls).toBeGreaterThanOrEqual(4)

    const result = await run
    expect(result.results[0].ok).toBe(true)
    const pages = testIndexedDb.database.stores.get('pages')?.data
    const first = pages?.get('retry:1') as { text: string; ocrAttempted?: boolean }
    expect(first.text).toBe('')
    expect(first.ocrAttempted).toBe(false)
    expect((pages?.get('retry:2') as { text: string }).text).toContain('finished page')
  })
})
