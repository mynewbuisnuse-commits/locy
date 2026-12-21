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

const embedState = vi.hoisted(() => ({
  available: false,
  calls: [] as string[][],
}))

vi.mock('../electron/lib/embed-local.js', () => ({
  LOCAL_EMBEDDING_MODEL: 'local:test',
  configureLocalEmbed: () => {},
  localEmbeddingAvailable: () => embedState.available,
  embedLocalDocuments: async (texts: string[]) => {
    embedState.calls.push(texts)
    return texts.map((text) => [text.length, 1, 0])
  },
  stopLocalEmbedding: async () => {},
}))

const cloudState = vi.hoisted(() => ({
  available: false,
  visionReply: '',
  routerReply: '',
  chatModel: 'test-model',
  visionModel: 'test-vision-model',
  visionHandler: null as null | ((call: { model: string; prompt: string; imageDataUrl: string }) => Promise<string>),
  calls: [] as string[],
  visionPrompts: [] as string[],
  visionModels: [] as string[],
  labelReply: '',
  labelHandler: null as null | ((call: { systemPrompt: string; messages: Array<{ role: string; content: string }>; responseFormat?: unknown }) => Promise<string>),
  labelPrompts: [] as string[],
  labelFormats: [] as unknown[],
  labelCalls: 0,
}))

vi.mock('../electron/lib/cloud.js', () => ({
  cloudAvailable: () => cloudState.available,
  cloudOcrImage: async () => {
    cloudState.calls.push('router')
    return cloudState.routerReply
  },
  cloudVisionComplete: async ({ model, prompt, imageDataUrl }: { model?: string; prompt?: string; imageDataUrl?: string } = {}) => {
    cloudState.calls.push('vision')
    cloudState.visionPrompts.push(String(prompt || ''))
    cloudState.visionModels.push(String(model || ''))
    if (cloudState.visionHandler) {
      return cloudState.visionHandler({ model: String(model || ''), prompt: String(prompt || ''), imageDataUrl: String(imageDataUrl || '') })
    }
    return cloudState.visionReply
  },
  cloudComplete: async ({ systemPrompt, messages, responseFormat }: { systemPrompt?: string; messages?: Array<{ role: string; content: string }>; responseFormat?: unknown } = {}) => {
    cloudState.labelCalls += 1
    cloudState.labelPrompts.push(`${String(systemPrompt || '')}\n${(messages || []).map((message) => message.content).join('\n')}`)
    cloudState.labelFormats.push(responseFormat)
    if (cloudState.labelHandler) {
      return cloudState.labelHandler({ systemPrompt: String(systemPrompt || ''), messages: messages || [], responseFormat })
    }
    return cloudState.labelReply
  },
  resolveCloudModel: async () => cloudState.chatModel,
  resolveVisionModel: async () => cloudState.visionModel,
}))

interface SourceMeta {
  id: string
  hash?: string
  kind?: string
  status?: string
  ready?: boolean
  pageCount?: number
  kinds?: Record<string, number>
  questionPages?: number[]
}

interface SourcePage {
  pageNumber: number
  text: string
  pageKind?: string
  reviewStatus?: string
  needsOcr?: boolean
  extractionMethod?: string
  ocrModel?: string
  headings?: string[]
}

interface TocEntry {
  title: string
  startPage: number
  endPage: number
  level?: number
  label?: string
  topics?: string[]
  keywords?: string[]
  explanation?: string
  description?: string
}

interface SourcesModule {
  normalizeArabic(text: string): string
  ingestSource(file: string): Promise<{ meta: SourceMeta; duplicate: boolean }>
  listSources(): Promise<SourceMeta[]>
  getSource(id: string): Promise<{ meta: SourceMeta; pages: SourcePage[]; chunks: Array<{ normalizedText: string }> } | null>
  getSourcePage(id: string, page: number): Promise<SourcePage | null>
  pagesNeedingOcr(id: string): Promise<number[]>
  updatePageText(id: string, page: number, text: string): Promise<SourcePage>
  deleteSource(id: string): Promise<{ deleted: boolean }>
  reindex(id: string): Promise<{ toc: number; labels?: number }>
  scheduleTocLabels(id: string): Promise<{ labeled: number; batches: number }>
  whenTocLabelsIdle(id: string): Promise<void>
  tocLabelsComplete(toc: TocEntry[]): boolean
  buildEmbeddings(id: string): Promise<{ embedded: number; total: number; added: number; unavailable?: boolean }>
  isPlausibleStructure(toc: TocEntry[], pageCount: number): boolean
  rangesFromContentsTargets(starts: Array<number | { start: number; title?: string }>, pageCount: number): TocEntry[]
  parseContentsStructure(pages: Array<{ pageNumber: number; text: string }>, pageCount: number): { toc: TocEntry[]; contentsPage: number | null }
  isChatActive(): boolean
  withChatExclusive<T>(work: () => Promise<T>): Promise<T>
  resolveUnitRequest(toc: TocEntry[], message: string, previousMessage?: string): TocEntry[]
  isMetaTransformRequest(message: string): boolean
  metaTransformAddsNewTopic(message: string, previousText?: string): boolean
  stripMetaTransformWords(message: string): string
  ocrSource(id: string, options?: {
    onProgress?: (progress: Record<string, unknown>) => void
    onPage?: (page: SourcePage) => void
  }): Promise<{ processed: number; total: number; failed: Array<{ pageNumber: number; error: string }>; pagesToProcess: number; canceled?: boolean }>
  cancelOcr(id: string): void
  CLOUD_OCR_CONCURRENCY: number
  CLOUD_OCR_RETRY: { delays: number[]; jitter: number; maxAttempts: number }
  capacityRetryDelay(attempt: number, retryAfter?: number): number
  OCR_TIMEOUTS: { vision: number; router: number }
}

const roots: string[] = []
const previousUserData = process.env.LOCY_USER_DATA
const previousTesseract = process.env.LOCY_TESSERACT
const previousNativeOcr = process.env.LOCY_DISABLE_NATIVE_OCR

function disableNativeOcr() {
  process.env.LOCY_DISABLE_NATIVE_OCR = '1'
}

async function loadSources() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'locy-sources-'))
  roots.push(root)
  process.env.LOCY_USER_DATA = root
  vi.resetModules()
  const sources = await import('../electron/lib/sources.js') as unknown as SourcesModule
  return { root, sources }
}

