// LOCY — this app was made by Abalayla (Ammar)
import { EventEmitter } from 'node:events'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { shell } from 'electron'
import { readSettings } from './store.js'
import { filePath, ensureDir } from './paths.js'
import { probeRuntimes } from './runtimes.js'
import { localFileUrl } from './files.js'

export const audioEvents = new EventEmitter()
const HISTORY_FILE = 'audio-history.json'

async function readHistory() {
  try {
    const parsed = JSON.parse(await fs.readFile(filePath(HISTORY_FILE), 'utf8'))
    return Array.isArray(parsed.items) ? parsed.items : []
  } catch {
    return []
  }
}

async function writeHistory(items) {
  const temp = filePath(`${HISTORY_FILE}.tmp`)
  await fs.writeFile(temp, JSON.stringify({ version: 1, items: items.slice(0, 200) }, null, 2), 'utf8')
  await fs.rename(temp, filePath(HISTORY_FILE))
}

async function saveHistoryItem(item) {
  const history = await readHistory()
  await writeHistory([item, ...history])
  audioEvents.emit('history-changed')
  return item
}

function decorate(item) {
  return { ...item, url: item.audioPath ? localFileUrl(item.audioPath) : null }
}

export async function audioStatus({ force = false } = {}) {
  const detected = await probeRuntimes({ force })
  const stt = detected.runtimes.find((r) => r.id === 'stt')
  const tts = detected.runtimes.find((r) => r.id === 'tts')
  return {
    stt: stt ? { status: stt.status, endpoint: stt.endpoint, error: stt.error, latencyMs: stt.latencyMs } : null,
    tts: tts ? { status: tts.status, endpoint: tts.endpoint, error: tts.error, latencyMs: tts.latencyMs } : null,
    ready: stt?.status === 'ready',
    speechReady: tts?.status === 'ready',
  }
}

function mimeFor(name = '') {
  const ext = path.extname(name).toLowerCase()
  return {
    '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac',
    '.ogg': 'audio/ogg', '.opus': 'audio/opus', '.flac': 'audio/flac', '.webm': 'audio/webm',
  }[ext] || 'application/octet-stream'
}

export async function transcribeAudio({ file, language = 'auto' } = {}) {
  const settings = readSettings()
  if (!file) throw new Error('Choose an audio file to transcribe.')
  let buffer
  try {
    const stat = await fs.stat(file)
    if (stat.size > 200 * 1024 * 1024) throw new Error('Audio is larger than 200 MB.')
    buffer = await fs.readFile(file)
  } catch (error) {
    throw new Error(`The audio file could not be read: ${error.message}`)
  }
  const startedAt = Date.now()
  const endpoint = settings.runtimes.sttUrl
  const form = new FormData()
  form.append('file', new Blob([buffer], { type: mimeFor(file) }), path.basename(file))
  form.append('model', settings.audio.sttModel || 'whisper-1')
  form.append('response_format', 'json')
  if (language && language !== 'auto') form.append('language', language)
  let response
  try {
    response = await fetch(endpoint, { method: 'POST', body: form })
  } catch {
    throw new Error('The speech recognition endpoint is unreachable. Configure and start it in Runtime Manager.')
  }
  if (!response.ok) {
    const text = await response.text().catch(() => '')
    throw new Error(`Transcription failed (${response.status}): ${text.slice(0, 300) || 'the endpoint rejected the request.'}`)
  }
  let text = ''
  const contentType = response.headers.get('content-type') || ''
  if (contentType.includes('application/json')) {
    const json = await response.json().catch(() => ({}))
    text = json.text || json.transcription || json.result?.text || ''
  } else {
    text = await response.text()
  }
  if (!text.trim()) throw new Error('The transcription endpoint returned no text.')
  const entry = {
    id: crypto.randomUUID(),
    kind: 'transcription',
    createdAt: new Date().toISOString(),
    title: path.basename(file),
    text: text.trim(),
    model: settings.audio.sttModel,
    language,
    audioPath: file,
    durationMs: Date.now() - startedAt,
    sourceName: path.basename(file),
  }
  await saveHistoryItem(entry)
  return decorate(entry)
}

export async function synthesizeSpeech({ text, voice, model, format = 'mp3' } = {}) {
  const settings = readSettings()
  const input = String(text || '').trim()
  if (!input) throw new Error('Enter text to synthesize.')
  if (input.length > 8000) throw new Error('Speech synthesis is limited to 8,000 characters per request.')
  const startedAt = Date.now()
  let response
  try {
    response = await fetch(settings.runtimes.ttsUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: model || settings.audio.ttsModel || 'tts-1',
        input,
        voice: voice || settings.audio.ttsVoice || 'alloy',
        response_format: format,
      }),
    })
  } catch {
    throw new Error('The speech synthesis endpoint is unreachable. Configure and start it in Runtime Manager.')
  }
  if (!response.ok) {
    const errorText = await response.text().catch(() => '')
    throw new Error(`Speech synthesis failed (${response.status}): ${errorText.slice(0, 300) || 'the endpoint rejected the request.'}`)
  }
  const buffer = Buffer.from(await response.arrayBuffer())
  if (!buffer.length) throw new Error('The speech endpoint returned no audio.')
  const ext = format === 'wav' ? '.wav' : format === 'opus' ? '.opus' : format === 'aac' ? '.aac' : '.mp3'
  const target = path.join(ensureDir(filePath('audio')), `speech-${Date.now()}${ext}`)
  await fs.writeFile(target, buffer)
  const entry = {
    id: crypto.randomUUID(),
    kind: 'speech',
    createdAt: new Date().toISOString(),
    title: input.slice(0, 74),
    text: input,
    model: model || settings.audio.ttsModel,
    voice: voice || settings.audio.ttsVoice,
    audioPath: target,
    durationMs: Date.now() - startedAt,
  }
  await saveHistoryItem(entry)
  return decorate(entry)
}

export async function audioHistory() {
  const items = await readHistory()
  const decorated = []
  for (const item of items) {
    try {
      if (item.audioPath) await fs.access(item.audioPath)
      decorated.push(decorate(item))
    } catch {
      decorated.push({ ...decorate(item), missing: true })
    }
  }
  return decorated
}

export async function deleteAudioItem(id) {
  const history = await readHistory()
  const item = history.find((i) => i.id === id)
  if (!item) return { deleted: false }
  if (item.audioPath) {
    try {
      await shell.trashItem(item.audioPath)
    } catch {
      await fs.unlink(item.audioPath).catch(() => {})
    }
  }
  await writeHistory(history.filter((i) => i.id !== id))
  audioEvents.emit('history-changed')
  return { deleted: true }
}

export async function saveAudioAs(source, suggestedName) {
  if (!source) throw new Error('No audio to export.')
  const { dialog } = await import('electron')
  const ext = path.extname(source).slice(1) || 'mp3'
  const picked = await dialog.showSaveDialog({
    title: 'Export audio',
    defaultPath: suggestedName || `locy-audio.${ext}`,
    filters: [{ name: 'Audio', extensions: [ext] }],
  })
  if (picked.canceled || !picked.filePath) return { saved: false }
  await fs.copyFile(source, picked.filePath)
  return { saved: true, path: picked.filePath }
}
