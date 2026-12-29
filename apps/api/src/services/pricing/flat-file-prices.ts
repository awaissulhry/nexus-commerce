/**
 * The typed prices of the old Amazon and eBay files, checked before a row is saved or sent. A file goes straight to the
 * channel, past the price door, so the door's yes or no is asked here: above 0, not under the floor and not over the
 * ceiling of the product. Those are typed in euro: in a market with other money they are worked out with the rate of today, and there the
 * price door would ask. A file cannot be asked, so such a row stays out too; a price that the listing has already is only carried along.
 */
import prisma from '../../db.js'
import { parseLocaleNumber } from '../../lib/parse-locale-number.js'
import { masterCurrency } from '../fx-rate.service.js'
import { isDay } from '../numbers/period.js'
import { limitsSayToday } from '../pim/floor-today.js'
import { listingMarketCurrency } from '../pim/follower-price.js'
import { boundsApply, priceBoundsOf, storedPriceReason, zeroPriceReason } from '../price-bounds.service.js'
import { noDiscount, notLowerPart } from './prices/lowest-price.js'
import { todayIn } from './sale-days.js'

export async function flatFilePriceProblems(channel: string, market: string, typed: ReadonlyArray<{ sku: string; price: unknown; sale?: { price: unknown; start: unknown; end: unknown } }>): Promise<Array<{ sku: string; error: string }>> {
  const sales = await salesThatAreNone(channel, market, typed)
  const prices = typed.flatMap((t) => { const price = parseLocaleNumber(t.price); return price === null || !t.sku ? [] : [{ sku: t.sku, price }] })
  if (!prices.length) return sales
  const [products, currencyRows] = await Promise.all([
    prisma.product.findMany({ where: { sku: { in: [...new Set(prices.map((p) => p.sku))] }, deletedAt: null }, select: { sku: true, minPrice: true, maxPrice: true } }),
    prisma.marketplace.findMany({ where: { channel }, select: { channel: true, code: true, currency: true } }),
  ])
  const bounds = new Map(products.map((p) => [p.sku, priceBoundsOf(p)]))
  const currency = listingMarketCurrency({ channel, marketplace: market }, currencyRows)
  const speak = boundsApply(currency, masterCurrency())
  const say = !speak && [...bounds.values()].some((b) => b.minPrice !== null || b.maxPrice !== null) ? await limitsSayToday() : null
  const asked = say ? prices.flatMap(({ sku, price }) => { const own = bounds.get(sku), words = own && say(price, own, currency); return words ? [[sku, words] as const] : [] }) : []
  const has = asked.length ? new Set((await prisma.channelListing.findMany({ where: { channel, marketplace: { equals: market, mode: 'insensitive' }, product: { sku: { in: asked.map(([sku]) => sku) }, deletedAt: null } }, select: { price: true, product: { select: { sku: true } } } })).map((l) => `${l.product.sku}|${Number(l.price ?? 0)}`)) : new Set<string>()
  const asks = new Map(asked)
  const wrong = prices.flatMap(({ sku, price }) => {
    const reason = speak ? storedPriceReason(price, bounds.get(sku) ?? { minPrice: null, maxPrice: null }) : zeroPriceReason(price)
    if (reason) return [{ sku, error: `${sku} was left out: ${reason}. Change the price, or the floor or ceiling of the product.` }]
    const words = asks.get(sku)
    return words && !has.has(`${sku}|${price}`) ? [{ sku, error: `${sku} was left out: ${words} A file cannot be asked: set this price in Pricing, there Nexus asks you.` }] : []
  })
  return [...wrong, ...sales.filter((s) => !wrong.some((w) => w.sku === s.sku))]
}

/** The sales of a file that are not lower than the 30 days before them, or are over: the last ones change nothing for a buyer. */
async function salesThatAreNone(channel: string, market: string, typed: ReadonlyArray<{ sku: string; sale?: { price: unknown; start: unknown; end: unknown } }>): Promise<Array<{ sku: string; error: string }>> {
  const dayIn = (value: unknown) => { const day = String(value ?? '').slice(0, 10); return isDay(day) ? day : null }
  const today = todayIn(market)
  const wishes = typed.flatMap((t) => { const price = parseLocaleNumber(t.sale?.price), start = dayIn(t.sale?.start), end = dayIn(t.sale?.end); return price === null || !start || !end || end < today || !t.sku ? [] : [{ sku: t.sku, saleCents: Math.round(price * 100), firstDay: start }] })
  if (!wishes.length) return []
  const listings = await prisma.channelListing.findMany({ where: { channel, marketplace: { equals: market, mode: 'insensitive' }, product: { sku: { in: wishes.map((w) => w.sku) }, deletedAt: null } }, select: { id: true, salePrice: true, product: { select: { sku: true } } } })
  const bySku = new Map(listings.map((l) => [l.product.sku, l]))
  // A sale the listing has already: the file only carries it along.
  const asked = wishes.flatMap((w) => { const l = bySku.get(w.sku); return l && Math.round(Number(l.salePrice ?? 0) * 100) !== w.saleCents ? [{ ...w, listingId: l.id }] : [] })
  const high = await noDiscount(asked)
  if (!high.size) return []
  const currency = listingMarketCurrency({ channel, marketplace: market }, await prisma.marketplace.findMany({ where: { channel }, select: { channel: true, code: true, currency: true } })) ?? masterCurrency()
  return asked.flatMap((w) => (high.has(w.listingId) ? [{ sku: w.sku, error: `${w.sku} was left out: its sale price is no discount, ${notLowerPart(high.get(w.listingId)!, currency)}. Change the sale price or take it out of the row.` }] : []))
}
