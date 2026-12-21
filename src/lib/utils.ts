// LOCY — this app was made by Abalayla (Ammar)
import { useEffect, useRef } from 'react'
import { type LucideIcon, MessageSquare, Settings2 } from 'lucide-react'
import { t } from '@/lib/i18n'
import type { AppEventMessage, HardwareSnapshot } from '@/types'

export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ')
}

export function useAppEvent(
  channel: string,
  handler: (payload: Record<string, unknown>, message: AppEventMessage) => void,
) {
  const handlerRef = useRef(handler)
  handlerRef.current = handler

  useEffect(() => {
    const listener = (event: Event) => {
      const message = (event as CustomEvent<AppEventMessage>).detail
      if (!message || message.channel !== channel) return
      handlerRef.current(message.payload, message)
    }
    window.addEventListener('locy:app-event', listener)
    return () => window.removeEventListener('locy:app-event', listener)
  }, [channel])
}

export function formatBytes(bytes?: number | null, options: { decimals?: number; unknown?: string } = {}): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return options.unknown ?? '—'
  if (bytes === 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  const value = bytes / 1024 ** index
  const decimals = options.decimals ?? (index === 0 ? 0 : value >= 100 ? 0 : value >= 10 ? 1 : 2)
  return `${value.toFixed(decimals)} ${units[index]}`
}

export function formatNumber(value?: number | null): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  const abs = Math.abs(value)
  if (abs >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(abs >= 10_000_000_000 ? 1 : 2)}B`
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(abs >= 10_000_000 ? 1 : 2)}M`
  if (abs >= 1_000) return `${(value / 1_000).toFixed(abs >= 10_000 ? 0 : 1)}k`
  return new Intl.NumberFormat().format(value)
}

export function formatParams(value?: number | null): string {
  if (!value || !Number.isFinite(value)) return '—'
  if (value >= 1_000_000_000) {
    const b = value / 1_000_000_000
    return `${b >= 100 ? b.toFixed(0) : b >= 10 ? b.toFixed(1) : b.toFixed(2)}B`
  }
  if (value >= 1_000_000) {
    const m = value / 1_000_000
    return `${m >= 100 ? m.toFixed(0) : m.toFixed(1)}M`
  }
  return new Intl.NumberFormat().format(value)
}


export function formatDuration(seconds?: number | null): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '—'
  if (seconds < 1) return '<1s'
  if (seconds < 60) return `${Math.round(seconds)}s`
  if (seconds < 3600) {
    const minutes = Math.floor(seconds / 60)
    const rest = Math.round(seconds % 60)
    return `${minutes}m ${rest}s`
  }
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  if (hours < 24) return `${hours}h ${minutes}m`
  const days = Math.floor(hours / 24)
  return `${days}d ${hours % 24}h`
}

export function formatMs(ms?: number | null): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '—'
  if (ms < 1000) return `${Math.round(ms)} ms`
  return `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`
}


export function shortModelName(id?: string | null): string {
  if (!id) return 'No model'
  const base = (id.split(/[\\/]/).pop() || id).replace(/\.gguf$/i, '')
  const clean = base.replace(/[-_.](iq\d[\w]*|q\d[\w]*|bf16|fp16|f16|f32|fp32)$/i, '')
  if (clean.length <= 20) return clean
  return clean.split(/[-_]/).slice(0, 2).join('-')
}


export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function errorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  const clean = raw
    .replace(/^Error invoking remote method '[^']+':\s*/i, '')
    .replace(/^Error:\s*/i, '')
    .trim()
  if (/^VISION_NOT_SUPPORTED$/i.test(clean) || (/image/i.test(clean) && /(not supported|mmproj|multimodal|vision)/i.test(clean))) {
    return t('This model cannot see images. Pick a vision model from the Vision tab in the catalog.')
  }
  if (clean === 'VISION_MODEL_MISSING') return t('The bundled vision model is missing. Reinstall Locy.')
  if (clean === 'VISION_PROJECTOR_MISSING') return t('The vision projector is missing beside the SmolVLM files.')
  if (clean === 'VISION_START_FAILED') return t('The vision model did not start. Try again in a moment.')
  if (/^VISION_DESCRIBE_(FAILED|EMPTY)/i.test(clean)) return t('The vision model could not read that image. Try again in a moment.')
  if (clean === 'MODEL_TOO_LARGE_FOR_DEVICE') return t('This model is too large for this computer. Pick a smaller quant from the catalog.')
  return t(clean)
}


