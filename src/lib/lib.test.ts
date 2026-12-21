// LOCY — this app was made by Abalayla (Ammar)
import { describe, expect, it } from 'vitest'
import { houseRules, intentOf, hasArabicScript, isUnterminatedThinking, plainMath, splitThinking, tidyAnswer, trimPreamble } from '@/lib/answering'
import { applyUiLanguage, join, t, tf } from '@/lib/i18n'
import { BUNDLED_SIZE, LOCY_MIN_RAM_GB, fitLevel } from '@/lib/models'
import {
  clamp,
  deviceTier,
  errorMessage,
  extensionFromName,
  formatBytes,
  formatDuration,
  formatMs,
  formatNumber,
  formatParams,
  languageForExt,
  primaryGpu,
  shortModelName,
  systemVolume,
  tierHint,
  tierLabel,
  truncate,
  usableVram,
} from '@/lib/utils'
import { ar } from '@/locales/ar'
import type { HardwareSnapshot } from '@/types'

describe('formatBytes', () => {
  it('handles zero, missing and negative values', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(null)).toBe('—')
    expect(formatBytes(-5)).toBe('—')
    expect(formatBytes(undefined, { unknown: '?' })).toBe('?')
  })

  it('scales through the units', () => {
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(2048)).toBe('2.00 KB')
    expect(formatBytes(730_893_248)).toBe('697 MB')
    expect(formatBytes(8 * 1024 ** 3)).toBe('8.00 GB')
    expect(formatBytes(1024 ** 4)).toBe('1.00 TB')
  })
})

describe('formatDuration', () => {
  it('formats sub-second and minute values', () => {
    expect(formatDuration(0.4)).toBe('<1s')
    expect(formatDuration(42)).toBe('42s')
    expect(formatDuration(75)).toBe('1m 15s')
  })

  it('formats hours and days', () => {
    expect(formatDuration(3600 + 600)).toBe('1h 10m')
    expect(formatDuration(86400 * 2 + 3600 * 5)).toBe('2d 5h')
  })
})

describe('formatMs', () => {
  it('uses milliseconds below a second and seconds after', () => {
    expect(formatMs(450)).toBe('450 ms')
    expect(formatMs(1500)).toBe('1.50 s')
    expect(formatMs(15_000)).toBe('15.0 s')
  })
})

describe('formatNumber / formatParams', () => {
  it('compacts large values', () => {
    expect(formatNumber(2_500_000)).toBe('2.50M')
    expect(formatParams(1_200_000_000)).toBe('1.20B')
    expect(formatParams(7_000_000)).toBe('7.0M')
    expect(formatParams(null)).toBe('—')
  })
})

describe('clamp', () => {
  it('bounds both ends', () => {
    expect(clamp(5, 0, 10)).toBe(5)
    expect(clamp(-1, 0, 10)).toBe(0)
    expect(clamp(11, 0, 10)).toBe(10)
  })
})

describe('shortModelName', () => {
  it('strips paths, extensions and quantization tags', () => {
    expect(shortModelName('C:\\models\\LFM2-1.2B-Q4_K_M.gguf')).toBe('LFM2-1.2B')
    expect(shortModelName('models/Qwen3-8B-IQ4_XS.gguf')).toBe('Qwen3-8B')
    expect(shortModelName(null)).toBe('No model')
  })

  it('truncates very long names to two parts', () => {
    expect(shortModelName('some-extremely-long-model-name-that-goes-on-forever-q8_0.gguf'))
      .toBe('some-extremely')
  })
})

describe('truncate / extensionFromName / languageForExt', () => {
  it('truncates with an ellipsis only when needed', () => {
    expect(truncate('short', 10)).toBe('short')
    expect(truncate('a'.repeat(200), 140).endsWith('…')).toBe(true)
  })

  it('parses extensions case-insensitively', () => {
    expect(extensionFromName('notes.MD')).toBe('md')
    expect(extensionFromName('noextension')).toBe('')
  })

  it('maps extensions to highlighter languages', () => {
    expect(languageForExt('ts')).toBe('typescript')
    expect(languageForExt('PY')).toBe('python')
    expect(languageForExt('unknownext')).toBe('text')
    expect(languageForExt(null)).toBe('text')
  })
})

