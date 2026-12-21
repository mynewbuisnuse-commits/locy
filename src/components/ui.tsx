// LOCY — this app was made by Abalayla (Ammar)
import { type ButtonHTMLAttributes, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom'
import { useLocation, useNavigate } from 'react-router-dom'
import { AlertCircle, AlertTriangle, Check, CheckCircle2, ChevronLeft, Copy, Info, Loader2, X } from 'lucide-react';
import { Mascot, type MascotMood } from '@/components/mascot'
import { bridge, isMobileApp } from '@/lib/bridge'
import { join, t, tf } from '@/lib/i18n'
import { cn, formatBytes, useAppEvent } from '@/lib/utils'
import { useApp, useDownloads, useHardware, useRuntime, useToast } from '@/state'

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'quiet' | 'danger'
type ButtonSize = 'sm' | 'md' | 'lg'

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  loading?: boolean
  block?: boolean
}

export function Button({
  variant = 'secondary', size = 'md', loading = false, block,
  className, children, disabled, ...props
}: ButtonProps) {
  return (
    <button
      type="button"
      className={cn('btn', `btn--${variant}`, `btn--${size}`, block && 'btn--block', !children && 'btn--icon-only', className)}
      disabled={disabled || loading}
      {...props}
    >
      {loading && <Loader2 className="spin" size={14} aria-hidden="true" />}
      {children != null && <span className="btn__label">{children}</span>}
    </button>
  )
}

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string
  size?: 'sm' | 'md' | 'lg'
  tone?: 'default' | 'danger' | 'accent'
  loading?: boolean
}

export function IconButton({ label, size = 'md', tone = 'default', loading, className, children, ...props }: IconButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      data-tip={label}
      className={cn('icon-btn', `icon-btn--${size}`, `icon-btn--${tone}`, className)}
      disabled={props.disabled || loading}
      {...props}
    >
      {loading ? <Loader2 className="spin" size={15} /> : children}
    </button>
  )
}

type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info'

export function StatusDot({ state = 'neutral', pulse = false, className }: { state?: Tone | 'live'; pulse?: boolean; className?: string }) {
  return <span className={cn('status-dot', `status-dot--${state}`, pulse && 'is-pulsing', className)} aria-hidden="true" />
}

export function Spinner({ size = 14, label }: { size?: number; label?: string }) {
  return (
    <span className="spinner" role={label ? 'status' : undefined} aria-label={label}>
      <Loader2 className="spin" size={size} aria-hidden="true" />
      {label && <span className="sr-only">{label}</span>}
    </span>
  )
}

export function ProgressBar({
  value, max = 100, label, tone = 'accent', className,
}: { value: number; max?: number; label?: string; tone?: Tone; className?: string }) {
  const percent = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0
  return (
    <div
      className={cn('progress', `progress--${tone}`, className)}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(percent)}
      aria-label={label}
    >
      <span style={{ width: `${percent}%` }} />
    </div>
  )
}

