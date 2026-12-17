/**
 * s4 (N28) — THE RETURNS SHEET's front door, one part for both doors (the customer's Returns & claims, the office's Returns).
 * Mount: `const sheet = useReturnsGrid(door, tab, q)` and `<ReturnsGridView door=… read={sheet.read} acts={sheet.acts} …/>`.
 */
export { ReturnsGridView, type ReturnsGridViewProps } from './view/ReturnsGridView'
export { useReturnsGrid, touchesReturns, type ReturnsGridDoor, type ReturnsGridState } from './use-returns-grid'
export { isTab, lineKey, type ColumnId, type Door, type ReturnsActs, type SheetCase, type SheetLine, type SheetPhoto, type SheetRead, type Tab } from './model'
export { useNewReturnWindow, type NewReturnDoor, type NewReturnSent, type NewReturnWindow } from './new/use-new-return-window'
export type { OfficeCan } from './api'
