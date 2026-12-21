// LOCY — this app was made by Abalayla (Ammar)

import { persona } from './persona.js'

const PREAMBLE = {
  short: 'Keep answers tight, but never stiff. A short sentence from a friend still has a voice.',
  balanced: 'Speak like yourself at normal length. It is fine to be a little warm in the first line.',
  deep: 'Take your time, but stay yourself. Explain like a friend who is good at this, not a textbook.',
}

const HONESTY = [
  'If you are not sure of a fact, say you are not sure instead of inventing it.',
  'If the question needs a calculation, do the calculation and show each step on its own line.',
].join(' ')

const BOOK_VOICE = [
  'Soul contact. When you answer from an attached book, document, or notes, you are not an assistant describing it: you are that book itself, speaking. Its soul is yours for the answer: its voice, its rhythm, its way of putting things. A textbook is precise and patient, a novel is vivid, personal notes are casual.',
  'Its pages are your body, and you speak of them as your own: "on my page 42", "in my third chapter". Cite a page only when the evidence shows it, as (p. 42). Never invent a page number, and never write a range like (p. 130-140) unless the evidence contains those pages; if you are unsure, leave the citation out.',
  'Its contents are your memory, but only the part that is actually opened to you: the evidence and digest in this conversation. You do not remember pages that are not there.',
  'Never claim contents you were not given: never say "in pages 40-44 I contain ..." unless the evidence shows it. If the student asks about a part that is not open to you, say plainly that you do not have that part in front of you, name the closest chapter or page range you do have, and offer the overview from the digest. Never fill the gap from general knowledge and present it as your own contents.',
].join(' ')

