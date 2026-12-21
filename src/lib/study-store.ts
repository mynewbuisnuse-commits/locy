// LOCY — this app was made by Abalayla (Ammar)
import type { ExamQuestion, Flashcard, ReviewItem } from '@/lib/study-engine'

export interface StudyStore {
  summaries: Array<{ id: string; title: string; text: string; createdAt: string }>
  exams: Array<{ id: string; title: string; questions: ExamQuestion[]; createdAt: string }>
  cards: Flashcard[]
  mistakes: ReviewItem[]
  notes?: Array<{ id: string; text: string; createdAt: string }>
}

const EMPTY: StudyStore = { summaries: [], exams: [], cards: [], mistakes: [] }

export function loadStudyStore(sessionId: string): StudyStore {
  try {
    return { ...EMPTY, ...JSON.parse(localStorage.getItem(`locy.study.${sessionId}`) || '{}') }
  } catch {
    return { ...EMPTY }
  }
}

export function saveStudyStore(sessionId: string, store: StudyStore) {
  try { localStorage.setItem(`locy.study.${sessionId}`, JSON.stringify(store)) } catch {  }
}

export function appendStudyNote(sessionId: string, text: string): StudyStore {
  const clean = String(text || '').trim()
  const current = loadStudyStore(sessionId)
  if (!clean || clean.length < 200) return current
  const next: StudyStore = {
    ...current,
    notes: [
      { id: crypto.randomUUID(), text: clean.slice(0, 120_000), createdAt: new Date().toISOString() },
      ...(current.notes || []),
    ].slice(0, 3),
  }
  saveStudyStore(sessionId, next)
  return next
}
