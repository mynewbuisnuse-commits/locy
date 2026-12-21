// LOCY — this app was made by Abalayla (Ammar)
import { useState } from 'react'
import { Loader2, ScanText } from 'lucide-react'
import type { SourceMeta, SourcePage, SourceRecord } from '@/types'
import { bridge } from '@/lib/bridge'
import { t, tf } from '@/lib/i18n'
import { cn, errorMessage } from '@/lib/utils'
import { Button, Modal } from '@/components/ui'

type OcrProgress = { id: string; done: number; total: number; error?: string }
type Toast = (payload: { title: string; description?: string; tone?: 'info' | 'success' | 'warning' | 'error' }) => void

export async function runSourceOcr(
  meta: SourceMeta,
  setOcr: (value: OcrProgress | null) => void,
  onRecord: (record: SourceRecord) => void,
  onDone: () => void,
  toast: Toast,
) {
  try {
    setOcr({ id: meta.id, done: 0, total: meta.pageCount })
    const result = await bridge.sources.ocr(meta.id)
    const remaining = result.pagesToProcess ?? 0
    if (!result.processed) {
      const detail = result.failed?.[0]?.error || t('No text on this page yet.')
      toast({ title: t('Could not read the scanned pages'), description: detail, tone: 'error' })
    } else if (remaining > 0 || result.failed?.length) {
      toast({
        title: t('Some pages still need reading'),
        description: `${tf('{done} pages read', { done: result.processed })} · ${remaining || result.failed.length} ${t('pages need reading')}`,
        tone: 'warning',
      })
    } else {
      toast({
        title: t('Locy finished reading the pages'),
        description: tf('{done} pages read', { done: result.processed }),
        tone: 'success',
      })
    }
    const record = await bridge.sources.get(meta.id, { withChunks: false })
    if (record) onRecord(record)
    onDone()
  } catch (error) {
    toast({ title: t('Could not read the scanned pages'), description: errorMessage(error), tone: 'error' })
  } finally {
    setOcr(null)
  }
}

export function SourceDetails({
  record, ocr, onClose, onReadScanned, onSaved,
}: {
  record: SourceRecord
  ocr: OcrProgress | null
  onClose: () => void
  onReadScanned: (meta: SourceMeta) => void
  onSaved: (record: SourceRecord) => void
}) {
  const [editing, setEditing] = useState<{ page: number; text: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const pages = (record.pages || []) as Array<SourcePage & { headings?: string[]; ocrModel?: string }>
  const needsOcr = pages.filter((page) => page.needsOcr)
  const working = ocr?.id === record.meta.id

  const savePage = async () => {
    if (!editing) return
    setSaving(true)
    setError(null)
    try {
      await bridge.sources.updatePage({ id: record.meta.id, pageNumber: editing.page, text: editing.text })
      const next = await bridge.sources.get(record.meta.id, { withChunks: false })
      if (next) onSaved(next)
      setEditing(null)
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal open onClose={onClose} title={<span className="source-detail__title" title={record.meta.name}>{record.meta.name}</span>} description={tf('{count} pages · {chunks} chunks', { count: record.meta.pageCount, chunks: record.meta.chunkCount })} width={640}>
      <div className="source-detail source-detail--modal">
        {needsOcr.length > 0 && (
          <div className="source-detail__ocr">
            <span className="faint">{tf('{count} pages need reading', { count: needsOcr.length })}</span>
            <Button size="sm" variant="primary" onClick={() => onReadScanned(record.meta)} disabled={Boolean(ocr)} title={working && ocr?.error ? ocr.error : undefined}>
              {working ? <Loader2 size={13} className="spin" /> : <ScanText size={13} />}
              {working ? tf('Reading {name} · {done}/{total}', { name: record.meta.name, done: ocr?.done || 0, total: ocr?.total || 0 }) : t('Read scanned pages')}
            </Button>
          </div>
        )}
        {error && <p className="source-detail__error">{error}</p>}
        {Array.isArray(record.toc) && record.toc.length > 0 && (
          <div className="source-detail__toc">
            <h4>{t('Contents')}</h4>
            <ul>
              {record.toc.map((entry) => {
                const label = String(entry.label || '').trim()
                const description = String(entry.description || '').trim()
                const showLabel = Boolean(label) && label.toLowerCase() !== String(entry.title || '').trim().toLowerCase()
                const hint = [showLabel ? label : '', description].filter(Boolean).join(' · ')
                return (
                  <li key={`${entry.title}-${entry.startPage}`}>
                    <span className="source-detail__toc-head">
                      <span className="source-detail__toc-title">{entry.title}</span>
                      <span className="mono faint"> · {entry.startPage}–{entry.endPage}</span>
                    </span>
                    {description && (
                      <span className="source-detail__toc-desc" dir="auto" title={hint}>
                        {showLabel && <span className="source-detail__toc-label">{label} · </span>}
                        {description}
                      </span>
                    )}
                  </li>
                )
              })}
            </ul>
          </div>
        )}
        <div className="source-detail__pages">
          {pages.slice(0, 400).map((page) => (
            <div key={page.pageNumber} className={cn('source-page', page.needsOcr && 'is-ocr')}>
              <div className="source-page__head">
                <span className="mono">{t('Page')} {page.pageNumber}</span>
                {page.ocrModel && <span className="badge">{page.ocrModel}</span>}
                {page.needsOcr && <span className="badge badge--warning">{t('Needs review')}</span>}
                {page.reviewStatus === 'corrected' && <span className="badge">{t('Corrected')}</span>}
              </div>
              {Array.isArray(page.headings) && page.headings.length > 0 && (
                <p className="source-page__headings" dir="auto" title={page.headings.join(' · ')}>
                  {page.headings.filter(Boolean).slice(0, 2).join(' · ')}
                </p>
              )}
              {editing && editing.page === page.pageNumber ? (
                <div className="source-page__edit">
                  <textarea
                    value={editing.text}
                    onChange={(event) => setEditing({ page: page.pageNumber, text: event.target.value })}
                    rows={8}
                    dir="auto"
                  />
                  <div className="source-page__actions">
                    <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>{t('Cancel')}</Button>
                    <Button size="sm" variant="primary" onClick={savePage} disabled={saving}>{t('Save')}</Button>
                  </div>
                </div>
              ) : (
                <>
                  <p className="source-page__text" dir="auto">
                    {page.text ? page.text.slice(0, 1200) : <em className="faint">{t('No text on this page yet.')}</em>}
                  </p>
                  <button type="button" className="text-link" onClick={() => setEditing({ page: page.pageNumber, text: page.text })}>
                    {t('Edit text')}
                  </button>
                </>
              )}
            </div>
          ))}
        </div>
      </div>
    </Modal>
  )
}
