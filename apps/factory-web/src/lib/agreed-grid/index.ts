/**
 * owr-s4-3 — THE AGREED GRID's front door (S4's new folder, lead answer 2026-11-29): the part, its shut page, the office's customer chips,
 * the note above the grids, the read's schema and the rules both doors share.
 * Mount: `import { AgreedGrid, agreedSheetSchema, type AgreedAct } from '…/lib/agreed-grid'`.
 */
export { AgreedGrid, type AgreedGridProps } from './view/AgreedGrid'
export { PricesShut } from './view/PricesShut'
export { CustomerChips, type CustomerChoice } from './view/CustomerChips'
export { AgreedNote } from './view/AgreedNote'
export { agreedCellSchema, agreedChoiceSchema, agreedRefSchema, agreedRowSchema, agreedSheetSchema, agreedStepSchema, sheetAnswerSchema, type AgreedCell, type AgreedChoice, type AgreedRef, type AgreedRow, type AgreedSheet, type AgreedStep } from './schema'
export { NS, READ_ONLY, refusalWhyOf, type AgreedAct, type AgreedAnswer, type AgreedDoor, type AgreedMay, type CellPick, type RefusalWhy } from './model'
