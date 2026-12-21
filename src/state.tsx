// LOCY — this app was made by Abalayla (Ammar)
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertCircle, AlertTriangle, CheckCircle2, Info, RefreshCw, X } from 'lucide-react'
import { Mascot } from '@/components/mascot'
import { isUnterminatedThinking, looksUngrounded, splitThinking, stripLooseThinking, tidyAnswer } from '@/lib/answering'
import { bridge, isDesktop, isMobileApp } from '@/lib/bridge'
import { noteModelDownloaded, STARTED_EVENT } from '@/lib/companion'
import { applyUiLanguage, t } from '@/lib/i18n';
import { errorMessage, useAppEvent } from '@/lib/utils'
import {
  type ActiveModel,
  type ChatMessage,
  type Conversation,
  type DownloadItem,
  type HardwareSnapshot,
  type InferenceEvent,
  type MessageStats,
  type PageRef,
  type RuntimeProvider as RuntimeService,
  type RuntimeStatus,
  type Settings,
  type SystemInfo,
  type ToolRun,
} from '@/types'

type Tone = 'info' | 'success' | 'error' | 'warning'

const deletedConversationIds = new Set<string>()
if (typeof window !== 'undefined') {
  window.addEventListener('locy:conversation-deleted', (event) => {
    const id = (event as CustomEvent<{ id?: string }>).detail?.id
    if (id) deletedConversationIds.add(id)
  })
}
export function conversationWasDeleted(id?: string | null): boolean {
  return Boolean(id && deletedConversationIds.has(id))
}

interface ToastAction {
  label: string
  onClick: () => void
}

interface ToastInput {
  title: string
  description?: string
  tone?: Tone
  action?: ToastAction
  duration?: number
}

interface ToastItem extends ToastInput {
  id: string
}

interface ToastContextValue {
  toast: (input: ToastInput) => string
  dismiss: (id: string) => void
}

const ToastContext = createContext<ToastContextValue | null>(null)

function ToastIcon({ tone }: { tone: 'info' | 'success' | 'error' | 'warning' }) {
  const Icon = tone === 'success' ? CheckCircle2 : tone === 'error' ? AlertCircle : tone === 'warning' ? AlertTriangle : Info
  return <Icon size={18} strokeWidth={1.8} className="toast__icon" aria-hidden="true" />
}

const aria = {
  info: 'polite' as const,
  success: 'polite' as const,
  error: 'assertive' as const,
  warning: 'assertive' as const,
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([])
  const timers = useRef(new Map<string, number>())

  const dismiss = useCallback((id: string) => {
    const timer = timers.current.get(id)
    if (timer) window.clearTimeout(timer)
    timers.current.delete(id)
    setItems((current) => current.filter((item) => item.id !== id))
  }, [])

  const toast = useCallback((input: ToastInput) => {
    const id = crypto.randomUUID()
    const item = { tone: 'info' as Tone, ...input, id }
    setItems((current) => {
      const signature = `${item.tone}|${item.title}|${item.description || ''}`
      const deduped = current.filter((entry) => `${entry.tone || 'info'}|${entry.title}|${entry.description || ''}` !== signature)
      return [...deduped.slice(-4), item]
    })
    const duration = input.duration ?? (input.tone === 'error' ? 9000 : 5200)
    if (duration > 0) {
      const timer = window.setTimeout(() => dismiss(id), duration)
      timers.current.set(id, timer)
    }
    return id
  }, [dismiss])

  useEffect(() => () => {
    for (const timer of timers.current.values()) window.clearTimeout(timer)
    timers.current.clear()
  }, [])

  return (
    <ToastContext.Provider value={{ toast, dismiss }}>
      {children}
      {createPortal(
        <div className="toast-viewport" aria-live="off">
          {items.map((item) => {
            const tone = item.tone || 'info'
            return (
              <div
                key={item.id}
                className={`toast toast--${tone}`}
                role="status"
                aria-live={aria[tone]}
              >
                <ToastIcon tone={tone} />
                <div className="toast__content">
                  <p className="toast__title">{item.title}</p>
                  {item.description && <p className="toast__description">{item.description}</p>}
                  {item.action && (
                    <button
                      type="button"
                      className="toast__action"
                      onClick={() => {
                        item.action?.onClick()
                        dismiss(item.id)
                      }}
                    >
                      {item.action.label}
                    </button>
                  )}
                </div>
                <button type="button" className="toast__close" onClick={() => dismiss(item.id)} aria-label={t("Dismiss notification")}>
                  <X size={14} />
                </button>
              </div>
            )
          })}
        </div>,
        document.body,
      )}
    </ToastContext.Provider>
  )
}

export function useToast() {
  const context = useContext(ToastContext)
  if (!context) throw new Error('useToast must be used inside ToastProvider')
  return context
}

interface FormatHelpers {
  time: (value: string | number | Date) => string
  date: (value: string | number | Date) => string
  dateTime: (value: string | number | Date) => string
  longDate: (value: string | number | Date) => string
  relative: (value: string | number | Date) => string
  number: (value: number) => string
}

interface AppContextValue {
  settings: Settings
  system: SystemInfo
  format: FormatHelpers
  isDesktop: boolean
  langVersion: number
  updateSettings: (patch: Record<string, unknown>) => Promise<Settings>
  resetSettings: () => Promise<Settings>
  refreshSettings: () => Promise<void>
}

const AppContext = createContext<AppContextValue | null>(null)

function readLocale(locale: string, language: string): string | undefined {
  if (locale && locale !== 'system') return locale
  return language === 'ar' ? 'ar-u-nu-latn' : undefined
}

