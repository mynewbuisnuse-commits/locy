// LOCY - this app was made by Abalayla (Ammar)

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value))
}

export function makeTool(spec) {
  return { aliases: [], label: () => spec.name, key: (args) => `${spec.name}:${JSON.stringify(args)}`, ...spec }
}

export function toolPrompt(tools) {
  return tools.map((tool) => tool.usage).join('\n\n')
}

const FIELD_NAMES = ['query', 'q', 'pages', 'page', 'start', 'end', 'chapter', 'title', 'answer', 'text']

function stripFences(text) {
  return String(text || '').replace(/```(?:json|text)?\s*([\s\S]*?)```/gi, '$1').trim()
}

function fromJson(body) {
  const match = /\{[\s\S]*\}/.exec(body)
  if (!match) return null
  try {
    const obj = JSON.parse(match[0])
    const name = obj.action || obj.tool || obj.name
    if (!name) return null
    const args = obj.args || obj.arguments || obj.input || obj.parameters || {}
    return { name: String(name), fields: { ...obj, ...args } }
  } catch {
    return null
  }
}

function fromLines(body) {
  const head = /(?:ACTION|TOOL)\s*[:=]\s*([A-Za-z_]+)/i.exec(body)
  if (!head) {
    const call = /\b([A-Za-z_]+)\s*\(\s*["']?([^)"']*)["']?\s*\)/.exec(body)
    if (!call) return null
    return { name: call[1], fields: { query: call[2], pages: call[2], chapter: call[2] } }
  }
  const fields = {}
  const afterHead = body.slice(head.index + head[0].length)
  const answer = /(?:^|\n)\s*(?:ANSWER|FINAL|الإجابة)\s*[:=]\s*([\s\S]+)/i.exec(afterHead)
  if (answer) fields.answer = answer[1].trim()
  const before = answer ? afterHead.slice(0, answer.index) : afterHead
  for (const name of FIELD_NAMES) {
    const m = new RegExp(`(?:^|\\n)\\s*${name}\\s*[:=]\\s*(.+)`, 'i').exec(before)
    if (m) fields[name] = m[1].trim().replace(/^["'`]|["'`]$/g, '')
  }
  return { name: head[1], fields }
}

export function parseAction(raw, tools) {
  const body = stripFences(raw)
  if (!body) return null
  const parsed = fromJson(body) || fromLines(body)
  if (!parsed) return null
  const name = parsed.name.toLowerCase()
  if (['finish', 'answer', 'final', 'done', 'respond'].includes(name)) {
    const answer = String(parsed.fields.answer || parsed.fields.text || '').trim()
    return answer ? { finish: answer } : null
  }
  const tool = tools.find((item) => item.name === name || item.aliases.includes(name))
  if (!tool) return null
  const args = tool.parse(parsed.fields)
  return args ? { tool, args } : null
}

export class Ledger {
  constructor({ keepFull = 2, maxChars = 4500, perObservation = 1400 } = {}) {
    this.items = []
    this.keepFull = keepFull
    this.maxChars = maxChars
    this.perObservation = perObservation
  }

  add({ label, pages, text }) {
    this.items.push({ label, pages: pages || [], text: String(text || '').slice(0, this.perObservation) })
  }

  get size() {
    return this.items.length
  }

  render() {
    if (!this.items.length) return ''
    const cut = Math.max(0, this.items.length - this.keepFull)
    const folded = this.items.slice(0, cut).map((item, i) => {
      const where = item.pages.length ? ` (pages ${summarizePages(item.pages)})` : ''
      return `- ${i + 1}. ${item.label}${where}`
    })
    const full = this.items.slice(cut).map((item) => `${item.label}:\n${item.text}`)
    const foldHead = folded.length ? 'What I found earlier in the book:\n' : ''
    const build = () => [foldHead ? `${foldHead}${folded.join('\n')}` : '', ...full].filter(Boolean).join('\n\n')
    let out = build()
    while (out.length > this.maxChars && full.length > 1) {
      full.shift()
      out = build()
    }
    return out.slice(-this.maxChars)
  }

  notes() {
    return this.items.map((item) => `[${item.label}]\n${item.text}`).join('\n\n')
  }
}

export function summarizePages(pages) {
  const sorted = Array.from(new Set(pages)).sort((a, b) => a - b)
  const parts = []
  let start = sorted[0]
  let prev = sorted[0]
  for (let i = 1; i <= sorted.length; i += 1) {
    const value = sorted[i]
    if (value === prev + 1) { prev = value; continue }
    if (start !== undefined) parts.push(start === prev ? `${start}` : `${start}-${prev}`)
    start = value
    prev = value
  }
  return parts.join(', ')
}

export async function runReadingLoop(opts) {
  const {
    request, system, history = '', lastAnswer = '', tools, complete, seed = null,
    synthesize, finalize, fallbackNotes = null, emit = () => {}, isCancelled = () => false,
  } = opts
  const maxSteps = clamp(Number(opts.maxSteps) || 7, 3, 12)
  const stallLimit = clamp(Number(opts.stallLimit) || 3, 2, 6)

  const ledger = new Ledger()
  const seenPages = new Set()
  const readPages = new Set()
  const cache = new Map()
  const trace = []
  let steps = 0
  let stalled = 0
  let invalid = 0
  let forced = ''
  let pending = 0

  const progress = (phase, message, extra = {}) => emit({
    type: 'progress',
    phase,
    processed: pending,
    total: pending + readPages.size,
    pagesRead: readPages.size,
    message,
    ...extra,
  })

  async function execute(tool, args, note = '') {
    const key = tool.key(args)
    if (cache.has(key)) {
      ledger.add({ label: `${tool.label(args)} (repeat)`, pages: [], text: 'You already did this and saw the result above. Read a page you have not read, search different words, or finish.' })
      return { repeated: true }
    }
    let result
    try {
      result = await tool.run(args)
    } catch (error) {
      result = { pages: [], text: `The tool failed: ${String(error?.message || error).slice(0, 160)}. Try another tool.` }
    }
    cache.set(key, true)
    const before = seenPages.size
    for (const page of result.pages) {
      seenPages.add(page)
      if (tool.reads) readPages.add(page)
    }
    ledger.add({ label: `${tool.label(args)}${note}`, pages: result.pages, text: result.text })
    trace.push({ action: tool.name, args, pages: result.pages })
    stalled = seenPages.size > before ? 0 : stalled + 1
    return { repeated: false, pages: result.pages }
  }

  progress('thinking', opts.startMessage || 'Looking through the book')

  if (seed) {
    const tool = tools.find((item) => item.name === seed.tool)
    if (tool) {
      steps += 1
      const done = await execute(tool, seed.args, ' (the pages the student named)')
      progress('reading', tool.label(seed.args), { page: done.pages?.[0] })
    }
  }

  const startedAt = Date.now()
  const deadlineMs = opts.deadlineMs || 360000
  while (steps < maxSteps && !isCancelled()) {
    if (Date.now() - startedAt > deadlineMs) break
    steps += 1
    const last = steps >= maxSteps
    const stuck = stalled >= stallLimit
    const mustFinish = last || stuck
    const needsRead = !readPages.size && seenPages.size > 0

    const nudge = mustFinish
      ? 'This is your last step. Reply with ACTION: finish and your answer, using only what you have seen.'
      : needsRead
        ? 'You have only searched so far. Read the most relevant pages before you answer.'
        : 'Reply with one ACTION block.'
    const user = [
      `Student request: ${request}`,
      ledger.size ? `What you have seen so far:\n\n${ledger.render()}` : '',
      !ledger.size && lastAnswer
        ? `Your previous answer (background only — do not repeat it and do not answer any question it ends with):\n${lastAnswer}`
        : '',
      history ? `Earlier turns in this chat (background only — do not reply to these lines and do not write "Student:" or "Lucy:"):\n${history}` : '',
      !ledger.size ? `The student's latest message is the one to answer now: ${request}` : '',
      `Step ${steps} of ${maxSteps}. ${nudge}`,
    ].filter(Boolean).join('\n\n')

    progress('thinking', steps === 1 ? 'Reading the book' : 'Looking at what she found')
    let raw = ''
    try {
      raw = await complete({ system, user, maxTokens: 180, temperature: 0.1 })
    } catch { raw = '' }
    let action = parseAction(raw, tools)
    if (!action) {
      try {
        raw = await complete({
          system,
          user: `${user}\n\nYour previous reply was not a valid ACTION. Reply ONLY in this shape:\nACTION: search\nQUERY: <words>`,
          maxTokens: 90,
          temperature: 0,
        })
      } catch { raw = '' }
      action = parseAction(raw, tools)
    }
    if (!action) {
      invalid += 1
      if (invalid >= 2) break
      continue
    }

    if (action.finish !== undefined) {
      if (!readPages.size && seenPages.size && !mustFinish) {
        const top = Array.from(seenPages)[0]
        const reader = tools.find((item) => item.reads)
        if (reader?.parse({ pages: String(top) })) {
          const args = reader.parse({ pages: String(top) })
          const done = await execute(reader, args, ' (best matching page)')
          progress('reading', reader.label(args), { page: top, pages: done.pages })
          continue
        }
      }
      forced = action.finish
      break
    }

    const { tool, args } = action
    pending = 1
    progress('reading', tool.label(args))
    const done = await execute(tool, args)
    pending = 0
    if (!done.repeated) progress('reading', tool.label(args), { page: done.pages[0], pages: done.pages })
    if (stalled >= stallLimit) {
      steps = Math.max(steps, maxSteps - 1)
    }
  }

  if (isCancelled()) throw new Error('Cancelled.')

  let answer = String(forced || '').trim()
  if (!answer) {
    let notes = ledger.notes()
    if (!notes.trim() && fallbackNotes) {
      const fallback = await fallbackNotes()
      notes = fallback.notes
      for (const page of fallback.pages || []) seenPages.add(page)
    }
    progress('writing', 'Writing it up')
    answer = await synthesize({ notes, seenPages })
  }
  const result = await finalize({ answer, seenPages })
  progress('done', 'Ready')
  return { ...result, steps, trace, readPages: Array.from(readPages).sort((a, b) => a - b) }
}
