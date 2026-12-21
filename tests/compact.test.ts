// LOCY — this app was made by Abalayla (Ammar)
import { describe, expect, it } from 'vitest'
import { compactMessages, buildContinuation, cleanContinuation, ContinuationGate, estimateTokens, promptTokenEstimate, openFence } from '../electron/lib/compact.js'

interface Msg { role: string; content: string }

const chat = (turns: number, size = 400): Msg[] => {
  const out: Msg[] = [{ role: 'system', content: 'You are Locy. Be helpful.' }]
  for (let i = 0; i < turns; i += 1) {
    out.push({ role: 'user', content: `question ${i} ${'x '.repeat(size / 2)}` })
    out.push({ role: 'assistant', content: `answer ${i} ${'y '.repeat(size / 2)}` })
  }
  out.push({ role: 'user', content: 'FINAL QUESTION about the cache bug' })
  return out
}

describe('compactMessages', () => {
  it('leaves a chat that fits untouched', () => {
    const messages = chat(1, 40)
    expect(compactMessages(messages, { contextTokens: 8192, replyTokens: 1024 })).toBe(messages)
  })

  it('fits the window and always keeps the latest question', () => {
    const out = compactMessages(chat(60), { contextTokens: 2048, replyTokens: 700 })
    expect(promptTokenEstimate(out)).toBeLessThanOrEqual(2048 - 700 - 64)
    expect(out[out.length - 1].content).toContain('FINAL QUESTION')
  })

  it('uses one system message and a first non-system turn from the user', () => {
    const out = compactMessages(chat(60), { contextTokens: 2048, replyTokens: 700 })
    expect(out.filter((m: Msg) => m.role === 'system').length).toBe(1)
    expect(out.find((m: Msg) => m.role !== 'system')?.role).toBe('user')
  })

  it('notes are language neutral and tell the model not to mention them', () => {
    const out = compactMessages(chat(60), { contextTokens: 2048, replyTokens: 700 })
    const system = out[0].content
    expect(system).toContain('earlier_conversation_notes')
    expect(system).toContain('Never mention')
    expect(system).toContain('question 0')
    expect(/[\u0600-\u06FF]/.test(system)).toBe(false)
  })

  it('shortens a huge latest message instead of dropping it', () => {
    const messages = [...chat(2), { role: 'user', content: `HEAD ${'z '.repeat(30000)} TAIL` }]
    const out = compactMessages(messages, { contextTokens: 2048, replyTokens: 700 })
    const last = out[out.length - 1].content
    expect(last).toContain('HEAD')
    expect(last).toContain('TAIL')
    expect(promptTokenEstimate(out)).toBeLessThanOrEqual(2048 - 700 - 64)
  })

  it('shortens a book-length message and keeps both its opening and its ending', () => {
    const book = Array.from({ length: 4000 }, (_, i) => `Paragraph ${i + 1}. The expedition crossed the valley before dawn.`).join('\n')
    const messages = [...chat(2), { role: 'user', content: `Summarise this book:\n${book}\nWhat is the main argument?` }]
    const out = compactMessages(messages, { contextTokens: 4096, replyTokens: 1200 })
    const last = out[out.length - 1].content
    expect(last).toContain('Summarise this book')
    expect(last).toContain('Paragraph 1.')
    expect(last).toContain('Paragraph 4000.')
    expect(last).toContain('What is the main argument?')
    expect(promptTokenEstimate(out)).toBeLessThanOrEqual(4096 - 1200 - 64)
  })

  it('fits a book plus a long history without losing the final question', () => {
    const book = Array.from({ length: 4000 }, (_, i) => `الفقرة ${i + 1}. عبرت البعثة الوادي قبل الفجر.`).join('\n')
    const messages = [...chat(60), { role: 'user', content: `${book}\nما هي الفكرة الرئيسية؟` }]
    const out = compactMessages(messages, { contextTokens: 4096, replyTokens: 1200 })
    expect(out[out.length - 1].content).toContain('ما هي الفكرة الرئيسية؟')
    expect(promptTokenEstimate(out)).toBeLessThanOrEqual(4096 - 1200 - 64)
  })

  it('counts Arabic as heavier than Latin text', () => {
    expect(estimateTokens('مرحبا بك في لوسي'.repeat(20))).toBeGreaterThan(estimateTokens('hello there lucy '.repeat(20)) * 0.9)
  })
})

