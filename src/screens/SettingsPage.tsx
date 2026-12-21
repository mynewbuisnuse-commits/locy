// LOCY — this app was made by Abalayla (Ammar)
import { type ReactNode, useCallback, useEffect, useState } from 'react'
import { Check, ChevronDown, FolderOpen, Languages, Palette, ScanText, SunMoon } from 'lucide-react'
import { Mascot } from '@/components/mascot'
import { SegmentedControl } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { useApp } from '@/state'
import type { AccentName } from '@/types'

type SaveState = 'idle' | 'saving' | 'saved' | 'error'

function useSettingsSave() {
  const { updateSettings } = useApp()
  const [status, setStatus] = useState<SaveState>('idle')
  const save = useCallback(async (patch: Record<string, unknown>) => {
    setStatus('saving')
    try {
      await updateSettings(patch)
      setStatus('saved')
    } catch {
      setStatus('error')
    }
  }, [updateSettings])
  return { save, status }
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="group">
      <summary className="group__title">
        <span>{title}</span>
        <ChevronDown size={16} strokeWidth={1.8} aria-hidden="true" />
      </summary>
      <div className="list">{children}</div>
    </details>
  )
}

function Row({ icon, title, sub, value, children }: {
  icon: ReactNode
  title: string
  sub?: string
  value?: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="row-wrap">
      <div className="row">
        <span className="row__icon" aria-hidden="true">{icon}</span>
        <span className="row__copy">
          <span className="row__title">{title}</span>
          {sub && <span className="row__sub">{sub}</span>}
        </span>
        {value !== undefined && <span className="row__value">{value}</span>}
      </div>
      {children && <div className="row-expand" style={{ paddingTop: 12 }}>{children}</div>}
    </div>
  )
}

const ACCENTS: { value: AccentName; label: string }[] = [
  { value: 'umber', label: 'Brown' },
  { value: 'spruce', label: 'Green' },
  { value: 'rose', label: 'Pink' },
  { value: 'ink', label: 'Ink' },
]

export function SettingsPage() {
  const { settings, isDesktop } = useApp()
  const { save, status } = useSettingsSave()
  const lightOrDark = settings.appearance.mode === 'dark' ? 'dark' : 'light'
  const accent: AccentName = !settings.appearance.accent || settings.appearance.accent === 'moss' || settings.appearance.accent === 'sky' ? 'umber' : settings.appearance.accent
  const uiLanguage = settings.locale?.uiLanguage === 'ar' ? 'ar' : 'en'
  const englishOnly = Boolean(settings.locale?.englishOnly)
  const modelsDir = settings.paths?.modelsDir || ''
  const [ocr, setOcr] = useState<Record<string, unknown> | null>(null)
  const ocrLangs = ocr && Array.isArray(ocr.langs) ? (ocr.langs as string[]) : []
  const ocrModel = ocr
    ? [ocr.ocrModel, ocr.cloudModel, ocr.model, ocr.visionModel].find((value): value is string => typeof value === 'string' && value.trim().length > 0)?.trim() || ''
    : ''
  const ocrReported = ocr !== null && Object.keys(ocr).length > 0

  useEffect(() => {
    let alive = true
    bridge.sources.ocrStatus().then((status) => { if (alive) setOcr(status) }).catch(() => {})
    return () => { alive = false }
  }, [])

  const pickModelsFolder = useCallback(async () => {
    const picked = await bridge.files.chooseDirectory({
      title: t('Models folder'),
      defaultPath: modelsDir || undefined,
    })
    if (picked && picked !== modelsDir) void save({ paths: { modelsDir: picked } })
  }, [modelsDir, save])

  return (
    <>
      <div className="settings-lucy">
        <Mascot mood="happy" size={56} />
        <p dir="auto">{t('Tweak me however you like.')}</p>
      </div>
      <p className={cn('page__status', status === 'error' && 'is-error')} role="status" aria-live="polite">
        {status === 'saving' ? t('Saving') : status === 'saved' ? t('Saved') : status === 'error' ? t('That change was not saved') : ''}
      </p>

      <Group title={t('Personalize')}>
        <Row icon={<SunMoon size={18} strokeWidth={1.6} />} title={t('Appearance')}>
          <SegmentedControl
            value={lightOrDark}
            label={t('Appearance')}
            onChange={(value) => save({ appearance: { mode: value } })}
            options={[
              { value: 'light', label: t('Light') },
              { value: 'dark', label: t('Dark') },
            ]}
          />
        </Row>
        <Row icon={<Palette size={18} strokeWidth={1.6} />} title={t('Accent color')}>
          <div className="swatches" role="radiogroup" aria-label={t('Accent color')}>
            {ACCENTS.map((item) => (
              <button
                key={item.value}
                type="button"
                role="radio"
                aria-checked={accent === item.value}
                aria-label={t(item.label)}
                data-tip={t(item.label)}
                className="swatch"
                data-swatch={item.value}
                onClick={() => save({ appearance: { accent: item.value } })}
              >
                {accent === item.value && <Check size={14} strokeWidth={2.2} aria-hidden="true" />}
              </button>
            ))}
          </div>
        </Row>
      </Group>

      <Group title={t('Language')}>
        <Row icon={<Languages size={18} strokeWidth={1.6} />} title={t('Language')}>
          <SegmentedControl
            value={uiLanguage}
            label={t('Language')}
            onChange={(value) => save({ locale: { uiLanguage: value } })}
            options={[
              { value: 'en', label: 'English' },
              { value: 'ar', label: 'العربية' },
            ]}
          />
        </Row>
        <Row
          icon={<Languages size={18} strokeWidth={1.6} />}
          title={t('Local model language')}
          sub={t('Replies only in English, even when the book or question is in Arabic.')}
        >
          <SegmentedControl
            value={englishOnly ? 'en' : 'auto'}
            label={t('Local model language')}
            onChange={(value) => save({ locale: { englishOnly: value === 'en' } })}
            options={[
              { value: 'auto', label: t('Auto') },
              { value: 'en', label: t('English only') },
            ]}
          />
        </Row>
      </Group>

      {isDesktop && (
        <Group title={t('Models folder')}>
          <Row
            icon={<FolderOpen size={18} strokeWidth={1.6} />}
            title={t('Models folder')}
            sub={modelsDir}
            value={(
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => void pickModelsFolder()}>
                {t('Change')}
              </button>
            )}
          />
        </Group>
      )}

      {(isDesktop || ocrReported) && (
        <Group title={t('Book reading (OCR)')}>
          <Row
            icon={<ScanText size={18} strokeWidth={1.6} />}
            title={t('OCR engine')}
            sub={!ocrReported
              ? t('Checking…')
              : ocrModel
                ? `${t('Cloud model')} - ${ocrModel}`
                : ocr?.ok
                  ? ocrLangs.length >= 2
                    ? t('Ready — native + built-in, English & Arabic')
                    : `${t('Ready')} — ${ocrLangs.map((lang) => (lang === 'ara' ? t('Arabic') : t('English'))).join(' + ')}`
                  : `${t('Incomplete')} — ${Array.isArray(ocr?.missing) ? (ocr.missing as string[]).join(', ') : ''}`}
            value={!ocrReported ? null : ocrModel || ocr?.ok
              ? <Check size={16} strokeWidth={2.2} aria-hidden="true" />
              : <span aria-hidden="true">!</span>}
          />
        </Group>
      )}
    </>
  )
}
