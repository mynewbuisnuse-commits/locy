// LOCY — this app was made by Abalayla (Ammar)

export interface BookPage {
  pageNumber: number
  text: string
}

export interface SourceRange {
  title: string
  startPage: number
  endPage: number
  level?: number
  topics?: string[]
  label?: string
  explanation?: string
  keywords?: string[]
}

export interface BookSource {
  id: string
  name: string
  pageCount: number
  contentsPage?: number | null
  tocRanges?: SourceRange[]
  embeddings?: Array<{ page: number; vector: number[] }>
}

export interface BookMapLine {
  page: number
  opening: string
}

export interface BookMap {
  book: string
  pageCount: number
  contents: string
  lines: BookMapLine[]
  toc?: Array<{ title: string; page: number; unit: string; raw: string }>
  ranges: SourceRange[]
  text: string
}

export interface StudentTurn {
  conversationId?: string
  sourceId: string
  message: string
  history: Array<{ role: 'user' | 'assistant'; content: string }>
  lastCitedPages: number[]
  language?: string
  contextTokens?: number
}

export type Intent =
  | 'smalltalk'
  | 'explain'
  | 'study'
  | 'quiz'
  | 'solve'
  | 'exam'
  | 'summarize'
  | 'export'
  | 'lookup'

export type ScopeAsk = 'book' | 'unit' | 'lesson' | 'page' | 'unknown'

export interface ThinkResult {
  intent: Intent
  wants: string
  where: string
  plan: string
  notInBook: boolean
}

export type NextAction =
  | { kind: 'done' }
  | { kind: 'read'; start: number; end: number }
  | { kind: 'search'; query: string }
  | { kind: 'contents' }
  | { kind: 'outline'; start: number; end: number }
  | { kind: 'headings'; query: string }
  | { kind: 'snippets'; query: string }
  | { kind: 'exercises'; start?: number; end?: number }
  | { kind: 'calculate'; expression: string }
  | { kind: 'glossary'; query: string }
  | { kind: 'examples'; query: string }
  | { kind: 'formulas'; start: number; end: number }
  | { kind: 'quiz'; start: number; end: number }
  | { kind: 'summary'; start: number; end: number }
  | { kind: 'next'; page: number }
  | { kind: 'prev'; page: number }
  | { kind: 'compare'; aStart: number; aEnd: number; bStart: number; bEnd: number }

export interface Section {
  index: number
  label: string
  text: string
  pages: number[]
}

interface CompletionRequest {
  system: string
  user: string
  maxTokens?: number
  temperature?: number
  signal?: AbortSignal
  responseFormat?: unknown
}

export type Complete = (request: CompletionRequest) => Promise<string>

interface ProgressEvent {
  type: 'start' | 'progress' | 'plan' | 'read' | 'write' | 'done'
  phase?: string
  message: string
  processed?: number
  total?: number
  page?: number
  text?: string
  stage?: string
  raw?: string
  call?: number
}

type Emit = (event: ProgressEvent) => void

export interface HarnessDeps {
  loadPages(start: number, end: number): Promise<BookPage[]>
  loadPage(page: number): Promise<BookPage | null>
  search(query: string): Promise<number[]>
  complete: Complete
  emit: Emit
  isCancelled(): boolean
  writeFile?(markdown: string): Promise<void>
  simpleLocal?: boolean
  embedText?(text: string): Promise<number[] | null>
  now?(): number
}

export interface HarnessLimits {
  maxPages: number
  maxSteps: number
  readBatch: number
  pageChars: number
  mapChars: number
  deadlineMs?: number
}

export const DEFAULT_LIMITS: HarnessLimits = {
  maxPages: 5000,
  maxSteps: 400,
  readBatch: 5,
  pageChars: 2600,
  mapChars: 4200,
  deadlineMs: 3600000,
}

export interface TurnResult {
  text: string
  pages: number[]
  sections: Section[]
  intent: Intent
  notInBook: boolean
  stopped: boolean
  modelCalls: number
  plan: string
  trace?: Array<{ stage: string; call: number; raw: string }>
}
