// LOCY — this app was made by Abalayla (Ammar)
import { cloudAvailable, cloudCompleteText, withCloud } from '@/lib/cloud'
import { pickDefaultCatalogFiles } from '@/lib/catalogPick'
import { makeAndroidSources } from '@/lib/androidSources'
import { runTurn } from '@/harness/engine'
import { t } from '@/lib/i18n'
import { orderSourceIds, splitTasks } from '@/lib/tasks'
import {
  type AppEventMessage,
  type Attachment,
  type AudioHistoryItem,
  type AudioStatus,
  type CatalogFile,
  type CatalogItem,
  type CatalogModelDetail,
  type CatalogSearchResponse,
  type Conversation,
  type ConversationSummary,
  type DownloadItem,
  type HardwareSnapshot,
  type InferenceEvent,
  type ModelPlan,
  type ModelRecommendation,
  type ModelsResult,
  type ProjectInfo,
  type ReaderPlan,
  type RuntimeLogEntry,
  type RuntimeStatus,
  type SecretsStatus,
  type Settings,
  type StorageUsage,
  type SystemInfo,
} from '@/types'

type NativeBridgeHost = {
  request(id: string, method: string, payload: string): void
  platform(): string
  log?(level: string, message: string): void
}

declare global {
  interface Window {
    LocyNative?: NativeBridgeHost
    __locyResponse?: (id: string, json: string | Record<string, unknown>) => void
    __locyEmit?: (channel: string, json: string | Record<string, unknown>) => void
    __locyBack?: () => boolean
  }
}

const later = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

const pending = new Map<string, { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: number }>()

function isAndroid(): boolean {
  return typeof window !== 'undefined' && Boolean(window.LocyNative)
}

function installChannel() {
  if (!isAndroid()) return
  const hostLog = window.LocyNative?.log?.bind(window.LocyNative)
  if (hostLog) {
    const mirror = (level: string, args: unknown[]) => {
      try {
        const text = args.map((value) => {
          if (value instanceof Error) return `${value.message}\n${value.stack ?? ''}`
          if (typeof value === 'string') return value
          try { return JSON.stringify(value) } catch { return String(value) }
        }).join(' ')
        hostLog(level, text)
      } catch {
      }
    }
    for (const level of ['error', 'warn', 'info', 'debug'] as const) {
      const original = console[level].bind(console)
      console[level] = ((...args: unknown[]) => {
        original(...args)
        mirror(level, args)
      }) as typeof console[typeof level]
    }
    window.addEventListener('error', (event) => {
      mirror('error', [`${event.message} (${event.filename}:${event.lineno})`, event.error])
    })
    window.addEventListener('unhandledrejection', (event) => {
      const reason = event.reason
      mirror('error', ['unhandledrejection', reason instanceof Error ? reason.stack : JSON.stringify(reason ?? null)])
    })
  }
  window.__locyResponse = (id, json) => {
    const entry = pending.get(id)
    if (!entry) return
    pending.delete(id)
    window.clearTimeout(entry.timer)
    try {
      const envelope = (typeof json === 'string' ? JSON.parse(json) : json) as { ok: boolean; value?: unknown; error?: string }
      if (envelope?.ok) entry.resolve(envelope.value)
      else entry.reject(new Error(envelope?.error || 'The device returned an error.'))
    } catch {
      entry.reject(new Error('The device returned an unreadable response.'))
    }
  }
  window.__locyEmit = (channel, json) => {
    let payload: Record<string, unknown> = {}
    try {
      const parsed = typeof json === 'string' ? JSON.parse(json || '{}') : json
      if (parsed && typeof parsed === 'object') payload = parsed as Record<string, unknown>
    } catch {
      payload = {}
    }
    window.dispatchEvent(new CustomEvent<AppEventMessage>('locy:app-event', {
      detail: { channel, payload, at: Date.now() },
    }))
  }
}

installChannel()

function nativeCall<T>(method: string, payload: Record<string, unknown> = {}, timeoutMs = 30_000): Promise<T> {
  const host = window.LocyNative
  if (!host) return Promise.reject(new Error('This device bridge is unavailable.'))
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  return new Promise<T>((resolve, reject) => {
    const startedAt = Date.now()
    const timer = window.setTimeout(() => {
      pending.delete(id)
      console.warn(`[locy-diag] native ${method} timed out after ${Date.now() - startedAt}ms`)
      reject(new Error('The device did not answer in time.'))
    }, timeoutMs)
    pending.set(id, { resolve: resolve as (value: unknown) => void, reject, timer })
    try {
      host.request(id, method, JSON.stringify(payload))
    } catch (error) {
      pending.delete(id)
      window.clearTimeout(timer)
      reject(error instanceof Error ? error : new Error(String(error)))
    }
  })
}

const SETTINGS_KEY = 'locy.mobile.settings'
const CONVERSATIONS_KEY = 'locy.mobile.conversations'

const baseSettings: Settings = {
  version: 4,
  onboardingDismissed: false,
  general: { startView: 'home', restoreLastView: true, confirmOnQuit: false, lastView: 'home' },
  appearance: { theme: 'graphite', mode: 'light', density: 'comfortable', accent: 'umber', motion: false },
  locale: { uiLanguage: 'en', format: 'system', responseLanguage: 'auto', englishOnly: false },
  paths: { modelsDir: 'App storage/models', downloadsDir: 'App storage/models', backupDir: 'App storage/backups' },
  model: {
    activeProviderId: null, activeModelId: null, lastModelPath: null, lastModelSource: null, temperature: 0.6, topP: 0.9,
    maxTokens: 768, systemPrompt: 'You are Locy, a smart assistant running entirely on this device. Always reply in the same language the user writes in, with short, clear sentences, and never repeat yourself.', scanDepth: 3, fileAccess: false,
  },
  hardware: { acceleration: 'cpu', cpuThreads: 0, gpuLayers: 0, contextLength: 2048, autoTune: true, contextManual: false },
  agent: { replyStyle: 'balanced', math: 'plain', rememberAboutYou: '', instructions: '' },
  connect: { origin: '', lastCode: '', lastPairedAt: null },
  runtimes: {
    ollamaUrl: '', llamaCppUrl: 'device', lmStudioUrl: '', sttUrl: '', ttsUrl: '',
    llamaServerPath: '', requestTimeoutSec: 240,
  },
  downloads: { maxConcurrent: 1, autoResume: true },
  audio: { sttModel: '', ttsModel: '', ttsVoice: '', language: 'auto' },
  privacy: { allowCatalogNetwork: true, storeHistory: true, logPrompts: false },
  sync: { autoBackup: false },
  advanced: { requestTimeout: 240, debugLogs: false, lastPath: '/' },
}

function mergeDeep(base: Record<string, unknown> | object, patch: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) }
  for (const [key, value] of Object.entries(patch || {})) {
    if (value && typeof value === 'object' && !Array.isArray(value) && out[key] && typeof out[key] === 'object' && !Array.isArray(out[key])) {
      out[key] = mergeDeep(out[key] as Record<string, unknown>, value as Record<string, unknown>)
    } else {
      out[key] = value
    }
  }
  return out
}

function readSettings(): Settings {
  try {
    const stored = localStorage.getItem(SETTINGS_KEY)
    if (stored) {
      const merged = mergeDeep(baseSettings, JSON.parse(stored)) as unknown as Settings
      if (!merged.model.systemPrompt?.trim()) merged.model.systemPrompt = baseSettings.model.systemPrompt
      if (Number(merged.version) < 2) {
        merged.version = 2
        merged.locale.uiLanguage = 'ar'
        writeSettings(merged)
      }
      if (Number(merged.version) < 3) {
        merged.version = 3
        merged.locale.uiLanguage = 'ar'
        writeSettings(merged)
      }
      if (Number(merged.version) < 4) {
        merged.version = 4
        if (merged.model.maxTokens === 2048) merged.model.maxTokens = 768
        if (!merged.hardware.contextManual && merged.hardware.contextLength === 4096) {
          merged.hardware.contextLength = 2048
        }
        writeSettings(merged)
      }
      if (Number(merged.version) < 5) {
        merged.version = 5
        if (merged.model.maxTokens < 1024) merged.model.maxTokens = baseSettings.model.maxTokens
        if (!merged.hardware.contextManual && merged.hardware.contextLength < 4096) {
          merged.hardware.contextLength = baseSettings.hardware.contextLength
        }
        writeSettings(merged)
      }
      if (Number(merged.version) < 6) {
        merged.version = 6
        merged.appearance.motion = false
        writeSettings(merged)
      }
      return merged
    }
  } catch {
  }
  return structuredClone(baseSettings)
}

function writeSettings(settings: Settings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings))
  } catch {
  }
}

function readConversations(): Record<string, Conversation> {
  try {
    return JSON.parse(localStorage.getItem(CONVERSATIONS_KEY) || '{}') as Record<string, Conversation>
  } catch {
    return {}
  }
}

function emitConversationsChanged() {
  window.dispatchEvent(new CustomEvent<AppEventMessage>('locy:app-event', {
    detail: { channel: 'conversations:changed', payload: {}, at: Date.now() },
  }))
}

function writeConversations(all: Record<string, Conversation>) {
  try {
    localStorage.setItem(CONVERSATIONS_KEY, JSON.stringify(all))
  } catch {
  }
  emitConversationsChanged()
}

function summarise(conversation: Conversation): ConversationSummary {
  const last = [...conversation.messages].reverse().find((message) => message.role !== 'system')
  return {
    id: conversation.id,
    title: conversation.title,
    preview: String(last?.content || '').replace(/\s+/g, ' ').slice(0, 140),
    createdAt: conversation.createdAt,
    updatedAt: conversation.updatedAt,
    kind: conversation.kind,
    providerId: conversation.providerId,
    modelId: conversation.modelId,
    messageCount: conversation.messages.length,
    favourite: Boolean(conversation.favourite),
    projectPath: conversation.projectPath || null,
  }
}

function summaries(): ConversationSummary[] {
  return Object.values(readConversations())
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map(summarise)
}

const HF_API = 'https://huggingface.co/api'
const SEARCH_TTL = 120_000
const searchCache = new Map<string, { at: number; value: CatalogSearchResponse }>()
const detailCache = new Map<string, { at: number; value: CatalogModelDetail }>()

