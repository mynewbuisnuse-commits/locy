// LOCY — this app was made by Abalayla (Ammar)
import { cn } from '@/lib/utils'

export type MascotMood =
  | 'happy' | 'excited' | 'thinking' | 'sad' | 'surprised' | 'confused' | 'shy'
  | 'front' | 'wave' | 'point' | 'thumbs' | 'ponder' | 'cheer' | 'tablet' | 'jump' | 'sit'
  | 'angry' | 'run' | 'love' | 'nap'

export function Mascot({ mood, size = 96, bob = false, sleepy = false, zzz = false, className }: {
  mood: MascotMood
  size?: number | string
  bob?: boolean
  sleepy?: boolean
  zzz?: boolean
  className?: string
}) {
  const image = (
    <img
      className={cn('mascot', bob && 'mascot--bob', !(sleepy || zzz) && className)}
      src={`./mascot/${sleepy ? 'shy' : mood}.webp`}
      alt=""
      aria-hidden="true"
      draggable={false}
      decoding="async"
      style={{ height: size }}
    />
  )
  if (!sleepy && !zzz) return image
  return (
    <span className={cn('mascot-sleepy', className)} aria-hidden="true">
      {image}
      <i className="zzz"><b>z</b><b>z</b><b>z</b></i>
    </span>
  )
}
