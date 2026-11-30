import type { AgreedMay } from '../../../../lib/agreed-grid/model'
import type { PortalAgreedRead } from './api'

/**
 * owr-s4-3 step 3.3 — Orders › Agreed prices' rules, pure: who opens the page (portal.salesOrders.view AND a role that sees prices — the
 * frame's My access; unknown until it is read, so the page waits and reads nothing: it fails closed, as the menu does), and what the
 * person may do (the read's `may`: Yes / Ask with the answer right; Fiona of Finance reads only without it; never a price).
 */

/** shut: the lock page, nothing read · wait: My access not read yet · open: read the sheet. */
export type PortalDoor = 'shut' | 'wait' | 'open'

export function portalDoorOf(permissions: readonly string[], seesPrices: boolean | null): PortalDoor {
  if (!permissions.includes('portal.salesOrders.view')) return 'shut'
  if (seesPrices === null) return 'wait'
  return seesPrices ? 'open' : 'shut'
}

/** What the grid lets the customer do: Yes and Ask as the read says; a price never (that is the factory's). */
export const portalMayOf = (read: Pick<PortalAgreedRead, 'may'>): AgreedMay => ({ price: false, yes: read.may.yes, ask: read.may.ask })

/** The ghost button "Prices" (owr-s4-4's page in the same portal). */
export const PRICES_PATH = '/prices'

/** The live event that says the agreed prices changed (ids only): the page reads again. */
export const AGREED_EVENT = 'agreed_price.changed'
