// LOCY — this app was made by Abalayla (Ammar)

import {
  DEFAULT_LIMITS,
  type BookMap,
  type BookPage,
  type BookSource,
  type HarnessDeps,
  type HarnessLimits,
  type Intent,
  type Section,
  type SourceRange,
  type StudentTurn,
  type ThinkResult,
  type TurnResult,
} from './types'
import { buildBookMap } from './map'
import { parseBookOrChat, parseFollowUpVote, parseLessonChoice, parseLocate, parseMenuChoice, parseNext, parsePurpose, parseUnitScope, parseWholeBook, parseYesNo } from './parse'
import { BOOK_OR_CHAT_SYSTEM, LESSON_PICK_SYSTEM, LOCATE_SYSTEM, MENU_SYSTEM, POSITIONAL_SYSTEM, PURPOSE_SYSTEM, UNIT_SCOPE_SYSTEM, WHOLE_BOOK_SYSTEM, bookOrChatPrompt, lessonPickPrompt, lookupPrompt, menuOptions, menuPrompt, positionalPrompt, purposePrompt, planPrompt, singlePagePrompt, unitScopePrompt, wherePrompt, quizPrompt, solvePrompt, studyPagesPrompt, studyPartPrompt, toolsPrompt, wholeBookPrompt } from './prompts'
import { loadRange, CancelledError } from './read'
import { continueIfTruncated, writeAnswer } from './write'
import { numberIn, kindIn, firstSentence, looksLikeExercisePage, looksLikeFrontMatterPage, looksLikeTableOfContentsPage, looksLikeEchoedPages, looksBrokenStudyText, cleanStudyText, stripTemplateLabels, fixArithmetic, closeTruncatedCitations, stripInvalidCitations, dedupeSentences, clip, majority, isShortFollowUp, briefHistory, notThere, noReadable, build } from './text'
import { renderNotes } from './writer'

type Thought = ThinkResult

class ModelUnavailable extends Error {
  constructor(message = 'The model could not be reached.') {
    super(message)
    this.name = 'ModelUnavailable'
  }
}

const DIRECT_EXPLAIN_MAX_PAGES = 12

export const TRACE_LIMIT = 100

type TraceEntry = { stage: string; call: number; raw: string }

export function pushTrace(trace: TraceEntry[], entry: TraceEntry): void {
  trace.push(entry)
  if (trace.length > TRACE_LIMIT) trace.splice(0, trace.length - TRACE_LIMIT)
}

const STAGE_LABELS: Record<string, string> = {
  turn: 'Thinking',
  bookchat: 'Checking if it is about the book',
  purpose: 'Choosing the purpose',
  plan: 'Drafting the plan',
  pages: 'Extracting page numbers',
  followup: 'Checking the follow-up',
  positional: 'Reading the position',
  locate: 'Locating the section',
  menu: 'Choosing from the menu',
  verify: 'Verifying the pick',
  breadth: 'Checking the breadth',
  scope: 'Checking unit or lesson',
  lessonPick: 'Choosing the lesson',
  evidence: 'Checking the evidence',
  tools: 'Searching the book',
  part: 'Writing a part',
  tldr: 'Writing the TL;DR',
  arrange: 'Arranging the lesson',
  answer: 'Writing the answer',
  quiz: 'Writing the quiz',
  solve: 'Solving the questions',
  smalltalk: 'Replying',
}

interface Window {
  start: number
  end: number
  title: string
  label: string
}

type Located =
  | { kind: 'window'; window: Window; needsVerify?: boolean }
  | { kind: 'notfound' }
  | { kind: 'unknown' }

export async function runTurn(
  turn: StudentTurn,
  source: BookSource,
  deps: HarnessDeps,
  limits: HarnessLimits = DEFAULT_LIMITS,
  options?: { assumeBook?: boolean },
): Promise<TurnResult> {
  const trace: TraceEntry[] = []
  const result = await runTurnCore(turn, source, deps, limits, options, trace)
  return { ...result, trace }
}

