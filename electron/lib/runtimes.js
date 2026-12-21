// LOCY — this app was made by Abalayla (Ammar)
import { EventEmitter } from 'node:events'
import { spawn } from 'node:child_process'
import path from 'node:path'
import { existsSync } from 'node:fs'
import { promises as fs } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { app } from 'electron'
import { readSettings } from './store.js'
import { runFile } from './exec.js'
import { filePath, ensureDir } from './paths.js'
import { acceleratorSnapshot } from './hardware.js'
import net from 'node:net'
import { planLaunch, planVision, memoryProfile, cpuProfile, buildLaunchLadder, firstMinimalStepIndex, parseEndpoint } from './tuning.js'

const moduleDir = path.dirname(fileURLToPath(import.meta.url))

const BUNDLED_TIERS = {
  win32: [
    { id: 'cuda-12.4', dir: 'win-cuda-12_4-x64', exe: 'llama-server.exe' },
    { id: 'vulkan', dir: 'win-vulkan-x64', exe: 'llama-server.exe' },
    { id: 'cpu', dir: 'win-cpu-x64', exe: 'llama-server.exe' },
  ],
  darwin: [
    { id: 'metal', dir: 'macos-arm64', exe: 'llama-server' },
    { id: 'metal', dir: 'macos-x64', exe: 'llama-server' },
    { id: 'cpu', dir: 'macos-x64-cpu', exe: 'llama-server' },
  ],
  linux: [
    { id: 'vulkan', dir: 'linux-vulkan-x64', exe: 'llama-server' },
    { id: 'cpu', dir: 'linux-x64', exe: 'llama-server' },
  ],
}

function bundledRoots() {
  const roots = [path.resolve(moduleDir, '..', '..', 'vendor', 'llama')]
  if (app.isPackaged && process.resourcesPath) roots.unshift(path.join(process.resourcesPath, 'llama'))
  return roots
}

function findBundledLlama() {
  for (const tier of BUNDLED_TIERS[process.platform] || []) {
    for (const root of bundledRoots()) {
      const dir = path.join(root, tier.dir)
      if (existsSync(path.join(dir, tier.exe))) return { tier: tier.id, dir, executable: path.join(dir, tier.exe) }
    }
  }
  return null
}

function bundledLlamaCandidates() {
  const found = []
  for (const tier of BUNDLED_TIERS[process.platform] || []) {
    for (const root of bundledRoots()) {
      const dir = path.join(root, tier.dir)
      if (existsSync(path.join(dir, tier.exe))) {
        found.push({ tier: tier.id, dir, executable: path.join(dir, tier.exe) })
        break
      }
    }
  }
  return found
}

function resolveLlamaExecutable(info) {
  const settings = readSettings()
  const bundled = findBundledLlama()
  return {
    executable: settings.runtimes.llamaServerPath || bundled?.executable || info['llama-server'] || info['llama-server.exe'] || null,
    source: settings.runtimes.llamaServerPath ? 'configured' : bundled ? 'bundled' : (info['llama-server'] || info['llama-server.exe']) ? 'system' : null,
    bundled,
  }
}

function launchCandidates(info) {
  const settings = readSettings()
  const out = []
  const seen = new Set()
  const push = (candidate) => {
    if (candidate?.executable && !seen.has(candidate.executable)) {
      seen.add(candidate.executable)
      out.push(candidate)
    }
  }
  if (settings.runtimes.llamaServerPath) {
    push({ executable: settings.runtimes.llamaServerPath, source: 'configured', tier: null })
  }
  for (const entry of bundledLlamaCandidates()) push({ ...entry, source: 'bundled' })
  const system = info['llama-server'] || info['llama-server.exe']
  if (system) push({ executable: system, source: 'system', tier: null })
  return out
}

export const runtimeEvents = new EventEmitter()

const logLines = []
const MAX_LOGS = 600
let probeCache = null
let probeAt = 0
let inFlight = null
let probeDiskLoaded = false
let probeCacheFile = null
const PROBE_TTL = 30_000

function probeCachePath() {
  if (!probeCacheFile) probeCacheFile = filePath('cache', 'runtime-probe.json')
  return probeCacheFile
}
let installedCache = null
let installedAt = 0
let localLlama = null
let llamaLaunch = null
let ollamaProcess = null
let ollamaStartPromise = null
let installProcess = null
let installPromise = null

const runtimeCatalog = [
  {
    id: 'ollama',
    name: 'Ollama',
    role: 'Chat · embeddings',
    description: 'Local model server with a managed library and a compatible API.',
    docsUrl: 'https://ollama.com/download',
    kind: 'chat',
    tasks: ['Chat', 'Vision', 'Embeddings'],
    executable: ['ollama'],
    wingetId: 'Ollama.Ollama',
    configKey: 'ollamaUrl',
  },
  {
    id: 'llamacpp',
    name: 'llama.cpp',
    role: 'Chat · GGUF',
    description: 'Low-level GGUF inference server with precise hardware offload control.',
    docsUrl: 'https://github.com/ggml-org/llama.cpp/releases',
    kind: 'chat',
    tasks: ['Chat', 'GGUF'],
    executable: ['llama-server', 'llama-server.exe'],
    configKey: 'llamaCppUrl',
  },
  {
    id: 'lmstudio',
    name: 'LM Studio',
    role: 'Chat · local server',
    description: 'LM Studio local server exposed over a compatible endpoint.',
    docsUrl: 'https://lmstudio.ai/download',
    kind: 'chat',
    tasks: ['Chat'],
    executable: ['lms'],
    configKey: 'lmStudioUrl',
  },
  {
    id: 'stt',
    name: 'Speech Recognition',
    role: 'Audio → text',
    description: 'Compatible transcription endpoint, such as faster-whisper-server.',
    docsUrl: 'https://github.com/SYSTRAN/faster-whisper-server',
    kind: 'audio',
    tasks: ['Transcription'],
    executable: [],
    configKey: 'sttUrl',
  },
  {
    id: 'tts',
    name: 'Speech Synthesis',
    role: 'Text → speech',
    description: 'Compatible speech endpoint, such as Kokoro.',
    docsUrl: 'https://github.com/remsky/Kokoro-FastAPI',
    kind: 'audio',
    tasks: ['Speech'],
    executable: [],
    configKey: 'ttsUrl',
  },
]

const VISION_MODEL_FILE = 'layla-llm-silver-Q4_K_M.gguf'
const VISION_PROJECTOR_FILE = 'mmproj-LFM3-VL-2B-Q8_0.gguf'
const VISION_PORT = 8081
export function isVisionModelPath(target) {
  return typeof target === 'string' && target.toLowerCase().endsWith(VISION_MODEL_FILE.toLowerCase())
}

