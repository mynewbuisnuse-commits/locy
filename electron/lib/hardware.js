// LOCY — this app was made by Abalayla (Ammar)
import os from 'node:os'
import { promises as fs } from 'node:fs'
import { powershell, parseJsonOutput, runFile } from './exec.js'

const isWindows = process.platform === 'win32'

let staticCache = null
let staticAt = 0
let staticRefreshing = null
let volumesCache = null
let volumesAt = 0
let volumesRefreshing = null
let previousCpu = sampleCpu()
let lastUsage = zerosUsage()

function sampleCpu() {
  let idle = 0
  let total = 0
  for (const cpu of os.cpus()) {
    for (const value of Object.values(cpu.times)) total += value
    idle += cpu.times.idle
  }
  return { idle, total, at: Date.now() }
}

function zerosUsage() {
  return { percent: null, cores: os.cpus().map(() => ({ user: 0, system: 0, idle: 0 })) }
}

function readUsage() {
  const now = sampleCpu()
  const idleDelta = now.idle - previousCpu.idle
  const totalDelta = now.total - previousCpu.total
  previousCpu = now
  if (totalDelta <= 0) return lastUsage
  const percent = Math.max(0, Math.min(100, (1 - idleDelta / totalDelta) * 100))
  const perCore = os.cpus().map((cpu) => {
    const total = Object.values(cpu.times).reduce((a, b) => a + b, 0)
    return total ? Math.max(0, Math.min(100, (1 - cpu.times.idle / total) * 100)) : 0
  })
  lastUsage = { percent, perCore }
  return lastUsage
}

function vendorFromName(name = '') {
  if (/nvidia/i.test(name)) return 'NVIDIA'
  if (/amd|radeon/i.test(name)) return 'AMD'
  if (/intel/i.test(name)) return 'Intel'
  if (/apple/i.test(name)) return 'Apple'
  return 'Unknown'
}

async function collectWindowsStatic() {
  const gpuScript = `
    $ErrorActionPreference = 'SilentlyContinue'
    $gpus = @(Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM,DriverVersion,AdapterCompatibility,PNPDeviceID)
    $mem = @(Get-CimInstance Win32_PhysicalMemory | Select-Object Manufacturer,PartNumber,Capacity,Speed,ConfiguredClockSpeed,DeviceLocator)
    $os = Get-CimInstance Win32_OperatingSystem | Select-Object Caption,Version,BuildNumber
    [PSCustomObject]@{ gpus = $gpus; memory = $mem; os = $os } | ConvertTo-Json -Depth 5 -Compress
  `
  const data = await parseJsonOutput(await powershell(gpuScript, 12_000))
  const gpus = (data?.gpus ?? []).map((gpu) => {
    const reported = Number(gpu.AdapterRAM) || 0
    return {
      name: gpu.Name || 'Display adapter',
      vendor: vendorFromName(gpu.Name),
      driver: gpu.DriverVersion || null,
      vramTotalBytes: reported > 0 ? reported : null,
      vramUsedBytes: null,
      utilizationPercent: null,
      temperatureC: null,
      source: 'WMI',
      reported: true,
      pnpId: gpu.PNPDeviceID || null,
    }
  })
  const modules = (data?.memory ?? []).map((m) => ({
    manufacturer: m.Manufacturer || null,
    partNumber: m.PartNumber?.trim() || null,
    capacityBytes: Number(m.Capacity) || null,
    speedMhz: Number(m.Speed) || null,
    configuredMhz: Number(m.ConfiguredClockSpeed) || null,
    slot: m.DeviceLocator || null,
  }))
  return {
    gpus,
    memoryModules: modules,
    osName: data?.os?.Caption?.replace(/^Microsoft\s+/, '') || `${os.type()} ${os.release()}`,
    osVersion: data?.os?.Version || os.release(),
    build: data?.os?.BuildNumber || null,
  }
}

async function collectPosixStatic() {
  const gpus = []
  return {
    gpus,
    memoryModules: [],
    osName: `${os.type()} ${os.release()}`,
    osVersion: os.version?.() || os.release(),
    build: null,
  }
}

