/**
 * ISR v2 ST-2 — where the Overview's tiles, "Needs a look" chips and row menu lead. While the Stock build runs, a row not
 * rebuilt yet still has its old page: the link goes there until the unit that replaces it flips the row live (ST-18
 * moves the old addresses). Pure: the tests import it.
 */
import { stockHref, stockRoute, type StockRouteId } from '../_lib/stockRoutes'

/** The old page of each Stock row not rebuilt yet (null: it had none, the link waits). */
const OLD: Partial<Record<StockRouteId, string | null>> = {
  movements: null,
  reserved: '/fulfillment/stock/reservations',
  counts: '/fulfillment/stock/cycle-count',
  amazonFba: '/fulfillment/stock/fba-pan-eu',
  valuation: '/fulfillment/stock/analytics',
  insights: '/fulfillment/stock/stockouts',
}

/** A Stock row's address (with its query when the row is live); its old page while it is not; null when none. */
export function stockLink(id: StockRouteId, query?: Record<string, string | undefined>): string | null {
  if (stockRoute(id).live) return stockHref(id, query)
  return OLD[id] ?? null
}

export const REPLENISH_CRITICAL = '/fulfillment/replenishment?filter=CRITICAL'

/** The "Needs a look" chips' doors (S01 notes): each opens its board, filtered. */
export function lookHrefs(): Record<'recallsOpen' | 'pushFailures' | 'stockoutRisk' | 'allocationGaps' | 'fbaChanges24h' | 'countsOpen', string> {
  return {
    recallsOpen: stockLink('lots', { view: 'recalls' }) ?? '/fulfillment/stock/recalls',
    pushFailures: stockLink('syncControl', { tab: 'push' }) ?? '/fulfillment/stock/sync-control',
    stockoutRisk: REPLENISH_CRITICAL,
    allocationGaps: stockLink('transfers', { view: 'suggested' }) ?? '/fulfillment/stock/transfers',
    fbaChanges24h: stockLink('movements', { reason: 'fba' }) ?? stockLink('amazonFba') ?? '/fulfillment/stock/fba-pan-eu',
    countsOpen: stockLink('counts') ?? '/fulfillment/stock/cycle-count',
  }
}
