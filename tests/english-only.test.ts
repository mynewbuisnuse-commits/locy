// LOCY - this app was made by Abalayla (Ammar)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hasArabicScript } from '@/lib/answering'
import { acknowledgementReply } from '../electron/lib/answer-guard.js'
import { completeText, startInference, stopAllInference } from '../electron/lib/inference.js'
import { houseRules as electronHouseRules } from '../electron/lib/answering.js'

const state = vi.hoisted(() => ({
  settings: {
    locale: { englishOnly: true, responseLanguage: 'auto', uiLanguage: 'en', format: 'system' },
    model: { systemPrompt: '', temperature: 0.7, topP: 0.95, maxTokens: 2048 },
    hardware: { contextLength: 4096 },
    advanced: { requestTimeout: 240 },
    privacy: { logPrompts: false },
    general: {},
  },
  cloudComplete: vi.fn(),
  resolveProvider: vi.fn(),
}))

vi.mock('../electron/lib/store.js', () => ({
  readSettings: () => state.settings,
}))

vi.mock('../electron/lib/cloud.js', () => ({
  CLOUD_PROVIDER_ID: 'cloud',
  cloudAvailable: () => true,
  cloudComplete: (...args: unknown[]) => state.cloudComplete(...args),
}))

vi.mock('../electron/lib/runtimes.js', () => ({
  resolveProvider: (...args: unknown[]) => state.resolveProvider(...args),
  ensureVisionProvider: vi.fn(),
  activeLocalLlama: () => ({ plan: { contextLength: 4096 } }),
  activeVisionLlama: () => null,
}))

vi.mock('../electron/lib/paths.js', async () => {
  const path = await import('node:path')
  const os = await import('node:os')
  return { filePath: (...parts: string[]) => path.join(os.tmpdir(), 'locy-english-only-test', ...parts) }
})

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
}

