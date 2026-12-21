// LOCY — this app was made by Abalayla (Ammar)
import { EventEmitter } from 'node:events'
import { promises as fs, createReadStream, createWriteStream } from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { shell } from 'electron'
import { readSettings } from './store.js'
import { filePath, ensureDir } from './paths.js'
import { probeRuntimes, activeLocalLlama, activeVisionLlama, invalidateRuntimeCache } from './runtimes.js'

export const modelEvents = new EventEmitter()

const GGUF_MAGIC = 0x46554747
const MODEL_EXTENSIONS = new Set(['.gguf', '.safetensors'])
const metadataCache = new Map()
const MAX_HEADER_BYTES = 24 * 1024 * 1024
const IGNORED_DIRS = new Set(['.git', 'node_modules', '$RECYCLE.BIN', 'System Volume Information'])

let metadataLoaded = false
let metadataSaveTimer = null
let metadataSaving = null
const enriching = new Set()

function metadataCachePath() {
  return filePath('cache', 'model-metadata.json')
}

async function hydrateMetadataCache() {
  if (metadataLoaded) return
  metadataLoaded = true
  try {
    const saved = JSON.parse(await fs.readFile(metadataCachePath(), 'utf8'))
    for (const [file, entry] of Object.entries(saved?.entries || {})) {
      if (entry && entry.meta && Number.isFinite(entry.mtimeMs) && Number.isFinite(entry.size)) {
        metadataCache.set(file, entry)
      }
    }
  } catch {
  }
}

function schedulePersistMetadata() {
  if (metadataSaveTimer) return
  metadataSaveTimer = setTimeout(() => {
    metadataSaveTimer = null
    if (metadataSaving) return
    metadataSaving = (async () => {
      try {
        ensureDir(path.dirname(metadataCachePath()))
        const entries = {}
        let count = 0
        for (const [file, entry] of metadataCache) {
          if (count >= 600) break
          entries[file] = entry
          count += 1
        }
        await fs.writeFile(metadataCachePath(), JSON.stringify({ entries }))
      } catch {
      } finally {
        metadataSaving = null
      }
    })()
  }, 700)
  if (metadataSaveTimer.unref) metadataSaveTimer.unref()
}

async function enrichMetadata(files) {
  const todo = files.filter((file) => !metadataCache.has(file) && !enriching.has(file))
  if (!todo.length) return
  for (const file of todo) enriching.add(file)
  try {
    const batchSize = 4
    for (let i = 0; i < todo.length; i += batchSize) {
      await Promise.all(todo.slice(i, i + batchSize).map(async (file) => {
        try {
          const stat = await fs.stat(file)
          const meta = await readHeader(file)
          metadataCache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, meta })
        } catch {
        }
      }))
      schedulePersistMetadata()
    }
  } finally {
    for (const file of todo) enriching.delete(file)
  }
}

class Reader {
  constructor(buffer) {
    this.buffer = buffer
    this.offset = 0
  }
  ensure(n) {
    if (this.offset + n > this.buffer.length) throw new RangeError('GGUF header exceeds read window')
  }
  u8() { this.ensure(1); const v = this.buffer.readUInt8(this.offset); this.offset += 1; return v }
  i8() { this.ensure(1); const v = this.buffer.readInt8(this.offset); this.offset += 1; return v }
  u16() { this.ensure(2); const v = this.buffer.readUInt16LE(this.offset); this.offset += 2; return v }
  i16() { this.ensure(2); const v = this.buffer.readInt16LE(this.offset); this.offset += 2; return v }
  u32() { this.ensure(4); const v = this.buffer.readUInt32LE(this.offset); this.offset += 4; return v }
  i32() { this.ensure(4); const v = this.buffer.readInt32LE(this.offset); this.offset += 4; return v }
  u64() { this.ensure(8); const v = this.buffer.readBigUInt64LE(this.offset); this.offset += 8; return Number(v) }
  i64() { this.ensure(8); const v = this.buffer.readBigInt64LE(this.offset); this.offset += 8; return Number(v) }
  f32() { this.ensure(4); const v = this.buffer.readFloatLE(this.offset); this.offset += 4; return v }
  f64() { this.ensure(8); const v = this.buffer.readDoubleLE(this.offset); this.offset += 8; return v }
  skip(n) { this.ensure(n); this.offset += n }
  string() {
    const length = this.u64()
    if (!Number.isSafeInteger(length) || length < 0) throw new RangeError('Invalid GGUF string length')
    this.ensure(length)
    const value = this.buffer.toString('utf8', this.offset, this.offset + length)
    this.offset += length
    return value
  }
}

