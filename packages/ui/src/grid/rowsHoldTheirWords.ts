/**
 * Rows that measure themselves (`autoHeight` columns). AG draws every row one line high first and reads its words a moment
 * later: until then rows with several lines lie on each other (0.4 to 4 seconds on a busy machine, seen on 25 December
 * 2026 in Reviews › Settings › Sources). `NexusGrid` keeps the words away until this says yes.
 */
import type { ColDef, ColGroupDef } from 'ag-grid-community'

/** Does a column of this grid measure its rows? */
export function measuresItsRows(columnDefs: readonly (ColDef | ColGroupDef)[] | null | undefined, defaultColDef?: ColDef): boolean {
  if (defaultColDef?.autoHeight) return true
  return (columnDefs ?? []).some((c) => ('children' in c ? measuresItsRows(c.children) : c.autoHeight === true))
}

/** Every drawn row is as tall as the words in it (and there are words to look at). */
export function rowsHoldTheirWords(root: ParentNode): boolean {
  let seen = false
  for (const row of root.querySelectorAll<HTMLElement>('.ag-row')) {
    for (const words of row.querySelectorAll<HTMLElement>('.ag-cell-auto-height .ag-cell-wrapper')) {
      if (words.offsetHeight > row.offsetHeight + 1) return false
      if (words.offsetHeight > 0) seen = true
    }
  }
  return seen
}
