// LOCY — this app was made by Abalayla (Ammar)
import { describe, expect, it } from 'vitest'
import { citationWords, linkCitations, parseCitationHref } from '@/lib/citations'

describe('linkCitations', () => {
  it('links a page citation and carries the sentence words for highlighting', () => {
    const out = linkCitations('The electric current flows through a closed circuit (p. 115).')
    expect(out).toContain('[(p. 115)](locy-page:115?w=')
    expect(parseCitationHref(out.split('](')[1].split(')')[0])?.page).toBe(115)
    expect(parseCitationHref(out.split('](')[1].split(')')[0])?.words).toContain('electric')
    expect(parseCitationHref(out.split('](')[1].split(')')[0])?.words).toContain('circuit')
  })

  it('links the "(page N)" spelling too', () => {
    expect(linkCitations('Stated to avoid plagiarism (page 124).')).toContain('locy-page:124')
  })

  it('links the first page of a range', () => {
    const out = linkCitations('Revised in (pp. 111–145) of the unit.')
    expect(out).toContain('(pp. 111–145)](locy-page:111')
  })

  it('leaves code spans and fenced blocks alone', () => {
    const out = linkCitations('Text (p. 5). Code `(p. 9)` and:\n\n```\n(p. 12)\n```\n\nMore (p. 20).')
    expect(out).toContain('locy-page:5')
    expect(out).toContain('`(p. 9)`')
    expect(out).toContain('(p. 12)\n```')
    expect(out).toContain('locy-page:20')
    expect(out).not.toContain('locy-page:9')
    expect(out).not.toContain('locy-page:12')
  })

  it('parses hrefs back, and rejects anything else', () => {
    expect(parseCitationHref('locy-page:42?w=a,b')).toEqual({ page: 42, words: ['a', 'b'] })
    expect(parseCitationHref('locy-page:42')).toEqual({ page: 42, words: [] })
    expect(parseCitationHref('https://example.com')).toBeNull()
    expect(parseCitationHref(undefined)).toBeNull()
  })

  it('picks distinctive words, dropping stopwords and repeats', () => {
    expect(citationWords('the current through the conductor and the current again')).toEqual(['current', 'conductor', 'again'])
  })
})
