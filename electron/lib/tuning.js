// LOCY — this app was made by Abalayla (Ammar)
import os from 'node:os'

const KB = 1024
const MB = 1024 * KB
const GB = 1024 * MB

export const TIERS = {
  tiny: {
    label: 'Tiny',
    context: 2048,
    batch: 64,
    ubatch: 32,
    kvType: 'q8_0',
    warmup: false,
    visionContext: 1024,
    reserveRam: 512 * MB,
  },
  low: {
    label: 'Low',
    context: 2048,
    batch: 128,
    ubatch: 64,
    kvType: 'q8_0',
    warmup: false,
    visionContext: 2048,
    reserveRam: 640 * MB,
  },
  mid: {
    label: 'Balanced',
    context: 4096,
    batch: 256,
    ubatch: 128,
    kvType: 'f16',
    warmup: true,
    visionContext: 4096,
    reserveRam: 768 * MB,
  },
  high: {
    label: 'High',
    context: 8192,
    batch: 512,
    ubatch: 256,
    kvType: 'f16',
    warmup: true,
    visionContext: 4096,
    reserveRam: 1024 * MB,
  },
  ultra: {
    label: 'Workstation',
    context: 32768,
    batch: 1024,
    ubatch: 512,
    kvType: 'f16',
    warmup: true,
    visionContext: 4096,
    reserveRam: 1536 * MB,
  },
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value))
}

export function cpuProfile() {
  const cpus = os.cpus()
  const logical = Math.max(1, cpus.length)
  const physical = Math.max(1, Math.ceil(logical / 2))
  return { logical, physical, model: cpus[0]?.model?.trim() || 'CPU' }
}

export function memoryProfile() {
  const total = os.totalmem()
  const free = os.freemem()
  return { total, free, used: Math.max(0, total - free) }
}

function isIntegratedGpu(gpu) {
  if (!gpu) return false
  const name = String(gpu.name || '')
  const vendor = String(gpu.vendor || '')
  if (/apple/i.test(vendor) || /apple m\d/i.test(name)) return false
  if (/intel/i.test(vendor) || /intel/i.test(name)) return !/arc/i.test(name)
  return /(uhd graphics|iris|hd graphics|radeon\(tm\) graphics|radeon graphics|vega \d+ graphics|apu)/i.test(name)
}

function acceleratorCapacity(gpus = []) {
  const usable = (gpus || []).filter((gpu) => Number(gpu?.vramTotalBytes) > 0 && !isIntegratedGpu(gpu))
  let totalVram = 0
  let freeVram = 0
  for (const gpu of usable) {
    const total = Number(gpu.vramTotalBytes) || 0
    const used = Number.isFinite(Number(gpu.vramUsedBytes)) ? Number(gpu.vramUsedBytes) : 0
    totalVram += total
    freeVram += Math.max(0, total - used)
  }
  const best = usable.reduce((a, b) => ((Number(b.vramTotalBytes) || 0) > (Number(a?.vramTotalBytes) || 0) ? b : a), null)
  return {
    count: usable.length,
    totalVram,
    freeVram,
    best,
    name: best?.name || null,
    vendor: best?.vendor || null,
  }
}

export function deviceTier({ totalRam, gpus = [] }) {
  const gpu = acceleratorCapacity(gpus)
  if (gpu.totalVram >= 23 * GB || totalRam >= 47 * GB) return 'ultra'
  if (gpu.totalVram >= 11 * GB || totalRam >= 15 * GB) return 'high'
  if (gpu.totalVram >= 5 * GB || totalRam >= 7 * GB) return 'mid'
  if (totalRam >= 3.4 * GB) return 'low'
  return 'tiny'
}

function kvBytesPerToken({ blockCount, embeddingLength, headCount, headCountKv, kvType = 'f16' }) {
  const blocks = Number(blockCount) || 0
  if (!blocks) return 0
  const heads = Number(headCount) || Math.max(1, Math.round((Number(embeddingLength) || 0) / 128) || 1)
  const kvHeads = Number(headCountKv) || Math.max(1, Math.round(heads / 4))
  const headDim = Math.max(1, Math.round((Number(embeddingLength) || heads * 128) / heads))
  const bytes = kvType === 'q8_0' ? 1 : 2
  return 2 * blocks * kvHeads * headDim * bytes
}