export function extensionFromName(name: string): string {
  const match = name.match(/\.([a-z0-9]+)$/i)
  return match ? match[1].toLowerCase() : ''
}

export function truncate(value: string, length = 140): string {
  if (value.length <= length) return value
  return `${value.slice(0, length - 1).trimEnd()}…`
}

export function localFileUrl(file?: string | null): string | null {
  if (!file) return null
  const bytes = new TextEncoder().encode(file)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  const encoded = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
  return `locy-file://local/${encoded}`
}

export function attachmentSource(attachment: { thumbnail?: string; url?: string; path?: string }): string | null {
  return attachment.thumbnail || attachment.url || localFileUrl(attachment.path)
}

export function languageForExt(ext?: string | null): string {
  const map: Record<string, string> = {
    ts: 'typescript', tsx: 'tsx', js: 'javascript', jsx: 'jsx', py: 'python', rs: 'rust',
    go: 'go', java: 'java', cs: 'csharp', cpp: 'cpp', cc: 'cpp', c: 'c', h: 'c', hpp: 'cpp',
    rb: 'ruby', php: 'php', sh: 'bash', bash: 'bash', ps1: 'powershell', css: 'css', scss: 'scss',
    html: 'html', xml: 'xml', json: 'json', yaml: 'yaml', yml: 'yaml', toml: 'ini', sql: 'sql',
    md: 'markdown', mdx: 'markdown', swift: 'swift', kt: 'kotlin', lua: 'lua',
  }
  return map[(ext || '').toLowerCase()] || 'text'
}


const KEY = 'locy.fx'

export function installMotion() {
  if (typeof document === 'undefined') return
  const root = document.documentElement

  try { window.localStorage.removeItem(KEY) } catch {  }
  delete root.dataset.fx

  if (root.dataset.motion === 'off') return
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
}

export function useChromeInsets() {
  useEffect(() => {
    const root = document.documentElement
    if (typeof ResizeObserver === 'undefined') return
    const watched = new Map<string, Element>()

    const publish = () => {
      const head = document.querySelector<HTMLElement>('.chat-head')
      const zone = document.querySelector<HTMLElement>('.composer-zone')
      if (head) root.style.setProperty('--mg-head-h', `${head.offsetHeight}px`)
      if (zone) root.style.setProperty('--mg-composer-h', `${zone.offsetHeight}px`)
    }

    const observer = new ResizeObserver(publish)
    let frame = 0
    const attach = () => {
      let changed = false
      for (const selector of ['.chat-head', '.composer-zone']) {
        const el = document.querySelector(selector)
        if (el && watched.get(selector) !== el) {
          watched.get(selector) && observer.unobserve(watched.get(selector) as Element)
          watched.set(selector, el)
          observer.observe(el)
          changed = true
        }
      }
      if (changed) publish()
    }

    const schedule = () => {
      if (frame) return
      frame = window.requestAnimationFrame(() => {
        frame = 0
        attach()
      })
    }

    attach()
    const mutations = new MutationObserver(schedule)
    const host = document.getElementById('locy-main') ?? document.body
    mutations.observe(host, { childList: true, subtree: true })
    return () => {
      if (frame) window.cancelAnimationFrame(frame)
      observer.disconnect()
      mutations.disconnect()
    }
  }, [])
}


export const LOCY_MIN_RAM_BYTES = 3 * 1024 * 1024 * 1024


const GB = 1024 ** 3

type DeviceTier = 'tiny' | 'low' | 'mid' | 'high' | 'ultra'

interface GpuLike {
  name?: string | null
  vendor?: string | null
  vramTotalBytes?: number | null
}