async function hfJson(url: string, timeoutMs = 20_000): Promise<unknown> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'Locy/1.0 (Android)' },
      signal: controller.signal,
    })
    if (response.status === 401) throw new Error(t('Authentication required. Add a Hugging Face token in Settings › Privacy & data.'))
    if (response.status === 403) throw new Error(t('This model is gated. Accept the model terms on Hugging Face.'))
    if (response.status === 429) throw new Error(t('Hugging Face rate limit reached. Wait a moment and try again.'))
    if (!response.ok) throw new Error(`Hugging Face returned HTTP ${response.status}.`)
    return await response.json()
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw new Error(t('The model catalog request timed out. Check your connection and try again.'))
    throw error
  } finally {
    window.clearTimeout(timer)
  }
}

function quantify(name: string): string | null {
  const match = name.match(/(IQ\d[A-Z0-9_]*(?:_[A-Z0-9]+)*|Q\d[A-Z0-9_]*(?:_[A-Z0-9]+)*|BF16|FP16|F16|F32|FP32|MXFP4)/i)
  return match ? match[1].toUpperCase() : null
}

function parameterGuess(id: string): number | null {
  const name = id.split('/').slice(1).join('/')
  let largest = 0
  for (const match of name.matchAll(/(?:^|[^a-z0-9.])(\d+(?:\.\d+)?)\s*b(?:[^a-z0-9]|$)/gi)) {
    const value = Number(match[1]) * 1e9
    if (Number.isFinite(value) && value > largest) largest = value
  }
  return largest || null
}

type RepoRow = {
  id?: string
  modelId?: string
  downloads?: number
  likes?: number
  lastModified?: string
  createdAt?: string
  pipeline_tag?: string
  library_name?: string
  tags?: string[]
  gated?: boolean | string
  private?: boolean
  cardData?: { license?: unknown; parameter_count?: string }
  safetensors?: { total?: number }
}

function normaliseRepo(repo: RepoRow): CatalogItem | null {
  const id = repo.id || repo.modelId
  if (!id) return null
  const tags = Array.isArray(repo.tags) ? repo.tags : []
  const licenseTag = tags.find((tag) => String(tag).startsWith('license:'))
  return {
    id,
    name: id.split('/').slice(1).join('/') || id,
    author: id.split('/')[0] || 'unknown',
    downloads: Number(repo.downloads) || 0,
    likes: Number(repo.likes) || 0,
    updated: repo.lastModified || null,
    createdAt: repo.createdAt || null,
    pipeline: repo.pipeline_tag || null,
    library: repo.library_name || null,
    license: licenseTag ? licenseTag.split(':').slice(1).join(':') : null,
    gated: Boolean(repo.gated),
    private: Boolean(repo.private),
    tags: tags.filter((tag) => !String(tag).startsWith('license:') && tag !== 'gguf').slice(0, 8),
    parameters: Number(repo.safetensors?.total) || parameterGuess(id),
    architecture: null,
    formats: tags.filter((tag) => /gguf|safetensors|onnx/i.test(tag)),
  }
}

const NON_MODEL_FILE = /(?:^|[-_.])(draft|imatrix|projector|adapter|lora|embedding|vae|clip|encoder|controlnet)(?:[-_.]|$)/i

function groupFiles(entries: Array<{ path: string; size?: number; type?: string; lfs?: { size?: number; oid?: string } }>): CatalogFile[] {
  const groups = new Map<string, CatalogFile>()
  for (const entry of entries) {
    if (entry.type && entry.type !== 'file') continue
    if (/mmproj/i.test(entry.path)) {
      groups.set(entry.path, {
        id: entry.path, filename: entry.path, label: entry.path.split('/').pop() || entry.path,
        split: false, parts: [entry.path], sizeBytes: Number(entry.lfs?.size ?? entry.size ?? 0),
        sha256: entry.lfs?.oid,
        quantization: null, projector: true,
        compatibility: { requiredBytes: 0, vramBytes: null, ramBytes: null, status: 'cpu', label: 'Not enough memory', estimated: true },
      })
      continue
    }
    if (NON_MODEL_FILE.test(entry.path)) continue
    const split = entry.path.match(/^(.*)-(\d{5})-of-(\d{5})\.gguf$/i)
    if (split) {
      const key = `split:${split[1]}:${split[3]}`
      const existing = groups.get(key)
      const size = Number(entry.lfs?.size ?? entry.size ?? 0)
      if (existing) {
        existing.parts.push(entry.path)
        existing.sizeBytes += size
      } else {
        groups.set(key, {
          id: key, filename: `${split[1]}.gguf`, label: (split[1].split('/').pop() || split[1]),
          split: true, parts: [entry.path], sizeBytes: size, quantization: quantify(split[1]),
          compatibility: { requiredBytes: 0, vramBytes: null, ramBytes: null, status: 'cpu', label: 'Not enough memory', estimated: true },
        })
      }
    } else if (/\.gguf$/i.test(entry.path)) {
      groups.set(entry.path, {
        id: entry.path, filename: entry.path, label: entry.path.split('/').pop() || entry.path,
        split: false, parts: [entry.path], sizeBytes: Number(entry.lfs?.size ?? entry.size ?? 0),
        sha256: entry.lfs?.oid,
        quantization: quantify(entry.path),
        compatibility: { requiredBytes: 0, vramBytes: null, ramBytes: null, status: 'cpu', label: 'Not enough memory', estimated: true },
      })
    }
  }
  return [...groups.values()].sort((a, b) => a.sizeBytes - b.sizeBytes)
}

function compatibilityFor(sizeBytes: number, ramBytes: number): CatalogFile['compatibility'] {
  const requiredBytes = Math.round(sizeBytes * 1.15 + 512 * 1024 * 1024)
  const fits = ramBytes === 0 || requiredBytes < ramBytes * 0.85
  return {
    requiredBytes,
    vramBytes: null,
    ramBytes,
    status: fits ? 'cpu' : 'insufficient',
    label: fits ? 'Runs on the CPU' : 'Not enough memory',
    estimated: true,
  }
}

interface InferenceJournal {
  requestId: string
  status: string
  text: string
  reasoning?: string
  error?: string | null
  model?: string
  conversationId?: string
  assistantId?: string
  providerId?: string
  modelId?: string
  maxTokens?: number
  busy?: boolean
  updatedAt?: number
}

const ROUTER_KINDS = ['talk', 'explain', 'solve', 'exam', 'quiz', 'summary', 'study', 'agent', 'export'] as const
const ROUTER_META = ['none', 'shorten', 'expand', 'simplify', 'keypoints'] as const
const ROUTER_TARGETS = ['unit', 'lesson', 'chapter', 'page', 'whole', 'none'] as const

const ROUTER_SYSTEM = [
  'You route one message in a study app. Reply only with these lines, one field per line:',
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
  'KIND is what the student wants. ABOUT_BOOK says whether the message is about the attached books. FOLLOW_UP says it continues the previous answer. META transforms the previous answer. NEW_TOPIC is a meta request that is actually a new subject. TARGET, NUMBER and TITLE name a unit, lesson, chapter or page. SOURCE names which book. SEARCH gives words to find the pages.',
  'Examples: "ok thanks" -> KIND: talk. "explain lesson one in the first unit" -> KIND: explain, TARGET: lesson, NUMBER: 1.',
].join('\n')

const BINARY_ROUTER_SYSTEM = `You classify one student message in a study app that has books attached.
Reply with ONE word only:
TALK - the message is only a greeting, thanks, acknowledgement or chit-chat (nothing to look up).
WORK - the student asks anything about the books, wants an explanation, wants something solved, or continues an earlier book answer.
Examples:
'ok thanks' -> TALK
'ayo ma man' -> TALK
'hi' -> TALK
'شكرا' -> TALK
'explain lesson one' -> WORK
'what about page 5' -> WORK
'solve the exam' -> WORK
'اشرح الدرس الأول' -> WORK
Reply with TALK or WORK only.`

export type RouterPlan = { intent: string; mode: 'chat' | 'job'; talk?: boolean }

export type RouterMeta = (typeof ROUTER_META)[number]
export type RouterTarget = (typeof ROUTER_TARGETS)[number]

export type RouterReply = {
  kind: string | null
  aboutBook: boolean
  followUp: boolean
  meta: RouterMeta
  newTopic: boolean
  target: RouterTarget
  number: number | null
  title: string | null
  source: string | null
  search: string | null
}

