// LOCY — this app was made by Abalayla (Ammar)
import { persona as personaShared } from '../../electron/lib/persona.js'

export type PersonaVoice = 'warm' | 'plain' | 'dry'

interface PersonaOptions {
  voice?: PersonaVoice
  language?: string
  compact?: boolean
  modelLabel?: string
  placement?: 'device' | 'cloud'
}

const personaSharedTyped = personaShared as unknown as (options?: PersonaOptions) => string

export function persona({ voice = 'warm', language = 'auto', compact = false, modelLabel, placement }: PersonaOptions = {}): string {
  return personaSharedTyped({ voice, language, compact, modelLabel, placement })
}
