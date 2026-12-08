/**
 * "Open all families · Close all families" (Bulk operations DS-4, 2026-12-08, decision D7): families open by default, as
 * in the studio; the ⋯ menu offers both only while more than one family is on screen — so the studio's one-family sheet
 * never shows them.
 */
import type { MenuItemDef } from '../../components/Menu'

/** The families on screen: the root rows the sheet holds (a row whose tree path is one step long). */
export function familyRootCount<Row>(rows: readonly Row[] | null | undefined, getDataPath: ((row: Row) => string[]) | undefined): number {
  if (!rows || !getDataPath) return 0
  let roots = 0
  for (const row of rows) if (getDataPath(row).length === 1) roots++
  return roots
}

export interface FamilyExpansion {
  /** Families on screen (`familyRootCount`). */
  count: number
  onOpenAll: () => void
  onCloseAll: () => void
}

/** The ⋯ items, or none with one family or fewer. `holdReason` (the sheet is loading or unreadable) holds both. */
export function familyExpansionItems(families: FamilyExpansion | undefined, holdReason: string | null): MenuItemDef[] {
  if (!families || families.count <= 1) return []
  return [
    { id: 'families-open', label: 'Open all families', description: holdReason ?? 'Show every variation on this page', disabled: !!holdReason, onSelect: () => families.onOpenAll() },
    { id: 'families-close', label: 'Close all families', description: holdReason ?? 'Show one row per product on this page', disabled: !!holdReason, onSelect: () => families.onCloseAll() },
  ]
}
