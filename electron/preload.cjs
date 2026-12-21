// LOCY — this app was made by Abalayla (Ammar)
const { contextBridge, ipcRenderer, webUtils } = require('electron')

const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args)

const api = {
  update: {
    check: () => invoke('update:check'),
    install: (url) => invoke('update:install', url),
  },
  system: {
    info: () => invoke('system:info'),
    openExternal: (url) => invoke('system:openExternal', url),
    copy: (text) => invoke('system:copy', text),
    minimize: () => invoke('system:minimize'),
    toggleMaximize: () => invoke('system:toggleMaximize'),
    openPhoneView: () => invoke('system:openPhoneView'),
    close: () => invoke('system:close'),
    toggleDevTools: () => invoke('system:toggleDevTools'),
    openDataFolder: (which) => invoke('system:openDataFolder', which),
    diagnostics: () => invoke('system:diagnostics'),
    theme: (payload) => invoke('system:theme', payload),
  },
  reminders: {
    permission: () => invoke('reminders:permission'),
    requestPermission: () => invoke('reminders:requestPermission'),
    schedule: (items) => invoke('reminders:schedule', items),
  },
  lock: {
    start: (payload) => invoke('lock:start', { minutes: payload?.minutes }),
    stop: () => invoke('lock:stop'),
    status: () => invoke('lock:status'),
  },
  settings: {
    get: () => invoke('settings:get'),
    update: (patch) => invoke('settings:update', patch),
    reset: () => invoke('settings:reset'),
  },
  secrets: {
    status: () => invoke('secrets:status'),
    set: (key, value) => invoke('secrets:set', { key, value }),
    clear: (key) => invoke('secrets:clear', key),
  },
  hardware: {
    snapshot: () => invoke('hardware:snapshot'),
    storage: () => invoke('hardware:storage'),
  },
  runtime: {
    status: (options) => invoke('runtime:status', options),
    logs: () => invoke('runtime:logs'),
    clearLogs: () => invoke('runtime:clearLogs'),
    openDocs: (id) => invoke('runtime:openDocs', id),
    start: (id) => invoke('runtime:start', id),
    stop: (id) => invoke('runtime:stop', id),
    install: (id) => invoke('runtime:install', id),
  },
  catalog: {
    search: (options) => invoke('catalog:search', options),
    detail: (repoId) => invoke('catalog:detail', repoId),
    categories: () => invoke('catalog:categories'),
    recommend: () => invoke('catalog:recommend'),
    verifyToken: (token) => invoke('catalog:verifyToken', token),
    download: (payload) => invoke('catalog:download', payload),
    downloadRepo: (payload) => invoke('catalog:downloadRepo', payload),
  },
  downloads: {
    list: () => invoke('downloads:list'),
    pause: (id) => invoke('downloads:pause', id),
    resume: (id) => invoke('downloads:resume', id),
    cancel: (id) => invoke('downloads:cancel', id),
    remove: (id) => invoke('downloads:remove', id),
    pauseAll: () => invoke('downloads:pauseAll'),
    resumeAll: () => invoke('downloads:resumeAll'),
    clearCompleted: () => invoke('downloads:clearCompleted'),
  },
  models: {
    list: (options) => invoke('models:list', options),
    import: (files) => invoke('models:import', files),
    delete: (file) => invoke('models:delete', file),
    load: (payload) => invoke('models:load', payload),
    plan: (path) => invoke('models:plan', { path }),
    unload: (payload) => invoke('models:unload', payload),
    storage: () => invoke('models:storage'),
    reveal: (target) => invoke('models:reveal', target),
    fileUrl: (target) => invoke('models:fileUrl', target),
    storageAccess: () => invoke('models:storageAccess'),
    requestAccess: () => invoke('models:requestAccess'),
  },
  conversations: {
    list: () => invoke('conversations:list'),
    search: (query) => invoke('conversations:search', query),
    get: (id) => invoke('conversations:get', id),
    create: (input) => invoke('conversations:create', input),
    save: (conversation) => invoke('conversations:save', conversation),
    rename: (id, title) => invoke('conversations:rename', { id, title }),
    delete: (id) => invoke('conversations:delete', id),
    clear: () => invoke('conversations:clear'),
  },
  inference: {
    start: (payload) => invoke('inference:start', payload),
    stop: (requestId, options) => invoke('inference:stop', { requestId, timeout: Boolean(options?.timeout) }),
    complete: (payload) => invoke('inference:complete', payload),
    journal: () => invoke('inference:journal'),
    journalAck: (requestId) => invoke('inference:journalAck', requestId),
  },
  audio: {
    status: (options) => invoke('audio:status', options),
    history: () => invoke('audio:history'),
    transcribe: (payload) => invoke('audio:transcribe', payload),
    speak: (payload) => invoke('audio:speak', payload),
    delete: (id) => invoke('audio:delete', id),
    saveAs: (source, name) => invoke('audio:saveAs', { source, name }),
    pick: () => invoke('audio:pick'),
    saveRecording: (bytes, mime) => invoke('audio:saveRecording', { bytes, mime }),
  },
  files: {
    pickAttachments: (options) => invoke('files:pickAttachments', options),
    ingestDropped: (files) => {
      const paths = []
      for (const file of files || []) {
        try {
          const filePath = webUtils.getPathForFile(file)
          if (filePath) paths.push(filePath)
        } catch {
        }
      }
      return invoke('files:ingestDropped', paths)
    },
    pickImage: (options) => invoke('files:pickImage', options),
    chooseDirectory: (options) => invoke('files:chooseDirectory', options),
    saveText: (options) => invoke('files:saveText', options),
    saveImageAs: (source, name) => invoke('files:saveImageAs', { source, name }),
    copyImage: (source) => invoke('files:copyImage', source),
    openProject: () => invoke('files:openProject'),
    readProjectFile: (root, file) => invoke('files:readProjectFile', { root, file }),
    saveProjectFile: (root, file, content) => invoke('files:saveProjectFile', { root, file, content }),
    openDataFolder: (which) => invoke('files:openDataFolder', which),
    copyText: (text) => invoke('files:copyText', text),
  },
  backup: {
    export: () => invoke('backup:export'),
    import: () => invoke('backup:import'),
    list: () => invoke('backup:list'),
    auto: () => invoke('backup:auto'),
  },
  sources: {
    list: () => invoke('sources:list'),
    get: (id, options) => invoke('sources:get', id, options),
    getPage: (id, pageNumber) => invoke('sources:getPage', id, pageNumber),
    pick: () => invoke('sources:pick'),
    ingest: (paths) => invoke('sources:ingest', paths),
    delete: (id) => invoke('sources:delete', id),
    updatePage: (payload) => invoke('sources:updatePage', payload),
    reindex: (id) => invoke('sources:reindex', id),
    search: (payload) => invoke('sources:search', payload),
    pagesNeedingOcr: (id) => invoke('sources:pagesNeedingOcr', id),
    ocr: (id) => invoke('sources:ocr', id),
    cancelOcr: (id) => invoke('sources:cancelOcr', id),
    ocrStatus: () => invoke('sources:ocrStatus'),
  },
  reader: {
    plan: (payload) => invoke('reader:plan', payload),
    job: (payload) => invoke('reader:job', payload),
    cancel: (requestId) => invoke('reader:cancel', requestId),
    check: (payload) => invoke('reader:check', payload),
    focus: (payload) => invoke('reader:focus', payload),
    desk: (payload) => invoke('reader:desk', payload),
    onEvent: (callback) => {
      if (typeof callback !== 'function') return () => {}
      const listener = (_event, message) => callback(message)
      ipcRenderer.on('reader:event', listener)
      return () => ipcRenderer.removeListener('reader:event', listener)
    },
  },
  sessions: {
    ensureFolder: (payload) => invoke('sessions:ensureFolder', payload),
    listFolders: () => invoke('sessions:listFolders'),
    openFolder: (folder) => invoke('sessions:openFolder', folder),
    exportPdf: (payload) => invoke('sessions:exportPdf', payload),
  },
  onEvent: (callback) => {
    if (typeof callback !== 'function') return () => {}
    const listener = (_event, message) => callback(message)
    ipcRenderer.on('locy:event', listener)
    return () => ipcRenderer.removeListener('locy:event', listener)
  },
  onInference: (callback) => {
    if (typeof callback !== 'function') return () => {}
    const listener = (_event, message) => callback(message)
    ipcRenderer.on('inference:event', listener)
    return () => ipcRenderer.removeListener('inference:event', listener)
  },
}

contextBridge.exposeInMainWorld('locy', api)
