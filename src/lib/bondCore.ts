// LOCY — this app was made by Abalayla (Ammar)

export function dayKey(date: Date = new Date()): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function daysBetween(a: string, b: string): number {
  const [ay, am, ad] = a.split('-').map(Number)
  const [by, bm, bd] = b.split('-').map(Number)
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000)
}

export const LEVELS = [
  { id: 'seed', name: 'Seed', at: 0 },
  { id: 'sprout', name: 'Sprout', at: 25 },
  { id: 'sapling', name: 'Sapling', at: 80 },
  { id: 'bloom', name: 'Bloom', at: 180 },
  { id: 'grove', name: 'Grove', at: 360 },
  { id: 'evergreen', name: 'Evergreen', at: 700 },
] as const

export function levelFor(xp: number): number {
  let level = 0
  LEVELS.forEach((entry, index) => { if (xp >= entry.at) level = index })
  return level
}

interface LevelProgress {
  level: number
  into: number
  span: number
  remaining: number
  ratio: number
  max: boolean
}

export function progressFor(xp: number): LevelProgress {
  const level = levelFor(xp)
  const next = LEVELS[level + 1]
  if (!next) return { level, into: Math.max(0, xp - LEVELS[level].at), span: 0, remaining: 0, ratio: 1, max: true }
  const span = next.at - LEVELS[level].at
  const into = xp - LEVELS[level].at
  return { level, into, span, remaining: next.at - xp, ratio: Math.min(1, into / span), max: false }
}

type StickerId =
  | 'front' | 'happy' | 'wave' | 'sit'
  | 'excited' | 'thinking' | 'thumbs' | 'point'
  | 'shy' | 'cheer' | 'tablet' | 'ponder'
  | 'love' | 'surprised' | 'jump' | 'run'
  | 'nap' | 'confused' | 'sad' | 'angry'

export const STICKERS: { id: StickerId; name: string; level: number }[] = [
  { id: 'front', name: 'Ready', level: 0 },
  { id: 'happy', name: 'Happy', level: 0 },
  { id: 'wave', name: 'Hello', level: 0 },
  { id: 'sit', name: 'Cozy', level: 0 },
  { id: 'excited', name: 'Excited', level: 1 },
  { id: 'thinking', name: 'Thinking', level: 1 },
  { id: 'thumbs', name: 'Thumbs up', level: 1 },
  { id: 'point', name: 'Look here', level: 1 },
  { id: 'shy', name: 'Shy', level: 2 },
  { id: 'cheer', name: 'Cheering', level: 2 },
  { id: 'tablet', name: 'Reading', level: 2 },
  { id: 'ponder', name: 'Pondering', level: 2 },
  { id: 'love', name: 'Love', level: 3 },
  { id: 'surprised', name: 'Surprised', level: 3 },
  { id: 'jump', name: 'Jumping', level: 3 },
  { id: 'run', name: 'On the run', level: 3 },
  { id: 'nap', name: 'Napping', level: 4 },
  { id: 'confused', name: 'Confused', level: 4 },
  { id: 'sad', name: 'Sad', level: 4 },
  { id: 'angry', name: 'Grumpy', level: 4 },
]

export const unlockedStickers = (level: number) => STICKERS.filter((sticker) => sticker.level <= level)

export function nextSticker(level: number) {
  return STICKERS.find((sticker) => sticker.level === level + 1) ?? null
}

export type MissionKind = 'message' | 'attach' | 'vote' | 'play'
type MissionId = 'ask3' | 'show' | 'rate' | 'hello' | 'chat5'

interface MissionDef { id: MissionId; kind: MissionKind; goal: number; text: string }

export const MISSIONS: MissionDef[] = [
  { id: 'ask3', kind: 'message', goal: 3, text: 'Ask Locy 3 questions today' },
  { id: 'show', kind: 'attach', goal: 1, text: 'Show Locy a picture or a file' },
  { id: 'rate', kind: 'vote', goal: 1, text: "Rate one of Locy's answers" },
  { id: 'hello', kind: 'play', goal: 3, text: 'Say hi to Locy: tap her 3 times' },
  { id: 'chat5', kind: 'message', goal: 5, text: 'Have a longer chat: send 5 messages' },
]

export function missionFor(day: string, allowPlay = true): MissionDef {
  const pool = allowPlay ? MISSIONS : MISSIONS.filter((mission) => mission.kind !== 'play')
  let hash = 0
  for (const char of day) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return pool[hash % pool.length]
}

export const XP = { visit: 5, message: 2, messageDailyCap: 20, mission: 15 } as const
const STREAK_BONUS: Record<number, number> = { 3: 10, 7: 25, 14: 40, 30: 75, 60: 100, 100: 150, 365: 300 }
const MAX_FREEZES = 2
const FREEZE_EVERY = 7

export interface BondState {
  v: 1
  name: string
  nameAsked: boolean
  xp: number
  streak: number
  best: number
  freezes: number
  days: number
  lastDay: string
  seenLevel: number
  today: { day: string; messageXp: number; mission: { id: MissionId; progress: number; done: boolean } }
}

export function emptyBond(): BondState {
  return {
    v: 1, name: '', nameAsked: false, xp: 0, streak: 0, best: 0, freezes: 0, days: 0, lastDay: '', seenLevel: 0,
    today: { day: '', messageXp: 0, mission: { id: 'ask3', progress: 0, done: false } },
  }
}

