// LOCY — this app was made by Abalayla (Ammar)
import { readSettings, getSecret, hasSecret } from './store.js'
import { hardwareSnapshot } from './hardware.js'
import { estimateFit } from './tuning.js'

const API = 'https://huggingface.co/api'
const CACHE_TTL = 120_000
const searchCache = new Map()
const detailCache = new Map()
const recommendCache = new Map()

const CATEGORY_MAP = {
  all: 'text-generation',
  text: 'text-generation',
  coding: 'text-generation',
  vision: 'image-text-to-text',
}

function networkAllowed() {
  const settings = readSettings()
  if (!settings.privacy.allowCatalogNetwork) {
    throw new Error('Model catalog networking is disabled. Enable it in Settings → Privacy to browse Hugging Face.')
  }
}

function cacheGet(map, key) {
  const entry = map.get(key)
  if (entry && Date.now() - entry.at < CACHE_TTL) return entry.value
  map.delete(key)
  return null
}

function cacheSet(map, key, value) {
  map.set(key, { at: Date.now(), value })
  if (map.size > 80) {
    const oldest = [...map.entries()].sort((a, b) => a[1].at - b[1].at)[0]
    if (oldest) map.delete(oldest[0])
  }
}

async function hfFetch(url, { token = null, timeout = 15_000 } = {}) {
  networkAllowed()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeout)
  try {
    const headers = {
      'User-Agent': 'LOCY/1.0 (local workstation)',
      Accept: 'application/json',
    }
    if (token) headers.Authorization = `Bearer ${token}`
    const response = await fetch(url, { headers, signal: controller.signal })
    if (response.status === 401) throw new Error('Authentication required. Add a Hugging Face token in Settings → Privacy & data.')
    if (response.status === 403) {
      const text = await response.text().catch(() => '')
      if (/gated|access/i.test(text)) throw new Error('This model is gated. Accept the model terms on Hugging Face and add your access token in Settings → Privacy & data.')
      throw new Error('Hugging Face denied this request (403).')
    }
    if (response.status === 429) throw new Error('Hugging Face rate limit reached. Wait a moment and try again.')
    if (!response.ok) throw new Error(`Hugging Face returned HTTP ${response.status}.`)
    const bodyText = await response.text()
    return {
      status: response.status,
      ok: response.ok,
      headers: response.headers,
      text: async () => bodyText,
      json: async () => JSON.parse(bodyText),
    }
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error('The model catalog request timed out. Check your connection and try again.')
    if (/fetch failed|ENOTFOUND|EAI_AGAIN|network/i.test(String(error?.message))) {
      throw new Error('The model catalog is unreachable. Check your connection or disable catalog networking in Privacy settings.')
    }
    throw error
  } finally {
    clearTimeout(timer)
  }
}

function licenseFrom(repo) {
  const cardLicense = repo.cardData?.license
  if (typeof cardLicense === 'string') return cardLicense
  if (Array.isArray(cardLicense)) return cardLicense[0] || null
  const tag = (repo.tags || []).find((t) => String(t).startsWith('license:'))
  return tag ? tag.split(':').slice(1).join(':') : null
}

function parameterCount(repo) {
  if (Number.isFinite(repo.safetensors?.total)) return repo.safetensors.total
  if (repo.cardData?.['parameter_count']) {
    const count = Number(repo.cardData['parameter_count'])
    if (Number.isFinite(count)) return count
  }
  return parametersFromName(repo.id || repo.modelId)
}

function parametersFromName(id) {
  const name = String(id || '').split('/').slice(1).join('/')
  let largest = 0
  for (const match of name.matchAll(/(?:^|[^a-z0-9.])(\d+(?:\.\d+)?)\s*b(?:[^a-z0-9]|$)/gi)) {
    const value = Number(match[1]) * 1e9
    if (Number.isFinite(value) && value > largest) largest = value
  }
  return largest || null
}

