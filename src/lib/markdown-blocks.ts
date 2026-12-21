// LOCY — this app was made by Abalayla (Ammar)

type BlockquoteKind =
  | { kind: 'flashcard'; q: string; a: string }
  | { kind: 'callout'; label: string; text: string }
  | { kind: 'table'; label: string; caption?: string; head: string[]; rows: string[][] }

const isSeparatorRow = (cells: string[]) =>
  cells.length > 0 && cells.every((cell) => /^:?-{2,}:?$/.test(cell))

function parseTableBody(text: string): { caption?: string; head: string[]; rows: string[][] } | null {
  const rows = text
    .split('>')
    .map((segment) => segment.split('·').map((cell) => cell.trim()).filter(Boolean))
    .filter((row) => row.length > 0)
  if (rows.length < 2) return null
  let caption: string | undefined
  let rest = rows
  if (rest.length > 1 && rest[0].length === 1 && !isSeparatorRow(rest[0])) {
    caption = rest[0][0]
    rest = rest.slice(1)
  }
  const clean = rest.filter((row) => !isSeparatorRow(row))
  if (clean.length < 2 || clean[0].length < 2) return null
  const head = clean[0]
  const body = clean.slice(1).map((row) => {
    const cells = [...row]
    while (cells.length < head.length) cells.push('')
    return cells.slice(0, head.length)
  })
  return caption ? { caption, head, rows: body } : { head, rows: body }
}

export function parseBlockquote(text: string): BlockquoteKind | null {
  const lines = String(text || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  if (!lines.length) return null

  const qIndex = lines.findIndex((line) => /^Q\s*:/i.test(line))
  const aIndex = lines.findIndex((line) => /^A\s*:/i.test(line))
  if (qIndex >= 0 && aIndex > qIndex) {
    const q = lines.slice(qIndex, aIndex).join(' ').replace(/^Q\s*:\s*/i, '').trim()
    const a = lines.slice(aIndex).join(' ').replace(/^A\s*:\s*/i, '').trim()
    if (q && a) return { kind: 'flashcard', q, a }
  }

  const first = lines[0]
  const callout = /^\*\*([^*]{2,24}):\*\*\s*(.*)$/.exec(first) || /^([A-Z][A-Za-z ]{1,23}):\s+(.*)$/.exec(first)
  if (callout) {
    const label = callout[1].trim()
    const body = [callout[2], ...lines.slice(1)].join(' ').trim()
    if (body) {
      if (/^table$/i.test(label)) {
        const table = parseTableBody(body)
        if (table) return { kind: 'table', label, ...table }
      }
      return { kind: 'callout', label, text: body }
    }
  }
  return null
}
