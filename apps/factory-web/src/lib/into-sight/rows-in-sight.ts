import { useEffect } from 'react'
import { scrollWay } from '../less-motion/scroll-way'
import { seenAround } from './use-said-in-sight'

/**
 * The tiles at the top of a page ("On hold 3") choose the rows of the list below them. On a tablet, or with a chart between, that list begins under the foot
 * of the window: for the person the press did nothing. After a tile is chosen the page moves just as far as the first rows need, and not at all when they are
 * seen already. One place for every page with tiles (the shells of the office and the portal).
 */
const TILE = 'button.nds-metric'
const LIST = '.fw-list-grid, .fw-list-state, .nds-ag-wrap, .nds-cardlist'
/** On a phone the search and the count stand over the cards. */
const CARDS = '.nds-cardlist-cards'
/** The head of the list and about three rows, or the first cards. */
export const FIRST_ROWS = 260
/** The page has drawn what was chosen. */
const DRAWN_MS = 350

/** How far the page has to go down so that the first rows of a list are seen; 0: they are. */
export function wayTo(list: { readonly top: number; readonly bottom: number }, seenBottom: number): number {
  const end = Math.min(list.bottom, list.top + FIRST_ROWS)
  return Math.max(0, Math.round(end - seenBottom))
}

function scrollerOf(part: Element): Element | null {
  for (let up = part.parentElement; up; up = up.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(up).overflowY) && up.scrollHeight > up.clientHeight + 1) return up
  }
  return document.scrollingElement
}

export function useRowsInSight(): void {
  useEffect(() => {
    let later: ReturnType<typeof setTimeout> | undefined
    const pressed = (event: MouseEvent) => {
      const tile = (event.target as Element | null)?.closest?.<HTMLElement>(TILE)
      if (!tile) return
      const where = window.location.pathname
      clearTimeout(later)
      later = setTimeout(() => {
        // Taken back, a window that opened, another page: nothing was chosen here.
        if (!tile.isConnected || !tile.classList.contains('active') || where !== window.location.pathname || document.querySelector('[aria-modal="true"]')) return
        const list = Array.from((tile.closest('main') ?? document).querySelectorAll(LIST)).find((one) => tile.compareDocumentPosition(one) & Node.DOCUMENT_POSITION_FOLLOWING && one.getClientRects().length > 0)
        if (!list) return
        const top = wayTo((list.querySelector(CARDS) ?? list).getBoundingClientRect(), seenAround(tile).bottom)
        if (top > 0) void scrollerOf(tile)?.scrollBy({ top, behavior: scrollWay() })
      }, DRAWN_MS)
    }
    document.addEventListener('click', pressed)
    return () => {
      clearTimeout(later)
      document.removeEventListener('click', pressed)
    }
  }, [])
}
