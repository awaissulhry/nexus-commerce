'use client'

/**
 * The design system's calendar, on a page of advertising: Esc shuts it, and where the window has no room for two months
 * beside each other it opens over the page, from edge to edge (`parts.css`), never out of it. Beside the right edge (in the
 * head of a page) it moves to the left by what it would stand out.
 */
import { useEffect, useRef, type ComponentProps, type KeyboardEvent } from 'react'
import { DateRangePicker } from '@/design-system/components'
import './parts.css'

export function Dates(props: ComponentProps<typeof DateRangePicker>) {
  const box = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const put = () => {
      const pop = box.current?.querySelector<HTMLElement>('.nds-dp-pop'); if (!pop) return
      // The page scrolls in its own box: the edge is where the scroll bar of that box begins, not the edge of the window.
      const page = pop.closest<HTMLElement>('.h10-main')
      pop.style.marginLeft = ''
      // A day that takes the focus while the calendar still stands out makes the page slide to it: then it seems to have room.
      if (page?.scrollLeft) page.scrollLeft = 0
      const edge = page ? page.getBoundingClientRect().left + page.clientWidth : document.documentElement.clientWidth
      const at = pop.getBoundingClientRect(), out = at.right - (edge - 8)
      if (out > 0) pop.style.marginLeft = `${-Math.min(out, Math.max(0, at.left - 8))}px`
    }
    // At once, before it is painted; and once more when the focus has found its day.
    let next = 0
    const again = () => { put(); cancelAnimationFrame(next); next = requestAnimationFrame(put) }
    const opens = new MutationObserver(again)
    opens.observe(box.current!, { childList: true, subtree: true }); window.addEventListener('resize', put)
    return () => { opens.disconnect(); cancelAnimationFrame(next); window.removeEventListener('resize', put) }
  }, [])
  const onKeyDown = (e: KeyboardEvent<HTMLSpanElement>) => {
    const open = e.key === 'Escape' ? e.currentTarget.querySelector<HTMLButtonElement>('[aria-expanded="true"]') : null
    if (open) { e.stopPropagation(); open.click(); open.focus() }
  }
  return <span ref={box} className="ads-dates" onKeyDown={onKeyDown}><DateRangePicker {...props} /></span>
}
