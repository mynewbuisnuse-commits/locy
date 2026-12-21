// LOCY — this app was made by Abalayla (Ammar)
import { describe, expect, it } from 'vitest'
import { parseToc } from '@/harness/toc'

const PONY_TOC_LINES = [
  'Computational Thinking and Problem Solving ..... 5',
  'lesson] Artificial Intelligence Algorithms......................... 24',
  'Strings and Lists in PYHON. 45',
  'lesson] Functions with Parameters in Python.....................59',
  'lesson Cf Handling User Input Errors in Python..............72',
  'Revision on Unit 1... 89',
  'Unit 2 Artificial Intelligence and Cybersecurity',
  'Lesson ل Prediction Using an Artificial Intelligence Model.........100',
  'Artificial Intelligence and Intellectual Property 6',
  'Cyber Awareness and Dangerous Electronic Games......1 27',
  'lesson CJ Artificial Intelligence and Deepfakes بت 139',
].join('\n')

describe('un-dotted lesson entries', () => {
  it('reads a lesson line whose dot leader OCR lost', () => {
    const deepfake = parseToc(PONY_TOC_LINES).find((entry) => /Deepfakes/i.test(entry.title))
    expect(deepfake?.page).toBe(139)
  })

  it('keeps the games lesson before it instead of running to the unit end', () => {
    const toc = parseToc(PONY_TOC_LINES)
    const pages = toc.map((entry) => entry.page)
    expect(pages).toContain(127)
    expect(pages).toContain(139)
  })
})
