// LOCY — this app was made by Abalayla (Ammar)
import { promises as fs } from 'node:fs';
import path from 'node:path'
import crypto from 'node:crypto'
import os from 'node:os'
import { dialog, shell, nativeImage, clipboard } from 'electron'
import { filePath, ensureDir } from './paths.js'
import { readSettings } from './store.js'

const TEXT_EXTENSIONS = new Set([
  '.txt', '.md', '.mdx', '.markdown', '.json', '.jsonl', '.csv', '.tsv', '.yaml', '.yml',
  '.toml', '.ini', '.cfg', '.conf', '.log', '.py', '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx',
  '.css', '.scss', '.less', '.html', '.htm', '.xml', '.svg', '.sh', '.bash', '.zsh', '.ps1',
  '.bat', '.cmd', '.c', '.h', '.cpp', '.hpp', '.cc', '.cs', '.java', '.kt', '.kts', '.go', '.rs',
  '.rb', '.php', '.swift', '.m', '.mm', '.lua', '.sql', '.vue', '.svelte', '.astro', '.graphql',
  '.gql', '.prisma', '.dockerfile', '.editorconfig', '.gitignore', '.gitattributes',
])
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.tif', '.tiff', '.avif'])
const AUDIO_EXTENSIONS = new Set(['.wav', '.mp3', '.m4a', '.aac', '.ogg', '.opus', '.flac', '.webm'])
const IGNORED_DIRS = new Set([
  'node_modules', '.git', '.svn', '.hg', 'dist', 'build', 'out', '.next', '.nuxt', '.svelte-kit',
  'coverage', '__pycache__', '.venv', 'venv', 'env', 'target', '.idea', '.vscode', '.cache', 'vendor',
  'Pods', '.gradle', '.turbo', '.parcel-cache',
])
const SECRET_NAMES = new Set(['.env', '.env.local', '.env.development', '.env.production', 'id_rsa', 'id_ed25519'])

function attachmentDir() {
  return ensureDir(filePath('attachments'))
}

function safeExtension(name) {
  const ext = path.extname(name || '').toLowerCase()
  return /^\.[a-z0-9]{1,10}$/.test(ext) ? ext : ''
}

const SOURCE_EXTENSIONS = new Set(['.pdf', '.txt', '.md', '.markdown'])

function typeForFile(file) {
  const ext = path.extname(file).toLowerCase()
  if (IMAGE_EXTENSIONS.has(ext)) return { kind: 'image', type: `image/${ext === '.jpg' ? 'jpeg' : ext.slice(1)}` }
  if (AUDIO_EXTENSIONS.has(ext)) return { kind: 'audio', type: `audio/${ext === '.mp3' ? 'mpeg' : ext.slice(1)}` }
  if (SOURCE_EXTENSIONS.has(ext)) return { kind: 'source', type: ext === '.pdf' ? 'application/pdf' : 'text/plain' }
  if (TEXT_EXTENSIONS.has(ext) || path.basename(file).toLowerCase().startsWith('dockerfile')) return { kind: 'text', type: 'text/plain' }
  return { kind: 'file', type: 'application/octet-stream' }
}

function isProbablyText(buffer) {
  const sample = buffer.subarray(0, 8192)
  for (const byte of sample) if (byte === 0) return false
  return true
}

export function localFileUrl(file) {
  const encoded = Buffer.from(path.resolve(file), 'utf8').toString('base64url')
  return `locy-file://local/${encoded}`
}

export function decodeLocalFileUrl(url) {
  try {
    const parsed = new URL(url)
    if (parsed.hostname !== 'local') return null
    const encoded = parsed.pathname.replace(/^\/+/, '')
    return path.resolve(Buffer.from(encoded, 'base64url').toString('utf8'))
  } catch {
    return null
  }
}

function allowedFileRoots() {
  const settings = readSettings()
  return [
    filePath(),
    settings.paths.downloadsDir,
    settings.paths.modelsDir,
    settings.paths.backupDir,
    path.join(os.homedir(), 'LOCY'),
  ].filter(Boolean).map((p) => path.resolve(p))
}

