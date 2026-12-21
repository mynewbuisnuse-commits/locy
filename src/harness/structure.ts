// LOCY — this app was made by Abalayla (Ammar)

import { parseToc, parsePlainContents, type TocEntry } from './toc'
import { plausibleLessonTitle, rangesFromToc } from './map'
import type { SourceRange } from './types'

interface StructurePage {
  pageNumber: number
  text: string
}

interface BuiltStructure {
  ranges: SourceRange[]
  contentsPage: number | null
}

const LESSON_NUMBERS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5,
  six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
}

function cleanStructureLine(line: string): string {
  const compact = String(line || '').replace(/\s+/g, ' ').trim()
  if (!compact) return compact
  const tokens = compact.split(' ').filter(Boolean)
  if (tokens.length < 4 || tokens.filter((token) => /^[A-Z]$/.test(token)).length < 3) return compact
  const merged: string[] = []
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]
    if (!/^[A-Z]$/.test(token)) { merged.push(token); continue }
    let word = token
    let j = i + 1
    while (j < tokens.length && /^[A-Z]$/.test(tokens[j])) { word += tokens[j]; j += 1 }
    if (word.length === 1 && j < tokens.length && /^[A-Z][A-Za-z]+$/.test(tokens[j])) { word += tokens[j]; j += 1 }
    merged.push(word)
    i = j - 1
  }
  return merged.join(' ')
}

