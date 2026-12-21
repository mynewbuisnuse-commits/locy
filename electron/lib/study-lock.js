// LOCY — this app was made by Abalayla (Ammar)
import fs from 'node:fs'
import path from 'node:path'
import { BrowserWindow, powerSaveBlocker } from 'electron'
import { filePath, ensureDir } from './paths.js'

const LOCK_FILE = 'study-lock.json'
const MIN_MINUTES = 1
const MAX_MINUTES = 24 * 60
const MAX_TIMER_MS = 2 ** 31 - 1

let lock = null
const previous = new WeakMap()

function clampMinutes(minutes) {
  const value = Number(minutes)
  if (!Number.isFinite(value) || value <= 0) return null
  return Math.max(MIN_MINUTES, Math.min(MAX_MINUTES, Math.round(value)))
}

function readPersisted() {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath(LOCK_FILE), 'utf8'))
    const endsAt = Number(parsed?.endsAt)
    if (!Number.isFinite(endsAt) || endsAt <= Date.now()) return null
    return {
      endsAt,
      minutes: clampMinutes(parsed?.minutes) || Math.max(1, Math.ceil((endsAt - Date.now()) / 60_000)),
    }
  } catch {
    return null
  }
}

function writePersisted(value) {
  try {
    const file = filePath(LOCK_FILE)
    ensureDir(path.dirname(file))
    const temp = `${file}.tmp`
    fs.writeFileSync(temp, JSON.stringify(value, null, 2), 'utf8')
    fs.renameSync(temp, file)
  } catch {
  }
}

function clearPersisted() {
  try {
    fs.rmSync(filePath(LOCK_FILE), { force: true })
  } catch {
  }
}

function lockWindow(win) {
  if (!win || win.isDestroyed()) return
  if (!previous.has(win)) {
    const saved = {
      kiosk: win.isKiosk(),
      fullScreen: win.isFullScreen(),
      alwaysOnTop: win.isAlwaysOnTop(),
      maximized: win.isMaximized(),
    }
    saved.handlers = {
      blockClose: (event) => {
        if (lock) event.preventDefault()
      },
      blockMinimize: () => {
        if (lock && !win.isDestroyed()) win.restore()
      },
      blockLeave: () => {
        if (!lock || win.isDestroyed()) return
        setTimeout(() => {
          if (!lock || win.isDestroyed()) return
          try {
            win.setKiosk(true)
            win.setFullScreen(true)
            win.focus()
          } catch {
          }
        }, 0)
      },
      onClosed: () => {
        const entry = previous.get(win)
        if (entry?.handlers) {
          win.removeListener('close', entry.handlers.blockClose)
          win.removeListener('minimize', entry.handlers.blockMinimize)
          win.removeListener('leave-full-screen', entry.handlers.blockLeave)
        }
        previous.delete(win)
      },
    }
    previous.set(win, saved)
    win.on('close', saved.handlers.blockClose)
    win.on('minimize', saved.handlers.blockMinimize)
    win.on('leave-full-screen', saved.handlers.blockLeave)
    win.on('closed', saved.handlers.onClosed)
  }
  try {
    win.setAlwaysOnTop(true, 'screen-saver')
    win.setKiosk(true)
    win.setFullScreen(true)
    win.focus()
  } catch {
  }
}

function unlockWindow(win) {
  const saved = previous.get(win)
  if (!saved) return
  const { handlers } = saved
  if (!win.isDestroyed()) {
    try {
      win.removeListener('close', handlers.blockClose)
      win.removeListener('minimize', handlers.blockMinimize)
      win.removeListener('leave-full-screen', handlers.blockLeave)
      win.removeListener('closed', handlers.onClosed)
      win.setKiosk(Boolean(saved.kiosk))
      win.setFullScreen(Boolean(saved.fullScreen))
      win.setAlwaysOnTop(Boolean(saved.alwaysOnTop))
      if (saved.maximized) win.maximize()
    } catch {
    }
  }
  previous.delete(win)
}

function releaseWindows() {
  for (const win of [...previous.keys()]) unlockWindow(win)
}

function targetWindows(window) {
  const windows = new Set()
  if (window && !window.isDestroyed()) windows.add(window)
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) windows.add(win)
  }
  return [...windows]
}

function schedule(endsAt) {
  const delay = Math.max(0, Math.min(MAX_TIMER_MS, endsAt - Date.now()))
  return setTimeout(() => {
    if (!lock) return
    if (lock.endsAt > Date.now()) {
      lock.timer = schedule(lock.endsAt)
      return
    }
    stopStudyLock()
  }, delay)
}

export function startStudyLock(window, minutes) {
  const value = clampMinutes(minutes)
  if (value === null) throw new Error('Choose how long the study lock should stay on.')
  const endsAt = Date.now() + value * 60_000
  if (!lock) {
    lock = { endsAt, minutes: value, timer: null, blockerId: null }
  } else {
    clearTimeout(lock.timer)
    lock.endsAt = endsAt
    lock.minutes = value
  }
  lock.timer = schedule(endsAt)
  if (lock.blockerId === null) {
    try {
      lock.blockerId = powerSaveBlocker.start('prevent-display-sleep')
    } catch {
      lock.blockerId = null
    }
  }
  writePersisted({ endsAt, minutes: value, startedAt: Date.now() })
  for (const win of targetWindows(window)) lockWindow(win)
  return studyLockStatus()
}

export function stopStudyLock() {
  if (lock) {
    clearTimeout(lock.timer)
    if (lock.blockerId !== null) {
      try {
        powerSaveBlocker.stop(lock.blockerId)
      } catch {
      }
    }
    lock = null
  }
  clearPersisted()
  releaseWindows()
  return { locked: false, endsAt: null }
}

export function studyLockStatus() {
  if (lock && lock.endsAt <= Date.now()) stopStudyLock()
  if (!lock) return { locked: false, endsAt: null }
  return { locked: true, endsAt: lock.endsAt, pinning: 'kiosk' }
}

export function resumeStudyLock(window) {
  if (lock) {
    for (const win of targetWindows(window)) lockWindow(win)
    return studyLockStatus()
  }
  const persisted = readPersisted()
  if (!persisted) return { locked: false, endsAt: null }
  return startStudyLock(window, persisted.minutes)
}
