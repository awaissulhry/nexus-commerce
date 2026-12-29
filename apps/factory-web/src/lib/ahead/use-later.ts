import { useEffect } from 'react'
import { pageTurns } from '../router-guard/turn'

/**
 * Brings a program that this page needs only after a press (the table of another tab) when the page has what it asked for itself: the page stands sooner,
 * and the press finds it here. `load`: one and the same function for each drawing, the one that the part's `dynamic(…)` has.
 */
export function useLater(load: () => Promise<unknown>): void {
  useEffect(() => {
    let gone = false
    void pageTurns()
      .comes()
      .then(() => (gone ? undefined : load()))
      .catch(() => undefined) // the press asks again
    return () => void (gone = true)
  }, [load])
}
