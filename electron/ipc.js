// LOCY — this app was made by Abalayla (Ammar)
import { ipcMain, app, clipboard, shell, BrowserWindow, nativeTheme } from 'electron'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'
import { readSettings, updateSettings, resetSettings, setSecret, hasSecret, secretsEncryptionAvailable } from './lib/store.js'
import { hardwareSnapshot } from './lib/hardware.js'
import { probeRuntimes, getRuntimeLogs, clearRuntimeLogs, addLog, installRuntime, startOllama, stopOllama, launchLlamaModel, unloadLlamaModel, unloadVisionLlamaModel, isVisionModelPath, planModelLaunch, runtimeConfigs, invalidateRuntimeCache, killManagedProcesses, runtimeEvents, activeLocalLlama } from './lib/runtimes.js';
import { listModels, importModels, deleteModel, storageUsage, invalidateModels, modelEvents, inspectModelFile } from './lib/models.js'
import { downloads, downloadEvents } from './lib/downloads.js'
import { searchCatalog, catalogModelDetail, catalogCategories, verifyHuggingFaceToken, downloadUrl, clearCatalogCache, recommendModel, resolveRepoDownload } from './lib/catalog.js'
import {
  listConversations, searchConversations, getConversation, createConversation, saveConversation,
  renameConversation, deleteConversation, clearConversations,
} from './lib/conversations.js'
import { startInference, stopInference, completeText, readInferenceJournal, ackInferenceJournal } from './lib/inference.js'
import { audioStatus, transcribeAudio, synthesizeSpeech, audioHistory, deleteAudioItem, saveAudioAs, audioEvents } from './lib/audio.js'
import {
  pickAttachments, ingestDroppedFiles, pickImage, saveRecording, pickAudioFile, saveTextFile, saveImageAs,
  copyImage, chooseDirectory, chooseModelFiles, openProject, readProjectFile, saveProjectFile,
  openDataFolder, copyText, localFileUrl,
} from './lib/files.js'
import { exportBackup, importBackup, backupList, autoBackup } from './lib/backup.js'
import {
  listSources, getSource, getSourcePage, ingestSource, deleteSource, updatePageText, reindex,
  ocrSource, cancelOcr, pagesNeedingOcr, ocrEngineStatus,
} from './lib/sources.js'
import { searchSources } from './lib/reader-store.js'
import { stopLocalEmbedding, configureLocalEmbed } from './lib/embed-local.js'
import { startStudyLock, stopStudyLock, resumeStudyLock } from './lib/study-lock.js'
import { planTurn, runJob, cancelReaderJob, checkAnswer, focusFor, deskFor } from './lib/reader.js'
import { ensureSessionFolder, listSessionFolders, openSessionFolder, sanitizeName } from './lib/session-folders.js'
import { writePdf } from './lib/pdf-export.js'
import { filePath } from './lib/paths.js'
import { initReminders, reminderPermission, scheduleReminders } from './lib/reminders.js'
import { checkForUpdateNow, installUpdate } from './lib/update.js'

const trustedWindows = new Set()
let mainWindow = null
let trusted = null

export function setIpcWindow(window) {
  mainWindow = window
  if (window && !window.isDestroyed()) trustedWindows.add(window.webContents)
}

export function registerWindow(window) {
  if (window && !window.isDestroyed()) trustedWindows.add(window.webContents)
}

function ensureTrusted(event) {
  if (!trustedWindows.has(event.sender)) {
    throw new Error('Unauthorized renderer.')
  }
}

function publicSettings() {
  return readSettings()
}

function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    ensureTrusted(event)
    return await fn(...args, event)
  })
}

export function broadcast(channel, payload) {
  for (const contents of trustedWindows) {
    if (contents.isDestroyed()) continue
    try {
      contents.send('locy:event', { channel, payload, at: Date.now() })
    } catch {
    }
  }
}

