// LOCY — this app was made by Abalayla (Ammar)
import { t } from '@/lib/i18n'
import type { ChatMessage, InferenceEvent, RuntimeModel, RuntimeProvider, RuntimeStatus, Settings } from '@/types'

export const CLOUD_PROVIDER_ID = 'cloud'
export const CLOUD_MODEL_LABEL = 'Qwen 27B FP8'
export const CLOUD_API_BASE = 'https://locy-api-ammar.fly.dev'
const FALLBACK_MODEL_ID = 'SovereignEG/Qwen3.8-27B-FP8'
const MODEL_CACHE_KEY = 'locy-cloud-model-v3'
const MAX_HISTORY = 40
const MAX_IMAGES = 4
const MODELS_TIMEOUT_MS = 15_000
const MAX_BACKOFF_MS = 5_000

export function apiBase(): string {
  const raw = String((import.meta.env as Record<string, string | undefined>).VITE_LOCY_API_BASE || '').trim()
  return (raw || CLOUD_API_BASE).replace(/[/]+$/, '')
}

export function cloudBaseUrl(): string {
  return `${apiBase()}/v1`
}

export function cloudAvailable(): boolean {
  return apiBase().length > 0
}

export function cloudModel(): RuntimeModel {
  return {
    id: cloudModelId(),
    label: CLOUD_MODEL_LABEL,
    sizeBytes: null,
    modifiedAt: null,
    family: 'qwen',
    parameterSize: null,
    quantization: null,
    vision: true,
    providerId: CLOUD_PROVIDER_ID,
  }
}

export function cloudProvider(): RuntimeProvider {
  return { id: CLOUD_PROVIDER_ID, name: 'Cloud', baseUrl: cloudBaseUrl(), kind: 'cloud', models: [cloudModel()] }
}

function cloudModelId(): string {
  try {
    return localStorage.getItem(MODEL_CACHE_KEY) || FALLBACK_MODEL_ID
  } catch {
    return FALLBACK_MODEL_ID
  }
}

function headers(): Record<string, string> {
  return { 'Content-Type': 'application/json' }
}

async function fetchModelIds(): Promise<string[]> {
  if (!cloudBaseUrl()) return []
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), MODELS_TIMEOUT_MS)
  try {
    const response = await fetch(`${cloudBaseUrl()}/models`, { signal: controller.signal })
    if (!response.ok) return []
    const body = await response.json() as { data?: Array<{ id?: string }> }
    return (body.data || []).map((item) => String(item.id || '')).filter(Boolean)
  } catch {
    return []
  } finally {
    clearTimeout(timer)
  }
}

let resolving: Promise<string> | null = null
export function resolveCloudModel(): Promise<string> {
  if (resolving) return resolving
  resolving = (async () => {
    const ids = await fetchModelIds()
    const fp8 = ids.find((id) => /qwen/i.test(id) && /27b/i.test(id) && /fp8/i.test(id))
    const qwen27 = ids.find((id) => /qwen/i.test(id) && /27b/i.test(id))
    const match = fp8 || qwen27 || ids
      .filter((id) => /gpt[-_ ]?oss[-_ ]?20b/i.test(id))
      .sort((a, b) => a.length - b.length)[0]
    if (match) {
      try { localStorage.setItem(MODEL_CACHE_KEY, match) } catch {  }
      return match
    }
    return cloudModelId()
  })()
  return resolving
}

export function noInternetMessage(): string {
  return t('No internet connection. Locy needs the internet on this device.')
}

export function cloudOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false
}

