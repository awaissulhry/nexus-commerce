import { Box, Layers, Scissors, Shield, Shirt, Tag, type LucideIcon } from 'lucide-react'

/** What a material is, as a small picture before its name; the words stand beside it, so it says nothing to a screen reader. */
const ICON: Readonly<Record<string, { readonly icon: LucideIcon; readonly tone: string }>> = {
  LEATHER: { icon: Layers, tone: 'orange' },
  TEXTILE: { icon: Scissors, tone: 'violet' },
  LINING: { icon: Scissors, tone: 'violet' },
  MEMBRANE: { icon: Scissors, tone: 'violet' },
  PADDING: { icon: Scissors, tone: 'violet' },
  THREAD: { icon: Tag, tone: 'emerald' },
  TRIM: { icon: Tag, tone: 'emerald' },
  HARDWARE: { icon: Tag, tone: 'emerald' },
  LABEL: { icon: Tag, tone: 'emerald' },
  PROTECTOR: { icon: Shield, tone: 'slate' },
  FINISHED: { icon: Shirt, tone: 'blue' },
}

export function KindTile({ kind, tone, icon: given }: { readonly kind: string; readonly tone?: string; readonly icon?: LucideIcon }) {
  const known = ICON[kind] ?? { icon: Box, tone: 'slate' }
  const Icon = given ?? known.icon
  return (
    <span className="fw-sn-tile" data-tone={tone ?? known.tone} aria-hidden>
      <Icon size={16} />
    </span>
  )
}