export function buildRouterPrompt(input: {
  sourceNames?: string[]
  history?: Array<{ role?: string; content?: unknown }>
  message?: string
}): { system: string; user: string } {
  const names = (input.sourceNames || [])
    .map((name) => String(name || '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, 3)
  const turns = (input.history || [])
    .filter((turn) => turn && (turn.role === 'user' || turn.role === 'assistant'))
    .slice(-2)
    .map((turn) => `${turn.role}: ${String(turn.content || '').replace(/\s+/g, ' ').trim().slice(0, 240)}`)
  const message = String(input.message || '').replace(/\s+/g, ' ').trim().slice(0, 600)
  return {
    system: ROUTER_SYSTEM,
    user: [`Books: ${names.join(', ')}`, ...turns, `Student: ${message}`].join('\n'),
  }
}

function routerField(reply: string, key: string): string {
  const name = key.split('_').join('[ _]?')
  const match = String(reply || '').match(new RegExp(`\\b${name}\\b\\s*\\**\\s*[:：]\\s*\\**\\s*([^\\n]*)`, 'i'))
  return match ? match[1].trim() : ''
}

function routerWord(value: string): string {
  return (String(value || '').trim().toLowerCase().match(/[a-z]+/) || [''])[0]
}

function routerBool(value: string): boolean {
  return /^(?:yes|true|1|y)\b/i.test(String(value || '').trim())
}

function routerChoice<T extends string>(value: string, choices: readonly T[], fallback: T): T {
  const word = routerWord(value)
  return (choices as readonly string[]).includes(word) ? (word as T) : fallback
}

function routerNumber(value: string): number | null {
  const digits = String(value || '').replace(/[٠-٩۰-۹]/g, (digit) => {
    const code = digit.charCodeAt(0)
    return String(code <= 0x0669 ? code - 0x0660 : code - 0x06f0)
  }).match(/\d+/)
  return digits ? Number(digits[0]) : null
}

function routerText(value: string): string | null {
  const text = String(value || '').trim().replace(/^[`"'*]+|[`"'*]+$/g, '').trim()
  if (!text || /^(?:none|null|n\/a|-)$/i.test(text)) return null
  return text
}

export function parseRouterReply(reply: string): RouterReply {
  const text = String(reply || '')
  const kindValue = routerField(text, 'KIND')
  let kind: string | null = null
  if (kindValue) {
    const word = routerWord(kindValue)
    kind = (ROUTER_KINDS as readonly string[]).includes(word) ? word : null
  } else {
    const bare = text.toLowerCase().match(new RegExp(`\\b(?:${ROUTER_KINDS.join('|')})\\b`))
    kind = bare ? bare[0] : null
  }
  return {
    kind,
    aboutBook: routerBool(routerField(text, 'ABOUT_BOOK')),
    followUp: routerBool(routerField(text, 'FOLLOW_UP')),
    meta: routerChoice(routerField(text, 'META'), ROUTER_META, 'none'),
    newTopic: routerBool(routerField(text, 'NEW_TOPIC')),
    target: routerChoice(routerField(text, 'TARGET'), ROUTER_TARGETS, 'none'),
    number: routerNumber(routerField(text, 'NUMBER')),
    title: routerText(routerField(text, 'TITLE')),
    source: routerText(routerField(text, 'SOURCE')),
    search: routerText(routerField(text, 'SEARCH')),
  }
}

export function parseRouterLabel(reply: string): string {
  return String(parseRouterReply(reply).kind || '').toUpperCase()
}

export function parseBinaryRoute(reply: string): 'talk' | 'work' | null {
  const match = String(reply || '').match(/\b(talk|work)\b/i)
  return match ? match[1].toLowerCase() as 'talk' | 'work' : null
}

export function routePlanLabel(label: string): RouterPlan {
  switch (String(label || '').toUpperCase()) {
    case 'TALK':
      return { intent: 'chat', mode: 'chat', talk: true }
    case 'CONTINUE':
    case 'EXPLAIN':
      return { intent: 'explain', mode: 'chat' }
    case 'SOLVE':
      return { intent: 'solve', mode: 'job' }
    case 'EXAM':
      return { intent: 'exam', mode: 'job' }
    case 'QUIZ':
      return { intent: 'quiz', mode: 'job' }
    case 'SUMMARY':
      return { intent: 'summarize', mode: 'job' }
    case 'STUDY':
      return { intent: 'study', mode: 'job' }
    case 'AGENT':
      return { intent: 'agent', mode: 'job' }
    case 'EXPORT':
      return { intent: 'export', mode: 'job' }
    default:
      return { intent: 'explain', mode: 'job' }
  }
}

export function routeFromReply(reply: RouterReply): RouterPlan {
  return routePlanLabel(reply.kind || '')
}

const ANDROID_HARNESS_LIMITS = {
  maxPages: 400,
  maxSteps: 10,
  readBatch: 2,
  pageChars: 1200,
  mapChars: 1800,
  deadlineMs: 5 * 60 * 1000,
}

const LOCAL_COMPLETE_TIMEOUT_MS = 15 * 60_000

function makeAndroidBridge(): LocyBridge {
  const call = nativeCall
  const localComplete = async (payload: Record<string, unknown>): Promise<{ text: string }> => {
    const startedAt = Date.now()
    const messages = Array.isArray(payload.messages) ? payload.messages as Array<{ content?: unknown }> : []
    const promptChars = messages.reduce((total, message) => total + String(message?.content ?? '').length, 0)
    console.info(`[locy-diag] inference.complete start promptChars=${promptChars} maxTokens=${String(payload.maxTokens ?? '')}`)
    try {
      const result = await call<{ text: string }>('inference.complete', payload, LOCAL_COMPLETE_TIMEOUT_MS)
      console.info(`[locy-diag] inference.complete ok in ${Date.now() - startedAt}ms chars=${String(result?.text || '').length}`)
      return result
    } catch (error) {
      console.warn(`[locy-diag] inference.complete failed in ${Date.now() - startedAt}ms: ${(error as Error)?.message || String(error)}`)
      void call('inference.stop', { timeout: true }).catch(() => {})
      throw error
    }
  }
  const androidSources = makeAndroidSources(call)
  const readerCancels = new Set<string>()
  let lastRouterSourceId = ''

  const readerComplete = async (
    providerId: string | undefined,
    request: { system: string; user: string; maxTokens?: number; temperature?: number; responseFormat?: unknown },
    onEvent?: (event: { type: string; phase: string; stage: string; message: string; raw: string }) => void,
  ): Promise<string> => {
    if (providerId !== 'cloud') {
      try {
        const local = await localComplete({
          messages: [{ role: 'user', content: request.user }],
          systemPrompt: request.system,
          maxTokens: request.maxTokens,
          temperature: request.temperature,
        })
        return local.text
      } catch (error) {
        if (!/local models are not available|load a model/i.test(String((error as Error)?.message || error))) throw error
      }
    }
    if (!cloudAvailable()) throw new Error(t('Cloud chat is not available right now. Try again later.'))
    try {
      return await cloudCompleteText({
        system: request.system,
        user: request.user,
        temperature: request.temperature,
        maxTokens: request.maxTokens,
        onToken: onEvent
          ? (chunk) => {
            if (chunk.text) onEvent({ type: 'progress', phase: 'model', stage: 'answer', message: 'Model output', raw: chunk.text })
            if (chunk.reasoning) onEvent({ type: 'progress', phase: 'model', stage: 'reasoning', message: 'Model output', raw: chunk.reasoning })
          }
          : undefined,
      })
    } catch (error) {
      if (error instanceof Error && /failed to fetch|networkerror|load failed/i.test(error.message)) {
        throw new Error(t('Could not reach the cloud. Check your connection.'))
      }
      throw error
    }
  }

  const bridge: LocyBridge = {
    system: {
      info: () => call<SystemInfo>('system.info'),
      openExternal: (url) => call('system.openExternal', { url }),
      copy: (text) => call('system.copy', { text }),
      minimize: () => call<boolean>('system.minimize'),
      toggleMaximize: () => call<boolean>('system.toggleMaximize'),
      close: () => call<boolean>('system.close'),
      openPhoneView: async () => ({ opened: false }),
      toggleDevTools: async () => false,
      openDataFolder: () => call('system.openDataFolder', {}),
      diagnostics: () => call<Record<string, unknown>>('diagnostics'),
      theme: (payload) => call('system.theme', payload),
    },
    reminders: {
      permission: () => call<ReminderPermission>('reminders.permission'),
      requestPermission: () => call<ReminderPermission>('reminders.requestPermission'),
      schedule: (items) => call<{ scheduled: number }>('reminders.schedule', { items }),
    },
    lock: {
      start: (payload) => call<{ locked: boolean; endsAt: number; pinning?: string }>('lock.start', { minutes: payload.minutes }),
      stop: () => call<{ locked: boolean }>('lock.stop', {}),
      status: () => call<{ locked: boolean; endsAt: number | null; pinning?: string }>('lock.status', {}),
    },
    settings: {
      get: async () => readSettings(),
      update: async (patch) => {
        const next = mergeDeep(readSettings(), patch as Record<string, unknown>) as unknown as Settings
        writeSettings(next)
        return next
      },
      reset: async () => {
        const next = structuredClone(baseSettings)
        writeSettings(next)
        return next
      },
    },
    secrets: {
      status: async () => ({ hfToken: false, encryptionAvailable: false }),
      set: async () => { throw new Error(t('Token storage is not available on this device.')) },
      clear: async () => { throw new Error(t('Token storage is not available on this device.')) },
    },
    hardware: {
      snapshot: () => call<HardwareSnapshot>('hardware.snapshot'),
      storage: async () => {
        const hardware = await call<HardwareSnapshot>('hardware.snapshot').catch(() => null)
        const models = await call<ModelsResult>('models.list', {}).catch(() => null)
        const volume = hardware?.storage?.[0]
        return {
          categories: [{ id: 'models', label: t('Models'), bytes: models?.totalBytes || 0 }],
          totalManagedBytes: models?.totalBytes || 0,
          disk: volume ? { totalBytes: volume.totalBytes, freeBytes: volume.freeBytes } : null,
          modelsDirectory: models?.directory || 'App storage/models',
          downloadsDirectory: models?.directory || 'App storage/models',
        } as StorageUsage
      },
    },
    runtime: {
      status: async (options) => {
        const status = await call<RuntimeStatus>('runtime.status', options?.force ? { force: true } : {}).catch(() => null)
        const environment: RuntimeStatus['environment'] = {
          ollama: null,
          llamaServer: null,
          llamaSource: null,
          bundledLlama: null,
          winget: null,
          python: null,
          git: null,
          localLlama: null,
          installRunning: false,
        }
        if (!status) {
          return {
            checkedAt: new Date().toISOString(),
            runtimes: [],
            providers: [],
            active: null,
            audio: { stt: false, tts: false },
            modelLoading: false,
            environment,
          }
        }
        return {
          ...status,
          runtimes: [],
          environment,
        }
      },
      logs: async () => [],
      clearLogs: async () => ({ cleared: true }),
      openDocs: async () => ({ opened: false }),
      start: async () => { throw new Error(t('The Android engine starts with the model itself.')) },
      stop: () => call('models.unload', {}),
      install: async () => { throw new Error(t('Nothing to install on this device.')) },
    },
    catalog: {
      search: async (options) => {
        const query = String(options.query ?? '').trim()
        const category = String(options.category ?? 'all')
        const sort = String(options.sort ?? 'downloads')
        const limit = Math.max(1, Math.min(48, Number(options.limit) || 24))
        const cursor = typeof options.cursor === 'string' ? options.cursor : null
        const url = cursor ? new URL(cursor) : new URL(`${HF_API}/models`)
        if (url.hostname !== 'huggingface.co') throw new Error('Invalid catalog cursor.')
        if (!cursor) {
          if (query) url.searchParams.set('search', query)
          url.searchParams.set('filter', 'gguf')
          if (category === 'coding' && !query) url.searchParams.set('search', 'coder')
          if (category === 'vision') url.searchParams.set('pipeline_tag', 'image-text-to-text')
          else url.searchParams.set('pipeline_tag', 'text-generation')
          const sortMap: Record<string, string> = { downloads: 'downloads', likes: 'likes', recent: 'lastModified', trending: 'trendingScore' }
          url.searchParams.set('sort', sortMap[sort] || 'downloads')
          url.searchParams.set('direction', '-1')
          url.searchParams.set('limit', String(limit))
          url.searchParams.set('full', 'true')
        }
        const key = url.toString()
        const cached = searchCache.get(key)
        if (cached && Date.now() - cached.at < SEARCH_TTL) return cached.value
        const body = await hfJson(key) as RepoRow[]
        const items = (Array.isArray(body) ? body : [])
          .map(normaliseRepo)
          .filter((item): item is CatalogItem => Boolean(item) && !item?.gated && !item?.private)
        const result: CatalogSearchResponse = {
          items, nextCursor: null, query, category, sort, fetchedAt: new Date().toISOString(), offline: false,
        }
        searchCache.set(key, { at: Date.now(), value: result })
        return result
      },
      detail: async (repoId) => {
        if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repoId)) throw new Error('Invalid model identifier.')
        const cached = detailCache.get(repoId)
        if (cached && Date.now() - cached.at < SEARCH_TTL) return cached.value
        const info = await hfJson(`${HF_API}/models/${repoId}?blobs=true`) as RepoRow & { siblings?: Array<{ rfilename: string; size?: number; lfs?: { size?: number } }>; disabled?: boolean; cardData?: { short_description?: string } }
        let tree: Array<{ path: string; size?: number; type?: string; lfs?: { size?: number } }> = []
        try {
          const body = await hfJson(`${HF_API}/models/${repoId}/tree/main?recursive=true`)
          tree = Array.isArray(body) ? body as typeof tree : []
        } catch {
          tree = []
        }
        const hardware = await bridge.hardware.snapshot().catch(() => null)
        const ramBytes = hardware?.memory.totalBytes || 0
        const base = normaliseRepo(info)
        const files = groupFiles(tree.length ? tree : (info.siblings || []).map((entry) => ({
          path: entry.rfilename, size: entry.size, lfs: entry.lfs,
        }))).map((file) => ({ ...file, compatibility: compatibilityFor(file.sizeBytes, ramBytes) }))
        const result: CatalogModelDetail = {
          ...(base || {
            id: repoId, name: repoId.split('/')[1] || repoId, author: repoId.split('/')[0],
            downloads: 0, likes: 0, updated: null, createdAt: null, pipeline: null, library: null,
            license: null, gated: false, private: false, tags: [], parameters: null, architecture: null, formats: [],
          }),
          repoId,
          description: typeof info.cardData?.short_description === 'string' ? info.cardData.short_description : null,
          baseModel: null,
          siblingsCount: tree.length,
          siblings: (info.siblings || []).map((entry) => ({ name: entry.rfilename, sizeBytes: entry.size || null })),
          files,
          hasModelCard: false,
          readme: null,
          totalRepoBytes: files.reduce((sum, file) => sum + file.sizeBytes, 0),
          authRequired: false,
          hasToken: false,
          disabled: Boolean(info.disabled),
          downloadsAllTime: Number(info.downloads) || 0,
          hardware: { ramBytes, gpus: [] },
          fetchedAt: new Date().toISOString(),
        }
        detailCache.set(repoId, { at: Date.now(), value: result })
        return result
      },
      categories: async () => [
        { id: 'all', label: t('All models') },
        { id: 'text', label: t('Language') },
        { id: 'coding', label: t('Coding') },
        { id: 'vision', label: t('Vision') },
      ],
      recommend: async () => {
        const hardware = await call<HardwareSnapshot>('hardware.snapshot').catch(() => null)
        const ramGb = (hardware?.memory.totalBytes || 0) / 1073741824
        const pick = ramGb >= 7
          ? { repoId: 'bartowski/Qwen2.5-3B-Instruct-GGUF', name: 'Qwen2.5-3B-Instruct-GGUF', file: 'Qwen2.5-3B-Instruct-Q4_K_M.gguf', size: 1_930_000_000, params: 3e9, label: 'Qwen2.5 3B' }
          : ramGb >= 4
            ? { repoId: 'LiquidAI/LFM2-1.2B-GGUF', name: 'LFM2-1.2B-GGUF', file: 'LFM2-1.2B-Q4_K_M.gguf', size: 697_000_000, params: 1.2e9, label: 'LFM2 1.2B' }
          : { repoId: 'LiquidAI/LFM2-350M-GGUF', name: 'LFM2-350M-GGUF', file: 'LFM2-350M-Q4_K_M.gguf', size: 225_000_000, params: 0.35e9, label: 'LFM2 350M' }
        const recommendation: ModelRecommendation = {
          best: {
            repoId: pick.repoId,
            name: pick.name,
            author: pick.repoId.split('/')[0],
            downloads: 0,
            parameters: pick.params,
            filename: pick.file,
            label: pick.label,
            parts: [pick.file],
            split: false,
            sizeBytes: pick.size,
            quantization: 'Q4_K_M',
            compatibility: compatibilityFor(pick.size, hardware?.memory.totalBytes || 0),
            memoryClass: 'cpu',
          },
          bigger: null,
          machine: { vramBytes: null, ramBytes: hardware?.memory.totalBytes || null, gpuName: null },
          scanned: 0,
          fetchedAt: new Date().toISOString(),
        }
        return recommendation
      },
      verifyToken: async () => ({ valid: false, name: null, type: null }),
      download: (payload) => call<{ queued: DownloadItem[] }>('catalog.download', {
        repoId: payload.repoId,
        files: payload.files,
        gated: payload.gated,
      }),
      downloadRepo: async (payload) => {
        const repoId = String(payload?.repoId || '')
        if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repoId)) throw new Error('Invalid model identifier.')
        const detail = await bridge.catalog.detail(repoId)
        const files = pickDefaultCatalogFiles(detail.files)
        if (!files.length) {
          throw new Error(t('This repository does not expose a GGUF weight file through the catalog. It may be a source or adapter repository.'))
        }
        const queued = await call<{ queued: DownloadItem[] }>('catalog.download', {
          repoId,
          files,
          gated: payload?.gated,
        })
        return {
          queued: queued.queued,
          resolved: {
            repoId,
            files: files.map((file) => file.filename),
            totalBytes: files.reduce((sum, file) => sum + file.sizeBytes, 0),
          },
        }
      },
    },
    downloads: {
      list: () => call<DownloadItem[]>('downloads.list'),
      pause: (id) => call('downloads.pause', { id }),
      resume: (id) => call('downloads.resume', { id }),
      cancel: (id) => call('downloads.cancel', { id }),
      remove: (id) => call('downloads.remove', { id }),
      pauseAll: () => call<DownloadItem[]>('downloads.pauseAll'),
      resumeAll: () => call<DownloadItem[]>('downloads.resumeAll'),
      clearCompleted: () => call<DownloadItem[]>('downloads.clearCompleted'),
    },
    models: {
      list: async (options) => {
        const native = await call<ModelsResult>('models.list', options || {}).catch(() => null)
        if (!native) {
          return {
            directory: 'App storage/models',
            models: [],
            counts: { total: 0, loaded: 0, unloaded: 0, attention: 0 },
            totalBytes: 0,
            runtimeError: null,
            scannedAt: new Date().toISOString(),
          }
        }
        return {
          ...native,
          models: Array.isArray(native.models) ? native.models : [],
          counts: native.counts || { total: 0, loaded: 0, unloaded: 0, attention: 0 },
        }
      },
      import: () => call<{ canceled: boolean; results: Array<{ file: string; ok: boolean; error?: string; destination?: string; format?: string }> }>('models.import', {}, 10 * 60_000),
      delete: (file) => call<{ deleted: boolean }>('models.delete', { file }),
      load: (payload) => call<{ modelPath: string; modelName: string }>('models.load', payload, 10 * 60_000),
      plan: (path) => call<ModelPlan>('models.plan', { path }),
      unload: (payload) => call<{ unloaded: boolean }>('models.unload', payload ?? {}),
      storage: () => call<StorageUsage>('models.storage'),
      reveal: (target) => call<{ revealed: boolean }>('models.reveal', { target }),
      fileUrl: (target) => call<{ url: string }>('models.fileUrl', { target }),
      storageAccess: () => call<{ sdk: number; allFiles: boolean; path: string }>('models.storageAccess'),
      requestAccess: () => call<{ started: boolean }>('models.requestAccess'),
    },
    conversations: {
      list: async () => summaries(),
      search: async (query) => {
        const term = query.toLowerCase()
        return summaries().filter((entry) => entry.title.toLowerCase().includes(term) || entry.preview.toLowerCase().includes(term))
      },
      get: async (id) => readConversations()[id] || null,
      create: async (input = {}) => {
        const now = new Date().toISOString()
        const conversation: Conversation = {
          id: crypto.randomUUID(),
          title: input.title || t('New conversation'),
          createdAt: now,
          updatedAt: now,
          kind: (input.kind as Conversation['kind']) || 'chat',
          providerId: input.providerId || null,
          modelId: input.modelId || null,
          systemPrompt: input.systemPrompt || '',
          messages: [],
        }
        const all = readConversations()
        all[conversation.id] = conversation
        writeConversations(all)
        return conversation
      },
      save: async (conversation) => {
        const all = readConversations()
        const updated = { ...conversation, updatedAt: new Date().toISOString() }
        all[updated.id] = updated
        writeConversations(all)
        return summarise(updated)
      },
      rename: async (id, title) => {
        const all = readConversations()
        const existing = all[id]
        if (!existing) throw new Error(t('This conversation no longer exists on disk.'))
        const updated = { ...existing, title, updatedAt: new Date().toISOString() }
        all[id] = updated
        writeConversations(all)
        return summarise(updated)
      },
      delete: async (id) => {
        const all = readConversations()
        delete all[id]
        writeConversations(all)
        return { deleted: true }
      },
      clear: async () => {
        const count = Object.keys(readConversations()).length
        writeConversations({})
        return { cleared: count }
      },
    },
    inference: {
      start: async (payload) => {
        const requestId = String(payload.requestId || crypto.randomUUID())
        return await call<{ requestId: string }>('inference.start', { ...payload, requestId })
      },
      stop: async (requestId, options) => {
        const result = await call<{ stopped: boolean }>('inference.stop', {
          requestId,
          timeout: Boolean(options?.timeout),
        })
        void call('system.fgStop').catch(() => {})
        return result
      },
      complete: async (payload) => {
        if (!cloudAvailable() && payload.providerId === 'cloud') throw new Error(t('Cloud chat is not available right now. Try again later.'))
        const messages = Array.isArray(payload.messages) ? payload.messages as Array<{ role?: string; content?: unknown }> : []
        const system = String(payload.systemPrompt || messages.filter((m) => m.role === 'system').map((m) => String(m.content || '')).join('\n')).trim()
        const user = messages.filter((m) => m.role !== 'system').map((m) => String(m.content || '')).join('\n\n').trim()
        if (payload.providerId !== 'cloud') {
          try {
            const local = await localComplete({
              messages: [{ role: 'user', content: user }],
              systemPrompt: system,
              maxTokens: typeof payload.maxTokens === 'number' ? payload.maxTokens : undefined,
              temperature: typeof payload.temperature === 'number' ? payload.temperature : undefined,
            })
            return { text: local.text }
          } catch (error) {
            if (!/local models are not available|load a model/i.test(String((error as Error)?.message || error))) throw error
          }
        }
        if (!cloudAvailable()) throw new Error(t('Cloud chat is not available right now. Try again later.'))
        const text = await cloudCompleteText({
          system,
          user,
          temperature: typeof payload.temperature === 'number' ? payload.temperature : undefined,
          maxTokens: typeof payload.maxTokens === 'number' ? payload.maxTokens : undefined,
        })
        return { text }
      },
      journal: () => call<InferenceJournal>('inference.journal', {}, 10_000).catch(() => null),
      journalAck: (requestId: string) => call('inference.journalAck', { requestId }).catch(() => null),
    },
    audio: {
      status: async () => ({ stt: null, tts: null, ready: false, speechReady: false }),
      history: async () => [],
      transcribe: async () => { throw new Error(t('Speech tools are not available on this device.')) },
      speak: async () => { throw new Error(t('Speech tools are not available on this device.')) },
      delete: async () => ({ deleted: false }),
      saveAs: async () => { throw new Error(t('Speech tools are not available on this device.')) },
      pick: async () => null,
      saveRecording: async () => { throw new Error(t('Speech tools are not available on this device.')) },
    },
    files: {
      pickAttachments: async (options) => call<Attachment[]>('files.pickAttachments', { imagesOnly: Boolean(options?.imagesOnly) }, 3 * 60_000),
      ingestDropped: async () => [],
      pickImage: async () => pickFromDevice(true),
      chooseDirectory: async () => null,
      saveText: async () => ({ saved: false }),
      saveImageAs: async () => ({ saved: false }),
      copyImage: async () => ({ copied: false }),
      openProject: async () => null,
      readProjectFile: async () => { throw new Error(t('Project files are not available on this device.')) },
      saveProjectFile: async () => { throw new Error(t('Project files are not available on this device.')) },
      openDataFolder: async () => ({ opened: false }),
      copyText: async (text) => call('system.copy', { text }),
    },
    backup: {
      export: async () => { throw new Error(t('Backups are not available on this device.')) },
      import: async () => { throw new Error(t('Backups are not available on this device.')) },
      list: async () => [],
      auto: async () => ({ ok: false }),
    },
    sources: androidSources,
    reader: {
      plan: async (payload) => {
        const ids = (payload as { sourceIds?: string[] })?.sourceIds || []
        if (!ids.length) {
          return {
            intent: 'chat', mode: 'chat' as const, confidence: 1, reason: 'no-source',
            focus: null, systemPrompt: '', evidence: { pages: [], blocks: 0 }, chips: [],
          }
        }
        const fallback = {
          intent: 'explain', mode: 'job' as const, jobKind: 'explain', confidence: 0.5,
          reason: 'android-harness', focus: null, systemPrompt: '',
          evidence: { pages: [], blocks: 0 }, chips: [],
        }
        const message = String((payload as { message?: string })?.message || '').trim()
        lastRouterSourceId = ''
        if (!message) return fallback
        try {
          const sourceNames: string[] = []
          const sourceIdByName = new Map<string, string>()
          for (const id of ids.slice(0, 3)) {
            const record = await androidSources.get(id).catch(() => null)
            if (!record?.meta?.name) continue
            const name = record.meta.name.replace(/\s+/g, ' ').trim()
            sourceNames.push(name)
            sourceIdByName.set(name.toLowerCase(), id)
          }
          const prompt = buildRouterPrompt({
            sourceNames,
            history: (payload as { recentMessages?: Array<{ role?: string; content?: unknown }> })?.recentMessages || [],
            message,
          })
          const ask = (system: string, user: string, maxTokens: number) => {
            let timer: ReturnType<typeof setTimeout> | undefined
            return Promise.race([
              cloudCompleteText({ system, user, maxTokens, temperature: 0 }),
              new Promise<never>((_, reject) => {
                timer = setTimeout(() => reject(new Error('The router did not answer in time.')), 15_000)
              }),
            ]).finally(() => {
              if (timer) clearTimeout(timer)
            })
          }
          let gate: 'talk' | 'work' | null = null
          try {
            gate = parseBinaryRoute(await ask(BINARY_ROUTER_SYSTEM, prompt.user, 8))
          } catch {
            gate = null
          }
          if (gate === 'talk') {
            const talkPlan: ReaderPlan & { talk?: boolean } = {
              intent: 'chat', mode: 'chat', jobKind: null, confidence: 1, reason: 'model-router',
              focus: null, systemPrompt: '', evidence: { pages: [], blocks: 0 }, chips: [], talk: true,
            }
            return talkPlan
          }
          const reply = await ask(prompt.system, prompt.user, 160)
          const parsed = parseRouterReply(reply)
          if (gate === 'work' && parsed.kind === 'talk') parsed.kind = 'explain'
          const route = routeFromReply(parsed)
          if (parsed.source) {
            const wanted = parsed.source.replace(/\s+/g, ' ').trim().toLowerCase()
            const loose = [...sourceIdByName].find(([name]) => name.includes(wanted) || wanted.includes(name))
            lastRouterSourceId = sourceIdByName.get(wanted) || loose?.[1] || (ids.includes(parsed.source) ? parsed.source : '')
          }
          const plan: ReaderPlan & { talk?: boolean } = {
            intent: route.intent,
            mode: route.mode,
            jobKind: route.mode === 'job' ? route.intent : null,
            confidence: route.mode === 'chat' ? 0.7 : 0.8,
            reason: 'model-router',
            focus: null,
            systemPrompt: '',
            evidence: { pages: [], blocks: 0 },
            chips: [],
          }
          if (route.talk) plan.talk = true
          return plan
        } catch {
          return fallback
        }
      },
      job: async (payload) => {
        const requestId = String((payload as { requestId?: string })?.requestId || '')
        const rawSourceIds = (payload as { sourceIds?: string[] })?.sourceIds || []
        const focus = (payload as { focus?: { sourceId?: string; sourceName?: string } | null })?.focus
        const sourceIds = orderSourceIds(orderSourceIds(rawSourceIds, String(focus?.sourceId || '')), lastRouterSourceId)
        const jobMessage = String((payload as { message?: string })?.message || '')
        const tasks = splitTasks(jobMessage)
        const history = (((payload as { recentMessages?: Array<{ role?: string; content?: unknown }> })?.recentMessages || [])
          .filter((m) => m && (m.role === 'user' || m.role === 'assistant'))
          .map((m) => ({ role: m.role as 'user' | 'assistant', content: String(m.content || '') })))
        const citedPayload = (((payload as { lastCitedPages?: unknown[] })?.lastCitedPages || []) as unknown[])
        const contextTokens = Number((payload as { contextTokens?: number })?.contextTokens) || 2048

        const runTask = async (taskMessage: string, cited: unknown[]) => {
          let sourceId = sourceIds[0] || ''
          if (sourceIds.length > 1 && taskMessage) {
            const hits = await androidSources.search({ ids: sourceIds, query: taskMessage, perSource: 5 }).catch(() => [])
            const top = hits.find((chunk) => chunk?.sourceId)
            if (top?.sourceId) sourceId = top.sourceId
          }
          const record = sourceId ? await androidSources.get(sourceId) : null
          if (!record) throw new Error(t('The reader is not available on this device yet.'))
          const meta = record.meta
          const emitReader = (data: Record<string, unknown>) => {
            window.dispatchEvent(new CustomEvent('locy:app-event', {
              detail: { channel: 'reader', payload: { requestId, ...data } },
            }))
          }
          void call('system.fgStart', {
            title: meta.name, body: t('Reading'), done: 0, total: meta.pageCount || 0,
          }).catch(() => {})
          let contentsPage = meta.contentsPage ?? null
          if (!contentsPage) {
            for (let n = 1; n <= Math.min(15, meta.pageCount || 0) && !contentsPage; n += 1) {
              const probe = await androidSources.getPage(sourceId, n).catch(() => null)
              const dotted = String(probe?.text || '').match(/[.·…]{2,}\s*\d{1,4}/g) || []
              if (dotted.length >= 3) contentsPage = n
            }
          }
          const result = await runTurn(
            {
              sourceId,
              message: taskMessage,
              history,
              lastCitedPages: cited.flatMap((entry) => {
                if (typeof entry === 'number') return entry > 0 ? [entry] : []
                if (entry && typeof entry === 'object') {
                  const ref = entry as { sourceId?: string; page?: number }
                  const page = Number(ref.page) || 0
                  return page > 0 && (!ref.sourceId || ref.sourceId === sourceId) ? [page] : []
                }
                const page = Number(entry) || 0
                return page > 0 ? [page] : []
              }),
              contextTokens,
            },
            { id: meta.id, name: meta.name, pageCount: meta.pageCount || 0, contentsPage },
            {
              loadPages: async (start, end) => {
                const pages = []
                for (let n = start; n <= end; n += 1) {
                  const page = await androidSources.getPage(sourceId, n)
                  if (page) pages.push({ pageNumber: page.pageNumber, text: page.text || '' })
                }
                return pages
              },
              loadPage: async (n) => {
                const page = await androidSources.getPage(sourceId, n)
                return page ? { pageNumber: page.pageNumber, text: page.text || '' } : null
              },
              search: async (query: string) => {
                const chunks = await androidSources.search({ ids: [sourceId], query, perSource: 20 })
                return [...new Set(chunks.map((c) => c.pageStart))].sort((a, b) => a - b)
              },
              complete: (request) => readerComplete((payload as { providerId?: string }).providerId, request, emitReader),
              emit: (event) => {
                const extra = event as typeof event & { stage?: string; raw?: unknown; call?: unknown }
                emitReader({
                  phase: event.phase,
                  message: event.message,
                  processed: event.processed ?? 0,
                  total: event.total ?? 0,
                  ...(event.text ? { text: event.text } : {}),
                  ...(event.page ? { page: event.page } : {}),
                  ...(extra.stage ? { stage: extra.stage } : {}),
                  ...(extra.raw !== undefined ? { raw: extra.raw } : {}),
                  ...(extra.call !== undefined ? { call: extra.call } : {}),
                })
                if (typeof event.processed === 'number' && event.processed > 0) {
                  void call('system.fgUpdate', {
                    title: meta.name,
                    body: event.message || `${t('Reading')} ${event.processed}/${event.total || meta.pageCount}`,
                    done: event.processed,
                    total: event.total || meta.pageCount,
                  }).catch(() => {})
                }
              },
              isCancelled: () => readerCancels.has(requestId),
              simpleLocal: true,
            },
            ANDROID_HARNESS_LIMITS,
          )
          return { sourceId, result }
        }

        const notify = (text: string) => {
          if (!document.hidden) return
          void call('system.notify', {
            title: 'Locy',
            body: String(text || '').replace(/\s+/g, ' ').trim().slice(0, 160),
          }).catch(() => {})
        }

        try {
          if (tasks.length < 2) {
            const { sourceId, result } = await runTask(jobMessage, citedPayload)
            notify(result.text)
            return {
              requestId,
              text: result.text,
              intent: result.intent,
              citations: result.pages?.length ? result.pages.map((page) => ({ sourceId, page })) : undefined,
              stopped: false,
            }
          }
          const sections: string[] = []
          const citations: Array<{ sourceId: string; page: number }> = []
          const intents: string[] = []
          let stopped = false
          for (let index = 0; index < tasks.length; index += 1) {
            if (readerCancels.has(requestId)) {
              stopped = true
              break
            }
            try {
              const { sourceId, result } = await runTask(tasks[index], index === 0 ? citedPayload : [])
              sections.push(`**${index + 1}.** ${String(result.text || '').trim()}`)
              if (result.intent) intents.push(result.intent)
              for (const page of result.pages || []) {
                if (!citations.some((ref) => ref.sourceId === sourceId && ref.page === page)) {
                  citations.push({ sourceId, page })
                }
              }
            } catch (error) {
              if (readerCancels.has(requestId)) {
                stopped = true
                break
              }
              if (!sections.length) throw error
              stopped = true
              break
            }
          }
          const intent = intents.find((value) => value !== 'chat' && value !== 'smalltalk') || intents[0] || ''
          const text = sections.join('\n\n')
          if (!text) return { requestId, text: '', stopped: true }
          notify(text)
          return { requestId, text, intent, citations: citations.length ? citations : undefined, stopped }
        } catch (error) {
          if (readerCancels.has(requestId)) return { requestId, text: '', stopped: true }
          throw error
        } finally {
          readerCancels.delete(requestId)
          void call('system.fgStop').catch(() => {})
        }
      },
      cancel: async (payload) => {
        const requestId = typeof payload === 'string'
          ? payload
          : String((payload as { requestId?: string })?.requestId || '')
        if (requestId) readerCancels.add(requestId)
        void call('inference.stop', { timeout: false }).catch(() => {})
        return { canceled: true }
      },
      check: async () => ({ ok: true, unsupported: [] }),
      focus: async () => null,
      desk: async (payload) => {
        const ids = (payload as { sourceIds?: string[] })?.sourceIds || []
        if (!ids.length) return null
        const record = await androidSources.get(ids[0])
        if (!record) return null
        return {
          id: record.meta.id,
          name: record.meta.name,
          pageCount: record.meta.pageCount || 0,
          chapters: 0,
          questionPages: 0,
          kinds: {},
          toc: [],
        }
      },
      onEvent: (callback) => {
        const listener = (event: Event) => {
          const detail = (event as CustomEvent<{ channel?: string; payload?: unknown }>).detail
          if (detail?.channel === 'reader') callback(detail.payload as never)
        }
        window.addEventListener('locy:app-event', listener)
        return () => window.removeEventListener('locy:app-event', listener)
      },
    },
    sessions: {
      ensureFolder: async () => ({ folder: '' }),
      listFolders: async () => [],
      openFolder: async () => ({ opened: false }),
      exportPdf: async () => { throw new Error(t('Export is not available on this device yet.')) },
    },
    onEvent: (callback) => {
      const listener = (event: Event) => {
        const detail = (event as CustomEvent<AppEventMessage>).detail
        if (detail) callback(detail)
      }
      window.addEventListener('locy:app-event', listener)
      return () => window.removeEventListener('locy:app-event', listener)
    },
    onInference: (callback) => {
      const listener = (event: Event) => {
        const detail = (event as CustomEvent<AppEventMessage>).detail
        if (detail?.channel !== 'inference') return
        const inference = detail.payload as unknown as InferenceEvent
        callback(inference)
        if (inference.type === 'done' || inference.type === 'error' || inference.type === 'stopped') {
          void call('system.fgStop').catch(() => {})
        }
      }
      window.addEventListener('locy:app-event', listener)
      return () => window.removeEventListener('locy:app-event', listener)
    },
  }

  const seedModel = () => {
    void bridge.models.list().then((result) => {
      const records = (result as unknown as { models?: Array<{ path?: string; name?: string; filename?: string }> }).models || []
      const paths = new Set(records.map((item) => item.path).filter(Boolean))
      const current = readSettings().model.lastModelPath
      if (current && paths.has(current)) return
      const pick = records.find((item) => String(item.name || item.filename || '').toLowerCase().includes('lucy') || String(item.name || item.filename || '').toLowerCase().includes('layla'))
        || records.find((item) => String(item.path || '').toLowerCase().endsWith('.gguf'))
      if (pick?.path) void bridge.settings.update({ model: { lastModelPath: pick.path } })
    }).catch(() => {})
  }
  seedModel()
  setTimeout(seedModel, 2500)

  const systemExtra = bridge.system as unknown as Record<string, unknown>
  systemExtra.notify = (payload: { title?: string; body?: string }) =>
    call<{ shown: boolean }>('system.notify', payload).catch(() => ({ shown: false }))
  systemExtra.notifyProgress = (payload: { title?: string; body?: string; done?: number; total?: number }) =>
    call<{ shown: boolean }>('system.notifyProgress', payload).catch(() => ({ shown: false }))
  systemExtra.notifyCancel = () => call<boolean>('system.notifyCancel').catch(() => false)

  return bridge
}

