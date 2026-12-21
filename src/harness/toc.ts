// LOCY — this app was made by Abalayla (Ammar)

export interface TocEntry {
  title: string
  page: number
  unit: string
  raw: string
}

const UNIT_LINE = /\bunit\s*([1-9]|one|two|three|four|five)\b/i

function latinDigits(text: string): string {
  return text.replace(/[\u0660-\u0669\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) & 0x0f))
}

function lastSentence(title: string): string {
  const parts = title.split(/(?:\.\s+|\?+\s+)(?=[A-Z])/)
  let tail = (parts.length > 1 ? parts[parts.length - 1] : title).trim()
  if (tail.length > 70) {
    const words = tail.split(/\s+/)
    let i = words.length
    while (i > 0 && (/^[A-Z][A-Za-z]+$/.test(words[i - 1]) || /^(and|of|the)$/i.test(words[i - 1]))) i -= 1
    const recovered = words.slice(i).join(' ')
    const capitals = recovered.split(/\s+/).filter((w) => /^[A-Z]/.test(w)).length
    if (capitals >= 3 && recovered.length >= 20 && recovered.length < tail.length) tail = recovered
  }
  return tail.trim() || title
}

function cleanTitle(title: string): string {
  return title
    .replace(/^[\s\-–—•·]+/, '')
    .replace(/[\s.,·…\-_]+$/, '')
    .replace(/\bless?on\s*[\)\]\(\[\d]*\s*/gi, '')
    .replace(/^[\s:：\-–—•·]+/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function unDottedLessons(text: string): TocEntry[] {
  const out: TocEntry[] = []
  for (const rawLine of String(text ?? '').split(/\r?\n/)) {
    const line = latinDigits(rawLine).replace(/\s+/g, ' ').trim()
    if (!line || !/\bless?on\b/i.test(line)) continue
    if (/[.·…]{2,}\s*\d{1,4}\s*$/.test(line)) continue
    const tail = /(\d{1,4})\s*$/.exec(line)
    if (!tail) continue
    const page = Number(tail[1])
    if (page < 1) continue
    const before = line.slice(0, tail.index).trim()
    const runs = [...before.matchAll(/(?:[A-Z][A-Za-z'’-]+)(?:\s+(?:[A-Z][A-Za-z'’-]+|and|of|the|with|in|to|for|on|a|an))*\s*/g)]
    const title = cleanTitle(runs.length ? runs[runs.length - 1][0] : before)
    if (title.length < 8 || !/[A-Za-z]{3,}/.test(title)) continue
    out.push({ title, page, unit: '', raw: line.slice(-120) })
  }
  return out
}

export function parsePlainContents(text: string): TocEntry[] {
  const out: TocEntry[] = []
  let unit = ''
  for (const rawLine of String(text ?? '').split(/\r?\n/)) {
    const line = latinDigits(rawLine).replace(/\s+/g, ' ').trim()
    if (!line) continue
    const unitLine = /^(unit|الوحدة)\s+([\d]{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|الأول|الأولى|الثاني|التاني|الثالث|التالت|الرابع|الخامس|السادس|السابع|الثامن|التاسع|العاشر)\b[\s:：–—-]*(.*)$/i.exec(line)
    if (unitLine && !/\d{1,3}\s*$/.test(line.replace(/^unit\s*\d+/i, '').trim())) {
      const words: Record<string, string> = {
        one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10',
        'الأول': '1', 'الأولى': '1', 'الثاني': '2', 'التاني': '2', 'الثالث': '3', 'التالت': '3',
        'الرابع': '4', 'الخامس': '5', 'السادس': '6', 'السابع': '7', 'الثامن': '8', 'التاسع': '9', 'العاشر': '10',
      }
      const number = words[unitLine[2]] || unitLine[2]
      if (/^\d+$/.test(number)) { unit = `Unit ${number}`; continue }
    }
    if (/[.·…]{2,}\s*\d{1,4}\s*$/.test(line)) continue
    const match = /^(.+?)[\s.·…]+(\d{1,3})\s*$/.exec(line)
    if (!match) continue
    const page = Number(match[2])
    if (!Number.isFinite(page) || page < 1) continue
    const title = cleanTitle(match[1])
    if (title.length < 3 || title.length > 90) continue
    if (!/[A-Za-z\u0600-\u06FF]{3,}/.test(title)) continue
    if (/^[.!?,;:]/.test(title)) continue
    if (/[.!?,;:]/.test(title)) continue
    if (title.split(/\s+/).length > 12) continue
    if (/^(contents|table of contents|revision|summary|index|glossary|المحتويات|الفهرس|فهرس المحتويات)\b/i.test(title)) continue
    out.push({ title, page, unit, raw: line.slice(-120) })
  }
  return out
}

export function parseToc(text: string): TocEntry[] {
  const sourceText = latinDigits(String(text ?? ''))
  const extra = unDottedLessons(sourceText)
  const raw = sourceText.replace(/\s+/g, ' ')
  const entries: TocEntry[] = []
  const matchers = [...raw.matchAll(/[.·…]+\s*(\d{1,4})(?=\s|$)/g)]
  let cursor = 0
  let unit = ''
  for (const match of matchers) {
    let page = Number(match[1])
    const before = raw.slice(cursor, match.index).trim()
    cursor = (match.index ?? 0) + match[0].length
    if (match[1].length === 1) {
      const joined = /^\s+(\d{2})(?=\s|$)/.exec(raw.slice(cursor))
      if (joined) {
        page = Number(match[1] + joined[1])
        cursor += joined[0].length
      }
    }
    if (!Number.isFinite(page) || page < 1 || !before) continue

    const unitHit = UNIT_LINE.exec(before)
    let title = before
    if (unitHit) {
      const word = unitHit[1].toLowerCase()
      const number = ({ one: '1', two: '2', three: '3', four: '4', five: '5' } as Record<string, string>)[word] || unitHit[1]
      unit = `Unit ${number}`
      title = before.slice(unitHit.index + unitHit[0].length)
    }
    title = cleanTitle(title)
    if (!title || /^(contents|revision|summary|last)/i.test(title)) continue
    if (!/[A-Za-z\u0600-\u06FF]{3,}/.test(title)) continue
    const tail = lastSentence(title)
    entries.push({ title: tail, page, unit, raw: before.slice(-120) })
  }
  const seen = new Set(entries.map((entry) => entry.page))
  const merged = [...entries, ...extra.filter((entry) => !seen.has(entry.page))]
    .sort((a, b) => a.page - b.page)
  let lastUnit = ''
  for (const entry of merged) {
    if (entry.unit) lastUnit = entry.unit
    else entry.unit = lastUnit
  }
  return merged
}

export function describeToc(toc: TocEntry[]): string {
  if (!toc.length) return ''
  return toc
    .map((entry) => `${entry.unit ? `${entry.unit} · ` : ''}${entry.title} — p. ${entry.page}`)
    .join('\n')
}
