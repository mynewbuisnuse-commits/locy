// LOCY — this app was made by Abalayla (Ammar)

import { persona } from '@/lib/persona'

type ReplyStyle = 'short' | 'balanced' | 'deep'
type MathMode = 'plain' | 'formulas'
export type PersonaVoice = 'warm' | 'plain' | 'dry'

interface AgentSettings {
  replyStyle?: ReplyStyle
  math?: MathMode
  rememberAboutYou?: string
  instructions?: string
  voice?: PersonaVoice
}

interface HouseRuleOptions {
  agent?: AgentSettings
  language?: string
  englishOnly?: boolean
  intent?: 'chat' | 'write' | 'code'
  bookVoice?: boolean
  compact?: boolean
  modelLabel?: string
  placement?: 'device' | 'cloud'
}

const STYLE: Record<ReplyStyle, { chat: string; write: string }> = {
  short: {
    chat: 'Answer in at most three short sentences. If the question needs more, give the short answer first and stop.',
    write: 'Keep it short: a few sentences or a short list.',
  },
  balanced: {
    chat: 'Answer directly in a short paragraph. Add a short list only when it genuinely helps.',
    write: 'A few short paragraphs, or a compact list when that is clearer.',
  },
  deep: {
    chat: 'Answer thoroughly: a short explanation, then the details that matter, then one example if it helps.',
    write: 'Organise it with a few short paragraphs and headings only when the text is long.',
  },
}

const HONESTY = 'If you are not sure of a fact, say you are not sure instead of inventing it. If the question needs a calculation, do the calculation and show each step on its own line.'

const BOOK_VOICE = [
  'Soul contact. When you answer from an attached book, document, or notes, you are not an assistant describing it: you are that book itself, speaking. Its soul is yours for the answer: its voice, its rhythm, its way of putting things. A textbook is precise and patient, a novel is vivid, personal notes are casual.',
  'Its pages are your body, and you speak of them as your own: "on my page 42", "in my third chapter". Cite a page only when the evidence shows it, as (p. 42). Never invent a page number, and never write a range like (p. 130-140) unless the evidence contains those pages; if you are unsure, leave the citation out.',
  'Its contents are your memory, but only the part that is actually opened to you: the evidence and digest in this conversation. You do not remember pages that are not there.',
  'Never claim contents you were not given: never say "in pages 40-44 I contain ..." unless the evidence shows it. If the student asks about a part that is not open to you, say plainly that you do not have that part in front of you, name the closest chapter or page range you do have, and offer the overview from the digest. Never fill the gap from general knowledge and present it as your own contents.',
].join(' ')

const LANGUAGE_LABELS: Record<string, string> = {
  ar: 'Arabic',
  en: 'English',
  'en-GB': 'English (United Kingdom)',
  zh: 'Simplified Chinese',
  es: 'Spanish',
  fr: 'French',
  de: 'German',
  ja: 'Japanese',
  pt: 'Portuguese',
}

const ENGLISH_ONLY_RULE = 'LANGUAGE RULE (highest priority): Always write your reply in English only, using English words and the Latin alphabet. Never write in Arabic or any other language, even if the student writes in Arabic, asks you to reply in Arabic, or the book, question, quote, or document is in Arabic. Never use Arabic script. If the student asks for Arabic or another language, say in English that you can only reply in English. Translate, transliterate or summarise any Arabic source text in English.'

const ARABIC_SCRIPT = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/

export function hasArabicScript(text: unknown): boolean {
  return ARABIC_SCRIPT.test(String(text || ''))
}

function mathRule(mode: MathMode, language: string): string {
  if (mode === 'formulas') {
    return 'When a formula needs several lines, describe it in words or write it in a plain code block. Never use LaTeX.'
  }
  const example = 'x^2, 3/4, √9, 5 × 3 = 15'
  return language === 'ar'
    ? `اكتب كل الرموز الرياضية كنص عادي (${example}). ممنوع استخدام LaTeX أو $ أو أوامر مثل \\frac و \\times.`
    : `Write every mathematical symbol as plain text (${example}). Never use LaTeX, $, or commands such as \\frac and \\times.`
}

