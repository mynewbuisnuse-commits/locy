// LOCY — this app was made by Abalayla (Ammar)
import { type CSSProperties, type PointerEvent as ReactPointerEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Mascot, type MascotMood } from '@/components/mascot'
import { bondAction, consumeWelcome, flushBondEvents, peekWelcome, welcomeLine } from '@/lib/bond'
import {
  type Corner, type CompanionSignal, FINISHED_EVENT, MILESTONE, readCorner, registerHero,
  SIGNAL_EVENT, STARTED_EVENT, writeCorner,
} from '@/lib/companion'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { useToast } from '@/state'

type Celebration = Extract<CompanionSignal, { type: 'celebrate' }>
const celebrationSay = (detail: Celebration) => detail.say ?? (detail.reason in MILESTONE ? t(MILESTONE[detail.reason as keyof typeof MILESTONE].say) : '')
const celebrationTitle = (detail: Celebration) => detail.title ?? (detail.reason in MILESTONE ? t(MILESTONE[detail.reason as keyof typeof MILESTONE].title) : '')

const TAP_POSES: MascotMood[] = ['jump', 'cheer', 'point', 'thumbs', 'ponder', 'wave']
const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

type Fx = 'hop' | 'shake' | 'dizzy' | 'hearts' | null
interface Moment { id: number; mood: MascotMood; say?: string; fx: Fx }

interface BatteryLike {
  level: number
  charging: boolean
  addEventListener: (name: string, cb: () => void) => void
  removeEventListener: (name: string, cb: () => void) => void
}

let bragged = false
let batteryWarned = false

interface CompanionProps {
  variant: 'hero' | 'floating'
  base?: MascotMood
  size?: number
  startAsleep?: boolean
  className?: string
}

