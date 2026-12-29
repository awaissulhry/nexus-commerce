import { useEffect, useState } from 'react'

/** Is the window at most this wide? For a table whose columns must fit beside each other; what a style file can do stays there. */
export function useSmall(most: number): boolean {
  const media = `(max-width: ${most}px)`, [small, setSmall] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(media).matches)
  useEffect(() => {
    const m = window.matchMedia(media), told = () => setSmall(m.matches)
    told(); m.addEventListener('change', told); return () => m.removeEventListener('change', told)
  }, [media])
  return small
}
