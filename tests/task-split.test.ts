// LOCY — this app was made by Abalayla (Ammar)
import { describe, expect, it } from 'vitest'
import { buildRouterPrompt, parseBinaryRoute, parseRouterLabel, parseRouterReply, routeFromReply, routePlanLabel } from '@/lib/bridge'
import { orderSourceIds, splitTasks } from '@/lib/tasks'

describe('source ordering', () => {
  it('puts the focused source first when it is among the candidates', () => {
    expect(orderSourceIds(['a', 'b', 'c'], 'c')).toEqual(['c', 'a', 'b'])
    expect(orderSourceIds(['a', 'b'], 'z')).toEqual(['a', 'b'])
    expect(orderSourceIds(['a', 'b'])).toEqual(['a', 'b'])
  })
})

describe('task splitting', () => {
  it('splits an English numbered list on line starts', () => {
    expect(splitTasks('1- explain lesson one\n2- explain deepfake\n3- solve the exam')).toEqual([
      'explain lesson one',
      'explain deepfake',
      'solve the exam',
    ])
  })

  it('splits an Arabic numbered list with Arabic-Indic digits inline', () => {
    expect(splitTasks('١- اشرح الدرس الأول ٢- اشرح الديب فيك ٣- حل الامتحان')).toEqual([
      'اشرح الدرس الأول',
      'اشرح الديب فيك',
      'حل الامتحان',
    ])
  })

  it('splits a list written with Extended Arabic-Indic digits', () => {
    expect(splitTasks('۱- اشرح الدرس الأول ۲- اشرح الديب فيك')).toEqual([
      'اشرح الدرس الأول',
      'اشرح الديب فيك',
    ])
  })

  it('keeps a normal message as one item', () => {
    expect(splitTasks('explain chapter one please')).toEqual(['explain chapter one please'])
  })

  it('caps the list at four tasks', () => {
    const message = '1- first task here\n2- second task here\n3- third task here\n4- fourth task here\n5- fifth task here'
    expect(splitTasks(message)).toEqual(['first task here', 'second task here', 'third task here', 'fourth task here'])
  })

  it('drops tasks shorter than eight characters', () => {
    expect(splitTasks('1- explain the lesson fully\n2- ok\n3- solve the whole exam')).toEqual([
      'explain the lesson fully',
      'solve the whole exam',
    ])
  })

  it('does not treat numeric ranges or lone markers as a task list', () => {
    expect(splitTasks('explain pages 1 - 10 and pages 2 - 20 carefully')).toEqual(['explain pages 1 - 10 and pages 2 - 20 carefully'])
    expect(splitTasks('schedule 1 - 5 - 2020 and 2 - 6 - 2020')).toEqual(['schedule 1 - 5 - 2020 and 2 - 6 - 2020'])
    expect(splitTasks('explain unit 1 - lesson 2')).toEqual(['explain unit 1 - lesson 2'])
    expect(splitTasks('اشرح الصفحات ١ - ١٠ و ٢ - ٢٠')).toEqual(['اشرح الصفحات ١ - ١٠ و ٢ - ٢٠'])
  })
})

