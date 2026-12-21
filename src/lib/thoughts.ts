// LOCY — this app was made by Abalayla (Ammar)

const NOISE: RegExp[] = [
  /^locy is reading/i,
  /reading your message/i,
  /thinking about what you want/i,
  /^making a plan/i,
  /writing the answer/i,
  /locy is typing/i,
  /^ready\.?$/i,
  /^locy is thinking/i,
]

export function isDecisionThought(line: string): boolean {
  const text = String(line || '').trim()
  if (!text) return false
  return !NOISE.some((pattern) => pattern.test(text))
}

const PURPOSE_VERBS: Record<string, string> = {
  explain: 'teach the topic from the book',
  study: 'walk the section part by part and revise it',
  summarize: 'summarize the section',
  quiz: 'make practice questions from the book',
  solve: 'answer the book\'s questions',
  export: 'export notes to a file',
}

export function thoughtExplanation(line: string): string {
  const text = String(line || '').trim()
  let m = /^Decided: this is about your book/i.exec(text)
  if (m) {
    if (/\(you pointed at a section of it\)/i.test(text)) {
      return 'You pointed at a section of this book, so Locy went straight to the book.'
    }
    if (/\(the follow-up check confirmed it\)/i.test(text)) {
      return 'Locy checked again and confirmed your message asks about the book, so it answered from the book.'
    }
    return 'Locy judged that your message is about the attached book, so it answers from the book\'s pages instead of general knowledge.'
  }
  if (/^Decided: chat/i.test(text)) {
    return 'Locy judged this is general chat, so it answers without reading the book.'
  }
  m = /^Purpose: (\w+)(?: \(\d+\/\d+ votes\))?(?: — ask: "(.*)")?$/i.exec(text)
  if (m) {
    const verb = PURPOSE_VERBS[m[1].toLowerCase()] || 'help you with it'
    const ask = m[2] ? ` for your ask “${m[2]}”` : ''
    return `Locy chose “${m[1]}”${ask} — so it will ${verb}.`
  }
  if (/^Purpose:/i.test(text)) {
    return 'The kind of help Locy chose for you: explain, revise, summarize, quiz, solve or export.'
  }
  const skipped = /skipped — (.+)$/i.exec(text)
  if (skipped) {
    return `Locy read these pages, judged nothing important there (${skipped[1].trim()}), and wrote nothing from them.`
  }
  if (/skipped/i.test(text)) {
    return 'Locy read these pages and judged nothing important there, so it wrote nothing from them.'
  }
  m = /^(?:Found|Locy understood): (.+?) \(pp\. (.+)\)$/i.exec(text)
  if (m) {
    return `Locy located ${m[1]} at pp. ${m[2]}. Everything taught in this answer comes from those pages.`
  }
  if (/^Found\b/i.test(text) || /Locy understood:/i.test(text)) {
    return 'The exact pages Locy located in the book for your ask. Everything in the answer is taught from these pages.'
  }
  m = /^Wrote part .*?— (pp\. .+)$/i.exec(text)
  if (m) {
    return `Locy read ${m[1]}, found them important, taught them, and saved that part into the notes.`
  }
  if (/^Wrote part/i.test(text)) {
    return 'Locy taught this part and saved it into the notes.'
  }
  if (/^Part \d+ of \d+.*pp\./i.test(text)) {
    return 'Locy is reading these pages now and keeping what matters for your answer.'
  }
  if (/^Reading pp\./i.test(text)) {
    return 'Locy opened these pages to teach from them.'
  }
  return ''
}
