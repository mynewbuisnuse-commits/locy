// LOCY — this app was made by Abalayla (Ammar)
import { useSyncExternalStore } from 'react'
import {
  type BondEvent, type BondState, cleanName, dayKey, emptyBond, LEVELS, type MissionKind, normalizeBond,
  recordAction, recordMessage, touch, type Welcome,
} from '@/lib/bondCore'
import { readShow, signal } from '@/lib/companion'
import { t, tf } from '@/lib/i18n'

export * from '@/lib/bondCore'

const KEY = 'locy.bond.v1'

function read(): BondState {
  try { return normalizeBond(JSON.parse(localStorage.getItem(KEY) || 'null')) } catch { return emptyBond() }
}
function write(state: BondState) {
  try { localStorage.setItem(KEY, JSON.stringify(state)) } catch {  }
}

let state: BondState = read()
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
const snapshot = () => state

function commit(next: BondState) {
  state = next
  write(state)
  listeners.forEach((listener) => listener())
}

const allowPlay = () => readShow()

let pendingWelcome: Welcome | null = null
let pendingEvents: BondEvent[] = []

function celebrate(event: BondEvent) {
  if (event.type === 'level-up') {
    const level = LEVELS[event.level]
    signal({
      type: 'celebrate', reason: 'level-up',
      title: tf('The leaf grew: {level}', { level: t(level.name) }),
      say: t('The leaf on my head grew! I have new stickers for you.'),
    })
  } else if (event.type === 'streak') {
    signal({
      type: 'celebrate', reason: 'streak',
      title: tf('{days} days together', { days: event.days }),
      say: tf('{days} days in a row! I am so happy you keep coming back.', { days: event.days }),
    })
  } else if (event.type === 'mission-done') {
    signal({ type: 'celebrate', reason: 'mission', title: t('Daily mission done'), say: t('Mission done! See you tomorrow?') })
  } else if (event.type === 'freeze-earned') {
    signal({ type: 'celebrate', reason: 'freeze', title: t('A streak freeze for you'), say: t('A week together! I saved you a streak freeze. It covers a day you miss.') })
  }
}

const RANK: Record<BondEvent['type'], number> = { 'level-up': 4, streak: 3, 'freeze-earned': 2, 'mission-done': 1 }
function celebrateBest(events: BondEvent[]) {
  const best = [...events].sort((a, b) => RANK[b.type] - RANK[a.type])[0]
  if (best) celebrate(best)
}

function apply(step: { state: BondState; events: BondEvent[]; welcome: Welcome | null }, { quiet = false } = {}) {
  if (step.state !== state) commit(step.state)
  if (step.welcome) pendingWelcome = step.welcome
  if (quiet) pendingEvents.push(...step.events)
  else celebrateBest(step.events)
}

export function bondVisit() {
  apply(touch(state, dayKey(), allowPlay()), { quiet: true })
}

export const peekWelcome = () => pendingWelcome
export function consumeWelcome(): Welcome | null {
  const welcome = pendingWelcome
  pendingWelcome = null
  return welcome
}

export function flushBondEvents() {
  const events = pendingEvents
  pendingEvents = []
  celebrateBest(events)
}

export function bondMessage() {
  apply(recordMessage(state, dayKey(), allowPlay()))
}

export function bondAction(kind: Exclude<MissionKind, 'message'>) {
  apply(recordAction(state, dayKey(), kind, allowPlay()))
}

export function setBondName(name: string) {
  commit({ ...state, name: cleanName(name), nameAsked: true })
}

export function skipBondName() {
  if (!state.nameAsked) commit({ ...state, nameAsked: true })
}

export const getBond = snapshot
export const subscribeBond = subscribe

export function useBond(): BondState {
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}

export function welcomeLine(welcome: Welcome): { mood: 'love' | 'happy' | 'thumbs' | 'cheer'; say: string } {
  switch (welcome.kind) {
    case 'saved':
      return { mood: 'thumbs', say: tf('You were away, but I kept your streak safe. Day {streak}!', { streak: welcome.streak }) }
    case 'long':
      return { mood: 'love', say: t('Look who is back! I kept your seat warm.') }
    case 'missed':
      return { mood: 'love', say: tf('I missed you! It has been {days} days.', { days: welcome.days }) }
    default:
      return { mood: 'happy', say: tf('Day {streak} together. Nice to see you!', { streak: welcome.streak }) }
  }
}
