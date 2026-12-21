// LOCY — this app was made by Abalayla (Ammar)
import { describe, expect, it } from 'vitest'
import { mergeBinaryRoute, parseBinaryRoute, parseRouterLabel, parseRouterReply, resolveRouterScope, routeFromLabel, routeFromReply, talkRoute } from '../electron/lib/router.js'

interface Heuristic {
  intent: string
  mode: string
  confidence: number
  reason: string
  bare: boolean
}

const heuristic: Heuristic = {
  intent: 'lookup',
  mode: 'chat',
  confidence: 0.68,
  reason: 'the user asked a factual question',
  bare: false,
}

const labels = ['TALK', 'EXPLAIN', 'SOLVE', 'EXAM', 'QUIZ', 'SUMMARY', 'CONTINUE', 'OTHER']

describe('parseRouterReply', () => {
  it('reads every structured field from a full reply', () => {
    const parsed = parseRouterReply([
      'KIND: explain',
      'ABOUT_BOOK: yes',
      'FOLLOW_UP: yes',
      'META: shorten',
      'NEW_TOPIC: no',
      'TARGET: lesson',
      'NUMBER: 3',
      'TITLE: Photosynthesis',
      'SOURCE: Biology',
      'SEARCH: photosynthesis light reaction',
    ].join('\n'))
    expect(parsed).toEqual({
      kind: 'explain',
      aboutBook: true,
      followUp: true,
      meta: 'shorten',
      newTopic: false,
      target: 'lesson',
      number: '3',
      title: 'Photosynthesis',
      source: 'Biology',
      search: 'photosynthesis light reaction',
    })
  })

  it('defaults every missing line', () => {
    expect(parseRouterReply('KIND: talk')).toEqual({
      kind: 'talk',
      aboutBook: false,
      followUp: false,
      meta: 'none',
      newTopic: false,
      target: 'none',
      number: null,
      title: null,
      source: null,
      search: null,
    })
  })

  it('returns a null kind for empty or garbage replies', () => {
    expect(parseRouterReply('').kind).toBeNull()
    expect(parseRouterReply(undefined).kind).toBeNull()
    expect(parseRouterReply('I could not decide, sorry.').kind).toBeNull()
    expect(parseRouterReply('KIND: greeting').kind).toBeNull()
  })

  it('reads lowercase labels and ignores extra text around them', () => {
    const parsed = parseRouterReply('Here is my read:\nkind: quiz\nMETA: EXPAND\nTARGET: Unit\nsure?')
    expect(parsed.kind).toBe('quiz')
    expect(parsed.meta).toBe('expand')
    expect(parsed.target).toBe('unit')
  })

  it('converts Arabic-Indic numbers', () => {
    expect(parseRouterReply('KIND: explain\nNUMBER: ٣').number).toBe('3')
    expect(parseRouterReply('KIND: explain\nNUMBER: ١٢').number).toBe('12')
  })

  it('keeps title, source and number as strings', () => {
    const parsed = parseRouterReply('KIND: explain\nTITLE: Unit 2\nSOURCE: Biology 2\nNUMBER: 07')
    expect(parsed.title).toBe('Unit 2')
    expect(parsed.source).toBe('Biology 2')
    expect(parsed.number).toBe('07')
  })
})

describe('parseBinaryRoute', () => {
  it('reads a plain TALK or WORK reply', () => {
    expect(parseBinaryRoute('TALK')).toBe('talk')
    expect(parseBinaryRoute('work.')).toBe('work')
  })

  it('tolerates markdown and punctuation around the word', () => {
    expect(parseBinaryRoute('**WORK**')).toBe('work')
    expect(parseBinaryRoute('Answer: WORK!')).toBe('work')
    expect(parseBinaryRoute('`talk`')).toBe('talk')
  })

  it('keeps the first standalone word when both appear', () => {
    expect(parseBinaryRoute('talk/work')).toBe('talk')
    expect(parseBinaryRoute('WORK then TALK')).toBe('work')
  })

  it('ignores the words inside longer words', () => {
    expect(parseBinaryRoute('WORKSHOP')).toBeNull()
    expect(parseBinaryRoute('talkative')).toBeNull()
  })

  it('returns null for garbage or an empty reply', () => {
    expect(parseBinaryRoute('')).toBeNull()
    expect(parseBinaryRoute(undefined)).toBeNull()
    expect(parseBinaryRoute('I could not decide, sorry.')).toBeNull()
  })
})