function headerBits(header = {}) {
  const meta = header.metadata || {}
  const arch = header.architecture || (typeof meta['general.architecture'] === 'string' ? meta['general.architecture'] : null)
  const pick = (suffix) => (arch ? Number(meta[`${arch}.${suffix}`]) : NaN)
  return {
    blockCount: Number.isFinite(pick('block_count')) ? pick('block_count') : null,
    embeddingLength: Number.isFinite(pick('embedding_length')) ? pick('embedding_length') : null,
    headCount: Number.isFinite(pick('attention.head_count')) ? pick('attention.head_count') : null,
    headCountKv: Number.isFinite(pick('attention.head_count_kv')) ? pick('attention.head_count_kv') : null,
    trainedContext: Number(header.contextLength) || null,
  }
}

function gpuGapError(message = '') {
  return /failed to fit params|free device memory|device memory|out of memory|VRAM|insufficient|does not fit|vk|vulkan|cuda|no usable gpu|ggml_backend|failed to initialize/i.test(message)
}

export function planLaunch({ fileBytes = 0, header = {}, device = {}, settings = {} } = {}) {
  const totalRam = Number(device.totalRam) || os.totalmem()
  const freeRam = Number(device.freeRam) || os.freemem()
  const gpus = device.gpus || []
  const gpu = acceleratorCapacity(gpus)
  const cpu = {
    logical: Number(device.logicalCores) || cpuProfile().logical,
    physical: Number(device.physicalCores) || cpuProfile().physical,
  }
  const hardware = settings.hardware || {}
  const auto = hardware.autoTune !== false
  const tierName = deviceTier({ totalRam, gpus })
  const tier = TIERS[tierName]
  const bits = headerBits(header)
  const blocks = bits.blockCount
  const warnings = []

  const accelerationOff = /^(cpu|off|none|disabled)$/i.test(String(hardware.acceleration || 'auto'))
  const canUseGpu = !accelerationOff && gpu.totalVram > 0

  const requestedContext = hardware.contextManual === true && Number(hardware.contextLength) > 0
    ? Math.min(131072, Number(hardware.contextLength))
    : 0
  let contextLength
  if (requestedContext > 0) {
    contextLength = requestedContext
    if (bits.trainedContext) contextLength = Math.min(contextLength, Math.max(512, bits.trainedContext))
  } else {
    contextLength = bits.trainedContext ? Math.max(512, bits.trainedContext) : tier.context
  }
  const ramCap = freeRam < 4 * GB || tierName === 'tiny' || tierName === 'low'
    ? 4096
    : tierName === 'mid'
      ? 8192
      : 16384
  const vramCap = gpu.totalVram >= 12 * GB
    ? 16384
    : gpu.totalVram >= 5.5 * GB
      ? 8192
      : gpu.totalVram > 0
        ? 4096
        : 8192
  const autoContextCap = Math.min(ramCap, vramCap)
  contextLength = clamp(Math.round(contextLength), 256, requestedContext > 0 ? 131072 : autoContextCap)
  const kvType = (!auto && hardware.kvType) || tier.kvType
  const kvPerTokenBytes = kvBytesPerToken({ ...bits, kvType })
  const kvForContext = (ctx) => kvPerTokenBytes * ctx

  const gpuReserve = Math.min(gpu.totalVram * 0.12, Math.max(256 * MB, gpu.totalVram * 0.08))
  const gpuCompute = Math.min(1024 * MB, Math.max(192 * MB, gpu.totalVram * 0.06))
  const gpuBudget = Math.max(0, gpu.freeVram - gpuReserve - gpuCompute)

  const perLayerWeights = blocks && fileBytes ? (fileBytes * 1.06) / (blocks + 1) : 0
  const perLayerKv = blocks ? kvForContext(contextLength) / (blocks + 1) : 0
  let gpuLayers
  let gpuLayersSafe = 0
  if (!auto) {
    gpuLayers = canUseGpu ? clamp(Math.round(Number(hardware.gpuLayers) || 0), 0, 999) : 0
    gpuLayersSafe = gpuLayers
  } else if (!canUseGpu) {
    gpuLayers = 0
    gpuLayersSafe = 0
  } else if (blocks && fileBytes > 0) {
    const fit = Math.floor(gpuBudget / Math.max(1, perLayerWeights + perLayerKv))
    gpuLayersSafe = fit >= blocks ? blocks : clamp(fit, 0, blocks)
    if (gpuLayersSafe > 0 && gpuLayersSafe < blocks) {
      warnings.push('partial-offload')
    }
    if (gpuLayersSafe === 0 && fileBytes <= gpu.totalVram * 3) {
      gpuLayersSafe = Math.max(1, Math.floor(blocks / 2))
      warnings.push('partial-offload')
    }
    const fullNeed = fileBytes * 1.04 + kvForContext(contextLength) + 256 * MB
    gpuLayers = fullNeed <= gpu.freeVram ? blocks + 1 : gpuLayersSafe
  } else {
    gpuLayers = 999
    gpuLayersSafe = 999
  }

  const offloadedBlocks = blocks ? Math.min(gpuLayers, blocks) : 0
  const offloadedShare = blocks ? offloadedBlocks / blocks : (gpuLayers > 0 ? 1 : 0)
  const ramWeights = fileBytes * (1 - offloadedShare) * 1.04
  const ramKv = kvForContext(contextLength) * (1 - offloadedShare)

  const appFloor = 700 * MB
  const cpuRequirement = fileBytes * 1.04 + kvForContext(contextLength) + appFloor
  const tooLarge = gpuLayers === 0 && fileBytes > totalRam * 1.5
  if (!tooLarge && gpuLayers === 0 && fileBytes > totalRam * 0.72) warnings.push('slow')
  if (tooLarge) warnings.push('too-large')
  if (gpu.totalVram > 0 && gpuLayers === 0) warnings.push('gpu-unused')

  let threads
  if (!auto && Number(hardware.cpuThreads) > 0) {
    threads = Number(hardware.cpuThreads)
  } else if (gpuLayers > 0) {
    threads = cpu.logical <= 8 ? cpu.logical - 1 : Math.round(cpu.physical * 1.5)
  } else {
    threads = cpu.physical > 4 ? cpu.physical - 1 : cpu.physical
  }
  threads = clamp(Math.round(threads) || 1, 1, cpu.logical)

  const batchCeiling = tierName === 'tiny' || tierName === 'low' ? 256 : 512
  const batch = clamp(2 ** Math.round(Math.log2(Math.max(64, cpu.physical * 64))), 64, batchCeiling)
  const ubatch = clamp(Math.round(batch / 2), 32, 256)

  const estVram = (perLayerWeights * offloadedBlocks) + kvForContext(contextLength) * offloadedShare
  const estRam = ramWeights + kvForContext(contextLength) * (1 - offloadedShare) + tier.reserveRam

  return {
    auto,
    tier: tierName,
    tierLabel: tier.label,
    deviceCount: gpu.count,
    accelerator: gpu.name,
    vramTotalBytes: gpu.totalVram,
    vramFreeBytes: gpu.freeVram,
    gpuLayers,
    gpuLayersSafe,
    blockCount: blocks,
    contextLength,
    kvType,
    threads,
    threadsBatch: threads,
    batch,
    ubatch,
    flashAttn: 'on',
    warmup: auto ? (gpuLayers > 0 && (tierName === 'high' || tierName === 'ultra')) : tier.warmup,
    estimatedVramBytes: Math.round(estVram),
    estimatedRamBytes: Math.round(estRam),
    totalRamBytes: totalRam,
    freeRamBytes: freeRam,
    fit: gpuLayers === 0 ? 'cpu' : offloadedShare >= 1 ? 'gpu' : 'hybrid',
    tooLarge,
    warnings,
  }
}

