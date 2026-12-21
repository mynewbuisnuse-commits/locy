// LOCY — this app was made by Abalayla (Ammar)
import { Notification } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createScheduler } from './reminderScheduler.js'

let getWindow = () => null
const here = path.dirname(fileURLToPath(import.meta.url))
const iconPath = path.join(here, '../../dist/icon-256.png')

export function initReminders(windowGetter) {
  getWindow = windowGetter
}

function focusWindow() {
  const win = getWindow()
  if (!win || win.isDestroyed()) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

function showNow(item, { skipIfFocused = false } = {}) {
  if (!Notification.isSupported()) return false
  const win = getWindow()
  if (skipIfFocused && win && !win.isDestroyed() && win.isVisible() && win.isFocused()) return false
  const notification = new Notification({
    title: String(item?.title || 'Lucy'),
    body: String(item?.body || ''),
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    silent: false,
  })
  notification.on('click', focusWindow)
  notification.show()
  return true
}

const scheduler = createScheduler({ show: (item) => showNow(item, { skipIfFocused: true }) })

export function scheduleReminders(items) {
  return { scheduled: scheduler.setPlan(items) }
}

export function reminderPermission() {
  const supported = Notification.isSupported()
  return { supported, granted: supported, canAsk: false }
}