function buildFormatters(localeSetting: string, language: string): FormatHelpers {
  const locale = readLocale(localeSetting, language)
  const timeFormatter = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' })
  const dateFormatter = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' })
  const datedFormatter = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', year: 'numeric' })
  const dateTimeFormatter = new Intl.DateTimeFormat(locale, {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  })
  const longDateFormatter = new Intl.DateTimeFormat(locale, { weekday: 'long', month: 'long', day: 'numeric' })
  const relativeFormatter = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  const numberFormatter = new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 })
  const asDate = (value: string | number | Date) => value instanceof Date ? value : new Date(value)

  return {
    time: (value) => timeFormatter.format(asDate(value)),
    date: (value) => {
      const date = asDate(value)
      return date.getFullYear() === new Date().getFullYear() ? dateFormatter.format(date) : datedFormatter.format(date)
    },
    dateTime: (value) => dateTimeFormatter.format(asDate(value)),
    longDate: (value) => longDateFormatter.format(asDate(value)),
    relative: (value) => {
      const date = asDate(value)
      const diff = date.getTime() - Date.now()
      const absolute = Math.abs(diff)
      if (absolute < 45_000) return t('just now')
      if (absolute < 3_600_000) return relativeFormatter.format(Math.round(diff / 60_000), 'minute')
      if (absolute < 86_400_000) return relativeFormatter.format(Math.round(diff / 3_600_000), 'hour')
      if (absolute < 604_800_000) return relativeFormatter.format(Math.round(diff / 86_400_000), 'day')
      return (date.getFullYear() === new Date().getFullYear() ? dateFormatter : datedFormatter).format(date)
    },
    number: (value) => numberFormatter.format(value),
  }
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [system, setSystem] = useState<SystemInfo | null>(null)
  const [bootError, setBootError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [langVersion, setLangVersion] = useState(0)

  useEffect(() => {
    let canceled = false
    Promise.all([bridge.settings.get(), bridge.system.info()])
      .then(([nextSettings, nextSystem]) => {
        if (canceled) return
        setSettings(nextSettings)
        setSystem(nextSystem)
        setBootError(null)
      })
      .catch((error) => {
        if (!canceled) setBootError(errorMessage(error))
      })
    return () => {
      canceled = true
    }
  }, [attempt])

  useEffect(() => {
    if (isMobileApp) return undefined
    let unsubscribe: (() => void) | null = null
    try {
      unsubscribe = bridge.onEvent((message) => {
        window.dispatchEvent(new CustomEvent('locy:app-event', { detail: message }))
      })
    } catch {
      unsubscribe = null
    }
    return () => {
      try {
        unsubscribe?.()
      } catch {
      }
    }
  }, [])

  useAppEvent('settings:changed', (payload) => {
    if (payload && typeof payload === 'object' && 'appearance' in payload) {
      setSettings(payload as unknown as Settings)
    } else {
      bridge.settings.get().then(setSettings).catch(() => {})
    }
  })

  useEffect(() => {
    if (!settings) return
    const root = document.documentElement
    const mode = settings.appearance.mode || 'system'
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      const resolved = mode === 'system' ? (media.matches ? 'dark' : 'light') : mode
      root.dataset.mode = resolved
      const meta = document.querySelector('meta[name="theme-color"]')
      if (meta) meta.setAttribute('content', resolved === 'dark' ? '#111111' : '#ffffff')
      bridge.system.theme?.({ dark: resolved === 'dark', background: resolved === 'dark' ? '#111111' : '#ffffff' })?.catch(() => {})
      try { localStorage.setItem('lucy-mode', resolved) } catch {  }
    }
    apply()
    root.dataset.theme = 'graphite'
    const accent = settings.appearance.accent
    root.dataset.accent = !accent || accent === 'moss' || accent === 'sky' ? 'umber' : accent
    root.dataset.density = settings.appearance.density
    root.dataset.motion = settings.appearance.motion ? 'on' : 'off'
    if (applyUiLanguage(settings.locale?.uiLanguage === 'ar' ? 'ar' : 'en')) {
      setLangVersion((value) => value + 1)
    }
    if (mode !== 'system') return undefined
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [settings])

  useEffect(() => {
    if (!system) return
    document.documentElement.dataset.platform = system.platform
  }, [system])

  useEffect(() => {
    const root = document.documentElement
    const detect = () => {
      const vvWidth = window.visualViewport?.width
      const width = Math.min(window.innerWidth || 1e9, vvWidth || 1e9)
      root.dataset.mviewport = width <= 760 ? 'mobile' : 'desktop'
    }
    detect()
    window.addEventListener('resize', detect)
    window.addEventListener('orientationchange', detect)
    window.visualViewport?.addEventListener('resize', detect)
    return () => {
      window.removeEventListener('resize', detect)
      window.removeEventListener('orientationchange', detect)
      window.visualViewport?.removeEventListener('resize', detect)
    }
  }, [])

  const updateSettings = useCallback(async (patch: Record<string, unknown>) => {
    const next = await bridge.settings.update(patch)
    const languageChanged = applyUiLanguage(next.locale?.uiLanguage === 'ar' ? 'ar' : 'en')
    setSettings(next)
    if (languageChanged) setLangVersion((value) => value + 1)
    return next
  }, [])

  useEffect(() => {
    if (!settings) return
    let canceled = false
    let timer = 0
    let attempt = 0
    const pickModel = (models: Array<{ filename: string; path?: string; projector?: boolean; incomplete?: boolean | null; sizeBytes?: number }>) => {
      const usable = models.filter((model) => model.path && !model.projector && !model.incomplete && /\.gguf$/i.test(model.filename) && !/embed/i.test(model.filename))
      if (!usable.length) return null
      if (isMobileApp) return [...usable].sort((a, b) => (a.sizeBytes || 0) - (b.sizeBytes || 0))[0]
      return usable.find((model) => /layla-llm-silver/i.test(model.filename)) || usable[0]
    }
    const saved = settings.model.lastModelPath
    const check = () => {
      void bridge.models.list().then(async (list) => {
        if (canceled) return
        const models = list.models || []
        if (saved) {
          const exists = models.some((model) => model.path === saved)
          if (!exists) await updateSettings({ model: { lastModelPath: null } })
          return
        }
        const found = pickModel(models)
        if (found?.path) {
          if (!canceled) await updateSettings({ model: { lastModelPath: found.path } })
          return
        }
        if (!canceled && attempt++ < 6) timer = window.setTimeout(check, 2000)
      }).catch(() => {
        if (!canceled && attempt++ < 6) timer = window.setTimeout(check, 2000)
      })
    }
    check()
    return () => { canceled = true; if (timer) window.clearTimeout(timer) }
  }, [settings, updateSettings])

  const resetSettings = useCallback(async () => {
    const next = await bridge.settings.reset()
    setSettings(next)
    return next
  }, [])

  const refreshSettings = useCallback(async () => {
    const next = await bridge.settings.get()
    setSettings(next)
  }, [])

  const format = useMemo(
    () => buildFormatters(settings?.locale.format || 'system', settings?.locale.uiLanguage || 'en'),
    [settings?.locale.format, settings?.locale.uiLanguage],
  )

  const value = useMemo<AppContextValue | null>(() => {
    if (!settings || !system) return null
    return {
      settings,
      system,
      format,
      isDesktop,
      langVersion,
      updateSettings,
      resetSettings,
      refreshSettings,
    }
  }, [settings, system, format, isDesktop, langVersion, updateSettings, resetSettings, refreshSettings])

  if (bootError) {
    return (
      <div className="boot boot--error" role="alert">
        <div className="boot__panel">
          <Mascot mood="confused" size={120} className="boot__mascot" />
          <h1 className="boot__title">{t("Locy could not start.")}</h1>
          <p className="boot__message">{bootError}</p>
          <div className="boot__actions">
            <button type="button" className="btn btn--primary btn--md" onClick={() => { setBootError(null); setAttempt((n) => n + 1) }}>
              <RefreshCw size={14} /><span className="btn__label">{t("Try again")}</span>
            </button>
            {!isDesktop && (
              <span className="boot__note"><AlertTriangle size={13} /> Start Locy as the desktop application for local services.</span>
            )}
          </div>
        </div>
      </div>
    )
  }

  if (!value) {
    return (
      <div className="boot" aria-busy="true">
        <div className="boot__brand" aria-hidden="true">
          <Mascot mood="happy" size={128} />
        </div>
      </div>
    )
  }

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

export function useApp() {
  const context = useContext(AppContext)
  if (!context) throw new Error('useApp must be used inside AppProvider')
  return context
}

interface HardwareContextValue {
  hardware: HardwareSnapshot | null
  cpuHistory: number[]
  memoryHistory: number[]
  gpuHistory: number[]
  loading: boolean
  error: string | null
  refresh: () => Promise<void>
}

const HardwareContext = createContext<HardwareContextValue | null>(null)

function pushHistory(values: number[], next: number | null | undefined, limit = 72): number[] {
  if (next === null || next === undefined || !Number.isFinite(next)) return values
  const output = [...values, next]
  return output.length > limit ? output.slice(output.length - limit) : output
}

export function HardwareProvider({ children }: { children: ReactNode }) {
  const [hardware, setHardware] = useState<HardwareSnapshot | null>(null)
  const [cpuHistory, setCpuHistory] = useState<number[]>([])
  const [memoryHistory, setMemoryHistory] = useState<number[]>([])
  const [gpuHistory, setGpuHistory] = useState<number[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const inFlight = useRef(false)

  const refresh = useCallback(async () => {
    if (inFlight.current) return
    inFlight.current = true
    try {
      const snapshot = await bridge.hardware.snapshot()
      setHardware(snapshot)
      setError(null)
      const gpuUsage = snapshot.gpus.find((gpu) => gpu.utilizationPercent !== null)?.utilizationPercent ?? null
      setCpuHistory((current) => pushHistory(current, snapshot.cpu.usagePercent))
      setMemoryHistory((current) => pushHistory(current, snapshot.memory.usagePercent))
      setGpuHistory((current) => pushHistory(current, gpuUsage))
    } catch (nextError) {
      setError(errorMessage(nextError))
    } finally {
      setLoading(false)
      inFlight.current = false
    }
  }, [])

  useEffect(() => {
    refresh()
    let timer: number | null = null
    const tick = () => {
      if (document.visibilityState === 'visible') refresh()
    }
    const start = () => {
      if (timer) return
      timer = window.setInterval(tick, 5000)
    }
    const stop = () => {
      if (timer) window.clearInterval(timer)
      timer = null
    }
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        refresh()
        start()
      } else {
        stop()
      }
    }
    start()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [refresh])

  return (
    <HardwareContext.Provider value={{ hardware, cpuHistory, memoryHistory, gpuHistory, loading, error, refresh }}>
      {children}
    </HardwareContext.Provider>
  )
}

export function useHardware() {
  const context = useContext(HardwareContext)
  if (!context) throw new Error('useHardware must be used inside HardwareProvider')
  return context
}

interface RuntimeContextValue {
  status: RuntimeStatus | null
  providers: RuntimeService[]
  runtimes: RuntimeStatus['runtimes']
  active: ActiveModel | null
  loading: boolean
  modelLoading: boolean
  error: string | null
  refresh: (force?: boolean) => Promise<RuntimeStatus | null>
  selectModel: (providerId: string, modelId: string) => Promise<ActiveModel | null>
}

const RuntimeContext = createContext<RuntimeContextValue | null>(null)

export function RuntimeProvider({ children }: { children: ReactNode }) {
  const { settings, updateSettings } = useApp()
  const [status, setStatus] = useState<RuntimeStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const inFlight = useRef(false)
  const queuedRefresh = useRef(false)
  const mounted = useRef(true)

  const refresh = useCallback(async (force = false) => {
    if (inFlight.current) {
      if (force) queuedRefresh.current = true
      return status
    }
    inFlight.current = true
    try {
      const next = await bridge.runtime.status({ force })
      if (mounted.current) {
        setStatus((previous) => {
          if (!previous) return next
          const comparable = (input: RuntimeStatus) => JSON.stringify({
            runtimes: input.runtimes.map((runtime) => ({
              id: runtime.id,
              status: runtime.status,
              latency: runtime.latencyMs,
              error: runtime.error,
              models: runtime.models.length,
              version: runtime.version,
            })),
            providers: input.providers.map((provider) => ({ id: provider.id, models: provider.models.length, baseUrl: provider.baseUrl })),
            active: input.active ? `${input.active.providerId}/${input.active.modelId}` : null,
            environment: input.environment,
          })
          return comparable(previous) === comparable(next) ? { ...next } : next
        })
        setError(null)
      }
      return next
    } catch (nextError) {
      if (mounted.current) setError(errorMessage(nextError))
      return null
    } finally {
      if (mounted.current) setLoading(false)
      inFlight.current = false
      if (queuedRefresh.current) {
        queuedRefresh.current = false
        void refresh(true)
      }
    }
  }, [status])

  useEffect(() => {
    mounted.current = true
    refresh()
    return () => {
      mounted.current = false
    }
  }, [])

  const endpoints = JSON.stringify(settings.runtimes)
  useEffect(() => {
    refresh(true)
  }, [endpoints])

  useEffect(() => {
    let timer: number | null = null
    const tick = () => {
      if (document.visibilityState === 'visible') refresh()
    }
    const start = () => {
      if (timer) return
      timer = window.setInterval(tick, 20_000)
    }
    const stop = () => {
      if (timer) window.clearInterval(timer)
      timer = null
    }
    start()
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        refresh()
        start()
      } else {
        stop()
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [refresh])

  useAppEvent('runtime:event', (payload) => {
    const type = payload.type
    if (type === 'changed' || type === 'model-loading') refresh(true)
  })

  useEffect(() => {
    if (!status) return
    const providerId = settings.model.activeProviderId
    const modelId = settings.model.activeModelId
    if (!providerId || !modelId) return
    const provider = status.providers.find((entry) => entry.id === providerId)
    const model = provider?.models.find((entry) => entry.id === modelId)
    if (!provider || !model) return
    if (status.active?.providerId !== providerId || status.active?.modelId !== modelId) {
      setStatus((previous) => previous ? {
        ...previous,
        active: { providerId, providerName: provider.name, modelId, model, baseUrl: provider.baseUrl },
      } : previous)
    }
  }, [settings.model.activeProviderId, settings.model.activeModelId, status])

  const selectModel = useCallback(async (providerId: string, modelId: string) => {
    const provider = status?.providers.find((entry) => entry.id === providerId)
    const model = provider?.models.find((entry) => entry.id === modelId)
    if (!provider || !model) return null
    await updateSettings({ model: { activeProviderId: providerId, activeModelId: modelId } })
    const active: ActiveModel = {
      providerId,
      providerName: provider.name,
      modelId,
      model,
      baseUrl: provider.baseUrl,
    }
    setStatus((previous) => previous ? { ...previous, active } : previous)
    return active
  }, [status, updateSettings])

  const value = useMemo<RuntimeContextValue>(() => ({
    status,
    providers: status?.providers || [],
    runtimes: status?.runtimes || [],
    active: status?.active || null,
    loading,
    modelLoading: Boolean(status?.modelLoading),
    error,
    refresh,
    selectModel,
  }), [status, loading, error, refresh, selectModel])

  return <RuntimeContext.Provider value={value}>{children}</RuntimeContext.Provider>
}

export function useRuntime() {
  const context = useContext(RuntimeContext)
  if (!context) throw new Error('useRuntime must be used inside RuntimeProvider')
  return context
}

interface DownloadsContextValue {
  items: DownloadItem[]
  loading: boolean
  error: string | null
  activeCount: number
  totalSpeed: number
  online: boolean
  refresh: () => Promise<DownloadItem[] | null>
}

const DownloadsContext = createContext<DownloadsContextValue | null>(null)

export function DownloadsProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<DownloadItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine)
  const inFlight = useRef(false)
  const notified = useRef(new Set<string>())
  const notifiedModels = useRef(new Set<string>())
  const { toast } = useToast()

  const refresh = useCallback(async () => {
    if (inFlight.current) return null
    inFlight.current = true
    try {
      const next = await bridge.downloads.list()
      setItems(next)
      setError(null)
      return next
    } catch (nextError) {
      setError(errorMessage(nextError))
      return null
    } finally {
      setLoading(false)
      inFlight.current = false
    }
  }, [])

  useEffect(() => {
    const goOnline = () => {
      setOnline(true)
      bridge.downloads.resumeAll().then(() => refresh()).catch(() => {})
    }
    const goOffline = () => setOnline(false)
    window.addEventListener('online', goOnline)
    window.addEventListener('offline', goOffline)
    return () => {
      window.removeEventListener('online', goOnline)
      window.removeEventListener('offline', goOffline)
    }
  }, [refresh])

  useEffect(() => {
    refresh()
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') refresh()
    }, 5000)
    return () => window.clearInterval(timer)
  }, [refresh])

  useAppEvent('downloads:event', (payload) => {
    const type = payload.type
    if (type === 'update' && payload.item) {
      const item = payload.item as unknown as DownloadItem
      setItems((current) => {
        const exists = current.some((entry) => entry.id === item.id)
        return exists ? current.map((entry) => entry.id === item.id ? item : entry) : [item, ...current]
      })
      return
    }
    if (type === 'removed' && payload.id) {
      setItems((current) => current.filter((entry) => entry.id !== payload.id))
      return
    }
    if (type === 'completed' && payload.item) {
      const item = payload.item as unknown as DownloadItem
      refresh()
      if (notified.current.has(item.id)) return
      notified.current.add(item.id)
      if (item.kind === 'vision' || /SmolVLM|mmproj-SmolVLM/i.test(item.filename || '')) {
        toast({
          title: t('Vision files are ready'),
          description: t('You can attach pictures and scanned documents to messages now.'),
          tone: 'success',
        })
        return
      }
      if (/\.gguf$/i.test(item.destination)) {
        const effective = items.some((entry) => entry.id === item.id)
          ? items.map((entry) => entry.id === item.id ? item : entry)
          : [item, ...items]
        const siblings = item.repoId
          ? effective.filter((entry) => entry.repoId === item.repoId)
          : [item]
        const stillGoing = siblings.some((entry) =>
          ['queued', 'downloading', 'retrying', 'paused', 'interrupted'].includes(entry.status))
        if (stillGoing) return
        const modelKey = item.repoId || item.filename
        if (notifiedModels.current.has(modelKey)) return
        notifiedModels.current.add(modelKey)
        noteModelDownloaded()
        toast({
          title: t('Model downloaded'),
          description: t('Tap the model name in the text box to use it.'),
          tone: 'success',
        })
        return
      }
      toast({
        title: t("Download complete"),
        description: item.filename,
        tone: 'success',
        action: {
          label: t("Go to Chat"),
          onClick: () => { window.location.hash = '#/chat' },
        },
      })
      return
    }
    refresh()
  })

  const activeCount = items.filter((item) => item.status === 'downloading').length
  const totalSpeed = items.reduce((sum, item) => sum + (item.status === 'downloading' ? item.speedBytesPerSecond : 0), 0)

  const value = useMemo<DownloadsContextValue>(() => ({
    items, loading, error, activeCount, totalSpeed, online, refresh,
  }), [items, loading, error, activeCount, totalSpeed, online, refresh])

  return <DownloadsContext.Provider value={value}>{children}</DownloadsContext.Provider>
}

