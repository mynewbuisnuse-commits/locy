// LOCY — this app was made by Abalayla (Ammar)
import { type ReactNode, useCallback, useEffect, useState } from 'react'
import { Check, ChevronDown, FolderOpen, Languages, MessageSquare, Palette, RefreshCw, ScanText, Search, SlidersHorizontal, SunMoon, X } from 'lucide-react'
import { Mascot } from '@/components/mascot'
import { SegmentedControl } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { useApp } from '@/state'
import type { AccentName } from '@/types'

type SaveState = 'idle' | 'saving' | 'saved' | 'error'
type SectionId = 'general' | 'appearance' | 'models' | 'reading'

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

function Group({ title, children }: { title?: string; children: ReactNode }) {
  const [open, setOpen] = useState(true)
  if (!title) return <section className="set-group is-open"><div className="set-group__body">{children}</div></section>
  return (
    <section className={cn('set-group', open && 'is-open')}>
      <button type="button" className="set-group__head" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <span dir="auto">{title}</span>
        <ChevronDown size={15} strokeWidth={1.9} aria-hidden="true" className="set-group__chev" />
      </button>
      {open && <div className="set-group__body">{children}</div>}
    </section>
  )
}

function Row({ icon, title, sub, control, children }: {
  icon: ReactNode
  title: string
  sub?: ReactNode
  control?: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="set-row-wrap">
      <div className="set-row">
        <span className="set-row__icon" aria-hidden="true">{icon}</span>
        <span className="set-row__copy">
          <span className="set-row__title" dir="auto">{title}</span>
          {sub && <span className="set-row__sub">{sub}</span>}
        </span>
        {control && <span className="set-row__control">{control}</span>}
      </div>
      {children && <div className="set-row__expand">{children}</div>}
    </div>
  )
}

const ACCENTS: { value: AccentName; label: string }[] = [
  { value: 'umber', label: 'Brown' },
  { value: 'spruce', label: 'Green' },
  { value: 'rose', label: 'Pink' },
  { value: 'ink', label: 'Ink' },
]

