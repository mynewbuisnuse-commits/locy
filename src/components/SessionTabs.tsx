// LOCY — this app was made by Abalayla (Ammar)
import { cn } from '@/lib/utils'
import { t } from '@/lib/i18n'
import { sessionTabList } from '@/lib/lucy-identity'
import type { ReactNode } from 'react'
import {
  BookOpenText, CheckCircle2, ClipboardCheck, Code2, FilePenLine,
  FileText, Layers, Link2, ListTree, Quote, Sparkles,
  TriangleAlert, type LucideIcon,
} from 'lucide-react'

import type { SessionTag } from '@/lib/lucy-identity'

interface SessionTabsProps {
  tag: SessionTag
  activeId: string
  onChange: (id: string) => void
  actions?: Record<string, ReactNode>
}

const TAB_ICONS: Record<string, LucideIcon> = {
  Summaries: FileText,
  Exams: ClipboardCheck,
  Flashcards: Layers,
  'My Mistakes': TriangleAlert,
  Code: Code2,
  'Suggested Code': Sparkles,
  References: Link2,
  Outline: ListTree,
  Drafts: FilePenLine,
  Final: CheckCircle2,
  'Chapter Summaries': BookOpenText,
  'Saved Quotes': Quote,
}

export function SessionTabs({ tag, activeId, onChange, actions }: SessionTabsProps) {
  const tabs = sessionTabList(tag)
  const otherTabs = tabs.filter((tab) => tab !== 'Chat')
  if (otherTabs.length === 0 && !actions) return null
  return (
    <div className="session-tabs">
      <div className="session-tabs__bar">
        {otherTabs.map((tab) => {
          const Icon = TAB_ICONS[tab]
          return (
          <button
            key={tab}
            type="button"
            className={cn('session-tab', activeId === tab && 'is-active')}
            onClick={() => onChange(tab)}
            aria-label={t(tab)}
          >
            {Icon && <span className="session-tab__icon"><Icon size={16} strokeWidth={1.8} aria-hidden="true" /></span>}
            <span className="session-tab__label">{t(tab)}</span>
          </button>
          )
        })}
      </div>
      {actions && (
        <div className="session-tabs__actions">
          {Object.entries(actions).map(([key, node]) => (
            <span key={key}>{node}</span>
          ))}
        </div>
      )}
    </div>
  )
}