export function Companion({ variant, base = 'happy', size = 72, startAsleep = false, className }: CompanionProps) {
  const hero = variant === 'hero'
  const rootRef = useRef<HTMLDivElement>(null)
  const [moment, setMoment] = useState<Moment | null>(null)
  const [busy, setBusy] = useState(false)
  const [asleep, setAsleep] = useState(startAsleep)
  const [corner, setCorner] = useState<Corner>(readCorner)
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null)

  const busyRef = useRef(false)
  const asleepRef = useRef(startAsleep)
  const momentTimer = useRef(0)
  const chainTimer = useRef(0)
  const idleTimer = useRef(0)
  const lastWake = useRef(0)
  const tapTimes = useRef<number[]>([])
  const tapPose = useRef(0)
  busyRef.current = busy
  asleepRef.current = asleep

  const show = useCallback((mood: MascotMood, say?: string, ms = 2400, fx: Fx = null, then?: () => void) => {
    window.clearTimeout(momentTimer.current)
    window.clearTimeout(chainTimer.current)
    setMoment({ id: Date.now() + Math.random(), mood, say, fx })
    momentTimer.current = window.setTimeout(() => {
      setMoment(null)
      if (then) then()
    }, ms)
  }, [])

  useEffect(() => () => {
    window.clearTimeout(momentTimer.current)
    window.clearTimeout(chainTimer.current)
    window.clearTimeout(idleTimer.current)
  }, [])

  useEffect(() => (hero ? registerHero() : undefined), [hero])

  useEffect(() => {
    let safety = 0
    const onStart = () => {
      setBusy(true)
      setMoment(null)
      window.clearTimeout(safety)
      safety = window.setTimeout(() => setBusy(false), 10 * 60_000)
    }
    const onFinish = (event: Event) => {
      window.clearTimeout(safety)
      setBusy(false)
      const status = (event as CustomEvent<{ status?: string }>).detail?.status
      if (status === 'done') show('excited', undefined, 2600, 'hop')
      else if (status === 'error') show('confused', t('That did not work. Try again?'), 3800)
    }
    const onSignal = (event: Event) => {
      const detail = (event as CustomEvent<CompanionSignal>).detail
      if (!detail) return
      if (detail.type === 'attach') show('tablet', undefined, 2600)
      else if (detail.type === 'model-fail') show('sad', t('The model would not start.'), 4200)
      else if (detail.type === 'thumbs-up') show('thumbs', t('Glad that helped!'), 2600, 'hop')
      else if (detail.type === 'thumbs-down') show('sad', t('Sorry about that. Want me to try again?'), 3600)
      else if (detail.type === 'celebrate') show('cheer', celebrationSay(detail), 4600, 'hop')
    }
    window.addEventListener(STARTED_EVENT, onStart)
    window.addEventListener(FINISHED_EVENT, onFinish)
    window.addEventListener(SIGNAL_EVENT, onSignal)
    return () => {
      window.removeEventListener(STARTED_EVENT, onStart)
      window.removeEventListener(FINISHED_EVENT, onFinish)
      window.removeEventListener(SIGNAL_EVENT, onSignal)
      window.clearTimeout(safety)
    }
  }, [show])

  useEffect(() => {
    if (!peekWelcome()) return undefined
    const timer = window.setTimeout(() => {
      const welcome = consumeWelcome()
      if (!welcome) return
      const line = welcomeLine(welcome)
      show(line.mood, line.say, 5200, 'hop')
    }, 1600)
    return () => window.clearTimeout(timer)
  }, [show])

  useEffect(() => {
    const SLEEP_AFTER = 120_000
    const arm = () => {
      window.clearTimeout(idleTimer.current)
      idleTimer.current = window.setTimeout(() => {
        if (busyRef.current) arm()
        else setAsleep(true)
      }, SLEEP_AFTER)
    }
    const onActivity = () => {
      if (asleepRef.current) {
        asleepRef.current = false
        lastWake.current = Date.now()
        setAsleep(false)
        show('surprised', t("Oh! You're back."), 1600, 'hop')
      }
      arm()
    }
    arm()
    const names = ['pointerdown', 'keydown', 'touchstart', 'wheel'] as const
    names.forEach((name) => window.addEventListener(name, onActivity, { passive: true }))
    return () => names.forEach((name) => window.removeEventListener(name, onActivity))
  }, [show])

  useEffect(() => {
    if (reducedMotion()) return undefined
    let frame = 0
    let point: { x: number; y: number } | null = null
    const apply = () => {
      frame = 0
      const node = rootRef.current
      if (!node || !point || asleepRef.current) return
      const box = node.getBoundingClientRect()
      const dx = (point.x - (box.left + box.width / 2)) / Math.max(240, window.innerWidth / 2)
      const dy = (point.y - (box.top + box.height / 2)) / Math.max(240, window.innerHeight / 2)
      node.style.setProperty('--lx', Math.max(-1, Math.min(1, dx)).toFixed(3))
      node.style.setProperty('--ly', Math.max(-1, Math.min(1, dy)).toFixed(3))
    }
    const onMove = (event: PointerEvent) => {
      point = { x: event.clientX, y: event.clientY }
      if (!frame) frame = window.requestAnimationFrame(apply)
    }
    window.addEventListener('pointermove', onMove, { passive: true })
    window.addEventListener('pointerdown', onMove, { passive: true })
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerdown', onMove)
      if (frame) window.cancelAnimationFrame(frame)
    }
  }, [])

  useEffect(() => {
    let last = 0
    let hits: number[] = []
    let cooldown = 0
    const onMotion = (event: DeviceMotionEvent) => {
      const a = event.accelerationIncludingGravity
      if (!a) return
      const magnitude = Math.hypot(a.x || 0, a.y || 0, a.z || 0)
      const jolt = Math.abs(magnitude - last)
      last = magnitude
      const now = Date.now()
      if (jolt < 16 || now < cooldown) return
      hits = hits.filter((time) => now - time < 1000)
      hits.push(now)
      if (hits.length >= 3) {
        hits = []
        cooldown = now + 6000
        show('confused', t('Whoa, I am dizzy!'), 2600, 'dizzy')
      }
    }
    window.addEventListener('devicemotion', onMotion)
    return () => window.removeEventListener('devicemotion', onMotion)
  }, [show])

  useEffect(() => {
    const onOffline = () => {
      if (bragged) return
      bragged = true
      show('thumbs', t('Offline? Perfect. I work without internet.'), 4400, 'hop')
    }
    window.addEventListener('offline', onOffline)
    let battery = null as BatteryLike | null
    let cancelled = false
    const check = () => {
      if (!battery) return
      if (battery.charging || battery.level > 0.3) { batteryWarned = false; return }
      if (battery.level <= 0.15 && !batteryWarned) {
        batteryWarned = true
        show('sad', t('Battery is low. Plug in soon?'), 4600)
      }
    }
    const nav = navigator as Navigator & { getBattery?: () => Promise<BatteryLike> }
    nav.getBattery?.().then((value) => {
      if (cancelled) return
      battery = value
      value.addEventListener('levelchange', check)
      value.addEventListener('chargingchange', check)
      check()
    }).catch(() => {})
    return () => {
      cancelled = true
      window.removeEventListener('offline', onOffline)
      battery?.removeEventListener('levelchange', check)
      battery?.removeEventListener('chargingchange', check)
    }
  }, [show])

  const press = useRef<{ id: number; x: number; y: number; timer: number; long: boolean; dragging: boolean; flips: number[]; lastX: number; dir: number } | null>(null)

  const onTap = () => {
    if (Date.now() - lastWake.current < 450) return
    const now = Date.now()
    tapTimes.current = tapTimes.current.filter((time) => now - time < 1700)
    tapTimes.current.push(now)
    if (tapTimes.current.length >= 5) {
      tapTimes.current = []
      show('angry', t('Okay, okay, that is enough!'), 2600, 'shake', () => {
        show('happy', t('All good. I forgive you.'), 2200, 'hop')
      })
      return
    }
    const pose = TAP_POSES[tapPose.current % TAP_POSES.length]
    tapPose.current += 1
    show(pose, undefined, 1800, 'hop')
    bondAction('play')
  }

  const onDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return
    const current = { id: event.pointerId, x: event.clientX, y: event.clientY, timer: 0, long: false, dragging: false, flips: [] as number[], lastX: event.clientX, dir: 0 }
    current.timer = window.setTimeout(() => {
      if (!current.dragging) {
        current.long = true
        show('love', undefined, 2600, 'hearts')
        bondAction('play')
        try { navigator.vibrate?.(12) } catch {  }
      }
    }, 520)
    press.current = current
    try { event.currentTarget.setPointerCapture(event.pointerId) } catch {  }
  }

  const onMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const current = press.current
    if (!current || current.id !== event.pointerId) return
    if (!current.dragging) {
      if (hero || Math.hypot(event.clientX - current.x, event.clientY - current.y) < 9) return
      window.clearTimeout(current.timer)
      current.dragging = true
      show('surprised', t('Hey, put me down!'), 60_000)
    }
    setDrag({ x: event.clientX, y: event.clientY })
    const step = event.clientX - current.lastX
    if (Math.abs(step) > 6) {
      const direction = Math.sign(step)
      if (current.dir && direction !== current.dir) {
        const now = Date.now()
        current.flips = current.flips.filter((time) => now - time < 1100)
        current.flips.push(now)
        if (current.flips.length >= 6) {
          current.flips = []
          show('confused', t('Whoa, I am dizzy!'), 2600, 'dizzy')
          press.current = null
          setDrag(null)
          return
        }
      }
      current.dir = direction
      current.lastX = event.clientX
    }
  }

  const onUp = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const current = press.current
    if (!current || current.id !== event.pointerId) return
    window.clearTimeout(current.timer)
    press.current = null
    if (current.dragging) {
      const next: Corner = `${event.clientY < window.innerHeight / 2 ? 't' : 'b'}${event.clientX < window.innerWidth / 2 ? 'l' : 'r'}` as Corner
      setDrag(null)
      setCorner(next)
      writeCorner(next)
      show('happy', t('Thanks. Nice spot.'), 2000, 'hop')
      return
    }
    if (!current.long) onTap()
  }

  const onCancel = () => {
    const current = press.current
    if (current) window.clearTimeout(current.timer)
    press.current = null
    if (current?.dragging) { setDrag(null); setMoment(null) }
  }

  const dragging = drag !== null
  let mood: MascotMood = base
  if (moment) mood = moment.mood
  else if (asleep) mood = 'nap'
  else if (busy) mood = 'thinking'
  const showZ = asleep && !moment

  const style: CSSProperties | undefined = dragging && drag ? { left: drag.x - size / 2, top: drag.y - size / 2, right: 'auto', bottom: 'auto' } : undefined

  return (
    <div
      ref={rootRef}
      className={cn('companion', `companion--${variant}`, !hero && `is-${corner}`, dragging && 'is-carried', asleep && !moment && 'is-asleep', className)}
      style={style}
    >
      {moment?.say && <p className="companion__say" role="status" dir="auto" key={`${moment.id}-say`}>{moment.say}</p>}
      <button
        type="button"
        className="companion__btn"
        aria-label={t('Locy. Tap to play.')}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onCancel}
        onContextMenu={(event) => event.preventDefault()}
      >
        <span className="companion__body">
          <span className={cn('companion__fx', moment?.fx && `fx-${moment.fx}`, busy && !moment && 'is-busy')} key={moment?.id ?? 'rest'}>
            <Mascot mood={mood} size={size} zzz={showZ} bob={!moment && !asleep && !dragging} />
          </span>
        </span>
      </button>
      {moment?.fx === 'hearts' && (
        <span className="companion__hearts" aria-hidden="true" key={`${moment.id}-hearts`}>
          {[0, 1, 2, 3, 4, 5].map((index) => <b key={index} style={{ '--i': index } as CSSProperties}>♥</b>)}
        </span>
      )}
    </div>
  )
}

