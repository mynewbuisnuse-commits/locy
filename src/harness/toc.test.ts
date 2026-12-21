// LOCY — this app was made by Abalayla (Ammar)
import { describe, expect, it } from 'vitest'
import { parseToc, describeToc } from '@/harness/toc'
import { rangesFromToc } from '@/harness/map'

const PONY_TOC = [
  'Computational Thinking and Problem Solving ..... 5',
  'lesson] Artificial Intelligence Algorithms......................... 24',
  'Strings and Lists in PYHON. 45',
  'lesson] Functions with Parameters in Python.....................59',
  'lesson Cf Handling User Input Errors in Python..............72',
  'Revision on Unit 1... 89',
  'Unit 2 Artificial Intelligence and Cybersecurity Lesson ل Prediction Using an Artificial Intelligence Model.........100',
  'Artificial Intelligence and Intellectual Property 6',
  'Cyber Awareness and Dangerous Electronic Games......127',
  'lesson CJ Artificial Intelligence and Deepfakes بت 139',
].join(' ')

describe('reading a printed contents page', () => {
  it('pulls the lesson titles and pages out of OCR noise', () => {
    const toc = parseToc(PONY_TOC)
    const byPage = new Map(toc.map((entry) => [entry.page, entry]))
    expect(byPage.get(5)?.title).toMatch(/Computational Thinking/i)
    expect(byPage.get(24)?.title).toMatch(/Artificial Intelligence Algorithms/i)
    expect(byPage.get(45)?.title).toMatch(/Strings and Lists/i)
    expect(byPage.get(59)?.title).toMatch(/Functions with Parameters/i)
    expect(byPage.get(72)?.title).toMatch(/Handling User Input Errors/i)
  })

  it('finds every lesson page of Unit 1 in order', () => {
    const pages = parseToc(PONY_TOC).map((entry) => entry.page)
    expect(pages).toEqual(expect.arrayContaining([5, 24, 45, 59, 72]))
    const unitOne = pages.filter((page) => page <= 90)
    expect(unitOne).toEqual([...unitOne].sort((a, b) => a - b))
  })

  it('keeps the two "first lessons" (p. 5 and p. 100) distinguishable', () => {
    const toc = parseToc(PONY_TOC)
    expect(toc.find((entry) => entry.page === 5)).toBeTruthy()
    expect(toc.find((entry) => entry.page === 100)).toBeTruthy()
    expect(toc.find((entry) => entry.page === 100)?.unit).toBe('Unit 2')
  })

  it('joins a page number split by OCR ("......1 27" is p. 127, not p. 1)', () => {
    const split = PONY_TOC.replace('Games......127', 'Games......1 27')
    const toc = parseToc(split)
    const games = toc.find((entry) => /Electronic Games/i.test(entry.title))
    expect(games?.page).toBe(127)
    expect(toc.some((entry) => entry.page === 1)).toBe(false)
  })

  it('recovers the trailing lesson title from a run-together OCR segment', () => {
    const runTogether = 'Artificial Intelligence and Intellectual Property 6 انتج Cyber Awareness and Dangerous Electronic Games......1 27'
    const games = parseToc(runTogether).find((entry) => /Electronic Games/i.test(entry.title))
    expect(games?.page).toBe(127)
    expect(games?.title).toMatch(/Cyber Awareness and Dangerous Electronic Games/)
    expect((games?.title || '').length).toBeLessThan(90)
  })

  it('returns an empty list for a page with no contents', () => {
    expect(parseToc('just some prose about nothing in particular')).toEqual([])
  })

  it('strips the colon left by a "Lesson N:" marker instead of titling ": …"', () => {
    const toc = parseToc('Unit 1 - Chemistry Basics ......... 2 Lesson 1: Atoms and Molecules ....... 2 Lesson 2: Chemical Reactions ....... 4')
    const reactions = toc.find((entry) => entry.page === 4)
    expect(reactions?.title).toBe('Chemical Reactions')
  })

  it('rangesFromToc keeps a unit\'s first lesson when it shares the unit page', () => {
    const toc = parseToc('Unit 1 - Chemistry Basics ......... 2 Lesson 1: Atoms and Molecules ....... 2 Lesson 2: Chemical Reactions ....... 4')
    const ranges = rangesFromToc(toc, 20, { minStartPage: 2 })
    expect(ranges.some((range) => /Atoms and Molecules/.test(range.title) && range.startPage === 2)).toBe(true)
    expect(ranges.some((range) => /Chemical Reactions/.test(range.title) && range.startPage === 4)).toBe(true)
  })

  it('describes the contents for the model with pages', () => {
    const text = describeToc(parseToc(PONY_TOC))
    expect(text).toMatch(/p\. 5/)
    expect(text).toMatch(/p\. 100/)
  })
})