function normalizeModel(repo) {
  const id = repo.id || repo.modelId
  if (!id) return null
  const tags = Array.isArray(repo.tags) ? repo.tags : []
  return {
    id,
    name: id.split('/').slice(1).join('/') || id,
    author: id.split('/')[0] || repo.author || 'unknown',
    downloads: Number(repo.downloads) || 0,
    likes: Number(repo.likes) || 0,
    updated: repo.lastModified || repo.last_modified || null,
    createdAt: repo.createdAt || null,
    pipeline: repo.pipeline_tag || null,
    library: repo.library_name || null,
    license: licenseFrom(repo),
    gated: Boolean(repo.gated),
    private: Boolean(repo.private),
    tags: tags.filter((tag) => !String(tag).startsWith('license:') && tag !== 'gguf').slice(0, 8),
    parameters: parameterCount(repo),
    architecture: Array.isArray(repo.config?.architectures) ? repo.config.architectures[0] : null,
    formats: tags.filter((tag) => /gguf|safetensors|onnx/i.test(tag)),
  }
}

export async function searchCatalog({ query = '', category = 'all', sort = 'downloads', cursor = null, limit = 24 } = {}) {
  networkAllowed()
  const safeLimit = Math.max(1, Math.min(48, Number(limit) || 24))
  let url
  if (cursor) {
    let next
    try {
      next = new URL(cursor)
    } catch {
      throw new Error('Invalid catalog cursor.')
    }
    if (next.hostname !== 'huggingface.co') throw new Error('Invalid catalog cursor host.')
    url = next
  } else {
    url = new URL(`${API}/models`)
    if (query.trim()) url.searchParams.set('search', query.trim())
    url.searchParams.set('filter', 'gguf')
    const pipeline = CATEGORY_MAP[category] ?? null
    if (pipeline) url.searchParams.set('pipeline_tag', pipeline)
    if (category === 'coding' && !query.trim()) url.searchParams.set('search', 'coder')
    const sortMap = { downloads: 'downloads', likes: 'likes', recent: 'lastModified', trending: 'trendingScore' }
    url.searchParams.set('sort', sortMap[sort] || 'downloads')
    url.searchParams.set('direction', '-1')
    url.searchParams.set('limit', String(safeLimit))
    url.searchParams.set('full', 'true')
    url.searchParams.set('config', 'true')
  }
  const key = url.toString()
  const cached = cacheGet(searchCache, key)
  if (cached) return cached
  const response = await hfFetch(key)
  const body = await response.json().catch(() => [])
  const items = (Array.isArray(body) ? body : [])
    .map(normalizeModel)
    .filter((item) => item && !item.gated && !item.private)
  let nextCursor = null
  const link = response.headers?.get('link') || ''
  const match = link.match(/<([^>]+)>;\s*rel="next"/i)
  if (match) {
    try {
      const next = new URL(match[1])
      if (next.hostname === 'huggingface.co') nextCursor = next.toString()
    } catch {
      nextCursor = null
    }
  }
  const result = {
    items,
    nextCursor,
    query,
    category,
    sort,
    fetchedAt: new Date().toISOString(),
    offline: false,
  }
  cacheSet(searchCache, key, result)
  return result
}

function parseQuant(name) {
  const match = name.match(/(IQ\d[A-Z0-9_]*(?:_[A-Z0-9]+)*|Q\d[A-Z0-9_]*(?:_[A-Z0-9]+)*|BF16|FP16|F16|F32|FP32|MXFP4)/i)
  return match ? match[1].toUpperCase() : null
}

const NON_MODEL_FILE = /(?:^|[-_.])(draft|imatrix|mmproj|projector|adapter|lora|embedding|vae|clip|encoder|controlnet)(?:[-_.]|$)/i

