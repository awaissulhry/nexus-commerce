'use client'

/**
 * A table wider than its card says so (glitch hunt 2026-12-07, gh-b-19 VS1). macOS hides a scrollbar until you scroll, so
 * the column under a pinned "More" / "Actions" — or past the card's edge — was simply cut ("Activ", "Open the d", a ⋯
 * halved) with nothing to say there was more. This marks the grid's wrapper `data-more-start` / `data-more-end` while
 * columns lie beyond that edge of AG's scroll box; `theme/grid.css` turns the marks into a fade at that edge and a lift
 * on the pinned part with columns under it. The rule is the scrolling tab strip's (`components/tabsScroll.ts`
 * `stripEdges`: a pixel of rounding is not "more").
 *
 * Direct DOM writes, only on a change and at most once a frame: no React state, no re-render while scrolling. It follows
 * the scroll box's scroll and size and the width of what it scrolls (columns resized, shown, hidden); `refresh` is called
 * on the grid's own events, which also find the box once AG has built it.
 */
import { useCallback, useEffect, useRef, type RefObject } from 'react'
import { stripEdges } from '../../components/tabsScroll'

/** AG 36's scroll box in a NexusGrid: the header and every row scroll sideways in it (the pinned parts are sticky inside). */
export const GRID_VIEWPORT = '.ag-grid-viewport'
/** What it scrolls: AG sets its width to the columns' (`setGridScrollableAreaWidth`). */
const GRID_SCROLLED = '.ag-grid-scrollable-area'

export const MORE_START = 'data-more-start'
export const MORE_END = 'data-more-end'

export function useScrollEdges(wrapRef: RefObject<HTMLElement | null>): () => void {
  const live = useRef<{ refresh: () => void } | null>(null)
  useEffect(() => {
    const wrap = wrapRef.current
    if (!wrap) return
    let box: HTMLElement | null = null
    let frame = 0
    const mark = () => {
      frame = 0
      const edges = box && box.isConnected ? stripEdges(box) : { start: false, end: false }
      for (const [attr, on] of [[MORE_START, edges.start], [MORE_END, edges.end]] as const) {
        if (on !== wrap.hasAttribute(attr)) wrap.toggleAttribute(attr, on)
      }
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(mark) }
    const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule)
    const refresh = () => {
      const next = wrap.querySelector<HTMLElement>(GRID_VIEWPORT)
      if (next !== box) {
        box?.removeEventListener('scroll', schedule)
        sizes?.disconnect()
        box = next
        if (box) {
          box.addEventListener('scroll', schedule, { passive: true })
          sizes?.observe(box)
          const scrolled = box.querySelector<HTMLElement>(GRID_SCROLLED)
          if (scrolled) sizes?.observe(scrolled)
        }
      }
      schedule()
    }
    live.current = { refresh }
    refresh()
    return () => {
      live.current = null
      box?.removeEventListener('scroll', schedule)
      sizes?.disconnect()
      if (frame) cancelAnimationFrame(frame)
      wrap.removeAttribute(MORE_START)
      wrap.removeAttribute(MORE_END)
    }
  }, [wrapRef])
  return useCallback(() => live.current?.refresh(), [])
}