function pickFromDevice(imagesOnly: boolean): Promise<Attachment | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = imagesOnly ? 'image/*' : '*/*'
    input.style.display = 'none'
    input.onchange = () => {
      const file = input.files?.[0]
      input.remove()
      if (!file) {
        resolve(null)
        return
      }
      resolve({
        id: crypto.randomUUID(),
        name: file.name,
        kind: file.type.startsWith('image/') ? 'image' : 'file',
        type: file.type || 'application/octet-stream',
        size: file.size,
        url: URL.createObjectURL(file),
        createdAt: new Date().toISOString(),
      })
    }
    document.body.appendChild(input)
    input.click()
    later(60_000).then(() => {
      if (input.isConnected) {
        input.remove()
        resolve(null)
      }
    })
  })
}

export interface ReminderItem { at: number; title: string; body: string }
interface ReminderPermission {
  supported: boolean
  granted: boolean
  canAsk: boolean
}

export interface LocyBridge {
  update?: {
    check(): Promise<{ available: boolean; current: string; version?: string; url?: string; notes?: string; reason?: string }>
    install(url: string): Promise<{ launched: boolean; opened?: boolean; file?: string }>
  }
  system: {
    info(): Promise<SystemInfo>
    openExternal(url: string): Promise<{ opened: boolean }>
    copy(text: string): Promise<{ copied: boolean }>
    minimize(): Promise<boolean>
    toggleMaximize(): Promise<boolean>
    close(): Promise<boolean>
    openPhoneView(): Promise<{ opened: boolean }>
    toggleDevTools(): Promise<boolean>
    openDataFolder(which: string): Promise<unknown>
    diagnostics(): Promise<Record<string, unknown>>
    theme?(payload: { dark: boolean; background: string }): Promise<unknown>
  }
  reminders: {
    permission(): Promise<ReminderPermission>
    requestPermission(): Promise<ReminderPermission>
    schedule(items: ReminderItem[]): Promise<{ scheduled: number }>
  }
  lock: {
    start(payload: { minutes: number }): Promise<{ locked: boolean; endsAt: number; pinning?: string }>
    stop(): Promise<{ locked: boolean }>
    status(): Promise<{ locked: boolean; endsAt: number | null; pinning?: string }>
  }
  settings: {
    get(): Promise<Settings>
    update(patch: Partial<Settings> | Record<string, unknown>): Promise<Settings>
    reset(): Promise<Settings>
  }
  secrets: {
    status(): Promise<SecretsStatus>
    set(key: string, value: string): Promise<{ stored: boolean; encrypted: boolean }>
    clear(key: string): Promise<{ stored: boolean; encrypted: boolean }>
  }
  hardware: { snapshot(): Promise<HardwareSnapshot>; storage(): Promise<StorageUsage> }
  runtime: {
    status(options?: { force?: boolean }): Promise<RuntimeStatus>
    logs(): Promise<RuntimeLogEntry[]>
    clearLogs(): Promise<{ cleared: boolean }>
    openDocs(id: string): Promise<{ opened: boolean }>
    start(id: string): Promise<unknown>
    stop(id: string): Promise<unknown>
    install(id: string): Promise<{ started: boolean }>
  }
  catalog: {
    search(options: Record<string, unknown>): Promise<CatalogSearchResponse>
    detail(repoId: string): Promise<CatalogModelDetail>
    categories(): Promise<Array<{ id: string; label: string }>>
    recommend(): Promise<ModelRecommendation>
    verifyToken(token: string): Promise<{ valid: boolean; name: string | null; type: string | null }>
    download(payload: { repoId: string; files: Array<{ filename: string; sizeBytes?: number; url?: string; sha256?: string | undefined }>; gated?: boolean }): Promise<{ queued: DownloadItem[] }>
    downloadRepo(payload: { repoId: string; gated?: boolean }): Promise<{ queued: DownloadItem[]; resolved?: { repoId: string; files: string[]; totalBytes: number } }>
  }
  downloads: {
    list(): Promise<DownloadItem[]>
    pause(id: string): Promise<unknown>
    resume(id: string): Promise<unknown>
    cancel(id: string): Promise<unknown>
    remove(id: string): Promise<unknown>
    pauseAll(): Promise<DownloadItem[]>
    resumeAll(): Promise<DownloadItem[]>
    clearCompleted(): Promise<DownloadItem[]>
  }
  models: {
    list(options?: { force?: boolean; fast?: boolean }): Promise<ModelsResult>
    import(files?: string[]): Promise<{ canceled: boolean; results: Array<{ file: string; ok: boolean; error?: string; destination?: string; format?: string }> }>
    delete(file: string): Promise<{ deleted: boolean }>
    load(payload: { path: string; contextLength?: number }): Promise<{ modelPath: string; modelName: string }>
    plan(path: string): Promise<ModelPlan>
    unload(payload?: { path?: string }): Promise<{ unloaded: boolean }>
    storage(): Promise<StorageUsage>
    reveal(target: string): Promise<{ revealed: boolean }>
    fileUrl(target: string): Promise<{ url: string }>
    storageAccess(): Promise<{ sdk: number; allFiles: boolean; path: string }>
    requestAccess(): Promise<{ started: boolean }>
  }
  conversations: {
    list(): Promise<ConversationSummary[]>
    search(query: string): Promise<ConversationSummary[]>
    get(id: string): Promise<Conversation | null>
    create(input?: Partial<Conversation>): Promise<Conversation>
    save(conversation: Conversation): Promise<ConversationSummary & { stored?: boolean }>
    rename(id: string, title: string): Promise<ConversationSummary>
    delete(id: string): Promise<{ deleted: boolean }>
    clear(): Promise<{ cleared: number }>
  }
  inference: {
    start(payload: Record<string, unknown>): Promise<{ requestId: string }>
    stop(requestId: string, options?: { timeout?: boolean }): Promise<{ stopped: boolean }>
    complete(payload: Record<string, unknown>): Promise<{ text: string }>
    journal?(): Promise<InferenceJournal | null>
    journalAck?(requestId: string): Promise<unknown>
  }
  audio: {
    status(options?: { force?: boolean }): Promise<AudioStatus>
    history(): Promise<AudioHistoryItem[]>
    transcribe(payload: { file: string; language?: string }): Promise<AudioHistoryItem>
    speak(payload: { text: string; voice?: string; model?: string; format?: string }): Promise<AudioHistoryItem>
    delete(id: string): Promise<{ deleted: boolean }>
    saveAs(source: string, name: string): Promise<unknown>
    pick(): Promise<import('@/types').Attachment | null>
    saveRecording(bytes: Uint8Array, mime: string): Promise<import('@/types').Attachment>
  }
  files: {
    pickAttachments(options?: { imagesOnly?: boolean }): Promise<import('@/types').Attachment[]>
    ingestDropped(files: File[]): Promise<import('@/types').Attachment[]>
    pickImage(options?: { title?: string }): Promise<import('@/types').Attachment | null>
    chooseDirectory(options?: Record<string, unknown>): Promise<string | null>
    saveText(options: Record<string, unknown>): Promise<{ saved: boolean; path?: string }>
    saveImageAs(source: string, name: string): Promise<{ saved: boolean; path?: string }>
    copyImage(source: string): Promise<{ copied: boolean }>
    openProject(): Promise<ProjectInfo | null>
    readProjectFile(root: string, file: string): Promise<{ path: string; name: string; ext: string; content: string; size: number }>
    saveProjectFile(root: string, file: string, content: string): Promise<{ saved: boolean; path: string; size: number }>
    openDataFolder(which: string): Promise<unknown>
    copyText(text: string): Promise<{ copied: boolean }>
  }
  backup: {
    export(): Promise<unknown>
    import(): Promise<unknown>
    list(): Promise<Array<{ name: string; path: string; sizeBytes: number; modifiedAt: string; automatic: boolean }>>
    auto(): Promise<unknown>
  }
  sources: {
    list(): Promise<import('@/types').SourceMeta[]>
    get(id: string, options?: { withChunks?: boolean; withPages?: boolean }): Promise<import('@/types').SourceRecord | null>
    getPage(id: string, pageNumber: number): Promise<import('@/types').SourcePage | null>
    pick(): Promise<{ canceled: boolean; sources: Array<Record<string, unknown>> }>
    ingest(paths: string[]): Promise<{ results: Array<Record<string, unknown>> }>
    delete(id: string): Promise<{ deleted: boolean }>
    updatePage(payload: { id: string; pageNumber: number; text: string }): Promise<import('@/types').SourcePage>
    reindex(id: string): Promise<{ chunks: number; toc: number }>
    search(payload: { ids?: string[]; query: string; perSource?: number }): Promise<import('@/types').SourceChunk[]>
    pagesNeedingOcr(id: string): Promise<number[]>
    ocr(id: string): Promise<{ processed: number; total: number; failed: Array<{ pageNumber: number; error: string }>; canceled?: boolean; pagesToProcess?: number }>
    cancelOcr(id: string): Promise<{ canceled: boolean }>
    ocrStatus(): Promise<Record<string, unknown>>
  }
  reader: {
    plan(payload: Record<string, unknown>): Promise<import('@/types').ReaderPlan>
    job(payload: Record<string, unknown>): Promise<import('@/types').ReaderJobResult>
    cancel(requestId: string): Promise<{ canceled: boolean }>
    check(payload: { answer: string; allowedPages: number[] }): Promise<{ ok: boolean; unsupported: number[] }>
    focus(payload: Record<string, unknown>): Promise<import('@/types').ReaderFocus | null>
    desk(payload: Record<string, unknown>): Promise<import('@/types').ReaderDesk | null>
    onEvent(callback: (event: import('@/types').ReaderProgress) => void): () => void
  }
  sessions: {
    ensureFolder(payload: { id: string; title: string; tag: string }): Promise<{ folder: string }>
    listFolders(): Promise<string[]>
    openFolder(folder: string): Promise<{ opened: boolean }>
    exportPdf(payload: { folder: string; filename: string; title?: string; sections: Array<{ heading?: string; body: string }> }): Promise<{ path: string; bytes: number }>
  }
  onEvent(callback: (message: AppEventMessage) => void): () => void
  onInference?(callback: (event: InferenceEvent) => void): () => void
}

