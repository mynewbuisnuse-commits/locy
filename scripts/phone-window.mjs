// LOCY — this app was made by Abalayla (Ammar)
import { app, BrowserWindow } from 'electron'
import path from 'node:path'
import os from 'node:os'
import { registerIpc, setIpcWindow, wireBroadcastEvents } from '../electron/ipc.js'

app.setPath('userData', path.join(os.tmpdir(), 'locy-phone-view'))

app.whenReady().then(() => {
  wireBroadcastEvents()
  registerIpc()

  const win = new BrowserWindow({
    width: 390,
    height: 844,
    minWidth: 320,
    minHeight: 480,
    show: true,
    title: 'LOCY · Mobile',
    backgroundColor: '#111111',
    webPreferences: {
      preload: path.join(import.meta.dirname, '..', 'electron', 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  setIpcWindow(win)
  win.loadURL(process.env.LOCY_DEV_URL || 'http://127.0.0.1:5177/')
})
