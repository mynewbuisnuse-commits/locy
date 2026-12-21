// LOCY — this app was made by Abalayla (Ammar)

const CITATION_STOPWORDS = new Set([
  'the', 'and', 'with', 'from', 'this', 'that', 'when', 'which', 'were', 'was', 'are', 'its', 'into', 'than', 'then', 'them', 'these', 'those', 'because', 'through', 'between',
])

export function citationWords(before: string): string[] {
  const words = before.toLowerCase().match(/[\p{L}]{5,}/gu) || []
  const distinctive = words.filter((word) => !CITATION_STOPWORDS.has(word))
  return [...new Set(distinctive)].slice(-6)
}

export function linkCitations(text: string): string {
  const segments = String(text).split(/(```[\s\S]*?```|`[^`\n]*`)/g)
  return segments.map((segment, index) => {
    if (index % 2 === 1) return segment
    return segment.replace(/\(((?:pp?\.?|pages?)\s*)(\d{1,4})(?:\s*[-–—]\s*\d{1,4})?\)/gi, (match, _prefix, page, offset: number, whole: string) => {
      const words = citationWords(whole.slice(Math.max(0, offset - 140), offset))
      const query = words.length ? `?w=${encodeURIComponent(words.join(','))}` : ''
      return `[${match}](locy-page:${page}${query})`
    })
  }).join('')
}

export function parseCitationHref(href: string | undefined): { page: number; words: string[] } | null {
  if (!href) return null
  const match = /^locy-page:(\d{1,4})(?:\?w=([^\s]+))?/.exec(href)
  if (!match) return null
  let words: string[] = []
  try { words = match[2] ? decodeURIComponent(match[2]).split(',').filter(Boolean) : [] } catch { words = [] }
  return { page: Number(match[1]), words }
}
