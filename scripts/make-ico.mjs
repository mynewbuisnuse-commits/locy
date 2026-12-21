// LOCY — this app was made by Abalayla (Ammar)
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const src = path.join(root, 'public', 'icon-256.png')
const outDir = path.join(root, 'build')
const out = path.join(outDir, 'icon.ico')

const sizes = [16, 24, 32, 48, 64, 128, 256]
const image = await loadImage(src)

function draw(size) {
  const canvas = createCanvas(size, size)
  const ctx = canvas.getContext('2d')
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image, 0, 0, size, size)
  return ctx.getImageData(0, 0, size, size).data
}

function bmpTile(size, rgba) {
  const header = Buffer.alloc(40)
  header.writeUInt32LE(40, 0)
  header.writeInt32LE(size, 4)
  header.writeInt32LE(size * 2, 8)
  header.writeUInt16LE(1, 12)
  header.writeUInt16LE(32, 14)
  header.writeUInt32LE(0, 16)
  header.writeUInt32LE(0, 20)

  const pixels = Buffer.alloc(size * size * 4)
  for (let ry = 0; ry < size; ry++) {
    const srcRowY = size - 1 - ry
    const dstRow = ry
    for (let cx = 0; cx < size; cx++) {
      const si = (srcRowY * size + cx) * 4
      const di = (dstRow * size + cx) * 4
      pixels[di + 0] = rgba[si + 2]
      pixels[di + 1] = rgba[si + 1]
      pixels[di + 2] = rgba[si + 0]
      pixels[di + 3] = rgba[si + 3]
    }
  }

  const maskRow = Math.ceil(size / 8)
  const maskRowPadded = Math.ceil(maskRow / 4) * 4
  const mask = Buffer.alloc(size * maskRowPadded)

  return Buffer.concat([header, pixels, mask])
}

const tiles = sizes.map((size) => {
  const rgba = draw(size)
  const data = size >= 256 ? drawPng(size) : bmpTile(size, rgba)
  return { size, data }
})

function drawPng(size) {
  const canvas = createCanvas(size, size)
  const ctx = canvas.getContext('2d')
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image, 0, 0, size, size)
  return canvas.toBuffer('image/png')
}

const header = Buffer.alloc(6)
header.writeUInt16LE(0, 0)
header.writeUInt16LE(1, 2)
header.writeUInt16LE(sizes.length, 4)

const entries = []
let offset = 6 + sizes.length * 16
for (const { size, data } of tiles) {
  const e = Buffer.alloc(16)
  e[0] = size >= 256 ? 0 : size
  e[1] = size >= 256 ? 0 : size
  e.writeUInt16LE(1, 4)
  e.writeUInt16LE(32, 6)
  e.writeUInt32LE(data.length, 8)
  e.writeUInt32LE(offset, 12)
  entries.push({ e, data })
  offset += data.length
}

mkdirSync(outDir, { recursive: true })
writeFileSync(out, Buffer.concat([header, ...entries.map((x) => x.e), ...entries.map((x) => x.data)]))
console.log(`wrote ${out} (${(readFileSync(out).length / 1024).toFixed(1)} KB, ${sizes.length} sizes; BMP<256, PNG==256)`)
