// LOCY — this app was made by Abalayla (Ammar)
import { afterEach, describe, expect, it, vi } from 'vitest'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'

vi.mock('electron', () => {
  const safeStorage = {
    isEncryptionAvailable: () => false,
    encryptString: (value: string) => Buffer.from(value),
    decryptString: (value: Buffer) => value.toString(),
  }
  const api = { app: undefined, safeStorage }
  return { ...api, default: api }
})

interface PublicDownload {
  id: string
  status: string
  destination: string
  sha256?: string | null
  verified?: boolean
  error?: string | null
}

interface DownloadManagerLike {
  init(): Promise<void>
  list(): PublicDownload[]
  enqueue(input: Record<string, unknown>): Promise<PublicDownload>
  pause(id: string): Promise<unknown>
  shutdown(): void
}

interface StoreLike {
  updateSettings(patch: Record<string, unknown>): unknown
}

const roots: string[] = []
const servers: http.Server[] = []
const managers: DownloadManagerLike[] = []
const previousUserData = process.env.LOCY_USER_DATA

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function loadDownloads(existingRoot?: string) {
  const root = existingRoot || await fs.mkdtemp(path.join(os.tmpdir(), 'locy-downloads-'))
  if (!existingRoot) roots.push(root)
  process.env.LOCY_USER_DATA = root
  vi.resetModules()
  const downloadsModule = await import('../electron/lib/downloads.js') as unknown as { downloads: DownloadManagerLike }
  const storeModule = await import('../electron/lib/store.js') as unknown as StoreLike
  const dirs = {
    modelsDir: path.join(root, 'models'),
    downloadsDir: path.join(root, 'downloads'),
    backupDir: path.join(root, 'backups'),
  }
  await Promise.all(Object.values(dirs).map((dir) => fs.mkdir(dir, { recursive: true })))
  storeModule.updateSettings({
    paths: dirs,
    downloads: { maxConcurrent: 1, autoResume: false },
  })
  await downloadsModule.downloads.init()
  managers.push(downloadsModule.downloads)
  return { root, ...dirs, downloads: downloadsModule.downloads }
}

async function serve(body: Buffer) {
  const server = http.createServer((_request, response) => {
    response.writeHead(200, {
      'Content-Length': body.length,
      'Content-Type': 'application/octet-stream',
    })
    response.end(body)
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address() as AddressInfo
  return `http://127.0.0.1:${address.port}/model.gguf`
}

async function waitForStatus(downloads: DownloadManagerLike, id: string, status: string) {
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    const item = downloads.list().find((entry) => entry.id === id)
    if (item?.status === status) {
      await sleep(180)
      return item
    }
    await sleep(25)
  }
  throw new Error(`Download did not reach ${status}: ${JSON.stringify(downloads.list())}`)
}

afterEach(async () => {
  for (const manager of managers.splice(0)) manager.shutdown()
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => {
    server.closeAllConnections?.()
    server.close(() => resolve())
  })))
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })))
  if (previousUserData === undefined) delete process.env.LOCY_USER_DATA
  else process.env.LOCY_USER_DATA = previousUserData
  vi.resetModules()
})

