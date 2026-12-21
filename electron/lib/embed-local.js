// LOCY — this app was made by Abalayla (Ammar)
import { spawn } from 'node:child_process'
import { existsSync, promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { filePath } from './paths.js'

const moduleDir = path.dirname(fileURLToPath(import.meta.url))

export const LOCAL_EMBEDDING_MODEL = 'local:qwen3-embedding-0.6b'
const LOCAL_EMBEDDING_FILE = 'Qwen3-Embedding-0.6B-Q8_0.gguf'

const QUERY_INSTRUCTION = "Given a student's question about a school textbook, retrieve the pages that teach the requested topic."
const IDLE_STOP_MS = 2 * 60_000
const FAILURE_COOLDOWN_MS = 60_000
const BATCH_SIZE = 8
const MAX_CHARS = 3000

let configured = { modelsDir: '', executable: '' }
let server = null
let starting = null
let failedAt = 0
let idleTimer = null

export function configureLocalEmbed(options = {}) {
  if (options.modelsDir) configured.modelsDir = String(options.modelsDir)
  if (options.executable) configured.executable = String(options.executable)
}

function modelsDir() {
  if (configured.modelsDir) return configured.modelsDir
  if (process.env.LOCY_MODELS_DIR) return path.resolve(process.env.LOCY_MODELS_DIR)
  return path.join(os.homedir(), 'LOCY', 'models')
}

function modelCandidates() {
  const dirs = [modelsDir()]
  if (process.resourcesPath) dirs.push(path.join(process.resourcesPath, 'models'))
  dirs.push(path.resolve(moduleDir, '..', '..', 'bundled-models'))
  return [...new Set(dirs.map((dir) => path.join(dir, LOCAL_EMBEDDING_FILE)))]
}

function localEmbeddingModelPath() {
  return modelCandidates().find((file) => existsSync(file)) || path.join(modelsDir(), LOCAL_EMBEDDING_FILE)
}

export function localEmbeddingAvailable() {
  return existsSync(localEmbeddingModelPath())
}

function resolveExecutable() {
  const exe = process.platform === 'win32' ? 'llama-server.exe' : 'llama-server'
  const candidates = []
  if (configured.executable) candidates.push(configured.executable)
  if (process.env.LOCY_LLAMA_SERVER) candidates.push(process.env.LOCY_LLAMA_SERVER)
  const roots = []
  if (process.resourcesPath) roots.push(path.join(process.resourcesPath, 'llama'))
  roots.push(path.resolve(moduleDir, '..', '..', 'vendor', 'llama'))
  roots.push(path.resolve(moduleDir, '..', '..', 'pack', 'win-unpacked', 'resources', 'llama'))
  const tiers = process.platform === 'win32'
    ? ['win-cpu-x64', 'win-vulkan-x64', 'win-cuda-12_4-x64']
    : process.platform === 'darwin'
      ? ['macos-arm64', 'macos-x64', 'macos-x64-cpu']
      : ['linux-vulkan-x64', 'linux-x64']
  for (const root of roots) {
    for (const tier of tiers) candidates.push(path.join(root, tier, exe))
  }
  return candidates.find((candidate) => candidate && existsSync(candidate)) || null
}

async function writeLog(line) {
  try {
    const file = filePath('logs', 'embed.log')
    await fs.appendFile(file, `${new Date().toISOString()} ${line}\n`, 'utf8')
    const stat = await fs.stat(file).catch(() => null)
    if (stat && stat.size > 512_000) {
      const kept = (await fs.readFile(file, 'utf8')).split('\n').filter(Boolean).slice(-200)
      await fs.writeFile(file, `${kept.join('\n')}\n`, 'utf8')
    }
  } catch {  }
}

function clearIdle() {
  if (idleTimer) {
    clearTimeout(idleTimer)
    idleTimer = null
  }
}

function scheduleIdleStop() {
  clearIdle()
  idleTimer = setTimeout(() => {
    idleTimer = null
    void stopLocalEmbedding()
  }, IDLE_STOP_MS)
  idleTimer.unref?.()
}

export async function stopLocalEmbedding() {
  clearIdle()
  const current = server
  server = null
  starting = null
  if (!current || current.external) return
  try { current.child.kill() } catch {  }
  await Promise.race([
    new Promise((resolve) => current.child.once('exit', resolve)),
    new Promise((resolve) => setTimeout(resolve, 1500)),
  ]).catch(() => {})
}

async function healthy(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1200) })
    if (!res.ok) return false
    const body = await res.text()
    return /ok/i.test(body)
  } catch {
    return false
  }
}

function portCandidates() {
  const base = Number(process.env.LOCY_EMBED_PORT) || 8091
  return [base, base + 1, base + 2].filter((port) => Number.isInteger(port) && port > 0 && port < 65_000)
}

