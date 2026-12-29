import { useEffect } from 'react'
import { pageTurns } from '../router-guard/turn'

/**
 * Brings a program that this page needs only after a press (the table of another tab) when the page has what it asked for itself: the page stands sooner,
 * and the press finds it here. `load`: one and the same function for each drawing, `bring` of the part (later-part.tsx).
 */
export function useLater(load: () => Promise<unknown>): void {
  useEffect(() => {
    let gone = false
    const again = () => void load().catch(() => undefined)
    void pageTurns()
      .comes()
      .then(() => (gone ? undefined : load()))
      // The press asks again; before it, the network that is back.
      .catch(() => (gone ? undefined : window.addEventListener('online', again, { once: true })))
    return () => {
      gone = true
      window.removeEventListener('online', again)
    }
  }, [load])
}
