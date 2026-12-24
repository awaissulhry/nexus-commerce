/**
 * The lowest price a buyer could pay in the 30 days before a day: the old price a shop in the EU may show beside a sale
 * (Omnibus directive). It comes from what Nexus wrote down: every price change (`PriceChangeEvent`), every sale of a listing
 * (`ChannelListingOverride`) and every line of a sale. What a person changed at the channel itself is not in it.
 */
import prisma from '../../../db.js'
import { addDays, startOf } from '../../numbers/period.js'
import { zoneOfMarket } from '../sale-days.js'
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
export async function lowestBefore(places: readonly ListingPlace[], day: string, days = 30, notSaleId?: string): Promise<Map<string, number | null>> {
  const history = await priceHistory(places, 400)
  return new Map(places.map((p) => {
    const zone = zoneOfMarket(p.marketplace)
    const h = history.get(p.listingId)!
    return [p.listingId, lowestIn(startOf(addDays(day, -days), zone), startOf(day, zone), h.before ?? p.normalCents, h.points, h.sales.filter((s) => !notSaleId || s.saleId !== notSaleId))]
  }))
}

export interface PriceHistory { before: number | null; points: Array<PricePoint & { by: string | null; source: string; words: string }>; sales: Array<SaleSpan & { name: string | null; saleId: string | null }> }
export async function priceHistory(places: readonly ListingPlace[], days: number): Promise<Map<string, PriceHistory>> {
  const since = new Date(Date.now() - days * 86_400_000)
  const ids = places.map((p) => p.listingId)
  const [events, audits, lines] = await Promise.all([
    prisma.priceChangeEvent.findMany({
      where: { productId: { in: [...new Set(places.map((p) => p.productId))] }, changedAt: { gte: since }, source: { notIn: ['PROMO_START', 'PROMO_END'] } }, orderBy: { changedAt: 'asc' },
      select: { productId: true, channel: true, marketplace: true, oldPrice: true, newPrice: true, changedAt: true, source: true, reason: true, actor: true },
    }),
    prisma.channelListingOverride.findMany({ where: { channelListingId: { in: ids }, fieldName: 'salePrice', createdAt: { gte: since } }, orderBy: { createdAt: 'asc' }, select: { channelListingId: true, newValue: true, createdAt: true, changedBy: true } }),
    prisma.priceSaleLine.findMany({ where: { channelListingId: { in: ids }, startedAt: { not: null } }, select: { channelListingId: true, salePrice: true, startedAt: true, endedAt: true, way: true, sale: { select: { id: true, name: true, lastDay: true } } } }),
  ])
  return new Map(places.map((p): [string, PriceHistory] => {
    const own = events.filter((e) => e.productId === p.productId && e.channel === p.channel && e.marketplace === p.marketplace)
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
      if (l.channelListingId !== p.listingId || l.way === 'AMAZON') continue
      spans.push({ cents: cents(l.salePrice)!, from: l.startedAt!, to: l.endedAt ?? (l.sale.lastDay ? startOf(addDays(l.sale.lastDay.toISOString().slice(0, 10), 1), zone) : new Date(8.64e15)), name: l.sale.name, saleId: l.sale.id })
    }
    const points = own.flatMap((e) => { const c = cents(e.newPrice); return c === null ? [] : [{ at: e.changedAt, cents: c, by: e.actor, source: e.source as string, words: e.reason }] })
    return [p.listingId, { before: own.length ? cents(own[0].oldPrice) : null, points, sales: spans.sort((a, b) => a.from.getTime() - b.from.getTime()) }]
  }))
}
