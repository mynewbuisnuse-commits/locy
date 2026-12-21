// LOCY — this app was made by Abalayla (Ammar)
import { afterEach, describe, expect, it, vi } from 'vitest'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

vi.mock('electron', () => {
  const safeStorage = {
    isEncryptionAvailable: () => false,
    encryptString: (value: string) => Buffer.from(value),
    decryptString: (value: Buffer) => value.toString(),
  }
  const api = { app: undefined, safeStorage }
  return { ...api, default: api }
})

interface SearchHit {
  pageStart: number
  pageEnd: number
  score: number
}

interface ReaderStoreModule {
  searchSources(sourceIds: string[], query: string, perSource?: number): Promise<SearchHit[]>
}

interface ChunkFixture {
  pageStart: number
  pageEnd: number
  text: string
  normalizedText: string
}

const roots: string[] = []
const previousUserData = process.env.LOCY_USER_DATA

async function loadReader() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'locy-reader-'))
  roots.push(root)
  process.env.LOCY_USER_DATA = root
  vi.resetModules()
  const reader = await import('../electron/lib/reader-store.js') as unknown as ReaderStoreModule
  return { root, reader }
}

async function writeSource(root: string, id: string, chunks: ChunkFixture[]) {
  const dir = path.join(root, 'sources', id)
  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(path.join(dir, 'chunks.json'), JSON.stringify(chunks), 'utf8')
  const totalTokens = chunks.reduce((sum, chunk) => sum + chunk.normalizedText.split(' ').filter(Boolean).length, 0)
  await fs.writeFile(path.join(dir, 'index.json'), JSON.stringify({
    documentCount: chunks.length,
    avgdl: chunks.length ? totalTokens / chunks.length : 0,
    df: {},
  }), 'utf8')
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })))
  if (previousUserData === undefined) delete process.env.LOCY_USER_DATA
  else process.env.LOCY_USER_DATA = previousUserData
  vi.resetModules()
})

describe('reader store search ranking', () => {
  it('answers explain deepfake from the deepfake pages first', async () => {
    const { root, reader } = await loadReader()
    const id = crypto.randomUUID()
    const chunks: ChunkFixture[] = []
    for (let page = 1; page <= 25; page += 1) {
      chunks.push({
        pageStart: page,
        pageEnd: page,
        text: `Chapter notes for page ${page}.`,
        normalizedText: `chapter notes for page ${page}`,
      })
    }
    chunks.push({ pageStart: 140, pageEnd: 140, text: 'Deepfake media.', normalizedText: 'deepfake media' })
    chunks.push({ pageStart: 141, pageEnd: 141, text: 'Deepfake detection.', normalizedText: 'deepfake detection' })
    await writeSource(root, id, chunks)

    const hits = await reader.searchSources([id], 'explain deepfake')

    expect(hits.slice(0, 2).map((hit) => hit.pageStart)).toEqual([140, 141])
  })

  it('keeps the rare term ahead when a common term is not a stopword', async () => {
    const { root, reader } = await loadReader()
    const id = crypto.randomUUID()
    const chunks: ChunkFixture[] = []
    for (let page = 1; page <= 20; page += 1) {
      chunks.push({
        pageStart: page,
        pageEnd: page,
        text: 'Chapter '.repeat(8).trim(),
        normalizedText: 'chapter chapter chapter chapter chapter chapter chapter chapter',
      })
    }
    chunks.push({ pageStart: 140, pageEnd: 140, text: 'Deepfake media.', normalizedText: 'deepfake media' })
    chunks.push({ pageStart: 141, pageEnd: 141, text: 'Deepfake detection.', normalizedText: 'deepfake detection' })
    await writeSource(root, id, chunks)

    const hits = await reader.searchSources([id], 'chapter deepfake')

    expect(hits.slice(0, 2).map((hit) => hit.pageStart)).toEqual([140, 141])
  })

  it('falls back to the normal ranking when every term is common', async () => {
    const { root, reader } = await loadReader()
    const id = crypto.randomUUID()
    await writeSource(root, id, [
      { pageStart: 1, pageEnd: 1, text: 'Chapter lesson.', normalizedText: 'chapter lesson' },
      { pageStart: 2, pageEnd: 2, text: 'Chapter chapter lesson lesson.', normalizedText: 'chapter chapter lesson lesson' },
    ])

    const hits = await reader.searchSources([id], 'chapter lesson')

    expect(hits.map((hit) => hit.pageStart)).toEqual([2, 1])
  })
})