async function collectVolumes() {
  if (isWindows) {
    const script = `
      $ErrorActionPreference = 'SilentlyContinue'
      $vols = @(Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | Select-Object DeviceID,VolumeName,FileSystem,Size,FreeSpace)
      $vols | ConvertTo-Json -Depth 3 -Compress
    `
    const data = await parseJsonOutput(await powershell(script, 8_000))
    const list = Array.isArray(data) ? data : data ? [data] : []
    if (list.length) {
      return list.map((v) => {
        const total = Number(v.Size) || 0
        const free = Number(v.FreeSpace) || 0
        return {
          mount: v.DeviceID || '',
          name: v.VolumeName || 'Local disk',
          filesystem: v.FileSystem || null,
          totalBytes: total,
          freeBytes: free,
          usedBytes: Math.max(0, total - free),
        }
      })
    }
  }
  try {
    const drive = isWindows ? `${process.env.SystemDrive || 'C:'}\\` : '/'
    const stats = await fs.statfs(drive)
    const total = Number(stats.blocks) * Number(stats.bsize)
    const free = Number(stats.bfree) * Number(stats.bsize)
    return [{
      mount: drive,
      name: 'System',
      filesystem: null,
      totalBytes: total,
      freeBytes: free,
      usedBytes: total - free,
    }]
  } catch {
    return []
  }
}

async function refreshStatic(force = false) {
  const now = Date.now()
  if (!force && staticCache && now - staticAt < 60_000) return staticCache
  if (staticRefreshing) return staticRefreshing
  staticRefreshing = (async () => {
    const base = isWindows ? await collectWindowsStatic() : await collectPosixStatic()
    const nvidia = await nvidiaSnapshot()
    let merged = base.gpus
    if (nvidia.length) {
      const matched = new Set()
      merged = base.gpus.map((gpu) => {
        const live = nvidia.find((n) => !matched.has(n.index) && (gpu.name.toLowerCase().includes(n.name.toLowerCase()) || n.name.toLowerCase().includes(gpu.name.toLowerCase())))
        if (!live) return gpu
        matched.add(live.index)
        return {
          ...gpu,
          name: live.name || gpu.name,
          vendor: 'NVIDIA',
          driver: live.driver || gpu.driver,
          vramTotalBytes: live.vramTotalBytes || gpu.vramTotalBytes,
          source: 'nvidia-smi',
          reported: false,
        }
      })
      for (const live of nvidia) {
        if (!matched.has(live.index)) {
          merged.push({
            name: live.name,
            vendor: 'NVIDIA',
            driver: live.driver,
            vramTotalBytes: live.vramTotalBytes,
            vramUsedBytes: null,
            utilizationPercent: null,
            temperatureC: null,
            source: 'nvidia-smi',
            reported: false,
          })
        }
      }
    }
    const cpu = os.cpus()
    staticCache = {
      cpuModel: cpu[0]?.model?.trim() || 'Unknown CPU',
      logicalCores: cpu.length,
      physicalCores: estimatePhysicalCores(cpu.length),
      speedGhz: cpu[0]?.speed ? cpu[0].speed / 1000 : null,
      gpus: merged,
      memoryModules: base.memoryModules,
      system: {
        hostname: os.hostname(),
        platform: process.platform,
        arch: process.arch,
        osName: base.osName,
        osVersion: base.osVersion,
        build: base.build,
        uptimeSec: os.uptime(),
      },
      capabilities: {
        cuda: merged.some((g) => g.vendor === 'NVIDIA' && /cuda/i.test(g.name + g.driver)),
        metal: process.platform === 'darwin',
        acceleration: process.platform === 'darwin' ? 'Metal' : merged.some((g) => g.vendor === 'NVIDIA') ? 'CUDA' : merged.length ? 'GPU' : 'CPU',
      },
    }
    staticAt = Date.now()
    return staticCache
  })()
  try {
    return await staticRefreshing
  } finally {
    staticRefreshing = null
  }
}

async function refreshVolumes() {
  if (volumesCache && Date.now() - volumesAt < 30_000) return volumesCache
  if (volumesRefreshing) return volumesRefreshing
  volumesRefreshing = collectVolumes()
  try {
    volumesCache = await volumesRefreshing
    volumesAt = Date.now()
    return volumesCache
  } finally {
    volumesRefreshing = null
  }
}

