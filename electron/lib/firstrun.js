// LOCY — this app was made by Abalayla (Ammar)
import path from 'node:path'
import fs from 'node:fs/promises'
import fsSync from 'node:fs'
import { app } from 'electron'
import { readSettings, updateSettings } from './store.js'

const BUNDLED_MODEL_FILE = 'layla-llm-silver-Q4_K_M.gguf'
const BUNDLED_PROJECTOR_FILE = 'mmproj-LFM3-VL-2B-Q8_0.gguf'
const BUNDLED_EMBEDDING_FILE = 'Qwen3-Embedding-0.6B-Q8_0.gguf'

async function sizeOf(file) {
  if (!file) return null
  try {
    return (await fs.stat(file)).size
  } catch {
    return null
  }
}

function bundledFilePath(file) {
  const roots = app.isPackaged
    ? [path.join(process.resourcesPath, 'models'), path.join(process.resourcesPath, 'bundled-model'), process.resourcesPath]
    : [path.join(app.getAppPath(), 'bundled-models'), path.join(app.getAppPath(), 'models'), path.join(app.getAppPath(), 'vendor', 'bundled-model')]
  for (const root of roots) {
    const candidate = path.join(root, file)
    try {
      if (requireExists(candidate)) return candidate
    } catch {
    }
  }
  return path.join(roots[0], file)
}

function requireExists(file) {
  try {
    return fsSync.existsSync(file)
  } catch {
    return false
  }
}

async function seedFile(target, source) {
  const sourceSize = await sizeOf(source)
  if (!sourceSize) return false
  if ((await sizeOf(target)) === sourceSize) return true
  await fs.mkdir(path.dirname(target), { recursive: true })
  try {
    await fs.rm(target, { force: true })
    await fs.link(source, target)
    if ((await sizeOf(target)) === sourceSize) return true
  } catch {
  }
  try {
    await fs.copyFile(source, target)
    return (await sizeOf(target)) === sourceSize
  } catch {
    return false
  }
}

async function seedModel(target) {
  return seedFile(target, bundledFilePath(BUNDLED_MODEL_FILE))
}

async function seedProjector(modelsDir) {
  return seedFile(path.join(modelsDir, BUNDLED_PROJECTOR_FILE), bundledFilePath(BUNDLED_PROJECTOR_FILE))
}

function isLaylaModel(file) {
  return /layla|lucy/i.test(path.basename(file || ''))
}

export async function ensureFirstRunModels() {
  const settings = readSettings()
  const modelsDir = settings.paths?.modelsDir
  if (!modelsDir) return { status: 'skipped', reason: 'no-models-dir' }
  const target = path.join(modelsDir, BUNDLED_MODEL_FILE)
  const seeded = await seedModel(target)
  const projectorSeeded = await seedProjector(modelsDir)
  const embeddingSeeded = await seedFile(
    path.join(modelsDir, BUNDLED_EMBEDDING_FILE),
    bundledFilePath(BUNDLED_EMBEDDING_FILE),
  )
  const current = settings.model?.lastModelPath
  const currentSize = await sizeOf(current)
  const active = settings.model?.activeModelId
  const activePath = active && !path.isAbsolute(active) ? path.join(modelsDir, path.basename(active)) : active
  const activeSize = await sizeOf(activePath)

  let selected = null
  if (activeSize && /layla-llm-silver/i.test(activePath || '')) selected = activePath
  else if (currentSize) {
    if (/layla-llm-silver/i.test(current)) selected = current
    else if (seeded && isLaylaModel(current)) selected = target
    else selected = current
  } else if (seeded) {
    selected = target
  }

  if (selected) {
    const patch = { lastModelPath: selected, lastModelSource: 'import' }
    if (settings.model?.activeProviderId === 'llamacpp' && active !== selected) {
      patch.activeModelId = selected
    }
    if (selected !== current || patch.activeModelId) updateSettings({ model: patch })
    return { status: 'ready', path: selected, projector: projectorSeeded, embedding: embeddingSeeded }
  }
  return { status: 'missing', path: null, projector: projectorSeeded, embedding: embeddingSeeded }
}