export function SettingsDialog({ onClose }: { onClose?: () => void }) {
  const { settings, isDesktop } = useApp()
  const { save, status } = useSettingsSave()
  const lightOrDark = settings.appearance.mode === 'dark' ? 'dark' : 'light'
  const accent: AccentName = !settings.appearance.accent || settings.appearance.accent === 'moss' || settings.appearance.accent === 'sky' ? 'umber' : settings.appearance.accent
  const uiLanguage = settings.locale?.uiLanguage === 'ar' ? 'ar' : 'en'
  const englishOnly = Boolean(settings.locale?.englishOnly)
  const modelsDir = settings.paths?.modelsDir || ''
  const [ocr, setOcr] = useState<Record<string, unknown> | null>(null)
  const [section, setSection] = useState<SectionId>('general')
  const [query, setQuery] = useState('')
  const [version, setVersion] = useState('')
  const [update, setUpdate] = useState<{ checking?: boolean; done?: boolean; available?: boolean; version?: string; url?: string }>({})
  const ocrLangs = ocr && Array.isArray(ocr.langs) ? (ocr.langs as string[]) : []
  const ocrModel = ocr
    ? [ocr.ocrModel, ocr.cloudModel, ocr.model, ocr.visionModel].find((value): value is string => typeof value === 'string' && value.trim().length > 0)?.trim() || ''
    : ''
  const ocrReported = ocr !== null && Object.keys(ocr).length > 0
  const ocrReady = Boolean(ocrModel || ocr?.ok)

  useEffect(() => {
    let alive = true
    bridge.sources.ocrStatus().then((status) => { if (alive) setOcr(status) }).catch(() => {})
    bridge.system.info().then((info) => { if (alive) setVersion(String(info?.appVersion || '')) }).catch(() => {})
    return () => { alive = false }
  }, [])

  const checkUpdates = useCallback(async () => {
    setUpdate({ checking: true })
    try {
      const result = await bridge.update?.check()
      setUpdate({ done: true, available: Boolean(result?.available), version: result?.version, url: result?.url })
    } catch {
      setUpdate({ done: true, available: false })
    }
  }, [])

  const pickModelsFolder = useCallback(async () => {
    const picked = await bridge.files.chooseDirectory({
      title: t('Models folder'),
      defaultPath: modelsDir || undefined,
    })
    if (picked && picked !== modelsDir) void save({ paths: { modelsDir: picked } })
  }, [modelsDir, save])

  const sections: Array<{ id: SectionId; title: string; desc: string; icon: ReactNode }> = [
    {
      id: 'general',
      title: t('General'),
      desc: t('Interface language and how the local model replies.'),
      icon: <SlidersHorizontal size={18} strokeWidth={1.7} aria-hidden="true" />,
    },
    {
      id: 'appearance',
      title: t('Appearance'),
      desc: t('Choose how LOCY looks on this device.'),
      icon: <Palette size={18} strokeWidth={1.7} aria-hidden="true" />,
    },
    ...(isDesktop ? [{
      id: 'models' as SectionId,
      title: t('Models'),
      desc: t('Choose where local models are stored on this computer.'),
      icon: <FolderOpen size={18} strokeWidth={1.7} aria-hidden="true" />,
    }] : []),
    ...(isDesktop || ocrReported ? [{
      id: 'reading' as SectionId,
      title: t('Book reading (OCR)'),
      desc: t('Check the OCR engine used to read scanned books.'),
      icon: <ScanText size={18} strokeWidth={1.7} aria-hidden="true" />,
    }] : []),
  ]

  const needle = query.trim().toLowerCase()
  const visibleSections = needle
    ? sections.filter((item) => `${item.title} ${item.desc}`.toLowerCase().includes(needle))
    : sections
  const active = sections.find((item) => item.id === section) || sections[0]

  const statusText = status === 'saving'
    ? t('Saving')
    : status === 'saved'
      ? t('Saved')
      : status === 'error'
        ? t('That change was not saved')
        : ''

  const ocrSummary = !ocrReported
    ? t('Checking…')
    : ocrModel
      ? `${t('Cloud model')} - ${ocrModel}`
      : ocr?.ok
        ? ocrLangs.length >= 2
          ? t('Ready — native + built-in, English & Arabic')
          : `${t('Ready')} — ${ocrLangs.map((lang) => (lang === 'ara' ? t('Arabic') : t('English'))).join(' + ')}`
        : `${t('Incomplete')} — ${Array.isArray(ocr?.missing) ? (ocr.missing as string[]).join(', ') : ''}`

  return (
    <div className="settings-layer" role="dialog" aria-modal="true" aria-label={t('Settings')}>
      <div className="settings-scrim" onClick={onClose} />
      <div className="settings-dialog">
        <button type="button" className="settings-close" onClick={onClose} aria-label={t('Close')}>
          <X size={18} strokeWidth={1.8} aria-hidden="true" />
        </button>

        <aside className="settings-nav">
          <label className="settings-search">
            <Search size={15} strokeWidth={1.8} aria-hidden="true" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('Search settings')}
              aria-label={t('Search settings')}
            />
          </label>
          <nav className="settings-nav__list" aria-label={t('Settings')}>
            {visibleSections.map((item) => (
              <button
                key={item.id}
                type="button"
                className={cn('settings-nav__item', active.id === item.id && 'is-active')}
                aria-current={active.id === item.id ? 'page' : undefined}
                onClick={() => setSection(item.id)}
              >
                {item.icon}
                <span>{item.title}</span>
              </button>
            ))}
            {visibleSections.length === 0 && (
              <p className="settings-nav__empty">{t('No settings found')}</p>
            )}
          </nav>
          <footer className="settings-nav__foot">
            <span className="settings-nav__version">LOCY{version ? ` ${version}` : ''}</span>
          </footer>
        </aside>

        <div className="settings-main">
          <header className="settings-main__head">
            <div className="settings-main__heading">
              <span className="settings-main__icon" aria-hidden="true">{active.icon}</span>
              <div>
                <h1 className="settings-main__title" dir="auto">{active.title}</h1>
                <p className="settings-main__desc" dir="auto">{active.desc}</p>
              </div>
            </div>
            <p className={cn('settings-status', statusText && 'is-visible', status === 'error' && 'is-error')} role="status" aria-live="polite" dir="auto">
              {status === 'saved' && <Check size={13} strokeWidth={2.6} aria-hidden="true" />}
              {statusText}
            </p>
          </header>

          <div className="settings-main__body">
            {active.id === 'general' && (
              <>
                <div className="settings-hero">
                  <Mascot mood="happy" size={46} />
                  <div>
                    <strong dir="auto">{t('Tweak me however you like.')}</strong>
                    <span dir="auto">{t('Changes are saved automatically.')}</span>
                  </div>
                </div>

                <Group title={t('Language')}>
                  <Row
                    icon={<Languages size={18} strokeWidth={1.7} />}
                    title={t('Language')}
                    sub={t('Interface language')}
                    control={(
                      <SegmentedControl
                        value={uiLanguage}
                        label={t('Language')}
                        onChange={(value) => save({ locale: { uiLanguage: value } })}
                        options={[
                          { value: 'en', label: 'English' },
                          { value: 'ar', label: 'العربية' },
                        ]}
                      />
                    )}
                  />
                  <Row
                    icon={<MessageSquare size={18} strokeWidth={1.7} />}
                    title={t('Local model language')}
                    sub={t('Replies only in English, even when the book or question is in Arabic.')}
                    control={(
                      <SegmentedControl
                        value={englishOnly ? 'en' : 'auto'}
                        label={t('Local model language')}
                        onChange={(value) => save({ locale: { englishOnly: value === 'en' } })}
                        options={[
                          { value: 'auto', label: t('Auto') },
                          { value: 'en', label: t('English only') },
                        ]}
                      />
                    )}
                  />
                </Group>

                {isDesktop && (
                  <Group title={t('Updates')}>
                    <Row
                      icon={<RefreshCw size={18} strokeWidth={1.7} />}
                      title={t('Check for updates')}
                      sub={(
                        <>
                          {version ? `LOCY ${version}` : null}
                          {update.available && update.version && <span className="set-note">{update.version}</span>}
                          {update.done && !update.available && <span className="set-note">{t('You are on the latest version.')}</span>}
                        </>
                      )}
                      control={update.available ? (
                        <button type="button" className="btn btn--primary btn--sm" onClick={() => { if (update.url) void bridge.update?.install(update.url) }}>
                          {t('Update now')}
                        </button>
                      ) : (
                        <button type="button" className="btn btn--ghost btn--sm" onClick={() => void checkUpdates()} disabled={update.checking}>
                          {update.checking ? t('Checking…') : t('Check')}
                        </button>
                      )}
                    />
                  </Group>
                )}
              </>
            )}

            {active.id === 'appearance' && (
              <Group title={t('Personalize')}>
                <Row icon={<SunMoon size={18} strokeWidth={1.7} />} title={t('Appearance')} sub={t('Light or dark interface')}>
                  <div className="theme-picker" role="radiogroup" aria-label={t('Appearance')}>
                    {(['light', 'dark'] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        role="radio"
                        aria-checked={lightOrDark === mode}
                        className={cn('theme-card', `theme-card--${mode}`, lightOrDark === mode && 'is-active')}
                        onClick={() => save({ appearance: { mode } })}
                      >
                        <span className="theme-card__preview" aria-hidden="true">
                          <span className="theme-card__bar" />
                          <span className="theme-card__line" />
                          <span className="theme-card__line theme-card__line--short" />
                        </span>
                        <span className="theme-card__label">{mode === 'light' ? t('Light') : t('Dark')}</span>
                        {lightOrDark === mode && <Check size={13} strokeWidth={2.6} aria-hidden="true" />}
                      </button>
                    ))}
                  </div>
                </Row>
                <Row icon={<Palette size={18} strokeWidth={1.7} />} title={t('Accent color')} sub={t('Used for buttons and highlights')}>
                  <div className="accent-picker" role="radiogroup" aria-label={t('Accent color')}>
                    {ACCENTS.map((item) => (
                      <button
                        key={item.value}
                        type="button"
                        role="radio"
                        aria-checked={accent === item.value}
                        aria-label={t(item.label)}
                        data-tip={t(item.label)}
                        className="accent-chip"
                        data-swatch={item.value}
                        onClick={() => save({ appearance: { accent: item.value } })}
                      >
                        <span className="accent-chip__dot" aria-hidden="true">
                          {accent === item.value && <Check size={12} strokeWidth={2.8} />}
                        </span>
                        <span className="accent-chip__label">{t(item.label)}</span>
                      </button>
                    ))}
                  </div>
                </Row>
              </Group>
            )}

            {active.id === 'models' && isDesktop && (
              <Group>
                <Row
                  icon={<FolderOpen size={18} strokeWidth={1.7} />}
                  title={t('Models folder')}
                  sub={modelsDir ? <span className="set-path" dir="ltr">{modelsDir}</span> : undefined}
                  control={(
                    <>
                      {modelsDir && (
                        <button type="button" className="btn btn--ghost btn--sm" onClick={() => void bridge.models.reveal(modelsDir)}>
                          {t('Open folder')}
                        </button>
                      )}
                      <button type="button" className="btn btn--ghost btn--sm" onClick={() => void pickModelsFolder()}>
                        {t('Change')}
                      </button>
                    </>
                  )}
                />
              </Group>
            )}

            {active.id === 'reading' && (isDesktop || ocrReported) && (
              <Group>
                <Row
                  icon={<ScanText size={18} strokeWidth={1.7} />}
                  title={t('OCR engine')}
                  sub={ocrSummary}
                  control={!ocrReported ? (
                    <span className="set-badge">{t('Checking…')}</span>
                  ) : (
                    <span className={cn('set-badge', ocrReady ? 'is-ok' : 'is-warn')}>
                      <span className="set-badge__dot" aria-hidden="true" />
                      {ocrReady ? t('Ready') : t('Incomplete')}
                    </span>
                  )}
                />
              </Group>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