export function SegmentedControl<T extends string>({
  value, options, onChange, label, disabled, className,
}: {
  value: T
  options: Array<{ value: T; label: ReactNode }>
  onChange: (value: T) => void
  label: string
  disabled?: boolean
  className?: string
}) {
  return (
    <div className={cn('segmented', className)} role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={cn('segmented__item', option.value === value && 'is-active')}
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          disabled={disabled}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

export function Notice({
  tone = 'info', title, children, action, className,
}: { tone?: Tone; title?: ReactNode; children?: ReactNode; action?: ReactNode; className?: string }) {
  const Icon = tone === 'warning' ? AlertTriangle : tone === 'danger' ? AlertCircle : tone === 'success' ? CheckCircle2 : Info
  return (
    <div className={cn('notice', `notice--${tone}`, className)} role={tone === 'danger' ? 'alert' : undefined}>
      <Icon size={18} strokeWidth={1.8} className="notice__icon" aria-hidden="true" />
      <div className="notice__body">
        {title && <p className="notice__title">{title}</p>}
        {children && <div className="notice__text">{children}</div>}
      </div>
      {action && <div className="notice__action">{action}</div>}
    </div>
  )
}

export function EmptyState({
  icon, mascot, title, description, actions, compact, className,
}: {
  icon?: ReactNode
  mascot?: MascotMood
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  compact?: boolean
  className?: string
}) {
  return (
    <div className={cn('empty', compact && 'empty--compact', className)}>
      {mascot && <Mascot mood={mascot} size={compact ? 84 : 120} bob />}
      {icon && !mascot && <div className="empty__icon" aria-hidden="true">{icon}</div>}
      <h3 className="empty__title">{title}</h3>
      {description && <p className="empty__description">{description}</p>}
      {actions && <div className="empty__actions">{actions}</div>}
    </div>
  )
}

export function LoadingState({ label = t('Loading'), rows = 3 }: { label?: string; rows?: number }) {
  return (
    <div className="loading-state" role="status" aria-live="polite">
      <span className="mono loading-state__label">{label}</span>
      <div className="loading-state__rows" aria-hidden="true">
        {Array.from({ length: rows }, (_, index) => (
          <span key={index} className="skeleton-line" style={{ width: `${86 - index * 13}%` }} />
        ))}
      </div>
    </div>
  )
}

export function ErrorState({
  title = t('Something went wrong'), message, onRetry, retryLabel = t('Try again'), compact,
}: { title?: string; message: ReactNode; onRetry?: () => void; retryLabel?: string; compact?: boolean }) {
  return (
    <div className={cn('error-state', compact && 'error-state--compact')} role="alert">
      <div className="error-state__mark" aria-hidden="true"><AlertCircle size={compact ? 20 : 24} strokeWidth={1.7} /></div>
      <div className="error-state__copy">
        <p className="error-state__title">{title}</p>
        <p className="error-state__message">{message}</p>
      </div>
      {onRetry && (
        <Button size="sm" variant="ghost" onClick={onRetry}>{retryLabel}</Button>
      )}
    </div>
  )
}

export function CopyButton({
  text, label = t('Copy'), className, compact = false,
}: { text: string; label?: string; className?: string; compact?: boolean }) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<number | null>(null)
  useEffect(() => () => {
    if (timer.current) window.clearTimeout(timer.current)
  }, [])
  const copy = useCallback(async () => {
    try {
      await bridge.system.copy(text)
      setCopied(true)
      if (timer.current) window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setCopied(false), 1600)
    } catch {
      try {
        await navigator.clipboard.writeText(text)
        setCopied(true)
        timer.current = window.setTimeout(() => setCopied(false), 1600)
      } catch {
      }
    }
  }, [text])
  return (
    <button
      type="button"
      className={cn('copy-button', compact && 'copy-button--compact', copied && 'is-copied', className)}
      onClick={copy}
      aria-label={copied ? t('Copied') : label}
      title={copied ? t('Copied') : label}
    >
      {copied ? <Check size={13} /> : <Copy size={13} />}
      {!compact && <span>{copied ? t('Copied') : label}</span>}
    </button>
  )
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

export function Modal({
  open, onClose, title, description, children, footer, width = 520, danger = false,
}: {
  open: boolean
  onClose: () => void
  title: ReactNode
  description?: ReactNode
  children?: ReactNode
  footer?: ReactNode
  width?: number
  danger?: boolean
}) {
  const panelRef = useRef<HTMLDivElement>(null)
  const previousFocus = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (!open) return
    previousFocus.current = document.activeElement as HTMLElement | null
    const panel = panelRef.current
    const first = panel?.querySelector<HTMLElement>(FOCUSABLE)
    first?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onClose()
        return
      }
      if (event.key !== 'Tab' || !panel) return
      const nodes = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((node) => node.offsetParent !== null)
      if (!nodes.length) return
      const firstNode = nodes[0]
      const lastNode = nodes[nodes.length - 1]
      if (event.shiftKey && document.activeElement === firstNode) {
        event.preventDefault()
        lastNode.focus()
      } else if (!event.shiftKey && document.activeElement === lastNode) {
        event.preventDefault()
        firstNode.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      previousFocus.current?.focus?.()
    }
  }, [open, onClose])

  if (!open) return null

  return createPortal(
    <div className="modal-layer">
      <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }} />
      <div
        ref={panelRef}
        className={cn('modal', danger && 'modal--danger')}
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-title"
        style={{ width: `min(${width}px, calc(100vw - 32px))` }}
      >
        <div className="modal__head">
          <div>
            <h2 className="modal__title" id="modal-title">{title}</h2>
            {description && <p className="modal__description">{description}</p>}
          </div>
          <IconButton label={t("Close dialog")} size="sm" onClick={onClose}><X size={15} /></IconButton>
        </div>
        {children && <div className="modal__body">{children}</div>}
        {footer && <div className="modal__footer">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}

