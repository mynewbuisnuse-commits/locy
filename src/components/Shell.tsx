// LOCY — this app was made by Abalayla (Ammar)
import {
  Component,
  type ComponentType,
  type CSSProperties,
  type ErrorInfo,
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { HashRouter, Link, useLocation, useNavigate } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowRight,
  FolderOpen,
  type LucideIcon,
  MessageSquare,
  MoreHorizontal,
  Plus,
  Search,
  Settings,
  Settings2,
  SquareArrowOutUpRight,
  Star,
  Trash2,
  X } from 'lucide-react'
import { CompanionLayer } from '@/components/Companion'
import { Mascot, type MascotMood } from '@/components/mascot'
import { LowMemoryScreen, PageFrame, Spinner } from '@/components/ui'
import { bridge, isMobileApp } from '@/lib/bridge'
import { StudyLockLayer, isStudyLockActive } from '@/components/StudyLock'
import { t, tf } from '@/lib/i18n'
import { cn, errorMessage, isKnownRoute, LOCY_MIN_RAM_BYTES, navGroups, settingsItem, useAppEvent } from '@/lib/utils'
import { ChatScreen } from '@/screens/ChatScreen'
import { useApp, useGeneration, useHardware, useToast } from '@/state'
import type { ConversationSummary } from '@/types'

interface CommandItem {
  id: string
  label: string
  icon: LucideIcon
  group: 'Navigate' | 'Action'
  keywords?: string
  run: () => void | Promise<void>
}

const NAV_ICONS: Record<string, LucideIcon> = {
  '/chat': MessageSquare,
  '/settings': Settings2,
}

