// LOCY — this app was made by Abalayla (Ammar)
import { afterEach, describe, expect, it, vi } from 'vitest'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

vi.mock('electron', () => {
  const safeStorage = {
    isEncryptionAvailable: () => false,
    encryptString: (value: string) => Buffer.from(value),
    decryptString: (value: Buffer) => value.toString(),
  }
  const api = { app: undefined, safeStorage }
  return { ...api, default: api }
})

vi.mock('../electron/lib/embed-local.js', () => ({
  LOCAL_EMBEDDING_MODEL: 'local:test',
  configureLocalEmbed: () => {},
  localEmbeddingAvailable: () => false,
  embedLocalDocuments: async () => [],
  embedLocalQuery: async () => null,
  stopLocalEmbedding: async () => {},
}))

vi.mock('../electron/lib/inference.js', () => ({
  completeText: vi.fn(async () => ''),
}))

vi.mock('../electron/lib/store.js', () => ({
  readSettings: () => ({}),
}))

interface BookSource {
  id: string
  name: string
  pageCount: number
  contentsPage?: number | null
  tocRanges?: Array<{ title: string; startPage: number; endPage: number; level?: number }>
  embeddings?: Array<{ page: number; vector: number[] }>
}

interface StudentTurn {
  message: string
  lastCitedPages: number[]
  history?: Array<{ role: string; content: string }>
}

interface TurnResult {
  text: string
  intent: string
  notInBook?: boolean
  pages?: number[]
  plan?: string
}

interface Engine {
  runTurn: (turn: StudentTurn, source: BookSource, deps: { search: (query: string) => Promise<number[]> }, limits?: unknown, options?: { assumeBook?: boolean }) => Promise<TurnResult>
}

interface JobResult {
  text: string
  intent?: string
  citations?: Array<{ sourceId: string; page: number }>
  plan?: string
  artifacts?: unknown[]
  stopped?: boolean
}

interface SourcesModule {
  isPlausibleStructure(toc: Array<{ title: string; startPage: number; endPage: number; level?: number }>, pageCount: number): boolean
}

const roots: string[] = []
const previousUserData = process.env.LOCY_USER_DATA

async function loadModules() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'locy-retrieval-'))
  roots.push(root)
  process.env.LOCY_USER_DATA = root
  vi.resetModules()
  const bridge = await import('../electron/lib/harness-bridge.js') as unknown as {
    runHarnessJob: (payload: Record<string, unknown>, emit: (event: unknown) => void, job: Record<string, unknown>, overrides?: { engine?: Engine }) => Promise<JobResult | null>
  }
  const sources = await import('../electron/lib/sources.js') as unknown as SourcesModule
  return { root, bridge, sources }
}

async function createSource(root: string, { pageCount, pages, toc = [], meta = {} }: { pageCount: number; pages: Array<{ pageNumber: number; text: string }>; toc?: unknown[]; meta?: Record<string, unknown> }) {
  const id = crypto.randomUUID()
  const dir = path.join(root, 'sources', id)
  await fs.mkdir(path.join(dir, 'pages'), { recursive: true })
  const now = new Date().toISOString()
  await fs.writeFile(path.join(dir, 'meta.json'), JSON.stringify({
    id,
    name: 'scanned-book.pdf',
    filename: 'scanned-book.pdf',
    kind: 'pdf',
    status: 'ready',
    ready: true,
    pageCount,
    createdAt: now,
    updatedAt: now,
    ...meta,
  }), 'utf8')
  const byNumber = new Map(pages.map((page) => [page.pageNumber, page.text]))
  for (let number = 1; number <= pageCount; number += 1) {
    const text = byNumber.get(number)
    const page = text === undefined
      ? { pageNumber: number, text: '', blank: true, ocrAttempted: true, needsOcr: false, extractionMethod: 'blank', pageKind: 'blank' }
      : { pageNumber: number, text, extractionMethod: 'ocr-tesseract', reviewStatus: 'unreviewed', needsOcr: false, ocrAttempted: true, pageKind: 'theory' }
    await fs.writeFile(path.join(dir, 'pages', `${number}.json`), JSON.stringify(page), 'utf8')
  }
  await fs.writeFile(path.join(dir, 'toc.json'), JSON.stringify(toc), 'utf8')
  return { id, dir }
}

async function writeChunks(dir: string, pages: Array<{ pageNumber: number; text: string }>) {
  const chunks = pages
    .filter((page) => String(page.text || '').trim())
    .map((page, order) => ({
      id: `chunk-${page.pageNumber}`,
      sourceId: path.basename(dir),
      pageStart: page.pageNumber,
      pageEnd: page.pageNumber,
      text: page.text,
      normalizedText: page.text.toLowerCase(),
      wordCount: page.text.split(/\s+/).filter(Boolean).length,
      order,
    }))
  await fs.writeFile(path.join(dir, 'chunks.json'), JSON.stringify(chunks), 'utf8')
}

function fakeEngine(calls: Array<{ turn: StudentTurn; source: BookSource; options?: { assumeBook?: boolean } }>): Engine {
  return {
    runTurn: async (turn, source, _deps, _limits, options) => {
      calls.push({ turn, source: JSON.parse(JSON.stringify(source)) as BookSource, options })
      if (calls.length === 1) {
        return { text: 'This book doesn\'t cover that — nothing in "scanned-book.pdf" answers it.', intent: 'explain', notInBook: true, pages: [], plan: 'menu: not found' }
      }
      return { text: 'Deepfakes are synthetic media produced with generative models (p. 140).', intent: 'explain', notInBook: false, pages: [140], plan: 'read pp. 139-141' }
    },
  }
}

function vectorOf(length: number, seed: number) {
  return Array.from({ length }, (_, index) => Number(((seed + index) / 1000).toFixed(6)))
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })))
  if (previousUserData === undefined) delete process.env.LOCY_USER_DATA
  else process.env.LOCY_USER_DATA = previousUserData
  vi.resetModules()
})

