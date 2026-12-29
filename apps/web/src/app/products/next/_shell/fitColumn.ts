/**
 * One column of a sheet takes what the others leave (2026-12-24), so there is never an empty strip at the right and never a
 * column pushed off the screen when it could fit. AG's own `flex` does this once and only for a column that is not frozen:
 * the product column is frozen at the left, so after a wider window or a changed set of columns the free room stayed empty.
 *
 * A width the person dragged is theirs: it is made wider when room is left over, never narrower.
 */
import { useEffect, useMemo, useRef, type RefObject } from 'react'
import type { GridApi } from '@/design-system/grid'

/** The width for the column that gives way, or null when it stays. PURE. */
export function fittedWidth({ room, others, now, min, max, mine }: { room: number; others: number; now: number; min: number; max?: number; mine: boolean }): number | null {
  if (room <= 0) return null
  const free = Math.floor(room - others)
  const next = Math.min(Math.max(free, min), max ?? Number.POSITIVE_INFINITY)
  if (Math.abs(next - now) < 1 || (mine && next < now)) return null
  return next
}

/** The width of a column whose header word is cut by the signs beside it, or null when the word is whole. PURE. */
export function wholeHeaderWidth({ width, needs, has }: { width: number; needs: number; has: number }): number | null {
  return needs - has > 0.1 ? Math.ceil(width + needs - has + 1) : null
}

/** What a header word needs and what it has, in parts of a pixel: 0.3 px too little already reads "Stat…". */
function measureWord(word: HTMLElement): { needs: number; has: number } {
  const whole = document.createRange()
  whole.selectNodeContents(word)
  return { needs: whole.getBoundingClientRect().width, has: word.getBoundingClientRect().width }
}

/**
 * One rule for the arrow (sorted), the funnel (filtered) and both: a header with a sign beside its word gets the room the
 * whole word needs ("Price", never "P."); the fitted column gives it.
 */
export function wholeHeaders(api: GridApi<any>, host: HTMLElement | null, measure = measureWord): void {
  if (!host || api.isDestroyed()) return
  const wider = api.getAllDisplayedColumns().filter((c) => c.getSort() || c.isFilterActive()).flatMap((c) => {
    const word = host.querySelector<HTMLElement>(`.ag-header-cell[col-id="${CSS.escape(c.getColId())}"] .ag-header-cell-text`)
    const next = word && wholeHeaderWidth({ width: c.getActualWidth(), ...measure(word) })
    return next ? [{ key: c, newWidth: next }] : []
  })
  if (wider.length) api.setColumnWidths(wider)
}

/** Applies it: `host` holds the grid; `mine` says whether the person sized the column this visit. */
function fitColumn(api: GridApi<never> | GridApi<any>, host: HTMLElement | null, colId: string, options: { min: number; mine: boolean }): void {
  if (!host || api.isDestroyed()) return
  const column = api.getColumn(colId)
  const viewport = host.querySelector<HTMLElement>('.ag-grid-viewport, .ag-body-viewport')
  if (!column?.isVisible() || !viewport) return
  const scroll = host.querySelector<HTMLElement>('.ag-body-vertical-scroll')
  // A scrollbar that floats (`ag-scrollbar-invisible`) takes no room; one with a place of its own does.
  const bar = scroll && !scroll.classList.contains('ag-hidden') && !scroll.classList.contains('ag-scrollbar-invisible') ? scroll.offsetWidth : 0
  const now = column.getActualWidth()
  const others = api.getAllDisplayedColumns().reduce((sum, c) => sum + c.getActualWidth(), 0) - now
  // A saved view may still carry an old `flex`: AG would share the room out a second time.
  if (column.getFlex() && !column.isPinned()) api.applyColumnState({ state: [{ colId, flex: null }] })
  const next = fittedWidth({ room: viewport.clientWidth - bar, others, now, min: options.min, mine: options.mine })
  if (next !== null) api.setColumnWidths([{ key: colId, newWidth: next }])
}

export interface ColumnFit {
  /** Fit now is wrong, soon is right: call it whenever a column or the screen changed. */
  fit: () => void
  /** AG's `onColumnResized`. */
  onColumnResized: (event: { finished: boolean; source: string; column: { getColId: () => string } | null }) => void
  /** "Reset columns": the width the person dragged is forgotten. */
  forget: () => void
}

/**
 * The fit as one object for the page's grid. It runs in the next frame, once for many changes: done inside AG's own "the
 * columns changed" event it moved the cells while AG was still placing the headers, and one header stayed behind.
 */
export function useColumnFit(apiRef: RefObject<GridApi<any> | null>, hostRef: RefObject<HTMLElement | null>, colId: string, min: number): ColumnFit {
  const mine = useRef(false)
  const frame = useRef(0)
  const heard = useRef<GridApi<any> | null>(null)
  useEffect(() => () => cancelAnimationFrame(frame.current), [])
  return useMemo(() => {
    // The arrow and the funnel are drawn a moment after the change: measured then.
    const heads = () => requestAnimationFrame(() => requestAnimationFrame(() => { if (apiRef.current) wholeHeaders(apiRef.current, hostRef.current) }))
    const give = () => {
      cancelAnimationFrame(frame.current)
      frame.current = requestAnimationFrame(() => {
        const api = apiRef.current
        if (!api) return
        if (heard.current !== api) { heard.current = api; api.addEventListener('sortChanged', heads); api.addEventListener('filterChanged', heads) }
        fitColumn(api, hostRef.current, colId, { min, mine: mine.current })
      })
    }
    // A page that opens sorted or filtered (a link, a view, a reload) has its signs without a change of them.
    const fit = () => { give(); heads() }
    return {
      fit,
      onColumnResized: (event) => {
        if (!event.finished) return
        // Its own new width is the end of a fit, unless a person dragged it; every other column's new width starts one.
        // Only the room is given then: a header the person dragged narrow stays as they left it.
        if (event.column?.getColId() === colId) { if (event.source !== 'uiColumnResized') return; mine.current = true }
        give()
      },
      forget: () => { mine.current = false; fit() },
    }
  }, [apiRef, hostRef, colId, min])
}
