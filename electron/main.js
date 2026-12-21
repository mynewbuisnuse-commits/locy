// LOCY — this app was made by Abalayla (Ammar)
import { app, BrowserWindow, Menu, dialog, nativeImage, nativeTheme, net, protocol, session, screen, shell, ipcMain } from 'electron'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { registerIpc, setIpcWindow, wireBroadcastEvents, shutdownServices, broadcast, registerWindow } from './ipc.js'
import { filePath } from './lib/paths.js'
import { isAllowedLocalFile, decodeLocalFileUrl } from './lib/files.js'
import { downloads } from './lib/downloads.js'
import { readSettings } from './lib/store.js'
import { ensureFirstRunModels } from './lib/firstrun.js'
import { scheduleUpdateCheck } from './lib/update.js'
import { stopAllInference } from './lib/inference.js'
import { autoBackup } from './lib/backup.js'
import { warmHardware } from './lib/hardware.js'
import { repairIncompleteSources, listSources, scheduleTocLabels, sourceNeedsTocLabels } from './lib/sources.js'
import { cloudAvailable } from './lib/cloud.js'
import { configureLocalEmbed } from './lib/embed-local.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const devUrl = process.env.LOCY_DEV_URL || null
const isDev = Boolean(devUrl)

const cdpPort = Number(process.env.LOCY_CDP_PORT)
if (Number.isInteger(cdpPort) && cdpPort >= 1024 && cdpPort <= 65535 && (isDev || process.env.LOCY_USER_DATA)) {
  app.commandLine.appendSwitch('remote-debugging-port', String(cdpPort))
  app.commandLine.appendSwitch('remote-debugging-address', '127.0.0.1')
}

app.setName('LOCY')
if (process.env.LOCY_USER_DATA) {
  try {
    fs.mkdirSync(process.env.LOCY_USER_DATA, { recursive: true })
    app.setPath('userData', path.resolve(process.env.LOCY_USER_DATA))
  } catch {
  }
} else {
  app.setPath('userData', path.join(app.getPath('appData'), 'LOCY'))
}
if (process.platform === 'win32') app.setAppUserModelId('com.locy.workstation')

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'locy-file',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: false },
  },
])

let mainWindow = null
let isQuitting = false
let backupPromise = null
let lastView = null

function resolveWindowIcon() {
  const candidates = [
    path.join(process.resourcesPath, 'icon.ico'),
    path.join(__dirname, 'icon-256.png'),
  ]
  for (const p of candidates) {
    try {
      if (fs.existsSync(p) && !nativeImage.createFromPath(p).isEmpty()) return p
    } catch {}
  }
  return path.join(__dirname, 'icon-256.png')
}


const WINDOW_STATE = () => filePath('window-state.json')

function readWindowState() {
  try {
    const data = JSON.parse(fs.readFileSync(WINDOW_STATE(), 'utf8'))
    if (Number.isFinite(data.width) && Number.isFinite(data.height)) return data
  } catch {
  }
  return { width: 1540, height: 980, maximized: false }
}

function stateIsOnScreen(bounds) {
  if (!bounds) return true
  const area = screen.getDisplayMatching(bounds).workArea
  return bounds.x >= area.x - 80 && bounds.y >= area.y - 40 && bounds.x < area.x + area.width - 100 && bounds.y < area.y + area.height - 100
}

function saveWindowState() {
  if (!mainWindow || mainWindow.isDestroyed()) return
  const bounds = mainWindow.getNormalBounds()
  try {
    fs.writeFileSync(WINDOW_STATE(), JSON.stringify({ ...bounds, maximized: false }, null, 2), 'utf8')
  } catch {
  }
}

let saveTimer = null
function scheduleSaveWindowState() {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(saveWindowState, 350)
}

function installCsp() {
  if (isDev) return
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: locy-file:",
    "media-src 'self' data: blob: locy-file:",
    "font-src 'self' data:",
    "connect-src 'self' http://127.0.0.1:* http://localhost:* https://locy-api-ammar.fly.dev",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-src 'none'",
    "frame-ancestors 'none'",
  ].join('; ')
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [csp] } })
  })
}

