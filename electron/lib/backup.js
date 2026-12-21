// LOCY — this app was made by Abalayla (Ammar)
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { dialog } from 'electron'
import { app } from 'electron'
import { readSettings, updateSettings } from './store.js'
import { ensureDir, filePath } from './paths.js'
import { listConversations, getConversation, saveConversation } from './conversations.js'

const FORMAT = 'locy-backup'
const VERSION = 1

function safeNameStamp() {
  return new Date().toISOString().replace(/[:.]/g, '-')
}

async function collectBackup() {
  const settings = readSettings()
  const summaries = await listConversations()
  const conversations = []
  for (const summary of summaries) {
    const conversation = await getConversation(summary.id)
    if (conversation) conversations.push(conversation)
  }
  return {
    format: FORMAT,
    version: VERSION,
    appVersion: app.getVersion(),
    createdAt: new Date().toISOString(),
    settings: {
      ...settings,
    },
    conversations,
  }
}

async function writeBackupTo(file) {
  const data = await collectBackup()
  await fs.writeFile(file, JSON.stringify(data, null, 2), 'utf8')
  return { saved: true, path: file, conversations: data.conversations.length, createdAt: data.createdAt }
}

export async function exportBackup() {
  const settings = readSettings()
  ensureDir(settings.paths.backupDir)
  const suggested = path.join(settings.paths.backupDir, `locy-backup-${safeNameStamp()}.json`)
  const picked = await dialog.showSaveDialog({
    title: 'تصدير نسخة احتياطية من لوسي',
    defaultPath: suggested,
    filters: [{ name: 'نسخة لوسي', extensions: ['json'] }],
  })
  if (picked.canceled || !picked.filePath) return { saved: false }
  return await writeBackupTo(picked.filePath)
}

export async function autoBackup() {
  const settings = readSettings()
  ensureDir(settings.paths.backupDir)
  const target = path.join(settings.paths.backupDir, `auto-${safeNameStamp()}.json`)
  const result = await writeBackupTo(target)
  const entries = (await fs.readdir(settings.paths.backupDir).catch(() => []))
    .filter((name) => name.startsWith('auto-') && name.endsWith('.json'))
    .sort()
    .reverse()
  for (const old of entries.slice(8)) {
    await fs.unlink(path.join(settings.paths.backupDir, old)).catch(() => {})
  }
  return result
}

export async function importBackup() {
  const picked = await dialog.showOpenDialog({
    title: 'استيراد نسخة احتياطية إلى لوسي',
    properties: ['openFile'],
    filters: [{ name: 'نسخة لوسي', extensions: ['json'] }],
  })
  if (picked.canceled || !picked.filePaths[0]) return { imported: false }
  let data
  try {
    const raw = await fs.readFile(picked.filePaths[0], 'utf8')
    if (raw.length > 100 * 1024 * 1024) throw new Error('Backup is too large.')
    data = JSON.parse(raw)
  } catch (error) {
    throw new Error(`This backup could not be read: ${error.message}`)
  }
  if (data?.format !== FORMAT || data.version !== VERSION) throw new Error('This is not a valid LOCY backup, or it was made by an unsupported version.')
  if (!Array.isArray(data.conversations)) throw new Error('The backup does not contain a conversations list.')
  let imported = 0
  for (const conversation of data.conversations.slice(0, 5000)) {
    try {
      if (!conversation?.id || !Array.isArray(conversation.messages)) continue
      await saveConversation(conversation)
      imported += 1
    } catch {
    }
  }
  if (data.settings && typeof data.settings === 'object') {
    const { privacy, general, appearance, locale, model, hardware, downloads, image, audio, paths } = data.settings
    await updateSettings({
      ...(privacy ? { privacy } : {}),
      ...(general ? { general } : {}),
      ...(appearance ? { appearance } : {}),
      ...(locale ? { locale } : {}),
      ...(model ? { model } : {}),
      ...(hardware ? { hardware } : {}),
      ...(downloads ? { downloads } : {}),
      ...(image ? { image } : {}),
      ...(audio ? { audio } : {}),
      ...(paths ? { paths } : {}),
    })
  }
  return { imported: true, conversations: imported, source: picked.filePaths[0] }
}

export async function backupList() {
  const settings = readSettings()
  ensureDir(settings.paths.backupDir)
  const entries = await fs.readdir(settings.paths.backupDir).catch(() => [])
  const files = []
  for (const name of entries) {
    if (!name.endsWith('.json')) continue
    try {
      const stat = await fs.stat(path.join(settings.paths.backupDir, name))
      files.push({
        name,
        path: path.join(settings.paths.backupDir, name),
        sizeBytes: stat.size,
        modifiedAt: stat.mtime.toISOString(),
        automatic: name.startsWith('auto-'),
      })
    } catch {
    }
  }
  return files.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt)).slice(0, 20)
}
