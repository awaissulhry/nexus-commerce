import { useEffect, type RefObject } from 'react'

const EDGE = 8

/** How far a box must go to the left to stand inside the screen; 0: it does. Never past the left edge. */
export const shiftInside = (box: { readonly left: number; readonly right: number }, screen: number): number => {
  const over = box.right - (screen - EDGE)
  return over <= 0 ? 0 : Math.min(over, Math.max(0, box.left - EDGE))
}

/**
 * A cell's list or chips open in a box of the grid under the page's body. The grid places the box before its content is drawn, so it counts no width: near
 * the right edge the box stood outside, and the browser moved the whole page sideways to show the field in it. Once drawn, the box comes inside.
 * (The field in it takes the focus with `preventScroll`, for the same reason.)
 */
export function useInsideScreen(content: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const box = content.current?.closest<HTMLElement>('.ag-popup-editor')
    if (!box) return
    const place = () => {
      const shift = shiftInside(box.getBoundingClientRect(), document.documentElement.clientWidth)
      if (shift > 0) box.style.left = `${Number.parseFloat(box.style.left || '0') - shift}px`
    }
    place()
    const frame = requestAnimationFrame(place)
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place)
    watch?.observe(box)
    return () => {
      cancelAnimationFrame(frame)
      watch?.disconnect()
    }
  }, [content])
}
