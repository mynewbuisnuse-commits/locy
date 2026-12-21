// LOCY — this app was made by Abalayla (Ammar)
import { describe, expect, it } from 'vitest'
import { cardsFromNotes, quizFromNotes } from '@/lib/study-engine'

const NOTES = "## Prediction Using an Artificial Intelligence Model\n\n**Linear model**: y = w * x + b predicts a grade from study hours (p. 108). The **slope w** is 5 grades per hour (p. 108). A **pattern** is a repeated rule in the data (p. 103)."

describe('cardsFromNotes', () => {
  it('turns bold terms into recall cards with the defining sentence as the back', () => {
    const cards = cardsFromNotes(NOTES)
    expect(cards.length).toBeGreaterThanOrEqual(3)
    expect(cards[0].front).toContain('Linear model')
    expect(cards[0].back).toContain('y = w * x + b')
    expect(cards[0].pageStart).toBe(108)
  })

  it('dedupes repeated terms', () => {
    const repeated = `${NOTES} The **pattern** repeats here too (p. 104).`
    const cards = cardsFromNotes(repeated)
    expect(cards.filter((c) => c.front.includes('pattern')).length).toBe(1)
  })
})

describe('Arabic revision notes', () => {
  const AR_NOTES = '## التيار الكهربائي\n\n**التيار الكهربائي** هو تدفق الشحنات الكهربائية في الموصل (ص. ١١١). **المقاومة** تعيق مرور التيار وتقاس بالأوم (ص. ١٢٠). الجهد هو القوة الدافعة للشحنات؟ نعم هو الدافع لحركة الشحنات.'

  it('splits Arabic sentences and builds cards per term', () => {
    const cards = cardsFromNotes(AR_NOTES)
    expect(cards.length).toBeGreaterThanOrEqual(2)
    expect(cards.some((c) => c.front.includes('المقاومة'))).toBe(true)
  })

  it('generates unique ids across repeated generations', () => {
    const first = cardsFromNotes(AR_NOTES)
    const second = cardsFromNotes(AR_NOTES)
    const ids = new Set([...first, ...second].map((c) => c.id))
    expect(ids.size).toBe(first.length + second.length)
    const q1 = quizFromNotes(AR_NOTES)
    const q2 = quizFromNotes(AR_NOTES)
    expect(new Set([...q1, ...q2].map((q) => q.id)).size).toBe(q1.length + q2.length)
  })
})

describe('quizFromNotes', () => {
  it('blanks the bold term and keeps the page', () => {
    const questions = quizFromNotes(NOTES)
    expect(questions.length).toBeGreaterThanOrEqual(2)
    const q = questions.find((item) => item.answer === 'slope w')
    expect(q?.prompt).toContain('_____')
    expect(q?.pageStart).toBe(108)
  })
})