async function nvidiaSnapshot() {
  if (!isWindows && process.platform !== 'linux') return []
  const result = await runFile('nvidia-smi', [
    '--query-gpu=index,name,memory.total,memory.used,utilization.gpu,temperature.gpu,driver_version',
    '--format=csv,noheader,nounits',
  ], { timeout: 2_500 })
  if (!result.ok) return []
  return result.stdout
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [index, name, total, used, util, temp, driver] = line.split(',').map((v) => v.trim())
      return {
        index: Number(index) || 0,
        name,
        vramTotalBytes: (Number(total) || 0) * 1024 * 1024,
        vramUsedBytes: (Number(used) || 0) * 1024 * 1024,
        utilizationPercent: Number(util) || 0,
        temperatureC: Number(temp) || null,
        driver: driver || null,
      }
    })
}

function estimatePhysicalCores(logical) {
  if (isWindows) return Math.max(1, Math.ceil(logical / 2))
  return Math.max(1, Math.ceil(logical / 2))
}

async function nvidiaLive() {
  return nvidiaSnapshot()
}

export async function hardwareSnapshot() {
  const base = await refreshStatic()
  const [volumes, nvidia] = await Promise.all([refreshVolumes(), nvidiaLive()])
  const usage = readUsage()
  const totalMem = os.totalmem()
  const freeMem = os.freemem()
  const gpus = base.gpus.map((gpu) => {
    const live = nvidia.find((n) => n.name && gpu.name && (n.name === gpu.name || gpu.name.includes(n.name) || n.name.includes(gpu.name)))
    if (!live) return { ...gpu }
    return {
      ...gpu,
      vramTotalBytes: live.vramTotalBytes || gpu.vramTotalBytes,
      vramUsedBytes: live.vramUsedBytes,
      utilizationPercent: live.utilizationPercent,
      temperatureC: live.temperatureC,
      driver: live.driver || gpu.driver,
    }
  })
  return {
    timestamp: Date.now(),
    cpu: {
      model: base.cpuModel,
      logicalCores: base.logicalCores,
      physicalCores: base.physicalCores,
      speedGhz: base.speedGhz,
      usagePercent: usage.percent,
      perCore: usage.perCore,
      uptimeSec: os.uptime(),
    },
    memory: {
      totalBytes: totalMem,
      freeBytes: freeMem,
      usedBytes: totalMem - freeMem,
      usagePercent: totalMem ? ((totalMem - freeMem) / totalMem) * 100 : null,
    },
    gpus,
    storage: volumes,
    memoryModules: base.memoryModules,
    system: base.system,
    capabilities: base.capabilities,
  }
}

export async function acceleratorSnapshot() {
  const base = await refreshStatic()
  const hasNvidia = base.gpus.some((gpu) => /nvidia/i.test(`${gpu.vendor || ''} ${gpu.name || ''}`))
  const nvidia = hasNvidia ? await nvidiaLive() : []
  const gpus = base.gpus.map((gpu) => {
    const live = nvidia.find((n) => n.name && gpu.name && (n.name === gpu.name || gpu.name.includes(n.name) || n.name.includes(gpu.name)))
    if (!live) return { ...gpu }
    return {
      ...gpu,
      vramTotalBytes: live.vramTotalBytes || gpu.vramTotalBytes,
      vramUsedBytes: live.vramUsedBytes,
    }
  })
  for (const live of nvidia) {
    if (!gpus.some((gpu) => gpu.name === live.name)) {
      gpus.push({
        name: live.name,
        vendor: 'NVIDIA',
        vramTotalBytes: live.vramTotalBytes,
        vramUsedBytes: live.vramUsedBytes,
        driver: live.driver || null,
      })
    }
  }
  const cpu = os.cpus()
  return {
    gpus,
    capabilities: base.capabilities,
    cpuModel: base.cpuModel,
    physicalCores: base.physicalCores,
    logicalCores: base.logicalCores,
  }
}

export function warmHardware() {
  refreshStatic().catch(() => {})
  refreshVolumes().catch(() => {})
}
