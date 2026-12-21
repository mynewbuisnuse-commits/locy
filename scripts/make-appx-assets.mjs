// LOCY - this app was made by Abalayla (Ammar)
// Generates the MSIX tile assets from the app icon.
// Run: node scripts/make-appx-assets.mjs
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createCanvas, loadImage } from '@napi-rs/canvas'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const sourcePath = path.join(root, 'electron', 'icon-256.png')
const outDir = path.join(root, 'build', 'appx', 'assets')
const background = '#f4e0c6'

const targets = [
  { name: 'StoreLogo', width: 50, height: 50 },
  { name: 'Square44x44Logo', width: 44, height: 44 },
  { name: 'Square150x150Logo', width: 150, height: 150 },
  { name: 'Wide310x150Logo', width: 310, height: 150 },
]
const scales = [100, 200, 400]

mkdirSync(outDir, { recursive: true })
const icon = await loadImage(sourcePath)

for (const target of targets) {
  for (const scale of scales) {
    const width = Math.round(target.width * scale / 100)
    const height = Math.round(target.height * scale / 100)
    const canvas = createCanvas(width, height)
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = background
    ctx.fillRect(0, 0, width, height)
    const side = Math.min(width, height) * 0.86
    const x = (width - side) / 2
    const y = (height - side) / 2
    ctx.drawImage(icon, x, y, side, side)
    const buffer = canvas.toBuffer('image/png')
    if (scale === 100) writeFileSync(path.join(outDir, `${target.name}.png`), buffer)
    writeFileSync(path.join(outDir, `${target.name}.scale-${scale}.png`), buffer)
    console.log(`${target.name}.scale-${scale}.png ${width}x${height}`)
  }
}
