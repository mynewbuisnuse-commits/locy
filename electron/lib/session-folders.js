// LOCY — this app was made by Abalayla (Ammar)
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { app } from 'electron'

const FORBIDDEN = /[<>:"/\\|?*\u0000-\u001F]/g

const TAG_FOLDERS = {
  Study: ['Sources', 'Summaries', 'Exams', 'Flashcards', 'My Mistakes', 'Notes'],
  Coding: ['Code', 'Suggested Code', 'Notes'],
  Research: ['Sources', 'References', 'Drafts', 'Final'],
  Book: ['Sources', 'Chapter Summaries', 'Notes', 'Saved Quotes'],
  Chat: ['Attachments', 'Notes'],
}

function lucyRoot() {
  const desktop = app.getPath('desktop')
  return path.join(desktop, 'Lucy')
}

export function sanitizeName(name, fallback = 'Session') {
  let base = String(name || '').replace(FORBIDDEN, ' ').replace(/\s+/g, ' ').trim()
  base = base.replace(/[. ]+$/g, '').slice(0, 80)
  if (!base) base = fallback
  return base
}

function foldersForTag(tag) {
  return TAG_FOLDERS[tag] || TAG_FOLDERS.Chat
}

async function uniqueDir(desired) {
  let target = desired
  let n = 2
  while (true) {
    try {
      await fs.access(target)
      target = `${desired} (${n})`
      n += 1
    } catch {
      return target
    }
  }
}

export async function ensureSessionFolder({ id, title, tag }) {
  const safe = sanitizeName(title || 'Session')
  const base = lucyRoot()
  await fs.mkdir(base, { recursive: true })
  const target = await uniqueDir(path.join(base, safe))
  await fs.mkdir(target, { recursive: true })
  for (const folder of foldersForTag(tag)) {
    await fs.mkdir(path.join(target, folder), { recursive: true }).catch(() => {})
  }
  await fs.mkdir(path.join(target, '.locy'), { recursive: true }).catch(() => {})
  await fs.writeFile(path.join(target, '.locy', 'session.json'), JSON.stringify({ id, title, tag, createdAt: new Date().toISOString() }, null, 2), 'utf8').catch(() => {})
  return target
}

export async function listSessionFolders() {
  const base = lucyRoot()
  try {
    const entries = await fs.readdir(base, { withFileTypes: true })
    return entries.filter((entry) => entry.isDirectory()).map((entry) => path.join(base, entry.name))
  } catch {
    return []
  }
}

export async function openSessionFolder(folderPath) {
  const { shell } = await import('electron')
  if (typeof folderPath === 'string' && folderPath) await shell.openPath(folderPath)
  return { opened: true }
}