describe('message router', () => {
  it('builds a bounded router prompt', () => {
    const prompt = buildRouterPrompt({
      sourceNames: ['Biology', 'Chemistry', 'Physics', 'History'],
      history: [
        { role: 'system', content: 'ignored' },
        { role: 'user', content: 'first' },
        { role: 'assistant', content: 'a'.repeat(300) },
        { role: 'user', content: 'b'.repeat(300) },
      ],
      message: 'm'.repeat(700),
    })
    expect(prompt.system).toContain('KIND: talk|explain|solve|exam|quiz|summary|study|agent|export')
    expect(prompt.system).toContain('TARGET: unit|lesson|chapter|page|whole|none')
    expect(prompt.system).toContain('"ok thanks"')
    expect(prompt.system).toContain('"explain lesson one in the first unit"')
    const lines = prompt.user.split('\n')
    expect(lines[0]).toBe('Books: Biology, Chemistry, Physics')
    expect(lines).toHaveLength(4)
    expect(lines[1]).toBe(`assistant: ${'a'.repeat(240)}`)
    expect(lines[2]).toBe(`user: ${'b'.repeat(240)}`)
    expect(lines[3]).toBe(`Student: ${'m'.repeat(600)}`)
  })

  it('parses a full structured reply', () => {
    const reply = [
      'KIND: explain',
      'ABOUT_BOOK: yes',
      'FOLLOW_UP: no',
      'META: simplify',
      'NEW_TOPIC: no',
      'TARGET: lesson',
      'NUMBER: 3',
      'TITLE: Photosynthesis',
      'SOURCE: Biology',
      'SEARCH: photosynthesis light reaction',
    ].join('\n')
    expect(parseRouterReply(reply)).toEqual({
      kind: 'explain',
      aboutBook: true,
      followUp: false,
      meta: 'simplify',
      newTopic: false,
      target: 'lesson',
      number: 3,
      title: 'Photosynthesis',
      source: 'Biology',
      search: 'photosynthesis light reaction',
    })
  })

  it('fills defaults for missing lines', () => {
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
    expect(parseRouterReply('')).toEqual({
      kind: null,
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

  it('returns a null kind for garbage or an unknown kind', () => {
    expect(parseRouterReply('I am not sure what you mean.').kind).toBeNull()
    expect(parseRouterReply('KIND: dancing').kind).toBeNull()
  })

  it('reads Arabic-Indic digits in NUMBER', () => {
    expect(parseRouterReply('KIND: explain\nNUMBER: ٣').number).toBe(3)
    expect(parseRouterReply('KIND: explain\nNUMBER: ۱۲').number).toBe(12)
    expect(parseRouterReply('KIND: explain\nNUMBER: none').number).toBeNull()
  })

  it('accepts lowercase fields, bold labels and extra text', () => {
    const parsed = parseRouterReply('Sure, here is the route:\n**kind:** quiz\nabout_book: YES\ntarget: CHAPTER\nnumber: ٢\nmeta: Keypoints')
    expect(parsed.kind).toBe('quiz')
    expect(parsed.aboutBook).toBe(true)
    expect(parsed.target).toBe('chapter')
    expect(parsed.number).toBe(2)
    expect(parsed.meta).toBe('keypoints')
  })

  it('keeps the label helper on top of the structured parser', () => {
    expect(parseRouterLabel('TALK')).toBe('TALK')
    expect(parseRouterLabel('solve.')).toBe('SOLVE')
    expect(parseRouterLabel('**QUIZ** please')).toBe('QUIZ')
    expect(parseRouterLabel('  explain\nmore')).toBe('EXPLAIN')
    expect(parseRouterLabel('KIND: summary')).toBe('SUMMARY')
    expect(parseRouterLabel('')).toBe('')
  })

  it('maps labels to reader plans', () => {
    expect(routePlanLabel('TALK')).toEqual({ intent: 'chat', mode: 'chat', talk: true })
    expect(routePlanLabel('CONTINUE')).toEqual({ intent: 'explain', mode: 'chat' })
    expect(routePlanLabel('EXPLAIN')).toEqual({ intent: 'explain', mode: 'chat' })
    expect(routePlanLabel('SOLVE')).toEqual({ intent: 'solve', mode: 'job' })
    expect(routePlanLabel('EXAM')).toEqual({ intent: 'exam', mode: 'job' })
    expect(routePlanLabel('QUIZ')).toEqual({ intent: 'quiz', mode: 'job' })
    expect(routePlanLabel('SUMMARY')).toEqual({ intent: 'summarize', mode: 'job' })
    expect(routePlanLabel('OTHER')).toEqual({ intent: 'explain', mode: 'job' })
    expect(routePlanLabel('WHATEVER')).toEqual({ intent: 'explain', mode: 'job' })
  })

  it('maps a parsed reply by kind and marks only TALK as talk', () => {
    for (const kind of ['talk', 'explain', 'solve', 'exam', 'quiz', 'summary', 'study', 'agent', 'export', 'other', '']) {
      const plan = routeFromReply(parseRouterReply(`KIND: ${kind}`))
      expect(Boolean(plan.talk)).toBe(kind === 'talk')
    }
    expect(routeFromReply(parseRouterReply('KIND: solve'))).toEqual({ intent: 'solve', mode: 'job' })
    expect(routeFromReply(parseRouterReply('KIND: exam'))).toEqual({ intent: 'exam', mode: 'job' })
    expect(routeFromReply(parseRouterReply('KIND: quiz'))).toEqual({ intent: 'quiz', mode: 'job' })
    expect(routeFromReply(parseRouterReply('KIND: summary'))).toEqual({ intent: 'summarize', mode: 'job' })
    expect(routeFromReply(parseRouterReply('KIND: explain'))).toEqual({ intent: 'explain', mode: 'chat' })
    expect(routeFromReply(parseRouterReply('KIND: other'))).toEqual({ intent: 'explain', mode: 'job' })
  })

  it('reads the binary gate word', () => {
    expect(parseBinaryRoute('TALK')).toBe('talk')
    expect(parseBinaryRoute('work.')).toBe('work')
    expect(parseBinaryRoute('**WORK**')).toBe('work')
  })

  it('keeps the first binary gate word when both appear', () => {
    expect(parseBinaryRoute('WORK\nTALK')).toBe('work')
    expect(parseBinaryRoute('talk, then work')).toBe('talk')
  })

  it('returns null for a binary gate reply with no word', () => {
    expect(parseBinaryRoute('I am not sure what you mean.')).toBeNull()
    expect(parseBinaryRoute('')).toBeNull()
    expect(parseBinaryRoute('TALKS')).toBeNull()
  })
})
