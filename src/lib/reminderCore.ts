// LOCY — this app was made by Abalayla (Ammar)

export type ReminderMode = 'off' | 'hourly' | '3h' | 'daily'

export interface ReminderPrefs {
  mode: ReminderMode
  quietFrom: number
  quietTo: number
  asked: boolean
}

export const DEFAULT_PREFS: ReminderPrefs = { mode: 'off', quietFrom: 22, quietTo: 8, asked: false }

const HOUR = 3_600_000
export const INTERVAL: Record<Exclude<ReminderMode, 'off'>, number> = { hourly: HOUR, '3h': 3 * HOUR, daily: 24 * HOUR }
export const RUNWAY: Record<Exclude<ReminderMode, 'off'>, number> = { hourly: 6, '3h': 5, daily: 3 }
export const COMEBACK_AFTER_HOURS = [24, 72] as const

type ReminderKind = 'mission' | 'streak' | 'tease' | 'named' | 'generic' | 'comeback-1' | 'comeback-3'

export interface PlannedReminder { at: number; kind: ReminderKind;  variant: number }

export interface PlanContext {
  now: number
  prefs: ReminderPrefs
  hasName: boolean
  streak: number
  missionOpen: boolean
  xpToNext: number | null
}

const hour = (value: unknown, fallback: number) => (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 23 ? value : fallback)

const MODES: ReminderMode[] = ['off', 'hourly', '3h', 'daily']

export function normalizePrefs(raw: unknown): ReminderPrefs {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_PREFS }
  const r = raw as Partial<ReminderPrefs>
  return {
    mode: MODES.includes(r.mode as ReminderMode) ? (r.mode as ReminderMode) : DEFAULT_PREFS.mode,
    quietFrom: hour(r.quietFrom, DEFAULT_PREFS.quietFrom),
    quietTo: hour(r.quietTo, DEFAULT_PREFS.quietTo),
    asked: Boolean(r.asked),
  }
}

export function isQuietHour(h: number, from: number, to: number): boolean {
  if (from === to) return false
  return from < to ? h >= from && h < to : h >= from || h < to
}

export function nextAllowed(ms: number, from: number, to: number): number {
  const date = new Date(ms)
  if (!isQuietHour(date.getHours(), from, to)) return ms
  const wake = new Date(ms)
  wake.setHours(to, 0, 0, 0)
  if (wake.getTime() <= ms) wake.setDate(wake.getDate() + 1)
  return wake.getTime()
}

const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString()
const nextDay = (a: number, b: number) => {
  const d = new Date(a)
  d.setDate(d.getDate() + 1)
  return d.toDateString() === new Date(b).toDateString()
}

export function planReminders(ctx: PlanContext): PlannedReminder[] {
  const { prefs, now } = ctx
  if (prefs.mode === 'off') return []
  const step = INTERVAL[prefs.mode]
  const runway = RUNWAY[prefs.mode]
  const out: PlannedReminder[] = []

  let at = now
  let missionUsed = false
  let streakUsed = false
  let teaseUsed = false
  for (let i = 0; i < runway; i += 1) {
    at = nextAllowed(at + step, prefs.quietFrom, prefs.quietTo)
    let kind: ReminderKind
    if (ctx.missionOpen && !missionUsed && sameDay(at, now)) { kind = 'mission'; missionUsed = true }
    else if (ctx.streak >= 2 && !streakUsed && nextDay(now, at)) { kind = 'streak'; streakUsed = true }
    else if (ctx.xpToNext !== null && ctx.xpToNext <= 20 && !teaseUsed && i > 0) { kind = 'tease'; teaseUsed = true }
    else kind = ctx.hasName && i % 2 === 0 ? 'named' : 'generic'
    out.push({ at, kind, variant: i })
  }

  if (prefs.mode !== 'daily') {
    COMEBACK_AFTER_HOURS.forEach((hours, index) => {
      const when = nextAllowed(now + hours * HOUR, prefs.quietFrom, prefs.quietTo)
      if (when > out[out.length - 1].at) out.push({ at: when, kind: index === 0 ? 'comeback-1' : 'comeback-3', variant: 0 })
    })
  }
  return out
}
