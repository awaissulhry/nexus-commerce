/**
 * The lowest price a buyer could pay in the 30 days before a day: the old price a shop in the EU may show beside a sale
 * (Omnibus directive). It comes from what Nexus wrote down: every price change (`PriceChangeEvent`), every change of the
 * master price for the listings that followed it (`AuditLog`), every sale of a listing (`ChannelListingOverride`) and every
 * line of a sale. What a person changed at the channel itself is not in it.
 *
 * A sale that is not lower than that price is no discount and does not go out as one. `notLower` is the ONE answer to it:
 * the sale window, "Send", the clock, the price door, the eBay discounts and the old files all ask here. "Buy more, pay
 * less" does not: it lowers no price, a buyer gets it for taking more pieces.
 */
import { isStillDraftListing } from '@nexus/shared/push-lock'
import prisma from '../../../db.js'
import { addDays, startOf } from '../../numbers/period.js'
import { zoneOfMarket } from '../sale-days.js'
import { money } from '../money-words.js'
import { computeListingPrice, FOLLOWER_PRICE_HOLD_MS } from '../../pim/follower-price.js'
import { cents } from './price-now.js'

export interface PricePoint { at: Date; cents: number }
export interface SaleSpan { cents: number; from: Date; to: Date }
/** `points`: the normal price from that moment on, oldest first; `before`: the price in front of the first point. */
export function lowestIn(from: Date, to: Date, before: number | null, points: readonly PricePoint[], sales: readonly SaleSpan[]): number | null {
  const seen: number[] = []
  let price = before
  for (const p of points) {
    if (p.at <= from) { price = p.cents; continue }
    if (p.at >= to) break
    if (price !== null) seen.push(price)
    price = p.cents
  }
  if (price !== null) seen.push(price)
  for (const s of sales) if (s.from < to && s.to > from) seen.push(s.cents)
  return seen.length ? Math.min(...seen) : null
}

export interface ListingPlace { listingId: string; productId: string; channel: string; marketplace: string; normalCents: number | null }
export async function lowestBefore(places: ReadonlyArray<ListingPlace & { day?: string }>, firstDay: string, days = 30, notSaleId?: string): Promise<Map<string, number | null>> {
  const history = await priceHistory(places, 400)
  return new Map(places.map((p) => {
    const zone = zoneOfMarket(p.marketplace)
    const h = history.get(p.listingId)!, day = p.day ?? firstDay
    return [p.listingId, lowestIn(startOf(addDays(day, -days), zone), startOf(day, zone), h.before ?? p.normalCents, h.points, h.sales.filter((s) => !notSaleId || s.saleId !== notSaleId))]
  }))
}

/** At or above the lowest price of before: no discount. Not known (`null`) stops nothing. */
export const notLower = (saleCents: number, lowestCents: number | null): lowestCents is number => lowestCents !== null && lowestCents > 0 && saleCents >= lowestCents
export const notLowerWords = (lowestCents: number, currency: string) => `Not lower than the last 30 days: ${money(lowestCents, currency)}`
/** The same inside a sentence: "the sale was not set: it is not lower than …". */
export const notLowerPart = (lowestCents: number, currency: string) => `it is ${notLowerWords(lowestCents, currency).replace(/^N/, 'n')}`

export interface SaleWish { listingId: string; saleCents: number; firstDay: string }
/** Of these sales the ones that are no discount, with the lowest price of the 30 days before their first day. A listing that no buyer ever saw has none. */
export async function noDiscount(wishes: readonly SaleWish[], notSaleId?: string): Promise<Map<string, number>> {
  if (!wishes.length) return new Map()
  const rows = await prisma.channelListing.findMany({ where: { id: { in: [...new Set(wishes.map((w) => w.listingId))] } }, select: { id: true, productId: true, channel: true, marketplace: true, price: true, priceOverride: true, followMasterPrice: true, listingStatus: true, isPublished: true, externalListingId: true } })
  const seen = new Map(rows.filter((r) => !isStillDraftListing(r)).map((r) => [r.id, r]))
  const places = wishes.flatMap((w) => { const r = seen.get(w.listingId); return r ? [{ listingId: r.id, productId: r.productId, channel: r.channel, marketplace: r.marketplace, day: w.firstDay, normalCents: cents(r.followMasterPrice ? r.price : r.priceOverride ?? r.price) }] : [] })
  if (!places.length) return new Map()
  const lowest = await lowestBefore(places, places[0].day, 30, notSaleId)
  return new Map(wishes.flatMap((w) => { const low = lowest.get(w.listingId) ?? null; return notLower(w.saleCents, low) ? [[w.listingId, low] as const] : [] }))
}

