// LOCY — this app was made by Abalayla (Ammar)

import type { BookMap, BookMapLine, BookSource, HarnessDeps, HarnessLimits, SourceRange } from './types'
import { parseToc, type TocEntry } from './toc'

const CONTENTS_SPAN = 1
const CONTENTS_PAGE_CHARS = 1100
const OPENING_SAMPLES = 40
const CONTENTS_SCAN_PAGES = 8

export async function buildBookMap(
  source: BookSource,
  deps: Pick<HarnessDeps, 'loadPage'>,
  limits: HarnessLimits,
): Promise<BookMap> {
  const total = Math.max(0, Number(source.pageCount) || 0)

  if (!total) {
    return { book: source.name, pageCount: 0, contents: '', lines: [], toc: [], ranges: [], text: `The book "${source.name}" has no readable pages.` }
  }

  const contentsPage = (Number(source.contentsPage) || 0) || (await findContentsPage(deps, total)) || 0
  let ranges = normaliseRanges(source.tocRanges, total, contentsPage)
    .filter((range) => !isContentsRange(range, contentsPage))

  const contentsParts: string[] = []
  const contentsFull: string[] = []
  let toc: TocEntry[] = []
  if (contentsPage) {
    const from = Math.max(1, contentsPage - CONTENTS_SPAN)
    const to = Math.min(total, contentsPage + CONTENTS_SPAN)
    for (let p = from; p <= to; p += 1) {
      const page = await safePage(deps, p)
      const text = String(page?.text || '')
        .replace(/\r\n?/g, '\n')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{2,}/g, '\n')
        .trim()
      if (!text) continue
      contentsParts.push(`Contents page ${p}:\n${text.slice(0, CONTENTS_PAGE_CHARS)}`)
      contentsFull.push(`Contents page ${p}:\n${text}`)
    }
    toc = parseToc(contentsFull.join('\n\n'))
    const firstLessonPage = Math.max(2, contentsPage + 1)
    if (toc.length >= 3 && toc.length <= 500) {
      const firstStructuredStart = ranges.length ? Math.min(...ranges.map((range) => range.startPage)) : firstLessonPage
      const lessons = rangesFromToc(toc, total, { minStartPage: firstLessonPage })
        .filter((range) => range.startPage >= firstStructuredStart && plausibleLesson(range.title, range.startPage, firstLessonPage)
          && !ranges.some((existing) => existing.level === 1 && Math.abs(existing.startPage - range.startPage) <= 3))
        .map((range) => {
          const host = ranges.find((candidate) => range.startPage >= candidate.startPage && range.startPage <= candidate.endPage)
          const title = host && /^Unit \d+ — /.test(range.title)
            ? range.title.replace(/^Unit \d+ — /, `${host.title} — `)
            : range.title
          return { ...range, title, level: 1, endPage: host ? Math.min(range.endPage, host.endPage) : range.endPage }
        })
      const seen = new Set(ranges.map((range) => `${range.title}|${range.startPage}`))
      ranges = [...ranges, ...lessons.filter((lesson) => !seen.has(`${lesson.title}|${lesson.startPage}`))]
        .sort((a, b) => a.startPage - b.startPage || (a.level ?? 0) - (b.level ?? 0))
    } else if (!ranges.length && toc.length) {
      ranges = rangesFromToc(toc, total, { minStartPage: firstLessonPage })
    }
  }
  const contents = contentsParts.join('\n\n')

  const head = `The book "${source.name}" has ${total} pages.`
  const rangesText = ranges.length
    ? `Contents:\n${ranges.map((range) => {
        const prep = [
          range.label ? `label: ${range.label}` : '',
          range.explanation ? range.explanation.slice(0, 160) : '',
          range.keywords?.length ? `keywords: ${range.keywords.slice(0, 8).join(', ')}` : '',
        ].filter(Boolean).join(' — ')
        return `- ${range.title} (pp. ${range.startPage}–${range.endPage})${prep ? ` — ${prep}` : ''}${range.topics?.length ? ` — main topics: ${range.topics.slice(0, 5).map((t) => t.slice(0, 36)).join('; ')}` : ''}`
      }).join('\n')}`
    : ''
  let budget = limits.mapChars - head.length - rangesText.length - (contents ? contents.length + 2 : 0)
  const lines: BookMapLine[] = []
  if (budget > 0) {
    const wanted = openingPages(total, ranges, contentsPage)
    let previous = ''
    for (const p of wanted) {
      if (budget <= 0) break
      const page = await safePage(deps, p)
      const text = normalise(page?.text)
      if (text.length < 20) continue
      const opening = text.slice(0, 96)
      if (sameHeader(opening, previous)) continue
      previous = opening
      lines.push({ page: p, opening })
      budget -= opening.length + 10
    }
  }

  const text = renderMap(head, contents, rangesText, lines, limits.mapChars)
  return { book: source.name, pageCount: total, contents, lines, toc, ranges, text }
}

function renderMap(head: string, contents: string, rangesText: string, lines: BookMapLine[], maxChars: number): string {
  const body = [
    rangesText || (contents ? contents : 'This book has no printed contents page.'),
    lines.length ? `Page openings:\n${lines.map((line) => `p. ${line.page}: ${line.opening}`).join('\n')}` : '',
  ].filter(Boolean).join('\n\n')
  return `${head}\n\n${body}`.slice(0, maxChars)
}