function groupGgufFiles(entries) {
  const groups = new Map()
  for (const entry of entries) {
    if (/mmproj/i.test(entry.path)) {
      const size = Number(entry.lfs?.size ?? entry.size ?? 0)
      groups.set(entry.path, {
        id: entry.path,
        filename: entry.path,
        label: entry.path.split('/').pop(),
        split: false,
        parts: [entry.path],
        partSizes: { [entry.path]: size },
        partOids: { [entry.path]: entry.lfs?.oid || null },
        sizeBytes: size,
        sha256: entry.lfs?.oid || undefined,
        projector: true,
      })
      continue
    }
    if (NON_MODEL_FILE.test(entry.path)) continue
    const match = entry.path.match(/^(.*)-(\d{5})-of-(\d{5})\.gguf$/i)
    if (match) {
      const base = match[1]
      const total = Number(match[3])
      const key = `split:${base}:${total}`
      const size = Number(entry.lfs?.size ?? entry.size ?? 0)
      if (!groups.has(key)) {
        groups.set(key, {
          id: key,
          filename: `${base}.gguf`,
          label: base.split('/').pop(),
          split: true,
          parts: [],
          partSizes: {},
          partOids: {},
          sizeBytes: 0,
          totalParts: total,
        })
      }
      const group = groups.get(key)
      group.parts.push(entry.path)
      group.partSizes[entry.path] = size
      group.partOids[entry.path] = entry.lfs?.oid || null
      group.sizeBytes += size
    } else if (/\.gguf$/i.test(entry.path)) {
      const size = Number(entry.lfs?.size ?? entry.size ?? 0)
      groups.set(entry.path, {
        id: entry.path,
        filename: entry.path,
        label: entry.path.split('/').pop(),
        split: false,
        parts: [entry.path],
        partSizes: { [entry.path]: size },
        partOids: { [entry.path]: entry.lfs?.oid || null },
        sizeBytes: size,
        sha256: entry.lfs?.oid || undefined,
      })
    }
  }
  return [...groups.values()]
    .map((file) => ({
      ...file,
      quantization: parseQuant(file.filename),
    }))
    .sort((a, b) => a.sizeBytes - b.sizeBytes)
}

async function fetchReadme(id, token) {
  try {
    const response = await hfFetch(`https://huggingface.co/${id}/raw/main/README.md`, { token, timeout: 12_000 })
    const text = await response.text()
    return text.slice(0, 200_000)
  } catch (error) {
    if (/Authentication required|gated/i.test(error.message)) throw error
    return null
  }
}

function compatibilityFor(file, hardware) {
  return estimateFit(file.sizeBytes, {
    totalRam: hardware.memory?.totalBytes || 0,
    gpus: (hardware.gpus || []).map((gpu) => ({
      name: gpu.name,
      vramTotalBytes: gpu.vramTotalBytes || 0,
      vramUsedBytes: gpu.vramUsedBytes ?? 0,
    })),
  })
}

export async function catalogModelDetail(repoId) {
  networkAllowed()
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repoId)) throw new Error('Invalid model identifier.')
  const token = getSecret('hfToken')
  const key = `${repoId}:${hasSecret('hfToken') ? 'auth' : 'anon'}`
  const cached = cacheGet(detailCache, key)
  if (cached) return cached
  const infoResponse = await hfFetch(`${API}/models/${repoId}?blobs=true`, { token })
  const info = await infoResponse.json()
  let tree = []
  try {
    const treeResponse = await hfFetch(`${API}/models/${repoId}/tree/main?recursive=true`, { token })
    const treeBody = await treeResponse.json().catch(() => [])
    tree = Array.isArray(treeBody) ? treeBody : []
  } catch (error) {
    if (/Authentication required|gated/i.test(error.message)) {
      throw error
    }
  }
  const entries = tree.filter((entry) => entry.type === 'file')
  const normalized = normalizeModel(info) || { id: repoId, name: repoId, author: repoId.split('/')[0] }
  normalized.description = typeof info.cardData?.short_description === 'string' ? info.cardData.short_description : null
  normalized.baseModel = info.cardData?.base_model || info.cardData?.base_model_relation || null
  normalized.siblingsCount = entries.length
  normalized.siblings = (info.siblings || []).map((entry) => ({
    name: entry.rfilename,
    sizeBytes: Number(entry.lfs?.size ?? entry.size ?? 0) || null,
  }))
  const ggufFiles = groupGgufFiles(entries)
  const readme = await fetchReadme(repoId, token)
  const hardware = await hardwareSnapshot()
  const files = ggufFiles.map((file) => ({ ...file, compatibility: compatibilityFor(file, hardware) }))
  const allSizes = entries.map((e) => Number(e.lfs?.size ?? e.size ?? 0)).filter(Boolean)
  const result = {
    ...normalized,
    repoId,
    gated: info.gated || false,
    private: info.private || false,
    disabled: info.disabled || false,
    downloadsAllTime: Number(info.downloads) || 0,
    files,
    hasModelCard: Boolean(readme),
    readme,
    totalRepoBytes: allSizes.reduce((a, b) => a + b, 0),
    authRequired: Boolean(info.gated) && !token,
    hasToken: Boolean(token),
    hardware: {
      ramBytes: hardware.memory?.totalBytes || 0,
      gpus: (hardware.gpus || []).map((gpu) => ({ name: gpu.name, vramTotalBytes: gpu.vramTotalBytes })),
    },
    fetchedAt: new Date().toISOString(),
  }
  cacheSet(detailCache, key, result)
  return result
}