const FIXED_VALUE_SIZES = new Map([
  [0, 1], [1, 1], [2, 2], [3, 2], [4, 4], [5, 4], [6, 4], [7, 1], [10, 8], [11, 8], [12, 8],
])

function readValue(reader, type, depth = 0) {
  if (depth > 4) throw new RangeError('GGUF metadata nesting too deep')
  if (type === 8) return reader.string()
  if (type === 9) {
    const elementType = reader.u32()
    const count = reader.u64()
    if (!Number.isSafeInteger(count) || count < 0 || count > 50_000_000) throw new RangeError('Invalid GGUF array length')
    if (depth > 1) {
      skipArrayPayload(reader, elementType, count)
      return null
    }
    const values = []
    const captureLimit = Math.min(count, 64)
    for (let i = 0; i < count; i += 1) {
      const value = readValue(reader, elementType, depth + 1)
      if (i < captureLimit) values.push(value)
    }
    return values
  }
  switch (type) {
    case 0: return reader.u8()
    case 1: return reader.i8()
    case 2: return reader.u16()
    case 3: return reader.i16()
    case 4: return reader.u32()
    case 5: return reader.i32()
    case 6: return reader.f32()
    case 7: return reader.u8() !== 0
    case 10: return reader.u64()
    case 11: return reader.i64()
    case 12: return reader.f64()
    default: throw new RangeError(`Unknown GGUF metadata type ${type}`)
  }
}

function skipArrayPayload(reader, type, count) {
  const fixed = FIXED_VALUE_SIZES.get(type)
  if (fixed) {
    reader.skip(fixed * count)
    return
  }
  if (type === 8) {
    for (let i = 0; i < count; i += 1) reader.string()
    return
  }
  if (type === 9) {
    for (let i = 0; i < count; i += 1) {
      const elementType = reader.u32()
      const nested = reader.u64()
      skipArrayPayload(reader, elementType, nested)
    }
    return
  }
  throw new RangeError(`Unknown GGUF array type ${type}`)
}

function quantFromName(name) {
  const patterns = [
    /(IQ\d(?:_[A-Z0-9]+)*)/i,
    /(Q\d(?:_[A-Z0-9]+)*)/i,
    /(BF16|FP16|F16|F32|FP32)/i,
    /(MXFP4|MXFP8)/i,
  ]
  for (const pattern of patterns) {
    const match = name.match(pattern)
    if (match) return match[1].toUpperCase()
  }
  return null
}

function estimatedTensorBytes(type, elements) {
  const count = Number(elements) || 0
  if (!count) return null
  const blocks = (els, bytes) => Math.ceil(count / els) * bytes
  switch (type) {
    case 0: return count * 4
    case 1: case 30: return count * 2
    case 2: case 3: return blocks(32, 18)
    case 6: return blocks(32, 22)
    case 7: return blocks(32, 24)
    case 8: return blocks(32, 34)
    case 10: return blocks(256, 84)
    case 11: return blocks(256, 110)
    case 12: return blocks(256, 144)
    case 13: return blocks(256, 176)
    case 14: return blocks(256, 210)
    case 15: return blocks(256, 292)
    default: return null
  }
}

