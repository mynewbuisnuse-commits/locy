// LOCY — this app was made by Abalayla (Ammar)

export const GRACE_MS = 90_000
export const STALE_MS = 3 * 60 * 60 * 1000
export const MAX_ITEMS = 16
const MAX_TIMER = 2 ** 31 - 1

const clip = (value, max) => {
  const text = typeof value === 'string' ? value.trim() : ''
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`
}

export function cleanItems(items, now) {
  if (!Array.isArray(items)) return []
  const out = []
  for (const item of items) {
    if (out.length >= MAX_ITEMS) break
    if (!item || typeof item !== 'object') continue
    const at = Number(item.at)
    const body = clip(item.body, 240)
    if (!Number.isFinite(at) || at <= now || !body) continue
    out.push({ at, title: clip(item.title, 60), body })
  }
  return out.sort((a, b) => a.at - b.at)
}

export function createScheduler({ now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, show }) {
  let plan = []
  let timer = null

  function arm() {
    if (timer !== null) { clearTimer(timer); timer = null }
    if (!plan.length) return
    const delay = Math.min(MAX_TIMER, Math.max(1000, plan[0].at - now()))
    timer = setTimer(fire, delay)
    if (timer && typeof timer.unref === 'function') timer.unref()
  }

  function fire() {
    timer = null
    const current = now()
    let due = null
    const rest = []
    for (const item of plan) {
      if (item.at <= current + GRACE_MS) {
        if (item.at > current - STALE_MS) due = item
      } else {
        rest.push(item)
      }
    }
    plan = rest
    arm()
    if (due) {
      try { show(due) } catch {  }
    }
  }

  return {
    setPlan(items) {
      plan = cleanItems(items, now())
      arm()
      return plan.length
    },
    pending: () => plan.map((item) => ({ ...item })),
    stop() {
      if (timer !== null) { clearTimer(timer); timer = null }
      plan = []
    },
  }
}
