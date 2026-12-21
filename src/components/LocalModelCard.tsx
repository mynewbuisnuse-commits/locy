// LOCY — this app was made by Abalayla (Ammar)
import { useEffect, useState } from 'react'
import { ProgressBar } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { t, tf } from '@/lib/i18n'
import { downloadLocyModel, LOCY_MODEL_BYTES, runLocalModel } from '@/lib/models'
import { errorMessage } from '@/lib/utils'
import { useApp, useDownloads, useRuntime, useToast } from '@/state'

const MODEL_FILE = /layla-llm-silver|mmproj-LFM3/i
const LIVE = ['queued', 'downloading', 'interrupted', 'paused', 'retrying']

function useLocyModelDownload() {
  const { items } = useDownloads()
  const mine = items.filter((item) => MODEL_FILE.test(item.filename))
  const live = mine.filter((item) => LIVE.includes(item.status))
  const received = mine.reduce((sum, item) => sum + (item.receivedBytes || 0), 0)
  const total = mine.reduce((sum, item) => sum + (item.totalBytes || 0), 0) || LOCY_MODEL_BYTES
  return { live, received, total, percent: total > 0 ? Math.min(100, Math.round((received / total) * 100)) : 0 }
}

export function LocalModelCard() {
  const { toast } = useToast()
  const { updateSettings } = useApp()
  const { refresh } = useRuntime()
  const { live, received, total, percent } = useLocyModelDownload()
  const { items } = useDownloads()
  const [installedPath, setInstalledPath] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const finishedCount = items.filter((item) => MODEL_FILE.test(item.filename) && item.status === 'completed').length

  useEffect(() => {
    if (live.length > 0) return undefined
    let alive = true
    let timer = 0
    const check = () => {
      bridge.models.list()
        .then((result) => {
          if (!alive) return
          const model = result.models.find((item) =>
            /layla-llm-silver/i.test(item.filename) && !item.projector && !item.incomplete)
          setInstalledPath(model?.path || null)
          if (model?.path) window.clearInterval(timer)
        })
        .catch(() => { if (alive) setInstalledPath(null) })
    }
    check()
    timer = window.setInterval(check, 3000)
    return () => { alive = false; window.clearInterval(timer) }
  }, [live.length, finishedCount])

  const start = () => {
    toast({ title: t('Download started'), description: t('A notification shows the progress.'), tone: 'info' })
    downloadLocyModel().catch((error) => {
      toast({ title: t('The download could not start'), description: errorMessage(error), tone: 'error' })
    })
  }

  const useIt = async () => {
    if (!installedPath || busy) return
    setBusy(true)
    try {
      await runLocalModel(installedPath)
      await updateSettings({ model: { activeProviderId: 'llamacpp', activeModelId: installedPath, lastModelPath: installedPath } })
      await refresh(true)
      toast({ title: tf('{name} is running', { name: 'layla-llm' }), tone: 'success' })
    } catch (error) {
      toast({ title: t('That model could not be started'), description: errorMessage(error), tone: 'error' })
    }
    setBusy(false)
  }

  if (live.length > 0) {
    return (
      <div className="model-download model-download--live" role="status" aria-live="polite">
        <span className="model-download__label">{t('Downloading the local model')} · {percent}%</span>
        <ProgressBar value={received} max={total} label={t('Local model download')} />
        <small className="model-download__hint">{t('It keeps going in the background. A notification shows the progress.')}</small>
      </div>
    )
  }

  if (installedPath) {
    return (
      <div className="model-download">
        <button type="button" className="chat-empty__action chat-empty__action--primary" disabled={busy} onClick={() => { void useIt() }}>
          {tf('Use {name}', { name: 'layla-llm' })}
        </button>
        <small className="model-download__hint">{t('Downloaded')} · {t('On this device')}</small>
      </div>
    )
  }

  return (
    <div className="model-download">
      <button type="button" className="chat-empty__action chat-empty__action--primary" onClick={start}>
        {t('Download the local model')}
      </button>
      <small className="model-download__hint">{t('Downloaded once, about')} {(LOCY_MODEL_BYTES / 1024 ** 3).toFixed(1)} GB · {t('resumes if the connection drops')}</small>
    </div>
  )
}
