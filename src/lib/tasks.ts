// LOCY — this app was made by Abalayla (Ammar)

const MIN_TASK_CHARS = 8
const MAX_TASKS = 4

export function orderSourceIds(ids: string[], focusedId?: string | null): string[] {
  const focused = String(focusedId || '')
  if (!focused || !ids.includes(focused)) return ids
  return [focused, ...ids.filter((id) => id !== focused)]
}

export function splitTasks(message: string): string[] {
  const original = String(message ?? '').trim()
  if (!original) return []
  const normalized = original.replace(/[٠-٩۰-۹]/g, (digit) => {
    const code = digit.charCodeAt(0)
    return String(code <= 0x0669 ? code - 0x0660 : code - 0x06f0)
  })
  const marker = /(?:^|\s)(\d{1,2})\s*[).\-–]\s+/g
  const markers: Array<{ start: number; end: number; atLineStart: boolean }> = []
  let match: RegExpExecArray | null
  while ((match = marker.exec(normalized))) {
    const end = match.index + match[0].length
    if (/\d/.test(normalized[end] || '')) continue
    const digitIndex = match.index + match[0].search(/\d/)
    const lineBegin = normalized.lastIndexOf('\n', digitIndex - 1) + 1
    markers.push({
      start: match.index,
      end,
      atLineStart: normalized.slice(lineBegin, digitIndex).trim() === '',
    })
  }
  if (markers.length < 2) return [original]
  if (markers[0].start !== 0 && !markers.every((entry) => entry.atLineStart)) return [original]
  const items: string[] = []
  for (let index = 0; index < markers.length; index += 1) {
    const end = index + 1 < markers.length ? markers[index + 1].start : original.length
    const text = original.slice(markers[index].end, end).trim()
    if (text.length >= MIN_TASK_CHARS) items.push(text)
  }
  if (items.length < 2) return [original]
  return items.slice(0, MAX_TASKS)
}