function configurePermissions() {
  const allowedOrigins = new Set()
  if (devUrl) {
    try {
      allowedOrigins.add(new URL(devUrl).origin)
    } catch {
    }
  }
  const isOwnPage = (url) => {
    try {
      const parsed = new URL(url)
      if (parsed.protocol === 'file:') return true
      if (parsed.protocol === 'locy-file:') return true
      return allowedOrigins.has(parsed.origin)
    } catch {
      return false
    }
  }
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const url = details?.requestingUrl || webContents.getURL()
    if (permission === 'media' && isOwnPage(url)) return callback(true)
    return callback(false)
  })
  session.defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
    if (permission === 'media' && isOwnPage(requestingOrigin)) return true
    return false
  })
}

function registerFileProtocol() {
  protocol.handle('locy-file', async (request) => {
    const file = decodeLocalFileUrl(request.url)
    if (!file || !isAllowedLocalFile(file)) {
      return new Response('Forbidden', { status: 403, headers: { 'Content-Type': 'text/plain' } })
    }
    try {
      return await net.fetch(pathToFileURL(file).toString(), { bypassCustomProtocolHandlers: true })
    } catch {
      return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain' } })
    }
  })
}

function createMenu() {
  if (process.platform === 'darwin') {
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { role: 'appMenu' },
      { role: 'editMenu' },
      { role: 'viewMenu' },
      { role: 'windowMenu' },
    ]))
  } else {
    Menu.setApplicationMenu(null)
  }
}

function createWindow() {
  const state = readWindowState()
  const bounds = {
    width: Math.max(960, Math.min(state.width || 1540, 2560)),
    height: Math.max(640, Math.min(state.height || 980, 1600)),
  }
  if (Number.isFinite(state.x) && Number.isFinite(state.y) && stateIsOnScreen({ ...bounds, x: state.x, y: state.y })) {
    bounds.x = state.x
    bounds.y = state.y
  }

  const solid = { frame: false, roundedCorners: true, transparent: true, hasShadow: false }
  const windowOptions = {
    ...solid,
    ...bounds,
    minWidth: 900,
    minHeight: 620,
    maximizable: false,
    resizable: true,
    show: false,
    backgroundColor: '#00000000',
    title: 'LOCY',
    icon: resolveWindowIcon(),
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    trafficLightPosition: { x: 16, y: 13 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: true,
      webviewTag: false,
      navigateOnDragDrop: false,
      additionalArguments: [`--locy-platform=${process.platform}`],
    },
  }

  mainWindow = new BrowserWindow(windowOptions)
  lastView = mainWindow
  setIpcWindow(mainWindow)

  mainWindow.setMenuBarVisibility(false)
  mainWindow.webContents.setZoomFactor(1.25)

  mainWindow.once('ready-to-show', () => {
    mainWindow.show()
    mainWindow.focus()
  })

  mainWindow.on('resize', scheduleSaveWindowState)

  mainWindow.on('close', (event) => {
    saveWindowState()
    const settings = readSettings()
    if (!isQuitting && settings.general.confirmOnQuit) {
      event.preventDefault()
      dialog.showMessageBox(mainWindow, {
        type: 'question',
        buttons: ['Quit LOCY', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
        title: 'Quit LOCY',
        message: 'Quit LOCY?',
        detail: 'Local runtimes started by LOCY will be stopped. Active generations and downloads will be interrupted.',
      }).then(({ response }) => {
        if (response === 0) {
          isQuitting = true
          mainWindow.close()
        }
      }).catch(() => {})
    }
  })

  mainWindow.on('closed', () => {
    mainWindow = null
    setIpcWindow(null)
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url).catch(() => {})
    return { action: 'deny' }
  })
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const current = mainWindow?.webContents.getURL()
    if (url !== current) {
      event.preventDefault()
      if (/^https?:/i.test(url)) shell.openExternal(url).catch(() => {})
    }
  })
  mainWindow.webContents.on('will-attach-webview', (event) => event.preventDefault())
  mainWindow.webContents.session.on('will-download', (event, item) => {
    event.preventDefault()
  })
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason !== 'clean-exit') {
      dialog.showMessageBox({
        type: 'error',
        message: 'The LOCY interface stopped unexpectedly.',
        detail: `Reason: ${details.reason}. The application will reload.`,
        buttons: ['Reload', 'Quit'],
        defaultId: 0,
      }).then(({ response }) => {
        if (response === 0) mainWindow?.reload()
        else app.quit()
      }).catch(() => {})
    }
  })

  const reportLoadFailure = (error) => {
    console.error('LOCY: failed to load the interface:', error)
    mainWindow?.show()
    dialog.showMessageBox({
      type: 'error',
      message: 'The LOCY interface could not be loaded.',
      detail: String(error?.message || error || 'Unknown error'),
      buttons: ['Reload', 'Quit'],
      defaultId: 0,
      cancelId: 1,
    }).then(({ response }) => {
      if (response === 0) mainWindow?.reload()
      else app.quit()
    }).catch(() => {})
  }
  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, _url, isMainFrame) => {
    if (isMainFrame && errorCode !== -3) reportLoadFailure(new Error(`${errorDescription} (${errorCode})`))
  })

  if (isDev) {
    mainWindow.loadURL(devUrl)
  } else {
    const index = path.join(app.getAppPath(), 'dist', 'index.html')
    mainWindow.loadFile(index).catch(reportLoadFailure)
  }
}

