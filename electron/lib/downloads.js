// LOCY — this app was made by Abalayla (Ammar)
import { EventEmitter } from 'node:events'
import path from 'node:path'
import crypto from 'node:crypto'
import { promises as fs, createReadStream, createWriteStream } from 'node:fs'
import { readSettings, getSecret } from './store.js'
import { filePath, ensureDir } from './paths.js'

export const downloadEvents = new EventEmitter()

const STORE_FILE = 'downloads.json'
const isDirect = (url) => {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' || parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost'
  } catch {
    return false
  }
}

function sanitizeFilename(name) {
  const base = path.basename(name || 'download').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim()
  return base || `download-${Date.now()}`
}

function normalizeSha256(value) {
  if (value === null || value === undefined || value === '') return null
  const normalized = String(value).trim().toLowerCase().replace(/^sha256:/, '')
  if (!/^[a-f0-9]{64}$/.test(normalized)) {
    throw new Error('The download checksum is invalid. It must be a 64-character SHA-256 value.')
  }
  return normalized
}

async function hashFile(file) {
  const hash = crypto.createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

async function verifyChecksum(item, file, { removeOnMismatch = false } = {}) {
  const expected = normalizeSha256(item.expectedSha256)
  if (!expected) {
    item.verifiedSha256 = null
    return null
  }
  const actual = await hashFile(file)
  if (actual !== expected) {
    item.verifiedSha256 = null
    if (removeOnMismatch) {
      await fs.unlink(file).catch(() => {})
      item.receivedBytes = 0
    }
    throw new Error(`Download checksum mismatch for ${item.filename}: expected ${expected}, received ${actual}.`)
  }
  item.verifiedSha256 = actual
  return actual
}

function errorText(error) {
  const message = String(error?.message || error)
  if (error?.code === 'ENOSPC') return 'Not enough disk space to continue this download.'
  if (error?.name === 'AbortError') return 'Transfer stopped.'
  if (/checksum|hash mismatch/i.test(message)) return 'The download did not match its SHA-256 checksum. The damaged file was discarded.'
  if (/401|unauthorized/i.test(message)) return 'This repository requires authentication. Add a Hugging Face token in Settings → Privacy & data.'
  if (/403|forbidden/i.test(message)) return 'Access to this file was denied. The repository may be gated or require accepted terms.'
  if (/404|not found/i.test(message)) return 'The file no longer exists at the source.'
  if (/ENOTFOUND|EAI_AGAIN|fetch failed/i.test(message)) return 'The network is unavailable. The transfer can be resumed when the connection returns.'
  return message
}

const MAX_ATTEMPTS = 5
const BACKOFF_SECONDS = [2, 5, 12, 25, 45]
const MIN_FREE_MARGIN = 512 * 1024 * 1024
const STALL_MS = 30_000

const isFatal = (error) => {
  const message = String(error?.message || error)
  return error?.code === 'ENOSPC' || /HTTP (401|403|404|410)|Not enough disk space|unauthorized|corrupt|checksum|not a valid/i.test(message)
}

function sourceFor(item) {
  const urls = [item.sourceUrl]
  try {
    const parsed = new URL(item.sourceUrl)
    if (parsed.hostname === 'huggingface.co') {
      parsed.hostname = 'hf-mirror.com'
      urls.push(parsed.toString())
    }
  } catch {
  }
  const index = Math.min((item.attempt || 0) >= 2 ? 1 : 0, urls.length - 1)
  return { url: urls[index], mirror: index > 0 }
}

async function looksLikeModel(file, filename) {
  if (!/\.gguf$/i.test(filename)) return true
  const handle = await fs.open(file, 'r')
  try {
    const buffer = Buffer.alloc(4)
    await handle.read(buffer, 0, 4, 0)
    return buffer.toString('ascii') === 'GGUF'
  } finally {
    await handle.close()
  }
}

function emitStatus(item, extra = {}) {
  downloadEvents.emit('update', { ...item, ...extra })
}

class DownloadManager {
  constructor() {
    this.items = []
    this.controllers = new Map()
    this.pauseRequested = new Set()
    this.starting = new Set()
    this.loaded = false
    this.pumpTimer = null
    this.persistTail = Promise.resolve()
  }

  async init() {
    if (this.loaded) return
    this.loaded = true
    try {
      const data = JSON.parse(await fs.readFile(filePath(STORE_FILE), 'utf8'))
      this.items = Array.isArray(data.items) ? data.items : []
    } catch {
      this.items = []
    }
    let changed = false
    for (const item of this.items) {
      if (item.status === 'downloading' || item.status === 'queued' || item.status === 'retrying') {
        item.status = 'interrupted'
        item.error = 'Locy closed before this transfer finished.'
        item.speedBytesPerSecond = 0
        changed = true
      }
      if (item.status === 'completed' && item.path) {
        try {
          await fs.access(item.path)
        } catch {
          item.status = 'missing'
          item.error = 'The completed file is no longer on disk.'
          changed = true
        }
      }
    }
    if (changed) await this.persist()
    const settings = readSettings()
    if (settings.downloads.autoResume) {
      setTimeout(() => this.pump(), 1200)
    }
  }

  list() {
    return this.publicItems()
  }

  publicItems() {
    return this.items
      .map((item) => ({
        id: item.id,
        filename: item.filename,
        repoId: item.repoId || null,
        sourceUrl: item.sourceUrl || null,
        destination: item.destination,
        totalBytes: item.totalBytes || 0,
        receivedBytes: item.receivedBytes || 0,
        status: item.status,
        error: item.error || null,
        createdAt: item.createdAt,
        completedAt: item.completedAt || null,
        speedBytesPerSecond: item.speedBytesPerSecond || 0,
        kind: item.kind || 'model',
        gated: Boolean(item.gated),
        attempt: item.attempt || 0,
        sha256: item.verifiedSha256 || item.expectedSha256 || null,
        verified: Boolean(item.verifiedSha256),
        maxAttempts: MAX_ATTEMPTS,
        retryAt: item.retryAt || null,
        mirror: Boolean(item.usingMirror),
        etaSeconds: item.speedBytesPerSecond && item.totalBytes
          ? Math.max(0, Math.ceil((item.totalBytes - item.receivedBytes) / item.speedBytesPerSecond))
          : null,
      }))
      .sort((a, b) => {
        const rank = { downloading: 0, retrying: 1, queued: 1, interrupted: 2, paused: 3, failed: 4, missing: 5, completed: 6, canceled: 7 }
        return (rank[a.status] ?? 9) - (rank[b.status] ?? 9) || String(b.createdAt).localeCompare(String(a.createdAt))
      })
  }

  async writeStore() {
    ensureDir(filePath())
    const data = { version: 1, items: this.items.map((item) => {
      const { speedBytesPerSecond, ...rest } = item
      return rest
    }) }
    const temp = filePath(`${STORE_FILE}.${process.pid}.${Date.now()}.tmp`)
    try {
      await fs.writeFile(temp, JSON.stringify(data, null, 2), 'utf8')
      await fs.rename(temp, filePath(STORE_FILE))
    } finally {
      await fs.rm(temp, { force: true }).catch(() => {})
    }
  }

  persist() {
    const write = this.persistTail.then(() => this.writeStore())
    this.persistTail = write.catch(() => {})
    return write
  }

  validateDestination(destination) {
    const settings = readSettings()
    const resolved = path.resolve(destination)
    const allowed = [path.resolve(settings.paths.modelsDir), path.resolve(settings.paths.downloadsDir)]
    if (!allowed.some((root) => resolved === root || resolved.startsWith(root + path.sep))) {
      throw new Error('Downloads can only be written to the configured model or download directories.')
    }
    return resolved
  }

  async enqueue(input) {
    if (!input?.url || !isDirect(input.url)) throw new Error('Only secure download URLs are supported.')
    const settings = readSettings()
    const destinationDir = this.validateDestination(input.destinationDir || settings.paths.downloadsDir)
    ensureDir(destinationDir)
    const filename = sanitizeFilename(input.filename)
    const destination = path.join(destinationDir, filename)
    const expectedSha256 = normalizeSha256(input.sha256 ?? input.expectedSha256)
    const existing = this.items.find((i) => i.destination === destination && ['queued', 'downloading', 'paused', 'interrupted', 'retrying'].includes(i.status))
    if (existing) {
      if (expectedSha256 && existing.expectedSha256 !== expectedSha256) {
        existing.expectedSha256 = expectedSha256
        existing.verifiedSha256 = null
        await this.persist()
        emitStatus(this.publicItem(existing))
      }
      return this.publicItems().find((i) => i.id === existing.id)
    }
    const item = {
      id: crypto.randomUUID(),
      filename,
      destination,
      sourceUrl: input.url,
      repoId: input.repoId || null,
      kind: input.kind || 'model',
      gated: Boolean(input.gated),
      expectedSha256,
      verifiedSha256: null,
      createdAt: new Date().toISOString(),
      status: 'queued',
      totalBytes: Number(input.sizeBytes) || 0,
      receivedBytes: 0,
      error: null,
      completedAt: null,
    }
    this.items.unshift(item)
    await this.persist()
    emitStatus(this.publicItem(item))
    this.pump()
    return this.publicItem(item)
  }

  publicItem(item) {
    return this.publicItems().find((i) => i.id === item.id) || null
  }

  async start(item) {
    if (this.starting.has(item.id) || item.status === 'downloading') return
    this.starting.add(item.id)
    try {
      await this._run(item)
    } finally {
      this.starting.delete(item.id)
      this.controllers.delete(item.id)
      this.pump()
    }
  }

  async _run(item) {
    const settings = readSettings()
    const token = getSecret('hfToken')
    const part = `${item.destination}.locy-part`
    let existingSize = 0
    try {
      existingSize = (await fs.stat(part)).size
    } catch {
      existingSize = 0
    }
    if (!existingSize) {
      try {
        const existing = await fs.stat(item.destination)
        if (existing.isFile() && (!item.totalBytes || existing.size === item.totalBytes)) {
          const expectedSha256 = normalizeSha256(item.expectedSha256)
          if (!expectedSha256 || await hashFile(item.destination) === expectedSha256) {
            item.verifiedSha256 = expectedSha256
            item.status = 'completed'
            item.receivedBytes = existing.size
            item.totalBytes = item.totalBytes || existing.size
            item.completedAt = new Date().toISOString()
            item.speedBytesPerSecond = 0
            await this.persist()
            emitStatus(this.publicItem(item))
            return
          }
        }
      } catch {
      }
    }
    if (item.totalBytes) {
      try {
        const stats = await fs.statfs(path.dirname(item.destination))
        const free = Number(stats.bavail) * Number(stats.bsize)
        const needed = Math.max(0, item.totalBytes - existingSize) + MIN_FREE_MARGIN
        if (free > 0 && needed > free) {
          item.status = 'failed'
          item.error = 'Not enough disk space for this model. Free up storage and try again.'
          item.attempt = MAX_ATTEMPTS
          await this.persist().catch(() => {})
          emitStatus(this.publicItem(item))
          return
        }
      } catch {
      }
    }
    const controller = new AbortController()
    this.controllers.set(item.id, controller)
    this.pauseRequested.delete(item.id)
    item.status = 'downloading'
    item.error = null
    item.receivedBytes = existingSize
    item.speedBytesPerSecond = 0
    emitStatus(this.publicItem(item))
    let fileStream = null
    let stalled = false
    let lastDataAt = Date.now()
    const watchdog = setInterval(() => {
      if (Date.now() - lastDataAt > STALL_MS) {
        stalled = true
        controller.abort()
      }
    }, 5_000)
    try {
      const headers = {
        'User-Agent': 'Locy/1.0',
        Accept: 'application/octet-stream',
      }
      if (existingSize > 0) headers.Range = `bytes=${existingSize}-`
      if (token) headers.Authorization = `Bearer ${token}`
      const source = sourceFor(item)
      item.usingMirror = source.mirror
      const response = await fetch(source.url, { headers, redirect: 'follow', signal: controller.signal })
      if (!response.ok && response.status !== 206) {
        if (response.status === 416 && existingSize > 0 && await looksLikeModel(part, item.filename)) {
          if (item.totalBytes && existingSize !== item.totalBytes) {
            await fs.unlink(part).catch(() => {})
            item.receivedBytes = 0
            item.verifiedSha256 = null
            throw new Error(`Download checksum mismatch for ${item.filename}: the completed partial file does not match the expected size.`)
          }
          await verifyChecksum(item, part, { removeOnMismatch: true })
          await fs.rename(part, item.destination)
          item.status = 'completed'
          item.attempt = 0
          item.retryAt = null
          item.totalBytes = existingSize
          item.receivedBytes = existingSize
          item.completedAt = new Date().toISOString()
          await this.persist()
          emitStatus(this.publicItem(item))
          downloadEvents.emit('completed', this.publicItem(item))
          return
        }
        throw new Error(`Download failed with HTTP ${response.status}${response.status === 401 || response.status === 403 ? ' unauthorized' : ''}`)
      }
      let total = item.totalBytes || 0
      const contentRange = response.headers.get('content-range')
      if (contentRange) {
        const match = contentRange.match(/bytes\s+\d+-\d+\/(\d+)/i)
        if (match) total = Number(match[1])
      } else if (response.headers.get('content-length')) {
        total = response.status === 206 ? existingSize + Number(response.headers.get('content-length')) : Number(response.headers.get('content-length'))
      }
      item.totalBytes = total
      item.receivedBytes = existingSize
      if (total > 0) {
        try {
          const stats = await fs.statfs(path.dirname(item.destination))
          const free = Number(stats.bavail) * Number(stats.bsize)
          if (free > 0 && total - existingSize > free) throw new Error('ENOSPC: Not enough disk space for this download.')
        } catch (error) {
          if (error?.code === 'ENOSPC' || /Not enough disk space/.test(error.message)) throw error
        }
      }
      const supportsRange = response.status === 206
      if (existingSize > 0 && !supportsRange) {
        existingSize = 0
        item.receivedBytes = 0
      }
      if (!response.body) throw new Error('The server returned an empty response body.')
      fileStream = createWriteStream(part, { flags: supportsRange && existingSize > 0 ? 'a' : 'w' })
      const stream = fileStream
      const reader = response.body.getReader()
      let lastPersist = 0
      const startedAt = Date.now()
      const baseBytes = item.receivedBytes
      lastDataAt = Date.now()
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value) continue
        lastDataAt = Date.now()
        item.receivedBytes += value.byteLength
        await new Promise((resolve, reject) => {
          stream.write(Buffer.from(value), (error) => error ? reject(error) : resolve())
        })
        const now = Date.now()
        const elapsed = (now - startedAt) / 1000
        if (elapsed > 0.2) item.speedBytesPerSecond = (item.receivedBytes - baseBytes) / elapsed
        if (now - lastPersist > 900) {
          lastPersist = now
          emitStatus(this.publicItem(item))
          this.persist().catch(() => {})
        }
      }
      await new Promise((resolve, reject) => stream.end((error) => error ? reject(error) : resolve()))
      fileStream = null
      if (item.totalBytes && item.receivedBytes < item.totalBytes) {
        throw new Error(`The connection ended early at ${item.receivedBytes} of ${item.totalBytes} bytes.`)
      }
      if (!(await looksLikeModel(part, item.filename))) {
        await fs.unlink(part).catch(() => {})
        item.receivedBytes = 0
        throw new Error('The downloaded file is corrupt (not a valid model file).')
      }
      await verifyChecksum(item, part, { removeOnMismatch: true })
      await fs.rename(part, item.destination)
      item.status = 'completed'
      item.attempt = 0
      item.retryAt = null
      item.completedAt = new Date().toISOString()
      item.speedBytesPerSecond = 0
      item.error = null
      await this.persist()
      emitStatus(this.publicItem(item))
      downloadEvents.emit('completed', this.publicItem(item))
    } catch (error) {
      const paused = this.pauseRequested.has(item.id)
      this.pauseRequested.delete(item.id)
      if (paused) {
        item.status = 'paused'
        item.error = null
      } else if (error?.name === 'AbortError' && !stalled) {
        item.status = 'interrupted'
        item.error = 'The transfer was interrupted. It can be resumed.'
      } else if (!isFatal(error) && (item.attempt || 0) < MAX_ATTEMPTS) {
        const attempt = (item.attempt || 0) + 1
        const wait = BACKOFF_SECONDS[Math.min(attempt - 1, BACKOFF_SECONDS.length - 1)]
        item.attempt = attempt
        item.status = 'retrying'
        item.retryAt = new Date(Date.now() + wait * 1000).toISOString()
        item.error = stalled ? 'The connection stalled. Trying again.' : errorText(error)
        setTimeout(() => {
          if (item.status !== 'retrying') return
          item.status = 'queued'
          item.retryAt = null
          emitStatus(this.publicItem(item))
          this.pump()
        }, wait * 1000)
      } else {
        item.status = 'failed'
        item.error = errorText(error)
      }
      item.speedBytesPerSecond = 0
      await this.persist().catch(() => {})
      emitStatus(this.publicItem(item))
    } finally {
      clearInterval(watchdog)
      if (fileStream) {
        try {
          fileStream.destroy()
        } catch {
        }
      }
      if (controller.signal.aborted) {
        try {
          controller.abort()
        } catch {
        }
      }
    }
  }

  pump() {
    if (this.pumpTimer) clearTimeout(this.pumpTimer)
    this.pumpTimer = setTimeout(() => {
      this.pumpTimer = null
      const settings = readSettings()
      const limit = Math.max(1, Math.min(6, settings.downloads.maxConcurrent || 2))
      const active = this.items.filter((i) => i.status === 'downloading' && this.controllers.has(i.id)).length
      if (active >= limit) return
      const next = this.items
        .filter((i) => i.status === 'queued' || (i.status === 'interrupted' && settings.downloads.autoResume))
        .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
        .slice(0, limit - active)
      for (const item of next) this.start(item)
    }, 120)
  }

  async pause(id) {
    const item = this.items.find((i) => i.id === id)
    if (!item) throw new Error('Download not found.')
    if (item.status === 'downloading') {
      this.pauseRequested.add(id)
      this.controllers.get(id)?.abort()
      return { paused: true }
    }
    if (item.status === 'queued' || item.status === 'retrying') {
      item.status = 'paused'
      await this.persist()
      emitStatus(this.publicItem(item))
      return { paused: true }
    }
    return { paused: false }
  }

  async resume(id) {
    const item = this.items.find((i) => i.id === id)
    if (!item) throw new Error('Download not found.')
    if (!['paused', 'interrupted', 'failed', 'missing'].includes(item.status)) return { resumed: false }
    item.status = 'queued'
    item.error = null
    item.attempt = 0
    item.retryAt = null
    await this.persist()
    emitStatus(this.publicItem(item))
    this.pump()
    return { resumed: true }
  }

  async cancel(id) {
    const item = this.items.find((i) => i.id === id)
    if (!item) throw new Error('Download not found.')
    this.controllers.get(id)?.abort()
    this.pauseRequested.delete(id)
    this.controllers.delete(id)
    try {
      await fs.unlink(`${item.destination}.locy-part`)
    } catch {
    }
    this.items = this.items.filter((i) => i.id !== id)
    await this.persist()
    downloadEvents.emit('removed', { id })
    this.pump()
    return { canceled: true }
  }

  async remove(id) {
    const item = this.items.find((i) => i.id === id)
    if (!item) throw new Error('Download not found.')
    if (item.status === 'downloading') await this.pause(id)
    this.items = this.items.filter((i) => i.id !== id)
    await this.persist()
    downloadEvents.emit('removed', { id })
    return { removed: true }
  }

  async pauseAll() {
    for (const item of this.items.filter((i) => i.status === 'downloading' || i.status === 'queued')) {
      await this.pause(item.id)
    }
    return this.publicItems()
  }

  async resumeAll() {
    for (const item of this.items.filter((i) => i.status === 'interrupted')) {
      item.status = 'queued'
      item.error = null
      item.attempt = 0
      item.retryAt = null
    }
    await this.persist()
    this.pump()
    return this.publicItems()
  }

  async clearCompleted() {
    this.items = this.items.filter((i) => !['completed', 'canceled', 'missing'].includes(i.status))
    await this.persist()
    downloadEvents.emit('changed')
    return this.publicItems()
  }

  activeCount() {
    return this.items.filter((i) => i.status === 'downloading').length
  }

  shutdown() {
    for (const controller of this.controllers.values()) controller.abort()
    this.controllers.clear()
  }
}

export const downloads = new DownloadManager()
