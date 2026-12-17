import { sheetOfProducts } from '@nexus/factory-domain/pricing/agreed'
import { AGREED_PRICE_FILTERS } from '@nexus/factory-domain/views/filters/lists/finance'
import { withAsk } from '@nexus/factory-domain/views/filters/spec'
import { valuesIn, type ListFilter } from '../../../list-frame/filters/model' // N33
import { refKey, type AgreedMay } from '../../../lib/agreed-grid/model'
import type { AgreedRow, AgreedSheet } from '../../../lib/agreed-grid/schema'
import type { OfficeAgreedRead } from './api'

/**
 * owr-s4-3 step 3.2 — Finance › Agreed prices' rules, pure: who opens the page and who types (plan.md § 3 D11 line 7: the price right =
 * pricelists.view AND the price grain, no new right; writes pricelists.manage AND the grain — Sales holds pricelists.view without the
 * grain and gets the shut page, with no read made), which cards and rows show, and a write's answered sheet in place.
 */

export interface OfficeDoor {
  /** The page opens (else the shut page, and nothing is read). */
  readonly open: boolean
  readonly may: AgreedMay
}

export function officeDoorOf(permissions: readonly string[]): OfficeDoor {
  const held = new Set(permissions)
  const open = held.has('pricelists.view') && held.has('money.price')
  return { open, may: { price: open && held.has('pricelists.manage'), yes: false, ask: false } }
}

/**
 * N33: the cards on screen: the read's (the server keeps the customers and the years of the bar), each with the rows just added to it and,
 * with products picked, only their rows: a write answers the whole sheet, so the page asks it again.
 */
export function shownSheets(read: OfficeAgreedRead, f: string, kept: KeptRows): AgreedSheet[] {
  const products = valuesIn(AGREED_PRICE_FILTERS, f, 'product')
  return read.sheets.map((sheet) => {
    const whole = withKept(sheet, kept)
    if (products.length === 0) return whole
    const added = new Set((kept[keptKey(sheet)] ?? []).map(refKey))
    return sheetOfProducts(whole, products, (row) => added.has(refKey(row)))
  })
}

// N33: the customer buttons above the two price pages are a fast way into the bar's Customer field (BarCustomers), never a second filter.

/** The button that is pressed: "All customers" (null) while the field is empty, the one customer it holds, or none ('') with several. */
export const pressedCustomer = (filter: Pick<ListFilter, 'spec' | 'term'>): string | null => {
  const picked = valuesIn(filter.spec, filter.term, 'customer')
  return picked.length === 0 ? null : picked.length === 1 ? picked[0]! : ''
}
/** One press: the field holds that one customer; "All customers" empties it. The other fields of the bar stay. */
export const withCustomer = (term: string, id: string | null): string => withAsk(term, 'customer', id === null ? null : { kind: 'choice', values: [id] })

const sameSheet = (one: Pick<AgreedSheet, 'party' | 'year'>, other: Pick<AgreedSheet, 'party' | 'year'>): boolean => one.party.id === other.party.id && one.year === other.year
/** N33: the whole sheet behind a card (the card may show only some of its products). */
export const wholeSheet = (read: OfficeAgreedRead | null, card: AgreedSheet): AgreedSheet => read?.sheets.find((sheet) => sameSheet(sheet, card)) ?? card

/** A write's answer: that customer's sheet of that year replaced, the others as they were. */
export function withSheet(read: OfficeAgreedRead, sheet: AgreedSheet): OfficeAgreedRead {
  return { ...read, sheets: read.sheets.map((entry) => (sameSheet(entry, sheet) ? sheet : entry)) }
}

// ---- gh-s4 (glitch hunt AP-3): a row "Add this product" made stays until its first price is typed ----------------------------------
/**
 * "Add this product" is checked, never stored (the API keeps no row without a price): the answered sheet carries it once, and any
 * later read of that customer (another act, a colleague's change, the 30 s poll) dropped it — with what was half typed in it.
 * The page keeps such rows per customer + year and puts them back under every read until the sheet holds them (a price landed).
 */
export type KeptRows = Readonly<Record<string, readonly AgreedRow[]>>

const keptKey = (sheet: Pick<AgreedSheet, 'party' | 'year'>): string => `${sheet.party.id}:${sheet.year}`

/** After "Add this product": the rows the answer has that the sheet before it had not. */
export function keepAdded(kept: KeptRows, before: AgreedSheet, after: AgreedSheet): KeptRows {
  const had = new Set(before.rows.map(refKey))
  const added = after.rows.filter((row) => !had.has(refKey(row)))
  if (added.length === 0) return kept
  const key = keptKey(after)
  const already = new Set((kept[key] ?? []).map(refKey))
  return { ...kept, [key]: [...(kept[key] ?? []), ...added.filter((row) => !already.has(refKey(row)))] }
}

/** The sheet with the kept rows it lacks put back at its end, their cells empty for its steps as they are now. */
export function withKept(sheet: AgreedSheet, kept: KeptRows): AgreedSheet {
  const rows = kept[keptKey(sheet)] ?? []
  const present = new Set(sheet.rows.map(refKey))
  const missing = rows.filter((row) => !present.has(refKey(row)))
  if (missing.length === 0) return sheet
  const empty = (row: AgreedRow): AgreedRow => ({ ...row, cells: sheet.steps.map((step) => ({ stepId: step.id, priceId: null, price: null, state: null, ask: null, version: null })) })
  return { ...sheet, rows: [...sheet.rows, ...missing.map(empty)] }
}

/** gh-s4 (glitch hunt AP-7): the page head names the year its cards show (each card's pill says its own), not today's year. */
export function headYear(read: OfficeAgreedRead, shown: readonly AgreedSheet[]): number {
  const years = new Set(shown.map((sheet) => sheet.year))
  return years.size === 1 ? [...years][0]! : read.year
}

/** The ghost button "Prices by customer" (owr-s4-4's page under the same company). */
export const PRICES_BY_CUSTOMER_PATH = '/finance/prices-by-customer'

/** The live event that says a customer's agreed prices changed (ids only: partyId, year): the page reads again. */
export const AGREED_EVENT = 'agreed_price.changed'
