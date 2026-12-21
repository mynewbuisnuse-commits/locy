// LOCY — this app was made by Abalayla (Ammar)

import type { Section } from './types'

interface NotesFile {
  target: string
  title: string
  write(markdown: string): Promise<void>
}

export function createNotesFile(target: string, title: string, write: (path: string, text: string) => Promise<void>): NotesFile {
  return {
    target,
    title,
    async write(markdown: string) {
      await write(target, markdown)
    },
  }
}

export function renderNotes(title: string, sections: Section[]): string {
  const written = sections.filter((section) => String(section.text || '').trim())
  const first = written[0]?.pages?.[0]
  const lastSection = written[written.length - 1]
  const last = lastSection?.pages?.[lastSection.pages.length - 1]
  const span = first && last ? ` · pp. ${first}–${last}` : ''
  const head = `# ${title}\n\n> Locy's revision notes${span} · ${written.length} part${written.length === 1 ? '' : 's'}\n`
  if (!written.length) return `${head}\n_No readable text yet._\n`
  const body = written.map((section) => section.text.trim()).join('\n\n')
  return `${head}\n${body}\n`
}

export function notesProgress(sections: Section[]): string {
  if (!sections.length) return 'Starting the notes'
  const last = sections[sections.length - 1]
  return `${sections.length} section${sections.length === 1 ? '' : 's'} written · last ${last.label}`
}