function threadCount() {
  const logical = os.cpus()?.length || 4
  return Math.max(2, Math.min(4, Math.floor(logical / 2)))
}

async function startServer() {
  if (!localEmbeddingAvailable()) return null
  const executable = resolveExecutable()
  if (!executable) {
    await writeLog('no llama-server executable found for embeddings')
    return null
  }
  const modelPath = localEmbeddingModelPath()
  for (const port of portCandidates()) {
    if (await healthy(port)) {
      await writeLog(`reusing embedding server on ${port}`)
      return { child: null, port, external: true }
    }
  }
  const threads = String(threadCount())
  for (const port of [...portCandidates(), ...portCandidates()]) {
    const args = [
      '-m', modelPath,
      '--host', '127.0.0.1',
      '--port', String(port),
      '--ctx-size', '4096',
      '--parallel', '2',
      '--batch-size', '2048',
      '--ubatch-size', '512',
      '--threads', threads,
      '--threads-batch', threads,
      '--embeddings',
      '--pooling', 'last',
      '--embd-normalize', '2',
      '--no-warmup',
    ]
    await writeLog(`starting ${path.basename(executable)} on ${port} with ${LOCAL_EMBEDDING_FILE}`)
    const child = spawn(executable, args, {
      cwd: path.dirname(executable),
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    let stderr = ''
    child.stderr?.on('data', (chunk) => {
      stderr = `${stderr}${String(chunk)}`.slice(-3000)
    })
    try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL) } catch {  }
    const deadline = Date.now() + 120_000
    let up = false
    while (Date.now() < deadline) {
      if (child.exitCode !== null) break
      if (await healthy(port)) { up = true; break }
      await new Promise((resolve) => setTimeout(resolve, 350))
    }
    if (up) {
      child.once('exit', () => {
        if (server?.child === child) {
          server = null
          scheduleIdleStop()
        }
      })
      await writeLog(`embedding server ready on ${port}`)
      return { child, port, external: false }
    }
    try { child.kill() } catch {  }
    await writeLog(`embedding server failed on ${port}: ${stderr.replace(/\s+/g, ' ').slice(-500)}`)
  }
  return null
}

async function ensureServer() {
  if (server) return server
  if (!starting) {
    starting = startServer()
      .then((started) => {
        server = started
        return started
      })
      .catch(() => null)
      .finally(() => { starting = null })
  }
  return starting
}

function normalizeText(text) {
  return String(text || '').replace(/\s+/g, ' ').trim().slice(0, MAX_CHARS)
}

async function requestVectors(port, texts, timeoutMs) {
  const res = await fetch(`http://127.0.0.1:${port}/v1/embeddings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: LOCAL_EMBEDDING_MODEL, input: texts }),
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!res.ok) return null
  const json = await res.json().catch(() => null)
  const rows = json?.data ?? json?.embeddings ?? json?.result?.data
  if (!Array.isArray(rows) || rows.length !== texts.length) return null
  const vectors = rows.map((row) => (Array.isArray(row) ? row : row?.embedding))
  if (!vectors.every((vector) => Array.isArray(vector) && vector.length > 0)) return null
  return vectors.map((vector) => vector.map((value) => Number(value) || 0))
}

async function embed(texts, { query = false, timeoutMs = 180_000 } = {}) {
  const list = (Array.isArray(texts) ? texts : [texts]).map(normalizeText).filter(Boolean)
  if (!list.length) return []
  if (Date.now() - failedAt < FAILURE_COOLDOWN_MS) return null
  clearIdle()
  const current = await ensureServer()
  if (!current) {
    failedAt = Date.now()
    return null
  }
  const prepared = query
    ? list.map((text) => `Instruct: ${QUERY_INSTRUCTION}\nQuery: ${text}`)
    : list
  const out = []
  for (let i = 0; i < prepared.length; i += BATCH_SIZE) {
    const batch = prepared.slice(i, i + BATCH_SIZE)
    let vectors = await requestVectors(current.port, batch, timeoutMs).catch(() => null)
    if (!vectors && !current.external) {
      await stopLocalEmbedding()
      const retry = await ensureServer()
      if (retry) vectors = await requestVectors(retry.port, batch, timeoutMs).catch(() => null)
    }
    if (!vectors) {
      failedAt = Date.now()
      await writeLog(`embedding request failed on port ${current.port}`)
      return null
    }
    out.push(...vectors)
  }
  scheduleIdleStop()
  return out
}

export async function embedLocalDocuments(texts) {
  return embed(texts, { query: false })
}

export async function embedLocalQuery(text) {
  const vectors = await embed(text, { query: true, timeoutMs: 60_000 })
  return vectors?.[0] || null
}
