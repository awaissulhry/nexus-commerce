/**
 * ISR v2 SK-2b — the Stock menu's badges in ONE read (`GET /api/stock/nav-counts`, boards S00, S00P). Each number is
 * the one its own page shows, read the same way:
 *
 *   reserved        active reservations (not released, not consumed) — the Reserved tab
 *   transfersInTransit  transfer orders shipped and not fully received (IN_TRANSIT, PARTLY_RECEIVED) — Transfers
 *   countsDue       products due for a count at our own warehouses (findDueForCount, the Counts page's due list;
 *                   at most COUNTS_DUE_CAP per warehouse — `countsDueCapped` says when a list was cut)
 *   recallsOpen     open lot recalls — Lots & recalls (rose)
 *   skusOut         products out of stock, pool-aware (readStockKpis.stockouts, the Overview tile) — Insights
 *   pushFailures    stock pushes to channels that failed (OutboundSyncQueue QUANTITY_UPDATE, FAILED) — Sync control (rose)
 *
 * A part that fails answers null (the badge is left off), never a wrong 0; the rest still answers.
 */
import prisma from '../../db.js'
import { findDueForCount } from '../cycle-count-scheduler.service.js'
import { readStockKpis } from './stock-kpis.service.js'
import { logger } from '../../utils/logger.js'

export const COUNTS_DUE_CAP = 500

export interface StockNavCounts {
  reserved: number | null
  transfersInTransit: number | null
  countsDue: number | null
  countsDueCapped: boolean
  recallsOpen: number | null
  skusOut: number | null
  pushFailures: number | null
}

async function part<T>(name: string, work: () => Promise<T>): Promise<T | null> {
  try {
    return await work()
  } catch (error) {
    logger.warn('[stock/nav-counts] a badge could not be read', { badge: name, error: error instanceof Error ? error.message : String(error) })
    return null
  }
}

async function countsDue(): Promise<{ total: number; capped: boolean }> {
  const warehouses = await prisma.stockLocation.findMany({ where: { type: 'WAREHOUSE', isActive: true }, select: { id: true } })
  let total = 0
  let capped = false
  for (const warehouse of warehouses) {
    const due = await findDueForCount({ locationId: warehouse.id, limit: COUNTS_DUE_CAP })
    total += due.length
    if (due.length >= COUNTS_DUE_CAP) capped = true
  }
  return { total, capped }
}

export async function readStockNavCounts(): Promise<StockNavCounts> {
  const [reserved, transfersInTransit, due, recallsOpen, skusOut, pushFailures] = await Promise.all([
    part('reserved', () => prisma.stockReservation.count({ where: { releasedAt: null, consumedAt: null } })),
    part('transfersInTransit', () => prisma.stockTransfer.count({ where: { status: { in: ['IN_TRANSIT', 'PARTLY_RECEIVED'] } } })),
    part('countsDue', countsDue),
    part('recallsOpen', () => prisma.lotRecall.count({ where: { status: 'OPEN' } })),
    part('skusOut', async () => (await readStockKpis()).stockouts),
    part('pushFailures', () => prisma.outboundSyncQueue.count({ where: { syncType: 'QUANTITY_UPDATE', syncStatus: 'FAILED' } })),
  ])
  return {
    reserved,
    transfersInTransit,
    countsDue: due?.total ?? null,
    countsDueCapped: due?.capped ?? false,
    recallsOpen,
    skusOut,
    pushFailures,
  }
}
