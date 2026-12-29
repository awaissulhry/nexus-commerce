import { useEffect, useRef, type RefObject } from 'react'
import { useToast } from '@nexus/ui/components'

/** Long enough for two short sentences: the line where it stands is out of sight. */
export const SAID_MS = 8_000

/** Is some of it between the top and the bottom of what the person sees? What stands under the page's head counts as seen: the head is not high. */
export const inSight = (box: { readonly top: number; readonly bottom: number }, high: number): boolean => box.bottom > 0 && box.top < high

/**
 * A page that says what a press did in a line at its top: for somebody who pressed far down it said nothing. The line stays; when it is out of sight the same
 * words are also said at the foot of the window, where every message stands.
 */
export function useSaidInSight<E extends HTMLElement>(words: string | null): RefObject<E | null> {
  const line = useRef<E>(null)
  const { toast } = useToast()
  useEffect(() => {
    const box = line.current?.getBoundingClientRect()
    if (words && box && !inSight(box, window.innerHeight)) toast(words, 'info', { duration: SAID_MS })
  }, [words, toast])
  return line
}
