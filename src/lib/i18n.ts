// LOCY — this app was made by Abalayla (Ammar)
import { ar } from '@/locales/ar'
import type { UiLanguage } from '@/types'

export type { UiLanguage }

let current: UiLanguage = 'en'

export function applyUiLanguage(next: UiLanguage): boolean {
  if (current === next) return false
  current = next
  if (typeof document === 'undefined') return true
  const root = document.documentElement
  root.lang = next
  root.dir = next === 'ar' ? 'rtl' : 'ltr'
  root.dataset.lang = next
  return true
}

export function t(text: unknown): string {
  const key = String(text ?? '')
  if (current !== 'ar') return key
  return ar[key] ?? key
}

export function tf(text: unknown, values: Record<string, string | number>): string {
  return t(text).replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match))
}

export function join(parts: (string | false | null | undefined)[], separator = ' · '): string {
  return parts.filter(Boolean).join(separator)
}