export function useDownloads() {
  const context = useContext(DownloadsContext)
  if (!context) throw new Error('useDownloads must be used inside DownloadsProvider')
  return context
}

interface GenerationPayload {
  providerId: string
  modelId: string
  messages: ChatMessage[]
  temperature: number
  topP: number
  maxTokens: number
  systemPrompt?: string
  extraContext?: string
  evidenceText?: string
  readPages?: PageRef[]
}

const GenerationContext = createContext<GenerationContextValue | null>(null)

interface GenerationState {
  requestId: string
  conversationId: string
  assistantId: string
  providerId: string | null
  modelId: string | null
  modelLabel: string
  content: string
  reasoning: string
  status: 'queued' | 'starting' | 'streaming' | 'done' | 'error' | 'stopped'
  error: string | null
  stats: MessageStats | null
  inputTokens: number | null
  tools: ToolRun[]
  startedAt: number
  ungrounded?: boolean
}

interface StartGenerationInput {
  conversation: Conversation
  assistantId: string
  payload: GenerationPayload
  modelLabel?: string
}

interface GenerationContextValue {
  jobs: Record<string, GenerationState>
  jobFor: (conversationId: string | null | undefined) => GenerationState | null
  isBusy: (conversationId?: string | null) => boolean
  startGeneration: (input: StartGenerationInput) => Promise<{ requestId: string; queued: boolean }>
  stopGeneration: (conversationId?: string) => Promise<void>
  clearGeneration: (conversationId?: string) => void
  activeConversationId: string | null
  setActiveConversationId: (conversationId: string | null) => void
  runningConversationId: string | null
  readerConversationId: string | null
  noteReaderJob: (conversationId: string | null, requestId?: string) => void
  queuedCount: number
  lastCompleted: { conversation: Conversation; status: string } | null
}

