import { useEffect, type RefObject } from 'react'

const EDGE = 8

/** How far a box must go back (to the left, or up) to stand inside the screen; 0: it does. Never past the near edge. */
export const shiftInside = (box: { readonly from: number; readonly to: number }, screen: number): number => {
  const over = box.to - (screen - EDGE)
  return over <= 0 ? 0 : Math.min(over, Math.max(0, box.from - EDGE))
}

/**
 * A cell's list or chips open in a box of the grid under the page's body. The grid places the box before its content is drawn, so it counts no width: near
 * the right edge the box stood outside, and the browser moved the whole page sideways to show the field in it. Once drawn, the box comes inside.
 * The lower edge too: the grid looks once, so choices that come later (they are still being read, or the list grows) ended under the screen.
 * (The field in it takes the focus with `preventScroll`, for the same reason.)
 */
export function useInsideScreen(content: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const box = content.current?.closest<HTMLElement>('.ag-popup-editor')
    if (!box) return
    const place = () => {
      const at = box.getBoundingClientRect()
      const left = shiftInside({ from: at.left, to: at.right }, document.documentElement.clientWidth)
      const up = shiftInside({ from: at.top, to: at.bottom }, document.documentElement.clientHeight)
      if (left > 0) box.style.left = `${Number.parseFloat(box.style.left || '0') - left}px`
      if (up > 0) box.style.top = `${Number.parseFloat(box.style.top || '0') - up}px`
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
