// LOCY — this app was made by Abalayla (Ammar)
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const only = args.find((arg) => !arg.startsWith('--'))
let failed = false

function checkI18n() {
  const srcDir = path.join(root, 'src')

  const entry = /(?:^|[\n,{])\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|([A-Za-z_$][\w$]*))\s*:\s*(?:'|"|`)/g
  const dictionaryText = readFileSync(path.join(srcDir, 'locales', 'ar.ts'), 'utf8').replace(/^\s*\/\/.*$/gm, '')
  const dictionary = new Set()
  for (const match of dictionaryText.matchAll(entry)) {
    dictionary.add((match[1] ?? match[2] ?? match[3]).replace(/\\(['"\\])/g, '$1'))
  }

  const files = []
  const walk = (dir) => {
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, item.name)
      if (item.isDirectory()) {
        if (item.name !== 'locales') walk(full)
      } else if (/\.tsx?$/.test(item.name) && !/\.test\.tsx?$/.test(item.name)) {
        files.push(full)
      }
    }
  }
  walk(srcDir)

  const call = /\b(?:t|tf)\(\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|`((?:[^`\\]|\\.)*)`)\s*[,)]/g
  const used = new Map()
  for (const file of files) {
    for (const match of readFileSync(file, 'utf8').matchAll(call)) {
      const key = (match[1] ?? match[2] ?? match[3]).replace(/\\(['"`\\])/g, '$1')
      if (!key.trim() || !/[A-Za-z]/.test(key)) continue
      if (!used.has(key)) used.set(key, path.relative(root, file))
    }
  }

  const missing = [...used].filter(([key]) => !dictionary.has(key))
  if (args.includes('--json')) {
    console.log(JSON.stringify({ dictionary: dictionary.size, used: used.size, missing: missing.map(([key, file]) => ({ key, file })) }, null, 2))
  } else {
    console.log(`dictionary entries: ${dictionary.size}`)
    console.log(`strings used in UI:  ${used.size}`)
    console.log(`untranslated:        ${missing.length}`)
    for (const [key, file] of missing) console.log(`  ${file}  ::  ${key}`)
    if (args.includes('--unused')) {
      const unused = [...dictionary].filter((key) => !used.has(key))
      console.log(`\nunused entries: ${unused.length}`)
      for (const key of unused) console.log(`  ${key}`)
    }
  }
  if (missing.length) failed = true
}

function checkBridge() {
  const bridge = readFileSync(path.join(root, 'src/lib/bridge.ts'), 'utf8')
  const preload = readFileSync(path.join(root, 'electron/preload.cjs'), 'utf8')

  function groups(source, startMarker) {
    const start = source.indexOf(startMarker)
    if (start === -1) throw new Error(`marker not found: ${startMarker}`)
    const out = new Map()
    let current = null
    for (const line of source.slice(start).split(/\r?\n/)) {
      if (/^\}/.test(line)) break
      const group = line.match(/^ {2}([A-Za-z]+): \{/)
      if (group) {
        current = group[1]
        out.set(current, new Set())
        continue
      }
      if (/^ {2}\}/.test(line)) { current = null; continue }
      if (!current) continue
      const method = line.match(/^ {4}([A-Za-z]+)\s*[(:?]/)
      if (method) out.get(current).add(method[1])
    }
    return out
  }

  const wanted = groups(bridge, 'export interface LocyBridge {')
  const actual = groups(preload, 'const api = {')
  let problems = 0
  for (const [group, methods] of wanted) {
    if (group === 'onEvent' || group === 'onInference') continue
    const have = actual.get(group)
    if (!have) { console.log(`missing group ${group}`); problems++; continue }
    for (const method of methods) {
      if (!have.has(method)) { console.log(`missing ${group}.${method}`); problems++ }
    }
  }
  console.log(problems === 0 ? 'preload matches the bridge interface' : `${problems} mismatch(es)`)
  if (problems) failed = true
}

if (!only || only === 'i18n') checkI18n()
if (!only || only === 'bridge') checkBridge()
process.exit(failed ? 1 : 0)