function lessonLabelsOnPage(text: string): Array<{ n: number; name: string }> {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((line) => cleanStructureLine(line))
    .filter(Boolean)
  const found: Array<{ n: number; name: string; index: number; total: number }> = []
  const pushName = (token: string, rawName: string, index: number, arabic: boolean) => {
    const n = LESSON_NUMBERS[token.toLowerCase()] || Number(token.replace(/[li]/gi, '1'))
    if (!Number.isFinite(n) || n < 1 || n > 15) return
    let name = rawName
      .replace(/\s+/g, ' ')
      .replace(/[|\[\]{}<>].*$/, '')
      .replace(/\s+\d{1,4}\s*$/, '')
      .replace(/\b(part|questions?)\b.*$/i, '')
      .trim()
    if (!arabic) name = name.replace(/[^A-Za-z0-9' &-].*$/, '').trim()
    if (name.length < 4) return
    if (arabic ? !/[\u0600-\u06FF]{3}/.test(name) : !/[A-Za-z]{3}/.test(name)) return
    found.push({ n, name, index, total: lines.length })
  }
  lines.forEach((line, index) => {
    const pattern = /lesson\s*(?:(\d{1,2})|(one|two|three|four|five|six|seven|eight|nine|ten))\b\s*[:+\-–—]?\s*([A-Za-z][^|\[\]]{2,70})|lesson\s*([li])\s*[:+\-–—]\s*([A-Za-z][^|\[\]]{2,70})/gi
    for (const match of line.matchAll(pattern)) {
      pushName(match[1] || match[2] || match[4], match[3] || match[5], index, false)
    }
    const arabicPattern = /الدرس\s*(الأول|الأولى|الثاني|التاني|الثالث|التالت|الرابع|الخامس|السادس|السابع|الثامن|التاسع|العاشر|\d{1,2})\s*[:：]?\s*([\u0600-\u06FF][^|\[\]]{2,70})/
    const arabicMatch = arabicPattern.exec(line)
    if (arabicMatch) {
      const wordNumbers: Record<string, number> = { 'الأول': 1, 'الأولى': 1, 'الثاني': 2, 'التاني': 2, 'الثالث': 3, 'التالت': 3, 'الرابع': 4, 'الخامس': 5, 'السادس': 6, 'السابع': 7, 'الثامن': 8, 'التاسع': 9, 'العاشر': 10 }
      const token = wordNumbers[arabicMatch[1]] ? String(wordNumbers[arabicMatch[1]]) : arabicMatch[1]
      pushName(token, arabicMatch[2], index, true)
    }
  })
  if (new Set(found.map((entry) => entry.n)).size > 1) return []
  return found
    .filter((entry) => entry.index >= entry.total - 6 || entry.index <= 3)
    .map(({ n, name }) => ({ n, name }))
}

function scanLessonRuns(byNum: Map<number, string>, from: number, to: number): Array<{ title: string; start: number; end: number }> {
  const entries: Array<{ p: number; label: { n: number; name: string } | null }> = []
  for (let p = from; p <= to; p += 1) {
    entries.push({ p, label: lessonLabelsOnPage(byNum.get(p) || '')[0] || null })
  }
  const runs: Array<{ n: number; names: string[]; start: number; end: number }> = []
  let current: { n: number; names: string[]; start: number; end: number } | null = null
  entries.forEach((entry, index) => {
    const label = entry.label
    if (!label) {
      if (current) current.end = entry.p
      return
    }
    if (!current) {
      current = { n: label.n, names: [label.name], start: entry.p, end: entry.p }
      runs.push(current)
      return
    }
    if (label.n === current.n) {
      current.end = entry.p
      current.names.push(label.name)
      return
    }
    const ahead = [entries[index + 1], entries[index + 2]]
      .filter((next): next is { p: number; label: { n: number; name: string } | null } => Boolean(next))
      .filter((next) => next.label?.n === label.n).length
    if (label.n !== current.n && ahead >= 1) {
      current.end = entry.p - 1
      current = { n: label.n, names: [label.name], start: entry.p, end: entry.p }
      runs.push(current)
    }
  })
  return runs
    .filter((run) => run.end - run.start + 1 >= 3)
    .map((run) => {
      const counts = new Map<string, number>()
      for (const name of run.names) counts.set(name, (counts.get(name) || 0) + 1)
      const title = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)[0][0]
      return { title: `Lesson ${run.n}: ${title}`, start: run.start, end: run.end }
    })
    .sort((a, b) => a.start - b.start)
}

function explicitLessonRuns(byNum: Map<number, string>, from: number, to: number): Array<{ title: string; start: number; end: number }> {
  const markers: Array<{ page: number; n: number }> = []
  for (let p = from; p <= to; p += 1) {
    const line = String(byNum.get(p) || '')
      .split(/\r?\n/)
      .map((entry) => cleanStructureLine(entry))
      .find(Boolean) || ''
    if (!line || line.length > 120) continue
    const stripped = line.replace(/^\s*\d{1,3}\s*(?:[|•·.\-–—:]\s*)?/, '')
    const match = /\blesson\s*(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\b/i.exec(stripped)
    const n = match ? unitHeadingNumber(match[1]) : null
    if (n) markers.push({ page: p, n })
  }
  if (!markers.length) return []
  const runs: Array<{ n: number; start: number; end: number }> = []
  for (const marker of markers) {
    const last = runs[runs.length - 1]
    if (last && marker.n === last.n) { last.end = marker.page; continue }
    if (last) last.end = Math.max(last.start, marker.page - 1)
    runs.push({ n: marker.n, start: marker.page, end: marker.page })
  }
  if (runs.length) runs[runs.length - 1].end = Math.max(runs[runs.length - 1].start, to)
  return runs.map((run) => ({ title: `Lesson ${run.n}`, start: run.start, end: Math.min(to, run.end) }))
}

const DOTTED_LINE = /^.{3,}[\s.·…]{2,}\d{1,4}\s*$/
const TAIL_NUMBER_LINE = /^.{3,}?\s\d{1,3}\s*$/

const CONTENTS_HEADING = /^(contents|table of contents|المحتويات|الفهرس|فهرس المحتويات)\b/i

function detectContentsPage(sorted: StructurePage[]): number | null {
  for (const page of sorted) {
    if (page.pageNumber > 20) break
    const lines = String(page.text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
    if (!lines.length) continue
    const dotted = lines.filter((line) => DOTTED_LINE.test(line)).length
    if (dotted >= 3) return page.pageNumber
    const headed = lines.slice(0, 3).some((line) => CONTENTS_HEADING.test(line))
    const tailNumbers = lines.filter((line) => TAIL_NUMBER_LINE.test(line)
      && /[A-Za-z\u0600-\u06FF]{3,}/.test(line)).length
    if (headed && tailNumbers >= 3) return page.pageNumber
    if (tailNumbers >= 8 && tailNumbers >= Math.ceil(lines.length * 0.5)) return page.pageNumber
  }
  return null
}

const STOP_WORDS = new Set(['the', 'and', 'of', 'in', 'to', 'for', 'on', 'with', 'a', 'an', 'at', 'by', 'or', 'is', 'are', 'was',
  'unit', 'chapter', 'part', 'section', 'lesson', 'book'])

function strongContentsPage(text: string): boolean {
  const lines = String(text || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  if (!lines.length) return false
  if (lines.slice(0, 3).some((line) => CONTENTS_HEADING.test(line))) return true
  const dotted = lines.filter((line) => DOTTED_LINE.test(line)).length
  if (dotted >= 3 && dotted >= Math.ceil(lines.length * 0.2)) return true
  const tailNumbers = lines.filter((line) => TAIL_NUMBER_LINE.test(line)
    && /[A-Za-z\u0600-\u06FF]{3,}/.test(line)).length
  return tailNumbers >= 8 && tailNumbers >= Math.ceil(lines.length * 0.5)
}

function fingerprintWords(title: string): string[] {
  const words = String(title || '')
    .toLowerCase()
    .replace(/[\u064b-\u065f\u0670]/g, '')
    .replace(/[^a-z0-9\u0600-\u06ff]+/g, ' ')
    .split(/\s+/)
    .filter((word) => word.length >= 3 && !STOP_WORDS.has(word))
  return [...new Set(words)]
}

function normalizePageText(text: string): string {
  return String(text || '')
    .toLowerCase()
    .replace(/[\u064b-\u065f\u0670]/g, '')
    .replace(/[^a-z0-9\u0600-\u06ff]+/g, ' ')
    .replace(/\s+/g, ' ')
}

function alignContentsPages(entries: TocEntry[], sorted: StructurePage[], contentsPage: number): TocEntry[] {
  if (entries.length < 3) return entries
  const pages = sorted
    .filter((page) => page.pageNumber > contentsPage)
    .map((page) => ({ pageNumber: page.pageNumber, text: normalizePageText(String(page.text || '').slice(0, 1400)) }))
  if (pages.length < 5) return entries
  const deltas: number[] = []
  for (const entry of entries.slice(0, 20)) {
    const words = fingerprintWords(entry.title)
    if (words.length < 2) continue
    let best: { page: number; score: number } | null = null
    for (const page of pages) {
      const hits = words.filter((word) => page.text.includes(word)).length
      const score = hits / words.length
      if (!best || score > best.score) best = { page: page.pageNumber, score }
    }
    if (best && best.score >= 0.75) deltas.push(best.page - entry.page)
  }
  if (deltas.length < 3) return entries
  const counts = new Map<number, number>()
  for (const delta of deltas) counts.set(delta, (counts.get(delta) || 0) + 1)
  const [mode, support] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]
  if (support < Math.max(3, Math.ceil(deltas.length * 0.6))) return entries
  if (mode === 0 || Math.abs(mode) < 2) return entries
  return entries.map((entry) => ({ ...entry, page: entry.page + mode }))
}

const UNIT_WORD_NUMBERS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
  'الأول': 1, 'الأولى': 1, 'الثاني': 2, 'التاني': 2, 'الثالث': 3, 'التالت': 3,
  'الرابع': 4, 'الخامس': 5, 'السادس': 6, 'السابع': 7, 'الثامن': 8, 'التاسع': 9, 'العاشر': 10,
}

const ROMAN_VALUES: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 }

function unitHeadingNumber(token: string): number | null {
  const latin = token.replace(/[\u0660-\u0669\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) & 0x0f))
  if (/^\d{1,3}$/.test(latin)) return Number(latin)
  const word = UNIT_WORD_NUMBERS[token] ?? UNIT_WORD_NUMBERS[latin.toLowerCase()]
  if (word) return word
  if (/^[ivxlcdm]{1,7}$/i.test(latin)) {
    let total = 0
    const upper = latin.toUpperCase()
    for (let i = 0; i < upper.length; i += 1) {
      const value = ROMAN_VALUES[upper[i].toLowerCase()]
      const next = ROMAN_VALUES[upper[i + 1]?.toLowerCase()] || 0
      total += value < next ? -value : value
    }
    return total >= 1 && total <= 100 ? total : null
  }
  return null
}

