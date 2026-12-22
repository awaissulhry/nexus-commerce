/**
 * owr-s4-4 — THE PRICES SHEET's front door (S4's new folder, lead answer 2026-11-29): the part, the read's schema, the rules both doors
 * share, and the ONE Decimal grammar of a typed money cell (also the agreed grid's).
 * Mount: `import { PricesSheet, pricesReadSchema, type PricesAct } from '…/lib/prices-sheet'`.
 */
export { PricesSheet, type PricesSheetProps } from './view/PricesSheet'
export { PricesNote } from './view/PricesNote'
export { priceLineAnswerSchema, priceLineSchema, priceOrderSchema, pricesReadSchema, type PriceLine, type PriceOrder, type PricesRead } from './schema'
export { NS, PRICE_TABS, changedKeysOf, isPriceTab, refusedAnswerOf, touchesPrices, FLASH_MS, type PriceTab, type PricesAct, type PricesAnswer, type PricesDoor, type RefusalWhy, type ActMay, type RowAct } from './model'
export { absAmount, belowZero, decimalSumOf, euroWords, plainAmount, sameAmount, sumAmounts } from './decimal-sum'