async function writeInput(root: string, name: string, content: string) {
  const inputDir = path.join(root, 'input')
  await fs.mkdir(inputDir, { recursive: true })
  const file = path.join(inputDir, name)
  await fs.writeFile(file, content, 'utf8')
  return file
}

function buildTextPdf(texts: string[], size = 612): Buffer {
  const fontId = 3 + texts.length * 2
  const bodies: string[] = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${texts.map((_, index) => `${3 + index * 2} 0 R`).join(' ')}] /Count ${texts.length} >>`,
  ]
  texts.forEach((text, index) => {
    const contentId = 4 + index * 2
    const stream = [
      `0.5 g ${size * 0.12} ${size * 0.74} ${size * 0.76} ${size * 0.16} re f`,
      `BT /F1 ${Math.max(10, Math.round(size / 51))} Tf ${size * 0.12} ${size * 0.93} Td (${text.replace(/[\\()]/g, (char) => `\\${char}`)}) Tj ET`,
    ].join('\n')
    bodies.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${size} ${size}] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`)
    bodies.push(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`)
  })
  bodies.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  let pdf = '%PDF-1.4\n'
  const offsets: number[] = []
  bodies.forEach((body, index) => {
    offsets.push(Buffer.byteLength(pdf, 'latin1'))
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = Buffer.byteLength(pdf, 'latin1')
  pdf += `xref\n0 ${bodies.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`
  pdf += `trailer\n<< /Size ${bodies.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(pdf, 'latin1')
}

async function writePdfInput(root: string, name: string, text: string | string[], size = 612) {
  const inputDir = path.join(root, 'input')
  await fs.mkdir(inputDir, { recursive: true })
  const file = path.join(inputDir, name)
  await fs.writeFile(file, buildTextPdf(Array.isArray(text) ? text : [text], size))
  return file
}

async function createScannedSource(root: string, id: string, pdfPath: string, pageCount = 1) {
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
    path: pdfPath,
    createdAt: now,
    updatedAt: now,
  }), 'utf8')
  return dir
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })))
  if (previousUserData === undefined) delete process.env.LOCY_USER_DATA
  else process.env.LOCY_USER_DATA = previousUserData
  if (previousTesseract === undefined) delete process.env.LOCY_TESSERACT
  else process.env.LOCY_TESSERACT = previousTesseract
  if (previousNativeOcr === undefined) delete process.env.LOCY_DISABLE_NATIVE_OCR
  else process.env.LOCY_DISABLE_NATIVE_OCR = previousNativeOcr
  embedState.available = false
  embedState.calls.length = 0
  cloudState.available = false
  cloudState.visionReply = ''
  cloudState.routerReply = ''
  cloudState.chatModel = 'test-model'
  cloudState.visionModel = 'test-vision-model'
  cloudState.visionHandler = null
  cloudState.calls.length = 0
  cloudState.visionPrompts.length = 0
  cloudState.visionModels.length = 0
  cloudState.labelReply = ''
  cloudState.labelHandler = null
  cloudState.labelPrompts.length = 0
  cloudState.labelFormats.length = 0
  cloudState.labelCalls = 0
  vi.resetModules()
})

async function createPdfSource(root: string, id: string, pages: SourcePage[], pageCount = pages.length) {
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
  }), 'utf8')
  for (const page of pages) {
    await fs.writeFile(path.join(dir, 'pages', `${page.pageNumber}.json`), JSON.stringify(page), 'utf8')
  }
  return dir
}

async function createLabelSource(root: string, id: string, toc: TocEntry[], pages: SourcePage[] = []) {
  const dir = await createPdfSource(root, id, pages.length ? pages : [
    { pageNumber: 1, text: 'A readable page about cells and energy for the label excerpts.' },
  ], 20)
  await fs.writeFile(path.join(dir, 'toc.json'), JSON.stringify(toc), 'utf8')
  return dir
}

async function readJsonFile<T>(file: string): Promise<T> {
  return JSON.parse(await fs.readFile(file, 'utf8')) as T
}