describe('retrieval regressions', () => {
  const multiUnitToc = [
    { title: 'Unit 1 — Cells', level: 0, startPage: 1, endPage: 10 },
    { title: 'Unit 2 — Energy', level: 0, startPage: 11, endPage: 20 },
    { title: 'Unit 3 — Genetics', level: 0, startPage: 21, endPage: 30 },
  ]
  const multiUnitPages = [
    { pageNumber: 5, text: 'Cells are the building blocks of living things and carry genetic material.' },
    { pageNumber: 15, text: 'Energy is released when chemical bonds break during respiration.' },
    { pageNumber: 25, text: 'Genetics explains how traits pass from parents to offspring.' },
  ]

  it('blocks chat while OCR pages are unread even when a TOC exists', async () => {
    const { root, bridge } = await loadModules()
    const { id, dir } = await createSource(root, {
      pageCount: 3,
      pages: [{ pageNumber: 1, text: 'A readable first page with enough words for the index and search chunks.' }],
      toc: [{ title: 'Unit 1', level: 0, startPage: 1, endPage: 3 }],
    })
    await fs.writeFile(path.join(dir, 'pages', '2.json'), JSON.stringify({
      pageNumber: 2,
      text: '',
      extractionMethod: 'none',
      needsOcr: true,
    }), 'utf8')
    const calls: Array<{ turn: StudentTurn; source: BookSource }> = []
    const engine: Engine = { runTurn: async (turn, source) => { calls.push({ turn, source }); return { text: 'should not run', intent: 'explain' } } }

    const result = await bridge.runHarnessJob(
      { sourceIds: [id], message: 'what is on page 1', conversationId: 'c1', providerId: 'cloud', modelId: 'm' },
      () => {},
      {},
      { engine },
    )

    expect(calls).toHaveLength(0)
    expect(result?.plan).toContain('OCR')
  })

  it('returns the model refusal instead of retrying with keyword pages', async () => {
    const { root, bridge, sources } = await loadModules()
    const { id, dir } = await createSource(root, {
      pageCount: 150,
      pages: [
        {
          pageNumber: 3,
          text: [
            'Contents',
            'Introduction 5',
            'Cells and Energy 18',
            'Photosynthesis 45',
            'Artificial Intelligence and Deepfakes 139',
            'Ethics of AI 145',
          ].join('\n'),
        },
        { pageNumber: 140, text: 'Artificial Intelligence and Deepfake generation explains how synthetic media is produced and detected.' },
      ],
      toc: [{ title: 'Unit 1', level: 0, startPage: 140, endPage: 150 }],
    })

    const calls: Array<{ turn: StudentTurn; source: BookSource; options?: { assumeBook?: boolean } }> = []
    const result = await bridge.runHarnessJob(
      { sourceIds: [id], message: 'what is a deepfake', conversationId: 'c1', providerId: 'cloud', modelId: 'm' },
      () => {},
      {},
      { engine: fakeEngine(calls) },
    )

    expect(calls).toHaveLength(1)
    expect(calls[0].source.tocRanges?.length).toBeGreaterThan(0)
    expect(calls[0].source.tocRanges?.some((entry) => String(entry.title).startsWith('Keyword match'))).toBe(false)
    expect(calls[0].source.embeddings).toBeUndefined()
    expect(calls[0].options?.assumeBook).toBeFalsy()
    expect(String(result?.text || '')).toMatch(/doesn't cover|does not cover|not covered/i)

    const toc = JSON.parse(await fs.readFile(path.join(dir, 'toc.json'), 'utf8')) as Array<{ title: string; startPage: number; endPage: number; level?: number }>
    expect(Array.isArray(toc)).toBe(true)
    if (toc.length) expect(sources.isPlausibleStructure(toc, 150)).toBe(true)
    expect(toc.length === 1 && toc[0].startPage > 100).toBe(false)
  })

  it('resolves a named unit as a hint without narrowing the book map', async () => {
    const { root, bridge } = await loadModules()
    const { id, dir } = await createSource(root, { pageCount: 30, pages: multiUnitPages, toc: multiUnitToc, meta: { kinds: {} } })
    await writeChunks(dir, multiUnitPages)
    const calls: Array<{ turn: StudentTurn; source: BookSource; options?: { assumeBook?: boolean } }> = []
    const engine: Engine = {
      runTurn: async (turn, source, _deps, _limits, options) => {
        calls.push({ turn, source: JSON.parse(JSON.stringify(source)) as BookSource, options })
        const hintedUnitTwo = turn.lastCitedPages.some((page) => page >= 11 && page <= 20)
        if (!hintedUnitTwo) return { text: 'This book doesn\'t cover that.', intent: 'explain', notInBook: true, pages: [] }
        return { text: 'Unit 2 explains energy release (p. 15).', intent: 'explain', notInBook: false, pages: [15], plan: 'read unit 2' }
      },
    }

    const result = await bridge.runHarnessJob(
      { sourceIds: [id], message: 'dump unit 2 conclusion', conversationId: 'c1', providerId: 'cloud', modelId: 'm' },
      () => {},
      {},
      { engine },
    )

    expect(calls).toHaveLength(1)
    const ranges = calls[0].source.tocRanges || []
    expect(ranges.map((entry) => entry.title)).toEqual(['Unit 1 — Cells', 'Unit 2 — Energy', 'Unit 3 — Genetics'])
    expect(calls[0].turn.lastCitedPages).toContain(15)
    expect(calls[0].turn.lastCitedPages.every((page) => page >= 11 && page <= 20)).toBe(true)
    expect(calls[0].options?.assumeBook).toBeFalsy()
    expect(String(result?.text || '')).not.toMatch(/doesn't cover|does not cover|not covered/i)
  })

  it('inherits the previous unit for a "that unit" follow-up', async () => {
    const { root, bridge } = await loadModules()
    const { id, dir } = await createSource(root, { pageCount: 30, pages: multiUnitPages, toc: multiUnitToc, meta: { kinds: {} } })
    await writeChunks(dir, multiUnitPages)
    const calls: Array<{ turn: StudentTurn; source: BookSource; options?: { assumeBook?: boolean } }> = []
    const engine: Engine = {
      runTurn: async (turn, source, _deps, _limits, options) => {
        calls.push({ turn, source: JSON.parse(JSON.stringify(source)) as BookSource, options })
        return { text: 'Here is that unit.', intent: 'explain', notInBook: false, pages: [] }
      },
    }

    await bridge.runHarnessJob(
      { sourceIds: [id], message: 'explain unit 3', conversationId: 'c1', providerId: 'cloud', modelId: 'm' },
      () => {}, {}, { engine },
    )
    await bridge.runHarnessJob(
      {
        sourceIds: [id],
        message: 'and that unit?',
        conversationId: 'c1',
        recentMessages: [{ role: 'user', content: 'explain unit 3' }],
        providerId: 'cloud',
        modelId: 'm',
      },
      () => {}, {}, { engine },
    )

    expect(calls).toHaveLength(2)
    const secondRanges = calls[1].source.tocRanges || []
    expect(secondRanges.map((entry) => entry.title)).toEqual(['Unit 1 — Cells', 'Unit 2 — Energy', 'Unit 3 — Genetics'])
    expect(calls[1].turn.lastCitedPages).toContain(25)
    expect(calls[1].turn.lastCitedPages.every((page) => page >= 21 && page <= 30)).toBe(true)
    expect(calls[1].options?.assumeBook).toBeFalsy()
  })

  it('still uses keyword search for a book without a TOC', async () => {
    const { root, bridge } = await loadModules()
    const pages = [{ pageNumber: 5, text: 'Quantum zebra recall tokens explain memory in enough words for the search index.' }]
    const { id, dir } = await createSource(root, { pageCount: 20, pages, toc: [], meta: { kinds: {} } })
    await writeChunks(dir, pages)
    const calls: Array<{ turn: StudentTurn; source: BookSource; options?: { assumeBook?: boolean } }> = []
    const engine: Engine = {
      runTurn: async (turn, source, _deps, _limits, options) => {
        calls.push({ turn, source: JSON.parse(JSON.stringify(source)) as BookSource, options })
        return { text: 'Quantum zebra tokens are explained on p. 5.', intent: 'explain', notInBook: false, pages: [5] }
      },
    }

    await bridge.runHarnessJob(
      { sourceIds: [id], message: 'quantum zebra', conversationId: 'c1', providerId: 'cloud', modelId: 'm' },
      () => {}, {}, { engine },
    )

    expect(calls).toHaveLength(1)
    expect(calls[0].source.tocRanges).toBeUndefined()
    expect(calls[0].turn.lastCitedPages).toContain(5)
    expect(calls[0].options?.assumeBook).toBeFalsy()
  })

  it('does not inject keyword pages before the turn when a TOC exists', async () => {
    const { root, bridge } = await loadModules()
    const pages = [{ pageNumber: 15, text: 'Zebraquantum appears only here in a sentence long enough to be indexed properly.' }]
    const toc = [{ title: 'Unit 1', level: 0, startPage: 1, endPage: 10 }, { title: 'Unit 2', level: 0, startPage: 11, endPage: 20 }]
    const { id, dir } = await createSource(root, { pageCount: 20, pages, toc, meta: { kinds: {} } })
    await writeChunks(dir, pages)
    const calls: Array<{ turn: StudentTurn; source: BookSource; options?: { assumeBook?: boolean } }> = []
    const engine: Engine = {
      runTurn: async (turn, source, _deps, _limits, options) => {
        calls.push({ turn, source: JSON.parse(JSON.stringify(source)) as BookSource, options })
        return { text: 'It is in unit 2.', intent: 'explain', notInBook: false, pages: [15] }
      },
    }

    await bridge.runHarnessJob(
      { sourceIds: [id], message: 'zebraquantum', conversationId: 'c1', providerId: 'cloud', modelId: 'm' },
      () => {}, {}, { engine },
    )

    expect(calls).toHaveLength(1)
    expect(calls[0].source.tocRanges?.some((entry) => String(entry.title).startsWith('Keyword match'))).toBe(false)
    expect(calls[0].turn.lastCitedPages).not.toContain(15)
  })

  it('returns a refused TOC answer instead of retrying with keyword pages', async () => {
    const { root, bridge } = await loadModules()
    const pages = [{ pageNumber: 15, text: 'Zebraquantum appears only here in a sentence long enough to be indexed properly.' }]
    const toc = [{ title: 'Unit 1', level: 0, startPage: 1, endPage: 10 }]
    const { id, dir } = await createSource(root, { pageCount: 20, pages, toc, meta: { kinds: {} } })
    await writeChunks(dir, pages)
    const calls: Array<{ turn: StudentTurn; source: BookSource; options?: { assumeBook?: boolean } }> = []
    const engine: Engine = {
      runTurn: async (turn, source, _deps, _limits, options) => {
        calls.push({ turn, source: JSON.parse(JSON.stringify(source)) as BookSource, options })
        return { text: 'This book doesn\'t cover that.', intent: 'explain', notInBook: true, pages: [] }
      },
    }

    const result = await bridge.runHarnessJob(
      { sourceIds: [id], message: 'zebraquantum', conversationId: 'c1', providerId: 'cloud', modelId: 'm' },
      () => {}, {}, { engine },
    )

    expect(calls).toHaveLength(1)
    expect(calls[0].source.tocRanges?.some((entry) => entry.startPage === 15)).toBe(false)
    expect(calls[0].turn.lastCitedPages).not.toContain(15)
    expect(calls[0].options?.assumeBook).toBeFalsy()
    expect(String(result?.text || '')).toMatch(/doesn't cover|does not cover|not covered/i)
  })

  it('reuses the unit scope and cited pages for a "conclusion not explanation" follow-up', async () => {
    const { root, bridge } = await loadModules()
    const { id, dir } = await createSource(root, { pageCount: 30, pages: multiUnitPages, toc: multiUnitToc, meta: { kinds: {} } })
    await writeChunks(dir, multiUnitPages)
    const calls: Array<{ turn: StudentTurn; source: BookSource; options?: { assumeBook?: boolean } }> = []
    const engine: Engine = {
      runTurn: async (turn, source, _deps, _limits, options) => {
        calls.push({ turn, source: JSON.parse(JSON.stringify(source)) as BookSource, options })
        const coversPage = (source.tocRanges || []).some((entry) => 15 >= entry.startPage && 15 <= entry.endPage)
        if (!coversPage || !turn.lastCitedPages.includes(15)) {
          return { text: 'This book doesn\'t cover that.', intent: 'explain', notInBook: true, pages: [] }
        }
        return { text: 'In conclusion, respiration releases energy (p. 15).', intent: 'explain', notInBook: false, pages: [15] }
      },
    }

    await bridge.runHarnessJob(
      { sourceIds: [id], message: 'explain unit 2', conversationId: 'c1', providerId: 'cloud', modelId: 'm' },
      () => {}, {}, { engine },
    )
    const result = await bridge.runHarnessJob(
      {
        sourceIds: [id],
        message: 'I told you conclusion not explanation',
        conversationId: 'c1',
        recentMessages: [
          { role: 'user', content: 'explain unit 2' },
          { role: 'assistant', content: 'Energy is released when bonds break during respiration (p. 15).' },
        ],
        providerId: 'cloud',
        modelId: 'm',
      },
      () => {}, {}, { engine },
    )

    expect(calls).toHaveLength(2)
    const second = calls[1]
    expect(second.source.tocRanges?.map((entry) => entry.title)).toEqual(['Unit 1 — Cells', 'Unit 2 — Energy', 'Unit 3 — Genetics'])
    expect(second.turn.lastCitedPages).toContain(15)
    expect(second.options?.assumeBook).toBeFalsy()
    expect(String(result?.text || '')).not.toMatch(/doesn't cover|does not cover|not covered/i)
  })

  it('searches the named topic on a meta request instead of reusing the old cited pages', async () => {
    const { root, bridge } = await loadModules()
    const pages = [
      { pageNumber: 99, text: 'A long chapter about smoking and algorithms in enough words for the search index to keep it.' },
      { pageNumber: 140, text: 'Deepfake generation explains how synthetic media is produced and detected in enough words for the index.' },
    ]
    const { id, dir } = await createSource(root, { pageCount: 150, pages, toc: [], meta: { kinds: {} } })
    await writeChunks(dir, pages)
    const calls: Array<{ turn: StudentTurn; source: BookSource; options?: { assumeBook?: boolean } }> = []
    const searches: Array<{ query: string; hits: number[] }> = []
    const engine: Engine = {
      runTurn: async (turn, source, deps, _limits, options) => {
        calls.push({ turn, source: JSON.parse(JSON.stringify(source)) as BookSource, options })
        searches.push({ query: turn.message, hits: await deps.search(turn.message) })
        return { text: 'Deepfakes are synthetic media (p. 140).', intent: 'explain', notInBook: false, pages: [140] }
      },
    }

    await bridge.runHarnessJob(
      {
        sourceIds: [id],
        message: 'give me conclusion for deepfake',
        conversationId: 'c1',
        lastCitedPages: [96, 97, 98, 99, 100, 101, 102, 103],
        recentMessages: [
          { role: 'user', content: 'what does the book say about smoking and algorithms' },
          { role: 'assistant', content: 'Smoking and algorithms are discussed on pp. 96-103.' },
        ],
        providerId: 'cloud',
        modelId: 'm',
      },
      () => {}, {}, { engine },
    )

    expect(calls).toHaveLength(1)
    expect(calls[0].turn.lastCitedPages.some((page) => page >= 96 && page <= 103)).toBe(false)
    expect(calls[0].turn.lastCitedPages).toContain(140)
    expect(searches).toHaveLength(1)
    expect(searches[0].query).toBe('give me conclusion for deepfake')
    expect(searches[0].hits).toContain(140)
  })

  it('keeps a pure meta request as a follow-up on the pages already cited', async () => {
    const { root, bridge } = await loadModules()
    const pages = [{ pageNumber: 99, text: 'A long chapter about smoking and algorithms in enough words for the search index to keep it.' }]
    const { id, dir } = await createSource(root, { pageCount: 150, pages, toc: [], meta: { kinds: {} } })
    await writeChunks(dir, pages)
    const calls: Array<{ turn: StudentTurn; source: BookSource; options?: { assumeBook?: boolean } }> = []
    const engine: Engine = {
      runTurn: async (turn, source, _deps, _limits, options) => {
        calls.push({ turn, source: JSON.parse(JSON.stringify(source)) as BookSource, options })
        return { text: 'In short, the answer is on pp. 96-103.', intent: 'explain', notInBook: false, pages: [96] }
      },
    }

    await bridge.runHarnessJob(
      {
        sourceIds: [id],
        message: 'summarize what you said',
        conversationId: 'c1',
        lastCitedPages: [96, 97, 98, 99, 100, 101, 102, 103],
        recentMessages: [
          { role: 'user', content: 'what does the book say about smoking and algorithms' },
          { role: 'assistant', content: 'Smoking and algorithms are discussed on pp. 96-103.' },
        ],
        providerId: 'cloud',
        modelId: 'm',
      },
      () => {}, {}, { engine },
    )

    expect(calls).toHaveLength(1)
    expect(calls[0].turn.lastCitedPages).toEqual([96, 97, 98, 99, 100, 101, 102, 103])
  })

  it('lists the units for a unit request without a number instead of refusing', async () => {
    const { root, bridge } = await loadModules()
    const { id, dir } = await createSource(root, { pageCount: 30, pages: multiUnitPages, toc: multiUnitToc, meta: { kinds: {} } })
    await writeChunks(dir, multiUnitPages)
    const calls: Array<{ turn: StudentTurn; source: BookSource; options?: { assumeBook?: boolean } }> = []
    const engine: Engine = {
      runTurn: async (turn, source, _deps, _limits, options) => {
        calls.push({ turn, source: JSON.parse(JSON.stringify(source)) as BookSource, options })
        const ranges = source.tocRanges || []
        const pages = turn.lastCitedPages || []
        if (!pages.length && ranges.length > 1) {
          return { text: `Which unit? ${ranges.map((entry) => entry.title).join(', ')}`, intent: 'explain', notInBook: false, pages: [], plan: 'menu' }
        }
        const unit = ranges.find((entry) => pages.every((page) => page >= entry.startPage && page <= entry.endPage))
        return { text: `Reading ${unit?.title || 'the book'}.`, intent: 'explain', notInBook: false, pages: [] }
      },
    }

    const result = await bridge.runHarnessJob(
      { sourceIds: [id], message: 'dump unit To make me pass all exams', conversationId: 'c1', providerId: 'cloud', modelId: 'm' },
      () => {}, {}, { engine },
    )

    expect((calls[0].source.tocRanges || []).length).toBe(3)
    expect(calls[0].turn.lastCitedPages).toEqual([])
    expect(String(result?.text || '')).toMatch(/which unit\?/i)
    expect(String(result?.text || '')).not.toMatch(/doesn't cover|does not cover|not covered/i)

    await bridge.runHarnessJob(
      { sourceIds: [id], message: 'dump unit genetics', conversationId: 'c1', providerId: 'cloud', modelId: 'm' },
      () => {}, {}, { engine },
    )
    const titledRanges = calls[1].source.tocRanges || []
    expect(titledRanges.map((entry) => entry.title)).toEqual(['Unit 1 — Cells', 'Unit 2 — Energy', 'Unit 3 — Genetics'])
    expect(calls[1].turn.lastCitedPages.every((page) => page >= 21 && page <= 30)).toBe(true)
    expect(calls[1].turn.lastCitedPages.length).toBeGreaterThan(0)
  })

  it('synthesizes one answer for a multi-book question and merges citations', async () => {
    const { root, bridge } = await loadModules()
    const inference = await import('../electron/lib/inference.js') as unknown as { completeText: ReturnType<typeof vi.fn> }
    const biology = await createSource(root, {
      pageCount: 30,
      pages: [{ pageNumber: 15, text: 'Cells are the building blocks of living things and carry genetic material.' }],
      toc: [{ title: 'Unit 1', level: 0, startPage: 1, endPage: 30 }],
      meta: { name: 'Biology' },
    })
    const genetics = await createSource(root, {
      pageCount: 30,
      pages: [{ pageNumber: 25, text: 'Genetics explains how traits pass from parents to offspring.' }],
      toc: [{ title: 'Unit 1', level: 0, startPage: 1, endPage: 30 }],
      meta: { name: 'Genetics' },
    })
    const calls: Array<{ turn: StudentTurn; source: BookSource; options?: { assumeBook?: boolean } }> = []
    const engine: Engine = {
      runTurn: async (turn, source, _deps, _limits, options) => {
        calls.push({ turn, source: JSON.parse(JSON.stringify(source)) as BookSource, options })
        if (source.name === 'Biology') return { text: 'Cells are building blocks (p. 15).', intent: 'explain', notInBook: false, pages: [15, 15], plan: 'read biology' }
        return { text: 'Traits pass through genes (p. 25).', intent: 'explain', notInBook: false, pages: [25], plan: 'read genetics' }
      },
    }
    inference.completeText.mockResolvedValueOnce('Cells build living things (p. 15), and genes pass traits on (p. 25).')

    const result = await bridge.runHarnessJob(
      { sourceIds: [biology.id, genetics.id], message: 'how do cells and genes work', conversationId: 'c1', providerId: 'cloud', modelId: 'm' },
      () => {},
      {},
      { engine },
    )

    expect(calls).toHaveLength(2)
    expect(inference.completeText).toHaveBeenCalledTimes(1)
    expect(result?.text).toBe('Cells build living things (p. 15), and genes pass traits on (p. 25).')
    expect(result?.text).not.toContain('## ')
    expect(result?.citations).toEqual([
      { sourceId: biology.id, page: 15 },
      { sourceId: genetics.id, page: 25 },
    ])
    expect(result?.intent).toBe('explain')
    expect(result?.plan).toBe('read biology | read genetics')
  })

  it('falls back to book sections when synthesis fails or is empty', async () => {
    const { root, bridge } = await loadModules()
    const inference = await import('../electron/lib/inference.js') as unknown as { completeText: ReturnType<typeof vi.fn> }
    const first = await createSource(root, {
      pageCount: 20,
      pages: [{ pageNumber: 5, text: 'The first book page has enough words to be indexed and read.' }],
      toc: [{ title: 'Unit 1', level: 0, startPage: 1, endPage: 20 }],
      meta: { name: 'First' },
    })
    const second = await createSource(root, {
      pageCount: 20,
      pages: [{ pageNumber: 6, text: 'The second book page also has enough words to be indexed.' }],
      toc: [{ title: 'Unit 1', level: 0, startPage: 1, endPage: 20 }],
      meta: { name: 'Second' },
    })
    const engine: Engine = {
      runTurn: async (_turn, source) => (source.name === 'First'
        ? { text: 'First answer (p. 5).', intent: 'explain', notInBook: false, pages: [5], plan: 'one' }
        : { text: 'Second answer (p. 6).', intent: 'explain', notInBook: false, pages: [6], plan: 'two' }),
    }
    const payload = { sourceIds: [first.id, second.id], message: 'compare both books', conversationId: 'c1', providerId: 'cloud', modelId: 'm' }
    const expected = '## First\n\nFirst answer (p. 5).\n\n## Second\n\nSecond answer (p. 6).'

    inference.completeText.mockRejectedValueOnce(new Error('model down'))
    const failed = await bridge.runHarnessJob(payload, () => {}, {}, { engine })
    expect(failed?.text).toBe(expected)
    expect(failed?.citations).toEqual([
      { sourceId: first.id, page: 5 },
      { sourceId: second.id, page: 6 },
    ])

    inference.completeText.mockResolvedValueOnce('   ')
    const empty = await bridge.runHarnessJob(payload, () => {}, {}, { engine })
    expect(empty?.text).toBe(expected)
  })

  it('does not synthesize for a single book', async () => {
    const { root, bridge } = await loadModules()
    const inference = await import('../electron/lib/inference.js') as unknown as { completeText: ReturnType<typeof vi.fn> }
    const { id } = await createSource(root, {
      pageCount: 20,
      pages: [{ pageNumber: 5, text: 'A single book page with enough words for the search index.' }],
      toc: [{ title: 'Unit 1', level: 0, startPage: 1, endPage: 20 }],
      meta: { name: 'Solo' },
    })
    const engine: Engine = {
      runTurn: async () => ({ text: 'Solo answer (p. 5).', intent: 'explain', notInBook: false, pages: [5], plan: 'solo' }),
    }

    const result = await bridge.runHarnessJob(
      { sourceIds: [id], message: 'what is on page 5', conversationId: 'c1', providerId: 'cloud', modelId: 'm' },
      () => {},
      {},
      { engine },
    )

    expect(result?.text).toBe('Solo answer (p. 5).')
    expect(result?.plan).toBe('solo')
    expect(inference.completeText).not.toHaveBeenCalled()
  })

  it('accepts hash-less embeddings when the model and count match', async () => {
    const { root, bridge } = await loadModules()
    const { id, dir } = await createSource(root, {
      pageCount: 4,
      pages: [
        { pageNumber: 1, text: 'The first readable page teaches cells with enough words to be indexed.' },
        { pageNumber: 2, text: 'The second readable page teaches energy with enough words to be indexed.' },
      ],
      meta: { embeddingTotal: 2, embeddingCount: 2, kinds: {} },
    })
    await fs.writeFile(path.join(dir, 'embeddings.json'), JSON.stringify({
      model: 'local:test',
      builtAt: new Date().toISOString(),
      items: [
        { page: 1, vector: vectorOf(1024, 0.1) },
        { page: 2, vector: vectorOf(1024, 0.2) },
      ],
    }), 'utf8')
    const calls: Array<{ turn: StudentTurn; source: BookSource; options?: { assumeBook?: boolean } }> = []

    await bridge.runHarnessJob(
      { sourceIds: [id], message: 'what do the pages teach', conversationId: 'c1', providerId: 'cloud', modelId: 'm' },
      () => {},
      {},
      { engine: fakeEngine(calls) },
    )

    expect(calls).toHaveLength(1)
    expect(calls[0].source.embeddings).toHaveLength(2)
    expect(calls[0].source.embeddings?.map((item) => item.page)).toEqual([1, 2])
    expect(calls[0].source.embeddings?.every((item) => item.vector.length === 1024)).toBe(true)
  })

  it('still rejects embeddings from a different model and logs why', async () => {
    const { root, bridge } = await loadModules()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const { id, dir } = await createSource(root, {
        pageCount: 2,
        pages: [{ pageNumber: 1, text: 'A readable page with enough words for the search index to keep it.' }],
        meta: { embeddingTotal: 1, embeddingCount: 1, kinds: {} },
      })
      const marker = 0.987654321
      await fs.writeFile(path.join(dir, 'embeddings.json'), JSON.stringify({
        model: 'some-other-model',
        items: [{ page: 1, vector: [marker, marker, marker] }],
      }), 'utf8')
      const calls: Array<{ turn: StudentTurn; source: BookSource; options?: { assumeBook?: boolean } }> = []

      await bridge.runHarnessJob(
        { sourceIds: [id], message: 'what is on page 1', conversationId: 'c1', providerId: 'cloud', modelId: 'm' },
        () => {},
        {},
        { engine: fakeEngine(calls) },
      )

      expect(calls).toHaveLength(1)
      expect(calls[0].source.embeddings).toBeUndefined()
      const lines = warn.mock.calls.map((args) => args.map(String).join(' '))
      expect(lines.some((line) => /LOCY: embeddings ignored/.test(line))).toBe(true)
      expect(lines.some((line) => line.includes(String(marker)))).toBe(false)
    } finally {
      warn.mockRestore()
    }
  })

  it('splits a numbered message into one run per task', async () => {
    const { root, bridge } = await loadModules()
    const { id } = await createSource(root, {
      pageCount: 20,
      pages: [{ pageNumber: 5, text: 'A page with enough words for the index and the harness.' }],
      toc: [{ title: 'Unit 1', level: 0, startPage: 1, endPage: 20 }],
      meta: { name: 'Science' },
    })
    const messages: string[] = []
    const engine: Engine = {
      runTurn: async (turn) => {
        messages.push(turn.message)
        return { text: `Answer to ${turn.message}`, intent: 'explain', notInBook: false, pages: [5] }
      },
    }

    const result = await bridge.runHarnessJob(
      {
        sourceIds: [id],
        message: '1- explain lesson one in first unit in science 2- explain deepfake in ict 3- solve the exam',
        conversationId: 'c1',
        providerId: 'cloud',
        modelId: 'm',
      },
      () => {}, {}, { engine },
    )

    expect(messages).toEqual([
      'explain lesson one in first unit in science',
      'explain deepfake in ict',
      'solve the exam',
    ])
    expect(result?.text).toBe([
      '**1.** Answer to explain lesson one in first unit in science',
      '**2.** Answer to explain deepfake in ict',
      '**3.** Answer to solve the exam',
    ].join('\n\n'))
  })

  it('keeps a normal message as a single run', async () => {
    const { root, bridge } = await loadModules()
    const { id } = await createSource(root, {
      pageCount: 20,
      pages: [{ pageNumber: 5, text: 'A page with enough words for the index and the harness.' }],
      toc: [{ title: 'Unit 1', level: 0, startPage: 1, endPage: 20 }],
      meta: { name: 'Science' },
    })
    const messages: string[] = []
    const engine: Engine = {
      runTurn: async (turn) => {
        messages.push(turn.message)
        return { text: `Answer to ${turn.message}`, intent: 'explain', notInBook: false, pages: [5] }
      },
    }

    const result = await bridge.runHarnessJob(
      { sourceIds: [id], message: 'what is on page 5', conversationId: 'c1', providerId: 'cloud', modelId: 'm' },
      () => {}, {}, { engine },
    )

    expect(messages).toEqual(['what is on page 5'])
    expect(result?.text).toBe('Answer to what is on page 5')
  })

  it('caps a numbered list at four tasks', async () => {
    const { root, bridge } = await loadModules()
    const { id } = await createSource(root, {
      pageCount: 20,
      pages: [{ pageNumber: 5, text: 'A page with enough words for the index and the harness.' }],
      toc: [{ title: 'Unit 1', level: 0, startPage: 1, endPage: 20 }],
      meta: { name: 'Science' },
    })
    const messages: string[] = []
    const engine: Engine = {
      runTurn: async (turn) => {
        messages.push(turn.message)
        return { text: `Answer to ${turn.message}`, intent: 'explain', notInBook: false, pages: [5] }
      },
    }

    const result = await bridge.runHarnessJob(
      {
        sourceIds: [id],
        message: '1- first task about cells 2- second task about energy 3- third task about genes 4- fourth task about exams 5- fifth task about ethics',
        conversationId: 'c1',
        providerId: 'cloud',
        modelId: 'm',
      },
      () => {}, {}, { engine },
    )

    expect(messages).toHaveLength(4)
    expect(messages[3]).toBe('fourth task about exams')
    expect(result?.text).toContain('**4.**')
    expect(result?.text).not.toContain('**5.**')
  })

  it('does not split numeric ranges, dates, or a single marker into tasks', async () => {
    const { root, bridge } = await loadModules()
    const { id } = await createSource(root, {
      pageCount: 20,
      pages: [{ pageNumber: 5, text: 'A page with enough words for the index and the harness.' }],
      toc: [{ title: 'Unit 1', level: 0, startPage: 1, endPage: 20 }],
      meta: { name: 'Science' },
    })
    const messages = [
      'explain pages 1 - 10 and pages 2 - 20 carefully',
      'compare grades 9 - 10 and 11 - 12',
      'schedule 1 - 5 - 2020 and 2 - 6 - 2020',
      'explain unit 1 - lesson 2',
      'اشرح الصفحات ١ - ١٠ و ٢ - ٢٠',
    ]
    const seen: string[] = []
    const engine: Engine = {
      runTurn: async (turn) => {
        seen.push(turn.message)
        return { text: 'answer', intent: 'explain', notInBook: false, pages: [5] }
      },
    }

    for (const message of messages) {
      await bridge.runHarnessJob(
        { sourceIds: [id], message, conversationId: 'c1', providerId: 'cloud', modelId: 'm' },
        () => {}, {}, { engine },
      )
    }

    expect(seen).toEqual(messages)
  })

  it('splits numbered tasks written with Extended Arabic-Indic digits', async () => {
    const { root, bridge } = await loadModules()
    const { id } = await createSource(root, {
      pageCount: 20,
      pages: [{ pageNumber: 5, text: 'A page with enough words for the index and the harness.' }],
      toc: [{ title: 'Unit 1', level: 0, startPage: 1, endPage: 20 }],
      meta: { name: 'Science' },
    })
    const messages: string[] = []
    const engine: Engine = {
      runTurn: async (turn) => {
        messages.push(turn.message)
        return { text: `Answer to ${turn.message}`, intent: 'explain', notInBook: false, pages: [5] }
      },
    }

    await bridge.runHarnessJob(
      { sourceIds: [id], message: '۱- explain lesson one in science ۲- explain deepfake in ict', conversationId: 'c1', providerId: 'cloud', modelId: 'm' },
      () => {}, {}, { engine },
    )

    expect(messages).toEqual(['explain lesson one in science', 'explain deepfake in ict'])
  })

  it('returns the completed tasks when a later task stops', async () => {
    const { root, bridge } = await loadModules()
    const { id } = await createSource(root, {
      pageCount: 20,
      pages: [{ pageNumber: 5, text: 'A page with enough words for the index and the harness.' }],
      toc: [{ title: 'Unit 1', level: 0, startPage: 1, endPage: 20 }],
      meta: { name: 'Science' },
    })
    let calls = 0
    const engine: Engine = {
      runTurn: async () => {
        calls += 1
        if (calls === 2) throw Object.assign(new Error('cancelled'), { name: 'CancelledError' })
        return { text: `Task ${calls} answer`, intent: 'explain', notInBook: false, pages: [5] }
      },
    }

    const result = await bridge.runHarnessJob(
      {
        sourceIds: [id],
        message: '1- first task about cells 2- second task about energy 3- third task about genes',
        conversationId: 'c1',
        providerId: 'cloud',
        modelId: 'm',
      },
      () => {}, {}, { engine },
    )

    expect(calls).toBe(2)
    expect(result?.text).toBe('**1.** Task 1 answer')
    expect(result?.stopped).toBe(true)
  })

  it('starts each task with a clean citation and history window', async () => {
    const { root, bridge } = await loadModules()
    const { id } = await createSource(root, {
      pageCount: 20,
      pages: [{ pageNumber: 5, text: 'A page with enough words for the index and the harness.' }],
      toc: [{ title: 'Unit 1', level: 0, startPage: 1, endPage: 20 }],
      meta: { name: 'Science' },
    })
    const full = '1- first task about cells 2- second task about energy'
    const turns: StudentTurn[] = []
    const engine: Engine = {
      runTurn: async (turn) => {
        turns.push({ message: turn.message, lastCitedPages: turn.lastCitedPages, history: turn.history })
        return { text: `Answer to ${turn.message}`, intent: 'explain', notInBook: false, pages: [5] }
      },
    }

    await bridge.runHarnessJob(
      {
        sourceIds: [id],
        message: full,
        lastCitedPages: [5],
        recentMessages: [
          { role: 'user', content: full },
          { role: 'user', content: 'an earlier real question' },
        ],
        conversationId: 'c1',
        providerId: 'cloud',
        modelId: 'm',
      },
      () => {}, {}, { engine },
    )

    expect(turns).toHaveLength(2)
    expect(turns.every((turn) => turn.lastCitedPages.length === 0)).toBe(true)
    expect(turns.every((turn) => turn.history?.length === 1)).toBe(true)
    expect(turns[0].history).toEqual([{ role: 'user', content: 'an earlier real question' }])
  })

  it('runs the focused source first in multi-source mode', async () => {
    const { root, bridge } = await loadModules()
    const first = await createSource(root, {
      pageCount: 20,
      pages: [{ pageNumber: 5, text: 'A page with enough words for the index and the harness.' }],
      toc: [{ title: 'Unit 1', level: 0, startPage: 1, endPage: 20 }],
      meta: { name: 'First' },
    })
    const second = await createSource(root, {
      pageCount: 20,
      pages: [{ pageNumber: 6, text: 'Another page with enough words for the index and the harness.' }],
      toc: [{ title: 'Unit 1', level: 0, startPage: 1, endPage: 20 }],
      meta: { name: 'Second' },
    })
    const order: string[] = []
    const engine: Engine = {
      runTurn: async (_turn, source) => {
        order.push(source.name)
        return { text: `${source.name} answer (p. 5).`, intent: 'explain', notInBook: false, pages: [5] }
      },
    }

    await bridge.runHarnessJob(
      {
        sourceIds: [first.id, second.id],
        focus: { sourceId: second.id, sourceName: 'Second' },
        message: 'explain both books',
        conversationId: 'c1',
        providerId: 'cloud',
        modelId: 'm',
      },
      () => {}, {}, { engine },
    )

    expect(order).toEqual(['Second', 'First'])
  })

  it('keeps only the real recent messages in the engine history', async () => {
    const { root, bridge } = await loadModules()
    const { id } = await createSource(root, {
      pageCount: 20,
      pages: [{ pageNumber: 5, text: 'A page with enough words for the index and the harness.' }],
      toc: [{ title: 'Unit 1', level: 0, startPage: 1, endPage: 20 }],
      meta: { name: 'a.pdf' },
    })
    const recentMessages = [
      { role: 'user', content: 'first real question' },
      { role: 'assistant', content: 'first real answer' },
      { role: 'user', content: 'second real question' },
    ]
    let history: Array<{ role: string; content: string }> = []
    const engine: Engine = {
      runTurn: async (turn) => {
        history = turn.history || []
        return { text: 'answer', intent: 'explain', notInBook: false, pages: [5] }
      },
    }

    await bridge.runHarnessJob(
      { sourceIds: [id], recentMessages, message: 'follow up', conversationId: 'c1', providerId: 'cloud', modelId: 'm' },
      () => {}, {}, { engine },
    )

    expect(history).toEqual(recentMessages.map((message) => ({ role: message.role, content: message.content })))
    expect(history.some((entry) => entry.content.startsWith('Session context:'))).toBe(false)
  })

  it('synthesizes when two non-refusing sources answer without book intents', async () => {
    const { root, bridge } = await loadModules()
    const inference = await import('../electron/lib/inference.js') as unknown as { completeText: ReturnType<typeof vi.fn> }
    const first = await createSource(root, {
      pageCount: 20,
      pages: [{ pageNumber: 5, text: 'A page with enough words for the index and the harness.' }],
      toc: [{ title: 'Unit 1', level: 0, startPage: 1, endPage: 20 }],
      meta: { name: 'First' },
    })
    const second = await createSource(root, {
      pageCount: 20,
      pages: [{ pageNumber: 6, text: 'Another page with enough words for the index and the harness.' }],
      toc: [{ title: 'Unit 1', level: 0, startPage: 1, endPage: 20 }],
      meta: { name: 'Second' },
    })
    const engine: Engine = {
      runTurn: async (_turn, source) => ({ text: `${source.name} chat answer.`, intent: 'chat', notInBook: false, pages: [5] }),
    }
    inference.completeText.mockResolvedValueOnce('One merged chat answer.')

    const result = await bridge.runHarnessJob(
      { sourceIds: [first.id, second.id], message: 'say hi', conversationId: 'c1', providerId: 'cloud', modelId: 'm' },
      () => {}, {}, { engine },
    )

    expect(inference.completeText).toHaveBeenCalledTimes(1)
    expect(result?.text).toBe('One merged chat answer.')
  })

  it('does not synthesize a refusing book with an answering book', async () => {
    const { root, bridge } = await loadModules()
    const inference = await import('../electron/lib/inference.js') as unknown as { completeText: ReturnType<typeof vi.fn> }
    const refusing = await createSource(root, {
      pageCount: 20,
      pages: [{ pageNumber: 5, text: 'A page with enough words for the index and the harness.' }],
      toc: [{ title: 'Unit 1', level: 0, startPage: 1, endPage: 20 }],
      meta: { name: 'Refusing' },
    })
    const answering = await createSource(root, {
      pageCount: 20,
      pages: [{ pageNumber: 6, text: 'Another page with enough words for the index and the harness.' }],
      toc: [{ title: 'Unit 1', level: 0, startPage: 1, endPage: 20 }],
      meta: { name: 'Answering' },
    })
    const engine: Engine = {
      runTurn: async (_turn, source) => (source.name === 'Refusing'
        ? { text: 'This book doesn\'t cover that.', intent: 'explain', notInBook: true, pages: [] }
        : { text: 'The answer is on p. 6.', intent: 'explain', notInBook: false, pages: [6] }),
    }

    const result = await bridge.runHarnessJob(
      { sourceIds: [refusing.id, answering.id], message: 'explain deepfake', conversationId: 'c1', providerId: 'cloud', modelId: 'm' },
      () => {}, {}, { engine },
    )

    expect(inference.completeText).not.toHaveBeenCalled()
    expect(result?.text).toBe('The answer is on p. 6.')
    expect(result?.citations).toEqual([{ sourceId: answering.id, page: 6 }])
  })
})