function openingPages(total: number, ranges: SourceRange[], contentsPage: number | null): number[] {
  const stride = Math.max(1, Math.ceil(total / OPENING_SAMPLES))
  const pages = new Set<number>()
  for (const range of ranges) pages.add(range.startPage)
  for (let p = 1; p <= total; p += stride) pages.add(p)
  return [...pages]
    .filter((p) => !(contentsPage && p >= contentsPage - CONTENTS_SPAN && p <= contentsPage + CONTENTS_SPAN))
    .sort((a, b) => a - b)
}

async function findContentsPage(deps: Pick<HarnessDeps, 'loadPage'>, total: number): Promise<number | null> {
  for (let p = 1; p <= Math.min(total, CONTENTS_SCAN_PAGES); p += 1) {
    const page = await safePage(deps, p)
    if (page && looksLikeContentsPage(String(page.text || ''))) return p
  }
  return null
}

export function looksLikeContentsPage(text: string): boolean {
  let hits = 0
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/\s+/g, ' ').trim()
    if (!line) continue
    if (!/(?:lesson|unit|chapter|درس|وحدة|فصل)\b/i.test(line)) continue
    if (/(?:page|p\.|صفحة)\s*\d{1,4}\s*$/i.test(line) || /[.·…]{2,}\s*\d{1,4}\s*$/.test(line)) hits += 1
    if (hits >= 2) return true
  }
  return false
}

function isContentsRange(range: SourceRange, contentsPage: number): boolean {
  if (!contentsPage) return false
  if (range.startPage > contentsPage || range.endPage < contentsPage) return false
  const name = `${range.title} ${range.label || ''}`
  return range.startPage === range.endPage || /contents|table of contents|index|course map|unit index|فهرس|المحتويات/i.test(name)
}

function normaliseRanges(input: SourceRange[] | undefined, total: number, contentsPage = 0): SourceRange[] {
  const parsed = (Array.isArray(input) ? input : [])
    .map((entry) => {
      const start = Math.floor(Number(entry?.startPage))
      const rawEnd = Math.floor(Number(entry?.endPage))
      if (!Number.isFinite(start) || start < 1 || start > total) return null
      const title = String(entry?.title || '').replace(/\s+/g, ' ').trim()
      if (!title) return null
      const range: SourceRange = { title, startPage: start, endPage: start }
      if (Number.isFinite(rawEnd) && rawEnd >= start) range.endPage = Math.min(rawEnd, total)
      if (typeof entry?.level === 'number') range.level = entry.level
      if (Array.isArray(entry?.topics)) {
        const topics = entry.topics.map((t) => String(t || '').replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 12)
        if (topics.length) range.topics = topics
      }
      if (typeof entry?.label === 'string' && entry.label.trim()) range.label = entry.label.replace(/\s+/g, ' ').trim().slice(0, 160)
      if (typeof entry?.explanation === 'string' && entry.explanation.trim()) range.explanation = entry.explanation.replace(/\s+/g, ' ').trim().slice(0, 400)
      if (Array.isArray(entry?.keywords)) {
        const keywords = entry.keywords.map((k) => String(k || '').replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 12)
        if (keywords.length) range.keywords = keywords
      }
      return range
    })
    .filter((entry): entry is SourceRange => entry !== null)
    .sort((a, b) => a.startPage - b.startPage)
  const cleaned = parsed.map((range, i) => (range.endPage > range.startPage
    ? range
    : { ...range, endPage: Math.min(total, (parsed[i + 1]?.startPage ?? total + 1) - 1) }))
    .filter((range) => range.endPage >= range.startPage)
  if (cleaned.length > 1) {
    const frontMatter = contentsPage || 2
    const real = cleaned.filter((range) => range.startPage > frontMatter
      || range.endPage - range.startPage + 1 <= Math.max(1, Math.floor(total * 0.55)))
    if (real.length) return real
  }
  return cleaned
}

function plausibleLesson(title: string, startPage: number, minStartPage = 3): boolean {
  if (startPage < minStartPage) return false
  return plausibleLessonTitle(title)
}

export function plausibleLessonTitle(title: string): boolean {
  if (title.length > 90) return false
  if (/^(preliminary|preface|foreword|front\s*matter|contents)\b/i.test(title.trim())) return false
  const letters = title.match(/[\p{L}]/gu)?.length || 0
  return letters / Math.max(1, title.length) >= 0.45
}

export function rangesFromToc(toc: TocEntry[], total: number, options: { minStartPage?: number } = {}): SourceRange[] {
  const minStartPage = options.minStartPage ?? 3
  const byPage = new Map<number, TocEntry>()
  for (const entry of toc) {
    if (entry.page >= 1 && entry.page <= total) byPage.set(entry.page, entry)
  }
  const entries = [...byPage.values()]
    .sort((a, b) => a.page - b.page)
    .map((entry) => ({ entry, title: entry.unit ? `${entry.unit} — ${entry.title}` : entry.title }))
    .filter(({ title, entry }) => entry.page >= minStartPage && plausibleLessonTitle(title))
  return entries.map(({ entry, title }, i) => ({
    title,
    startPage: entry.page,
    endPage: i + 1 < entries.length ? entries[i + 1].entry.page - 1 : total,
  }))
}

function sameHeader(a: string, b: string): boolean {
  if (!b) return false
  const head = (value: string) => value.toLowerCase().split(/\s+/).slice(0, 4).join(' ')
  return head(a) === head(b)
}

function normalise(text: unknown): string {
  return String(text ?? '').replace(/\s+/g, ' ').trim()
}

async function safePage(deps: Pick<HarnessDeps, 'loadPage'>, page: number) {
  try { return await deps.loadPage(page) } catch { return null }
}