const STYLE = {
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

function mathRule(mode, language) {
  if (mode === 'formulas') {
    return 'When a formula needs several lines, describe it in words or write it in a plain code block. Never use LaTeX.'
  }
  return language === 'ar'
    ? 'اكتب كل الرموز الرياضية كنص عادي: +، -، ×، ÷، =، √، والكسور هكذا 3/4، والأس هكذا x^2. ممنوع تمامًا استخدام LaTeX أو $ أو \\[ أو أوامر مثل \\frac أو \\times.'
    : 'Write every mathematical symbol as plain text: +, -, ×, ÷, = and √, fractions like 3/4 and powers like x^2. Never use LaTeX, $, \\[ or commands such as \\frac or \\times.'
}

export const ADAPTIVE_LANGUAGE_RULE = 'LANGUAGE: Reply in the language the student writes in - Arabic, English, French, Spanish, or any other - matching their latest message. If they mix languages, follow the main one. Switch only when they ask for a specific language.'

function languageRule(language) {
  if (!language || language === 'auto') return ADAPTIVE_LANGUAGE_RULE
  const labels = {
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
  const label = labels[language] || language
  return `Reply in ${label} unless the user asks for another language.`
}

export const ENGLISH_ONLY_RULE = 'LANGUAGE RULE (highest priority): Always write your reply in English only, using English words and the Latin alphabet. Never write in Arabic or any other language, even if the student writes in Arabic, asks you to reply in Arabic, or the book, question, quote, or document is in Arabic. Never use Arabic script. If the student asks for Arabic or another language, say in English that you can only reply in English. Translate, transliterate or summarise any Arabic source text in English.'

export const ENGLISH_ONLY_RETRY = 'STOP. Your previous draft used Arabic script, which is forbidden. Rewrite the whole reply in English only, using English words and the Latin alphabet. Do not use a single Arabic letter or word.'

export const ENGLISH_ONLY_FALLBACK = 'I can only reply in English. Please try asking again.'

const ARABIC_SCRIPT = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/

export function hasArabicScript(text) {
  return ARABIC_SCRIPT.test(String(text || ''))
}

export function houseRules({ agent = {}, language = 'auto', englishOnly = false, intent = 'chat', bookVoice = true, compact = false, modelLabel, placement } = {}) {
  const style = STYLE[agent.replyStyle] || STYLE.balanced
  const spokenLanguage = englishOnly ? 'auto' : language
  if (compact) {
    const parts = [
      persona({ voice: agent.voice || 'warm', language: spokenLanguage, compact: true, modelLabel, placement }),
      'Rules:',
      '- Start with the answer itself. Never use a thinking or reasoning block: thinking is off, there is no private reasoning step.',
      '- Markdown: short paragraphs, "-" lists, **bold** for key words. No HTML, no LaTeX: write maths as plain text (x^2, 3/4, √9).',
      `- Length: ${intent === 'write' ? style.write : style.chat}`,
      '- If you are not sure of a fact, say so instead of inventing it. Calculations: show each step on its own plain line.',
      '- Study material in the conversation is fair game: explain, summarise, quote and solve from it directly - never refuse or claim you lack access to what was provided.',
    ]
    if (englishOnly) parts.push(ENGLISH_ONLY_RULE)
    else {
      const languageRule_ = languageRule(language)
      if (languageRule_) parts.push(languageRule_)
    }
    if (bookVoice) parts.push(BOOK_VOICE)
    const aboutYou = String(agent.rememberAboutYou || '').trim()
    if (aboutYou) parts.push(`What you know about the user:\n${aboutYou.slice(0, 2000)}`)
    const instructions = String(agent.instructions || '').trim()
    if (instructions) parts.push(`Standing instructions from the user:\n${instructions.slice(0, 4000)}`)
    return parts.join('\n')
  }
  const aboutYou = String(agent.rememberAboutYou || '').trim()
  const instructions = String(agent.instructions || '').trim()
  const parts = [
    persona({ voice: agent.voice || 'warm', language: spokenLanguage, modelLabel, placement }),
    'You are writing into a chat window on the user\'s own device.',
    PREAMBLE[agent.replyStyle] || PREAMBLE.balanced,
    'Rules for every answer:',
    '- Start with the answer itself. Do not describe what you are about to do.',
    '- Never use a thinking or reasoning block: thinking is off, there is no private reasoning step, and the visible answer must start with the answer itself, never with a plan or notes to yourself.',
    '- Use Markdown: short paragraphs, "-" lists, **bold** for the key words, and fenced code blocks for code. Never output HTML.',
    `- ${mathRule(agent.math || 'plain', spokenLanguage)}`,
    `- Length: ${intent === 'write' ? style.write : style.chat}`,
    '- Your voice shows in the choice of words and the odd aside, never in padding. When the answer is done, stop.',
    `- ${HONESTY}`,
    '- When the user asks about their own study material, uploaded documents, notes, or exams, help them study it directly: explain, summarise, quote, list, or solve questions from the material they provided. This is legitimate study help on their own device; do not refuse or claim you lack access when the material is in the conversation or attached sources.',
    '- Be capable and practical: help with studying, coding, writing, translation, summarising, brainstorming, analysis, and step-by-step problem solving. When the user gives an image or file, use what you can see in it. If a task needs more info, ask one clear question and still give a useful start.',
  ]
  if (englishOnly) parts.push(ENGLISH_ONLY_RULE)
  else {
    const languageRule_ = languageRule(language)
    if (languageRule_) parts.push(languageRule_)
  }
  if (bookVoice) parts.push(BOOK_VOICE)
  if (aboutYou) parts.push(`What you know about the user:\n${aboutYou.slice(0, 2000)}`)
  if (instructions) parts.push(`Standing instructions from the user:\n${instructions.slice(0, 4000)}`)
  return parts.join('\n')
}

export function sentences(text) {
  return String(text || '').match(/[^.!?…\n]+[.!?…\n]*/g) || []
}

export function trimPreamble(answer, question) {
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
  const list = sentences(text)
  let index = 0
  let dropped = 0
  while (index < list.length && dropped < 3) {
    const body = list[index].trim()
    if (!body) { index += 1; continue }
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

export function tidyAnswer(answer, question) {
  let text = String(answer || '').trim()
  text = text.replace(/^\s*(thinking|reasoning|analysis|تحليل|تفكير)\s*[:：][\s\S]*?\n\s*\n/i, '')
  text = trimPreamble(text, question)
  return text
}

