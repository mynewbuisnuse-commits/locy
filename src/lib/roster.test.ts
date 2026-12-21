// LOCY — this app was made by Abalayla (Ammar)
import { describe, expect, it } from 'vitest'
import { CURATED_MODELS } from '@/lib/models'
import { estimateWordsPerSecond, pickForJob, rosterFor, speedFeel, type DeviceProfile } from '@/lib/roster'

const GB = 1024 ** 3
const laptop = (ramGb: number, vramGb = 0): DeviceProfile => ({ ramBytes: ramGb * GB, vramBytes: vramGb * GB, mobile: false })
const model = (id: string) => CURATED_MODELS.find((entry) => entry.id === id)!

describe('estimateWordsPerSecond', () => {
  it('is faster for smaller models on the same machine', () => {
    const device = laptop(16)
    expect(estimateWordsPerSecond(model('qwen3-0.6b'), device)).toBeGreaterThan(estimateWordsPerSecond(model('qwen3-8b'), device))
  })
  it('is faster with a GPU that holds the whole model', () => {
    expect(estimateWordsPerSecond(model('qwen3-4b'), laptop(16, 8))).toBeGreaterThan(estimateWordsPerSecond(model('qwen3-4b'), laptop(16)))
  })
  it('is zero when the model cannot run, or the device is unknown', () => {
    expect(estimateWordsPerSecond(model('qwen3-32b'), laptop(8))).toBe(0)
    expect(estimateWordsPerSecond(model('qwen3-4b'), { ramBytes: 0, vramBytes: 0, mobile: false })).toBe(0)
  })
})

describe('speedFeel', () => {
  it('uses reading speed as the yardstick', () => {
    expect(speedFeel(12)).toBe('blazing')
    expect(speedFeel(4.5)).toBe('comfy')
    expect(speedFeel(2.5)).toBe('steady')
    expect(speedFeel(0.8)).toBe('slow')
    expect(speedFeel(0)).toBe('none')
  })
})

describe('pickForJob', () => {
  it('suggests the strongest Arabic model a big machine can run', () => {
    expect(pickForJob('arabic', laptop(32))?.id).toBe('allam-7b')
  })
  it('falls back to a smaller Arabic model on a modest machine', () => {
    const pick = pickForJob('arabic', laptop(8))
    expect(pick).not.toBeNull()
    expect(pick!.minRamGb).toBeLessThanOrEqual(8)
  })
  it('never suggests something that cannot run', () => {
    for (const job of ['quick', 'think', 'arabic', 'old'] as const) {
      const pick = pickForJob(job, laptop(4))
      if (pick) expect(pick.minRamGb * 1.25).toBeLessThanOrEqual(4)
    }
  })
  it('returns null for the images job, which is handled separately', () => {
    expect(pickForJob('images', laptop(16))).toBeNull()
  })
})

describe('rosterFor', () => {
  it('gives unknown models a stable mood', () => {
    expect(rosterFor('my-weird-model')).toEqual(rosterFor('my-weird-model'))
  })
  it('knows the catalog', () => {
    expect(rosterFor('qwen3-8b').voice).toMatch(/thinker/i)
  })
})