export function planVision({ device = {}, settings = {} } = {}) {
  const totalRam = Number(device.totalRam) || os.totalmem()
  const tierName = deviceTier({ totalRam, gpus: device.gpus || [] })
  const tier = TIERS[tierName]
  const cpu = {
    logical: Number(device.logicalCores) || cpuProfile().logical,
    physical: Number(device.physicalCores) || cpuProfile().physical,
  }
  const threads = clamp(cpu.physical, 1, cpu.logical)
  return {
    tier: tierName,
    gpuLayers: 0,
    contextLength: tier.visionContext,
    threads,
    batch: Math.max(64, Math.min(256, tier.batch)),
    ubatch: Math.max(32, Math.min(128, tier.ubatch)),
    flashAttn: 'auto',
    warmup: false,
    prewarm: totalRam >= 6 * GB,
    kvType: 'q8_0',
  }
}

export function estimateFit(fileBytes, device = {}) {
  const totalRam = Number(device.totalRam) || os.totalmem()
  const gpu = acceleratorCapacity(device.gpus || [])
  const weights = Math.max(0, Number(fileBytes) || 0) * 1.06
  const kv = 512 * MB
  const appFloor = 700 * MB
  const required = weights + kv + appFloor
  let status = 'insufficient'
  if (gpu.totalVram > 0 && required <= gpu.freeVram * 0.9) status = 'gpu'
  else if (gpu.totalVram > 0 && required <= gpu.totalVram + totalRam * 0.55) status = 'hybrid'
  else if (required <= totalRam * 1.1) status = 'cpu'
  const labels = {
    gpu: 'Fits in GPU memory',
    hybrid: 'Hybrid GPU + system memory',
    cpu: 'System memory · CPU inference',
    insufficient: 'Exceeds available memory',
  }
  return {
    requiredBytes: Math.round(required),
    vramBytes: Math.round(gpu.totalVram) || null,
    ramBytes: Math.round(totalRam) || null,
    status,
    label: labels[status],
    estimated: true,
  }
}