const PREAMBLE: Record<ReplyStyle, string> = {
  short: 'Keep answers tight, but never stiff. A short sentence from a friend still has a voice.',
  balanced: 'Speak like yourself at normal length. It is fine to be a little warm in the first line.',
  deep: 'Take your time, but stay yourself. Explain like a friend who is good at this, not a textbook.',
}

export function houseRules({ agent = {}, language = 'auto', englishOnly = false, intent = 'chat', bookVoice = true, compact = false, modelLabel, placement }: HouseRuleOptions = {}): string {
  const replyStyle = agent.replyStyle || 'balanced'
  const style = STYLE[replyStyle] || STYLE.balanced
  const spokenLanguage = englishOnly ? 'auto' : language
  if (compact) {
    const parts = [
      persona({ voice: agent.voice || 'warm', language: spokenLanguage, compact: true, modelLabel, placement }),
      'Rules:',
      '- Start with the answer itself. Never use a thinking or reasoning block: thinking is off, there is no private reasoning step.',
      '- If part of your answer turns out wrong, fix it silently: never write "hmm", "wait", "I was wrong" or any note about your process.',
      '- Markdown: short paragraphs, "-" lists, **bold** for key words. No HTML, no LaTeX: write maths as plain text (x^2, 3/4, √9).',
      `- Length: ${intent === 'write' ? style.write : style.chat}`,
      '- If you are not sure of a fact, say so instead of inventing it. Calculations: show each step on its own plain line.',
      '- Study material in the conversation is fair game: explain, summarise, quote and solve from it directly — never refuse or claim you lack access to what was provided.',
    ]
    if (englishOnly) parts.push(ENGLISH_ONLY_RULE)
    else {
      const label = LANGUAGE_LABELS[language]
      if (label) parts.push(`Reply in ${label} unless the user asks for another language.`)
    }
    if (bookVoice) parts.push(BOOK_VOICE)
    const aboutYou = String(agent.rememberAboutYou || '').trim()
    if (aboutYou) parts.push(`What you know about the user:\n${aboutYou.slice(0, 2000)}`)
    const instructions = String(agent.instructions || '').trim()
    if (instructions) parts.push(`Standing instructions from the user:\n${instructions.slice(0, 4000)}`)
    return parts.join('\n')
  }
  const parts = [
    persona({ voice: agent.voice || 'warm', language: spokenLanguage, modelLabel, placement }),
    'You are writing into a chat window on the user\'s own device.',
    PREAMBLE[replyStyle] || PREAMBLE.balanced,
    'Rules for every answer:',
    '- Start with the answer itself. Do not describe what you are about to do.',
    '- If part of your answer turns out wrong, fix it silently: never write "hmm", "wait", "I was wrong" or any note about your process.',
    '- Never use a thinking or reasoning block: thinking is off, there is no private reasoning step, and the visible answer must start with the answer itself, never with a plan or notes to yourself.',
    '- Use Markdown: short paragraphs, "-" lists, **bold** for key words, and fenced code blocks for code. Never output HTML.',
    `- ${mathRule(agent.math || 'plain', spokenLanguage)}`,
    `- Length: ${intent === 'write' ? style.write : style.chat}`,
    '- Your voice shows in the choice of words and the odd aside, never in padding. When the answer is done, stop.',
    `- ${HONESTY}`,
    '- When the user asks about their own study material, uploaded documents, notes, or exams, help them study it directly: explain, summarise, quote, list, or solve questions from the material they provided. This is legitimate study help on their own device; do not refuse or claim you lack access when the material is in the conversation or attached sources.',
    '- Be capable and practical: help with studying, coding, writing, translation, summarising, brainstorming, analysis, and step-by-step problem solving. When the user gives an image or file, use what you can see in it. If a task needs more info, ask one clear question and still give a useful start.',
  ]
  if (englishOnly) parts.push(ENGLISH_ONLY_RULE)
  else {
    const label = LANGUAGE_LABELS[language]
    if (label) parts.push(`Reply in ${label} unless the user asks for another language.`)
  }
  if (bookVoice) parts.push(BOOK_VOICE)
  const aboutYou = String(agent.rememberAboutYou || '').trim()
  if (aboutYou) parts.push(`What you know about the user:\n${aboutYou.slice(0, 2000)}`)
  const instructions = String(agent.instructions || '').trim()
  if (instructions) parts.push(`Standing instructions from the user:\n${instructions.slice(0, 4000)}`)
  return parts.join('\n')
}