export async function cloudCompleteText(input: {
  system?: string
  user: string
  temperature?: number
  maxTokens?: number
  onToken?: (chunk: { text?: string; reasoning?: string }) => void
}): Promise<string> {
  if (!cloudAvailable()) throw new Error('Cloud is not available.')
  if (cloudOffline()) throw new Error(noInternetMessage())
  const modelId = await resolveCloudModel()
  const onToken = input.onToken
  const messages = [
    ...(input.system ? [{ role: 'system', content: String(input.system).slice(0, 20_000) }] : []),
    { role: 'user', content: String(input.user || '').slice(0, 200_000) },
  ]
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), 120_000)
  try {
    let response: Response
    try {
      response = await fetch(`${cloudBaseUrl()}/chat/completions`, {
        method: 'POST',
        headers: onToken ? { ...headers(), Accept: 'text/event-stream' } : headers(),
        signal: controller.signal,
        body: JSON.stringify({
          model: modelId,
          messages,
          stream: Boolean(onToken),
          temperature: input.temperature ?? 0.3,
          top_p: 0.9,
          max_tokens: Math.max(1024, Math.min(16_384, (Number(input.maxTokens) || 1500) * 2)),
        }),
      })
    } catch (error) {
      if (controller.signal.aborted) throw new Error('The cloud did not answer in time.')
      throw error
    }
    if (!response.ok) {
      const error = new Error(friendlyError(null, response.status)) as Error & { status?: number; retryAfterMs?: number }
      error.status = response.status
      error.retryAfterMs = retryAfterMs(response)
      throw error
    }
    if (onToken) {
      if (!response.body) throw new Error(t('The generation failed.'))
      let content = ''
      const handle = (data: string) => {
        if (!data || data === '[DONE]') return
        let json: { choices?: Array<{ delta?: Record<string, unknown> }> }
        try { json = JSON.parse(data) } catch { return }
        const delta = json.choices?.[0]?.delta
        if (!delta) return
        const thought = String(delta.reasoning_content ?? delta.reasoning ?? '')
        const text = typeof delta.content === 'string' ? delta.content : ''
        if (thought) onToken({ reasoning: thought })
        if (text) {
          content += text
          onToken({ text })
        }
      }
      try {
        await readSse(response.body, handle)
      } catch (error) {
        if (controller.signal.aborted) throw new Error('The cloud did not answer in time.')
        throw error
      }
      return content.replace(/ thinking[\s\S]*?<\/think>/gi, '').trim()
    }
    let json: { choices?: Array<{ message?: { content?: string } }> }
    try {
      json = await response.json() as { choices?: Array<{ message?: { content?: string } }> }
    } catch (error) {
      if (controller.signal.aborted) throw new Error('The cloud did not answer in time.')
      json = {}
    }
    return String(json?.choices?.[0]?.message?.content || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
  } finally {
    window.clearTimeout(timer)
  }
}

let resolvingVision: Promise<string> | null = null

function resolveVisionModelId(): Promise<string> {
  if (resolvingVision) return resolvingVision
  resolvingVision = resolveCloudModel()
  return resolvingVision
}

export async function cloudVisionText(input: {
  imageUrl: string
  prompt: string
  system?: string
  maxTokens?: number
}): Promise<string> {
  if (!cloudAvailable()) throw new Error('Cloud is not available.')
  if (cloudOffline()) throw new Error(noInternetMessage())
  const modelId = await resolveVisionModelId()
  const messages = [
    ...(input.system ? [{ role: 'system', content: String(input.system).slice(0, 4000) }] : []),
    {
      role: 'user',
      content: [
        { type: 'text', text: String(input.prompt || '').slice(0, 8000) },
        { type: 'image_url', image_url: { url: input.imageUrl } },
      ],
    },
  ]
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), 180_000)
  try {
    let response: Response
    try {
      response = await fetch(`${cloudBaseUrl()}/chat/completions`, {
        method: 'POST',
        headers: headers(),
        signal: controller.signal,
        body: JSON.stringify({
          model: modelId,
          messages,
          stream: false,
          temperature: 0.2,
          max_tokens: Math.max(1024, Math.min(8192, Number(input.maxTokens) || 3000)),
        }),
      })
    } catch (error) {
      if (controller.signal.aborted) throw new Error('The cloud did not answer in time.')
      throw error
    }
    if (!response.ok) {
      const error = new Error(friendlyError(null, response.status)) as Error & { status?: number; retryAfterMs?: number }
      error.status = response.status
      error.retryAfterMs = retryAfterMs(response)
      throw error
    }
    let json: { choices?: Array<{ message?: { content?: string } }> }
    try {
      json = await response.json() as { choices?: Array<{ message?: { content?: string } }> }
    } catch (error) {
      if (controller.signal.aborted) throw new Error('The cloud did not answer in time.')
      json = {}
    }
    return String(json?.choices?.[0]?.message?.content || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
  } finally {
    window.clearTimeout(timer)
  }
}

