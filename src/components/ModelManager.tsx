// LOCY — this app was made by Abalayla (Ammar)
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowLeft, Check, ChevronDown, Loader2, Pause, Play, RefreshCw, Search, X } from 'lucide-react'
import { Persona, voiceFor } from '@/components/roster'
import { bridge, isMobileApp } from '@/lib/bridge'
import { CLOUD_MODEL_LABEL, CLOUD_PROVIDER_ID, cloudAvailable, cloudModel } from '@/lib/cloud'
import { t, tf } from '@/lib/i18n'
import {
  CURATED_MODELS,
  LOCY_MIN_RAM_GB,
  LOCY_MODEL_BYTES,
  LOCY_MODEL_FILES,
  LOCY_MODEL_REPO,
  fitLevel,
  modelDisplayName,
  recommendedModel,
  runLocalModel,
  stopCurrentModel,
  type CuratedModel,
} from '@/lib/models'
import { estimateWordsPerSecond, speedFeel } from '@/lib/roster'
import { cn, errorMessage, formatBytes, primaryGpu } from '@/lib/utils'
import { useApp, useDownloads, useHardware, useRuntime, useToast } from '@/state'
import type { CatalogItem, DownloadItem, ModelRecord } from '@/types'

const baseName = (value: string) => value.split(/[\\/]/).pop() || value
const lowerBase = (value: string) => baseName(value).toLowerCase()
const familyOf = (filename: string) => lowerBase(filename).replace(/-\d{5}-of-\d{5}(?=\.gguf$)/i, '')
const isLiveStatus = (status: string) => ['queued', 'downloading', 'retrying'].includes(status)
const isFailedStatus = (status: string) => ['failed', 'interrupted', 'missing'].includes(status)

const LAYLA_ENTRY: CuratedModel = {
  id: 'layla-llm',
  name: 'layla-llm',
  repoId: LOCY_MODEL_REPO,
  files: LOCY_MODEL_FILES,
  sizeBytes: LOCY_MODEL_BYTES,
  minRamGb: LOCY_MIN_RAM_GB,
  note: 'Locy vision model. Private, on this device.',
}

const personaOf = (entryId: string) => (entryId === 'layla-llm' ? 'silver' : entryId)

type DetailRef =
  | { kind: 'cloud' }
  | { kind: 'entry'; entryId: string }
  | { kind: 'record'; path: string }
  | { kind: 'search'; item: CatalogItem }
  | { kind: 'job'; jobKey: string }

interface ModelJob {
  key: string
  repoId: string | null
  items: DownloadItem[]
  received: number
  total: number
  percent: number
  speed: number
  state: 'live' | 'paused' | 'failed'
  error: string | null
}

function groupJobs(items: DownloadItem[]): ModelJob[] {
  const groups = new Map<string, DownloadItem[]>()
  for (const item of items) {
    if (item.status === 'completed' || item.status === 'canceled') continue
    const key = item.repoId
      ? `repo:${item.repoId.toLowerCase()}`
      : `file:${familyOf(item.filename)}`
    const list = groups.get(key) || []
    list.push(item)
    groups.set(key, list)
  }
  return [...groups.entries()].map(([key, list]) => {
    const received = list.reduce((sum, item) => sum + (item.receivedBytes || 0), 0)
    const total = list.reduce((sum, item) => sum + (item.totalBytes || 0), 0)
    const failedItem = list.find((item) => isFailedStatus(item.status))
    return {
      key,
      repoId: list.find((item) => item.repoId)?.repoId || null,
      items: list,
      received,
      total,
      percent: total > 0 ? Math.min(100, Math.round((received / total) * 100)) : 0,
      speed: list.reduce((sum, item) => sum + (item.status === 'downloading' ? item.speedBytesPerSecond || 0 : 0), 0),
      state: list.some((item) => isLiveStatus(item.status))
        ? 'live'
        : list.some((item) => item.status === 'paused' || item.status === 'interrupted')
          ? 'paused'
          : 'failed',
      error: failedItem?.error || null,
    }
  })
}

interface InstalledModel {
  record: ModelRecord
  sizeBytes: number
}