async function runTurnCore(
  turn: StudentTurn,
  source: BookSource,
  deps: HarnessDeps,
  limits: HarnessLimits,
  options: { assumeBook?: boolean } | undefined,
  trace: TraceEntry[],
): Promise<TurnResult> {
  let modelCalls = 0
  const call: Context['call'] = async (request) => {
    modelCalls += 1
    const callNumber = modelCalls
    try {
      const reply = await deps.complete(request)
      if (deps.isCancelled()) throw new CancelledError()
      deps.emit({ type: 'progress', phase: 'model', stage: ctx.stage, call: callNumber, message: STAGE_LABELS[ctx.stage] || ctx.stage, raw: reply })
      pushTrace(trace, { stage: ctx.stage, call: callNumber, raw: reply })
      return reply
    } catch (error) {
      if (deps.isCancelled()) throw new CancelledError()
      if (error instanceof CancelledError) throw error
      throw new ModelUnavailable(error instanceof Error ? error.message : String(error))
    }
  }
  const simple = Boolean(deps.simpleLocal)
  const ctxTokens = Number(turn.contextTokens) || 0
  // Local models read the same pages as cloud: only the context window decides how much of a
  // page fits. The old local-only clamp (1200 chars / 2 pages) starved them of book content.
  const effPageChars = ctxTokens > 0 && ctxTokens <= 2048
    ? Math.min(limits.pageChars, 900)
    : ctxTokens > 0 && ctxTokens <= 4096
      ? Math.min(limits.pageChars, 1400)
      : limits.pageChars
  const ctx: Context = {
    call, deps,
    limits: {
      ...limits,
      pageChars: effPageChars,
    },
    calls: () => modelCalls,
    stage: 'turn',
  }

  deps.emit({ type: 'start', phase: 'preparing', message: 'Reading your message' })

  if (!source.pageCount) {
    return build({ text: `I couldn't read "${source.name}" — it has no readable pages.`, intent: 'explain', modelCalls })
  }

  const map = await buildBookMap(source, deps, limits)

  deps.emit({ type: 'plan', phase: 'planning', message: 'Thinking about what you want' })

  ctx.stage = 'bookchat'
  const votes = []
  if (!options?.assumeBook) {
    for (let i = 0; i < 3; i += 1) {
      try {
        const reply = await call({ system: BOOK_OR_CHAT_SYSTEM, user: bookOrChatPrompt(turn), maxTokens: 40, temperature: 0.2, responseFormat: choiceSchema('book_or_chat', ['book', 'chat']) })
        if (String(reply || '').trim()) votes.push(parseBookOrChat(reply))
      } catch (error) {
        if (deps.isCancelled()) throw error
      }
      if (votes.filter((vote) => vote === 'chat').length >= 2) break
      if (votes.filter((vote) => vote === 'book').length >= 2) break
    }
  }
  const about = options?.assumeBook || votes.filter((vote) => vote === 'book').length >= votes.filter((vote) => vote === 'chat').length ? 'book' : 'chat'
  const bookVotes = votes.filter((vote) => vote === 'book').length
  const chatVotes = votes.filter((vote) => vote === 'chat').length

  if (about === 'chat') {
    let asks: boolean | null = null
    try {
      asks = parseYesNo(
        await call({
          system: 'You decide if the latest message asks for something FROM the student\'s study book. Answer with one word: yes or no. A greeting or asking how someone is (even with a question mark) is no.',
          user: `The student said: ${turn.message}\nDoes this ask for book content (a unit, lesson, page, topic, or exercise)?\nAnswer ->`,
          maxTokens: 40,
          temperature: 0,
          responseFormat: choiceSchema('asks_book', ['yes', 'no']),
        }),
      )
    } catch (error) {
      if (deps.isCancelled()) throw error
      asks = null
    }
    if (asks !== true) {
      const reply = await smallTalk(turn, ctx)
      return build({ text: reply, intent: 'smalltalk', modelCalls, plan: '' })
    }
    deps.emit({ type: 'plan', phase: 'planning', message: 'Decided: this is about your book (the follow-up check confirmed it)' })
  } else {
    deps.emit({ type: 'plan', phase: 'planning', message: options?.assumeBook
      ? 'Decided: this is about your book (you pointed at a section of it)'
      : `Decided: this is about your book — votes book ${bookVotes}, chat ${chatVotes}` })
  }

  ctx.stage = 'purpose'
  const purposes: Intent[] = []
  for (let i = 0; i < 3; i += 1) {
    try {
      const reply = await call({ system: PURPOSE_SYSTEM, user: purposePrompt(turn), maxTokens: 40, temperature: 0.2, responseFormat: choiceSchema('purpose', ['explain', 'study', 'quiz', 'solve', 'summarize', 'export', 'lookup']) })
      const purposeReply = String(reply || '')
      if (purposeReply.trim()) {
        const chosen = /"choice"\s*:\s*"([^"]+)"/.exec(purposeReply)?.[1]?.trim().toLowerCase()
        purposes.push(chosen === 'lookup' || (!chosen && /\blookup\b/i.test(purposeReply)) ? 'lookup' : parsePurpose(purposeReply))
      }
    } catch (error) {
      if (deps.isCancelled()) throw error
    }
    if (purposes.some((purpose) => purposes.filter((entry) => entry === purpose).length >= 2)) break
  }
  const intent: Intent = majority(purposes) || 'explain'

  const purposeVotes = purposes.filter((entry) => entry === intent).length
  deps.emit({ type: 'plan', phase: 'planning', message: `Purpose: ${intent} (${purposeVotes}/${purposes.length} votes) — ask: "${turn.message.replace(/\s+/g, ' ').trim().slice(0, 60)}"` })

  let plan = ''
  ctx.stage = 'plan'
  try {
    plan = String(
      await call({
        system: 'You are Locy, planning how you will answer from a student\'s book.',
        user: planPrompt(turn, intent, map),
        maxTokens: 80,
        temperature: 0.2,
      }) || '',
    ).trim()
  } catch (error) {
    if (deps.isCancelled()) throw error
    plan = ''
  }

  const thought: Thought = { intent, wants: turn.message, where: '', plan, notInBook: false }
  deps.emit({ type: 'plan', phase: 'planning', message: 'Making a plan', total: 0, raw: plan })

  const wantsContinue = turn.message.trim().split(/\s+/).filter(Boolean).length <= 6
    && /(?<![a-z])(continue|next part|keep going|go on|carry on)|كمل|كملي|كمّل|اكمل|أكمل|اللي بعده|(?<![\p{L}])التالي(?![\p{L}])/iu.test(turn.message)
    && !/(الدرس\s*التالي|التالي\s*في|next\s+lesson)/i.test(turn.message)
  const namedPages = !wantsContinue && /[0-9٠-٩۰-۹]/.test(turn.message)
    ? await extractExplicitPages(turn, ctx, source.pageCount)
    : null
  let followUp = false
  if (turn.lastCitedPages.length > 0 && isShortFollowUp(turn.message) && !namedPages && !wantsContinue) {
    ctx.stage = 'followup'
    const votes: Array<boolean | null> = []
    for (let i = 0; i < 2; i += 1) {
      try {
        votes.push(parseFollowUpVote(await call({
          system: [
            'You decide if a student\'s latest short message refers to your PREVIOUS answer (continue it, explain it more, asks why about it, says they do not understand it) or starts something NEW (a different unit, lesson, page, or topic).',
            'Answer with exactly one word: followup or new.',
            'A short message naming a unit, lesson, page or topic is NEW, even when it is only two words.',
            '',
            'Previous answer explained electric current. Student: why? -> followup',
            'Previous answer explained electric current. Student: explain more -> followup',
            'Previous answer explained electric current. Student: مش فاهم -> followup',
            'Previous answer explained electric current. Student: وحدة الكيمياء -> new',
            'Previous answer explained electric current. Student: explain page 300 -> new',
            'Previous answer explained electric current. Student: اشرحلي الدرس التاني -> new',
          ].join('\n'),
          user: `${briefHistory(turn)}\nStudent just said: ${turn.message}\nAnswer ->`,
          maxTokens: 40,
          temperature: 0.2,
          responseFormat: choiceSchema('follow_up', ['followup', 'new']),
        })))
      } catch (error) {
        if (deps.isCancelled()) throw error
        votes.push(null)
      }
      if (votes.filter(Boolean).length >= 2) break
      if (votes.filter((vote) => vote === false).length >= 2) break
    }
    followUp = votes.filter((vote) => vote !== null).length >= 1
      && votes.filter(Boolean).length > votes.filter((vote) => vote === false).length
  }
  let window: Window | null = null
  let narrowedToLesson = false
  let chainNeedsVerify = false

  let menuDone = false
  let menuRejected = false
  let positionalDone = false
  let positionalPart: string | null = null
  let levelAgree: string | null = null
  let extractionWindow: Window | null = null
  if (!wantsContinue && !followUp && !namedPages && map.ranges.length) {
    const pres = await positionalPick(turn, map, ctx)
    positionalPart = pres.part
    levelAgree = pres.level
    extractionWindow = pres.window
  }
  const planWin = (!wantsContinue && !followUp && !namedPages && map.ranges.length)
    ? planWindow(plan, map, source.pageCount)
    : null
  const rangeOf = (win: Window | null) => win ? map.ranges.find((range) => range.startPage === win.start && range.endPage === win.end) : undefined
  const isLessonLevel = (win: Window | null) => rangeOf(win)?.level === 1
  let located: Window | null = null
  if (extractionWindow && planWin && (extractionWindow.start !== planWin.start || extractionWindow.end !== planWin.end)) {
    if (positionalPart === 'lesson' || positionalPart === 'chapter') {
      if (isLessonLevel(planWin) && !isLessonLevel(extractionWindow)) {
        located = planWin
      } else if (isLessonLevel(extractionWindow) && !isLessonLevel(planWin)) {
        located = extractionWindow
      } else {
        located = (await verifyMenuPick(turn, planWin, ctx, map)) ? planWin : extractionWindow
      }
    } else {
      located = extractionWindow
    }
  } else if (extractionWindow) {
    located = (positionalPart === 'unit' && !isLessonLevel(extractionWindow))
      ? ((await verifyMenuPick(turn, extractionWindow, ctx, map)) ? extractionWindow : null)
      : extractionWindow
  } else if (planWin) {
    const planNeedsVerify = positionalPart === 'none' || positionalPart === null
    located = planNeedsVerify
      ? ((await verifyMenuPick(turn, planWin, ctx, map)) ? planWin : null)
      : planWin
  }
  if (!located && simple && !wantsContinue && !followUp && !namedPages
    && (map.ranges.length > 0 || (source.embeddings?.length || 0) > 0)) {
    // A named school subject ("physics laws", "chemistry", "biology") already points at
    // the unit whose contents describe it. Try that before asking whether the student
    // means the whole book; otherwise "all physics laws" walked chemistry and biology too.
    if (map.ranges.length > 0 && SUBJECT_SYNONYMS.some((group) => group.triggers.some((trigger) => turn.message.toLowerCase().includes(trigger)))) {
      const subjectWindow = labelSearchWindow(turn.message, map)
      if (subjectWindow) located = subjectWindow
    }
    if (!located && map.ranges.length > 0 && (await voteWholeBook(turn, map, ctx)) === 'whole') {
      located = { start: 1, end: source.pageCount, title: '', label: 'the whole book' }
    }
    if (!located) {
      located = await embeddingWindow(turn.message, source, deps, source.pageCount, map).catch(() => null)
      if (located && map.ranges.length) {
        const firstRangeStart = Math.min(...map.ranges.map((range) => range.startPage))
        if (located.end < firstRangeStart) located = null
      }
      if (!located && map.ranges.length) located = labelSearchWindow(turn.message, map)
      if (located && (positionalPart === 'unit' || levelAgree === 'unit')) {
        const hitWindow = located
        const parent = map.ranges
          .filter((range) => range.level !== 1 && range.startPage <= hitWindow.start && range.endPage >= hitWindow.end)
          .sort((a, b) => (a.endPage - a.startPage) - (b.endPage - b.startPage))[0]
        if (parent) located = rangeWindow(parent)
      }
    }
  }
  if (located && !namedPages && !wantsContinue && !followUp && map.ranges.length) {
    const subjectWindow = labelSearchWindow(turn.message, map)
    if (subjectWindow) {
      const ask = searchTokens(turn.message)
      const hasSubjectTrigger = SUBJECT_SYNONYMS.some((group) => group.triggers.some((t) => ask.has(t) || turn.message.toLowerCase().includes(t)))
      const hasOrdinal = /(?:lesson|unit|chapter|first|second|third|fourth|fifth|sixth|last|1st|2nd|3rd|4th|5th|6th|\b[1-6]\b|\u062F\u0631\u0633|\u0648\u062D\u062F\u0629|\u0627\u0644\u0623\u0648\u0644|\u0627\u0644\u062B\u0627\u0646\u064A|\u0627\u0644\u062B\u0627\u0644\u062B|\u0627\u0644\u0631\u0627\u0628\u0639|\u0627\u0644\u062E\u0627\u0645\u0633|\u0627\u0644\u0633\u0627\u062F\u0633|\u0627\u0644\u0623\u062E\u064A\u0631)/iu.test(turn.message)
      const topOf = (win: Window) => {
        const r = rangeOf(win) || map.ranges.find((range) => range.startPage <= win.start && range.endPage >= win.end)
        if (!r) return null
        return map.ranges.filter((range) => range.level !== 1 && range.startPage <= r.startPage && range.endPage >= r.endPage)
          .sort((a, b) => (a.endPage - a.startPage) - (b.endPage - b.startPage))[0] || (r.level !== 1 ? r : null)
      }
      const locTop = topOf(located)
      const subTop = topOf(subjectWindow)
      const broadAsk = /\b(all|every|whole|entire)\b|كل|جميع|عام/iu.test(turn.message)
      if (hasSubjectTrigger && !hasOrdinal && locTop && subTop && (locTop.startPage !== subTop.startPage || locTop.endPage !== subTop.endPage)) {
        located = broadAsk ? rangeWindow(subTop) : subjectWindow
        deps.emit({ type: 'plan', phase: 'planning', message: `Matched subject to ${subTop.title || subjectWindow.title} (pp. ${subTop.startPage}-${subTop.endPage})` })
      }
    }
  }
  if (located) {
    window = located
    menuDone = true
    positionalDone = true
    const wr = rangeOf(located)
    if (wr && wr.level === 1) narrowedToLesson = true
    deps.emit({ type: 'plan', phase: 'planning', message: `Locy understood: ${located.title ? `${located.title} (pp. ${located.start}-${located.end})` : located.label}` })
  }
  if (!positionalDone && !wantsContinue && !followUp && !namedPages && map.ranges.length) {
    const menu = await chooseFromMenu(turn, map, ctx)
    if (menu.kind === 'undecided') {
      menuRejected = true
    }
    if (menu.kind === 'notfound') {
      return await retryThenClarify(turn, source, map, thought, ctx)
    }
    if (menu.kind === 'whole') {
      window = { start: 1, end: source.pageCount, title: '', label: 'the whole book' }
      menuDone = true
      deps.emit({ type: 'plan', phase: 'planning', message: 'Locy understood: the whole book' })
    } else if (menu.kind === 'window') {
      window = menu.window
      menuDone = true
      const barePositional = map.ranges.length > 0
        && map.ranges.filter((range) => range.level !== 1).every((range) => isBarePartTitle(range.title))
        && asksChapterPosition(turn.message)
      const verified = barePositional ? true : await verifyMenuPick(turn, menu.window, ctx, map)
      if (!verified) {
        window = null
        menuDone = false
        menuRejected = true
      } else if (menu.via === 'lesson') {
        narrowedToLesson = true
        deps.emit({ type: 'plan', phase: 'planning', message: 'Locy understood: one lesson' })
        const enclosingForScope = map.ranges
          .filter((range) => range.level !== 1 && menu.window.start >= range.startPage && menu.window.start <= range.endPage)
          .sort((a, b) => (a.endPage - a.startPage) - (b.endPage - b.startPage))[0]
        const firstLessonStart = enclosingForScope
          ? Math.min(...map.ranges.filter((range) => range.level === 1 && range.startPage >= enclosingForScope.startPage && range.startPage <= enclosingForScope.endPage).map((range) => range.startPage))
          : null
        const scopeSiblings = enclosingForScope
          ? map.ranges.filter((range) => range.level === 1 && range.startPage >= enclosingForScope.startPage && range.startPage <= enclosingForScope.endPage)
            .map((range) => ({ title: range.title, start: range.startPage, end: range.endPage }))
          : []
        if (enclosingForScope && firstLessonStart === menu.window.start && (enclosingForScope.startPage !== menu.window.start || enclosingForScope.endPage !== menu.window.end)) {
          const scopeVotes: Array<'unit' | 'section' | 'unknown'> = []
          ctx.stage = 'scope'
          for (const temperature of [0.2, 0.6, 1.0]) {
            try {
              scopeVotes.push(parseUnitScope(await call({
                system: UNIT_SCOPE_SYSTEM,
                user: unitScopePrompt(turn, { title: menu.window.title, start: menu.window.start, end: menu.window.end, label: describePicked(menu.window, map), siblings: scopeSiblings }),
                maxTokens: 40,
                temperature,
                responseFormat: choiceSchema('unit_scope', ['WHOLE', 'LESSON']),
              })))
            } catch (error) {
              if (deps.isCancelled()) throw error
              scopeVotes.push('unknown')
            }
          }
          const castScope = scopeVotes.filter((vote) => vote !== 'unknown')
          if (castScope.length >= 2 && castScope.every((vote) => vote === 'unit')) {
            window = rangeWindow(enclosingForScope)
            narrowedToLesson = false
          }
        }
      } else if (!map.ranges.some((range) => range.level === 1)) {
        const lessons = await scanUnitLessons(source, ctx.deps, menu.window)
        if (lessons.length >= 2) {
          const choice = await chooseUnitLesson(turn, menu.window, lessons, ctx)
          if (choice.kind === 'lesson') {
            window = rangeWindow(choice.range)
            narrowedToLesson = true
            deps.emit({ type: 'plan', phase: 'planning', message: 'Locy understood: one lesson' })
          } else if (choice.kind === 'absent') {
            return await retryThenClarify(turn, source, map, thought, ctx)
          }
        }
      }
    }
  }

  if (wantsContinue && turn.lastCitedPages.length) {
    const start = Math.max(...turn.lastCitedPages) + 1
    const isBareContinue = (text: string) => text.trim().split(/\s+/).filter(Boolean).length <= 4
      && /(continue|كمل|كملي|كمّل|اكمل|أكمل|اللي بعده|التالي|keep going|go on)/i.test(text)
    const previousUser = [...turn.history].reverse()
      .find((message) => message.role === 'user' && !isBareContinue(message.content || ''))?.content || ''
    let end = Math.min(source.pageCount, start + 11)
    let title = ''
    if (previousUser) {
      const resumed = await locateWindow({ ...turn, message: previousUser }, source, map, ctx)
      if (resumed.kind === 'window' && resumed.window.end >= start) { end = resumed.window.end; title = resumed.window.title }
    }
    if (start <= end) window = { start, end, title, label: title || `pp. ${start}–${end}` }
  } else if (namedPages) {
    window = namedPages
  } else if (followUp) {
    window = { start: Math.max(1, Math.min(...turn.lastCitedPages)), end: Math.min(source.pageCount, Math.max(...turn.lastCitedPages) + 2), title: '', label: 'the pages just explained' }
  } else if (!menuDone) {
    ctx.stage = 'breadth'
    const breadth = (await voteWholeBook(turn, map, ctx)) || 'section'

    if (breadth === 'whole') {
      window = { start: 1, end: source.pageCount, title: '', label: 'the whole book' }
      deps.emit({ type: 'plan', phase: 'planning', message: 'Locy understood: the whole book' })
    } else {
      const located = await locateWindow(turn, source, map, ctx)
      if (located.kind === 'notfound') {
        return await retryThenClarify(turn, source, map, thought, ctx)
      }
      if (located.kind === 'window') { window = located.window; chainNeedsVerify = Boolean(located.needsVerify) }

      if (window && window.title) {
        const locatedWindow = window
        const topLevel = map.ranges.some((range) => (range.level ?? 0) !== 1
          && range.startPage === locatedWindow.start && range.endPage === locatedWindow.end)
        const knownLessons = map.ranges
          .filter((range) => range.level === 1 && range.startPage >= locatedWindow.start && range.endPage <= locatedWindow.end)
          .sort((a, b) => a.startPage - b.startPage)
        const lessons = topLevel
          ? knownLessons.length >= 2 ? knownLessons : await scanUnitLessons(source, ctx.deps, locatedWindow)
          : []

        if (topLevel && lessons.length >= 2) {
          const choice = await chooseUnitLesson(turn, locatedWindow, lessons, ctx)
          if (choice.kind === 'lesson') {
            window = rangeWindow(choice.range)
            narrowedToLesson = true
            deps.emit({ type: 'plan', phase: 'planning', message: 'Locy understood: one lesson' })
          } else if (choice.kind === 'whole') {
            deps.emit({ type: 'plan', phase: 'planning', message: 'Locy understood: a whole unit' })
          } else if (choice.kind === 'absent') {
            return await retryThenClarify(turn, source, map, thought, ctx)
          }
        } else if (!topLevel) {
          const enclosingUnit = map.ranges
            .filter((range) => range.level !== 1 && locatedWindow.start >= range.startPage && locatedWindow.start <= range.endPage)
            .sort((a, b) => (a.endPage - a.startPage) - (b.endPage - b.startPage))[0]
          const scopeSiblings = enclosingUnit
            ? map.ranges.filter((range) => range.level === 1 && range.startPage >= enclosingUnit.startPage && range.startPage <= enclosingUnit.endPage)
              .map((range) => ({ title: range.title, start: range.startPage, end: range.endPage }))
            : []
          const unitVotes: Array<'unit' | 'section' | 'unknown'> = []
          ctx.stage = 'scope'
          for (let i = 0; i < 3; i += 1) {
            try {
              unitVotes.push(parseUnitScope(await call({
                system: UNIT_SCOPE_SYSTEM,
                user: unitScopePrompt(turn, { title: locatedWindow.title, start: locatedWindow.start, end: locatedWindow.end, label: describePicked(locatedWindow, map), siblings: scopeSiblings }),
                maxTokens: 40,
                temperature: 0.2,
                responseFormat: choiceSchema('unit_scope', ['WHOLE', 'LESSON']),
              })))
            } catch (error) {
              if (deps.isCancelled()) throw error
            }
          }
          const castUnit = unitVotes.filter((vote) => vote !== 'unknown')
          if (castUnit.length >= 2 && castUnit.every((vote) => vote === 'unit')) {
            if (enclosingUnit && (enclosingUnit.startPage !== locatedWindow.start || enclosingUnit.endPage !== locatedWindow.end)) {
              window = rangeWindow(enclosingUnit)
            }
            deps.emit({ type: 'plan', phase: 'planning', message: 'Locy understood: a whole unit' })
          } else {
            narrowedToLesson = true
            deps.emit({ type: 'plan', phase: 'planning', message: 'Locy understood: one lesson' })
          }
        }
      }
    }
  }
  if (menuRejected && window && (window.title || window.label === 'the whole book') && (!narrowedToLesson || chainNeedsVerify) && !wantsContinue && !followUp && !namedPages) {
    const barePositionalNow = map.ranges.length > 0
      && map.ranges.filter((range) => range.level !== 1).every((range) => isBarePartTitle(range.title))
      && asksChapterPosition(turn.message)
    const verified = barePositionalNow ? true : await verifyMenuPick(turn, window, ctx, map)
    if (!verified) {
      const rejectedWindow = window
      const range = rejectedWindow
        ? map.ranges.find((entry) => entry.startPage === rejectedWindow.start && entry.endPage === rejectedWindow.end)
        : null
      const bareBook = map.ranges.length > 0
        && map.ranges.filter((entry) => entry.level !== 1).every((entry) => isBarePartTitle(entry.title))
      if (bareBook || (range && isBarePartTitle(range.title))) {
        window = null
      } else {
        return await retryThenClarify(turn, source, map, thought, ctx)
      }
    }
  }

  if (window) {
    thought.plan = `Read and explain ${window.title || window.label} (pp. ${window.start}–${window.end}).`
    deps.emit({ type: 'plan', phase: 'planning', message: `Found: ${window.title || window.label} (pp. ${window.start}–${window.end})` })
  } else {
    thought.plan = ''
  }

  if (window && !narrowedToLesson && /(\b(first|1st)\b|lesson\s*1\b|الاول|الأول|الأولى|الاولى)/i.test(turn.message)) {
    const units = map.ranges.filter((range) => range.level !== 1).sort((a, b) => a.startPage - b.startPage)
    const matchedUnit = units.findIndex((unit) => window.start >= unit.startPage && window.start <= unit.endPage)
    const ordinalWords: Record<string, number> = {
      '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, '10': 10,
      first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6,
      'الاولى': 1, 'الأولى': 1, 'الاولي': 1, 'التانية': 2, 'الثانية': 2, 'التانيه': 2,
      'التالتة': 3, 'الثالثة': 3, 'الرابعة': 4, 'الخامسة': 5, 'السادسة': 6,
    }
    const latinMessage = turn.message.replace(/[٠-٩۰-۹]/g, (d) => String(d.charCodeAt(0) & 0x0f))
    const namedHit = /(?:unit|الوحدة|وحدة)\s*([0-9]{1,2}|first|second|third|fourth|fifth|sixth|الاولى|الأولى|التانية|الثانية|التالتة|الثالثة|الرابعة|الخامسة|السادسة)/i.exec(latinMessage)
    const namedUnitNo = namedHit ? ordinalWords[namedHit[1].toLowerCase()] : undefined
    const unitOrdinalOf = (index: number): number => {
      const fromTitle = /unit\s*([0-9]{1,2})/i.exec(units[index].title)
      if (fromTitle) return Number(fromTitle[1])
      const firstTitled = units.findIndex((unit) => /unit|chapter|part/i.test(unit.title))
      return index - Math.max(0, firstTitled) + 1
    }
    if (units.length >= 2 && matchedUnit > 0 && (namedUnitNo === undefined || namedUnitNo !== unitOrdinalOf(matchedUnit))) {
      const options = units.map((unit, index) => `${index + 1}. ${unit.title} — from p. ${unit.startPage}`).join('\n')
      return build({
        text: `Which one do you mean by the first lesson?\n${options}\nReply with the number or the unit name and I'll explain it right away.`,
        intent: thought.intent, modelCalls: ctx.calls(), plan: thought.plan,
      })
    }
  }

  const bareTeaching = Boolean(window && map.ranges.length)
    && map.ranges.filter((range) => range.level !== 1).every((range) => isBarePartTitle(range.title))
    && ['explain', 'summarize', 'study'].includes(thought.intent)
    && !wantsContinue && !followUp && !namedPages
  if (bareTeaching && window && !asksChapterPosition(turn.message)) {
    try {
      const probePages = [...new Set([window.start, Math.round((window.start + window.end) / 2), window.end])]
      const parts: string[] = []
      for (const probePage of probePages) {
        const sampled = await deps.loadPage(probePage).catch(() => null)
        const text = String(sampled?.text || '').replace(/\s+/g, ' ').trim().slice(0, 400)
        if (text) parts.push(`p. ${probePage}: ${text}`)
      }
      if (parts.length && !(await evidenceCoversSubject(turn, parts.join('\n'), ctx))) {
        return build({ text: notThere(source), intent: thought.intent, modelCalls: ctx.calls(), notInBook: true, plan: thought.plan })
      }
    } catch (error) {
      if (deps.isCancelled()) throw error
    }
  }

  switch (thought.intent) {
    case 'quiz': return await quizBook(turn, source, map, thought, window, ctx)
    case 'solve':
    case 'exam': return await solveBook(turn, source, map, thought, window, ctx)
    case 'summarize':
    case 'study': {
      if (window) return await studyWindow(turn, source, thought, window, ctx)
      return await explainWithTools(turn, source, map, thought, ctx)
    }
    case 'lookup': return await lookupAnswer(turn, ctx, source, window)
    case 'explain':
    default: {
      if (window && spanOf(window) > DIRECT_EXPLAIN_MAX_PAGES) return await studyWindow(turn, source, thought, window, ctx)
      if (window) return await explainWindow(turn, source, map, thought, window, ctx)
      return await explainWithTools(turn, source, map, thought, ctx)
    }
  }
}