describe('errorMessage', () => {
  it('passes unknown messages through unchanged', () => {
    expect(errorMessage(new Error('Engine crashed with code 77'))).toBe('Engine crashed with code 77')
  })

  it('strips the IPC wrapper around remote errors', () => {
    const raw = "Error invoking remote method 'models:load': Error: MODEL_TOO_LARGE_FOR_DEVICE"
    const message = errorMessage(new Error(raw))
    expect(message).toBeTruthy()
    expect(message).not.toContain('Error invoking')
  })

  it('explains the vision case in the interface language', () => {
    expect(errorMessage(new Error('VISION_NOT_SUPPORTED'))).toBeTruthy()
    expect(errorMessage(new Error('image input not supported'))).toBeTruthy()
  })
})

const GB = 1024 ** 3

describe('bundled model fit', () => {
  it('does not call the 1 GB model too big on a 4 GB laptop reporting ~3.2 GB', () => {
    expect(fitLevel({ sizeBytes: BUNDLED_SIZE, minRamGb: LOCY_MIN_RAM_GB }, 3.2 * GB, false)).not.toBe('no')
  })
})

function hardware(overrides: {
  memory?: { totalBytes: number; freeBytes?: number }
  gpus?: HardwareSnapshot['gpus']
  storage?: HardwareSnapshot['storage']
} = {}): HardwareSnapshot {
  const memory = {
    totalBytes: 8 * GB,
    freeBytes: 4 * GB,
    usedBytes: 4 * GB,
    usagePercent: 50,
    ...(overrides.memory as { totalBytes: number } | undefined),
  }
  return {
    memory,
    gpus: overrides.gpus ?? [],
    storage: overrides.storage ?? [],
  } as unknown as HardwareSnapshot
}

function gpu(overrides: { name: string; vendor: string; vramTotalBytes: number }): HardwareSnapshot['gpus'][number] {
  return {
    driver: null,
    vramUsedBytes: null,
    utilizationPercent: null,
    temperatureC: null,
    source: 'test',
    reported: true,
    ...overrides,
  }
}

const rtx = gpu({ name: 'NVIDIA GeForce RTX 4070', vendor: 'nvidia', vramTotalBytes: 12 * GB })
const integrated = gpu({ name: 'Intel(R) UHD Graphics 770', vendor: 'intel', vramTotalBytes: 2 * GB })
const arc = gpu({ name: 'Intel Arc A770', vendor: 'intel', vramTotalBytes: 16 * GB })

describe('usableVram', () => {
  it('ignores integrated graphics', () => {
    expect(usableVram(hardware({ gpus: [integrated] }))).toBe(0)
  })

  it('keeps dedicated graphics and sums them', () => {
    expect(usableVram(hardware({ gpus: [rtx, arc] }))).toBe(28 * GB)
  })

  it('keeps Intel Arc despite being Intel', () => {
    expect(usableVram(hardware({ gpus: [arc] }))).toBe(16 * GB)
  })

  it('handles missing or empty input', () => {
    expect(usableVram(null)).toBe(0)
    expect(usableVram(hardware({ gpus: undefined as never }))).toBe(0)
  })
})

