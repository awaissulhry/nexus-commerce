/** Messages — does this part have at least `px` of room? It follows the side bar and the window, not the screen's width. */
import { useCallback, useState } from 'react'

export function useRoom(px: number): { ref: (el: HTMLElement | null) => void | (() => void); roomy: boolean } {
  const [roomy, setRoomy] = useState(true)
  const ref = useCallback((el: HTMLElement | null) => {
    if (!el) return
    const observer = new ResizeObserver(([entry]) => setRoomy(entry.contentRect.width >= px))
    observer.observe(el)
    return () => observer.disconnect()
  }, [px])
  return { ref, roomy }
}
