// LOCY — this app was made by Abalayla (Ammar)
import { useEffect, useRef, useState } from 'react'
import { Check, ChevronLeft, Cloud, Laptop } from 'lucide-react'
import { Mascot, type MascotMood } from '@/components/mascot'
import { setBondName, skipBondName } from '@/lib/bond'
import { isMobileApp } from '@/lib/bridge'
import { CLOUD_PROVIDER_ID, cloudModel } from '@/lib/cloud'
import { t, tf } from '@/lib/i18n'
import { LOCY_MODEL_BYTES } from '@/lib/models'
import { cn } from '@/lib/utils'
import { useApp } from '@/state'
import type { AccentName, ColorMode } from '@/types'

const STEPS = 7

const GOALS: Array<{ id: string; mood: MascotMood; title: string; sub: string; say: string; memory: string }> = [
  { id: 'exam', mood: 'cheer', title: 'Exam prep', sub: 'Revise chapters and test yourself', say: 'Exam mode. Let’s win this.', memory: 'My main goal is exam preparation. Quiz me often and focus on what exams usually ask.' },
  { id: 'understand', mood: 'ponder', title: 'Understand my subjects', sub: 'Clear explanations from my book', say: 'We’ll take it slow and clear.', memory: 'My main goal is to truly understand my subjects. Explain things clearly and simply, from my book when I attach one.' },
  { id: 'homework', mood: 'tablet', title: 'Homework help', sub: 'Work through questions step by step', say: 'Step by step, together.', memory: 'My main goal is homework help. Walk me through questions step by step instead of just giving the answers.' },
  { id: 'quick', mood: 'run', title: 'Quick answers', sub: 'Fast help, no fuss', say: 'Short and sharp. Got it.', memory: 'I mostly want quick, short answers.' },
]

const ACCENTS: { value: AccentName; label: string }[] = [
  { value: 'umber', label: 'Brown' },
  { value: 'spruce', label: 'Green' },
  { value: 'rose', label: 'Pink' },
  { value: 'ink', label: 'Ink' },
]

const BUDDIES: Array<[MascotMood, MascotMood]> = [
  ['happy', 'thinking'],
  ['excited', 'shy'],
  ['surprised', 'thinking'],
  ['thinking', 'happy'],
  ['love', 'nap'],
  ['surprised', 'happy'],
  ['love', 'excited'],
]

const POSES: MascotMood[] = [
  'wave', 'front', 'cheer', 'point', 'ponder', 'tablet', 'run', 'jump', 'sit', 'thumbs',
  'excited', 'shy', 'surprised', 'thinking', 'happy', 'love', 'nap',
]

type Think = 'cloud' | 'local'

