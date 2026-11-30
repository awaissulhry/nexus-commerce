import type { PreferencesValue } from '@nexus/ui/patterns'
import type { SheetColumnId } from '../../../../../lib/orders-sheet/model'
import { pickedColumnsOf, pickedOfPreferences, preferencesOfPicked } from '../../../../../lib/orders-sheet/columns'
import { OFFICE_COLUMNS } from './map'

/**
 * owb-of-lm11 (LOOK MATCH, prototype sheet.js "Customise — Here you pick the columns you want to see."): the office sheet's columns as
 * the person picked them in the DS's ONE Customise dialog (PreferencesModal). Kept in this browser only (a per-person view
 * convenience); a stored value that names no column, or a bad one, falls back to every column. owr-s2-3: the ONE rule moved into the
 * shared part (lib/orders-sheet/columns.ts, the portal's sheet uses it too); these are the office's columns through it.
 */
export const COLUMNS_KEY = 'fw.office-sheet.columns'

/** The stored pick, or every column. */
export const columnsFromStore = (raw: string | null): readonly SheetColumnId[] => pickedColumnsOf(raw, OFFICE_COLUMNS)

/** The dialog's value for the columns shown now (every column in the order, the hidden ones after). */
export const preferencesOfColumns = (shown: readonly SheetColumnId[]): PreferencesValue => preferencesOfPicked(shown, OFFICE_COLUMNS)

/** The dialog's answer as the sheet's columns: its order, only the ticked ones; none ticked → every column. */
export const columnsOfPreferences = (next: PreferencesValue): readonly SheetColumnId[] => pickedOfPreferences(next, OFFICE_COLUMNS)
