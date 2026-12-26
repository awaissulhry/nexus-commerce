import { useLayoutEffect, type RefObject } from 'react'

/** The room of a count: the most it had while the page is open, so that a filter that makes it shorter moves nothing beside it. */
export const steadyRoom = (most: number, now: number): { most: number; hold: number | null } => (now >= most - 0.5 ? { most: Math.max(most, now), hold: null } : { most, hold: most })

/**
 * The counts in the tabs of a list ("Campaigns 272") keep their room when a filter makes them shorter: the tab that a person
 * is about to press stays where it is. `counts` says when they are new.
 */
export function useSteadyCounts(box: RefObject<HTMLElement | null>, counts: string): void {
  useLayoutEffect(() => {
    box.current?.querySelectorAll<HTMLElement>('.nds-tab-count').forEach((el) => {
      // at once: with movements switched off a11y.css makes each change a very short transition, and its old width would be measured
      el.style.transitionProperty = 'none'; el.style.minWidth = ''
      const { most, hold } = steadyRoom(Number(el.dataset.most ?? 0), el.getBoundingClientRect().width)
      el.dataset.most = String(most)
      if (hold) el.style.minWidth = `${hold}px`
    })
  }, [box, counts])
}
