/**
 * owb-of-lm1 (lead S2 for S1's portal) — the ONE orders sheet part's front door: the part, its FIXED types (model.ts) with the additive
 * slots (toolbar, toolbarEnd, filtersEnd, extraColumns, a tab's tone), the pictures' provider, and the office pages' shared cards.
 * Mount: `import { OrdersSheet, SheetPicturesProvider, type OrdersSheetProps } from '…/lib/orders-sheet'`.
 */
export { OrdersSheet, SheetFilterTabs } from './view/OrdersSheet'
export { SheetPicturesProvider, type SheetPictures } from './pictures'
export type { GridTone, OrderLife, OrdersSheetLine, OrdersSheetOrder, OrdersSheetProps, SheetAsk, SheetChip, SheetColumnId, SheetCommit, SheetCommitAnswer, SheetDepartmentStep, SheetExtraColumn, SheetKind, SheetOwnValue, SheetPair, SheetTabTone } from './model'
export { HeadIcon, OfficeCard, OfficeEmpty, OfficeFlag, OfficeTiles, RowCard, RowCards, type OfficeTile, type OfficeTone } from './view/OfficeCards'
