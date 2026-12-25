import { useCallback } from 'react'

/**
 * A docked table takes the height that is left under what stands above it. That grows after a press: a chip more, a warning, a
 * second line. Its real height is written on the page as `--pr-above`, so the foot of the table never leaves the screen.
 */
export const useAbove = () => useCallback((above: HTMLElement | null) => {
  const page = above?.parentElement
  if (!above || !page) return
  const write = () => page.style.setProperty('--pr-above', `${Math.ceil(above.getBoundingClientRect().height)}px`)
  write()
  const seen = new ResizeObserver(write)
  seen.observe(above)
  return () => seen.disconnect()
}, [])
