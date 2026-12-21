// LOCY — this app was made by Abalayla (Ammar)
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

export const CLOUD_PROVIDER_ID = 'cloud'
const CLOUD_API_BASE = 'https://locy-api-ammar.fly.dev'
const FALLBACK_MODEL_ID = 'SovereignEG/Qwen3.8-27B-FP8'
const ENV_NAMES = ['LOCY_API_BASE', 'VITE_LOCY_API_BASE']
const MODELS_TIMEOUT_MS = 15_000
const DEFAULT_TIMEOUT_MS = 180_000
const MAX_RETRIES = 2
const MAX_BACKOFF_MS = 5_000

let cachedFileBase
let cachedModel

function readEnvFileBase() {
  if (cachedFileBase !== undefined) return cachedFileBase
  cachedFileBase = ''
  const candidates = [
    path.join(process.cwd(), '.env'),
    path.join(process.resourcesPath || '', 'app', '.env'),
    path.join(process.resourcesPath || '', '.env'),
  ]
  for (const file of candidates) {
    try {
      if (!file || !existsSync(file)) continue
      const text = readFileSync(file, 'utf8')
      const values = {}
      for (const line of text.split(/\r?\n/)) {
        const match = /^\s*(LOCY_API_BASE|VITE_LOCY_API_BASE)\s*=\s*(.*)\s*$/.exec(line)
        if (!match) continue
        const value = match[2].replace(/^['"]|['"]$/g, '').trim()
        if (value) values[match[1]] = value
      }
      cachedFileBase = values.LOCY_API_BASE || values.VITE_LOCY_API_BASE || ''
      if (cachedFileBase) break
    } catch {
    }
  }
  return cachedFileBase
}

function apiBase() {
  const fromEnv = ENV_NAMES.map((name) => String(process.env[name] || '').trim()).find(Boolean)
  const raw = fromEnv || readEnvFileBase() || CLOUD_API_BASE
  return String(raw || '').trim().replace(/\/+$/, '')
}

function cloudBaseUrl() {
  const base = apiBase()
  return base ? `${base}/v1` : ''
}

export function cloudAvailable() {
  return apiBase().length > 0
}

function abortReason(signal) {
  const reason = signal?.reason
  if (reason?.name === 'TimeoutError') return new Error('The cloud did not answer in time.')
  return new Error('Cancelled.')
}

function combineSignal(signal, timeoutMs) {
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort(new DOMException('The cloud did not answer in time.', 'TimeoutError'))
  }, timeoutMs)
  const onAbort = () => controller.abort(signal?.reason ?? new DOMException('Cancelled.', 'AbortError'))
  if (signal) {
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })
  }
  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    cleanup: () => {
      clearTimeout(timer)
      if (signal) signal.removeEventListener('abort', onAbort)
    },
  }
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortReason(signal))
      return
    }
    const cleanup = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
    const onAbort = () => {
      cleanup()
      reject(abortReason(signal))
    }
    const timer = setTimeout(() => {
      cleanup()
      resolve()
    }, Math.max(0, ms))
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function retryDelay(response, attempt) {
  if (response) {
    const seconds = Number(response.headers?.get?.('retry-after'))
    if (Number.isFinite(seconds) && seconds > 0) return Math.min(MAX_BACKOFF_MS, Math.round(seconds * 1000))
    const millis = Number(response.headers?.get?.('retry-after-ms'))
    if (Number.isFinite(millis) && millis > 0) return Math.min(MAX_BACKOFF_MS, Math.round(millis))
  }
  return Math.min(MAX_BACKOFF_MS, 300 * Math.pow(2, attempt))
}

function isRetryableStatus(status) {
  return status === 402 || status === 429 || status >= 500
}

async function requestJson(pathname, { method = 'GET', headers, body, timeoutMs = DEFAULT_TIMEOUT_MS, signal, retries = MAX_RETRIES } = {}) {
  const base = cloudBaseUrl()
  if (!base) throw new Error('Cloud is not available.')
  const url = `${base}${pathname}`
  for (let attempt = 0; ; attempt += 1) {
    if (signal?.aborted) throw abortReason(signal)
    const combo = combineSignal(signal, timeoutMs)
    try {
      const response = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json', ...(headers || {}) },
        body,
        signal: combo.signal,
      })
      if (isRetryableStatus(response.status) && attempt < retries) {
        const waitMs = retryDelay(response, attempt)
        combo.cleanup()
        try { await response.body?.cancel() } catch {
        }
        await sleep(waitMs, signal)
        continue
      }
      if (!response.ok) {
        const text = await response.text().catch(() => '')
        const error = new Error(`Cloud error ${response.status}: ${String(text).slice(0, 300)}`)
        error.status = response.status
        throw error
      }
      return await response.json().catch(() => ({}))
    } catch (error) {
      if (signal?.aborted) throw abortReason(signal)
      if (combo.timedOut()) throw new Error('The cloud did not answer in time.')
      throw error
    } finally {
      combo.cleanup()
    }
  }
}

