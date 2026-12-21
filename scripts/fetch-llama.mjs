// LOCY — this app was made by Abalayla (Ammar)
import path from 'node:path'
import fs from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const LLAMA_RELEASE = process.env.LLAMA_RELEASE || 'b12125'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const vendor = path.join(root, 'vendor')
const target = path.join(vendor, 'llama')

const TIERS = {
  'win-cpu-x64': { asset: `llama-${LLAMA_RELEASE}-bin-win-cpu-x64.zip`, exe: 'llama-server.exe', platforms: ['win32'] },
  'win-vulkan-x64': { asset: `llama-${LLAMA_RELEASE}-bin-win-vulkan-x64.zip`, exe: 'llama-server.exe', platforms: ['win32'] },
  'win-cuda-12_4-x64': { asset: `llama-${LLAMA_RELEASE}-bin-win-cuda-12.4-x64.zip`, exe: 'llama-server.exe', platforms: ['win32'] },
  'macos-arm64': { asset: `llama-${LLAMA_RELEASE}-bin-macos-arm64.tar.gz`, exe: 'llama-server', platforms: ['darwin'] },
  'linux-vulkan-x64': { asset: `llama-${LLAMA_RELEASE}-bin-ubuntu-vulkan-x64.tar.gz`, exe: 'llama-server', platforms: ['linux'] },
  'linux-x64': { asset: `llama-${LLAMA_RELEASE}-bin-ubuntu-x64.tar.gz`, exe: 'llama-server', platforms: ['linux'] },
}

const DEFAULT_TIERS = { win32: ['win-vulkan-x64', 'win-cpu-x64'], darwin: ['macos-arm64'], linux: ['linux-vulkan-x64', 'linux-x64'] }

async function copyWindowsRedist(dir) {
  if (process.platform !== 'win32') return
  const names = ['MSVCP140.dll', 'VCRUNTIME140.dll', 'VCRUNTIME140_1.dll']
  if (dir === 'win-vulkan-x64') names.push('vulkan-1.dll')
  const system32 = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32')
  for (const name of names) {
    try {
      await fs.copyFile(path.join(system32, name), path.join(target, dir, name))
      console.log(`· ${dir}: bundled ${name}`)
    } catch {
      console.warn(`  ${name} not found in System32; skipping (install the VC++ redistributable on the build machine)`)
    }
  }
}

const arg = process.argv.find((a) => a.startsWith('--tier='))?.slice('--tier='.length)
const tiers = arg === 'all' ? Object.keys(TIERS) : arg ? arg.split(',') : DEFAULT_TIERS[process.platform]
if (!tiers?.length) {
  console.error(`Unknown tier "${arg}". Available: ${Object.keys(TIERS).join(', ')}`)
  process.exit(1)
}

const manifestPath = path.join(target, 'manifest.json')
const manifest = await fs.readFile(manifestPath, 'utf8').then(JSON.parse).catch(() => ({}))
await fs.mkdir(target, { recursive: true })

for (const dir of tiers) {
  const tier = TIERS[dir]
  if (!tier) {
    console.error(`Unknown tier "${dir}". Available: ${Object.keys(TIERS).join(', ')}`)
    process.exit(1)
  }
  if (!tier.platforms.includes(process.platform)) console.warn(`Note: ${dir} is not a ${process.platform} build.`)

  const exe = path.join(target, dir, tier.exe)
  if (await fs.access(exe).then(() => true).catch(() => false)) {
    console.log(`· ${dir} already present`)
    await copyWindowsRedist(dir)
    continue
  }

  const url = `https://github.com/ggml-org/llama.cpp/releases/download/${LLAMA_RELEASE}/${tier.asset}`
  const cache = path.join(vendor, '.cache', tier.asset)
  await fs.mkdir(path.dirname(cache), { recursive: true })
  console.log(`↓ ${tier.asset}`)
  const res = await fetch(url, { redirect: 'follow' })
  if (!res.ok) {
    console.error(`  release fetch failed: HTTP ${res.status}`)
    process.exit(1)
  }
  const bytes = Buffer.from(await res.arrayBuffer())
  const digest = createHash('sha256').update(bytes).digest('hex')
  if (manifest[dir]?.sha256 && manifest[dir].sha256 !== digest) {
    console.error(`  refused: ${LLAMA_RELEASE}/${tier.asset} no longer matches the recorded checksum.`)
    process.exit(1)
  }
  await fs.writeFile(cache, bytes)

  const work = path.join(vendor, '.cache', `${dir}-extract`)
  await fs.rm(work, { recursive: true, force: true })
  await fs.mkdir(work, { recursive: true })
  if (tier.asset.endsWith('.zip')) {
    const q = (s) => `'${s.replace(/'/g, "''")}'`
    execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command',
      `Expand-Archive -LiteralPath ${q(cache)} -DestinationPath ${q(work)} -Force`])
  } else {
    execFileSync('tar', ['-xzf', cache, '-C', work])
  }

  const findRoot = async (base) => {
    const entries = await fs.readdir(base, { withFileTypes: true })
    if (entries.some((e) => e.isFile() && e.name === tier.exe)) return base
    for (const e of entries.filter((x) => x.isDirectory())) {
      const found = await findRoot(path.join(base, e.name))
      if (found) return found
    }
    return null
  }
  const src = await findRoot(work)
  if (!src) {
    console.error(`  ${tier.exe} was not inside ${tier.asset}`)
    process.exit(1)
  }
  await fs.rm(path.join(target, dir), { recursive: true, force: true })
  await fs.cp(src, path.join(target, dir), { recursive: true })
  await fs.rm(work, { recursive: true, force: true })

  let pruned = 0
  if (process.platform === 'win32') {
    for (const name of await fs.readdir(path.join(target, dir))) {
      if (name.endsWith('.exe') && name !== tier.exe) {
        await fs.rm(path.join(target, dir, name), { force: true })
        pruned += 1
      }
    }
  }

  if (process.platform === 'win32') {
    const strip = async (base) => {
      for (const e of await fs.readdir(base, { withFileTypes: true })) {
        const full = path.join(base, e.name)
        if (e.isDirectory()) await strip(full)
        else await fs.rm(`${full}:Zone.Identifier`, { force: true }).catch(() => {})
      }
    }
    await strip(path.join(target, dir))
  }

  await copyWindowsRedist(dir)

  const files = await fs.readdir(path.join(target, dir))
  const size = (await Promise.all(files.map((f) => fs.stat(path.join(target, dir, f)).then((s) => s.size))))
    .reduce((a, b) => a + b, 0)
  manifest[dir] = { release: LLAMA_RELEASE, asset: tier.asset, sha256: digest, bytes: size, at: new Date().toISOString() }
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2), 'utf8')
  await fs.rm(cache, { force: true })
  console.log(`✓ ${dir} · ${(size / 1048576).toFixed(1)} MB unpacked · ${files.length} files${pruned ? ` · ${pruned} CLI binaries pruned` : ''}`)
}

console.log(`\nLOCY now bundles llama.cpp ${LLAMA_RELEASE} in vendor/llama.`)