declare global {
  interface Window {
    locy?: LocyBridge
  }
}

const desktop = typeof window !== 'undefined' ? window.locy : undefined

const defaultSettings: Settings = {
  version: 1,
  onboardingDismissed: false,
  general: {
    startView: 'home', restoreLastView: true, confirmOnQuit: false, lastView: 'home',
  },
  appearance: { theme: 'graphite', mode: 'light', density: 'comfortable', accent: 'umber', motion: false },
  locale: { uiLanguage: 'en', format: 'system', responseLanguage: 'auto', englishOnly: false },
  paths: {
    modelsDir: '~/LOCY/models', downloadsDir: '~/LOCY/downloads', backupDir: '~/LOCY/backups',
  },
  model: {
    activeProviderId: null, activeModelId: null, lastModelPath: null, lastModelSource: null, temperature: 0.7, topP: 0.95, maxTokens: 2048, systemPrompt: '', scanDepth: 3, fileAccess: true,
  },
  hardware: { acceleration: 'auto', cpuThreads: 0, gpuLayers: 99, contextLength: 4096, autoTune: true, contextManual: false },
  agent: { replyStyle: 'balanced', math: 'plain', rememberAboutYou: '', instructions: '' },
  connect: { origin: '', lastCode: '', lastPairedAt: null },
  runtimes: {
    ollamaUrl: 'http://127.0.0.1:11434',
    llamaCppUrl: 'http://127.0.0.1:8080',
    lmStudioUrl: 'http://127.0.0.1:1234',
    sttUrl: 'http://127.0.0.1:8000/v1/audio/transcriptions',
    ttsUrl: 'http://127.0.0.1:8000/v1/audio/speech',
    llamaServerPath: '',
    requestTimeoutSec: 240,
  },
  downloads: { maxConcurrent: 2, autoResume: true },
  audio: { sttModel: 'whisper-1', ttsModel: 'tts-1', ttsVoice: 'alloy', language: 'auto' },
  privacy: { allowCatalogNetwork: true, storeHistory: true, logPrompts: false },
  sync: { autoBackup: false },
  advanced: { requestTimeout: 240, debugLogs: false, lastPath: '/' },
}