async function locateWindow(turn: StudentTurn, source: BookSource, map: BookMap, ctx: Context): Promise<Located> {
  ctx.stage = 'locate'
  const named = explicitWindow(turn.message, source.pageCount)
  if (named) return { kind: 'window', window: named }

  const located = parseLocate(
    await ctx.call({
      system: LOCATE_SYSTEM,
      user: wherePrompt(turn, map),
      maxTokens: 32,
      temperature: 0,
    }),
  )

  if (located.kind === 'notfound') return { kind: 'notfound' }

  if (located.kind === 'pages') {
    const start = clampPage(located.start, source.pageCount)
    if (start === null) return { kind: 'unknown' }
    const end = Math.min(source.pageCount, Math.max(start, located.end))
    return { kind: 'window', window: { start, end, title: '', label: `pp. ${start}–${end}` } }
  }

  if (located.kind === 'section') {
    const sectionCandidates = [located.name]
    const stripped = located.name.replace(/^\s*(?:lesson|unit|chapter|section)\s*[\d٠-٩۰-۹]+\s*[:：\-—–]\s*/i, '').trim()
    if (stripped && stripped !== located.name) sectionCandidates.push(stripped)
    let hit = null
    for (const candidate of sectionCandidates) {
      hit = matchRange(map.ranges, candidate)
      if (hit) break
      hit = matchRange(map.ranges, candidate, { ignoreNumbers: true })
      if (hit) break
    }
    if (hit) return { kind: 'window', window: rangeWindow(hit) }
    const scanned = await scanForSection(source, ctx.deps, located.name)
    if (scanned) return { kind: 'window', window: clampScanned(scanned, map), needsVerify: true }
    for (const temperature of [0.3, 0.7]) {
      let retryRaw = ''
      try {
        retryRaw = await ctx.call({
          system: LOCATE_SYSTEM,
          user: `${wherePrompt(turn, map)}\nYour last answer "${located.name}" is not a title in the list above. Reply again with exactly one line: SECTION: <one exact title copied word-for-word from the list above> or NOTFOUND. Copy the listed title whose MEANING matches what the student asked for, even if the student wrote it in Arabic, English, stretched letters or typos — never reply with the student's own word.`,
          maxTokens: 32,
          temperature,
        })
      } catch (error) {
        if (ctx.deps.isCancelled()) throw error
      }
      const retry = parseLocate(retryRaw)
      if (retry.kind === 'section') {
        const retryHit = matchRange(map.ranges, retry.name)
        if (retryHit) return { kind: 'window', window: rangeWindow(retryHit), needsVerify: true }
      } else if (retry.kind === 'notfound') {
        return { kind: 'notfound' }
      } else if (retry.kind === 'number') {
        const retryHit = rangeByNumber(map.ranges, retry.n, retry.sectionKind)
        if (retryHit) return { kind: 'window', window: rangeWindow(retryHit), needsVerify: true }
      }
    }
    return { kind: 'unknown' }
  }

  if (located.kind === 'number') {
    const hit = rangeByNumber(map.ranges, located.n, located.sectionKind)
    if (hit) return { kind: 'window', window: rangeWindow(hit) }
    const scanned = await scanForSection(source, ctx.deps, `unit ${located.n}`)
    if (scanned) return { kind: 'window', window: clampScanned(scanned, map) }
    return { kind: 'unknown' }
  }

  return { kind: 'unknown' }
}

function choiceSchema(name: string, values: string[]): unknown {
  return {
    type: 'json_schema',
    json_schema: {
      name,
      strict: true,
      schema: {
        type: 'object',
        properties: { choice: { type: 'string', enum: values } },
        required: ['choice'],
        additionalProperties: false,
      },
    },
  }
}

function describePicked(picked: Window, map?: BookMap): string {
  const fallback = picked.title || picked.label
  if (!map?.ranges?.length) return fallback
  const range = map.ranges.find((entry) => entry.startPage === picked.start && entry.endPage === picked.end)
  if (!range) return fallback
  const noLessons = !map.ranges.some((entry) => entry.level === 1)
  const unitLike = /^(unit|الوحدة|part|الباب)\b/i.test(range.title)
  if (range.level !== 1 && noLessons && !unitLike) {
    const chapters = map.ranges.filter((entry) => entry.level !== 1)
    const index = chapters.findIndex((entry) => entry.startPage === range.startPage)
    if (index >= 0) return `Chapter ${index + 1} of ${chapters.length} — ${range.title}`
    return range.title
  }
  if (range.level !== 1) return range.title
  const units = map.ranges.filter((entry) => entry.level !== 1)
  const unitIndex = units.findIndex((unit) => picked.start >= unit.startPage && picked.start <= unit.endPage)
  const lessons = unitIndex >= 0
    ? map.ranges.filter((entry) => entry.level === 1 && entry.startPage >= units[unitIndex].startPage && entry.startPage <= units[unitIndex].endPage)
    : map.ranges.filter((entry) => entry.level === 1)
  const lessonIndex = lessons.findIndex((entry) => entry.startPage === range.startPage)
  const cleanTitle = range.title.replace(/^Unit\s+\d+\s*[—–-]\s*/i, '')
  if (unitIndex >= 0 && lessonIndex >= 0) return `Lesson ${lessonIndex + 1} of Unit ${unitIndex + 1} — ${cleanTitle}`
  return cleanTitle || fallback
}

function isBarePartTitle(title: string): boolean {
  return /^(chapter|part|section|الفصل|الباب)\s+(\d{1,3}|[ivxlcdm]{1,7})\.?$/i.test(String(title || '').trim())
}

function asksChapterPosition(message: string): boolean {
  return /(last|first|second|third|fourth|fifth|sixth|final|chapter\s*\d+|الفصل\s*(الاخير|الأخير|الاول|الأول|التاني|الثاني|التالت|الثالث|الرابع|الخامس|السادس|\d+)|اخر\s+فصل)/i.test(String(message || ''))
}

interface PositionalPick { part: string; unit: string; item: string; title?: string }

export function parsePositional(reply: string): PositionalPick | null {
  const text = String(reply || '')
  const validPart = ['unit', 'lesson', 'chapter', 'none']
  const validOrd = ['1', '2', '3', '4', '5', '6', 'last', 'none']
  const clean = (v: unknown) => String(v ?? '').trim().toLowerCase()
  try {
    const m = /\{[\s\S]*?\}/.exec(text)
    if (m) {
      const o = JSON.parse(m[0]) as Record<string, unknown>
      const part = clean(o.part), unit = clean(o.unit), item = clean(o.item)
      const title = typeof o.title === 'string' ? o.title.trim() : ''
      if (validPart.includes(part) && validOrd.includes(unit) && validOrd.includes(item)) return title ? { part, unit, item, title } : { part, unit, item }
    }
  } catch {  }
  const grab = (key: string) => new RegExp(`${key}\\s*[:=]\\s*"?([a-z]+|\\d+)`, 'i').exec(text)?.[1]?.toLowerCase()
  const part = grab('part'), unit = grab('unit'), item = grab('item')
  if (part && unit && item && validPart.includes(part) && validOrd.includes(unit) && validOrd.includes(item)) return { part, unit, item }
  return null
}

export function positionalWindow(map: BookMap, pick: PositionalPick): Window | null {
  const ranges = map.ranges ?? []
  if (!ranges.length || pick.part === 'none') return null
  const tops = ranges.filter((range) => (range.level ?? 0) !== 1).sort((a, b) => a.startPage - b.startPage)
  if (!tops.length) return null
  const resolve = (ord: string, count: number): number | null => {
    if (ord === 'last') return count
    const n = Number(ord)
    return Number.isInteger(n) && n >= 1 && n <= count ? n : null
  }
  if (pick.part === 'chapter') {
    const idx = pick.item !== 'none' ? resolve(pick.item, tops.length) : null
    return idx ? rangeWindow(tops[idx - 1]) : null
  }
  let unitIdx: number | null = null
  if (pick.unit !== 'none') unitIdx = resolve(pick.unit, tops.length)
  else if (pick.part === 'lesson' && pick.item === 'last') unitIdx = tops.length
  else if (pick.part === 'lesson') unitIdx = 1
  if (!unitIdx) return null
  const unit = tops[unitIdx - 1]
  if (pick.part === 'unit') return rangeWindow(unit)
  if (pick.item === 'none') return null
  const lessons = ranges
    .filter((range) => range.level === 1 && range.startPage >= unit.startPage && range.endPage <= unit.endPage)
    .sort((a, b) => a.startPage - b.startPage)
  if (!lessons.length) return rangeWindow(unit)
  const li = resolve(pick.item, lessons.length)
  return li ? rangeWindow(lessons[li - 1]) : null
}

export function planWindow(plan: string, map: BookMap, pageCount: number): Window | null {
  const normalizedPlan = String(plan || '').replace(/[٠-٩۰-۹]/g, (d) => String(d.charCodeAt(0) & 0x0f))
  const rangeMatches = [...normalizedPlan.matchAll(/(?:pages?|\bpp\.?|\bp\.|صفحة|صفحات|الصفحة|الصفحات)\s*(?:from\s+|من\s+)?\s*(?:رقم\s*)?(\d{1,4})\s*(?:-|–|to|إلى|الي)\s*(\d{1,4})/gi)]
  if (rangeMatches.length > 1) return null
  const found = explicitWindow(plan, pageCount)
  if (!found) return null
  if (found.end - found.start >= Math.max(1, pageCount - 1)) return null
  const range = (map.ranges ?? []).find((entry) => entry.startPage === found.start && entry.endPage === found.end)
  return range ? rangeWindow(range) : null
}

const SUBJECT_SYNONYMS: Array<{ triggers: string[]; words: string[] }> = [
  { triggers: ['فيزياء', 'فزياء', 'physics'], words: ['physics', 'electric', 'electricity', 'current', 'magnetic', 'magnetism', 'كهرباء', 'تيار', 'مغناطيسية'] },
  { triggers: ['كيمياء', 'كيميا', 'chemistry'], words: ['chemistry', 'chemical', 'reactions', 'combustion', 'تفاعلات', 'احتراق'] },
  { triggers: ['احياء', 'أحياء', 'biology'], words: ['biology', 'living', 'organisms', 'heredity', 'وراثة', 'كائنات'] },
]

const SEARCH_STOPWORDS = new Set([
  'the', 'and', 'for', 'what', 'explain', 'please', 'describe', 'tell', 'show', 'give', 'summarize', 'summary',
  'اشرح', 'اشرحلي', 'فهمني', 'كلمني', 'علمني', 'عايز', 'عاوز', 'اديني', 'قولي', 'حكيلي', 'ذاكرلي',
])

function searchTokens(text: string): Set<string> {
  const normalized = String(text || '')
    .replace(/[٠-٩۰-۹]/g, (d) => String(d.charCodeAt(0) & 0x0f))
    .toLowerCase()
  const out = new Set<string>()
  for (const token of normalized.split(/[^\p{L}\p{N}]+/u)) {
    if (token.length < 3 && !/^\d{1,3}$/.test(token)) continue
    if (SEARCH_STOPWORDS.has(token)) continue
    out.add(token)
    if (token.startsWith('ال') && token.length > 5) out.add(token.slice(2))
  }
  return out
}

export function labelSearchWindow(message: string, map: BookMap): Window | null {
  const ranges = map.ranges ?? []
  if (!ranges.length) return null
  const ask = searchTokens(message)
  for (const group of SUBJECT_SYNONYMS) {
    if (group.triggers.some((trigger) => ask.has(trigger))) {
      for (const word of group.words) ask.add(word)
    }
  }
  if (!ask.size) return null
  let best: SourceRange | null = null
  let bestScore = 0
  let secondScore = 0
  for (const range of ranges) {
    const fields: Array<{ tokens: Set<string>; weight: number }> = [
      { tokens: searchTokens(`${range.title} ${range.label || ''}`), weight: 3 },
      { tokens: searchTokens((range.keywords || []).join(' ')), weight: 2 },
      { tokens: searchTokens(range.explanation || ''), weight: 1 },
    ]
    let score = 0
    for (const token of ask) {
      for (const field of fields) {
        if (field.tokens.has(token)) score += field.weight
      }
    }
    if (score > bestScore) { secondScore = bestScore; bestScore = score; best = range }
    else if (score > secondScore) { secondScore = score }
  }
  if (!best || bestScore < 2 || bestScore <= secondScore) return null
  return rangeWindow(best)
}

const EMBED_MIN_SCORE = 0.45
const EMBED_WINDOW_MAX = 12

function innermostRange(ranges: SourceRange[], page: number): SourceRange | null {
  const inside = ranges.filter((range) => range.startPage <= page && page <= range.endPage)
  if (!inside.length) return null
  return inside.sort((a, b) => {
    const depth = (b.level ?? 0) - (a.level ?? 0)
    if (depth !== 0) return depth
    return (a.endPage - a.startPage) - (b.endPage - b.startPage)
  })[0]
}

async function embeddingWindow(
  message: string,
  source: BookSource,
  deps: HarnessDeps,
  pageCount: number,
  map?: BookMap,
): Promise<Window | null> {
  const items = source.embeddings || []
  if (!items.length || !deps.embedText) return null
  const query = await deps.embedText(message).catch(() => null)
  if (!query?.length) return null
  const norm = (vector: number[]) => Math.sqrt(vector.reduce((sum, n) => sum + n * n, 0)) || 1
  const queryNorm = norm(query)
  const scored = items
    .map((item) => {
      const vector = item.vector || []
      const limit = Math.min(vector.length, query.length)
      let dot = 0
      for (let i = 0; i < limit; i += 1) dot += vector[i] * query[i]
      return { page: item.page, score: dot / (norm(vector) * queryNorm) }
    })
    .filter((entry) => Number.isFinite(entry.score))
    .sort((a, b) => b.score - a.score)
  const hits = scored.filter((entry) => entry.score >= EMBED_MIN_SCORE).slice(0, 12)
  const best = hits[0]
  if (!best) return null
  const ranges = (map?.ranges ?? []).filter((range) => range.endPage >= range.startPage && range.startPage >= 1)
  if (ranges.length && hits.length >= 2) {
    const top = hits.slice(0, 8)
    const counts = new Map<SourceRange, { count: number; score: number }>()
    for (const hit of top) {
      const range = innermostRange(ranges, hit.page)
      if (!range) continue
      const entry = counts.get(range) ?? { count: 0, score: 0 }
      entry.count += 1
      entry.score += hit.score
      counts.set(range, entry)
    }
    const ranked = [...counts.entries()].sort((a, b) => b[1].count - a[1].count || b[1].score - a[1].score)
    const majority = ranked[0]
    const needed = Math.max(2, Math.ceil(top.length / 2))
    if (majority && majority[1].count >= needed) {
      const [range] = majority
      const inRange = hits.filter((hit) => hit.page >= range.startPage && hit.page <= range.endPage)
      const anchor = inRange.reduce((a, b) => (b.score > a.score ? b : a), inRange[0] ?? best)
      if (range.endPage - range.startPage + 1 <= EMBED_WINDOW_MAX) {
        return { start: range.startPage, end: range.endPage, title: '', label: `matched pages ${range.startPage}–${range.endPage}` }
      }
      const start = Math.min(Math.max(range.startPage, anchor.page - 3), range.endPage - EMBED_WINDOW_MAX + 1)
      const end = Math.min(range.endPage, start + EMBED_WINDOW_MAX - 1)
      return { start, end, title: '', label: `matched pages ${start}–${end}` }
    }
  }
  const near = hits.filter((hit) => Math.abs(hit.page - best.page) <= 8).slice(0, 6)
  let start = Math.min(...near.map((hit) => hit.page))
  let end = Math.max(...near.map((hit) => hit.page))
  if (end - start + 1 > EMBED_WINDOW_MAX) {
    start = Math.max(1, best.page - Math.floor(EMBED_WINDOW_MAX / 2))
    end = Math.min(pageCount, start + EMBED_WINDOW_MAX - 1)
    start = Math.max(1, end - EMBED_WINDOW_MAX + 1)
  }
  start = Math.max(1, Math.min(pageCount, start))
  end = Math.min(pageCount, Math.max(start, end))
  return { start, end, title: '', label: `matched pages ${start}–${end}` }
}

async function voteWholeBook(turn: StudentTurn, map: BookMap, ctx: Context): Promise<'whole' | 'section' | null> {
  const votes: Array<'whole' | 'section' | 'unknown'> = []
  for (let i = 0; i < 3; i += 1) {
    try {
      votes.push(parseWholeBook(await ctx.call({
        system: WHOLE_BOOK_SYSTEM,
        user: wholeBookPrompt(turn, map),
        maxTokens: 40,
        temperature: 0.2,
        responseFormat: choiceSchema('whole_book', ['whole', 'section']),
      })))
    } catch (error) {
      if (ctx.deps.isCancelled()) throw error
    }
    if (votes.filter((vote) => vote === 'whole').length >= 2) break
    if (votes.filter((vote) => vote === 'section').length >= 2) break
  }
  return majority(votes.filter((vote) => vote !== 'unknown'))
}

