// LOCY — this app was made by Abalayla (Ammar)
import { describe, expect, it } from 'vitest'
import { pickDefaultCatalogFile, pickDefaultCatalogFiles } from '@/lib/catalogPick'
import { modelDisplayName } from '@/lib/models'

describe('pickDefaultCatalogFiles', () => {
  it('prefers Q4_K_M and keeps the mmproj projector beside it', () => {
    const files = [
      { filename: 'model-Q8_0.gguf', parts: ['model-Q8_0.gguf'], sizeBytes: 900, quantization: 'Q8_0' },
      { filename: 'model-Q4_K_M.gguf', parts: ['model-Q4_K_M.gguf'], sizeBytes: 500, quantization: 'Q4_K_M', sha256: 'abc' },
      { filename: 'mmproj-model.gguf', parts: ['mmproj-model.gguf'], sizeBytes: 200, quantization: null, projector: true },
    ]
    expect(pickDefaultCatalogFiles(files).map((file) => file.filename)).toEqual([
      'model-Q4_K_M.gguf',
      'mmproj-model.gguf',
    ])
  })

  it('expands a split GGUF into its parts in order', () => {
    const files = [
      {
        filename: 'big-Q4_K_M.gguf', split: true,
        parts: ['big-Q4_K_M-00001-of-00002.gguf', 'big-Q4_K_M-00002-of-00002.gguf'],
        sizeBytes: 3000, quantization: 'Q4_K_M',
      },
    ]
    const resolved = pickDefaultCatalogFiles(files)
    expect(resolved.map((file) => file.filename)).toEqual([
      'big-Q4_K_M-00001-of-00002.gguf',
      'big-Q4_K_M-00002-of-00002.gguf',
    ])
    expect(resolved.every((file) => file.sizeBytes === 0)).toBe(true)
  })

  it('skips a quant that does not fit when a fitting one exists', () => {
    const files = [
      { filename: 'a-Q4_K_M.gguf', parts: ['a-Q4_K_M.gguf'], sizeBytes: 100, quantization: 'Q4_K_M', compatibility: { status: 'insufficient' } },
      { filename: 'a-Q4_0.gguf', parts: ['a-Q4_0.gguf'], sizeBytes: 90, quantization: 'Q4_0', compatibility: { status: 'cpu' } },
    ]
    expect(pickDefaultCatalogFile(files)?.filename).toBe('a-Q4_K_M.gguf')
  })

  it('returns nothing for a repo without a GGUF main file', () => {
    expect(pickDefaultCatalogFiles([
      { filename: 'mmproj.gguf', parts: ['mmproj.gguf'], sizeBytes: 10, quantization: null, projector: true },
    ])).toEqual([])
  })
})

describe('modelDisplayName', () => {
  it('shows the bundled model as layla-llm', () => {
    expect(modelDisplayName({ stem: 'layla-llm-silver-Q4_K_M', filename: 'layla-llm-silver-Q4_K_M.gguf' })).toBe('layla-llm')
    expect(modelDisplayName('layla-llm-silver-Q4_K_M.gguf')).toBe('layla-llm')
  })

  it('cleans quant noise off other names', () => {
    expect(modelDisplayName('Qwen3-8B-Q4_K_M.gguf')).toBe('Qwen3 8B')
    expect(modelDisplayName({ filename: 'unclelean.gguf' })).toBe('unclelean')
  })
})
