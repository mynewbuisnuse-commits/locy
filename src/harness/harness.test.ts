// LOCY — this app was made by Abalayla (Ammar)
import { describe, expect, it } from 'vitest'
import { runTurn, parsePositional, positionalWindow, planWindow, labelSearchWindow, pushTrace, TRACE_LIMIT } from '@/harness/engine'
import { buildBookMap } from '@/harness/map'
import { buildStructure } from '@/harness/structure'
import { parseBookOrChat, parseFollowUpVote, parseLessonChoice, parseMenuChoice, parseNext, parsePurpose, parseLocate, parseScope, parseUnitScope, parseWholeBook, parseYesNo } from '@/harness/parse'
import { renderNotes } from '@/harness/writer'
import { closeTruncatedCitations, stripTemplateLabels, looksLikeFrontMatterPage, looksLikeExercisePage } from '@/harness/text'
import { BOOK_OR_CHAT_SYSTEM, LESSON_PICK_SYSTEM, WHOLE_BOOK_SYSTEM, wherePrompt } from '@/harness/prompts'
import type { BookMap, BookPage, BookSource, Complete, HarnessLimits, StudentTurn } from '@/harness/types'

function brain(script: Array<{ when: RegExp; says: string | ((user: string) => string) }>) {
  const prompts: string[] = []
  const complete: Complete = async (request) => {
    prompts.push(`${request.system}\n@@USER@@\n${request.user}`)
    const rule = script.find((entry) => entry.when.test(request.system) || entry.when.test(request.user))
    const reply = rule ? rule.says : 'explain'
    return typeof reply === 'function' ? reply(request.user) : reply
  }
  return { complete, prompts }
}

function pagesOf(count: number, text = (n: number) => `Content of page ${n}. This page teaches topic ${n} in enough detail to be readable text.`): BookPage[] {
  return Array.from({ length: count }, (_, i) => ({ pageNumber: i + 1, text: text(i + 1) }))
}

const source: BookSource = { id: 'book', name: 'Test Book', pageCount: 20, contentsPage: 1 }
const turn = (message: string, extra: Partial<StudentTurn> = {}): StudentTurn => ({
  sourceId: 'book', message, history: [], lastCitedPages: [], ...extra,
})

function deps(complete: Complete, pages: BookPage[], extra: Record<string, unknown> = {}) {
  return {
    loadPages: async (start: number, end: number) => pages.filter((page) => page.pageNumber >= start && page.pageNumber <= end),
    loadPage: async (page: number) => pages.find((item) => item.pageNumber === page) || null,
    search: async () => [] as number[],
    complete,
    emit: () => {},
    isCancelled: () => false,
    ...extra,
  }
}

const limits: HarnessLimits = { maxPages: 40, maxSteps: 30, readBatch: 3, pageChars: 1000, mapChars: 3000 }

const bookAs = (purpose: string, plan = 'Read and explain.', scope = 'lesson') => [
  { when: /answer with exactly one word: chat/i, says: 'book' },
  { when: /which kind of help a student wants|what kind of help a student wants/i, says: purpose },
  { when: /planning how you will answer/i, says: plan },
  { when: /whole study book or only one section/i, says: scope === 'book' ? 'whole' : 'section' },
  { when: /whole unit that contains the matching (section|lesson)/i, says: scope === 'unit' ? 'WHOLE' : 'LESSON' },
]

describe('chat or book', () => {
  it('a greeting the model calls "chat" is answered as small talk, no pages', async () => {
    const model = brain([
      { when: /chat or book/i, says: 'chat' },
      { when: /warm study companion/i, says: 'أهلاً بيك!' },
    ])
    const result = await runTurn(turn('هالو يا لووسي'), source, deps(model.complete, pagesOf(20)), limits)
    expect(result.intent).toBe('smalltalk')
    expect(result.pages).toEqual([])
    expect(result.text).toBe('أهلاً بيك!')
  })

  it('an Egyptian check-in is chat even after book turns', async () => {
    expect(BOOK_OR_CHAT_SYSTEM).toMatch(/اخويا عامل ايه كويس/)
    const model = brain([
      { when: /chat or book/i, says: 'chat' },
      { when: /warm study companion/i, says: 'أنا تمام يا وحش! نكمل؟' },
    ])
    const result = await runTurn(
      turn('اخويا عامل ايه كويس؟', { history: [{ role: 'user', content: 'اشرحلي الكتاب كله' }, { role: 'assistant', content: 'Unit 1 notes' }] }),
      source, deps(model.complete, pagesOf(20)), limits,
    )
    expect(result.intent).toBe('smalltalk')
    expect(result.pages).toEqual([])
  })

  it('"hi" the model calls "chat" never reads a page', async () => {
    const model = brain([
      { when: /chat or book/i, says: 'chat' },
      { when: /warm study companion/i, says: 'Hey! What shall we revise?' },
    ])
    const result = await runTurn(turn('hi'), source, deps(model.complete, pagesOf(20)), limits)
    expect(result.intent).toBe('smalltalk')
    expect(model.prompts.join('\n')).not.toMatch(/\[p\.\s*\d+\]/)
  })

  it('"hi" the model calls "book" is answered from the book', async () => {
    const model = brain([
      ...bookAs('explain'),
      { when: /Which (section|unit) above do they mean/i, says: 'PAGES 9-9' },
      { when: /answering a student from their book/i, says: 'Page 9 is about topic 9.' },
    ])
    const result = await runTurn(turn('hi but what is page 9'), source, deps(model.complete, pagesOf(20)), limits)
    expect(result.intent).not.toBe('smalltalk')
    expect(result.pages).toEqual([9])
  })
})

