import { useEffect, useRef, useState } from 'react'

/** Longer than a double click, shorter than anybody reads: so long a request that came into the open window stands there before it takes an answer. */
export const STANDS_MS = 800

/**
 * After a yes the next request opens in the same window, with its buttons and its keys in the same place. The end of the last press (a finger that
 * stays on the key, a second press right behind the first, a double click) must never answer the next one. So a request takes an answer only when it
 * is read (`read`: its id; null: still reading, or not read), and one that came while the window was open has stood there for a moment. A key counts
 * once, when it goes down: held, or not let go since the request before, it is nothing; so is Enter or the space bar held on a button. A key that
 * opened a window and stays down writes nothing into its first field.
 */
export function useReadFirst(read: string | null): { readonly waits: boolean; readonly counts: (event: Pick<KeyboardEvent, 'key' | 'repeat'>) => boolean } {
  const [stands, setStands] = useState(read)
  const down = useRef(new Set<string>())
  useEffect(() => {
    if (read === null || read === stands) return
    const timer = setTimeout(() => setStands(read), STANDS_MS)
    return () => clearTimeout(timer)
  }, [read, stands])
  useEffect(() => {
    const letGo = (event: KeyboardEvent) => void down.current.delete(event.key.toLowerCase())
    const none = () => down.current.clear()
    const held = (event: KeyboardEvent) => {
      if (!event.repeat) return
      const onButton = (event.key === 'Enter' || event.key === ' ') && (event.target as HTMLElement | null)?.closest?.('button')
      if (onButton || down.current.has(event.key.toLowerCase())) event.preventDefault()
    }
    window.addEventListener('keydown', held, true)
    window.addEventListener('keyup', letGo)
    window.addEventListener('blur', none)
    return () => {
      window.removeEventListener('keydown', held, true)
      window.removeEventListener('keyup', letGo)
      window.removeEventListener('blur', none)
    }
  }, [])
  const waits = read === null || read !== stands
  const counts = (event: Pick<KeyboardEvent, 'key' | 'repeat'>): boolean => {
    const key = event.key.toLowerCase()
    if (event.repeat || down.current.has(key)) return false
    down.current.add(key)
    return !waits
  }
  return { waits, counts }
}
