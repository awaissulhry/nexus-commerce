/**
 * The product sheet (Bulk operations DS-1, 2026-12-08): the surface, its toolbar, its load and empty states, its save
 * status store and the Rows ▾ filter chips. Moved from the product studio so the studio and Bulk operations render the
 * same component. Hosts fill `SheetSurfaceModel` (contract C1).
 */
export { SheetSurface } from './SheetSurface'
export type { SheetSurfaceModel, SheetSurfaceColumns, SheetSurfaceChips } from './sheetSurfaceModel'
export { SheetToolbar, type SheetToolbarProps, type AbsentControl } from './SheetToolbar'
export { SheetLoadError } from './SheetLoadError'
export { SHEET_STATE_OVERLAYS, sheetEmptyState } from './sheetGridStates'
export { createSheetSaveStatusStore, sameStatus, type SheetSaveCounts, type SheetSaveStatus, type SheetSaveStatusStore } from './sheetSaveStatusStore'
export {
  EMPTY_VIEW_CHIP_CELLS, isViewChipVisible, viewChipColumnCountLabel, viewChipColumns, viewChipCountLabel, viewChipHasCell,
  viewChipIsAlarm, viewChipRows, viewChipSummary, type ViewChip, type ViewChipCells, type ViewChipCount,
} from './viewChips'
export { languageChips, orderLanguageChips } from './languageChips'