describe('deviceTier', () => {
  it('returns workstation for huge memory or VRAM', () => {
    expect(deviceTier(hardware({ memory: { totalBytes: 64 * GB, freeBytes: 32 * GB } }))).toBe('ultra')
    expect(deviceTier(hardware({ gpus: [gpu({ name: 'NVIDIA RTX 4090', vendor: 'nvidia', vramTotalBytes: 24 * GB })] }))).toBe('ultra')
  })

  it('returns high for discrete 12 GB VRAM machines', () => {
    expect(deviceTier(hardware({ gpus: [rtx] }))).toBe('high')
  })

  it('falls back to RAM when the GPU is integrated', () => {
    expect(deviceTier(hardware({ gpus: [integrated], memory: { totalBytes: 16 * GB, freeBytes: 8 * GB } }))).toBe('high')
  })

  it('mid for a typical 8 GB laptop', () => {
    expect(deviceTier(hardware())).toBe('mid')
  })

  it('low below 7 GB of RAM', () => {
    expect(deviceTier(hardware({ memory: { totalBytes: 4 * GB, freeBytes: 1 * GB } }))).toBe('low')
  })

  it('tiny below 3.4 GB of RAM', () => {
    expect(deviceTier(hardware({ memory: { totalBytes: 2 * GB, freeBytes: 512 * 1024 ** 2 } }))).toBe('tiny')
  })
})

describe('tierLabel/tierHint', () => {
  it('has a label and a hint for every tier', () => {
    for (const tier of ['tiny', 'low', 'mid', 'high', 'ultra'] as const) {
      expect(tierLabel(tier)).toBeTruthy()
      expect(tierHint(tier)).toBeTruthy()
    }
  })
})

describe('primaryGpu', () => {
  it('picks the largest dedicated GPU', () => {
    const small = gpu({ name: 'NVIDIA RTX 3060', vendor: 'nvidia', vramTotalBytes: 12 * GB })
    expect(primaryGpu(hardware({ gpus: [small, arc] }))?.name).toBe('Intel Arc A770')
  })

  it('returns null when there is no dedicated GPU', () => {
    expect(primaryGpu(hardware({ gpus: [integrated] }))).toBeNull()
  })
})

describe('systemVolume', () => {
  it('prefers a Windows drive letter over POSIX mounts', () => {
    const result = systemVolume(hardware({
      storage: [{ mount: '/home' }, { mount: 'C:\\' }] as never,
    }))
    expect(result?.mount).toBe('C:\\')
  })

  it('falls back to the first volume on non-Windows layouts', () => {
    const result = systemVolume(hardware({
      storage: [{ mount: '/home' }] as never,
    }))
    expect(result?.mount).toBe('/home')
  })

  it('returns null without storage data', () => {
    expect(systemVolume(null)).toBeNull()
    expect(systemVolume(hardware({ storage: [] }))).toBeNull()
  })
})

describe('houseRules', () => {
  it('disables thinking blocks and avoids LaTeX', () => {
    const rules = houseRules({ agent: {} })
    expect(rules).toMatch(/never use a thinking or reasoning block/i)
    expect(rules).toMatch(/Never use LaTeX/)
    expect(houseRules({ agent: {}, bookVoice: false })).not.toMatch(/soul is yours/)
  })

  it('carries what the user asked Locy to remember and their instructions', () => {
    const rules = houseRules({
      agent: { rememberAboutYou: 'اسمي أحمد وأنا من الإسكندرية', instructions: 'قولي دايماً من غير مقدمة' },
      language: 'ar',
    })
    expect(rules).toContain('اسمي أحمد')
    expect(rules).toContain('قولي دايماً من غير مقدمة')
    expect(rules).toContain('Reply in Arabic')
  })

  it('changes the length rule with the reply style', () => {
    expect(houseRules({ agent: { replyStyle: 'short' } })).toMatch(/three short sentences/)
    expect(houseRules({ agent: { replyStyle: 'deep' } })).toMatch(/Answer thoroughly/)
  })

  it('tells the truth about the active model and where it runs', () => {
    const cloud = houseRules({ agent: {}, modelLabel: 'Qwen 27B FP8', placement: 'cloud' })
    expect(cloud).toContain('Right now your mind is Qwen 27B FP8, running in the cloud through LOCY.')
    expect(cloud).not.toMatch(/Layla LLM/)

    const local = houseRules({ agent: {}, modelLabel: 'layla-llm', placement: 'device' })
    expect(local).toContain('Right now your mind is layla-llm, running locally on this device.')
    expect(local).not.toMatch(/in the cloud through LOCY/)

    const unknown = houseRules({ agent: {} })
    expect(unknown).toMatch(/never invent a model name/)
    expect(unknown).not.toMatch(/Layla LLM/)
  })

  it('forces English only for the local model when enabled', () => {
    const rules = houseRules({ agent: {}, englishOnly: true, language: 'ar' })
    expect(rules).toContain('Always write your reply in English only')
    expect(rules).toContain('Never write in Arabic')
    expect(rules).not.toContain('Reply in Arabic')
    expect(rules).not.toContain('Respond in Arabic')
    expect(rules).not.toMatch(/Unless the user asks/i)
    const compact = houseRules({ agent: {}, englishOnly: true, language: 'ar', compact: true })
    expect(compact).toContain('Always write your reply in English only')
    expect(compact).not.toContain('Reply in Arabic')
    expect(houseRules({ agent: {}, language: 'ar' })).not.toContain('English only')
  })
})

