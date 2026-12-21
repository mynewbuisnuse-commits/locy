// LOCY — this app was made by Abalayla (Ammar)
import { promises as fs } from 'node:fs'
import { createCanvas } from '@napi-rs/canvas'

const PAGE_W = 595
const PAGE_H = 842
const MARGIN = 56
const LINE_H = 22
const FONT_SIZE = 14
const MAX_WIDTH = PAGE_W - MARGIN * 2

const RTL = /[\u0590-\u08FF]/

function wrapLine(ctx, text, maxWidth) {
  const words = String(text).split(/\s+/)
  const lines = []
  let current = ''
  for (const word of words) {
    const test = current ? `${current} ${word}` : word
    if (ctx.measureText(test).width > maxWidth && current) {
      lines.push(current)
      current = word
    } else {
      current = test
    }
  }
  if (current) lines.push(current)
  return lines.length ? lines : ['']
}

 async function buildPdf({ title = 'LOCY', sections = [] } = {}) {
  const canvas = createCanvas(PAGE_W, PAGE_H)
  const ctx = canvas.getContext('2d')

  const pages = []
  let page = []
  let y = MARGIN
  const pushPage = () => { pages.push(page); page = []; y = MARGIN }
  const ensureSpace = (h) => { if (y + h > PAGE_H - MARGIN) pushPage() }

  const queue = []
  if (title) queue.push({ kind: 'title', text: String(title) })
  for (const section of sections) {
    if (section.heading) queue.push({ kind: 'heading', text: String(section.heading) })
    const body = String(section.body || '')
    for (const raw of body.split(/\n/)) {
      queue.push({ kind: 'body', text: raw })
    }
    queue.push({ kind: 'gap' })
  }

  for (const item of queue) {
    if (item.kind === 'gap') { y += 10; continue }
    const size = item.kind === 'title' ? 24 : item.kind === 'heading' ? 17 : FONT_SIZE
    ctx.font = `${item.kind === 'heading' || item.kind === 'title' ? '600 ' : ''}${size}px sans-serif`
    const rtl = RTL.test(item.text)
    const usable = MAX_WIDTH - (rtl ? 0 : 0)
    const lines = item.text ? wrapLine(ctx, item.text, usable) : ['']
    const lineH = Math.round(LINE_H * (size / FONT_SIZE))
    for (const line of lines) {
      ensureSpace(lineH)
      page.push({ text: line, size, kind: item.kind, x: MARGIN, y })
      y += lineH
    }
  }
  pushPage()

  const images = []
  for (let p = 0; p < pages.length; p += 1) {
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, PAGE_W, PAGE_H)
    ctx.textBaseline = 'top'
    for (const line of pages[p]) {
      const rtl = RTL.test(line.text)
      ctx.font = `${line.kind === 'heading' || line.kind === 'title' ? '600 ' : ''}${line.size}px sans-serif`
      ctx.fillStyle = line.kind === 'title' ? '#111111' : line.kind === 'heading' ? '#1a1a1a' : '#222222'
      if (rtl) {
        ctx.direction = 'rtl'
        ctx.textAlign = 'right'
        ctx.fillText(line.text, PAGE_W - MARGIN, line.y)
        ctx.direction = 'ltr'
        ctx.textAlign = 'start'
      } else {
        ctx.fillText(line.text, MARGIN, line.y)
      }
    }
    ctx.font = '10px sans-serif'
    ctx.fillStyle = '#999999'
    ctx.textAlign = 'center'
    ctx.fillText(`${p + 1} / ${pages.length}`, PAGE_W / 2, PAGE_H - 28)
    ctx.textAlign = 'start'
    images.push(canvas.toBuffer('image/jpeg', 88))
  }

  return assemblePdf(images, PAGE_W, PAGE_H)
}

function assemblePdf(jpegs, w, h) {
  const chunks = []
  let size = 0
  const offsets = []
  const push = (b) => { chunks.push(Buffer.from(b)); size += Buffer.byteLength(b) }
  const n = jpegs.length
  const nums = []
  let obj = 3
  for (let i = 0; i < n; i += 1) { nums.push(obj); obj += 3 }
  const fontN = obj
  push('%PDF-1.4\n')
  const pushObj = (i, spec) => { offsets[i] = size; push(`${i} 0 obj\n${spec}\nendobj\n`) }
  pushObj(1, '<< /Type /Catalog /Pages 2 0 R >>')
  pushObj(2, `<< /Type /Pages /Count ${n} /Kids [${nums.map((x) => `${x} 0 R`).join(' ')}] >>`)
  for (let i = 0; i < n; i += 1) {
    const [pnum, cnum, xnum] = [nums[i], nums[i] + 1, nums[i] + 2]
    pushObj(pnum, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Contents ${cnum} 0 R /Resources << /XObject << /Im0 ${xnum} 0 R >> >> >>`)
    const content = `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`
    pushObj(cnum, `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`)
    const jpg = jpegs[i]
    offsets[xnum] = size
    push(`${xnum} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>\nstream\n`)
    chunks.push(jpg); size += jpg.length
    push('\nendstream\nendobj\n')
  }
  pushObj(fontN, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  const xref = size
  push(`xref\n0 ${fontN + 1}\n0000000000 65535 f \n`)
  for (let i = 1; i <= fontN; i += 1) push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`)
  push(`trailer\n<< /Size ${fontN + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`)
  return Buffer.concat(chunks)
}

export async function writePdf(targetPath, options) {
  const buffer = await buildPdf(options)
  await fs.writeFile(targetPath, buffer)
  return { path: targetPath, bytes: buffer.length }
}