function parseGguf(buffer, filename, fileSize) {
  const reader = new Reader(buffer)
  const magic = reader.u32()
  if (magic !== GGUF_MAGIC) throw new Error('Not a GGUF file')
  const version = reader.u32()
  reader.u64()
  const kvCount = reader.u64()
  if (!Number.isSafeInteger(kvCount) || kvCount < 0 || kvCount > 1_000_000) throw new Error('Invalid GGUF metadata count')
  const metadata = {}
  for (let i = 0; i < kvCount; i += 1) {
    const key = reader.string()
    const type = reader.u32()
    const value = readValue(reader, type)
    if (
      key.startsWith('general.') ||
      (key.endsWith('.context_length') && key.split('.').length === 2) ||
      key.endsWith('.block_count') ||
      key.endsWith('.embedding_length') ||
      key.endsWith('.head_count') ||
      key.endsWith('.head_count_kv') ||
      key.endsWith('.key_length') ||
      key.endsWith('.value_length')
    ) {
      if (value === null || typeof value !== 'string' || value.length < 512) metadata[key] = value
    }
  }
  const architecture = typeof metadata['general.architecture'] === 'string' ? metadata['general.architecture'] : null
  const name = typeof metadata['general.name'] === 'string'
    ? metadata['general.name']
    : typeof metadata['general.basename'] === 'string'
      ? metadata['general.basename']
      : null
  const contextLength = architecture && Number.isFinite(metadata[`${architecture}.context_length`])
    ? Number(metadata[`${architecture}.context_length`])
    : null
  let tensorCount = 0
  let parameterCount = null
  let truncated = false
  let missingBytes = null
  try {
    const tensorTotal = Number(buffer.readBigUInt64LE(8))
    if (tensorTotal <= 2_000_000) {
      tensorCount = tensorTotal
      let tensorParameters = 0
      let lastTensorOffset = 0
      let lastTensorType = null
      let lastTensorElements = 0
      let parsed = true
      for (let i = 0; i < tensorTotal; i += 1) {
        reader.string()
        const dims = reader.u32()
        if (dims > 12) { parsed = false; break }
        let product = 1
        for (let d = 0; d < dims; d += 1) product *= reader.u64()
        const tensorType = reader.u32()
        const offset = reader.u64()
        if (offset > lastTensorOffset) {
          lastTensorOffset = offset
          lastTensorType = tensorType
          lastTensorElements = product
        }
        tensorParameters += product
      }
      if (parsed) {
        parameterCount = tensorParameters
        const align = Number(metadata['general.alignment']) || 32
        const weightsStart = Math.ceil(reader.offset / align) * align
        const weightsPresent = Number(fileSize) - weightsStart
        const lastTensorBytes = estimatedTensorBytes(lastTensorType, lastTensorElements)
        const lastTensorEnd = lastTensorBytes === null ? lastTensorOffset : lastTensorOffset + lastTensorBytes
        if (Number.isFinite(weightsPresent) && (lastTensorOffset >= weightsPresent || lastTensorEnd > weightsPresent)) {
          truncated = true
          missingBytes = Math.max(1, lastTensorEnd - weightsPresent)
        }
      }
    }
  } catch {
    parameterCount = null
  }
  return {
    version,
    architecture,
    name,
    contextLength,
    metadata,
    parameterCount,
    tensorCount: tensorCount || null,
    quantization: quantFromName(filename),
    truncated,
    missingBytes,
  }
}

function parseSafetensorsHeader(json, filename) {
  const metadata = json.__metadata__ || {}
  let parameters = 0
  let tensors = 0
  for (const [key, value] of Object.entries(json)) {
    if (key === '__metadata__' || !value || !Array.isArray(value.shape)) continue
    tensors += 1
    parameters += value.shape.reduce((acc, dim) => acc * (Number(dim) || 1), 1)
  }
  return {
    architecture: metadata.architecture || metadata.format || 'safetensors',
    name: metadata.name || null,
    parameterCount: parameters || null,
    tensorCount: tensors || null,
    quantization: quantFromName(filename) || (/BF16/i.test(metadata.dtype || '') ? 'BF16' : /F16/i.test(metadata.dtype || '') ? 'FP16' : null),
    contextLength: null,
    metadata,
  }
}

async function readHeader(filePath_) {
  let handle
  try {
    handle = await fs.open(filePath_, 'r')
    const stat = await handle.stat()
    const readSize = Math.min(stat.size, MAX_HEADER_BYTES)
    const buffer = Buffer.alloc(readSize)
    await handle.read(buffer, 0, readSize, 0)
    if (buffer.length >= 4 && buffer.readUInt32LE(0) === GGUF_MAGIC) {
      const info = parseGguf(buffer, path.basename(filePath_), stat.size)
      return { format: 'GGUF', ...info, degraded: buffer.length === MAX_HEADER_BYTES }
    }
    if (readSize >= 10) {
      const headerLength = Number(buffer.readBigUInt64LE(0))
      if (headerLength > 8 && headerLength < MAX_HEADER_BYTES && headerLength + 8 <= readSize) {
        const text = buffer.toString('utf8', 8, 8 + headerLength)
        const json = JSON.parse(text)
        if (!json || typeof json !== 'object') throw new Error('Invalid safetensors header')
        return { format: 'safetensors', ...parseSafetensorsHeader(json, path.basename(filePath_)) }
      }
    }
    throw new Error('Unrecognized model format')
  } finally {
    await handle?.close().catch(() => {})
  }
}