describe('hasArabicScript', () => {
  it('detects Arabic letters and leaves English alone', () => {
    expect(hasArabicScript('مرحبا')).toBe(true)
    expect(hasArabicScript('Hello, the answer is 42.')).toBe(false)
    expect(hasArabicScript('')).toBe(false)
    expect(hasArabicScript('café résumé — naïve')).toBe(false)
  })
})

describe('intentOf', () => {
  it('separates code, writing and chat', () => {
    expect(intentOf('اكتب لي دالة باي') ).toBe('code')
    expect(intentOf('Write a short email to my boss')).toBe('write')
    expect(intentOf('What is the capital of Egypt?')).toBe('chat')
  })
})

describe('trimPreamble', () => {
  it('removes an opening that repeats the question', () => {
    const answer = 'Sure! You asked what is the capital of Egypt. The capital of Egypt is Cairo, and it sits on the Nile.'
    expect(trimPreamble(answer, 'What is the capital of Egypt?')).toBe('The capital of Egypt is Cairo, and it sits on the Nile.')
  })

  it('leaves a normal answer untouched', () => {
    const answer = 'Cairo is the capital of Egypt, and it sits on the Nile.'
    expect(trimPreamble(answer, 'What is the capital of Egypt?')).toBe(answer)
  })

  it('never empties an answer', () => {
    const answer = 'Sure! القاهرة هي عاصمة مصر وجمهورية مصر العربية.'
    expect(trimPreamble(answer, 'ما هي عاصمة مصر')).toBe('القاهرة هي عاصمة مصر وجمهورية مصر العربية.')
  })
})

describe('plainMath', () => {
  it('turns display maths into one readable line', () => {
    expect(plainMath('$$\\frac{5}{3} \\times 9$$')).toBe('5/3 × 9')
  })

  it('keeps the square root visible', () => {
    expect(plainMath('$\\sqrt{49}$')).toBe('√(49)')
  })

  it('handles inline maths and keeps the surrounding words', () => {
    expect(plainMath('المساحة = $\\pi r^2$ تقريباً')).toBe('المساحة = π r² تقريباً')
  })

  it('leaves code spans alone', () => {
    const code = 'Use `$HOME` and `a+b` in the shell.'
    expect(plainMath(code)).toBe(code)
  })

  it('keeps a price that happens to start with a dollar sign', () => {
    expect(plainMath('The ticket costs $20 and the drink another $5.')).toBe('The ticket costs $20 and the drink another $5.')
  })

  it('fixes loose LaTeX outside maths', () => {
    expect(plainMath('a força é F = m \\times a')).toBe('a força é F = m × a')
  })

  it('tidies bare formula shapes written outside maths', () => {
    expect(plainMath('resistances add reciprocally (1/R_{total} = 1/R_1 + 1/R_2), I = (V)/(R), example (45)/(10) = 4.5, area x^2 and 10^{-3}'))
      .toBe('resistances add reciprocally (1/Rₜₒₜₐₗ = 1/R₁ + 1/R₂), I = V/R, example 45/10 = 4.5, area x² and 10⁻³')
  })
})

