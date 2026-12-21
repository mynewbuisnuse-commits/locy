// LOCY - this app was made by Abalayla (Ammar)
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

// prompt pieces copied between the renderer and the main process
const shared = ['PREAMBLE', 'BOOK_VOICE', 'STYLE', 'ENGLISH_ONLY_RULE', 'ARABIC_SCRIPT']

function declaration(source: string, name: string): string {
  const lines = source.split(/\r?\n/)
  const start = lines.findIndex((line) => new RegExp(`^\\s*(?:export\\s+)?const ${name}\\b`).test(line))
  if (start < 0) throw new Error(`missing ${name}`)
  const first = lines[start]
  const out = [first]
  const rest = first.slice(first.indexOf('=') + 1).trim()
  const opener = rest.startsWith('[') ? '[' : rest.startsWith('{') ? '{' : null
  if (opener) {
    for (let i = start + 1; i < lines.length; i += 1) {
      out.push(lines[i])
      if (opener === '[' && /\]\.join\(/.test(lines[i])) break
      if (opener === '{' && lines[i] === '}') break
    }
  }
  return out.join('\n').replace(/^[^=]*=/, '').replace(/\s+/g, ' ').trim()
}

describe('shared prompt copies', () => {
  const ts = readFileSync(path.join(process.cwd(), 'src/lib/answering.ts'), 'utf8')
  const js = readFileSync(path.join(process.cwd(), 'electron/lib/answering.js'), 'utf8')
  for (const name of shared) {
    it(`${name} is the same in both copies`, () => {
      expect(declaration(ts, name)).toBe(declaration(js, name))
    })
  }
})
