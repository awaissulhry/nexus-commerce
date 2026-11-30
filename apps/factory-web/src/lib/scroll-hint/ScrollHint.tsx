'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { MORE_BUTTON_PX, NO_EDGE, hasMoreRight, oneViewStep, sameEdge, type Edge } from './model'
import { useScrollHintWords } from './words'
import './scroll-hint.css'

/**
 * owr-b-13 13.4 (look S4 K6) — the design's sideways-scroll hint (prototype js/app.js:321-326 `sheetEdge`, css/v2.css:1380-1383
 * `.sheetmore`; P1 on a PC, A8 / A14 on a phone): while a grid or a strip still has more to the right, a soft edge on its right side and a
 * small round "›" on it; nothing once the end is in sight. The design draws the "›" as decoration; here it is also a real button (its
 * name in en + it): a press, a tap or Enter scrolls one view to the right — smooth, or at once when the reader asks for reduced motion.
 *
 * Wrap the thing that scrolls. Without `scroller` the hint draws its own scroll box around the children; with `scroller` (a CSS selector
 * inside the children, e.g. a grid's viewport) it reads and moves that element. The edge covers the scroll box's height without its own
 * scroll bar, as the design measures it (`clientHeight`).
 */
export function ScrollHint({ children, scroller, label, className }: { readonly children: ReactNode; readonly scroller?: string; readonly label?: string; readonly className?: string }): ReactNode {
  const words = useScrollHintWords()
  const host = useRef<HTMLDivElement>(null)
  const [edge, setEdge] = useState<Edge>(NO_EDGE)

  const target = useCallback((): HTMLElement | null => {
    const root = host.current
    if (!root) return null
    return root.querySelector<HTMLElement>(scroller ?? ':scope > .fw-shint-scroll')
  }, [scroller])

  const measure = useCallback((): void => {
    const root = host.current
    const box = target()
    if (!root || !box) {
      setEdge((before) => (sameEdge(before, NO_EDGE) ? before : NO_EDGE))
      return
    }
    const top = Math.round(box.getBoundingClientRect().top - root.getBoundingClientRect().top) + box.clientTop
    const next: Edge = { on: hasMoreRight(box), top, height: box.clientHeight }
    setEdge((before) => (sameEdge(before, next) ? before : next))
  }, [target])

  useEffect(() => {
    const root = host.current
    if (!root) return undefined
    measure()
    // a scroll inside (any element: a grid scrolls its own viewport) or a new size of the window, the box or its content
    const onChange = (): void => measure()
    root.addEventListener('scroll', onChange, { capture: true, passive: true })
    window.addEventListener('resize', onChange)
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(onChange)
    if (observer) {
      observer.observe(root)
      const box = target()
      if (box) {
        observer.observe(box)
        if (box.firstElementChild) observer.observe(box.firstElementChild)
      }
    }
    return () => {
      root.removeEventListener('scroll', onChange, { capture: true })
      window.removeEventListener('resize', onChange)
      observer?.disconnect()
    }
  }, [measure, target])

  // the content may grow without a new size (rows arrive, a column is shown): look again after every drawing (no state when unchanged)
  useEffect(() => {
    measure()
  })

  const onMore = (): void => {
    const box = target()
    if (!box) return
    const still = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    box.scrollBy({ left: oneViewStep(box.clientWidth), behavior: still ? 'auto' : 'smooth' })
  }

  return (
    <div ref={host} className={['fw-shint', className ?? ''].filter(Boolean).join(' ')} data-more={edge.on ? 'true' : 'false'}>
      {scroller ? children : <div className="fw-shint-scroll">{children}</div>}
      <span className="fw-shint-edge" aria-hidden="true" style={{ top: edge.top, height: edge.height }} />
      <button type="button" className="fw-shint-more" aria-label={label ?? words('more')} style={{ top: edge.top + (edge.height - MORE_BUTTON_PX) / 2 }} onClick={onMore}>
        <span aria-hidden="true">›</span>
      </button>
    </div>
  )
}
