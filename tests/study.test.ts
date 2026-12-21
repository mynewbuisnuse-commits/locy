// LOCY — this app was made by Abalayla (Ammar)
import { it, vi } from 'vitest'
import { revisePart, cleanPart, runStudyLoop, StudyNotes } from '../electron/lib/study.js'

async function capture(opts: Record<string, unknown>) {
  let seen = { system: '', user: '' }
  const complete = async (payload: { system: string; user: string }) => {
    seen = { system: payload.system, user: payload.user }
    return 'A taught sentence about the new idea on this page.'
  }
  await revisePart({ complete, title: 'PONY', page: { pageNumber: 40, text: 'x'.repeat(200) }, ...opts } as never)
  return seen
}

it('hands the model the pages and the rules, and decides nothing for it', async () => {
  const seen = await capture({ place: { part: 3, parts: 10, start: 21, end: 26 } })
  if (!seen.user.includes('The pages to explain now')) throw new Error('pages block missing')
  if (/ALREADY cover these topics/i.test(seen.user)) throw new Error('topic ledger leaked back in')
  if (/finished work/i.test(seen.user)) throw new Error('pasted earlier prose leaked back in')
  if (!seen.user.includes('Never narrate your own work')) throw new Error('no narration rule')
  if (!seen.user.includes('do not reveal answers')) throw new Error('no exercise rule')
  if (!seen.user.includes('never quote it or guess what it meant')) throw new Error('no OCR rule')
})

it('opening part opens directly with the first idea', async () => {
  const seen = await capture({ place: { part: 1, parts: 10, start: 5, end: 10 } })
  if (!seen.user.includes('Begin directly with the first idea')) throw new Error('part 1 should open directly')
  if (seen.user.includes('Start with the NEW idea')) throw new Error('part 1 should not use the continuation rule')
})

it('cleanPart strips self-narration and scanner junk, keeps the lesson', () => {
  const raw = [
    'Let me start with Lesson 1, Unit 1, which covers these pages.',
    'Computational thinking is an organised way to solve problems.',
    'I need to be careful not to add anything beyond what is on the page.',
    'PONY - ICT Prep. 3 - First Term',
    'The user mentioned the previous pages.',
    'Algorithms are ordered steps.',
  ].join('\n')
  const out = cleanPart(raw)
  if (/Let me start/i.test(out)) throw new Error('narration kept: Let me start')
  if (/I need to be careful/i.test(out)) throw new Error('narration kept: careful')
  if (/PONY/i.test(out)) throw new Error('scanner header kept')
  if (/The user mentioned/i.test(out)) throw new Error('narration kept: user mentioned')
  if (!/Computational thinking is an organised way/.test(out)) throw new Error('real content lost')
  if (!/Algorithms are ordered steps/.test(out)) throw new Error('real content lost')
})

function makeNotes() {
  const writes: string[] = []
  const file = {
    async write(text: string) { writes.push(text) },
  }
  const notes = new StudyNotes(file, 'Test notes')
  return { notes, writes }
}

function makeSource(pageCount: number) {
  return {
    id: 'src',
    name: 'Test Book',
    pageCount,
    async pages(start: number, end: number) {
      const out = []
      for (let n = start; n <= end; n += 1) {
        out.push({ pageNumber: n, text: `Page ${n} explains one idea well enough to revise from. `.repeat(3) })
      }
      return out
    },
  }
}

function fakeComplete(options: { hold?: boolean; failPart?: number; onPart?: (part: number) => void } = {}) {
  const pending: Array<() => void> = []
  const completionOrder: number[] = []
  const carrySeen = new Map<number, boolean>()
  let inFlight = 0
  let maxInFlight = 0
  const complete = async (payload: { system?: string; user?: string }) => {
    const user = String(payload.user || '')
    const match = /This is part (\d+) of (\d+)/.exec(user)
    if (!match) return ''
    const part = Number(match[1])
    inFlight += 1
    maxInFlight = Math.max(maxInFlight, inFlight)
    carrySeen.set(part, /The last line of the previous part/.test(user))
    options.onPart?.(part)
    if (options.hold) await new Promise<void>((resolve) => pending.push(resolve))
    else await new Promise<void>((resolve) => setTimeout(resolve, 5))
    inFlight -= 1
    completionOrder.push(part)
    if (options.failPart === part) throw new Error(`part ${part} failed`)
    return `Body for part ${part}.`
  }
  return {
    complete,
    pending,
    completionOrder,
    carrySeen,
    get maxInFlight() { return maxInFlight },
  }
}

