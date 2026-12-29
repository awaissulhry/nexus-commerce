'use client'

import { forwardRef, useState } from 'react'
import { FileText, Film, ImageOff, Play } from 'lucide-react'
import { cdnFit } from '@/design-system/lib/cdn-image'
import { Button, type ButtonProps } from '@/design-system/primitives'
import s from './press.module.css'

/** A picture or a line that is pressed as a whole: the DS button without its box (focus ring, keys and `heldReason` are its own). */
export const Press = forwardRef<HTMLButtonElement, ButtonProps>(function Press(props, ref) {
  return <Button ref={ref} variant="quiet" inline block wrap {...props} />
})

export interface PictureSource { url: string | null; kind?: string; poster?: string | null }
/** One picture in a box, at the size of the box. What cannot be shown says so with an icon, never with an empty box. */
export function Picture({ source, px = 160, alt = '', fit = 'cover', className }: { source: PictureSource | null | undefined; px?: number; alt?: string; fit?: 'cover' | 'contain'; className?: string }) {
  const [failed, setFailed] = useState<string | null>(null)
  const kind = source?.kind ?? 'photo', url = kind === 'photo' ? source?.url ?? null : kind === 'video' ? source?.poster ?? null : null
  if (!url || failed === url) return <span className={`${s.none} ${className ?? ''}`} role={alt ? 'img' : undefined} aria-label={alt || undefined}>{kind === 'video' ? <Film size={20} aria-hidden /> : kind === 'file' ? <FileText size={22} aria-hidden /> : <ImageOff size={18} aria-hidden />}</span>
  return <img className={`${s.picture} ${className ?? ''}`} data-fit={fit} src={cdnFit(url, px)} alt={alt} draggable={false} loading="lazy" decoding="async" onError={() => setFailed(url)} />
}
export const PlayMark = () => <Play size={12} aria-hidden />