function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate()
  const { toast } = useToast()
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const commands = useMemo<CommandItem[]>(() => {
    const navItems = [...navGroups().flatMap((group) => group.items)]
    const settings = settingsItem()
    if (!navItems.some((item) => item.to === settings.to)) navItems.push(settings)
    const nav: CommandItem[] = navItems.map((item) => ({
      id: `nav:${item.to}`,
      label: item.title || item.label,
      icon: NAV_ICONS[item.to] || ArrowRight,
      group: 'Navigate',
      keywords: `${item.label} ${item.title || ''} open go`,
      run: () => navigate(item.to),
    }))
    const actions: CommandItem[] = [
      {
        id: 'action:new-chat',
        label: t("Start a new conversation"),
        icon: Plus,
        group: 'Action',
        keywords: 'new chat create message',
        run: () => navigate('/chat?new=1'),
      },
      {
        id: 'action:data-folder',
        label: t("Open the Locy data folder"),
        icon: FolderOpen,
        group: 'Action',
        keywords: 'open folder data reveal',
        run: async () => {
          try {
            await bridge.system.openDataFolder('data')
          } catch (error) {
            toast({ title: t("Could not open the folder"), description: errorMessage(error), tone: 'error' })
          }
        },
      },
      {
        id: 'action:settings',
        label: t("Open privacy settings"),
        icon: Settings2,
        group: 'Action',
        keywords: 'network token privacy settings configure',
        run: () => navigate('/settings?section=privacy'),
      },
    ]
    return [...nav, ...actions]
  }, [navigate, toast])

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase()
    if (!term) return commands
    return commands.filter((command) => `${command.label} ${command.keywords || ''}`.toLowerCase().includes(term))
  }, [commands, query])

  useEffect(() => {
    if (!open) return
    setQuery('')
    setActive(0)
    window.setTimeout(() => inputRef.current?.focus(), 30)
  }, [open])

  useEffect(() => {
    setActive(0)
  }, [query])

  useEffect(() => {
    if (!open) return
    const el = listRef.current?.querySelector<HTMLElement>(`[data-command-index="${active}"]`)
    el?.scrollIntoView({ block: 'nearest' })
  }, [active, open])

  if (!open) return null

  const runCommand = (command: CommandItem) => {
    onClose()
    window.setTimeout(() => {
      Promise.resolve(command.run()).catch((error) => {
        toast({ title: t("Command failed"), description: errorMessage(error), tone: 'error' })
      })
    }, 0)
  }

  const groups: Array<'Navigate' | 'Action'> = ['Navigate', 'Action']

  return (
    <div className="palette-layer" role="presentation">
      <div className="palette-backdrop" onMouseDown={onClose} />
      <div className="palette" role="dialog" aria-modal="true" aria-label={t("Command palette")}>
        <div className="palette__search">
          <Search size={16} className="palette__search-icon" aria-hidden="true" />
          <input
            ref={inputRef}
            className="palette__input"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("Search screens and actions")}
            aria-label={t("Search commands")}
            aria-controls="command-list"
            aria-activedescendant={filtered[active] ? `command-${filtered[active].id}` : undefined}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') {
                event.preventDefault()
                setActive((index) => Math.min(filtered.length - 1, index + 1))
              } else if (event.key === 'ArrowUp') {
                event.preventDefault()
                setActive((index) => Math.max(0, index - 1))
              } else if (event.key === 'Enter') {
                event.preventDefault()
                const command = filtered[active]
                if (command) runCommand(command)
              } else if (event.key === 'Escape') {
                event.preventDefault()
                onClose()
              }
            }}
          />
          <button type="button" className="palette__close" onClick={onClose} aria-label={t("Close command palette")}><X size={14} /></button>
        </div>
        <div className="palette__list" id="command-list" ref={listRef}>
          {groups.map((group) => {
            const entries = filtered.filter((command) => command.group === group)
            if (!entries.length) return null
            return (
              <div className="palette__group" key={group}>
                {entries.map((command) => {
                  const globalIndex = filtered.indexOf(command)
                  const Icon = command.icon
                  return (
                    <button
                      type="button"
                      key={command.id}
                      id={`command-${command.id}`}
                      data-command-index={globalIndex}
                      role="option"
                      aria-selected={globalIndex === active}
                      className={cn('palette__item', globalIndex === active && 'is-active')}
                      onPointerMove={() => setActive(globalIndex)}
                      onClick={() => runCommand(command)}
                    >
                      <span className="palette__item-icon"><Icon size={15} /></span>
                      <span className="palette__item-label">{command.label}</span>
                      <SquareArrowOutUpRight size={12} className="palette__item-arrow" aria-hidden="true" />
                    </button>
                  )
                })}
              </div>
            )
          })}
          {filtered.length === 0 && (
            <div className="palette__empty">
              <p>{tf('No commands match “{query}”.', { query })}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

const SettingsDialog = lazyWithRetry(() => import('@/screens/SettingsScreen').then((m) => ({ default: m.SettingsDialog })))
const SettingsPage = lazyWithRetry(() => import('@/screens/SettingsPage').then((m) => ({ default: m.SettingsPage })))

function lazyWithRetry<T extends ComponentType<any>>(factory: () => Promise<{ default: T }>) {
  return lazy(async () => {
    try {
      const loaded = await factory()
      try { sessionStorage.removeItem('locy-lazy-retry') } catch {  }
      return loaded
    } catch (error) {
      const attempts = Number(sessionStorage.getItem('locy-lazy-retry') || 0)
      if (attempts < 2) {
        sessionStorage.setItem('locy-lazy-retry', String(attempts + 1))
        window.location.reload()
        return new Promise<{ default: T }>(() => {})
      }
      sessionStorage.removeItem('locy-lazy-retry')
      throw error
    }
  })
}

function WindowClose() {
  return (
    <span className="window-chips" role="group" aria-label={t('Window controls')}>
      <button
        type="button"
        className="winclose"
        aria-label={t('Minimize')}
        title={t('Minimize')}
        onClick={() => bridge.system.minimize().catch(() => {})}
      >
        <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 6h7" /></svg>
      </button>
      <button
        type="button"
        className="winclose"
        aria-label={t('Close')}
        title={t('Close')}
        onClick={() => bridge.system.close().catch(() => {})}
      >
        <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7" /></svg>
      </button>
    </span>
  )
}

function useThreads() {
  const location = useLocation()
  const [threads, setThreads] = useState<ConversationSummary[] | null>(null)
  const activeId = new URLSearchParams(location.search).get('c')
  const load = useCallback(() => {
    bridge.conversations.list().then(setThreads).catch(() => setThreads([]))
  }, [])
  useEffect(() => { load() }, [load])
  useAppEvent('conversations:changed', load)
  return { threads, activeId }
}

const TILE_MOODS: MascotMood[] = ['happy', 'wave', 'cheer', 'point', 'ponder', 'tablet', 'jump', 'sit', 'thumbs', 'excited', 'shy', 'thinking', 'love', 'run', 'front']
function moodOf(id: string): MascotMood {
  return TILE_MOODS[hueOf(id) % TILE_MOODS.length]
}

function hueOf(id: string) {
  let hue = 7
  for (const ch of id) hue = (hue * 31 + ch.charCodeAt(0)) % 360
  return hue
}

function relTime(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime()
  if (!Number.isFinite(ms) || ms < 0) return ''
  const mins = Math.floor(ms / 60000)
  if (mins < 1) return t('Just now')
  if (mins < 60) return `${mins}m`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days}d`
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

function SidebarThreads({ onNavigate, query }: { onNavigate: () => void; query: string }) {
  const { threads, activeId } = useThreads()
  const { stopGeneration, jobs, runningConversationId, readerConversationId } = useGeneration()
  const navigate = useNavigate()
  const location = useLocation()
  const [showAll, setShowAll] = useState(false)
  const [menuId, setMenuId] = useState<string | null>(null)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [typingInfo, setTypingInfo] = useState<{ text: string; conversationId: string | null; fresh: boolean }>({ text: '', conversationId: null, fresh: false })
  const [caretOn, setCaretOn] = useState(true)

  useEffect(() => {
    const onDraft = (event: Event) => {
      const detail = (event as CustomEvent<{ text?: string; conversationId?: string | null; fresh?: boolean }>).detail
      setTypingInfo({ text: String(detail?.text || ''), conversationId: detail?.conversationId || null, fresh: Boolean(detail?.fresh) })
    }
    window.addEventListener('locy:composer-draft', onDraft)
    return () => window.removeEventListener('locy:composer-draft', onDraft)
  }, [])

  // The typing card belongs to a new chat only; drop it when opening an old one.
  useEffect(() => {
    setTypingInfo((info) => info.fresh && info.conversationId && activeId && activeId !== info.conversationId
      ? { text: '', conversationId: null, fresh: false }
      : info)
  }, [activeId])

  useEffect(() => {
    const timer = window.setInterval(() => setCaretOn((value) => !value), 540)
    return () => window.clearInterval(timer)
  }, [])

  const onChatPage = location.pathname.startsWith('/chat')

  useEffect(() => {
    setConfirmId(null)
    if (!menuId) return undefined
    const onDown = (event: Event) => {
      const target = event.target as Element | null
      if (target?.closest?.('.rail-chat__menu, .rail-chat__more')) return
      setMenuId(null)
    }
    const onKey = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape') setMenuId(null) }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [menuId])

  const items = useMemo(() => {
    const list = (threads || []).filter((item) => item.messageCount > 0)
    return [...list].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
  }, [threads])

  const isRunning = useCallback((id: string) => {
    if (id === runningConversationId) return true
    if (id === readerConversationId) return true
    const job = jobs[id]
    return Boolean(job && (job.status === 'queued' || job.status === 'starting' || job.status === 'streaming'))
  }, [jobs, runningConversationId, readerConversationId])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return items
    return items.filter((item) =>
      item.title.toLowerCase().includes(q) || (item.preview || '').toLowerCase().includes(q))
  }, [items, query])
  const favs = filtered.filter((item) => item.favourite)
  const running = filtered.filter((item) => isRunning(item.id))
  const recent = filtered.filter((item) => !item.favourite && !isRunning(item.id))
  const recentVisible = showAll ? recent : recent.slice(0, 10)
  let order = 0

  const toggleFav = async (id: string) => {
    try {
      const c = await bridge.conversations.get(id)
      if (c) await bridge.conversations.save({ ...c, favourite: !c.favourite })
    } catch {  } finally {
      setMenuId(null)
    }
  }
  const remove = async (id: string) => {
    setMenuId(null)
    try {
      await bridge.conversations.delete(id)
      try { localStorage.removeItem(`locy.study.${id}`) } catch {  }
      window.dispatchEvent(new CustomEvent('locy:conversation-deleted', { detail: { id } }))
      void stopGeneration(id).catch(() => {})
      if (id === activeId) navigate('/chat?new=1')
    } catch {  }
  }

  const subOf = (thread: ConversationSummary): string => {
    if (isRunning(thread.id)) return t('Working')
    const text = (thread.snippet || thread.preview || '').replace(/\s+/g, ' ').trim()
    if (text) return text
    return { code: t('Coding'), study: t('Study'), book: t('Book'), research: t('Research') }[thread.kind] || t('Chat')
  }

  const threadRow = (thread: ConversationSummary) => (
    <div className={cn('rail-row-wrap', thread.id === activeId && 'is-active')} key={thread.id} style={{ '--h': hueOf(thread.id), '--i': order++ } as CSSProperties}>
      <Link
        to={`/chat?c=${thread.id}`}
        className={cn('rail-row rail-chat', thread.id === activeId && 'is-active')}
        title={thread.title}
        aria-current={thread.id === activeId ? 'page' : undefined}
        onClick={onNavigate}
      >
        <span className="rail-chat__mono" aria-hidden="true"><Mascot mood={moodOf(thread.id)} size={30} /></span>
        <span className="rail-chat__copy rail-lab">
          <span className="rail-chat__title" dir="auto">{thread.title}</span>
          <span className="rail-chat__sub" dir="auto">{subOf(thread)}</span>
        </span>
        <span className="rail-chat__meta rail-lab">
          {thread.favourite ? <Star size={12} className="rail-chat__fav" aria-hidden="true" /> : null}
          {isRunning(thread.id) ? <span className="rail-chat__dot" aria-hidden="true" /> : null}
          <span className="rail-chat__time mono">{relTime(thread.updatedAt)}</span>
        </span>
      </Link>
      <button type="button" className="rail-chat__more" aria-label={t('Session options')} onClick={(e) => { e.preventDefault(); e.stopPropagation(); setMenuId(menuId === thread.id ? null : thread.id) }}>
        <MoreHorizontal size={14} />
      </button>
      {menuId === thread.id && (
        <div className="rail-chat__menu" role="menu">
          <button type="button" role="menuitem" onClick={() => { void toggleFav(thread.id) }}><Star size={14} /> {thread.favourite ? t('Remove favourite') : t('Favourite')}</button>
          <button type="button" role="menuitem" className="is-danger" onClick={() => { if (confirmId === thread.id) void remove(thread.id); else setConfirmId(thread.id) }}><Trash2 size={14} /> {confirmId === thread.id ? t('Tap again to delete') : t('Delete chat')}</button>
        </div>
      )}
    </div>
  )

  const section = (label: string, list: ConversationSummary[]) => (list.length === 0 ? null : (
    <>
      <h3 className="rail-section rail-lab">{label}</h3>
      {list.map(threadRow)}
    </>
  ))

  return (
    <nav className="rail-chats" aria-label={t('Recent sessions')}>
      {onChatPage && typingInfo.fresh && typingInfo.text.trim() !== '' && (
        <>
          <h3 className="rail-section rail-lab">{t('User is still typing')}</h3>
          <button
            type="button"
            className="rail-row rail-chat rail-typing"
            onClick={() => {
              window.dispatchEvent(new CustomEvent('locy:focus-composer', { detail: { conversationId: typingInfo.conversationId } }))
              onNavigate()
            }}
            aria-live="polite"
          >
            <span className="rail-chat__mono" aria-hidden="true"><Mascot mood="thinking" size={30} /></span>
            <span className="rail-chat__copy rail-lab">
              <span className="rail-chat__title rail-typing__text" dir="auto">
                {typingInfo.text}
                <span className={cn('rail-typing__caret', caretOn && 'is-on')} aria-hidden="true" />
              </span>
              <span className="rail-chat__sub rail-typing__sub">{t('Typing')}…</span>
            </span>
            <span className="rail-chat__meta rail-lab">
              <span className="rail-typing__dot" aria-hidden="true" />
            </span>
          </button>
        </>
      )}
      {threads === null && Array.from({ length: 5 }, (_, index) => <span className="rail-chat rail-chat--skeleton" key={index} aria-hidden="true"><i /><b className="rail-lab" /></span>)}
      {threads !== null && items.length === 0 && (
        <div className="rail-empty rail-lab">
          <p>{t('No sessions yet')}</p>
        </div>
      )}
      {threads !== null && items.length > 0 && filtered.length === 0 && (
        <div className="rail-empty rail-lab">
          <p>{t('No sessions match this search.')}</p>
        </div>
      )}
      {section(t('Favourites'), favs)}
      {section(t('Running'), running)}
      {section(t('Recent'), recentVisible)}
      {recent.length > 10 && !showAll && (
        <button type="button" className="rail-row rail-chat rail-chat--more" onClick={() => setShowAll(true)}>
          <span className="rail-chat__title rail-lab">{t('More sessions')}</span>
        </button>
      )}
    </nav>
  )
}

function Sidebar({ mobileOpen, onCloseMobile }: { mobileOpen: boolean; onCloseMobile: () => void }) {
  const location = useLocation()
  const navigate = useNavigate()
  const path = location.pathname
  const [query, setQuery] = useState('')
  const close = () => {
    window.dispatchEvent(new CustomEvent('locy:close-nav'))
    onCloseMobile()
  }

  return (
    <aside className={cn('sidebar', mobileOpen && 'is-mobile-open')} id="app-sidebar">
      <div className="rail__panel">
        <div className="rail__inner">
          <div className="side-bottom">
            <Link to="/chat?new=1" className="side-brand" aria-label="LOCY" onClick={onCloseMobile}>
              <span className="side-brand__word rail-lab">LOCY</span>
            </Link>
            <div className="side-bottom__row">
              <label className="rail-search">
                <Search size={14} aria-hidden="true" />
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={t('Search sessions')}
                  aria-label={t('Search sessions')}
                />
              </label>
              <div className="side-quick">
                <button type="button" className="side-quick__btn side-quick__btn--new" title={t('New session')} aria-label={t('New session')} onClick={() => { navigate('/chat?new=1'); onCloseMobile() }}>
                  <Plus size={18} strokeWidth={2} aria-hidden="true" />
                </button>
                <Link to="/settings" className={cn('side-quick__btn', path.startsWith('/settings') && 'is-active')} title={t('Settings')} aria-label={t('Settings')} onClick={onCloseMobile}>
                  <Settings size={18} strokeWidth={1.7} aria-hidden="true" />
                </Link>
              </div>
              <button type="button" className="side-close" aria-label={t('Close')} onClick={close}>
                <X size={18} strokeWidth={1.7} aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="side-scroll">
            <SidebarThreads onNavigate={onCloseMobile} query={query} />
          </div>
        </div>
      </div>
    </aside>
  )
}
function RouteScrollReset() {
  const { pathname } = useLocation()
  useEffect(() => {
    const scroller = document.querySelector<HTMLElement>('.screen')
    scroller?.scrollTo({ top: 0 })
  }, [pathname])
  return null
}

function useMobileViewport(): boolean {
  const [mobile, setMobile] = useState(() => document.documentElement.dataset.mviewport === 'mobile')
  useEffect(() => {
    const read = () => setMobile(document.documentElement.dataset.mviewport === 'mobile')
    const observer = new MutationObserver(read)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-mviewport'] })
    read()
    return () => observer.disconnect()
  }, [])
  return mobile
}

function AppShell() {
  const { settings, updateSettings } = useApp()
  const location = useLocation()
  const navigate = useNavigate()
  const { hardware } = useHardware()
  const mobileView = useMobileViewport()
  const [mobileOpen, setMobileOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const lastSavedView = useRef(settings.general.lastView)
  const restored = useRef(false)
  const pathname = location.pathname

  const panel = pathname.startsWith('/settings') ? 'settings' : null
  const overlayOpen = Boolean(panel)
  const backdropMounted = mobileOpen
  const lastChatUrl = useRef('/chat')
  useEffect(() => {
    if (overlayOpen) return
    lastChatUrl.current = location.pathname + location.search
  }, [overlayOpen, location.pathname, location.search])
  const closeOverlay = useCallback(() => {
    navigate(lastChatUrl.current || '/chat')
  }, [navigate])

  useEffect(() => {
    if (restored.current) return
    restored.current = true
    const current = window.location.hash.replace(/^#/, '') || '/'
    if (current !== '/') return
    const candidateRaw = settings.general.restoreLastView ? settings.general.lastView : settings.general.startView
    const candidate = !candidateRaw || candidateRaw === 'home' || candidateRaw === '/' ? '/chat' : candidateRaw
    if (!isKnownRoute(candidate)) {
      navigate('/chat', { replace: true })
      return
    }
    navigate(candidate, { replace: true })
  }, [])

  useEffect(() => {
    const onBack = (event: Event) => {
      if (isStudyLockActive()) {
        event.preventDefault()
        return
      }
      if (paletteOpen) {
        setPaletteOpen(false)
        event.preventDefault()
        return
      }
      if (overlayOpen) {
        closeOverlay()
        event.preventDefault()
        return
      }
      if (mobileOpen) {
        setMobileOpen(false)
        event.preventDefault()
      }
    }
    window.addEventListener('locy:native-back', onBack)
    return () => window.removeEventListener('locy:native-back', onBack)
  }, [paletteOpen, mobileOpen, overlayOpen, closeOverlay])

  useEffect(() => {
    const section = location.pathname.startsWith('/settings/') ? '/settings'
      : location.pathname
    if (section === lastSavedView.current) return
    const timer = window.setTimeout(() => {
      lastSavedView.current = section
      updateSettings({ general: { lastView: section } }).catch(() => {})
    }, 650)
    return () => window.clearTimeout(timer)
  }, [location.pathname, updateSettings])

  useEffect(() => {
    const onToggleNav = () => setMobileOpen((open) => !open)
    const onCloseNav = () => setMobileOpen(false)
    window.addEventListener('locy:toggle-nav', onToggleNav)
    window.addEventListener('locy:close-nav', onCloseNav)
    return () => {
      window.removeEventListener('locy:toggle-nav', onToggleNav)
      window.removeEventListener('locy:close-nav', onCloseNav)
    }
  }, [])

  useEffect(() => {
    setMobileOpen(false)
  }, [location.pathname, location.search])

  useAppEvent('window:maximized', (payload) => {
    document.documentElement.classList.toggle('window-maximized', Boolean(payload.maximized))
  })

  const overlayOpenRef = useRef(overlayOpen)
  overlayOpenRef.current = overlayOpen
  const paletteOpenRef = useRef(paletteOpen)
  paletteOpenRef.current = paletteOpen
  const closeOverlayRef = useRef(closeOverlay)
  closeOverlayRef.current = closeOverlay

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        if (!isStudyLockActive()) setPaletteOpen((open) => !open)
      }
      if (event.key === 'Escape') {
        if (isStudyLockActive()) return
        if (paletteOpenRef.current) setPaletteOpen(false)
        else if (overlayOpenRef.current) closeOverlayRef.current()
        else setMobileOpen(false)
      }
    }
    const openPalette = () => { if (!isStudyLockActive()) setPaletteOpen(true) }
    window.addEventListener('keydown', onKey)
    window.addEventListener('locy:open-command', openPalette)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('locy:open-command', openPalette)
    }
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key !== ',') return
      const target = event.target as HTMLElement | null
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return
      event.preventDefault()
      navigate('/settings')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navigate])

  if (hardware && hardware.memory.totalBytes > 0 && hardware.memory.totalBytes < LOCY_MIN_RAM_BYTES) {
    return <LowMemoryScreen ramBytes={hardware.memory.totalBytes} />
  }

  return (
    <div className="app-shell">
      <a className="skip-link" href="#locy-main">{t('Skip to content')}</a>
      <div className="app-body">
        <Sidebar mobileOpen={mobileOpen} onCloseMobile={() => setMobileOpen(false)} />
        {backdropMounted && <div className="sidebar-backdrop" onClick={() => setMobileOpen(false)} aria-hidden="true" />}
        <div className="app-content">
          <main className="app-main" id="locy-main" tabIndex={-1}>
            <RouteScrollReset />
            <div className={cn('main-base', overlayOpen && 'main-base--under')} aria-hidden={overlayOpen || undefined} inert={overlayOpen || undefined}>
              <ChatScreen />
            </div>

            {panel === 'settings' && ((isMobileApp || mobileView) ? (
              <PageFrame title={t('Settings')} onBack={closeOverlay}>
                <Suspense fallback={<div className="screen screen--loading"><Spinner size={18} /></div>}>
                  <SettingsPage />
                </Suspense>
              </PageFrame>
            ) : (
              <Suspense fallback={null}>
                <SettingsDialog onClose={closeOverlay} />
              </Suspense>
            ))}

          </main>
        </div>
      </div>
      <CompanionLayer />
      <StudyLockLayer />
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
      <div className="window-close"><WindowClose /></div>
    </div>
  )
}

class AppErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Locy interface error:', error, info.componentStack)
  }

  render() {
    if (this.state.error) {
      return (
        <div className="boot boot--error" role="alert">
          <div className="boot__panel">
            <h1 className="boot__title">{t('This view stopped unexpectedly.')}</h1>
            <p className="boot__message">{this.state.error.message}</p>
            <div className="boot__actions">
              <button type="button" className="btn btn--primary btn--md" onClick={() => { window.location.hash = '#/'; window.location.reload() }}>
                {t('Reload workspace')}
              </button>
              <span className="boot__note"><AlertTriangle size={13} /> {t('Local data is untouched.')}</span>
            </div>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

export function Shell() {
  return (
    <HashRouter>
      <AppErrorBoundary>
        <AppShell />
      </AppErrorBoundary>
    </HashRouter>
  )
}
