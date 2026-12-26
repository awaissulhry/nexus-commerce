/**
 * GDS — what a cell holds, written ON the cell as attributes (2026-12-24). Pure over a small slice of the DOM, so the
 * rules are tested here; the DOM half is `hooks/useCellMarks.ts`, the looks are `theme/grid.css`.
 *
 * WHY. The stylesheet has to know three things about a cell's CONTENT: it is plain words (so the "…" works, VS2), a box
 * in it is plain words, it holds a DS tooltip (so the cell opens up for the bubble, PN.1). It asked with `:has()`:
 * `:has(*)`, `:has(.nds-tooltip)`. That is exact and it is ruinous in a big table: with a `:has(*)` in the page's rules,
 * EVERY element that comes or goes makes the browser look at all its ancestors again, and `… > :not(:has(*))` has no class
 * of its own, so it is asked of every element of the page. Measured with 100 rows of 51 columns: one small change cost
 * about half a second of style work, and the auto-size makes one such change per column. Now the grid looks once, at the
 * cells that changed, and says what it saw; the rules read an attribute.
 *
 * The marks mean exactly what the selectors meant, for every element inside a cell:
 *   PLAIN    ≡ `:not(:has(*))`       no element inside (words, or nothing)
 *   TIP      ≡ `:has(.nds-tooltip)`  a DS tooltip somewhere inside
 * and around the cells:
 *   STICKY   ≡ `:has(.nds-grid-group-sticky)`  on a header component's root: a heading that stays in view (B10)
 *   SKELETON ≡ `:has(.nds-grid-skel)`          on AG's loading overlay and its container
 *   TICKS    the column id of the tick boxes, on the grid's wrapper ≡ `:has(.ag-header-cell[col-id='…'])`
 */

export const PLAIN = 'data-nds-plain'
export const TIP = 'data-nds-tip'
export const STICKY = 'data-nds-sticky-name'
export const SKELETON = 'data-nds-skeleton'
export const TICKS = 'data-nds-ticks'

/** The boxes whose content the stylesheet asks about. */
export const CELL = '.ag-cell'
export const HEADER = '.ag-header-cell, .ag-header-group-cell'
export const LOADING = '.ag-overlay-loading-wrapper'
export const MARKED = `${CELL}, ${HEADER}, ${LOADING}`

/** AG's own tick column, and the DataGrid's. */
export const TICK_COLUMNS = ['ag-Grid-SelectionColumn', '__ck'] as const

/** The part of an element the marks need. */
export interface MarkElement {
  readonly localName: string
  readonly firstElementChild: MarkElement | null
  readonly nextElementSibling: MarkElement | null
  readonly classList: { contains(name: string): boolean }
  hasAttribute(name: string): boolean
  setAttribute(name: string, value: string): void
  removeAttribute(name: string): void
}

/** Write a mark only when it changes: an attribute written again is a style change to the browser. */
export function putMark(el: Pick<MarkElement, 'hasAttribute' | 'setAttribute' | 'removeAttribute'>, mark: string, on: boolean): void {
  if (el.hasAttribute(mark) === on) return
  if (on) el.setAttribute(mark, '')
  else el.removeAttribute(mark)
}

/**
 * Mark an element and everything in it; true when it is, or holds, a DS tooltip. An icon's own parts (inside `<svg>`)
 * stay unmarked: they have no box to clip and no words.
 */
export function markContent(el: MarkElement): boolean {
  const first = el.firstElementChild
  let holdsTip = false
  if (el.localName !== 'svg') {
    for (let child = first; child; child = child.nextElementSibling) if (markContent(child)) holdsTip = true
  }
  putMark(el, PLAIN, first === null)
  putMark(el, TIP, holdsTip)
  return holdsTip || el.classList.contains('nds-tooltip')
}
