import type { AgreedMay } from '../../../lib/agreed-grid/model'
import type { AgreedSheet } from '../../../lib/agreed-grid/schema'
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

/** A chosen customer that left the read goes back to "All customers". */
export const chosenIn = (read: OfficeAgreedRead, chosen: string | null): string | null => (chosen !== null && read.customers.some((customer) => customer.id === chosen) ? chosen : null)

/** The ghost button "Prices by customer" (owr-s4-4's page under the same company). */
export const PRICES_BY_CUSTOMER_PATH = '/finance/prices-by-customer'

/** The live event that says a customer's agreed prices changed (ids only: partyId, year): the page reads again. */
export const AGREED_EVENT = 'agreed_price.changed'
