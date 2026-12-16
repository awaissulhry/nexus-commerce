/**
 * ISR v2 ST-1 — the Stock menu's badges from ONE read, `GET /api/stock/nav-counts` (SK-2b). Pure: the tests import it
 * in Node.
 *
 * A part the server could not read comes back null: its badge is left off, never a wrong 0. A broken answer → null
 * (the shared read keeps the last good one).
 */
import type { StockCountKey, StockCounts } from '../_lib/stockRoutes'

export const STOCK_NAV_COUNTS_PATH = '/api/stock/nav-counts'

const KEYS: readonly StockCountKey[] = ['reserved', 'transfersInTransit', 'countsDue', 'recallsOpen', 'skusOut', 'pushFailures']

/** The menu counts from the server's answer; null when it is not the nav-counts shape. */
export function stockCountsFrom(body: unknown): StockCounts | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  const raw = body as Record<string, unknown>
  if (!KEYS.some(key => key in raw)) return null
  const counts: StockCounts = {}
  for (const key of KEYS) {
    const value = raw[key]
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) counts[key] = Math.floor(value)
  }
  return counts
}