function isVisionModel(id = '') {
  return /(llava|vision|vlm|qwen[\w.-]*vl|minicpm-v|moondream|gemma3|pixtral|idefics|smolvlm|internvl|phi-4-multimodal|lfm[23]-vl|layla-llm-silver|janus|mistral-small3\.[12])/i.test(id)
}

 async function findProjectorFor(modelPath) {
  if (/layla-llm-silver/i.test(path.basename(modelPath))) {
    const bundled = path.join(path.dirname(modelPath), VISION_PROJECTOR_FILE)
    try {
      await fs.access(bundled)
      return bundled
    } catch {
    }
  }
  try {
    const dir = path.dirname(modelPath)
    const files = (await fs.readdir(dir)).filter((name) => /mmproj/i.test(name) && /\.gguf$/i.test(name))
    if (!files.length) return null
    const base = path.basename(modelPath).replace(/\.gguf$/i, '')
    const stem = base.replace(/[-_.](iq\d[\w.-]*|q\d[\w.-]*|bf16[\w.-]*|fp16[\w.-]*|f16[\w.-]*|f32[\w.-]*|fp32[\w.-]*|mxfp4[\w.-]*)$/i, '').toLowerCase()
    if (stem.length < 3) return null
    const match = files.find((name) => {
      const mm = name.toLowerCase()
      if (!mm.includes(stem)) return false
      return true
    })
    return match ? path.join(dir, match) : null
  } catch {
    return null
  }
}

function trimUrl(url = '') {
  return String(url || '').replace(/\/+$/, '')
}

function effectiveLlamaUrl() {
  if (localLlama?.port) return `http://127.0.0.1:${localLlama.port}`
  const raw = readSettings().runtimes.llamaCppUrl
  try {
    return trimUrl(new URL(raw).origin) || parseEndpoint(raw, 8080).origin
  } catch {
    return parseEndpoint(raw, 8080).origin
  }
}

async function existingLlamaModelIds(origin) {
  try {
    const health = await fetchWithTimeout(`${origin}/health`, {}, 1500)
    if (!health.ok) return null
  } catch {
    return null
  }
  try {
    const res = await fetchWithTimeout(`${origin}/v1/models`, {}, 1500)
    if (!res.ok) return []
    const body = await res.json().catch(() => ({}))
    const list = Array.isArray(body.data) ? body.data : []
    return list.map((entry) => entry.id || entry.model || entry.name).filter(Boolean)
  } catch {
    return []
  }
}

function isPortFree(host, port) {
  return new Promise((resolve) => {
    const server = net.createServer()
    const timer = setTimeout(() => { try { server.close() } catch {  } resolve(false) }, 1200)
    server.once('error', () => { clearTimeout(timer); resolve(false) })
    server.listen(Number(port), host, () => {
      clearTimeout(timer)
      server.close(() => resolve(true))
    })
  })
}

function findFreePort(host) {
  return new Promise((resolve) => {
    const server = net.createServer()
    const timer = setTimeout(() => { try { server.close() } catch {  } resolve(0) }, 1200)
    server.once('error', () => { clearTimeout(timer); resolve(0) })
    server.listen(0, host, () => {
      clearTimeout(timer)
      const address = server.address()
      const port = address && typeof address === 'object' ? address.port : 0
      server.close(() => resolve(port || 0))
    })
  })
}

async function resolveRunnableModelPath(modelPath) {
  try {
    await fs.access(modelPath)
    return modelPath
  } catch {
  }
  const base = path.basename(modelPath)
  const roots = []
  if (app.isPackaged && process.resourcesPath) {
    roots.push(path.join(process.resourcesPath, 'models'), path.join(process.resourcesPath, 'bundled-model'))
  }
  roots.push(
    path.resolve(moduleDir, '..', '..', 'bundled-models'),
    path.resolve(moduleDir, '..', '..', 'models'),
  )
  try {
    const modelsDir = readSettings().paths?.modelsDir
    if (modelsDir) roots.push(modelsDir)
  } catch {
  }
  for (const root of roots) {
    const candidate = path.join(root, base)
    try {
      await fs.access(candidate)
      return candidate
    } catch {
    }
  }
  return modelPath
}

function baseOrigin(url) {
  try {
    return new URL(url).origin
  } catch {
    return ''
  }
}

