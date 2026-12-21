// LOCY — this app was made by Abalayla (Ammar)
type ThemeName = 'graphite'
export type AccentName = 'ink' | 'moss' | 'spruce' | 'umber' | 'sky' | 'rose'
export type ColorMode = 'light' | 'dark' | 'system'
export type Density = 'comfortable' | 'compact'
export type UiLanguage = 'ar' | 'en'

export interface Settings {
  version: number
  onboardingDismissed: boolean
  general: {
    startView: string
    restoreLastView: boolean
    confirmOnQuit: boolean
    lastView: string
  }
  appearance: {
    theme: ThemeName
    mode: ColorMode
    density: Density
    accent: AccentName
    motion: boolean
  }
  locale: {
    uiLanguage: UiLanguage
    format: string
    responseLanguage: string
    englishOnly: boolean
  }
  paths: {
    modelsDir: string
    downloadsDir: string
    backupDir: string
  }
  model: {
    activeProviderId: string | null
    activeModelId: string | null
    lastModelPath: string | null
    lastModelSource: 'catalog' | 'import' | null
    temperature: number
    topP: number
    maxTokens: number
    systemPrompt: string
    scanDepth: number
    fileAccess: boolean
  }
  hardware: {
    acceleration: string
    cpuThreads: number
    gpuLayers: number
    contextLength: number
    autoTune: boolean
    contextManual: boolean
  }
  agent: {
    replyStyle: 'short' | 'balanced' | 'deep'
    math: 'plain' | 'formulas'
    rememberAboutYou: string
    instructions: string
  }
  connect: {
    origin: string
    lastCode: string
    lastPairedAt: string | null
  }
  runtimes: {
    ollamaUrl: string
    llamaCppUrl: string
    lmStudioUrl: string
    sttUrl: string
    ttsUrl: string
    llamaServerPath: string
    requestTimeoutSec: number
  }
  downloads: {
    maxConcurrent: number
    autoResume: boolean
  }
  audio: {
    sttModel: string
    ttsModel: string
    ttsVoice: string
    language: string
  }
  privacy: {
    allowCatalogNetwork: boolean
    storeHistory: boolean
    logPrompts: boolean
  }
  sync: {
    autoBackup: boolean
  }
  advanced: {
    requestTimeout: number
    debugLogs: boolean
    lastPath: string
  }
}

export interface SystemInfo {
  appVersion: string
  name: string
  platform: string
  arch: string
  electron: string
  chrome: string
  node: string
  dataPath: string
  isPackaged: boolean
  encryptionAvailable: boolean
}

interface GpuInfo {
  name: string
  vendor: string
  driver: string | null
  vramTotalBytes: number | null
  vramUsedBytes: number | null
  utilizationPercent: number | null
  temperatureC: number | null
  source: string
  reported: boolean
}

interface StorageVolume {
  mount: string
  name: string
  filesystem: string | null
  totalBytes: number
  freeBytes: number
  usedBytes: number
}

export interface HardwareSnapshot {
  timestamp: number
  cpu: {
    model: string
    logicalCores: number
    physicalCores: number
    speedGhz: number | null
    usagePercent: number | null
    perCore: number[]
    uptimeSec: number
  }
  memory: {
    totalBytes: number
    freeBytes: number
    usedBytes: number
    usagePercent: number | null
  }
  gpus: GpuInfo[]
  storage: StorageVolume[]
  memoryModules: Array<{
    manufacturer: string | null
    partNumber: string | null
    capacityBytes: number | null
    speedMhz: number | null
    configuredMhz: number | null
    slot: string | null
  }>
  system: {
    hostname: string
    platform: string
    arch: string
    osName: string
    osVersion: string
    build: string | null
    uptimeSec: number
  }
  capabilities: {
    cuda: boolean
    metal: boolean
    acceleration: string
  }
}

export interface RuntimeModel {
  id: string
  label: string
  sizeBytes: number | null
  modifiedAt: string | null
  family?: string | null
  families?: string[]
  parameterSize?: string | null
  quantization?: string | null
  vision?: boolean
  providerId: string
}