function normalizeName(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/\.(gguf|safetensors)$/i, '')
    .replace(/(iq\d|q\d)(_[a-z0-9]+)*/gi, '')
    .replace(/[^a-z0-9]+/g, '')
}

async function walkModels(dir, maxDepth, depth = 0, list = []) {
  if (depth > maxDepth) return list
  let entries
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return list
  }
  for (const entry of entries) {
    if (list.length >= 600) break
    if (entry.name.startsWith('.') || IGNORED_DIRS.has(entry.name)) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      await walkModels(full, maxDepth, depth + 1, list)
    } else if (entry.isFile() && MODEL_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
      list.push(full)
    }
  }
  return list
}

function pendingMeta(file) {
  return {
    format: path.extname(file).slice(1).toUpperCase(),
    name: null,
    architecture: null,
    parameterCount: null,
    quantization: quantFromName(path.basename(file)),
    contextLength: null,
    pending: true,
  }
}

async function buildModelRecord(file, loadedBy, fast = false) {
  let stat
  try {
    stat = await fs.stat(file)
  } catch {
    return null
  }
  const cacheKey = file
  const cached = metadataCache.get(cacheKey)
  let meta
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    meta = cached.meta
  } else if (fast) {
    meta = pendingMeta(file)
  } else {
    try {
      meta = await readHeader(file)
    } catch (error) {
      meta = {
        format: path.extname(file).slice(1).toUpperCase(),
        error: error.message,
        degraded: true,
        name: null,
        architecture: null,
        parameterCount: null,
        quantization: quantFromName(path.basename(file)),
        contextLength: null,
      }
    }
    metadataCache.set(cacheKey, { mtimeMs: stat.mtimeMs, size: stat.size, meta })
    schedulePersistMetadata()
  }
  const filename = path.basename(file)
  const stem = filename.replace(/\.[^.]+$/, '')
  const rawName = meta.name && meta.name.length < 120 ? meta.name : ''
  const weakName = /^[0-9a-f]{32,}$/i.test(rawName) || /^(models?|weights?|gguf|default|untitled)$/i.test(rawName)
  const displayName = /layla-llm-silver/i.test(stem) ? 'layla-llm' : rawName && !weakName ? rawName : stem
  const projector = /mmproj/i.test(filename)
  const loaded = projector
    ? null
    : loadedBy.get(`file:${filename.toLowerCase()}`) || loadedBy.get(normalizeName(stem)) || loadedBy.get(normalizeName(displayName)) || null
  return {
    id: crypto.createHash('sha1').update(file).digest('hex').slice(0, 16),
    name: displayName,
    stem,
    filename,
    path: file,
    directory: path.dirname(file),
    format: meta.format || path.extname(file).slice(1).toUpperCase(),
    sizeBytes: stat.size,
    modifiedAt: stat.mtime.toISOString(),
    architecture: meta.architecture || 'Unverified',
    parameterCount: meta.parameterCount || null,
    quantization: meta.quantization || null,
    contextLength: meta.contextLength || null,
    tensorCount: meta.tensorCount || null,
    unverified: Boolean(meta.error) || !meta.parameterCount,
    metadataPending: Boolean(meta.pending),
    parseError: meta.error || null,
    incomplete: meta.format === 'GGUF' ? Boolean(meta.truncated) : null,
    missingBytes: Number.isFinite(meta.missingBytes) ? meta.missingBytes : null,
    projector,
    loaded: Boolean(loaded),
    loadedBy: loaded || null,
  }
}

export async function inspectModelFile(file) {
  return readHeader(file)
}

