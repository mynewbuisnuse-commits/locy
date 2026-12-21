// LOCY — this app was made by Abalayla (Ammar)

const SESSION_TAGS = ['Study', 'Coding', 'Research', 'Book', 'Chat'] as const
export type SessionTag = typeof SESSION_TAGS[number]

export function detectSessionTag(file?: { ext?: string; path?: string; name?: string }, firstMessage?: string): SessionTag {
  if (!file && !firstMessage) return 'Chat'
  
  const name = (file?.path || file?.name || '').toLowerCase()
  const msg = (firstMessage || '').toLowerCase().trim()
  
  const codeExts = ['.js','.ts','.py','.java','.c','.cpp','.go','.rs','.rb','.php','.swift','.kt','.scala','.hs','.r','.m','.pl','.lua','.sh','project','.env','.json','.xml','.html','.css']
  if (codeExts.some(ext => name.endsWith(ext))) return 'Coding'
  if (/workspace|project|src\/|lib\/|app\.js|main\.py/i.test(name)) return 'Coding'
  if (/برمج|كود|function|class |import |bug|fix|error|\bcode\b/.test(msg)) return 'Coding'
  
  if (/search? for|ابحث عن|research|بحث|دراسة حالة|قراءة سريعة/.test(msg)) return 'Research'
  
  const bookExts = ['.pdf','.epub','.djvu','.cbz']
  if (bookExts.some(ext => name.endsWith(ext)) && !/\bexam|quiz|test/i.test(msg)) return 'Book'
  
  if (/\bexam|quiz|test|امتحان|اختبار/.test(msg)) return 'Study'
  if (/\b.summarize|summary|ملخص|شرح|explain|اشرح/.test(msg)) return 'Study'
  
  if (file && msg.length > 10) return 'Study'
  
  return 'Chat'
}

export function sessionTabList(tag: SessionTag): string[] {
  switch (tag) {
    case 'Study':   return ['Chat', 'Summaries', 'Exams', 'Flashcards', 'My Mistakes']
    case 'Coding':  return ['Chat', 'Code', 'Suggested Code']
    case 'Research':return ['Chat', 'References', 'Outline', 'Drafts', 'Final']
    case 'Book':    return ['Chat', 'Chapter Summaries', 'Saved Quotes']
    default:        return ['Chat']
  }
}

export function autoSessionTitle(firstMessage?: string, sourceName?: string): string {
  if (sourceName) {
    const base = sourceName.replace(/\.(pdf|txt|docx?|epub)$/i, '')
    return base.slice(0, 60)
  }
  if (firstMessage) {
    return firstMessage.replace(/\s+/g, ' ').trim().slice(0, 72)
  }
  return 'Untitled conversation'
}
