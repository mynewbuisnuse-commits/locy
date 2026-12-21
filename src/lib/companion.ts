// LOCY — this app was made by Abalayla (Ammar)

type MilestoneReason = 'first-chat' | 'first-download' | 'hundred'
type CelebrateReason = MilestoneReason | 'level-up' | 'streak' | 'mission' | 'freeze'

export type CompanionSignal =
  | { type: 'attach' }
  | { type: 'model-fail' }
  | { type: 'thumbs-up' }
  | { type: 'thumbs-down' }
  | { type: 'celebrate'; reason: CelebrateReason; title?: string; say?: string }

export const SIGNAL_EVENT = 'locy:companion'
export const STARTED_EVENT = 'locy:generation-started'
export const FINISHED_EVENT = 'locy:generation-finished'

export function signal(detail: CompanionSignal) {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent<CompanionSignal>(SIGNAL_EVENT, { detail }))
}

const SHOW_KEY = 'locy.companion.show'
const CORNER_KEY = 'locy.companion.corner'
const STATS_KEY = 'locy.companion.stats'

export type Corner = 'br' | 'bl' | 'tr' | 'tl'

function readKey(key: string): string | null {
  try { return localStorage.getItem(key) } catch { return null }
}
function writeKey(key: string, value: string) {
  try { localStorage.setItem(key, value) } catch {  }
}

export function readShow(): boolean {
  return readKey(SHOW_KEY) !== 'off'
}

export function readCorner(): Corner {
  const value = readKey(CORNER_KEY)
  return value === 'bl' || value === 'tr' || value === 'tl' ? value : 'br'
}
export function writeCorner(corner: Corner) {
  writeKey(CORNER_KEY, corner)
}

let heroes = 0
const heroListeners = new Set<() => void>()

export function registerHero(): () => void {
  heroes += 1
  heroListeners.forEach((listener) => listener())
  return () => {
    heroes = Math.max(0, heroes - 1)
    heroListeners.forEach((listener) => listener())
  }
}

interface Stats { messages: number; downloaded: boolean }

function readStats(): Stats {
  try {
    const raw = JSON.parse(readKey(STATS_KEY) || '{}') as Partial<Stats>
    return { messages: Number(raw.messages) || 0, downloaded: Boolean(raw.downloaded) }
  } catch {
    return { messages: 0, downloaded: false }
  }
}
function writeStats(stats: Stats) {
  writeKey(STATS_KEY, JSON.stringify(stats))
}

export function noteMessageSent() {
  const stats = readStats()
  stats.messages += 1
  writeStats(stats)
  if (stats.messages === 1) signal({ type: 'celebrate', reason: 'first-chat' })
  else if (stats.messages === 100) signal({ type: 'celebrate', reason: 'hundred' })
}

export function noteModelDownloaded() {
  const stats = readStats()
  if (stats.downloaded) return
  stats.downloaded = true
  writeStats(stats)
  signal({ type: 'celebrate', reason: 'first-download' })
}

type DayPart = 'morning' | 'afternoon' | 'evening' | 'late'

export function dayPart(date: Date = new Date()): DayPart {
  const hour = date.getHours()
  if (hour >= 23 || hour < 5) return 'late'
  if (hour < 12) return 'morning'
  if (hour < 17) return 'afternoon'
  return 'evening'
}

export const GREETING: Record<DayPart, string> = {
  morning: 'Good morning.',
  afternoon: 'Good afternoon.',
  evening: 'Good evening.',
  late: 'Still up?',
}

// 25 short greetings per day part, each 2-3 words including the name
export const NAMED_GREETINGS: Record<DayPart, readonly string[]> = {
  morning: [
    'Morning, {name}', 'Good morning, {name}', 'Hey {name}', 'Hi {name}', 'Hello {name}',
    'Early bird {name}', 'Rise {name}', "Sun's up {name}", 'Fresh start {name}', 'Coffee first {name}',
    'Bright day {name}', 'Up early {name}', 'Morning sunshine {name}', 'Wake up {name}', 'New day {name}',
    'Ready {name}?', 'Sleepy {name}?', 'Breakfast time {name}', 'Dawn patrol {name}', 'First light {name}',
    'Hello sunshine {name}', 'Morning star {name}', 'Early riser {name}', 'Daybreak {name}', 'Morning vibes {name}',
  ],
  afternoon: [
    'Afternoon, {name}', 'Good afternoon, {name}', 'Hey {name}', 'Hi {name}', 'Hello {name}',
    'Midday {name}', 'Lunch time {name}', 'Halfway there {name}', 'Sunny side {name}', 'Afternoon {name}',
    'Still going {name}?', 'Warm hours {name}', 'Post-lunch {name}', 'Keep going {name}', 'Golden hour {name}',
    'Day planner {name}', 'Noon vibes {name}', 'Tea break {name}', 'Focus time {name}', 'Bright noon {name}',
    'Slow afternoon {name}', 'Hello midday {name}', 'Afternoon sun {name}', 'Check in {name}', 'Half day {name}',
  ],
  evening: [
    'Evening, {name}', 'Good evening, {name}', 'Hey {name}', 'Hi {name}', 'Hello {name}',
    'Sunset {name}', 'Golden hour {name}', 'Winding down {name}', 'Evening {name}', 'Late light {name}',
    'Dusk {name}', 'Calm night {name}', 'Dinner time {name}', 'Cozy evening {name}', 'Stars soon {name}',
    'Twilight {name}', 'Soft light {name}', "Day's end {name}", 'Relax {name}', 'Evening breeze {name}',
    'Warm lights {name}', 'Moonrise {name}', 'Quiet hours {name}', 'Settle in {name}', 'Hello dusk {name}',
  ],
  late: [
    'Late night, {name}', 'Still up {name}?', 'Night owl {name}', 'Insomnia {name}?', 'Sleep {name}?',
    'Midnight {name}', 'Moonlight {name}', 'Quiet night {name}', "Can't sleep {name}?", 'Dark hours {name}',
    'Hey nightowl {name}', 'Bedtime {name}?', 'Late shift {name}', 'Stars out {name}', 'Whisper hours {name}',
    'One more {name}?', 'Tired {name}?', 'Night shift {name}', 'Dreamland {name}', 'Sleepy yet {name}?',
    'Owl hours {name}', 'Moon high {name}', 'Rest soon {name}?', 'Late buddy {name}', 'Silent night {name}',
  ],
}

// stable pick per name per day, so the greeting does not change on every render
export function namedGreeting(name: string, date: Date = new Date()): string {
  const part = dayPart(date)
  const pool = NAMED_GREETINGS[part]
  const seed = `${name}|${part}|${date.toDateString()}`
  let hash = 0
  for (const ch of seed) hash = (hash * 31 + (ch.codePointAt(0) || 0)) >>> 0
  return pool[hash % pool.length]
}

export const MILESTONE: Record<MilestoneReason, { title: string; say: string }> = {
  'first-chat': { title: 'Your first chat', say: 'Your first chat. Welcome!' },
  'first-download': { title: 'Your first model is ready', say: 'Your first model is ready!' },
  hundred: { title: '100 messages', say: '100 messages. We make a good team!' },
}
