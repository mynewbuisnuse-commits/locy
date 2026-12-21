// LOCY — this app was made by Abalayla (Ammar)
import { describe, expect, it } from 'vitest'
import { budgetFor, compactPrompt, compressText, dedupeBlocks, estimateTokens, maxTokensFor, optimizeBlocks, stripRunningLines, trimHistory, trimToBudget } from '../electron/lib/optimizer.js'

const filler = (n: number, word = 'lorem') => Array.from({ length: n }, (_, i) => `${word} sentence number ${i} talks about nothing useful.`).join(' ')

describe('optimizer', () => {
  it('estimates Arabic as costlier than Latin per character', () => {
    expect(estimateTokens('مرحبا بالعالم كيف حالك')).toBeGreaterThan(estimateTokens('hello world how are you'))
    expect(estimateTokens('')).toBe(0)
  })

  it('compresses noise without touching content', () => {
    const raw = 'The informa-\ntion is   here.\n\n12\n\nChapter .......... 5\n\n\n\nEnd!!!!'
    const out = compressText(raw)
    expect(out).toContain('information is here.')
    expect(out).not.toMatch(/\n12\n/)
    expect(out).not.toMatch(/\n{3,}/)
    expect(out.length).toBeLessThan(raw.length)
  })

  it('strips headers repeated across pages', () => {
    const blocks = [1, 2, 3, 4].map((n) => ({ label: `p. ${n}`, text: `Biology Textbook\nChapter 1\nreal content ${n} goes here\nmore body text for page ${n}\nand even more body text ${n}\nthe last body line ${n}\nPage ${n}\nPublisher 2024` }))
    const out = stripRunningLines(blocks)
    expect(out[0].text).not.toContain('Biology Textbook')
    expect(out[0].text).toContain('real content 1')
  })

  it('drops near-duplicate blocks', () => {
    const a = { text: filler(6) }
    const out = dedupeBlocks([a, { text: filler(6) }, { text: filler(6, 'other') }])
    expect(out).toHaveLength(2)
  })

  it('keeps the sentences that match the query', () => {
    const text = `${filler(30)} Mitochondria produce ATP for the cell. ${filler(30)}`
    const out = trimToBudget(text, { query: 'mitochondria ATP', maxTokens: 60 })
    expect(out).toContain('Mitochondria produce ATP')
    expect(estimateTokens(out)).toBeLessThanOrEqual(80)
  })

  it('shrinks blocks to the budget and keeps labels', () => {
    const blocks = [1, 2, 3].map((n) => ({ label: `Book · p. ${n}`, pageStart: n, pageEnd: n, score: 4 - n, text: `${filler(60, `w${n}`)} Photosynthesis needs light.` }))
    const { blocks: out, stats } = optimizeBlocks(blocks, { query: 'photosynthesis', budgetTokens: 400 })
    expect(out.length).toBeGreaterThan(0)
    expect(out[0].label).toBe('Book · p. 1')
    expect(stats.tokensAfter).toBeLessThan(stats.tokensBefore)
    expect(stats.tokensAfter).toBeLessThanOrEqual(480)
  })

  it('does not cut text that already fits', () => {
    const blocks = [{ label: 'x', pageStart: 1, pageEnd: 1, text: 'A short passage that already fits in the budget easily.' }]
    expect(optimizeBlocks(blocks, { budgetTokens: 800 }).blocks[0].text).toBe(blocks[0].text)
  })

  it('budgets scale with context and cap output', () => {
    expect(budgetFor({ contextTokens: 8192 })).toBeGreaterThan(budgetFor({ contextTokens: 2048 }))
    expect(maxTokensFor('lookup', 4096)).toBeLessThanOrEqual(400)
    expect(maxTokensFor('exam', 1024)).toBeLessThanOrEqual(256)
  })

  it('trims history to the budget and keeps the newest turn', () => {
    const messages = Array.from({ length: 12 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `${i} ${filler(40)}` }))
    const out = trimHistory(messages, { budgetTokens: 200 })
    expect(out.length).toBeLessThan(messages.length)
    expect(out[out.length - 1].content.startsWith('11')).toBe(true)
  })

  it('compacts prompts without rewording', () => {
    expect(compactPrompt('a  \n\n\n\nb')).toBe('a\n\nb')
    expect(compactPrompt('same line repeated here\nsame line repeated here')).toBe('same line repeated here')
  })
})