const DESKTOP_ONLY = 'Desktop services are only available in the Locy application.'

function previewSettings(): Settings {
  try {
    const stored = localStorage.getItem('locy.preview.settings')
    if (stored) return mergeDeep(defaultSettings, JSON.parse(stored)) as unknown as Settings
  } catch {
  }
  return structuredClone(defaultSettings)
}

function savePreviewSettings(settings: Settings) {
  try {
    localStorage.setItem('locy.preview.settings', JSON.stringify(settings))
  } catch {
  }
}

function previewHardware(): HardwareSnapshot {
  const cores = navigator.hardwareConcurrency || 0
  const deviceMemory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory
  const now = Date.now()
  return {
    timestamp: now,
    cpu: {
      model: 'Browser environment',
      logicalCores: cores,
      physicalCores: Math.max(1, Math.ceil(cores / 2)),
      speedGhz: null,
      usagePercent: null,
      perCore: [],
      uptimeSec: Math.floor(performance.now() / 1000),
    },
    memory: deviceMemory ? {
      totalBytes: deviceMemory * 1024 ** 3,
      freeBytes: 0,
      usedBytes: 0,
      usagePercent: null,
    } : { totalBytes: 0, freeBytes: 0, usedBytes: 0, usagePercent: null },
    gpus: [],
    storage: [],
    memoryModules: [],
    system: {
      hostname: 'Browser preview',
      platform: navigator.platform || 'web',
      arch: 'unknown',
      osName: 'Web preview',
      osVersion: navigator.userAgent,
      build: null,
      uptimeSec: Math.floor(performance.now() / 1000),
    },
    capabilities: { cuda: false, metal: false, acceleration: 'Unavailable' },
  }
}