export async function listModels({ force = false, fast = false } = {}) {
  const settings = readSettings()
  const modelsDir = settings.paths.modelsDir
  ensureDir(modelsDir)
  if (force) {
    metadataCache.clear()
    metadataLoaded = true
  } else {
    await hydrateMetadataCache()
  }
  const files = await walkModels(modelsDir, Math.max(1, Math.min(8, settings.model.scanDepth || 3)))
  let loadedBy = new Map()
  let runtimeError = null
  try {
    const detected = await probeRuntimes({ force, stale: true })
    for (const provider of detected?.providers || []) {
      for (const model of provider.models) {
        loadedBy.set(normalizeName(model.id), { providerId: provider.id, providerName: provider.name, modelId: model.id })
        loadedBy.set(normalizeName(model.label || ''), { providerId: provider.id, providerName: provider.name, modelId: model.id })
        for (const candidate of [model.id, model.path]) {
          if (typeof candidate === 'string' && /\.(gguf|safetensors)$/i.test(candidate)) {
            loadedBy.set(`file:${path.basename(candidate).toLowerCase()}`, { providerId: provider.id, providerName: provider.name, modelId: model.id })
          }
        }
      }
    }
  } catch (error) {
    runtimeError = error.message
  }
  const local = activeLocalLlama()
  if (local) {
    loadedBy.set(`file:${path.basename(local.modelPath).toLowerCase()}`, { providerId: 'llamacpp', providerName: 'llama.cpp', modelId: path.basename(local.modelPath) })
  }
  const vision = activeVisionLlama()
  if (vision) {
    loadedBy.set(`file:${path.basename(vision.modelPath).toLowerCase()}`, { providerId: 'llamacpp', providerName: 'llama.cpp', modelId: path.basename(vision.modelPath) })
  }
  const records = []
  const batchSize = 4
  for (let i = 0; i < files.length; i += batchSize) {
    const batch = await Promise.all(files.slice(i, i + batchSize).map((f) => buildModelRecord(f, loadedBy, fast)))
    records.push(...batch.filter(Boolean))
  }
  records.sort((a, b) => Number(b.loaded) - Number(a.loaded) || b.modifiedAt.localeCompare(a.modifiedAt))
  const loadedCount = records.filter((m) => m.loaded).length
  const pending = records.filter((m) => m.metadataPending).length
  if (!fast && records.length) schedulePersistMetadata()
  if (fast) {
    const missing = files.filter((file) => !metadataCache.has(file))
    if (missing.length) void enrichMetadata(missing)
  }
  return {
    directory: modelsDir,
    models: records,
    counts: {
      total: records.length,
      loaded: loadedCount,
      unloaded: records.length - loadedCount,
      attention: records.filter((m) => m.unverified && !m.metadataPending).length,
      pending,
    },
    totalBytes: records.reduce((sum, m) => sum + m.sizeBytes, 0),
    runtimeError,
    scannedAt: new Date().toISOString(),
  }
}

function uniqueDestination(dir, filename) {
  const ext = path.extname(filename)
  const stem = path.basename(filename, ext)
  let candidate = path.join(dir, filename)
  let index = 1
  while (true) {
    try {
      if (!requireExists(candidate)) return candidate
    } catch {
      return candidate
    }
    candidate = path.join(dir, `${stem} (${index})${ext}`)
    index += 1
  }
}

function requireExists(file) {
  try {
    return existsSyncFn(file)
  } catch {
    return false
  }
}

import fsSync from 'node:fs'
const existsSyncFn = fsSync.existsSync

async function validateModelFile(file) {
  const handle = await fs.open(file, 'r')
  try {
    const buffer = Buffer.alloc(16)
    await handle.read(buffer, 0, 16, 0)
    if (buffer.length >= 4 && buffer.readUInt32LE(0) === GGUF_MAGIC) return { format: 'GGUF' }
    const headerLength = Number(buffer.readBigUInt64LE(0))
    if (headerLength > 8 && headerLength < MAX_HEADER_BYTES) {
      const head = Buffer.alloc(Math.min(headerLength + 8, MAX_HEADER_BYTES))
      await handle.read(head, 0, head.length, 0)
      const json = JSON.parse(head.toString('utf8', 8, Math.min(8 + headerLength, head.length)))
      if (json && typeof json === 'object' && Object.values(json).some((v) => v && Array.isArray(v.shape))) {
        return { format: 'safetensors' }
      }
    }
    throw new Error('The file is not a valid GGUF or safetensors model.')
  } finally {
    await handle.close().catch(() => {})
  }
}

