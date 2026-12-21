// LOCY — this app was made by Abalayla (Ammar)
import { t } from '@/lib/i18n';
import { isLucy, LUCY_VOICE, type Mood, rosterFor } from '@/lib/roster';

export function Persona({ id, size = 48, mood }: { id: string; size?: number; mood?: Mood }) {
  const lucy = isLucy(id)
  const entry = lucy ? null : rosterFor(id)
  return (
    <span
      className="persona persona--mascot"
      style={{ width: size, height: size, background: entry?.tint }}
      aria-hidden="true"
    >
      <img src={`./mascot/${mood ?? entry?.mood ?? 'happy'}.webp`} alt="" draggable={false} />
    </span>
  )
}

export function voiceFor(id: string): string {
  return t(isLucy(id) ? LUCY_VOICE : rosterFor(id).voice)
}