async function waitFor(check: () => boolean, timeout = 30_000) {
  const deadline = Date.now() + timeout
  while (!check()) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for OCR progress.')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

describe('source text handling', () => {
  it('normalizes Arabic spelling and Latin case for search', async () => {
    const { sources } = await loadSources()
    expect(sources.normalizeArabic('  أَهْلًا  مَدْرَسَةٌ  إِلَى  ')).toBe('اهلا مدرسه الي')
    expect(sources.normalizeArabic('  Photosynthesis   \n CELLS ')).toBe('photosynthesis cells')
  })

  it('ingests a text file into a ready, searchable one-page source', async () => {
    const { root, sources } = await loadSources()
    const content = 'Photosynthesis is the process plants use to convert light into chemical energy for growth.'
    const file = await writeInput(root, 'biology.txt', content)

    const result = await sources.ingestSource(file)

    expect(result.duplicate).toBe(false)
    expect(result.meta.kind).toBe('text')
    expect(result.meta.status).toBe('ready')
    expect(result.meta.ready).toBe(true)
    expect(result.meta.pageCount).toBe(1)
    expect(result.meta.hash).toBe(crypto.createHash('sha256').update(content).digest('hex'))

    const source = await sources.getSource(result.meta.id)
    expect(source?.pages[0]?.text).toBe(content)
    expect(source?.chunks[0]?.normalizedText).toContain('photosynthesis')
    expect((await sources.getSourcePage(result.meta.id, 1))?.text).toBe(content)
    expect(await sources.getSourcePage(result.meta.id, 0)).toBeNull()
    expect(await sources.getSourcePage(result.meta.id, 2)).toBeNull()
    expect(await sources.pagesNeedingOcr(result.meta.id)).toEqual([])
  })

  it('detects the same file content as a duplicate', async () => {
    const { root, sources } = await loadSources()
    const file = await writeInput(root, 'notes.txt', 'A complete set of study notes about cells, energy, and living systems.')

    const first = await sources.ingestSource(file)
    const second = await sources.ingestSource(file)

    expect(second.duplicate).toBe(true)
    expect(second.meta.id).toBe(first.meta.id)
    expect(await sources.listSources()).toHaveLength(1)
  })

  it('reindexes a manual page correction and recomputes page kinds', async () => {
    const { root, sources } = await loadSources()
    const file = await writeInput(root, 'lesson.txt', 'An introductory paragraph about plant biology and classroom study.')
    const ingested = await sources.ingestSource(file)
    const correction = [
      'Photosynthesis converts light into chemical energy inside plant cells. '.repeat(16),
      'ZebraQuantum is the recall token for this corrected page.',
      'What does photosynthesis produce?',
      '1. Which organelle carries out photosynthesis? A) Mitochondria B) Chloroplast',
      '2. Which gas is taken in? A) Oxygen B) Carbon dioxide',
      '3. Which gas is released? A) Carbon dioxide B) Oxygen',
    ].join('\n')

    const page = await sources.updatePageText(ingested.meta.id, 1, correction)
    const source = await sources.getSource(ingested.meta.id)

    expect(page.reviewStatus).toBe('corrected')
    expect(page.needsOcr).toBe(false)
    expect(page.pageKind).toBe('questions')
    expect(source?.meta.kinds?.questions).toBe(1)
    expect(source?.meta.questionPages).toEqual([1])
    expect(source?.chunks.some((chunk) => chunk.normalizedText.includes('zebraquantum'))).toBe(true)
  })

  it('reports missing and blank pages without treating a readable page as OCR work', async () => {
    const { root, sources } = await loadSources()
    const file = await writeInput(root, 'partial.txt', 'A readable first page with enough text for the source index and search chunks.')
    const ingested = await sources.ingestSource(file)
    const sourceDir = path.join(root, 'sources', ingested.meta.id)
    const metaPath = path.join(sourceDir, 'meta.json')
    const meta = JSON.parse(await fs.readFile(metaPath, 'utf8')) as SourceMeta
    meta.pageCount = 3
    await fs.writeFile(metaPath, JSON.stringify(meta), 'utf8')
    await fs.writeFile(path.join(sourceDir, 'pages', '2.json'), JSON.stringify({
      pageNumber: 2,
      text: '',
      extractionMethod: 'none',
      needsOcr: true,
    }), 'utf8')

    expect(await sources.pagesNeedingOcr(ingested.meta.id)).toEqual([2, 3])
    expect(await sources.getSourcePage(ingested.meta.id, 2)).toBeNull()
  })

  it('reads a scanned page with Qwen vision and stores its labels when no native engine is available', async () => {
    disableNativeOcr()
    cloudState.available = true
    cloudState.visionReply = [
      '# Unit 1: Cells',
      'Cells are the basic unit of life and every living thing is made of them.',
      '## Energy',
      'Mitochondria release energy that the cell can use.',
    ].join('\n')
    const { root, sources } = await loadSources()
    const id = crypto.randomUUID()
    const pdf = await writePdfInput(root, 'scanned.pdf', 'Scanned page about cells and energy.')
    const dir = await createScannedSource(root, id, pdf)

    const result = await sources.ocrSource(id)

    expect(result.processed).toBe(1)
    expect(cloudState.calls).toEqual(['vision'])
    expect(cloudState.visionModels[0]).toBe('test-model')
    expect(cloudState.visionPrompts[0]).toContain('Transcribe this book page exactly as it appears')
    const page = await readJsonFile<SourcePage>(path.join(dir, 'pages', '1.json'))
    expect(page.extractionMethod).toBe('ocr-qwen')
    expect(page.ocrModel).toBe('test-model')
    expect(page.headings).toEqual(['Unit 1: Cells', 'Energy'])
    expect(page.needsOcr).toBe(false)
    expect(await sources.pagesNeedingOcr(id)).toEqual([])
  }, 30_000)

  it('sends a page to Qwen vision first and skips the native pre-pass when the cloud is available', async () => {
    process.env.LOCY_TESSERACT = 'missing-native-engine'
    cloudState.available = true
    cloudState.chatModel = 'test-model'
    cloudState.visionModel = 'qwen3-vl-30b'
    cloudState.visionReply = '# Unit 1: Cells\nA full page transcribed by Qwen with plenty of text.'
    const { root, sources } = await loadSources()
    const id = crypto.randomUUID()
    const pdf = await writePdfInput(root, 'scanned.pdf', 'Scanned page about cells and energy.')
    const dir = await createScannedSource(root, id, pdf)
    const methods: string[] = []

    await sources.ocrSource(id, { onPage: (page) => methods.push(String(page.extractionMethod)) })

    expect([...new Set(methods)]).toEqual(['ocr-qwen'])
    expect(cloudState.calls).toEqual(['vision'])
    expect(cloudState.visionModels).not.toContain('qwen3-vl-30b')
    const page = await readJsonFile<SourcePage>(path.join(dir, 'pages', '1.json'))
    expect(page.extractionMethod).toBe('ocr-qwen')
    expect(page.ocrModel).toBe('test-model')
    expect(page.headings).toEqual(['Unit 1: Cells'])
  }, 60_000)

  it('keeps exactly two cloud vision requests in flight', async () => {
    disableNativeOcr()
    cloudState.available = true
    cloudState.chatModel = 'test-model'
    cloudState.visionModel = 'test-vision-model'
    const waiters: Array<{ resolve: (value: string) => void }> = []
    let inFlight = 0
    let maxInFlight = 0
    cloudState.visionHandler = () => new Promise<string>((resolve) => {
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      waiters.push({ resolve: (value) => { inFlight -= 1; resolve(value) } })
    })
    const { root, sources } = await loadSources()
    const id = crypto.randomUUID()
    const total = 5
    const pdf = await writePdfInput(root, 'scanned.pdf', Array.from(
      { length: total },
      (_, index) => `Scanned page ${index + 1} about cells, energy and living systems.`,
    ), 200)
    await createScannedSource(root, id, pdf, total)

    const job = sources.ocrSource(id)
    for (let served = 0; served < total; served += 1) {
      await waitFor(() => waiters.length === Math.min(2, total - served))
      waiters.shift()?.resolve('# Page\nA full page transcribed by Qwen with plenty of text for the index.')
    }
    const result = await job
    expect(sources.CLOUD_OCR_CONCURRENCY).toBe(2)
    expect(maxInFlight).toBe(2)
    expect(result.processed).toBe(total)
  }, 60_000)

  it('retries a capacity-failed page with backoff instead of hammering', async () => {
    disableNativeOcr()
    cloudState.available = true
    cloudState.chatModel = 'test-model'
    cloudState.visionModel = 'test-model'
    const { root, sources } = await loadSources()
    sources.CLOUD_OCR_RETRY.delays = [120]
    sources.CLOUD_OCR_RETRY.jitter = 0
    const times: number[] = []
    cloudState.visionHandler = async () => {
      times.push(Date.now())
      if (times.length === 1) {
        throw Object.assign(new Error('429 allowance_capacity_busy'), { retryAfter: 0 })
      }
      return '# Page\nA full page transcribed by Qwen with plenty of text for the index.'
    }
    const id = crypto.randomUUID()
    const pdf = await writePdfInput(root, 'scanned.pdf', 'Scanned page about cells and energy.', 200)
    const dir = await createScannedSource(root, id, pdf)

    const result = await sources.ocrSource(id)

    expect(times).toHaveLength(2)
    expect(times[1] - times[0]).toBeGreaterThanOrEqual(100)
    expect(result.processed).toBe(1)
    const page = await readJsonFile<SourcePage>(path.join(dir, 'pages', '1.json'))
    expect(page.extractionMethod).toBe('ocr-qwen')
  }, 60_000)

  it('falls back to the local engine when the cloud cannot read the page', async () => {
    cloudState.available = true
    cloudState.chatModel = 'test-model'
    cloudState.visionModel = 'test-model'
    cloudState.visionHandler = async () => {
      throw Object.assign(new Error('429 allowance_capacity_busy'), { retryAfter: 0 })
    }
    vi.doMock('tesseract.js', () => ({
      createWorker: async () => ({
        recognize: async () => ({ data: { text: 'A locally recognized page about cells with enough text for the index.', confidence: 88 } }),
        terminate: async () => {},
      }),
    }))
    try {
      const { root, sources } = await loadSources()
      sources.CLOUD_OCR_RETRY.delays = [10]
      sources.CLOUD_OCR_RETRY.jitter = 0
      const id = crypto.randomUUID()
      const pdf = await writePdfInput(root, 'scanned.pdf', 'Scanned page about cells and energy.', 200)
      const dir = await createScannedSource(root, id, pdf)

      const result = await sources.ocrSource(id)

      expect(result.processed).toBe(1)
      expect(cloudState.calls.filter((call) => call === 'vision')).toHaveLength(sources.CLOUD_OCR_RETRY.maxAttempts)
      const page = await readJsonFile<SourcePage>(path.join(dir, 'pages', '1.json'))
      expect(page.extractionMethod).toBe('ocr-tesseract')
      expect(page.text).toContain('locally recognized')
    } finally {
      vi.doUnmock('tesseract.js')
    }
  }, 60_000)

  it('keeps the native engine in front when the cloud is unavailable', async () => {
    process.env.LOCY_TESSERACT = 'missing-native-engine'
    cloudState.available = false
    vi.doMock('tesseract.js', () => ({
      createWorker: async () => ({
        recognize: async () => ({ data: { text: 'Local text from the fallback engine with enough characters.', confidence: 80 } }),
        terminate: async () => {},
      }),
    }))
    try {
      const { root, sources } = await loadSources()
      const id = crypto.randomUUID()
      const pdf = await writePdfInput(root, 'scanned.pdf', 'Scanned page about cells and energy.')
      await createScannedSource(root, id, pdf)
      const methods: string[] = []

      await sources.ocrSource(id, { onPage: (page) => methods.push(String(page.extractionMethod)) })

      expect(methods.filter((method, index) => method !== methods[index - 1])).toEqual(['none', 'ocr-tesseract'])
      expect(cloudState.calls).toEqual([])
    } finally {
      vi.doUnmock('tesseract.js')
    }
  }, 60_000)

  it('cancels mid-run without unhandled rejections and a rerun resumes the remaining pages', async () => {
    disableNativeOcr()
    cloudState.available = true
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => { unhandled.push(reason) }
    process.on('unhandledRejection', onUnhandled)
    const pending: Array<{ reject: (error: Error) => void }> = []
    cloudState.visionHandler = () => new Promise<string>((_, reject) => { pending.push({ reject }) })
    const { root, sources } = await loadSources()
    const id = crypto.randomUUID()
    const total = 4
    const pdf = await writePdfInput(root, 'scanned.pdf', Array.from(
      { length: total },
      (_, index) => `Scanned page ${index + 1} with enough printed ink to read.`,
    ))
    const dir = await createScannedSource(root, id, pdf, total)
    try {
      const job = sources.ocrSource(id)
      while (!pending.length) await new Promise((resolve) => setTimeout(resolve, 10))
      sources.cancelOcr(id)
      for (const call of pending.splice(0)) call.reject(new Error('network dropped after cancel'))
      const first = await job
      expect(first.canceled).toBe(true)
      expect(first.pagesToProcess).toBe(total)
      const canceledMeta = await readJsonFile<SourceMeta & { ocrPending?: number; ocrDone?: boolean }>(path.join(dir, 'meta.json'))
      expect(canceledMeta.status).toBe('ready')
      expect(canceledMeta.ocrPending).toBe(total)
      expect(canceledMeta.ocrDone).toBe(false)

      cloudState.visionHandler = null
      cloudState.visionReply = '# Page\nA full page transcribed by Qwen after the rerun with plenty of text.'
      const second = await sources.ocrSource(id)
      expect(second.processed).toBe(total)
      const finalMeta = await readJsonFile<SourceMeta & { ocrPending?: number; ocrDone?: boolean }>(path.join(dir, 'meta.json'))
      expect(finalMeta.status).toBe('ready')
      expect(finalMeta.ocrPending).toBe(0)
      expect(finalMeta.ocrDone).toBe(true)
      expect(await sources.pagesNeedingOcr(id)).toEqual([])
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(unhandled).toEqual([])
  }, 60_000)

  it('times out a hung vision page and finishes the rest', async () => {
    disableNativeOcr()
    cloudState.available = true
    cloudState.routerReply = 'The OCR router read the hung page with plenty of fallback text.'
    const { root, sources } = await loadSources()
    sources.OCR_TIMEOUTS.vision = 100
    let hungImage = ''
    cloudState.visionHandler = async ({ imageDataUrl }) => {
      if (!hungImage) hungImage = imageDataUrl
      if (imageDataUrl === hungImage) return new Promise<string>(() => {})
      return '# Page\nA full page transcribed by Qwen with plenty of text for the index.'
    }
    const id = crypto.randomUUID()
    const total = 3
    const pdf = await writePdfInput(root, 'scanned.pdf', Array.from(
      { length: total },
      (_, index) => `Scanned page ${index + 1} about cells, energy and living systems.`,
    ))
    const dir = await createScannedSource(root, id, pdf, total)

    const result = await sources.ocrSource(id)

    expect(result.processed).toBe(total)
    const stored = await Promise.all(Array.from({ length: total }, (_, index) =>
      readJsonFile<SourcePage>(path.join(dir, 'pages', `${index + 1}.json`))))
    expect(stored.filter((page) => page.extractionMethod === 'ocr-qwen')).toHaveLength(total - 1)
    expect(stored.filter((page) => page.extractionMethod === 'ocr-cloud')).toHaveLength(1)
    expect(stored.every((page) => page.text.length > 0)).toBe(true)
    expect(await sources.pagesNeedingOcr(id)).toEqual([])
  }, 60_000)

  it('marks unsupported files without pretending they are readable sources', async () => {
    const { root, sources } = await loadSources()
    const file = await writeInput(root, 'notes.md', '# Heading\n\nBody text.')

    const result = await sources.ingestSource(file)

    expect(result.meta.status).toBe('unsupported')
    expect(result.meta.ready).toBe(false)
    expect(result.meta.pageCount).toBe(0)
    expect(await sources.pagesNeedingOcr(result.meta.id)).toEqual([])
  })

  it('ignores malformed source directories and rejects invalid ids', async () => {
    const { root, sources } = await loadSources()
    const badDir = path.join(root, 'sources', 'not-a-source-id')
    await fs.mkdir(badDir, { recursive: true })
    await fs.writeFile(path.join(badDir, 'meta.json'), JSON.stringify({ id: 'not-a-source-id' }), 'utf8')

    expect(await sources.listSources()).toEqual([])
    await expect(sources.getSource('../outside')).rejects.toThrow('Invalid source id.')
    await expect(sources.getSourcePage('../outside', 1)).rejects.toThrow('Invalid source id.')
  })

  it('deletes a source directory completely', async () => {
    const { root, sources } = await loadSources()
    const file = await writeInput(root, 'delete-me.txt', 'A temporary source that will be removed by the delete operation.')
    const ingested = await sources.ingestSource(file)

    await sources.deleteSource(ingested.meta.id)

    expect(await sources.getSource(ingested.meta.id)).toBeNull()
    expect(await sources.listSources()).toEqual([])
    await expect(fs.stat(path.join(root, 'sources', ingested.meta.id))).rejects.toThrow()
  })

  it('rejects nonsense structures such as a single tiny tail range', async () => {
    const { sources } = await loadSources()
    expect(sources.isPlausibleStructure([{ title: 'Unit 1', level: 0, startPage: 140, endPage: 150 }], 150)).toBe(false)
    expect(sources.isPlausibleStructure([{ title: 'Lesson 1', level: 1, startPage: 1, endPage: 500 }], 150)).toBe(false)
    expect(sources.isPlausibleStructure([{ title: '!!! ??? ###', level: 0, startPage: 1, endPage: 150 }], 150)).toBe(false)
    expect(sources.isPlausibleStructure([
      { title: 'Unit 1', level: 0, startPage: 1, endPage: 40 },
      { title: 'Unit 2', level: 0, startPage: 41, endPage: 80 },
    ], 150)).toBe(true)
  })

  it('parses a garbled contents page into valid ranges', async () => {
    const { sources } = await loadSources()
    const pages = [
      {
        pageNumber: 3,
        text: [
          'Table of Contents',
          'Chapter 1 Introduction ... 5',
          'What is Machine Learning 18',
          'Neural Networks and Deep Learning 45',
          'Natural Language Processing 77',
          'Computer Vision 101',
          'Artif1cial Intelligence and Deepfakes 139',
          'Ethics of AI 145',
        ].join('\n'),
      },
      { pageNumber: 140, text: 'Artificial Intelligence and Deepfake generation is a modern media phenomenon that studies should cover.' },
    ]
    const parsed = sources.parseContentsStructure(pages, 150)
    expect(parsed.contentsPage).toBe(3)
    expect(parsed.toc.length).toBeGreaterThan(0)
    expect(parsed.toc.some((entry) => 140 >= entry.startPage && 140 <= entry.endPage)).toBe(true)
    expect(sources.isPlausibleStructure(parsed.toc, 150)).toBe(true)
  })

  it('stores only a valid structure or an empty one for a scanned book', async () => {
    const { root, sources } = await loadSources()
    const id = crypto.randomUUID()
    const dir = await createPdfSource(root, id, [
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
    ], 150)

    await sources.reindex(id)

    const toc = await readJsonFile<TocEntry[]>(path.join(dir, 'toc.json'))
    expect(Array.isArray(toc)).toBe(true)
    expect(toc.length).toBeGreaterThan(0)
    expect(sources.isPlausibleStructure(toc, 150)).toBe(true)
    expect(toc.length === 1 && toc[0].startPage > 100).toBe(false)
    const meta = await readJsonFile<SourceMeta & { structure?: { valid?: boolean } }>(path.join(dir, 'meta.json'))
    expect(Boolean(meta.structure?.valid)).toBe(toc.length > 0)
  })

  it('synthesizes level-0 ranges from contents targets as a last resort', async () => {
    const { sources } = await loadSources()
    const ranges = sources.rangesFromContentsTargets([5, 100, 116, 127, 139], 189)

    expect(ranges.map((entry) => [entry.startPage, entry.endPage])).toEqual([
      [5, 99],
      [100, 115],
      [116, 126],
      [127, 138],
      [139, 189],
    ])
    expect(ranges.every((entry) => entry.level === 0)).toBe(true)
    expect(ranges.map((entry) => entry.title)).toEqual(['Section 1', 'Section 2', 'Section 3', 'Section 4', 'Section 5'])
  })

  it('ignores invalid contents targets and needs at least two distinct starts', async () => {
    const { sources } = await loadSources()

    expect(sources.rangesFromContentsTargets([0, -4, 5, 5, 200, 100, 116, Number.NaN], 189)
      .map((entry) => [entry.startPage, entry.endPage])).toEqual([
      [5, 99],
      [100, 115],
      [116, 189],
    ])
    expect(sources.rangesFromContentsTargets([], 189)).toEqual([])
    expect(sources.rangesFromContentsTargets([5], 189)).toEqual([])
    expect(sources.rangesFromContentsTargets([5, 5], 189)).toEqual([])
    expect(sources.rangesFromContentsTargets([0, 200], 189)).toEqual([])
    expect(sources.rangesFromContentsTargets([5, 100], 0)).toEqual([])
  })

  it('caps synthesized contents ranges at 60 and keeps them contiguous', async () => {
    const { sources } = await loadSources()
    const starts = Array.from({ length: 80 }, (_, index) => index + 1)

    const ranges = sources.rangesFromContentsTargets(starts, 100)

    expect(ranges).toHaveLength(60)
    expect(ranges[0]).toMatchObject({ startPage: 1, endPage: 1 })
    expect(ranges[59]).toMatchObject({ startPage: 60, endPage: 100 })
    for (let index = 1; index < ranges.length; index += 1) {
      expect(ranges[index].startPage).toBe(ranges[index - 1].endPage + 1)
    }
  })

  it('keeps plausible contents titles and replaces garbage ones', async () => {
    const { sources } = await loadSources()

    const ranges = sources.rangesFromContentsTargets([
      { start: 5, title: 'Unit 1 Numbers' },
      { start: 100, title: '!!! ??? ###' },
      { start: 116, title: 'Unit 2 Algebra' },
    ], 120)

    expect(ranges.map((entry) => entry.title)).toEqual(['Unit 1 Numbers', 'Section 2', 'Unit 2 Algebra'])
    expect(ranges.map((entry) => [entry.startPage, entry.endPage])).toEqual([[5, 99], [100, 115], [116, 120]])
  })

  it('re-embeds changed pages and drops stale vectors', async () => {
    embedState.available = true
    const { root, sources } = await loadSources()
    const file = await writeInput(root, 'lesson.txt', 'An introductory page about cells and energy that is long enough to embed.')
    const ingested = await sources.ingestSource(file)
    const embeddingsPath = path.join(root, 'sources', ingested.meta.id, 'embeddings.json')

    await sources.buildEmbeddings(ingested.meta.id)
    const before = await readJsonFile<{ items: Array<{ page: number; hash: string }> }>(embeddingsPath)
    expect(before.items).toHaveLength(1)
    expect(before.items[0].hash).toBeTruthy()

    await sources.updatePageText(ingested.meta.id, 1, 'A completely different corrected page about neural networks, gradient descent and backpropagation.')
    const afterEdit = await readJsonFile<{ items: Array<{ page: number; hash: string }> }>(embeddingsPath)
    const editedItem = afterEdit.items.find((item) => Number(item.page) === 1)
    if (editedItem) expect(editedItem.hash).not.toBe(before.items[0].hash)

    const rebuilt = await sources.buildEmbeddings(ingested.meta.id)
    expect(rebuilt.embedded).toBe(1)
    const after = await readJsonFile<{ items: Array<{ page: number; hash: string }> }>(embeddingsPath)
    expect(after.items).toHaveLength(1)
    expect(after.items[0].hash).not.toBe(before.items[0].hash)
  })

  it('pauses embedding batches while chat work is active', async () => {
    embedState.available = true
    const { root, sources } = await loadSources()
    const file = await writeInput(root, 'lesson.txt', 'A readable page about the hippocampus and memory consolidation for the gate test.')
    const ingested = await sources.ingestSource(file)
    const pagePath = path.join(root, 'sources', ingested.meta.id, 'pages', '1.json')
    await sources.buildEmbeddings(ingested.meta.id)
    const page = await readJsonFile<SourcePage>(pagePath)
    page.text = `${page.text} A later sentence about the amygdala keeps the content hash different.`
    await fs.writeFile(pagePath, JSON.stringify(page), 'utf8')

    let releaseChat!: () => void
    const chat = sources.withChatExclusive(() => new Promise<void>((resolve) => { releaseChat = resolve }))
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(sources.isChatActive()).toBe(true)
    const callsBefore = embedState.calls.length
    const building = sources.buildEmbeddings(ingested.meta.id)
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(embedState.calls.length).toBe(callsBefore)
    releaseChat()
    await chat
    const result = await building
    expect(result.embedded).toBe(1)
    expect(embedState.calls.length).toBe(callsBefore + 1)
  })

  it('resolves unit requests by number, ordinal, title and follow-up', async () => {
    const { sources } = await loadSources()
    const toc: TocEntry[] = [
      { title: 'Unit 1 — Cells', level: 0, startPage: 1, endPage: 10 },
      { title: 'Unit 2 — Energy', level: 0, startPage: 11, endPage: 20 },
      { title: 'Unit 3 — Genetics', level: 0, startPage: 21, endPage: 30 },
    ]
    const starts = (message: string, previousMessage = '') =>
      sources.resolveUnitRequest(toc, message, previousMessage).map((entry) => entry.startPage)

    expect(starts('dump unit 2 conclusion')).toEqual([11])
    expect(starts('unit three')).toEqual([21])
    expect(starts('الوحدة الثانية')).toEqual([11])
    expect(starts('genetics')).toEqual([21])
    expect(starts('that unit', 'explain unit 2')).toEqual([11])
    expect(starts('dump unit')).toEqual([1, 11, 21])

    expect(sources.isMetaTransformRequest('I told you conclusion not explanation')).toBe(true)
    expect(sources.isMetaTransformRequest('summarize what you said')).toBe(true)
    expect(sources.isMetaTransformRequest('الخلاصة بدل الشرح')).toBe(true)
    expect(sources.isMetaTransformRequest('what is photosynthesis')).toBe(false)
  })

  it('tells a meta request that names a new topic from a pure follow-up', async () => {
    const { sources } = await loadSources()
    const previous = 'Smoking releases tar and algorithms process data (pp. 96-103).'

    expect(sources.metaTransformAddsNewTopic('give me conclusion for deepfake', previous)).toBe(true)
    expect(sources.metaTransformAddsNewTopic('I told you conclusion not explanation', previous)).toBe(false)
    expect(sources.metaTransformAddsNewTopic('summarize what you said', previous)).toBe(false)
    expect(sources.metaTransformAddsNewTopic('summary of smoking', previous)).toBe(false)
    expect(sources.stripMetaTransformWords('give me conclusion for deepfake')).toBe('me for deepfake')
    expect(sources.stripMetaTransformWords('I told you conclusion not explanation')).toBe('i you')
  })

  it('skips TOC labeling when the cloud is unavailable', async () => {
    const { root, sources } = await loadSources()
    const id = crypto.randomUUID()
    await createLabelSource(root, id, [{ title: 'Unit 1 Cells', level: 0, startPage: 1, endPage: 10 }])
    cloudState.available = false

    await sources.scheduleTocLabels(id)
    await sources.whenTocLabelsIdle(id)

    expect(cloudState.labelCalls).toBe(0)
  })

  it('labels TOC entries from a JSON reply and records the label count', async () => {
    const { root, sources } = await loadSources()
    const id = crypto.randomUUID()
    const toc: TocEntry[] = [
      { title: 'Unit 1 Cells', level: 0, startPage: 1, endPage: 10 },
      { title: 'Lesson 1.1 Energy', level: 1, startPage: 3, endPage: 6 },
    ]
    const dir = await createLabelSource(root, id, toc, [
      { pageNumber: 1, text: 'Cells are the basic unit of life. '.repeat(30) },
      { pageNumber: 3, text: 'Mitochondria release energy inside the cell. '.repeat(30) },
      { pageNumber: 6, text: 'Energy powers every living process. '.repeat(30) },
      { pageNumber: 10, text: 'Review questions about cells and energy. '.repeat(30) },
    ])
    cloudState.available = true
    cloudState.labelReply = JSON.stringify({
      labels: [
        { startPage: 1, endPage: 10, label: 'Cell Structure', topics: ['cells', 'membranes'], keywords: ['cell', 'خلية'], description: 'Explains how a cell is built.', explanation: 'Introduces the parts of a cell and how they work together.' },
        { startPage: 3, endPage: 6, label: 'Energy Release', topics: ['energy'], keywords: ['mitochondria', 'ميتوكوندريا'], explanation: 'Explains how mitochondria release energy inside the cell.' },
      ],
    })

    await sources.scheduleTocLabels(id)
    await sources.whenTocLabelsIdle(id)

    expect(cloudState.labelCalls).toBe(1)
    expect(cloudState.labelFormats[0]).toEqual({ type: 'json_object' })
    const stored = await readJsonFile<TocEntry[]>(path.join(dir, 'toc.json'))
    expect(stored[0].label).toBe('Cell Structure')
    expect(stored[0].topics).toEqual(['cells', 'membranes'])
    expect(stored[0].keywords).toEqual(['cell', 'خلية'])
    expect(stored[0].explanation).toContain('parts of a cell')
    expect(stored[0].description).toBe('Explains how a cell is built.')
    expect(stored[1].label).toBe('Energy Release')
    expect(stored[1].description).toBe('Explains how mitochondria release energy inside the cell.')
    const meta = await readJsonFile<SourceMeta & { structure?: { labels?: number } }>(path.join(dir, 'meta.json'))
    expect(meta.structure?.labels).toBe(2)
    const cache = await readJsonFile<{ items: Array<{ hash: string; label: string }> }>(path.join(dir, 'label-cache.json'))
    expect(cache.items).toHaveLength(2)
  })

  it('ignores invalid, mismatched and refusal label replies and keeps reindexing', async () => {
    const { root, sources } = await loadSources()
    const id = crypto.randomUUID()
    const dir = await createLabelSource(root, id, [{ title: 'Unit 1 Cells', level: 0, startPage: 1, endPage: 10 }])
    cloudState.available = true
    const before = await fs.readFile(path.join(dir, 'toc.json'), 'utf8')

    for (const reply of [
      'this is not json',
      JSON.stringify([{ startPage: 99, endPage: 120, label: 'Wrong Range' }]),
      JSON.stringify([{ startPage: 1, endPage: 10, label: 'I cannot label this section.' }]),
    ]) {
      cloudState.labelReply = reply
      await sources.scheduleTocLabels(id)
      await sources.whenTocLabelsIdle(id)
    }

    expect(await fs.readFile(path.join(dir, 'toc.json'), 'utf8')).toBe(before)
    await expect(sources.reindex(id)).resolves.toBeTruthy()
    await sources.whenTocLabelsIdle(id)
    expect(cloudState.labelCalls).toBeGreaterThanOrEqual(3)
  })

  it('reuses stored labels and the hash cache on a second reindex', async () => {
    const { root, sources } = await loadSources()
    const id = crypto.randomUUID()
    const dir = await createPdfSource(root, id, [
      {
        pageNumber: 3,
        text: [
          'Contents',
          'Introduction 5',
          'Cells and Energy 18',
          'Photosynthesis 45',
          'Ethics of Media 145',
        ].join('\n'),
      },
      { pageNumber: 5, text: 'An introduction to the book and how to use it. '.repeat(20) },
      { pageNumber: 18, text: 'Cells and energy are connected in every living system. '.repeat(20) },
      { pageNumber: 45, text: 'Photosynthesis converts light into chemical energy. '.repeat(20) },
      { pageNumber: 145, text: 'Ethics of synthetic media and detection. '.repeat(20) },
    ], 150)
    cloudState.available = false
    await sources.reindex(id)
    await sources.whenTocLabelsIdle(id)
    const toc = await readJsonFile<TocEntry[]>(path.join(dir, 'toc.json'))
    expect(toc.length).toBeGreaterThan(0)
    cloudState.available = true
    cloudState.labelReply = JSON.stringify({
      labels: toc.map((entry, index) => ({
        startPage: entry.startPage,
        endPage: entry.endPage,
        label: `Section ${index + 1}`,
        topics: [],
        keywords: [],
        description: `Covers section ${index + 1}.`,
        explanation: '',
      })),
    })
    await sources.scheduleTocLabels(id)
    await sources.whenTocLabelsIdle(id)
    const calls = cloudState.labelCalls
    expect(calls).toBeGreaterThan(0)
    const labeled = await readJsonFile<TocEntry[]>(path.join(dir, 'toc.json'))
    await fs.writeFile(path.join(dir, 'toc.json'), JSON.stringify(labeled.map(({ label, topics, keywords, explanation, description, ...entry }) => entry)), 'utf8')

    await sources.reindex(id)
    await sources.whenTocLabelsIdle(id)

    expect(cloudState.labelCalls).toBe(calls)
    const restored = await readJsonFile<TocEntry[]>(path.join(dir, 'toc.json'))
    expect(restored.every((entry) => Boolean(entry.label))).toBe(true)
    expect(restored.every((entry) => Boolean(entry.description))).toBe(true)
  })

  it('leaves already-labeled entries out of the label batch', async () => {
    const { root, sources } = await loadSources()
    const id = crypto.randomUUID()
    const dir = await createLabelSource(root, id, [
      { title: 'Unit 1 Cells', level: 0, startPage: 1, endPage: 10, label: 'Existing Cells Label', topics: ['cells'], keywords: ['cell'], explanation: 'An existing explanation for the cells unit.', description: 'An existing description for the cells unit.' },
      { title: 'Unit 2 Energy', level: 0, startPage: 11, endPage: 20 },
    ])
    cloudState.available = true
    cloudState.labelReply = JSON.stringify([
      { startPage: 11, endPage: 20, label: 'Energy Flow', topics: ['energy'], keywords: ['energy'], explanation: 'Explains how energy moves through a system.' },
    ])

    await sources.scheduleTocLabels(id)
    await sources.whenTocLabelsIdle(id)

    expect(cloudState.labelCalls).toBe(1)
    expect(cloudState.labelPrompts[0]).not.toContain('Unit 1 Cells')
    expect(cloudState.labelPrompts[0]).toContain('Unit 2 Energy')
    const stored = await readJsonFile<TocEntry[]>(path.join(dir, 'toc.json'))
    expect(stored[0].label).toBe('Existing Cells Label')
    expect(stored[1].label).toBe('Energy Flow')
  })

  it('stores a description with each merged label and falls back to the explanation', async () => {
    const { root, sources } = await loadSources()
    const id = crypto.randomUUID()
    const toc: TocEntry[] = [
      { title: 'Unit 1 Cells', level: 0, startPage: 1, endPage: 10 },
      { title: 'Lesson 1.1 Energy', level: 1, startPage: 3, endPage: 6 },
    ]
    const dir = await createLabelSource(root, id, toc)
    cloudState.available = true
    cloudState.labelReply = JSON.stringify({
      labels: [
        { startPage: 1, endPage: 10, label: 'Cell Structure', description: 'Explains how cells are built.', explanation: 'Introduces the parts of a cell.' },
        { startPage: 3, endPage: 6, label: 'Energy Release', explanation: 'Explains how mitochondria release energy.' },
      ],
    })

    await sources.scheduleTocLabels(id)
    await sources.whenTocLabelsIdle(id)

    const stored = await readJsonFile<TocEntry[]>(path.join(dir, 'toc.json'))
    expect(stored[0].description).toBe('Explains how cells are built.')
    expect(stored[1].description).toBe('Explains how mitochondria release energy.')
    const cache = await readJsonFile<{ items: Array<{ label: string; description?: string }> }>(path.join(dir, 'label-cache.json'))
    expect(cache.items.map((item) => item.description).sort()).toEqual([
      'Explains how cells are built.',
      'Explains how mitochondria release energy.',
    ].sort())
    const meta = await readJsonFile<SourceMeta & { structure?: { labels?: number } }>(path.join(dir, 'meta.json'))
    expect(meta.structure?.labels).toBe(2)
  })

  it('relabels an entry that has a label but no description', async () => {
    const { root, sources } = await loadSources()
    const id = crypto.randomUUID()
    const dir = await createLabelSource(root, id, [
      { title: 'Unit 1 Cells', level: 0, startPage: 1, endPage: 10, label: 'Cell Structure', explanation: 'An older explanation that is not a short description.' },
    ])
    cloudState.available = true
    cloudState.labelReply = JSON.stringify([
      { startPage: 1, endPage: 10, label: 'Cell Structure', description: 'Covers the basic parts of a cell.' },
    ])

    await sources.scheduleTocLabels(id)
    await sources.whenTocLabelsIdle(id)

    expect(cloudState.labelCalls).toBe(1)
    expect(cloudState.labelPrompts[0]).toContain('Unit 1 Cells')
    const stored = await readJsonFile<TocEntry[]>(path.join(dir, 'toc.json'))
    expect(stored[0].description).toBe('Covers the basic parts of a cell.')
    expect(stored[0].explanation).toBe('An older explanation that is not a short description.')
  })

  it('marks a TOC complete only when every entry has a label and a description', async () => {
    const { sources } = await loadSources()
    const complete: TocEntry[] = [
      { title: 'Unit 1 Cells', level: 0, startPage: 1, endPage: 10, label: 'Cell Structure', description: 'Explains how cells are built.' },
      { title: 'Unit 2 Energy', level: 0, startPage: 11, endPage: 20, label: 'Energy Flow', description: 'Explains how energy moves.' },
    ]

    expect(sources.tocLabelsComplete(complete)).toBe(true)
    expect(sources.tocLabelsComplete([complete[0], { ...complete[1], description: undefined }])).toBe(false)
    expect(sources.tocLabelsComplete([complete[0], { ...complete[1], label: undefined }])).toBe(false)
  })

  it('survives a failing label call without unhandled rejections', async () => {
    const { root, sources } = await loadSources()
    const id = crypto.randomUUID()
    const dir = await createLabelSource(root, id, [{ title: 'Unit 1 Cells', level: 0, startPage: 1, endPage: 10 }])
    cloudState.available = true
    cloudState.labelHandler = async () => { throw new Error('network down') }
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => { unhandled.push(reason) }
    process.on('unhandledRejection', onUnhandled)
    try {
      await sources.scheduleTocLabels(id)
      await sources.whenTocLabelsIdle(id)
      await new Promise((resolve) => setTimeout(resolve, 20))
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
    expect(unhandled).toEqual([])
    const stored = await readJsonFile<TocEntry[]>(path.join(dir, 'toc.json'))
    expect(stored[0].label).toBeUndefined()
  })

  it('cools down after a 429 instead of recalling immediately', async () => {
    const { root, sources } = await loadSources()
    const id = crypto.randomUUID()
    await createLabelSource(root, id, [{ title: 'Unit 1 Cells', level: 0, startPage: 1, endPage: 10 }])
    cloudState.available = true
    cloudState.labelHandler = async () => {
      throw Object.assign(new Error('429 too many requests'), { status: 429 })
    }

    await sources.scheduleTocLabels(id)
    await sources.whenTocLabelsIdle(id)
    expect(cloudState.labelCalls).toBe(1)

    await sources.scheduleTocLabels(id)
    await sources.whenTocLabelsIdle(id)
    expect(cloudState.labelCalls).toBe(1)
  })
})