export function isCapacityError(error: unknown): boolean {
  const status = Number((error as { status?: unknown } | null | undefined)?.status)
  if (status === 429 || status === 402) return true
  const message = String((error as { message?: unknown } | null | undefined)?.message ?? error ?? '')
  return /429|402|quota|capacity|too many requests/i.test(message)
}

function retryAfterMs(response: Response): number | undefined {
  const raw = response.headers.get('retry-after')
  if (!raw) return undefined
  const seconds = Number(raw)
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000)
  const at = Date.parse(raw)
  return Number.isFinite(at) ? Math.max(0, at - Date.now()) : undefined
}

function friendlyError(error: unknown, status?: number): string {
  if (status === 401 || status === 403) return t('Cloud chat is not available right now. Try again later.')
  if (status === 429) return t('Too many requests. Wait a moment and try again.')
  if (status && status >= 500) return t('The cloud service is busy. Try again in a moment.')
  if (cloudOffline()) return noInternetMessage()
  const raw = String((error as Error)?.message || error || '')
  if (/failed to fetch|networkerror|load failed/i.test(raw)) return t('Could not reach the cloud. Check your connection.')
  return raw || t('The generation failed.')
}

async function toDataUrl(source?: string): Promise<string | null> {
  if (!source) return null
  if (source.startsWith('data:')) return source
  try {
    const blob = await (await fetch(source)).blob()
    return await new Promise((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null)
      reader.onerror = () => resolve(null)
      reader.readAsDataURL(blob)
    })
  } catch {
    return null
  }
}

type WireMessage = { role: string; content: string | Array<Record<string, unknown>> }

