// LOCY — this app was made by Abalayla (Ammar)
import { describe, expect, it } from 'vitest'
import {
  cleanName, dayKey, daysBetween, emptyBond, levelFor, LEVELS, MISSIONS, missionFor, missionView, nextSticker, normalizeBond,
  progressFor, recordAction, recordMessage, STICKERS, touch, unlockedStickers, XP,
  type BondState,
} from './bondCore'

function live(days: string[], start: BondState = emptyBond()): BondState {
  return days.reduce((state, day) => touch(state, day).state, start)
}

describe('days', () => {
  it('formats the local day', () => {
    expect(dayKey(new Date(2026, 10, 9))).toBe('2026-11-09')
  })
  it('counts whole days across month ends and daylight saving', () => {
    expect(daysBetween('2026-11-29', '2026-11-30')).toBe(1)
    expect(daysBetween('2026-02-27', '2026-03-02')).toBe(3)
    expect(daysBetween('2026-03-28', '2026-03-30')).toBe(2)
    expect(daysBetween('2026-11-30', '2026-11-29')).toBe(-1)
  })
})

describe('levels', () => {
  it('starts as a seed and grows with XP', () => {
    expect(levelFor(0)).toBe(0)
    expect(levelFor(24)).toBe(0)
    expect(levelFor(25)).toBe(1)
    expect(levelFor(10_000)).toBe(LEVELS.length - 1)
  })
  it('reports progress inside a level', () => {
    expect(progressFor(30)).toEqual({ level: 1, into: 5, span: 55, remaining: 50, ratio: 5 / 55, max: false })
    expect(progressFor(5000).max).toBe(true)
    expect(progressFor(5000).remaining).toBe(0)
  })
})

describe('stickers', () => {
  it('covers every pose once, four per level, and Seed is not empty', () => {
    expect(STICKERS).toHaveLength(20)
    expect(new Set(STICKERS.map((sticker) => sticker.id)).size).toBe(20)
    expect(unlockedStickers(0)).toHaveLength(4)
    expect(unlockedStickers(4)).toHaveLength(20)
    expect(unlockedStickers(5)).toHaveLength(20)
  })
  it('teases the next unlock until there is none', () => {
    expect(nextSticker(0)?.level).toBe(1)
    expect(nextSticker(4)).toBeNull()
  })
})

describe('streaks', () => {
  it('starts at one and does not double count a day', () => {
    const first = touch(emptyBond(), '2026-11-01')
    expect(first.state.streak).toBe(1)
    expect(first.welcome).toBeNull()
    const again = touch(first.state, '2026-11-01')
    expect(again.state).toEqual(first.state)
    expect(again.events).toEqual([])
  })

  it('grows on consecutive days and welcomes the person back each morning', () => {
    const step = touch(touch(emptyBond(), '2026-11-01').state, '2026-11-02')
    expect(step.state.streak).toBe(2)
    expect(step.welcome).toEqual({ kind: 'streak', streak: 2 })
  })

  it('gives a streak freeze on day seven and rewards the milestone', () => {
    const days = Array.from({ length: 6 }, (_, i) => `2026-11-0${i + 1}`)
    const state = live(days)
    const seventh = touch(state, '2026-11-07')
    expect(seventh.state.streak).toBe(7)
    expect(seventh.state.freezes).toBe(1)
    expect(seventh.events).toContainEqual({ type: 'streak', days: 7, bonus: 25 })
    expect(seventh.events).toContainEqual({ type: 'freeze-earned' })
  })

  it('uses a freeze to cover one missed day, quietly', () => {
    let state = live(Array.from({ length: 7 }, (_, i) => `2026-11-0${i + 1}`))
    expect(state.freezes).toBe(1)
    const step = touch(state, '2026-11-09')
    expect(step.state.streak).toBe(8)
    expect(step.state.freezes).toBe(0)
    expect(step.welcome).toEqual({ kind: 'saved', streak: 8, days: 2 })
    state = step.state
  })

  it('starts fresh, without taking XP or best streak away, when there is no freeze', () => {
    const state = live(['2026-11-01', '2026-11-02', '2026-11-03'])
    const xp = state.xp
    const step = touch(state, '2026-11-06')
    expect(step.state.streak).toBe(1)
    expect(step.state.best).toBe(3)
    expect(step.state.xp).toBeGreaterThan(xp)
    expect(step.welcome).toEqual({ kind: 'missed', days: 3, streak: 3 })
  })

  it('marks a long absence differently', () => {
    const step = touch(live(['2026-11-01']), '2026-11-20')
    expect(step.welcome).toEqual({ kind: 'long', days: 19 })
    expect(step.state.streak).toBe(1)
  })

  it('never punishes a clock that moved backwards', () => {
    const state = live(['2026-11-05', '2026-11-06'])
    const step = touch(state, '2026-11-02')
    expect(step.state).toEqual(state)
  })

  it('never holds more than two freezes', () => {
    const days: string[] = []
    for (let i = 0; i < 28; i += 1) days.push(dayKey(new Date(2026, 0, 1 + i)))
    expect(live(days).freezes).toBe(2)
  })
})

