// LOCY — this app was made by Abalayla (Ammar)
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import electronPkg from 'electron'

const app = electronPkg && typeof electronPkg === 'object' ? electronPkg.app : null

let cachedRoot = null

function rootDir() {
  if (cachedRoot) return cachedRoot
  const override = process.env.LOCY_USER_DATA
  if (!override && !app) {
    throw new Error('LOCY_USER_DATA is not set and the Electron app API is unavailable (plain-Node maintenance scripts must set LOCY_USER_DATA).')
  }
  cachedRoot = override ? path.resolve(override) : app.getPath('userData')
  fs.mkdirSync(cachedRoot, { recursive: true })
  return cachedRoot
}

export function filePath(...parts) {
  return path.join(rootDir(), ...parts)
}

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

export function defaultModelsDir() {
  return path.join(os.homedir(), 'LOCY', 'models')
}

export function defaultDownloadsDir() {
  return path.join(os.homedir(), 'LOCY', 'downloads')
}

