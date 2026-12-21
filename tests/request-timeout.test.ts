// LOCY — this app was made by Abalayla (Ammar)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cloudCompleteText, cloudVisionText } from '@/lib/cloud'
import { ocrImage, ocrPageWithFallback } from '@/lib/ocr'

function stalledResponse(signal?: AbortSignal | null): Response {
  const body = new ReadableStream({
    start(controller) {
      if (signal?.aborted) {
        controller.error(new DOMException('The operation was aborted.', 'AbortError'))
        return
      }
      signal?.addEventListener('abort', () => {
        controller.error(new DOMException('The operation was aborted.', 'AbortError'))
      }, { once: true })
    },
  })
  return new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } })
}

function stubStalledFetch() {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.endsWith('/models')) {
      return new Response(JSON.stringify({ data: [{ id: 'qwen3-27b-fp8' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    return stalledResponse(init?.signal)
  }))
}

describe('request timeouts cover the response body', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('window', globalThis)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('times out cloudCompleteText while the body is still being read', async () => {
    stubStalledFetch()
    const pending = cloudCompleteText({ user: 'hello' })
    const assertion = expect(pending).rejects.toThrow('The cloud did not answer in time.')
    await vi.advanceTimersByTimeAsync(120_000)
    await assertion
  })

  it('times out cloudVisionText while the body is still being read', async () => {
    stubStalledFetch()
    const pending = cloudVisionText({ imageUrl: 'data:image/png;base64,AA==', prompt: 'read' })
    const assertion = expect(pending).rejects.toThrow('The cloud did not answer in time.')
    await vi.advanceTimersByTimeAsync(180_000)
    await assertion
  })

  it('times out ocrImage while the body is still being read', async () => {
    stubStalledFetch()
    const pending = ocrImage('data:image/png;base64,AA==')
    const assertion = expect(pending).rejects.toThrow('The OCR service did not answer in time.')
    await vi.advanceTimersByTimeAsync(120_000)
    await assertion
  })

  it('uses the OCR endpoint only as a fallback when the vision model fails', async () => {
    const calls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      calls.push(url)
      if (url.endsWith('/models')) return new Response(JSON.stringify({ data: [{ id: 'qwen3-vl-30b' }] }), { status: 200 })
      if (url.endsWith('/chat/completions')) return new Response('busy', { status: 500 })
      if (url.endsWith('/ocr')) return new Response(JSON.stringify({ text: 'router text' }), { status: 200 })
      return new Response('missing', { status: 404 })
    }))

    const result = await ocrPageWithFallback('data:image/png;base64,AA==')

    expect(result).toEqual({ text: 'router text', method: 'ocr-api' })
    expect(calls.findIndex((url) => url.endsWith('/chat/completions'))).toBeLessThan(calls.findIndex((url) => url.endsWith('/ocr')))
  })
})
