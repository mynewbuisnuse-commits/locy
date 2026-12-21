// LOCY — this app was made by Abalayla (Ammar)
import { CURATED_MODELS, type CuratedModel, fitLevel, type FitLevel } from '@/lib/models'

export interface DeviceProfile {
  ramBytes: number
  vramBytes: number
  mobile: boolean
}

const GB = 1024 ** 3
const WORDS_PER_TOKEN = 0.75
const EFFICIENCY = 0.45

type SizedModel = Pick<CuratedModel, 'minRamGb' | 'sizeBytes'>

export function estimateWordsPerSecond(model: SizedModel, device: DeviceProfile): number {
  if (!device.ramBytes) return 0
  const level = fitLevel(model, device.ramBytes, device.mobile, device.vramBytes)
  if (level === 'no') return 0
  const sizeGb = Math.max(0.05, model.sizeBytes / GB)
  const onGpu = device.vramBytes > model.sizeBytes * 1.2
  const bandwidth = onGpu ? 150 : device.mobile ? 22 : 35
  const tokens = (bandwidth / sizeGb) * EFFICIENCY
  return Math.min(40, Math.round(tokens * WORDS_PER_TOKEN * 10) / 10)
}

export type SpeedFeel = 'blazing' | 'comfy' | 'steady' | 'slow' | 'none'

export function speedFeel(wordsPerSecond: number): SpeedFeel {
  if (wordsPerSecond <= 0) return 'none'
  if (wordsPerSecond >= 8) return 'blazing'
  if (wordsPerSecond >= 4) return 'comfy'
  if (wordsPerSecond >= 2) return 'steady'
  return 'slow'
}

type JobId = 'quick' | 'think' | 'arabic' | 'images' | 'old'

interface JobRule {
  id: JobId
  prefer: string[]
  minWps: number
  accept: FitLevel[]
}

const JOB_RULES: JobRule[] = [
  { id: 'quick', prefer: ['qwen3-4b', 'qwen3-1.7b', 'llama-1b', 'qwen3-0.6b'], minWps: 8, accept: ['great', 'good'] },
  { id: 'think', prefer: ['qwen3-14b', 'qwen3-8b', 'qwen3-4b', 'phi-4-mini'], minWps: 2, accept: ['great', 'good'] },
  { id: 'arabic', prefer: ['allam-7b', 'qwen3-8b', 'qwen-7b', 'falcon-3b', 'qwen3-4b'], minWps: 2, accept: ['great', 'good'] },
  { id: 'old', prefer: ['qwen3-1.7b', 'llama-1b', 'qwen3-0.6b', 'qwen-0.5b'], minWps: 4, accept: ['great', 'good', 'tight'] },
  { id: 'images', prefer: [], minWps: 0, accept: [] },
]

export function pickForJob(jobId: JobId, device: DeviceProfile, catalog: CuratedModel[] = CURATED_MODELS): CuratedModel | null {
  const rule = JOB_RULES.find((entry) => entry.id === jobId)
  if (!rule || !rule.prefer.length) return null
  const candidates = rule.prefer
    .map((id) => catalog.find((model) => model.id === id))
    .filter((model): model is CuratedModel => Boolean(model) && !model!.serverOnly && model!.files.length > 0)
  const level = (model: CuratedModel) => fitLevel(model, device.ramBytes, device.mobile, device.vramBytes)
  const wps = (model: CuratedModel) => estimateWordsPerSecond(model, device)
  const suits = (model: CuratedModel) => rule.accept.includes(level(model))
  return (
    candidates.find((model) => suits(model) && wps(model) >= rule.minWps) ||
    candidates.find((model) => suits(model)) ||
    null
  )
}

export type Mood = 'happy' | 'excited' | 'thinking' | 'sad' | 'surprised' | 'confused' | 'shy'

interface RosterEntry {
  voice: string
  mood: Mood
  tint: string
}

