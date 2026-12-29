/**
 * IB-8 — GET /api/fulfillment/suppliers/scorecards?period= : every active supplier's scorecard in one read (the list form of
 * GET /fulfillment/suppliers/:id/scorecard, for the By supplier view and the Problems scorecard's "All suppliers").
 *
 * The numbers are `scoreSupplierPos` (supplier-scorecard.ts), so each row equals the one-supplier answer for the same
 * window. Three queries for any number of suppliers: the suppliers, their POs in the window, and the open PO counts.
 *
 *   period   30 | 90 | 365 (days; also "30d", "90d", "12m"); windowDays= is read too; else 365, as the one-supplier read
 */
import prisma from '../../db.js'
import { ORDERED_POS, ownSpendCents, scoreSupplierPos } from './supplier-scorecard.js'

const PERIOD_DAYS: Record<string, number> = { '30d': 30, '90d': 90, '12m': 365, '1y': 365 }

/** The window in days from `period` (or `windowDays`); 1–3650, default 365. */
export function scorecardWindowDays(period: unknown, windowDays?: unknown): number {
  const p = typeof period === 'string' ? period.trim().toLowerCase() : ''
  const n = PERIOD_DAYS[p] ?? (Number(p) || Number(windowDays) || 365)
  return Math.max(1, Math.min(3650, Math.round(n)))
}

export async function readSupplierScorecards(period: unknown, windowDaysIn?: unknown, now: number = Date.now()) {
  const windowDays = scorecardWindowDays(period, windowDaysIn)
  const since = new Date(now - windowDays * 86400_000)
  const suppliers = await prisma.supplier.findMany({
    where: { isActive: true },
    select: { id: true, name: true, leadTimeDays: true, defaultCurrency: true },
    orderBy: { name: 'asc' },
  })
  const ids = suppliers.map((s) => s.id)
  const [pos, open] = await Promise.all([
    prisma.purchaseOrder.findMany({
      where: { supplierId: { in: ids }, createdAt: { gte: since }, ...ORDERED_POS },
      select: {
        supplierId: true, createdAt: true, totalCents: true, currencyCode: true,
        inboundShipments: {
          select: {
            status: true, arrivedAt: true, expectedAt: true, currencyCode: true, exchangeRate: true,
            items: { select: { qcStatus: true, quantityReceived: true, quantityExpected: true } },
          },
        },
      },
    }),
    prisma.purchaseOrder.groupBy({
      by: ['supplierId'],
      // As the one-supplier read: open = not received, not cancelled, not deleted.
      where: { supplierId: { in: ids }, deletedAt: null, status: { notIn: ['RECEIVED', 'CANCELLED'] } },
      _count: { _all: true },
    }),
  ])
  const posOf = new Map<string, typeof pos>()
  for (const po of pos) {
    if (!po.supplierId) continue
    posOf.set(po.supplierId, [...(posOf.get(po.supplierId) ?? []), po])
  }
  const openOf = new Map(open.map((o) => [o.supplierId, o._count._all]))

  return {
    windowDays,
    since: since.toISOString(),
    count: suppliers.length,
    items: suppliers.map((supplier) => {
      const mine = posOf.get(supplier.id) ?? []
      const score = scoreSupplierPos(mine)
      return {
        supplierId: supplier.id,
        supplierName: supplier.name,
        windowDays,
        since: since.toISOString(),
        leadTime: { stated: supplier.leadTimeDays, ...score.leadTime },
        onTime: score.onTime,
        defectRate: score.defectRate,
        fillRate: score.fillRate,
        openPOs: openOf.get(supplier.id) ?? 0,
        spend: {
          totalCents: ownSpendCents(score.spendByCurrency, supplier.defaultCurrency ?? 'EUR'),
          byCurrency: score.spendByCurrency,
          currencyCode: supplier.defaultCurrency ?? 'EUR',
          poCount: mine.length,
          eurCents: score.spendEur.eurCents,
          unconverted: score.spendEur.unconverted,
        },
      }
    }),
  }
}