/**
 * A price change is kept by product, channel and market. When the product stands there twice (a second eBay account, an extra
 * listing), the note on the listing itself says whose change it was: both are written in one go. A change without such a note counts for all.
 */
interface OnListing { listingId: string; productId: string; channel: string; marketplace: string; at: Date; cents: number | null }
const sameChange = (o: OnListing, e: { changedAt: Date; newPrice: unknown }) => o.cents === cents(e.newPrice) && Math.abs(o.at.getTime() - e.changedAt.getTime()) < 2_000
async function changesOfTwins(places: readonly ListingPlace[], since: Date): Promise<OnListing[]> {
  const rows = await prisma.$queryRaw<Array<{ listingId: string; productId: string; channel: string; marketplace: string; at: Date; price: string | null }>>`
    SELECT l.id AS "listingId", l."productId", l.channel, l.marketplace, o."createdAt" AS at, o."newValue" AS price
      FROM "ChannelListing" l JOIN "ChannelListingOverride" o ON o."channelListingId" = l.id AND o."fieldName" = 'price' AND o."createdAt" >= ${since}
     WHERE l."productId" = ANY(${[...new Set(places.map((p) => p.productId))]}::text[])
       AND EXISTS (SELECT 1 FROM "ChannelListing" t WHERE t."productId" = l."productId" AND t.channel = l.channel AND t.marketplace = l.marketplace AND t.id <> l.id)`
  return rows.map(({ price, ...r }) => ({ ...r, cents: cents(price) }))
}