interface RuntimeInfo {
  id: string
  name: string
  role: string
  description: string
  docsUrl: string
  kind: string
  tasks: string[]
  endpoint: string | null
  status: 'ready' | 'offline' | 'unconfigured'
  error: string | null
  rawError?: string | null
  latencyMs: number | null
  version: string | null
  models: RuntimeModel[]
  installed: boolean | null
  canInstall?: boolean
  canStart?: boolean
  managed?: boolean
  localProcess?: { modelName: string; modelPath: string; startedAt: string } | null
  device?: { name: string; vramTotalBytes: number | null; vramFreeBytes: number | null } | null
  checkedAt?: string
}

export interface RuntimeProvider {
  id: string
  name: string
  baseUrl: string
  version?: string | null
  kind?: string
  models: RuntimeModel[]
}

export interface ActiveModel {
  providerId: string
  providerName: string
  modelId: string
  model: RuntimeModel
  baseUrl: string
  auto?: boolean
}

export interface RuntimeStatus {
  checkedAt: string
  runtimes: RuntimeInfo[]
  providers: RuntimeProvider[]
  active: ActiveModel | null
  audio: { stt: boolean; tts: boolean }
  modelLoading: boolean
  environment: {
    ollama: string | null
    llamaServer: string | null
    llamaSource: 'configured' | 'bundled' | 'system' | null
    bundledLlama: { tier: string; dir: string; executable: string } | null
    winget: string | null
    python: string | null
    git: string | null
    localLlama: { modelName: string; modelPath: string; port: number; startedAt: string } | null
    installRunning: boolean
  }
}

export interface RuntimeLogEntry {
  id: string
  at: string
  runtimeId: string
  level: string
  message: string
}

export interface ModelRecord {
  id: string
  name: string
  stem: string
  filename: string
  path: string
  directory: string
  format: string
  sizeBytes: number
  modifiedAt: string
  architecture: string
  parameterCount: number | null
  quantization: string | null
  contextLength: number | null
  tensorCount: number | null
  unverified: boolean
  metadataPending?: boolean
  parseError: string | null
  incomplete: boolean | null
  missingBytes: number | null
  projector: boolean
  loaded: boolean
  loadedBy: { providerId: string; providerName: string; modelId: string } | null
}

export interface ModelsResult {
  directory: string
  models: ModelRecord[]
  counts: { total: number; loaded: number; unloaded: number; attention: number; pending?: number }
  totalBytes: number
  runtimeError: string | null
  scannedAt: string
}

export interface ModelPlan {
  auto: boolean
  tier: 'tiny' | 'low' | 'mid' | 'high' | 'ultra'
  tierLabel: string
  deviceCount: number
  accelerator: string | null
  vramTotalBytes: number
  vramFreeBytes: number
  gpuLayers: number
  blockCount: number | null
  contextLength: number
  kvType: string
  threads: number
  threadsBatch: number
  batch: number
  ubatch: number
  flashAttn: string
  warmup: boolean
  estimatedVramBytes: number
  estimatedRamBytes: number
  totalRamBytes: number
  freeRamBytes: number
  fit: 'gpu' | 'hybrid' | 'cpu'
  tooLarge: boolean
  warnings: string[]
}

export interface DownloadItem {
  id: string
  filename: string
  repoId: string | null
  sourceUrl: string | null
  destination: string
  totalBytes: number
  receivedBytes: number
  status: 'queued' | 'retrying' | 'downloading' | 'paused' | 'completed' | 'failed' | 'interrupted' | 'missing' | 'canceled'
  error: string | null
  createdAt: string
  completedAt: string | null
  speedBytesPerSecond: number
  kind: string
  gated: boolean
  etaSeconds: number | null
  attempt?: number
  sha256?: string | null
  verified?: boolean
  maxAttempts?: number
  retryAt?: string | null
  mirror?: boolean
}

export interface Attachment {
  id: string
  name: string
  kind: 'image' | 'text' | 'audio' | 'file' | 'source' | 'error'
  type: string
  size: number
  path?: string
  url?: string
  thumbnail?: string
  width?: number
  height?: number
  text?: string
  lines?: number
  createdAt?: string
  error?: string
}

export interface MessageStats {
  promptTokens: number
  completionTokens: number
  totalTokens: number
  estimated: boolean
  tokensPerSecond: number
  timeToFirstTokenMs: number | null
  durationMs: number
}

