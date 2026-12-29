/**
 * GET /advertising/products/money?id= — what is left of one piece in each shop and market, without the tax and as the engines
 * count today. Amazon from its orders of 90 days; eBay from the listing that sells most, as the eBay numbers of Nexus keep it.
 */
import type { AdsProductMoney, AdsProductPieceAt } from '@nexus/shared/ads-products'
import prisma from '../../../db.js'
import { sellable } from '../manager/products.js'
import { ebayMarket } from '../today/asks-pure.js'
import { pieceOf, soldBy, type Place } from './board.js'
import { ebayPiece } from './one-pure.js'
import { familyOf } from './plan.js'
import { taxPctOf } from './pure.js'

export async function productMoney(id: string): Promise<AdsProductMoney | null> {
  const f = await familyOf(id); if (!f) return null
  const own = sellable(f), all = [...new Set([f.id, ...own])], [sold, children, markets, listings] = await Promise.all([
    soldBy(own), prisma.product.findMany({ where: { id: { in: own } }, select: { id: true, basePrice: true, costPrice: true, weightedAvgCostCents: true } }), prisma.marketplace.findMany({ where: { channel: { in: ['AMAZON', 'EBAY'] } }, select: { channel: true, code: true, currency: true, vatRate: true, taxInclusive: true, region: true } }),
    prisma.ebayListingIndex.findMany({ where: { productIds: { hasSome: all }, endedAt: null }, select: { itemId: true, marketplace: true, quantitySold: true } }),
  ])
  const byId = new Map(children.map((c) => [c.id, c])), amazon = new Map<string, Place>(markets.filter((m) => m.channel === 'AMAZON').map((m) => [m.code, m])), places: AdsProductPieceAt[] = []
  for (const market of [...new Set(sold.map((s) => s.market))]) {
    const here = sold.filter((s) => s.market === market), { market: _at, currency, todayPct, inForce, from: _from, ...piece } = pieceOf(own, here, byId, amazon)
    places.push({ channel: 'AMAZON', market, currency, pieces: here.reduce((n, s) => n + s.units, 0), from: 'orders', piece, todayPct, inForce })
  }
  const economics = listings.length ? await prisma.ebayListingEconomics.findMany({ where: { OR: listings.map((l) => ({ itemId: l.itemId, marketplace: l.marketplace })) }, select: { itemId: true, marketplace: true, priceCents: true, currency: true, cogsCents: true, ebayFeesCents: true, shippingCostCents: true } }) : []
  for (const market of [...new Set(listings.map((l) => l.marketplace))]) {
    const best = listings.filter((l) => l.marketplace === market).sort((a, b) => (b.quantitySold ?? 0) - (a.quantitySold ?? 0) || a.itemId.localeCompare(b.itemId)).find((l) => economics.some((e) => e.itemId === l.itemId && e.marketplace === market)), e = best && economics.find((x) => x.itemId === best.itemId && x.marketplace === market)
    if (!e) continue
    const code = ebayMarket(market) ?? market, at = markets.find((m) => m.channel === 'EBAY' && ebayMarket(m.code) === code && taxPctOf(m.vatRate)) ?? amazon.get(code)
    places.push(ebayPiece(e, taxPctOf(at?.vatRate), best.quantitySold ?? 0))
  }
  return { id: f.id, places: places.sort((a, b) => a.channel.localeCompare(b.channel) || b.pieces - a.pieces || a.market.localeCompare(b.market)), costMissing: children.filter((c) => !(Number(c.costPrice ?? 0) > 0) && !((c.weightedAvgCostCents ?? 0) > 0)).length }
}