function unitHeadingRanges(sorted: StructurePage[], total: number, skipThrough = 0): SourceRange[] {
  type Hit = { kind: 'unit' | 'chapter' | 'part'; number: number; title: string; page: number }
  const hits: Hit[] = []
  const kindOf = (word: string): Hit['kind'] | null => {
    const lower = word.toLowerCase()
    if (/^(unit|الوحدة)$/.test(lower)) return 'unit'
    if (/^(chapter|section|الفصل)$/.test(lower)) return 'chapter'
    if (/^(part|book|appendix|الباب)$/.test(lower)) return 'part'
    return null
  }
  const byNum = new Map(sorted.map((page) => [page.pageNumber, String(page.text || '')]))
  const OUTCOMES = /learning outcomes|by the end of this unit|students will be able to|نواتج التعلم|نتائج التعلم|في نهاية هذه الوحدة/i
  const ROMAN_VALUES: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 }
  const romanValue = (roman: string): number => {
    let value = 0
    let previous = 0
    for (let i = roman.length - 1; i >= 0; i -= 1) {
      const current = ROMAN_VALUES[roman[i]] || 0
      value += current < previous ? -current : current
      previous = Math.max(previous, current)
    }
    return value
  }
  const bareHits: Hit[] = []
  const openingPage = (page: number): number => {
    for (let back = 4; back >= 1; back -= 1) {
      const text = byNum.get(page - back)
      if (text && OUTCOMES.test(text)) return page - back
    }
    return page
  }
  for (const page of sorted) {
    if (page.pageNumber <= skipThrough) continue
    const lines = String(page.text || '').split(/\r?\n/).map((line) => cleanStructureLine(line)).filter(Boolean)
    const candidates = lines.length > 12
      ? [...lines.slice(0, 6), ...lines.slice(-6)]
      : lines
    for (let candidateIndex = 0; candidateIndex < candidates.length; candidateIndex += 1) {
      const line = candidates[candidateIndex]
      if (line.length > 90 || /[.!?]\s*$/.test(line)) continue
      const stripped = line.replace(/^\s*\d{1,3}\s*(?:[|•·.\-–—:]\s*)?/, '')
      const bareRoman = candidateIndex < 6 ? /^([IVXLCDM]{1,7})\.?$/.exec(stripped) : null
      if (bareRoman) {
        const number = romanValue(bareRoman[1])
        if (number >= 1 && number <= 60) {
          bareHits.push({ kind: 'chapter', number, title: `Chapter ${bareRoman[1]}`, page: openingPage(page.pageNumber) })
          continue
        }
      }
      const match = /^(unit|chapter|section|part|book|appendix|الوحدة|الفصل|الباب)\s*([\d\u0660-\u0669\u06f0-\u06f9]{1,3}|[ivxlcdm]{1,7}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|الأول|الأولى|الثاني|التاني|الثالث|التالت|الرابع|الخامس|السادس|السابع|الثامن|التاسع|العاشر)\b\s*[:：.…\-–—]?\s*(.{0,70})$/i.exec(stripped)
      if (!match) continue
      const kind = kindOf(match[1])
      const number = unitHeadingNumber(match[2])
      if (!kind || !number) continue
      const rest = match[3].replace(/^\s*[:：.…\-–—·]+\s*/, '').replace(/\s+\d{1,4}\s*$/, '').trim()
      if (rest && /^[a-z]/.test(rest) && !/^[A-Z]{3,}/.test(rest)) continue
      const restTitle = /^(lesson|chapter|part|section)\b/i.test(rest) ? '' : rest
      const kindWord = match[1].replace(/\s+/g, ' ').trim()
      const kindTitle = /^[A-Z]{2,}$/.test(kindWord) ? `${kindWord[0]}${kindWord.slice(1).toLowerCase()}` : kindWord
      const title = `${kindTitle} ${match[2]}${restTitle ? ` — ${restTitle}` : ''}`
      hits.push({ kind, number, title, page: openingPage(page.pageNumber) })
    }
  }
  if (bareHits.length) {
    const earliest = new Map<number, Hit>()
    for (const hit of bareHits) {
      const existing = earliest.get(hit.number)
      if (!existing || hit.page < existing.page) earliest.set(hit.number, hit)
    }
    let expect = 1
    let lastPage = 0
    const run: Hit[] = []
    while (earliest.has(expect)) {
      const hit = earliest.get(expect) as Hit
      if (hit.page <= lastPage) break
      run.push(hit)
      lastPage = hit.page
      expect += 1
    }
    if (run.length >= 3) hits.push(...run)
  }
  const groups: Record<Hit['kind'], Hit[]> = { unit: [], chapter: [], part: [] }
  for (const hit of hits) {
    const existing = groups[hit.kind].find((entry) => entry.number === hit.number)
    if (!existing) {
      groups[hit.kind].push(hit)
      continue
    }
    if (hit.page < existing.page) {
      existing.page = hit.page
      existing.title = hit.title
    } else if (hit.page === existing.page && !existing.title.includes('—') && hit.title.length > existing.title.length) {
      existing.title = hit.title
    }
  }
  const kinds: Array<Hit['kind']> = ['unit', 'chapter', 'part']
  const picked = kinds.map((kind) => groups[kind].sort((a, b) => a.number - b.number)).find((list) => list.length >= 2) || []
  if (picked.length < 2) return []
  const ordered = [...picked].sort((a, b) => a.page - b.page)
  if (ordered.some((hit, i) => i > 0 && hit.page <= ordered[i - 1].page)) return []
  if (ordered.some((hit, i) => i > 0 && hit.number <= ordered[i - 1].number)) return []
  const runs = scanLessonRuns(byNum, sorted[0].pageNumber, total)
  const starts = ordered.map((hit) => hit.page)
  ordered.forEach((_hit, i) => {
    const firstRun = runs
      .filter((run) => run.start < starts[i] && run.start >= starts[i] - 6
        && /^Lesson\s*1\b/i.test(run.title)
        && (i === 0 || run.start > starts[i - 1]))
      .sort((a, b) => b.start - a.start)[0]
    if (firstRun) starts[i] = firstRun.start
  })
  return ordered.map((hit, i) => ({
    title: hit.title.length >= 4 ? hit.title : `Unit ${hit.number}`,
    level: 0,
    startPage: starts[i],
    endPage: Math.min(total, (starts[i + 1] || total + 1) - 1),
  }))
}