export function normalizeBond(raw: unknown): BondState {
  const base = emptyBond()
  if (!raw || typeof raw !== 'object') return base
  const r = raw as Partial<BondState> & { today?: Partial<BondState['today']> & { mission?: Partial<BondState['today']['mission']> } }
  const num = (value: unknown, fallback = 0) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback)
  const ids = MISSIONS.map((mission) => mission.id)
  const missionId = ids.includes(r.today?.mission?.id as MissionId) ? (r.today!.mission!.id as MissionId) : base.today.mission.id
  const state: BondState = {
    v: 1,
    name: typeof r.name === 'string' ? r.name.slice(0, 24) : '',
    nameAsked: Boolean(r.nameAsked),
    xp: num(r.xp),
    streak: num(r.streak),
    best: num(r.best),
    freezes: Math.min(MAX_FREEZES, num(r.freezes)),
    days: num(r.days),
    lastDay: typeof r.lastDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.lastDay) ? r.lastDay : '',
    seenLevel: num(r.seenLevel),
    today: {
      day: typeof r.today?.day === 'string' ? r.today.day : '',
      messageXp: num(r.today?.messageXp),
      mission: { id: missionId, progress: num(r.today?.mission?.progress), done: Boolean(r.today?.mission?.done) },
    },
  }
  state.best = Math.max(state.best, state.streak)
  state.seenLevel = Math.min(Math.max(state.seenLevel, 0), levelFor(state.xp))
  return state
}

export type BondEvent =
  | { type: 'level-up'; level: number }
  | { type: 'streak'; days: number; bonus: number }
  | { type: 'freeze-earned' }
  | { type: 'mission-done' }

export type Welcome =
  | { kind: 'streak'; streak: number }
  | { kind: 'missed'; days: number; streak: number }
  | { kind: 'long'; days: number }
  | { kind: 'saved'; streak: number; days: number }

interface Step { state: BondState; events: BondEvent[]; welcome: Welcome | null }

const clone = (state: BondState): BondState => ({ ...state, today: { ...state.today, mission: { ...state.today.mission } } })

function addXp(state: BondState, amount: number, events: BondEvent[]) {
  if (amount <= 0) return
  state.xp += amount
  const level = levelFor(state.xp)
  if (level > state.seenLevel) {
    state.seenLevel = level
    events.push({ type: 'level-up', level })
  }
}

export function touch(input: BondState, day: string, allowPlay = true): Step {
  const state = clone(input)
  const events: BondEvent[] = []
  let welcome: Welcome | null = null

  if (state.lastDay === day) return { state, events, welcome }
  if (state.lastDay && daysBetween(state.lastDay, day) < 0) return { state, events, welcome }

  const previous = state.streak
  if (!state.lastDay) {
    state.streak = 1
  } else {
    const gap = daysBetween(state.lastDay, day)
    if (gap === 1) {
      state.streak += 1
      if (state.streak >= 2) welcome = { kind: 'streak', streak: state.streak }
    } else {
      const missed = gap - 1
      if (state.freezes >= missed && missed <= MAX_FREEZES && previous > 0) {
        state.freezes -= missed
        state.streak += 1
        welcome = { kind: 'saved', streak: state.streak, days: gap }
      } else {
        state.streak = 1
        welcome = gap >= 7 ? { kind: 'long', days: gap } : { kind: 'missed', days: gap, streak: previous }
      }
    }
  }

  state.days += 1
  state.best = Math.max(state.best, state.streak)
  state.lastDay = day
  state.today = { day, messageXp: 0, mission: { id: missionFor(day, allowPlay).id, progress: 0, done: false } }

  addXp(state, XP.visit, events)
  const bonus = STREAK_BONUS[state.streak]
  if (bonus) {
    addXp(state, bonus, events)
    events.push({ type: 'streak', days: state.streak, bonus })
  }
  if (state.streak > 0 && state.streak % FREEZE_EVERY === 0 && state.freezes < MAX_FREEZES) {
    state.freezes += 1
    events.push({ type: 'freeze-earned' })
  }
  return { state, events, welcome }
}

export function recordMessage(input: BondState, day: string, allowPlay = true): Step {
  const first = touch(input, day, allowPlay)
  const state = first.state
  const events = first.events
  const room = XP.messageDailyCap - state.today.messageXp
  if (room > 0) {
    const gain = Math.min(XP.message, room)
    state.today.messageXp += gain
    addXp(state, gain, events)
  }
  progressMission(state, 'message', events)
  return { state, events, welcome: first.welcome }
}

export function recordAction(input: BondState, day: string, kind: Exclude<MissionKind, 'message'>, allowPlay = true): Step {
  const first = touch(input, day, allowPlay)
  progressMission(first.state, kind, first.events)
  return first
}

function progressMission(state: BondState, kind: MissionKind, events: BondEvent[]) {
  const mission = state.today.mission
  const def = MISSIONS.find((entry) => entry.id === mission.id)
  if (!def || def.kind !== kind || mission.done) return
  mission.progress = Math.min(def.goal, mission.progress + 1)
  if (mission.progress >= def.goal) {
    mission.done = true
    addXp(state, XP.mission, events)
    events.push({ type: 'mission-done' })
  }
}

export function cleanName(value: string): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, 24)
}

export function missionView(state: BondState, day: string, allowPlay = true) {
  const live = state.today.day === day
  const def = live ? MISSIONS.find((entry) => entry.id === state.today.mission.id) ?? missionFor(day, allowPlay) : missionFor(day, allowPlay)
  return {
    def,
    progress: live ? state.today.mission.progress : 0,
    done: live ? state.today.mission.done : false,
  }
}
