// LOCY — this app was made by Abalayla (Ammar)
import { cloudBaseUrl, cloudVisionText } from '@/lib/cloud'

const OCR_MODEL = String((import.meta.env as Record<string, string | undefined>).VITE_LOCY_OCR_MODEL || 'tesseract/tesseract').trim() || 'tesseract/tesseract'
const OCR_TIMEOUT_MS = 120_000

function toBase64(imageDataUrl: string): string {
  const comma = imageDataUrl.indexOf(',')
  return comma >= 0 ? imageDataUrl.slice(comma + 1) : imageDataUrl
}

export async function ocrImage(imageDataUrl: string, filename = 'page.jpg'): Promise<string> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), OCR_TIMEOUT_MS)
  try {
    let response: Response
    try {
      response = await fetch(`${cloudBaseUrl()}/ocr`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model: OCR_MODEL,
          file_base64: toBase64(imageDataUrl),
          format: 'text',
          filename,
        }),
      })
    } catch (error) {
      if (controller.signal.aborted) throw new Error('The OCR service did not answer in time.')
      throw error
    }
    if (!response.ok) throw new Error(`OCR API failed (${response.status}).`)
    let json: { text?: string }
    try {
      json = await response.json() as { text?: string }
    } catch (error) {
      if (controller.signal.aborted) throw new Error('The OCR service did not answer in time.')
      json = {}
    }
    const text = String(json.text || '').trim()
    if (!text) throw new Error('OCR API returned no text.')
    return text
  } finally {
    clearTimeout(timer)
  }
}

const VISION_PROMPT = 'Transcribe this book page exactly as it appears, in reading order. Keep the layout: the page title becomes a markdown heading (#), section headings become ##, tables stay as markdown tables, formulas inline. Do not add commentary, do not summarize, do not guess. If the page has no readable text, output exactly: [no text]'

export async function ocrPageWithFallback(
  imageDataUrl: string,
  filename = 'page.jpg',
): Promise<{ text: string; method: 'ocr-qwen' | 'ocr-api' }> {
  let lastError: unknown = null
  try {
    const text = await cloudVisionText({ imageUrl: imageDataUrl, prompt: VISION_PROMPT })
    if (text.trim()) return { text: text.trim(), method: 'ocr-qwen' }
    lastError = new Error('The cloud vision model returned no text.')
  } catch (error) {
    lastError = error
  }
  try {
    return { text: await ocrImage(imageDataUrl, filename), method: 'ocr-api' }
  } catch (error) {
    lastError = error
  }
  throw lastError instanceof Error ? lastError : new Error('Cloud reading is unavailable.')
}
