/**
 * GET /api/fulfillment/replenishment/sales-jumps — the SKUs that sell much faster than before ("Signals" on Replenishment › Insights).
 *
 * The finder is the one the automation rules use ("Sales spike against the forecast", demand-spike-detector.service.ts): per SKU and
 * market the speed of the last 7 days is at least twice the speed of the last 30 days, with sales on 3 days or more and at least
 * one piece in two days before. Read only; nobody is told and no suggestion changes.
 */
import prisma from '../../db.js'
import { detectDemandSpikes } from '../demand-spike-detector.service.js'

export const SALES_JUMPS_MAX = 20

export interface SalesJump { productId: string; sku: string; name: string; channel: string; marketplace: string; perDayNow: number; perDayBefore: number; ratio: number }
export interface SalesJumpsAnswer { total: number; jumps: SalesJump[] }

export async function readSalesJumps(): Promise<SalesJumpsAnswer> {
  const hits = await detectDemandSpikes()
  if (!hits.length) return { total: 0, jumps: [] }
  const products = await prisma.product.findMany({
    where: { sku: { in: [...new Set(hits.map((h) => h.product.sku))] }, isParent: false, deletedAt: null, status: { not: 'INACTIVE' } },
    select: { id: true, sku: true, name: true },
  })
  const bySku = new Map(products.map((p) => [p.sku, p]))
  const jumps = hits.flatMap((h): SalesJump[] => {
    const p = bySku.get(h.product.sku)
    return p ? [{ productId: p.id, sku: p.sku, name: p.name, channel: h.channel, marketplace: h.marketplace, perDayNow: h.spike.trailingShortVelocity, perDayBefore: h.spike.trailingLongVelocity, ratio: h.spike.velocityRatio }] : []
  }).sort((a, b) => b.ratio - a.ratio || b.perDayNow - a.perDayNow || a.sku.localeCompare(b.sku))
  return { total: jumps.length, jumps: jumps.slice(0, SALES_JUMPS_MAX) }
}
