/**
 * The typed prices of the old Amazon and eBay files, checked before a row is saved or sent. A file goes straight to the
 * channel, past the price door, so the door's yes or no is asked here: above 0, not under the floor and not over the
 * ceiling of the product (those are in the master currency: a price in another currency is only held to "above 0").
 */
import prisma from '../../db.js'
import { parseLocaleNumber } from '../../lib/parse-locale-number.js'
import { masterCurrency } from '../fx-rate.service.js'
import { listingMarketCurrency } from '../pim/follower-price.js'
import { boundsApply, priceBoundsOf, storedPriceReason, zeroPriceReason } from '../price-bounds.service.js'

export async function flatFilePriceProblems(channel: string, market: string, typed: ReadonlyArray<{ sku: string; price: unknown }>): Promise<Array<{ sku: string; error: string }>> {
  const prices = typed.flatMap((t) => { const price = parseLocaleNumber(t.price); return price === null || !t.sku ? [] : [{ sku: t.sku, price }] })
  if (!prices.length) return []
  const [products, currencyRows] = await Promise.all([
    prisma.product.findMany({ where: { sku: { in: [...new Set(prices.map((p) => p.sku))] }, deletedAt: null }, select: { sku: true, minPrice: true, maxPrice: true } }),
    prisma.marketplace.findMany({ where: { channel }, select: { channel: true, code: true, currency: true } }),
  ])
  const bounds = new Map(products.map((p) => [p.sku, priceBoundsOf(p)]))
  const speak = boundsApply(listingMarketCurrency({ channel, marketplace: market }, currencyRows), masterCurrency())
  return prices.flatMap(({ sku, price }) => {
    const reason = speak ? storedPriceReason(price, bounds.get(sku) ?? { minPrice: null, maxPrice: null }) : zeroPriceReason(price)
    return reason ? [{ sku, error: `${sku} was left out: ${reason}. Change the price, or the floor or ceiling of the product.` }] : []
  })
}
