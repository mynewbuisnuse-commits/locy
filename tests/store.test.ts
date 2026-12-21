// LOCY — this app was made by Abalayla (Ammar)
import { afterEach, describe, expect, it, vi } from 'vitest'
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

interface SettingsLike {
  version: number
  locale: { uiLanguage: string }
  paths: { modelsDir: string; downloadsDir: string; backupDir: string }
  model: { maxTokens: number; temperature: number; topP: number }
  downloads: { maxConcurrent: number; autoResume: boolean }
}

interface StoreLike {
  readSettings(): SettingsLike
  updateSettings(patch: Record<string, unknown>): SettingsLike
  resetSettings(): SettingsLike
  setSecret(key: string, value: string | null): { stored: boolean; encrypted: boolean }
  getSecret(key: string): string | null
  hasSecret(key: string): boolean
}

const roots: string[] = []
const previousUserData = process.env.LOCY_USER_DATA

async function loadStore(existingRoot?: string) {
  const root = existingRoot || await fs.mkdtemp(path.join(os.tmpdir(), 'locy-store-'))
  if (!existingRoot) roots.push(root)
  process.env.LOCY_USER_DATA = root
  vi.resetModules()
  const store = await import('../electron/lib/store.js') as unknown as StoreLike
  const dirs = {
    modelsDir: path.join(root, 'models'),
    downloadsDir: path.join(root, 'downloads'),
    backupDir: path.join(root, 'backups'),
  }
  await Promise.all(Object.values(dirs).map((dir) => fs.mkdir(dir, { recursive: true })))
  store.updateSettings({ paths: dirs })
  return { root, store }
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })))
  if (previousUserData === undefined) delete process.env.LOCY_USER_DATA
  else process.env.LOCY_USER_DATA = previousUserData
  vi.resetModules()
})

describe('settings store', () => {
  it('merges nested settings and clamps numeric limits', async () => {
    const { store } = await loadStore()

    const updated = store.updateSettings({
      locale: { uiLanguage: 'ar' },
      downloads: { maxConcurrent: 99 },
      model: { maxTokens: 10, temperature: 99, topP: 0 },
    })

    expect(updated.locale.uiLanguage).toBe('ar')
    expect(updated.downloads.maxConcurrent).toBe(6)
    expect(updated.model.maxTokens).toBe(128)
    expect(updated.model.temperature).toBe(2)
    expect(updated.model.topP).toBe(0.05)
  })

  it('persists settings and secrets through the configured user-data directory', async () => {
    const first = await loadStore()
    first.store.updateSettings({ locale: { uiLanguage: 'ar' } })
    expect(first.store.setSecret('hfToken', 'test-token-value')).toEqual({ stored: true, encrypted: false })
    expect(first.store.getSecret('hfToken')).toBe('test-token-value')
    expect(first.store.hasSecret('hfToken')).toBe(true)

    const second = await loadStore(first.root)
    expect(second.store.readSettings().locale.uiLanguage).toBe('ar')
    expect(second.store.getSecret('hfToken')).toBe('test-token-value')

    expect(second.store.setSecret('hfToken', null)).toEqual({ stored: false, encrypted: false })
    expect(second.store.getSecret('hfToken')).toBeNull()
    expect(second.store.hasSecret('hfToken')).toBe(false)
  })

  it('restores defaults on reset', async () => {
    const { store } = await loadStore()
    store.updateSettings({ locale: { uiLanguage: 'ar' }, downloads: { maxConcurrent: 5 } })

    const reset = store.resetSettings()

    expect(reset.version).toBe(6)
    expect(reset.locale.uiLanguage).toBe('en')
    expect(reset.downloads.maxConcurrent).toBe(2)
  })

  it('replaces object values with null or primitives', async () => {
    const { store } = await loadStore()
    store.updateSettings({ connect: { origin: 'https://example.test', lastCode: 'abc', lastPairedAt: 1 } })

    const cleared = store.updateSettings({ connect: null }) as unknown as Record<string, unknown>
    expect(cleared.connect).toBeNull()

    const renamed = store.updateSettings({ connect: 'offline' }) as unknown as Record<string, unknown>
    expect(renamed.connect).toBe('offline')
  })

  it('keeps deep merging for plain objects', async () => {
    const { store } = await loadStore()

    store.updateSettings({ locale: { uiLanguage: 'ar' } })
    const settings = store.readSettings() as unknown as Record<string, Record<string, unknown>>

    expect(settings.locale.uiLanguage).toBe('ar')
    expect(settings.locale.format).toBe('system')
    expect(settings.general.startView).toBe('/chat')
  })

  it('replaces arrays instead of merging them', async () => {
    const { store } = await loadStore()
    store.updateSettings({ custom: { list: [1, 2, 3], keep: true } })

    const updated = store.updateSettings({ custom: { list: [9] } }) as unknown as Record<string, Record<string, unknown>>

    expect(updated.custom.list).toEqual([9])
    expect(updated.custom.keep).toBe(true)
  })

  it('does not coerce null numeric values into clamp limits', async () => {
    const { store } = await loadStore()

    const updated = store.updateSettings({ model: { temperature: null } }) as unknown as Record<string, Record<string, unknown>>

    expect(updated.model.temperature).toBeNull()
  })

  it('does not crash when a clamped section is replaced with null', async () => {
    const { store } = await loadStore()

    expect(() => store.updateSettings({ model: null })).not.toThrow()
    expect((store.readSettings() as unknown as Record<string, unknown>).model).toBeNull()
  })
})
