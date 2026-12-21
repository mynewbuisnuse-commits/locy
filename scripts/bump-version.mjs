// LOCY — this app was made by Abalayla (Ammar)
import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkgPath = path.join(root, 'package.json')
const lockPath = path.join(root, 'package-lock.json')

const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
const current = String(pkg.version || '0.0.0')
const match = current.match(/^(\d+)\.(\d+)\.(\d+)([-+].*)?$/)
if (!match) throw new Error(`Cannot bump unsupported version: ${current}`)
const next = `${match[1]}.${match[2]}.${Number(match[3]) + 1}${match[4] || ''}`

const writes = [[pkgPath, { ...pkg, version: next }]]
if (existsSync(lockPath)) {
  const lock = JSON.parse(readFileSync(lockPath, 'utf8'))
  lock.version = next
  if (lock.packages?.['']) lock.packages[''].version = next
  writes.push([lockPath, lock])
}

const staged = []
try {
  for (const [file, data] of writes) {
    const tmp = `${file}.tmp-${process.pid}`
    writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
    staged.push([tmp, file])
  }
  for (const [tmp, file] of staged) renameSync(tmp, file)
} catch (error) {
  for (const [tmp] of staged) {
    try { unlinkSync(tmp) } catch { }
  }
  throw error
}

console.log(`[version] ${current} -> ${next}`)
