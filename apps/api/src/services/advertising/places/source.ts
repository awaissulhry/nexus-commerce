/**
 * What an ads channel brings to the pages: its card, its places, and its numbers by place and day. A new channel is one
 * more file like amazon.ts, named in `ADS_PLACE_SOURCES` (places.service.ts); nothing else knows a list of channels.
 */
import { adsPlaceId, type AdsChannelCard } from '@nexus/shared/ads-places'
import type { DayFact, PlaceRow, ProfitFact, ShopFact } from './sums.js'

/** May Nexus change ads there, and why not. */
export interface PlaceAccess { access: 'write' | 'read'; whyReadOnly: string | null }
/** A place with what a person sees about it beside its numbers. */
export interface PlaceDetail extends PlaceAccess {
  lastReadAt: Date | null
  readThrough: string | null
}

export interface AdsFacts { rows: DayFact[]; readDays: Map<string, Set<string>> }
export interface ShopFacts {
  rows: ShopFact[]
  known: Map<string, { from: string; through: string }>
  profit: ProfitFact[]
  /** The channel's fees are known for each sale. */
  feesKnown: boolean
}

export interface AdsPlaceSource {
  card: AdsChannelCard
  /** Every place of the business on this channel, with and without ads. */
  places(): Promise<PlaceRow[]>
  access(places: PlaceRow[]): Promise<Map<string, PlaceAccess>>
  details(places: PlaceRow[]): Promise<Map<string, PlaceDetail>>
  /** The ads numbers of the days `from` to `to`, both counted, and which of these days were read. */
  ads(places: PlaceRow[], from: string, to: string): Promise<AdsFacts>
  /** The days whose reports were taken in, by place, without reading a number: what a list needs to tell "zero" from "not read". */
  readDays(places: PlaceRow[], from: string, to: string): Promise<Map<string, Set<string>>>
  /** All sales of the channel's own shop. Absent: it has none. */
  shop?(places: PlaceRow[], from: string, to: string): Promise<ShopFacts>
}

export const placeRow = (channel: string, market: string | null, currency: string | null, hasAds: boolean): PlaceRow =>
  ({ id: adsPlaceId(channel, market), channel, market, currency, hasAds })

export const dayOf = (d: Date): string => d.toISOString().slice(0, 10)
export const dateOf = (day: string): Date => new Date(`${day}T00:00:00Z`)

/** The days of [from, to] that lie inside at least one of these ranges. */
export function daysInside(ranges: ReadonlyArray<{ from: string; to: string }>, from: string, to: string): Set<string> {
  const out = new Set<string>()
  for (const r of ranges) {
    let at = dateOf(r.from > from ? r.from : from)
    const end = dateOf(r.to < to ? r.to : to)
    for (; at <= end; at = new Date(at.getTime() + 86_400_000)) out.add(dayOf(at))
  }
  return out
}

/** A shop without a sale for more than this many days: the days after are "not known", not "no sales". */
export const QUIET_SHOP_DAYS = 7
export const quietUntil = (lastSale: string): string => dayOf(new Date(dateOf(lastSale).getTime() + QUIET_SHOP_DAYS * 86_400_000))
