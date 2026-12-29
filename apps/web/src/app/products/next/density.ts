/**
 * The page's density vocabulary — the DS grid's own (`tokens/grid.ts`): Compact / Cozy / Spacious, with the DS's thumbnail
 * sizes (32 / 40 / 56). The page keeps the control's options, its default and, since the low layout (2026-12-24), its own
 * row and header heights: Products and Listings are full-width sheets now, and at 1440 × 900 a person must see at least ten
 * products in every density (they saw two).
 */
import { gridDensity, type GridDensityName } from '@/design-system/tokens/grid'

export type DensityMode = GridDensityName

/**
 * The default density is SPACIOUS (56px thumbnail) — the Owner's call, stated 2026-08-28. Its row is 60px since 2026-12-24
 * (it was 85): the picture keeps its size, the empty band around it goes. Cozy and Compact stay one click away, and a saved
 * view remembers the choice.
 */
export const DEFAULT_DENSITY: DensityMode = 'spacious'

/**
 * One product row: the picture plus 4px (2 above, 2 below), and never less than the two lines beside it (name, SKU) need.
 * The header follows the row: a 46px header over 60px rows took a row's worth of screen for one line of words.
 */
export const SHEET_ROW: Record<DensityMode, { row: number; header: number }> = {
  compact: { row: 40, header: 28 },
  cozy: { row: gridDensity.cozy.thumb + 8, header: 32 },
  spacious: { row: gridDensity.spacious.thumb + 4, header: 34 },
}
