import { useLayoutEffect, type RefObject } from 'react'

/**
 * A sheet is as high as the window has room for it under what stands above it (the design system's GridSheet), so its foot and its slider are on the screen.
 * The design system measures that once, as the sheet is drawn. On a page where something above it comes later or grows (a notice over the whole office, the
 * counters, the open filters) it is measured here, on every such change, and the sheets inside `page` take it (`--nds-grid-sheet-dock`).
 */
export function useSheetRoom(page: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const root = page.current
    if (!root || typeof ResizeObserver === 'undefined') return
    const around: HTMLElement[] = []
    for (let at: HTMLElement | null = root; at; at = at.parentElement) around.push(at)
    let before = -1
    const measure = () => {
      const sheet = root.querySelector('.nds-grid-sheet')
      if (!sheet) return
      // Where it begins while nothing around it is scrolled.
      const top = Math.round(sheet.getBoundingClientRect().top + around.reduce((sum, one) => sum + one.scrollTop, 0))
      if (top !== before) root.style.setProperty('--nds-grid-sheet-dock', `${(before = top)}px`)
    }
    measure()
    // What stands above the sheet is in one of these: the page grows with it, and a notice over the whole office makes the part that scrolls lower.
    const observer = new ResizeObserver(measure)
    for (const one of around) observer.observe(one)
    window.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [page])
}