function isIntegrated(gpu: GpuLike): boolean {
  const name = String(gpu.name || '')
  const vendor = String(gpu.vendor || '')
  if (/apple/i.test(vendor) || /apple m\d/i.test(name)) return false
  if (/intel/i.test(vendor) || /intel/i.test(name)) return !/arc/i.test(name)
  return /(uhd graphics|iris|hd graphics|radeon\(tm\) graphics|radeon graphics|vega \d+ graphics|apu)/i.test(name)
}

export function usableVram(hardware: HardwareSnapshot | null): number {
  return (hardware?.gpus || [])
    .filter((gpu) => Number(gpu.vramTotalBytes) > 0 && !isIntegrated(gpu))
    .reduce((sum, gpu) => sum + (Number(gpu.vramTotalBytes) || 0), 0)
}

export function deviceTier(hardware: HardwareSnapshot | null): DeviceTier {
  const vram = usableVram(hardware)
  const ram = hardware?.memory.totalBytes || 0
  if (vram >= 23 * GB || ram >= 47 * GB) return 'ultra'
  if (vram >= 11 * GB || ram >= 15 * GB) return 'high'
  if (vram >= 5 * GB || ram >= 7 * GB) return 'mid'
  if (ram >= 3.4 * GB) return 'low'
  return 'tiny'
}

export function tierLabel(tier: DeviceTier): string {
  const labels: Record<DeviceTier, string> = {
    tiny: 'Very light',
    low: 'Light',
    mid: 'Balanced',
    high: 'Powerful',
    ultra: 'Workstation',
  }
  return labels[tier]
}

export function tierHint(tier: DeviceTier): string {
  const hints: Record<DeviceTier, string> = {
    tiny: 'Models up to about 1 GB run here. Keep answers short.',
    low: 'Models up to about 2 GB run here on the processor.',
    mid: 'Models up to about 4 GB run here, partly on the graphics card.',
    high: 'Models up to about 8 GB run here, fully on the graphics card.',
    ultra: 'Models up to about 32 GB or more run here without trouble.',
  }
  return hints[tier]
}

export function primaryGpu(hardware: HardwareSnapshot | null) {
  const dedicated = (hardware?.gpus || [])
    .filter((gpu) => Number(gpu.vramTotalBytes) > 0 && !isIntegrated(gpu))
    .sort((a, b) => (Number(b.vramTotalBytes) || 0) - (Number(a.vramTotalBytes) || 0))
  return dedicated[0] || null
}

export function systemVolume(hardware: HardwareSnapshot | null) {
  const volumes = hardware?.storage || []
  if (!volumes.length) return null
  return volumes.find((volume) => /^[a-z]:\\?$/i.test(volume.mount)) || volumes[0]
}

interface NavItem {
  to: string
  label: string
  shortLabel?: string
  icon: LucideIcon
  end?: boolean
  title?: string
  mobile?: boolean
}

interface NavGroup {
  id: string
  label: string
  items: NavItem[]
}

export function navGroups(): NavGroup[] {
  return [
    {
      id: 'chat',
      label: t('Chat'),
      items: [
        { to: '/chat', label: t('Chat'), icon: MessageSquare, title: t('Chat'), mobile: true },
      ],
    },
  ]
}

function allNavItems(): NavItem[] {
  return navGroups().flatMap((group) => group.items)
}

export function settingsItem(): NavItem {
  return { to: '/settings', label: t('Settings'), icon: Settings2, title: t('Settings') }
}


function navItemForPath(normalized: string): NavItem | undefined {
  if (normalized.startsWith('/settings')) return settingsItem()
  return allNavItems().find((entry) => entry.to === normalized)
}





export function isKnownRoute(path: string): boolean {
  const normalized = path.length > 1 ? path.replace(/\/+$/, '') : path
  if (normalized.startsWith('/settings/')) return true
  return Boolean(navItemForPath(normalized))
}

export function installHaptics() {
  if (!window.LocyNative || typeof navigator.vibrate !== 'function') return
  document.addEventListener('pointerdown', (event) => {
    const target = event.target instanceof Element ? event.target.closest('button, a, [role="button"], [role="radio"], [role="switch"]') : null
    if (target && !(target as HTMLButtonElement).disabled) navigator.vibrate(8)
  }, { passive: true })
}
