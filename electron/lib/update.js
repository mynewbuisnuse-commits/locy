// LOCY - this app was made by Abalayla (Ammar)
import { app, shell } from 'electron'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { createWriteStream, promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { broadcast } from '../ipc.js'

// Where installed copies look for new versions. Publish an update.json there:
//   { "version": "1.2.0", "payload": "https://.../Locy-update-1.2.0.asar", "sha256": "...", "notes": "What changed" }
// `payload` replaces the app code in place (models, chats and settings are untouched).
// `url` is the fallback: an installer (.exe/.msi) or the download page.
const SITE_UPDATE_URL = process.env.LOCY_UPDATE_URL || 'https://locy.top/update.json'

const DELAY_MS = 12_000
const TIMEOUT_MS = 9_000

function parseVersion(value) {
  const match = String(value || '').match(/(\d+)\.(\d+)\.(\d+)(?:\.(\d+))?/)
  if (!match) return null
  return [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4] ?? 0)]
}

function compareVersions(a, b) {
  for (let index = 0; index < 4; index += 1) {
    if (a[index] !== b[index]) return a[index] - b[index]
  }
  return 0
}

async function fetchManifest() {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const response = await fetch(SITE_UPDATE_URL, {
      signal: controller.signal,
      headers: { accept: 'application/json', 'cache-control': 'no-cache' },
    })
    if (!response.ok) return null
    const manifest = await response.json()
    const version = parseVersion(manifest?.version)
    if (!version) return null
    const payload = typeof manifest?.payload === 'string' && manifest.payload.trim() ? manifest.payload.trim() : ''
    const page = typeof manifest?.url === 'string' && manifest.url.trim() ? manifest.url.trim() : ''
    return {
      version: version.slice(0, 3).join('.'),
      payload,
      url: payload || page,
      sha256: typeof manifest?.sha256 === 'string' ? manifest.sha256.trim().toLowerCase() : '',
      notes: typeof manifest?.notes === 'string' ? manifest.notes : '',
    }
  } finally {
    clearTimeout(timer)
  }
}

export async function checkForUpdateNow() {
  const current = app.getVersion()
  if (!app.isPackaged) return { available: false, current, reason: 'dev' }
  // Store copies update through the Microsoft Store, not by swapping files.
  if (process.windowsStore) return { available: false, current, reason: 'store' }
  try {
    const manifest = await fetchManifest()
    if (!manifest) return { available: false, current }
    if (compareVersions(parseVersion(manifest.version), parseVersion(current)) <= 0) {
      return { available: false, current }
    }
    return { available: true, current, version: manifest.version, url: manifest.url, notes: manifest.notes }
  } catch {
    return { available: false, current }
  }
}

async function checkForUpdate() {
  const result = await checkForUpdateNow()
  if (result.available) {
    broadcast('update:available', { version: result.version, url: result.url, notes: result.notes })
  }
}

export function scheduleUpdateCheck() {
  const timer = setTimeout(() => {
    checkForUpdate().catch(() => {})
  }, DELAY_MS)
  timer.unref?.()
}

function powershellString(value) {
  return `'${String(value).replace(/'/g, "''")}'`
}

// Swaps app.asar after Locy quits. Only the app code is replaced; everything in
// the user data folder (models, chats, books, settings) stays exactly where it is.
async function launchInPlaceUpdate(appAsar, newFile) {
  const dir = path.dirname(newFile)
  const script = path.join(dir, `apply-update-${Date.now()}.ps1`)
  const log = path.join(dir, 'update.log')
  const exe = app.getPath('exe')
  const body = `$ErrorActionPreference = 'Stop'
$target = ${powershellString(appAsar)}
$newFile = ${powershellString(newFile)}
$exe = ${powershellString(exe)}
$log = ${powershellString(log)}
try {
  Wait-Process -Id ${process.pid} -ErrorAction SilentlyContinue
  Start-Sleep -Milliseconds 800
  $stream = $null
  for ($i = 0; $i -lt 120; $i++) {
    try { $stream = [System.IO.File]::Open($target, 'Open', 'ReadWrite', 'None'); break } catch { Start-Sleep -Milliseconds 500 }
  }
  if ($stream) { $stream.Close() }
  Copy-Item -LiteralPath $target -Destination "$target.old" -Force
  Copy-Item -LiteralPath $newFile -Destination $target -Force
  Remove-Item -LiteralPath $newFile -Force -ErrorAction SilentlyContinue
  $proc = Start-Process -FilePath $exe -PassThru
  Start-Sleep -Seconds 8
  if ($proc.HasExited) {
    Copy-Item -LiteralPath "$target.old" -Destination $target -Force
    'rolled back: the new version did not start' | Out-File -LiteralPath $log -Encoding utf8
    Start-Process -FilePath $exe
  } else {
    Remove-Item -LiteralPath "$target.old" -Force -ErrorAction SilentlyContinue
    'ok' | Out-File -LiteralPath $log -Encoding utf8
  }
} catch {
  $_ | Out-String | Out-File -LiteralPath $log -Encoding utf8
  if (Test-Path "$target.old") { Copy-Item -LiteralPath "$target.old" -Destination $target -Force -ErrorAction SilentlyContinue }
  Start-Process -FilePath $exe
}`
  await fs.writeFile(script, body, 'utf8')
  const child = spawn(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', script],
    { detached: true, stdio: 'ignore', windowsHide: true },
  )
  child.unref()
  setTimeout(() => {
    app.quit()
    setTimeout(() => app.exit(0), 4_000).unref?.()
  }, 1_200).unref?.()
}

