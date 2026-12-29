/**
 * Rows that grow with their words (`autoHeight` columns). The design system keeps such words away until their row is high enough, so that rows never
 * lie on each other. It looks once, when the first rows are drawn. A column that comes later (switched on in Customise, or back when the window
 * beside the list is closed) was never looked at again, and its cells stayed empty. Here a list of ours looks again each time its columns or its rows change:
 * `data-rows-stand` on the grid (shell/grid-edges.css) says that the words may show.
 */

/** What the design system says while it still waits. */
const WAITS = 'data-rows-measured'
const STAND = 'data-rows-stand'
/** Whatever the rows do: after this long the words are there. As long as the design system itself waits at the first opening. */
const AT_MOST_MS = 6000

/** Every drawn row is as high as the words in it. Rows that hold no such words yet say nothing. */
export function rowsAreHighEnough(grid: ParentNode): boolean {
  let seen = false
  for (const row of grid.querySelectorAll<HTMLElement>('.ag-row')) {
    for (const words of row.querySelectorAll<HTMLElement>('.ag-cell-auto-height .ag-cell-wrapper')) {
      if (words.offsetHeight > row.offsetHeight + 1) return false
      if (words.offsetHeight > 0) seen = true
    }
  }
  return seen
}

const looking = new WeakSet<Element>()

/** The columns or the rows of this grid changed: when it waits, look until its rows stand. One look at a time for one grid. */
export function letRowsStand(gridId: string): void {
  const wrap = document.querySelector(`[grid-id="${gridId}"]`)?.closest<HTMLElement>('.nds-ag-wrap')
  if (!wrap || looking.has(wrap) || wrap.hasAttribute(STAND)) return
  looking.add(wrap)
  const until = performance.now() + AT_MOST_MS
  let good = 0
  const look = () => {
    // The grid has no such column now (nothing waits), it is gone, or it has no row yet: for the first rows the design system looks itself.
    if (!wrap.isConnected || wrap.getAttribute(WAITS) !== 'no' || !wrap.querySelector('.ag-row')) return void looking.delete(wrap)
    good = rowsAreHighEnough(wrap) ? good + 1 : 0
    if (good < 2 && performance.now() < until) return void requestAnimationFrame(look)
    looking.delete(wrap)
    wrap.setAttribute(STAND, '')
  }
  // The change of the columns is drawn first.
  requestAnimationFrame(look)
}
