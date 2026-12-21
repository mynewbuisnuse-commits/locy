// LOCY — this app was made by Abalayla (Ammar)
import { readFileSync } from 'node:fs'

const ipc = readFileSync('electron/ipc.js', 'utf8')

const importRe = /import\s+(?:(\w+)\s*,\s*)?\{([^}]+)\}\s*from\s*'(\.\/[^']+)'/g
let problems = 0
let count = 0
let m
while ((m = importRe.exec(ipc))) {
  const names = m[2].split(',').map((s) => s.trim()).filter(Boolean).map((s) => s.replace(/\s+as\s+.*/, ''))
  const target = m[3].replace(/^\.\//, 'electron/')
  let source
  try {
    source = readFileSync(target.replace('.js', '.js'), 'utf8')
  } catch {
    continue
  }
  for (const name of names) {
    count += 1
    const declared = new RegExp(`export\\s+(?:async\\s+)?(?:function|const|let|class)\\s+${name}\\b`)
    const inExportList = new RegExp(`export\\s*\\{[^}]*\\b${name}\\b[^}]*\\}`)
    const reExport = new RegExp(`export\\s+(?:async\\s+)?function\\s+${name}\\b`)
    if (!declared.test(source) && !inExportList.test(source) && !reExport.test(source)) {
      const probe = readFileSync(target, 'utf8')
      if (!new RegExp(`\\b${name}\\b`).test(probe)) {
        console.error(`✗ ipc.js imports "${name}" from ${target} but it is not exported there.`)
        problems += 1
      }
    }
  }
}

if (problems) {
  console.error(`\n${problems} missing import(s).`)
  process.exit(1)
}
console.log(`IPC imports OK — ${count} symbols checked.`)