describe('tidyAnswer', () => {
  it('applies both cleanups', () => {
    const answer = 'Sure! You asked about the formula of density. Density is $\\dfrac{m}{V}$.'
    expect(tidyAnswer(answer, 'What is the formula of density?')).toBe('Density is m/V.')
  })
})

describe('splitThinking', () => {
  it('splits the LFM3 stream into hidden thinking and the visible answer', () => {
    const raw = 'Let me work this out. 7 times 8 equals 56.</think>The answer is 56.'
    expect(splitThinking(raw)).toEqual({ content: 'The answer is 56.', reasoning: 'Let me work this out. 7 times 8 equals 56.' })
  })

  it('leaves a clean answer untouched', () => {
    const raw = 'Cairo is the capital of Egypt, and it sits on the Nile.'
    expect(splitThinking(raw)).toEqual({ content: raw, reasoning: '' })
  })

  it('strips a stray opening think marker and keeps only the answer', () => {
    const raw = '<think>Some chain of thought</think>The output.'
    expect(splitThinking(raw)).toEqual({ content: 'The output.', reasoning: 'Some chain of thought' })
  })

  it('does not split an inner deal - reasoning is everything before the first closing marker', () => {
    const raw = 'thinking</think>first answer</think>trailing'
    expect(splitThinking(raw)).toEqual({ content: 'first answer</think>trailing', reasoning: 'thinking' })
  })

  it('flags a thinking block that never closed once it is long enough', () => {
    expect(isUnterminatedThinking('still thinking')).toBe(false)
    expect(isUnterminatedThinking('x'.repeat(6100))).toBe(true)
    expect(isUnterminatedThinking('x'.repeat(1200) + '</think>done')).toBe(false)
  })
})

describe('t', () => {
  it('defaults to English', () => {
    expect(t('Download')).toBe('Download')
  })

  it('translates a known key when Arabic is active', () => {
    applyUiLanguage('ar')
    try {
      expect(ar['Download']).toBeTruthy()
      expect(t('Download')).toBe(ar['Download'])
    } finally {
      applyUiLanguage('en')
    }
  })

  it('returns the key itself when there is no translation', () => {
    applyUiLanguage('ar')
    try {
      expect(t('a sentence that definitely has no entry 12345')).toBe('a sentence that definitely has no entry 12345')
    } finally {
      applyUiLanguage('en')
    }
  })
})

describe('tf', () => {
  it('substitutes placeholders in order', () => {
    expect(tf('{value} tokens', { value: 512 })).toContain('512')
  })

  it('leaves unknown placeholders untouched', () => {
    expect(tf('max {value}', {})).toContain('{value}')
  })
})

describe('join', () => {
  it('skips falsy parts', () => {
    expect(join(['a', false, 'b', undefined, 'c'])).toBe('a · b · c')
  })
})

describe('locale dictionary', () => {
  it('contains the dictionary-building keys with non-empty values', () => {
    const sample = [
      'Today', 'Yesterday', 'Earlier',
      'Search conversations', 'Search results',
      'A newer Locy is available',
    ]
    for (const key of sample) {
      expect(ar[key], `missing Arabic string for ${JSON.stringify(key)}`).toBeTruthy()
    }
  })

  it('has no empty translations', () => {
    for (const [key, value] of Object.entries(ar)) {
      expect(String(value).trim().length, `empty translation for ${JSON.stringify(key)}`).toBeGreaterThan(0)
    }
  })
})