function sseResponse(chunks: string[]) {
  const encoder = new TextEncoder()
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: chunk } }] })}\n\n`))
      }
      controller.enqueue(encoder.encode('data: [DONE]\n\n'))
      controller.close()
    },
  })
  return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
}

function localPayload(extra: Record<string, unknown> = {}) {
  return {
    providerId: 'llamacpp',
    modelId: 'local-model',
    systemPrompt: 'Be kind.',
    messages: [{ role: 'user', content: 'مرحبا' }],
    ...extra,
  }
}

function streamRequest(requestId: string) {
  const events: Array<Record<string, unknown>> = []
  let resolveDone: () => void = () => {}
  const done = new Promise<void>((resolve) => { resolveDone = resolve })
  const sender = {
    send: (_channel: string, payload: Record<string, unknown>) => {
      events.push(payload)
      if (payload.type === 'done' || payload.type === 'error') resolveDone()
    },
  }
  startInference(sender as never, { requestId, ...localPayload() })
  return { events, done }
}

describe('english-only local model', () => {
  beforeEach(() => {
    state.settings.locale.englishOnly = true
    state.settings.locale.responseLanguage = 'auto'
    state.settings.model.systemPrompt = ''
    state.resolveProvider.mockResolvedValue({
      id: 'llamacpp',
      name: 'Local',
      baseUrl: 'http://127.0.0.1:8080',
      models: [{ id: 'local-model' }],
    })
    state.cloudComplete.mockReset()
  })

  afterEach(() => {
    stopAllInference()
    vi.unstubAllGlobals()
  })

  it('injects the strict rule and retries local completeText replies that contain Arabic', async () => {
    const calls: Array<Record<string, unknown>> = []
    const onToken = vi.fn()
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      calls.push(JSON.parse(String(init.body)))
      if (calls.length === 1) return jsonResponse({ choices: [{ message: { content: 'مرحبا بك' } }] })
      return jsonResponse({ choices: [{ message: { content: 'Hello! How can I help?' } }] })
    }))
    const result = await completeText(localPayload(), { onToken })
    expect(result).toBe('Hello! How can I help?')
    expect(calls).toHaveLength(2)
    const firstSystem = (calls[0].messages as Array<{ content: string }>)[0].content
    const retrySystem = (calls[1].messages as Array<{ content: string }>)[0].content
    expect(firstSystem).toContain('Always write your reply in English only')
    expect(retrySystem).toContain('STOP. Your previous draft used Arabic script')
    expect(retrySystem).toContain('Always write your reply in English only')
    expect(onToken).toHaveBeenCalledTimes(1)
    expect(onToken).toHaveBeenCalledWith('Hello! How can I help?')
  })

  it('falls back to an English message when local completeText keeps using Arabic', async () => {
    const calls: Array<Record<string, unknown>> = []
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      calls.push(JSON.parse(String(init.body)))
      return jsonResponse({ choices: [{ message: { content: 'مرحبا بك' } }] })
    }))
    const result = await completeText(localPayload())
    expect(result).toBe('I can only reply in English. Please try asking again.')
    expect(calls).toHaveLength(3)
    expect(hasArabicScript(result)).toBe(false)
  })

  it('leaves local completeText untouched when the option is off', async () => {
    state.settings.locale.englishOnly = false
    const calls: Array<Record<string, unknown>> = []
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      calls.push(JSON.parse(String(init.body)))
      return jsonResponse({ choices: [{ message: { content: 'مرحبا بك' } }] })
    }))
    const result = await completeText(localPayload())
    expect(result).toBe('مرحبا بك')
    expect(calls).toHaveLength(1)
    const system = (calls[0].messages as Array<{ content: string }>)[0].content
    expect(system).not.toContain('Always write your reply in English only')
    expect(system).not.toContain('STOP. Your previous draft')
  })

  it('does not force cloud completeText to English', async () => {
    state.cloudComplete.mockResolvedValue('مرحبا من السحابة')
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    const result = await completeText({ providerId: 'cloud', modelId: 'cloud-model', systemPrompt: 'Be kind.', messages: [{ role: 'user', content: 'مرحبا' }] })
    expect(result).toBe('مرحبا من السحابة')
    expect(fetchSpy).not.toHaveBeenCalled()
    const sent = state.cloudComplete.mock.calls[0][0] as { systemPrompt: string }
    expect(sent.systemPrompt).not.toContain('Always write your reply in English only')
  })

  it('drops an Arabic stream, retries with the strong reminder, and finishes in English', async () => {
    const calls: Array<Record<string, unknown>> = []
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      calls.push(JSON.parse(String(init.body)))
      if (calls.length === 1) return sseResponse(['Here is ', 'مرحبا'])
      return sseResponse(['The answer is 42.'])
    }))
    const { events, done } = streamRequest('req-stream-retry')
    await done
    expect(calls).toHaveLength(2)
    const firstSystem = (calls[0].messages as Array<{ content: string }>)[0].content
    const retrySystem = (calls[1].messages as Array<{ content: string }>)[0].content
    expect(firstSystem).toContain('Always write your reply in English only')
    expect(retrySystem).toContain('STOP. Your previous draft used Arabic script')
    expect(events).toContainEqual({ requestId: 'req-stream-retry', type: 'replace', content: '' })
    const deltas = events.filter((event) => event.type === 'delta').map((event) => event.delta)
    expect(deltas).toContain('Here is ')
    expect(deltas.join('')).not.toContain('مرحبا')
    const finished = events.find((event) => event.type === 'done')
    expect(finished?.content).toBe('The answer is 42.')
  })

  it('skips the weak response language and finishes with the English fallback after repeated Arabic streams', async () => {
    state.settings.locale.responseLanguage = 'ar'
    const calls: Array<Record<string, unknown>> = []
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      calls.push(JSON.parse(String(init.body)))
      return sseResponse(['مرحبا'])
    }))
    const { events, done } = streamRequest('req-stream-fallback')
    await done
    expect(calls).toHaveLength(3)
    const firstSystem = (calls[0].messages as Array<{ content: string }>)[0].content
    expect(firstSystem).toContain('Always write your reply in English only')
    expect(firstSystem).not.toContain('Respond in Arabic')
    expect(firstSystem).not.toContain('Reply in Arabic')
    const replaced = events.filter((event) => event.type === 'replace')
    expect(replaced).toHaveLength(3)
    const finished = events.find((event) => event.type === 'done')
    expect(finished?.content).toBe('I can only reply in English. Please try asking again.')
    expect(hasArabicScript(finished?.content)).toBe(false)
  })

  it('keeps normal local streams unchanged when the option is off', async () => {
    state.settings.locale.englishOnly = false
    const calls: Array<Record<string, unknown>> = []
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      calls.push(JSON.parse(String(init.body)))
      return sseResponse(['مرحبا'])
    }))
    const { events, done } = streamRequest('req-stream-off')
    await done
    expect(calls).toHaveLength(1)
    const firstSystem = (calls[0].messages as Array<{ content: string }>)[0].content
    expect(firstSystem).not.toContain('Always write your reply in English only')
    expect(events.filter((event) => event.type === 'replace')).toHaveLength(0)
    const finished = events.find((event) => event.type === 'done')
    expect(finished?.content).toBe('مرحبا')
  })

  it('keeps the electron house rules in sync and switches acknowledgement replies', () => {
    const rules = electronHouseRules({ agent: {}, englishOnly: true, language: 'ar' }) as string
    expect(rules).toContain('Always write your reply in English only')
    expect(rules).not.toContain('Reply in Arabic')
    expect(hasArabicScript(acknowledgementReply('شكرا', false))).toBe(true)
    expect(hasArabicScript(acknowledgementReply('شكرا', true))).toBe(false)
    expect(acknowledgementReply('شكرا', true)).toBe("You're welcome.")
  })
})
