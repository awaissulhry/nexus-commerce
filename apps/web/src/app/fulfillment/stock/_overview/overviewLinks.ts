/**
 * ISR v2 ST-2 — where the Overview's tiles, "Needs a look" chips and row menu lead. While the Stock build runs, a row not
 * rebuilt yet still has its old page: the link goes there until the unit that replaces it flips the row live (ST-18
 * moves the old addresses). Pure: the tests import it.
 */
import { stockHref, stockRoute, type StockRouteId } from '../_lib/stockRoutes'

/** The old page of each Stock row not rebuilt yet (null: it had none, the link waits). Every K row is rebuilt (ST-18a). */
const OLD: Partial<Record<StockRouteId, string | null>> = {}

/** A Stock row's address (with its query when the row is live); its old page while it is not; null when none. */
export function stockLink(id: StockRouteId, query?: Record<string, string | undefined>): string | null {
  if (stockRoute(id).live) return stockHref(id, query)
  return OLD[id] ?? null
}

export const REPLENISH_CRITICAL = '/fulfillment/replenishment?filter=CRITICAL'

/** `?look=parent-units`, `?look=deleted-units`: the Overview with the list of the units that no table has a row for. */
export const PARENT_UNITS = 'parent-units'
export const DELETED_UNITS = 'deleted-units'

/** The "Needs a look" chips' doors (S01 notes): each opens its board, filtered. */
export function lookHrefs(): Record<'recallsOpen' | 'pushFailures' | 'unitsOnParents' | 'unitsOnDeleted' | 'stockoutRisk' | 'allocationGaps' | 'fbaChanges24h' | 'countsOpen', string> {
  return {
    recallsOpen: stockHref('lots', { view: 'recalls' }),
    pushFailures: stockLink('syncControl', { tab: 'push' }) ?? '/fulfillment/stock/sync-control',
    unitsOnParents: stockHref('overview', { look: PARENT_UNITS }),
    unitsOnDeleted: stockHref('overview', { look: DELETED_UNITS }),
    stockoutRisk: REPLENISH_CRITICAL,
    allocationGaps: stockHref('transfers', { view: 'suggested' }),
    fbaChanges24h: stockLink('movements', { reason: 'fba' }) ?? stockHref('amazonFba'),
    countsOpen: stockHref('counts'),
  }
}