const QUANT_PREFERENCE = [
  'Q4_K_M', 'Q8_0', 'Q6_K', 'Q5_K_M', 'Q5_K_S', 'Q4_K_S', 'Q4_K', 'Q4_1', 'Q4_0',
  'Q3_K_M', 'Q3_K_L', 'Q3_K_S', 'IQ4_XS', 'IQ4_NL', 'IQ3_XXS', 'IQ3_XS', 'Q2_K', 'IQ2_XXS', 'IQ1_S',
]

function quantRank(file) {
  const index = QUANT_PREFERENCE.indexOf(String(file.quantization || '').toUpperCase())
  return index < 0 ? QUANT_PREFERENCE.length : index
}

export async function resolveRepoDownload(repoId) {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repoId)) throw new Error('Invalid model identifier.')
  const detail = await catalogModelDetail(repoId)
  const mains = detail.files.filter((file) => !file.projector && file.parts?.length)
  if (!mains.length) {
    throw new Error('This repository does not expose a GGUF weight file through the catalog. It may be a source or adapter repository.')
  }
  const main = [...mains].sort((a, b) =>
    quantRank(a) - quantRank(b)
    || Number(a.compatibility?.status === 'insufficient') - Number(b.compatibility?.status === 'insufficient')
    || b.sizeBytes - a.sizeBytes,
  )[0]
  const chosen = [main, ...detail.files.filter((file) => file.projector)]
  const files = []
  for (const file of chosen) {
    for (const part of file.parts) {
      files.push({
        filename: part,
        sizeBytes: Number(file.partSizes?.[part] ?? (file.split ? 0 : file.sizeBytes)) || 0,
        sha256: file.partOids?.[part] || (file.split ? undefined : file.sha256),
      })
    }
  }
  return {
    repoId,
    gated: Boolean(detail.gated),
    files,
    totalBytes: chosen.reduce((sum, file) => sum + file.sizeBytes, 0),
    mainFilename: main.filename,
    quantization: main.quantization || null,
  }
}

export function downloadUrl(repoId, filename) {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repoId)) throw new Error('Invalid model identifier.')
  if (!filename || filename.includes('..') || filename.startsWith('/')) throw new Error('Invalid file path.')
  const path = filename.split('/').map((part) => encodeURIComponent(part)).join('/')
  return `https://huggingface.co/${repoId}/resolve/main/${path}?download=true`
}

export async function verifyHuggingFaceToken(token) {
  if (!token || typeof token !== 'string') throw new Error('An access token is required.')
  const response = await hfFetch(`${API}/whoami-v2`, { token, timeout: 12_000 })
  const body = await response.json().catch(() => ({}))
  return {
    valid: true,
    name: body.name || body.user?.name || null,
    type: body.type || null,
  }
}

export function catalogCategories() {
  return [
    { id: 'all', label: 'Chat' },
    { id: 'text', label: 'Language' },
    { id: 'coding', label: 'Coding' },
    { id: 'vision', label: 'Vision' },
  ]
}

export function clearCatalogCache() {
  searchCache.clear()
  detailCache.clear()
  recommendCache.clear()
}

const BAD_REPO_NAMES = /(^|[^a-z])(draft|drafts|speculat\w*|experimental|wip|broken|incomplete|do[-_ ]?not[-_ ]?use|test(ing)?|temp|temporary|merge[sd]?)([^a-z]|$)/i

const QUANT_QUALITY = {
  'Q8_0': 1.02,
  'Q6_K': 1.04,
  'Q5_K_M': 1.06,
  'Q5_K_S': 1.0,
  'Q4_K_M': 1.08,
  'Q4_K_S': 0.96,
  'Q4_1': 0.9,
  'Q4_0': 0.88,
}
const MIN_QUANT = 0.9

function familyKey(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[-_.]?(gguf|ggml)/g, '')
    .replace(/(iq|q)\d[a-z0-9_]*/g, '')
    .replace(/(bf16|fp16|f16|f32|fp32|mxfp4)/g, '')
    .replace(/[^a-z0-9]+/g, '')
}