describe('buildContinuation', () => {
  it('keeps the question, the tail of the answer and the instruction', () => {
    const partial = `Here is the answer.\n${'word '.repeat(2000)}and the cache is cleared when`
    const out = buildContinuation(chat(30), partial, { contextTokens: 2048, replyTokens: 700 })
    const rest = out.filter((m: Msg) => m.role !== 'system')
    expect(rest[rest.length - 3].content).toContain('FINAL QUESTION')
    expect(rest[rest.length - 2].role).toBe('assistant')
    expect(rest[rest.length - 2].content.endsWith('cleared when')).toBe(true)
    expect(rest[rest.length - 1].content).toContain('Do not repeat')
    expect(promptTokenEstimate(out)).toBeLessThanOrEqual(2048 - 700 - 64)
  })

  it('tells the model when it is inside a code block', () => {
    const out = buildContinuation(chat(1, 40), 'Sure:\n```python\ndef a():\n    return', { contextTokens: 4096, replyTokens: 700 })
    expect(out[out.length - 1].content).toContain('open python code block')
  })
})

describe('cleanContinuation', () => {
  it('drops a "continuing" preamble', () => {
    expect(cleanContinuation('Sure, continuing from where I stopped:\nthe next step is X.', 'First step is done.\n').text).toBe('the next step is X.')
    expect(cleanContinuation('تمام، هكمل من حيث وقفت:\nالخطوة الجاية.', 'الخطوة الأولى.\n').text).toBe('الخطوة الجاية.')
  })

  it('keeps a normal sentence that merely starts with "Sure"', () => {
    expect(cleanContinuation('Sure enough, the result is 4.', 'Computing it gives').text).toBe('Sure enough, the result is 4.')
  })

  it('removes repeated words at the seam', () => {
    const prior = 'The cache is invalidated when the key changes and the entry expires'
    expect(cleanContinuation('the key changes and the entry expires, then it reloads.', prior).text).toBe(', then it reloads.')
  })

  it('removes a repeat that starts earlier in the tail', () => {
    const prior = 'One. Two sentences are here. Three sentences are right here and now'
    const out = cleanContinuation('Two sentences are here. Three sentences are right here and now, then four.', prior).text
    expect(out).toBe(', then four.')
  })

  it('does not open a second code fence', () => {
    const out = cleanContinuation('```python\n    x = 1\n```', 'Here:\n```python\ndef a():\n').text
    expect(out).toBe('    x = 1\n```')
  })

  it('detects an answer that started over', () => {
    const prior = 'Here is a complete guide to the caching layer and how it works in practice. More text.'
    expect(cleanContinuation('Here is a complete guide to the caching layer and how it works again', prior).restarted).toBe(true)
  })

  it('adds a space after a sentence end', () => {
    expect(cleanContinuation('Next, we test.', 'That is done.').text).toBe(' Next, we test.')
  })
})

describe('ContinuationGate', () => {
  const run = (pieces: string[], prior: string) => {
    const gate = new ContinuationGate(prior)
    let shown = ''
    for (const piece of pieces) shown += gate.push(piece)
    shown += gate.flush()
    return { shown, gate }
  }

  it('hides the preamble across stream pieces and then passes text straight through', () => {
    const body = 'the next step is X. '.repeat(30)
    const pieces = ['Sure', ', continuing', ' from where I stopped:\n', ...body.match(/.{1,17}/g)!]
    const { shown } = run(pieces, 'Done with step one.\n')
    expect(shown.startsWith('the next step is X.')).toBe(true)
    expect(shown).not.toContain('Sure')
  })

  it('shows a short continuation on flush', () => {
    expect(run(['and', ' done.'], 'It is finished').shown).toBe('and done.')
  })

  it('swallows a restarted answer', () => {
    const prior = 'Here is a complete guide to the caching layer and how it works in practice.'
    const { shown, gate } = run(['Here is a complete guide to the caching layer and how it works in practice again. ', 'x'.repeat(400)], prior)
    expect(gate.restarted).toBe(true)
    expect(shown).toBe('')
  })
})

describe('openFence', () => {
  it('knows when a block is open', () => {
    expect(openFence('a\n```js\nx')).toBe('js')
    expect(openFence('a\n```js\nx\n```\n')).toBeNull()
  })
})