export function isAllowedLocalFile(file) {
  const resolved = path.resolve(file)
  return allowedFileRoots().some((root) => resolved === root || resolved.startsWith(root + path.sep))
}

async function ingestFile(file, { copy = true } = {}) {
  const stat = await fs.stat(file)
  if (!stat.isFile()) throw new Error(`${path.basename(file)} is not a file.`)
  const info = typeForFile(file)
  if (info.kind === 'image' && stat.size > 25 * 1024 * 1024) throw new Error(`${path.basename(file)} is larger than the 25 MB image limit.`)
  if (info.kind === 'audio' && stat.size > 200 * 1024 * 1024) throw new Error(`${path.basename(file)} is larger than the 200 MB audio limit.`)
  if (info.kind === 'source' && stat.size > 150 * 1024 * 1024) throw new Error(`${path.basename(file)} is larger than the 150 MB source limit.`)
  if (info.kind === 'text' && stat.size > 2 * 1024 * 1024) throw new Error(`${path.basename(file)} is larger than the 2 MB text limit.`)
  let storedPath = file
  if (copy) {
    const ext = safeExtension(file)
    storedPath = path.join(attachmentDir(), `${crypto.randomUUID()}${ext}`)
    await fs.copyFile(file, storedPath)
  }
  const attachment = {
    id: crypto.randomUUID(),
    name: path.basename(file),
    kind: info.kind,
    type: info.type,
    size: stat.size,
    path: storedPath,
    url: localFileUrl(storedPath),
    createdAt: new Date().toISOString(),
  }
  if (info.kind === 'image') {
    try {
      const image = nativeImage.createFromPath(storedPath)
      if (!image.isEmpty()) {
        const size = image.getSize()
        attachment.width = size.width
        attachment.height = size.height
        const thumb = image.resize({ width: Math.min(640, size.width || 640), quality: 'good' })
        attachment.thumbnail = thumb.toDataURL()
      }
    } catch {
    }
  }
  if (info.kind === 'text') {
    const buffer = await fs.readFile(storedPath)
    if (isProbablyText(buffer)) {
      attachment.text = buffer.toString('utf8').slice(0, 512_000)
      attachment.type = 'text/plain'
      attachment.lines = attachment.text.split(/\r?\n/).length
    } else {
      attachment.kind = 'file'
      attachment.type = 'application/octet-stream'
    }
  }
  return attachment
}

export async function pickAttachments({ imagesOnly = false } = {}) {
  const picked = await dialog.showOpenDialog({
    title: imagesOnly ? 'Attach an image' : 'Attach files',
    properties: ['openFile', 'multiSelections'],
    filters: imagesOnly
      ? [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'tiff', 'avif'] }]
      : [
          { name: 'Study material & files', extensions: ['pdf', 'txt', 'md', 'markdown', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'json', 'csv', 'py', 'js', 'ts', 'tsx', 'css', 'html', 'wav', 'mp3', 'm4a', 'ogg', 'flac'] },
          { name: 'All files', extensions: ['*'] },
        ],
  })
  if (picked.canceled) return []
  const attachments = []
  for (const file of picked.filePaths) {
    try {
      attachments.push(await ingestFile(file))
    } catch (error) {
      attachments.push({ id: crypto.randomUUID(), name: path.basename(file), kind: 'error', type: 'application/octet-stream', size: 0, error: error.message })
    }
  }
  return attachments
}

export async function ingestDroppedFiles(files) {
  const attachments = []
  for (const file of Array.isArray(files) ? files.slice(0, 20) : []) {
    try {
      attachments.push(await ingestFile(file))
    } catch (error) {
      attachments.push({ id: crypto.randomUUID(), name: path.basename(file), kind: 'error', type: 'application/octet-stream', size: 0, error: error.message })
    }
  }
  return attachments
}

