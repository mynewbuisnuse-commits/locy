// LOCY — this app was made by Abalayla (Ammar)
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export async function runFile(file, args = [], options = {}) {
  try {
    const { stdout, stderr } = await execFileAsync(file, args, {
      windowsHide: true,
      timeout: options.timeout ?? 10_000,
      maxBuffer: options.maxBuffer ?? 8 * 1024 * 1024,
      encoding: 'utf8',
      ...options,
    })
    return { ok: true, stdout: stdout ?? '', stderr: stderr ?? '' }
  } catch (error) {
    return {
      ok: false,
      stdout: error.stdout ?? '',
      stderr: error.stderr ?? '',
      error: error.message,
      code: error.code,
    }
  }
}

export async function powershell(script, timeout = 8_000) {
  return runFile(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
    { timeout, windowsHide: true },
  )
}

export async function parseJsonOutput(result) {
  if (!result.ok || !result.stdout.trim()) return null
  try {
    return JSON.parse(result.stdout.trim())
  } catch {
    return null
  }
}
