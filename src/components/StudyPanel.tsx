// LOCY — this app was made by Abalayla (Ammar)
import { useCallback, useEffect, useState } from 'react'
import { Loader2, Sparkles, Trash2, FileDown } from 'lucide-react'
import type { SourceChunk } from '@/types'
import { bridge } from '@/lib/bridge'
import { t, tf } from '@/lib/i18n'
import { errorMessage } from '@/lib/utils'
import { useToast, useRuntime } from '@/state'
import { Button, EmptyState } from '@/components/ui'
import { cn } from '@/lib/utils'
import {
  buildSourceContext, buildExamPrompt, buildFlashcardPrompt, parseExam, parseFlashcards,
  cardsFromNotes, quizFromNotes,
  gradeObjective, dueDate, isDue,
  type ExamQuestion, type Flashcard, type ReviewItem,
} from '@/lib/study-engine'
import { loadStudyStore, saveStudyStore, type StudyStore } from '@/lib/study-store'

export type StudyTab = 'Summaries' | 'Exams' | 'Flashcards' | 'My Mistakes'

export function StudyPanel({ tab, sessionId, sourceIds, folder }: { tab: StudyTab; sessionId: string; sourceIds: string[]; folder?: string | null }) {
  const { toast } = useToast()
  const { active } = useRuntime()
  const [store, setStore] = useState<StudyStore>(() => loadStudyStore(sessionId))
  const [busy, setBusy] = useState(false)

  const exportPdf = useCallback(async (title: string, body: string, filename: string) => {
    try {
      if (!folder) { toast({ title: t('No session folder yet'), tone: 'warning' }); return }
      const safeName = `${title.replace(/[<>:"/\\|?*]/g, ' ').trim() || filename}.pdf`
      const result = await bridge.sessions.exportPdf({ folder, filename: safeName, title, sections: [{ body }] })
      toast({ title: t('PDF saved'), description: result.path, tone: 'success' })
    } catch (error) {
      toast({ title: t('Export failed'), description: errorMessage(error), tone: 'error' })
    }
  }, [folder, toast])
  const update = useCallback((patch: Partial<StudyStore>) => {
    const next = { ...loadStudyStore(sessionId), ...patch }
    saveStudyStore(sessionId, next)
    setStore(next)
  }, [sessionId])

  useEffect(() => { setStore(loadStudyStore(sessionId)) }, [sessionId])

  useEffect(() => {
    const onNotes = (event: Event) => {
      const detail = (event as CustomEvent<{ conversationId?: string }>).detail || {}
      if (detail.conversationId !== sessionId) return
      setStore(loadStudyStore(sessionId))
    }
    window.addEventListener('locy:study-notes', onNotes)
    return () => window.removeEventListener('locy:study-notes', onNotes)
  }, [sessionId])

  const gatherContext = useCallback(async (query: string): Promise<{ context: string; hits: SourceChunk[]; scope: string } | null> => {
    if (!sourceIds.length) return null
    const hits = await bridge.sources.search({ ids: sourceIds, query, perSource: 4 })
    if (!hits.length) return null
    return { context: buildSourceContext(hits), hits, scope: 'the sources' }
  }, [sourceIds])

  const generate = useCallback(async (kind: StudyTab) => {
    if (!active) { toast({ title: t('Add a model first'), tone: 'error' }); return }
    setBusy(true)
    try {
      if (kind === 'Summaries') {
        const data = await gatherContext('main points summary')
        if (!data) { toast({ title: t('Add a source first'), tone: 'warning' }); return }
        const { text } = await bridge.inference.complete({
          providerId: active.providerId, modelId: active.modelId,
          systemPrompt: 'Summarise the material clearly with short headings. Cite pages like (p. 4) where useful. Reply in the user language.',
          messages: [{ role: 'user', content: data.context }],
        })
        update({ summaries: [{ id: crypto.randomUUID(), title: t('Summary'), text, createdAt: new Date().toISOString() }, ...store.summaries] })
      } else if (kind === 'Exams') {
        const data = await gatherContext('key facts exam questions')
        if (!data) { toast({ title: t('Add a source first'), tone: 'warning' }); return }
        const { text } = await bridge.inference.complete({
          providerId: active.providerId, modelId: active.modelId,
          systemPrompt: 'You create exam questions. Output only valid JSON.',
          messages: [{ role: 'user', content: buildExamPrompt(data.context, { count: 5, scopeLabel: data.scope }) }],
        })
        const questions = parseExam(text)
        if (!questions) { toast({ title: t('The model did not return a usable exam'), tone: 'error' }); return }
        update({ exams: [{ id: crypto.randomUUID(), title: tf('Exam · {count} questions', { count: questions.length }), questions, createdAt: new Date().toISOString() }, ...store.exams] })
      } else if (kind === 'Flashcards') {
        const data = await gatherContext('definitions key terms')
        if (!data) { toast({ title: t('Add a source first'), tone: 'warning' }); return }
        const { text } = await bridge.inference.complete({
          providerId: active.providerId, modelId: active.modelId,
          systemPrompt: 'You write flashcards. Output only valid JSON.',
          messages: [{ role: 'user', content: buildFlashcardPrompt(data.context, { count: 8, scopeLabel: data.scope }) }],
        })
        const cards = parseFlashcards(text)
        if (!cards) { toast({ title: t('The model did not return usable cards'), tone: 'error' }); return }
        update({ cards: [...cards, ...store.cards] })
      }
    } catch (error) {
      toast({ title: t('Generation failed'), description: errorMessage(error), tone: 'error' })
    } finally {
      setBusy(false)
    }
  }, [active, gatherContext, store, update, toast])

  const fromNotes = useCallback((kind: 'cards' | 'quiz') => {
    const notes = (store.notes || []).find((note) => String(note.text || '').trim().length > 200)
    if (!notes) { toast({ title: t('No revision notes yet'), tone: 'warning' }); return }
    if (kind === 'cards') {
      const cards = cardsFromNotes(notes.text)
      if (!cards.length) { toast({ title: t('The model did not return usable cards'), tone: 'warning' }); return }
      update({ cards: [...cards, ...store.cards] })
      toast({ title: t('Cards ready from your notes'), tone: 'success' })
    } else {
      const questions = quizFromNotes(notes.text)
      if (!questions.length) { toast({ title: t('The model did not return a usable exam'), tone: 'warning' }); return }
      update({ exams: [{ id: crypto.randomUUID(), title: tf('Exam · {count} questions', { count: questions.length }), questions, createdAt: new Date().toISOString() }, ...store.exams] })
      toast({ title: t('Quiz ready from your notes'), tone: 'success' })
    }
  }, [store.notes, store.cards, store.exams, update, toast])

  const recordMistake = useCallback((q: ExamQuestion, given: string) => {
    const item: ReviewItem = {
      id: q.id, question: q.prompt, correct: q.answer, given,
      sourceName: q.sourceName, pageStart: q.pageStart, pageEnd: q.pageEnd,
      createdAt: new Date().toISOString(), dueAt: dueDate(new Date(), 1), intervalDays: 1, reviews: 0,
    }
    update({ mistakes: [...store.mistakes.filter((m) => m.id !== q.id), item] })
  }, [store.mistakes, update])

  if (!sourceIds.length) {
    return <EmptyState icon={<Sparkles size={22} />} title={t('Add a source first')} description={t('Locy builds summaries, exams and flashcards from your material.')} />
  }

  const genLabel: Record<string, string> = { Summaries: t('Summarise'), Exams: t('Make an exam'), Flashcards: t('Make flashcards') }

  return (
    <div className="sources-panel">
      {(tab === 'Summaries' || tab === 'Exams' || tab === 'Flashcards') && (
        <div className="sources-panel__bar">
          <Button size="sm" variant="primary" onClick={() => generate(tab)} disabled={busy}>
            {busy ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />} {genLabel[tab]}
          </Button>
          {tab !== 'Summaries' && (
            <Button size="sm" variant="ghost" onClick={() => fromNotes(tab === 'Flashcards' ? 'cards' : 'quiz')} disabled={busy}>
              <Sparkles size={14} /> {tab === 'Flashcards' ? t('Cards from notes') : t('Quiz from notes')}
            </Button>
          )}
        </div>
      )}

      {tab === 'Summaries' && (store.summaries.length ? store.summaries.map((s) => (
        <article key={s.id} className="source-card" style={{ padding: 12 }}>
          <div style={{ whiteSpace: 'pre-wrap' }}>{s.text}</div>
          {folder && <Button size="sm" variant="ghost" onClick={() => exportPdf('Summary', s.text, 'summary')}><FileDown size={13} /> {t('Export PDF')}</Button>}
        </article>
      )) : <EmptyState icon={<Sparkles size={22} />} title={t('No summaries yet')} description={t('Tap Summarise to build one.')} />)}

      {tab === 'Exams' && (store.exams.length ? store.exams.map((exam) => (
        <div key={exam.id}>
          {folder && <Button size="sm" variant="ghost" onClick={() => exportPdf(exam.title, exam.questions.map((q, i) => `${i + 1}. ${q.prompt}${q.options ? `\n   ${q.options.join('  |  ')}` : ''}`).join('\n\n'), 'exam')}><FileDown size={13} /> {t('Export exam')}</Button>}
          <ExamRunner exam={exam} onMistake={recordMistake} />
        </div>
      )) : <EmptyState icon={<Sparkles size={22} />} title={t('No exams yet')} description={t('Tap Make an exam to create one.')} />)}

      {tab === 'Flashcards' && (store.cards.length ? <CardDeck key={`${store.cards[0]?.id || ''}-${store.cards.length}`} cards={store.cards} /> : <EmptyState icon={<Sparkles size={22} />} title={t('No flashcards yet')} description={t('Tap Make flashcards.')} />)}

      {tab === 'My Mistakes' && (store.mistakes.length ? store.mistakes.map((m) => (
        <article key={m.id} className={cn('source-card', isDue(m) && 'is-open')} style={{ padding: 10 }}>
          <strong>{m.question}</strong>
          <div className="mono faint" style={{ fontSize: 12 }}>✗ {m.given} · ✓ {m.correct} {m.pageStart ? `· p.${m.pageStart}` : ''}</div>
          <Button size="sm" variant="ghost" onClick={() => update({ mistakes: store.mistakes.filter((x) => x.id !== m.id) })}><Trash2 size={13} /> {t('Remove')}</Button>
        </article>
      )) : <EmptyState icon={<Sparkles size={22} />} title={t('No mistakes yet')} description={t('Wrong answers from exams appear here.')} />)}

    </div>
  )
}