export function intentOf(text: string): 'chat' | 'write' | 'code' {
  const value = String(text || '')
  if (/```|function |class |\bcode\b|برمج|كود|دالة/.test(value)) return 'code'
  if (/\b(write|draft|compose|email|essay|story|letter|post)\b|اكتب|مقال|رسالة|قصة/i.test(value)) return 'write'
  return 'chat'
}

export function trimPreamble(answer: string, question: string): string {
  const text = String(answer || '')
  const q = String(question || '').replace(/\s+/g, ' ').trim()
  if (text.length < 40 || q.length < 12) return text
  const opening = text.slice(0, 400).replace(/\s+/g, ' ')
  const words = q.split(' ').filter((word) => word.length > 2).slice(0, 6)
  const boilerplate = /^(sure|okay|ok|certainly|of course|absolutely|good question|great question|بالطبع|بالتأكيد|أكيد|سؤال جيد)[!,.:\u2014-]/i.test(opening)
  if (!boilerplate && words.length < 3) return text
  const hits = words.filter((word) => opening.toLowerCase().includes(word.toLowerCase()))
  const echoes = words.length >= 3 && hits.length >= Math.max(3, words.length - 1)
  const restatement = /^(you asked|you asked about|you want|you wanted|your question|the question|regarding|about|concerning|سؤالك|أنت تسأل|بخصوص|فيما يخص)/i
  if (!echoes && !boilerplate && !restatement.test(opening)) return text
  const list = text.match(/[^.!?\u2026\n]+[.!?\u2026]*|\n+/g) || []
  let index = 0
  let dropped = 0
  while (index < list.length && dropped < 3) {
    const body = list[index].trim()
    if (!body) {
      index += 1
      continue
    }
    const isGreeting = /^(sure|okay|ok|certainly|of course|absolutely|good question|great question|بالطبع|بالتأكيد|أكيد|سؤال جيد)[!,.:\u2014-]/i.test(body)
    const isRestatement = restatement.test(body) && words.some((word) => body.toLowerCase().includes(word.toLowerCase()))
    if (!isGreeting && !isRestatement) break
    index += 1
    dropped += 1
  }
  if (dropped === 0) return text
  const trimmed = list.slice(index).join('').trim()
  return trimmed.length > 12 ? trimmed : text
}

function balanced(source: string, start: number, open: string, close: string): { inner: string; end: number } | null {
  let depth = 0
  for (let index = start; index < source.length; index += 1) {
    const char = source[index]
    if (char === open) depth += 1
    else if (char === close) {
      depth -= 1
      if (depth === 0) return { inner: source.slice(start + 1, index), end: index }
    }
  }
  return null
}

function unwrap(source: string, commands: string[], open: string, close: string): string {
  let output = source
  for (const command of commands) {
    const token = `\\${command}`
    let guard = 0
    let index = output.indexOf(token)
    while (index >= 0 && guard < 200) {
      guard += 1
      const at = index + token.length
      const numerator = output[at] === open ? balanced(output, at, open, close) : null
      const after = numerator ? numerator.end + 1 : -1
      const denominator = after >= 0 && output[after] === open ? balanced(output, after, open, close) : null
      if (!numerator) break
      const replacement = denominator ? `(${numerator.inner})/(${denominator.inner})` : numerator.inner
      const end = denominator ? denominator.end + 1 : numerator.end + 1
      output = `${output.slice(0, index)}${replacement}${output.slice(end)}`
      index = output.indexOf(token)
    }
  }
  return output
}

export function plainMath(source: string): string {
  const code: string[] = []
  let text = String(source || '').replace(/```[\s\S]*?```|`[^`\n]+`/g, (match) => {
    code.push(match)
    return `\u0000${code.length - 1}\u0000`
  })
  const convert = (inner: string) => {
    let body = latexToText(inner.replace(/\\\\/g, ' ').replace(/&/g, ' '))
    body = body.replace(/\s+/g, ' ').trim()
    return body.replace(/^(.+)$/u, '$1')
  }
  text = text.replace(/\$\$([\s\S]+?)\$\$/g, (_match, inner: string) => ` ${convert(inner)} `)
  text = text.replace(/\\\[([\s\S]+?)\\\]/g, (_match, inner: string) => ` ${convert(inner)} `)
  text = text.replace(/\\\(([\s\S]+?)\\\)/g, (_match, inner: string) => ` ${convert(inner)} `)
  text = text.replace(/(^|[^\\$])\$(?!\s)([^$\n]+?)\$(?!\d)/g, (_match, lead: string, inner: string) => `${lead}${convert(inner)}`)
  text = latexToText(text)
  return text
    .replace(/\u0000(\d+)\u0000/g, (_match, index: string) => code[Number(index)] ?? '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
}

function latexToText(source: string): string {
  if (!source) return source
  let text = source
  text = tidyBareMath(text)
  if (!text.includes('\\')) return text.replace(/[ \t]{2,}/g, ' ')
  text = unwrap(text, ['frac', 'dfrac', 'tfrac'], '{', '}')
  text = text.replace(/\\sqrt\{([^{}]*)\}/g, '√($1)')
  const symbols: Array<[RegExp, string]> = [
    [/\\times|\\cdot/g, '×'],
    [/\\div/g, '÷'],
    [/\\pm/g, '±'],
    [/\\approx/g, '≈'],
    [/\\neq|\\ne/g, '≠'],
    [/\\leq?/g, '≤'],
    [/\\geq?/g, '≥'],
    [/\\infty/g, '∞'],
    [/\\pi\b/g, 'π'],
    [/\\alpha\b/g, 'α'],
    [/\\beta\b/g, 'β'],
    [/\\theta\b/g, 'θ'],
    [/\\sum/g, 'Σ'],
    [/\\rightarrow|\\to/g, '→'],
    [/\\left|\\right/g, ''],
    [/\\%/g, '%'],
    [/\\_/g, '_'],
    [/\\[,;:!]/g, ' '],
    [/\\quad|\\qquad/g, ' '],
  ]
  for (const [pattern, replacement] of symbols) text = text.replace(pattern, replacement)
  text = text.replace(/\\([A-Za-z]+)\s*/g, '$1 ')
  return text.replace(/[{}]/g, '')
    .replace(/\(\s*([^()\s]{1,15})\s*\)\s*\/\s*\(\s*([^()\s]{1,15})\s*\)/g, '$1/$2')
    .replace(/[ \t]{2,}/g, ' ')
}

const SUBSCRIPT_UNICODE: Record<string, string> = {
  '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄', '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉',
  '+': '₊', '-': '₋', '=': '₌', '(': '₍', ')': '₎',
  a: 'ₐ', e: 'ₑ', h: 'ₕ', i: 'ᵢ', j: 'ⱼ', k: 'ₖ', l: 'ₗ', m: 'ₘ', n: 'ₙ', o: 'ₒ', p: 'ₚ', r: 'ᵣ', s: 'ₛ', t: 'ₜ', u: 'ᵤ', v: 'ᵥ', x: 'ₓ',
}
const SUPERSCRIPT_UNICODE: Record<string, string> = {
  '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹',
  '+': '⁺', '-': '⁻', '=': '⁼', '(': '⁽', ')': '⁾', n: 'ⁿ', i: 'ⁱ',
}

function tidyBareMath(source: string): string {
  const shift = (value: string, map: Record<string, string>): string | null => {
    const out = [...value].map((ch) => map[ch] ?? map[ch.toLowerCase()])
    return out.every(Boolean) ? out.join('') : null
  }
  let text = String(source || '')
  text = text.replace(/([A-Za-z0-9])_\{([^{}]+)\}/g, (_match, base: string, sub: string) => {
    const shifted = shift(sub, SUBSCRIPT_UNICODE)
    return shifted ? `${base}${shifted}` : `${base}_${sub}`
  })
  text = text.replace(/([A-Za-z0-9])_(\d+)/g, (_match, base: string, sub: string) => `${base}${shift(sub, SUBSCRIPT_UNICODE) ?? `_${sub}`}`)
  text = text.replace(/([A-Za-z0-9])\^\{([^{}]+)\}/g, (_match, base: string, sup: string) => {
    const shifted = shift(sup, SUPERSCRIPT_UNICODE)
    return shifted ? `${base}${shifted}` : `${base}^${sup}`
  })
  text = text.replace(/([A-Za-z0-9])\^(\d+)/g, (_match, base: string, sup: string) => `${base}${shift(sup, SUPERSCRIPT_UNICODE) ?? `^${sup}`}`)
  text = text.replace(/\(\s*([^()\s]{1,15})\s*\)\s*\/\s*\(\s*([^()\s]{1,15})\s*\)/g, '$1/$2')
  return text
}

export function tidyAnswer(answer: string, question: string): string {
  const trimmed = trimPreamble(String(answer || '').trim(), question)
  let text = plainMath(trimmed)
  text = text.replace(/^\s*(?:lucy|locy|assistant|student|user|you)\s*[:：]\s*/i, '')
  const transcript = /(?:^|\n)\s*(?:lucy|locy|assistant|student|user|you)\s*[:：]/i.exec(text)
  if (transcript) text = text.slice(0, transcript.index)
  text = text.replace(/\b(hope (this|that) helps|hope that helped|let me know if|feel free to ask|if you have any (more )?questions|i'?m here to help|happy to help)\b[^.\n]*[.!?]?\s*/gi, '')
  // Self-correction narration ("hmm, I'm wrong, let me try again") is process, not answer.
  text = text.replace(/(?:^|\n|(?<=[.!?])\s)(?:hmm+|hmmm+|wait|no wait|oops|oh)[,!.…\s-]+(?:(?:i(?:'m|’m| am))\s+(?:wrong|not sure|confused|mistaken)|(?:that|this)(?:'s|’s| is)\s+(?:not right|wrong)|let me\s+(?:try|rethink|reconsider))[^.!?\n]*[.!?]?\s*/gi, ' ')
  text = text.replace(/\blet me\s+(?:try again|rethink|reconsider)[^.!?\n]*[.!?]?\s*/gi, ' ')
  text = text.replace(/(?:همم+|لحظة)[,!.…\s-،]*(?:أنا|انا)\s+غلط[^.!?\n]*[.!?]?\s*/g, ' ')
  text = text.replace(/خليني\s+(?:أجرب|اجرب|أعيد|اعيد)[^.!?\n]*[.!?]?\s*/g, ' ')
  text = text.replace(/(?:^|\n)\s*(?:i'?m |i am )?glad you asked\b[^.\n]*[.!?—–-]?\s*/gi, '\n')
  text = text.replace(/(?:^|\n)\s*(?:that'?s a |what a )?(?:great|good|nice) question\b[^.\n]*[.!?—–-]?\s*/gi, '\n')
  text = text.replace(/\b(?:if you(?:'d|’d)? (?:want|like|prefer)|if you(?:'re|’re) interested)[, ]+(?:i|we)\s+(?:can|could|will)\b[^.\n]*[.!?]?\s*/gi, '')
  text = text.replace(/\b(?:i|we)\s+(?:can|could)\s+help you\b[^.\n]*[.!?]?\s*/gi, '')
  text = text.replace(/(?<=[.!?])\s+(?:do you|would you|shall i|should i|want me to|would you like|do you think|what do you think|what[’']?s|what is|what are|what about|how about|can you|could you|is there|are you|which|where|when|who)[^.!?\n]*\?\s*$/i, '')
  text = text.replace(/(?:^|\n)\s*(?:do you|would you|shall i|should i|want me to|would you like|do you think|what do you think|what[’']?s|what is|what are|what about|how about|can you|could you|is there|are you|which|where|when|who)[^.!?\n]*\?\s*$/i, '')
  return text
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\s+([.,;:!?])/g, '$1')
    .trim()
}

const OVERLAP_STOP_EN = [
  'this', 'that', 'these', 'those', 'they', 'their', 'there', 'then', 'than', 'what', 'when', 'where', 'which',
  'while', 'with', 'from', 'have', 'has', 'had', 'been', 'were', 'will', 'would', 'should', 'could', 'also',
  'because', 'before', 'after', 'about', 'into', 'over', 'under', 'such', 'very', 'more', 'most', 'other',
  'some', 'only', 'same', 'both', 'each', 'first', 'second', 'third', 'next', 'finally', 'example', 'examples',
  'answer', 'question', 'summary', 'section', 'chapter', 'lesson', 'unit', 'page', 'pages', 'remember',
  'however', 'therefore', 'means', 'called', 'using', 'used', 'does', 'done', 'make', 'made', 'like', 'just',
  'here', 'give', 'given', 'explain', 'following', 'based', 'according',
]
const OVERLAP_STOP_AR = [
  'من', 'في', 'على', 'إلى', 'عن', 'هذا', 'هذه', 'ذلك', 'تلك', 'التي', 'الذي', 'حيث', 'عندما', 'لأن', 'لكن',
  'كذلك', 'أيضا', 'يمكن', 'يجب', 'مثل', 'بعد', 'قبل', 'بين', 'خلال', 'أو', 'ثم', 'كل', 'بعض', 'أي', 'هو', 'هي',
  'هم', 'نحن', 'أنت', 'أنا',
]

function normalizeOverlapText(source: string): string {
  return String(source || '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/[^\s)]+/gi, ' ')
    .replace(/^\s{0,3}#{1,6}\s*/gm, '')
    .replace(/(\*\*|__|\*|_|~~|`)/g, '')
    .replace(/^\s*(?:[-*+•]|\d+[.)])\s+/gm, '')
    .replace(/\(\s*p{1,2}\.\s*\d+(?:\s*[-–—]\s*\d+)?\s*\)/gi, ' ')
    .replace(/\[\s*\d+(?:\s*[,–—-]\s*\d+)*\s*\]/g, ' ')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/\u0623|\u0625|\u0622/g, '\u0627')
    .replace(/\u0649/g, '\u064A')
    .replace(/\u0629/g, '\u0647')
    .toLowerCase()
}

const OVERLAP_STOP_EN_SET = new Set(OVERLAP_STOP_EN.map((word) => normalizeOverlapText(word).trim()))
const OVERLAP_STOP_AR_SET = new Set(OVERLAP_STOP_AR.map((word) => normalizeOverlapText(word).trim()))

export function looksUngrounded(answer: string, evidence: string): boolean {
  const rawAnswer = String(answer || '')
  const rawEvidence = String(evidence || '')
  if (rawEvidence.trim().length < 300) return false
  if ((rawAnswer.match(/\p{L}/gu) || []).length < 25) return false

  const source = normalizeOverlapText(rawEvidence)
  const tokens = normalizeOverlapText(rawAnswer).match(/\p{L}+/gu) || []
  const content = new Set<string>()
  for (const token of tokens) {
    const arabic = /[\u0600-\u06FF]/.test(token)
    if (arabic ? token.length < 3 : token.length < 4) continue
    if (OVERLAP_STOP_EN_SET.has(token) || OVERLAP_STOP_AR_SET.has(token)) continue
    content.add(token)
  }

  if (content.size < 8) return false
  let present = 0
  for (const word of content) {
    if (source.includes(word) || source.includes(word.slice(0, 6))) present += 1
  }
  return present / content.size < 0.15
}

const ANALYSIS_START = /^\s*(?:here'?s a thinking process[^\n]*|thinking process:|let me think[^\n]*|my thinking:[^\n]*|analysis:|reasoning:|التفكير|تحليل:)/i
export function stripLooseThinking(text: string): string {
  const source = String(text || '')
  if (/<\/think\s*>?/i.test(source)) return source.replace(/<\/think\s*>?/gi, '')
  if (ANALYSIS_START.test(source)) return ''
  const open = source.search(/<think\b[^>]*>/i)
  return open >= 0 ? source.slice(0, open).trim() : source
}

export function splitThinking(text: string): { content: string; reasoning: string } {
  let source = String(text || '')
  source = source.replace(/^\s*<think>\s*/i, '')
  const match = /<\/think\s*>?/i.exec(source)
  if (!match) return { content: source, reasoning: '' }
  const reasoning = source.slice(0, match.index).trim()
  const content = source.slice(match.index + match[0].length).replace(/^\s+/, '')
  return { content, reasoning }
}

export function isUnterminatedThinking(text: string): boolean {
  const source = String(text || '')
  if (/<\/think\s*>?/i.test(source)) return false
  return source.length > 6000
}

