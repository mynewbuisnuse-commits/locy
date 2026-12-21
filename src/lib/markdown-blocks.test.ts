// LOCY — this app was made by Abalayla (Ammar)
import { describe, expect, it } from 'vitest'
import { parseBlockquote } from '@/lib/markdown-blocks'

describe('parseBlockquote', () => {
  it('parses a flashcard from Q/A lines', () => {
    expect(parseBlockquote('Q: What is a deepfake?\nA: Fake media that looks real (p. 141).'))
      .toEqual({ kind: 'flashcard', q: 'What is a deepfake?', a: 'Fake media that looks real (p. 141).' })
  })

  it('joins wrapped question/answer lines', () => {
    expect(parseBlockquote('Q: What is electric current?\nA: Flow of charge\nthrough a conductor.'))
      .toEqual({ kind: 'flashcard', q: 'What is electric current?', a: 'Flow of charge through a conductor.' })
  })

  it('parses bold-label callouts', () => {
    expect(parseBlockquote('Formula: I = V/R, where V is voltage and R is resistance.'))
      .toEqual({ kind: 'callout', label: 'Formula', text: 'I = V/R, where V is voltage and R is resistance.' })
    expect(parseBlockquote('Law: total resistance in parallel adds reciprocally.'))
      .toEqual({ kind: 'callout', label: 'Law', text: 'total resistance in parallel adds reciprocally.' })
  })

  it('leaves ordinary blockquotes alone', () => {
    expect(parseBlockquote('The lesson ends with exercises on GANs.')).toBeNull()
    expect(parseBlockquote('')).toBeNull()
  })

  it('parses flattened writer tables into caption, header, and rows', () => {
    expect(parseBlockquote('TABLE: Types of smoking > · Type · Description > · ------ · -------------- > · Smoker · Burns tobacco > · Passive · Bystander exposed'))
      .toEqual({
        kind: 'table',
        label: 'TABLE',
        caption: 'Types of smoking',
        head: ['Type', 'Description'],
        rows: [['Smoker', 'Burns tobacco'], ['Passive', 'Bystander exposed']],
      })
  })

  it('parses tables without a caption segment', () => {
    expect(parseBlockquote('Table: A · B > --- · --- > 1 · 2'))
      .toEqual({ kind: 'table', label: 'Table', head: ['A', 'B'], rows: [['1', '2']] })
  })

  it('leaves a TABLE label with no rows as a plain callout', () => {
    expect(parseBlockquote('TABLE: just some text'))
      .toEqual({ kind: 'callout', label: 'TABLE', text: 'just some text' })
  })
})