async function buildMessages(payload: Record<string, unknown>): Promise<WireMessage[]> {
  const out: WireMessage[] = []
  const system = String(payload.systemPrompt || '').trim()
  if (system) out.push({ role: 'system', content: system.slice(0, 20_000) })
  const source = ((payload.messages as ChatMessage[]) || []).slice(-MAX_HISTORY)
  let imageBudget = MAX_IMAGES
  for (let index = source.length - 1; index >= 0; index -= 1) {
    const message = source[index]
    if (!message || !['user', 'assistant', 'system'].includes(message.role)) continue
    let text = String(message.content || '')
    const attachments = message.attachments || []
    const files = attachments.filter((a) => a.text && a.kind !== 'image')
    if (files.length) {
      text += `\n\n${files.map((a) => `File: ${a.name}\n\`\`\`\n${String(a.text).slice(0, 120_000)}\n\`\`\``).join('\n\n')}`
    }
    const images: Array<Record<string, unknown>> = []
    for (const a of attachments) {
      if (imageBudget <= 0 || message.role !== 'user') break
      if (a.kind !== 'image' && !a.type?.startsWith('image/')) continue
      const data = await toDataUrl(a.url || a.thumbnail)
      if (data) {
        images.push({ type: 'image_url', image_url: { url: data } })
        imageBudget -= 1
      }
    }
    out.splice(system ? 1 : 0, 0, {
      role: message.role,
      content: images.length ? [{ type: 'text', text: text || ' ' }, ...images] : text,
    })
  }
  return out
}

const estimateTokens = (text: string) => Math.max(1, Math.round(text.length / 3.6))

function retryDelay(response: Response | null, attempt: number): number {
  const after = Number(response?.headers.get('retry-after'))
  if (Number.isFinite(after) && after > 0) return Math.min(MAX_BACKOFF_MS, Math.round(after * 1000))
  const millis = Number(response?.headers.get('retry-after-ms'))
  if (Number.isFinite(millis) && millis > 0) return Math.min(MAX_BACKOFF_MS, Math.round(millis))
  return Math.min(MAX_BACKOFF_MS, 600 * Math.pow(2, attempt))
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason)
      return
    }
    let timer: ReturnType<typeof setTimeout>
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, Math.max(0, ms))
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

const controllers = new Map<string, AbortController>()
const listeners = new Set<(event: InferenceEvent) => void>()
const emit = (event: InferenceEvent) => listeners.forEach((listener) => listener(event))

async function readSse(body: ReadableStream<Uint8Array>, onData: (data: string) => void): Promise<void> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let cut = buffer.indexOf('\n')
    while (cut >= 0) {
      const line = buffer.slice(0, cut).trim()
      buffer = buffer.slice(cut + 1)
      if (line.startsWith('data:')) onData(line.slice(5).trim())
      cut = buffer.indexOf('\n')
    }
  }
  if (buffer.trim().startsWith('data:')) onData(buffer.trim().slice(5).trim())
}

async function runCloud(requestId: string, payload: Record<string, unknown>) {
  const controller = new AbortController()
  controllers.set(requestId, controller)
  const startedAt = Date.now()
  let content = ''
  let reasoning = ''
  let firstTokenAt: number | null = null
  type Usage = { prompt_tokens?: number; completion_tokens?: number }
  let usage = null as Usage | null
  let idle: number | undefined
  const arm = () => {
    window.clearTimeout(idle)
    idle = window.setTimeout(() => controller.abort(new DOMException('timeout', 'TimeoutError')), 90_000)
  }
  try {
    if (cloudOffline()) throw new Error(noInternetMessage())
    const modelId = await resolveCloudModel()
    const messages = await buildMessages(payload)
    if (!messages.some((m) => m.role === 'user')) throw new Error('A user message is required.')
    emit({ requestId, type: 'start', provider: 'Cloud', providerId: CLOUD_PROVIDER_ID, model: modelId, vision: false })
    arm()

    const body = JSON.stringify({
      model: modelId,
      messages,
      stream: true,
      stream_options: { include_usage: true },
      temperature: Number(payload.temperature ?? 0.7),
      top_p: Number(payload.topP ?? 0.95),
      max_tokens: Math.max(3072, Math.min(16_384, Number(payload.maxTokens ?? 2048))),
    })

    let response: Response | null = null
    for (let attempt = 0; ; attempt += 1) {
      try {
        response = await fetch(`${cloudBaseUrl()}/chat/completions`, { method: 'POST', headers: { ...headers(), Accept: 'text/event-stream' }, body, signal: controller.signal })
      } catch (error) {
        if (controller.signal.aborted) throw error
        if (attempt >= 1) throw error
        await delay(retryDelay(null, attempt), controller.signal)
        arm()
        continue
      }
      if (response.status >= 500 && attempt < 1) {
        const waitMs = retryDelay(response, attempt)
        try { await response.body?.cancel() } catch {  }
        await delay(waitMs, controller.signal)
        arm()
        continue
      }
      break
    }
    if (!response) throw new Error('Could not reach the cloud.')
    if (!response.ok) {
      const error = new Error(friendlyError(null, response.status))
      ;(error as Error & { handled?: boolean }).handled = true
      throw error
    }
    if (!response.body) throw new Error(t('The generation failed.'))

    const handle = (data: string) => {
      if (!data || data === '[DONE]') return
      let json: { choices?: Array<{ delta?: Record<string, unknown> }>; usage?: Usage }
      try { json = JSON.parse(data) } catch { return }
      if (json.usage) usage = json.usage
      const delta = json.choices?.[0]?.delta
      if (!delta) return
      const thought = String(delta.reasoning_content ?? delta.reasoning ?? '')
      const text = typeof delta.content === 'string' ? delta.content : ''
      if (thought) {
        reasoning += thought
        arm()
        emit({ requestId, type: 'reasoning', delta: thought })
      }
      if (text) {
        firstTokenAt ??= Date.now()
        content += text
        arm()
        emit({ requestId, type: 'delta', delta: text })
      }
    }
    await readSse(response.body, handle)

    const durationMs = Date.now() - startedAt
    const completionTokens = usage?.completion_tokens ?? estimateTokens(content + reasoning)
    const promptTokens = usage?.prompt_tokens ?? estimateTokens(messages.map((m) => (typeof m.content === 'string' ? m.content : '')).join(' '))
    const generating = Math.max(1, Date.now() - (firstTokenAt ?? startedAt))
    emit({
      requestId,
      type: 'done',
      content,
      reasoning,
      model: modelId,
      providerId: CLOUD_PROVIDER_ID,
      stats: {
        promptTokens,
        completionTokens,
        totalTokens: promptTokens + completionTokens,
        estimated: !usage,
        tokensPerSecond: Math.round((completionTokens / generating) * 10000) / 10,
        timeToFirstTokenMs: firstTokenAt ? firstTokenAt - startedAt : null,
        durationMs,
      },
    })
  } catch (error) {
    if (controller.signal.aborted) {
      const timedOut = (controller.signal.reason as { name?: string } | undefined)?.name === 'TimeoutError'
      emit({ requestId, type: 'stopped', timeout: timedOut, message: timedOut ? t('The cloud stopped responding.') : undefined, content, reasoning, durationMs: Date.now() - startedAt })
    } else {
      const handled = (error as { handled?: boolean })?.handled
      emit({ requestId, type: 'error', message: handled ? String((error as Error).message) : friendlyError(error), content, reasoning })
    }
  } finally {
    window.clearTimeout(idle)
    controllers.delete(requestId)
  }
}

export function withCloud<T extends {
  runtime: { status: (options?: { force?: boolean }) => Promise<RuntimeStatus> }
  settings: { get: () => Promise<Settings> }
  inference: {
    start: (payload: Record<string, unknown>) => Promise<{ requestId: string }>
    stop: (requestId: string, options?: { timeout?: boolean }) => Promise<{ stopped: boolean }>
  }
  onInference?: (callback: (event: InferenceEvent) => void) => () => void
}>(base: T, options?: { forceCloud?: boolean }): T {
  const forceCloud = Boolean(options?.forceCloud)
  if (!cloudAvailable()) return base
  void resolveCloudModel()
  const wrapped = {
    ...base,
    runtime: {
      ...base.runtime,
      status: async (options?: { force?: boolean }) => {
        const status = await base.runtime.status(options)
        const provider = cloudProvider()
        const next: RuntimeStatus = { ...status, providers: [...status.providers.filter((p) => p.id !== CLOUD_PROVIDER_ID), provider] }
        try {
          const settings = await base.settings.get()
          const saved = settings.model.activeProviderId
          if (saved === CLOUD_PROVIDER_ID) {
            next.active = { providerId: CLOUD_PROVIDER_ID, providerName: provider.name, modelId: provider.models[0].id, model: provider.models[0], baseUrl: provider.baseUrl }
          } else if (next.active?.providerId === CLOUD_PROVIDER_ID) {
            next.active = null
          }
          if (forceCloud && provider.models[0]) {
            next.active = { providerId: CLOUD_PROVIDER_ID, providerName: provider.name, modelId: provider.models[0].id, model: provider.models[0], baseUrl: provider.baseUrl }
          }
        } catch {  }
        return next
      },
    },
    inference: {
      ...base.inference,
      start: async (payload: Record<string, unknown>) => {
        if (payload.providerId !== CLOUD_PROVIDER_ID && !forceCloud) return base.inference.start(payload)
        const requestId = String(payload.requestId || crypto.randomUUID())
        void runCloud(requestId, payload)
        return { requestId }
      },
      stop: async (requestId: string, options?: { timeout?: boolean }) => {
        const controller = controllers.get(requestId)
        if (!controller) return base.inference.stop(requestId, options)
        controller.abort(options?.timeout ? new DOMException('timeout', 'TimeoutError') : undefined)
        return { stopped: true }
      },
    },
    onInference: (callback: (event: InferenceEvent) => void) => {
      const off = base.onInference?.(callback)
      listeners.add(callback)
      return () => {
        off?.()
        listeners.delete(callback)
      }
    },
  }
  return wrapped as unknown as T
}
