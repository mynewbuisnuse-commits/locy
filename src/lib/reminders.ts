// LOCY — this app was made by Abalayla (Ammar)
import { bridge, type ReminderItem } from '@/lib/bridge'
import { dayKey, getBond, missionView, nextSticker, progressFor, subscribeBond } from '@/lib/bond'
import { readShow } from '@/lib/companion'
import { t, tf } from '@/lib/i18n'
import { DEFAULT_PREFS, normalizePrefs, planReminders, type PlannedReminder, type ReminderPrefs } from '@/lib/reminderCore';

export * from '@/lib/reminderCore'

const KEY = 'locy.reminders.v1'

function read(): ReminderPrefs {
  try { return normalizePrefs(JSON.parse(localStorage.getItem(KEY) || 'null')) } catch { return { ...DEFAULT_PREFS } }
}

let prefs = read()

const GENERIC = [
  'Got a question? I am right here.',
  'Stuck on something? Tell me and we will figure it out.',
  'Taking a quick break? Ask me anything.',
  'I was just thinking about you.',
  'Want to learn something new in five minutes? I am ready.',
]
const NAMED = [
  '{name}, got a minute? I have a tip for you.',
  'Hi {name}! Your Locy is right here.',
  '{name}, what are we working on?',
]

interface Words { name: string; streak: number; mission: string; xpToNext: number | null }

function reminderText(item: PlannedReminder, words: Words): string {
  switch (item.kind) {
    case 'mission': return tf("Today's mission: {mission}. +15 XP", { mission: words.mission })
    case 'streak': return tf('Your {days}-day streak is waiting. Come say hi!', { days: words.streak })
    case 'tease': return tf('Only {xp} XP until a new sticker. Want a peek?', { xp: words.xpToNext ?? 0 })
    case 'comeback-1': return t('I missed you! Come say hi?')
    case 'comeback-3': return t('It has been a few days. I kept your seat warm.')
    case 'named': return tf(NAMED[Math.floor(item.variant / 2) % NAMED.length], { name: words.name })
    default: return t(GENERIC[item.variant % GENERIC.length])
  }
}

function buildPlan(now: number = Date.now()): ReminderItem[] {
  const bond = getBond()
  const progress = progressFor(bond.xp)
  const mission = missionView(bond, dayKey(new Date(now)), readShow())
  const words: Words = {
    name: bond.name,
    streak: bond.streak,
    mission: t(mission.def.text),
    xpToNext: nextSticker(progress.level) ? progress.remaining : null,
  }
  const planned = planReminders({
    now, prefs, hasName: Boolean(bond.name), streak: bond.streak, missionOpen: !mission.done, xpToNext: words.xpToNext,
  })
  const title = t('Locy')
  return planned.map((item) => ({ at: item.at, title, body: reminderText(item, words) }))
}

let timer: ReturnType<typeof setTimeout> | undefined

function replanReminders(now: number = Date.now()) {
  void bridge.reminders.schedule(prefs.mode === 'off' ? [] : buildPlan(now)).catch(() => {  })
}

function replanSoon() {
  if (typeof window === 'undefined') return
  clearTimeout(timer)
  timer = setTimeout(() => replanReminders(), 1200)
}

export function startReminders() {
  if (typeof window === 'undefined') return
  subscribeBond(replanSoon)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') replanReminders() })
  window.addEventListener('pagehide', () => replanReminders())
  window.addEventListener('blur', replanSoon)
  replanSoon()
}