export function registerIpc() {
  initReminders(() => mainWindow)
  handle('update:check', async () => checkForUpdateNow())
  handle('update:install', async (url) => installUpdate(url))
  handle('system:info', async () => ({
    appVersion: app.getVersion(),
    name: app.getName(),
    platform: process.platform,
    arch: process.arch,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    dataPath: filePath(),
    isPackaged: app.isPackaged,
    encryptionAvailable: secretsEncryptionAvailable(),
  }))
  handle('models:storageAccess', async () => ({
    sdk: 0,
    allFiles: true,
    path: readSettings().paths.modelsDir,
  }))
  handle('models:requestAccess', async () => ({ started: false }))
  handle('system:diagnostics', async () => {
    const settings = readSettings()
    return {
      platform: `Windows ${os.release()}`,
      arch: process.arch,
      appVersion: app.getVersion(),
      isPackaged: app.isPackaged,
      dataPath: filePath(),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
      memoryTotalBytes: os.totalmem(),
      memoryFreeBytes: os.freemem(),
      modelsDir: settings.paths.modelsDir,
      lastModelPath: settings.model.lastModelPath,
      contextLength: settings.hardware.contextLength,
      temperature: settings.model.temperature,
      maxTokens: settings.model.maxTokens,
    }
  })
  handle('system:openExternal', async (url) => {
    let parsed
    try {
      parsed = new URL(String(url))
    } catch {
      throw new Error('Invalid link.')
    }
    if (!['https:', 'http:'].includes(parsed.protocol)) throw new Error('Only web links can be opened.')
    await shell.openExternal(parsed.toString())
    return { opened: true }
  })
  handle('reminders:permission', async () => reminderPermission())
  handle('reminders:requestPermission', async () => reminderPermission())
  handle('reminders:schedule', async (items) => scheduleReminders(items))
  handle('system:copy', async (text) => {
    clipboard.writeText(String(text || ''))
    return { copied: true }
  })
  handle('system:minimize', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender) || mainWindow
    win?.minimize()
    return true
  })
  handle('system:toggleMaximize', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender) || mainWindow
    if (!win) return false
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
    return win.isMaximized()
  })
  handle('system:close', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender) || mainWindow
    win?.close()
    return true
  })
  handle('system:toggleDevTools', async () => {
    mainWindow?.webContents.toggleDevTools()
    return true
  })
  handle('system:openDataFolder', async (which) => openDataFolder(which))
  handle('system:theme', async (payload) => {
    const input = payload && typeof payload === 'object' ? payload : {}
    let source = null
    if (input.theme !== undefined && input.theme !== null) {
      const value = String(input.theme).toLowerCase()
      if (!['system', 'light', 'dark'].includes(value)) throw new Error('Unknown theme.')
      source = value
    } else if (typeof input.dark === 'boolean') {
      source = input.dark ? 'dark' : 'light'
    }
    if (!source) throw new Error('A theme of system, light or dark is required.')
    nativeTheme.themeSource = source
    return {
      themeSource: nativeTheme.themeSource,
      dark: nativeTheme.shouldUseDarkColors,
      background: typeof input.background === 'string' ? input.background : null,
    }
  })
  handle('lock:start', async (payload, event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    return startStudyLock(win, Number(payload?.minutes))
  })
  handle('lock:stop', async () => stopStudyLock())
  handle('lock:status', async (event) => resumeStudyLock(BrowserWindow.fromWebContents(event.sender)))

  handle('settings:get', async () => publicSettings())
  handle('settings:update', async (patch) => {
    const before = readSettings()
    const after = updateSettings(patch || {})
    const servicesChanged = JSON.stringify(before.runtimes) !== JSON.stringify(after.runtimes)
    const modelsChanged = before.paths?.modelsDir !== after.paths?.modelsDir
    if (servicesChanged) invalidateRuntimeCache()
    if (modelsChanged) {
      invalidateModels()
      broadcast('models:changed', {})
    }
    if (before.paths?.modelsDir !== after.paths?.modelsDir || before.runtimes?.llamaServerPath !== after.runtimes?.llamaServerPath) {
      configureLocalEmbed({
        modelsDir: after.paths?.modelsDir,
        executable: after.runtimes?.llamaServerPath,
      })
    }
    if (before.privacy?.allowCatalogNetwork !== after.privacy?.allowCatalogNetwork) clearCatalogCache()
    broadcast('settings:changed', after)
    return after
  })
  handle('settings:reset', async () => {
    const settings = resetSettings()
    invalidateRuntimeCache()
    invalidateModels()
    clearCatalogCache()
    configureLocalEmbed({
      modelsDir: settings.paths?.modelsDir,
      executable: settings.runtimes?.llamaServerPath,
    })
    broadcast('settings:changed', settings)
    return settings
  })
  handle('secrets:status', async () => ({
    hfToken: hasSecret('hfToken'),
    encryptionAvailable: secretsEncryptionAvailable(),
  }))
  handle('secrets:set', async ({ key, value } = {}) => {
    if (key !== 'hfToken') throw new Error('Unknown secret.')
    if (typeof value !== 'string') throw new Error('Invalid secret value.')
    const trimmed = value.trim()
    const result = setSecret('hfToken', trimmed)
    clearCatalogCache()
    return result
  })
  handle('secrets:clear', async (key) => {
    if (key !== 'hfToken') throw new Error('Unknown secret.')
    const result = setSecret('hfToken', null)
    clearCatalogCache()
    return result
  })

  handle('hardware:snapshot', async () => hardwareSnapshot())
  handle('hardware:storage', async () => storageUsage())

  handle('runtime:status', async (options) => probeRuntimes({ force: Boolean(options?.force) }))
  handle('runtime:logs', async () => getRuntimeLogs())
  handle('runtime:clearLogs', async () => {
    clearRuntimeLogs()
    return { cleared: true }
  })
  handle('runtime:openDocs', async (runtimeId) => {
    const runtime = runtimeConfigs().find((r) => r.id === runtimeId)
    if (!runtime?.docsUrl) throw new Error('No documentation link is available.')
    await shell.openExternal(runtime.docsUrl)
    return { opened: true }
  })
  handle('runtime:start', async (runtimeId) => {
    if (runtimeId === 'ollama') {
      const result = await startOllama()
      broadcast('runtime:changed', {})
      return result
    }
    if (runtimeId === 'llamacpp') {
      const detected = await probeRuntimes({ force: true })
      if (!detected.runtimes.find((r) => r.id === 'llamacpp')?.canStart) throw new Error('Configure the llama-server executable first.')
      throw new Error('Choose a model in My Models and select Load to start llama.cpp.')
    }
    throw new Error('LOCY can only start the Ollama and llama.cpp runtimes directly.')
  })
  handle('runtime:stop', async (runtimeId) => {
    if (runtimeId === 'ollama') return await stopOllama()
    if (runtimeId === 'llamacpp') return await unloadLlamaModel()
    throw new Error('This runtime is managed outside LOCY.')
  })
  handle('runtime:install', async (runtimeId) => {
    if (runtimeId !== 'ollama') throw new Error('Automatic installation is available for Ollama. Open the official download page for other runtimes.')
    installRuntime(runtimeId).catch((error) => { addLog('ollama', 'error', String(error?.message || error)) })
    return { started: true }
  })

  handle('models:list', async (options) => listModels({ force: Boolean(options?.force), fast: Boolean(options?.fast) }))
  handle('models:import', async (files) => {
    let source = Array.isArray(files) && files.length ? files : null
    if (!source) source = await chooseModelFiles()
    if (!source?.length) return { canceled: true, results: [] }
    const results = await importModels(source)
    broadcast('models:changed', {})
    return { canceled: false, results }
  })
  handle('models:delete', async (file) => {
    const result = await deleteModel(file)
    broadcast('models:changed', {})
    return result
  })
  handle('models:load', async (payload) => {
    const target = String(payload?.path || '')
    const running = activeLocalLlama()
    if (running?.modelPath && path.resolve(running.modelPath) !== path.resolve(target)) {
      await unloadLlamaModel()
      broadcast('models:changed', {})
    }
    const header = await inspectModelFile(payload.path).catch(() => null)
    if (header?.truncated) throw new Error('This model file is incomplete - its download stopped before the weights were all written. Download it again.')
    const result = await launchLlamaModel(payload.path, { contextLength: payload.contextLength, header })
    updateSettings({ model: { lastModelPath: result.modelPath } })
    broadcast('models:changed', {})
    return result
  })
  handle('models:plan', async (payload) => {
    const target = String(payload?.path || '')
    const header = await inspectModelFile(target).catch(() => null)
    return planModelLaunch(target, header)
  })
  handle('models:unload', async (payload) => {
    const target = payload && typeof payload === 'object' ? String(payload.path || '') : ''
    if (isVisionModelPath(target)) {
      const visionResult = await unloadVisionLlamaModel()
      broadcast('models:changed', {})
      return visionResult
    }
    const result = await unloadLlamaModel()
    updateSettings({ model: { lastModelPath: null } })
    broadcast('models:changed', {})
    return result
  })
  handle('models:storage', async () => storageUsage())
  handle('models:reveal', async (target) => {
    shell.showItemInFolder(path.resolve(target))
    return { revealed: true }
  })
  handle('models:fileUrl', async (target) => ({ url: localFileUrl(target) }))

  handle('catalog:search', async (options) => searchCatalog(options || {}))
  handle('catalog:detail', async (repoId) => catalogModelDetail(repoId))
  handle('catalog:categories', async () => catalogCategories())
  handle('catalog:recommend', async () => recommendModel())
  handle('catalog:verifyToken', async (token) => verifyHuggingFaceToken(token))
  handle('catalog:download', async (payload) => {
    const { repoId, files, gated } = payload || {}
    if (!Array.isArray(files) || !files.length) throw new Error('Choose a model file to download.')
    if (gated && !hasSecret('hfToken')) throw new Error('This repository is gated. Add a Hugging Face access token in Settings → Privacy & data first.')
    const settings = readSettings()
    const queued = []
    for (const file of files.slice(0, 32)) {
      const filename = file.filename || file.name
      const url = file?.url || downloadUrl(repoId, filename)
      const item = await downloads.enqueue({
        url,
        filename: path.basename(filename),
        destinationDir: settings.paths.modelsDir,
        repoId,
        kind: 'model',
        gated: Boolean(gated),
        sizeBytes: Number(file.sizeBytes) || 0,
        sha256: file.sha256 || file.expectedSha256 || null,
      })
      if (item) queued.push(item)
    }
    return { queued }
  })

  handle('catalog:downloadRepo', async (payload) => {
    const repoId = String(payload?.repoId || '')
    const resolved = await resolveRepoDownload(repoId)
    if (resolved.gated && !hasSecret('hfToken')) throw new Error('This repository is gated. Add a Hugging Face access token in Settings → Privacy & data first.')
    const settings = readSettings()
    const queued = []
    for (const file of resolved.files.slice(0, 32)) {
      const item = await downloads.enqueue({
        url: downloadUrl(repoId, file.filename),
        filename: path.basename(file.filename),
        destinationDir: settings.paths.modelsDir,
        repoId,
        kind: 'model',
        gated: resolved.gated,
        sizeBytes: Number(file.sizeBytes) || 0,
        sha256: file.sha256 || file.expectedSha256 || null,
      })
      if (item) queued.push(item)
    }
    return {
      queued,
      resolved: {
        repoId: resolved.repoId,
        files: resolved.files.map((file) => file.filename),
        totalBytes: resolved.totalBytes,
      },
    }
  })

  handle('downloads:list', async () => downloads.list())
  handle('downloads:pause', async (id) => downloads.pause(id))
  handle('downloads:resume', async (id) => downloads.resume(id))
  handle('downloads:cancel', async (id) => downloads.cancel(id))
  handle('downloads:remove', async (id) => downloads.remove(id))
  handle('downloads:pauseAll', async () => downloads.pauseAll())
  handle('downloads:resumeAll', async () => downloads.resumeAll())
  handle('downloads:clearCompleted', async () => downloads.clearCompleted())

  handle('conversations:list', async () => listConversations())
  handle('conversations:search', async (query) => searchConversations(query))
  handle('conversations:get', async (id) => getConversation(id))
  handle('conversations:create', async (input) => {
    if (!readSettings().privacy.storeHistory) {
      return {
        id: crypto.randomUUID(),
        title: input?.title || 'New conversation',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        kind: input?.kind || 'chat',
        providerId: input?.providerId || null,
        modelId: input?.modelId || null,
        projectPath: input?.projectPath || null,
        systemPrompt: input?.systemPrompt || '',
        messages: [],
        ephemeral: true,
      }
    }
    return await createConversation(input || {})
  })
  handle('conversations:save', async (conversation) => {
    if (!readSettings().privacy.storeHistory) {
      return { id: conversation?.id, stored: false, updatedAt: new Date().toISOString(), title: conversation?.title, messageCount: conversation?.messages?.length || 0, kind: conversation?.kind || 'chat' }
    }
    const summary = await saveConversation(conversation)
    broadcast('conversations:changed', {})
    return summary
  })
  handle('conversations:rename', async ({ id, title } = {}) => {
    const summary = await renameConversation(id, title)
    broadcast('conversations:changed', {})
    return summary
  })
  handle('conversations:delete', async (id) => {
    const result = await deleteConversation(id)
    broadcast('conversations:changed', {})
    return result
  })
  handle('conversations:clear', async () => {
    const result = await clearConversations()
    broadcast('conversations:changed', {})
    return result
  })

  handle('inference:start', async (payload, event) => startInference(event.sender, payload))
  handle('inference:stop', async (payload) => {
    const requestId = typeof payload === 'string' ? payload : String(payload?.requestId || '')
    const timeout = Boolean(payload && typeof payload === 'object' && payload.timeout)
    return stopInference(requestId, { timeout })
  })
  handle('inference:complete', async (payload) => ({ text: await completeText(payload || {}) }))
  handle('inference:journal', async () => readInferenceJournal())
  handle('inference:journalAck', async (requestId) => ackInferenceJournal(
    typeof requestId === 'string' ? requestId : requestId?.requestId,
  ))

  handle('sources:list', async () => listSources())
  handle('sources:get', async (id, options) => {
    const record = await getSource(id, options || {})
    if (!record) return null
    return { ...record, pages: record.pages || [], toc: record.toc || [], chunks: record.chunks || [] }
  })
  handle('sources:getPage', async (id, pageNumber) => getSourcePage(id, pageNumber))
  handle('sources:pick', async () => {
    const { chooseSourceFiles } = await import('./lib/files.js')
    const picked = await chooseSourceFiles()
    if (!picked.length) return { canceled: true, sources: [] }
    const results = []
    for (const file of picked) {
      try {
        const result = await ingestSource(file, { onProgress: (p) => broadcast('sources:event', p.phase === 'ocr' ? { type: 'ocr', ...p } : { type: 'progress', ...p }) })
        results.push({ ok: true, ...result })
      } catch (error) {
        results.push({ ok: false, file, error: String(error?.message || error) })
      }
    }
    broadcast('sources:changed', {})
    broadcast('sources:event', { type: 'idle' })
    return { canceled: false, sources: results }
  })
  handle('sources:delete', async (id) => { const r = await deleteSource(id); broadcast('sources:changed', {}); return r })
  handle('sources:ingest', async (paths) => {
    const list = Array.isArray(paths) ? paths : [paths].filter(Boolean)
    const results = []
    for (const file of list) {
      try {
        const result = await ingestSource(file, { onProgress: (p) => broadcast('sources:event', p.phase === 'ocr' ? { type: 'ocr', ...p } : { type: 'progress', ...p }) })
        results.push({ ok: true, ...result })
      } catch (error) {
        results.push({ ok: false, file, error: String(error?.message || error) })
      }
    }
    broadcast('sources:changed', {})
    return { results }
  })
  handle('sources:updatePage', async ({ id, pageNumber, text } = {}) => {
    const page = await updatePageText(id, Number(pageNumber), text)
    broadcast('sources:changed', {})
    return page
  })
  handle('sources:reindex', async (id) => { const r = await reindex(id); broadcast('sources:changed', {}); return r })
  handle('sources:search', async ({ ids, query, perSource } = {}) => searchSources(ids, query, perSource))
  handle('sources:pagesNeedingOcr', async (id) => pagesNeedingOcr(id))
  handle('sources:ocr', async (id) => {
    const result = await ocrSource(id, {
      priority: true,
      onProgress: (progress) => broadcast('sources:event', { type: 'ocr', ...progress }),
    })
    broadcast('sources:changed', {})
    return result
  })
  handle('sources:cancelOcr', async (id) => { cancelOcr(id); return { canceled: true } })
  handle('sources:ocrStatus', async () => ocrEngineStatus())

  handle('reader:plan', async (payload) => planTurn(payload || {}))
  handle('reader:job', async (payload, event) => {
    const requestId = String(payload?.requestId || crypto.randomUUID())
    const send = (progress) => {
      try { event.sender.send('reader:event', { requestId, ...progress }) } catch {  }
    }
    const result = await runJob({ ...payload, requestId }, send)
    if (Array.isArray(result?.citations) && result.citations.length && typeof result.citations[0] === 'number') {
      const fallbackSourceId = String(payload?.focus?.sourceId || payload?.sourceIds?.[0] || '')
      result.citations = result.citations.map((page) => ({ sourceId: fallbackSourceId, page: Number(page) })).filter((ref) => ref.page > 0)
    }
    return { requestId, ...result }
  })
  handle('reader:cancel', async (requestId) => cancelReaderJob(requestId))
  handle('reader:check', async (payload) => checkAnswer(payload || {}))
  handle('reader:focus', async (payload) => focusFor(payload || {}))
  handle('reader:desk', async (payload) => deskFor(payload || {}))

  handle('sessions:ensureFolder', async ({ id, title, tag } = {}) => ({ folder: await ensureSessionFolder({ id, title, tag }) }))
  handle('sessions:listFolders', async () => listSessionFolders())
  handle('sessions:openFolder', async (folder) => openSessionFolder(folder))
  handle('sessions:exportPdf', async ({ folder, filename, title, sections } = {}) => {
    if (!folder) throw new Error('This session has no folder yet.')
    const fs2 = await import('node:fs/promises')
    await fs2.mkdir(folder, { recursive: true })
    const target = path.join(folder, `${sanitizeName(filename || title || 'document')}.pdf`)
    return await writePdf(target, { title, sections: sections || [] })
  })

  handle('audio:status', async (options) => audioStatus({ force: Boolean(options?.force) }))
  handle('audio:history', async () => audioHistory())
  handle('audio:transcribe', async (payload) => transcribeAudio(payload || {}))
  handle('audio:speak', async (payload) => synthesizeSpeech(payload || {}))
  handle('audio:delete', async (id) => deleteAudioItem(id))
  handle('audio:saveAs', async ({ source, name } = {}) => saveAudioAs(source, name))
  handle('audio:pick', async () => pickAudioFile())
  handle('audio:saveRecording', async ({ bytes, mime } = {}) => saveRecording(Buffer.from(bytes), mime))

  handle('files:pickAttachments', async (options) => pickAttachments(options || {}))
  handle('files:ingestDropped', async (paths) => ingestDroppedFiles(paths))
  handle('files:pickImage', async (options) => pickImage(options || {}))
  handle('files:chooseDirectory', async (options) => chooseDirectory(options || {}))
  handle('files:saveText', async (options) => saveTextFile(options || {}))
  handle('files:saveImageAs', async (options) => saveImageAs(options?.source, options?.name))
  handle('files:copyImage', async (source) => copyImage(source))
  handle('files:openProject', async () => openProject())
  handle('files:readProjectFile', async ({ root, file } = {}) => readProjectFile(root, file))
  handle('files:saveProjectFile', async ({ root, file, content } = {}) => saveProjectFile(root, file, content))
  handle('files:openDataFolder', async (which) => openDataFolder(which))
  handle('files:copyText', async (text) => copyText(text))

  handle('backup:export', async () => exportBackup())
  handle('backup:import', async () => {
    const result = await importBackup()
    if (result.imported) {
      invalidateRuntimeCache()
      invalidateModels()
      clearCatalogCache()
      broadcast('settings:changed', readSettings())
      broadcast('conversations:changed', {})
    }
    return result
  })
  handle('backup:list', async () => backupList())
  handle('backup:auto', async () => autoBackup())
}

