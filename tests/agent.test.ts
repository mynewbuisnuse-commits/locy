// LOCY — this app was made by Abalayla (Ammar)
import { describe, expect, it } from 'vitest'
import { makeTool, parseAction, runReadingLoop, Ledger, summarizePages } from '../electron/lib/agent.js'

const pagesOf = (n: number[]) => ({ pages: n, text: n.map((p) => `[p. ${p}] text of page ${p}`).join('\n') })

const tools = () => [
  makeTool({ name: 'search', aliases: ['find'], usage: 'search', parse: (f: any) => (f.query ? { query: f.query } : null), key: (a: any) => `s:${a.query}`, label: (a: any) => `search "${a.query}"`, run: async () => pagesOf([4, 9]) }),
  makeTool({
    name: 'read', aliases: ['open'], reads: true, usage: 'read',
    parse: (f: any) => { const m = /(\d+)/.exec(String(f.pages ?? '')); return m ? { start: Number(m[1]) } : null },
    key: (a: any) => `r:${a.start}`, label: (a: any) => `read p. ${a.start}`, run: async (a: any) => pagesOf([a.start]),
  }),
]

const scripted = (replies: string[]) => {
  let i = 0
  const seen: string[] = []
  return { seen, complete: async ({ user }: { user: string }) => { seen.push(user); return replies[Math.min(i++, replies.length - 1)] } }
}

const run = (replies: string[], extra: Record<string, unknown> = {}) => {
  const model = scripted(replies)
  const events: any[] = []
  const promise = runReadingLoop({
    request: 'what is mitosis', system: 'sys', tools: tools(), complete: model.complete,
    emit: (e: any) => events.push(e),
    synthesize: async () => 'SYNTH (p. 4)',
    finalize: async ({ answer, seenPages }: any) => ({ text: answer, citations: Array.from(seenPages) }),
    ...extra,
  })
  return { promise, model, events }
}

describe('parseAction', () => {
  it('reads the ACTION block, JSON, call style and aliases', () => {
    const t = tools()
    expect(parseAction('ACTION: search\nQUERY: mitosis', t).args).toEqual({ query: 'mitosis' })
    expect(parseAction('```json\n{"tool":"open","args":{"pages":"7"}}\n```', t).args).toEqual({ start: 7 })
    expect(parseAction('search("cell cycle")', t).args).toEqual({ query: 'cell cycle' })
    expect(parseAction('ACTION: finish\nANSWER: It is division.\nMore.', t).finish).toBe('It is division.\nMore.')
    expect(parseAction('I think the answer is cells', t)).toBeNull()
    expect(parseAction('ACTION: search', t)).toBeNull()
  })
})

describe('Ledger', () => {
  it('folds old observations into one line', () => {
    const ledger = new Ledger({ keepFull: 1 })
    ledger.add({ label: 'search "a"', pages: [4, 5, 6, 9], text: 'AAA' })
    ledger.add({ label: 'read p. 4', pages: [4], text: 'BBB' })
    const out = ledger.render()
    expect(out).toContain('search "a" (pages 4-6, 9)')
    expect(out).not.toContain('AAA')
    expect(out).toContain('BBB')
  })
  it('summarizes page lists', () => {
    expect(summarizePages([9, 4, 5, 6, 4])).toBe('4-6, 9')
  })
})

describe('runReadingLoop', () => {
  it('searches, reads, then finishes with the model answer', async () => {
    const { promise } = run(['ACTION: search\nQUERY: mitosis', 'ACTION: read\nPAGES: 4', 'ACTION: finish\nANSWER: Cell division (p. 4)'])
    const result = await promise
    expect(result.text).toBe('Cell division (p. 4)')
    expect(result.readPages).toEqual([4])
    expect(result.trace.length).toBe(2)
  })

  it('reads a page before accepting an answer from snippets alone', async () => {
    const { promise } = run(['ACTION: search\nQUERY: x', 'ACTION: finish\nANSWER: guess', 'ACTION: finish\nANSWER: grounded (p. 4)'])
    const result = await promise
    expect(result.readPages).toEqual([4])
    expect(result.text).toBe('grounded (p. 4)')
  })

  it('does not re-run a repeated call and nudges the model', async () => {
    const { promise, model } = run(['ACTION: search\nQUERY: x', 'ACTION: search\nQUERY: x', 'ACTION: read\nPAGES: 4', 'ACTION: finish\nANSWER: ok (p. 4)'])
    const result = await promise
    expect(result.trace.filter((t: any) => t.action === 'search').length).toBe(1)
    expect(model.seen.some((u) => u.includes('already did this'))).toBe(true)
  })

  it('survives a tool that throws', async () => {
    const t = tools()
    t[0] = makeTool({ ...t[0], run: async () => { throw new Error('disk gone') } })
    const result = await run(['ACTION: search\nQUERY: x', 'ACTION: finish\nANSWER: sorry'], { tools: t }).promise
    expect(result.text).toBe('sorry')
  })

  it('falls back to synthesis when the model never produces a valid action', async () => {
    const result = await run(['blah blah']).promise
    expect(result.text).toBe('SYNTH (p. 4)')
  })

  it('uses retrieval fallback when nothing was read', async () => {
    const result = await run(['nonsense'], { fallbackNotes: async () => ({ notes: 'n', pages: [12] }) }).promise
    expect(result.citations).toEqual([12])
  })

  it('stops at the step limit and synthesizes', async () => {
    const replies = Array.from({ length: 12 }, (_, i) => `ACTION: read\nPAGES: ${i + 1}`)
    const result = await run(replies, { maxSteps: 3 }).promise
    expect(result.steps).toBe(3)
    expect(result.text).toBe('SYNTH (p. 4)')
  })

  it('stops when cancelled', async () => {
    await expect(run(['ACTION: search\nQUERY: x'], { isCancelled: () => true }).promise).rejects.toThrow('Cancelled')
  })

  it('runs a seed read before asking the model', async () => {
    const { promise, model } = run(['ACTION: finish\nANSWER: done (p. 7)'], { seed: { tool: 'read', args: { start: 7 } } })
    const result = await promise
    expect(result.readPages).toEqual([7])
    expect(model.seen[0]).toContain('page 7')
  })
})