function usableFiles(files, hardware) {
  const largest = new Map()
  for (const file of files) {
    if (file.projector) continue
    if (!file.quantization || file.sizeBytes < 200 * 1024 ** 2) continue
    if ((QUANT_QUALITY[file.quantization] ?? 0) < MIN_QUANT) continue
    const known = largest.get(file.quantization)
    if (!known || file.sizeBytes > known.sizeBytes) largest.set(file.quantization, file)
  }
  return [...largest.values()]
    .map((file) => ({ file, fit: compatibilityFor(file, hardware) }))
    .filter((entry) => entry.fit.status !== 'insufficient')
}

export async function recommendModel() {
  networkAllowed()
  const cached = cacheGet(recommendCache, 'recommend')
  if (cached) return cached

  const hardware = await hardwareSnapshot()
  const vram = Math.max(0, ...(hardware.gpus || []).map((gpu) => gpu.vramTotalBytes || 0))
  const ram = hardware.memory?.totalBytes || 0

  const url = new URL(`${API}/models`)
  url.searchParams.set('filter', 'gguf')
  url.searchParams.set('pipeline_tag', 'text-generation')
  url.searchParams.set('sort', 'downloads')
  url.searchParams.set('direction', '-1')
  url.searchParams.set('limit', '60')
  url.searchParams.set('full', 'true')
  const response = await hfFetch(url.toString())
  const body = await response.json().catch(() => [])
  const candidates = (Array.isArray(body) ? body : [])
    .map(normalizeModel)
    .filter((item) => item && !item.gated && !item.private && !BAD_REPO_NAMES.test(item.name))
    .slice(0, 24)

  const scored = []
  for (let waveStart = 0; waveStart < candidates.length; waveStart += 4) {
  await Promise.all(candidates.slice(waveStart, waveStart + 4).map(async (item) => {
    try {
      const treeResponse = await hfFetch(`${API}/models/${item.id}/tree/main?recursive=true`)
      const tree = await treeResponse.json().catch(() => [])
      const entries = (Array.isArray(tree) ? tree : []).filter((entry) => entry.type === 'file')
      const usable = usableFiles(groupGgufFiles(entries), hardware)
      if (!usable.length) return
      const params = item.parameters || parametersFromName(item.name) || 0
      const best = usable.reduce((winner, entry) => {
        const score = (params || 1) * (QUANT_QUALITY[entry.file.quantization] || 0)
        return score > winner.score ? { entry, score } : winner
      }, { entry: null, score: 0 })
      if (!best.entry) return
      scored.push({
        item,
        family: familyKey(item.name),
        file: best.entry.file,
        fit: best.entry.fit,
        memoryClass: best.entry.fit.status,
        params,
        score: best.score,
      })
    } catch {
    }
  }))
  }

  const families = new Map()
  for (const entry of scored) {
    const current = families.get(entry.family)
    if (!current || entry.score > current.score) families.set(entry.family, entry)
  }
  const classRank = { gpu: 0, hybrid: 1, cpu: 2 }
  const ranked = [...families.values()].sort((a, b) => b.score - a.score)
  const best = ranked.find((entry) => entry.memoryClass === 'gpu')
    || ranked.find((entry) => entry.memoryClass === 'cpu')
    || ranked[0]
    || null
  const bigger = best
    ? ranked.find((entry) => entry !== best
      && entry.params > best.params * 1.2
      && [0, 1].includes(classRank[entry.memoryClass])
      && entry.file.sizeBytes >= best.file.sizeBytes * 1.15) || null
    : null

  const publicEntry = (entry) => entry && ({
    repoId: entry.item.id,
    name: entry.item.name,
    author: entry.item.author,
    downloads: entry.item.downloads,
    parameters: entry.item.parameters,
    filename: entry.file.filename,
    label: entry.file.label,
    parts: entry.file.parts,
    split: entry.file.split,
    sizeBytes: entry.file.sizeBytes,
    quantization: entry.file.quantization,
    compatibility: entry.fit,
    memoryClass: entry.memoryClass,
  })

  const result = {
    best: publicEntry(best),
    bigger: publicEntry(bigger),
    machine: {
      vramBytes: vram || null,
      ramBytes: ram || null,
      gpuName: (hardware.gpus || [])[0]?.name || null,
    },
    scanned: candidates.length,
    fetchedAt: new Date().toISOString(),
  }
  if (result.best || result.bigger) cacheSet(recommendCache, 'recommend', result)
  return result
}