describe('binary route decision', () => {
  it('short-circuits TALK to a plain talk turn with no structured fields', () => {
    expect(talkRoute()).toEqual({
      kind: 'talk',
      aboutBook: false,
      followUp: false,
      meta: 'none',
      newTopic: false,
      target: 'none',
      number: null,
      title: null,
      source: null,
      search: null,
    })
  })

  it('forces a structured talk into explain when the gate said WORK', () => {
    const parsed = parseRouterReply('KIND: talk\nTARGET: lesson\nNUMBER: 2\nSEARCH: lesson two')
    const merged = mergeBinaryRoute('work', parsed)
    expect(merged).toMatchObject({ kind: 'explain', target: 'lesson', number: '2', search: 'lesson two' })
    expect(merged.talk).toBeUndefined()
  })

  it('keeps the structured reply when the gate said WORK and it is not talk', () => {
    const parsed = parseRouterReply('KIND: quiz')
    expect(mergeBinaryRoute('work', parsed)).toEqual(parsed)
  })

  it('keeps the structured reply when the gate had no answer', () => {
    const parsed = parseRouterReply('KIND: explain')
    expect(mergeBinaryRoute(null, parsed)).toEqual(parsed)
  })

  it('returns the talk shortcut when the gate itself said TALK', () => {
    expect(mergeBinaryRoute('talk', parseRouterReply('KIND: quiz'))).toEqual(talkRoute())
  })
})

describe('parseRouterLabel', () => {
  it('reads each label the model can answer', () => {
    for (const label of labels) expect(parseRouterLabel(label)).toBe(label)
  })

  it('ignores case, punctuation and a label prefix', () => {
    expect(parseRouterLabel('talk')).toBe('TALK')
    expect(parseRouterLabel('  Solve.\n')).toBe('SOLVE')
    expect(parseRouterLabel('Label: CONTINUE')).toBe('CONTINUE')
  })

  it('returns nothing for an empty or unknown reply', () => {
    expect(parseRouterLabel('')).toBe('')
    expect(parseRouterLabel('GREETING')).toBe('')
    expect(parseRouterLabel(undefined)).toBe('')
  })
})

describe('routeFromLabel', () => {
  it('maps TALK to a chat turn that is marked as talk', () => {
    const plan = routeFromLabel('TALK', heuristic, { hasQuestionPages: true })
    expect(plan).toMatchObject({ intent: 'chat', mode: 'chat', talk: true })
    expect(plan.reason).toContain('TALK')
  })

  it('maps EXPLAIN and CONTINUE to a reader chat turn', () => {
    expect(routeFromLabel('EXPLAIN', heuristic, {})).toMatchObject({ intent: 'explain', mode: 'chat' })
    expect(routeFromLabel('CONTINUE', heuristic, {})).toMatchObject({ intent: 'explain', mode: 'chat' })
  })

  it('keeps CONTINUE on the reader path, never talk', () => {
    const plan = routeFromLabel('CONTINUE', heuristic, {})
    expect(plan.talk).toBeUndefined()
  })

  it('maps SOLVE by whether the source has question pages', () => {
    expect(routeFromLabel('SOLVE', heuristic, { hasQuestionPages: true })).toMatchObject({ intent: 'solve', mode: 'job' })
    expect(routeFromLabel('SOLVE', heuristic, { hasQuestionPages: false })).toMatchObject({ intent: 'solve', mode: 'chat' })
  })

  it('maps the job labels', () => {
    expect(routeFromLabel('EXAM', heuristic, {})).toMatchObject({ intent: 'exam', mode: 'job' })
    expect(routeFromLabel('QUIZ', heuristic, {})).toMatchObject({ intent: 'quiz', mode: 'job' })
    expect(routeFromLabel('SUMMARY', heuristic, {})).toMatchObject({ intent: 'summarize', mode: 'job' })
  })

  it('falls back to the heuristic for OTHER, an unknown label or an empty reply', () => {
    for (const label of ['OTHER', 'GREETING', '']) {
      expect(routeFromLabel(label, heuristic, {})).toEqual(heuristic)
    }
  })

  it('keeps the heuristic bare flag and only marks TALK as talk', () => {
    for (const label of labels) {
      const plan = routeFromLabel(label, heuristic, {})
      expect(plan.bare).toBe(false)
      expect(Boolean(plan.talk)).toBe(label === 'TALK')
    }
  })
})