export function ComposerModelPicker() {
  const { settings, updateSettings } = useApp()
  const { items, online, refresh: refreshDownloads } = useDownloads()
  const { hardware } = useHardware()
  const { active, refresh } = useRuntime()
  const { toast } = useToast()
  const [open, setOpen] = useState(false)
  const [records, setRecords] = useState<ModelRecord[]>([])
  const [query, setQuery] = useState('')
  const [searchItems, setSearchItems] = useState<CatalogItem[]>([])
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [resolvedNames, setResolvedNames] = useState<Record<string, string[]>>({})
  const [detail, setDetail] = useState<DetailRef | null>(null)
  const closePanel = useCallback(() => { setOpen(false); setDetail(null) }, [])
  const wrapRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  const cloudOn = cloudAvailable() && settings.model.activeProviderId === CLOUD_PROVIDER_ID
  const jobs = useMemo(() => groupJobs(items), [items])
  const liveReceived = jobs.filter((job) => job.state === 'live').reduce((sum, job) => sum + job.received, 0)
  const liveTotal = jobs.filter((job) => job.state === 'live').reduce((sum, job) => sum + job.total, 0)
  const livePercent = liveTotal > 0 ? Math.min(100, Math.round((liveReceived / liveTotal) * 100)) : 0
  const hasLiveJob = jobs.some((job) => job.state === 'live')

  const loadRecords = useCallback(async () => {
    try {
      const result = await bridge.models.list({ fast: true })
      setRecords(result.models)
      return result
    } catch {
      setRecords([])
      return null
    }
  }, [])

  useEffect(() => {
    if (!open) return undefined
    let alive = true
    let attempts = 0
    let timer: number | undefined
    const tick = async () => {
      if (!alive) return
      const result = await loadRecords()
      attempts += 1
      if (alive && (result?.counts?.pending || 0) > 0 && attempts < 30) {
        timer = window.setTimeout(tick, 1200)
      }
    }
    void tick()
    return () => {
      alive = false
      if (timer) window.clearTimeout(timer)
    }
  }, [open, loadRecords])
  const finishedCount = items.filter((item) => item.status === 'completed').length
  useEffect(() => { if (open && finishedCount) void loadRecords() }, [open, finishedCount, loadRecords])

  useEffect(() => {
    if (!open || jobs.length === 0) return undefined
    const timer = window.setInterval(() => { void loadRecords() }, 4000)
    return () => window.clearInterval(timer)
  }, [open, jobs.length, loadRecords])

  useEffect(() => {
    if (!open) return undefined
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.stopPropagation(); closePanel() }
    }
    document.addEventListener('keydown', onKey, true)
    window.setTimeout(() => searchRef.current?.focus(), 30)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [open])

  useEffect(() => {
    const text = query.trim()
    if (!open || text.length < 2) {
      setSearchItems([])
      setSearchError(null)
      setSearching(false)
      return undefined
    }
    setSearching(true)
    let alive = true
    const timer = window.setTimeout(() => {
      bridge.catalog.search({ query: text, category: 'all', limit: 14 })
        .then((result) => { if (alive) { setSearchItems(result.items || []); setSearchError(null) } })
        .catch((error) => { if (alive) { setSearchItems([]); setSearchError(errorMessage(error)) } })
        .finally(() => { if (alive) setSearching(false) })
    }, 450)
    return () => { alive = false; window.clearTimeout(timer) }
  }, [open, query])

  const installed = useMemo<InstalledModel[]>(() => {
    const usable = records.filter((record) =>
      !record.projector && !record.incomplete && record.path && !/embedding/i.test(record.filename))
    const byFamily = new Map<string, InstalledModel>()
    for (const record of usable) {
      const key = familyOf(record.filename)
      const known = byFamily.get(key)
      if (!known) {
        byFamily.set(key, { record, sizeBytes: record.sizeBytes || 0 })
        continue
      }
      known.sizeBytes += record.sizeBytes || 0
      if (/-00001-of-/i.test(record.filename) && !/-00001-of-/i.test(known.record.filename)) {
        known.record = record
      }
    }
    return [...byFamily.values()]
  }, [records])
  const installedNames = useMemo(
    () => new Set(records.map((record) => lowerBase(record.filename))),
    [records],
  )

  const curatedOf = useCallback((record: ModelRecord) =>
    [LAYLA_ENTRY, ...CURATED_MODELS].find((entry) =>
      entry.files.some((file) => familyOf(file.filename) === familyOf(record.filename))), [])

  const downloadedEntry = (entry: CuratedModel) =>
    entry.files.length > 0 && entry.files.every((file) => installedNames.has(lowerBase(file.filename)))

  const jobFor = (repoId: string | undefined, files: Array<{ filename: string }> = []) =>
    jobs.find((job) =>
      (repoId ? job.repoId?.toLowerCase() === repoId.toLowerCase() : false)
      || files.some((file) => job.items.some((item) => familyOf(item.filename) === familyOf(file.filename))))

  const recordForRepo = (repoId: string, knownFiles: string[] = []): ModelRecord | null => {
    const names = new Set<string>([
      ...knownFiles.map(lowerBase),
      ...(resolvedNames[repoId] || []).map(lowerBase),
      ...items
        .filter((item) => item.repoId?.toLowerCase() === repoId.toLowerCase() && item.status === 'completed')
        .map((item) => lowerBase(item.filename)),
    ])
    if (!names.size) return null
    const families = new Set([...names].map(familyOf))
    return records.find((record) =>
      !record.projector && !record.incomplete
      && (names.has(lowerBase(record.filename)) || families.has(familyOf(record.filename)))) || null
  }

  const isRunningRecord = (record: ModelRecord) =>
    !cloudOn && (record.loaded
      || (settings.model.activeProviderId === 'llamacpp' && settings.model.activeModelId === record.path))

  const startDownload = async (repoId: string, files: Array<{ filename: string }> = []) => {
    if (jobFor(repoId, files)) return
    const key = `dl:${repoId}`
    if (busyKey === key) return
    setBusyKey(key)
    try {
      const result = await bridge.catalog.downloadRepo({ repoId })
      if (result.resolved?.files?.length) {
        setResolvedNames((previous) => ({
          ...previous,
          [repoId]: result.resolved!.files.map(baseName),
        }))
      }
      await refreshDownloads()
      toast({ title: t('Download started'), tone: 'success' })
    } catch (error) {
      toast({ title: t('Could not start the download'), description: errorMessage(error), tone: 'error' })
    }
    setBusyKey(null)
  }

  const actOnJob = async (job: ModelJob, action: 'pause' | 'resume' | 'cancel') => {
    const key = `job:${job.key}`
    if (busyKey === key) return
    setBusyKey(key)
    try {
      for (const item of job.items) {
        if (action === 'pause' && !isLiveStatus(item.status)) continue
        if (action === 'resume' && !['paused', 'interrupted', 'failed', 'missing'].includes(item.status)) continue
        await bridge.downloads[action](item.id)
      }
      await refreshDownloads()
      if (action === 'cancel') toast({ title: t('Download cancelled'), tone: 'success' })
    } catch (error) {
      toast({ title: t('That download could not be changed'), description: errorMessage(error), tone: 'error' })
    }
    setBusyKey(null)
  }

  const runRecord = async (record: ModelRecord) => {
    if (busyKey || isRunningRecord(record)) return
    setBusyKey(record.path)
    try {
      await runLocalModel(record.path)
      await updateSettings({ model: { activeProviderId: 'llamacpp', activeModelId: record.path, lastModelPath: record.path } })
      await refresh(true)
      toast({ title: tf('{name} is running', { name: modelDisplayName(record) }), tone: 'success' })
      closePanel()
    } catch (error) {
      toast({ title: t('That model could not be started'), description: errorMessage(error), tone: 'error' })
    }
    setBusyKey(null)
  }

  const runCloud = async () => {
    if (busyKey || cloudOn) return
    setBusyKey('cloud')
    try {
      await stopCurrentModel()
      await updateSettings({ model: { activeProviderId: CLOUD_PROVIDER_ID, activeModelId: cloudModel().id } })
      await refresh(true)
      toast({ title: tf('{name} is running', { name: CLOUD_MODEL_LABEL }), tone: 'success' })
      closePanel()
    } catch (error) {
      toast({ title: t('That model could not be started'), description: errorMessage(error), tone: 'error' })
    }
    setBusyKey(null)
  }

  const ram = hardware?.memory.totalBytes || 0
  const vram = Number(primaryGpu(hardware)?.vramTotalBytes) || 0

  const speedVerdict = (entry: CuratedModel | null | undefined, sizeBytes: number): string => {
    if (entry) {
      const level = fitLevel(entry, ram, false, vram)
      if (level === 'no') return t('Too big here')
      const feel = speedFeel(estimateWordsPerSecond(entry, { ramBytes: ram, vramBytes: vram, mobile: false }))
      const word = feel === 'blazing' || feel === 'comfy' ? t('Fast')
        : feel === 'steady' ? t('Runs well')
          : feel === 'slow' ? t('Slow')
            : ''
      return [word, formatBytes(sizeBytes)].filter(Boolean).join(' · ')
    }
    return formatBytes(sizeBytes)
  }

  const fitVerdict = (entry: CuratedModel): string => {
    const level = fitLevel(entry, ram, false, vram)
    const word = level === 'great' ? t('Runs great')
      : level === 'good' ? t('Runs well')
        : level === 'tight' ? t('A tight fit')
          : level === 'no' ? t('Too big here')
            : ''
    return [word, formatBytes(entry.sizeBytes)].filter(Boolean).join(' · ')
  }

  const jobStatusLine = (job: ModelJob): string => (job.state === 'failed'
    ? job.error || t('This download stopped.')
    : job.state === 'paused'
      ? `${t('Paused')} · ${job.percent}%`
      : job.items.some((item) => item.status === 'downloading')
        ? `${job.percent}%${job.speed > 0 ? ` · ${formatBytes(job.speed)}/s` : ''}`
        : t('Waiting to start'))

  const paramsLabelOf = (text: string): string => {
    const match = text.match(/(\d+(?:\.\d+)?)\s*(B|M)(?![a-z])/i)
    if (!match) return ''
    const num = Number(match[1])
    return Number.isFinite(num) ? `${String(num).replace(/\.0$/, '')}${match[2].toUpperCase()}` : ''
  }

  interface DetailData {
    name: string
    persona: string
    voice: string | null
    tag?: string
    chips: string[]
    sized: { sizeBytes: number; minRamGb: number } | null
    record: ModelRecord | null
    repoId?: string
    files: Array<{ filename: string }>
    job: ModelJob | null
    running: boolean
    blocked: boolean
    isCloud: boolean
  }

  const resolveDetail = (ref: DetailRef): DetailData | null => {
    if (ref.kind === 'cloud') {
      const params = paramsLabelOf(CLOUD_MODEL_LABEL)
      return {
        name: CLOUD_MODEL_LABEL,
        persona: 'cloud',
        voice: voiceFor('cloud'),
        chips: [params, t('Online'), t('No download')].filter(Boolean),
        sized: null,
        record: null,
        files: [],
        job: null,
        running: cloudOn,
        blocked: false,
        isCloud: true,
      }
    }

    let entry: CuratedModel | null = null
    let record: ModelRecord | null = null
    let name = ''
    let persona = ''
    let repoId: string | undefined
    let files: Array<{ filename: string }> = []
    let sizeBytes = 0
    let paramsLabel = ''
    let searchMeta = ''

    if (ref.kind === 'entry') {
      entry = [LAYLA_ENTRY, ...CURATED_MODELS].find((model) => model.id === ref.entryId) || null
      if (!entry) return null
      repoId = entry.repoId
      files = entry.files
      sizeBytes = entry.sizeBytes
      paramsLabel = paramsLabelOf(entry.id) || paramsLabelOf(entry.name)
      record = recordForRepo(entry.repoId, entry.files.map((file) => file.filename))
    } else if (ref.kind === 'record') {
      record = records.find((item) => item.path === ref.path) || null
      if (!record) return null
      entry = curatedOf(record) || null
      repoId = entry?.repoId
      files = entry?.files || [record]
      sizeBytes = installed.find((item) => item.record.path === record!.path)?.sizeBytes || record.sizeBytes
      paramsLabel = paramsLabelOf(record.filename)
    } else if (ref.kind === 'search') {
      const item = ref.item
      entry = [LAYLA_ENTRY, ...CURATED_MODELS].find((model) => model.repoId.toLowerCase() === item.id.toLowerCase()) || null
      repoId = item.id
      files = entry?.files || []
      record = recordForRepo(item.id)
      if (entry) sizeBytes = entry.sizeBytes
      else if (record) sizeBytes = record.sizeBytes
      else if (item.parameters) sizeBytes = Math.round(item.parameters * 0.62e9)
      paramsLabel = item.parameters
        ? `${(item.parameters / 1e9).toFixed(1).replace(/\.0$/, '')}B`
        : paramsLabelOf(item.name)
      searchMeta = `${item.author} · ${item.downloads.toLocaleString()} ${t('downloads')}`
    } else {
      const job0 = jobs.find((job) => job.key === ref.jobKey)
      repoId = job0?.repoId || (ref.jobKey.startsWith('repo:') ? ref.jobKey.slice(5) : undefined)
      entry = repoId
        ? [LAYLA_ENTRY, ...CURATED_MODELS].find((model) => model.repoId.toLowerCase() === repoId!.toLowerCase()) || null
        : null
      files = entry?.files || (job0 ? job0.items.map((item) => ({ filename: item.filename })) : [])
      record = repoId ? recordForRepo(repoId, files.map((file) => file.filename)) : null
      if (entry) sizeBytes = entry.sizeBytes
      else if (record) sizeBytes = record.sizeBytes
      else if (job0?.total) sizeBytes = job0.total
      const main = job0?.items.find((item) => !/mmproj/i.test(item.filename)) || job0?.items[0]
      if (main) paramsLabel = paramsLabelOf(main.filename)
      name = entry?.name || (main ? modelDisplayName(main.filename) : '')
    }

    if (!name) name = entry?.name || (record ? modelDisplayName(record) : t('Model'))
    persona = entry ? personaOf(entry.id) : record ? record.filename : name
    const job = jobFor(repoId, files.length > 0 ? files : record ? [record] : []) || null
    const sized = sizeBytes > 0
      ? {
          sizeBytes,
          minRamGb: entry?.minRamGb || Math.max(1, Math.ceil((sizeBytes / 1024 ** 3) * 1.6)),
        }
      : null
    const chips = [
      paramsLabel,
      sized ? `${entry && ref.kind === 'search' && !record ? '~' : ''}${formatBytes(sized.sizeBytes)}` : '',
      entry ? tf('Needs about {size}', { size: `${entry.minRamGb} GB` }) : '',
      searchMeta,
    ].filter(Boolean)
    return {
      name,
      persona,
      voice: entry ? voiceFor(entry.id) : null,
      tag: entry && suggested?.id === entry.id ? t('Best for your device') : undefined,
      chips,
      sized,
      record,
      repoId,
      files,
      job,
      running: record ? isRunningRecord(record) : false,
      blocked: sized ? fitLevel(sized, ram, false, vram) === 'no' : false,
      isCloud: false,
    }
  }

  const detailCard = (data: DetailData): ReactNode => {
    const { sized } = data
    const level = sized && ram ? fitLevel(sized, ram, false, vram) : 'unknown'
    const wps = sized ? estimateWordsPerSecond(sized, { ramBytes: ram, vramBytes: vram, mobile: false }) : 0
    const feel = speedFeel(wps)
    const footprint = sized && ram ? Math.min(100, (sized.minRamGb * 1024 ** 3 / ram) * 100) : 0
    const fitText = level === 'great' ? t('Runs great here')
      : level === 'good' ? t('Runs well here')
        : level === 'tight' ? t('A tight fit')
          : level === 'no' ? t('Too big here')
            : ''

    let action: ReactNode
    if (data.job) {
      const jobBusy = busyKey === `job:${data.job.key}`
      action = (
        <div className="mm-detail__job">
          <span className="mm-detail__jobline" dir="auto">{jobStatusLine(data.job)}</span>
          <span className="mm-progress mm-progress--lg" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={data.job.percent}>
            <i style={{ width: `${data.job.percent}%` }} />
          </span>
          <span className="mm-detail__jobbtns">
            {data.job.state === 'live' && (
              <button type="button" className="mm-btn" disabled={jobBusy} onClick={() => { void actOnJob(data.job!, 'pause') }}>
                <Pause size={14} aria-hidden="true" /> {t('Pause')}
              </button>
            )}
            {(data.job.state === 'paused' || data.job.state === 'failed') && (
              <button type="button" className="mm-btn mm-btn--primary" disabled={jobBusy} onClick={() => { void actOnJob(data.job!, 'resume') }}>
                {jobBusy ? <Loader2 size={14} className="spin" aria-hidden="true" /> : <RefreshCw size={14} aria-hidden="true" />} {t('Try again')}
              </button>
            )}
            <button type="button" className="mm-btn" disabled={jobBusy} onClick={() => { void actOnJob(data.job!, 'cancel') }}>
              <X size={14} aria-hidden="true" /> {t('Stop and remove')}
            </button>
          </span>
        </div>
      )
    } else if (data.running) {
      action = (
        <button type="button" className="mm-detail__action mm-btn is-running" disabled>
          <Check size={16} aria-hidden="true" /> {t('Running now')}
        </button>
      )
    } else if (data.isCloud) {
      const starting = busyKey === 'cloud'
      action = (
        <button type="button" className="mm-detail__action mm-getbtn" disabled={starting || Boolean(busyKey)} onClick={() => { void runCloud() }}>
          <span className="mm-getbtn__mascot" aria-hidden="true"><Persona id={data.persona} size={42} /></span>
          <span className="mm-getbtn__label">{starting ? t('Starting…') : t('Run')}</span>
          <span className="mm-getbtn__go" aria-hidden="true">
            {starting ? <Loader2 size={17} className="spin" /> : <Play size={17} />}
          </span>
        </button>
      )
    } else if (data.record) {
      const starting = busyKey === data.record.path
      action = (
        <button type="button" className="mm-detail__action mm-getbtn" disabled={starting || Boolean(busyKey)} onClick={() => { void runRecord(data.record!) }}>
          <span className="mm-getbtn__mascot" aria-hidden="true"><Persona id={data.persona} size={42} /></span>
          <span className="mm-getbtn__label">{starting ? t('Starting…') : t('Run')}</span>
          <span className="mm-getbtn__go" aria-hidden="true">
            {starting ? <Loader2 size={17} className="spin" /> : <Play size={17} />}
          </span>
        </button>
      )
    } else if (data.blocked) {
      action = (
        <button type="button" className="mm-detail__action mm-btn" disabled>
          {t('Too big here')}
        </button>
      )
    } else {
      const repoId = data.repoId || ''
      const starting = busyKey === `dl:${repoId}`
      action = (
        <button
          type="button"
          className="mm-detail__action mm-getbtn"
          disabled={!online || starting || Boolean(busyKey)}
          onClick={() => { void startDownload(repoId, data.files) }}
        >
          <span className="mm-getbtn__mascot" aria-hidden="true"><Persona id={data.persona} size={42} /></span>
          <span className="mm-getbtn__label">{starting ? t('Starting…') : t('Download')}</span>
          {sized && !starting && (
            <span className="mm-getbtn__size mono">{formatBytes(sized.sizeBytes)}</span>
          )}
          <span className="mm-getbtn__go" aria-hidden="true">
            {starting ? <Loader2 size={17} className="spin" /> : <ArrowDown size={17} />}
          </span>
        </button>
      )
    }

    return (
      <div className="mm-detail">
        <Persona id={data.persona} size={88} />
        <h3 className="mm-detail__name" dir="auto">{data.name}</h3>
        {data.tag && <span className="mm-tag">{data.tag}</span>}
        {data.voice && <p className="mm-detail__voice">{data.voice}</p>}
        {data.chips.length > 0 && (
          <div className="mm-chips">
            {data.chips.map((chip) => <span className="mm-chip" key={chip}>{chip}</span>)}
          </div>
        )}
        {sized && ram > 0 && (
          <div className="mm-bench">
            <div className="mm-bench__title">{t('On your device')}</div>
            <div className="mm-bench__row">
              <span className="mm-bench__label">{t('Speed')}</span>
              <span className="mm-bench__val">
                {feel === 'none'
                  ? <span className="mm-bench__bad">{t('Too big here')}</span>
                  : `${feel === 'blazing' || feel === 'comfy' ? t('Fast') : feel === 'steady' ? t('Runs well') : t('Slow')} · ${tf('About {n} words a second', { n: wps >= 10 ? Math.round(wps) : wps.toFixed(1).replace(/\.0$/, '') })}`}
              </span>
            </div>
            <div className="mm-bench__row">
              <span className="mm-bench__label">{t('Memory')}</span>
              <span className={cn('mm-gauge', level === 'tight' && 'is-tight', level === 'no' && 'is-no')}>
                <i style={{ width: `${footprint}%` }} />
              </span>
              <span className="mm-bench__meta">
                {tf('Uses {used} of {total}', { used: formatBytes(sized.minRamGb * 1024 ** 3), total: formatBytes(ram) })}
              </span>
            </div>
            {fitText && (
              <div className="mm-bench__row">
                <span className="mm-bench__label">{t('Fit')}</span>
                <span className={cn('mm-bench__val', level === 'no' && 'mm-bench__bad')}>{fitText}</span>
              </div>
            )}
          </div>
        )}
        {action}
      </div>
    )
  }

  const progressRow = (job: ModelJob): ReactNode => {
    const busy = busyKey === `job:${job.key}`
    const entry = job.repoId
      ? [LAYLA_ENTRY, ...CURATED_MODELS].find((model) => model.repoId.toLowerCase() === job.repoId!.toLowerCase())
      : undefined
    const main = job.items.find((item) => !/mmproj/i.test(item.filename)) || job.items[0]
    const name = entry?.name || (main ? modelDisplayName(main.filename) : t('Model'))
    return (
      <div className="mm-row" key={job.key}>
        <button
          type="button"
          className="mm-row__main"
          aria-label={name}
          onClick={() => setDetail({ kind: 'job', jobKey: job.key })}
        >
          <Persona id={entry ? personaOf(entry.id) : main ? main.filename : 'cloud'} size={44} />
          <span className="mm-row__id">
            <span className="mm-row__name" dir="auto">{name}</span>
            <span className="mm-row__sub" dir="auto">{jobStatusLine(job)}</span>
            <span className="mm-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={job.percent}>
              <i style={{ width: `${job.percent}%` }} />
            </span>
          </span>
        </button>
        <span className="mm-row__controls">
          {job.state === 'live' && (
            <button type="button" className="mm-iconbtn" aria-label={t('Pause this download')} title={t('Pause this download')} disabled={busy} onClick={() => { void actOnJob(job, 'pause') }}><Pause size={14} /></button>
          )}
          {(job.state === 'paused' || job.state === 'failed') && (
            <button type="button" className="mm-iconbtn" aria-label={t('Try again')} title={t('Try again')} disabled={busy} onClick={() => { void actOnJob(job, 'resume') }}>
              {busy ? <Loader2 size={14} className="spin" aria-hidden="true" /> : <RefreshCw size={14} />}
            </button>
          )}
          <button type="button" className="mm-iconbtn" aria-label={t('Stop and remove')} title={t('Stop and remove')} disabled={busy} onClick={() => { void actOnJob(job, 'cancel') }}><X size={14} /></button>
        </span>
      </div>
    )
  }

  const readyRow = (opts: {
    name: string
    persona: string
    verdict: string
    running: boolean
    busy?: boolean
    onRun: () => void
  }): ReactNode => (
    <button
      type="button"
      className={cn('mm-row mm-row--ready', opts.running && 'is-running')}
      aria-current={opts.running || undefined}
      aria-busy={opts.busy || undefined}
      onClick={opts.onRun}
    >
      <Persona id={opts.persona} size={44} />
      <span className="mm-row__id">
        <span className="mm-row__name" dir="auto">{opts.name}</span>
        <span className="mm-row__sub">{opts.busy ? t('Starting…') : opts.running ? t('Running now') : opts.verdict}</span>
      </span>
      <span className="mm-row__act" aria-hidden="true">
        {opts.busy
          ? <Loader2 size={16} className="spin" />
          : opts.running ? <Check size={17} strokeWidth={2.4} /> : <Play size={15} />}
      </span>
    </button>
  )

  const downloadRow = (opts: {
    rowKey: string
    name: string
    persona: string
    verdict: string
    tag?: string
    blocked?: boolean
    onOpen: () => void
  }): ReactNode => (
    <button
      key={opts.rowKey}
      type="button"
      className="mm-row mm-row--ready"
      aria-label={opts.name}
      onClick={opts.onOpen}
    >
      <Persona id={opts.persona} size={44} />
      <span className="mm-row__id">
        <span className="mm-row__nameline">
          <span className="mm-row__name" dir="auto">{opts.name}</span>
          {opts.tag && <span className="mm-tag">{opts.tag}</span>}
        </span>
        <span className="mm-row__sub">{opts.verdict}</span>
      </span>
      <span className="mm-row__act" aria-hidden="true" style={opts.blocked ? { opacity: 0.35 } : undefined}>
        <ArrowDown size={16} />
      </span>
    </button>
  )

  const suggested = ram ? recommendedModel(ram, false) : null
  const shelf: CuratedModel[] = [LAYLA_ENTRY, ...CURATED_MODELS].filter(
    (entry) => !entry.serverOnly && entry.files.length > 0 && !downloadedEntry(entry) && !jobFor(entry.repoId, entry.files),
  )
  const shelfMain = shelf.filter((entry) => !entry.frontier)
  const shelfFrontier = shelf.filter((entry) => entry.frontier)

  const activeLabel = cloudOn
    ? CLOUD_MODEL_LABEL
    : active?.model?.label
      ? modelDisplayName(active.model.label)
      : settings.model.lastModelPath
        ? modelDisplayName(settings.model.lastModelPath)
        : t('Choose a model')
  const badge = hasLiveJob
    ? `${livePercent}%`
    : cloudOn
      ? t('Cloud')
      : t('On device')

  const detailData = detail ? resolveDetail(detail) : null

  if (isMobileApp) return null

  return (
    <div className="model-manager-wrap" ref={wrapRef}>
      <button
        type="button"
        className="composer-model-btn"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t('Choose a model')}
        title={`${t('Choose a model')} · ${activeLabel}`}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="composer-model-name" dir="auto">{activeLabel}</span>
        <span className="mm-badge">{badge}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>

      {open && (
        <div
          className="mm-backdrop"
          onClick={(event) => { if (event.target === event.currentTarget) closePanel() }}
        >
          <div className="model-manager model-manager--centered" role="dialog" aria-modal="true" aria-label={t('Models')}>
          {detailData ? (
            <>
              <div className="mm-detail-head">
                <button type="button" className="mm-backbtn" onClick={() => setDetail(null)}>
                  <ArrowLeft size={16} aria-hidden="true" /> {t('Back')}
                </button>
                <button type="button" className="mm-iconbtn" aria-label={t('Close')} onClick={() => closePanel()}><X size={16} /></button>
              </div>
              <div className="mm-scroll">{detailCard(detailData)}</div>
            </>
          ) : (
            <>
            <div className="mm-searchbar">
              <label className="mm-search">
                <Search size={15} aria-hidden="true" />
                <input
                  ref={searchRef}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={t('Search models')}
                  aria-label={t('Search models')}
                />
              </label>
              <button type="button" className="mm-iconbtn" aria-label={t('Close')} onClick={() => closePanel()}><X size={16} /></button>
            </div>

            <div className="mm-scroll">
              {jobs.length > 0 && (
                <>
                  <h3 className="mm-group">{t('Downloading')}</h3>
                  {jobs.map(progressRow)}
                </>
              )}

              {query.trim().length >= 2 ? (
                <>
                  {searching && <p className="mm-empty"><Loader2 size={14} className="spin" aria-hidden="true" /> {t('Searching…')}</p>}
                  {searchError && <p className="mm-empty mm-empty--error">{searchError}</p>}
                  {!searching && !searchError && searchItems.length === 0 && <p className="mm-empty">{t('No models match this search.')}</p>}
                  {searchItems.map((item) => {
                    if (jobFor(item.id)) return null
                    const record = recordForRepo(item.id)
                    if (record) {
                      const entry = curatedOf(record)
                      return (
                        <span key={item.id} className="mm-rowhost">
                          {readyRow({
                            name: modelDisplayName(record),
                            persona: entry ? personaOf(entry.id) : record.filename,
                            verdict: speedVerdict(entry, record.sizeBytes),
                            running: isRunningRecord(record),
                            busy: busyKey === record.path,
                            onRun: () => setDetail({ kind: 'record', path: record.path }),
                          })}
                        </span>
                      )
                    }
                    const entry = [LAYLA_ENTRY, ...CURATED_MODELS]
                      .find((model) => model.repoId.toLowerCase() === item.id.toLowerCase())
                    return downloadRow({
                      rowKey: item.id,
                      name: item.name,
                      persona: entry ? personaOf(entry.id) : item.name,
                      verdict: item.parameters
                        ? `${(item.parameters / 1e9).toFixed(1).replace(/\.0$/, '')}B · Hugging Face`
                        : 'Hugging Face',
                      onOpen: () => setDetail({ kind: 'search', item }),
                    })
                  })}
                </>
              ) : (
                <>
                  <h3 className="mm-group">{t('Ready to use')}</h3>
                  {cloudAvailable() && readyRow({
                    name: CLOUD_MODEL_LABEL,
                    persona: 'cloud',
                    verdict: t('Bigger brain · Online'),
                    running: cloudOn,
                    busy: busyKey === 'cloud',
                    onRun: () => setDetail({ kind: 'cloud' }),
                  })}
                  {installed.map(({ record, sizeBytes }) => {
                    if (jobFor(undefined, [record])) return null
                    const entry = curatedOf(record)
                    return (
                      <span key={record.path} className="mm-rowhost">
                        {readyRow({
                          name: modelDisplayName(record),
                          persona: entry ? personaOf(entry.id) : record.filename,
                          verdict: speedVerdict(entry, sizeBytes),
                          running: isRunningRecord(record),
                          busy: busyKey === record.path,
                          onRun: () => setDetail({ kind: 'record', path: record.path }),
                        })}
                      </span>
                    )
                  })}
                  {installed.length === 0 && !cloudAvailable() && (
                    <p className="mm-empty">{t('No models on this device yet.')}</p>
                  )}

                  <h3 className="mm-group">{t('Available models')}</h3>
                  {suggested && !downloadedEntry(suggested) && !jobFor(suggested.repoId, suggested.files) &&
                    downloadRow({
                      rowKey: suggested.id,
                      name: suggested.name,
                      persona: personaOf(suggested.id),
                      verdict: fitVerdict(suggested),
                      tag: t('Best for your device'),
                      blocked: fitLevel(suggested, ram, false, vram) === 'no',
                      onOpen: () => setDetail({ kind: 'entry', entryId: suggested.id }),
                    })}
                  {shelfMain.filter((entry) => entry.id !== suggested?.id).map((entry) => downloadRow({
                    rowKey: entry.id,
                    name: entry.name,
                    persona: personaOf(entry.id),
                    verdict: fitVerdict(entry),
                    blocked: fitLevel(entry, ram, false, vram) === 'no',
                    onOpen: () => setDetail({ kind: 'entry', entryId: entry.id }),
                  }))}
                  {shelfFrontier.length > 0 && (
                    <>
                      <h3 className="mm-group">{t('Frontier Models')}</h3>
                      {shelfFrontier.map((entry) => downloadRow({
                        rowKey: entry.id,
                        name: entry.name,
                        persona: personaOf(entry.id),
                        verdict: fitVerdict(entry),
                        tag: t('Frontier'),
                        blocked: fitLevel(entry, ram, false, vram) === 'no',
                        onOpen: () => setDetail({ kind: 'entry', entryId: entry.id }),
                      }))}
                    </>
                  )}
                  {shelf.length === 0 && (
                    <p className="mm-empty">{t('Everything in the catalog is already here.')}</p>
                  )}
                </>
              )}
            </div>

            {!online && <p className="mm-offline">{t('Offline')}</p>}
            </>
          )}
          </div>
        </div>
      )}
    </div>
  )
}
