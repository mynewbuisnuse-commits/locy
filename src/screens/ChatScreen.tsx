// LOCY — this app was made by Abalayla (Ammar)
import { type DragEvent, type KeyboardEvent, lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { ArrowDown, ArrowUp, ClipboardCheck, FastForward, FileText, Menu, Plus, RefreshCw, Share2, Square, ThumbsDown, ThumbsUp, Volume2, X } from 'lucide-react'
import { PageReceipt } from '@/components/PageReceipt'
import { Companion } from '@/components/Companion'
import { Mascot, type MascotMood } from '@/components/mascot'
import { LocalCloudSwitch } from '@/components/LocalCloudSwitch'
import { LocalModelCard } from '@/components/LocalModelCard'
import { ContextMeter, CopyButton, ErrorState, IconButton, LoadingState, Notice, StatusDot } from '@/components/ui';
import { houseRules, intentOf } from '@/lib/answering'
import { SessionTabs } from '@/components/SessionTabs'
import { SourceChip } from '@/components/SourceChip'
import { ComposerModelPicker } from '@/components/ModelManager'
import { LockerButton } from '@/components/StudyLock'
import { CLOUD_PROVIDER_ID, cloudOffline, noInternetMessage } from '@/lib/cloud'
import { StudyPanel, type StudyTab } from '@/components/StudyPanel'
import { detectSessionTag, autoSessionTitle, type SessionTag } from '@/lib/lucy-identity'
import { appendStudyNote } from '@/lib/study-store'
import { bondAction, bondMessage, useBond } from '@/lib/bond'
import { bridge, isMobileApp } from '@/lib/bridge'
import { dayPart, GREETING, namedGreeting, noteMessageSent, signal } from '@/lib/companion'
import { t, tf } from '@/lib/i18n'
import { attachmentSource, cn, errorMessage, formatBytes, useChromeInsets } from '@/lib/utils'
import { isDecisionThought, thoughtExplanation } from '@/lib/thoughts'
import { conversationWasDeleted, useApp, useGeneration, useRuntime, useToast } from '@/state'
import type { Attachment, ChatMessage, Conversation, PageRef, ReaderDesk, ReaderPlan, ReaderProgress } from '@/types'

const Markdown = lazy(() => import('@/components/Markdown').then((module) => ({ default: module.Markdown })))

function MarkdownLoading({ text }: { text: string }) {
  return <p className="message__raw" dir="auto">{text}</p>
}

const MemoMarkdown = memo(function MemoMarkdown({ content, onCitation }: { content: string; onCitation?: (page: number, words: string[]) => void }) {
  return <Markdown content={content} onCitation={onCitation} />
})

function ElapsedClock({ startedAt }: { startedAt: number }) {
  const [, setTick] = useState(0)
  useEffect(() => {
    const timer = window.setInterval(() => setTick((tick) => tick + 1), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const s = Math.max(0, Math.floor((Date.now() - startedAt) / 1000))
  return <span className="cooking__elapsed mono" aria-hidden="true">{`${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`}</span>
}

function ThoughtLine({ line }: { line: string }) {
  const detail = thoughtExplanation(line)
  if (!detail) return <p className="thought-line" dir="auto">▸ {line}</p>
  return (
    <details className="thought-item">
      <summary dir="auto">▸ {line}</summary>
      <p className="thought-detail" dir="auto">{detail}</p>
    </details>
  )
}

// Fallback title for a new chat: the student's own words.
function deriveTitle(text: string, attachments: Attachment[]): string {
  const normalized = text.replace(/\s+/g, ' ').trim()
  if (normalized) return normalized.slice(0, 72)
  if (attachments[0]?.name) return attachments[0].name
  return t('New conversation')
}

function AttachmentGallery({ attachments, onRemove }: { attachments: Attachment[]; onRemove?: (id: string) => void }) {
  if (!attachments.length) return null
  return (
    <div className="attachment-gallery">
      {attachments.map((attachment) => {
        const source = attachmentSource(attachment)
        const isImage = attachment.kind === 'image' && source
        return (
          <div className={cn('attachment', isImage && 'attachment--image', `attachment--${attachment.kind}`)} key={attachment.id}>
            {isImage ? (
              <img src={source || ''} alt={attachment.name} className="attachment__image" />
            ) : (
              <span className="attachment__icon">
                {attachment.kind === 'audio' ? <Volume2 size={15} /> : <FileText size={15} />}
              </span>
            )}
            <span className="attachment__copy">
              <span className="attachment__name" title={attachment.name}>{attachment.name}</span>
              <span className="attachment__meta mono">
                {attachment.kind === 'error'
                  ? attachment.error || t('Could not attach')
                  : [attachment.lines ? tf('{count} lines', { count: attachment.lines }) : null, formatBytes(attachment.size)].filter(Boolean).join(' · ')}
              </span>
            </span>
            {onRemove && (
              <button type="button" className="attachment__remove" onClick={() => onRemove(attachment.id)} aria-label={tf('Remove {name}', { name: attachment.name })}>
                <X size={12} />
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
}

function MessageActions({
  message, canRegenerate, onRegenerate, onQuizMe, onContinue,
}: {
  message: ChatMessage
  canRegenerate: boolean
  onRegenerate: () => void
  onQuizMe?: () => void
  onContinue?: () => void
}) {
  const [vote, setVote] = useState<'up' | 'down' | null>(null)
  const cast = (next: 'up' | 'down') => {
    const value = vote === next ? null : next
    setVote(value)
    if (value) {
      signal({ type: value === 'up' ? 'thumbs-up' : 'thumbs-down' })
      bondAction('vote')
    }
  }
  return (
    <div className="message__footer">
      <div className="message__actions">
        <CopyButton text={message.content} compact label={t("Copy message")} />
        {onQuizMe && (
          <button type="button" className="message__chipbtn" onClick={onQuizMe}>
            <ClipboardCheck size={13} aria-hidden="true" /><span>{t('Quiz me on this')}</span>
          </button>
        )}
        {onContinue && (
          <button type="button" className="message__chipbtn" onClick={onContinue}>
            <FastForward size={13} aria-hidden="true" /><span>{t('Continue revision')}</span>
          </button>
        )}
        {typeof navigator !== 'undefined' && typeof navigator.share === 'function' && message.content && (
          <IconButton
            label={t('Share')}
            size="sm"
            onClick={() => { navigator.share({ text: stripPlumbing(message.content) }).catch(() => {}) }}
          >
            <Share2 size={13} />
          </IconButton>
        )}
        {canRegenerate && (
          <IconButton label={t("Regenerate response")} size="sm" onClick={onRegenerate} disabled={!message.content}>
            <RefreshCw size={13} />
          </IconButton>
        )}
        {message.content && (
          <>
            <IconButton label={t('Good answer')} size="sm" aria-pressed={vote === 'up'} className={cn(vote === 'up' && 'is-voted')} onClick={() => cast('up')}>
              <ThumbsUp size={13} />
            </IconButton>
            <IconButton label={t('Not helpful')} size="sm" aria-pressed={vote === 'down'} className={cn(vote === 'down' && 'is-voted')} onClick={() => cast('down')}>
              <ThumbsDown size={13} />
            </IconButton>
          </>
        )}
      </div>
    </div>
  )
}

const XML_TOOL_COMPLETE = /<tool_call>[\s\S]*?<\/tool_call>/gi

function stripPlumbing(content: string): string {
  return content
    .replace(XML_TOOL_COMPLETE, '')
    .replace(/<tool_call>[\s\S]*$/gi, '')
    .replace(/```locy-[a-z]+[ \t]+[^\n]*(\r?\n[\s\S]*?```|$)/g, '')
    .trim()
}

function lastCitedPages(messages: ChatMessage[]): PageRef[] {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message.role !== 'assistant' || !message.content) continue
    if (message.readPages?.length) {
      return message.readPages
        .map((ref) => (typeof ref === 'number' ? { sourceId: '', page: ref } : { sourceId: ref.sourceId || '', page: ref.page }))
        .filter((ref) => ref.page > 0)
    }
    const pages = new Set<number>()
    for (const match of message.content.matchAll(/(?:\bp\.|\bpage\b|صفحة)\s*([0-9٠-٩]{1,4})/gi)) {
      const value = Number(String(match[1]).replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit))))
      if (value > 0) pages.add(value)
    }
    if (pages.size) return Array.from(pages).sort((a, b) => a - b).map((page) => ({ sourceId: '', page }))
  }
  return []
}

function singleSourceIds(ids: string[] | undefined): string[] {
  const list = Array.isArray(ids) ? ids : []
  return list.length > 1 ? [list[0]] : list
}

function normalizeConversation(conversation: Conversation): { conversation: Conversation; changed: boolean } {
  const ids = Array.isArray(conversation.sourceIds) ? conversation.sourceIds : []
  if (ids.length <= 1) return { conversation, changed: false }
  return { conversation: { ...conversation, sourceIds: [ids[0]] }, changed: true }
}

function ChatMascot({ mood }: { mood: MascotMood }) {
  const late = useMemo(() => dayPart() === 'late', [])
  return <Companion variant="hero" base={mood} size={150} startAsleep={late && mood === 'wave'} />
}

export function ChatScreen() {
  useChromeInsets()
  const { settings } = useApp()
  const { active, refresh: refreshRuntime } = useRuntime()
  const { jobFor, isBusy, startGeneration, stopGeneration, clearGeneration, jobs, runningConversationId, noteReaderJob } = useGeneration()
  const { toast } = useToast()
  const location = useLocation()
  const navigate = useNavigate()

  const [current, setCurrent] = useState<Conversation | null>(null)
  const currentIdRef = useRef<string | null>(null)
  const [activeTab, setActiveTab] = useState<string>('Chat')
  const setSourceIds = useCallback((ids: string[]) => {
    const nextIds = singleSourceIds(ids)
    const id = currentIdRef.current
    const apply = (conversation: Conversation | null): Conversation | null => conversation
      ? { ...conversation, sourceIds: nextIds }
      : conversation
    if (!id) {
      setCurrent(apply)
      return
    }
    void bridge.conversations.get(id).then((prev) => {
      if (!prev) return
      const next = apply(prev) as Conversation
      return bridge.conversations.save(next).then(() => {
        setCurrent((conversation) => conversation?.id === id ? next : conversation)
      })
    }).catch(() => {})
  }, [])
  const [pendingSourceIds, setPendingSourceIds] = useState<string[]>([])
  const attachSources = useCallback((ids: string[]) => {
    const single = ids.length <= 1 ? ids : [ids[ids.length - 1]]
    if (currentIdRef.current) setSourceIds(single)
    else setPendingSourceIds(single)
  }, [setSourceIds])
  const sessionTag = ((current as Conversation & { tag?: string })?.tag || {
    chat: 'Chat', code: 'Coding', vision: 'Chat', study: 'Study', book: 'Book', research: 'Research',
  }[(current?.kind || 'chat') as string] || 'Chat') as SessionTag

  const ensureSessionForTab = useCallback(async (tabId: string) => {
    setActiveTab(tabId)
    if (current) {
      navigate(`/chat?c=${current.id}&tab=${tabId}`, { replace: true })
      return
    }
    try {
      const tagOrDefault: SessionTag = 'Study'
      let conversation = await bridge.conversations.create({
        kind: 'chat',
        title: t('Untitled conversation'),
        providerId: active?.providerId || null,
        modelId: active?.modelId || null,
        sourceIds: pendingSourceIds,
      } as Partial<Conversation>)
      try {
        const { folder } = await bridge.sessions.ensureFolder({ id: conversation.id, title: conversation.title, tag: tagOrDefault })
        if (folder) { conversation = { ...conversation, folder }; await bridge.conversations.save(conversation).catch(() => {}) }
      } catch {  }
      setCurrent(conversation)
      currentIdRef.current = conversation.id
      setActiveTab(tabId)
      navigate(`/chat?c=${conversation.id}&tab=${tabId}`, { replace: true })
    } catch {  }
  }, [current, active, sessionTag, navigate, t, pendingSourceIds])
  const [conversationLoading, setConversationLoading] = useState(false)
  const [conversationError, setConversationError] = useState<string | null>(null)
  const [reloadTick, setReloadTick] = useState(0)
  const retryId = useRef<string | null>(null)
  const [draft, setDraft] = useState('')
  const draftOwner = useRef<string | null>(null)
  const draftRef = useRef('')
  draftRef.current = draft
  const draftChatRef = useRef<{ id: string | null; promise: Promise<Conversation | null> | null }>({ id: null, promise: null })
  useEffect(() => {
    if (!draft.trim()) draftOwner.current = null
    else if (currentIdRef.current) draftOwner.current = currentIdRef.current
    const draftId = draftChatRef.current.id
    const fresh = !currentIdRef.current || Boolean(draftId && draftId === currentIdRef.current && draftId === draftOwner.current)
    window.dispatchEvent(new CustomEvent('locy:composer-draft', { detail: { text: draft, conversationId: draftOwner.current, fresh } }))
  }, [draft])
  const focusComposer = () => {
    window.setTimeout(() => {
      const node = composerRef.current
      if (!node) return
      node.scrollIntoView({ block: 'nearest' })
      node.focus()
      const end = node.value.length
      try { node.setSelectionRange(end, end) } catch {  }
      const card = node.closest('.composer-card')
      if (card) {
        card.classList.add('is-typing-focus')
        window.setTimeout(() => card.classList.remove('is-typing-focus'), 1200)
      }
    }, 40)
  }
  useEffect(() => {
    const focus = (event: Event) => {
      setActiveTab('Chat')
      const id = (event as CustomEvent<{ conversationId?: string | null }>).detail?.conversationId
      if (id && id !== currentIdRef.current) navigate(`/chat?c=${id}`)
      focusComposer()
    }
    window.addEventListener('locy:focus-composer', focus)
    return () => window.removeEventListener('locy:focus-composer', focus)
  }, [navigate])
  const [composerFocused, setComposerFocused] = useState(false)
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const [sending, setSending] = useState(false)
  const [planningFor, setPlanningFor] = useState<string | null>(null)
  const [sendError, setSendError] = useState<string | null>(null)
  const [dragActive, setDragActive] = useState(false)
  const composerRef = useRef<HTMLTextAreaElement>(null)
  const transcriptRef = useRef<HTMLDivElement>(null)
  const stickToBottom = useRef(true)
  const scrollFrame = useRef(0)

  const autoPath = useRef<string | null>(null)
  const sendEpochRef = useRef(0)
  const seenMessages = useRef<{ conversation: string; ids: Set<string> }>({ conversation: '', ids: new Set() })
  const [modelLoadRequested, setModelLoadRequested] = useState(true)
  const [startFailed, setStartFailed] = useState(false)
  const [startTick, setStartTick] = useState(0)
  const [showJump, setShowJump] = useState(false)
  const [readerDesk, setReaderDesk] = useState<ReaderDesk | null>(null)
  const [readerJob, setReaderJob] = useState<{ requestId: string; conversationId: string; kind: string; message: string; phase: string; processed: number; total: number; startedAt: number; liveText?: string; livePage?: number; thoughts?: string[] } | null>(null)
  const [receipt, setReceipt] = useState<{ page: number; words: string[]; sourceId?: string } | null>(null)
  const hasSources = Boolean(current?.sourceIds?.length)
  const autopilotRef = useRef<HTMLDivElement | null>(null)
  const liveThoughtsRef = useRef<{ requestId: string; lines: string[]; lastMessage: string }>({ requestId: '', lines: [], lastMessage: '' })
  const retryStart = () => {
    autoPath.current = null
    setStartFailed(false)
    setModelLoadRequested(true)
    setStartTick((tick) => tick + 1)
  }

  useEffect(() => {
    if (!modelLoadRequested || active) return
    const modelPath = settings.model.lastModelPath
    if (!modelPath || autoPath.current === modelPath) return
    autoPath.current = modelPath
    setStartFailed(false)
    bridge.models.load({
      path: modelPath,
      contextLength: settings.hardware.contextManual ? settings.hardware.contextLength : undefined,
    })
      .then(() => refreshRuntime(true))
      .catch((error) => {
        setStartFailed(true)
        toast({
          title: t("That model could not be started"),
          description: String(error?.message || error),
          tone: 'error',
        })
      })
  }, [modelLoadRequested, active, settings.model.lastModelPath, settings.hardware.contextLength, settings.hardware.contextManual, toast, startTick, refreshRuntime])
  const adoptConversation = useCallback((conversation: Conversation, updateUrl = true) => {
    const normalized = normalizeConversation(conversation)
    setCurrent(normalized.conversation)
    currentIdRef.current = normalized.conversation.id
    if (normalized.changed) void bridge.conversations.save(normalized.conversation).catch(() => {})
    if (updateUrl) navigate(`/chat?c=${normalized.conversation.id}`, { replace: true })
  }, [navigate])

  useEffect(() => {
    const text = draft.trim()
    if (!text || currentIdRef.current || !active || draftChatRef.current.promise) return
    const tag = detectSessionTag(undefined, text)
    const promise = bridge.conversations.create({
      kind: (tag === 'Coding' ? 'code' : tag) as Conversation['kind'],
      providerId: active.providerId,
      modelId: active.modelId,
      title: autoSessionTitle(text),
      sourceIds: pendingSourceIds,
    } as Partial<Conversation>).catch(() => null)
    draftChatRef.current.promise = promise
    void promise.then((conversation) => {
      if (!conversation) {
        draftChatRef.current.promise = null
        return
      }
      draftChatRef.current.id = conversation.id
      if (currentIdRef.current) return
      draftOwner.current = conversation.id
      adoptConversation(conversation)
      window.dispatchEvent(new CustomEvent('locy:composer-draft', { detail: { text: draftRef.current, conversationId: conversation.id, fresh: true } }))
    })
  }, [draft])

  useEffect(() => {
    const params = new URLSearchParams(location.search)
    if (params.get('new') === '1') {
      currentIdRef.current = null
      setCurrent(null)
      setAttachments([])
      setPendingSourceIds([])
      setSendError(null)
      setActiveTab('Chat')
      navigate('/chat', { replace: true })
      window.setTimeout(() => composerRef.current?.focus(), 50)
      return
    }
    const id = params.get('c') || retryId.current
    const tabParam = params.get('tab')
    if (tabParam && tabParam !== 'Sources') setActiveTab(tabParam)
    else setActiveTab('Chat')
    if (!id || id === currentIdRef.current) {
      setConversationLoading(false)
      return
    }
    retryId.current = null
    setAttachments([])
    setPendingSourceIds([])
    setReceipt(null)
    setSendError(null)
    let canceled = false
    setConversationLoading(true)
    setConversationError(null)
    bridge.conversations.get(id)
      .then((conversation) => {
        if (canceled) return
        if (!conversation) {
          setConversationError(t('This conversation no longer exists on disk.'))
          setCurrent(null)
          currentIdRef.current = null
          return
        }
        const normalized = normalizeConversation(conversation)
        setCurrent(normalized.conversation)
        currentIdRef.current = normalized.conversation.id
        if (normalized.changed) void bridge.conversations.save(normalized.conversation).catch(() => {})
        stickToBottom.current = true
      })
      .catch((error) => {
        if (!canceled) setConversationError(errorMessage(error))
      })
      .finally(() => {
        if (!canceled) setConversationLoading(false)
      })
    return () => { canceled = true }
  }, [location.search, navigate, reloadTick])

  useEffect(() => {
    const onDeleted = (event: Event) => {
      const id = (event as CustomEvent<{ id: string }>).detail?.id
      if (id && id === currentIdRef.current) {
        currentIdRef.current = null
        setCurrent(null)
      }
    }
    window.addEventListener('locy:conversation-deleted', onDeleted)
    return () => window.removeEventListener('locy:conversation-deleted', onDeleted)
  }, [])

  useEffect(() => {
    const onFinished = (event: Event) => {
      const detail = (event as CustomEvent<{ conversation: Conversation; status: string }>).detail
      if (!detail?.conversation) return
      const normalized = normalizeConversation(detail.conversation)
      setCurrent((previous) => previous?.id === normalized.conversation.id ? normalized.conversation : previous)
      if (normalized.changed) void bridge.conversations.save(normalized.conversation).catch(() => {})
      window.setTimeout(() => {
        if (stickToBottom.current) transcriptRef.current?.scrollTo({ top: transcriptRef.current.scrollHeight, behavior: 'smooth' })
      }, 40)
    }
    window.addEventListener('locy:generation-finished', onFinished)
    return () => window.removeEventListener('locy:generation-finished', onFinished)
  }, [])

  useEffect(() => {
    let canceled = false
    const ids = current?.sourceIds || []
    bridge.reader.desk({ sourceIds: ids }).then((desk) => {
      if (!canceled) setReaderDesk(desk)
    }).catch(() => {
      if (!canceled) setReaderDesk(null)
    })
    return () => { canceled = true }
  }, [current?.sourceIds, reloadTick])

  useEffect(() => {
    const off = bridge.reader.onEvent((event: ReaderProgress) => {
      setReaderJob((previous) => {
        if (!previous || event.requestId !== previous.requestId) return previous
        const processed = Number(event.processed)
        const total = Number(event.total)
        const counted = Number.isFinite(processed) && Number.isFinite(total) && total > 0
        const incomingText = typeof event.text === 'string' ? event.text : ''
        const incomingPage = typeof event.page === 'number' ? event.page : undefined
        const liveText = !incomingText
          ? previous.liveText
          : !previous.liveText || previous.liveText === incomingText || incomingText.startsWith(previous.liveText)
            ? incomingText
            : incomingPage !== undefined && incomingPage !== previous.livePage
              ? `${previous.liveText}\n\n${incomingText}`
              : incomingText
        const thought = typeof event.message === 'string' ? event.message.trim() : ''
        const store = liveThoughtsRef.current
        if (store.requestId !== event.requestId) { store.requestId = event.requestId; store.lines = []; store.lastMessage = '' }
        if (thought && thought !== store.lastMessage && isDecisionThought(thought)) { store.lines = [...store.lines, thought].slice(-60); store.lastMessage = thought }
        const thoughts = thought ? store.lines : previous.thoughts
        return {
          ...previous,
          thoughts,
          message: event.message || previous.message,
          phase: event.phase || previous.phase,
          processed: counted ? Math.max(processed, previous.phase === event.phase ? previous.processed : processed) : previous.processed,
          total: counted ? Math.max(total, previous.phase === event.phase ? previous.total : total) : previous.total,
          liveText,
          livePage: incomingPage ?? previous.livePage,
        }
      })
    })
    return off
  }, [])

  useEffect(() => {
    const node = autopilotRef.current
    if (node) node.scrollTop = node.scrollHeight
  }, [readerJob?.liveText])

  const live = current ? jobFor(current.id) : null
  const livePending = live && !current?.messages.some((message) => message.id === live.assistantId)
  if (conversationLoading) seenMessages.current = { conversation: '\u0000loading', ids: new Set() }
  const messages = useMemo(() => (current?.messages || []).filter((message) => message.role !== 'system'), [current])
  const lastAssistantId = useMemo(() => {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      if (messages[index].role === 'assistant') return messages[index].id
    }
    return null
  }, [messages])

  useEffect(() => {
    const node = composerRef.current
    if (!node) return
    if (typeof CSS !== 'undefined' && CSS.supports?.('field-sizing: content')) return
    node.style.height = 'auto'
    node.style.height = `${Math.min(260, Math.max(44, node.scrollHeight))}px`
  }, [draft])

  useEffect(() => {
    if (stickToBottom.current) {
      const node = transcriptRef.current
      if (node) node.scrollTo({ top: node.scrollHeight })
    }
  }, [messages.length, live?.content, live?.status, conversationLoading])

  const onTranscriptScroll = () => {
    if (scrollFrame.current) return
    scrollFrame.current = window.requestAnimationFrame(() => {
      scrollFrame.current = 0
      const node = transcriptRef.current
      if (!node) return
      stickToBottom.current = node.scrollHeight - node.scrollTop - node.clientHeight < 90
      setShowJump(!stickToBottom.current)
    })
  }

  const addAttachments = async (picked: Attachment[]) => {
    const errors = picked.filter((attachment) => attachment.kind === 'error')
    const valid = picked.filter((attachment) => attachment.kind !== 'error')
    setAttachments((previous) => [...previous, ...valid].slice(0, 12))
    if (valid.length) {
      signal({ type: 'attach' })
      bondAction('attach')
    }
    if (errors.length) {
      toast({ title: t("Some files could not be attached"), description: errors.map((entry) => entry.error).filter(Boolean).join(' '), tone: 'warning' })
    }
  }

  const pickFiles = async () => {
    try {
      const picked = await bridge.files.pickAttachments()
      await addAttachments(picked)
      composerRef.current?.focus()
    } catch (error) {
      toast({ title: t("Attachment picker unavailable"), description: errorMessage(error), tone: 'error' })
    }
  }

  const onDrop = async (event: DragEvent<HTMLElement>) => {
    event.preventDefault()
    setDragActive(false)
    const files = Array.from(event.dataTransfer.files)
    if (!files.length) return
    try {
      const picked = await bridge.files.ingestDropped(files)
      await addAttachments(picked)
    } catch (error) {
      toast({ title: t("Dropped files could not be attached"), description: errorMessage(error), tone: 'error' })
    }
  }

  const saveIfPossible = async (conversation: Conversation) => {
    try {
      await bridge.conversations.save(conversation)
    } catch (error) {
      toast({ title: t("Conversation could not be saved"), description: errorMessage(error), tone: 'warning' })
    }
  }

  const runReaderJob = async (plan: ReaderPlan, base: Conversation, assistantId: string, content: string) => {
    if (!active) throw new Error(t('A model is required to run this task.'))
    const epoch = sendEpochRef.current
    const requestId = crypto.randomUUID()
    setReaderJob({ requestId, conversationId: base.id, kind: plan.jobKind || plan.intent, message: t('Reading'), phase: 'preparing', processed: 0, total: 0, startedAt: Date.now() })
    noteReaderJob(base.id, requestId)
    try {
      const result = await bridge.reader.job({
        requestId,
        providerId: active.providerId,
        modelId: active.modelId,
        modelLabel: active.model.label || active.modelId,
        conversationId: base.id,
        sourceIds: base.sourceIds || [],
        message: content,
        recentMessages: base.messages.slice(-8),
        lastCitedPages: lastCitedPages(base.messages),
        focus: plan.focus,
        jobKind: plan.jobKind || plan.intent,
        folder: base.folder,
      })
      const stopped = Boolean(result.stopped) || epoch !== sendEpochRef.current
      const assistant: ChatMessage = {
        id: assistantId,
        role: 'assistant',
        content: stopped ? '' : result.text,
        createdAt: new Date().toISOString(),
        modelId: active.modelId,
        providerId: active.providerId,
        ...(stopped ? { stopped: true } : {}),
        ...(result.citations?.length ? { readPages: result.citations } : {}),
        ...(liveThoughtsRef.current.requestId === requestId && liveThoughtsRef.current.lines.length ? { thoughts: [...liveThoughtsRef.current.lines] } : {}),
      }
      const next: Conversation = { ...base, messages: [...base.messages, assistant] }
      if (conversationWasDeleted(base.id)) return
      if (currentIdRef.current === base.id) setCurrent(next)
      await saveIfPossible(next)
      if (!stopped && result.text && result.text.length > 200) {
        appendStudyNote(base.id, result.text)
        window.dispatchEvent(new CustomEvent('locy:study-notes', { detail: { conversationId: base.id } }))
      }
      window.dispatchEvent(new CustomEvent('locy:generation-finished', { detail: { conversation: next, status: 'done' } }))
      if (result.artifacts?.length) {
        toast({ title: t('Saved'), description: result.artifacts[0].path, tone: 'success' })
      }
    } catch (error) {
      const message = errorMessage(error)
      setSendError(message)
      toast({ title: t('Locy could not finish this task'), description: message, tone: 'error' })
    } finally {
      setReaderJob((previous) => (previous?.requestId === requestId ? null : previous))
      noteReaderJob(null, requestId)
    }
  }

  const send = async (override?: string) => {
    const content = (override ?? draft).trim()
    if (!content && !attachments.length) return
    if (sending) return
    if (current && isBusy(current.id)) return
    if (readerJob && current && readerJob.conversationId === current.id) return
    if (!active) {
      if (!settings.model.lastModelPath) {
        setSendError(t('Add a model to start.'))
      } else if (startFailed) {
        setSendError(t('Locy could not start. Try again'))
      } else {
        setSendError(null)
        setModelLoadRequested(true)
      }
      return
    }
    if (isMobileApp && cloudOffline() && active?.providerId === CLOUD_PROVIDER_ID) {
      setSendError(noInternetMessage())
      toast({ title: t('No internet connection'), description: noInternetMessage(), tone: 'error' })
      return
    }
    setSendError(null)
    const epoch = sendEpochRef.current + 1
    sendEpochRef.current = epoch
    setSending(true)
    const modelLabel = active.model.label || active.modelId
    const placement: 'device' | 'cloud' = active.providerId === CLOUD_PROVIDER_ID ? 'cloud' : 'device'
    const compactRules = isMobileApp || placement === 'device'
    let conversation = current
    try {
      if (!conversation && draftChatRef.current.promise) {
        conversation = await draftChatRef.current.promise
      }
      if (!conversation) {
        const firstAttachment = attachments[0]
        const tag = detectSessionTag(firstAttachment ? { name: firstAttachment.name, path: firstAttachment.name } : undefined, content)
        conversation = await bridge.conversations.create({
          kind: (tag === 'Coding' ? 'code' : tag) as Conversation['kind'],
          providerId: active.providerId,
          modelId: active.modelId,
          title: autoSessionTitle(content, firstAttachment?.name),
          sourceIds: pendingSourceIds,
        } as Partial<Conversation>)
        setPendingSourceIds([])
        try {
          const { folder } = await bridge.sessions.ensureFolder({ id: conversation.id, title: conversation.title, tag })
          if (folder) {
            conversation = { ...conversation, folder }
            await bridge.conversations.save(conversation).catch(() => {})
          }
        } catch {  }
        setActiveTab('Chat')
      }
      if (pendingSourceIds.length) {
        conversation = {
          ...conversation,
          sourceIds: [pendingSourceIds[pendingSourceIds.length - 1]],
        }
        setPendingSourceIds([])
      }
      const messageAttachments = attachments.filter((item) => item.kind !== 'source')
      let currentConversation: Conversation = conversation
      for (const item of attachments.filter((item) => item.kind === 'source')) {
        if (!item.path) continue
        try {
          const result = await bridge.sources.ingest([item.path])
          const entry = (result?.results || []).find((entry) => entry?.ok) as { meta?: { id?: string }; error?: string } | undefined
          const metaId = entry?.meta?.id
          if (!metaId) {
            toast({ title: t('Could not read this source'), description: String(entry?.error || item.error || 'no id returned'), tone: 'error' })
            continue
          }
          currentConversation = { ...currentConversation, sourceIds: [metaId] }
          toast({ title: t('Source added to this session'), description: item.name, tone: 'success' })
        } catch (error) {
          toast({ title: t('Could not read this source'), description: errorMessage(error), tone: 'error' })
        }
      }
      if (currentConversation.sourceIds?.length) setPendingSourceIds(currentConversation.sourceIds)
      const userMessage: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'user',
        content,
        createdAt: new Date().toISOString(),
        ...(messageAttachments.length ? { attachments: messageAttachments } : {}),
      }
      conversation = currentConversation
      let base: Conversation = {
        ...conversation,
        sourceIds: singleSourceIds(conversation.sourceIds),
        title: (() => {
          const cur = String(conversation.title || '').trim()
          const placeholders = new Set(['New conversation', 'Untitled conversation', t('New conversation'), t('Untitled conversation')])
          return cur && !placeholders.has(cur) ? cur : deriveTitle(content, attachments)
        })(),
        providerId: active.providerId,
        modelId: active.modelId,
        messages: [...conversation.messages, userMessage],
      }
      adoptConversation(base)
      setPlanningFor(base.id)
      noteMessageSent()
      bondMessage()
      setDraft('')
      draftChatRef.current = { id: null, promise: null }
      draftOwner.current = null
      setAttachments([])
      stickToBottom.current = true
      await saveIfPossible(base)

      const ids = base.sourceIds || []
      const assistantId = crypto.randomUUID()
      let plan: (ReaderPlan & { talk?: boolean }) | null = null
      if (ids.length) {
        try {
          plan = await bridge.reader.plan({
            sourceIds: ids,
            message: content,
            recentMessages: base.messages.slice(-6),
            lastCitedPages: lastCitedPages(base.messages),
            selectedText: '',
            viewedPage: null,
            lastSourceId: null,
            language: settings.locale.responseLanguage,
            agent: settings.agent,
            contextTokens: settings.hardware.contextLength || 4096,
            providerId: active.providerId,
            modelId: active.modelId,
            modelLabel,
            placement,
          })
        } catch {
          plan = null
        }
      }

      if (epoch !== sendEpochRef.current) return
      const chatter = plan?.talk === true
      if (plan && ids.length && !chatter) {
        await runReaderJob(plan, base, assistantId, content)
        return
      }

      const sourceSystem = plan?.systemPrompt || (ids.length ? '' : 'No study sources are attached to this session. Do not imply you read or cited the student’s PDF or notes; answer from general knowledge and let them know they can attach a source in this session if they want a source-based explanation.')
      const evidenceText = chatter ? '' : plan?.evidenceText || ''
      const payloadMessages = evidenceText
        ? base.messages.map((m, i) => i === base.messages.length - 1 && m.role === 'user'
            ? { ...m, content: `${m.content}\n\n---\nSource passages Locy selected (use these; do not ask the user to repeat them):\n${evidenceText.slice(0, 7000)}` }
            : m)
        : base.messages
      await startGeneration({
        conversation: base,
        assistantId,
        modelLabel: active.model.label || active.modelId,
        payload: {
          providerId: active.providerId,
          modelId: active.modelId,
          messages: payloadMessages,
          systemPrompt: plan?.systemPrompt || (houseRules({
            agent: settings.agent,
            language: settings.locale.responseLanguage,
            intent: intentOf(content),
            bookVoice: Boolean(!chatter && (ids.length || evidenceText)),
            compact: compactRules,
            modelLabel,
            placement,
          }) + (sourceSystem ? `\n\n${sourceSystem}` : '')),
          evidenceText: evidenceText.slice(0, 24_000),
          readPages: (chatter ? [] : (plan?.evidence?.pages || [])).map((page) => ({ sourceId: plan?.focus?.sourceId || '', page })),
          temperature: settings.model.temperature,
          topP: settings.model.topP,
          maxTokens: placement === 'device' ? Math.min(settings.model.maxTokens || 2048, 512) : settings.model.maxTokens,
        },
      })
    } catch (error) {
      if (epoch === sendEpochRef.current) {
        setSendError(errorMessage(error))
        toast({ title: t("The message could not be sent"), description: errorMessage(error), tone: 'error' })
      }
    } finally {
      if (epoch === sendEpochRef.current) {
        setSending(false)
        setPlanningFor(null)
        window.setTimeout(() => composerRef.current?.focus(), 30)
      }
    }
  }

  const regenerate = async () => {
    if (!current || !active || isBusy(current.id)) return
    if (sending) return
    if (readerJob && readerJob.conversationId === current.id) return
    const modelLabel = active.model.label || active.modelId
    const placement: 'device' | 'cloud' = active.providerId === CLOUD_PROVIDER_ID ? 'cloud' : 'device'
    const compactRules = isMobileApp || placement === 'device'
    const working = [...current.messages]
    while (working.length && working[working.length - 1].role === 'assistant') working.pop()
    if (!working.some((message) => message.role === 'user')) return
    const base: Conversation = { ...current, sourceIds: singleSourceIds(current.sourceIds), messages: working }
    const lastUser = [...working].reverse().find((message) => message.role === 'user')
    adoptConversation(base)
    setPlanningFor(base.id)
    setSendError(null)
    const epoch = sendEpochRef.current + 1
    sendEpochRef.current = epoch
    setSending(true)
    try {
      await saveIfPossible(base)
      stickToBottom.current = true
      const ids = base.sourceIds || []
      let plan: (ReaderPlan & { talk?: boolean }) | null = null
      if (ids.length && lastUser) {
        try {
          plan = await bridge.reader.plan({
            sourceIds: ids,
            message: lastUser.content,
            recentMessages: working.slice(-6),
            lastCitedPages: lastCitedPages(working),
            language: settings.locale.responseLanguage,
            agent: settings.agent,
            contextTokens: settings.hardware.contextLength || 4096,
            providerId: active.providerId,
            modelId: active.modelId,
            modelLabel,
            placement,
          })
        } catch {
          plan = null
        }
      }
      if (epoch !== sendEpochRef.current) return
      const assistantId = crypto.randomUUID()
      const chatter = plan?.talk === true
      if (plan && ids.length && lastUser && !chatter) {
        await runReaderJob(plan, base, assistantId, lastUser?.content || '')
        return
      }
      const evidenceText = chatter ? '' : plan?.evidenceText || ''
      const payloadMessages = evidenceText && lastUser
        ? working.map((m) => m.id === lastUser.id
            ? { ...m, content: `${m.content}\n\n---\nSource passages Locy selected (use these; do not ask the user to repeat them):\n${evidenceText.slice(0, 7000)}` }
            : m)
        : working
      await startGeneration({
        conversation: base,
        assistantId,
        modelLabel: active.model.label || active.modelId,
        payload: {
          providerId: active.providerId,
          modelId: active.modelId,
          messages: payloadMessages,
          systemPrompt: plan?.systemPrompt || houseRules({
            agent: settings.agent,
            language: settings.locale.responseLanguage,
            intent: intentOf(lastUser?.content || ''),
            bookVoice: Boolean(!chatter && (ids.length || evidenceText)),
            compact: compactRules,
            modelLabel,
            placement,
          }),
          evidenceText: evidenceText.slice(0, 24_000),
          readPages: (chatter ? [] : (plan?.evidence?.pages || [])).map((page) => ({ sourceId: plan?.focus?.sourceId || '', page })),
          temperature: settings.model.temperature,
          topP: settings.model.topP,
          maxTokens: placement === 'device' ? Math.min(settings.model.maxTokens || 2048, 512) : settings.model.maxTokens,
        },
      })
    } catch (error) {
      if (epoch === sendEpochRef.current) setSendError(errorMessage(error))
    } finally {
      if (epoch === sendEpochRef.current) {
        setSending(false)
        setPlanningFor(null)
      }
    }
  }

  const openConversation = (id: string) => {
    if (id === currentIdRef.current) return
    const leaving = currentIdRef.current
    setConversationLoading(true)
    setConversationError(null)
    setAttachments([])
    setSendError(null)
    setCurrent(null)
    currentIdRef.current = null
    if (leaving) clearGeneration(leaving)
    navigate(`/chat?c=${id}`)
  }

  const stopAll = useCallback(() => {
    sendEpochRef.current += 1
    setSending(false)
    setPlanningFor(null)
    if (readerJob) {
      void bridge.reader.cancel(readerJob.requestId).catch(() => {})
      noteReaderJob(null, readerJob.requestId)
      setReaderJob(null)
    }
    if (current?.id) void stopGeneration(current.id)
    if (runningConversationId && runningConversationId !== current?.id) void stopGeneration(runningConversationId)
    void bridge.inference.stop('', { timeout: false }).catch(() => {})
  }, [readerJob, current, runningConversationId, stopGeneration, noteReaderJob])

  const runComposer = () => {
    if (current && (isBusy(current.id) || (readerJob && readerJob.conversationId === current.id) || planningFor === current.id)) {
      stopAll()
      return
    }
    void send()
  }

  const onComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      if (window.matchMedia?.('(hover: none) and (pointer: coarse)').matches) return
      const native = event.nativeEvent as globalThis.KeyboardEvent
      if (native.isComposing) return
      event.preventDefault()
      if (!isBusy(current?.id)) void send()
    }
  }

  const visibleReaderJob = readerJob && current && readerJob.conversationId === current.id ? readerJob : null
  const stoppable = Boolean(visibleReaderJob) || Boolean(current && isBusy(current.id))
  const planning = planningFor !== null && current?.id === planningFor && !stoppable
  const isWorking = stoppable || planning || sending
  const cookingLabel = t('Locy is cooking…')

  const runningElsewhere = runningConversationId && runningConversationId !== current?.id ? jobs[runningConversationId] : null
  const waitingElsewhere = current ? Object.values(jobs).filter((job) => job.conversationId !== current.id && (job.status === 'queued' || job.status === 'starting' || job.status === 'streaming')).length : 0
  const noModelYet = !active && !settings.model.lastModelPath
  const startBroken = !active && Boolean(settings.model.lastModelPath) && startFailed
  const bond = useBond()
  const greeting = startBroken || noModelYet
    ? t('What are you working on?')
    : bond.name ? tf(namedGreeting(bond.name), { name: bond.name }) : t(GREETING[dayPart()])
  const isEmptyState = !conversationLoading && !conversationError && (!current || messages.length === 0) && !livePending
  const showBare = isEmptyState && composerFocused && isMobileApp

  return (
    <div className={cn('screen screen--flush chat-screen', showBare && 'chat-screen--bare')}>
      <div className="chat">
        <section
          className="chat-main"
          onPointerDown={(event) => {
            if (!composerFocused) return
            const target = event.target as HTMLElement
            if (!target.closest('textarea, button, a, input, [role="button"], .mode-switch, .source-chip')) {
              composerRef.current?.blur()
            }
          }}
          onDragOver={(event) => { event.preventDefault(); setDragActive(true) }}
          onDragLeave={(event) => { if (event.currentTarget === event.target) setDragActive(false) }}
          onDrop={onDrop}
        >
          <header className="chat-head">
            <div className="chat-head__left">
              <button
                type="button"
                className="chat-head__nav"
                aria-label={t('Open menu')}
                onClick={() => window.dispatchEvent(new CustomEvent('locy:toggle-nav'))}
              >
                <Menu size={20} strokeWidth={1.7} aria-hidden="true" />
              </button>
            </div>
            <div className="chat-head__actions">
              <LockerButton />
              <ContextMeter variant="head" always />
              {(runningElsewhere || waitingElsewhere > 0) && (
                <button
                  type="button"
                  className="chat-head__busy-link mono"
                  onClick={() => runningElsewhere && openConversation(runningElsewhere.conversationId)}
                  title={t('Sessions run one at a time so the model stays fast; the others wait their turn.')}
                >
                  <StatusDot state="live" pulse />
                  {runningElsewhere
                    ? `${t('Working in another session')}${waitingElsewhere > 0 ? ` · ${waitingElsewhere} ${t('waiting')}` : ''}`
                    : `${waitingElsewhere} ${t('waiting for the model')}`}
                </button>
              )}
            </div>
          </header>

          {conversationError && (
            <div className="chat-inline-error">
              <ErrorState compact title={t("Conversation unavailable")} message={conversationError} onRetry={() => { retryId.current = new URLSearchParams(location.search).get('c'); setConversationError(null); currentIdRef.current = null; setReloadTick((tick) => tick + 1) }} />
            </div>
          )}

          {current && (
            <SessionTabs
              tag={sessionTag}
              activeId={activeTab}
              onChange={(id) => { void ensureSessionForTab(id); }}
            />
          )}

          {current && activeTab !== 'Chat' && (
            <div className="chat-body chat-body--panel">
              <StudyPanel key={current.id} tab={activeTab as StudyTab} sessionId={current.id} sourceIds={current.sourceIds || []} folder={current.folder} />
            </div>
          )}

          {(!current || activeTab === 'Chat') && (
          <>
          <div className="chat-transcript" ref={transcriptRef} onScroll={onTranscriptScroll}>
            {conversationLoading && <LoadingState label={t("Loading conversation")} rows={5} />}
            {!conversationLoading && !conversationError && (!current || messages.length === 0) && !livePending && (
        <div className="chat-empty">
                <div className="lucy-aura">
                  <ChatMascot mood={startBroken ? 'sad' : noModelYet ? 'tablet' : 'wave'} />
                </div>
                <p className="chat-empty__greeting" dir="auto">{greeting}</p>

                {startBroken ? (
                  <div className="chat-hints">
                    <button type="button" className="chat-empty__action chat-empty__action--primary" onClick={retryStart}>
                      {t('Locy could not start. Try again')}
                    </button>
                  </div>
                ) : null}
                {!startBroken && noModelYet && isMobileApp ? (
                  <div className="chat-hints"><LocalModelCard /></div>
                ) : null}
                {!startBroken && (
                  <div className="chat-empty__mode"><LocalCloudSwitch /></div>
                )}
              </div>
            )}

            {!conversationLoading && messages.map((message) => {
              const seen = seenMessages.current
              if (seen.conversation !== (current?.id ?? '')) {
                if (seen.conversation === '' && current) seen.conversation = current.id
                else seenMessages.current = { conversation: current?.id ?? '', ids: new Set(messages.map((entry) => entry.id)) }
              }
              return (
              <article className={cn('message', `message--${message.role}`, !seenMessages.current.ids.has(message.id) && 'message--new')} key={message.id}>
                {message.attachments && message.attachments.length > 0 && <AttachmentGallery attachments={message.attachments} />}
                <div className={cn('message__body', message.role === 'user' && 'message__body--user')}>
                  {message.role === 'user'
                    ? <Suspense fallback={<MarkdownLoading text={message.content} />}><MemoMarkdown content={message.content} /></Suspense>
                    : message.content
                      ? (
                        <Suspense fallback={<MarkdownLoading text={message.content} />}>
                          <MemoMarkdown
                            content={stripPlumbing(message.content)}
                            onCitation={hasSources ? (page, words) => setReceipt({ page, words, sourceId: message.readPages?.find((ref) => (typeof ref === 'number' ? ref : ref.page) === page)?.sourceId || undefined }) : undefined}
                          />
                        </Suspense>
                      )
                      : message.stopped ? null : <p className="faint">{t("No response text.")}</p>}
                </div>

                {message.error && <Notice tone="danger" title={t("The model reported an error")} className="message__notice">{message.error}</Notice>}
                {message.stopped && <div className="message__stopped mono"><Square size={9} /> {t('Stopped by you')}</div>}
                {message.ungrounded && <div className="message__ungrounded" title={t('Check this against the book — the facts above were not in the pages Locy read.')}>{t('⚠ Not in the pages Locy read — check it yourself')}</div>}
                {message.thoughts?.length ? (
                  <details className="message__thoughts">
                    <summary>{t("Locy's plan & decisions")}</summary>
                    {message.thoughts.map((thought, index) => (
                      <ThoughtLine key={index} line={thought} />
                    ))}
                  </details>
                ) : null}
                {message.role === 'assistant' && (
                  <MessageActions
                    message={message}
                    canRegenerate={message.id === lastAssistantId && !isBusy(current?.id) && Boolean(active)}
                    onRegenerate={regenerate}
                    onQuizMe={message.readPages?.length ? () => {
                      const pages = (message.readPages || []).map((ref) => (typeof ref === 'number' ? ref : ref.page)).filter((page) => page > 0)
                      const lo = Math.min(...pages)
                      const hi = Math.max(...pages)
                      void send(lo === hi ? `quiz me on page ${lo}` : `quiz me on pages ${lo}-${hi}`)
                    } : undefined}
                    onContinue={/Stopped at part|next part to continue/i.test(message.content || '') ? () => void send('continue') : undefined}
                  />
                )}
              </article>
              )
            })}

            {}
            {live?.content && livePending && (
              <article className="message message--assistant message--streaming" aria-live="polite" aria-busy="true">
                <div className="message__body">
                  <Suspense fallback={<MarkdownLoading text={live.content} />}><Markdown content={stripPlumbing(live.content)} onCitation={current?.sourceIds?.length ? (page, words) => setReceipt({ page, words }) : undefined} /></Suspense>
                  <span className="stream-caret" aria-hidden="true" />
                </div>
                {live.error && live.status === 'error' && <Notice tone="danger" title={t('Generation error')} className="message__notice">{live.error}</Notice>}
              </article>
            )}

            {}
            {visibleReaderJob && (
              <div className="autopilot-shell" aria-live="polite">
                <div className="cooking cooking--autopilot" role="status" aria-label={cookingLabel}>
                  <Mascot mood="thinking" size={24} className="cooking__mascot" />
                  <span className="cooking__text">{cookingLabel}</span>
                  <ElapsedClock startedAt={visibleReaderJob.startedAt} />
                </div>
                <div className="autopilot">
                  <div className="autopilot__head">
                    <span className="autopilot__badge">{t('Autopilot')}</span>
                    <span className="autopilot__dots" aria-hidden="true"><i /><i /><i /></span>
                    {typeof visibleReaderJob.livePage === 'number' && <span className="autopilot__page mono">p. {visibleReaderJob.livePage}</span>}
                    <button type="button" className="autopilot__stop" onClick={stopAll} aria-label={t('Stop')} title={t('Stop')}>
                      <Square size={11} fill="currentColor" />
                      <span>{t('Stop')}</span>
                    </button>
                  </div>
                  {visibleReaderJob.total > 0 && (
                    <div className="autopilot__progress" aria-hidden="true">
                      <i style={{ width: `${Math.min(100, Math.max(4, Math.round((visibleReaderJob.processed / visibleReaderJob.total) * 100)))}%` }} />
                    </div>
                  )}
                  {visibleReaderJob.thoughts?.length ? (
                    <div className="autopilot__thoughts" aria-label={t('Autopilot')}>
                      {visibleReaderJob.thoughts.map((thought, index) => (
                        <ThoughtLine key={index} line={thought} />
                      ))}
                    </div>
                  ) : null}
                  {visibleReaderJob.liveText && (
                    <div className="autopilot__text" ref={autopilotRef}>
                      <Suspense fallback={<MarkdownLoading text={visibleReaderJob.liveText as string} />}>
                        <Markdown content={visibleReaderJob.liveText as string} />
                      </Suspense>
                      {visibleReaderJob.phase === 'typing' && <span className="autopilot__caret" aria-hidden="true">▍</span>}
                    </div>
                  )}
                </div>
              </div>
            )}

            {isWorking && !visibleReaderJob && (
              <div className="cooking" role="status" aria-live="polite" aria-label={cookingLabel}>
                <Mascot mood="thinking" size={26} className="cooking__mascot" />
                <span className="cooking__text">{cookingLabel}</span>
              </div>
            )}

            {showJump && messages.length > 0 && (
              <button
                type="button"
                className="chat-jump"
                aria-label={t('Jump to latest')}
                onClick={() => {
                  stickToBottom.current = true
                  setShowJump(false)
                  transcriptRef.current?.scrollTo({ top: transcriptRef.current.scrollHeight, behavior: 'smooth' })
                }}
              >
                <ArrowDown size={18} aria-hidden="true" />
              </button>
            )}
          </div>

          <div className="composer-zone">
            {sendError && <Notice tone="danger" className="composer-notice" action={<button type="button" className="text-link" onClick={() => setSendError(null)}>{t("Dismiss")}</button>}>{sendError}</Notice>}
            {attachments.length > 0 && (
              <div className="composer-attachments">
                <AttachmentGallery attachments={attachments} onRemove={(id) => setAttachments((items) => items.filter((item) => item.id !== id))} />
              </div>
            )}
            <div className={cn('composer-card', dragActive && 'is-dragging', isWorking && 'is-working')}>
              {dragActive && <div className="composer__drop">{t("Drop files to attach")}</div>}
              <div className="composer-topsrc">
                <SourceChip sourceIds={current?.sourceIds?.length ? current.sourceIds : pendingSourceIds} onChangeIds={attachSources} />
              </div>
              <div className="composer-box">
                <textarea
                  ref={composerRef}
                  className="composer__input"
                  placeholder={noModelYet ? t('Add a model first…') : readerDesk ? t('Ask your book anything…') : t('Ask anything')}
                  enterKeyHint="enter"
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  onFocus={() => setComposerFocused(true)}
                  onBlur={() => setComposerFocused(false)}
                  onKeyDown={onComposerKeyDown}
                  rows={1}
                  aria-label={t("Message composer")}
                  spellCheck
                />
                <div className="composer__bar">
                  <div className="composer__tools">
                    <IconButton label={t('Attach files')} size="sm" onClick={() => pickFiles()}><Plus size={18} strokeWidth={1.8} /></IconButton>
                    <ComposerModelPicker />
                    {active || !modelLoadRequested ? null : noModelYet ? (
                      <button type="button" className="composer-status is-action" onClick={retryStart}>{t('Try again')}</button>
                    ) : startBroken ? (
                      <button type="button" className="composer-status is-action" onClick={retryStart}>{t('Try again')}</button>
                    ) : (
                      <span className="composer-status is-wait"><StatusDot state="live" pulse /> {t('Starting…')}</span>
                    )}
                  </div>
                  <div className="composer__bar-end">
                    <ContextMeter variant="inline" />
                    <div className="composer__submit">
                      {isWorking ? (
                        <button
                          type="button"
                          className="composer__send composer__send--stop"
                          onClick={stopAll}
                          aria-label={t('Stop')}
                          title={t('Stop')}
                        >
                          <Square size={13} fill="currentColor" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="composer__send"
                          onClick={runComposer}
                          disabled={sending || (!draft.trim() && !attachments.length)}
                          aria-label={t("Send message")}
                          title={t("Send message")}
                        >
                          <ArrowUp size={18} strokeWidth={2.2} />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
          </>
          )}

        </section>
      </div>

      {receipt && current?.sourceIds?.length ? (
        <PageReceipt
          sourceIds={current.sourceIds}
          sourceId={receipt.sourceId}
          page={receipt.page}
          words={receipt.words}
          onClose={() => setReceipt(null)}
        />
      ) : null}

    </div>
  )
}