export function buildStructure(
  pages: StructurePage[],
  options: { priorToc?: SourceRange[]; contentsPage?: number | null } = {},
): BuiltStructure {
  const sorted = [...pages].sort((a, b) => a.pageNumber - b.pageNumber)
  if (!sorted.length) return { ranges: [], contentsPage: null }
  const total = sorted[sorted.length - 1].pageNumber
  const byNum = new Map(sorted.map((page) => [page.pageNumber, String(page.text || '')]))
  const priorToc = Array.isArray(options.priorToc) ? options.priorToc : []

  let contentsPage = options.contentsPage ?? null
  if (!contentsPage || contentsPage < 1 || contentsPage > total) contentsPage = detectContentsPage(sorted)

  let tocEntries: TocEntry[] = []
  let tocLessons: SourceRange[] = []
  if (contentsPage) {
    const parts: string[] = []
    for (let p = Math.max(1, contentsPage - 1); p <= Math.min(total, contentsPage + 1); p += 1) {
      const text = (byNum.get(p) || '').replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim()
      if (text) parts.push(text)
    }
    const contentsText = parts.join('\n\n')
    const strongContents = strongContentsPage(byNum.get(contentsPage) || parts.join('\n'))
    tocEntries = parseToc(contentsText)
    const plainEntries = strongContents ? parsePlainContents(contentsText) : []
    if (plainEntries.length) {
      const byPage = new Map<number, TocEntry>()
      for (const entry of [...tocEntries, ...plainEntries]) {
        if (!byPage.has(entry.page)) byPage.set(entry.page, entry)
      }
      tocEntries = [...byPage.values()].sort((a, b) => a.page - b.page)
    }
    if (strongContents) tocEntries = alignContentsPages(tocEntries, sorted, contentsPage)
    if (tocEntries.length >= 3) {
      tocLessons = rangesFromToc(tocEntries, total, { minStartPage: contentsPage + 1 })
        .filter((range) => range.startPage > contentsPage && plausibleLessonTitle(range.title))
    }
  }

  const saneUnits = (list: SourceRange[] | undefined): SourceRange[] => {
    const units = (Array.isArray(list) ? list : []).filter((e) => (e.level === 0 || e.level === undefined)
      && e.startPage >= 1 && e.startPage <= total && e.endPage >= e.startPage
      && String(e.title || '').trim().length >= 2
      && e.endPage - e.startPage + 1 <= Math.max(1, Math.floor(total * 0.6)))
    return units.length && units.length <= 40 ? units : []
  }

  const allRuns = scanLessonRuns(byNum, sorted[0].pageNumber, total)

  let units = saneUnits(priorToc)
  if (!units.length) {
    const grouped = new Map<string, number>()
    for (const entry of tocEntries) {
      if (entry.unit && !grouped.has(entry.unit)) grouped.set(entry.unit, entry.page)
    }
    const named = [...grouped.entries()].sort((a, b) => a[1] - b[1])
    const numbers = named.map(([name]) => Number(/unit\s*(\d+)/i.exec(name)?.[1] || 0))
    const rising = numbers.every((number, i) => number > 0 && (i === 0 || number > numbers[i - 1]))
    if (named.length && named.length <= 40) {
      const starts = named.map(([, start]) => start)
      const firstContentPage = [...tocEntries].map((entry) => entry.page).filter((page) => page > (contentsPage as number)).sort((a, b) => a - b)[0]
      if (firstContentPage && firstContentPage < starts[0]) starts[0] = firstContentPage
      units = named.map(([name], i) => ({
        title: rising ? name : `Unit ${i + 1}`,
        level: 0,
        startPage: starts[i],
        endPage: i + 1 < named.length ? starts[i + 1] - 1 : total,
      })).filter((unit) => unit.endPage >= unit.startPage && unit.startPage >= 1 && unit.startPage <= total)
    }
  }
  if (!units.length) {
    const headed = unitHeadingRanges(sorted, total, contentsPage || 0)
    if (headed.length >= 2) units = headed
  }
  if (!units.length && allRuns.length >= 2) {
    const derived: SourceRange[] = []
    let open: SourceRange | null = null
    for (const run of allRuns) {
      const n = Number((/^Lesson (\d+)/.exec(run.title) || [])[1] || 0)
      if (!open || (n === 1 && run !== allRuns[0])) {
        if (open) derived.push(open)
        open = { title: '', level: 0, startPage: run.start, endPage: total }
      }
    }
    if (open) derived.push(open)
    if (derived.length && derived.length <= 40) {
      derived.forEach((unit, i) => {
        unit.endPage = (derived[i + 1]?.startPage || total + 1) - 1
        const inside = tocLessons.find((lesson) => lesson.startPage >= unit.startPage && lesson.startPage <= unit.endPage)
        const prefix = inside && /^Unit\s*\d+\s*[—–-]/.test(inside.title) ? inside.title.split(/\s*[—–-]\s*/)[0] : ''
        unit.title = prefix || `Unit ${i + 1}`
      })
      units = derived.filter((unit) => unit.endPage >= unit.startPage)
    }
  }

  const lessonsIn = (from: number, to: number, unitTitle = '', backdateFirst = true): SourceRange[] => {
    const rewritePrefix = (title: string) => (unitTitle && /^Unit\s*\d+\s*[—–-]\s*/.test(title)
      ? title.replace(/^Unit\s*\d+\s*[—–-]\s*/, `${unitTitle} — `)
      : title)
    const tocInUnit: SourceRange[] = tocLessons
      .filter((lesson) => lesson.startPage >= from && lesson.startPage <= to)
      .map((lesson) => ({ ...lesson, title: rewritePrefix(lesson.title), level: 1 }))
    const scanned = scanLessonRuns(byNum, from, to)
    const enriched = scanned.map((run) => {
      const hit = tocLessons.find((lesson) => Math.abs(lesson.startPage - run.start) <= 3)
      return hit && hit.title.length >= 4
        ? { title: rewritePrefix(hit.title), level: 1, startPage: run.start, endPage: hit.endPage }
        : { title: run.title, level: 1, startPage: run.start, endPage: run.end }
    })
    const explicit = explicitLessonRuns(byNum, from, to)
    const lessons = tocInUnit.length >= 2
      ? tocInUnit
      : (explicit.length >= 2 && explicit.length > scanned.length
        ? explicit.map((run) => ({ title: run.title, level: 1, startPage: run.start, endPage: run.end }))
        : (enriched.length ? enriched : tocInUnit))
    const sortedLessons = [...lessons].sort((a, b) => a.startPage - b.startPage)
    const deduped: SourceRange[] = []
    for (const lesson of sortedLessons) {
      if (!deduped.length || deduped[deduped.length - 1].startPage !== lesson.startPage) deduped.push({ ...lesson })
    }
    if (backdateFirst && tocInUnit.length < 2 && deduped.length && deduped[0].startPage > from) {
      deduped[0] = { ...deduped[0], startPage: from }
    }
    return deduped
      .map((lesson, i) => ({
        ...lesson,
        endPage: Math.min(to, (deduped[i + 1]?.startPage || to + 1) - 1),
      }))
      .filter((lesson) => lesson.endPage >= lesson.startPage)
  }

  if (units.length) {
    const ranges: SourceRange[] = []
    for (const unit of units) {
      ranges.push({ title: unit.title, level: 0, startPage: unit.startPage, endPage: unit.endPage })
      ranges.push(...lessonsIn(unit.startPage, unit.endPage, unit.title))
    }
    return { ranges, contentsPage }
  }

  const lessons = lessonsIn(sorted[0].pageNumber, total, '', false)
  const bogusSingle = (list: SourceRange[]) => list.length === 1
    && (list[0].endPage - list[0].startPage + 1) > Math.max(1, Math.floor(total * 0.6))
  if (lessons.length && !bogusSingle(lessons)) return { ranges: lessons, contentsPage }
  if (priorToc.length) return { ranges: priorToc, contentsPage }
  if (tocLessons.length && !bogusSingle(tocLessons)) return { ranges: tocLessons, contentsPage }
  return { ranges: [], contentsPage }
}