describe('download integrity', () => {
  it('completes and marks a file verified when its SHA-256 matches', async () => {
    const { downloads, downloadsDir } = await loadDownloads()
    const body = Buffer.concat([Buffer.from('GGUF'), Buffer.from('locy-download-test')])
    const sha256 = crypto.createHash('sha256').update(body).digest('hex')
    const url = await serve(body)

    const queued = await downloads.enqueue({
      url,
      filename: 'sample.gguf',
      destinationDir: downloadsDir,
      sizeBytes: body.length,
      sha256: sha256.toUpperCase(),
    })
    const completed = await waitForStatus(downloads, queued.id, 'completed')

    expect(completed.verified).toBe(true)
    expect(completed.sha256).toBe(sha256)
    expect(await fs.readFile(completed.destination)).toEqual(body)
    await expect(fs.stat(`${completed.destination}.locy-part`)).rejects.toThrow()
  })

  it('rejects a checksum mismatch and discards the partial file', async () => {
    const { downloads, downloadsDir } = await loadDownloads()
    const body = Buffer.concat([Buffer.from('GGUF'), Buffer.from('locy-download-test')])
    const url = await serve(body)

    const queued = await downloads.enqueue({
      url,
      filename: 'sample.gguf',
      destinationDir: downloadsDir,
      sizeBytes: body.length,
      sha256: '0'.repeat(64),
    })
    const failed = await waitForStatus(downloads, queued.id, 'failed')

    expect(failed.error).toMatch(/SHA-256 checksum/)
    expect(failed.verified).toBe(false)
    expect(failed.sha256).toBe('0'.repeat(64))
    await expect(fs.stat(failed.destination)).rejects.toThrow()
    await expect(fs.stat(`${failed.destination}.locy-part`)).rejects.toThrow()
  })

  it('does not trust an existing destination file whose checksum differs', async () => {
    const { downloads, downloadsDir } = await loadDownloads()
    const body = Buffer.concat([Buffer.from('GGUF'), Buffer.from('locy-download-test')])
    const sha256 = crypto.createHash('sha256').update(body).digest('hex')
    const destination = path.join(downloadsDir, 'sample.gguf')
    await fs.writeFile(destination, Buffer.alloc(body.length, 88))
    const url = await serve(body)

    const queued = await downloads.enqueue({
      url,
      filename: 'sample.gguf',
      destinationDir: downloadsDir,
      sizeBytes: body.length,
      sha256,
    })
    const completed = await waitForStatus(downloads, queued.id, 'completed')

    expect(completed.verified).toBe(true)
    expect(await fs.readFile(destination)).toEqual(body)
  })

  it('verifies a complete partial file when the server answers a resume with 416', async () => {
    const { downloads, downloadsDir } = await loadDownloads()
    const body = Buffer.concat([Buffer.from('GGUF'), Buffer.from('locy-download-test')])
    const sha256 = crypto.createHash('sha256').update(body).digest('hex')
    const destination = path.join(downloadsDir, 'sample.gguf')
    await fs.writeFile(`${destination}.locy-part`, body)
    const server = http.createServer((request, response) => {
      if (request.headers.range === `bytes=${body.length}-`) {
        response.writeHead(416, { 'Content-Range': `bytes */${body.length}` })
        response.end()
        return
      }
      response.writeHead(206, { 'Content-Length': body.length })
      response.end(body)
    })
    servers.push(server)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address() as AddressInfo
    const url = `http://127.0.0.1:${address.port}/model.gguf`

    const queued = await downloads.enqueue({
      url,
      filename: 'sample.gguf',
      destinationDir: downloadsDir,
      sizeBytes: body.length,
      sha256,
    })
    const completed = await waitForStatus(downloads, queued.id, 'completed')

    expect(completed.verified).toBe(true)
    expect(await fs.readFile(destination)).toEqual(body)
    await expect(fs.stat(`${destination}.locy-part`)).rejects.toThrow()
  })

  it('persists the expected checksum across a manager restart', async () => {
    const first = await loadDownloads()
    const body = Buffer.concat([Buffer.from('GGUF'), Buffer.from('locy-download-test')])
    const sha256 = crypto.createHash('sha256').update(body).digest('hex')
    const url = await serve(body)
    const queued = await first.downloads.enqueue({
      url,
      filename: 'sample.gguf',
      destinationDir: first.downloadsDir,
      sizeBytes: body.length,
      sha256,
    })

    await first.downloads.pause(queued.id)
    await sleep(180)
    first.downloads.shutdown()

    const second = await loadDownloads(first.root)
    const restored = second.downloads.list().find((item) => item.id === queued.id)
    expect(restored?.status).toBe('paused')
    expect(restored?.sha256).toBe(sha256)
    expect(restored?.verified).toBe(false)
  })
})