function ExamRunner({ exam, onMistake }: { exam: { id: string; title: string; questions: ExamQuestion[] }; onMistake: (q: ExamQuestion, given: string) => void }) {
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [submitted, setSubmitted] = useState(false)
  useEffect(() => { setAnswers({}); setSubmitted(false) }, [exam.id])
  const results = exam.questions.map((q) => ({ q, ...gradeObjective(q, answers[q.id] || '') }))
  const scored = results.filter((r) => r.correct !== null)
  const right = scored.filter((r) => r.correct).length

  return (
    <article className="source-card" style={{ padding: 12 }}>
      <h4 style={{ marginTop: 0 }}>{exam.title}</h4>
      {exam.questions.map((q) => (
        <div key={q.id} style={{ marginBottom: 10 }}>
          <p style={{ margin: '4px 0' }} dir="auto">{q.prompt}</p>
          {q.options ? q.options.map((opt) => (
            <label key={opt} style={{ display: 'block', fontSize: 13 }}>
              <input type="radio" name={`${exam.id}-${q.id}`} disabled={submitted}
                checked={answers[q.id] === opt} onChange={() => setAnswers({ ...answers, [q.id]: opt })} /> {opt}
            </label>
          )) : (
            <input className="composer__input" style={{ minHeight: 34 }} disabled={submitted} value={answers[q.id] || ''} dir="auto"
              onChange={(event) => setAnswers({ ...answers, [q.id]: event.target.value })} placeholder={t('Your answer')} />
          )}
          {submitted && q.type !== 'essay' && (
            <div className="mono faint" style={{ fontSize: 12 }}>{results.find((r) => r.q.id === q.id)?.correct ? '✓' : '✗'} {t('Answer')}: {q.answer}</div>
          )}
        </div>
      ))}
      {!submitted ? (
        <Button size="sm" variant="primary" onClick={() => {
          setSubmitted(true)
          exam.questions.forEach((q) => { const g = gradeObjective(q, answers[q.id] || ''); if (g.correct === false) onMistake(q, answers[q.id] || '') })
        }}>{t('Submit')}</Button>
      ) : (
        <p className="mono">{tf('Score: {right}/{total}', { right, total: scored.length })}</p>
      )}
    </article>
  )
}

function CardDeck({ cards }: { cards: Flashcard[] }) {
  const [index, setIndex] = useState(0)
  const [flipped, setFlipped] = useState(false)
  useEffect(() => { setIndex(0); setFlipped(false) }, [cards.length, cards[0]?.id])
  const card = cards[index]
  if (!card) return null
  return (
    <article className="source-card" style={{ padding: 16, textAlign: 'center', cursor: 'pointer' }} onClick={() => setFlipped((f) => !f)}>
      <p dir="auto" style={{ fontSize: 16, minHeight: 48 }}>{flipped ? card.back : card.front}</p>
      <div className="mono faint" style={{ fontSize: 11 }}>{flipped ? t('Answer') : t('Tap to flip')} · {index + 1}/{cards.length}</div>
      <div style={{ marginTop: 10, display: 'flex', gap: 8, justifyContent: 'center' }}>
        <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); setFlipped(false); setIndex((i) => Math.max(0, i - 1)) }}>‹</Button>
        <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); setFlipped(false); setIndex((i) => Math.min(cards.length - 1, i + 1)) }}>›</Button>
      </div>
    </article>
  )
}

