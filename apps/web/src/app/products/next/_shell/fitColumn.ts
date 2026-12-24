/**
 * One column of a sheet takes what the others leave (2026-12-24), so there is never an empty strip at the right and never a
 * column pushed off the screen when it could fit. AG's own `flex` does this once and only for a column that is not frozen:
 * the product column is frozen at the left, so after a wider window or a changed set of columns the free room stayed empty.
 *
 * A width the person dragged is theirs: it is made wider when room is left over, never narrower.
 */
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
export function fitColumn(api: GridApi<never> | GridApi<any>, host: HTMLElement | null, colId: string, options: { min: number; mine: boolean }): void {
  if (!host || api.isDestroyed()) return
  const column = api.getColumn(colId)
  const viewport = host.querySelector<HTMLElement>('.ag-grid-viewport, .ag-body-viewport')
  if (!column?.isVisible() || !viewport) return
  const scroll = host.querySelector<HTMLElement>('.ag-body-vertical-scroll')
  // A scrollbar that floats (`ag-scrollbar-invisible`) takes no room; one with a place of its own does.
  const bar = scroll && !scroll.classList.contains('ag-hidden') && !scroll.classList.contains('ag-scrollbar-invisible') ? scroll.offsetWidth : 0
  const now = column.getActualWidth()
  const others = api.getAllDisplayedColumns().reduce((sum, c) => sum + c.getActualWidth(), 0) - now
  const next = fittedWidth({ room: viewport.clientWidth - bar, others, now, min: options.min, mine: options.mine })
  if (next !== null) api.setColumnWidths([{ key: colId, newWidth: next }])
}