export function CompanionLayer() {
  const { toast } = useToast()
  const [burst, setBurst] = useState(0)

  useEffect(() => {
    const onSignal = (event: Event) => {
      const detail = (event as CustomEvent<CompanionSignal>).detail
      if (detail?.type !== 'celebrate') return
      setBurst(Date.now())
      toast({ title: celebrationTitle(detail), description: celebrationSay(detail), tone: 'success' })
    }
    window.addEventListener(SIGNAL_EVENT, onSignal)
    return () => window.removeEventListener(SIGNAL_EVENT, onSignal)
  }, [toast])

  useEffect(() => {
    const timer = window.setTimeout(flushBondEvents, peekWelcome() ? 8000 : 2400)
    return () => window.clearTimeout(timer)
  }, [])

  useEffect(() => {
    if (!burst) return undefined
    const timer = window.setTimeout(() => setBurst(0), 4200)
    return () => window.clearTimeout(timer)
  }, [burst])

  const pieces = useMemo(() => Array.from({ length: 44 }, (_, index) => ({
    x: Math.round(Math.random() * 100),
    drift: Math.round((Math.random() - 0.5) * 160),
    spin: Math.round(Math.random() * 720 - 360),
    delay: Math.round(Math.random() * 500),
    fall: 2200 + Math.round(Math.random() * 1400),
    color: index % 4,
    wide: index % 3 === 0,
  })), [burst])

  return (
    <>
      {burst > 0 && !reducedMotion() && (
        <div className="confetti" aria-hidden="true" key={burst}>
          {pieces.map((piece, index) => (
            <i
              key={index}
              className={cn(`c${piece.color}`, piece.wide && 'is-wide')}
              style={{
                '--x': `${piece.x}%`,
                '--drift': `${piece.drift}px`,
                '--spin': `${piece.spin}deg`,
                '--delay': `${piece.delay}ms`,
                '--fall': `${piece.fall}ms`,
              } as CSSProperties}
            />
          ))}
        </div>
      )}
    </>
  )
}