describe('the model picks the purpose', () => {
  it('quiz', async () => {
    const model = brain([
      ...bookAs('quiz', 'Make questions from pp. 1-3.'),
      { when: /Which (section|unit) above do they mean/i, says: 'PAGES 1-3' },
      { when: /exam-style questions/i, says: '1. What is topic 1?\n\nANSWERS\n1. It is the first topic.' },
    ])
    const result = await runTurn(turn('give me a test'), source, deps(model.complete, pagesOf(20)), limits)
    expect(result.intent).toBe('quiz')
    expect(result.text).toMatch(/ANSWERS/)
  })

  it('study — walks the window part by part into one connected file', async () => {
    const events: Array<{ type: string; text?: string; page?: number }> = []
    const model = brain([
      ...bookAs('study', 'Read pp. 1-6.'),
      { when: /Which (section|unit) above do they mean/i, says: 'PAGES 1-6' },
      { when: /TL;DR recap/i, says: 'Series adds voltages; parallel keeps one cell.' },
      { when: /revising a book part by part in one connected|writing revision notes from book pages/i, says: (user) => /part 2 of/i.test(user) ? 'Second part text teaches more.' : 'First part text.\n\n(Note: this meta note must not survive into the file.)' },
    ])
    const result = await runTurn(turn('revise the unit'), source, deps(model.complete, pagesOf(20), { emit: (event: { type: string; text?: string; page?: number }) => { events.push(event) } }), limits)
    expect(events.some((event) => event.type === 'write' && event.text?.includes('First part text.') && event.page === 1)).toBe(true)
    expect(result.sections.length).toBeGreaterThan(0)
    expect(result.text).toMatch(/# Test Book/)
    expect(result.text).not.toMatch(/## \d+\./)
    expect(result.text).toContain('First part text.')
    expect(result.text).toContain('Second part text teaches more.')
    expect(result.text).not.toContain('meta note must not survive')
    expect(result.text).toContain('**TL;DR** Series adds voltages; parallel keeps one cell.')
    expect(model.prompts.join('\n')).toMatch(/This is part 1 of 2/)
    expect(model.prompts.join('\n')).toMatch(/This is part 2 of 2/)
  })

  it('study cleans prompt-echo leaks and never writes the same sentence twice', async () => {
    const model = brain([
      ...bookAs('study', 'Read pp. 1-6.'),
      { when: /Which (section|unit) above do they mean/i, says: 'PAGES 1-6' },
      {
        when: /revising a book part by part in one connected|writing revision notes from book pages/i,
        says: (user) => /part 2 of/i.test(user)
          ? 'Alpha sentence one is here today. Beta new sentence follows after.'
          : 'Alpha sentence one is here today. Let me continue with the next idea here now.\n\nThe student asked for explanations of Unit 2. The explanation so far ends with: nothing yet.\n\nMore teaching follows here now.',
      },
    ])
    const result = await runTurn(turn('revise the unit'), source, deps(model.complete, pagesOf(20)), limits)
    expect(result.text).not.toContain('student asked for explanations')
    expect(result.text).not.toContain('explanation so far ends with')
    expect(result.text.split('Alpha sentence one is here today.').length - 1).toBe(1)
    expect(result.text).toContain('Beta new sentence follows after.')
    expect(result.text).toContain('More teaching follows here now.')
    expect(result.text).not.toContain('Let me continue with the next idea')
  })

  it('study cleans mid-text fragments and doubled TL;DR prefixes', async () => {
    const model = brain([
      ...bookAs('study', 'Read pp. 1-6.'),
      { when: /Which (section|unit) above do they mean/i, says: 'PAGES 1-6' },
      { when: /TL;DR recap/i, says: 'TL;DR TL;DR The model predicts grades from hours.' },
      {
        when: /revising a book part by part in one connected|writing revision notes from book pages/i,
        says: (user) => /part 2 of/i.test(user)
          ? 'The function returns y = w * x + b for any input value given.'
          : 'The model equation is y = w * x + b here. 114). The worked example follows now clearly.',
      },
    ])
    const result = await runTurn(turn('revise the unit'), source, deps(model.complete, pagesOf(20)), limits)
    expect(result.text).not.toContain('114).')
    expect(result.text).not.toContain('TL;DR TL;DR')
    expect(result.text).toContain('The worked example follows now clearly.')
  })

  it('study collapses MCQ exercise blocks instead of teaching their stems', async () => {
    const model = brain([
      ...bookAs('study', 'Read pp. 1-6.'),
      { when: /Which (section|unit) above do they mean/i, says: 'PAGES 1-6' },
      { when: /TL;DR recap/i, says: 'Games can harm or help.' },
      {
        when: /revising a book part by part in one connected|writing revision notes from book pages/i,
        says: (user) => /part 2 of/i.test(user)
          ? 'Second part teaches dangers here.'
          : 'In the equation y = w * x + b, what does x represent? a. The predicted grade b. The amount of change c. The number of study hours d. The constant value\n\nReal teaching continues here now.',
      },
    ])
    const result = await runTurn(turn('revise the unit'), source, deps(model.complete, pagesOf(20)), limits)
    expect(result.text).not.toContain('a. The predicted grade')
    expect(result.text).toContain('Real teaching continues here now.')
    expect(result.text).toContain('exercises on this topic')
  })

  it('study corrects wrong arithmetic claims and closes truncated citations', async () => {
    const model = brain([
      ...bookAs('study', 'Read pp. 1-6.'),
      { when: /Which (section|unit) above do they mean/i, says: 'PAGES 1-6' },
      { when: /TL;DR recap/i, says: 'Cells add in series.' },
      {
        when: /revising a book part by part in one connected|writing revision notes from book pages/i,
        says: (user) => /part 2 of/i.test(user)
          ? 'Second part keeps the numbers right here now.'
          : 'If x = 3 then y = 10 * 3 + 40 = 25 for the grade. The sum 5 + 8 = 13 is right. Patterns (p. The next idea follows on.',
      },
    ])
    const result = await runTurn(turn('revise the unit'), source, deps(model.complete, pagesOf(20)), limits)
    expect(result.text).toContain('= 70')
    expect(result.text).not.toContain('= 25 for the grade')
    expect(result.text).toContain('5 + 8 = 13')
    expect(result.text).not.toContain('(p. The next idea')
  })

  it('study repairs tab tables, drops page fragments, and kills paraphrase repeats', async () => {
    const model = brain([
      ...bookAs('study', 'Read pp. 1-6.'),
      { when: /Which (section|unit) above do they mean/i, says: 'PAGES 1-6' },
      { when: /TL;DR recap/i, says: 'Cells in series add; in parallel they stay.' },
      {
        when: /revising a book part by part in one connected|writing revision notes from book pages/i,
        says: (user) => /part 2 of/i.test(user)
          ? 'To measure current, the ammeter is connected in series with the circuit. Batteries store chemical energy for later use.'
          : 'The ammeter is connected in series with the circuit to measure current.\n\nAspect\tSeries\tParallel\nTotal EMF\tSum of cells\tOne cell\nConnection\tPlus to minus\tAll plus together\n\n158).',
      },
    ])
    const result = await runTurn(turn('revise the unit'), source, deps(model.complete, pagesOf(20)), limits)
    expect(result.text).toContain('| Aspect | Series | Parallel |')
    expect(result.text).toContain('| Total EMF | Sum of cells | One cell |')
    expect(result.text).not.toMatch(/\n158\)\.\s*(\n|$)/)
    expect(result.text.split('connected in series with the circuit').length - 1).toBe(1)
    expect(result.text).toContain('Batteries store chemical energy for later use.')
  })

  it('a named lesson the contents mangled is found by its printed heading in the body', async () => {
    const scanSource: BookSource = {
      id: 'scan2', name: 'Scan Book 2', pageCount: 60,
      tocRanges: [{ title: 'Unit 2', startPage: 40, endPage: 60, level: 0 }],
    }
    const pages = pagesOf(60, (n) => n === 45
      ? 'Cyber Awareness and Dangerous Electronic Games\nElectronic games are digital programs designed for entertainment and education with enough text.'
      : `Content of page ${n}. This page teaches topic ${n} in enough detail to be readable text.`)
    const model = brain([
      ...bookAs('explain'),
      { when: /Which (section|unit) above do they mean/i, says: 'SECTION: Cyber Awareness and Dangerous Electronic Games' },
      { when: /answering a student from their book/i, says: 'Electronic games are digital programs (p. 45).' },
    ])
    const result = await runTurn(turn('explain the games lesson'), scanSource, deps(model.complete, pages), limits)
    expect(result.pages.length).toBeGreaterThan(0)
    expect(Math.min(...result.pages)).toBe(45)
    expect(Math.max(...result.pages)).toBeLessThanOrEqual(60)
  })

  it('lesson ranges from the printed contents merge with structured unit ranges', async () => {
    const contentsPage = 'Computational Thinking ..... 5 Artificial Intelligence Algorithms ..... 8 Cyber Awareness and Dangerous Electronic Games ..... 12 Artificial Intelligence and Deepfakes ..... 16'
    const lessonSource: BookSource = {
      id: 'lessons', name: 'Lesson Book', pageCount: 20, contentsPage: 1,
      tocRanges: [{ title: 'Unit 2', startPage: 5, endPage: 20, level: 0 }],
    }
    const pages = pagesOf(20, (n) => n === 1 ? contentsPage : `Content of page ${n}. This page teaches topic ${n} in enough detail to be readable text.`)
    const map = await buildBookMap(lessonSource, deps(async () => '', pages), limits)
    expect(map.ranges.some((range) => range.title.includes('Electronic Games') && range.startPage === 12)).toBe(true)
    expect(map.ranges.some((range) => range.title === 'Unit 2')).toBe(true)
  })

  it('a course-map page with no declared contents page becomes the TOC, not unit 1', async () => {
    const courseMap = [
      'UNIT 1 · Chemical Reactions',
      'Lesson 1 · Types of Chemical Reactions page 2',
      'Lesson 2 · Combustion and Pollution page 8',
      'Lesson 3 · Smoking and Its Hazards page 11',
      'UNIT 2 · Electricity and Magnetism',
      'Lesson 1 · Electric Current page 13',
      'Lesson 2 · Electric Circuits page 16',
    ].join('\n')
    const mapSource: BookSource = {
      id: 'course-map', name: 'Science Book', pageCount: 18, contentsPage: null,
      tocRanges: [
        { title: 'UNIT 1 · Chemical Reactions', startPage: 1, endPage: 1, level: 0, label: 'Course Map & Unit Index' },
        { title: 'UNIT 1', startPage: 2, endPage: 12, level: 0 },
        { title: 'UNIT 2', startPage: 13, endPage: 18, level: 0 },
      ],
    }
    const pages = pagesOf(18, (n) => n === 1 ? courseMap : `Content of page ${n}. This page teaches topic ${n} in enough detail to be readable text.`)
    const map = await buildBookMap(mapSource, deps(async () => '', pages), limits)
    expect(map.ranges.some((range) => range.startPage === 1)).toBe(false)
    expect(map.ranges.find((range) => range.startPage === 2 && range.level === 1))
      .toMatchObject({ startPage: 2, endPage: 7, title: 'Types of Chemical Reactions' })
    expect(positionalWindow(map, { part: 'lesson', unit: '1', item: '1' })).toMatchObject({ start: 2, end: 7 })
  })

  it('cloud-prep labels survive into the map the runtime searches', async () => {
    const prepSource: BookSource = {
      id: 'prep', name: 'Prep Book', pageCount: 20, contentsPage: 1,
      tocRanges: [{
        title: 'Unit 1', startPage: 2, endPage: 20, level: 0,
        label: 'Chemical reactions and combustion',
        explanation: 'How substances react and burn, with lab safety rules.',
        keywords: ['احتراق', 'تفاعلات كيميائية', 'combustion'],
      }],
    }
    const pages = pagesOf(20)
    const map = await buildBookMap(prepSource, deps(async () => '', pages), limits)
    const unit = map.ranges.find((range) => range.title === 'Unit 1')
    expect(unit?.label).toBe('Chemical reactions and combustion')
    expect(unit?.explanation).toContain('How substances react')
    expect(unit?.keywords).toContain('احتراق')
    expect(map.text).toContain('label: Chemical reactions and combustion')
    expect(map.text).toContain('احتراق')
  })

  it('buildStructure partitions a book into units and lessons at ingest', async () => {
    const contentsPage = 'Chemical Reactions ..... 3 Combustion Reactions ..... 8 Electric Current ..... 13 Electric Circuits ..... 18'
    const headingFor = (n: number) => (n <= 2 ? '' : n <= 7 ? 'Lesson 1: Chemical Reactions' : n <= 12 ? 'Lesson 2: Combustion Reactions' : n <= 17 ? 'Lesson 1: Electric Current' : 'Lesson 2: Electric Circuits')
    const pages = pagesOf(22, (n) => (n === 2 ? contentsPage : `${headingFor(n)}\nThis page teaches its topic ${n} with enough readable text to study from.`))
    const built = buildStructure(pages, { contentsPage: 2 })
    expect(built.contentsPage).toBe(2)
    const lessonStarts = built.ranges.filter((range) => range.level === 1).map((range) => range.startPage)
    expect(lessonStarts).toEqual([3, 8, 13, 18])
    const unitRanges = built.ranges.filter((range) => range.level === 0)
    expect(unitRanges.length).toBe(2)
    expect(unitRanges[0].startPage).toBe(3)
    expect(unitRanges[1].startPage).toBe(13)
  })

  it('buildStructure reads letter-spaced UNIT/LESSON headers into units and lessons', () => {
    const lessonNumbers = [1, 1, 2, 2, 3, 1, 2, 2, 2, 3, 3]
    const pages = pagesOf(12, (n) => n === 1
      ? 'P R E P 3 S C I E N C E U N I T S 1 + 2 I N O N E B O O K L E T\nCover text.'
      : `U N I T ${n <= 6 ? 1 : 2} \uFFFD L E S S O N ${lessonNumbers[n - 2]} - T O P I C\nBody text for page ${n}, enough to read.`)
    const built = buildStructure(pages)
    const units = built.ranges.filter((range) => range.level === 0)
    expect(units.map((unit) => [unit.startPage, unit.endPage])).toEqual([[2, 6], [7, 12]])
    const second = units[1]
    const lessons = built.ranges.filter((range) => range.level === 1
      && range.startPage >= second.startPage && range.endPage <= second.endPage)
    expect(lessons.map((lesson) => [lesson.startPage, lesson.endPage])).toEqual([[7, 7], [8, 10], [11, 12]])
  })

  it('labelSearchWindow bridges an Arabic subject ask to English prep labels', () => {
    const map = {
      book: 'T', pageCount: 12, contents: '', lines: [],
      ranges: [
        { title: 'Unit 1 — Chemistry', startPage: 1, endPage: 6, level: 0, label: 'Chemical Reactions', explanation: 'types of chemical reactions and combustion', keywords: ['تفاعلات', 'احتراق', 'chemistry'] },
        { title: 'Unit 2', startPage: 7, endPage: 12, level: 0, label: 'Electric Current, Potential Difference & Resistance', explanation: 'current intensity, potential difference, EMF and resistance', keywords: ['electric current', 'resistance', 'أوم'] },
      ],
    } as unknown as BookMap
    const win = labelSearchWindow('اديني ملخص لكل قوانين الفزياء في الكتاب ده', map)
    expect(win && [win.start, win.end]).toEqual([7, 12])
    expect(labelSearchWindow('اشرحلي درس السحر', map)).toBeNull()
  })

  it('simple-local mode gets the same plan call as cloud and still answers from located pages', async () => {
    const model = brain([
      ...bookAs('explain'),
      { when: /Which (section|unit) above do they mean/i, says: 'PAGES 5-6' },
      { when: /answering a student from their book/i, says: 'Current flows through a closed circuit loop in the conductor (p. 5).' },
    ])
    const result = await runTurn(
      turn('explain current'), source, deps(model.complete, pagesOf(20), { simpleLocal: true }), limits,
    )
    expect(model.prompts.some((prompt) => /planning how you will answer/i.test(prompt))).toBe(true)
    expect(result.pages.length).toBeGreaterThan(0)
    expect(result.text).toContain('closed circuit')
  })

  it('simple-local mode answers a naked scanned PDF from page embeddings alone', async () => {
    const naked: BookSource = {
      id: 'naked', name: 'Naked Scanned PDF', pageCount: 10, tocRanges: [], contentsPage: null,
      embeddings: [
        { page: 5, vector: [0, 1] },
        { page: 6, vector: [0, 1] },
        { page: 7, vector: [1, 0] },
      ],
    }
    const model = brain([
      ...bookAs('explain'),
      { when: /answering a student from their book/i, says: 'Potential difference is the work done per unit charge (p. 7).' },
    ])
    const result = await runTurn(
      turn('explain the potential difference'), naked,
      deps(model.complete, pagesOf(10), { simpleLocal: true, embedText: async () => [1, 0] }),
      limits,
    )
    expect(result.pages).toEqual([7])
    expect(result.text).toMatch(/potential difference/i)
    expect(model.prompts.some((prompt) => /whole study book or only one section/i.test(prompt))).toBe(false)
  })

  it('a unit ask accepts a meaning hit only inside a unit, never the contents page', async () => {
    const unitSource: BookSource = {
      id: 'unit-hit', name: 'Big Scan', pageCount: 250,
      tocRanges: [
        { title: 'Unit 1 — Chemical Reactions', startPage: 7, endPage: 110, level: 0 },
        { title: 'Unit 2 — Electricity and Magnetism', startPage: 111, endPage: 244, level: 0 },
        { title: 'Unit 3 — Variation of Traits', startPage: 245, endPage: 250, level: 0 },
      ],
      embeddings: [
        { page: 4, vector: [1, 0] },
        { page: 5, vector: [1, 0] },
        { page: 6, vector: [1, 0] },
        { page: 130, vector: [0, 1] },
      ],
    }
    const model = brain([
      ...bookAs('study', 'Read and explain Unit 2.', 'unit'),
      { when: /extract a position reference/i, says: '{"part":"unit","unit":"2","item":"none","title":"none"}' },
      { when: /TL;DR recap/i, says: 'Unit 2 recap.' },
      { when: /revising a book part by part in one connected|writing revision notes from book pages/i, says: 'Unit 2 teaching text.' },
    ])
    const result = await runTurn(
      turn('so explain whole unit 2'), unitSource,
      deps(model.complete, pagesOf(250), { simpleLocal: true, embedText: async () => [1, 0] }),
      { ...limits, maxPages: 400 },
    )
    expect(result.pages.length).toBeGreaterThan(0)
    expect(Math.min(...result.pages)).toBe(111)
    expect(Math.max(...result.pages)).toBe(244)
  })

  it('a meaning hit inside a lesson still promotes to its whole unit', async () => {
    const unitSource: BookSource = {
      id: 'unit-promote', name: 'Small Unit Book', pageCount: 20,
      tocRanges: [
        { title: 'Unit 1 — Chemistry', startPage: 1, endPage: 10, level: 0 },
        { title: 'Unit 2 — Electricity', startPage: 11, endPage: 20, level: 0 },
      ],
      embeddings: [
        { page: 3, vector: [0, 1] },
        { page: 13, vector: [1, 0] },
      ],
    }
    const model = brain([
      ...bookAs('study', 'Read and explain Unit 2.', 'unit'),
      { when: /extract a position reference/i, says: '{"part":"unit","unit":"2","item":"none","title":"none"}' },
      { when: /TL;DR recap/i, says: 'Electricity recap.' },
      { when: /revising a book part by part in one connected|writing revision notes from book pages/i, says: 'Electricity teaching text.' },
    ])
    const result = await runTurn(
      turn('explain unit 2'), unitSource,
      deps(model.complete, pagesOf(20), { simpleLocal: true, embedText: async () => [1, 0] }),
      { ...limits, maxPages: 40 },
    )
    expect(Math.min(...result.pages)).toBe(11)
    expect(Math.max(...result.pages)).toBe(20)
  })

  it('a last-lesson ask rejects a contents-page hit and teaches the counted lesson', async () => {
    const lessonSource: BookSource = {
      id: 'lesson-hit', name: 'Small Lesson Book', pageCount: 30,
      tocRanges: [
        { title: 'Unit 1 — Chemistry', startPage: 3, endPage: 10, level: 0 },
        { title: 'Lesson 1: Reactions', startPage: 3, endPage: 10, level: 1 },
        { title: 'Unit 2 — Electricity', startPage: 11, endPage: 30, level: 0 },
        { title: 'Lesson 1: Current', startPage: 11, endPage: 20, level: 1 },
        { title: 'Lesson 2: Forces', startPage: 21, endPage: 30, level: 1 },
      ],
      embeddings: [
        { page: 1, vector: [1, 0] },
        { page: 2, vector: [1, 0] },
        { page: 15, vector: [0, 1] },
      ],
    }
    const model = brain([
      ...bookAs('explain'),
      { when: /extract a position reference/i, says: '{"part":"lesson","unit":"2","item":"last","title":"none"}' },
      { when: /answering a student from their book/i, says: 'Forces are taught here (p. 25).' },
    ])
    const result = await runTurn(
      turn('explain last lesson in unit 2'), lessonSource,
      deps(model.complete, pagesOf(30), { simpleLocal: true, embedText: async () => [1, 0] }),
      limits,
    )
    expect(result.pages.length).toBeGreaterThan(0)
    expect(Math.min(...result.pages)).toBe(21)
    expect(Math.max(...result.pages)).toBeGreaterThanOrEqual(29)
    expect(Math.max(...result.pages)).toBeLessThanOrEqual(30)
  })

  it('split unit numbers still promote a subject hit to its owning unit', async () => {
    const subjectSource: BookSource = {
      id: 'subject-hit', name: 'Subject Book', pageCount: 250,
      tocRanges: [
        { title: 'Unit 1 — Chemical Reactions', startPage: 7, endPage: 110, level: 0 },
        { title: 'Unit 2 — Electricity and Magnetism', startPage: 111, endPage: 244, level: 0 },
        { title: 'Unit 3 — Variation of Traits', startPage: 245, endPage: 250, level: 0 },
      ],
      embeddings: [
        { page: 242, vector: [1, 0] },
        { page: 243, vector: [1, 0] },
        { page: 244, vector: [1, 0] },
        { page: 130, vector: [0, 1] },
      ],
    }
    let positionalCalls = 0
    const complete: Complete = async (request) => {
      if (/extract a position reference/i.test(request.system)) {
        positionalCalls += 1
        return positionalCalls === 1
          ? '{"part":"unit","unit":"4","item":"none","title":"<exact title of the FOURTH unit line>"}'
          : '{"part":"unit","unit":"1","item":"none","title":"Unit 1 — Chemical Reactions"}'
      }
      const s = `${request.system}\n${request.user}`
      if (/exactly one word: chat/i.test(s)) return 'book'
      if (/kind of help/i.test(s)) return 'summarize'
      if (/revising a book part by part|writing revision notes from book pages/i.test(s)) return 'Physics laws teaching text.'
      if (/TL;DR recap/i.test(s)) return 'Physics recap.'
      if (/answering a student from their book/i.test(s)) return 'Physics teaching (p. 242).'
      return 'book'
    }
    const result = await runTurn(
      turn('give me a revision that contain all physics laws in this book'), subjectSource,
      deps(complete, pagesOf(250), { simpleLocal: true, embedText: async () => [1, 0] }),
      { ...limits, maxPages: 400 },
    )
    expect(positionalCalls).toBe(2)
    expect(Math.min(...result.pages)).toBe(111)
    expect(Math.max(...result.pages)).toBe(244)
  })

  it('unit shorthand ("u2") is never extracted as a page number', async () => {
    const smallSource: BookSource = {
      id: 'small-units', name: 'Small Units Book', pageCount: 12,
      tocRanges: [
        { title: 'Unit 1 — Chemistry', startPage: 1, endPage: 6, level: 0 },
        { title: 'Unit 2 — Electricity', startPage: 7, endPage: 12, level: 0 },
      ],
    }
    const model = brain([
      { when: /extract page numbers/i, says: '{"start":2,"end":3}' },
      ...bookAs('explain'),
      { when: /extract a position reference/i, says: '{"part":"unit","unit":"2","item":"none","title":"none"}' },
      { when: /answering a student from their book/i, says: 'Unit two teaching text (p. 8).' },
    ])
    const result = await runTurn(
      turn('explain u2'), smallSource,
      deps(model.complete, pagesOf(12), { simpleLocal: true }), limits,
    )
    expect(Math.min(...result.pages)).toBeGreaterThanOrEqual(7)
    expect(Math.max(...result.pages)).toBeLessThanOrEqual(12)
  })

  it('"u2" rejects an embeddings hit inside Unit 1', async () => {
    const smallSource: BookSource = {
      id: 'small-units-3', name: 'Small Units Book 3', pageCount: 12,
      tocRanges: [
        { title: 'Unit 1 — Chemistry', startPage: 1, endPage: 6, level: 0 },
        { title: 'Unit 2 — Electricity', startPage: 7, endPage: 12, level: 0 },
      ],
      embeddings: [
        { page: 2, vector: [1, 0] },
        { page: 9, vector: [0, 1] },
      ],
    }
    const model = brain([
      ...bookAs('explain'),
      { when: /extract a position reference/i, says: '{"part":"unit","unit":"2","item":"none","title":"none"}' },
      { when: /answering a student from their book/i, says: 'Unit two teaching text (p. 9).' },
    ])
    const result = await runTurn(
      turn('explain u2'), smallSource,
      deps(model.complete, pagesOf(12), { simpleLocal: true, embedText: async () => [1, 0] }), limits,
    )
    expect(Math.min(...result.pages)).toBeGreaterThanOrEqual(7)
    expect(Math.max(...result.pages)).toBeLessThanOrEqual(12)
  })

  it('a standalone typed page number still wins ("page 9")', async () => {
    const smallSource: BookSource = {
      id: 'small-units-2', name: 'Small Units Book 2', pageCount: 12,
      tocRanges: [
        { title: 'Unit 1 — Chemistry', startPage: 1, endPage: 6, level: 0 },
        { title: 'Unit 2 — Electricity', startPage: 7, endPage: 12, level: 0 },
      ],
    }
    const model = brain([
      { when: /extract page numbers/i, says: '{"start":9,"end":9}' },
      ...bookAs('explain'),
      { when: /answering a student from their book/i, says: 'Page nine teaching (p. 9).' },
    ])
    const result = await runTurn(
      turn('explain page 9'), smallSource,
      deps(model.complete, pagesOf(12), { simpleLocal: true }), limits,
    )
    expect(result.pages).toEqual([9])
  })

  it('the writer may skip any part it judges not worth revising', async () => {
    const skipSource: BookSource = {
      id: 'skip-book', name: 'Skip Book', pageCount: 40,
      tocRanges: [
        { title: 'Unit 2 — Electricity', startPage: 11, endPage: 40, level: 0 },
        { title: 'Lesson 1: Current', startPage: 11, endPage: 20, level: 1 },
        { title: 'Lesson 2: Forces', startPage: 21, endPage: 40, level: 1 },
      ],
    }
    const model = brain([
      ...bookAs('summarize'),
      { when: /extract a position reference/i, says: '{"part":"lesson","unit":"1","item":"1","title":"Lesson 1: Current"}' },
      { when: /revising a book part by part|writing revision notes from book pages/i, says: (user: string) => user.includes('[p. 11]') ? 'SKIP: pure exercises' : 'Current teaching text here.' },
      { when: /TL;DR recap/i, says: 'Current recap here.' },
    ])
    const events: string[] = []
    const result = await runTurn(
      turn('revise the current lesson'), skipSource,
      deps(model.complete, pagesOf(40), { emit: (event: { message?: string }) => { if (event.message) events.push(event.message) } }), limits,
    )
    expect(result.text).toContain('Current teaching text here.')
    expect(result.text).not.toMatch(/\bSKIP\b/)
    expect(model.prompts.join('\n')).toMatch(/SKIPPING IS ALLOWED for ANY part/)
    expect(model.prompts.join('\n')).toMatch(/READ FIRST, THEN DECIDE/)
    expect(events.some((m) => /Purpose: summarize/.test(m))).toBe(true)
    expect(events.some((m) => /skipped — pure exercises/.test(m))).toBe(true)
    expect(Math.min(...result.pages)).toBeGreaterThanOrEqual(11)
  })

  it('"continue" resumes after the last covered page, inside the same window', async () => {
    const bigSource: BookSource = {
      id: 'big', name: 'Big Book', pageCount: 250,
      tocRanges: [
        { title: 'Unit 1 — Chemical Reactions', startPage: 1, endPage: 110, level: 0 },
        { title: 'Unit 2 — Electricity and Magnetism', startPage: 111, endPage: 244, level: 0 },
      ],
    }
    const model = brain([
      ...bookAs('study', 'Continue Unit 2.'),
      { when: /Which (section|unit) above do they mean/i, says: 'SECTION: Unit 2 — Electricity and Magnetism' },
      { when: /revising a book part by part in one connected|writing revision notes from book pages/i, says: 'Continued teaching text.' },
    ])
    const result = await runTurn(
      turn('continue', { history: [{ role: 'user', content: 'explain unit 2' }], lastCitedPages: [111, 115, 120] }),
      bigSource, deps(model.complete, pagesOf(250)), { ...limits, maxPages: 12 },
    )
    expect(result.pages.length).toBeGreaterThan(0)
    expect(Math.min(...result.pages)).toBe(121)
  })

  it('an answer with no citations is retried once asking for them', async () => {
    const model = brain([
      ...bookAs('explain'),
      { when: /Which (section|unit) above do they mean/i, says: 'PAGES 5-6' },
      {
        when: /answering a student from their book/i,
        says: (user) => /no page citations/i.test(user)
          ? 'Current flows (p. 5) through a closed circuit loop.'
          : 'Current flows through a closed circuit loop without citing.',
      },
    ])
    const result = await runTurn(turn('explain current'), source, deps(model.complete, pagesOf(20)), limits)
    expect(result.text).toContain('(p. 5)')
  })

  it('an answer that never cites still ends with a verified Sources footer', async () => {
    const model = brain([
      ...bookAs('explain'),
      { when: /Which (section|unit) above do they mean/i, says: 'PAGES 5-6' },
      { when: /answering a student from their book/i, says: 'Current flows through a closed circuit loop in the conductor.' },
    ])
    const result = await runTurn(turn('explain current'), source, deps(model.complete, pagesOf(20)), limits)
    expect(result.text).toContain('Sources: p. 5, p. 6')
  })

  it('citations to pages that were never read are stripped', async () => {
    const model = brain([
      ...bookAs('explain'),
      { when: /Which (section|unit) above do they mean/i, says: 'PAGES 5-6' },
      { when: /answering a student from their book/i, says: 'Current flows in a closed circuit (p. 5). Voltage is magic (p. 999).' },
    ])
    const result = await runTurn(turn('explain current'), source, deps(model.complete, pagesOf(20)), limits)
    expect(result.text).toContain('(p. 5)')
    expect(result.text).not.toContain('(p. 999)')
  })

  it('page text is clipped to the real context window on small devices', async () => {
    const longPages = pagesOf(20, (n) => `Content of page ${n}. ${'filler words here '.repeat(220)}`)
    const model = brain([
      ...bookAs('explain'),
      { when: /Which (section|unit) above do they mean/i, says: 'PAGES 5-7' },
      { when: /answering a student from their book/i, says: 'A grounded answer with enough length to pass the retry threshold.' },
    ])
    const result = await runTurn(
      turn('explain pages 5-7', { contextTokens: 2048 }),
      source, deps(model.complete, longPages), limits,
    )
    expect(result.pages).toEqual([5, 6, 7])
    const answerPrompt = model.prompts.find((prompt) => prompt.includes('[p. 5]')) || ''
    expect(answerPrompt.length).toBeGreaterThan(0)
    expect(answerPrompt.length).toBeLessThan(5500)
  })

  it('explicit page forms: "pp. a-b" ranges and out-of-range tails clamp into the book', async () => {
    const model = brain([
      ...bookAs('explain'),
      {
        when: /extract page numbers/i,
        says: (user) => {
          const line = /Student: ([^\n]*)/.exec(user)?.[1] || ''
          const nums = (line.match(/\d+/g) || []).map(Number)
          return JSON.stringify(nums.length > 1 ? { start: nums[0], end: nums[1] } : { start: nums[0] ?? null, end: nums[0] ?? null })
        },
      },
      { when: /answering a student from their book/i, says: 'Grounded answer with enough length to pass.' },
    ])
    const ranged = await runTurn(turn('explain pp. 5-7'), source, deps(model.complete, pagesOf(20)), limits)
    expect(ranged.pages).toEqual([5, 6, 7])
    const clamped = await runTurn(turn('explain pages 18-25'), source, deps(model.complete, pagesOf(20)), limits)
    expect(clamped.pages).toEqual([18, 19, 20])
    const pluralSingle = await runTurn(turn('explain pages 5'), source, deps(model.complete, pagesOf(20)), limits)
    expect(pluralSingle.pages).toEqual([5])
    const fromForm = await runTurn(turn('explain pages from 5 to 7'), source, deps(model.complete, pagesOf(20)), limits)
    expect(fromForm.pages).toEqual([5, 6, 7])
  })

  it('explain — one question from located pages', async () => {
    const model = brain([
      ...bookAs('explain'),
      { when: /Which (section|unit) above do they mean/i, says: 'PAGES 5-6' },
      { when: /answering a student from their book/i, says: 'Topic five is explained on page 5.' },
    ])
    const result = await runTurn(turn('اشرحلي الخامس'), source, deps(model.complete, pagesOf(20)), limits)
    expect(result.intent).toBe('explain')
    expect(result.pages).toEqual([5, 6])
  })
})

describe('a lookup ask gets one brief answer', () => {
  const bigSource: BookSource = {
    id: 'big', name: 'Big Book', pageCount: 250,
    tocRanges: [
      { title: 'Unit 1 — Chemical Reactions', startPage: 1, endPage: 110, level: 0 },
      { title: 'Unit 2 — Electricity and Magnetism', startPage: 111, endPage: 244, level: 0 },
      { title: 'Unit 3 — Variation of Traits', startPage: 245, endPage: 250, level: 0 },
    ],
  }
  const lookupRule = (says: string) => ({ when: /one specific question from a book/i, says })

  it('"what is on page 15" is a lookup: one brief writer call, no headings, no TL;DR, no flashcards or quiz', async () => {
    const model = brain([
      ...bookAs('lookup'),
      { when: /extract page numbers/i, says: '{"start":15,"end":15}' },
      lookupRule('Page 15 introduces the main idea in one short paragraph (p. 15).'),
    ])
    const result = await runTurn(turn('what is on page 15'), source, deps(model.complete, pagesOf(20)), limits)
    expect(result.intent).toBe('lookup')
    expect(result.pages).toEqual([15])
    expect(model.prompts.filter((prompt) => /one specific question from a book/i.test(prompt))).toHaveLength(1)
    expect(result.text).not.toContain('##')
    expect(result.text).not.toContain('TL;DR')
    expect(result.text).not.toMatch(/flashcard|quiz/i)
    expect(result.sections).toEqual([])
  })

  it('"who is the author" is a lookup and the menu may pick the whole book', async () => {
    const model = brain([
      ...bookAs('lookup'),
      { when: /Pick the numbered part/i, says: 'ALL' },
      lookupRule('The author is Abalayla (Ammar) (p. 1).'),
    ])
    const result = await runTurn(turn('who is the author'), bigSource, deps(model.complete, pagesOf(250)), limits)
    expect(result.intent).toBe('lookup')
    expect(result.pages.length).toBeGreaterThan(0)
    expect(result.text).toMatch(/author/i)
    expect(result.text).not.toContain('##')
  })

  it('"how many lessons in unit 2" is a lookup, never a quiz or a multi-part study', async () => {
    const model = brain([
      ...bookAs('lookup'),
      { when: /extract page numbers/i, says: '{"start":2,"end":2}' },
      { when: /extract a position reference/i, says: '{"part":"unit","unit":"2","item":"none","title":"none"}' },
      lookupRule('Unit 2 has two lessons (p. 111).'),
    ])
    const result = await runTurn(turn('how many lessons in unit 2'), bigSource, deps(model.complete, pagesOf(250), { simpleLocal: true }), limits)
    expect(result.intent).toBe('lookup')
    expect(result.pages.length).toBeGreaterThan(0)
    expect(result.pages.every((page) => page >= 111 && page <= 244)).toBe(true)
    expect(result.sections).toEqual([])
    expect(model.prompts.some((prompt) => /revising a book part by part|writing revision notes from book pages/i.test(prompt))).toBe(false)
    expect(model.prompts.some((prompt) => /exam-style questions/i.test(prompt))).toBe(false)
  })

  it('"unit 2" alone never becomes page 2', async () => {
    const model = brain([
      ...bookAs('lookup'),
      { when: /extract page numbers/i, says: '{"start":2,"end":2}' },
      { when: /extract a position reference/i, says: '{"part":"unit","unit":"2","item":"none","title":"none"}' },
      lookupRule('Unit 2 covers electricity and magnetism (p. 111).'),
    ])
    const result = await runTurn(turn('unit 2'), bigSource, deps(model.complete, pagesOf(250), { simpleLocal: true }), limits)
    expect(result.pages.length).toBeGreaterThan(0)
    expect(Math.min(...result.pages)).toBeGreaterThanOrEqual(111)
    expect(Math.max(...result.pages)).toBeLessThanOrEqual(244)
    expect(model.prompts.join('\n')).not.toMatch(/\[p\. 2\]/)
  })

  it('"quiz me on unit 2" still gets a quiz', async () => {
    const model = brain([
      ...bookAs('quiz'),
      { when: /extract page numbers/i, says: '{"start":2,"end":2}' },
      { when: /extract a position reference/i, says: '{"part":"unit","unit":"2","item":"none","title":"none"}' },
      { when: /exam-style questions/i, says: '1. What is electric current?\nA) Flow of charge\nB) A circuit\nAnswer Key:\n1. A (p. 111)' },
    ])
    const result = await runTurn(turn('quiz me on unit 2'), bigSource, deps(model.complete, pagesOf(250), { simpleLocal: true }), limits)
    expect(result.intent).toBe('quiz')
    expect(result.text).toMatch(/Answer Key/)
    expect(Math.min(...result.pages)).toBeGreaterThanOrEqual(111)
  })

  it('"explain lesson 1" is still an explanation, not a lookup', async () => {
    const lessonSource: BookSource = {
      id: 'lesson-book', name: 'Lesson Book', pageCount: 30,
      tocRanges: [
        { title: 'Unit 1', startPage: 1, endPage: 30, level: 0 },
        { title: 'Lesson 1: Intro', startPage: 1, endPage: 10, level: 1 },
        { title: 'Lesson 2: More', startPage: 11, endPage: 20, level: 1 },
      ],
    }
    const model = brain([
      ...bookAs('explain'),
      { when: /extract page numbers/i, says: '{"start":1,"end":1}' },
      { when: /extract a position reference/i, says: '{"part":"lesson","unit":"1","item":"1","title":"none"}' },
      { when: /answering a student from their book/i, says: 'Lesson one teaches the intro idea (p. 1).' },
    ])
    const result = await runTurn(turn('explain lesson 1'), lessonSource, deps(model.complete, pagesOf(30), { simpleLocal: true }), limits)
    expect(result.intent).toBe('explain')
    expect(result.text).toContain('Lesson one')
    expect(model.prompts.some((prompt) => /one specific question from a book/i.test(prompt))).toBe(false)
  })
})

describe('a topic the book lacks', () => {
  it('keeps the chat alive and asks what they meant, citing nothing', async () => {
    const model = brain([
      ...bookAs('explain'),
      { when: /Which (section|unit) above do they mean/i, says: 'NOTFOUND' },
    ])
    const result = await runTurn(turn('explain photosynthesis'), source, deps(model.complete, pagesOf(20)), limits)
    expect(result.pages).toEqual([])
    expect(result.text).toMatch(/Sorry, what do you mean\?/)
  })

  it('retries with a low tool budget and answers when the topic is found', async () => {
    const retrySource: BookSource = { id: 'retry', name: 'Retry Book', pageCount: 20 }
    const retryPages = pagesOf(20, (n) => n === 6
      ? 'Photosynthesis is how plants make food from light with enough readable text to study.'
      : `Content of page ${n} with enough readable text to study from.`)
    const model = brain([
      ...bookAs('explain'),
      { when: /Which (section|unit) above do they mean/i, says: 'NOTFOUND' },
      { when: /using tools/i, says: (user: string) => (/Pages you have read:/.test(user) ? 'DONE' : 'READ 6-6') },
      { when: /answering a student from their book/i, says: 'Photosynthesis makes food from light (p. 6).' },
    ])
    const result = await runTurn(turn('explain photosynthesis'), retrySource, deps(model.complete, retryPages), limits)
    expect(result.pages).toEqual([6])
    expect(result.text).toMatch(/Photosynthesis makes food/)
  })
})

describe('the tool loop', () => {
  it('an unlocated topic is found with SNIPPETS then READ', async () => {
    const toolSource: BookSource = { id: 'tools', name: 'Tool Book', pageCount: 20 }
    const toolPages = pagesOf(20, (n) => {
      if (n === 3) return 'Gravity in electric circuits\nElectric current is gravity of charges flowing in a closed loop with enough readable text.'
      if (n === 4) return 'Lesson 1: Electric Current\nMore gravity examples with enough readable text to study from.'
      return `Content of page ${n}. This page teaches topic ${n} in enough detail to be readable text.`
    })
    const model = brain([
      ...bookAs('explain'),
      { when: /Which (section|unit) above do they mean/i, says: 'explain' },
      {
        when: /using tools/i,
        says: (user: string) => (/Pages you have read:/.test(user) ? 'DONE' : /SNIPPETS/.test(user) ? 'READ 3-4' : /CALCULATE/.test(user) ? 'SNIPPETS gravity' : 'CALCULATE 100/10'),
      },
      { when: /answering a student from their book/i, says: 'Gravity moves charges here.' },
    ])
    const result = await runTurn(
      turn('explain gravity in circuits'),
      toolSource,
      deps(model.complete, toolPages, { search: async () => [3, 4] }),
      limits,
    )
    expect(result.pages).toEqual([3, 4])
    expect(result.text).toMatch(/Gravity moves charges/)
  })
})

describe('study answer quality guards', () => {
  it('dedupes repeats, repairs LaTeX units, and corrects decimal arithmetic', async () => {
    const qualitySource: BookSource = {
      id: 'quality', name: 'Quality Book', pageCount: 6,
      tocRanges: [{ title: 'Unit 1 — Current', startPage: 1, endPage: 6, level: 0 }, { title: 'Unit 1 — Current', startPage: 1, endPage: 6, level: 1 }],
    }
    const repeated = 'The electric cell pushes free electrons in one direction along a closed path in the circuit.'
    const model = brain([
      ...bookAs('study', 'Read unit 1.', 'lesson'),
      { when: /Which (section|unit) above do they mean/i, says: 'SECTION: Unit 1 — Current' },
      { when: /choose what a student means inside one unit/i, says: 'LESSON: Unit 1 — Current' },
      {
        when: /revising a book part by part in one connected|writing revision notes from book pages/i,
        says: (user: string) => (/part 2 of/i.test(user)
          ? `${repeated} A voltmeter is connected in parallel to measure potential difference.`
          : `${repeated} Cells in series: 1.5 V + 1.5 V + 1.5 V = 9 V. Work $ W = 240 text J $.`),
      },
    ])
    const result = await runTurn(turn('explain unit 1 current'), qualitySource, deps(model.complete, pagesOf(6)), limits)
    const occurrences = result.text.split('pushes free electrons in one direction').length - 1
    expect(occurrences).toBe(1)
    expect(result.text).toContain('= 4.5')
    expect(result.text).toContain('\\text{J}')
  })

  it('cleanup keeps real citations, code parens, numeric facts, and list lines intact', async () => {
    const source: BookSource = {
      id: 'cleanup', name: 'Cleanup Book', pageCount: 6,
      tocRanges: [{ title: 'Unit 1 — Current', startPage: 1, endPage: 6, level: 0 }, { title: 'Lesson 1: Current', startPage: 1, endPage: 6, level: 1 }],
    }
    const part1 = 'Current flows through the wire (p. 2). The function f() returns the current value for the circuit. Resistor 1 carries 2 amperes of current in this branch. Resistor 2 carries 3 amperes of current in this branch.\n- first bullet point here\n- second bullet point here'
    const part2 = 'Voltage pushes the charges around the closed loop path (p. 5).'
    const model = brain([
      ...bookAs('study', 'Read unit 1.', 'lesson'),
      { when: /Which (section|unit) above do they mean/i, says: 'SECTION: Unit 1 — Current' },
      { when: /choose what a student means inside one unit/i, says: 'LESSON: Unit 1 — Current' },
      {
        when: /revising a book part by part in one connected|writing revision notes from book pages/i,
        says: (user: string) => (/part 2 of/i.test(user) ? part2 : part1),
      },
    ])
    const result = await runTurn(turn('explain unit 1 current'), source, deps(model.complete, pagesOf(6)), limits)
    expect(result.text).toContain('(p. 2). The function')
    expect(result.text).toContain('f() returns')
    expect(result.text).toContain('Resistor 1 carries 2 amperes')
    expect(result.text).toContain('Resistor 2 carries 3 amperes')
    expect(result.text).toContain('- first bullet point here\n- second bullet point here')
  })
})

describe('study parts run concurrently', () => {
  const scriptedStudy = () => brain([
    ...bookAs('study', 'Read pp. 1-12.'),
    { when: /Which (section|unit) above do they mean/i, says: 'PAGES 1-12' },
    { when: /TL;DR recap/i, says: 'One short recap of the unit.' },
  ])
  const partOf = (user: string) => Number(/part (\d+) of/i.exec(user)?.[1] || 1)
  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

  it('sends independent parts to the model at the same time, up to the cap', async () => {
    const scripted = scriptedStudy()
    let inflight = 0
    let peak = 0
    const complete: Complete = async (request) => {
      if (/revising a book part by part in one connected|writing revision notes from book pages/i.test(request.system)) {
        inflight += 1
        peak = Math.max(peak, inflight)
        await sleep(15)
        inflight -= 1
        const part = partOf(request.user)
        return `Part ${part} teaches a unique idea number ${part} about electricity.`
      }
      return scripted.complete(request)
    }
    const result = await runTurn(turn('revise the unit'), source, deps(complete, pagesOf(20)), limits)
    expect(peak).toBe(3)
    expect(result.sections.filter((section) => section.label !== 'TL;DR').length).toBe(4)
  })

  it('writes notes in part order even when a later part finishes first', async () => {
    const scripted = scriptedStudy()
    const writes: string[] = []
    const complete: Complete = async (request) => {
      if (/revising a book part by part in one connected|writing revision notes from book pages/i.test(request.system)) {
        const part = partOf(request.user)
        await sleep(part === 1 ? 25 : 5)
        return `Teaching for part ${part} is unique and ordered.`
      }
      return scripted.complete(request)
    }
    const result = await runTurn(
      turn('revise the unit'), source,
      deps(complete, pagesOf(20), { writeFile: async (markdown: string) => { writes.push(markdown) } }),
      limits,
    )
    expect(result.sections.filter((section) => section.label !== 'TL;DR').map((section) => section.label))
      .toEqual(['pp. 1–3', 'pp. 4–6', 'pp. 7–9', 'pp. 10–12'])
    const text = result.text
    expect(text.indexOf('Teaching for part 1')).toBeLessThan(text.indexOf('Teaching for part 2'))
    expect(text.indexOf('Teaching for part 2')).toBeLessThan(text.indexOf('Teaching for part 3'))
    const firstWriteWithPart2 = writes.findIndex((markdown) => markdown.includes('Teaching for part 2'))
    expect(firstWriteWithPart2).toBeGreaterThanOrEqual(0)
    expect(writes[firstWriteWithPart2]).toContain('Teaching for part 1')
  })

  it('a failing part does not cancel its siblings', async () => {
    const scripted = scriptedStudy()
    const complete: Complete = async (request) => {
      if (/revising a book part by part in one connected|writing revision notes from book pages/i.test(request.system)) {
        const part = partOf(request.user)
        await sleep(5)
        if (part === 2) throw new Error('the cloud refused this part')
        return `Surviving teaching for part ${part} only.`
      }
      return scripted.complete(request)
    }
    const result = await runTurn(turn('revise the unit'), source, deps(complete, pagesOf(20)), limits)
    expect(result.text).toContain('Surviving teaching for part 1')
    expect(result.text).toContain('Surviving teaching for part 3')
    expect(result.text).toContain('Surviving teaching for part 4')
    expect(result.text).not.toContain('Surviving teaching for part 2')
  })

  it('simpleLocal keeps only a small number of parts in flight', async () => {
    const scripted = scriptedStudy()
    let inflight = 0
    let peak = 0
    const complete: Complete = async (request) => {
      if (/revising a book part by part in one connected|writing revision notes from book pages/i.test(request.system)) {
        inflight += 1
        peak = Math.max(peak, inflight)
        await sleep(10)
        inflight -= 1
        return `Local part ${partOf(request.user)} teaches something unique.`
      }
      return scripted.complete(request)
    }
    await runTurn(turn('revise the unit'), source, deps(complete, pagesOf(20), { simpleLocal: true }), limits)
    expect(peak).toBe(2)
    expect(peak).toBeLessThan(3)
  })

  it('simpleLocal gets the same answer budget as cloud for study parts and direct answers', async () => {
    const longPages = pagesOf(20, (n) => `Page ${n} teaches topic ${n}. ${'This sentence explains the idea in detail. '.repeat(60)}`)
    const partBudgets: number[] = []
    const answerBudgets: number[] = []
    const scriptedStudy = brain([
      ...bookAs('study', 'Read pp. 1-12.'),
      { when: /Which (section|unit) above do they mean/i, says: 'PAGES 1-12' },
      { when: /revising a book part by part in one connected|writing revision notes from book pages/i, says: 'Teaching for these pages is unique and clear.' },
    ])
    const studyComplete: Complete = async (request) => {
      if (/revising a book part by part in one connected|writing revision notes from book pages/i.test(request.system)) partBudgets.push(Number(request.maxTokens || 0))
      return scriptedStudy.complete(request)
    }
    await runTurn(turn('revise the unit'), source, deps(studyComplete, longPages, { simpleLocal: true }), { ...limits, pageChars: 2000 })
    expect(partBudgets.length).toBeGreaterThan(0)
    expect(Math.max(...partBudgets)).toBe(1200)

    const scriptedAnswer = brain([
      ...bookAs('explain'),
      { when: /Which (section|unit) above do they mean/i, says: 'PAGES 5-6' },
      { when: /answering a student from their book/i, says: 'Current flows through a closed loop (p. 5).' },
    ])
    const answerComplete: Complete = async (request) => {
      if (/answering a student from their book/i.test(request.system)) answerBudgets.push(Number(request.maxTokens || 0))
      return scriptedAnswer.complete(request)
    }
    await runTurn(turn('explain current'), source, deps(answerComplete, longPages, { simpleLocal: true }), limits)
    expect(answerBudgets).toEqual([1400])
  })

  it('simpleLocal skips pure exercise pages without asking the model to read them', async () => {
    const exercise = (n: number) => `Page ${n}. Choose the correct answer: a. one b. two c. three d. four. More text so the page is readable.`
    const pages = pagesOf(6, (n) => n <= 3 ? exercise(n) : `Page ${n} teaches the theory clearly in enough detail to be readable.`)
    const partPrompts: string[] = []
    const scripted = brain([
      ...bookAs('study', 'Read pp. 1-6.'),
      { when: /Which (section|unit) above do they mean/i, says: 'PAGES 1-6' },
      { when: /revising a book part by part in one connected|writing revision notes from book pages/i, says: 'Teaching for the theory pages only.' },
    ])
    const complete: Complete = async (request) => {
      if (/revising a book part by part in one connected|writing revision notes from book pages/i.test(request.system)) partPrompts.push(request.user)
      return scripted.complete(request)
    }
    const result = await runTurn(turn('revise the unit'), source, deps(complete, pages, { simpleLocal: true }), limits)
    expect(partPrompts.length).toBe(1)
    expect(partPrompts[0]).toContain('[p. 4]')
    expect(partPrompts[0]).not.toContain('[p. 1]')
    expect(result.text).toContain('Teaching for the theory pages only.')
  })

  it('simpleLocal whole-book runs are not cut off by the cloud per-part deadline', async () => {
    let now = 0
    const manyPages = { ...source, pageCount: 27 }
    const partPrompts: string[] = []
    const scripted = brain([
      ...bookAs('study', 'Read pp. 1-27.'),
      { when: /Which (section|unit) above do they mean/i, says: 'PAGES 1-27' },
      { when: /revising a book part by part in one connected|writing revision notes from book pages/i, says: (user) => `Teaching for pages from ${/Pages? ([\d\-–]+) from/.exec(user)?.[1] || 'x'} is unique and clear.` },
    ])
    const complete: Complete = async (request) => {
      if (/revising a book part by part in one connected|writing revision notes from book pages/i.test(request.system)) {
        partPrompts.push(request.user)
        const reply = await scripted.complete(request)
        if (/Pages 1[-–]3 from/.test(request.user)) now += 65 * 60 * 1000
        return reply
      }
      return scripted.complete(request)
    }
    const result = await runTurn(
      turn('revise the unit'), manyPages,
      deps(complete, pagesOf(27), { simpleLocal: true, now: () => now }),
      { ...limits, maxPages: 40 },
    )
    // Old local deadline: max(1h, 9 * 90s) = 1h, so 65 minutes in stopped the run after part 2.
    expect(result.text).not.toContain('Stopped at part')
    expect(partPrompts.some((prompt) => /Pages 7[-–]9 from/.test(prompt))).toBe(true)
    expect(result.sections.length).toBe(9)
  })

  it('simpleLocal keeps teaching when a part answer is clean but far too short for its pages', async () => {
    const longPages = pagesOf(6, (n) => `Page ${n} teaches topic ${n}. ${'This sentence explains the idea in detail. '.repeat(40)}`)
    const partPrompts: string[] = []
    const scripted = brain([
      ...bookAs('study', 'Read pp. 1-6.'),
      { when: /Which (section|unit) above do they mean/i, says: 'PAGES 1-6' },
      {
        when: /revising a book part by part in one connected|writing revision notes from book pages/i,
        says: (user) => {
          partPrompts.push(user)
          if (/You stopped early/i.test(user)) return 'Voltage is the push that moves charge around the circuit (p. 2). Resistance opposes that flow (p. 3).'
          return 'Electric current is the flow of charge (p. 1).'
        },
      },
    ])
    const result = await runTurn(turn('revise the unit'), source, deps(scripted.complete, longPages, { simpleLocal: true }), { ...limits, pageChars: 1600 })
    expect(partPrompts.some((prompt) => /You stopped early/i.test(prompt))).toBe(true)
    expect(result.text).toContain('Electric current is the flow of charge')
    expect(result.text).toContain('Voltage is the push that moves charge')
  })

  it('does not continue a part whose answer ends with a page citation', async () => {
    const longPages = pagesOf(3, (n) => `Page ${n} teaches topic ${n}. ${'This sentence explains the idea in detail. '.repeat(50)}`)
    const partPrompts: string[] = []
    const scripted = brain([
      ...bookAs('study', 'Read pp. 1-3.'),
      { when: /Which (section|unit) above do they mean/i, says: 'PAGES 1-3' },
      {
        when: /revising a book part by part in one connected|writing revision notes from book pages/i,
        says: (user) => {
          partPrompts.push(user)
          return `Electric current is the flow of electric charge through a conductor when a potential difference is applied across it, and metals conduct because they contain free electrons that move under that push (p. 1). Conditions: an electric source and a closed circuit so charge flows along a continuous path (p. 2). Current intensity is the charge passing a cross-section each second, measured in amperes (p. 3).`
        },
      },
    ])
    const result = await runTurn(turn('revise the unit'), source, deps(scripted.complete, longPages, { simpleLocal: true }), { ...limits, pageChars: 1600 })
    expect(partPrompts.some((prompt) => /You stopped early/i.test(prompt))).toBe(false)
    expect(partPrompts.some((prompt) => /Continue the answer EXACTLY/i.test(prompt))).toBe(false)
    expect(result.text).toContain('measured in amperes (p. 3).')
  })

  it('simpleLocal skips unit-opener and terminology pages before reading', async () => {
    const pages = pagesOf(6, (n) => n === 1
      ? `Learning Outcomes By the end of this unit, students will: 1. Explain how motors work. 2. Compare circuits. ${'More wording here. '.repeat(8)}`
      : n === 2
        ? `Lesson Terminology - Free electrons. - Electric current. Included Skills: Practical. ${'More wording here. '.repeat(8)}`
        : `Page ${n} teaches electric current clearly in enough detail to be readable.`)
    const partPrompts: string[] = []
    const scripted = brain([
      ...bookAs('study', 'Read pp. 1-6.'),
      { when: /Which (section|unit) above do they mean/i, says: 'PAGES 1-6' },
      { when: /revising a book part by part in one connected|writing revision notes from book pages/i, says: (user) => { partPrompts.push(user); return `Teaching for part ${/part (\d+)/.exec(user)?.[1] || '1'} is clear (p. 3).` } },
    ])
    const result = await runTurn(turn('revise the unit'), source, deps(scripted.complete, pages, { simpleLocal: true }), limits)
    expect(partPrompts.length).toBeGreaterThan(0)
    expect(partPrompts.every((prompt) => !prompt.includes('[p. 1]') && !prompt.includes('[p. 2]'))).toBe(true)
    expect(result.text).toContain('Teaching for part')
  })

  it('detects exercise pages and unit openers from real OCR-shaped text', () => {
    const exercise = 'Third 7? Test on Lesson Three om\nChoose the correct answer:\n(1) The main reason for the difficulty of quitting smoking is the ............. substance.\n@ tar (b) ash (c) nicotine d) lead\nWhat are the consequences of each of the following:\n(1) An increased percentage of nicotine in the blood.'
    expect(looksLikeExercisePage(exercise)).toBe(true)
    expect(looksLikeFrontMatterPage('Lesson One\nLesson Two\nLearning Outcomes By the end of this unit, students will\n1. Collect data about electric circuits.')).toBe(true)
    expect(looksLikeFrontMatterPage('Lesson Terminology\n- Free electrons.\n- Electric current.\nIncluded Skills, Values and Issues:\n- Skills: Practical')).toBe(true)
    expect(looksLikeFrontMatterPage('The simple electric circuit consists of components: a cell is a source of electric current.')).toBe(false)
  })

  it('stripTemplateLabels removes summary headers, student meta lines, labels and citation lists', () => {
    const cleaned = stripTemplateLabels([
      '**Summary of pages 110–116** The student is asked to summarize the content on pages 110–116 of the book *Prep3 Main bbok_1.pdf*. Page 115 compares a bicycle chain to a circuit (p. 115).',
      '',
      '**Key points:**',
      '- Current needs a closed circuit (p. 116).',
      '',
      '**Formulas and definitions:**',
      'The current is I = Q / t (p. 116).',
      '',
      '**Citations:**',
      '- p. 115: analogy',
      '- p. 116: conditions',
      '',
      '**Formula:** I = Q / t',
    ].join('\n'))
    expect(cleaned).not.toMatch(/Summary of pages|student is asked|Key points|Formulas and definitions|Citations|p\. 115: analogy|Formula:/)
    expect(cleaned).toContain('Page 115 compares a bicycle chain to a circuit (p. 115).')
    expect(cleaned).toContain('Current needs a closed circuit (p. 116).')
    expect(cleaned).toContain('The current is I = Q / t (p. 116).')
    expect(cleaned).toContain('I = Q / t')
    expect(stripTemplateLabels('Here are my revision notes for that page: A carrier hides the trait (p. 30).')).toBe('A carrier hides the trait (p. 30).')
    expect(stripTemplateLabels('Here are revision notes for p. 28:\nTraits pass through genes (p. 28).')).toBe('Traits pass through genes (p. 28).')
    expect(stripTemplateLabels('(pp. 6–10) The book covers chemical reactions and combustion. Here is the explanation:\n**Types of reactions**\nBonds break and form (p. 6).'))
      .toBe('**Types of reactions**\nBonds break and form (p. 6).')
    expect(stripTemplateLabels('**Summary of Key Points:**\nTrait one (p. 36).\n\n(18)\n(30)')).toBe('Trait one (p. 36).')
    expect(closeTruncatedCitations('Text (Page 6) and (Pages 7-8) and (p. 9) and (pp.)'))
      .toBe('Text (p. 6) and (p. 7–8) and (p. 9) and ')
  })

  it('simpleLocal study prompt is plain pages: no carry, already-taught list or part framing', async () => {
    const partPrompts: string[] = []
    let parts = 0
    const scripted = brain([
      ...bookAs('study', 'Read pp. 1-6.'),
      { when: /Which (section|unit) above do they mean/i, says: 'PAGES 1-6' },
      {
        when: /writing revision notes from book pages/i,
        says: (user) => {
          partPrompts.push(user)
          parts += 1
          return `Page set ${parts} teaches a unique idea about circuits in detail (p. ${parts === 1 ? 1 : 4}).`
        },
      },
    ])
    await runTurn(turn('revise the unit'), source, deps(scripted.complete, pagesOf(6), { simpleLocal: true }), limits)
    expect(partPrompts.length).toBe(2)
    expect(partPrompts.every((prompt) => /Write revision notes that teach these pages/.test(prompt))).toBe(true)
    expect(partPrompts.join('\n')).not.toMatch(/Already taught|notes so far|This is part|Continue directly|The pages to teach now/)
    expect(partPrompts[0]).toContain('[p. 1]')
    expect(partPrompts[1]).toContain('[p. 4]')
    expect(partPrompts[1]).not.toContain('[p. 1]')
  })

  it('simpleLocal rewrites page by page when a reply starts with an orphan citation fragment', async () => {
    const pages = pagesOf(3, (n) => `Page ${n} teaches electric current in enough detail. ${'More explanation text here. '.repeat(8)}`)
    const pagePrompts: string[] = []
    let groupCalls = 0
    const scripted = brain([
      ...bookAs('study', 'Read pp. 1-3.'),
      { when: /Which (section|unit) above do they mean/i, says: 'PAGES 1-3' },
      {
        when: /writing revision notes from book pages/i,
        says: () => {
          groupCalls += 1
          return `17). Resistance is the opposition to current flow in a conductor. ${'More teaching words so this looks like a long paragraph of notes. '.repeat(8)}(p. 1).`
        },
      },
      { when: /one book page/i, says: (user) => { pagePrompts.push(user); return `Page teaching in own words (p. ${/Page (\d+) from/.exec(user)?.[1] || '1'}).` } },
    ])
    const result = await runTurn(turn('revise the unit'), source, deps(scripted.complete, pages, { simpleLocal: true }), limits)
    expect(groupCalls).toBe(1)
    expect(pagePrompts.length).toBe(3)
    expect(result.text).toContain('Page teaching in own words')
    expect(result.text).not.toContain('17). Resistance')
  })

  it('simpleLocal skips a cover / contents page before reading', async () => {
    const toc = 'Prep 3 Science\nUnits 1 to 4 · short, simple study notes\nUNIT 1 · Chemical Reactions\nLesson 1 · Types of Chemical Reactions page 2\nLesson 2 · Combustion and Pollution page 8\nUNIT 2 · Electricity and Magnetism\nLesson 1 · Electric Current page 13\nLesson 2 · Electric Circuits page 16'
    const pages = pagesOf(4, (n) => n === 1 ? toc : `Page ${n} teaches electric current clearly in enough detail to be readable.`)
    const partPrompts: string[] = []
    const scripted = brain([
      ...bookAs('study', 'Read pp. 1-4.'),
      { when: /Which (section|unit) above do they mean/i, says: 'PAGES 1-4' },
      { when: /revising a book part by part in one connected|writing revision notes from book pages/i, says: (user) => { partPrompts.push(user); return `Teaching for part ${/part (\d+)/.exec(user)?.[1] || '1'} is clear (p. 2).` } },
    ])
    await runTurn(turn('revise the unit'), source, deps(scripted.complete, pages, { simpleLocal: true }), limits)
    expect(partPrompts.length).toBeGreaterThan(0)
    expect(partPrompts.every((prompt) => !prompt.includes('[p. 1]'))).toBe(true)
  })

  it('simpleLocal rewrites page by page when a batched reply copies the pages', async () => {
    const sheet = (n: number) => `PAGE ${n} SHEET\nConcept ${n} is described here on the student sheet with enough words to look like teaching content.\nKey detail ${n} follows on this page with more words so the line is long.`
    const pages = pagesOf(3, sheet)
    const pagePrompts: string[] = []
    const scripted = brain([
      ...bookAs('study', 'Read pp. 1-4.'),
      { when: /Which (section|unit) above do they mean/i, says: 'PAGES 1-4' },
      {
        when: /revising a book part by part in one connected|writing revision notes from book pages/i,
        says: (user) => {
          const start = user.indexOf('[p. 1]')
          return user.slice(start).split('\n\n').slice(0, 3).join('\n\n')
        },
      },
      {
        when: /one book page/i,
        says: (user) => {
          pagePrompts.push(user)
          const n = /Page (\d+) from/.exec(user)?.[1] || '1'
          return `Concept ${n} is taught in your own words with a clear explanation of what it means (p. ${n}).`
        },
      },
    ])
    const result = await runTurn(turn('revise the unit'), source, deps(scripted.complete, pages, { simpleLocal: true }), limits)
    expect(pagePrompts.length).toBe(3)
    expect(result.text).toContain('is taught in your own words')
    expect(result.text).not.toContain('PAGE 1 SHEET')
  })

  it('simpleLocal rewrites page by page when a reply collapses to a broken fragment', async () => {
    const pages = pagesOf(3, (n) => `Page ${n} teaches electric current in enough detail. ${'More explanation text here. '.repeat(6)}`)
    let calls = 0
    const scripted = brain([
      ...bookAs('study', 'Read pp. 1-3.'),
      { when: /Which (section|unit) above do they mean/i, says: 'PAGES 1-3' },
      {
        when: /revising a book part by part in one connected|writing revision notes from book pages/i,
        says: () => {
          calls += 1
          return 'Chemical Reactions\n\nIn a reaction, bonds break and new ones form. (p. '
        },
      },
      { when: /one book page/i, says: (user) => `Page teaching in own words (p. ${/Page (\d+) from/.exec(user)?.[1] || '1'}).` },
    ])
    const result = await runTurn(turn('revise the unit'), source, deps(scripted.complete, pages, { simpleLocal: true }), limits)
    expect(calls).toBeGreaterThanOrEqual(1)
    expect(result.text).toContain('Page teaching in own words')
    expect(result.text).not.toContain('In a reaction, bonds break')
  })
})

describe('a named unit in a big book', () => {
  const bigSource: BookSource = {
    id: 'big', name: 'Big Book', pageCount: 250,
    tocRanges: [
      { title: 'Unit 1 — Chemical Reactions', startPage: 1, endPage: 110, level: 0 },
      { title: 'Unit 2 — Electricity and Magnetism', startPage: 111, endPage: 244, level: 0 },
      { title: 'Unit 3 — Variation of Traits', startPage: 245, endPage: 250, level: 0 },
    ],
  }
  const partRule = { when: /revising a book part by part in one connected|writing revision notes from book pages/i, says: (user: string) => (/part 2 of/i.test(user) ? 'More electricity teaching.' : 'Electricity and magnetism teaching.') }

  it('"explain unittt 2 plzzz" — model understands, contents resolve to pp. 111–244, walked whole', async () => {
    const model = brain([
      ...bookAs('explain'),
      { when: /Which (section|unit) above do they mean/i, says: 'SECTION: Unit 2 — Electricity and Magnetism' },
      partRule,
    ])
    const result = await runTurn(turn('give me a full explanation about unitttttt 2 plzzz'), bigSource, deps(model.complete, pagesOf(250)), { ...limits, readBatch: 5, maxPages: 400 })
    expect(result.pages.length).toBeGreaterThan(0)
    expect(Math.min(...result.pages)).toBeGreaterThanOrEqual(111)
    expect(Math.max(...result.pages)).toBe(244)
    expect(result.text).toMatch(/Electricity and Magnetism/)
    expect(result.text).not.toMatch(/## \d+\./)
  })

  it('"LESSON 2" from the model resolves to Unit 2 in the contents, never to page 2', async () => {
    const model = brain([
      ...bookAs('explain'),
      { when: /Which (section|unit) above do they mean/i, says: 'LESSON 2' },
      partRule,
    ])
    const result = await runTurn(turn('explain unit 2'), bigSource, deps(model.complete, pagesOf(250)), { ...limits, readBatch: 5, maxPages: 400 })
    expect(Math.min(...result.pages)).toBeGreaterThanOrEqual(111)
  })

  it('the located section from the model is followed', async () => {
    const locatedSource: BookSource = {
      id: 'guard', name: 'Guard Book', pageCount: 250,
      tocRanges: [
        { title: 'Unit 2 — Artificial Intelligence and Cybersecurity', startPage: 100, endPage: 163, level: 0 },
        { title: 'Prediction Using an Artificial Intelligence Model', startPage: 100, endPage: 126, level: 1 },
        { title: 'Cyber Awareness and Dangerous Electronic Games', startPage: 127, endPage: 138, level: 1 },
      ],
    }
    const model = brain([
      ...bookAs('explain'),
      { when: /Which (section|unit) above do they mean/i, says: 'SECTION: Cyber Awareness and Dangerous Electronic Games' },
      { when: /answering a student from their book/i, says: 'Electronic games are digital programs (p. 128).' },
    ])
    const result = await runTurn(turn('explain for me the games lesson'), locatedSource, deps(model.complete, pagesOf(250)), limits)
    expect(Math.min(...result.pages)).toBe(127)
  })

  it('"summary of the whole subject" walks the entire book, not lesson 1', async () => {
    const unitSource: BookSource = {
      id: 'big3', name: 'Big Book 3', pageCount: 250,
      tocRanges: [
        { title: 'Unit 1 — Chemical Reactions', startPage: 1, endPage: 110, level: 0 },
        { title: 'Unit 2 — Electricity and Magnetism', startPage: 111, endPage: 244, level: 0 },
        { title: 'Prediction Using an Artificial Intelligence Model', startPage: 111, endPage: 126, level: 1 },
      ],
    }
    const model = brain([
      ...bookAs('study', 'Read and explain.', 'book'),
      { when: /Which (section|unit) above do they mean/i, says: 'SECTION: Prediction Using an Artificial Intelligence Model' },
      { when: /TL;DR recap/i, says: 'Whole book recap.' },
      { when: /revising a book part by part in one connected|writing revision notes from book pages/i, says: 'Book teaching text here.' },
    ])
    const result = await runTurn(
      turn('ممكن تشرحلي الكتاب ده لان عليا امتحانات وعايز ملخص للمادة دي', {
        history: [{ role: 'user', content: 'explain each unit and make full revision for this material' }],
      }),
      unitSource, deps(model.complete, pagesOf(250)), { ...limits, maxPages: 400 },
    )
    expect(result.pages.length).toBeGreaterThan(0)
    expect(Math.min(...result.pages)).toBe(1)
    expect(Math.max(...result.pages)).toBe(250)
  })

  it('model scope answer "book" walks the entire book (no keyword parsing)', async () => {
    const model = brain([
      ...bookAs('explain', 'Explain the whole subject for exams.', 'book'),
      { when: /Which (section|unit) above do they mean/i, says: 'LESSON 100' },
      { when: /TL;DR recap/i, says: 'Whole book recap.' },
      { when: /revising a book part by part in one connected|writing revision notes from book pages/i, says: 'Book teaching text here.' },
    ])
    const result = await runTurn(
      turn('ممكن تشرحلي الكتاب ده لان عليا امتحانات وعايز ملخص للمادة دي'),
      bigSource, deps(model.complete, pagesOf(250)), { ...limits, maxPages: 400 },
    )
    expect(result.pages.length).toBeGreaterThan(0)
    expect(Math.min(...result.pages)).toBe(1)
    expect(Math.max(...result.pages)).toBe(250)
  })

  it('"explain each unit" overrides a lesson-1 pick and walks the whole unit', async () => {
    const unitSource: BookSource = {
      id: 'big2', name: 'Big Book 2', pageCount: 250,
      tocRanges: [
        { title: 'Unit 1 — Chemical Reactions', startPage: 1, endPage: 110, level: 0 },
        { title: 'Unit 2 — Electricity and Magnetism', startPage: 111, endPage: 244, level: 0 },
        { title: 'Prediction Using an Artificial Intelligence Model', startPage: 111, endPage: 126, level: 1 },
      ],
    }
    const model = brain([
      ...bookAs('study', 'Read and explain.', 'unit'),
      { when: /Which (section|unit) above do they mean/i, says: 'SECTION: Prediction Using an Artificial Intelligence Model' },
      { when: /TL;DR recap/i, says: 'Whole unit recap.' },
      { when: /revising a book part by part in one connected|writing revision notes from book pages/i, says: 'Unit teaching text here.' },
    ])
    const result = await runTurn(
      turn('explain each unit and make full revision for this material'),
      unitSource, deps(model.complete, pagesOf(250)), { ...limits, maxPages: 400 },
    )
    expect(result.pages.length).toBeGreaterThan(0)
    expect(Math.min(...result.pages)).toBe(111)
    expect(Math.max(...result.pages)).toBe(244)
  })

  it('a topic lesson stays that lesson — never a whole-book walk', async () => {
    const topicSource: BookSource = {
      id: 'pony', name: 'Pony Book', pageCount: 24,
      tocRanges: [
        { title: 'Unit 1', startPage: 1, endPage: 8, level: 0 },
        { title: 'Unit 2', startPage: 9, endPage: 24, level: 0 },
        { title: 'Unit 2 — Cyber Awareness and Dangerous Electronic Games', startPage: 10, endPage: 14, level: 1 },
        { title: 'Unit 2 — Artificial Intelligence and Deepfakes', startPage: 15, endPage: 24, level: 1 },
      ],
    }
    const model = brain([
      ...bookAs('study', 'Read the games lesson.', 'lesson'),
      { when: /Which (section|unit) above do they mean/i, says: 'SECTION: Cyber Awareness and Dangerous Electronic Games' },
      { when: /TL;DR recap/i, says: 'The games lesson recap.' },
      { when: /revising a book part by part in one connected|writing revision notes from book pages/i, says: 'This lesson teaches its own topic.' },
    ])
    const result = await runTurn(
      turn('اشرحلي الدرس اللي بيتكلم عن ال video games'),
      topicSource, deps(model.complete, pagesOf(24)), limits,
    )
    expect(result.pages.length).toBeGreaterThan(0)
    expect(Math.min(...result.pages)).toBe(10)
    expect(Math.max(...result.pages)).toBe(14)
  })

  it('a subject-qualified first lesson narrows inside its unit, never the whole book', async () => {
    const physicsSource: BookSource = {
      id: 'physics', name: 'Science Book', pageCount: 40,
      tocRanges: [
        { title: 'Unit 1 — Matter', startPage: 1, endPage: 6, level: 0 },
        { title: 'Unit 2 — Physics', startPage: 7, endPage: 26, level: 0 },
      ],
    }
    const physicsPages = pagesOf(40, (n) => {
      if (n < 7) return `Matter page ${n} with enough readable text to study from.`
      if (n > 26) return `Appendix page ${n} with enough readable text to study from.`
      const lesson = n < 14 ? 'Lesson 1: Forces and Motion' : 'Lesson 2: Energy and Work'
      return `${lesson}\nThis page teaches its topic ${n} with enough readable text to study from.`
    })
    const model = brain([
      ...bookAs('study', 'Read the first physics lesson.', 'lesson'),
      { when: /Which (section|unit) above do they mean/i, says: 'SECTION: Unit 2 — Physics' },
      { when: /choose what a student means inside one unit/i, says: 'LESSON: Lesson 1: Forces and Motion' },
      { when: /TL;DR recap/i, says: 'Forces change motion.' },
      { when: /revising a book part by part in one connected|writing revision notes from book pages/i, says: 'This lesson teaches forces and motion.' },
    ])
    const result = await runTurn(
      turn('اشرحلي اول درس يتكلم عن الفيزياء'),
      physicsSource, deps(model.complete, physicsPages), limits,
    )
    expect(result.pages.length).toBeGreaterThan(0)
    expect(Math.min(...result.pages)).toBe(7)
    expect(Math.max(...result.pages)).toBe(13)
  })

  it('units-only contents ask for the containing unit, not a lesson title', () => {
    const prompt = wherePrompt(turn('ممكن تشرحلي اول درس بيتكلم عن الكمياء في الكتاب ده'), {
      book: 'Science Book', pageCount: 40, contents: '', lines: [], ranges: [
        { title: 'Unit 1 - Chemical Reactions and Their Environmental Impacts', startPage: 7, endPage: 20, level: 0 },
        { title: 'Unit 2 - Electricity and Magnetism', startPage: 21, endPage: 40, level: 0 },
      ], text: '',
    })
    expect(prompt).toMatch(/top-level parts \(units or chapters\)/)
    expect(prompt).toMatch(/الكمياء/)
    expect(prompt).toMatch(/UNIT that contains it/)
    expect(prompt).not.toMatch(/only reply with a unit title when they asked for the whole unit/)
  })

  it('a whole-unit ask keeps the whole unit, not one lesson inside it', async () => {
    const physicsSource: BookSource = {
      id: 'physics-unit', name: 'Science Book', pageCount: 40,
      tocRanges: [
        { title: 'Unit 1 — Matter', startPage: 1, endPage: 6, level: 0 },
        { title: 'Unit 2 — Physics', startPage: 7, endPage: 26, level: 0 },
      ],
    }
    const physicsPages = pagesOf(40, (n) => {
      if (n < 7) return `Matter page ${n} with enough readable text to study from.`
      if (n > 26) return `Appendix page ${n} with enough readable text to study from.`
      const lesson = n < 14 ? 'Lesson 1: Forces and Motion' : 'Lesson 2: Energy and Work'
      return `${lesson}\nThis page teaches its topic ${n} with enough readable text to study from.`
    })
    const model = brain([
      ...bookAs('study', 'Read the whole unit.', 'lesson'),
      { when: /Which (section|unit) above do they mean/i, says: 'SECTION: Unit 2 — Physics' },
      { when: /choose what a student means inside one unit/i, says: 'WHOLE' },
      { when: /TL;DR recap/i, says: 'The unit covers forces and energy.' },
      { when: /revising a book part by part in one connected|writing revision notes from book pages/i, says: 'This part teaches the unit.' },
    ])
    const result = await runTurn(
      turn('اشرحلي الوحدة التانية'),
      physicsSource, deps(model.complete, physicsPages), limits,
    )
    expect(result.pages.length).toBeGreaterThan(0)
    expect(Math.min(...result.pages)).toBe(7)
    expect(Math.max(...result.pages)).toBe(26)
  })

  it('first lesson in unit 1 grounds the plan to that lesson, not the pre-locate guess', async () => {
    const chemSource: BookSource = {
      id: 'chem-first', name: 'Science Book', pageCount: 20,
      tocRanges: [
        { title: 'Unit 1 — Chemical Reactions', startPage: 1, endPage: 13, level: 0 },
        { title: 'Unit 2 — Electricity and Magnetism', startPage: 14, endPage: 26, level: 0 },
      ],
    }
    const chemPages = pagesOf(26, (n) => {
      if (n > 20) return `Appendix page ${n} with enough readable text to study from.`
      const lesson = n <= 6 ? 'Lesson 1: Types of Chemical Reactions' : n <= 13 ? 'Lesson 2: Combustion Reactions' : 'Lesson 1: Electric Current'
      return `${lesson}\nThis page teaches its topic ${n} with enough readable text to study from.`
    })
    chemSource.pageCount = 26
    const model = brain([
      ...bookAs('study', 'I will read Units 1 and 2, chemical reactions and electricity.', 'lesson'),
      { when: /Which (section|unit) above do they mean/i, says: 'SECTION: Unit 1 — Chemical Reactions' },
      { when: /choose what a student means inside one unit/i, says: 'LESSON: Lesson 1: Types of Chemical Reactions' },
      { when: /TL;DR recap/i, says: 'Reactions have types.' },
      { when: /revising a book part by part in one connected|writing revision notes from book pages/i, says: 'This lesson teaches reaction types.' },
    ])
    const result = await runTurn(
      turn('اشرحلي اول درس في الوحدة الاولى'),
      chemSource, deps(model.complete, chemPages), limits,
    )
    expect(Math.min(...result.pages)).toBe(1)
    expect(Math.max(...result.pages)).toBe(6)
    expect(result.plan).toMatch(/Types of Chemical Reactions/)
    expect(result.plan).not.toMatch(/Units 1 and 2/)
  })

  it('a subject-named unit ("the physics unit") is a section, never the whole book', async () => {
    expect(WHOLE_BOOK_SYSTEM).toMatch(/اشرحلي وحدة الفيزياء -> section/)
    expect(WHOLE_BOOK_SYSTEM).toMatch(/explain the physics unit -> section/)
    expect(LESSON_PICK_SYSTEM).toMatch(/اشرحلي وحدة الفيزياء -> WHOLE/)
    const physicsUnitSource: BookSource = {
      id: 'physics-unit', name: 'Science Book', pageCount: 26,
      tocRanges: [
        { title: 'Unit 1 — Chemical Reactions', startPage: 1, endPage: 13, level: 0 },
        { title: 'Unit 2 — Electricity and Magnetism', startPage: 14, endPage: 26, level: 0 },
      ],
    }
    const physicsUnitPages = pagesOf(26, (n) => {
      const lesson = n <= 13 ? 'Lesson 1: Types of Chemical Reactions' : n <= 19 ? 'Lesson 1: Electric Current' : 'Lesson 2: Electric Circuits'
      return `${lesson}\nThis page teaches its topic ${n} with enough readable text to study from.`
    })
    const model = brain([
      ...bookAs('explain', 'Read the physics unit.', 'lesson'),
      { when: /Which (section|unit) above do they mean/i, says: 'SECTION: Unit 2 — Electricity and Magnetism' },
      { when: /choose what a student means inside one unit/i, says: 'WHOLE' },
      { when: /TL;DR recap/i, says: 'Electricity and magnetism basics.' },
      { when: /revising a book part by part in one connected|writing revision notes from book pages/i, says: 'This unit teaches electricity and magnetism.' },
    ])
    const result = await runTurn(
      turn('اشرحلي وحدة الفيزياء'),
      physicsUnitSource, deps(model.complete, physicsUnitPages), limits,
    )
    expect(Math.min(...result.pages)).toBe(14)
    expect(Math.max(...result.pages)).toBe(26)
    expect(result.plan).toMatch(/Electricity and Magnetism/)
  })

  it('the numbered menu decides unit, lesson, and not-in-book by number', async () => {
    const menuSource: BookSource = {
      id: 'menu', name: 'Science Book', pageCount: 26,
      tocRanges: [
        { title: 'Unit 1 — Chemical Reactions', startPage: 1, endPage: 13, level: 0 },
        { title: 'Lesson 1: Types of Chemical Reactions', startPage: 1, endPage: 6, level: 1 },
        { title: 'Lesson 2: Combustion Reactions', startPage: 7, endPage: 13, level: 1 },
        { title: 'Unit 2 — Electricity and Magnetism', startPage: 14, endPage: 26, level: 0 },
        { title: 'Lesson 1: Electric Current', startPage: 14, endPage: 19, level: 1 },
        { title: 'Lesson 2: Electric Circuits', startPage: 20, endPage: 26, level: 1 },
      ],
    }
    const menuPages = pagesOf(26, (n) => `Page ${n} teaches its topic with enough readable text to study from.`)
    const menuBrain = (pick: string) => brain([
      ...bookAs('explain', 'Read gently.', 'lesson'),
      { when: /ID only/, says: pick },
      { when: /TL;DR recap/i, says: 'Recap.' },
      { when: /revising a book part by part in one connected|writing revision notes from book pages/i, says: 'This part teaches its topic.' },
    ])
    const unit = await runTurn(turn('اشرحلي وحدة الفيزياء'), menuSource, deps(menuBrain('2').complete, menuPages), limits)
    expect(Math.min(...unit.pages)).toBe(14)
    expect(Math.max(...unit.pages)).toBe(26)
    expect(unit.plan).toMatch(/Electricity and Magnetism/)
    const lesson = await runTurn(turn('اشرحلي اول درس في وحدة الفيزياء'), menuSource, deps(menuBrain('{"id": "2.1"}').complete, menuPages), limits)
    expect(Math.min(...lesson.pages)).toBe(14)
    expect(Math.max(...lesson.pages)).toBe(19)
    const absent = await runTurn(turn('اشرحلي وحدة الجغرافيا'), menuSource, deps(menuBrain('NONE').complete, menuPages), limits)
    expect(absent.pages).toEqual([])
    expect(absent.text).toMatch(/Sorry, what do you mean\?/)
  })

  it('a menu lesson pick stays a lesson (no scope re-vote expands it)', async () => {
    const { MENU_SYSTEM, UNIT_SCOPE_SYSTEM } = await import('@/harness/prompts')
    expect(MENU_SYSTEM).toMatch(/فهمني الوحدة التانية -> <the id of the SECOND unit line>/)
    expect(MENU_SYSTEM).toMatch(/VERB never decides/)
    expect(UNIT_SCOPE_SYSTEM).toMatch(/حكيلي عن الوحدة الرابعة -> WHOLE/)
    expect(UNIT_SCOPE_SYSTEM).toMatch(/فهمني درس الدوائر الكهربائية -> LESSON/)
    const menuSource: BookSource = {
      id: 'menu-expand', name: 'Science Book', pageCount: 26,
      tocRanges: [
        { title: 'Unit 1 — Chemical Reactions', startPage: 1, endPage: 13, level: 0 },
        { title: 'Lesson 1: Types of Chemical Reactions', startPage: 1, endPage: 6, level: 1 },
        { title: 'Lesson 2: Combustion Reactions', startPage: 7, endPage: 13, level: 1 },
        { title: 'Unit 2 — Electricity and Magnetism', startPage: 14, endPage: 26, level: 0 },
        { title: 'Lesson 1: Electric Current', startPage: 14, endPage: 19, level: 1 },
        { title: 'Lesson 2: Electric Circuits', startPage: 20, endPage: 26, level: 1 },
      ],
    }
    const menuPages = pagesOf(26, (n) => `Page ${n} teaches its topic with enough readable text to study from.`)
    const model = brain([
      ...bookAs('explain', 'Read gently.', 'lesson'),
      { when: /ID only/, says: '{"id": "2.1"}' },
      { when: /TL;DR recap/i, says: 'Recap.' },
      { when: /revising a book part by part in one connected|writing revision notes from book pages/i, says: 'This part teaches its topic.' },
    ])
    const result = await runTurn(turn('اشرحلي اول درس في الوحدة التانية'), menuSource, deps(model.complete, menuPages), limits)
    expect(Math.min(...result.pages)).toBe(14)
    expect(Math.max(...result.pages)).toBe(19)
    expect(result.plan).toMatch(/Electric Current/)
  })

  it('a menu with no agreeing number falls back to the classic chain', async () => {
    const menuSource: BookSource = {
      id: 'menu-fallback', name: 'Science Book', pageCount: 26,
      tocRanges: [
        { title: 'Unit 1 — Chemical Reactions', startPage: 1, endPage: 13, level: 0 },
        { title: 'Lesson 1: Types of Chemical Reactions', startPage: 1, endPage: 6, level: 1 },
        { title: 'Lesson 2: Combustion Reactions', startPage: 7, endPage: 13, level: 1 },
        { title: 'Unit 2 — Electricity and Magnetism', startPage: 14, endPage: 26, level: 0 },
        { title: 'Lesson 1: Electric Current', startPage: 14, endPage: 19, level: 1 },
        { title: 'Lesson 2: Electric Circuits', startPage: 20, endPage: 26, level: 1 },
      ],
    }
    const model = brain([
      ...bookAs('explain', 'Read gently.', 'lesson'),
      { when: /ID only/, says: 'banana' },
      { when: /Which (section|unit) above do they mean/i, says: 'SECTION: Unit 2 — Electricity and Magnetism' },
      { when: /choose what a student means inside one unit/i, says: 'WHOLE' },
      { when: /TL;DR recap/i, says: 'Recap.' },
      { when: /revising a book part by part in one connected|writing revision notes from book pages/i, says: 'This part teaches its topic.' },
    ])
    const result = await runTurn(
      turn('اشرحلي الوحدة التانية'),
      menuSource, deps(model.complete, pagesOf(26, (n) => `Page ${n} teaches its topic with enough readable text to study from.`)), limits,
    )
    expect(Math.min(...result.pages)).toBe(14)
    expect(Math.max(...result.pages)).toBe(26)
  })

  it('two agreeing NONE lesson-picks mean not-in-book, not a guessed unit walk', async () => {
    const absentSource: BookSource = {
      id: 'absent', name: 'Science Book', pageCount: 26,
      tocRanges: [
        { title: 'Unit 1 — Chemical Reactions', startPage: 1, endPage: 13, level: 0 },
        { title: 'Lesson 1: Types of Chemical Reactions', startPage: 1, endPage: 6, level: 1 },
        { title: 'Lesson 2: Combustion Reactions', startPage: 7, endPage: 13, level: 1 },
        { title: 'Unit 2 — Electricity and Magnetism', startPage: 14, endPage: 26, level: 0 },
      ],
    }
    const model = brain([
      ...bookAs('explain', 'Read gently.', 'lesson'),
      { when: /Which (section|unit) above do they mean/i, says: 'SECTION: Unit 1 — Chemical Reactions' },
      { when: /choose what a student means inside one unit/i, says: 'NONE' },
    ])
    const result = await runTurn(
      turn('قولي عن تاريخ مصر الفرعونية من الكتاب ده'),
      absentSource, deps(model.complete, pagesOf(26)), limits,
    )
    expect(result.pages).toEqual([])
    expect(result.text).toMatch(/Sorry, what do you mean\?/)
  })

  it('a page typed in Arabic-Indic digits is that page', async () => {
    const model = brain([
      ...bookAs('explain'),
      { when: /answering a student from their book/i, says: 'Page 15 teaches its topic.' },
    ])
    const result = await runTurn(turn('اشرحلي صفحة ١٥'), source, deps(model.complete, pagesOf(20)), limits)
    expect(result.pages).toEqual([15])
  })

  it('ambiguous "first lesson" asks which unit instead of guessing Unit 2', async () => {
    const model = brain([
      ...bookAs('explain'),
      { when: /Which (section|unit) above do they mean/i, says: 'SECTION: Unit 2' },
    ])
    const result = await runTurn(turn('اشرحلي الدرس الاول'), bigSource, deps(model.complete, pagesOf(250)), limits)
    expect(result.pages).toEqual([])
    expect(result.text).toMatch(/Which one do you mean/)
    expect(result.text).toMatch(/Unit 1/)
    expect(result.text).toMatch(/Unit 2/)
  })

  it('a small located unit is explained directly from its pages', async () => {
    const model = brain([
      ...bookAs('explain'),
      { when: /Which (section|unit) above do they mean/i, says: 'SECTION: Unit 3 — Variation of Traits' },
      { when: /answering a student from their book/i, says: 'Variation of traits is explained here.' },
    ])
    const result = await runTurn(turn('explain unit 3'), bigSource, deps(model.complete, pagesOf(250)), limits)
    expect(result.pages).toEqual([245, 246, 247, 248, 249, 250])
  })

  it('no structured contents: the printed heading is found by scanning', async () => {
    const headingSource: BookSource = { id: 'scan', name: 'Scan Book', pageCount: 60 }
    const pages = pagesOf(60, (n) => n === 50
      ? 'Unit 2\nElectricity and Magnetism begins here with enough readable text to teach from.'
      : n === 55
        ? 'Unit 3\nVariation begins here with enough readable text to teach from.'
        : `Content of page ${n}. This page teaches topic ${n} in enough detail to be readable text.`)
    const model = brain([
      ...bookAs('explain'),
      { when: /Which (section|unit) above do they mean/i, says: 'SECTION: Unit 2' },
      { when: /answering a student from their book/i, says: 'Electricity begins on page 50.' },
    ])
    const result = await runTurn(turn('explain unit 2'), headingSource, deps(model.complete, pages), limits)
    expect(result.pages).toEqual([50, 51, 52, 53, 54])
  })
})

describe('a short topic query with hits narrows the scope to its hit window', () => {
  const aiPages = (n: number) => n >= 140 && n <= 145
    ? `Page ${n} explains artificial intelligence, machine learning and neural networks in enough readable detail to study.`
    : `Content of page ${n}. This page teaches topic ${n} in enough detail to be readable text.`
  const makeSource = (embeddings?: BookSource['embeddings']): BookSource => ({
    id: 'ai-189', name: 'Science Book', pageCount: 189,
    tocRanges: [
      { title: 'Unit 1 — Foundations of Science', startPage: 1, endPage: 60, level: 0 },
      { title: 'Unit 2 — Energy and Matter', startPage: 61, endPage: 120, level: 0 },
      { title: 'Unit 3 — Information Technology', startPage: 121, endPage: 189, level: 0 },
      { title: 'Lesson 1 — Artificial Intelligence', startPage: 141, endPage: 146, level: 1 },
    ],
    ...(embeddings ? { embeddings } : {}),
  })
  const aiHits = [
    { page: 141, vector: [1, 0] },
    { page: 142, vector: [1, 0] },
    { page: 143, vector: [1, 0] },
    { page: 144, vector: [1, 0] },
  ]
  const wholeBookModel = (menu: string) => brain([
    ...bookAs('study', 'Read and explain.', 'book'),
    { when: /ID only/, says: menu },
    { when: /TL;DR recap/i, says: 'Artificial intelligence recap.' },
    { when: /revising a book part by part in one connected|writing revision notes from book pages/i, says: (user: string) => /artificial intelligence/i.test(user) ? 'Artificial intelligence is taught here.' : 'This part teaches the book.' },
    { when: /answering a student from their book/i, says: 'Artificial intelligence is taught here (p. 141).' },
  ])
  const partsOf = (events: Array<{ type: string; message?: string }>) => {
    const line = [...events].reverse().find((event) => /Found .* · (\d+) parts?$/.test(String(event.message || '')))
    return line ? Number(/Found .* · (\d+) parts?$/.exec(String(line.message))![1]) : null
  }

  it('the model picking the AI lesson explains that lesson, not the whole book', async () => {
    const events: Array<{ type: string; message?: string }> = []
    const model = wholeBookModel('3.1')
    const result = await runTurn(
      turn('explain ai'), makeSource(aiHits),
      deps(model.complete, pagesOf(189, aiPages), {
        embedText: async () => [1, 0],
        emit: (event: { type: string; message?: string }) => { events.push(event) },
      }),
      { ...limits, maxPages: 400 },
    )
    const parts = partsOf(events)
    expect(parts).not.toBeNull()
    expect(parts!).toBeLessThanOrEqual(6)
    expect(parts!).toBeLessThan(32)
    expect(Math.min(...result.pages)).toBeGreaterThanOrEqual(141)
    expect(Math.max(...result.pages)).toBeLessThanOrEqual(146)
    expect(result.pages.some((page) => page < 100)).toBe(false)
  })

  it('a whole-book breadth vote walks the whole book even with hits', async () => {
    const events: Array<{ type: string; message?: string }> = []
    const model = wholeBookModel('banana')
    const result = await runTurn(
      turn('what is artificial intelligence'), makeSource(aiHits),
      deps(model.complete, pagesOf(189, aiPages), {
        embedText: async () => [1, 0],
        emit: (event: { type: string; message?: string }) => { events.push(event) },
      }),
      { ...limits, maxPages: 400 },
    )
    expect(partsOf(events)).toBe(32)
    expect(Math.min(...result.pages)).toBe(1)
    expect(Math.max(...result.pages)).toBe(189)
  })

  it('simpleLocal asks the model whole book vs section before embeddings pick pages', async () => {
    for (const message of ['explain this book', 'full revision of this book', 'اشرحلي الكتاب']) {
      const events: Array<{ type: string; message?: string }> = []
      const model = wholeBookModel('2')
      const result = await runTurn(
        turn(message), makeSource(aiHits),
        deps(model.complete, pagesOf(189, aiPages), {
          simpleLocal: true,
          embedText: async () => [1, 0],
          emit: (event: { type: string; message?: string }) => { events.push(event) },
        }),
        { ...limits, maxPages: 400 },
      )
      expect(partsOf(events)).toBe(38)
      expect(Math.min(...result.pages)).toBe(1)
      expect(Math.max(...result.pages)).toBe(189)
      expect(model.prompts.some((prompt) => /Pick the numbered part/i.test(prompt))).toBe(false)
    }
  })

  it('bare whole-book asks keep the whole book despite hits', async () => {
    for (const message of ['explain the book', 'summarize the book', 'read this book', 'اشرح الكتاب']) {
      const events: Array<{ type: string; message?: string }> = []
      const model = wholeBookModel('ALL')
      const result = await runTurn(
        turn(message), makeSource(aiHits),
        deps(model.complete, pagesOf(189, aiPages), {
          embedText: async () => [1, 0],
          emit: (event: { type: string; message?: string }) => { events.push(event) },
        }),
        { ...limits, maxPages: 400 },
      )
      expect(partsOf(events)).toBe(32)
      expect(Math.min(...result.pages)).toBe(1)
      expect(Math.max(...result.pages)).toBe(189)
    }
  })

  it('book-as-location asks follow the model-chosen lesson, not the whole book', async () => {
    for (const message of ['explain ai in the book', 'اشرح الذكاء الاصطناعي في الكتاب']) {
      const events: Array<{ type: string; message?: string }> = []
      const model = wholeBookModel('3.1')
      const result = await runTurn(
        turn(message), makeSource(aiHits),
        deps(model.complete, pagesOf(189, aiPages), {
          embedText: async () => [1, 0],
          emit: (event: { type: string; message?: string }) => { events.push(event) },
        }),
        { ...limits, maxPages: 400 },
      )
      const parts = partsOf(events)
      expect(parts).not.toBeNull()
      expect(parts!).toBeLessThanOrEqual(6)
      expect(Math.min(...result.pages)).toBeGreaterThanOrEqual(141)
      expect(Math.max(...result.pages)).toBeLessThanOrEqual(146)
    }
  })

  it('explicit whole-book wording keeps the whole book despite hits', async () => {
    for (const message of ['explain the whole book', 'explain everything', 'explain all chapters', 'explain from cover to cover', 'explain the entire book']) {
      const events: Array<{ type: string; message?: string }> = []
      const model = wholeBookModel('ALL')
      const result = await runTurn(
        turn(message), makeSource(aiHits),
        deps(model.complete, pagesOf(189, aiPages), {
          embedText: async () => [1, 0],
          emit: (event: { type: string; message?: string }) => { events.push(event) },
        }),
        { ...limits, maxPages: 400 },
      )
      expect(partsOf(events)).toBe(32)
      expect(Math.min(...result.pages)).toBe(1)
      expect(Math.max(...result.pages)).toBe(189)
    }
  })

  it('no hits keeps the whole-book fallback unchanged', async () => {
    const events: Array<{ type: string; message?: string }> = []
    const model = wholeBookModel('ALL')
    const result = await runTurn(
      turn('explain ai'), makeSource([{ page: 141, vector: [0, 1] }]),
      deps(model.complete, pagesOf(189, aiPages), {
        embedText: async () => [1, 0],
        emit: (event: { type: string; message?: string }) => { events.push(event) },
      }),
      { ...limits, maxPages: 400 },
    )
    expect(partsOf(events)).toBe(32)
    expect(Math.min(...result.pages)).toBe(1)
    expect(Math.max(...result.pages)).toBe(189)
  })
})

describe('the model\'s reply parsers', () => {
  it('reads chat/book', () => {
    expect(parseBookOrChat('book')).toBe('book')
    expect(parseBookOrChat('Book.')).toBe('book')
    expect(parseBookOrChat('chat')).toBe('chat')
    expect(parseBookOrChat('')).toBe('chat')
  })

  it('reads the model scope word from narrated replies (last word wins)', () => {
    expect(parseScope('book')).toBe('book')
    expect(parseScope('book, unit, lesson, or page: book')).toBe('book')
    expect(parseScope('The student wants to know about the "games lesson". Therefore, the answer is "lesson".')).toBe('lesson')
    expect(parseScope('The user is asking for an explanation of "unitttttt 2". Therefore, the answer should be "unit".')).toBe('unit')
    expect(parseScope('no idea at all')).toBe('unknown')
  })

  it('reads the two binary breadth decisions', () => {
    expect(parseWholeBook('whole')).toBe('whole')
    expect(parseWholeBook('The student wants the whole book. Therefore: whole.')).toBe('whole')
    expect(parseWholeBook('section')).toBe('section')
    expect(parseWholeBook('only one section')).toBe('section')
    expect(parseWholeBook('no idea')).toBe('unknown')
    expect(parseUnitScope('unit')).toBe('unit')
    expect(parseUnitScope('The student wants the whole unit that contains it. -> unit')).toBe('unit')
    expect(parseUnitScope('section')).toBe('section')
    expect(parseUnitScope('only that lesson')).toBe('section')
    expect(parseUnitScope('WHOLE')).toBe('unit')
    expect(parseUnitScope('LESSON')).toBe('section')
    expect(parseUnitScope('{"choice": "WHOLE"}')).toBe('unit')
    expect(parseUnitScope('{"choice": "LESSON"}')).toBe('section')
    expect(parseWholeBook('{"choice": "section"}')).toBe('section')
    expect(parseBookOrChat('{"choice": "book"}')).toBe('book')
    expect(parseBookOrChat('{"choice": "chat"}')).toBe('chat')
    expect(parsePurpose('{"choice": "quiz"}')).toBe('quiz')
    expect(parseYesNo('{"choice": "yes"}')).toBe(true)
    expect(parseUnitScope('Since the student mentions the unit, the answer is WHOLE')).toBe('unit')
    expect(parseLessonChoice('LESSON: Electric Current')).toEqual({ kind: 'lesson', title: 'Electric Current' })
    expect(parseLessonChoice('LESSON: Types of Chemical Reactions (pp. 7–56)')).toEqual({ kind: 'lesson', title: 'Types of Chemical Reactions' })
    expect(parseLessonChoice('The student wants the whole unit. WHOLE')).toEqual({ kind: 'whole' })
    expect(parseLessonChoice('WHOLE\nLESSON: Types of Chemical Reactions')).toEqual({ kind: 'whole' })
    expect(parseLessonChoice('NONE')).toEqual({ kind: 'none' })
    expect(parseLessonChoice('LESSON: Whole Numbers')).toEqual({ kind: 'lesson', title: 'Whole Numbers' })
    expect(parseLessonChoice('Not WHOLE, LESSON: Electric Current')).toEqual({ kind: 'lesson', title: 'Electric Current' })
    const hier = ['1', '1.1', '2', '2.1', '2.2', 'ALL', 'NONE']
    expect(parseMenuChoice('2 (not ALL the book)', hier)).toBe('2')
    expect(parseMenuChoice('2.1 is the first lesson, actually the student wants 2.2', hier)).toBe('2.2')
    expect(parseMenuChoice('{"id": "2.9"}', hier)).toBeNull()
    expect(parseMenuChoice('NONE', hier)).toBe('NONE')
    const menuIds = ['1', '2', '3', '4', '5', '6', '7', '8']
    expect(parseMenuChoice('2', menuIds)).toBe('2')
    expect(parseMenuChoice('{"id": "3"}', menuIds)).toBe('3')
    expect(parseMenuChoice('Answer: 4', menuIds)).toBe('4')
    expect(parseMenuChoice('٤', menuIds)).toBe('4')
    expect(parseMenuChoice('banana', menuIds)).toBeNull()
    expect(parseMenuChoice('99', menuIds)).toBeNull()
    expect(parseMenuChoice('Unit 2 — Electricity (pp. 111–244)', menuIds)).toBe('2')
    const hierIds = ['1', '1.1', '1.2', '2', '2.1', 'ALL', 'NONE']
    expect(parseMenuChoice('2.1', hierIds)).toBe('2.1')
    expect(parseMenuChoice('{"id": "ALL"}', hierIds)).toBe('ALL')
    expect(parseMenuChoice('unit 2 lesson 1', hierIds)).toBe('1')
  })

  it('reads the purpose word', () => {
    expect(parsePurpose('quiz')).toBe('quiz')
    expect(parsePurpose('I think study')).toBe('study')
    expect(parsePurpose('weird')).toBe('explain')
  })

  it('reads next actions', () => {
    expect(parseNext('READ 5-9')).toEqual({ kind: 'read', start: 5, end: 9 })
    expect(parseNext('9 to 5')).toEqual({ kind: 'read', start: 5, end: 9 })
    expect(parseNext('SEARCH loops')).toEqual({ kind: 'search', query: 'loops' })
    expect(parseNext('DONE')).toEqual({ kind: 'done' })
    expect(parseNext('CONTENTS')).toEqual({ kind: 'contents' })
    expect(parseNext('OUTLINE 111-244')).toEqual({ kind: 'outline', start: 111, end: 244 })
    expect(parseNext('HEADINGS Electric Current')).toEqual({ kind: 'headings', query: 'Electric Current' })
    expect(parseNext('SNIPPETS gravity')).toEqual({ kind: 'snippets', query: 'gravity' })
    expect(parseNext('EXERCISES 7-56')).toEqual({ kind: 'exercises', start: 7, end: 56 })
    expect(parseNext('EXERCISES')).toEqual({ kind: 'exercises' })
    expect(parseNext('CALCULATE 240/(8*2)')).toEqual({ kind: 'calculate', expression: '240/(8*2)' })
    expect(parseNext('GLOSSARY gravity')).toEqual({ kind: 'glossary', query: 'gravity' })
    expect(parseNext('EXAMPLES gravity')).toEqual({ kind: 'examples', query: 'gravity' })
    expect(parseNext('FORMULAS 111-130')).toEqual({ kind: 'formulas', start: 111, end: 130 })
    expect(parseNext('QUIZ 111-130')).toEqual({ kind: 'quiz', start: 111, end: 130 })
    expect(parseNext('SUMMARY 111-130')).toEqual({ kind: 'summary', start: 111, end: 130 })
    expect(parseNext('NEXT 111')).toEqual({ kind: 'next', page: 111 })
    expect(parseNext('PREV 130')).toEqual({ kind: 'prev', page: 130 })
    expect(parseNext('COMPARE 111-120 130-140')).toEqual({ kind: 'compare', aStart: 111, aEnd: 120, bStart: 130, bEnd: 140 })
  })

  it('an Arabic thank-you goes through the model, never a canned closing', async () => {
    const model = brain([
      { when: /chat or book/i, says: 'chat' },
      { when: /asks for something FROM the student's study book/i, says: 'no' },
      { when: /warm study companion/i, says: 'العفو يا صديقي!' },
    ])
    const result = await runTurn(turn('شكرا يا لوسي'), source, deps(model.complete, pagesOf(20)), limits)
    expect(result.intent).toBe('smalltalk')
    expect(result.modelCalls).toBeGreaterThan(0)
    expect(result.text).toBe('العفو يا صديقي!')
  })

  it('the follow-up vote parses structured and plain answers', () => {
    expect(parseFollowUpVote('{"choice": "followup"}')).toBe(true)
    expect(parseFollowUpVote('{"choice": "new"}')).toBe(false)
    expect(parseFollowUpVote('followup')).toBe(true)
    expect(parseFollowUpVote('new')).toBe(false)
    expect(parseFollowUpVote('banana')).toBeNull()
  })

  it('an explicit page ask wins over a follow-up reading after a cited answer', async () => {
    const model = brain([
      ...bookAs('explain'),
      { when: /extract page numbers/i, says: '{"start":5,"end":5}' },
      { when: /answering a student from their book/i, says: 'Page five is explained here with enough length.' },
    ])
    const result = await runTurn(
      turn('explain page 5', { lastCitedPages: [14, 15, 16], history: [{ role: 'assistant', content: 'Old answer (p. 14).' }] }),
      source, deps(model.complete, pagesOf(20)), limits,
    )
    expect(result.pages).toEqual([5])
  })

  it('a short referring message stays with the pages just explained (model vote)', async () => {
    const model = brain([
      ...bookAs('explain'),
      { when: /latest short message refers/, says: '{"choice": "followup"}' },
      { when: /answering a student from their book/i, says: 'More on the same topic explained here now.' },
    ])
    const result = await runTurn(
      turn('explain more', { lastCitedPages: [5, 6], history: [{ role: 'assistant', content: 'Topic five (p. 5).' }] }),
      source, deps(model.complete, pagesOf(20)), limits,
    )
    expect(result.pages).toContain(5)
    expect(result.pages).not.toContain(1)
  })

  it('"thank you my brother" after a cited answer replies, never re-reads pages', async () => {
    const model = brain([
      { when: /chat or book/i, says: 'chat' },
      { when: /asks for something FROM the student's study book/i, says: 'no' },
      { when: /warm study companion/i, says: "You're welcome, my brother!" },
    ])
    const result = await runTurn(
      turn('thank you my brother', {
        history: [{ role: 'assistant', content: 'Electric current is explained here (p. 115).' }],
        lastCitedPages: [111, 115, 120, 145],
      }),
      source, deps(model.complete, pagesOf(20)), limits,
    )
    expect(result.intent).toBe('smalltalk')
    expect(result.pages).toEqual([])
    expect(result.modelCalls).toBeGreaterThan(0)
    expect(result.text).toMatch(/welcome/i)
  })

  it('reads a locate answer', () => {
    expect(parseLocate('PAGES 5-9')).toEqual({ kind: 'pages', start: 5, end: 9 })
    expect(parseLocate('NOTFOUND')).toEqual({ kind: 'notfound' })
    expect(parseLocate('SECTION: General Relativity (not in the list) -> NOTFOUND (pp. 106–107)')).toEqual({ kind: 'notfound' })
    expect(parseLocate('??')).toEqual({ kind: 'unknown' })
  })

  it('a section number is never a page number (the "LESSON 2" trap)', () => {
    expect(parseLocate('LESSON 2')).toEqual({ kind: 'number', n: 2, sectionKind: 'lesson' })
    expect(parseLocate('Unit 2 - p. 111')).toEqual({ kind: 'number', n: 2, sectionKind: 'unit' })
    expect(parseLocate('الوحدة ٢')).toEqual({ kind: 'number', n: 2, sectionKind: 'unit' })
    expect(parseLocate('SECTION: Unit 2 — Electricity and Magnetism')).toEqual({ kind: 'section', name: 'Unit 2 — Electricity and Magnetism' })
    expect(parseLocate('PAGE 111')).toEqual({ kind: 'pages', start: 111, end: 111 })
  })

  it('renders one connected document, no per-part headings', () => {
    const text = renderNotes('Book', [
      { index: 1, label: 'pp. 1–2', text: 'First body.', pages: [1, 2] },
      { index: 2, label: 'pp. 3–4', text: 'Second body.', pages: [3, 4] },
    ])
    expect(text).toMatch(/^# Book/m)
    expect(text).toContain('First body.')
    expect(text).toContain('Second body.')
    expect(text).not.toMatch(/## \d+\./)
    expect(text.indexOf('First body.')).toBeLessThan(text.indexOf('Second body.'))
  })
})

describe('positional resolution (deterministic counting)', () => {
  const range = (title: string, startPage: number, endPage: number, level = 0) => ({ title, startPage, endPage, level })
  const prep3Map = {
    book: 'Science', pageCount: 392, contents: '', lines: [], text: '',
    ranges: [
      range('Unit 1', 7, 110), range('Lesson 1', 7, 56, 1), range('Lesson 2', 57, 88, 1), range('Lesson 3', 89, 110, 1),
      range('Unit 2', 111, 244), range('Lesson 1', 111, 166, 1), range('Lesson 2', 167, 216, 1), range('Lesson 3', 217, 244, 1),
      range('Unit 3', 245, 329), range('Lesson 1', 245, 294, 1), range('Lesson 2', 295, 329, 1),
      range('Unit 4', 330, 392), range('Lesson 1', 330, 366, 1), range('Lesson 2', 367, 392, 1),
    ],
  }
  const chapterMap = {
    book: 'Novel', pageCount: 107, contents: '', lines: [], text: '',
    ranges: [range('Chapter I', 4, 13), range('Chapter II', 14, 19), range('Chapter III', 20, 25), range('Chapter XII', 96, 107)],
  }

  it('counts last unit + second lesson to Geologic Time', () => {
    const win = positionalWindow(prep3Map as never, { part: 'lesson', unit: 'last', item: '2' })
    expect(win && [win.start, win.end]).toEqual([367, 392])
  })

  it('counts last lesson inside the FIRST unit (mirror pattern)', () => {
    const win = positionalWindow(prep3Map as never, { part: 'lesson', unit: '1', item: 'last' })
    expect(win && [win.start, win.end]).toEqual([89, 110])
  })

  it('counts last lesson of the curriculum to the last lesson line', () => {
    const win = positionalWindow(prep3Map as never, { part: 'lesson', unit: 'last', item: 'last' })
    expect(win && [win.start, win.end]).toEqual([367, 392])
  })

  it('counts a bare unit ordinal to the whole unit', () => {
    const win = positionalWindow(prep3Map as never, { part: 'unit', unit: '2', item: 'none' })
    expect(win && [win.start, win.end]).toEqual([111, 244])
  })

  it('counts chapter ordinals over top-level lines', () => {
    const last = positionalWindow(chapterMap as never, { part: 'chapter', unit: 'none', item: 'last' })
    expect(last && [last.start, last.end]).toEqual([96, 107])
    const third = positionalWindow(chapterMap as never, { part: 'chapter', unit: 'none', item: '3' })
    expect(third && [third.start, third.end]).toEqual([20, 25])
  })

  it('rejects none and out-of-range positions', () => {
    expect(positionalWindow(prep3Map as never, { part: 'none', unit: 'none', item: 'none' })).toBeNull()
    expect(positionalWindow(prep3Map as never, { part: 'unit', unit: '6', item: 'none' })).toBeNull()
    expect(positionalWindow(prep3Map as never, { part: 'lesson', unit: '4', item: '5' })).toBeNull()
  })

  it('parses structured and key:value positional replies', () => {
    expect(parsePositional('{"part":"lesson","unit":"last","item":"2"}')).toEqual({ part: 'lesson', unit: 'last', item: '2' })
    expect(parsePositional('part: chapter, unit: none, item: last')).toEqual({ part: 'chapter', unit: 'none', item: 'last' })
    expect(parsePositional('explain')).toBeNull()
    expect(parsePositional('{"part":"lesson","unit":"1","item":"last","title":"Lesson 3: Rocks"}')).toEqual({ part: 'lesson', unit: '1', item: 'last', title: 'Lesson 3: Rocks' })
  })

  it('plan-primary: plan-named pages matching a contents range exactly become the window', () => {
    const win = planWindow('I will explain the last unit by reading pages 330-392.', prep3Map as never, 392)
    expect(win && [win.start, win.end]).toEqual([330, 392])
    const lesson = planWindow('Read pages 367-392 about geologic time.', prep3Map as never, 392)
    expect(lesson && [lesson.start, lesson.end]).toEqual([367, 392])
  })

  it('plan-primary: vague, invented, or whole-book plan ranges fall through', () => {
    expect(planWindow('Read and explain.', prep3Map as never, 392)).toBeNull()
    expect(planWindow('I will read pages 10-20.', prep3Map as never, 392)).toBeNull()
    expect(planWindow('I will read pages 1-392.', prep3Map as never, 392)).toBeNull()
  })
})

describe('model progress trace', () => {
  it('emits each raw stage reply and keeps it on the result trace', async () => {
    const events: Array<{ type: string; phase?: string; stage?: string; call?: number; raw?: string; message?: string }> = []
    const planText = 'Read unit one from the contents page and explain it.'
    const model = brain([
      ...bookAs('explain', planText),
      { when: /Which (section|unit) above do they mean/i, says: 'PAGES 2-4' },
      { when: /answering a student from their book/i, says: 'Unit one is about topic 2 (p. 2).' },
    ])
    const result = await runTurn(
      turn('explain unit 1'), source,
      deps(model.complete, pagesOf(20), { emit: (event: (typeof events)[number]) => { events.push(event) } }),
      limits,
    )
    const planEvent = events.find((event) => event.type === 'progress' && event.stage === 'plan')
    expect(planEvent).toBeDefined()
    expect(planEvent?.phase).toBe('model')
    expect(planEvent?.raw).toBe(planText)
    expect(typeof planEvent?.call).toBe('number')
    expect(result.trace?.some((entry) => entry.stage === 'plan' && entry.raw === planText && typeof entry.call === 'number')).toBe(true)
  })

  it('keeps only the last 100 entries in the trace', () => {
    const trace: Array<{ stage: string; call: number; raw: string }> = []
    for (let i = 1; i <= 130; i += 1) pushTrace(trace, { stage: 'turn', call: i, raw: `reply ${i}` })
    expect(trace).toHaveLength(TRACE_LIMIT)
    expect(trace[0]).toEqual({ stage: 'turn', call: 31, raw: 'reply 31' })
    expect(trace[trace.length - 1]).toEqual({ stage: 'turn', call: 130, raw: 'reply 130' })
  })
})