const ROSTER: Record<string, RosterEntry> = {
  'qwen-0.5b': { voice: 'Tiny and eager. Short replies, instantly.', mood: 'excited', tint: '#f4d35e' },
  'qwen3-0.6b': { voice: 'The sprinter. Perfect for one-line questions.', mood: 'happy', tint: '#ee964b' },
  'llama-1b': { voice: 'Light on its feet, and follows instructions well.', mood: 'happy', tint: '#a8dadc' },
  'gemma-1b': { voice: 'Neat and clear. Writes tidy sentences.', mood: 'shy', tint: '#cdb4db' },
  'qwen-1.5b': { voice: 'Small, quick, and fine on almost any device.', mood: 'happy', tint: '#b7e4c7' },
  cloud: { voice: 'Light and quick. The heavy lifting happens online, so your device can relax.', mood: 'happy', tint: '#a8d4f2' },
  'qwen3-1.7b': { voice: 'Quick and tidy. The everyday pick for a modest laptop.', mood: 'thinking', tint: '#95d5b2' },
  'falcon-3b': { voice: 'Speaks good Arabic and stays out of your way.', mood: 'shy', tint: '#ffb4a2' },
  'llama-3b': { voice: 'A step up. Gives longer, fuller answers.', mood: 'happy', tint: '#90c2e7' },
  'qwen-3b': { voice: 'A little sharper than the small ones, still light.', mood: 'thinking', tint: '#bde0fe' },
  'phi-4-mini': { voice: 'Small body, long attention span.', mood: 'confused', tint: '#ffd6a5' },
  'qwen3-4b': { voice: 'The all-rounder. Fast, and surprisingly good.', mood: 'excited', tint: '#9bf6ff' },
  'allam-7b': { voice: 'Born Arabic. Strong with formal language and meaning.', mood: 'shy', tint: '#e9c46a' },
  'mistral-7b': { voice: 'A natural explainer and writer. Wants a big machine.', mood: 'thinking', tint: '#e5989b' },
  'qwen-7b': { voice: 'Long answers and better Arabic. Wants a big machine.', mood: 'happy', tint: '#b5838d' },
  'qwen3-8b': { voice: 'The thinker. Takes its time and gets it right.', mood: 'thinking', tint: '#a2d2ff' },
  'qwen3-14b': { voice: 'Deep answers. Not for phones.', mood: 'sad', tint: '#8ecae6' },
  'qwen3-32b': { voice: 'The heavy hitter. Needs 32 GB of memory.', mood: 'surprised', tint: '#9d8189' },
  'kimi-12b': { voice: 'Strong at reasoning and code, and fits a 12 GB laptop.', mood: 'excited', tint: '#caffbf' },
  'lfm3-1.7b-uncensored': { voice: 'Small and unfiltered. Says what the others hold back.', mood: 'excited', tint: '#ffc6ff' },
  'qwen4-35b-a3b': { voice: 'The new Qwen. Frontier answers with only 3B active.', mood: 'excited', tint: '#a0c4ff' },
  'deepseek-v4.1-flash': { voice: 'The DeepSeek flagship. Enormous, and very sharp.', mood: 'thinking', tint: '#bdb2ff' },
  'kimi-k3.1-pro': { voice: 'The Moonshot flagship. Datacenter scale.', mood: 'surprised', tint: '#caffbf' },
  smolvlm: { voice: 'The eyes. Describes what is in your pictures.', mood: 'surprised', tint: '#d0f4de' },
  silver: { voice: 'layla-llm. Reads your pictures, then answers with them in mind.', mood: 'excited', tint: '#e8d8b0' },
}

const FALLBACK_TINTS = ['#f4d35e', '#a8dadc', '#cdb4db', '#b7e4c7', '#ffb4a2', '#bde0fe']
const FALLBACK_MOODS: Mood[] = ['happy', 'excited', 'thinking', 'shy', 'surprised', 'confused']

function hash(text: string) {
  let value = 0
  for (const char of text) value = (value * 31 + char.charCodeAt(0)) >>> 0
  return value
}

export function rosterFor(key: string): RosterEntry {
  const lower = key.toLowerCase()
  if (ROSTER[lower]) return ROSTER[lower]
  if (lower.includes('silver')) return ROSTER.silver
  if (lower.includes('smolvlm')) return ROSTER.smolvlm
  const seed = hash(lower)
  return {
    voice: 'A model you added yourself.',
    mood: FALLBACK_MOODS[(seed >> 3) % FALLBACK_MOODS.length],
    tint: FALLBACK_TINTS[seed % FALLBACK_TINTS.length],
  }
}

export const isLucy = (key: string) => /^(layla|lucy)/i.test(key)
export const LUCY_VOICE = 'Your default. Private, warm, and at home on your device.'
