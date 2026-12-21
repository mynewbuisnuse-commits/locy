// LOCY — this app was made by Abalayla (Ammar)
import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Lock } from 'lucide-react'
import { bridge, isMobileApp } from '@/lib/bridge'
import { t, tf } from '@/lib/i18n'
import { cn } from '@/lib/utils'

const LOCK_KEY = 'locy.studyLock.v1'
const DURATIONS = [15, 25, 45, 60, 90, 120]

interface StudyLockState {
  endsAt: number
  minutes: number
}

function readStudyLock(): StudyLockState | null {
  try {
    const raw = localStorage.getItem(LOCK_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as StudyLockState
    if (!Number.isFinite(parsed.endsAt) || parsed.endsAt <= Date.now()) {
      localStorage.removeItem(LOCK_KEY)
      return null
    }
    return { endsAt: parsed.endsAt, minutes: Number(parsed.minutes) || 25 }
  } catch {
    return null
  }
}

export function isStudyLockActive(): boolean {
  return readStudyLock() !== null
}

function requestStudyLockPicker() {
  window.dispatchEvent(new CustomEvent('locy:study-lock-open'))
}

function formatLeft(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  const pad = (value: number) => String(value).padStart(2, '0')
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`
}

export function StudyLockLayer() {
  const location = useLocation()
  const navigate = useNavigate()
  const [lock, setLock] = useState<StudyLockState | null>(() => readStudyLock())
  const [pickerOpen, setPickerOpen] = useState(false)
  const [minutes, setMinutes] = useState(25)
  const [now, setNow] = useState(() => Date.now())
  const restored = useRef(false)

  const stop = useCallback(async () => {
    try { localStorage.removeItem(LOCK_KEY) } catch {  }
    setLock(null)
    setPickerOpen(false)
    await bridge.lock.stop().catch(() => {})
  }, [])

  const start = useCallback(async () => {
    const endsAt = Date.now() + minutes * 60_000
    const next: StudyLockState = { endsAt, minutes }
    try { localStorage.setItem(LOCK_KEY, JSON.stringify(next)) } catch {  }
    setLock(next)
    setPickerOpen(false)
    await bridge.lock.start({ minutes }).catch(() => {})
  }, [minutes])

  useEffect(() => {
    if (restored.current) return
    restored.current = true
    const current = readStudyLock()
    if (current) {
      const left = Math.max(1, Math.ceil((current.endsAt - Date.now()) / 60_000))
      void bridge.lock.start({ minutes: left }).catch(() => {})
    }
  }, [])

  useEffect(() => {
    const onOpen = () => { if (!readStudyLock()) setPickerOpen(true) }
    window.addEventListener('locy:study-lock-open', onOpen)
    return () => window.removeEventListener('locy:study-lock-open', onOpen)
  }, [])

  useEffect(() => {
    if (!lock) return undefined
    const timer = window.setInterval(() => setNow(Date.now()), 250)
    return () => window.clearInterval(timer)
  }, [lock])

  useEffect(() => {
    if (lock && Date.now() >= lock.endsAt) void stop()
  }, [now, lock, stop])

  useEffect(() => {
    document.documentElement.classList.toggle('study-locked', Boolean(lock))
    return () => document.documentElement.classList.remove('study-locked')
  }, [lock])

  useEffect(() => {
    if (lock && location.pathname.startsWith('/settings')) {
      navigate('/chat', { replace: true })
    }
  }, [lock, location.pathname, navigate])

  if (!isMobileApp) return null

  if (lock) {
    return (
      <div className="study-lock-banner" role="status" aria-label={t('Study lock')}>
        <Lock size={15} strokeWidth={1.8} aria-hidden="true" />
        <span className="study-lock-banner__label">{t('Study lock')}</span>
        <span className="study-lock-banner__time mono">{formatLeft(lock.endsAt - now)}</span>
        <span className="study-lock-banner__hint">{t('Time left')}</span>
        <button
          type="button"
          className="study-lock-banner__stop"
          title={t('Locy stays open while you study. Only Stop here unlocks.')}
          onClick={() => { void stop() }}
        >
          {t('Stop')}
        </button>
      </div>
    )
  }

  if (!pickerOpen) return null

  return (
    <div className="study-lock-picker" role="presentation" onPointerDown={() => setPickerOpen(false)}>
      <div
        className="study-lock-picker__card"
        role="dialog"
        aria-modal="true"
        aria-label={t('Study lock')}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <h2 className="study-lock__title">{t('Study lock')}</h2>
        <p className="study-lock__copy">
          {t('Lock this phone in Locy for a chosen time. Back, Home and notifications cannot unlock it; only Stop inside Locy can.')}
        </p>
        <div className="study-lock__chips" role="group" aria-label={t('Lock duration')}>
          {DURATIONS.map((value) => (
            <button
              key={value}
              type="button"
              className={cn('study-lock__chip', minutes === value && 'is-on')}
              aria-pressed={minutes === value}
              onClick={() => setMinutes(value)}
            >
              {tf('{minutes} min', { minutes: value })}
            </button>
          ))}
        </div>
        <div className="study-lock__actions">
          <button type="button" className="btn btn--lg" onClick={() => setPickerOpen(false)}>{t('Cancel')}</button>
          <button type="button" className="btn btn--primary btn--lg" onClick={() => { void start() }}>
            <Lock size={16} aria-hidden="true" /> {t('Start lock')}
          </button>
        </div>
      </div>
    </div>
  )
}

export function LockerButton() {
  const [, setTick] = useState(0)
  const active = readStudyLock()

  useEffect(() => {
    if (!readStudyLock()) return undefined
    const timer = window.setInterval(() => setTick((value) => value + 1), 1000)
    return () => window.clearInterval(timer)
  }, [Boolean(active)])

  if (!isMobileApp) return null

  if (active) {
    return (
      <span
        className="chat-head__locker-pill mono"
        role="timer"
        aria-label={`${t('Study lock')} · ${formatLeft(active.endsAt - Date.now())} ${t('Time left')}`}
        title={t('Study lock')}
      >
        <Lock size={13} strokeWidth={2} aria-hidden="true" />
        {formatLeft(active.endsAt - Date.now())}
      </span>
    )
  }

  return (
    <button
      type="button"
      className="chat-head__locker"
      aria-label={t('Study lock')}
      title={t('Study lock')}
      onClick={requestStudyLockPicker}
    >
      <Lock size={18} strokeWidth={1.7} aria-hidden="true" />
    </button>
  )
}
