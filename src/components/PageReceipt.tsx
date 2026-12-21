// LOCY — this app was made by Abalayla (Ammar)
import { useEffect, useState } from 'react'
import { BookOpenText, ChevronLeft, ChevronRight, X } from 'lucide-react'
import { bridge } from '@/lib/bridge'
import { t } from '@/lib/i18n'

export function PageReceipt({
  sourceIds, sourceId: preferredSourceId, page: firstPage, words, onClose,
}: {
  sourceIds: string[]
  sourceId?: string
  page: number
  words: string[]
  onClose: () => void
}) {
  const [page, setPage] = useState(firstPage)
  const [text, setText] = useState('')
  const [sourceName, setSourceName] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    ;(async () => {
      const candidates = [...new Set([preferredSourceId, ...sourceIds].filter(Boolean) as string[])]
      const wantedWords = words.map((word) => word.toLowerCase()).filter(Boolean)
      let best: { sourceId: string; text: string; score: number } | null = null
      for (const candidateId of candidates) {
        try {
          const found = await bridge.sources.getPage(candidateId, page)
          const foundText = String(found?.text || '')
          if (found && foundText.trim().length >= 20) {
            const lower = foundText.toLowerCase()
            const score = wantedWords.filter((word) => lower.includes(word)).length
            if (!best || score > best.score) best = { sourceId: candidateId, text: foundText, score }
            if (candidateId === preferredSourceId && score >= Math.max(1, wantedWords.length)) break
          }
        } catch {  }
      }
      if (cancelled) return
      if (best) {
        setText(best.text)
        setLoading(false)
        try {
          const record = await bridge.sources.get(best.sourceId) as { meta?: { name?: string }; name?: string } | null
          if (!cancelled) setSourceName(record?.meta?.name || record?.name || '')
        } catch {  }
      } else { setText(''); setLoading(false) }
    })()
    return () => { cancelled = true }
  }, [sourceIds, page, preferredSourceId, words])

  const wanted = words.map((word) => word.toLowerCase())
  const threshold = wanted.length >= 2 ? 2 : 1
  const lines = text.split(/\r?\n/)

  return (
    <div className="page-receipt-backdrop" role="presentation" onClick={onClose}>
      <div className="page-receipt" role="dialog" aria-modal="true" aria-label={`${t('Page')} ${page}`} onClick={(event) => event.stopPropagation()}>
        <div className="page-receipt__head">
          <BookOpenText size={17} aria-hidden="true" />
          <span className="page-receipt__title">
            {t('Page')} {page}
            {sourceName && <span className="page-receipt__source"> — {sourceName}</span>}
          </span>
          <span className="page-receipt__chip">{t('From your book')}</span>
          <span className="page-receipt__nav">
            <button type="button" className="page-receipt__navbtn" aria-label={t('Previous page')} disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
              <ChevronLeft size={16} />
            </button>
            <button type="button" className="page-receipt__navbtn" aria-label={t('Next page')} onClick={() => setPage((p) => p + 1)}>
              <ChevronRight size={16} />
            </button>
          </span>
          <button type="button" className="page-receipt__close" aria-label={t('Close')} onClick={onClose}>
            <X size={17} />
          </button>
        </div>
        <div className="page-receipt__body">
          {loading
            ? <p className="faint">{t('Reading')}</p>
            : !text.trim()
              ? <p className="faint">{t('No readable text on this page')}</p>
              : lines.map((line, index) => {
                  const lower = line.toLowerCase()
                  const hits = wanted.filter((word) => lower.includes(word)).length
                  const highlight = wanted.length > 0 && hits >= threshold && line.trim().length > 0
                  return (
                    <p key={index} className={highlight ? 'page-receipt__line page-receipt__line--hit' : 'page-receipt__line'} dir="auto">
                      {line || ' '}
                    </p>
                  )
                })}
        </div>
        {wanted.length > 0 && text.trim() && (
          <div className="page-receipt__foot">{t('Highlighted lines support this claim')}</div>
        )}
      </div>
    </div>
  )
}