function estimateTextTokens(text?: string | null): number {
  const trimmed = text?.trim()
  return trimmed ? Math.max(1, Math.ceil(trimmed.length / 4)) : 0
}

function estimatePayloadTokens(messages: ChatMessage[]): number {
  let total = 0
  for (const message of messages) {
    total += 6 + estimateTextTokens(message.content)
    for (const attachment of message.attachments || []) {
      if (attachment.kind === 'error') continue
      if (attachment.kind === 'image') total += 258
      else if (attachment.lines) total += attachment.lines * 8
      else if (attachment.size) total += Math.ceil(attachment.size / 3.5)
    }
  }
  return total
}

class GenerationWorker {
  state: GenerationState
  conversation: Conversation
  payload: GenerationPayload
  private content = ''
  private reasoning = ''
  private thinkMode: 'pending' | 'answer' = 'pending'
  private tools: ToolRun[] = []
  private flushTimer: number | null = null
  private evidence = ''
  sealed = false
  private onChange: (worker: GenerationWorker, status?: { conversation: Conversation; status: string }) => void

  constructor(
    input: StartGenerationInput,
    requestId: string,
    onChange: GenerationWorker['onChange'],
  ) {
    this.onChange = onChange
    this.conversation = input.conversation
    this.payload = input.payload
    this.evidence = (input.payload.evidenceText || '').slice(0, 60_000)
    this.state = {
      requestId,
      conversationId: input.conversation.id,
      assistantId: input.assistantId,
      providerId: input.payload.providerId,
      modelId: input.payload.modelId,
      modelLabel: input.modelLabel || input.payload.modelId,
      content: '',
      reasoning: '',
      status: 'queued',
      error: null,
      stats: null,
      inputTokens: estimatePayloadTokens(input.payload.messages),
      tools: [],
      startedAt: Date.now(),
    }
  }

