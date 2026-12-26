import type { GridApi, IRowNode } from '@/design-system/grid'
import { rowsOfPage } from './rowsOfPage'

/** The rows of the page a person looks at; without pages, all rows that a search left. */
export function rowsInSight<T>(api: GridApi<T>): IRowNode<T>[] {
  const paged = api.getGridOption('pagination') === true
  return rowsOfPage(api.getDisplayedRowCount(), (i) => api.getDisplayedRowAtIndex(i), paged ? api.paginationGetCurrentPage() : 0, paged ? api.paginationGetPageSize() : Number.POSITIVE_INFINITY)
}
