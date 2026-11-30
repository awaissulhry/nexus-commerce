import type { PreferencesValue } from '@nexus/ui/patterns'
import type { SheetColumnId } from './model'

/**
 * owb-of-lm11 → owr-s2-3 (P12; prototype sheet.js "Customise — Here you pick the columns you want to see."): the sheet's columns as the
 * person picked them in the DS's ONE Customise dialog (PreferencesModal), pure — ONE rule for both doors (the office's
 * `areas/sales/orders/list/office-sheet/columns.ts` and the portal's sheet call it with their own columns). Kept in this browser only
 * (a per-person view convenience); a stored value that names no column of the door, or a bad one, falls back to every column.
 */

const isColumnOf = (all: readonly SheetColumnId[]) => (id: unknown): id is SheetColumnId => typeof id === 'string' && (all as readonly string[]).includes(id)

/** The stored pick (in this door's columns), or every column. */
export function pickedColumnsOf(raw: string | null, all: readonly SheetColumnId[]): readonly SheetColumnId[] {
  try {
    const list = raw ? (JSON.parse(raw) as unknown) : null
    const picked = Array.isArray(list) ? list.filter(isColumnOf(all)) : []
    return picked.length > 0 ? picked : all
  } catch {
    return all
  }
}

/** The dialog's value for the columns shown now (every column in the order, the hidden ones after). */
export function preferencesOfPicked(shown: readonly SheetColumnId[], all: readonly SheetColumnId[]): PreferencesValue {
  return { visibleColumns: [...shown], columnOrder: [...shown, ...all.filter((id) => !shown.includes(id))], stickyFirstColumn: false, stickyLastColumn: false, pageSize: 0, sortBy: '', sortDir: 'asc' }
}

/** The dialog's answer as the sheet's columns: its order, only the ticked ones; none ticked → every column. */
export function pickedOfPreferences(next: PreferencesValue, all: readonly SheetColumnId[]): readonly SheetColumnId[] {
  const order = (next.columnOrder ?? next.visibleColumns).filter(isColumnOf(all))
  const shown = order.filter((id) => next.visibleColumns.includes(id))
  return shown.length > 0 ? shown : all
}