async function positionalPick(turn: StudentTurn, map: BookMap, ctx: Context): Promise<{ window: Window | null; part: string | null; level: string | null; unit: string | null; title: string }> {
  ctx.stage = 'positional'
  const votes: Array<PositionalPick | null> = []
  for (const temperature of [0.2, 0.7]) {
    try {
      votes.push(parsePositional(await ctx.call({
        system: POSITIONAL_SYSTEM,
        user: positionalPrompt(turn, map),
        maxTokens: 160,
        temperature,
      })))
    } catch (error) {
      if (ctx.deps.isCancelled()) throw error
      votes.push(null)
    }
  }
  const [a, b] = votes
  const agree = !!a && !!b && a.part === b.part && a.unit === b.unit && a.item === b.item
  const agreedPart = agree && a ? a.part : null
  const levelAgree = a && b && a.part === b.part && a.part !== 'none' ? a.part : null
  const agreedUnit = agree && a ? a.unit : null
  if (!agree || !a || !b || a.part === 'none') return { window: null, part: agreedPart, level: levelAgree, unit: agreedUnit, title: (a?.title || b?.title || '').trim() }
  const window = positionalWindow(map, a)
  if (!window) return { window: null, part: a.part, level: levelAgree, unit: agreedUnit, title: (a.title || b.title || '').trim() }
  const title = (a.title || b.title || '').trim()
  if (title && title.toLowerCase() !== 'none') {
    const norm = (value: string) => value.toLowerCase().replace(/\s+/g, ' ').trim()
    const q = norm(title)
    const named = map.ranges.filter((entry) => {
      const t = norm(entry.title)
      return t === q || (q.length >= 4 && (t.includes(q) || q.includes(t)))
    })
    if (named.length && !named.some((entry) => entry.startPage === window.start && entry.endPage === window.end)) return { window: null, part: a.part, level: levelAgree, unit: agreedUnit, title }
  }
  return { window, part: a.part, level: levelAgree, unit: agreedUnit, title }
}

async function verifyMenuPick(turn: StudentTurn, picked: Window, ctx: Context, map?: BookMap): Promise<boolean> {
  ctx.stage = 'verify'
  let opening = ''
  try {
    if (picked.label === 'the whole book') {
      const probePages = [picked.start, Math.round((picked.start + picked.end) / 2), picked.end]
      const parts: string[] = []
      for (const probePage of probePages) {
        const sampled = await ctx.deps.loadPage(probePage)
        const text = String(sampled?.text || '').replace(/\s+/g, ' ').trim().slice(0, 350)
        if (text) parts.push(`[p. ${probePage}] ${text}`)
      }
      opening = parts.join(' ... ')
    } else {
      const firstPage = await ctx.deps.loadPage(picked.start)
      opening = String(firstPage?.text || '').replace(/\s+/g, ' ').trim().slice(0, 600)
    }
  } catch { opening = '' }
  const bareBook = Boolean(map?.ranges?.length)
    && (map as BookMap).ranges.filter((entry) => entry.level !== 1).every((entry) => isBarePartTitle(entry.title))
  const parseVerdict = (reply: string): boolean | null => {
    const text = String(reply || '')
    const marked = [...text.matchAll(/answer\s*:\s*(yes|no)\b/gi)].map((m) => ({ word: m[1].toLowerCase(), index: m.index || 0 }))
    if (bareBook) {
      const part = /(?:^|\n)\s*Part\s*:/i.exec(text)
      if (!part) {
        const positionalAsk = asksChapterPosition(String(turn.message || ''))
        if (!positionalAsk) return /Student asked\s*:/i.test(text) ? false : null
        if (!marked.length) return null
        return marked[0].word === 'yes'
      }
      const after = marked.find((m) => m.index > part.index)
      return after ? after.word === 'yes' : null
    }
    const partLine = /(?:^|\n)\s*Part\s*:/i.exec(text)
    const afterPart = partLine ? marked.find((m) => m.index > partLine.index) : null
    if (afterPart) return afterPart.word === 'yes'
    if (/Student asked\s*:/i.test(text)) return false
    const word = marked.length
      ? marked[marked.length - 1].word
      : ([...text.matchAll(/\b(yes|no)\b/gi)].map((m) => m[1].toLowerCase()).pop())
    return word === 'yes' ? true : word === 'no' ? false : null
  }
  const votes: Array<boolean | null> = []
  const voteTemps = bareBook ? [0.2, 0.4, 0.6, 0.8, 1.0] : [0.2, 0.6, 1.0]
  for (const temperature of voteTemps) {
    try {
      votes.push(parseVerdict(await ctx.call({
        system: [
          'You check whether a picked part of a student\'s book is about the same SUBJECT as what the student asked for.',
          'Write exactly three short lines:',
          'Asked: <the subject the student asked about, translated to English>',
          'Part: <the subject the picked part is about, translated to English>',
          'Then write Answer: yes when both lines name the SAME subject, when one CONTAINS the other (a unit and any lesson inside it are the same subject; Asked: algorithms / Part: artificial intelligence algorithms -> yes), and for school-subject synonyms:',
          'A POSITION ask (unit 2, the third lesson of the first unit, the last lesson, chapter 3, the last chapter) matches only that exact position: Lesson 3 of Unit 2 does NOT match "the third lesson of the first unit" -> no. But the right position matches even when its topic words differ from the ask -> yes.',
          'A chapter title names its main event, not every person or idea in it. A question about a character matches the chapter where that character acts and learns, even when the title is another event: "who is Utterson and his link to Jekyll" with Chapter 2 "Search for Mr. Hyde" -> yes, that is where Utterson investigates and learns about Jekyll.',
          'When the user message includes Opening lines from the picked part, the Part line must describe what those opening lines are actually about. If the asked subject (a person, creature, event or place) is not dealt with in them, the part is about something else -> no, even when the same main character appears in every chapter. A chapter whose title is only a number ("Chapter II") has no topic in its title — the opening lines are then the ONLY evidence.',
          'physics = electricity and magnetism (same subject)',
          'chemistry = chemical reactions (same subject)',
          'biology = living organisms / variation of traits / heredity (same subject)',
          'الاحياء means BIOLOGY (living organisms) — not chemistry. الكيمياء means CHEMISTRY (chemical reactions) — not biology.',
          'Topic translations: التيار الكهربائي = electric current; الدوائر الكهربائية = electric circuits; الاحتراق = combustion; الوراثة = heredity; الحفريات = fossil record; المغناطيسية = magnetism; الديب فيك = deepfakes (fake videos or images made with artificial intelligence — NOT the artificial-intelligence-model lesson); الخوارزميات = algorithms; السلاسل والقوائم = strings and lists; الوعي السيبراني = cyber awareness; بايثون = python.',
          'Write Answer: no only when they are UNRELATED subjects (Asked: magic / Part: electric forces -> no), however big or important the picked part is.',
          '',
          'Student asked: اشرحلي درس السحر. Picked part: Electric and Magnetic Forces.',
          'Asked: magic',
          'Part: electric and magnetic forces',
          'Answer: no',
          '',
          'Student asked: اشرحلي وحدة الفيزياء. Picked part: Electricity and Magnetism.',
          'Asked: physics',
          'Part: electricity and magnetism',
          'Answer: yes',
          '',
          'Student asked: اشرحلي وحدة الاحياء. Picked part: Variation of Traits in Living Organisms.',
          'Asked: biology',
          'Part: variation of traits in living organisms',
          'Answer: yes',
          '',
          'Student asked: اشرحلي اول درس في الوحدة التانية. Picked part: Lesson 1 of Unit 2 — Electric Current.',
          'Asked: the first lesson of the second unit',
          'Part: the first lesson of the second unit, about electric current',
          'Answer: yes',
          '',
          'Student asked: اشرحلي تالت درس في الوحدة الاولى. Picked part: Lesson 3 of Unit 1 — Combustion Reactions.',
          'Asked: the third lesson of the first unit',
          'Part: the third lesson of the first unit, about combustion reactions',
          'Answer: yes',
          '',
          'Student asked: علمني unit 3. Picked part: Unit 3 — Variation of Traits in Living Organisms.',
          'Asked: unit 3',
          'Part: unit 3, about variation of traits',
          'Answer: yes',
          '',
          'Student asked: اشرحلي الفصل الاخير من الكتاب. Picked part: Chapter 8 of 10 — The Last Night.',
          'Asked: the last chapter of the book',
          'Part: chapter 8 of 10, titled The Last Night',
          'Answer: no',
          '',
          'Student asked: اشرحلي الفصل الاخير من الكتاب. Picked part: Chapter 10 of 10 — Henry Jekyll\'s Full Statement of the Case.',
          'Asked: the last chapter of the book',
          'Part: the last chapter (chapter 10 of 10)',
          'Answer: yes',
          '',
          'Student asked: explain unit 2. Picked part: Unit 2 — Electricity and Magnetism.',
          'Asked: unit 2',
          'Part: unit 2, about electricity and magnetism',
          'Answer: yes',
          '',
          'Student asked: فهمني الوحدة الرابعة. Picked part: Lesson 1 of Unit 4 — The Fossil Record.',
          'Asked: the fourth unit (dating planet earth)',
          'Part: the fossil record, the first lesson of the fourth unit — same subject',
          'Answer: yes',
          '',
          'Student asked: اشرحلي درس المغناطيسية والقوى. Picked part: Lesson 3: Electric and Magnetic Forces.',
          'Asked: magnetism and forces',
          'Part: electric and magnetic forces',
          'Answer: yes',
          '',
          'Student asked: عايز أذاكر أول درس في الكتاب. Picked part: Lesson 1: Computational Thinking and Problem Solving.',
          'Asked: the first lesson in the book',
          'Part: the first lesson of the book, about computational thinking',
          'Answer: yes',
          '',
          'Student asked: اشرحلي درس الحفريات والزمن الجيولوجي. Picked part: Lesson 1: The Fossil Record.',
          'Asked: fossils and geologic time',
          'Part: the fossil record, in the dating-the-earth unit — same subject family',
          'Answer: yes',
          '',
          'Student asked: اشرحلي اخر درس في الوحدة الاولى. Picked part: Lesson 4 of Unit 1 — Handling User Input Errors in Python.',
          'Asked: the last lesson of the first unit',
          'Part: the last lesson of the first unit, about handling user input errors',
          'Answer: yes',
          '',
          'Student asked: اشرحلي تالت درس في الوحدة الاولى. Picked part: Lesson 3 of Unit 2 — Artificial Intelligence and Deepfakes.',
          'Asked: the third lesson of the first unit',
          'Part: the third lesson of the SECOND unit, about deepfakes',
          'Answer: no',
          '',
          'Student asked: اشرحلي درس السلاسل والقوائم. Picked part: Lesson 2 of Unit 2 — Cyber Awareness and Dangerous Electronic Games.',
          'Asked: strings and lists',
          'Part: cyber awareness and dangerous electronic games',
          'Answer: no',
          '',
          'Student asked: فهمني الديب فيك ببساطة. Picked part: Lesson 1 of Unit 2 — Artificial Intelligence Model.',
          'Asked: deepfakes (fake videos made digitally)',
          'Part: the artificial intelligence model lesson',
          'Answer: no',
          '',
          'Student asked: How does the Time Traveller explain who the Morlocks are? Picked part: Chapter 2 of 12 — Chapter II (pp. 14–19). Opening lines: "I think that at that time none of us quite believed in the Time Machine. The Time Traveller was one of those men who are too clever to be believed: you never felt that he was quite trustworthy."',
          'Asked: who the Morlocks are',
          'Part: whether the dinner guests believed the Time Traveller story (from the opening lines)',
          'Answer: no',
          '',
          'Student asked: Who does he rescue from drowning? Picked part: Chapter 6 of 12 — Chapter VI (pp. 56–62). Opening lines: "I was in a state of profound exhaustion... I explored the underground halls... then I saw the little figure sliding in the water, and presently I heard a cry for help."',
          'Asked: who he rescues from drowning',
          'Part: underground exploration and a rescue from the water (from the opening lines)',
          'Answer: yes',
        ].join('\n'),
        user: `Student asked: ${String(turn.message || '').slice(0, 400)}\nPicked part: ${describePicked(picked, map)} (pp. ${picked.start}–${picked.end})${opening ? `\nOpening lines: "${opening}"` : ''}`,
        maxTokens: 240,
        temperature,
      })))
    } catch (error) {
      if (ctx.deps.isCancelled()) throw error
      votes.push(null)
    }
  }
  const decisive = votes.filter((vote) => vote !== null)
  if (bareBook) return decisive.length >= 2 && decisive.every(Boolean)
  return decisive.filter((vote) => vote === false).length < 2
}

async function chooseFromMenu(
  turn: StudentTurn,
  map: BookMap,
  ctx: Context,
): Promise<{ kind: 'window'; window: Window; via: 'unit' | 'lesson' } | { kind: 'whole' } | { kind: 'notfound' } | { kind: 'undecided'; concreteOnly: boolean }> {
  ctx.stage = 'menu'
  const options = menuOptions(map)
  if (options.some((option) => isBarePartTitle(option.range?.title || ''))) {
    for (const option of options) {
      if (!option.range || !isBarePartTitle(option.range.title)) continue
      try {
        const firstPage = await ctx.deps.loadPage(option.range.startPage)
        const bodyLines = String(firstPage?.text || '')
          .split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
          .filter((line) => !/^([IVXLCDM]{1,7}|\d{1,3})\.?$/.test(line))
        const opening = bodyLines.slice(0, 2).join(' ').replace(/\s+/g, ' ').slice(0, 90)
        if (opening.length >= 20) option.label += ` — opens: "${opening}"`
      } catch {  }
    }
  }
  const schema = {
    type: 'json_schema',
    json_schema: {
      name: 'menu_choice',
      strict: true,
      schema: {
        type: 'object',
        properties: { id: { type: 'string', enum: options.map((option) => option.id) } },
        required: ['id'],
        additionalProperties: false,
      },
    },
  }
  const tally = new Map<string, number>()
  const idVotes: string[] = []
  let winner: string | null = null
  const bareBookMenu = map.ranges.length > 0
    && map.ranges.filter((range) => range.level !== 1).every((range) => isBarePartTitle(range.title))
  const positionalMenu = asksChapterPosition(turn.message)
    || /الوحدة\s*(الاخيرة|الأخيرة|الأولى|الاولى|الثانية|التانية|الثالثة|التالتة|الرابعة)|اخر\s+درس|آخر\s+درس/.test(String(turn.message || ''))
  const voteTemps = bareBookMenu || positionalMenu
    ? [0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0]
    : [0.2, 0.4, 0.6, 0.8, 1.0]
  for (let i = 0; i < voteTemps.length; i += 1) {
    let raw = ''
    try {
      raw = await ctx.call({
        system: MENU_SYSTEM,
        user: menuPrompt(turn, map, options),
        maxTokens: 40,
        temperature: voteTemps[i],
        responseFormat: schema,
      })
    } catch (error) {
      if (ctx.deps.isCancelled()) throw error
    }
    const id = parseMenuChoice(raw, options.map((option) => option.id))
    if (id === null) continue
    idVotes.push(id)
    tally.set(id, (tally.get(id) || 0) + 1)
  }
  let bestCount = 0
  for (const [id, count] of tally) {
    if (count > bestCount) { winner = id; bestCount = count }
    else if (count === bestCount && count > 0) winner = null
  }
  const concreteOnly = idVotes.length > 0 && idVotes.every((id) => {
    const voted = options.find((candidate) => candidate.id === id)
    return voted?.kind === 'unit' || voted?.kind === 'lesson'
  })
  if (winner === null || bestCount < 2) return { kind: 'undecided', concreteOnly }
  const option = options.find((candidate) => candidate.id === winner)
  if (!option) return { kind: 'undecided', concreteOnly }
  if (option.kind === 'whole') return { kind: 'whole' }
  if (option.kind === 'notfound') return { kind: 'notfound' }
  if (!option.range) return { kind: 'undecided', concreteOnly }
  return { kind: 'window', window: rangeWindow(option.range), via: option.kind }
}

function rangeWindow(range: SourceRange): Window {
  return { start: range.startPage, end: range.endPage, title: range.title, label: range.title }
}

function clampScanned(scanned: Window, map: BookMap): Window {
  let end = scanned.end
  const hosts = map.ranges
    .filter((range) => scanned.start >= range.startPage && scanned.start <= range.endPage)
    .sort((a, b) => (b.endPage - b.startPage) - (a.endPage - a.startPage))
  if (hosts[0]) end = Math.min(end, hosts[0].endPage)
  const scannedKindEarly = kindIn(normaliseName(scanned.title))
  const next = map.ranges
    .filter((range) => range.startPage > scanned.start && (range.level !== 1 || scannedKindEarly === 'lesson'))
    .sort((a, b) => a.startPage - b.startPage)[0]
  if (next) end = Math.min(end, Math.max(scanned.start, next.startPage - 1))
  const scannedKind = kindIn(normaliseName(scanned.title))
  if (scannedKind === 'lesson') {
    const level1 = map.ranges
      .filter((range) => range.level === 1 && range.startPage > scanned.start && range.startPage <= end)
      .sort((a, b) => a.startPage - b.startPage)[0]
    if (level1 && level1.title.toLowerCase() !== scanned.title.toLowerCase()) {
      end = Math.min(end, Math.max(scanned.start, level1.startPage - 1))
    }
  }
  return { ...scanned, end: Math.max(scanned.start, end) }
}

