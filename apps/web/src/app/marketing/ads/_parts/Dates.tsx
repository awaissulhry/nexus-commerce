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
      // At once, not as a movement: for a person who switched movements off a11y.css makes each change a very short transition,
      // and the place measured in it is still the old one.
      pop.style.transitionProperty = 'none'; pop.style.marginLeft = ''
      // The page scrolls in its own box: the edge is where the scroll bar of that box begins, not the edge of the window.
      const page = pop.closest<HTMLElement>('.h10-main'), edge = page ? page.getBoundingClientRect().left + page.clientWidth : document.documentElement.clientWidth
      const at = pop.getBoundingClientRect(), out = at.right - (edge - 8)
      if (out > 0) pop.style.marginLeft = `${-Math.min(out, Math.max(0, at.left - 8))}px`
    }
    const opens = new MutationObserver(put)
    opens.observe(box.current!, { childList: true, subtree: true }); window.addEventListener('resize', put)
    return () => { opens.disconnect(); window.removeEventListener('resize', put) }
  }, [])
  const onKeyDown = (e: KeyboardEvent<HTMLSpanElement>) => {
    const open = e.key === 'Escape' ? e.currentTarget.querySelector<HTMLButtonElement>('[aria-expanded="true"]') : null
    if (open) { e.stopPropagation(); open.click(); open.focus() }
  }
  return <span ref={box} className="ads-dates" onKeyDown={onKeyDown}><DateRangePicker {...props} /></span>
}
