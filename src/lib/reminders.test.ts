// LOCY — this app was made by Abalayla (Ammar)
import { describe, expect, it } from 'vitest'
import {
  COMEBACK_AFTER_HOURS, DEFAULT_PREFS, INTERVAL, isQuietHour, nextAllowed, normalizePrefs, planReminders, RUNWAY,
  type PlanContext, type ReminderPrefs,
} from './reminderCore'

const at = (y: number, mo: number, d: number, h: number, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime()
const hours = (ms: number) => new Date(ms).getHours()

const prefs = (over: Partial<ReminderPrefs> = {}): ReminderPrefs => ({ ...DEFAULT_PREFS, mode: 'hourly', ...over })
const ctx = (now: number, over: Partial<PlanContext> = {}): PlanContext => ({
  now, prefs: prefs(), hasName: false, streak: 0, missionOpen: false, xpToNext: null, ...over,
})

describe('quiet hours', () => {
  it('handles ranges that cross midnight', () => {
    expect(isQuietHour(23, 22, 8)).toBe(true)
    expect(isQuietHour(3, 22, 8)).toBe(true)
    expect(isQuietHour(8, 22, 8)).toBe(false)
    expect(isQuietHour(21, 22, 8)).toBe(false)
  })
  it('handles ranges inside one day, and no quiet time at all', () => {
    expect(isQuietHour(2, 1, 6)).toBe(true)
    expect(isQuietHour(6, 1, 6)).toBe(false)
    expect(isQuietHour(3, 5, 5)).toBe(false)
  })
  it('leaves allowed times alone and pushes quiet ones to the morning', () => {
    expect(nextAllowed(at(2026, 11, 29, 15, 30), 22, 8)).toBe(at(2026, 11, 29, 15, 30))
    expect(nextAllowed(at(2026, 11, 29, 23, 15), 22, 8)).toBe(at(2026, 11, 30, 8))
    expect(nextAllowed(at(2026, 11, 30, 3, 0), 22, 8)).toBe(at(2026, 11, 30, 8))
  })
  it('crosses a month end', () => {
    expect(nextAllowed(at(2026, 11, 30, 23, 0), 22, 8)).toBe(at(2026, 12, 1, 8))
  })
})

describe('the plan', () => {
  it('is empty when reminders are off', () => {
    expect(planReminders(ctx(at(2026, 11, 29, 12), { prefs: prefs({ mode: 'off' }) }))).toEqual([])
  })

  it('plans one reminder per hour through the day, then two gentle follow-ups', () => {
    const now = at(2026, 11, 29, 9)
    const plan = planReminders(ctx(now))
    expect(plan.slice(0, RUNWAY.hourly).map((p) => hours(p.at))).toEqual([10, 11, 12, 13, 14, 15])
    expect(plan.slice(-2).map((p) => p.kind)).toEqual(['comeback-1', 'comeback-3'])
    expect(plan).toHaveLength(RUNWAY.hourly + COMEBACK_AFTER_HOURS.length)
  })

  it('never plans inside quiet hours', () => {
    for (let h = 0; h < 24; h += 1) {
      for (const mode of ['hourly', '3h', 'daily'] as const) {
        const plan = planReminders(ctx(at(2026, 11, 29, h, 17), { prefs: prefs({ mode }) }))
        plan.forEach((p) => expect(isQuietHour(hours(p.at), 22, 8)).toBe(false))
      }
    }
  })

  it('moves an evening reminder to the next morning and carries on from there', () => {
    const plan = planReminders(ctx(at(2026, 11, 29, 21, 30)))
    expect(plan[0].at).toBe(at(2026, 11, 30, 8))
    expect(plan[1].at).toBe(at(2026, 11, 30, 9))
  })

  it('is always in order and never in the past', () => {
    for (let h = 0; h < 24; h += 1) {
      const now = at(2026, 11, 29, h, 40)
      const plan = planReminders(ctx(now, { streak: 4, missionOpen: true, hasName: true, xpToNext: 10 }))
      plan.forEach((p, i) => {
        expect(p.at > now).toBe(true)
        if (i > 0) expect(p.at > plan[i - 1].at).toBe(true)
      })
    }
  })

  it('goes quiet by itself: the runway is short and the follow-ups stop after three days', () => {
    const now = at(2026, 11, 29, 9)
    const plan = planReminders(ctx(now))
    expect(plan[plan.length - 1].at - now).toBeLessThanOrEqual(72 * 3_600_000 + 12 * 3_600_000)
  })

  it('spaces three-hour and daily modes correctly', () => {
    const now = at(2026, 11, 29, 9)
    const three = planReminders(ctx(now, { prefs: prefs({ mode: '3h' }) }))
    expect(three.slice(0, 3).map((p) => hours(p.at))).toEqual([12, 15, 18])
    const daily = planReminders(ctx(now, { prefs: prefs({ mode: 'daily' }) }))
    expect(daily).toHaveLength(RUNWAY.daily)
    expect(daily.map((p) => p.at - now)).toEqual([1, 2, 3].map((d) => d * INTERVAL.daily))
    expect(daily.some((p) => p.kind.startsWith('comeback'))).toBe(false)
  })
})

describe('what she says', () => {
  it('mentions an open mission once, today only', () => {
    const plan = planReminders(ctx(at(2026, 11, 29, 9), { missionOpen: true }))
    expect(plan.filter((p) => p.kind === 'mission')).toHaveLength(1)
    expect(plan[0].kind).toBe('mission')
    const late = planReminders(ctx(at(2026, 11, 29, 21, 30), { missionOpen: true }))
    expect(late.some((p) => p.kind === 'mission')).toBe(false)
  })

  it('only claims a streak for tomorrow, while it is still true', () => {
    const plan = planReminders(ctx(at(2026, 11, 29, 21, 30), { streak: 5 }))
    const streak = plan.filter((p) => p.kind === 'streak')
    expect(streak).toHaveLength(1)
    expect(new Date(streak[0].at).getDate()).toBe(30)
    expect(planReminders(ctx(at(2026, 11, 29, 9), { streak: 1 })).some((p) => p.kind === 'streak')).toBe(false)
  })

  it('teases a close sticker, and uses the name only when there is one', () => {
    const near = planReminders(ctx(at(2026, 11, 29, 9), { xpToNext: 12 }))
    expect(near.filter((p) => p.kind === 'tease')).toHaveLength(1)
    expect(planReminders(ctx(at(2026, 11, 29, 9), { xpToNext: 90 })).some((p) => p.kind === 'tease')).toBe(false)
    expect(planReminders(ctx(at(2026, 11, 29, 9))).some((p) => p.kind === 'named')).toBe(false)
    expect(planReminders(ctx(at(2026, 11, 29, 9), { hasName: true })).some((p) => p.kind === 'named')).toBe(true)
  })
})

describe('saved preferences', () => {
  it('repairs anything odd', () => {
    expect(normalizePrefs(null)).toEqual(DEFAULT_PREFS)
    expect(normalizePrefs({ mode: 'every-second', quietFrom: 99, quietTo: -1, asked: 1 })).toEqual({ ...DEFAULT_PREFS, asked: true })
    expect(normalizePrefs({ mode: 'hourly', quietFrom: 23, quietTo: 7 })).toEqual({ mode: 'hourly', quietFrom: 23, quietTo: 7, asked: false })
  })
  it('starts off: nothing is sent until the person says yes', () => {
    expect(DEFAULT_PREFS.mode).toBe('off')
  })
})