const spanOf = (window: Window) => Math.max(1, window.end - window.start + 1)

function matchRange(ranges: SourceRange[], name: string, options: { ignoreNumbers?: boolean } = {}): SourceRange | null {
  const phrase = normaliseName(name)
  if (!phrase || !ranges.length) return null
  const tokens = phrase.split(' ').filter(Boolean)
  const phraseNum = options.ignoreNumbers ? null : numberIn(phrase)
  const phraseKind = options.ignoreNumbers ? null : kindIn(phrase)
  let best: SourceRange | null = null
  let bestScore = 0
  for (const entry of ranges) {
    const title = normaliseName(entry.title)
    const titleNum = options.ignoreNumbers ? null : numberIn(title)
    const titleKind = options.ignoreNumbers ? null : kindIn(title)
    if (phraseNum !== null && titleNum !== null && phraseNum !== titleNum && (phraseKind || titleKind)) continue
    let score = 0
    if (title === phrase) score += 100
    else if (title.includes(phrase) || phrase.includes(title)) score += 60
    const titleTokens = new Set(title.split(' '))
    const stem = (word: string) => word.replace(/(?:ing|tion|ism|ical|ic|al|s)$/, '')
    const overlap = tokens.filter((token) => token.length > 2
      && (titleTokens.has(token) || [...titleTokens].some((titleToken) => stem(titleToken) === stem(token) && stem(token).length >= 5))).length
    score += overlap * 12
    if (phraseNum !== null && titleNum === phraseNum) score += 25
    if (phraseKind && titleKind === phraseKind) score += 10
    const strong = score >= 60
      || (phraseNum !== null && titleNum === phraseNum && Boolean(phraseKind || titleKind))
      || (tokens.length > 1 && overlap >= 2 && overlap >= Math.ceil(tokens.length / 2))
    if (strong && score > bestScore) { best = entry; bestScore = score }
  }
  return best
}

function rangeByNumber(ranges: SourceRange[], n: number, sectionKind?: 'unit' | 'lesson' | null): SourceRange | null {
  if (!ranges.length || n < 1) return null
  const numbered = (entry: SourceRange) => numberIn(normaliseName(entry.title)) === n
  if (sectionKind === 'unit') {
    const units = ranges.filter((entry) => entry.level !== 1 && numbered(entry))
    if (units.length) return [...units].sort((a, b) => a.startPage - b.startPage)[0]
    const top = ranges.filter((entry) => entry.level !== 1)
    return top[n - 1] || null
  }
  if (sectionKind === 'lesson') {
    const lessons = ranges.filter((entry) => entry.level === 1 && numbered(entry))
    if (lessons.length) return [...lessons].sort((a, b) => a.startPage - b.startPage)[0]
    const kinded = ranges.filter((entry) => numbered(entry) && kindIn(normaliseName(entry.title)) === 'lesson')
    if (kinded.length) return [...kinded].sort((a, b) => a.startPage - b.startPage)[0]
  }
  const kinded = ranges.filter((entry) => {
    const title = normaliseName(entry.title)
    return numberIn(title) === n && kindIn(title) !== null
  })
  if (kinded.length) return [...kinded].sort((a, b) => a.startPage - b.startPage)[0]
  const top = ranges.filter((entry) => entry.level !== 1)
  return top[n - 1] || null
}

async function scanForSection(source: BookSource, deps: HarnessDeps, name: string): Promise<Window | null> {
  const phrase = normaliseName(name)
  const n = numberIn(phrase)
  const kind = kindIn(phrase)
  const distinctive = phrase.split(' ').filter((token) => token.length >= 6)
  const total = source.pageCount
  const cap = total
  const headingsOf = async (pageNumber: number): Promise<Array<{ norm: string; raw: string }>> => {
    let text = ''
    try { text = String((await deps.loadPage(pageNumber))?.text || '') } catch { return [] }
    return text
      .split(/\r?\n/)
      .map((raw) => ({ raw: raw.trim(), norm: normaliseName(raw) }))
      .filter(({ norm }) => norm && norm.length < 90 && (kindIn(norm) !== null || (n !== null && numberIn(norm) === n) || distinctive.some((token) => norm.includes(token))))
  }
  for (let p = 1; p <= cap; p += 1) {
    if (deps.isCancelled()) throw new CancelledError()
    const lines = await headingsOf(p)
    if (!lines.length) continue
    const numbers = new Set(lines.map(({ norm }) => numberIn(norm)).filter((num) => num !== null))
    if (numbers.size >= 2) continue
    const hitLine = lines.find(({ norm }) =>
      (n !== null && numberIn(norm) === n && (kind === null || kindIn(norm) === kind))
      || (distinctive.length > 0 && distinctive.some((token) => norm.includes(token)) && (n === null || numberIn(norm) === n || numberIn(norm) === null))
      || norm === phrase)
    if (!hitLine) continue
    let end = total
    for (let q = p + 1; q <= cap; q += 1) {
      if (deps.isCancelled()) throw new CancelledError()
      const next = await headingsOf(q)
      if (!next.length) continue
      const nextNumbers = new Set(next.map(({ norm }) => numberIn(norm)).filter((num) => num !== null))
      if (nextNumbers.size >= 2) continue
      const boundary = next.find(({ norm }) => {
        const m = numberIn(norm)
        return m !== null && m !== n && kindIn(norm) !== null
      })
      if (!boundary) continue
      end = Math.max(p, q - 1)
      break
    }
    const title = hitLine.raw || String(name).trim()
    return { start: p, end, title, label: title }
  }
  return null
}

const LESSON_NUMBERS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5,
  six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
}