export interface PageRef {
  sourceId: string
  page: number
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant' | 'system'
  content: string
  createdAt: string
  attachments?: Attachment[]
  stats?: MessageStats
  error?: string
  stopped?: boolean
  modelId?: string
  providerId?: string
  reasoning?: string
  tools?: ToolRun[]
  ungrounded?: boolean
  readPages?: PageRef[]
  thoughts?: string[]
}

export interface ToolRun {
  action: string
  path: string
  ok: boolean
  summary: string
}

export interface Conversation {
  id: string
  title: string
  createdAt: string
  updatedAt: string
  kind: 'chat' | 'code' | 'vision'
  tag?: 'Study' | 'Coding' | 'Research' | 'Book' | 'Chat'
  providerId: string | null
  modelId: string | null
  projectPath?: string | null
  systemPrompt?: string
  folder?: string | null
  sourceIds?: string[]
  favourite?: boolean
  messages: ChatMessage[]
  ephemeral?: boolean
}

export interface ConversationSummary {
  id: string
  title: string
  preview: string
  createdAt: string
  updatedAt: string
  kind: string
  providerId: string | null
  modelId: string | null
  messageCount: number
  favourite?: boolean
  projectPath?: string | null
  snippet?: string
}

export interface CatalogItem {
  id: string
  name: string
  author: string
  downloads: number
  likes: number
  updated: string | null
  createdAt: string | null
  pipeline: string | null
  library: string | null
  license: string | null
  gated: boolean
  private: boolean
  tags: string[]
  parameters: number | null
  architecture: string | null
  formats: string[]
}

export interface CatalogSearchResponse {
  items: CatalogItem[]
  nextCursor: string | null
  query: string
  category: string
  sort: string
  fetchedAt: string
  offline: boolean
}

interface RecommendedModel {
  repoId: string
  name: string
  author: string
  downloads: number
  parameters: number | null
  filename: string
  label: string
  parts: string[]
  split: boolean
  sizeBytes: number
  quantization: string | null
  compatibility: Compatibility
  memoryClass: 'gpu' | 'hybrid' | 'cpu'
}

export interface ModelRecommendation {
  best: RecommendedModel | null
  bigger: RecommendedModel | null
  machine: { vramBytes: number | null; ramBytes: number | null; gpuName: string | null }
  scanned: number
  fetchedAt: string
}

interface Compatibility {
  requiredBytes: number
  vramBytes: number | null
  ramBytes: number | null
  status: 'gpu' | 'hybrid' | 'cpu' | 'insufficient'
  label: string
  estimated: boolean
}

export interface CatalogFile {
  id: string
  filename: string
  label: string
  split: boolean
  parts: string[]
  totalParts?: number
  sizeBytes: number
  sha256?: string | undefined
  partSizes?: Record<string, number> | undefined
  partOids?: Record<string, string | null | undefined> | undefined
  quantization: string | null
  compatibility: Compatibility
  projector?: boolean
}

export interface CatalogModelDetail extends CatalogItem {
  repoId: string
  description: string | null
  baseModel: string | null
  siblingsCount: number
  siblings: Array<{ name: string; sizeBytes: number | null }>
  files: CatalogFile[]
  hasModelCard: boolean
  readme: string | null
  totalRepoBytes: number
  authRequired: boolean
  hasToken: boolean
  disabled: boolean
  downloadsAllTime: number
  hardware: { ramBytes: number; gpus: Array<{ name: string; vramTotalBytes: number | null }> }
  fetchedAt: string
}

export interface AudioStatus {
  stt: { status: string; endpoint: string; error: string | null; latencyMs: number | null } | null
  tts: { status: string; endpoint: string; error: string | null; latencyMs: number | null } | null
  ready: boolean
  speechReady: boolean
}

export interface AudioHistoryItem {
  id: string
  kind: 'transcription' | 'speech'
  createdAt: string
  title: string
  text: string
  model: string | null
  voice?: string
  language?: string
  audioPath: string | null
  url: string | null
  durationMs: number
  sourceName?: string
  missing?: boolean
}

export interface StorageUsage {
  categories: Array<{ id: string; label: string; bytes: number }>
  totalManagedBytes: number
  disk: { totalBytes: number; freeBytes: number } | null
  modelsDirectory: string
  downloadsDirectory: string
}

interface ProjectNode {
  name: string
  path: string
  type: 'dir' | 'file'
  size?: number
  ext?: string
  children?: ProjectNode[]
}

