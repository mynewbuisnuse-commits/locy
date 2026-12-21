// LOCY — this app was made by Abalayla (Ammar)
import { describe, expect, it } from 'vitest'
import { buildStructure } from '@/harness/structure'
import { parsePlainContents } from '@/harness/toc'

const page = (pageNumber: number, text: string) => ({ pageNumber, text })

describe('contents detection without dot leaders', () => {
  it('reads a plain "Title 12" contents page and shifts printed pages to PDF pages', () => {
    const pages = [
      page(1, [
        'Contents',
        'The Living Cell 4',
        'Photosynthesis in Plants 8',
        'Respiration and Energy 12',
        'Revision on Unit 1 16',
      ].join('\n')),
      ...Array.from({ length: 5 }, (_, i) => page(i + 2, 'front matter')),
      page(7, 'The Living Cell\nEvery living thing is made of cells.'),
      ...Array.from({ length: 3 }, (_, i) => page(i + 8, 'cells and their parts')),
      page(11, 'Photosynthesis in Plants\nPlants make food from light.'),
      ...Array.from({ length: 3 }, (_, i) => page(i + 12, 'leaves and sunlight')),
      page(15, 'Respiration and Energy\nCells release energy from food.'),
      page(16, 'revision questions'),
    ]
    const built = buildStructure(pages)
    expect(built.contentsPage).toBe(1)
    expect(built.ranges.map((range) => [range.title, range.startPage])).toEqual([
      ['The Living Cell', 7],
      ['Photosynthesis in Plants', 11],
      ['Respiration and Energy', 15],
    ])
  })

  it('keeps a correct contents page untouched', () => {
    const pages = [
      page(1, 'Contents\nThe Living Cell 3\nPhotosynthesis in Plants 7\nRespiration and Energy 11'),
      page(2, 'front matter'),
      page(3, 'The Living Cell\ncells'),
      ...Array.from({ length: 3 }, (_, i) => page(i + 4, 'cell body text')),
      page(7, 'Photosynthesis in Plants\nplants'),
      ...Array.from({ length: 3 }, (_, i) => page(i + 8, 'plant body text')),
      page(11, 'Respiration and Energy\nenergy'),
      page(12, 'body text'),
    ]
    const built = buildStructure(pages)
    expect(built.ranges.map((range) => range.startPage)).toEqual([3, 7, 11])
  })

  it('assigns unit names from plain contents headings', () => {
    const entries = parsePlainContents([
      'Contents',
      'The Living Cell 4',
      'Unit 2 Energy and Life',
      'Heat and Light 12',
      'Energy in Food 18',
    ].join('\n'))
    expect(entries.map((entry) => [entry.title, entry.page, entry.unit])).toEqual([
      ['The Living Cell', 4, ''],
      ['Heat and Light', 12, 'Unit 2'],
      ['Energy in Food', 18, 'Unit 2'],
    ])
  })
})

describe('unit and chapter headings found on the pages', () => {
  const headedBook = (from: number, to: number, label: string) =>
    Array.from({ length: to - from + 1 }, (_, i) => page(from + i, `${label}\nbody copy for this lesson`))

  it('partitions a contents-less book by its printed unit headings and lessons', () => {
    const pages = [
      page(1, 'Introduction\nA short introduction to the book.'),
      page(2, 'Unit 1 — The Living World\nWelcome to the unit.'),
      ...headedBook(3, 6, 'Lesson 1: Cells and Life'),
      ...headedBook(7, 9, 'Lesson 2: Green Plants'),
      page(10, 'Unit 2 — Energy and Matter\nWelcome to the unit.'),
      ...headedBook(11, 13, 'Lesson 1: Heat'),
      ...headedBook(14, 16, 'Lesson 2: Light'),
    ]
    const built = buildStructure(pages)
    expect(built.ranges.filter((range) => range.level === 0).map((range) => [range.title, range.startPage, range.endPage])).toEqual([
      ['Unit 1 — The Living World', 2, 9],
      ['Unit 2 — Energy and Matter', 10, 16],
    ])
    expect(built.ranges.filter((range) => range.level === 1).map((range) => [range.title, range.startPage])).toEqual([
      ['Lesson 1: Cells and Life', 2],
      ['Lesson 2: Green Plants', 7],
      ['Lesson 1: Heat', 10],
      ['Lesson 2: Light', 14],
    ])
  })

  it('turns repeated chapter headings into chapter ranges', () => {
    const chapter = (from: number, to: number, label: string) =>
      Array.from({ length: to - from + 1 }, (_, i) => page(from + i, `${label}\nchapter body text`))
    const pages = [
      ...chapter(1, 3, 'Chapter 1 — The Door'),
      ...chapter(4, 6, 'Chapter 2 — The Search'),
      ...chapter(7, 9, 'Chapter 3 — The Letter'),
    ]
    const built = buildStructure(pages)
    expect(built.ranges.map((range) => [range.title, range.startPage, range.endPage])).toEqual([
      ['Chapter 1 — The Door', 1, 3],
      ['Chapter 2 — The Search', 4, 6],
      ['Chapter 3 — The Letter', 7, 9],
    ])
  })

  it('does not invent a unit from one stray heading', () => {
    const pages = [
      ...Array.from({ length: 5 }, (_, i) => page(i + 1, 'plain body text without headings')),
      page(6, 'Unit 1 — Only One\nbody'),
      ...Array.from({ length: 4 }, (_, i) => page(i + 7, 'plain body text without headings')),
    ]
    const built = buildStructure(pages)
    expect(built.ranges.filter((range) => range.level === 0)).toEqual([])
  })

  it('reads bare Roman-numeral chapter openings (no titles)', () => {
    const body = 'Long prose paragraph that carries the story forward in sentences.'
    const pages = [
      page(1, 'THE TIME MACHINE\nH. G. WELLS'),
      page(2, 'front matter about this ebook'),
      page(3, `I\n${body}`),
      ...Array.from({ length: 3 }, (_, i) => page(i + 4, body)),
      page(7, `II\n${body}`),
      ...Array.from({ length: 3 }, (_, i) => page(i + 8, body)),
      page(11, `III\n${body}`),
      ...Array.from({ length: 2 }, (_, i) => page(i + 12, body)),
      page(14, `IV\n${body}`),
      page(15, body),
    ]
    const built = buildStructure(pages)
    expect(built.ranges.map((range) => [range.title, range.startPage, range.endPage])).toEqual([
      ['Chapter I', 3, 6],
      ['Chapter II', 7, 10],
      ['Chapter III', 11, 13],
      ['Chapter IV', 14, 15],
    ])
  })

  it('does not fake chapters from stray numeral lines', () => {
    const pages = [
      page(1, 'I\nthe current through the wire is measured in amperes'),
      page(2, 'body about circuits and voltage'),
      page(3, 'II\nbody about resistance'),
      page(4, 'plain closing body text'),
    ]
    const built = buildStructure(pages)
    expect(built.ranges.filter((range) => range.level === 0)).toEqual([])
  })
})