async function fetchWithTimeout(url, options = {}, timeout = 2200) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeout)
  try {
    return await fetch(url, { ...options, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

const lastLogKeyByRuntime = new Map()
export function addLog(runtimeId, level, message) {
  const key = `${level}|${String(message).replace(/\b\d+ms\b/g, 'Nms')}`
  if (lastLogKeyByRuntime.get(runtimeId) === key) return logLines[logLines.length - 1]
  lastLogKeyByRuntime.set(runtimeId, key)
  const entry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    at: new Date().toISOString(),
    runtimeId,
    level,
    message: String(message).slice(0, 4000),
  }
  logLines.push(entry)
  if (logLines.length > MAX_LOGS) logLines.splice(0, logLines.length - MAX_LOGS)
  runtimeEvents.emit('log', entry)
  try {
    ensureDir(filePath('logs'))
    fs.appendFile(filePath('logs', 'runtimes.log'), `${entry.at} [${entry.runtimeId}] ${entry.level.toUpperCase()} ${entry.message}\n`).catch(() => {})
  } catch {
  }
  return entry
}

export function getRuntimeLogs() {
  return [...logLines]
}

export function clearRuntimeLogs() {
  logLines.length = 0
  runtimeEvents.emit('logs-cleared')
}

async function executableInfo() {
  if (installedCache && Date.now() - installedAt < 60_000) return installedCache
  const info = {}
  if (process.platform === 'win32') {
    for (const name of ['ollama', 'llama-server', 'lms', 'winget', 'python', 'git']) {
      const result = await runFile('where.exe', [name], { timeout: 3000 })
      info[name] = result.ok ? result.stdout.split(/\r?\n/).filter(Boolean)[0] : null
    }
  } else {
    for (const name of ['ollama', 'llama-server', 'lms', 'winget', 'python3', 'git']) {
      const result = await runFile('which', [name], { timeout: 3000 })
      info[name] = result.ok ? result.stdout.trim() : null
    }
  }
  installedCache = info
  installedAt = Date.now()
  return info
}

let ollamaVersion = null
let ollamaVersionAt = 0

async function getOllamaVersion() {
  if (ollamaVersion && Date.now() - ollamaVersionAt < 120_000) return ollamaVersion
  const result = await runFile('ollama', ['--version'], { timeout: 4000 })
  if (!result.ok) return null
  ollamaVersion = result.stdout.trim() || null
  ollamaVersionAt = Date.now()
  return ollamaVersion
}

function normalizeOllamaModels(tags) {
  const models = Array.isArray(tags?.models) ? tags.models : []
  return models.map((entry) => ({
    id: entry.name || entry.model,
    label: entry.name || entry.model,
    sizeBytes: Number(entry.size) || null,
    modifiedAt: entry.modified_at || null,
    family: entry.details?.family || null,
    families: entry.details?.families || [],
    parameterSize: entry.details?.parameter_size || null,
    quantization: entry.details?.quantization_level || null,
    vision: isVisionModel(entry.name || entry.model || '') || (entry.details?.families ?? []).some((f) => /clip|vision/i.test(f)),
    providerId: 'ollama',
  }))
}

async function probeOllama(url) {
  const versionRes = await fetchWithTimeout(`${trimUrl(url)}/api/version`)
  if (!versionRes.ok) throw new Error(`Ollama responded with HTTP ${versionRes.status}`)
  const version = await versionRes.json().catch(() => ({}))
  const tagsRes = await fetchWithTimeout(`${trimUrl(url)}/api/tags`)
  if (!tagsRes.ok) throw new Error(`Model list failed with HTTP ${tagsRes.status}`)
  const tags = await tagsRes.json().catch(() => ({ models: [] }))
  const exe = await executableInfo()
  return {
    version: version.version || (await getOllamaVersion()) || 'detected',
    models: normalizeOllamaModels(tags),
    executable: exe.ollama || null,
    canStart: Boolean(exe.ollama),
  }
}

async function probeCompatibleModels(url, providerId) {
  const res = await fetchWithTimeout(`${trimUrl(url)}/v1/models`)
  if (!res.ok) throw new Error(`Compatible endpoint returned HTTP ${res.status}`)
  const body = await res.json().catch(() => ({}))
  const list = Array.isArray(body.data) ? body.data : Array.isArray(body.models) ? body.models : []
  return {
    version: 'Compatible API',
    models: list.map((entry) => {
      const id = entry.id || entry.model || entry.name
      return {
        id,
        label: id,
        sizeBytes: null,
        modifiedAt: entry.created ? new Date(entry.created * 1000).toISOString() : null,
        parameterSize: null,
        quantization: /q\d/i.test(id) ? (id.match(/q\d[a-z0-9_]*/i)?.[0] ?? null) : null,
        vision: isVisionModel(id),
        providerId,
      }
    }),
  }
}

async function probeLlamaCpp(url) {
  const result = await probeCompatibleModels(url, 'llamacpp')
  let build = null
  try {
    const props = await fetchWithTimeout(`${trimUrl(url)}/props`)
    if (props.ok) {
      const body = await props.json()
      build = body.build_info ? `b${body.build_info}` : null
    }
  } catch {
  }
  const exe = await executableInfo()
  const resolved = resolveLlamaExecutable(exe)
  return {
    ...result,
    version: build || 'llama.cpp server',
    executable: resolved.executable,
    canStart: Boolean(resolved.executable),
    localProcess: localLlama ? { modelName: localLlama.modelName, modelPath: localLlama.modelPath, startedAt: localLlama.startedAt } : null,
  }
}

async function probeAudio(url) {
  const parsed = new URL(url)
  const candidates = [
    `${parsed.origin}${parsed.pathname.replace(/\/audio\/.*$/, '/models').replace(/\/inference$/, '/health')}`,
    `${parsed.origin}/health`,
    `${parsed.origin}/v1/models`,
  ]
  let lastError = 'No health endpoint responded'
  for (const candidate of candidates) {
    try {
      const res = await fetchWithTimeout(candidate)
      if (res.status < 500) {
        return { version: res.ok ? 'Compatible API' : 'Reachable', models: [] }
      }
      lastError = `HTTP ${res.status}`
    } catch (error) {
      lastError = error.message
    }
  }
  throw new Error(lastError)
}

function errorExplanation(id, error) {
  const message = String(error?.message || error)
  if (/abort|timeout|fetch failed|ECONNREFUSED|connect/i.test(message)) {
    return 'No service is responding at this endpoint. Start the runtime, or verify that the address and port are correct.'
  }
  if (/401|403/.test(message)) {
    return 'The endpoint rejected the request. Configure authentication for this runtime if it is protected.'
  }
  if (/HTTP 404/.test(message)) {
    return 'The service is reachable but does not expose the expected API. Verify that this is a compatible server.'
  }
  return message
}

async function runProbe() {
  const settings = readSettings()
  const exe = await executableInfo()
  const llama = resolveLlamaExecutable(exe)
  const runtimes = []
  const providers = []

  async function attempt(definition, probe, options = {}) {
    const endpoint = definition.id === 'llamacpp' && localLlama?.port
      ? `http://127.0.0.1:${localLlama.port}`
      : settings.runtimes[definition.configKey]
    const started = Date.now()
    const base = {
      id: definition.id,
      name: definition.name,
      role: definition.role,
      description: definition.description,
      docsUrl: definition.docsUrl,
      kind: definition.kind,
      tasks: definition.tasks,
      endpoint: endpoint || null,
      installed: options.installed ?? null,
      canInstall: Boolean(definition.wingetId && exe.winget),
      canStart: options.canStart ?? false,
    }
    if (!endpoint) {
      return { ...base, status: 'unconfigured', error: 'No endpoint configured.', latencyMs: null, models: [] }
    }
    try {
      const result = await probe(endpoint)
      const models = result.models ?? []
      const runtime = {
        ...base,
        ...result,
        status: 'ready',
        error: null,
        latencyMs: Date.now() - started,
        checkedAt: new Date().toISOString(),
      }
      if (definition.kind === 'chat' && models.length) {
        providers.push({
          id: definition.id,
          name: definition.name,
          baseUrl: trimUrl(endpoint),
          version: result.version,
          models,
        })
      }
      addLog(definition.id, 'info', `Ready · ${result.version || 'detected'} · ${models.length} model${models.length === 1 ? '' : 's'} · ${Date.now() - started}ms`)
      return runtime
    } catch (error) {
      addLog(definition.id, 'warn', errorExplanation(definition.id, error))
      return {
        ...base,
        status: 'offline',
        error: errorExplanation(definition.id, error),
        rawError: String(error?.message || error),
        latencyMs: Date.now() - started,
        models: [],
        version: null,
        checkedAt: new Date().toISOString(),
      }
    }
  }

  const probeJobs = [
    attempt(runtimeCatalog[0], probeOllama, { installed: Boolean(exe.ollama) }),
    attempt(runtimeCatalog[1], probeLlamaCpp, { installed: Boolean(llama.executable), canStart: Boolean(llama.executable) }),
    attempt(runtimeCatalog[2], compatibleProbe('lmstudio'), { installed: Boolean(exe.lms) }),
    attempt(runtimeCatalog[3], probeAudio, { installed: null }),
    attempt(runtimeCatalog[4], probeAudio, { installed: null }),
  ]
  function compatibleProbe(providerId) {
    return (url) => probeCompatibleModels(url, providerId)
  }
  const results = await Promise.all(probeJobs)
  const activeSettings = settings.model
  if (results[1]?.status === 'ready' && localLlama && !providers.find((p) => p.id === 'llamacpp')?.models.some((m) => m.id === activeSettings.activeModelId)) {
    const llamaProvider = providers.find((p) => p.id === 'llamacpp')
    if (llamaProvider && llamaProvider.models.length === 1 && localLlama.modelPath) {
      llamaProvider.models = [{ ...llamaProvider.models[0], id: localLlama.modelPath, label: localLlama.modelPath }]
    }
  }
  for (let i = 0; i < results.length; i += 1) {
    const def = runtimeCatalog[i]
    results[i].installed = results[i].installed ?? Boolean(def.executable?.some((n) => exe[n]))
    results[i].canInstall = Boolean(def.wingetId && exe.winget)
    if (def.id === 'ollama') results[i].canStart = Boolean(exe.ollama) && results[i].status !== 'ready'
  }

  let active = null
  if (activeSettings.activeProviderId && activeSettings.activeModelId) {
    const provider = providers.find((p) => p.id === activeSettings.activeProviderId)
    const model = provider?.models.find((m) => m.id === activeSettings.activeModelId)
    if (provider && model) {
      active = { providerId: provider.id, providerName: provider.name, modelId: model.id, model: model, baseUrl: provider.baseUrl }
    }
  }
  if (!active && providers.length) {
    const provider = providers[0]
    const model = provider.models[0]
    if (model) active = { providerId: provider.id, providerName: provider.name, modelId: model.id, model, baseUrl: provider.baseUrl, auto: true }
  }

  const audio = {
    stt: results.find((r) => r.id === 'stt')?.status === 'ready',
    tts: results.find((r) => r.id === 'tts')?.status === 'ready',
  }

  return {
    checkedAt: new Date().toISOString(),
    runtimes: results,
    providers: providers.filter((p) => p.kind !== 'image'),
    active,
    audio,
    modelLoading: Boolean(localLlama) && !providers.some((p) => p.id === 'llamacpp'),
    environment: {
      ollama: exe.ollama || null,
      llamaServer: llama.executable,
      llamaSource: llama.source,
      bundledLlama: llama.bundled,
      winget: exe.winget || null,
      python: exe.python || exe.python3 || null,
      git: exe.git || null,
      localLlama: localLlama ? { modelName: localLlama.modelName, modelPath: localLlama.modelPath, port: localLlama.port, startedAt: localLlama.startedAt } : null,
      installRunning: Boolean(installProcess),
    },
  }
}

function usableProbe(value) {
  return Boolean(value && Array.isArray(value.providers) && Array.isArray(value.runtimes))
}

async function hydrateProbeCache() {
  if (probeDiskLoaded) return
  probeDiskLoaded = true
  if (probeCache) return
  try {
    const saved = JSON.parse(await fs.readFile(probeCachePath(), 'utf8'))
    if (!usableProbe(saved?.data)) return
    probeCache = saved.data
    probeAt = Date.parse(saved.savedAt) || 0
  } catch {
  }
}

async function persistProbeCache() {
  try {
    ensureDir(path.dirname(probeCachePath()))
    await fs.writeFile(probeCachePath(), JSON.stringify({ savedAt: new Date().toISOString(), data: probeCache }))
  } catch {
  }
}

function startProbe() {
  if (inFlight) return inFlight
  inFlight = (async () => {
    try {
      probeCache = await runProbe()
      probeAt = Date.now()
      void persistProbeCache()
      return probeCache
    } finally {
      inFlight = null
    }
  })()
  return inFlight
}

export async function probeRuntimes({ force = false, stale = false } = {}) {
  await hydrateProbeCache()
  if (!force && probeCache && Date.now() - probeAt < PROBE_TTL) return probeCache
  if (inFlight) {
    if (!stale) return inFlight
    if (probeCache) return probeCache
    return await Promise.race([
      inFlight.catch(() => null),
      new Promise((resolve) => setTimeout(() => resolve(null), 1200)),
    ])
  }
  if (stale) {
    const snapshot = probeCache
    const refresh = startProbe()
    refresh.catch(() => {})
    if (snapshot) return snapshot
    return await Promise.race([
      refresh.catch(() => null),
      new Promise((resolve) => setTimeout(() => resolve(null), 1200)),
    ])
  }
  return startProbe()
}

export function invalidateRuntimeCache() {
  probeAt = 0
  installedAt = 0
}

export function runtimeConfigs() {
  const settings = readSettings()
  return runtimeCatalog.map((r) => ({ ...r, endpoint: settings.runtimes[r.configKey] }))
}

export async function resolveProvider(providerId) {
  let detected = await probeRuntimes()
  let provider = detected.providers.find((p) => p.id === providerId)
  if (!provider) {
    detected = await probeRuntimes({ force: true })
    provider = detected.providers.find((p) => p.id === providerId)
  }
  if (!provider) throw new Error(`Runtime "${providerId}" is not available. Connect it in Runtime Manager.`)
  return provider
}

export function activeLocalLlama() {
  return localLlama
}

function launchDevice(accel, cpu, memory) {
  return {
    gpus: accel?.gpus || [],
    capabilities: accel?.capabilities || {},
    physicalCores: accel?.physicalCores || cpu.physical,
    logicalCores: accel?.logicalCores || cpu.logical,
    totalRam: memory.total,
    freeRam: memory.free,
  }
}

async function currentDevice() {
  const [accel, memory, cpu] = await Promise.all([
    acceleratorSnapshot().catch(() => null),
    Promise.resolve(memoryProfile()),
    Promise.resolve(cpuProfile()),
  ])
  return launchDevice(accel, cpu, memory)
}

export async function planModelLaunch(modelPath, header = null) {
  const settings = readSettings()
  let fileBytes = 0
  try {
    fileBytes = (await fs.stat(modelPath)).size
  } catch {
  }
  const device = await currentDevice()
  return planLaunch({ fileBytes, header: header || {}, device, settings })
}

async function waitForLocalLlama(modelPath, timeoutMs = 240_000) {
  const settings = readSettings()
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const current = localLlama
    if (!current || !current.modelPath || path.resolve(current.modelPath) !== path.resolve(modelPath)) {
      throw new Error('The model stopped while it was loading.')
    }
    try {
      const res = await fetchWithTimeout(`${effectiveLlamaUrl()}/health`, {}, 1200)
      if (res.ok) {
        return { modelPath, modelName: current.modelName, plan: current.plan, alreadyLoaded: true }
      }
    } catch {
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  throw new Error('The model did not become ready in time. It may be too large for this machine.')
}

export async function launchLlamaModel(modelPath, options = {}) {
  if (llamaLaunch) {
    const result = await llamaLaunch.catch(() => null)
    if (result && path.resolve(result.modelPath) === path.resolve(modelPath)) {
      return { modelPath, modelName: result.modelName, plan: result.plan, alreadyLoaded: true }
    }
  }
  if (localLlama) {
    const runningPath = localLlama.modelPath ? path.resolve(localLlama.modelPath) : null
    if (runningPath && runningPath === path.resolve(modelPath)) {
      return waitForLocalLlama(modelPath)
    }
    throw new Error('A llama.cpp model is already loaded. Unload it first.')
  }
  const launch = launchLlamaModelUnlocked(modelPath, options)
  llamaLaunch = launch
  try {
    return await launch
  } finally {
    if (llamaLaunch === launch) llamaLaunch = null
  }
}

async function launchLlamaModelUnlocked(modelPath, options = {}) {
  if (/mmproj/i.test(path.basename(modelPath))) {
    throw new Error('Projector files cannot run on their own. Load the model they belong to.')
  }
  const settings = readSettings()
  const exe = await executableInfo()
  modelPath = await resolveRunnableModelPath(modelPath)
  try {
    await fs.access(modelPath)
  } catch {
    throw new Error('The model file could not be found on disk.')
  }
  const endpoint = parseEndpoint(settings.runtimes.llamaCppUrl, 8080)
  const host = endpoint.host
  let port = endpoint.port
  const healthHost = host === '0.0.0.0' ? '127.0.0.1' : host
  const candidates = launchCandidates(exe)
  if (!candidates.length) throw new Error('No engine was found on this machine. Reinstall LOCY to restore the built-in engine.')

  let header = options.header || null
  if (!header) {
    try {
      const { inspectModelFile } = await import('./models.js')
      header = await inspectModelFile(modelPath)
    } catch { header = null }
  }
  const plan = await planModelLaunch(modelPath, header)
  if (plan.tooLarge) {
    throw new Error('MODEL_TOO_LARGE_FOR_DEVICE')
  }
  const projector = await findProjectorFor(modelPath)
  const deadlineMs = plan.tier === 'tiny' ? 240_000 : plan.tier === 'low' ? 180_000 : 120_000
  if (plan.contextLength < (Number(options.contextLength) || 0)) {
    addLog('llamacpp', 'info', `Context reduced to ${plan.contextLength} tokens to fit this device.`)
  }
  if (plan.warnings.includes('slow')) {
    addLog('llamacpp', 'warn', 'The model is larger than comfortable for this machine; it will start, but expect slow responses.')
  }
  addLog('llamacpp', 'info', `Device plan · ${plan.tierLabel} · ctx ${plan.contextLength} · kv ${plan.kvType} · threads ${plan.threads} · batch ${plan.batch} · gpu layers ${plan.gpuLayers}${plan.blockCount ? `/${plan.blockCount}` : ''}`)

  const textProjector = (plan.tier === 'high' || plan.tier === 'ultra') ? projector : null
  if (projector && !textProjector) {
    addLog('llamacpp', 'info', 'Vision projector skipped on this device tier to keep startup light; text chat and study are unaffected.')
  }

  const configuredOrigin = `http://${healthHost}:${port}`
  const existingIds = await existingLlamaModelIds(configuredOrigin)
  if (existingIds) {
    const wantedPath = path.resolve(modelPath)
    const matches = existingIds.some((id) => {
      try {
        const candidate = String(id)
        return candidate === modelPath
          || path.resolve(candidate).toLowerCase() === wantedPath.toLowerCase()
      } catch {
        return false
      }
    })
    if (matches) {
      addLog('llamacpp', 'info', `Reusing the llama.cpp server already running on ${configuredOrigin} (same model).`)
      localLlama = {
        child: null,
        external: true,
        modelPath,
        modelName: path.basename(modelPath),
        port: Number(port),
        startedAt: new Date().toISOString(),
        plan,
        projector: textProjector,
      }
      runtimeEvents.emit('model-loading', { state: 'ready', modelPath, modelName: path.basename(modelPath) })
      invalidateRuntimeCache()
      return { modelPath, modelName: path.basename(modelPath), plan, alreadyLoaded: true, external: true }
    }
    addLog('llamacpp', 'warn', `${configuredOrigin} is already serving a different model; starting on a free port instead.`)
    const freePort = await findFreePort(host)
    if (freePort) port = String(freePort)
  } else if (!(await isPortFree(host, port))) {
    addLog('llamacpp', 'warn', `Port ${port} is in use by another program; starting on a free port instead.`)
    const freePort = await findFreePort(host)
    if (freePort) port = String(freePort)
  }

  const attempt = async (candidate, step, timeoutMs = deadlineMs) => {
    const gpuLayers = step.gpuLayers
    const effectivePlan = gpuLayers === plan.gpuLayers && step.contextLength === plan.contextLength
      ? plan
      : { ...plan, gpuLayers, contextLength: step.contextLength }
    const args = [
      '-m', modelPath,
      '--host', host,
      '--port', port,
      '--ctx-size', String(step.contextLength),
      '--n-gpu-layers', String(gpuLayers),
      '--threads', String(step.threads),
      '--threads-batch', String(step.threadsBatch),
      '--batch-size', String(step.batch),
      '--ubatch-size', String(step.ubatch),
      '--parallel', '1',
    ]
    if (step.jinja) args.push('--jinja')
    if (step.noReasoningPreserve) args.push('--no-reasoning-preserve')
    if (step.kvType === 'q8_0') args.push('--cache-type-k', 'q8_0', '--cache-type-v', 'q8_0')
    if (step.flashAttn) args.push('--flash-attn', step.flashAttn)
    if (!step.warmup) args.push('--no-warmup')
    if (step.projector) args.push('--mmproj', step.projector)
    if (!step.mmap) args.push('--load-mode', 'none')
    addLog('llamacpp', 'info', `Launching ${path.basename(modelPath)} on ${host}:${port} via ${candidate.source === 'bundled' ? `built-in llama.cpp (${candidate.tier})` : candidate.source}${gpuLayers === 0 ? ' (CPU layers)' : ''}${step.minimal ? ' (rescue profile)' : ''}`)
    runtimeEvents.emit('model-loading', { state: 'loading', modelPath, modelName: path.basename(modelPath) })
    const child = spawn(candidate.executable, args, {
      cwd: path.dirname(candidate.executable),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PATH: `${path.dirname(candidate.executable)}${path.delimiter}${process.env.PATH || ''}` },
    })
    const failurePattern = /error|failed|out of memory|not within the file bounds|no such file|unsupported/i
    let engineError = null
    const rememberFailure = (line) => {
      if (engineError || !failurePattern.test(line)) return
      engineError = line.replace(/^\d{2}\.\d{2}\.\d{2}\.\d{3}\s*/, '').replace(/^E\s+/, '').trim().slice(0, 220)
    }
    localLlama = {
      child,
      external: false,
      modelPath,
      modelName: path.basename(modelPath),
      port: Number(port),
      startedAt: new Date().toISOString(),
      plan: effectivePlan,
      projector: step.projector || null,
      tier: candidate.tier || candidate.source,
    }
    child.stdout.on('data', (chunk) => {
      for (const line of String(chunk).split(/\r?\n/).filter(Boolean)) {
        addLog('llamacpp', 'info', line)
        rememberFailure(line)
      }
    })
    child.stderr.on('data', (chunk) => {
      for (const line of String(chunk).split(/\r?\n/).filter(Boolean).slice(-8)) {
        addLog('llamacpp', 'info', line)
        rememberFailure(line)
      }
    })
    child.on('exit', (code) => {
      addLog('llamacpp', code === 0 ? 'info' : 'warn', `llama-server exited with code ${code}`)
      if (code !== 0 && !engineError) engineError = `llama-server exited with code ${code}`
      if (localLlama?.child === child) {
        localLlama = null
        runtimeEvents.emit('model-loading', { state: 'unloaded' })
        invalidateRuntimeCache()
      }
    })
    child.on('error', (error) => {
      addLog('llamacpp', 'error', `Could not start llama-server: ${error.message}`)
      if (!engineError) engineError = `Could not start llama-server: ${error.message}`
      if (localLlama?.child === child) localLlama = null
      runtimeEvents.emit('model-loading', { state: 'error', error: error.message })
    })

    const deadline = Date.now() + timeoutMs
    const origin = `http://${healthHost}:${port}`
    while (Date.now() < deadline) {
      if (!localLlama || localLlama.child !== child) {
        throw new Error(engineError ? `The model could not be started: ${engineError}` : 'The engine stopped before the model was ready.')
      }
      try {
        const res = await fetchWithTimeout(`${origin}/health`, {}, 1200)
        let ready = res.ok
        if (!ready && res.status === 404) {
          try {
            const modelsRes = await fetchWithTimeout(`${origin}/v1/models`, {}, 1200)
            ready = modelsRes.ok
          } catch {
          }
        }
        if (ready) {
          invalidateRuntimeCache()
          addLog('llamacpp', 'info', `Model loaded · ${path.basename(modelPath)} · ${gpuLayers > 0 ? 'accelerated' : 'CPU'}`)
          runtimeEvents.emit('model-loading', { state: 'ready', modelPath, modelName: path.basename(modelPath) })
          return { modelPath, modelName: path.basename(modelPath), plan: effectivePlan }
        }
      } catch {
      }
      await new Promise((resolve) => setTimeout(resolve, 700))
    }
    await unloadLlamaModel().catch(() => {})
    const timeoutError = new Error(engineError
      ? `The model did not start: ${engineError}`
      : 'The model did not become ready in time. It may be too large for this machine. Try a smaller quant.')
    timeoutError.timedOut = true
    throw timeoutError
  }

  const ladder = buildLaunchLadder(plan, textProjector)
  const minimalIndex = firstMinimalStepIndex(ladder)
  let startStep = 0
  let lastError = null
  for (const candidate of candidates) {
    for (let i = startStep; i < ladder.length; i += 1) {
      const step = ladder[i]
      if (localLlama) await unloadLlamaModel().catch(() => {})
      const timeoutMs = i === 0 && startStep === 0
        ? deadlineMs
        : Math.min(deadlineMs, Math.max(60_000, Math.floor(deadlineMs / 2)))
      try {
        return await attempt(candidate, step, timeoutMs)
      } catch (error) {
        lastError = error
        addLog('llamacpp', 'warn', `Launch attempt failed (${candidate.tier || candidate.source}, gpu layers ${step.gpuLayers}, ctx ${step.contextLength}${step.minimal ? ', rescue profile' : ''}): ${String(error?.message || error).slice(0, 200)}`)
        if (error?.timedOut) {
          if (!step.minimal && minimalIndex > i) {
            i = minimalIndex - 1
            continue
          }
          startStep = minimalIndex
          break
        }
      }
    }
  }
  throw lastError || new Error('The model could not be started.')
}

export async function unloadLlamaModel() {
  if (!localLlama) return { unloaded: false }
  addLog('llamacpp', 'info', `Unloading ${localLlama.modelName}`)
  const child = localLlama.child
  const external = localLlama.external === true
  localLlama = null
  try {
    if (!external) child?.kill()
  } catch {
  }
  runtimeEvents.emit('model-loading', { state: 'unloaded' })
  invalidateRuntimeCache()
  return { unloaded: true }
}

let localVisionLlama = null
let visionLaunch = null

function visionUrl() {
  if (localVisionLlama?.port) return `http://127.0.0.1:${localVisionLlama.port}`
  return parseEndpoint(readSettings().runtimes?.llamaVisionUrl, VISION_PORT).origin
}

async function findVisionProjectorFallback(modelPath) {
  const settings = readSettings()
  const dirs = []
  const exact = []
  const addDir = (dir) => { if (dir && !dirs.includes(dir)) dirs.push(dir) }
  addDir(path.dirname(modelPath))
  addDir(settings.paths?.modelsDir)
  if (app.isPackaged && process.resourcesPath) {
    addDir(path.join(process.resourcesPath, 'models'))
    addDir(path.join(process.resourcesPath, 'bundled-model'))
    addDir(process.resourcesPath)
  } else {
    addDir(path.resolve(app.getAppPath(), 'bundled-models'))
    addDir(path.resolve(app.getAppPath(), 'models'))
  }
  for (const dir of dirs) exact.push(path.join(dir, VISION_PROJECTOR_FILE))
  for (const candidate of exact) {
    try {
      await fs.access(candidate)
      return candidate
    } catch {
    }
  }
  for (const dir of dirs) {
    try {
      const files = (await fs.readdir(dir)).filter((name) => /mmproj/i.test(name) && /\.gguf$/i.test(name))
      if (files.length) return path.join(dir, files[0])
    } catch {
    }
  }
  return null
}

async function findVisionModelFile() {
  const settings = readSettings()
  const candidates = [
    path.join(settings.paths.modelsDir, VISION_MODEL_FILE),
    app.isPackaged
      ? path.join(process.resourcesPath, 'models', VISION_MODEL_FILE)
      : path.resolve(app.getAppPath(), 'bundled-models', VISION_MODEL_FILE),
    app.isPackaged
      ? path.join(process.resourcesPath, 'bundled-model', VISION_MODEL_FILE)
      : path.resolve(app.getAppPath(), 'vendor', 'bundled-model', VISION_MODEL_FILE),
  ]
  for (const candidate of candidates) {
    try {
      await fs.access(candidate)
      return candidate
    } catch {
    }
  }
  return null
}

async function visionHealthy(timeoutMs = 1500) {
  try {
    const res = await fetchWithTimeout(`${trimUrl(visionUrl())}/health`, {}, timeoutMs)
    return res.ok
  } catch {
    return false
  }
}

async function localLlamaHealthy(timeoutMs = 1500) {
  try {
    const res = await fetchWithTimeout(`${effectiveLlamaUrl()}/health`, {}, timeoutMs)
    return res.ok
  } catch {
    return false
  }
}

async function waitForVisionHealth(deadlineMs) {
  const deadline = Date.now() + deadlineMs
  while (Date.now() < deadline) {
    const child = localVisionLlama?.child
    if (child && child.exitCode !== null) return false
    if (await visionHealthy(1200)) return true
    await new Promise((resolve) => setTimeout(resolve, 800))
  }
  return false
}

export async function launchVisionLlamaModel() {
  if (localVisionLlama?.child && localVisionLlama.child.exitCode === null) {
    if (await waitForVisionHealth(2500)) return { modelPath: localVisionLlama.modelPath, alreadyRunning: true }
    const staleChild = localVisionLlama.child
    localVisionLlama = null
    try { staleChild.kill() } catch {  }
    if (staleChild.exitCode === null) {
      await new Promise((resolve) => {
        const timer = setTimeout(() => { try { staleChild.kill('SIGKILL') } catch {  } resolve() }, 3000)
        staleChild.once('exit', () => { clearTimeout(timer); resolve() })
      })
    }
  }
  const modelPath = await findVisionModelFile()
  if (!modelPath) throw new Error('VISION_MODEL_MISSING')
  let projector = await findProjectorFor(modelPath)
  if (!projector) projector = await findVisionProjectorFallback(modelPath)
  if (!projector) throw new Error('VISION_PROJECTOR_MISSING')
  const exe = await executableInfo()
  const candidates = launchCandidates(exe)
  if (!candidates.length) throw new Error('The built-in vision engine was not found. Reinstall LOCY.')
  const settings = readSettings()
  const endpoint = parseEndpoint(settings.runtimes?.llamaVisionUrl, VISION_PORT)
  const host = endpoint.host
  let port = endpoint.port
  if (!(await isPortFree(host, port)) && !(await visionHealthy(800))) {
    const freePort = await findFreePort(host)
    if (freePort) port = String(freePort)
  }
  const plan = planVision({ device: await currentDevice(), settings })
  const profiles = [
    { contextLength: plan.contextLength, threads: plan.threads, batch: plan.batch, ubatch: plan.ubatch, timeoutMs: 120_000, mmap: true },
    { contextLength: Math.min(plan.contextLength, 1024), threads: Math.min(plan.threads, 2), batch: 128, ubatch: 64, timeoutMs: 90_000, mmap: true },
    { contextLength: 512, threads: 1, batch: 64, ubatch: 32, timeoutMs: 90_000, mmap: false },
  ]
  let lastError = null
  for (const candidate of candidates) {
    for (const profile of profiles) {
      if (localVisionLlama) await unloadVisionLlamaModel().catch(() => {})
      const args = [
        '-m', modelPath,
        '--host', host,
        '--port', port,
        '--ctx-size', String(profile.contextLength),
        '--n-gpu-layers', '0',
        '--threads', String(profile.threads),
        '--threads-batch', String(profile.threads),
        '--batch-size', String(profile.batch),
        '--ubatch-size', String(profile.ubatch),
        '--cache-type-k', 'q8_0',
        '--cache-type-v', 'q8_0',
        '--parallel', '1',
        '--no-warmup',
        '--jinja',
        '--mmproj', projector,
        '--no-mmproj-offload',
      ]
      if (!profile.mmap) args.push('--load-mode', 'none')
      addLog('llamacpp', 'info', `Launching bundled vision on ${host}:${port} via ${candidate.tier || candidate.source} (CPU · ctx ${profile.contextLength} · ${plan.tier})`)
      const child = spawn(candidate.executable, args, {
        cwd: path.dirname(candidate.executable),
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, PATH: `${path.dirname(candidate.executable)}${path.delimiter}${process.env.PATH || ''}` },
      })
      let engineError = null
      const rememberFailure = (line) => {
        if (engineError || !/error|failed|fatal|not found/i.test(line)) return
        engineError = line.replace(/^\d{2}\.\d{2}\.\d{2}\.\d{3}\s*/, '').replace(/^E\s+/, '').trim().slice(0, 220)
      }
      localVisionLlama = { child, modelPath, modelName: VISION_MODEL_FILE, port: Number(port), startedAt: new Date().toISOString(), plan: { ...plan, contextLength: profile.contextLength } }
      child.stdout.on('data', (chunk) => {
        for (const line of String(chunk).split(/\r?\n/).filter(Boolean)) addLog('llamacpp', 'info', line)
      })
      child.stderr.on('data', (chunk) => {
        for (const line of String(chunk).split(/\r?\n/).filter(Boolean).slice(-8)) {
          addLog('llamacpp', 'info', line)
          rememberFailure(line)
        }
      })
      child.on('exit', (code) => {
        addLog('llamacpp', code === 0 ? 'info' : 'warn', `Vision engine exited with code ${code}`)
        if (code !== 0 && !engineError) engineError = `vision engine exited with code ${code}`
        if (localVisionLlama?.child === child) localVisionLlama = null
      })
      child.on('error', (error) => {
        addLog('llamacpp', 'error', `Vision engine failed to start: ${error.message}`)
        if (!engineError) engineError = `Could not start the vision engine: ${error.message}`
        if (localVisionLlama?.child === child) localVisionLlama = null
      })
      if (await waitForVisionHealth(profile.timeoutMs)) {
        addLog('llamacpp', 'info', 'Vision engine ready')
        scheduleVisionIdleUnload()
        return { modelPath, alreadyRunning: false }
      }
      lastError = new Error(engineError ? `The vision model did not start: ${engineError}` : 'VISION_START_FAILED')
      addLog('llamacpp', 'warn', `Vision attempt failed (${candidate.tier || candidate.source}, ctx ${profile.contextLength}): ${lastError.message.slice(0, 200)}`)
      try {
        child.kill()
      } catch {
      }
      if (localVisionLlama?.child === child) localVisionLlama = null
    }
  }
  throw lastError || new Error('VISION_START_FAILED')
}

export function activeVisionLlama() {
  return localVisionLlama
}

let visionIdleTimer = null

function scheduleVisionIdleUnload() {
  if (visionIdleTimer) clearTimeout(visionIdleTimer)
  const plan = localVisionLlama?.plan
  if (!plan || plan.prewarm) return
  visionIdleTimer = setTimeout(() => {
    visionIdleTimer = null
    unloadVisionLlamaModel().catch(() => {})
  }, 8 * 60 * 1000)
  visionIdleTimer.unref?.()
}

export async function unloadVisionLlamaModel() {
  if (!localVisionLlama) return { unloaded: false }
  if (visionIdleTimer) {
    clearTimeout(visionIdleTimer)
    visionIdleTimer = null
  }
  addLog('llamacpp', 'info', 'Stopping SmolVLM')
  const child = localVisionLlama.child
  localVisionLlama = null
  try {
    child.kill()
  } catch {
  }
  return { unloaded: true }
}

export async function ensureVisionProvider() {
  if (visionLaunch) return visionLaunch
  visionLaunch = (async () => {
    const local = localLlama
    if (
      (!local?.child || local.child.exitCode === null)
      && local.projector
      && isVisionModel(local.modelPath)
      && await localLlamaHealthy(1200)
    ) {
      return {
        id: 'llamacpp',
        name: 'llama.cpp',
        baseUrl: effectiveLlamaUrl(),
        models: [{ id: local.modelPath, label: local.modelName }],
      }
    }
    if (!(await visionHealthy(1000))) await launchVisionLlamaModel()
    scheduleVisionIdleUnload()
    return {
      id: 'llamacpp',
      name: 'llama.cpp',
      baseUrl: visionUrl(),
      models: [{ id: VISION_MODEL_FILE, label: 'layla-llm' }],
    }
  })().finally(() => {
    visionLaunch = null
  })
  return visionLaunch
}

export async function startOllama() {
  if (ollamaProcess) return { started: true, alreadyRunning: true }
  if (ollamaStartPromise) return ollamaStartPromise
  ollamaStartPromise = startOllamaNow().finally(() => { ollamaStartPromise = null })
  return ollamaStartPromise
}

async function startOllamaNow() {
  if (ollamaProcess) return { started: true, alreadyRunning: true }
  const exe = await executableInfo()
  if (!exe.ollama) throw new Error('Ollama is not installed. Install it from the runtime page first.')
  addLog('ollama', 'info', 'Starting ollama serve')
  const child = spawn(exe.ollama, ['serve'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  ollamaProcess = { child, startedAt: new Date().toISOString() }
  child.stdout.on('data', (chunk) => {
    for (const line of String(chunk).split(/\r?\n/).filter(Boolean)) addLog('ollama', 'info', line)
  })
  child.stderr.on('data', (chunk) => {
    for (const line of String(chunk).split(/\r?\n/).filter(Boolean).slice(-8)) addLog('ollama', 'info', line)
  })
  child.on('exit', (code) => {
    addLog('ollama', code === 0 ? 'info' : 'warn', `ollama serve exited with code ${code}`)
    if (ollamaProcess?.child === child) ollamaProcess = null
    invalidateRuntimeCache()
  })
  child.on('error', (error) => {
    addLog('ollama', 'error', error.message)
    if (ollamaProcess?.child === child) ollamaProcess = null
  })
  await new Promise((resolve) => setTimeout(resolve, 1500))
  invalidateRuntimeCache()
  runtimeEvents.emit('changed')
  return { started: true }
}

export async function stopOllama() {
  if (!ollamaProcess) return { stopped: false }
  ollamaProcess.child.kill()
  ollamaProcess = null
  invalidateRuntimeCache()
  runtimeEvents.emit('changed')
  return { stopped: true }
}

export async function installRuntime(runtimeId) {
  if (installPromise) throw new Error('Another runtime installation is already running.')
  installPromise = installRuntimeNow(runtimeId).finally(() => { installPromise = null })
  return installPromise
}

async function installRuntimeNow(runtimeId) {
  if (runtimeId !== 'ollama') throw new Error('Automatic installation is only available for Ollama. Use the official download page for this runtime.')
  const exe = await executableInfo()
  if (!exe.winget) throw new Error('winget is not available on this system. Download Ollama from ollama.com instead.')
  addLog('ollama', 'info', 'Starting installation with winget')
  const child = spawn('winget', [
    'install', '--id', 'Ollama.Ollama', '-e',
    '--accept-package-agreements', '--accept-source-agreements',
    '--disable-interactivity',
  ], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  installProcess = { child, runtimeId, startedAt: new Date().toISOString() }
  runtimeEvents.emit('install', { runtimeId, state: 'starting', message: 'Preparing package installation…' })
  const relay = (chunk, level = 'info') => {
    const text = String(chunk).replace(/\r/g, '')
    for (const line of text.split('\n').filter((l) => l.trim())) {
      const entry = addLog('ollama', level, line.trim())
      runtimeEvents.emit('install', { runtimeId, state: 'log', message: entry.message, level })
    }
  }
  child.stdout.on('data', (chunk) => relay(chunk))
  child.stderr.on('data', (chunk) => relay(chunk, 'warn'))
  return new Promise((resolve, reject) => {
    child.on('error', (error) => {
      if (installProcess?.child === child) installProcess = null
      addLog('ollama', 'error', error.message)
      runtimeEvents.emit('install', { runtimeId, state: 'error', message: error.message })
      reject(error)
    })
    child.on('exit', (code) => {
      if (installProcess?.child === child) installProcess = null
      installedCache = null
      invalidateRuntimeCache()
      if (code === 0) {
        addLog('ollama', 'info', 'Installation completed')
        runtimeEvents.emit('install', { runtimeId, state: 'done', message: 'Installation completed.' })
        runtimeEvents.emit('changed')
        resolve({ installed: true })
      } else {
        const message = `winget exited with code ${code}. Review the installation log.`
        addLog('ollama', 'error', message)
        runtimeEvents.emit('install', { runtimeId, state: 'error', message })
        reject(new Error(message))
      }
    })
  })
}

export function killManagedProcesses() {
  try {
    localLlama?.child?.kill()
  } catch {
  }
  try {
    localVisionLlama?.child?.kill()
  } catch {
  }
  try {
    ollamaProcess?.child?.kill()
  } catch {
  }
  try {
    installProcess?.child?.kill()
  } catch {
  }
  localLlama = null
  localVisionLlama = null
  ollamaProcess = null
  installProcess = null
}
