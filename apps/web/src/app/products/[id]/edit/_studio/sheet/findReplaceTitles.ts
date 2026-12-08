/**
 * Find and replace in the product sheet's titles (Bulk operations DS-5, 2026-12-08): what the studio's two scopes tell the
 * design system's panel — which title columns ("Title · IT", "All languages on screen"), each column's name and channel
 * limit — and how the changes are written: through the grid, as ONE operation (one save, one ⌘Z), the road the sheet's
 * Clear and Set every row… take (`useSheetControl.writeValues`).
 */
import type { FindReplaceCap, FindReplaceTarget, GridApi, SheetCellChange, SheetFindReplace } from '@/design-system/grid'

import { languageColumn } from './languages'

/** The title fields: the Shared product's `name`, the channels' `title` / `item_name`. */
const TITLE_FIELDS = new Set(['name', 'title', 'item_name'])

interface TitleColumn { key: string; label: string; maxLength?: number | null; capFrom?: string | null }

/** The title columns of a sheet, or null when it shows none (then the sheet offers no find and replace). */
export function titleFindReplace(
  columns: readonly TitleColumn[] | null | undefined,
  gridKeysOf: (field: string) => string[],
  locale: string,
): Pick<SheetFindReplace<unknown>, 'targets' | 'column'> | null {
  const title = columns?.find((column) => TITLE_FIELDS.has(column.key))
  if (!title) return null
  const keys = gridKeysOf(title.key)
  const colIds = keys.length ? keys : [title.key]
  const languageOf = (colId: string) => (languageColumn(colId).locale ?? locale)
  const label = (colId: string) => `${title.label} · ${languageOf(colId).toUpperCase()}`
  const primary = colIds.find((colId) => languageOf(colId) === locale) ?? colIds[0]
  const targets: FindReplaceTarget[] = [
    { id: 'title', label: label(primary), colIds: [primary] },
    ...(colIds.length > 1 ? [{ id: 'all', label: 'All languages on screen', colIds }] : []),
  ]
  const cap: FindReplaceCap | null = title.maxLength ? { max: title.maxLength, ...(title.capFrom ? { from: title.capFrom } : {}) } : null
  return { targets, column: (colId) => ({ label: label(colId), cap }) }
}

/** Writes the changes through the grid inside the sheet's undo `operation`: one save, one ⌘Z. */
export function writeChangesAsOneOperation<Row>(operation: (run: () => void) => void, getGridApi: () => GridApi<Row> | null, changes: readonly SheetCellChange[]): void {
  if (!changes.length) return
  operation(() => {
    const api = getGridApi()
    if (!api || api.isDestroyed()) return
    for (const change of changes) api.getRowNode(change.rowId)?.setDataValue(change.colId, change.after, 'findReplace')
  })
}