  lastActivity = Date.now()

  get busy() {
    return this.state.status === 'queued' || this.state.status === 'starting' || this.state.status === 'streaming'
  }

  markRunning() {
    this.lastActivity = Date.now()
    this.patch({ status: 'starting' })
  }

  patch(change: Partial<GenerationState>) {
    if (change.content !== undefined) {
      this.content = change.content
      this.thinkMode = 'answer'
    }
    this.state = { ...this.state, ...change }
    this.emit()
  }

  private get contentLimit() {
    const tokens = Number(this.payload.maxTokens) || 2048
    return Math.floor(tokens * 4)
  }

  private addContent(text: string) {
    if (!text) return
    const room = this.contentLimit - this.content.length
    if (room <= 0) return
    this.content += text.slice(0, room)
  }

  absorb(delta: string) {
    if (!delta) return
    if (this.thinkMode === 'answer') {
      this.addContent(delta)
      this.schedule()
      return
    }
    this.reasoning += delta
    const lead = this.reasoning.replace(/^\s+/, '')
    if (lead && !lead.startsWith('<')) {
      this.addContent(this.reasoning)
      this.reasoning = ''
      this.thinkMode = 'answer'
      this.schedule()
      return
    }
    const match = /<\/think\s*>?/i.exec(this.reasoning)
    if (match) {
      const pre = this.reasoning.slice(0, match.index).replace(/^\s*<\s*think\s*>/i, '')
      const post = this.reasoning.slice(match.index + match[0].length).replace(/^\s+/, '')
      this.reasoning = pre
      this.addContent(post)
      this.thinkMode = 'answer'
      this.schedule()
      return
    }
    if (isUnterminatedThinking(this.reasoning)) {
      this.addContent(this.reasoning)
      this.reasoning = ''
      this.thinkMode = 'answer'
    }
    this.schedule()
  }