export function PageFrame({ title, onBack, children, wide }: { title: string; onBack: () => void; children: ReactNode; wide?: boolean }) {
  return (
    <div className="page" role="region" aria-label={title}>
      <div className={wide ? 'page__inner page__inner--wide' : 'page__inner'}>
        <div className="page__head">
          <button type="button" className="icon-btn page__back" aria-label={t('Back')} onClick={onBack}>
            <ChevronLeft size={22} strokeWidth={1.6} aria-hidden="true" />
          </button>
        </div>
        <h1 className="page__title">{title}</h1>
        {children}
      </div>
    </div>
  )
}

function estimateConversation(messages: Array<{ content?: unknown }> | undefined): number {
  if (!messages) return 0
  let chars = 0
  for (const message of messages) {
    if (typeof message.content === 'string') chars += message.content.length
    else if (Array.isArray(message.content)) {
      for (const part of message.content) {
        if (typeof part === 'string') chars += part.length
        else if (part?.type === 'text') chars += String(part.text || '').length
      }
    }
  }
  return Math.round(chars / 4)
}

function compact(value: number): string {
  if (value >= 1000) return `${(value / 1000).toFixed(value >= 10000 ? 0 : 1)}k`
  return String(Math.max(0, Math.round(value)))
}

export function ContextMeter({ variant = 'float', always = false }: { variant?: 'float' | 'head' | 'inline'; always?: boolean }) {
  const { settings } = useApp()
  const location = useLocation()
  const navigate = useNavigate()
  const window_tokens = Math.max(256, Number(settings.hardware.contextLength) || 4096)
  const [used, setUsed] = useState(0)

  useEffect(() => {
    const id = new URLSearchParams(location.search).get('c')
    if (!id) { setUsed(0); return }
    let canceled = false
    bridge.conversations.get(id)
      .then((conversation) => { if (!canceled) setUsed(estimateConversation(conversation?.messages)) })
      .catch(() => {})
    return () => { canceled = true }
  }, [location.search])

  useEffect(() => {
    const onFinished = (event: Event) => {
      const detail = (event as CustomEvent<{ conversation?: { messages?: Array<{ content?: unknown }> } }>).detail
      setUsed(estimateConversation(detail?.conversation?.messages))
    }
    window.addEventListener('locy:generation-finished', onFinished)
    return () => window.removeEventListener('locy:generation-finished', onFinished)
  }, [])

  const remaining = Math.max(0, window_tokens - used)
  const percent = Math.min(100, Math.round((used / window_tokens) * 100))
  const state = percent >= 85 ? 'danger' : percent >= 60 ? 'warn' : 'good'
  const radius = 15
  const circumference = 2 * Math.PI * radius

  if (!always && variant !== 'float' && percent < 70) return null
  const nearlyFull = percent >= 70
  const label = `${t('New chat')} · ${compact(remaining)}`

  return (
    <button
      type="button"
      className={cn('ctx-meter', `ctx-meter--${state}`, variant === 'head' ? 'ctx-meter--head' : variant === 'inline' ? 'ctx-meter--inline' : 'ctx-meter--float')}
      title={nearlyFull ? t('This chat is getting long. Tap to start a new one.') : label}
      aria-label={nearlyFull ? t('This chat is getting long. Start a new one.') : label}
      onClick={() => { if (always || nearlyFull) navigate('/chat?new=1') }}
    >
      {nearlyFull ? (
        <AlertTriangle size={18} strokeWidth={1.8} />
      ) : (
        <svg viewBox="0 0 36 36" aria-hidden="true">
          <circle className="ctx-meter__track" cx="18" cy="18" r={radius} />
          <circle
            className="ctx-meter__fill"
            cx="18"
            cy="18"
            r={radius}
            strokeDasharray={circumference}
            strokeDashoffset={circumference * (1 - percent / 100)}
          />
        </svg>
      )}
      <span className="ctx-meter__value">{compact(remaining)}</span>
    </button>
  )
}