function previewConversations(): Record<string, Conversation> {
  try {
    return JSON.parse(localStorage.getItem('locy.preview.conversations') || '{}')
  } catch {
    return {}
  }
}

function savePreviewConversations(all: Record<string, Conversation>) {
  try {
    localStorage.setItem('locy.preview.conversations', JSON.stringify(all))
  } catch {
  }
  emitConversationsChanged()
}

function previewSummaries(): ConversationSummary[] {
  return Object.values(previewConversations()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map((c) => {
    const last = [...c.messages].reverse().find((m) => m.role !== 'system')
    return {
      id: c.id,
      title: c.title,
      preview: String(last?.content || '').replace(/\s+/g, ' ').slice(0, 140),
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
      kind: c.kind,
      providerId: c.providerId,
      modelId: c.modelId,
      messageCount: c.messages.length,
    }
  })
}

function emptyModels(): ModelsResult {
  return {
    directory: '~/LOCY/models',
    models: [],
    counts: { total: 0, loaded: 0, unloaded: 0, attention: 0 },
    totalBytes: 0,
    runtimeError: DESKTOP_ONLY,
    scannedAt: new Date().toISOString(),
  }
}

function unavailable(): never {
  throw new Error(DESKTOP_ONLY)
}

const previewEvents = new Set<(event: InferenceEvent) => void>()

function makePreviewBridge(): LocyBridge {
  const offlineRuntimes: RuntimeStatus['runtimes'] = [
    ['ollama', 'Ollama', 'Chat · embeddings', 'chat', 'http://127.0.0.1:11434'],
    ['llamacpp', 'llama.cpp', 'Chat · GGUF', 'chat', 'http://127.0.0.1:8080'],
    ['lmstudio', 'LM Studio', 'Chat · local server', 'chat', 'http://127.0.0.1:1234'],
    ['stt', 'Speech Recognition', 'Audio → text', 'audio', 'http://127.0.0.1:8000/v1/audio/transcriptions'],
    ['tts', 'Speech Synthesis', 'Text → speech', 'audio', 'http://127.0.0.1:8000/v1/audio/speech'],
  ].map(([id, name, role, kind, endpoint]) => ({
    id: String(id), name: String(name), role: String(role), kind: String(kind), endpoint: String(endpoint),
    description: t("Local service detected by Locy."), docsUrl: '', tasks: [], status: 'offline' as const,
    error: DESKTOP_ONLY, latencyMs: null, version: null, models: [], installed: null, checkedAt: new Date().toISOString(),
  }))

  return {
    system: {
      info: async () => ({
        appVersion: '1.0.0',
        name: 'Locy',
        platform: navigator.platform.toLowerCase().includes('mac') ? 'darwin' : 'win32',
        arch: 'unknown',
        electron: '—',
        chrome: '—',
        node: '—',
        dataPath: 'Browser preview',
        isPackaged: false,
        encryptionAvailable: false,
      }),
      openExternal: async (url: string) => {
        window.open(url, '_blank', 'noopener,noreferrer')
        return { opened: true }
      },
      copy: async (text: string) => { await navigator.clipboard.writeText(text); return { copied: true } },
      minimize: async () => false,
      toggleMaximize: async () => false,
  openPhoneView: async () => ({ opened: false }),
      close: async () => false,
      toggleDevTools: async () => false,
      openDataFolder: async () => { unavailable() },
      diagnostics: async () => ({ loaded: false, platform: 'web-preview' }),
      theme: async () => null,
    },
    reminders: {
      permission: async () => ({ supported: false, granted: false, canAsk: false }),
      requestPermission: async () => ({ supported: false, granted: false, canAsk: false }),
      schedule: async () => ({ scheduled: 0 }),
    },
    lock: {
      start: async () => ({ locked: false, endsAt: 0 }),
      stop: async () => ({ locked: false }),
      status: async () => ({ locked: false, endsAt: null }),
    },
    settings: {
      get: async () => previewSettings(),
      update: async (patch) => {
        const next = mergeDeep(previewSettings(), patch as Record<string, unknown>) as unknown as Settings
        savePreviewSettings(next)
        return next
      },
      reset: async () => {
        const next = structuredClone(defaultSettings)
        savePreviewSettings(next)
        return next
      },
    },
    secrets: {
      status: async () => ({ hfToken: false, encryptionAvailable: false }),
      set: async () => { unavailable() },
      clear: async () => { unavailable() },
    },
    hardware: {
      snapshot: async () => previewHardware(),
      storage: async () => ({
        categories: [], totalManagedBytes: 0, disk: null,
        modelsDirectory: '~/LOCY/models', downloadsDirectory: '~/LOCY/downloads',
      }),
    },
    runtime: {
      status: async () => ({
        checkedAt: new Date().toISOString(),
        runtimes: offlineRuntimes,
        providers: [],
        active: null,
        audio: { stt: false, tts: false },
        modelLoading: false,
        environment: { ollama: null, llamaServer: null, llamaSource: null, bundledLlama: null, winget: null, python: null, git: null, localLlama: null, installRunning: false },
      }),
      logs: async () => [],
      clearLogs: async () => ({ cleared: true }),
      openDocs: async () => { unavailable() },
      start: async () => { unavailable() },
      stop: async () => { unavailable() },
      install: async () => { unavailable() },
    },
    catalog: {
      search: async () => { unavailable() },
      detail: async () => { unavailable() },
      categories: async () => [
        { id: 'all', label: t("All models") },
        { id: 'text', label: t("Language") },
        { id: 'coding', label: t("Coding") },
        { id: 'vision', label: t("Vision") },
        { id: 'audio', label: t("Audio") },
        { id: 'embeddings', label: t("Embeddings") },
      ],
      recommend: async () => ({
        best: null, bigger: null,
        machine: { vramBytes: null, ramBytes: 0, gpuName: null },
        scanned: 0,
        fetchedAt: new Date().toISOString(),
      }),
      verifyToken: async () => { unavailable() },
      download: async () => { unavailable() },
      downloadRepo: async () => { unavailable() },
    },
    downloads: {
      list: async () => [],
      pause: async () => { unavailable() },
      resume: async () => { unavailable() },
      cancel: async () => { unavailable() },
      remove: async () => { unavailable() },
      pauseAll: async () => [],
      resumeAll: async () => [],
      clearCompleted: async () => [],
    },
    models: {
      list: async () => emptyModels(),
      import: async () => { unavailable() },
      delete: async () => { unavailable() },
      load: async () => { unavailable() },
      plan: async () => { unavailable() },
      unload: async () => ({ unloaded: false }),
      storage: async () => ({
        categories: [], totalManagedBytes: 0, disk: null,
        modelsDirectory: '~/LOCY/models', downloadsDirectory: '~/LOCY/downloads',
      }),
      reveal: async () => { unavailable() },
      fileUrl: async () => ({ url: '' }),
      storageAccess: async () => ({ sdk: 0, allFiles: false, path: '~/LOCY/models' }),
      requestAccess: async () => ({ started: false }),
    },
    conversations: {
      list: async () => previewSummaries(),
      search: async (query: string) => {
        const term = query.toLowerCase()
        return previewSummaries().filter((s) => s.title.toLowerCase().includes(term) || s.preview.toLowerCase().includes(term))
      },
      get: async (id: string) => previewConversations()[id] || null,
      create: async (input = {}) => {
        const now = new Date().toISOString()
        const conversation: Conversation = {
          id: crypto.randomUUID(), title: input.title || 'New conversation', createdAt: now, updatedAt: now,
          kind: (input.kind as Conversation['kind']) || 'chat', providerId: input.providerId || null,
          modelId: input.modelId || null, messages: [], systemPrompt: input.systemPrompt || '',
        }
        const all = previewConversations()
        all[conversation.id] = conversation
        savePreviewConversations(all)
        return conversation
      },
      save: async (conversation: Conversation) => {
        const all = previewConversations()
        const updated = { ...conversation, updatedAt: new Date().toISOString() }
        all[updated.id] = updated
        savePreviewConversations(all)
        return previewSummaries().find((s) => s.id === updated.id) as ConversationSummary
      },
      rename: async (id: string, title: string) => {
        const all = previewConversations()
        if (all[id]) {
          all[id].title = title
          all[id].updatedAt = new Date().toISOString()
          savePreviewConversations(all)
        }
        return previewSummaries().find((s) => s.id === id) as ConversationSummary
      },
      delete: async (id: string) => {
        const all = previewConversations()
        delete all[id]
        savePreviewConversations(all)
        return { deleted: true }
      },
      clear: async () => {
        const count = Object.keys(previewConversations()).length
        savePreviewConversations({})
        return { cleared: count }
      },
    },
    inference: {
      start: async () => { unavailable() },
      stop: async () => ({ stopped: false }),
      complete: async () => { unavailable() },
      journal: async () => null,
      journalAck: async () => null,
    },
    audio: {
      status: async () => ({ stt: null, tts: null, ready: false, speechReady: false }),
      history: async () => [],
      transcribe: async () => { unavailable() },
      speak: async () => { unavailable() },
      delete: async () => { unavailable() },
      saveAs: async () => { unavailable() },
      pick: async () => { unavailable() },
      saveRecording: async () => { unavailable() },
    },
    files: {
      pickAttachments: async () => { unavailable() },
      ingestDropped: async () => { unavailable() },
      pickImage: async () => { unavailable() },
      chooseDirectory: async () => { unavailable() },
      saveText: async () => { unavailable() },
      saveImageAs: async () => { unavailable() },
      copyImage: async () => { unavailable() },
      openProject: async () => { unavailable() },
      readProjectFile: async () => { unavailable() },
      saveProjectFile: async () => { unavailable() },
      openDataFolder: async () => { unavailable() },
      copyText: async (text: string) => { await navigator.clipboard.writeText(text); return { copied: true } },
    },
    backup: {
      export: async () => { unavailable() },
      import: async () => { unavailable() },
      list: async () => [],
      auto: async () => { unavailable() },
    },
    sources: {
      list: async () => [],
      get: async () => null,
      getPage: async () => null,
      pick: async () => { unavailable() },
      ingest: async () => { unavailable() },
      delete: async () => ({ deleted: false }),
      updatePage: async () => { unavailable() },
      reindex: async () => { unavailable() },
      search: async () => [],
      pagesNeedingOcr: async () => [],
      ocr: async () => { unavailable() },
      cancelOcr: async () => ({ canceled: false }),
      ocrStatus: async () => ({}) as Record<string, unknown>,
    },
    reader: {
      plan: async () => { unavailable() },
      job: async () => { unavailable() },
      cancel: async () => ({ canceled: false }),
      check: async () => ({ ok: true, unsupported: [] }),
      focus: async () => null,
      desk: async () => null,
      onEvent: () => () => {},
    },
    sessions: {
      ensureFolder: async () => { unavailable() },
      listFolders: async () => [],
      openFolder: async () => ({ opened: false }),
      exportPdf: async () => { unavailable() },
    },
    onEvent: () => () => {},
    onInference: (callback) => {
      previewEvents.add(callback)
      return () => previewEvents.delete(callback)
    },
  }
}

export const bridge: LocyBridge = withCloud(
  desktop || (isAndroid() ? makeAndroidBridge() : makePreviewBridge()),
)
export const isDesktop = Boolean(desktop)
export const isMobileApp = isAndroid()


