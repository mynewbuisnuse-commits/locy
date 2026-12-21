// LOCY — this app was made by Abalayla (Ammar)
import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, Folder, Loader2, Plus, X } from 'lucide-react'
import type { SourceMeta, SourceRecord } from '@/types'
import { bridge } from '@/lib/bridge'
import { t, tf } from '@/lib/i18n'
import { cn, errorMessage, useAppEvent } from '@/lib/utils'
import { useToast } from '@/state'
import { Spinner } from '@/components/ui'
import { SourceDetails, runSourceOcr } from '@/components/SourceDetails'

interface SourceChipProps {
  sourceIds: string[]
  onChangeIds: (ids: string[]) => void
}

export function SourceChip({ sourceIds, onChangeIds }: SourceChipProps) {
  const { toast } = useToast()
  const [sources, setSources] = useState<SourceMeta[] | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [detail, setDetail] = useState<SourceRecord | null>(null)
  const [ocr, setOcr] = useState<{ id: string; done: number; total: number; error?: string } | null>(null)
  const [doneFlash, setDoneFlash] = useState<{ id: string; done: number } | null>(null)
  const [lastRead, setLastRead] = useState<{ id: string; done: number } | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const ocrStartedRef = useRef<Set<string>>(new Set())

  const load = useCallback(() => {
    bridge.sources.list().then(setSources).catch(() => setSources([]))
  }, [])
  useEffect(() => { load() }, [load])
  useAppEvent('sources:changed', load)
  useAppEvent('sources:event', (payload) => {
    if (payload?.type !== 'ocr') return
    const id = String(payload.sourceId || '')
    if (payload.finishing) {
      const done = Number(payload.processed) || 0
      setOcr(null)
      if (done > 0) {
        setLastRead({ id, done })
        setDoneFlash({ id, done })
      }
      return
    }
    const error = typeof payload.error === 'string' && payload.error ? payload.error : undefined
    if (typeof payload.processed === 'number') {
      setOcr({ id, done: Number(payload.processed) || 0, total: Number(payload.total) || 0, error })
    } else if (error) {
      setOcr((current) => (current ? { ...current, error } : current))
    }
  })

  useEffect(() => {
    if (!doneFlash) return
    const timer = window.setTimeout(() => setDoneFlash(null), 2600)
    return () => window.clearTimeout(timer)
  }, [doneFlash])

  useEffect(() => {
    if (!open) return
    const onDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const attached = (sources || []).filter((meta) => sourceIds.includes(meta.id))
  const library = (sources || []).filter((meta) => !sourceIds.includes(meta.id) && meta.status !== 'processing')

  const addFile = async () => {
    setBusy(true)
    try {
      const result = await bridge.sources.pick()
      if (result.canceled) return
      const ok: string[] = []
      for (const entry of result.sources) {
        if (entry.ok && (entry.meta as SourceMeta)?.id) ok.push((entry.meta as SourceMeta).id)
        else if (!entry.ok) toast({ title: t('Could not read this source'), description: String(entry.error || ''), tone: 'error' })
      }
      if (ok.length) {
        onChangeIds([ok[0]])
        setOpen(false)
        const firstMeta = result.sources.find((entry) => entry.ok && (entry.meta as SourceMeta)?.id)?.meta as SourceMeta | undefined
        const description = result.sources.length > 1
          ? `${firstMeta?.name || ''} · ${tf('{count} files', { count: result.sources.length })}`
          : firstMeta?.name
        toast({ title: t('Source added to this session'), description, tone: 'success' })
      } else if (!result.sources.length) {
        toast({ title: t('Could not read this source'), tone: 'warning' })
      }
      load()
    } catch (error) {
      toast({ title: t('Could not add the source'), description: errorMessage(error), tone: 'error' })
    } finally {
      setBusy(false)
    }
  }

  const startReading = (meta: SourceMeta, count: number) => {
    if (ocrStartedRef.current.has(meta.id)) return
    ocrStartedRef.current.add(meta.id)
    setOcr({ id: meta.id, done: 0, total: count })
    toast({
      title: t('Reading the missing pages'),
      description: tf('{count} pages will be read in the background', { count }),
    })
    void bridge.sources.ocr(meta.id)
      .then((result) => {
        if (result?.canceled) return
        if (result?.failed?.length) {
          toast({
            title: t('This book could not be fully read'),
            description: tf('{count} pages are still unread', { count: result.failed.length }),
            tone: 'warning',
          })
        }
      })
      .catch((error) => {
        toast({ title: t('Could not read the scanned pages'), description: errorMessage(error), tone: 'error' })
      })
      .finally(() => {
        ocrStartedRef.current.delete(meta.id)
        load()
      })
  }

  const attach = (meta: SourceMeta) => {
    onChangeIds([meta.id])
    setOpen(false)
    toast({ title: t('Source added to this session'), description: meta.name, tone: 'success' })
    setBusy(true)
    bridge.sources.pagesNeedingOcr(meta.id)
      .then((missing) => {
        const count = Array.isArray(missing) ? missing.length : Number(missing) || 0
        if (count > 0) startReading(meta, count)
      })
      .catch(() => {
      })
      .finally(() => setBusy(false))
  }

  const detach = (meta: SourceMeta) => {
    onChangeIds(sourceIds.filter((id) => id !== meta.id))
    if (detail?.meta.id === meta.id) setDetail(null)
  }

  const inspect = async (meta: SourceMeta) => {
    setOpen(false)
    try {
      setDetail(await bridge.sources.get(meta.id, { withChunks: false }))
    } catch (error) {
      toast({ title: t('Could not open the source'), description: errorMessage(error), tone: 'error' })
    }
  }

  const readScanned = (meta: SourceMeta) => {
    void runSourceOcr(meta, setOcr, (record) => setDetail(record), load, toast)
  }

  const sourceName = (id: string) => (sources || []).find((meta) => meta.id === id)?.name || ''
  const readingLabel = (id: string, done: number, total: number) => {
    const name = sourceName(id)
    return name
      ? tf('Reading {name} · {done}/{total}', { name, done, total })
      : tf('Reading {done}/{total}', { done, total })
  }
  const label = attached.length === 0
    ? t('Sources')
    : attached[0].name.replace(/\.(pdf|txt|docx?|epub)$/i, '')
  const reading = ocr && attached.some((meta) => meta.id === ocr.id) ? ocr : null
  const justRead = doneFlash && attached.some((meta) => meta.id === doneFlash.id) ? doneFlash : null
  const shownLabel = reading
    ? readingLabel(reading.id, reading.done, reading.total)
    : justRead ? tf('Read {done} pages', { done: justRead.done }) : label
  const progressPct = ocr && ocr.total > 0 ? Math.min(100, Math.round((ocr.done / ocr.total) * 100)) : 0
  const rowMeta = (meta: SourceMeta) => {
    if (ocr?.id === meta.id) return readingLabel(meta.id, ocr.done, ocr.total)
    if (doneFlash?.id === meta.id) return tf('{name} · read {done} pages', { name: meta.name, done: doneFlash.done })
    if (lastRead?.id === meta.id) return tf('{name} · read {done} pages', { name: meta.name, done: lastRead.done })
    return tf('{count} pages', { count: meta.pageCount })
  }
  const name = attached.length === 1 ? attached[0].name : ''
  const fullLabel = name || label

  return (
    <div ref={rootRef} className={cn('source-chip', open && 'is-open')}>
      <button
        type="button"
        className="source-chip__btn"
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('Sources')}
        title={fullLabel}
      >
        {attached.length ? <Folder size={17} strokeWidth={1.7} aria-hidden="true" /> : <Plus size={17} strokeWidth={1.7} aria-hidden="true" />}
        <span className="source-chip__label" dir="auto">{shownLabel}</span>
        <span className="source-chip__caret" aria-hidden="true" />
      </button>

      {open && (
        <>
        <div className="source-pop-backdrop" onClick={() => setOpen(false)} />
        <div className="source-pop" role="menu" aria-label={t('Sources')}>
          {(ocr || doneFlash) && (
            <div className="source-pop__progress" role="status" title={ocr?.error || undefined}>
              {ocr ? <Loader2 size={14} className="spin" aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}
              <span className="source-pop__progress-label">
                {ocr ? readingLabel(ocr.id, ocr.done, ocr.total) : tf('Read {done} pages', { done: doneFlash?.done || 0 })}
              </span>
              <span className="source-pop__meter" aria-hidden="true">
                <span style={{ width: `${ocr ? progressPct : 100}%` }} />
              </span>
              {ocr?.error && <span className="source-pop__progress-error" dir="auto">{ocr.error}</span>}
            </div>
          )}
          <button type="button" className="source-pop__item source-pop__add" role="menuitem" onClick={addFile} disabled={busy}>
            {busy ? <Loader2 size={15} className="spin" /> : <Plus size={15} />}
            <span>{t('Add a source')}</span>
          </button>
          <p className="source-pop__hint">{t('Book setup needs internet: pages are sent to the cloud model for reading, then the book works searchable offline.')}</p>

          {attached.length > 0 && (
            <div className="source-pop__group">
              <span className="source-pop__head">{t('In this session')}</span>
              {attached.map((meta) => (
                <div className="source-pop__row" key={meta.id}>
                  <button type="button" className="source-pop__file" role="menuitem" onClick={() => { void inspect(meta) }}>
                    <Check size={14} className="source-pop__check" aria-hidden="true" />
                    <span className="source-pop__name" dir="auto" title={meta.name}>{meta.name}</span>
                    <span className="source-pop__meta">{rowMeta(meta)}</span>
                  </button>
                  <button
                    type="button"
                    className="source-pop__remove"
                    aria-label={t('Remove source')}
                    title={t('Remove source')}
                    onClick={() => detach(meta)}
                  >
                    <X size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}

          {library.length > 0 && (
            <div className="source-pop__group">
              <span className="source-pop__head">{t('Your saved sources')}</span>
              {library.slice(0, 8).map((meta) => (
                <div className="source-pop__row" key={meta.id}>
                  <button type="button" className="source-pop__file" role="menuitem" onClick={() => { void attach(meta) }} disabled={meta.status !== 'ready' || busy} title={t('Add to session')}>
                    <Plus size={14} className="source-pop__icon" aria-hidden="true" />
                    <span className="source-pop__name" dir="auto" title={meta.name}>{meta.name}</span>
                    <span className="source-pop__meta">{rowMeta(meta)}</span>
                  </button>
                </div>
              ))}
            </div>
          )}

          {sources === null && <div className="source-pop__loading"><Spinner size={15} /></div>}
          {sources !== null && attached.length === 0 && library.length === 0 && (
            <p className="source-pop__hint">{t('Add a PDF or text file and Locy will read it with you.')}</p>
          )}
        </div>
        </>
      )}

      {detail && (
        <SourceDetails
          record={detail}
          ocr={ocr}
          onClose={() => setDetail(null)}
          onReadScanned={readScanned}
          onSaved={(record) => { setDetail(record); load() }}
        />
      )}
    </div>
  )
}

