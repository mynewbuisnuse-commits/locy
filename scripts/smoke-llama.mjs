// LOCY — this app was made by Abalayla (Ammar)
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const arg = (name, fallback) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}
const tier = arg('tier', 'win-cpu-x64')
const ctx = arg('ctx', '1024')
const port = arg('port', '18099')
const model = arg('model', path.join(root, 'bundled-models', 'layla-llm-silver-Q4_K_M.gguf'))
const exeName = process.platform === 'win32' ? 'llama-server.exe' : 'llama-server'
const tierDir = path.join(root, 'vendor', 'llama', tier)
const exe = path.join(tierDir, exeName)

if (!fs.existsSync(exe)) { console.error(`missing engine: ${exe}`); process.exit(1) }
if (!fs.existsSync(model)) { console.error(`missing model: ${model}`); process.exit(1) }
if (process.platform === 'win32') {
  for (const dll of ['MSVCP140.dll', 'VCRUNTIME140.dll', 'VCRUNTIME140_1.dll']) {
    console.log(`${fs.existsSync(path.join(tierDir, dll)) ? '·' : '!' } ${tier}/${dll} ${fs.existsSync(path.join(tierDir, dll)) ? 'bundled' : 'MISSING'}`)
  }
  if (tier.includes('vulkan')) console.log(`${fs.existsSync(path.join(tierDir, 'vulkan-1.dll')) ? '·' : '!'} ${tier}/vulkan-1.dll ${fs.existsSync(path.join(tierDir, 'vulkan-1.dll')) ? 'bundled' : 'MISSING'}`)
}

const child = spawn(exe, [
  '-m', model, '--host', '127.0.0.1', '--port', port,
  '--ctx-size', ctx, '--n-gpu-layers', '0', '-t', '2',
  '--cache-type-k', 'q8_0', '--cache-type-v', 'q8_0',
  '--parallel', '1', '--no-warmup',
], { cwd: tierDir, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })

let logTail = ''
child.stdout.on('data', (d) => { logTail = (logTail + d).slice(-3000) })
child.stderr.on('data', (d) => { logTail = (logTail + d).slice(-3000) })
let exitCode = null
child.on('exit', (code) => { exitCode = code })

const deadline = Date.now() + 180_000
let healthy = false
while (Date.now() < deadline) {
  if (exitCode !== null) break
  try {
    const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(2000) })
    if (res.ok) { healthy = true; break }
  } catch {  }
  await new Promise((r) => setTimeout(r, 1000))
}

try {
  if (!healthy) {
    console.error(`SMOKE FAIL (${tier}): engine never became healthy (exit=${exitCode})`)
    console.error(logTail.slice(-1500))
    process.exitCode = 1
  } else {
    console.log(`· ${tier}: /health OK`)
    const res = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'smoke', messages: [{ role: 'user', content: 'Say hi in one word.' }], max_tokens: 64, temperature: 0 }),
      signal: AbortSignal.timeout(120_000),
    })
    const body = await res.json().catch(() => ({}))
    const message = body?.choices?.[0]?.message || {}
    const content = message.content || message.reasoning_content || ''
    const generated = Number(body?.usage?.completion_tokens) || 0
    console.log(`· ${tier}: completion HTTP ${res.status} completion_tokens=${generated} -> ${JSON.stringify(content.slice(0, 80))}`)
    const ok = Boolean(content) || generated > 0
    console.log(ok ? 'SMOKE OK' : 'SMOKE FAIL: no tokens generated')
    if (!ok) process.exitCode = 1
  }
} finally {
  try { child.kill() } catch {  }
}
