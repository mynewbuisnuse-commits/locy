// LOCY — this app was made by Abalayla (Ammar)

import type { BookPage, HarnessDeps, HarnessLimits } from './types'

export async function loadRange(
  start: number,
  end: number,
  deps: Pick<HarnessDeps, 'loadPages'>,
  limits: HarnessLimits,
): Promise<BookPage[]> {
  const from = Math.max(1, Math.floor(start))
  const last = Math.floor(end)
  if (!Number.isFinite(last) || last < from) return []
  const to = Math.min(last, from + limits.readBatch * 4)
  let pages: BookPage[] = []
  try {
    pages = await deps.loadPages(from, to)
  } catch {
    if ((deps as HarnessDeps).isCancelled?.()) throw new CancelledError()
    return []
  }
  const byNumber = new Map<number, BookPage>()
  for (const page of pages || []) {
    if (!page || !Number.isFinite(Number(page.pageNumber))) continue
    const pageNumber = Number(page.pageNumber)
    if (pageNumber < from || pageNumber > to || byNumber.has(pageNumber)) continue
    byNumber.set(pageNumber, { pageNumber, text: String(page.text ?? '') })
  }
  return [...byNumber.values()]
    .sort((a, b) => a.pageNumber - b.pageNumber)
    .filter((page) => page.text.trim().length >= 40)
}

export class CancelledError extends Error {
  constructor() {
    super('Cancelled.')
    this.name = 'CancelledError'
  }
}

