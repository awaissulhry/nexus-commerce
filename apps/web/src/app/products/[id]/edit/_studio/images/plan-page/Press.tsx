'use client'

import { forwardRef, useState } from 'react'
import { Film, ImageOff } from 'lucide-react'

import { cdnFit } from '@/design-system/lib/cdn-image'
import { Button, type ButtonProps } from '@/design-system/primitives'
import s from './mediaPage.module.css'

/**
 * A picture (or a line) that is pressed as a whole (2026-12-24): the DS button without its box — the focus ring, the keys and
 * `heldReason` are the DS's — around content that draws itself. The board, the places and the library use it, so there is no
 * hand-made button on this page.
 */
export const Press = forwardRef<HTMLButtonElement, ButtonProps>(function Press(props, ref) {
  return <Button ref={ref} variant="quiet" inline block {...props} />
})

export interface PhotoSource { url: string | null; mediaType?: string; posterUrl?: string | null }
/** One picture in a box, at the size of the box; what cannot be shown says so with an icon. */
export function Photo({ photo, px = 160, alt = '', eager = false }: { photo: PhotoSource | null | undefined; px?: number; alt?: string; eager?: boolean }) {
  const [failed, setFailed] = useState<string | null>(null)
  const video = photo?.mediaType === 'VIDEO', url = video ? photo?.posterUrl ?? null : photo?.url ?? null
  if (!url || failed === url) return <span className={s.noPhoto} role={alt ? 'img' : undefined} aria-label={alt || undefined}>{video ? <Film size={18} aria-hidden /> : <ImageOff size={16} aria-hidden />}</span>
  return <img className={s.photo} src={cdnFit(url, px)} alt={alt} draggable={false} loading={eager ? 'eager' : 'lazy'} decoding="async" onError={() => setFailed(url)} />
}