export function UpdateNotice() {
  const { toast } = useToast()
  const shown = useRef(false)

  useAppEvent('update:available', (payload) => {
    if (shown.current) return
    shown.current = true
    const version = typeof payload?.version === 'string' ? payload.version : ''
    const url = typeof payload?.url === 'string' ? payload.url : ''
    toast({
      title: t('A newer Locy is available'),
      description: tf('Version {version} is ready to install.', { version }),
      duration: 0,
      action: {
        label: t('Update now'),
        onClick: () => {
          if (bridge.update) bridge.update.install(url).catch(() => {})
          else if (url) bridge.system.openExternal(url).catch(() => {})
        },
      },
    })
  })

  return null
}

export function LowMemoryScreen({ ramBytes }: { ramBytes: number }) {
  return (
    <div className="lowmem" role="alert" aria-live="assertive">
      <div className="lowmem__panel">
        <div className="start__brand">
          <span className="start__mark" aria-hidden="true"><img src="./newlogo.png" alt="" /></span>
          <span className="start__wordmark">Locy</span>
        </div>
        <Mascot mood="sad" size={130} className="lowmem__mascot" />
        <h1>{t("This device can't run Locy")}</h1>
        <p className="lowmem__lead">
          {tf('You have {ram} of memory. Locy needs at least 3 GB to answer properly.', { ram: formatBytes(ramBytes) })}
        </p>
        <p className="lowmem__hint">
          {isMobileApp
            ? t('Try a newer phone or any computer. Locy runs the same there.')
            : t('Try a computer with more memory. Locy runs the same there.')}
        </p>
        {!isMobileApp && (
          <div className="lowmem__actions">
            <Button size="md" variant="secondary" onClick={() => bridge.system.close().catch(() => {})}>
              {t('Close Locy')}
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}

const MIN_SHOWN_MS = 4_000
const HARD_CAP_MS = 20_000
const MODEL_CAP_MS = 4 * 60_000
const FADE_MS = 260

export function BootScreen() {
  const { loading: hardwareLoading } = useHardware()
  const { loading: runtimeLoading, modelLoading } = useRuntime()
  const { loading: downloadsLoading } = useDownloads()
  const [phase, setPhase] = useState<'shown' | 'leaving' | 'gone'>('shown')
  const [startedAt] = useState(() => Date.now())
  const ready = !hardwareLoading && !runtimeLoading && !downloadsLoading && !modelLoading
  const closed = useRef(false)

  useEffect(() => {
    const close = () => {
      if (closed.current) return
      closed.current = true
      setPhase('leaving')
      window.setTimeout(() => setPhase('gone'), FADE_MS)
    }
    if (ready) {
      const wait = Math.max(0, MIN_SHOWN_MS - (Date.now() - startedAt))
      const timer = window.setTimeout(close, wait)
      return () => window.clearTimeout(timer)
    }
    const cap = window.setTimeout(close, modelLoading ? MODEL_CAP_MS : HARD_CAP_MS)
    return () => window.clearTimeout(cap)
  }, [ready, startedAt, modelLoading])

  if (phase === 'gone') return null

  return (
    <div className={join(['boot-film', phase === 'leaving' && 'is-leaving'])} role="status" aria-live="polite" aria-label={t('Starting')}>
      <div className="boot-film__mark">
        <Mascot mood="happy" size={128} />
      </div>
    </div>
  )
}
