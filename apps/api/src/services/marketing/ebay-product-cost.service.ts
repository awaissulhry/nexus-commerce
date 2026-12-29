/**
 * What a person says a listing costs, saved at its products. A listing with sizes has a product for each: the number fills the sizes
 * that have no cost, and never writes over a cost that somebody knows. A listing of one product takes the new number as it is.
 */
import { workspaceKey } from '@nexus/database/workspace-context'
import prisma from '../../db.js'
import { rebuildEbayListingEconomics } from '../ads-core/ebay-margin.js'
import { done, refused, type ServiceOutcome } from '../automation/service-outcome.js'

export interface Costed { id: string; sku: string; costPrice: unknown; weightedAvgCostCents: number | null }
const has = (p: Pick<Costed, 'costPrice' | 'weightedAvgCostCents'>): boolean => Number(p.costPrice ?? 0) > 0 || (p.weightedAvgCostCents ?? 0) > 0
/** Which of them get the number, and which keep their own. Pure. */
export function costTargets<P extends Pick<Costed, 'costPrice' | 'weightedAvgCostCents'>>(products: readonly P[]): { write: P[]; keep: P[] } {
  return products.length <= 1 ? { write: [...products], keep: [] } : { write: products.filter((p) => !has(p)), keep: products.filter(has) }
}

export interface CostSaved { ok: true; updatedProducts: string[]; keptProducts: string[]; economicsStatus: string | null; breakEvenAdRatePct: number | null }
export async function saveListingCost(b: { itemId?: unknown; marketplace?: unknown; costEur?: unknown }, userId: string | null): Promise<ServiceOutcome<CostSaved>> {
  const { itemId, marketplace, costEur } = b
  if (typeof costEur !== 'number' || !Number.isFinite(costEur) || costEur <= 0 || costEur > 100000) return refused(400, { error: 'costEur must be a positive number' })
  if (typeof itemId !== 'string' || typeof marketplace !== 'string') return refused(400, { error: 'itemId and marketplace are needed' })
  const where = { marketplace_itemId: workspaceKey({ marketplace, itemId }) }, listing = await prisma.ebayListingIndex.findUnique({ where, select: { productIds: true } })
  if (!listing) return refused(404, { error: 'listing not indexed' })
  if (!listing.productIds.length) return refused(400, { error: 'match the listing to a product first' })
  const products = await prisma.product.findMany({ where: { id: { in: listing.productIds } }, select: { id: true, sku: true, costPrice: true, weightedAvgCostCents: true }, orderBy: { sku: 'asc' } }), { write, keep } = costTargets(products)
  if (!write.length) return refused(409, { error: `All ${keep.length} sizes of this listing have a cost of their own. Change them one by one in Commerce, so that no right cost is lost.` })
  await prisma.product.updateMany({ where: { id: { in: write.map((p) => p.id) } }, data: { costPrice: costEur.toFixed(2) } })
  await prisma.campaignAction.create({
    data: {
      userId, channel: 'EBAY', actionType: 'set_product_cost', entityType: 'LISTING', entityId: itemId, payloadBefore: { costs: Object.fromEntries(write.map((p) => [p.sku, p.costPrice?.toString() ?? null])) },
      payloadAfter: { costEur, products: write.map((p) => p.sku), kept: keep.map((p) => p.sku), _mode: 'local' }, channelResponseStatus: 'SUCCESS',
    },
  }).catch(() => {})
  await rebuildEbayListingEconomics()
  const eco = await prisma.ebayListingEconomics.findUnique({ where: { marketplace_itemId: workspaceKey({ marketplace, itemId }) } })
  return done({ ok: true, updatedProducts: write.map((p) => p.sku), keptProducts: keep.map((p) => p.sku), economicsStatus: eco?.dataStatus ?? null, breakEvenAdRatePct: eco?.breakEvenAdRatePct != null && eco.dataStatus !== 'MISSING_RATE' ? Number(eco.breakEvenAdRatePct) : null })
}
