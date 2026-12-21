// LOCY — this app was made by Abalayla (Ammar)
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiBase, cloudAvailable, cloudBaseUrl, cloudVisionText, isCapacityError } from '@/lib/cloud'

describe('cloud api base', () => {
  it('builds an OpenAI-compatible v1 base without a trailing slash', () => {
    const base = apiBase()
    expect(base.startsWith('http')).toBe(true)
    expect(base.endsWith('/')).toBe(false)
    expect(cloudBaseUrl()).toBe(`${base}/v1`)
  })

  it('reports the cloud as available whenever a base is configured', () => {
    expect(cloudAvailable()).toBe(apiBase().length > 0)
  })
})

describe('cloud vision model choice', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('never selects the VL model, even when the server lists it', async () => {
    vi.stubGlobal('window', { setTimeout, clearTimeout })
    const bodies: Array<{ model?: string }> = []
    const ids = ['Qwen/Qwen3-VL-30B-A3B-Instruct', 'SovereignEG/Qwen3.8-27B-FP8']
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/models')) {
        return new Response(JSON.stringify({ data: ids.map((id) => ({ id })) }), { status: 200 })
      }
      bodies.push(JSON.parse(String(init?.body || '{}')))
      return new Response(JSON.stringify({ choices: [{ message: { content: 'page text' } }] }), { status: 200 })
    }))

    const text = await cloudVisionText({ imageUrl: 'data:image/png;base64,AA==', prompt: 'read' })

    expect(text).toBe('page text')
    expect(bodies).toHaveLength(1)
    expect(bodies[0]?.model).toBe('SovereignEG/Qwen3.8-27B-FP8')
    expect(bodies.map((body) => body.model)).not.toContain('Qwen/Qwen3-VL-30B-A3B-Instruct')
  })

  it('returns the cached chat model id when the models list is unreachable', async () => {
    vi.resetModules()
    vi.stubGlobal('window', { setTimeout, clearTimeout })
    const bodies: Array<{ model?: string }> = []
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/models')) throw new Error('offline')
      bodies.push(JSON.parse(String(init?.body || '{}')))
      return new Response(JSON.stringify({ choices: [{ message: { content: 'page text' } }] }), { status: 200 })
    }))

    const { cloudVisionText: freshVisionText } = await import('@/lib/cloud')
    const text = await freshVisionText({ imageUrl: 'data:image/png;base64,AA==', prompt: 'read' })

    expect(text).toBe('page text')
    expect(bodies[0]?.model).toBe('SovereignEG/Qwen3.8-27B-FP8')
  })
})

describe('capacity errors', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('detects capacity errors from the http status or the message', () => {
    expect(isCapacityError(Object.assign(new Error('busy'), { status: 429 }))).toBe(true)
    expect(isCapacityError(Object.assign(new Error('busy'), { status: 402 }))).toBe(true)
    expect(isCapacityError(new Error('quota exceeded'))).toBe(true)
    expect(isCapacityError(new Error('allowance capacity busy'))).toBe(true)
    expect(isCapacityError(new Error('Too many requests. Wait a moment and try again.'))).toBe(true)
    expect(isCapacityError(new Error('Page 3 could not be opened.'))).toBe(false)
    expect(isCapacityError(null)).toBe(false)
  })

  it('attaches the http status to vision errors', async () => {
    vi.stubGlobal('window', { setTimeout, clearTimeout })
    vi.stubGlobal('fetch', vi.fn(async () => new Response('busy', { status: 429 })))
    const error = await cloudVisionText({ imageUrl: 'data:image/png;base64,AA==', prompt: 'read' }).catch((caught: unknown) => caught)
    expect((error as { status?: number }).status).toBe(429)
  })
})
