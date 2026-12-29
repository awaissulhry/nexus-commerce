/**
 * The next press is read before it comes: while the pointer (or the focus) rests on a column head, the rows in its next order;
 * on "Next page" and "Previous page", that page. The press then shows them without grey rows (`productsDatasource.ts`, `readAhead`).
 */
import { useEffect, type RefObject } from 'react'
import type { GridApi, SortModelItem } from '@/design-system/grid'
import type { ProductsDatasource } from './productsDatasource'

/** Long enough that a pointer on its way to somewhere else asks nothing. */
const REST_MS = 90
type Order = ReadonlyArray<string | { type?: unknown; direction?: string | null } | null>

/** The sort that a press on the head gives: the steps of the column, then none. Another sorted column is let go. */
export function sortAfterPress(colId: string, now: string | null | undefined, order: Order = ['asc', 'desc', null]): SortModelItem[] {
  const steps = order.map((step) => (step && typeof step === 'object' ? step.direction ?? null : (step as string | null)))
  const next = steps[(steps.indexOf(now ?? null) + 1) % steps.length]
  return next === 'asc' || next === 'desc' ? [{ colId, sort: next }] : []
}
/** The first row of the page before or after; null = there is none. */
export function pageStart(page: number, pageCount: number, pageSize: number, block: number, step: 1 | -1): number | null {
  const wanted = page + step
  return wanted < 1 || wanted > pageCount ? null : Math.floor(((wanted - 1) * pageSize) / block) * block
}

export function useReadAhead<T extends { id: string }>(host: RefObject<HTMLElement | null>, gridApi: GridApi<T> | null, source: RefObject<ProductsDatasource<T> | null>, block: number): void {
  useEffect(() => {
    const el = host.current
    if (!el || !gridApi) return
    let timer: ReturnType<typeof setTimeout> | undefined
    let rests: Element | null = null
    const ask = (at: Element) => {
      if (gridApi.isDestroyed()) return
      const head = at.closest('.ag-header-cell[col-id]')
      if (head) {
        const column = gridApi.getColumn(head.getAttribute('col-id')!)
        if (!column?.isSortable()) return
        void source.current?.readAhead({ sortModel: sortAfterPress(column.getColId(), column.getSort(), (column.getColDef().sortingOrder ?? undefined) as Order | undefined) })
        return
      }
      const start = pageStart(gridApi.paginationGetCurrentPage() + 1, gridApi.paginationGetTotalPages(), gridApi.paginationGetPageSize(), block, at.closest('[aria-label="Next page"]') ? 1 : -1)
      if (start !== null) void source.current?.readAhead({ startRow: start })
    }
    const over = (event: Event) => {
      const at = (event.target as Element | null)?.closest?.('.ag-header-cell[col-id], [aria-label="Next page"], [aria-label="Previous page"]') ?? null
      if (at === rests) return
      rests = at
      clearTimeout(timer)
      if (at) timer = setTimeout(() => ask(at), REST_MS)
    }
    // The press came first: the grid asks by itself now.
    const pressed = () => clearTimeout(timer)
    el.addEventListener('pointerover', over)
    el.addEventListener('focusin', over)
    el.addEventListener('pointerdown', pressed)
    return () => { clearTimeout(timer); el.removeEventListener('pointerover', over); el.removeEventListener('focusin', over); el.removeEventListener('pointerdown', pressed) }
  }, [host, gridApi, source, block])
}
