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
  useEffect(() => () => cancelAnimationFrame(frame.current), [])
  return useMemo(() => {
    const fit = () => {
      cancelAnimationFrame(frame.current)
      frame.current = requestAnimationFrame(() => { if (apiRef.current) fitColumn(apiRef.current, hostRef.current, colId, { min, mine: mine.current }) })
    }
    return {
      fit,
      onColumnResized: (event) => {
        if (!event.finished) return
        // Its own new width is the end of a fit, unless a person dragged it; every other column's new width starts one.
        if (event.column?.getColId() === colId) { if (event.source !== 'uiColumnResized') return; mine.current = true }
        fit()
      },
      forget: () => { mine.current = false; fit() },
    }
  }, [apiRef, hostRef, colId, min])
}
