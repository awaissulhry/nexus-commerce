import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { scrollWay } from '../less-motion/scroll-way'

/**
 * What a press opens in another part of the page comes into sight. A day pressed at the top of a list opened its answer under the whole list and its
 * legend: for the person nothing happened. `show()` after the press; the page moves only when the part is not in sight, and only as far as it must.
 */
export function useIntoSight<E extends HTMLElement>(): readonly [RefObject<E | null>, () => void] {
  const part = useRef<E>(null)
  const [asked, setAsked] = useState(0)
  useEffect(() => {
    if (asked === 0) return
    void part.current?.scrollIntoView?.({ block: 'nearest', behavior: scrollWay() })
  }, [asked])
  return [part, useCallback(() => setAsked((times) => times + 1), [])]
}