  absorbReasoning(_delta: string) {}

  seedContent(text: string) {
    if (!text || this.sealed) return
    this.thinkMode = 'answer'
    this.addContent(text)
    this.state = { ...this.state, content: this.content, status: 'streaming' }
    this.emit()
  }

  addTools(runs: ToolRun[]) {
    this.tools = [...this.tools, ...runs]
    this.schedule()
  }

  markStreaming() {
    if (this.state.status === 'starting') this.patch({ status: 'streaming' })
  }

  private schedule() {
    if (this.flushTimer) return
    this.flushTimer = window.setTimeout(() => {
      this.flushTimer = null
      if (this.sealed) return
      this.state = {
        ...this.state,
        content: this.content,
        reasoning: this.reasoning,
        tools: this.tools,
        status: this.state.status === 'queued' || this.state.status === 'starting' ? 'streaming' : this.state.status,
      }
      this.emit()
    }, 34)
  }

  finish(status: GenerationState['status'], options: { content?: string; reasoning?: string; stats?: MessageStats | null; error?: string | null } = {}) {
    if (this.sealed) return
    this.sealed = true
    if (this.flushTimer) window.clearTimeout(this.flushTimer)
    const provided = options.content
    const split = provided !== undefined ? splitThinking(provided) : null
    const rawContent = provided !== undefined
      ? (this.thinkMode === 'answer'
          ? (provided.length >= this.content.length ? (split?.content ?? provided) : this.content || split?.content || provided)
          : (split?.content ?? provided) || this.content)
      : this.content
    const content = rawContent.length > this.contentLimit ? rawContent.slice(0, this.contentLimit) : rawContent
    const clean = stripLooseThinking(content)
    const lastUser = [...this.conversation.messages].reverse().find((message) => message.role === 'user')
    const tidied = status === 'done' ? tidyAnswer(clean, String(lastUser?.content || '')) : clean
    const emptyDone = status === 'done' && !tidied.trim()
    const finalStatus: GenerationState['status'] = emptyDone ? 'error' : status
    const finalError = emptyDone ? 'Locy did not produce an answer. Try asking again.' : (options.error ?? null)
    const grounded = tidied.trim() && this.evidence.trim()
      ? !looksUngrounded(tidied, this.evidence)
      : true
    this.state = {
      ...this.state,
      content: tidied,
      reasoning: '',
      status: finalStatus,
      stats: options.stats ?? this.state.stats,
      tools: this.tools,
      error: finalError,
      ungrounded: !grounded,
    }
    const stored = Boolean(tidied) || (finalStatus === 'error' && Boolean(finalError))
    const assistant: ChatMessage | null = stored ? {
      id: this.state.assistantId,
      role: 'assistant',
      content: tidied,
      createdAt: new Date().toISOString(),
      ...(options.stats ? { stats: options.stats } : {}),
      ...(this.tools.length ? { tools: this.tools } : {}),
      ...(finalStatus === 'error' && finalError ? { error: finalError } : {}),
      ...(finalStatus === 'stopped' ? { stopped: true } : {}),
      ...(this.state.ungrounded ? { ungrounded: true } : {}),
      ...(this.payload.readPages?.length ? { readPages: this.payload.readPages } : {}),
      ...(this.state.modelId ? { modelId: this.state.modelId } : {}),
      ...(this.state.providerId ? { providerId: this.state.providerId } : {}),
    } : null
    this.conversation = {
      ...this.conversation,
      modelId: this.state.modelId || this.conversation.modelId,
      providerId: this.state.providerId || this.conversation.providerId,
      messages: assistant && !this.conversation.messages.some((message) => message.id === assistant.id)
        ? [...this.conversation.messages, assistant]
        : this.conversation.messages,
    }
    this.onChange(this, { conversation: this.conversation, status: finalStatus })
  }

  private emit() {
    this.onChange(this)
  }
}

const PENDING_GENERATION_KEY = 'locy.pendingGeneration.v1'

interface PendingGeneration {
  requestId: string
  conversationId: string
  assistantId: string
}

function savePendingGeneration(pending: PendingGeneration) {
  try { localStorage.setItem(PENDING_GENERATION_KEY, JSON.stringify(pending)) } catch {  }
}