let phoneWindow = null

function openPhoneView() {
  if (phoneWindow && !phoneWindow.isDestroyed()) {
    phoneWindow.focus()
    return { opened: true }
  }
  phoneWindow = new BrowserWindow({
    width: 390,
    height: 844,
    minWidth: 320,
    minHeight: 480,
    show: false,
    maximizable: false,
    resizable: true,
    title: 'LOCY · Mobile',
    backgroundColor: '#111111',
    parent: mainWindow,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: true,
      webviewTag: false,
      navigateOnDragDrop: false,
      additionalArguments: [`--locy-platform=${process.platform}`],
    },
  })
  registerWindow(phoneWindow)
  phoneWindow.setMenuBarVisibility(false)
  phoneWindow.once('ready-to-show', () => {
    phoneWindow.show()
    phoneWindow.focus()
  })
  phoneWindow.on('closed', () => { phoneWindow = null })
  if (isDev) phoneWindow.loadURL(devUrl)
  else phoneWindow.loadFile(path.join(app.getAppPath(), 'dist', 'index.html'))
  return { opened: true }
}

ipcMain.handle('system:openPhoneView', (event) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) throw new Error('Unauthorized renderer.')
  return openPhoneView()
})

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })

  app.whenReady().then(async () => {
    nativeTheme.themeSource = 'system'
    registerFileProtocol()
    installCsp()
    configurePermissions()
    createMenu()
    wireBroadcastEvents()
    registerIpc()
    try {
      const settings = readSettings()
      configureLocalEmbed({
        modelsDir: settings.paths?.modelsDir || '',
        executable: settings.runtimes?.llamaServerPath || '',
      })
    } catch {  }
    await downloads.init().catch((error) => {
      console.error('LOCY: downloads subsystem failed to start:', error?.message || error)
    })
    createWindow()
    warmHardware()
    await ensureFirstRunModels()
      .then((result) => {
        broadcast('models:changed', {})
        if (result?.status === 'ready') {
          broadcast('settings:changed', readSettings())
        }
      })
      .catch((error) => {
        console.error('LOCY: first-run model setup failed:', error?.message || error)
      })
    repairIncompleteSources({
      onProgress: (progress) => broadcast('sources:event', { type: 'ocr', ...progress }),
      onSourceDone: () => broadcast('sources:changed', {}),
    }).catch((error) => {
      console.error('LOCY: incomplete-source repair failed:', error?.message || error)
    })
    if (cloudAvailable()) {
      listSources()
        .then(async (sources) => {
          for (const source of sources) {
            if (!source.ready) continue
            if (!(await sourceNeedsTocLabels(source.id))) continue
            void scheduleTocLabels(source.id)
          }
        })
        .catch(() => {})
    }
    scheduleUpdateCheck()
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  }).catch((error) => {
    dialog.showErrorBox('LOCY could not start', String(error?.stack || error))
    app.quit()
  })
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', (event) => {
  isQuitting = true
  saveWindowState()
  if (backupPromise) {
    event.preventDefault()
    return
  }
  stopAllInference()
  const settings = readSettings()
  if (settings.sync?.autoBackup) {
    event.preventDefault()
    backupPromise = autoBackup()
      .catch(() => {})
      .finally(() => {
        backupPromise = null
        shutdownServices()
        app.exit(0)
      })
    return
  }
  shutdownServices()
})

app.on('will-quit', () => {
  shutdownServices()
})

process.on('uncaughtException', (error) => {
  console.error('Uncaught exception:', error)
})
process.on('unhandledRejection', (error) => {
  console.error('Unhandled rejection:', error)
})



