import { useEffect, useRef, type RefObject } from 'react'
import { useToast } from '@nexus/ui/components'
import { seenOnly } from './seen-only'

/** Long enough for two short sentences: the line where it stands is out of sight. */
export const SAID_MS = 8_000

interface Span {
  readonly top: number
  readonly bottom: number
}
/** Is some of it between the top and the bottom of what the person sees? */
export const inSight = (part: Span, seen: Span): boolean => part.bottom > seen.top && part.top < seen.bottom

/** What is seen around a part: inside all that scrolls or cuts around it (a page, a window), under the bar and the head that stays (lib/head-room). */
export function seenAround(part: Element): Span {
  const seen = { top: 0, bottom: window.innerHeight }
  for (let up = part.parentElement; up && up !== document.body; up = up.parentElement) {
    if (getComputedStyle(up).overflowY === 'visible') continue
    const box = up.getBoundingClientRect()
    seen.top = Math.max(seen.top, box.top)
    seen.bottom = Math.min(seen.bottom, box.bottom)
  }
  const head = Number.parseFloat(getComputedStyle(part).getPropertyValue('--fw-head-room')) || 0
  return { top: seen.top + head, bottom: seen.bottom }
}

/**
 * A page that says what a press did in a line at its top: for somebody who pressed far down it said nothing. The line stays; when it is out of sight the same
 * words are also said at the foot of the window, where every message stands. `turn`: one more each time something is said, so the same words twice are said twice.
 */
export function useSaidInSight<E extends HTMLElement>(words: string | null, turn = 0): RefObject<E | null> {
  const line = useRef<E>(null)
  const { toast } = useToast()
  useEffect(() => {
    const part = line.current
    if (words && part && !inSight(part.getBoundingClientRect(), seenAround(part))) toast(seenOnly(words), 'info', { duration: SAID_MS })
  }, [words, turn, toast])
  return line
}
