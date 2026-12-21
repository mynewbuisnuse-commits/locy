// LOCY — this app was made by Abalayla (Ammar)
import { useState } from 'react'
import { Cloud, Laptop, Loader2 } from 'lucide-react'
import { bridge, isMobileApp } from '@/lib/bridge'
import { CLOUD_PROVIDER_ID, cloudAvailable, cloudModel } from '@/lib/cloud'
import { t } from '@/lib/i18n'
import { downloadLocyModel } from '@/lib/models'
import { cn, errorMessage } from '@/lib/utils'
import { useApp, useDownloads, useRuntime, useToast } from '@/state'

export function LocalCloudSwitch({ className, labeled = false }: { className?: string; labeled?: boolean }) {
  const { settings, updateSettings } = useApp()
  const { refresh } = useRuntime()
  const { items } = useDownloads()
  const { toast } = useToast()
  const [busy, setBusy] = useState<'local' | 'cloud' | null>(null)
  const cloudOn = cloudAvailable() && settings.model.activeProviderId === CLOUD_PROVIDER_ID
  const canCloud = cloudAvailable()

  const promptModelDownload = () => {
    const running = items.find((item) => /layla-llm-silver|mmproj-LFM3/i.test(item.filename)
      && ['queued', 'downloading', 'interrupted', 'paused', 'retrying'].includes(item.status))
    if (running) {
      toast({ title: t('The local model is downloading'), description: t('A notification shows the progress. It will be ready when it finishes.'), tone: 'info' })
      return
    }
    toast({
      title: t('The local model is not downloaded yet'),
      description: t('Download it now? It is fetched once and stays on this device.'),
      action: {
        label: t('Download'),
        onClick: () => {
          toast({ title: t('Download started'), description: t('A notification shows the progress.'), tone: 'info' })
          downloadLocyModel().catch((error) => {
            toast({ title: t('The download could not start'), description: errorMessage(error), tone: 'error' })
          })
        },
      },
    })
  }

  const chooseLocal = async () => {
    if (!cloudOn || busy) return
    setBusy('local')
    try {
      let target = settings.model.lastModelPath || settings.model.activeModelId
      if (!target || target === cloudModel().id) {
        const list = await bridge.models.list()
        const model = list.models.find((item) => /layla-llm-silver/i.test(item.filename) && !item.projector && !item.incomplete)
          || list.models.find((item) => !item.projector && !item.incomplete)
        target = model?.path || null
      }
      if (!target) {
        if (isMobileApp) {
          promptModelDownload()
          return
        }
        throw new Error(t('No local model is ready.'))
      }
      await bridge.models.load({ path: target })
      await updateSettings({ model: { activeProviderId: 'llamacpp', activeModelId: target, lastModelPath: target } })
      await refresh(true)
    } catch (error) {
      toast({ title: t('That model could not be started'), description: errorMessage(error), tone: 'error' })
    } finally {
      setBusy(null)
    }
  }

  const chooseCloud = async () => {
    if (!canCloud || cloudOn || busy) return
    setBusy('cloud')
    try {
      await updateSettings({ model: { activeProviderId: CLOUD_PROVIDER_ID, activeModelId: cloudModel().id } })
      await refresh(true)
    } catch (error) {
      toast({ title: t('That model could not be started'), description: errorMessage(error), tone: 'error' })
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className={cn('mode-switch', labeled && 'mode-switch--labeled', className)} role="group" aria-label={t('Models')}>
      <button
        type="button"
        className={cn('mode-switch__btn', !cloudOn && 'is-active')}
        aria-label={t('Local')}
        title={t('Local')}
        aria-pressed={!cloudOn}
        disabled={Boolean(busy)}
        onClick={() => { void chooseLocal() }}
      >
        {busy === 'local' ? <Loader2 size={18} className="spin" aria-hidden="true" /> : <Laptop size={18} strokeWidth={1.8} aria-hidden="true" />}
        {labeled && (
          <span className="mode-switch__label">
            <strong>{t('This device')}</strong>
            <small>{t('Private')}</small>
          </span>
        )}
      </button>
      <button
        type="button"
        className={cn('mode-switch__btn', cloudOn && 'is-active')}
        aria-label={t('Cloud')}
        title={t('Cloud')}
        aria-pressed={cloudOn}
        disabled={!canCloud || Boolean(busy)}
        onClick={() => { void chooseCloud() }}
      >
        {busy === 'cloud' ? <Loader2 size={18} className="spin" aria-hidden="true" /> : <Cloud size={18} strokeWidth={1.8} aria-hidden="true" />}
        {labeled && (
          <span className="mode-switch__label">
            <strong>{t('Cloud')}</strong>
            <small>{canCloud ? t('Faster online') : t('Not available')}</small>
          </span>
        )}
      </button>
    </div>
  )
}