function loadPendingGeneration(): PendingGeneration | null {
  try {
    const raw = localStorage.getItem(PENDING_GENERATION_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<PendingGeneration>
    return parsed.requestId && parsed.conversationId ? (parsed as PendingGeneration) : null
  } catch { return null }
}

function clearPendingGeneration(requestId?: string) {
  try {
    if (requestId) {
      const current = loadPendingGeneration()
      if (current && current.requestId !== requestId) return
    }
    localStorage.removeItem(PENDING_GENERATION_KEY)
  } catch {  }
}

function ackInferenceJournal(requestId: string) {
  try { void bridge.inference.journalAck?.(requestId)?.catch(() => {}) } catch {  }
}

export function GenerationProvider({ children }: { children: ReactNode }) {
  const [jobs, setJobs] = useState<Record<string, GenerationState>>({})
  const [lastCompleted, setLastCompleted] = useState<{ conversation: Conversation; status: string } | null>(null)
  const [activeConversationId, setActiveConversationIdState] = useState<string | null>(null)
  const [runningConversationId, setRunningConversationId] = useState<string | null>(null)
  const [readerConversationId, setReaderConversationId] = useState<string | null>(null)
  const readerRef = useRef<{ id: string; requestId: string } | null>(null)
  const noteReaderJob = useCallback((conversationId: string | null, requestId?: string) => {
    if (conversationId) {
      readerRef.current = { id: conversationId, requestId: requestId || '' }
      setReaderConversationId(conversationId)
    } else if (readerRef.current && (!requestId || readerRef.current.requestId === requestId)) {
      readerRef.current = null
      setReaderConversationId(null)
    }
  }, [])
  const [queuedCount, setQueuedCount] = useState(0)

  const jobsRef = useRef<Record<string, GenerationState>>({})
  const workersRef = useRef(new Map<string, GenerationWorker>())
  const queueRef = useRef<GenerationWorker[]>([])
  const runningRef = useRef<GenerationWorker | null>(null)
  const { toast } = useToast()

  const publish = useCallback((patch: Record<string, GenerationState>) => {
    jobsRef.current = { ...jobsRef.current, ...patch }
    setJobs(jobsRef.current)
  }, [])

  const publishCounts = useCallback(() => {
    setRunningConversationId(runningRef.current?.state.conversationId || null)
    setQueuedCount(queueRef.current.length)
  }, [])

  const pump = useCallback(() => {
    if (runningRef.current) return
    const next = queueRef.current.shift()
    if (!next) { publishCounts(); return }
    if (next.sealed || next.state.status === 'stopped' || next.state.status === 'error') { pump(); return }
    runningRef.current = next
    next.markRunning()
    publish({ [next.state.conversationId]: next.state })
    publishCounts()
    savePendingGeneration({
      requestId: next.state.requestId,
      conversationId: next.state.conversationId,
      assistantId: next.state.assistantId,
    })
    void bridge.inference
      .start({ ...next.payload, requestId: next.state.requestId, conversationId: next.state.conversationId, assistantId: next.state.assistantId })
      .then(() => window.dispatchEvent(new CustomEvent(STARTED_EVENT)))
      .catch((error: unknown) => next.finish('error', { error: errorMessage(error) }))
  }, [publish, publishCounts])

  const release = useCallback((worker: GenerationWorker) => {
    if (runningRef.current !== worker) return
    runningRef.current = null
    pump()
  }, [pump])

  const onWorkerChange = useCallback((done: GenerationWorker, status?: { conversation: Conversation; status: string }) => {
    publish({ [done.state.conversationId]: done.state })
    if (!status) return
    setLastCompleted(status)
    void (async () => {
      if (conversationWasDeleted(status.conversation.id)) return
      let merged = status.conversation
      try {
        const latest = await bridge.conversations.get(status.conversation.id)
        if (latest) {
          const have = new Set(latest.messages.map((m) => m.id))
          const extra = status.conversation.messages.filter((m) => !have.has(m.id))
          if (extra.length) {
            merged = {
              ...latest,
              messages: [...latest.messages, ...extra],
              modelId: status.conversation.modelId || latest.modelId,
              providerId: status.conversation.providerId || latest.providerId,
              updatedAt: new Date().toISOString(),
            }
          }
        }
      } catch {
      }
      try {
        await bridge.conversations.save(merged)
      } catch (error) {
        toast({ title: t('Conversation could not be saved'), description: errorMessage(error), tone: 'error' })
      }
      window.dispatchEvent(new CustomEvent('locy:conversations-updated', { detail: { conversationId: merged.id } }))
      window.dispatchEvent(new CustomEvent('locy:generation-finished', { detail: { conversation: merged, status: status.status } }))
    })()
    workersRef.current.delete(done.state.requestId)
    clearPendingGeneration(done.state.requestId)
    ackInferenceJournal(done.state.requestId)
    release(done)
  }, [publish, release, toast])

  const startGeneration = useCallback(async ({ conversation, assistantId, payload, modelLabel }: StartGenerationInput) => {
    const requestId = crypto.randomUUID()
    const worker = new GenerationWorker(
      { conversation, assistantId, payload, modelLabel },
      requestId,
      onWorkerChange,
    )
    workersRef.current.set(requestId, worker)
    jobsRef.current = { ...jobsRef.current, [conversation.id]: worker.state }
    setJobs(jobsRef.current)
    queueRef.current.push(worker)
    publishCounts()
    pump()
    return { requestId, queued: true }
  }, [publish, publishCounts, pump, release, toast, onWorkerChange])

  const stopGeneration = useCallback(async (conversationId?: string) => {
    const workers = [...workersRef.current.values()]
    const target = conversationId
      ? workers.find((worker) => worker.state.conversationId === conversationId)
      : runningRef.current || workers[workers.length - 1]
    if (!target) return
    if (!target.busy) return
    const queued = queueRef.current.includes(target)
    if (queued) {
      queueRef.current = queueRef.current.filter((worker) => worker !== target)
      workersRef.current.delete(target.state.requestId)
      target.finish('stopped', { content: target.state.content })
      publishCounts()
      return
    }
    try {
      await bridge.inference.stop(target.state.requestId)
    } catch (error) {
      toast({ title: t("Could not stop generation"), description: errorMessage(error), tone: 'error' })
      try {
        await bridge.inference.stop(target.state.requestId)
      } catch {
        target.finish('stopped', { content: target.state.content })
      }
    }
  }, [publishCounts, toast])

  const clearGeneration = useCallback((conversationId?: string) => {
    const entries = Object.entries(jobsRef.current)
    const next = { ...jobsRef.current }
    for (const [id, job] of entries) {
      if (conversationId && id !== conversationId) continue
      if (job.status === 'queued' || job.status === 'starting' || job.status === 'streaming') continue
      delete next[id]
    }
    jobsRef.current = next
    setJobs(next)
  }, [])

  useEffect(() => {
    if (!bridge.onInference) return
    const unsubscribe = bridge.onInference((event: InferenceEvent) => {
      const worker = [...workersRef.current.values()].find((item) => item.state.requestId === event.requestId)
      if (!worker) return
      worker.lastActivity = Date.now()
      if (event.type === 'delta') { worker.absorb(event.delta); worker.markStreaming(); return }
      if (event.type === 'reasoning') { worker.absorbReasoning(event.delta); return }
      if (event.type === 'replace') { worker.absorb(''); worker.patch({ content: event.content }); return }
      if (event.type === 'tool') { worker.addTools(event.runs); return }
      if (event.type === 'progress') return
      if (event.type === 'notice') {
        toast({ title: t('Locy is keeping the chat tidy'), description: event.message || t('She keeps the important bits of your conversation in mind so answers can keep going.'), tone: 'info' })
        return
      }
      if (event.type === 'done') {
        worker.finish('done', { content: event.content, reasoning: event.reasoning, stats: event.stats, error: null })
        try {
          if (document.hidden) {
            const body = String(event.content || '').replace(/[#>*`]/g, '').replace(/\s+/g, ' ').trim().slice(0, 160)
            const notify = (bridge as unknown as { system?: { notify?: (p: Record<string, unknown>) => Promise<unknown> } }).system?.notify
            if (body && notify) void notify({ title: 'Locy', body })
          }
        } catch { }
        return
      }
      if (event.type === 'stopped') {
        worker.finish('stopped', { content: event.content, error: event.timeout ? event.message || 'The runtime stopped responding.' : null })
        if (!event.content) toast({ title: t("Generation stopped"), description: t("No tokens were produced."), tone: 'info' })
        return
      }
      if (event.type === 'error') worker.finish('error', { content: event.content, error: errorMessage(event.message || 'The runtime returned an error.') })
    })
    return unsubscribe
  }, [toast])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const journalOf = bridge.inference.journal
      if (!journalOf) return
      const journal = await journalOf().catch(() => null)
      if (cancelled || !journal?.requestId) return
      const requestId = journal.requestId
      if ([...workersRef.current.values()].some((worker) => worker.state.requestId === requestId)) return
      const pending = loadPendingGeneration()
      const conversationId = journal.conversationId || pending?.conversationId || ''
      const assistantId = journal.assistantId || pending?.assistantId || ''
      const settle = () => {
        ackInferenceJournal(requestId)
        clearPendingGeneration(requestId)
      }
      if (!conversationId) { settle(); return }
      let conversation: Conversation | null = null
      try { conversation = await bridge.conversations.get(conversationId) } catch { return }
      if (cancelled) return
      if (!conversation) { settle(); return }
      const alreadyThere = Boolean(assistantId) && conversation.messages.some((message) => message.id === assistantId)
      const terminal = journal.status === 'done' || journal.status === 'error' || journal.status === 'stopped'
      const staleRunning = journal.status === 'running' && !journal.busy
      if (terminal || staleRunning) {
        if (alreadyThere) { settle(); return }
        const status: GenerationState['status'] = journal.status === 'done' ? 'done' : journal.status === 'error' ? 'error' : 'stopped'
        let errorText = journal.status === 'error'
          ? journal.error || 'The runtime returned an error.'
          : staleRunning ? 'Locy was interrupted before the answer finished.' : null
        const clean = stripLooseThinking(journal.text || '')
        const lastUser = [...conversation.messages].reverse().find((message) => message.role === 'user')
        const tidied = status === 'done' ? tidyAnswer(clean, String(lastUser?.content || '')) : clean
        if (!tidied && !errorText && status === 'done') errorText = 'Locy did not produce an answer. Try asking again.'
        if (!tidied && !errorText) { settle(); return }
        const assistant: ChatMessage = {
          id: assistantId || crypto.randomUUID(),
          role: 'assistant',
          content: tidied,
          createdAt: new Date().toISOString(),
          ...(errorText ? { error: errorText } : {}),
          ...(status === 'stopped' ? { stopped: true } : {}),
          ...(journal.modelId || journal.model ? { modelId: journal.modelId || journal.model } : {}),
          ...(journal.providerId ? { providerId: journal.providerId } : {}),
        }
        const updated: Conversation = { ...conversation, messages: [...conversation.messages, assistant] }
        try {
          const latest = await bridge.conversations.get(conversation.id).catch(() => null)
          if (latest?.title) updated.title = latest.title
          await bridge.conversations.save(updated)
        } catch { return }
        if (cancelled) return
        setLastCompleted({ conversation: updated, status })
        window.dispatchEvent(new CustomEvent('locy:conversations-updated', { detail: { conversationId: updated.id } }))
        window.dispatchEvent(new CustomEvent('locy:generation-finished', { detail: { conversation: updated, status } }))
        settle()
        return
      }
      if (journal.status === 'running' && journal.busy) {
        const worker = new GenerationWorker(
          {
            conversation,
            assistantId: assistantId || crypto.randomUUID(),
            payload: {
              providerId: journal.providerId || 'llamacpp',
              modelId: journal.modelId || journal.model || '',
              messages: conversation.messages,
              temperature: 0.7,
              topP: 0.95,
              maxTokens: journal.maxTokens || 2048,
            },
            modelLabel: journal.model,
          },
          requestId,
          onWorkerChange,
        )
        workersRef.current.set(requestId, worker)
        runningRef.current = worker
        worker.markRunning()
        worker.seedContent(journal.text || '')
        publish({ [worker.state.conversationId]: worker.state })
        publishCounts()
        savePendingGeneration({ requestId, conversationId, assistantId: worker.state.assistantId })
      }
    })()
    return () => { cancelled = true }
  }, [onWorkerChange, publish, publishCounts])

  useEffect(() => {
    const timer = window.setInterval(() => {
      const running = runningRef.current
      if (!running) return
      if (!running.busy) return
      if (Date.now() - running.lastActivity < 180_000) return
      bridge.inference.stop(running.state.requestId, { timeout: true }).catch(() => {})
    }, 5_000)
    return () => window.clearInterval(timer)
  }, [])

  const jobFor = useCallback((conversationId: string | null | undefined) => (conversationId ? jobsRef.current[conversationId] || null : null), [])
  const isBusy = useCallback((conversationId?: string | null) => {
    const job = conversationId ? jobsRef.current[conversationId] : null
    return Boolean(job && (job.status === 'queued' || job.status === 'starting' || job.status === 'streaming'))
  }, [])

  const value = useMemo<GenerationContextValue>(() => ({
    jobs,
    jobFor,
    isBusy,
    startGeneration,
    stopGeneration,
    clearGeneration,
    activeConversationId,
    setActiveConversationId: setActiveConversationIdState,
    runningConversationId,
    readerConversationId,
    noteReaderJob,
    queuedCount,
    lastCompleted,
  }), [jobs, jobFor, isBusy, startGeneration, stopGeneration, clearGeneration, activeConversationId, runningConversationId, readerConversationId, noteReaderJob, queuedCount, lastCompleted])

  return <GenerationContext.Provider value={value}>{children}</GenerationContext.Provider>
}

export function useGeneration() {
  const context = useContext(GenerationContext)
  if (!context) throw new Error('useGeneration must be used inside GenerationProvider')
  return context
}
