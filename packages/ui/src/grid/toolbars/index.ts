/**
 * GDS — what sits above and below a grid. The toolbar itself is the DS pattern (`GridToolbar`:
 * count · children · right), re-exported here so a page imports its whole grid from one place.
 */
export { GridToolbar, type GridToolbarProps } from '../../patterns/GridToolbar'
export { GridPager, GRID_PAGE_SIZES, DEFAULT_GRID_PAGE_SIZE, type GridPagerProps } from './GridPager'
export { GridFooterStrip, GridFooterSpacer } from './GridFooterStrip'
// Listing readiness rebuild (2026-10-23) — the row under an open family ("Showing 10 of 40 variations"), moved from /products.
export { FamilyFooterFrame, type FamilyFooterFrameProps } from './FamilyFooterFrame'
export { GridDensityToggle, GRID_DENSITY_OPTIONS, type GridDensityToggleProps } from './GridDensityToggle'
export { GRID_DENSITY_TOGGLE_LABELS, type GridDensityToggleLabels } from './GridDensityToggleLabels' // B-W2b-04
export { GridSelectionActions, SelectionLabel, SelectionNote, GridSearchSlot } from './GridSelectionActions'
// LX.F2 / R-LX-18 — the toolbar's overflow rule, measured. The reasoning and the numbers are in the file.
// CLOSE.1 / R-LX-27 — `useToolbarStatusCompaction` is the fold's LAST TIER (status pills go
// icon-only when the two cheaper folds have already run and the bar is still over).
export { GridToolbarFold, useToolbarOverflow, useToolbarOverflowTier, useToolbarStatusCompaction, nextToolbarOverflowWidth, type GridToolbarFoldProps } from './GridToolbarFold'
// PES.2 — extracted from /products/next so every rebuilt surface shares one views menu.
export { GridViewsMenu, heldViewVerbs, type GridViewsMenuProps } from './GridViewsMenu'
// DS.1 — the sheet's honest message in the footer strip (v2 §6.2 r6 / §6.3, ruling #230).
// Two kinds, kind owns the glyph and tone, and no dismiss prop exists by design.
export { GridSheetNote, type GridSheetNoteProps, type GridSheetNoteKind } from './GridSheetNote'
// Outbound v2 (2026-12-10) — "Select all N matching" in the toolbar count, the ONE key hint of a grid page (R-7).
export { SelectAllMatching, type SelectAllMatchingProps } from './SelectAllMatching'
export { selectionWords, offerAll, selectAllWords, chunkIds, BULK_IDS_PER_CALL, SELECT_ALL_MATCHING_LABELS, type SelectAllState, type SelectionNoun, type SelectAllMatchingLabels } from './selectAllWords'
// Outbound v2 round 2 (L2) — the ONE footer of a docked sheet page: count · pages (more than one) · `?`.
export { GridSheetFooter, type GridSheetFooterProps, type GridSheetFooterPager } from './GridSheetFooter'
export { GridKeyHint, GRID_KEY_HINT_LABELS, type GridKeyHintProps, type GridKeyHintLabels } from './GridKeyHint'
export { keyHintWords, keyHintShown, type KeyHint } from './keyHintWords'