describe('XP and the daily message cap', () => {
  it('awards the visit once a day', () => {
    expect(touch(emptyBond(), '2026-11-01').state.xp).toBe(XP.visit)
  })

  it('stops paying for messages after the daily cap, but still counts the mission', () => {
    let state = touch(emptyBond(), '2026-11-01').state
    for (let i = 0; i < 30; i += 1) state = recordMessage(state, '2026-11-01').state
    expect(state.today.messageXp).toBe(XP.messageDailyCap)
    expect(state.xp).toBeLessThanOrEqual(XP.visit + XP.messageDailyCap + XP.mission)
  })

  it('resets the cap on a new day', () => {
    let state = touch(emptyBond(), '2026-11-01').state
    for (let i = 0; i < 12; i += 1) state = recordMessage(state, '2026-11-01').state
    state = recordMessage(state, '2026-11-02').state
    expect(state.today.messageXp).toBe(XP.message)
  })

  it('announces a level-up exactly once', () => {
    let state = emptyBond()
    const seen: number[] = []
    for (let i = 0; i < 40; i += 1) {
      const step = recordMessage(state, `2026-11-${String((i % 28) + 1).padStart(2, '0')}`)
      state = step.state
      step.events.forEach((event) => { if (event.type === 'level-up') seen.push(event.level) })
    }
    expect(new Set(seen).size).toBe(seen.length)
    expect(seen[0]).toBe(1)
  })
})

describe('daily mission', () => {
  it('is the same all day and can skip the tap mission when Locy is hidden', () => {
    expect(missionFor('2026-11-14')).toEqual(missionFor('2026-11-14'))
    for (let d = 1; d <= 30; d += 1) {
      expect(missionFor(`2026-11-${String(d).padStart(2, '0')}`, false).kind).not.toBe('play')
    }
  })

  it('rotates through the whole set across a month', () => {
    const ids = new Set(Array.from({ length: 60 }, (_, d) => missionFor(dayKey(new Date(2026, 0, d + 1))).id))
    expect(ids.size).toBe(MISSIONS.length)
  })

  it('completes after the goal, pays once, and ignores other kinds', () => {
    const day = Array.from({ length: 30 }, (_, d) => dayKey(new Date(2026, 0, d + 1))).find((entry) => missionFor(entry).kind === 'message')!
    const goal = missionFor(day).goal
    let state = touch(emptyBond(), day).state
    state = recordAction(state, day, 'attach').state
    expect(state.today.mission.progress).toBe(0)
    let doneCount = 0
    for (let i = 0; i < goal + 3; i += 1) {
      const step = recordMessage(state, day)
      state = step.state
      doneCount += step.events.filter((event) => event.type === 'mission-done').length
    }
    expect(state.today.mission.done).toBe(true)
    expect(state.today.mission.progress).toBe(goal)
    expect(doneCount).toBe(1)
  })

  it('shows tomorrow-ready defaults before the day has started', () => {
    const view = missionView(emptyBond(), '2026-11-10')
    expect(view.progress).toBe(0)
    expect(view.done).toBe(false)
  })
})

describe('saved data', () => {
  it('survives garbage', () => {
    expect(normalizeBond(null)).toEqual(emptyBond())
    expect(normalizeBond('nope')).toEqual(emptyBond())
    const fixed = normalizeBond({ xp: -5, streak: 'x', freezes: 99, name: 'A'.repeat(100), lastDay: 'yesterday', today: { mission: { id: 'bogus' } } })
    expect(fixed.xp).toBe(0)
    expect(fixed.streak).toBe(0)
    expect(fixed.freezes).toBe(2)
    expect(fixed.name).toHaveLength(24)
    expect(fixed.lastDay).toBe('')
    expect(MISSIONS.map((mission) => mission.id)).toContain(fixed.today.mission.id)
  })

  it('round-trips real state', () => {
    const state = recordMessage(touch(emptyBond(), '2026-11-01').state, '2026-11-01').state
    expect(normalizeBond(JSON.parse(JSON.stringify(state)))).toEqual(state)
  })

  it('cleans names', () => {
    expect(cleanName('  Ahmed   Ali  ')).toBe('Ahmed Ali')
    expect(cleanName('')).toBe('')
  })
})
