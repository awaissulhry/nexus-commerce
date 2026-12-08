import { refKey, type AgreedMay } from '../../../lib/agreed-grid/model'
import type { AgreedRow, AgreedSheet } from '../../../lib/agreed-grid/schema'
import type { OfficeAgreedRead } from './api'

/**
 * owr-s4-3 step 3.2 — Finance › Agreed prices' rules, pure: who opens the page and who types (plan.md § 3 D11 line 7: the price right =
 * pricelists.view AND the price grain, no new right; writes pricelists.manage AND the grain — Sales holds pricelists.view without the
 * grain and gets the shut page, with no read made), which customers' cards show, and a write's answered sheet in place.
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

/** The cards on screen: every customer's ("All customers"), or the chosen one's. */
export function shownSheets(read: OfficeAgreedRead, chosen: string | null): AgreedSheet[] {
  return chosen === null ? read.sheets : read.sheets.filter((sheet) => sheet.party.id === chosen)
}

/** A write's answer: that customer's sheet replaced, the others as they were. */
export function withSheet(read: OfficeAgreedRead, sheet: AgreedSheet): OfficeAgreedRead {
  return { ...read, sheets: read.sheets.map((entry) => (entry.party.id === sheet.party.id ? sheet : entry)) }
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

/** A chosen customer that left the read goes back to "All customers". */
export const chosenIn = (read: OfficeAgreedRead, chosen: string | null): string | null => (chosen !== null && read.customers.some((customer) => customer.id === chosen) ? chosen : null)

/** The ghost button "Prices by customer" (owr-s4-4's page under the same company). */
export const PRICES_BY_CUSTOMER_PATH = '/finance/prices-by-customer'

/** The live event that says a customer's agreed prices changed (ids only: partyId, year): the page reads again. */
export const AGREED_EVENT = 'agreed_price.changed'
