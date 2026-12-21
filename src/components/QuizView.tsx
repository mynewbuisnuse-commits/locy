// LOCY — this app was made by Abalayla (Ammar)
import { type ReactNode, useMemo, useState } from 'react'
import { Check, RotateCcw, Sparkles, X } from 'lucide-react'
import { t, tf } from '@/lib/i18n'
import { cleanQuizText, type QuizQuestion } from '@/lib/quiz'
import { cn } from '@/lib/utils'

export function QuizView({ questions, renderPrompt }: {
  questions: QuizQuestion[]
  renderPrompt: (text: string) => ReactNode
}) {
  const [picked, setPicked] = useState<Record<number, string>>({})
  const [revealed, setRevealed] = useState<Record<number, boolean>>({})

  const scored = useMemo(
    () => questions.filter((question) => question.options.length >= 2 && question.answerLabel),
    [questions],
  )
  const answered = questions.filter((question) => picked[question.number] || revealed[question.number]).length
  const correct = scored.filter((question) => picked[question.number] === question.answerLabel).length
  const finished = scored.length > 0 && scored.every((question) => picked[question.number])

  const reset = () => {
    setPicked({})
    setRevealed({})
  }

  return (
    <section className="quiz" aria-label={t('Interactive quiz')}>
      <div className="quiz__bar">
        <span className="quiz__badge"><Sparkles size={13} aria-hidden="true" />{t('Interactive quiz')}</span>
        <span className="quiz__score" aria-live="polite">
          {finished
            ? tf('{correct} / {total} correct', { correct, total: scored.length })
            : tf('{answered} of {total} answered', { answered, total: questions.length })}
        </span>
        {(answered > 0 || finished) && (
          <button type="button" className="quiz__reset" onClick={reset}>
            <RotateCcw size={12} aria-hidden="true" />
            <span>{t('Try again')}</span>
          </button>
        )}
      </div>

      <ol className="quiz__list">
        {questions.map((question) => {
          const chosen = picked[question.number]
          const locked = Boolean(chosen)
          const isCorrect = locked && chosen === question.answerLabel
          return (
            <li className="quiz__q" key={question.number}>
              <div className="quiz__prompt">
                <span className="quiz__num mono" aria-hidden="true">{question.number}</span>
                <div className="quiz__prompt-text">{renderPrompt(question.prompt)}</div>
              </div>

              {question.options.length >= 2 ? (
                <div className="quiz__options" role="group" aria-label={tf('Question {number}', { number: question.number })}>
                  {question.options.map((option) => {
                    const optionCorrect = locked && option.label === question.answerLabel
                    const optionWrong = locked && option.label === chosen && chosen !== question.answerLabel
                    return (
                      <button
                        type="button"
                        key={option.label}
                        className={cn(
                          'quiz__option',
                          optionCorrect && 'is-correct',
                          optionWrong && 'is-wrong',
                          locked && !optionCorrect && !optionWrong && 'is-dim',
                        )}
                        disabled={locked}
                        aria-pressed={chosen === option.label}
                        onClick={() => setPicked((current) => ({ ...current, [question.number]: option.label }))}
                      >
                        <span className="quiz__letter mono">{option.label}</span>
                        <span className="quiz__option-text">{cleanQuizText(option.text)}</span>
                        {optionCorrect && <Check className="quiz__mark" size={15} aria-hidden="true" />}
                        {optionWrong && <X className="quiz__mark" size={15} aria-hidden="true" />}
                      </button>
                    )
                  })}
                </div>
              ) : question.answerText ? (
                <div className="quiz__reveal">
                  {revealed[question.number] ? (
                    <div className="quiz__answer">
                      <span className="quiz__answer-label">{t('Answer')}</span>
                      <span>{cleanQuizText(question.answerText)}</span>
                    </div>
                  ) : (
                    <button type="button" className="quiz__show" onClick={() => setRevealed((current) => ({ ...current, [question.number]: true }))}>
                      {t('Show answer')}
                    </button>
                  )}
                </div>
              ) : null}

              {locked && (
                <p className={cn('quiz__feedback', isCorrect ? 'is-good' : 'is-bad')} aria-live="polite">
                  {isCorrect
                    ? t('Correct')
                    : tf('Not quite — the answer is {answer}', { answer: question.answerLabel || '' })}
                </p>
              )}
            </li>
          )
        })}
      </ol>
    </section>
  )
}
