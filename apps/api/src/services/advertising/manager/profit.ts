/**
 * What the sales of a product leave before ads (ProductProfitDaily: Amazon's orders with a known product cost), by product and
 * place. The same rows and the same sum as the places' profit (places/amazon.ts shop()).
 */
import { ADS_PROFIT_MIN_KNOWN_PCT } from '@nexus/shared/ads-places'
import prisma from '../../../db.js'
import { hundredthsToMinor } from '../places/sums.js'
import type { ManagerPlace } from './scope.js'
import { round2 } from './words.js'

export interface ProfitRow { productId: string; place: string; knownCents: number; leftCents: number; soldCents: number }

export async function profitRows(places: readonly ManagerPlace[], from: Date, to: Date, productIds?: readonly string[]): Promise<ProfitRow[]> {
  const own = places.filter((p) => p.channel === 'AMAZON')
  if (!own.length || productIds?.length === 0) return []
  const rows = await prisma.$queryRawUnsafe<Array<{ productId: string; marketplace: string; known: number; sold: number; left: number }>>(`
    SELECT d."productId", d.marketplace, COALESCE(SUM(d."grossRevenueCents") FILTER (WHERE d."trueProfitCents" IS NOT NULL), 0)::float8 AS known, COALESCE(SUM(d."grossRevenueCents"), 0)::float8 AS sold,
           COALESCE(SUM(d."grossRevenueCents" - d."cogsCents" - d."referralFeesCents" - d."fbaFulfillmentFeesCents" - d."fbaStorageFeesCents" - d."returnsRefundsCents" - d."otherFeesCents")
                    FILTER (WHERE d."trueProfitCents" IS NOT NULL), 0)::float8 AS left
      FROM "ProductProfitDaily" d
     WHERE d.marketplace = ANY($1::text[]) AND d.date BETWEEN $2::date AND $3::date${productIds ? ' AND d."productId" = ANY($4::text[])' : ''}
     GROUP BY 1, 2`, own.map((p) => p.market!), from, to, ...(productIds ? [[...new Set(productIds)]] : []))
  const place = new Map(own.map((p) => [p.market!, p]))
  return rows.map((r) => {
    const p = place.get(r.marketplace)!, inUnits = (hundredths: number) => hundredthsToMinor(hundredths, p.currency ?? 'EUR')
    return { productId: r.productId, place: p.id, knownCents: inUnits(r.known), leftCents: inUnits(r.left), soldCents: inUnits(r.sold) }
  })
}

/** The part of a sale the ads may cost before it loses money. null: too few sales with a known cost to say it. */
export const breakEvenPct = (known: number, left: number, sold: number): number | null =>
  known > 0 && sold > 0 && (known / sold) * 100 >= ADS_PROFIT_MIN_KNOWN_PCT ? round2(Math.max(0, left / known) * 100) : null

export async function losesOver(productIds: string[], places: readonly ManagerPlace[], from: Date, to: Date): Promise<(productId: string, place: string) => number | null> {
  const at = new Map((await profitRows(places, from, to, productIds)).map((r) => [`${r.productId}|${r.place}`, r]))
  return (productId, place) => { const r = at.get(`${productId}|${place}`); return r ? breakEvenPct(r.knownCents, r.leftCents, r.soldCents) : null }
}
