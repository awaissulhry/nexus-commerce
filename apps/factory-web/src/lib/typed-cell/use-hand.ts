import { useCallback, useEffect, useRef } from 'react'

/**
 * Whether the person did something since a press. A "no" of the server can come late: the person already types in the next cell, and to open the refused one
 * under their hand would end that typing, send half of it, and put the next keys into the wrong cell. So a late answer opens nothing.
 * `mark()` at the press; the function it gives says later: no key and no click came since.
 */
export function useHand(): () => () => boolean {
  const moves = useRef(0)
  useEffect(() => {
    const moved = () => void (moves.current += 1)
    for (const type of ['keydown', 'pointerdown'] as const) window.addEventListener(type, moved, true)
    return () => {
      for (const type of ['keydown', 'pointerdown'] as const) window.removeEventListener(type, moved, true)
    }
  }, [])
  return useCallback(() => {
    const at = moves.current
    return () => moves.current === at
  }, [])
}
