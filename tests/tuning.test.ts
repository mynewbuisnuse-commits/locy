// LOCY — this app was made by Abalayla (Ammar)
import { describe, expect, it } from 'vitest'
import { planLaunch, estimateFit, buildLaunchLadder, firstMinimalStepIndex, parseEndpoint } from '../electron/lib/tuning.js'

const GB = 1024 * 1024 * 1024
const LAYLA_BYTES = 1_099_627_136
const header = {
  architecture: 'lfm3',
  contextLength: 128000,
  metadata: {
    'lfm3.block_count': 24,
    'lfm3.embedding_length': 2048,
    'lfm3.attention.head_count': 16,
    'lfm3.attention.head_count_kv': 4,
  },
}

describe('planLaunch on small machines', () => {
  it('runs the 1 GB model on a 4 GB laptop whose usable RAM reports ~3.2 GB', () => {
    const plan = planLaunch({
      fileBytes: LAYLA_BYTES,
      header,
      device: { totalRam: 3.2 * GB, freeRam: 0.9 * GB, gpus: [], logicalCores: 4, physicalCores: 2 },
      settings: {},
    })
    expect(plan.tooLarge).toBe(false)
    expect(plan.contextLength).toBe(4096)
    expect(plan.gpuLayers).toBe(0)
  })

  it('still refuses a model physically absurd for the RAM (6 GB on 3.2 GB)', () => {
    const plan = planLaunch({
      fileBytes: 6_000_000_000,
      header,
      device: { totalRam: 3.2 * GB, freeRam: 1.5 * GB, gpus: [], logicalCores: 4, physicalCores: 2 },
      settings: {},
    })
    expect(plan.tooLarge).toBe(true)
  })

  it('attempts even a model larger than RAM when it is not absurd (4 GB on 3.2 GB)', () => {
    const plan = planLaunch({
      fileBytes: 4_300_000_000,
      header,
      device: { totalRam: 3.2 * GB, freeRam: 1.5 * GB, gpus: [], logicalCores: 4, physicalCores: 2 },
      settings: {},
    })
    expect(plan.tooLarge).toBe(false)
  })

  it('labels the 1 GB model as CPU-fit on a small machine', () => {
    const fit = estimateFit(LAYLA_BYTES, { totalRam: 3.2 * GB, freeRam: 1.5 * GB, gpus: [] })
    expect(fit.status).toBe('cpu')
  })
})

describe('buildLaunchLadder', () => {
  const plan = {
    gpuLayers: 25, gpuLayersSafe: 12, contextLength: 4096, threads: 4, threadsBatch: 4,
    batch: 256, ubatch: 128, kvType: 'q8_0', flashAttn: 'on', warmup: false,
  }

  it('starts at the device plan and only ever reduces GPU layers', () => {
    const ladder = buildLaunchLadder(plan, 'C:\\models\\mmproj.gguf')
    expect(ladder[0].gpuLayers).toBe(25)
    expect(ladder[0].projector).toBeTruthy()
    for (let i = 1; i < ladder.length; i += 1) {
      expect(ladder[i].gpuLayers).toBeLessThanOrEqual(ladder[i - 1].gpuLayers)
    }
  })

  it('ends in flag-stripped rescue profiles at tiny contexts', () => {
    const ladder = buildLaunchLadder(plan, null)
    const last = ladder[ladder.length - 1]
    expect(last.minimal).toBe(true)
    expect(last.gpuLayers).toBe(0)
    expect(last.contextLength).toBe(512)
    expect(last.threads).toBe(1)
    expect(last.jinja).toBe(false)
    expect(last.flashAttn).toBeNull()
    expect(last.mmap).toBe(false)
    expect(last.projector).toBeNull()
    expect(firstMinimalStepIndex(ladder)).toBeGreaterThan(0)
    expect(ladder[firstMinimalStepIndex(ladder)].contextLength).toBe(1024)
  })

  it('has no duplicate steps', () => {
    const ladder = buildLaunchLadder({ ...plan, gpuLayers: 0, gpuLayersSafe: 0 }, null)
    const keys = ladder.map((s) => JSON.stringify([s.gpuLayers, s.projector, s.contextLength, s.threads, s.batch, s.mmap]))
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('includes a CPU step at the planned context', () => {
    const ladder = buildLaunchLadder(plan, 'mmproj.gguf')
    expect(ladder.some((s) => s.gpuLayers === 0 && s.contextLength === 4096)).toBe(true)
  })
})

describe('parseEndpoint', () => {
  it('degrades corrupt values to the fallback instead of throwing', () => {
    expect(parseEndpoint('not a url', 8080)).toEqual({ host: '127.0.0.1', port: '8080', origin: 'http://127.0.0.1:8080' })
    expect(parseEndpoint('', 8081).port).toBe('8081')
    expect(parseEndpoint(undefined, 8080).host).toBe('127.0.0.1')
  })

  it('normalizes localhost and preserves explicit ports', () => {
    expect(parseEndpoint('http://localhost:9999', 8080)).toEqual({ host: '127.0.0.1', port: '9999', origin: 'http://127.0.0.1:9999' })
    expect(parseEndpoint('http://127.0.0.1', 8080).port).toBe('8080')
  })
})
