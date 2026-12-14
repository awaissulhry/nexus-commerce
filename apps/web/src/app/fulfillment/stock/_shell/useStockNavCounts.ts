'use client'

/**
 * ISR v2 ST-1 — the Stock menu counts, on the shared area read (`fulfillment/_area/strip/useAreaPipeline`):
 * GET /api/stock/nav-counts on mount, every 60 s, on focus and shortly after stock moves. A failed read keeps the last
 * counts; with none the menu simply shows no badges.
 */
import { getBackendUrl } from '@/lib/backend-url'
import { useAreaPipeline } from '../../_area/strip/useAreaPipeline'
import type { StockCounts } from '../_lib/stockRoutes'
import { STOCK_NAV_COUNTS_PATH, stockCountsFrom } from './stockNavCounts'

async function readStockNavCounts(): Promise<StockCounts | null> {
  try {
    const res = await fetch(`${getBackendUrl()}${STOCK_NAV_COUNTS_PATH}`, { cache: 'no-store', signal: AbortSignal.timeout(20_000) })
    return res.ok ? stockCountsFrom(await res.json()) : null
  } catch {
    return null
  }
}

const EVENTS = ['stock.adjusted', 'stock.transferred'] as const

export function useStockNavCounts(enabled: boolean): StockCounts {
  const { reading } = useAreaPipeline(enabled, readStockNavCounts, [...EVENTS])
  return reading ?? {}
}
