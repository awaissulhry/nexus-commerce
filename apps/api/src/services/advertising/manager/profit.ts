/**
 * What the sales of a product leave before ads (ProductProfitDaily: Amazon's orders with a known product cost), by product and
 * place. The same rows and the same sum as the places' profit (places/amazon.ts shop()). The rows count the sales tax in; how much
 * of it is inside comes with each row, and ads-core/left-for-ads.ts says the number with and without it.
 */
import { ADS_PROFIT_MIN_KNOWN_PCT, type AdsTaxPair } from '@nexus/shared/ads-places'
import prisma from '../../../db.js'
import { goalTogether, taxInside, taxPair, type AdSalesCount } from '../../ads-core/left-for-ads.js'
import { openTax } from '../../ads-core/market-tax.js'
import { hundredthsToMinor } from '../places/sums.js'
import type { ManagerPlace } from './scope.js'
import { round2 } from './words.js'

/** `taxCents`: the tax inside `knownCents`, null when the market's rate is not known. `taxOut`: the switch, for the profit; `limitOut`: the press showed this market, for the limit. */
export interface ProfitRow { productId: string; place: string; knownCents: number; leftCents: number; soldCents: number; taxCents: number | null; counts: AdSalesCount; taxOut: boolean; limitOut: boolean }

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
  if (!rows.length) return []
  const place = new Map(own.map((p) => [p.market!, p])), tax = await openTax('AMAZON')
  return rows.map((r) => {
    const p = place.get(r.marketplace)!, inUnits = (hundredths: number) => hundredthsToMinor(hundredths, p.currency ?? 'EUR')
    const knownCents = inUnits(r.known)
    return { productId: r.productId, place: p.id, knownCents, leftCents: inUnits(r.left), soldCents: inUnits(r.sold), taxCents: taxInside(knownCents, tax.rate(r.marketplace)), counts: tax.counts(r.marketplace), taxOut: tax.on, limitOut: tax.onIn(r.marketplace) }
  })
}

/** The tax inside several rows together; null when the rate of one of them is not known. */
export const taxOf = (rows: readonly ProfitRow[]): number | null => rows.reduce<number | null>((n, r) => (n == null || r.taxCents == null ? null : n + r.taxCents), 0)

/** The part of a sale the ads may cost before it loses money, the tax counted in. null: too few sales with a known cost to say it. */
export const breakEvenPct = (known: number, left: number, sold: number): number | null =>
  known > 0 && sold > 0 && (known / sold) * 100 >= ADS_PROFIT_MIN_KNOWN_PCT ? round2(Math.max(0, left / known) * 100) : null

/** The same, the one in force and both beside it, by the rule of the summary of the places (places/sums.ts): each market with its own tax, together by what it sold. */
export interface SaleLimit { pct: number; tax: AdsTaxPair | undefined }
export function saleLimit(rows: readonly ProfitRow[], sold: number): SaleLimit | null {
  if (breakEvenPct(rows.reduce((n, r) => n + r.knownCents, 0), rows.reduce((n, r) => n + r.leftCents, 0), sold) == null) return null
  const { limit } = goalTogether([...new Set(rows.map((r) => r.place))].map((id) => {
    const own = rows.filter((r) => r.place === id)
    return { id, grossCents: own.reduce((n, r) => n + r.knownCents, 0), leftCents: own.reduce((n, r) => n + r.leftCents, 0), taxCents: taxOf(own), counts: own[0]!.counts, on: own[0]!.limitOut, shopOn: own[0]!.taxOut }
  }))
  // Two digits, as `breakEvenPct`: the page rounds, and only once. 50.48 said as 50.5 would stand there as 51.
  const pct = (part: number) => round2(part * 100)
  return limit && { pct: pct(limit.inForce), tax: taxPair(limit, pct) }
}

export async function losesOver(productIds: string[], places: readonly ManagerPlace[], from: Date, to: Date): Promise<(productId: string, place: string) => SaleLimit | null> {
  const at = new Map((await profitRows(places, from, to, productIds)).map((r) => [`${r.productId}|${r.place}`, r]))
  return (productId, place) => { const r = at.get(`${productId}|${place}`); return r ? saleLimit([r], r.soldCents) : null }
}
