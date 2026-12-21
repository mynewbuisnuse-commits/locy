// LOCY — this app was made by Abalayla (Ammar)
import fs from 'node:fs'
import path from 'node:path'
import { safeStorage } from 'electron'
import { filePath, ensureDir, defaultModelsDir, defaultDownloadsDir } from './paths.js'

const SETTINGS_FILE = 'settings.json'
const SECRETS_FILE = 'secrets.json'

const defaults = () => ({
  version: 6,
  onboardingDismissed: false,
  general: {
    startView: '/chat',
    restoreLastView: true,
    confirmOnQuit: false,
    lastView: '/chat',
  },
  appearance: {
    theme: 'graphite',
    mode: 'light',
    density: 'comfortable',
    accent: 'umber',
    motion: false,
  },
  locale: {
    uiLanguage: 'en',
    format: 'system',
    responseLanguage: 'auto',
    englishOnly: false,
  },
  paths: {
    modelsDir: defaultModelsDir(),
    downloadsDir: defaultDownloadsDir(),
    backupDir: filePath('backups'),
  },
  model: {
    activeProviderId: null,
    activeModelId: null,
    lastModelPath: null,
    temperature: 0.7,
    topP: 0.95,
    maxTokens: 2048,
    systemPrompt: '',
    scanDepth: 3,
    fileAccess: true,
  },
  hardware: {
    acceleration: 'auto',
    cpuThreads: 0,
    gpuLayers: 99,
    contextLength: 4096,
    autoTune: true,
    contextManual: false,
  },
  agent: {
    replyStyle: 'balanced',
    math: 'plain',
    rememberAboutYou: '',
    instructions: '',
  },
  connect: {
    origin: '',
    lastCode: '',
    lastPairedAt: null,
  },
  runtimes: {
    ollamaUrl: 'http://127.0.0.1:11434',
    llamaCppUrl: 'http://127.0.0.1:8080',
    llamaVisionUrl: 'http://127.0.0.1:8081',
    lmStudioUrl: 'http://127.0.0.1:1234',
    sttUrl: 'http://127.0.0.1:8000/v1/audio/transcriptions',
    ttsUrl: 'http://127.0.0.1:8000/v1/audio/speech',
    llamaServerPath: '',
    requestTimeoutSec: 240,
  },
  downloads: {
    maxConcurrent: 2,
    autoResume: true,
  },
  audio: {
    sttModel: 'whisper-1',
    ttsModel: 'tts-1',
    ttsVoice: 'alloy',
    language: 'auto',
  },
  privacy: {
    allowCatalogNetwork: true,
    storeHistory: true,
    logPrompts: false,
  },
  sync: {
    autoBackup: false,
  },
  advanced: {
    requestTimeout: 240,
    debugLogs: false,
    lastPath: '/',
    expertMode: false,
  },
})

function isObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
}

function merge(base, patch) {
  if (!isObject(patch)) return base
  const out = isObject(base) ? { ...base } : {}
  for (const [key, value] of Object.entries(patch)) {
    if (isObject(value) && isObject(out[key])) out[key] = merge(out[key], value)
    else out[key] = value
  }
  return out
}

let settingsCache = null

export function readSettings() {
  if (settingsCache) return settingsCache
  const base = defaults()
  try {
    const file = filePath(SETTINGS_FILE)
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
      const previousVersion = Number(parsed.version) || 1
      settingsCache = merge(base, parsed)
      if (previousVersion < 2) {
        settingsCache.version = 2
        settingsCache.appearance = {
          ...(isObject(settingsCache.appearance) ? settingsCache.appearance : {}),
          theme: 'graphite',
        }
        const general = isObject(settingsCache.general) ? settingsCache.general : {}
        settingsCache.general = {
          ...general,
          startView: general.startView === 'home' ? '/chat' : general.startView,
          lastView: general.lastView === 'home' ? '/chat' : general.lastView,
        }
        writeSettings(settingsCache)
      }
      if (previousVersion < 3) {
        settingsCache.version = 3
        writeSettings(settingsCache)
      }
      if (previousVersion < 5) {
        settingsCache.version = 5
        writeSettings(settingsCache)
      }
      if (previousVersion < 6) {
        settingsCache.version = 6
        if (isObject(settingsCache.appearance)) settingsCache.appearance.motion = false
        writeSettings(settingsCache)
      }
    } else {
      settingsCache = base
      writeSettings(settingsCache)
    }
  } catch (error) {
    console.error('Could not read settings:', error)
    settingsCache = base
  }
  return settingsCache
}

function writeSettings(settings) {
  const file = filePath(SETTINGS_FILE)
  ensureDir(path.dirname(file))
  const temp = `${file}.tmp`
  fs.writeFileSync(temp, JSON.stringify(settings, null, 2), 'utf8')
  fs.renameSync(temp, file)
}

function numeric(value) {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

export function updateSettings(patch) {
  const next = merge(readSettings(), patch)
  if (isObject(next.downloads)) {
    const maxConcurrent = numeric(next.downloads.maxConcurrent)
    if (maxConcurrent !== null) next.downloads.maxConcurrent = Math.max(1, Math.min(6, maxConcurrent || 2))
  }
  if (isObject(next.model)) {
    const maxTokens = numeric(next.model.maxTokens)
    if (maxTokens !== null) next.model.maxTokens = Math.max(128, Math.min(131072, maxTokens || 2048))
    const temperature = numeric(next.model.temperature)
    if (temperature !== null) next.model.temperature = Math.max(0, Math.min(2, temperature))
    const topP = numeric(next.model.topP)
    if (topP !== null) next.model.topP = Math.max(0.05, Math.min(1, topP))
  }
  settingsCache = next
  writeSettings(next)
  if (isObject(next.paths)) {
    for (const key of ['modelsDir', 'downloadsDir', 'backupDir']) {
      if (next.paths[key]) ensureDir(next.paths[key])
    }
  }
  return next
}

export function resetSettings() {
  settingsCache = defaults()
  writeSettings(settingsCache)
  return settingsCache
}

function readSecrets() {
  try {
    const raw = fs.readFileSync(filePath(SECRETS_FILE), 'utf8')
    return JSON.parse(raw)
  } catch {
    return {}
  }
}

function writeSecrets(secrets) {
  const file = filePath(SECRETS_FILE)
  ensureDir(path.dirname(file))
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(secrets), 'utf8')
  fs.renameSync(`${file}.tmp`, file)
}

export function setSecret(key, value) {
  const secrets = readSecrets()
  if (!value) {
    delete secrets[key]
    writeSecrets(secrets)
    return { stored: false, encrypted: false }
  }
  let encrypted = false
  let payload = value
  try {
    if (safeStorage.isEncryptionAvailable()) {
      payload = safeStorage.encryptString(value).toString('base64')
      encrypted = true
    }
  } catch {
    encrypted = false
  }
  secrets[key] = { value: payload, encrypted }
  writeSecrets(secrets)
  return { stored: true, encrypted }
}

export function getSecret(key) {
  const entry = readSecrets()[key]
  if (!entry) return null
  try {
    if (entry.encrypted && safeStorage.isEncryptionAvailable()) {
      return safeStorage.decryptString(Buffer.from(entry.value, 'base64'))
    }
    return entry.value
  } catch {
    return null
  }
}

export function hasSecret(key) {
  return Boolean(readSecrets()[key])
}

export function secretsEncryptionAvailable() {
  try {
    return safeStorage.isEncryptionAvailable()
  } catch {
    return false
  }
}