export async function importModels(files) {
  const settings = readSettings()
  ensureDir(settings.paths.modelsDir)
  const results = []
  for (const file of files) {
    const filename = path.basename(file)
    const ext = path.extname(filename).toLowerCase()
    if (!MODEL_EXTENSIONS.has(ext)) {
      results.push({ file, ok: false, error: 'Unsupported model format. Import GGUF or safetensors files.' })
      continue
    }
    try {
      const validation = await validateModelFile(file)
      const destination = uniqueDestination(settings.paths.modelsDir, filename)
      const stat = await fs.stat(file)
      modelEvents.emit('import', { state: 'copying', filename, totalBytes: stat.size, copiedBytes: 0 })
      const temp = `${destination}.part-${crypto.randomBytes(6).toString('hex')}`
      let copied = 0
      try {
        await new Promise((resolve, reject) => {
          const read = createReadStream(file)
          const write = createWriteStream(temp, { flags: 'wx' })
          let lastEmit = 0
          const fail = (error) => { read.destroy(); write.destroy(); reject(error) }
          read.on('data', (chunk) => {
            copied += chunk.length
            const now = Date.now()
            if (now - lastEmit > 180) {
              lastEmit = now
              modelEvents.emit('import', { state: 'copying', filename, totalBytes: stat.size, copiedBytes: copied })
            }
          })
          read.on('error', fail)
          write.on('error', fail)
          write.on('close', resolve)
          read.pipe(write)
        })
        if (copied !== stat.size) throw new Error(`Import incomplete: copied ${copied} of ${stat.size} bytes.`)
        await fs.rename(temp, destination)
      } catch (error) {
        await fs.rm(temp, { force: true }).catch(() => {})
        throw error
      }
      modelEvents.emit('import', { state: 'done', filename, format: validation.format })
      results.push({ file, ok: true, destination, format: validation.format })
    } catch (error) {
      modelEvents.emit('import', { state: 'error', filename, error: error.message })
      results.push({ file, ok: false, error: error.message })
    }
  }
  metadataCache.clear()
  modelEvents.emit('changed')
  return results
}

export async function deleteModel(file) {
  const settings = readSettings()
  const resolved = path.resolve(file)
  const root = path.resolve(settings.paths.modelsDir)
  const norm = (p) => (process.platform === 'win32' ? p.toLowerCase() : p)
  if (norm(resolved) !== norm(root) && !norm(resolved).startsWith(norm(root) + path.sep)) {
    throw new Error('Refusing to delete a file outside the models directory.')
  }
  if (!MODEL_EXTENSIONS.has(path.extname(resolved).toLowerCase())) throw new Error('Not a model file.')
  const stat = await fs.stat(resolved)
  if (!stat.isFile()) throw new Error('Not a model file.')
  const loadedPaths = [activeLocalLlama()?.modelPath, activeVisionLlama()?.modelPath].filter(Boolean)
  if (loadedPaths.some((loaded) => norm(path.resolve(loaded)) === norm(resolved))) {
    throw new Error('This model is currently loaded. Unload it before deleting.')
  }
  await shell.trashItem(resolved)
  metadataCache.delete(resolved)
  modelEvents.emit('changed')
  return { deleted: true }
}

 async function dirSize(dir, depth = 0) {
  if (depth > 6) return 0
  let total = 0
  let entries
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return 0
  }
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) total += await dirSize(full, depth + 1)
    else if (entry.isFile()) {
      try {
        total += (await fs.stat(full)).size
      } catch {
      }
    }
  }
  return total
}

export async function storageUsage() {
  const settings = readSettings()
  const [models, downloads, audio, conversations, attachments, logs] = await Promise.all([
    dirSize(settings.paths.modelsDir),
    dirSize(settings.paths.downloadsDir),
    dirSize(filePath('audio')),
    dirSize(filePath('conversations')),
    dirSize(filePath('attachments')),
    dirSize(filePath('logs')),
  ])
  let storage = null
  try {
    const stats = await fs.statfs(settings.paths.modelsDir)
    storage = {
      totalBytes: Number(stats.blocks) * Number(stats.bsize),
      freeBytes: Number(stats.bavail) * Number(stats.bsize),
    }
  } catch {
    storage = null
  }
  return {
    categories: [
      { id: 'models', label: 'Models', bytes: models },
      { id: 'downloads', label: 'Downloads', bytes: downloads },
      { id: 'audio', label: 'Audio', bytes: audio },
      { id: 'conversations', label: 'Conversations', bytes: conversations },
      { id: 'attachments', label: 'Attachments', bytes: attachments },
      { id: 'logs', label: 'Logs', bytes: logs },
    ],
    totalManagedBytes: models + downloads + audio + conversations + attachments + logs,
    disk: storage,
    modelsDirectory: settings.paths.modelsDir,
    downloadsDirectory: settings.paths.downloadsDir,
    transparent: true,
  }
}

export function invalidateModels() {
  metadataCache.clear()
  invalidateRuntimeCache()
}