export interface PriceHistory { before: number | null; points: Array<PricePoint & { by: string | null; source: string; words: string }>; sales: Array<SaleSpan & { name: string | null; saleId: string | null }> }
export async function priceHistory(places: readonly ListingPlace[], days: number): Promise<Map<string, PriceHistory>> {
  const since = new Date(Date.now() - days * 86_400_000)
  const ids = places.map((p) => p.listingId)
  const [events, audits, lines, masters, elsewhere] = await Promise.all([
    prisma.priceChangeEvent.findMany({
      where: { productId: { in: [...new Set(places.map((p) => p.productId))] }, changedAt: { gte: since }, source: { notIn: ['PROMO_START', 'PROMO_END'] } }, orderBy: { changedAt: 'asc' },
      select: { productId: true, channel: true, marketplace: true, oldPrice: true, newPrice: true, changedAt: true, source: true, reason: true, actor: true },
    }),
    prisma.channelListingOverride.findMany({ where: { channelListingId: { in: ids }, fieldName: 'salePrice', createdAt: { gte: since } }, orderBy: { createdAt: 'asc' }, select: { channelListingId: true, newValue: true, createdAt: true, changedBy: true } }),
    prisma.priceSaleLine.findMany({ where: { channelListingId: { in: ids }, OR: [{ startedAt: { not: null } }, { state: 'PLANNED' }] }, select: { channelListingId: true, salePrice: true, startedAt: true, endedAt: true, way: true, sale: { select: { id: true, name: true, firstDay: true, lastDay: true } } } }),
    prisma.auditLog.findMany({ where: { entityType: 'Product', entityId: { in: [...new Set(places.map((p) => p.productId))] }, metadata: { path: ['field'], equals: 'basePrice' }, createdAt: { gte: since } }, orderBy: { createdAt: 'asc' }, select: { entityId: true, before: true, after: true, metadata: true, userId: true, createdAt: true } }),
    changesOfTwins(places, since),
  ])
  const notMine = (p: ListingPlace) => { const marks = elsewhere.filter((o) => o.productId === p.productId && o.channel === p.channel && o.marketplace === p.marketplace); return (e: { changedAt: Date; newPrice: unknown }) => marks.some((o) => o.listingId !== p.listingId && sameChange(o, e)) && !marks.some((o) => o.listingId === p.listingId && sameChange(o, e)) }
  const rules = masters.length ? new Map((await prisma.channelListing.findMany({ where: { id: { in: ids } }, select: { id: true, pricingRule: true, priceAdjustmentPercent: true } })).map((l) => [l.id, l])) : new Map()
  return new Map(places.map((p): [string, PriceHistory] => {
    const other = notMine(p)
    const own = events.filter((e) => e.productId === p.productId && e.channel === p.channel && e.marketplace === p.marketplace && !other(e))
    const zone = zoneOfMarket(p.marketplace)
    const spans: PriceHistory['sales'] = []
    // "80 2026-12-20→2026-12-24": a sale of the listing, until its last day or until the next change of it.
    const changes = audits.filter((a) => a.channelListingId === p.listingId)
    changes.forEach((a, i) => {
      const m = /^(\d+(?:\.\d+)?) (\d{4}-\d{2}-\d{2})→(\d{4}-\d{2}-\d{2})$/.exec(a.newValue ?? '')
      if (!m) return
      const [from, end] = [startOf(m[2], zone), startOf(addDays(m[3], 1), zone)]
      const next = changes[i + 1]?.createdAt
      const span = { cents: cents(m[1])!, from: from > a.createdAt ? from : a.createdAt, to: next && next < end ? next : end }
      if (span.from < span.to) spans.push({ ...span, name: null, saleId: a.changedBy?.startsWith('sale:') ? a.changedBy.slice(5) : null })
    })
    for (const l of lines) {
      // Amazon's own sales stand in the changes of the listing, once they were sent.
      if (l.channelListingId !== p.listingId || (l.way === 'AMAZON' && l.startedAt)) continue
      spans.push({ cents: cents(l.salePrice)!, from: l.startedAt ?? startOf(l.sale.firstDay.toISOString().slice(0, 10), zone), to: l.endedAt ?? (l.sale.lastDay ? startOf(addDays(l.sale.lastDay.toISOString().slice(0, 10), 1), zone) : new Date(8.64e15)), name: l.sale.name, saleId: l.sale.id })
    }
    const moved = own.map((e) => ({ at: e.changedAt, was: cents(e.oldPrice), cents: cents(e.newPrice), by: e.actor, source: e.source as string, words: e.reason }))
    // The master price moved, and this listing with it.
    const rule = rules.get(p.listingId)
    for (const m of masters) {
      if (m.entityId !== p.productId || !rule || !((m.metadata as { cascadedListingIds?: unknown } | null)?.cascadedListingIds as unknown[] | undefined)?.includes(p.listingId)) continue
      const priced = (side: unknown) => { const base = Number((side as { basePrice?: unknown } | null)?.basePrice); return Number.isFinite(base) && base > 0 ? cents(computeListingPrice(base, rule.pricingRule, true, rule.priceAdjustmentPercent)) : null }
      moved.push({ at: m.createdAt, was: priced(m.before), cents: priced(m.after), by: m.userId, source: 'MASTER', words: 'Master price' })
    }
    moved.sort((a, b) => a.at.getTime() - b.at.getTime())
    // A price that was replaced or taken back within the 30 seconds before it leaves: no buyer ever saw it.
    const points = moved.flatMap(({ was: _was, ...m }, i) => (m.cents === null || (moved[i + 1] && moved[i + 1].at.getTime() - m.at.getTime() < FOLLOWER_PRICE_HOLD_MS) ? [] : [{ ...m, cents: m.cents }]))
    return [p.listingId, { before: moved.length ? moved[0].was : null, points, sales: spans.filter((s) => s.to.getTime() - s.from.getTime() >= FOLLOWER_PRICE_HOLD_MS).sort((a, b) => a.from.getTime() - b.from.getTime()) }]
  }))
}
