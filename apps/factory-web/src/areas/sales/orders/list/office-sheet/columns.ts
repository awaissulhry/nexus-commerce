import type { PreferencesValue } from '@nexus/ui/patterns'
import type { SheetColumnId } from '../../../../../lib/orders-sheet/model'
import { OFFICE_COLUMNS } from './map'

/**
 * owb-of-lm11 (LOOK MATCH, prototype sheet.js "Customise — Here you pick the columns you want to see."): the office sheet's columns as
 * the person picked them in the DS's ONE Customise dialog (PreferencesModal), pure. Kept in this browser only (a per-person view
 * convenience); a stored value that names no column, or a bad one, falls back to every column.
 */
export const COLUMNS_KEY = 'fw.office-sheet.columns'

const isColumn = (id: string): id is SheetColumnId => (OFFICE_COLUMNS as readonly string[]).includes(id)

/** The stored pick, or every column. */
export function columnsFromStore(raw: string | null): readonly SheetColumnId[] {
  try {
    const list = raw ? (JSON.parse(raw) as unknown) : null
    const picked = Array.isArray(list) ? list.filter((id): id is SheetColumnId => typeof id === 'string' && isColumn(id)) : []
    return picked.length > 0 ? picked : OFFICE_COLUMNS
  } catch {
    return OFFICE_COLUMNS
  }
}

/** The dialog's value for the columns shown now (every column in the order, the hidden ones after). */
export function preferencesOfColumns(shown: readonly SheetColumnId[]): PreferencesValue {
  return { visibleColumns: [...shown], columnOrder: [...shown, ...OFFICE_COLUMNS.filter((id) => !shown.includes(id))], stickyFirstColumn: false, stickyLastColumn: false, pageSize: 0, sortBy: '', sortDir: 'asc' }
}

/** The dialog's answer as the sheet's columns: its order, only the ticked ones; none ticked → every column. */
export function columnsOfPreferences(next: PreferencesValue): readonly SheetColumnId[] {
  const order = (next.columnOrder ?? next.visibleColumns).filter(isColumn)
  const shown = order.filter((id) => next.visibleColumns.includes(id))
  return shown.length > 0 ? shown : OFFICE_COLUMNS
}