async function waitFor(check: () => boolean, timeout = 2000) {
  const start = Date.now()
  while (!check()) {
    if (Date.now() - start > timeout) throw new Error('timed out waiting')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

it('revises parts in parallel up to the cap and writes the notes in order', async () => {
  const { notes } = makeNotes()
  const fake = fakeComplete({ hold: true })
  const source = makeSource(6)
  const run = runStudyLoop({
    source,
    pages: source.pages,
    complete: fake.complete,
    notes,
    partMax: 2,
    request: '',
    scope: { kind: 'whole' },
  } as never)
  await waitFor(() => fake.pending.length === 3)
  if (fake.maxInFlight !== 3) throw new Error(`expected 3 calls in flight, saw ${fake.maxInFlight}`)
  for (const release of [...fake.pending].reverse()) release()
  await run
  const order = notes.parts.map((part: { index: number }) => part.index)
  if (JSON.stringify(order) !== JSON.stringify([1, 2, 3])) throw new Error(`notes out of order: ${order}`)
  if (JSON.stringify(fake.completionOrder) !== JSON.stringify([3, 2, 1])) throw new Error(`expected out-of-order completions, saw ${fake.completionOrder}`)
  for (const part of notes.parts) {
    if (!String(part.body).includes(`Body for part ${part.index}`)) throw new Error(`part ${part.index} body missing`)
  }
  if (fake.carrySeen.get(2) || fake.carrySeen.get(3)) throw new Error('carry-over leaked inside a parallel batch')
})

it('runs one part at a time on local llama and keeps carry-over between parts', async () => {
  const { notes } = makeNotes()
  const fake = fakeComplete()
  const source = makeSource(6)
  await runStudyLoop({
    source,
    pages: source.pages,
    complete: fake.complete,
    notes,
    partMax: 2,
    providerId: 'llamacpp',
    request: '',
    scope: { kind: 'whole' },
  } as never)
  if (fake.maxInFlight !== 1) throw new Error(`local llama must stay serial, saw ${fake.maxInFlight} in flight`)
  if (!fake.carrySeen.get(2) || !fake.carrySeen.get(3)) throw new Error('carry-over lost on the sequential path')
  const order = notes.parts.map((part: { index: number }) => part.index)
  if (JSON.stringify(order) !== JSON.stringify([1, 2, 3])) throw new Error(`notes out of order: ${order}`)
})

it('stops on cancellation and does not write the cancelled part', async () => {
  const { notes } = makeNotes()
  let cancelled = false
  const fake = fakeComplete({ onPart: (part) => { if (part === 2) cancelled = true } })
  const source = makeSource(6)
  let error: unknown = null
  try {
    await runStudyLoop({
      source,
      pages: source.pages,
      complete: fake.complete,
      notes,
      partMax: 2,
      providerId: 'llamacpp',
      request: '',
      scope: { kind: 'whole' },
      isCancelled: () => cancelled,
    } as never)
  } catch (caught) {
    error = caught
  }
  if (!/Cancelled/.test(String((error as Error)?.message))) throw new Error('expected a Cancelled error')
  if (notes.parts.length !== 1) throw new Error(`expected only part 1 to be saved, got ${notes.parts.length}`)
})

it('keeps the other parts when one part fails', async () => {
  const { notes } = makeNotes()
  const fake = fakeComplete({ failPart: 2 })
  const source = makeSource(6)
  await runStudyLoop({
    source,
    pages: source.pages,
    complete: fake.complete,
    notes,
    partMax: 2,
    request: '',
    scope: { kind: 'whole' },
  } as never)
  if (notes.parts.length !== 3) throw new Error(`expected all 3 parts, got ${notes.parts.length}`)
  const bodies = notes.parts.map((part: { body: string }) => String(part.body))
  if (!bodies[0].includes('Body for part 1')) throw new Error('part 1 lost')
  if (bodies[1] !== '') throw new Error('failed part should be empty')
  if (!bodies[2].includes('Body for part 3')) throw new Error('part 3 lost when part 2 failed')
})

it('stops launching parts once the deadline passes and says where it stopped', async () => {
  const { notes } = makeNotes()
  let clock = 1_000_000
  const now = vi.spyOn(Date, 'now').mockImplementation(() => clock)
  const fake = fakeComplete({ onPart: () => { clock += 601_000 } })
  const source = makeSource(6)
  try {
    await runStudyLoop({
      source,
      pages: source.pages,
      complete: fake.complete,
      notes,
      partMax: 2,
      providerId: 'llamacpp',
      request: '',
      scope: { kind: 'whole' },
    } as never)
  } finally {
    now.mockRestore()
  }
  if (notes.parts.length !== 1) throw new Error(`expected to stop after part 1, got ${notes.parts.length}`)
  if (!/Stopped after part 1 of 3/.test(notes.warn)) throw new Error(`deadline warning missing: ${notes.warn}`)
})