describe('routeFromReply', () => {
  const parsed = (kind: string) => parseRouterReply(`KIND: ${kind}`)

  it('maps TALK to a chat turn that is marked as talk', () => {
    const plan = routeFromReply(parsed('talk'), heuristic, { hasQuestionPages: true })
    expect(plan).toMatchObject({ intent: 'chat', mode: 'chat', talk: true })
    expect(plan.reason).toContain('TALK')
  })

  it('maps EXPLAIN to a reader chat turn', () => {
    expect(routeFromReply(parsed('explain'), heuristic, {})).toMatchObject({ intent: 'explain', mode: 'chat' })
  })

  it('maps SOLVE by whether the source has question pages', () => {
    expect(routeFromReply(parsed('solve'), heuristic, { hasQuestionPages: true })).toMatchObject({ intent: 'solve', mode: 'job' })
    expect(routeFromReply(parsed('solve'), heuristic, { hasQuestionPages: false })).toMatchObject({ intent: 'solve', mode: 'chat' })
  })

  it('maps every job kind', () => {
    for (const kind of ['exam', 'quiz', 'summary', 'study', 'agent', 'export']) {
      expect(routeFromReply(parsed(kind), heuristic, {})).toMatchObject({ mode: 'job' })
    }
    expect(routeFromReply(parsed('exam'), heuristic, {})).toMatchObject({ intent: 'exam' })
    expect(routeFromReply(parsed('quiz'), heuristic, {})).toMatchObject({ intent: 'quiz' })
    expect(routeFromReply(parsed('summary'), heuristic, {})).toMatchObject({ intent: 'summarize' })
  })

  it('falls back to the heuristic when there is no usable kind', () => {
    expect(routeFromReply(parseRouterReply(''), heuristic, {})).toEqual(heuristic)
    expect(routeFromReply(parseRouterReply('KIND: whatever'), heuristic, {})).toEqual(heuristic)
    expect(routeFromReply(null, heuristic, {})).toEqual(heuristic)
  })
})

describe('resolveRouterScope', () => {
  const toc = [
    { title: 'Unit 1: Cells', startPage: 1, endPage: 20 },
    { title: 'Unit 2: Genetics', startPage: 21, endPage: 50 },
    { title: 'Lesson 3: DNA', startPage: 33, endPage: 40 },
  ]

  it('matches a title term from the book', () => {
    expect(resolveRouterScope({ target: 'chapter', title: 'Genetics', number: null }, toc))
      .toMatchObject({ kind: 'chapter', startPage: 21, endPage: 50 })
  })

  it('finds a numbered unit or lesson', () => {
    expect(resolveRouterScope({ target: 'unit', number: '2', title: null }, toc))
      .toMatchObject({ kind: 'unit', startPage: 21, endPage: 50 })
    expect(resolveRouterScope({ target: 'lesson', number: '3', title: null }, toc))
      .toMatchObject({ startPage: 33, endPage: 40 })
  })

  it('resolves a page or the whole book without a TOC entry', () => {
    expect(resolveRouterScope({ target: 'page', number: '٧' }, toc))
      .toMatchObject({ kind: 'page', startPage: 7, endPage: 7 })
    expect(resolveRouterScope({ target: 'whole' }, toc))
      .toMatchObject({ kind: 'all', startPage: 1, endPage: 50 })
  })

  it('does nothing for target none or an empty table of contents', () => {
    expect(resolveRouterScope({ target: 'none' }, toc)).toBeNull()
    expect(resolveRouterScope({ target: 'unit', number: '1' }, [])).toBeNull()
  })
})
