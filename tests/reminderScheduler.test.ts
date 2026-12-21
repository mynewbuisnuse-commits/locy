// LOCY — this app was made by Abalayla (Ammar)
import { describe, expect, it } from 'vitest'
import { cleanItems, createScheduler, GRACE_MS, MAX_ITEMS, STALE_MS } from '../electron/lib/reminderScheduler.js'

const MIN = 60_000
const HOUR = 60 * MIN

interface Shown { at: number; title: string; body: string }

function harness(start = 1_000_000) {
  let clock = start
  let next: { due: number; fn: () => void } | null = null
  const shown: Shown[] = []
  const scheduler = createScheduler({
    now: () => clock,
    setTimer: (fn: () => void, ms: number) => { next = { due: clock + ms, fn }; return 1 },
    clearTimer: () => { next = null },
    show: (item: Shown) => { shown.push(item) },
  })
  const advance = (ms: number) => {
    clock += ms
    while (next && next.due <= clock) {
      const run = next
      next = null
      run.fn()
    }
  }
  const sleepThrough = (ms: number) => { clock += ms; if (next) { const run = next; next = null; run.fn() } }
  return { scheduler, shown, advance, sleepThrough, now: () => clock, armed: () => next !== null }
}

const item = (at: number, body = 'hi') => ({ at, title: 'Locy', body })

describe('cleaning the plan', () => {
  it('drops past, empty and malformed items and keeps order', () => {
    const cleaned = cleanItems([item(500), item(3000, '  '), null, 'x', item(2000, 'b'), item(1500, 'a'), { at: 'soon', body: 'z' }], 1000)
    expect(cleaned.map((i: Shown) => i.body)).toEqual(['a', 'b'])
  })
  it('caps the length and trims long text', () => {
    const many = Array.from({ length: 40 }, (_, i) => item(2000 + i))
    expect(cleanItems(many, 1000)).toHaveLength(MAX_ITEMS)
    expect(cleanItems([item(2000, 'x'.repeat(500))], 1000)[0].body.length).toBe(240)
  })
  it('accepts anything and returns an empty plan for nonsense', () => {
    expect(cleanItems(undefined, 0)).toEqual([])
    expect(cleanItems('nope' as never, 0)).toEqual([])
  })
})

describe('firing', () => {
  it('shows a reminder at its time, then arms the next', () => {
    const h = harness()
    h.scheduler.setPlan([item(h.now() + HOUR, 'one'), item(h.now() + 2 * HOUR, 'two')])
    h.advance(HOUR - MIN)
    expect(h.shown).toHaveLength(0)
    h.advance(MIN)
    expect(h.shown.map((s) => s.body)).toEqual(['one'])
    expect(h.scheduler.pending()).toHaveLength(1)
    h.advance(HOUR)
    expect(h.shown.map((s) => s.body)).toEqual(['one', 'two'])
    expect(h.armed()).toBe(false)
  })

  it('replacing the plan cancels the old one', () => {
    const h = harness()
    h.scheduler.setPlan([item(h.now() + HOUR, 'old')])
    h.scheduler.setPlan([item(h.now() + 3 * HOUR, 'new')])
    h.advance(2 * HOUR)
    expect(h.shown).toHaveLength(0)
    h.advance(HOUR)
    expect(h.shown.map((s) => s.body)).toEqual(['new'])
  })

  it('an empty plan switches everything off', () => {
    const h = harness()
    h.scheduler.setPlan([item(h.now() + HOUR)])
    expect(h.scheduler.setPlan([])).toBe(0)
    expect(h.armed()).toBe(false)
    h.advance(5 * HOUR)
    expect(h.shown).toHaveLength(0)
  })

  it('after a long sleep shows only the newest fresh reminder, never a pile', () => {
    const h = harness()
    const t = h.now()
    h.scheduler.setPlan([item(t + HOUR, 'a'), item(t + 2 * HOUR, 'b'), item(t + 3 * HOUR, 'c'), item(t + 10 * HOUR, 'later')])
    h.sleepThrough(3 * HOUR + MIN)
    expect(h.shown.map((s) => s.body)).toEqual(['c'])
    expect(h.scheduler.pending().map((s: Shown) => s.body)).toEqual(['later'])
  })

  it('drops a reminder that is too old to be true', () => {
    const h = harness()
    const t = h.now()
    h.scheduler.setPlan([item(t + HOUR, 'stale'), item(t + 20 * HOUR, 'later')])
    h.sleepThrough(HOUR + STALE_MS + MIN)
    expect(h.shown).toHaveLength(0)
    expect(h.scheduler.pending().map((s: Shown) => s.body)).toEqual(['later'])
  })

  it('treats an alarm that comes slightly early as due', () => {
    const h = harness()
    const t = h.now()
    h.scheduler.setPlan([item(t + HOUR, 'on time')])
    h.sleepThrough(HOUR - GRACE_MS + 1000)
    expect(h.shown.map((s) => s.body)).toEqual(['on time'])
  })

  it('keeps going if showing one fails', () => {
    let clock = 0
    let next: { due: number; fn: () => void } | null = null
    const seen: string[] = []
    const scheduler = createScheduler({
      now: () => clock,
      setTimer: (fn: () => void, ms: number) => { next = { due: clock + ms, fn }; return 1 },
      clearTimer: () => { next = null },
      show: (i: Shown) => { seen.push(i.body); if (i.body === 'boom') throw new Error('no display') },
    })
    scheduler.setPlan([item(HOUR, 'boom'), item(3 * HOUR, 'fine')])
    clock = HOUR; (next as { fn: () => void } | null)?.fn()
    clock = 3 * HOUR; (next as { fn: () => void } | null)?.fn()
    expect(seen).toEqual(['boom', 'fine'])
  })
})
