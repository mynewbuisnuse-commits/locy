// LOCY — this app was made by Abalayla (Ammar)

interface QuizOption {
  label: string
  text: string
}

export interface QuizQuestion {
  number: number
  prompt: string
  options: QuizOption[]
  answerLabel?: string
  answerText?: string
}

interface ParsedQuiz {
  intro: string
  questions: QuizQuestion[]
  outro: string
}

const KEY_HEADING = /^\s*(?:#{1,6}\s*)?(?:\*\*|__)?\s*(?:answer\s*key|answers?|key|الإجابات|الاجابات|مفتاح\s*الإجابة|مفتاح\s*الاجابة)\s*:?\s*(?:\*\*|__)?\s*$/i
const QUESTION_START = /^\s*(?:\*\*|__)?(\d{1,2})\s*[.)]\s*(?:\*\*|__)?\s+(.+?)\s*$/
const OPTION_LINE = /^\s*(?:[-*+]\s*)?(?:\*\*|__)?\(?([A-Ha-hأإاآبجدهوزح])[ـ]*(?:\*\*|__)?\s*([).:])\s*(?:\*\*|__)?\s*(.+?)\s*$/
const ANSWER_LINE = /^\s*(?:\*\*|__)?(\d{1,2})\s*[.)]\s*(?:\*\*|__)?\s+(.+?)\s*$/

const ANSWER_LETTER = /^(?:option\s+)?\(?([A-Ha-hأإاآبجدهوزح])[ـ]*(?:\*\*|__)?\)?(?=\s*(?:$|[.,;:\-–—،]|\s*\(?\s*(?:p|page|ص|صفحة)\.?\s*\d))/i

const ARABIC_LABEL: Record<string, string> = {
  'أ': 'A', 'إ': 'A', 'ا': 'A', 'آ': 'A',
  'ب': 'B', 'ج': 'C', 'د': 'D', 'ه': 'E', 'و': 'F', 'ز': 'G', 'ح': 'H',
}

function canonicalLabel(label: string): string {
  return ARABIC_LABEL[label] || label.toUpperCase()
}

function normaliseDigits(text: string): string {
  return text.replace(/[٠-٩۰-۹]/g, (digit) => String(digit.charCodeAt(0) & 0x0f))
}

export function parseQuiz(markdown: string): ParsedQuiz | null {
  const lines = normaliseDigits(String(markdown || '')).replace(/\r\n?/g, '\n').split('\n')
  const keyIndex = lines.findIndex((line) => KEY_HEADING.test(line))
  if (keyIndex < 0) return null

  const quizLines = lines.slice(0, keyIndex)
  const keyLines = lines.slice(keyIndex + 1)

  const introLines: string[] = []
  const blocks: Array<{ number: number; prompt: string[]; options: QuizOption[] }> = []
  let current: { number: number; prompt: string[]; options: QuizOption[] } | null = null

  for (const line of quizLines) {
    const question = QUESTION_START.exec(line)
    if (question) {
      if (current) blocks.push(current)
      current = { number: Number(question[1]), prompt: [question[2]], options: [] }
      continue
    }
    if (!current) {
      introLines.push(line)
      continue
    }
    const option = OPTION_LINE.exec(line)
    if (option) {
      const label = option[1].toUpperCase()
      const canonical = canonicalLabel(label)
      const expected = String.fromCharCode(65 + current.options.length)
      const last = current.options.at(-1)
      if (canonical === expected || (last && canonical.charCodeAt(0) > canonicalLabel(last.label).charCodeAt(0))) {
        current.options.push({ label, text: option[3] })
        continue
      }
    }
    if (current.options.length) {
      current.options.at(-1)!.text += ` ${line.trim()}`
    } else {
      current.prompt.push(line)
    }
  }
  if (current) blocks.push(current)

  const questions: QuizQuestion[] = blocks
    .map((block) => ({
      number: block.number,
      prompt: block.prompt.join('\n').trim(),
      options: block.options
        .map((option) => ({ ...option, text: option.text.trim() }))
        .filter((option) => option.text),
    }))
    .filter((question) => question.prompt)

  if (questions.length < 2) return null

  const answers = new Map<number, { label?: string; text?: string }>()
  const outroLines: string[] = []
  for (const line of keyLines) {
    if (!line.trim()) continue
    const match = ANSWER_LINE.exec(line)
    if (!match) {
      outroLines.push(line)
      continue
    }
    const number = Number(match[1])
    const rest = match[2].replace(/\*\*|__/g, '').trim()
    const letter = ANSWER_LETTER.exec(rest)
    if (letter) answers.set(number, { label: canonicalLabel(letter[1]) })
    else answers.set(number, { text: rest })
  }

  for (const question of questions) {
    const answer = answers.get(question.number)
    if (!answer) continue
    const chosen = answer.label
      ? question.options.find((option) => canonicalLabel(option.label) === answer.label)
      : undefined
    if (chosen) {
      question.answerLabel = chosen.label
    } else if (answer.text) {
      const truth = /^(true|صح|صحيح|صحیح|خطأ|خطا|غلط)(?=\s|$|[—–:,.،(])/i.exec(answer.text)
      if (truth && question.options.length < 2) {
        const isTrue = /^(true|صح|صحيح|صحیح)/i.test(truth[1])
        const arabic = /[\u0600-\u06ff]/.test(question.prompt) || /^(صح|صحيح|صحیح|خطأ|خطا|غلط)/i.test(truth[1])
        const labels = arabic ? ['صح', 'خطأ'] : ['True', 'False']
        question.options = labels.map((text, index) => ({ label: String.fromCharCode(65 + index), text }))
        question.answerLabel = isTrue ? 'A' : 'B'
        question.answerText = undefined
      } else {
        question.answerText = answer.text
      }
    }
  }

  const multipleChoice = questions.filter((question) => question.options.length >= 2)
  if (!multipleChoice.length) return null
  if (multipleChoice.some((question) => !question.answerLabel)) return null

  return {
    intro: introLines.join('\n').trim(),
    questions,
    outro: outroLines.join('\n').trim(),
  }
}

export function cleanQuizText(text: string): string {
  return String(text || '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}