async function installAppPayload(target) {
  if (!app.isPackaged) throw new Error('Updates only work in the installed app.')
  if (process.windowsStore) throw new Error('This copy of Locy updates from the Microsoft Store.')
  if (process.platform !== 'win32') throw new Error('In-place updates are only available on Windows.')
  const appAsar = path.join(process.resourcesPath, 'app.asar')
  await fs.access(process.resourcesPath)

  const probe = path.join(process.resourcesPath, `.locy-write-${process.pid}`)
  try {
    await fs.writeFile(probe, '')
    await fs.unlink(probe)
  } catch {
    throw new Error('This copy of Locy cannot update itself. Download the installer from the site instead.')
  }

  // The checksum always comes from the manifest, never from the caller.
  const manifest = await fetchManifest()
  if (!manifest || manifest.url !== target) throw new Error('The update is no longer available. Check for updates again.')
  if (!manifest.sha256) throw new Error('The update is missing its checksum.')

  const dir = path.join(os.tmpdir(), 'locy-update')
  await fs.mkdir(dir, { recursive: true })
  const file = path.join(dir, `Locy-${manifest.version}-${Date.now()}.asar`)

  const response = await fetch(target)
  if (!response.ok || !response.body) throw new Error(`Update download failed (${response.status}).`)
  const total = Number(response.headers.get('content-length')) || 0
  const hash = createHash('sha256')
  const out = createWriteStream(file)
  const reader = response.body.getReader()
  let received = 0
  let lastSent = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      const chunk = Buffer.from(value)
      received += chunk.length
      hash.update(chunk)
      if (!out.write(chunk)) await once(out, 'drain')
      if (Date.now() - lastSent > 400) {
        lastSent = Date.now()
        broadcast('update:progress', {
          percent: total ? Math.min(99, Math.round((received / total) * 100)) : 0,
          received,
          total,
        })
      }
    }
    await new Promise((resolve, reject) => out.end((error) => (error ? reject(error) : resolve())))
  } catch (error) {
    out.destroy()
    await fs.rm(file, { force: true })
    throw error
  }

  if (hash.digest('hex') !== manifest.sha256) {
    await fs.rm(file, { force: true })
    throw new Error('The update file is damaged. Try again.')
  }

  broadcast('update:progress', { percent: 100, received, total: received })
  await launchInPlaceUpdate(appAsar, file)
  return { launched: true, restarting: true }
}

export async function installUpdate(url) {
  const target = String(url || '').trim()
  if (!/^https?:\/\//i.test(target)) throw new Error('Invalid update link.')
  if (/\.asar($|[?#])/i.test(target)) return installAppPayload(target)
  if (!/\.(exe|msi)($|[?#])/i.test(target)) {
    await shell.openExternal(target)
    return { launched: false, opened: true }
  }
  const response = await fetch(target)
  if (!response.ok) throw new Error(`Update download failed (${response.status}).`)
  const name = path.basename(new URL(target).pathname) || 'Locy-update.exe'
  const dir = path.join(os.tmpdir(), 'locy-update')
  await fs.mkdir(dir, { recursive: true })
  const file = path.join(dir, name)
  await fs.writeFile(file, Buffer.from(await response.arrayBuffer()))
  const error = await shell.openPath(file)
  if (error) throw new Error(error)
  return { launched: true, file }
}
