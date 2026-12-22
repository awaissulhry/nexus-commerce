import { portalAgreedSheet } from '@nexus/factory-domain/pricing/agreed'
import { PORTAL_AGREED_FILTERS } from '@nexus/factory-domain/views/filters/lists/portal'
import { readTerm } from '@nexus/factory-domain/views/filters/spec'
import type { AgreedMay } from '../../../../lib/agreed-grid/model'
import type { AgreedSheet } from '../../../../lib/agreed-grid/schema'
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

/** The open asks of a sheet (what an ask just made is what was not there before). */
export const asksIn = (sheet: Pick<AgreedSheet, 'rows'>): Set<string> => new Set(sheet.rows.flatMap((row) => row.cells.flatMap((cell) => (cell.ask ? [cell.ask.id] : []))))

/** The live event that says the agreed prices changed (ids only): the page reads again. */
export const AGREED_EVENT = 'agreed_price.changed'

/**
 * N33 F1: an act's answer under the filter bar. The read is asked with the term (the server keeps the rows); an act (Yes, Ask, a new row, a
 * step) answers the whole sheet, so the page keeps of it what the bar keeps — the server's ONE rule (pricing/agreed `portalAgreedSheet`). A
 * row the customer adds asks the factory for each of its prices, so under the bar's own choices it always stays in view.
 */
export const shownSheet = (sheet: AgreedSheet, f: string): AgreedSheet => (f === '' ? sheet : portalAgreedSheet(sheet, readTerm(PORTAL_AGREED_FILTERS, f, () => true).asks))
