// LOCY — this app was made by Abalayla (Ammar)
import { describe, expect, it } from 'vitest'
import { isDecisionThought, thoughtExplanation } from '@/lib/thoughts'

describe('decision trail filter', () => {
  it('drops generic status noise', () => {
    for (const line of [
      'Locy is reading',
      'Reading your message',
      'Thinking about what you want',
      'Making a plan',
      'Writing the answer',
      'Locy is typing…',
      'Ready',
    ]) {
      expect(isDecisionThought(line)).toBe(false)
    }
  })

  it('keeps real decisions', () => {
    for (const line of [
      'Decided: this is about your book — votes book 2, chat 0',
      'Purpose: summarize (2/2 votes) — ask: "give me a revision"',
      'Found: Unit 2 — Electricity and Magnetism (pp. 111–244)',
      'Part 3 of 34 (pp. 119-122) skipped — pure exercises',
      'Wrote part 2 of 34 — pp. 115-118',
    ]) {
      expect(isDecisionThought(line)).toBe(true)
    }
  })
})

describe('thought explanations', () => {
  it('explains the book-or-chat decision in plain words', () => {
    expect(thoughtExplanation('Decided: this is about your book — votes book 2, chat 0')).toMatch(/about the attached book/)
    expect(thoughtExplanation('Decided: this is about your book (you pointed at a section of it)')).toMatch(/pointed at a section/)
    expect(thoughtExplanation('Decided: chat, not the book')).toMatch(/general chat/)
  })

  it('names the chosen purpose and the actual ask', () => {
    const explain = thoughtExplanation('Purpose: explain (2/2 votes) — ask: "explain deep fake"')
    expect(explain).toMatch(/explain deep fake/)
    expect(explain).toMatch(/teach the topic/)
    expect(explain).not.toMatch(/votes/)
    const revise = thoughtExplanation('Purpose: study (1/2 votes) — ask: "revise unit 2 for me"')
    expect(revise).toMatch(/revise it/)
    expect(revise).not.toMatch(/votes/)
  })

  it('names the located section and its pages', () => {
    expect(thoughtExplanation('Found: Unit 2 — Electricity and Magnetism (pp. 111–244)')).toMatch(/Unit 2/)
    expect(thoughtExplanation('Found: Unit 2 — Electricity and Magnetism (pp. 111–244)')).toMatch(/pp\. 111–244/)
    expect(thoughtExplanation('Locy understood: Lesson 3: Electric and Magnetic Forces (pp. 217–244)')).toMatch(/pp\. 217–244/)
  })

  it('explains skipped pages and taught parts', () => {
    expect(thoughtExplanation('Part 1 of 34 (pp. 111-114) skipped — opening pages are introduction only')).toMatch(/nothing important/)
    expect(thoughtExplanation('Part 1 of 34 (pp. 111-114) skipped — opening pages are introduction only')).toMatch(/introduction only/)
    expect(thoughtExplanation('Wrote part 2 of 34 — pp. 115-118')).toMatch(/115-118/)
    expect(thoughtExplanation('Part 2 of 34 — pp. 115-118')).toMatch(/reading these pages now/)
    expect(thoughtExplanation('Something else entirely')).toBe('')
  })
})
