// LOCY — this app was made by Abalayla (Ammar)

const ACK_WORDS = new Set([
  'ok', 'okay', 'k', 'kk', 'thx', 'thanks', 'thank', 'you', 'ty', 'tysm', 'thnx', 'thnks',
  'got', 'it', 'i', 'see', 'understood', 'cool', 'nice', 'great', 'perfect', 'alright',
  'all', 'right', 'sure', 'yep', 'yeah', 'bye', 'good', 'night', 'ya', 'later',
  'bro', 'brother', 'man', 'dude', 'sis', 'sister',
  'شكرا', 'شكراً', 'تمام', 'اوكي', 'أوكي', 'طيب', 'ماشي', 'حبيبي', 'تسلم', 'يعطيك', 'العافية', 'باي', 'خلاص', 'صح', 'مظبوط', 'مضبوط',
])

export function looksLikeAcknowledgement(text) {
  const tokens = String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
  if (!tokens.length || tokens.length > 8) return false
  return tokens.every((token) => ACK_WORDS.has(token))
}

export function sanitizeAnswer(text, allowedPages = []) {
  let out = String(text || '')
  const allowed = new Set((allowedPages || []).map(Number).filter((n) => Number.isFinite(n) && n > 0))
  const keep = (pages) => !allowed.size || pages.every((page) => allowed.has(page))

  out = out.replace(/[ \t]*[([（]\s*(?:pp?\.?|pages?|páginas?)\s*([0-9]{1,4}(?:\s*[-–—]\s*[0-9]{1,4})?)\s*[)\]）][ \t]*/gi, (match, range) => {
    const pages = String(range).match(/\d{1,4}/g)?.map(Number) || []
    return keep(pages) ? match : ' '
  })
  out = out.replace(/\b(?:pp?\.|pages?)\s*([0-9]{1,4}(?:\s*[-–—]\s*[0-9]{1,4})?)\b/gi, (match, range) => {
    const pages = String(range).match(/\d{1,4}/g)?.map(Number) || []
    return keep(pages) ? match : ' '
  })

  out = out
    .replace(/^\s*(sure|okay|ok|certainly|of course|absolutely)[!,.:]?\s*(here'?s|here is)\b[^.\n]*[.:]\s*/i, '')
    .replace(/\b(hope (this|that) helps|hope that helped|let me know if|feel free to ask|if you have any (more )?questions|i'?m here to help|happy to help)\b[^.\n]*[.!?]?\s*/gi, '')
    .replace(/(?:^|\n)\s*(?:i'?m |i am )?glad you asked\b[^.\n]*[.!?—–-]?\s*/gi, '\n')
    .replace(/(?:^|\n)\s*(?:that'?s a |what a )?(?:great|good|nice) question\b[^.\n]*[.!?—–-]?\s*/gi, '\n')
    .replace(/\b(?:if you(?:'d|’d)? (?:want|like|prefer)|if you(?:'re|’re) interested)[, ]+(?:i|we)\s+(?:can|could|will)\b[^.\n]*[.!?]?\s*/gi, '')
    .replace(/\b(?:i|we)\s+(?:can|could)\s+help you\b[^.\n]*[.!?]?\s*/gi, '')

  out = out.replace(/^\s*(?:lucy|assistant|ai|student|user|you)\s*[:：]\s*/i, '')
  const transcript = /(?:^|\n)\s*(?:lucy|assistant|ai|student|user|you)\s*[:：]/i.exec(out)
  if (transcript) out = out.slice(0, transcript.index)

  out = out.replace(/(?<=[.!?])\s+(?:do you|would you|shall i|should i|want me to|would you like|do you think|what do you think|what[’']?s|what is|what are|what about|how about|can you|could you|is there|are you|which|where|when|who)[^.!?\n]*\?\s*$/i, '')
  out = out.replace(/(?:^|\n)\s*(?:do you|would you|shall i|should i|want me to|would you like|do you think|what do you think|what[’']?s|what is|what are|what about|how about|can you|could you|is there|are you|which|where|when|who)[^.!?\n]*\?\s*$/i, '')

  out = out
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\s+([.,;:!?])/g, '$1')
    .trim()
  return out
}

export function withoutTrailingQuestion(text) {
  return String(text || '')
    .replace(/(?:^|[.!?]\s+|\n)\s*(?:do you|would you|shall i|should i|want me to|would you like|do you think|what do you think|can you|is there anything)[^.!?\n]*\?\s*$/i, '')
    .trim()
}

const FOLLOW_UP = new RegExp(
  '^\\s*(?:(?:ok(?:ay)?|so|and|but|then|also|now|well|hmm|no|yes)[\\s,.;:!؟?-]*)*(?:'
  + [
    'what about',
    'how about',
    'what else',
    'anything else',
    'something else',
    'the (?:cons?|pros?|rest|others?|negatives?|positives?|details?|examples?)',
    'and the',
    'but the',
    'why(?:\\s+(?:is|are|was|were|does|do|did)(?:\\s+(?:that|this|it|so))?)?\\s*[?.!]?$',
    'how so',
    'how come',
    '(?:can you |could you |please )?(?:explain|elaborate|clarify|expand)(?:\\s+(?:that|this|it|more|further|again))?\\s*[?.!]*$',
    '(?:tell me|give me) more',
    'more (?:details?|on that|about)',
    'go on',
    'continue',
    'what does (?:that|this|it) mean',
    'really\\s*[?.!]?$',
    'طيب',
    'ليه',
    'ازاي',
    'إزاي',
    'كمان',
    'وضح',
    'اشرح',
    'المزيد',
    '(?:و?السلبيات|و?الإيجابيات|و?السلبي|و?الإيجابي)',
  ].join('|')
  + ')',
  'iu',
)

export function looksLikeBookFollowUp(text) {
  const line = String(text || '').trim()
  if (!line) return false
  const words = line.split(/\s+/).filter(Boolean)
  if (words.length > 14 || line.length > 140) return false
  if (/^(?:how are you|how'?s it going|what'?s up|who are you|how do you feel|are you (?:ok|okay|there|fine)|where are you|what are you)\b/i.test(line)) return false
  if (/^(?:what|how) about (?:you|your|yourself)\b/i.test(line)) return false
  if (/^(?:hi|hello|hey|yo|good (?:morning|evening|night))\b/i.test(line)) return false
  return FOLLOW_UP.test(line)
}

export function acknowledgementReply(text, englishOnly = false) {
  const arabic = !englishOnly && /[\u0600-\u06FF]/.test(String(text || ''))
  return arabic ? 'على الرحب والسعة.' : "You're welcome."
}

export function earlierMessages(recentMessages = [], current = '') {
  const list = (recentMessages || []).filter(
    (message) => message && (message.role === 'user' || message.role === 'assistant'),
  )
  const now = String(current || '').replace(/\s+/g, ' ').trim()
  const last = list[list.length - 1]
  if (!now || !last || last.role !== 'user') return list
  const previous = String(last.content || '').replace(/\s+/g, ' ').trim()
  const same = previous === now
    || previous.startsWith(now.slice(0, 120))
    || now.startsWith(previous.slice(0, 120))
  return same ? list.slice(0, -1) : list
}