export async function pickImage({ title = 'Choose an image' } = {}) {
  const picked = await dialog.showOpenDialog({
    title,
    properties: ['openFile'],
    filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'tiff', 'avif'] }],
  })
  if (picked.canceled || !picked.filePaths[0]) return null
  return await ingestFile(picked.filePaths[0])
}

export async function saveRecording(bytes, mime = 'audio/webm') {
  const ext = mime.includes('wav') ? '.wav' : mime.includes('mp4') ? '.m4a' : mime.includes('ogg') ? '.ogg' : '.webm'
  const target = path.join(attachmentDir(), `recording-${Date.now()}${ext}`)
  await fs.writeFile(target, Buffer.from(bytes))
  const stat = await fs.stat(target)
  return {
    id: crypto.randomUUID(),
    name: `Recording ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}${ext}`,
    kind: 'audio',
    type: mime,
    size: stat.size,
    path: target,
    url: localFileUrl(target),
  }
}

export async function pickAudioFile() {
  const picked = await dialog.showOpenDialog({
    title: 'Choose audio',
    properties: ['openFile'],
    filters: [{ name: 'Audio', extensions: ['wav', 'mp3', 'm4a', 'aac', 'ogg', 'opus', 'flac', 'webm'] }],
  })
  if (picked.canceled || !picked.filePaths[0]) return null
  return await ingestFile(picked.filePaths[0])
}

export async function saveTextFile({ title = 'Save file', defaultPath = 'locy-export.md', content = '' } = {}) {
  const picked = await dialog.showSaveDialog({
    title,
    defaultPath,
    filters: [
      { name: defaultPath.endsWith('.json') ? 'JSON' : 'Markdown', extensions: [defaultPath.split('.').pop() || 'txt'] },
      { name: 'All files', extensions: ['*'] },
    ],
  })
  if (picked.canceled || !picked.filePath) return { saved: false }
  await fs.writeFile(picked.filePath, content, 'utf8')
  return { saved: true, path: picked.filePath }
}

export async function saveImageAs(sourcePath, suggestedName) {
  if (!isAllowedLocalFile(sourcePath)) throw new Error('Image path is outside the allowed LOCY storage.')
  const picked = await dialog.showSaveDialog({
    title: 'Export image',
    defaultPath: suggestedName || path.basename(sourcePath),
    filters: [{ name: 'Image', extensions: [path.extname(sourcePath).slice(1) || 'png'] }],
  })
  if (picked.canceled || !picked.filePath) return { saved: false }
  await fs.copyFile(sourcePath, picked.filePath)
  return { saved: true, path: picked.filePath }
}

export async function copyImage(sourcePath) {
  if (!isAllowedLocalFile(sourcePath)) throw new Error('Image path is outside the allowed LOCY storage.')
  const image = nativeImage.createFromPath(sourcePath)
  if (image.isEmpty()) throw new Error('This image could not be read.')
  clipboard.writeImage(image)
  return { copied: true }
}

export async function chooseDirectory({ title = 'Choose a folder', defaultPath } = {}) {
  const picked = await dialog.showOpenDialog({
    title,
    defaultPath,
    properties: ['openDirectory', 'createDirectory'],
  })
  if (picked.canceled || !picked.filePaths[0]) return null
  return picked.filePaths[0]
}

export async function chooseModelFiles() {
  const picked = await dialog.showOpenDialog({
    title: 'Import models',
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'Local model files', extensions: ['gguf', 'safetensors'] },
      { name: 'All files', extensions: ['*'] },
    ],
  })
  return picked.canceled ? [] : picked.filePaths
}

export async function chooseSourceFiles() {
  const picked = await dialog.showOpenDialog({
    title: 'Add a source',
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'Study material', extensions: ['pdf', 'txt'] },
      { name: 'All files', extensions: ['*'] },
    ],
  })
  return picked.canceled ? [] : picked.filePaths
}