export function FirstRun() {
  const { settings, updateSettings } = useApp()
  const [step, setStep] = useState(0)
  const [name, setName] = useState('')
  const [closed, setClosed] = useState(false)
  const [mode, setMode] = useState<ColorMode>(() => {
    const saved = settings.appearance.mode
    if (saved === 'light' || saved === 'dark') return saved
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  })
  const [accent, setAccent] = useState<AccentName>(
    settings.appearance.accent && settings.appearance.accent !== 'moss' && settings.appearance.accent !== 'sky'
      ? settings.appearance.accent
      : 'umber',
  )
  const [goal, setGoal] = useState<string | null>(null)
  const [think, setThink] = useState<Think>('cloud')
  const [language, setLanguage] = useState<'en' | 'ar'>(() => settings.locale?.uiLanguage === 'ar' ? 'ar' : 'en')
  const titleRef = useRef<HTMLHeadingElement>(null)
  const open = !(settings.onboardingDismissed || closed)

  useEffect(() => {
    if (!open) return undefined
    document.documentElement.dataset.setupOpen = ''
    return () => { delete document.documentElement.dataset.setupOpen }
  }, [open])

  useEffect(() => {
    if (!open) return
    for (const mood of POSES) {
      const image = new Image()
      image.src = `./mascot/${mood}.webp`
      image.decode().catch(() => {})
    }
  }, [open])

  useEffect(() => {
    if (step !== 2) titleRef.current?.focus({ preventScroll: true })
  }, [step])

  if (!open) return null

  const firstName = name.trim().split(/\s+/)[0] || ''
  const chosenGoal = GOALS.find((item) => item.id === goal)
  const next = () => setStep((current) => Math.min(current + 1, STEPS - 1))

  const saveName = () => {
    if (name.trim()) setBondName(name.trim())
    else skipBondName()
    next()
  }

  const saveGoal = () => {
    if (chosenGoal) {
      const rest = GOALS.reduce(
        (text, item) => text.split(item.memory).join(''),
        String(settings.agent.rememberAboutYou || ''),
      ).trim()
      const memory = rest ? `${chosenGoal.memory} ${rest}` : chosenGoal.memory
      updateSettings({ agent: { rememberAboutYou: memory } }).catch(() => {})
    }
    next()
  }

  const saveThink = () => {
    const localPath = settings.model.lastModelPath || undefined
    const model = think === 'cloud'
      ? { activeProviderId: CLOUD_PROVIDER_ID, activeModelId: cloudModel().id }
      : { activeProviderId: 'llamacpp', ...(localPath ? { activeModelId: localPath, lastModelPath: localPath } : {}) }
    updateSettings({ model }).catch(() => {})
    next()
  }

  const pickMode = (value: ColorMode) => {
    setMode(value)
    updateSettings({ appearance: { mode: value } }).catch(() => {})
  }
  const pickAccent = (value: AccentName) => {
    setAccent(value)
    updateSettings({ appearance: { accent: value } }).catch(() => {})
  }
  const pickLanguage = (value: 'en' | 'ar') => {
    setLanguage(value)
    updateSettings({ locale: { uiLanguage: value } }).catch(() => {})
  }

  const finish = () => {
    setClosed(true)
    updateSettings({ onboardingDismissed: true }).catch(() => {})
    window.location.hash = '/chat'
  }

  const scenes: Array<{ mood: MascotMood; say: string }> = [
    { mood: 'wave', say: t('Hi! English or Arabic?') },
    { mood: 'wave', say: t('Hi, I’m Locy!') },
    firstName ? { mood: 'cheer', say: tf('Nice to meet you, {name}!', { name: firstName }) } : { mood: 'front', say: t('Psst. What’s your name?') },
    chosenGoal ? { mood: chosenGoal.mood, say: t(chosenGoal.say) } : { mood: 'point', say: t('What are we working on?') },
    mode === 'dark' ? { mood: 'sit', say: t('Ooh, cosy.') } : { mood: 'jump', say: t('Bright and sunny!') },
    think === 'cloud' ? { mood: 'jump', say: t('Head in the clouds.') } : { mood: 'sit', say: t('Staying right here with you.') },
    { mood: 'cheer', say: firstName ? tf('Ready when you are, {name}!', { name: firstName }) : t('Ready when you are!') },
  ]
  const scene = scenes[step]
  const [leftBuddy, rightBuddy] = BUDDIES[step]

  const title = (text: string) => <h1 ref={titleRef} tabIndex={-1}>{text}</h1>
  const cta = (label: string, onClick: () => void) => (
    <div className="setup__actions">
      <button type="button" className="btn btn--primary btn--lg" onClick={onClick}>{label}</button>
    </div>
  )

  return (
    <div className="setup" role="dialog" aria-modal="true" aria-label={t('Welcome to Locy')} dir="ltr">
      <div className="setup__stage">
        <p className="setup__bubble" aria-live="polite">{scene.say}</p>
        <div className="setup__hero" aria-hidden="true">
          <Mascot key={scene.mood} mood={scene.mood} size="100%" className="setup__pose" />
        </div>
        <Mascot key={`l-${leftBuddy}`} mood={leftBuddy} size="auto" className="setup__buddy setup__buddy--left" />
        <Mascot key={`r-${rightBuddy}`} mood={rightBuddy} size="auto" className="setup__buddy setup__buddy--right" />
      </div>

      <div className="setup__main">
        <div className="setup__bar">
          {step > 0 && (
            <button type="button" className="setup__nav setup__nav--back" onClick={() => setStep(step - 1)}>
              <ChevronLeft size={18} aria-hidden="true" /> {t('Back')}
            </button>
          )}
          {step < STEPS - 1 && (
            <button type="button" className="setup__nav setup__nav--skip" onClick={finish}>{t('Skip setup')}</button>
          )}
        </div>

        <div className="setup__scroll">
          <div className="setup__content" key={step}>
            {step === 0 && (
              <>
                {title(t('Wait - what language do you speak?'))}
                <p>{t('English or Arabic? I will talk to you in it, and you can change it later.')}</p>
                <div className="setup__choices" role="radiogroup" aria-label={t('Language')}>
                  <button type="button" role="radio" aria-checked={language === 'en'} className="setup__choice" onClick={() => pickLanguage('en')}>
                    <Mascot mood="happy" size={72} />
                    <span><strong>English</strong>{t('Talk to me in English.')}</span>
                  </button>
                  <button type="button" role="radio" aria-checked={language === 'ar'} className="setup__choice" onClick={() => pickLanguage('ar')}>
                    <Mascot mood="shy" size={72} />
                    <span><strong>العربية</strong>{t('Talk to me in Arabic.')}</span>
                  </button>
                </div>
                {cta(t('Continue'), next)}
              </>
            )}

            {step === 1 && (
              <>
                {title(t('Your study buddy.'))}
                <p>{t('Attach a book. I’ll find the right pages, explain them simply and quiz you until it sticks.')}</p>
                <ul className="setup__list">
                  <li><Mascot mood="tablet" size={76} /><span><strong>{t('From your book')}</strong>{t('Finds the right pages for your question.')}</span></li>
                  <li><Mascot mood="thumbs" size={76} /><span><strong>{t('Quick checks')}</strong>{t('Right or wrong right away on what you just read.')}</span></li>
                  <li><Mascot mood="run" size={76} /><span><strong>{t('Cloud or on-device')}</strong>{isMobileApp ? t('Answers from the cloud straight away.') : t('Cloud now, or privately on this device.')}</span></li>
                </ul>
                {cta(t('Get started'), next)}
              </>
            )}

            {step === 2 && (
              <>
                {title(t('What should I call you?'))}
                <p>{t('You can leave this blank.')}</p>
                <input
                  className="setup__input"
                  value={name}
                  maxLength={24}
                  autoFocus
                  placeholder={t('Your name')}
                  aria-label={t('Your name')}
                  onChange={(event) => setName(event.target.value)}
                  onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) saveName() }}
                />
                {cta(t('Continue'), saveName)}
              </>
            )}

            {step === 3 && (
              <>
                {title(t('What are you here for?'))}
                <p>{t('Pick one and I’ll aim my answers at it.')}</p>
                <div className="setup__choices setup__choices--grid" role="radiogroup" aria-label={t('What are you here for?')}>
                  {GOALS.map((item) => (
                    <button key={item.id} type="button" role="radio" aria-checked={goal === item.id} className="setup__choice" onClick={() => setGoal(item.id)}>
                      <Mascot mood={item.mood} size={64} />
                      <span><strong>{t(item.title)}</strong>{t(item.sub)}</span>
                    </button>
                  ))}
                </div>
                {cta(t('Continue'), saveGoal)}
              </>
            )}

            {step === 4 && (
              <>
                {title(t('Make it yours.'))}
                <p>{t('You can change this any time in Settings.')}</p>
                <div className="setup__modes" role="radiogroup" aria-label={t('Appearance')}>
                  {(['light', 'dark'] as const).map((value) => (
                    <button key={value} type="button" role="radio" aria-checked={mode === value} className={cn('setup__mode', `setup__mode--${value}`)} onClick={() => pickMode(value)}>
                      <Mascot mood={value === 'light' ? 'happy' : 'nap'} size={96} />
                      <strong>{value === 'light' ? t('Light') : t('Dark')}</strong>
                    </button>
                  ))}
                </div>
                <div className="setup__colour">
                  <span>{t('Button colour')}</span>
                  <div className="swatches" role="radiogroup" aria-label={t('Button colour')}>
                    {ACCENTS.map((item) => (
                      <button key={item.value} type="button" role="radio" aria-checked={accent === item.value} aria-label={t(item.label)} title={t(item.label)} className="swatch" data-swatch={item.value} onClick={() => pickAccent(item.value)}>
                        {accent === item.value && <Check size={16} strokeWidth={2.4} aria-hidden="true" />}
                      </button>
                    ))}
                  </div>
                </div>
                {cta(t('Continue'), next)}
              </>
            )}

            {step === 5 && (
              <>
                {title(t('How should I think?'))}
                <p>{isMobileApp ? t('On your phone, I answer from the cloud.') : t('On-device comes with Locy, so there’s nothing to download.')}</p>
                <div className="setup__choices" role="radiogroup" aria-label={t('How should I think?')}>
                  <button type="button" role="radio" aria-checked={think === 'cloud'} className="setup__choice" onClick={() => setThink('cloud')}>
                    <Mascot mood="jump" size={72} />
                    <span><strong><Cloud size={18} aria-hidden="true" /> {t('Cloud')}</strong>{t('Best answers. Needs internet.')}</span>
                  </button>
                  {!isMobileApp && (
                    <button type="button" role="radio" aria-checked={think === 'local'} className="setup__choice" onClick={() => setThink('local')}>
                      <Mascot mood="sit" size={72} />
                      <span><strong><Laptop size={18} aria-hidden="true" /> {t('On this device')}</strong>{tf('Private and offline. Already installed ({size} GB).', { size: (LOCY_MODEL_BYTES / 1024 ** 3).toFixed(1) })}</span>
                    </button>
                  )}
                </div>
                {cta(t('Continue'), saveThink)}
              </>
            )}

            {step === 6 && (
              <>
                {title(firstName ? tf('You’re all set, {name}!', { name: firstName }) : t('You’re all set!'))}
                <p>{t('Tap + in the chat to attach your book, or just say hi.')}</p>
                <div className="setup__chips">
                  {chosenGoal && <span>{t(chosenGoal.title)}</span>}
                  <span>{think === 'local' ? t('On this device') : t('Cloud')}</span>
                  <span>{mode === 'dark' ? t('Dark look') : t('Light look')}</span>
                </div>
                {cta(t('Start chatting'), finish)}
              </>
            )}
          </div>
        </div>

        <div className="setup__progress" role="progressbar" aria-label={t('Setup progress')} aria-valuemin={1} aria-valuemax={STEPS} aria-valuenow={step + 1}>
          {Array.from({ length: STEPS }, (_, index) => <i key={index} className={index <= step ? 'on' : ''} />)}
        </div>
      </div>
    </div>
  )
}