export function wireBroadcastEvents() {
  runtimeEvents.on('log', (entry) => broadcast('runtime:event', { type: 'log', entry }))
  runtimeEvents.on('install', (payload) => broadcast('runtime:event', { type: 'install', ...payload }))
  runtimeEvents.on('changed', () => {
    invalidateRuntimeCache()
    broadcast('runtime:event', { type: 'changed' })
  })
  runtimeEvents.on('model-loading', (payload) => broadcast('runtime:event', { type: 'model-loading', ...payload }))
  runtimeEvents.on('logs-cleared', () => broadcast('runtime:event', { type: 'logs-cleared' }))
  modelEvents.on('import', (payload) => broadcast('models:event', { type: 'import', ...payload }))
  modelEvents.on('changed', () => {
    invalidateModels()
    broadcast('models:event', { type: 'changed' })
  })
  downloadEvents.on('update', (item) => broadcast('downloads:event', { type: 'update', item }))
  downloadEvents.on('removed', (payload) => broadcast('downloads:event', { type: 'removed', ...payload }))
  downloadEvents.on('changed', () => broadcast('downloads:event', { type: 'changed' }))
  downloadEvents.on('completed', (item) => {
    invalidateModels()
    broadcast('models:changed', {})
    broadcast('downloads:event', { type: 'completed', item })
  })
  audioEvents.on('history-changed', () => broadcast('audio:event', { type: 'history-changed' }))
}

let servicesShutdown = false

export function shutdownServices() {
  if (servicesShutdown) return
  servicesShutdown = true
  void stopLocalEmbedding()
  killManagedProcesses()
  downloads.shutdown()
}