async function scanProject(root, current, depth, acc, state) {
  if (depth > 4 || state.count > 2400) return
  let entries
  try {
    entries = await fs.readdir(current, { withFileTypes: true })
  } catch {
    return
  }
  entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name))
  for (const entry of entries) {
    if (state.count > 2400) break
    if (entry.name.startsWith('.') && !['.gitignore', '.editorconfig'].includes(entry.name)) continue
    if (IGNORED_DIRS.has(entry.name) || SECRET_NAMES.has(entry.name)) continue
    const full = path.join(current, entry.name)
    if (entry.isSymbolicLink()) continue
    if (entry.isDirectory()) {
      const node = { name: entry.name, path: full, type: 'dir', children: [] }
      acc.push(node)
      await scanProject(root, full, depth + 1, node.children, state)
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase()
      if (!TEXT_EXTENSIONS.has(ext) || state.files >= 1200) continue
      try {
        const stat = await fs.stat(full)
        if (stat.size > 1_500_000) continue
        acc.push({ name: entry.name, path: full, type: 'file', size: stat.size, ext: ext.slice(1) })
        state.files += 1
        state.count += 1
      } catch {
      }
    }
  }
}

export async function openProject() {
  const picked = await dialog.showOpenDialog({
    title: 'Open project folder',
    properties: ['openDirectory'],
  })
  if (picked.canceled || !picked.filePaths[0]) return null
  const root = path.resolve(picked.filePaths[0])
  const tree = []
  const state = { count: 0, files: 0 }
  await scanProject(root, root, 0, tree, state)
  return {
    root,
    name: path.basename(root),
    tree,
    fileCount: state.files,
  }
}

export async function readProjectFile(root, file) {
  const resolvedRoot = path.resolve(root)
  const resolved = path.resolve(file)
  if (!(resolved === resolvedRoot || resolved.startsWith(resolvedRoot + path.sep))) throw new Error('Refusing to read a file outside the project.')
  const stat = await fs.stat(resolved)
  if (!stat.isFile() || stat.size > 2_000_000) throw new Error('This file is too large to open.')
  const buffer = await fs.readFile(resolved)
  if (!isProbablyText(buffer)) throw new Error('This file appears to be binary.')
  const ext = path.extname(resolved).toLowerCase().slice(1) || 'text'
  return {
    path: resolved,
    name: path.basename(resolved),
    ext,
    content: buffer.toString('utf8'),
    size: stat.size,
  }
}

export async function saveProjectFile(root, file, content) {
  const resolvedRoot = path.resolve(root)
  const resolved = path.resolve(file)
  if (!(resolved === resolvedRoot || resolved.startsWith(resolvedRoot + path.sep))) {
    throw new Error('Refusing to write outside the open project.')
  }
  const ext = path.extname(resolved).toLowerCase()
  if (!TEXT_EXTENSIONS.has(ext)) throw new Error('Only text source files can be edited here.')
  if (typeof content !== 'string') throw new Error('No file content was provided.')
  if (Buffer.byteLength(content, 'utf8') > 2_000_000) throw new Error('This file is too large to save.')
  const stat = await fs.stat(resolved).catch(() => null)
  if (!stat?.isFile()) throw new Error('The project file no longer exists.')
  const temp = `${resolved}.locy-save`
  await fs.writeFile(temp, content, 'utf8')
  await fs.rename(temp, resolved).catch(async () => {
    await fs.writeFile(resolved, content, 'utf8')
    await fs.unlink(temp).catch(() => {})
  })
  return { saved: true, path: resolved, size: Buffer.byteLength(content, 'utf8') }
}

export async function openDataFolder(which) {
  const settings = readSettings()
  const targets = {
    data: filePath(),
    models: settings.paths.modelsDir,
    downloads: settings.paths.downloadsDir,
    logs: filePath('logs'),
    backups: settings.paths.backupDir,
    attachments: filePath('attachments'),
  }
  const target = targets[which]
  if (!target) throw new Error('Unknown folder.')
  ensureDir(target)
  await shell.openPath(target)
  return { opened: true, path: target }
}

export async function copyText(text) {
  clipboard.writeText(String(text || ''))
  return { copied: true }
}