export function buildLaunchLadder(plan, projector = null) {
  const base = {
    gpuLayers: plan.gpuLayers ?? 0,
    projector: projector || null,
    contextLength: plan.contextLength || 1024,
    threads: plan.threads || 1,
    threadsBatch: plan.threadsBatch || plan.threads || 1,
    batch: plan.batch || 256,
    ubatch: plan.ubatch || 128,
    kvType: plan.kvType || 'q8_0',
    flashAttn: plan.flashAttn ?? 'on',
    jinja: true,
    noReasoningPreserve: true,
    warmup: plan.warmup !== false,
    mmap: true,
    minimal: false,
  }
  const steps = []
  const seen = new Set()
  const push = (patch, minimal = false) => {
    const step = { ...base, ...patch, minimal }
    const key = JSON.stringify([
      step.gpuLayers, step.projector ? 'p' : '-', step.contextLength, step.threads,
      step.batch, step.ubatch, step.kvType, step.flashAttn, step.jinja, step.mmap,
    ])
    if (!seen.has(key)) {
      seen.add(key)
      steps.push(step)
    }
  }

  const planned = base.gpuLayers
  const safe = plan.gpuLayersSafe ?? planned
  push({})
  if (projector) push({ projector: null })
  if (safe < planned) {
    push({ gpuLayers: safe })
    if (projector) push({ gpuLayers: safe, projector: null })
  }
  const midBase = safe < planned ? safe : planned
  if (midBase > 1) push({ gpuLayers: Math.ceil(midBase / 2), projector: null })
  if (midBase > 1) push({ gpuLayers: 1, projector: null })
  if (planned > 0 && projector) push({ gpuLayers: 0 })
  push({ gpuLayers: 0, projector: null })
  push({
    gpuLayers: 0, projector: null,
    contextLength: Math.max(1024, Math.floor(base.contextLength / 2)),
    kvType: 'q8_0',
    batch: Math.min(base.batch, 256), ubatch: Math.min(base.ubatch, 128),
  })
  push({
    gpuLayers: 0, projector: null, contextLength: 1024,
    threads: Math.min(base.threads, 2), threadsBatch: Math.min(base.threadsBatch, 2),
    batch: 128, ubatch: 64, kvType: 'q8_0',
    flashAttn: null, jinja: false, noReasoningPreserve: false, warmup: false,
  }, true)
  push({
    gpuLayers: 0, projector: null, contextLength: 512,
    threads: 1, threadsBatch: 1,
    batch: 64, ubatch: 32, kvType: 'q8_0',
    flashAttn: null, jinja: false, noReasoningPreserve: false, warmup: false,
  }, true)
  push({
    gpuLayers: 0, projector: null, contextLength: 512,
    threads: 1, threadsBatch: 1,
    batch: 64, ubatch: 32, kvType: 'q8_0',
    flashAttn: null, jinja: false, noReasoningPreserve: false, warmup: false,
    mmap: false,
  }, true)
  return steps
}

export function firstMinimalStepIndex(steps) {
  const index = (steps || []).findIndex((step) => step.minimal && step.gpuLayers === 0)
  return index >= 0 ? index : Math.max(0, (steps || []).length - 1)
}

export function parseEndpoint(raw, fallbackPort) {
  const fallback = { host: '127.0.0.1', port: String(fallbackPort), origin: `http://127.0.0.1:${fallbackPort}` }
  try {
    const url = new URL(String(raw || '').trim())
    if (!url.hostname) return fallback
    const host = url.hostname === 'localhost' ? '127.0.0.1' : url.hostname
    const port = url.port || String(fallbackPort)
    return { host, port, origin: `http://${host}:${port}` }
  } catch {
    return fallback
  }
}