export async function resolveCloudModel() {
  if (cachedModel) return cachedModel
  try {
    const body = await requestJson('/models', { timeoutMs: MODELS_TIMEOUT_MS, retries: 1 })
    const ids = (body?.data || []).map((item) => String(item?.id || '')).filter(Boolean)
    const fp8 = ids.find((id) => /qwen/i.test(id) && /27b/i.test(id) && /fp8/i.test(id))
    const qwen27 = ids.find((id) => /qwen/i.test(id) && /27b/i.test(id))
    const oss = ids.filter((id) => /gpt[-_ ]?oss[-_ ]?20b/i.test(id)).sort((a, b) => a.length - b.length)[0]
    cachedModel = fp8 || qwen27 || oss || ids.find((id) => /gpt[-_ ]?oss/i.test(id)) || FALLBACK_MODEL_ID
    return cachedModel
  } catch {
  }
  cachedModel = FALLBACK_MODEL_ID
  return cachedModel
}

export async function resolveVisionModel() {
  return resolveCloudModel()
}

export async function cloudComplete({ systemPrompt = '', messages = [], temperature = 0.3, topP = 0.9, maxTokens = 1500, signal, responseFormat } = {}) {
  if (signal?.aborted) throw abortReason(signal)
  const modelId = await resolveCloudModel()
  const wire = []
  if (String(systemPrompt || '').trim()) wire.push({ role: 'system', content: String(systemPrompt).slice(0, 20_000) })
  for (const message of Array.isArray(messages) ? messages : []) {
    if (!message || !['user', 'assistant', 'system'].includes(message.role)) continue
    wire.push({ role: message.role, content: String(message.content ?? '').slice(0, 200_000) })
  }
  if (!wire.some((m) => m.role === 'user')) throw new Error('A user message is required.')

  const body = {
    model: modelId,
    messages: wire,
    stream: false,
    temperature: Math.max(0, Math.min(2, Number(temperature))),
    top_p: Math.max(0.05, Math.min(1, Number(topP))),
    max_tokens: Math.max(1024, Math.min(16_384, Number(maxTokens || 1500) * 2)),
    ...(responseFormat ? { response_format: responseFormat } : {}),
  }
  const json = await requestJson('/chat/completions', {
    method: 'POST',
    body: JSON.stringify(body),
    timeoutMs: DEFAULT_TIMEOUT_MS,
    signal,
  })
  return String(json?.choices?.[0]?.message?.content || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim()
}

export async function cloudVisionComplete({ model, prompt = '', imageDataUrl, system = '', maxTokens, timeoutMs = DEFAULT_TIMEOUT_MS, signal } = {}) {
  if (signal?.aborted) throw abortReason(signal)
  if (!imageDataUrl) throw new Error('An image is required.')
  const modelId = String(model || '').trim() || await resolveVisionModel()
  const wire = []
  if (String(system || '').trim()) wire.push({ role: 'system', content: String(system).slice(0, 4000) })
  wire.push({
    role: 'user',
    content: [
      { type: 'text', text: String(prompt || '').slice(0, 8000) },
      { type: 'image_url', image_url: { url: String(imageDataUrl) } },
    ],
  })
  const body = {
    model: modelId,
    messages: wire,
    stream: false,
    temperature: 0,
    max_tokens: Math.max(1024, Math.min(8192, Number(maxTokens) || 4096)),
  }
  const json = await requestJson('/chat/completions', {
    method: 'POST',
    body: JSON.stringify(body),
    timeoutMs,
    signal,
  })
  return String(json?.choices?.[0]?.message?.content || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim()
}

function toBase64(image) {
  if (Buffer.isBuffer(image)) return image.toString('base64')
  if (image instanceof Uint8Array) return Buffer.from(image).toString('base64')
  if (typeof ArrayBuffer !== 'undefined' && image instanceof ArrayBuffer) return Buffer.from(new Uint8Array(image)).toString('base64')
  const text = String(image ?? '').trim()
  if (/^data:/i.test(text)) {
    const comma = text.indexOf(',')
    return comma >= 0 ? text.slice(comma + 1).replace(/\s+/g, '') : ''
  }
  return text.replace(/\s+/g, '')
}

export async function cloudOcrImage(jpeg, { signal, filename, model } = {}) {
  if (signal?.aborted) throw abortReason(signal)
  const fileBase64 = toBase64(jpeg)
  if (!fileBase64) throw new Error('An image is required.')
  const body = {
    model: String(model || '').trim() || 'tesseract/tesseract',
    file_base64: fileBase64,
    format: 'text',
    filename: String(filename || '').trim() || 'page.jpg',
  }
  const json = await requestJson('/ocr', {
    method: 'POST',
    body: JSON.stringify(body),
    timeoutMs: DEFAULT_TIMEOUT_MS,
    signal,
  })
  return String(json?.text ?? '').trim()
}
