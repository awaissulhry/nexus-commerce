/**
 * Buying — what one sale of a product earns before its cost: the price without VAT, minus what the channel takes.
 *
 *   profit of one sale = price ÷ (1 + VAT) − channel fees − real cost          (the Owner, 24 December 2026: without VAT)
 *
 * The price is the product's own (with VAT, in euro). The fees are the real Amazon fees of the last 90 days as a share of the
 * price; with no fee known the profit is "not known", never a guess. Parcels to buyers and ads are not in it.
 */
import prisma from '../../db.js'
import { workspaceIdForQuery } from '../../lib/workspace-context.js'
import { getRealCombinedRateByMarketplace } from '../amazon-real-fees.service.js'

export interface Earnings { priceCents: number | null; feeShare: number | null; vatShare: number; beforeCostCents: number | null }

const KEEP_MS = 10 * 60_000
const kept = new Map<string, { at: number; share: Promise<number | null> }>()
function feeShare(): Promise<number | null> {
  const key = workspaceIdForQuery() ?? ''
  const own = kept.get(key)
  if (own && Date.now() - own.at < KEEP_MS) return own.share
  const share = getRealCombinedRateByMarketplace(90).then((r) => r.blended ?? null).catch(() => null)
  kept.set(key, { at: Date.now(), share })
  return share
}

/** Pure. */
export function earnings(priceCents: number | null, fee: number | null, vatShare: number): Earnings {
  const beforeCostCents = priceCents && priceCents > 0 && fee != null ? Math.round(priceCents / (1 + vatShare) - priceCents * fee) : null
  return { priceCents: priceCents && priceCents > 0 ? priceCents : null, feeShare: fee, vatShare, beforeCostCents }
}

export async function earningsOf(productIds: readonly string[]): Promise<Map<string, Earnings>> {
  if (!productIds.length) return new Map()
  const [products, fee] = await Promise.all([prisma.product.findMany({ where: { id: { in: [...productIds] } }, select: { id: true, basePrice: true, parent: { select: { basePrice: true } } } }), feeShare()])
  const vatShare = Math.max(0, Number(process.env.NEXUS_DEFAULT_IVA_RATE_BP) || 2200) / 10_000
  return new Map(products.map((p) => [p.id, earnings(Math.round(Number(p.basePrice) * 100) || Math.round(Number(p.parent?.basePrice ?? 0) * 100) || null, fee, vatShare)]))
}