export interface ProjectInfo {
  root: string
  name: string
  tree: ProjectNode[]
  fileCount: number
}

export type InferenceEvent =
  | { requestId: string; type: 'start'; provider: string; providerId: string; model: string; vision: boolean; files?: boolean }
  | { requestId: string; type: 'delta'; delta: string }
  | { requestId: string; type: 'reasoning'; delta: string }
  | { requestId: string; type: 'replace'; content: string }
  | { requestId: string; type: 'tool'; runs: ToolRun[] }
  | { requestId: string; type: 'notice'; message?: string }
  | { requestId: string; type: 'progress'; characters: number }
  | { requestId: string; type: 'done'; content: string; reasoning: string; stats: MessageStats; model: string; providerId: string }
  | { requestId: string; type: 'error'; message: string; raw?: string; content?: string; reasoning?: string }
  | { requestId: string; type: 'stopped'; timeout?: boolean; message?: string; durationMs?: number; content?: string; reasoning?: string }

export interface AppEventMessage {
  channel: string
  payload: Record<string, unknown>
  at: number
}

export interface SecretsStatus {
  hfToken: boolean
  encryptionAvailable: boolean
}

export interface SourceMeta {
  id: string
  hash: string
  name: string
  filename: string
  path: string | null
  ext: string
  kind: 'pdf' | 'text' | 'other'
  sizeBytes: number
  createdAt: string
  updatedAt: string
  ready: boolean
  pageCount: number
  chunkCount: number
  status: 'processing' | 'ready' | 'unsupported' | 'error'
  statusMessage?: string
  textPages?: number
  contentsPage?: number | null
}

export interface SourcePage {
  pageNumber: number
  text: string
  extractionMethod: 'text-layer' | 'ocr-tesseract' | 'ocr-cloudflare' | 'ocr-smolvlm' | 'manual' | 'none' | 'ocr-qwen' | 'ocr-cloud' | 'ocr-cloud-vision' | 'cloud-vision' | 'ocr-api' | 'blank'
  reviewStatus: 'unreviewed' | 'reviewed' | 'corrected'
  chapter?: string
  section?: string
  headings?: string[]
  needsOcr?: boolean
  confidence?: number
  ocrModel?: string
  error?: string
}

interface SourceTocEntry {
  title: string
  level: number
  startPage: number
  endPage: number
  label?: string
  description?: string
}

export interface SourceChunk {
  id: string
  sourceId: string
  pageStart: number
  pageEnd: number
  chapter?: string
  section?: string
  text: string
  normalizedText?: string
  wordCount: number
  order: number
  score?: number
  sourceName?: string
}

export interface SourceRecord {
  meta: SourceMeta
  pages: SourcePage[]
  toc: SourceTocEntry[]
  chunks: SourceChunk[]
}

export interface ReaderFocus {
  kind: 'selection' | 'page' | 'range' | 'pages' | 'chapter' | 'source' | 'library' | 'none'
  sourceId: string | null
  sourceName: string | null
  startPage?: number
  endPage?: number
  pages?: number[]
  chapter?: string
  label?: string
  reason?: string
  selectedText?: string
}

interface ReaderChip {
  id: string
  label: string
}

export interface ReaderPlan {
  intent: string
  mode: 'chat' | 'job'
  jobKind?: string | null
  confidence: number
  reason: string
  focus: ReaderFocus | null
  systemPrompt: string
  evidenceText?: string
  evidence: { pages: number[]; blocks: number; chars?: number }
  chips: ReaderChip[]
}

export interface ReaderProgress {
  requestId?: string
  type?: string
  phase?: string
  processed?: number
  total?: number
  page?: number
  message?: string
  text?: string
  stage?: string
  raw?: string
  call?: number
}

interface ReaderArtifact {
  kind: string
  path: string
  bytes?: number
}

export interface ReaderJobResult {
  requestId?: string
  text: string
  intent?: string
  citations?: PageRef[]
  artifacts?: ReaderArtifact[]
  stopped?: boolean
  quiz?: unknown
  steps?: number
  trace?: Array<{ stage: string; call: number; raw: string } | { action: string; query: string | null; pages: number[] }>
}

export interface ReaderDesk {
  id: string
  name: string
  pageCount: number
  chapters: number
  questionPages: number
  kinds: Record<string, number>
  toc: Array<{ title: string; startPage: number; endPage: number }>
}
