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
// Bulk operations DS-2 (2026-12-08): the sheet's undo, header paste, operation batching (the app passes its sender as
// `post`), save status hook, row keys, field stamps and the closed-list label — moved from the product studio.
export * from './sheetUndo'
export * from './useSheetUndo'
export * from './headerPaste'
export * from './sheetOperation'
export { useSheetSaveStatus } from './useSheetSaveStatus'
export * from './sheetRows'
export * from './sheetStamps'
export { optionLabel } from './optionLabel'
// Bulk operations DS-4 (2026-12-08): pages of whole families, a server search kind on the toolbar, open/close all families.
export { SheetFamilyPager, type SheetFamilyPagerProps } from './SheetFamilyPager'
export { DEFAULT_FAMILY_PAGE_SIZE, FAMILY_PAGE_SIZES, FAMILY_PAGER_HOLD, familyRangeLabel } from './sheetPagerModel'
export { familyExpansionItems, familyRootCount, type FamilyExpansion } from './familyExpansion'
export { SERVER_SEARCH_WAIT_MS } from './SheetToolbar'
// Bulk operations DS-5 (2026-12-08): find and replace in the sheet's titles — the panel, its review and the marked words.
export { ChangedWords, FindReplacePanel, type FindReplacePanelProps, type FindReplaceRows } from './FindReplacePanel'
export {
  DEFAULT_FIND_REPLACE_QUERY, findPattern, findReplaceChanges, includeOverLabel, lineNote, matchCountLabel, overLimitSentence, planFindReplace,
  replaceButtonLabel, replaceIn, reviewButtonLabel, reviewHeldReason, reviewLine, reviewSummary, reviewTitleWords,
  type FindReplaceCap, type FindReplaceCell, type FindReplaceLine, type FindReplacePlan, type FindReplaceQuery, type FindReplaceTarget, type MarkedPart,
} from './findReplaceModel'
export type { SheetFindReplace } from './sheetSurfaceModel'