function lessonLabelsOnPage(text: string): Array<{ n: number; name: string }> {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
  const found: Array<{ n: number; name: string; index: number; total: number }> = []
  const pushName = (token: string, rawName: string, index: number, arabic: boolean) => {
    const n = LESSON_NUMBERS[token.toLowerCase()] || Number(token.replace(/[li]/gi, '1'))
    if (!Number.isFinite(n) || n < 1 || n > 15) return
    let name = rawName
      .replace(/\s+/g, ' ')
      .replace(/[|\[\]{}<>].*$/, '')
      .replace(/\s+\d{1,4}\s*$/, '')
      .replace(/\b(part|questions?)\b.*$/i, '')
      .trim()
    if (!arabic) name = name.replace(/[^A-Za-z0-9' &-].*$/, '').trim()
    if (name.length < 4) return
    if (arabic ? !/[\u0600-\u06FF]{3}/.test(name) : !/[A-Za-z]{3}/.test(name)) return
    found.push({ n, name, index, total: lines.length })
  }
  lines.forEach((line, index) => {
    const pattern = /lesson\s*(?:(\d{1,2})|(one|two|three|four|five|six|seven|eight|nine|ten))\b\s*[:+\-–—]?\s*([A-Za-z][^|\[\]]{2,70})|lesson\s*([li])\s*[:+\-–—]\s*([A-Za-z][^|\[\]]{2,70})/gi
    for (const match of line.matchAll(pattern)) {
      pushName(match[1] || match[2] || match[4], match[3] || match[5], index, false)
    }
    const arabicPattern = /الدرس\s*(الأول|الأولى|الثاني|التاني|الثالث|التالت|الرابع|الخامس|السادس|السابع|الثامن|التاسع|العاشر|\d{1,2})\s*[:：]?\s*([\u0600-\u06FF][^|\[\]]{2,70})/
    const arabicMatch = arabicPattern.exec(line)
    if (arabicMatch) {
      const wordNumbers: Record<string, number> = { 'الأول': 1, 'الأولى': 1, 'الثاني': 2, 'التاني': 2, 'الثالث': 3, 'التالت': 3, 'الرابع': 4, 'الخامس': 5, 'السادس': 6, 'السابع': 7, 'الثامن': 8, 'التاسع': 9, 'العاشر': 10 }
      const token = wordNumbers[arabicMatch[1]] ? String(wordNumbers[arabicMatch[1]]) : arabicMatch[1]
      pushName(token, arabicMatch[2].replace(/[^؀-ۿ0-9' &-].*$/, ''), index, true)
    }
  })
  if (new Set(found.map((entry) => entry.n)).size > 1) return []
  return found
    .filter((entry) => entry.index >= entry.total - 6 || entry.index <= 3)
    .map(({ n, name }) => ({ n, name }))
}

async function scanUnitLessons(source: BookSource, deps: HarnessDeps, unit: Window): Promise<SourceRange[]> {
  const first = Math.max(1, unit.start)
  const last = Math.min(source.pageCount, unit.end)
  if (last - first + 1 > 260) return []

  const pages: Array<{ p: number; label: { n: number; name: string } | null }> = []
  for (let p = first; p <= last; p += 1) {
    if (deps.isCancelled()) throw new CancelledError()
    let text = ''
    try { text = String((await deps.loadPage(p))?.text || '') } catch { text = '' }
    pages.push({ p, label: lessonLabelsOnPage(text)[0] || null })
  }

  const runs: Array<{ n: number; names: string[]; start: number; end: number }> = []
  let current: { n: number; names: string[]; start: number; end: number } | null = null
  pages.forEach((entry, index) => {
    const label = entry.label
    if (!label) {
      if (current) current.end = entry.p
      return
    }
    if (!current) {
      current = { n: label.n, names: [label.name], start: label.n === 1 ? first : entry.p, end: entry.p }
      runs.push(current)
      return
    }
    if (label.n === current.n) {
      current.end = entry.p
      current.names.push(label.name)
      return
    }
    const ahead = [pages[index + 1], pages[index + 2]]
      .filter((next): next is { p: number; label: { n: number; name: string } | null } => Boolean(next))
      .filter((next) => next.label?.n === label.n).length
    if (label.n > current.n && ahead >= 1) {
      current.end = entry.p - 1
      current = { n: label.n, names: [label.name], start: entry.p, end: entry.p }
      runs.push(current)
    }
  })

  return runs
    .filter((run) => run.end - run.start + 1 >= 3)
    .map((run) => {
      const counts = new Map<string, number>()
      for (const name of run.names) counts.set(name, (counts.get(name) || 0) + 1)
      const title = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)[0][0]
      return { title: `Lesson ${run.n}: ${title}`, startPage: run.start, endPage: run.end, level: 1 }
    })
    .sort((a, b) => a.startPage - b.startPage)
}

async function chooseUnitLesson(
  turn: StudentTurn,
  unit: Window,
  lessons: SourceRange[],
  ctx: Context,
): Promise<{ kind: 'whole' } | { kind: 'lesson'; range: SourceRange } | { kind: 'none' } | { kind: 'absent' }> {
  ctx.stage = 'lessonPick'
  const votes: string[] = []
  const decided = (): string | null => {
    const counts = new Map<string, number>()
    for (const vote of votes) counts.set(vote, (counts.get(vote) || 0) + 1)
    for (const [vote, count] of counts) if (count >= 2) return vote
    return null
  }
  for (let i = 0; i < 3; i += 1) {
    let raw = ''
    let failed = false
    try {
      raw = await ctx.call({
        system: LESSON_PICK_SYSTEM,
        user: lessonPickPrompt(turn, { title: unit.title, start: unit.start, end: unit.end }, lessons),
        maxTokens: 40,
        temperature: 0.2,
      })
    } catch (error) {
      if (ctx.deps.isCancelled()) throw error
      failed = true
    }
    if (failed || !String(raw || '').trim()) continue
    const choice = parseLessonChoice(raw)
    if (choice.kind === 'lesson') {
      const hit = matchRange(lessons, choice.title)
      if (hit) votes.push(`p${hit.startPage}`)
    } else {
      votes.push(choice.kind)
    }
    const winner = decided()
    if (winner) {
      if (winner === 'whole') return { kind: 'whole' }
      if (winner === 'none') return { kind: 'absent' }
      const range = lessons.find((lesson) => `p${lesson.startPage}` === winner)
      if (range) return { kind: 'lesson', range }
    }
  }
  return { kind: 'none' }
}

async function studyWindow(
  turn: StudentTurn,
  source: BookSource,
  thought: Thought,
  window: Window,
  ctx: Context,
): Promise<TurnResult> {
  const { call, deps, limits } = ctx
  const span = spanOf(window)
  // Keep each part small enough that a local model can finish every page it is given.
  // 8 pages x ~1750 chars stays inside an 8K context and gives each page more of its text
  // (the old 12-page cap clipped every page of a long book to ~1270 chars). The local model
  // gets 5 pages: every real 5-page simple prompt finished, while 8-page parts ran long.
  const partPages = Math.max(1, Math.min(deps.simpleLocal ? 5 : 8, limits.readBatch * 4, Math.max(2, limits.readBatch, Math.ceil(span / 36))))
  const totalParts = Math.ceil(span / partPages)
  const charsPerPage = Math.min(limits.pageChars, Math.max(700, Math.floor(14000 / partPages)))
  const fileTitle = window.title ? `${source.name} — ${window.title}` : source.name
  const sections: Section[] = []
  const read = new Set<number>()
  const seenSentences = new Set<string>()
  const seenTokenSets: Set<string>[] = []
  let carry = ''
  let cursor = window.start
  let partial = false
  let sawSkip = false

  deps.emit({
    type: 'plan', phase: 'planning',
    message: `Found ${window.title || window.label} · pp. ${window.start}–${window.end} · ${totalParts} part${totalParts === 1 ? '' : 's'}`,
    total: totalParts,
  })

  const startedAt = deps.now?.() ?? Date.now()
  const baseDeadline = limits.deadlineMs ?? 3600000
  // A local model is slower per token than cloud, so cutting it off after 90s per part
  // is what made whole-book runs stop half-way. Give local parts a realistic budget.
  const perPartMs = deps.simpleLocal ? 600000 : 90000
  const deadlineCap = deps.simpleLocal ? 43200000 : 14400000
  const deadlineMs = Math.min(deadlineCap, Math.max(baseDeadline, totalParts * perPartMs))
  const concurrency = deps.simpleLocal ? 2 : 3

  type PartPlan = { part: number; batchStart: number; batchEnd: number }
  type PartOutcome = PartPlan & {
    label: string
    pages: BookPage[]
    short: boolean
    text: string
    skipped: boolean
    skipReason: string
    failed: boolean
  }

  const generatePart = async (plan: PartPlan, carryText: string, covered: string[]): Promise<PartOutcome> => {
    ctx.stage = 'part'
    const { part, batchStart, batchEnd } = plan
    let pages: BookPage[] = []
    try {
      if (deps.isCancelled()) throw new CancelledError()
      pages = await loadRange(batchStart, batchEnd, deps, limits)
      deps.emit({ type: 'read', phase: 'reading', message: `Part ${part} of ${totalParts} · pp. ${batchStart}–${batchEnd}`, processed: part - 1, total: totalParts, page: batchStart })
      const short = !pages.length || pages[pages.length - 1].pageNumber < batchEnd
      const label = pages.length === 0
        ? `pp. ${batchStart}–${batchEnd}`
        : pages.length === 1
          ? `p. ${pages[0].pageNumber}`
          : `pp. ${pages[0].pageNumber}–${pages[pages.length - 1].pageNumber}`
      if (!pages.length) return { ...plan, label, pages, short, text: '', skipped: false, skipReason: '', failed: false }

      // Exercise / question pages, cover/contents pages and unit-opener pages (learning
      // outcomes, terminology, objectives) are skipped before the model ever reads them:
      // they are not notes material, they used to eat a slow local model's context and
      // time, and the list-only pages make a model invent "facts" it never read.
      const teachable = pages.filter((page) => {
        const raw = String(page.text || '').trim()
        if (raw.length < 80) return true
        return !looksLikeExercisePage(raw) && !looksLikeFrontMatterPage(raw) && !looksLikeTableOfContentsPage(raw)
      })
      if (!teachable.length) {
        return { ...plan, label, pages, short, text: '', skipped: true, skipReason: 'exercise pages', failed: false }
      }
      pages = teachable

      const pagesText = pages.map((page) => `[p. ${page.pageNumber}]\n${clip(page.text, charsPerPage)}`).join('\n\n')
      // A local model cannot juggle "notes so far" plus "already taught" plus new pages: it
      // repeats the old text, and the duplicate cleaner then leaves broken fragments. Give it
      // only the pages and the job. Cloud keeps the connected-explanation prompt.
      const request = deps.simpleLocal
        ? {
            system: 'You are Locy, writing revision notes from book pages. Teach the pages in your own words.',
            user: studyPagesPrompt({ book: source.name, student: turn.message, pagesText, label }),
            maxTokens: Math.min(1200, Math.max(450, Math.round(pagesText.length / 2))),
            temperature: 0.25,
          }
        : {
            system: 'You are Locy (لوسي), revising a book part by part in one connected explanation. You teach only from the pages you are given, in order, continuing exactly where the text so far stopped - never restarting, never mentioning the process.',
            user: studyPartPrompt({
              book: source.name, student: turn.message, plan: thought.plan || thought.wants,
              windowTitle: window.title || window.label, carry: carryText, pagesText, label, part, parts: totalParts,
              covered, local: Boolean(deps.simpleLocal),
            }),
            // Give a dense part enough room to finish its list: the old /3 estimate stopped
            // part 2 of 2 right in the middle of the properties list at 1027 tokens.
            maxTokens: Math.min(1200, Math.max(450, Math.round(pagesText.length / 2))),
            temperature: 0.25,
          }
      let text = String(await call(request) ?? '').trim()
      if (!text && !deps.isCancelled()) {
        text = String(await call({ ...request, user: `${request.user}\n\nWrite only the teaching text for these pages now.` }) ?? '').trim()
      }
      if (deps.isCancelled()) throw new CancelledError()
      const skipPattern = /^(\*\*)?skip(\*\*)?\.?(?:\s*[:\-–—]\s*(.+))?$/i
      const skipMatch = text ? skipPattern.exec(text.trim().split('\n')[0].trim()) : null
      if (skipMatch) {
        return { ...plan, label, pages, short, text, skipped: true, skipReason: String(skipMatch[3] || '').trim().slice(0, 120), failed: false }
      }

      // When a batched reply copies the pages verbatim (or echoes the prompt) or collapses
      // to a broken fragment, ask again one page at a time with the simplest possible
      // prompt. A weak local model handles one page far better than five noisy ones.
      const generatePageByPage = async (): Promise<string> => {
        const pieces: string[] = []
        for (const page of pages) {
          if (deps.isCancelled()) throw new CancelledError()
          const pageRequest = {
            system: 'You are Locy, writing revision notes from one book page. Teach the page in your own words.',
            user: singlePagePrompt({ book: source.name, pageNumber: page.pageNumber, text: clip(page.text, Math.min(charsPerPage, 2400)) }),
            maxTokens: 900,
            temperature: 0.35,
          }
          let piece = String(await call(pageRequest) ?? '').trim()
          if (!piece) continue
          if (skipPattern.test(piece.trim().split('\n')[0].trim())) continue
          if (looksLikeEchoedPages(piece, page.text)) continue
          const expectChars = page.text.length >= 1400 ? 220 : 0
          piece = String(await continueIfTruncated(
            { complete: async (next) => String(await call(next) ?? ''), isCancelled: deps.isCancelled },
            pageRequest,
            piece,
            { expectChars, maxRounds: 1 },
          ) ?? piece)
          if (looksLikeEchoedPages(piece, page.text)) continue
          if (piece.replace(/[\s*#>`-]+/g, '').length < 20) continue
          pieces.push(piece.trim())
        }
        return pieces.join('\n\n')
      }
      const brokenFragment = (value: string) => value.trim().length < 400 && /\((?:pp?\.?)\s*[\d–—,\s-]*$/i.test(value.trim())
      let needsRepair = Boolean(text) && (looksLikeEchoedPages(text, pagesText) || looksBrokenStudyText(text))

      if (text && !needsRepair && !deps.isCancelled()) {
        // Only when the model was given a real amount of book text: a thin answer for a full
        // batch of pages means it quietly gave up early.
        const expectChars = deps.simpleLocal && pagesText.length >= 3000
          ? Math.max(300, Math.min(1400, Math.round(pagesText.length * 0.08)))
          : 0
        text = String(await continueIfTruncated(
          { complete: async (next) => String(await call(next) ?? ''), isCancelled: deps.isCancelled },
          request,
          text,
          { expectChars },
        ) ?? text)
        needsRepair = looksLikeEchoedPages(text, pagesText) || brokenFragment(text) || looksBrokenStudyText(text)
      }
      if (needsRepair && !deps.isCancelled()) {
        deps.emit({ type: 'plan', phase: 'planning', message: `Part ${part} of ${totalParts}: rewriting page by page` })
        text = await generatePageByPage()
        if (!text) {
          return { ...plan, label, pages, short, text: '', skipped: true, skipReason: 'could not write these pages', failed: false }
        }
      }
      return { ...plan, label, pages, short, text, skipped: false, skipReason: '', failed: false }
    } catch (error) {
      if (error instanceof CancelledError || deps.isCancelled()) {
        throw error instanceof CancelledError ? error : new CancelledError()
      }
      return { ...plan, label: '', pages, short: false, text: '', skipped: false, skipReason: '', failed: true }
    }
  }

  const flushPart = async (outcome: PartOutcome): Promise<void> => {
    const { part, batchStart, batchEnd, pages } = outcome
    if (outcome.failed) {
      partial = true
      deps.emit({ type: 'plan', phase: 'planning', message: `Part ${part} of ${totalParts} (pp. ${batchStart}-${batchEnd}) skipped — generation failed` })
      return
    }
    if (outcome.short) partial = true
    if (!pages.length) return
    if (outcome.skipped) {
      sawSkip = true
      deps.emit({ type: 'plan', phase: 'planning', message: `Part ${part} of ${totalParts} (pp. ${batchStart}-${batchEnd}) skipped — ${outcome.skipReason || 'not important'}` })
      pages.forEach((page) => read.add(page.pageNumber))
      return
    }
    let text = dedupeSentences(cleanStudyText(outcome.text), seenSentences, seenTokenSets)
    pages.forEach((page) => read.add(page.pageNumber))
    text = stripInvalidCitations(closeTruncatedCitations(fixArithmetic(text)), read)
    if (deps.simpleLocal) text = stripTemplateLabels(text)
    if (!text) {
      partial = true
      deps.emit({ type: 'plan', phase: 'planning', message: `Part ${part} of ${totalParts} (pp. ${batchStart}-${batchEnd}) skipped — nothing teachable` })
      return
    }

    sections.push({ index: part, label: outcome.label, text, pages: pages.map((page) => page.pageNumber) })
    carry = text.slice(-260)
    if (deps.writeFile) await deps.writeFile(renderNotes(fileTitle, sections)).catch(() => {})
    deps.emit({ type: 'write', phase: 'writing', message: `Wrote part ${part} of ${totalParts} · ${outcome.label}`, processed: part, total: totalParts, page: pages[0].pageNumber, text, raw: outcome.text })
  }

  let nextPart = 1
  while (cursor <= window.end) {
    if (deps.isCancelled()) throw new CancelledError()
    if (read.size >= limits.maxPages || (deps.now?.() ?? Date.now()) - startedAt > deadlineMs) { partial = true; break }
    const wave: PartPlan[] = []
    let projected = read.size
    while (cursor <= window.end && wave.length < concurrency) {
      if (wave.length > 0 && projected >= limits.maxPages) break
      const batchStart = cursor
      const batchEnd = Math.min(window.end, cursor + partPages - 1)
      cursor = batchEnd + 1
      wave.push({ part: nextPart, batchStart, batchEnd })
      nextPart += 1
      projected += batchEnd - batchStart + 1
    }
    if (!wave.length) { partial = true; break }

    const carrySnapshot = carry
    const coveredSnapshot = sections.map((section) => firstSentence(section.text))
    const outcomes = await Promise.all(wave.map((plan) => generatePart(plan, carrySnapshot, coveredSnapshot)))
    for (const outcome of outcomes) await flushPart(outcome)
  }
  if (cursor <= window.end) partial = true

  if (!sections.length) {
    return build({
      text: sawSkip
        ? `I read ${window.title || window.label} (pp. ${window.start}-${window.end}) but skipped every part as not worth revising, so there is nothing to write. Ask me for a full explanation of that section instead, or name a different one.`
        : noReadable(source),
      intent: thought.intent, modelCalls: ctx.calls(), plan: thought.plan,
    })
  }

  if (!partial && sections.length >= 2 && !ctx.deps.simpleLocal) {
    ctx.stage = 'tldr'
    try {
      const tldr = String(await call({
        system: 'You are Locy. You write a short TL;DR recap of revision notes you just wrote.',
        user: [
          `The notes cover: ${window.title || window.label} (pp. ${window.start}–${window.end}).`,
          `Points covered:\n${sections.map((section) => `- ${firstSentence(section.text)}`).join('\n')}`,
          'Write a TL;DR of 2–4 short sentences (or a tiny bullet list) with the main ideas. Bold the key terms and formulas. Plain recap only — no new facts.',
        ].join('\n\n'),
        maxTokens: 220,
        temperature: 0.25,
      }) ?? '').trim()
      if (tldr) {
        const lastPages = sections[sections.length - 1].pages
        const tldrBody = stripInvalidCitations(closeTruncatedCitations(fixArithmetic(tldr)), read)
          .replace(/^\*\*TL;DR\*\*\s*/i, '').replace(/^TL;DR[^\n:]*:?\s*\n?/i, '').trim()
        sections.push({ index: sections.length + 1, label: 'TL;DR', text: `**TL;DR** ${tldrBody}`, pages: lastPages })
        if (deps.writeFile) await deps.writeFile(renderNotes(fileTitle, sections)).catch(() => {})
      }
    } catch (error) {
      if (deps.isCancelled()) throw new CancelledError()
    }
  }

  const tldrSection = sections.find((section) => section.label === 'TL;DR')
  const bodySections = sections.filter((section) => section.label !== 'TL;DR')
  const draft = bodySections.map((section) => section.text.trim()).join('\n\n')
  if (!ctx.deps.simpleLocal && !partial && bodySections.length >= 2 && draft.length >= 400 && draft.length <= 12000) {
    ctx.stage = 'arrange'
    try {
      const arranged = String(await call({
        system: 'You are Locy. You arrange revision-note drafts into one coherent lesson.',
        user: [
          `Student ask: ${turn.message}`,
          `Lesson: ${window.title || window.label} (pp. ${window.start}–${window.end}).`,
          'Rewrite the draft below as ONE flowing lesson arranged the way it teaches best: group related ideas under ## headings in a logical teaching order, merge anything taught twice, and turn scaffolding labels (Scene:, Character clue:, Think first:, Watch out:, Formula box:) into normal prose or bold lead-ins — keep their teaching, never their label form. Never copy instruction sentences into the text. Keep every fact, bold term, formula, worked example and (p. N) citation. Teach in the student\'s language. Output only the lesson text — no intro, no meta notes.',
          `Draft:\n${draft}`,
        ].join('\n\n'),
        maxTokens: Math.min(2800, Math.max(700, Math.round(draft.length / 3))),
        temperature: 0.25,
      }) ?? '').trim()
      if (arranged && arranged.length >= 200) {
        const cleaned = stripInvalidCitations(closeTruncatedCitations(fixArithmetic(arranged)), read)
        if (cleaned.length >= 200) {
          sections.length = 0
          sections.push({ index: 1, label: `${window.start}–${window.end}`, text: cleaned, pages: [...read].sort((a, b) => a - b) })
          if (tldrSection) sections.push({ ...tldrSection, index: 2 })
          if (deps.writeFile) await deps.writeFile(renderNotes(fileTitle, sections)).catch(() => {})
          deps.emit({ type: 'write', phase: 'writing', message: 'Arranged into one lesson', processed: sections.length, total: sections.length })
        }
      }
    } catch (error) {
      if (deps.isCancelled()) throw new CancelledError()
    }
  }

  let text = renderNotes(fileTitle, sections)
  if (partial) {
    const lastPage = Math.max(...[...read])
    text += cursor <= window.end
      ? `\n\n_Stopped at part ${sections.length} of ${totalParts} (time/step limit) — the notes above cover pp. ${window.start}–${lastPage} of ${window.title || window.label}. Ask for the next part to continue._\n`
      : `\n\n_Some pages in pp. ${window.start}–${window.end} could not be read or taught, so coverage above is partial — ask again for anything missing._\n`
  }
  return build({
    text,
    intent: thought.intent,
    modelCalls: ctx.calls(),
    pages: [...read].sort((a, b) => a - b),
    sections,
    plan: thought.plan,
  })
}

async function explainWindow(
  turn: StudentTurn,
  source: BookSource,
  map: BookMap,
  thought: Thought,
  window: Window,
  ctx: Context,
): Promise<TurnResult> {
  let pages = await loadRange(window.start, window.end, ctx.deps, ctx.limits)
  if (!pages.length) pages = await loadRange(Math.max(1, window.start - 2), window.end + 2, ctx.deps, ctx.limits)
  if (!pages.length) {
    return build({ text: noReadable(source), intent: thought.intent, modelCalls: ctx.calls(), plan: thought.plan })
  }
  ctx.deps.emit({ type: 'read', phase: 'reading', message: `Reading pp. ${window.start}–${window.end}`, page: window.start })
  return await explainFromPages(turn, source, map, thought, pages, window.title, ctx)
}

async function explainFromPages(
  turn: StudentTurn,
  source: BookSource,
  map: BookMap,
  thought: Thought,
  pages: BookPage[],
  sectionTitle: string,
  ctx: Context,
): Promise<TurnResult> {
  const pagesText = pages.map((page) => `[p. ${page.pageNumber}]\n${clip(page.text, ctx.limits.pageChars)}`).join('\n\n')
  const section = sectionTitle || map.ranges.find((entry) => entry.startPage <= pages[0].pageNumber && entry.endPage >= pages[0].pageNumber)?.title || ''
  ctx.deps.emit({ type: 'write', phase: 'writing', message: 'Writing the answer', processed: 0, total: 1 })
  ctx.stage = 'answer'
  const rawText = await writeAnswer(
    { book: source.name, student: turn.message, pagesText, history: briefHistory(turn), section, local: Boolean(ctx.deps.simpleLocal) },
    { complete: ctx.call, isCancelled: ctx.deps.isCancelled },
  )
  let text = stripInvalidCitations(closeTruncatedCitations(fixArithmetic(rawText)), new Set(pages.map((page) => page.pageNumber)))
  if (ctx.deps.simpleLocal) text = stripTemplateLabels(text)
  if (!text.trim()) {
    const range = pages.length === 1 ? `p. ${pages[0].pageNumber}` : `pp. ${pages[0].pageNumber}–${pages[pages.length - 1].pageNumber}`
    text = `I read ${range} of "${source.name}" but the model returned an empty answer. Try asking again.`
  }
  if (text && !/\((?:pp?\.?|pages?)\s*\d/i.test(text)) {
    text += `\n\nSources: ${pages.slice(0, 10).map((page) => `p. ${page.pageNumber}`).join(', ')}`
  }
  return build({ text, intent: thought.intent, modelCalls: ctx.calls(), pages: pages.map((page) => page.pageNumber), plan: thought.plan })
}

const LOOKUP_MAX_PAGES = 8

async function lookupAnswer(
  turn: StudentTurn,
  ctx: Context,
  source: BookSource,
  window: Window | null,
): Promise<TurnResult> {
  const picked = new Map<number, BookPage>()
  const collect = async (start: number, end: number) => {
    if (picked.size >= LOOKUP_MAX_PAGES) return
    const pages = await loadRange(start, Math.min(end, start + LOOKUP_MAX_PAGES - picked.size - 1), ctx.deps, ctx.limits)
    for (const page of pages) {
      if (picked.size >= LOOKUP_MAX_PAGES) break
      picked.set(page.pageNumber, page)
    }
  }
  let hits: number[] = []
  try { hits = (await ctx.deps.search(turn.message)) || [] } catch { hits = [] }
  const wanted = [...new Set(hits)]
    .filter((page) => Number.isFinite(page) && page >= 1 && page <= source.pageCount)
    .sort((a, b) => a - b)
  if (window) {
    const inside = wanted.filter((page) => page >= window.start && page <= window.end)
    const start = inside.length ? Math.min(inside[0], window.end) : window.start
    await collect(start, window.end)
    if (!picked.size) await collect(window.start, window.end)
  } else if (wanted.length) {
    for (const page of wanted) {
      if (picked.size >= LOOKUP_MAX_PAGES) break
      const loaded = await ctx.deps.loadPage(page).catch(() => null)
      if (loaded && String(loaded.text || '').trim().length >= 40) picked.set(page, loaded)
    }
  } else {
    await collect(1, 3)
    if (source.contentsPage && !picked.has(source.contentsPage)) {
      const contents = await ctx.deps.loadPage(source.contentsPage).catch(() => null)
      if (contents) picked.set(source.contentsPage, contents)
    }
  }
  const pages = [...picked.values()].sort((a, b) => a.pageNumber - b.pageNumber)
  if (!pages.length) return build({ text: noReadable(source), intent: 'lookup', modelCalls: ctx.calls() })
  const pagesText = pages.map((page) => `[p. ${page.pageNumber}]\n${clip(page.text, ctx.limits.pageChars)}`).join('\n\n')
  const label = pages.length === 1 ? `p. ${pages[0].pageNumber}` : `pp. ${pages[0].pageNumber}–${pages[pages.length - 1].pageNumber}`
  ctx.deps.emit({ type: 'read', phase: 'reading', message: `Reading ${label}`, page: pages[0].pageNumber })
  ctx.deps.emit({ type: 'write', phase: 'writing', message: 'Writing the answer', processed: 0, total: 1 })
  ctx.stage = 'answer'
  const raw = await ctx.call({
    system: 'You are Locy, a study companion. You answer one specific question from a book for a student, briefly and only from the pages you are given.',
    user: lookupPrompt({ student: turn.message, pagesText }),
    maxTokens: 400,
    temperature: 0.2,
  })
  const text = stripInvalidCitations(closeTruncatedCitations(String(raw ?? '')), new Set(pages.map((page) => page.pageNumber))).trim()
  return build({
    text: text || noReadable(source),
    intent: 'lookup',
    modelCalls: ctx.calls(),
    pages: pages.map((page) => page.pageNumber),
  })
}

async function evidenceCoversSubject(turn: StudentTurn, evidenceText: string, ctx: Context): Promise<boolean> {
  ctx.stage = 'evidence'
  const gateSystem = 'You check whether book pages are about the same SUBJECT the student asked about. Write exactly three short lines: "Asked: <the subject, in English>", "Evidence: <what these pages are actually about, in English>", "Answer: yes" only when the evidence pages actually TEACH or EXPLAIN the asked subject itself (what it is, how it works, who it is), otherwise "Answer: no". A page that merely mentions one word from the question while explaining something else is "Answer: no" — for example, Asked: how a steam engine works / Evidence: a time traveller at a dinner party expounding four-dimensional geometry -> no, the pages do not teach how steam engines work.'
  const votes: Array<boolean | null> = []
  for (const temperature of [0.2, 0.6, 1.0]) {
    try {
      const reply = await ctx.call({
        system: gateSystem,
        user: `Student asked: ${String(turn.message || '').slice(0, 400)}\nEvidence:\n${evidenceText}`,
        maxTokens: 200,
        temperature,
      })
      votes.push(parseYesNo(reply))
    } catch (error) {
      if (ctx.deps.isCancelled()) throw error
      votes.push(null)
    }
  }
  return votes.filter((vote) => vote === false).length < 2
}

function clarifyText(source: BookSource, map: BookMap): string {
  const titles = map.ranges
    .filter((range) => (range.level ?? 0) !== 1)
    .map((range) => range.title)
    .filter(Boolean)
    .slice(0, 8)
  const list = titles.length ? ` "${source.name}" has: ${titles.join(', ')}.` : ` I could not match that to "${source.name}".`
  return `Sorry, what do you mean? I did not understand that.${list} Tell me a unit, a lesson, a page or a topic and I will go straight to it.`
}

async function retryThenClarify(
  turn: StudentTurn,
  source: BookSource,
  map: BookMap,
  thought: Thought,
  ctx: Context,
): Promise<TurnResult> {
  const lowCtx: Context = { ...ctx, limits: { ...ctx.limits, maxSteps: Math.min(3, ctx.limits.maxSteps || 3) } }
  const evidence = await gatherByTools(turn, source, map, lowCtx).catch(() => [])
  if (evidence.length) return await explainFromPages(turn, source, map, thought, evidence, '', ctx)
  return build({ text: clarifyText(source, map), intent: thought.intent, modelCalls: ctx.calls(), plan: thought.plan })
}

async function explainWithTools(
  turn: StudentTurn,
  source: BookSource,
  map: BookMap,
  thought: Thought,
  ctx: Context,
): Promise<TurnResult> {
  const evidence = await gatherByTools(turn, source, map, ctx)
  if (!evidence.length) {
    return build({ text: notThere(source), intent: thought.intent, modelCalls: ctx.calls(), notInBook: true, plan: thought.plan })
  }
  const gateText = [
    ...evidence.slice(0, 2).map((page) => `p. ${page.pageNumber}: ${String(page.text || '').replace(/\s+/g, ' ').trim().slice(0, 700)}`),
    ...evidence.slice(2, 5).map((page) => `p. ${page.pageNumber}: ${String(page.text || '').replace(/\s+/g, ' ').trim().slice(0, 200)}`),
  ].join('\n')
  if (!(await evidenceCoversSubject(turn, gateText, ctx))) {
    return build({ text: notThere(source), intent: thought.intent, modelCalls: ctx.calls(), notInBook: true, plan: thought.plan })
  }
  return await explainFromPages(turn, source, map, thought, evidence, '', ctx)
}

async function gatherByTools(
  turn: StudentTurn,
  source: BookSource,
  map: BookMap,
  ctx: Context,
): Promise<BookPage[]> {
  ctx.stage = 'tools'
  const { call, deps, limits } = ctx
  const evidence = new Map<number, BookPage>()
  let findings = ''
  const pageLines = (page: BookPage | null) => String(page?.text || '')
    .split(/\r?\n/).map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean)
  const scanPages = async (start: number, end: number, maxPages = 180): Promise<BookPage[]> => {
    const out: BookPage[] = []
    const last = Math.min(end, start + maxPages - 1)
    for (let p = start; p <= last; p += 1) {
      if (deps.isCancelled()) throw new CancelledError()
      const page = await deps.loadPage(p).catch(() => null)
      if (page) out.push(page)
    }
    return out
  }
  const searchHitPages = async (query: string, cap = 8): Promise<BookPage[]> => {
    let hits: number[] = []
    try { hits = (await deps.search(query)) || [] } catch { hits = [] }
    const wanted = [...new Set(hits.filter((page) => Number.isFinite(page) && page >= 1 && page <= source.pageCount))].slice(0, cap).sort((a, b) => a - b)
    const pages: BookPage[] = []
    for (const p of wanted) { const page = await deps.loadPage(p).catch(() => null); if (page) pages.push(page) }
    return pages
  }
  const stepCap = Math.max(1, Math.min(10, limits.maxSteps || 10))
  let previousLine = ''
  let repeatCount = 0
  for (let step = 0; step < stepCap; step += 1) {
    if (deps.isCancelled()) throw new CancelledError()
    let raw = ''
    try {
      raw = await call({
        system: 'You are Locy. You answer a student from their book using tools. Reply with one tool line only.',
        user: toolsPrompt({ turn, map, findings, readPages: [...evidence.keys()] }),
        maxTokens: 60,
        temperature: 0,
      })
    } catch (error) {
      if (deps.isCancelled()) throw error
      if (evidence.size) break
      throw error
    }
    const decision = parseNext(raw)
    if (decision.kind !== 'done') {
      const line = raw.trim().toLowerCase()
      repeatCount = line && line === previousLine ? repeatCount + 1 : 0
      previousLine = line
      if (repeatCount >= 2) break
      if (repeatCount === 1) findings = `${findings}\nYou already sent that exact line. Its result is above${evidence.size ? '' : ' (no pages read yet)'}. Use a different tool or DONE.`.slice(-12000)
    }
    if (decision.kind === 'done') {
      if (evidence.size) break
      if (step === 0 && !findings) { findings = '(Your last reply was not a usable tool line. Reply with one tool line: FIND, READ, CONTENTS, OUTLINE, HEADINGS, SNIPPETS, EXERCISES, or DONE.)'; continue }
      break
    }
    if (decision.kind === 'search') {
      let hits: number[] = []
      try { hits = (await deps.search(decision.query)) || [] } catch { hits = [] }
      const wanted = [...new Set(hits.filter((page) => Number.isFinite(page) && page >= 1 && page <= source.pageCount))].slice(0, 6).sort((a, b) => a - b)
      const lines: string[] = []
      for (const pageNumber of wanted) {
        const page = await deps.loadPage(pageNumber).catch(() => null)
        if (page) evidence.set(page.pageNumber, page)
        const opening = String(page?.text || '').replace(/\s+/g, ' ').trim().slice(0, 110)
        if (opening) lines.push(`- p. ${pageNumber}: ${opening}`)
      }
      findings = `${findings}\nFIND "${decision.query}":\n${lines.length ? lines.join('\n') : 'no matches'}`.slice(-12000)
      deps.emit({ type: 'read', phase: 'reading', message: `Searched for "${clip(decision.query, 40)}"`, processed: evidence.size, total: 0 })
      continue
    }
    if (decision.kind === 'contents') {
      const text = map.ranges?.length
        ? map.ranges.map((range) => `- ${range.title} (pp. ${range.startPage}–${range.endPage})`).join('\n')
        : map.text
      findings = `${findings}\nCONTENTS:\n${clip(text, 3000)}`.slice(-12000)
      deps.emit({ type: 'read', phase: 'reading', message: 'Opened the contents', processed: evidence.size, total: 0 })
      continue
    }
    if (decision.kind === 'outline') {
      const start = clampPage(decision.start, source.pageCount)
      if (start === null) { findings = `${findings}\nThat range is outside this book.`.slice(-12000); continue }
      const end = Math.min(source.pageCount, Math.max(start, decision.end))
      const overlapping = (map.ranges || []).filter((range) => range.startPage <= end && range.endPage >= start)
      const lessons = end - start + 1 <= 260
        ? await scanUnitLessons(source, deps, { start, end, title: '', label: '' }).catch(() => [] as SourceRange[])
        : []
      const lines = [
        ...overlapping.map((range) => `- ${range.title} (pp. ${range.startPage}–${range.endPage})`),
        ...lessons.map((range) => `- ${range.title} (pp. ${range.startPage}–${range.endPage})`),
      ]
      findings = `${findings}\nOUTLINE pp. ${start}–${end}:\n${lines.length ? [...new Set(lines)].join('\n') : 'no lesson headings found there'}`.slice(-12000)
      deps.emit({ type: 'read', phase: 'reading', message: `Outlined pp. ${start}–${end}`, processed: evidence.size, total: 0 })
      continue
    }
    if (decision.kind === 'headings') {
      const scanned = await scanForSection(source, deps, decision.query).catch(() => null)
      let detail = 'no printed heading found for that name'
      if (scanned) {
        const heads: string[] = []
        for (let p = scanned.start; p <= Math.min(source.pageCount, scanned.start + 2) && heads.length < 6; p += 1) {
          const page = await deps.loadPage(p).catch(() => null)
          for (const line of String(page?.text || '').split(/\r?\n/).map((value) => value.replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 6)) {
            if (line.length < 120) heads.push(`- p. ${p}: ${line}`)
            if (heads.length >= 6) break
          }
        }
        detail = `Found: ${scanned.title} (pp. ${scanned.start}–${scanned.end})${heads.length ? `\n${heads.join('\n')}` : ''}`
      }
      findings = `${findings}\nHEADINGS "${decision.query}":\n${detail}`.slice(-12000)
      deps.emit({ type: 'read', phase: 'reading', message: `Looked up heading "${clip(decision.query, 40)}"`, processed: evidence.size, total: 0 })
      continue
    }
    if (decision.kind === 'snippets') {
      let hits: number[] = []
      try { hits = (await deps.search(decision.query)) || [] } catch { hits = [] }
      const wanted = [...new Set(hits.filter((page) => Number.isFinite(page) && page >= 1 && page <= source.pageCount))].sort((a, b) => a - b).slice(0, 8)
      const tokens = normaliseName(decision.query).split(' ').filter((token) => token.length >= 3)
      const lines: string[] = []
      for (const pageNumber of wanted) {
        const page = await deps.loadPage(pageNumber).catch(() => null)
        const pageLines = String(page?.text || '').split(/\r?\n/).map((value) => value.replace(/\s+/g, ' ').trim()).filter(Boolean)
        const hitsOnPage = pageLines.filter((line) => tokens.some((token) => normaliseName(line).includes(token))).slice(0, 3)
        for (const line of hitsOnPage) lines.push(`- p. ${pageNumber}: ${clip(line, 180)}`)
        if (lines.length >= 24) break
      }
      findings = `${findings}\nSNIPPETS "${decision.query}":\n${lines.length ? lines.join('\n') : 'no matching lines'}`.slice(-12000)
      deps.emit({ type: 'read', phase: 'reading', message: `Found snippets for "${clip(decision.query, 40)}"`, processed: evidence.size, total: 0 })
      continue
    }
    if (decision.kind === 'exercises') {
      const start = clampPage(decision.start ?? 1, source.pageCount) ?? 1
      const end = Math.min(source.pageCount, Math.max(start, decision.end ?? source.pageCount))
      if (end - start + 1 > 180) {
        findings = `${findings}\nEXERCISES: range too large — use OUTLINE first, then EXERCISES on one unit.`.slice(-12000)
        continue
      }
      const pagesFound: number[] = []
      for (let p = start; p <= end; p += 1) {
        const page = await deps.loadPage(p).catch(() => null)
        if (page && looksLikeExercisePage(String(page.text || ''))) pagesFound.push(p)
        if (pagesFound.length >= 40) break
      }
      findings = `${findings}\nEXERCISES pp. ${start}–${end}:\n${pagesFound.length ? pagesFound.map((p) => `p. ${p}`).join(', ') : 'no exercise pages found there'}`.slice(-12000)
      deps.emit({ type: 'read', phase: 'reading', message: `Listed exercise pages in pp. ${start}–${end}`, processed: evidence.size, total: 0 })
      continue
    }
    if (decision.kind === 'calculate') {
      let expr = decision.expression
        .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) & 0x0f))
        .replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-')
      expr = expr.replace(/(\d),(?=\d{3}(?!\d))/g, '$1')
      expr = expr.replace(/(\d),(\d{1,2})(?!\d)/g, '$1.$2').trim()
      let answer = 'could not compute that'
      const validation = expr.replace(/\d+(?:\.\d+)?[eE][+-]?\d+/g, '0')
      if (/^[+\-(]?[0-9][0-9+\-*/().\s]*$/.test(validation) && expr.length <= 80) {
        try {
          const value = Function(`return (${expr})`)() as unknown
          if (typeof value === 'number' && Number.isFinite(value)) answer = String(Math.round(value * 10000) / 10000)
        } catch { answer = 'could not compute that' }
      }
      findings = `${findings}\nCALCULATE "${decision.expression}" = ${answer}`.slice(-12000)
      deps.emit({ type: 'read', phase: 'reading', message: `Calculated ${clip(decision.expression, 40)}`, processed: evidence.size, total: 0 })
      continue
    }
    if (decision.kind === 'glossary' || decision.kind === 'examples') {
      const pages = await searchHitPages(decision.query)
      const tokens = normaliseName(decision.query).split(' ').filter((token) => token.length >= 3)
      const definition = /\b(is|means|mean|defined|definition|refers to)\b|يُعرف|تعريف|هو|هي/i
      const lines: string[] = []
      for (const page of pages) {
        const candidates = pageLines(page).filter((line) => tokens.some((token) => normaliseName(line).includes(token)))
        const chosen = decision.kind === 'glossary'
          ? (candidates.filter((line) => definition.test(line)).slice(0, 2).length ? candidates.filter((line) => definition.test(line)).slice(0, 2) : candidates.slice(0, 1))
          : candidates.filter((line) => /\d/.test(line) || /example|for example|مثال/i.test(line)).slice(0, 3)
        for (const line of chosen) lines.push(`- p. ${page.pageNumber}: ${clip(line, 180)}`)
        if (lines.length >= 24) break
      }
      const label = decision.kind === 'glossary' ? 'GLOSSARY' : 'EXAMPLES'
      findings = `${findings}\n${label} "${decision.query}":\n${lines.length ? lines.join('\n') : 'no matching lines'}`.slice(-12000)
      deps.emit({ type: 'read', phase: 'reading', message: `Found ${decision.kind} for "${clip(decision.query, 40)}"`, processed: evidence.size, total: 0 })
      continue
    }
    if (decision.kind === 'formulas' || decision.kind === 'quiz' || decision.kind === 'summary') {
      const start = clampPage(decision.start, source.pageCount) ?? 1
      const end = Math.min(source.pageCount, Math.max(start, decision.end))
      const pages = await scanPages(start, end)
      const lines: string[] = []
      for (const page of pages) {
        const pageLinesAll = pageLines(page)
        if (decision.kind === 'formulas') {
          for (const line of pageLinesAll.filter((value) => /[A-Za-z]\s*=\s*\S/.test(value) || /\b(formula|law)\b.*=/i.test(value)).slice(0, 3)) {
            lines.push(`- p. ${page.pageNumber}: ${clip(line, 180)}`)
          }
        } else if (decision.kind === 'quiz') {
          for (const line of pageLinesAll.filter((value) => /\?\s*$/.test(value) || /\b(choose|correct|true|false|complete|match|calculate|find)\b/i.test(value) || /^\(?[a-d]\)\s/i.test(value)).slice(0, 3)) {
            lines.push(`- p. ${page.pageNumber}: ${clip(line, 180)}`)
          }
        } else {
          const heading = pageLinesAll.find((value) => value.length >= 4 && value.length < 90)
          const firstSentence = pageLinesAll.find((value) => value.length >= 40)
          if (heading) lines.push(`- p. ${page.pageNumber} heading: ${clip(heading, 110)}`)
          if (firstSentence && firstSentence !== heading) lines.push(`- p. ${page.pageNumber}: ${clip(firstSentence, 180)}`)
        }
        if (lines.length >= 40) break
      }
      const label = decision.kind.toUpperCase()
      findings = `${findings}\n${label} pp. ${start}–${end}:\n${lines.length ? lines.join('\n') : 'nothing found there'}`.slice(-12000)
      deps.emit({ type: 'read', phase: 'reading', message: `${label} pp. ${start}–${end}`, processed: evidence.size, total: 0 })
      continue
    }
    if (decision.kind === 'next' || decision.kind === 'prev') {
      const anchor = clampPage(decision.page, source.pageCount)
      if (anchor === null) { findings = `${findings}\nThat page is outside this book.`.slice(-12000); continue }
      const start = decision.kind === 'next' ? anchor : Math.max(1, anchor - 4)
      const end = decision.kind === 'next' ? Math.min(source.pageCount, anchor + 4) : anchor
      const pages = await loadRange(start, end, deps, limits)
      for (const page of pages) evidence.set(page.pageNumber, page)
      const shown = pages.map((page) => `[p. ${page.pageNumber}]\n${clip(page.text, 700)}`).join('\n\n')
      findings = `${findings}\n${decision.kind.toUpperCase()} p. ${anchor} — READ pp. ${start}–${end}:\n${shown || 'no readable text there'}`.slice(-12000)
      deps.emit({ type: 'read', phase: 'reading', message: `Reading pp. ${start}–${end}`, processed: evidence.size, total: 0 })
      if (evidence.size * limits.pageChars >= 12000) break
      continue
    }
    if (decision.kind === 'compare') {
      const clampRange = (a: number, b: number) => {
        const s = clampPage(a, source.pageCount) ?? 1
        return { start: s, end: Math.min(source.pageCount, Math.max(s, Math.min(b, s + 29))) }
      }
      const left = clampRange(decision.aStart, decision.aEnd)
      const right = clampRange(decision.bStart, decision.bEnd)
      const parts: string[] = []
      for (const [name, range] of [['A', left], ['B', right]] as const) {
        const pages = await loadRange(range.start, range.end, deps, limits)
        for (const page of pages) evidence.set(page.pageNumber, page)
        const shown = pages.map((page) => `[p. ${page.pageNumber}]\n${clip(page.text, 550)}`).join('\n\n')
        parts.push(`${name} pp. ${range.start}–${range.end}:\n${shown || 'no readable text there'}`)
      }
      findings = `${findings}\nCOMPARE:\n${parts.join('\n\n')}`.slice(-12000)
      deps.emit({ type: 'read', phase: 'reading', message: 'Compared two ranges', processed: evidence.size, total: 0 })
      if (evidence.size * limits.pageChars >= 12000) break
      continue
    }
    const start = clampPage(decision.start, source.pageCount)
    if (start === null) { findings = `${findings}\nThat page is outside this book.`.slice(-12000); continue }
    const end = Math.min(source.pageCount, Math.max(start, decision.end))
    const pages = await loadRange(start, end, deps, limits)
    for (const page of pages) evidence.set(page.pageNumber, page)
    const shown = pages.map((page) => `[p. ${page.pageNumber}]\n${clip(page.text, 900)}`).join('\n\n')
    const loadedLabel = pages.length ? `pp. ${pages[0].pageNumber}–${pages[pages.length - 1].pageNumber}` : `pp. ${start}–${end}`
    findings = `${findings}\nREAD ${loadedLabel}:\n${shown || 'no readable text there'}`.slice(-12000)
    deps.emit({ type: 'read', phase: 'reading', message: `Reading pp. ${start}–${end}`, processed: evidence.size, total: 0 })
    if (evidence.size * limits.pageChars >= 12000) break
  }
  const sorted = [...evidence.values()].sort((a, b) => a.pageNumber - b.pageNumber)
  const MAX_EVIDENCE_PAGES = 24
  if (sorted.length <= MAX_EVIDENCE_PAGES) return sorted
  const picked: BookPage[] = []
  const seenPages = new Set<number>()
  for (let i = 0; i < MAX_EVIDENCE_PAGES; i += 1) {
    const page = sorted[Math.round((i * (sorted.length - 1)) / (MAX_EVIDENCE_PAGES - 1))]
    if (page && !seenPages.has(page.pageNumber)) { seenPages.add(page.pageNumber); picked.push(page) }
  }
  return picked.sort((a, b) => a.pageNumber - b.pageNumber)
}

function quizCount(message: string): number {
  const text = String(message || '').replace(/[٠-٩۰-۹]/g, (d) => String(d.charCodeAt(0) & 0x0f))
  const hit = /(\d{1,2})\s*(?:أسئلة|اسئلة|سؤالاً|سؤال|questions?|أسئله)/i.exec(text)
    || /(?:questions?|أسئلة|اسئلة)\s*[:#-]?(\d{1,2})/i.exec(text)
  const n = hit ? Number(hit[1]) : NaN
  return Number.isFinite(n) ? Math.min(15, Math.max(3, n)) : 8
}

async function quizBook(
  turn: StudentTurn,
  source: BookSource,
  map: BookMap,
  thought: Thought,
  window: Window | null,
  ctx: Context,
): Promise<TurnResult> {
  const pages = await promptPages(source, map, window, turn, ctx)
  if (!pages.pages.length) return build({ text: noReadable(source), intent: thought.intent, modelCalls: ctx.calls(), plan: thought.plan })
  if (!(await evidenceCoversSubject(turn, pages.text.slice(0, 3500), ctx))) {
    return build({ text: notThere(source), intent: thought.intent, modelCalls: ctx.calls(), notInBook: true, plan: thought.plan })
  }
  ctx.deps.emit({ type: 'read', phase: 'reading', message: `Reading pp. ${pages.pages[0]}–${pages.pages[pages.pages.length - 1]}`, page: pages.pages[0] })
  ctx.deps.emit({ type: 'write', phase: 'writing', message: 'Writing the quiz', processed: 0, total: 1 })
  ctx.stage = 'quiz'
  const text = await ctx.call({
    system: 'You are Locy, a study companion. You write exam-style questions about the book, from the pages you are given.',
    user: quizPrompt({ book: source.name, student: turn.message, plan: thought.plan || thought.wants, pagesText: pages.text, count: quizCount(turn.message) }),
    maxTokens: 1600,
    temperature: 0.4,
  })
  const cleaned = stripInvalidCitations(closeTruncatedCitations(fixArithmetic(String(text ?? ''))), new Set(pages.pages))
  return build({ text: cleaned.trim(), intent: thought.intent, modelCalls: ctx.calls(), pages: pages.pages, plan: thought.plan })
}

async function solveBook(
  turn: StudentTurn,
  source: BookSource,
  map: BookMap,
  thought: Thought,
  window: Window | null,
  ctx: Context,
): Promise<TurnResult> {
  const pages = await promptPages(source, map, window, turn, ctx)
  if (!pages.pages.length) return build({ text: noReadable(source), intent: thought.intent, modelCalls: ctx.calls(), plan: thought.plan })
  if (!(await evidenceCoversSubject(turn, pages.text.slice(0, 3500), ctx))) {
    return build({ text: notThere(source), intent: thought.intent, modelCalls: ctx.calls(), notInBook: true, plan: thought.plan })
  }
  ctx.deps.emit({ type: 'read', phase: 'reading', message: `Reading pp. ${pages.pages[0]}–${pages.pages[pages.pages.length - 1]}`, page: pages.pages[0] })
  ctx.deps.emit({ type: 'write', phase: 'writing', message: 'Solving the questions', processed: 0, total: 1 })
  ctx.stage = 'solve'
  const text = await ctx.call({
    system: 'You are Locy. You answer the book\'s own questions from the pages you are given, one by one.',
    user: solvePrompt({ book: source.name, student: turn.message, pagesText: pages.text }),
    maxTokens: 900,
    temperature: 0.2,
  })
  const cleaned = stripInvalidCitations(closeTruncatedCitations(fixArithmetic(String(text ?? ''))), new Set(pages.pages))
  return build({ text: cleaned.trim(), intent: thought.intent, modelCalls: ctx.calls(), pages: pages.pages, plan: thought.plan })
}

async function promptPages(
  source: BookSource,
  map: BookMap,
  window: Window | null,
  turn: StudentTurn,
  ctx: Context,
): Promise<{ text: string; pages: number[] }> {
  let pages: BookPage[]
  if (window && spanOf(window) <= DIRECT_EXPLAIN_MAX_PAGES) {
    pages = await loadRange(window.start, window.end, ctx.deps, ctx.limits)
  } else if (window) {
    const starts = new Set<number>([window.start])
    for (const range of map.ranges) {
      if (range.startPage > window.start && range.startPage <= window.end) starts.add(range.startPage)
    }
    if (starts.size === 1) {
      starts.add(window.start + Math.floor(spanOf(window) / 2))
      starts.add(Math.max(window.start, window.end - 2))
    }
    pages = []
    const seen = new Set<number>()
    const sortedStarts = [...starts].sort((a, b) => a - b)
    const sampled = sortedStarts.length <= 6
      ? sortedStarts
      : [...new Set(Array.from({ length: 6 }, (_, i) => sortedStarts[Math.round((i * (sortedStarts.length - 1)) / 5)]))].sort((a, b) => a - b)
    for (const start of sampled) {
      const chunk = await loadRange(start, Math.min(window.end, start + 1), ctx.deps, ctx.limits)
      for (const page of chunk) if (!seen.has(page.pageNumber)) { seen.add(page.pageNumber); pages.push(page) }
      if (pages.length >= DIRECT_EXPLAIN_MAX_PAGES) break
    }
    pages.sort((a, b) => a.pageNumber - b.pageNumber)
  } else {
    pages = await gatherByTools(turn, source, map, ctx)
  }
  return {
    text: pages.map((page) => `[p. ${page.pageNumber}]\n${clip(page.text, ctx.limits.pageChars)}`).join('\n\n'),
    pages: pages.map((page) => page.pageNumber),
  }
}

async function smallTalk(turn: StudentTurn, ctx: Context): Promise<string> {
  ctx.stage = 'smalltalk'
  const request = {
    system: 'You are Locy, a warm study companion. Reply to the student the way a person would.',
    user: [
      turn.history.length ? `Earlier turns:\n${briefHistory(turn)}` : '',
      `The student said: ${turn.message}`,
      'Reply briefly, in their language, to the LATEST message only. If it is a greeting or check-in, just greet back briefly — do not continue earlier book topics, summarise the book, or talk about workers/factories from earlier words.',
    ].filter(Boolean).join('\n\n'),
    maxTokens: 160,
    temperature: 0.5,
  }
  const text = String(await ctx.call(request) ?? '').trim()
  if (/the student (says|said)|i need to respond|reply briefly/i.test(text) && !ctx.deps.isCancelled()) {
    const retry = String(await ctx.call({
      ...request,
      temperature: 0.7,
      user: `${request.user}\n\nWrite only your reply to the student — do not describe these instructions.`,
    }) ?? '').trim()
    if (retry && !/the student (says|said)|i need to respond|reply briefly/i.test(retry)) return retry
    return retry || 'Here whenever you need me.'
  }
  return text || 'Here whenever you need me.'
}

interface Context {
  call: (request: Parameters<HarnessDeps['complete']>[0]) => Promise<string>
  deps: HarnessDeps
  limits: HarnessLimits
  calls(): number
  stage: string
}

function clampPage(page: number, pageCount: number): number | null {
  const n = Math.floor(Number(page))
  if (!Number.isFinite(n) || n < 1 || n > pageCount) return null
  return n
}

async function extractExplicitPages(turn: StudentTurn, ctx: Context, pageCount: number): Promise<Window | null> {
  ctx.stage = 'pages'
  try {
    const reply = String(await ctx.call({
      system: 'You extract page numbers a student explicitly typed in their message. Reply with ONE JSON object only: {"start":<number|null>,"end":<number|null>}. Copy the numbers exactly as typed, converting Arabic-Indic digits to Western digits. No typed page number -> {"start":null,"end":null}. Never guess pages from a topic, unit, or lesson name.',
      user: `Student: ${turn.message}`,
      maxTokens: 40,
      temperature: 0,
    }) || '')
    const jsonMatch = /\{[^}]*\}/.exec(reply)
    if (!jsonMatch) return null
    const parsed = JSON.parse(jsonMatch[0]) as { start?: unknown; end?: unknown }
    const startRaw = Number(parsed.start)
    if (!Number.isFinite(startRaw) || startRaw < 1 || startRaw > pageCount) return null
    const start = Math.floor(startRaw)
    const latin = String(turn.message || '').replace(/[٠-٩۰-۹]/g, (d) => String(d.charCodeAt(0) & 0x0f))
    const standalone = new Set<number>()
    for (const match of latin.matchAll(/(?:^|[^A-Za-z0-9])(\d{1,4})(?![A-Za-z0-9])/g)) {
      const index = (match.index ?? 0) + match[0].length - match[1].length
      const before = latin.slice(Math.max(0, index - 14), index)
      const after = latin.slice(index + match[1].length, index + match[1].length + 14)
      if (/(?:unit|lesson|chapter|part|الوحدة|وحدة|الدرس|درس|الفصل|فصل)\s*$/i.test(before)) continue
      if (/^\s*(?:unit|lesson|chapter|part|الوحدة|وحدة|الدرس|درس|الفصل|فصل)/i.test(after)) continue
      standalone.add(Number(match[1]))
    }
    if (!standalone.has(start)) return null
    const endRaw = Number(parsed.end)
    const end = Number.isFinite(endRaw) && endRaw >= 1 && standalone.has(Math.floor(endRaw))
      ? Math.min(pageCount, Math.max(start, Math.floor(endRaw)))
      : start
    return { start, end, title: '', label: end > start ? `pages ${start}–${end}` : `page ${start}` }
  } catch (error) {
    if (ctx.deps.isCancelled()) throw error
    return null
  }
}

function explicitWindow(message: string, pageCount: number): Window | null {
  const text = String(message || '').replace(/[٠-٩۰-۹]/g, (d) => String(d.charCodeAt(0) & 0x0f))
  const range = /(?:pages?|\bpp\.?|\bp\.|صفحة|صفحات|الصفحة|الصفحات)\s*(?:from\s+|من\s+)?\s*(?:رقم\s*)?(\d{1,4})\s*(?:-|–|to|إلى|الي)\s*(\d{1,4})/i.exec(text)
  if (range) {
    const startRaw = Number(range[1])
    const endRaw = Number(range[2])
    if (startRaw >= 1 && startRaw <= pageCount && endRaw >= 1) {
      const start = Math.min(startRaw, Math.min(endRaw, pageCount))
      const end = Math.max(start, Math.min(endRaw, pageCount))
      return { start, end, title: '', label: `pages ${start}–${end}` }
    }
  }
  const page = /(?:\bpages?\s*|\bpp\.?\s*|\bp\.\s*|صفحة\s*(?:رقم\s*)?|صفحات\s*(?:رقم\s*)?|الصفحة\s*(?:رقم\s*)?)(?:from\s+|من\s+)?([0-9]{1,4})\b/i.exec(text)
  if (page) {
    const n = clampPage(Number(page[1]), pageCount)
    if (n !== null) return { start: n, end: n, title: '', label: `page ${n}` }
  }
  return null
}

function normaliseName(value: string): string {
  return String(value ?? '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) & 0x0f))
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/([a-z])\1{2,}/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}
