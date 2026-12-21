// LOCY — this app was made by Abalayla (Ammar)
import { createServer } from 'vite'
import { spawn } from 'node:child_process'
import electronPath from 'electron'

const server = await createServer({
  configFile: './vite.config.ts',
  server: { port: 5173, strictPort: true, host: '127.0.0.1' },
})
await server.listen()
server.printUrls()

const child = spawn(electronPath, ['.'], {
  stdio: 'inherit',
  env: {
    ...process.env,
    LOCY_DEV_URL: 'http://127.0.0.1:5173',
    ELECTRON_ENABLE_LOGGING: '1',
  },
})

let closing = false

async function shutdown() {
  if (closing) return
  closing = true
  try {
    child.kill()
  } catch {
  }
  await server.close().catch(() => {})
  process.exit(0)
}

child.on('exit', () => shutdown())
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
process.on('exit', () => {
  try {
    child.kill()
  } catch {
  }
})
