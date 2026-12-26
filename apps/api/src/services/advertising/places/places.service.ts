/**
 * The reads behind the "Where" bar of the advertising pages: every place of the business, and the numbers of any choice of
 * places. Stored rows only: nothing here calls a channel or changes anything. The sum rules are in sums.ts (and in words
 * in @nexus/shared/ads-places); what a channel brings is in its own file.
 *
 *   GET /api/advertising/places            adsPlaces
 *   GET /api/advertising/places/summary    adsPlacesSummary
 */
import type { AdsPlace, AdsPlacesAnswer, AdsPlacesSummary, AdsPlaceSplit } from '@nexus/shared/ads-places'
import { adsPlaceId, adsPlaceName, parseAdsPlaceId } from '@nexus/shared/ads-places'
import { comparisonRanges, resolveRange } from '../../ads-core/date-range.js'
import { amazonPlaces } from './amazon.js'
import { ebayPlaces } from './ebay.js'
import { googlePlaces, metaPlaces } from './external.js'
import type { AdsPlaceSource } from './source.js'
import { daysOf, placeNumbers, summarize, type PlaceFacts, type PlaceRow, type SummaryWindow } from './sums.js'

/** The channels that can have ads. A new one is added here, and only here. */
export const ADS_PLACE_SOURCES: readonly AdsPlaceSource[] = [amazonPlaces, ebayPlaces, googlePlaces, metaPlaces]

/** The longest window one answer covers. */
export const MAX_WINDOW_DAYS = 400

export class PlacesQueryError extends Error {
  readonly statusCode = 400
}

export interface WindowQuery { from?: string; to?: string }
export interface ChoiceQuery {
  /** Single places (`amazon-IT`). Set: `channels` and `markets` do not count. */
  at?: string[]
  /** Not set: every channel, every market. */
  channels?: string[]
  markets?: string[]
}

/** The window as the ads pages understand it: days of Rome, 30 finished days when none is asked. */
export function windowOf(q: WindowQuery): SummaryWindow {
  if (!!q.from !== !!q.to) throw new PlacesQueryError('from and to go together')
  const r = resolveRange(q.from ? { startDate: q.from, endDate: q.to } : { preset: 'last30' })
  if (r.days > MAX_WINDOW_DAYS) throw new PlacesQueryError(`the window has ${r.days} days, at most ${MAX_WINDOW_DAYS} can be asked at once`)
  const c = comparisonRanges(r)
  return {
    window: { from: r.sinceStr, to: r.untilStr, days: r.days },
    comparison: c && { from: c.current.sinceStr, to: c.current.untilStr, previousFrom: c.prior.sinceStr, previousTo: c.prior.untilStr, days: c.current.days, todayLeftOut: c.todayLeftOut },
  }
}

const upper = (xs: string[] | undefined) => (xs?.length ? new Set(xs.map((x) => x.toUpperCase())) : null)

/** Pure: which of the business's places are chosen. */
export function choosePlaces(every: readonly PlaceRow[], q: ChoiceQuery): { places: PlaceRow[]; unknown: string[]; noMarket: string[] } {
  if (q.at?.length) {
    const wanted = q.at.map((id) => { const p = parseAdsPlaceId(id); return { id, key: p ? adsPlaceId(p.channel, p.market) : null } })
    const has = new Set(every.map((p) => p.id))
    return {
      places: every.filter((p) => wanted.some((w) => w.key === p.id)),
      unknown: [...new Set(wanted.filter((w) => !w.key || !has.has(w.key)).map((w) => w.key ?? w.id))],
      noMarket: [],
    }
  }
  const [channels, markets] = [upper(q.channels), upper(q.markets)]
  const ofChannel = every.filter((p) => !channels || channels.has(p.channel))
  return {
    places: ofChannel.filter((p) => !markets || (p.market != null && markets.has(p.market))),
    unknown: [],
    noMarket: markets ? ofChannel.filter((p) => p.market == null).map((p) => p.id) : [],
  }
}

async function everyPlace(): Promise<PlaceRow[]> {
  return (await Promise.all(ADS_PLACE_SOURCES.map((s) => s.places()))).flat()
}
export const sourcesOf = (places: readonly PlaceRow[]) => ADS_PLACE_SOURCES.map((source) => ({ source, own: places.filter((p) => p.channel === source.card.channel) })).filter((x) => x.own.length)

const NO_SHOP = { shop: [], shopKnown: new Map(), profit: [], profitChannels: new Set<string>() }

export async function adsPlaces(q: WindowQuery, opts: { orderByCost?: boolean } = {}): Promise<AdsPlacesAnswer> {
  const { window } = windowOf(q)
  const every = await everyPlace()
  const found = await Promise.all(sourcesOf(every).map(async ({ source, own }) => {
    const [details, ads] = await Promise.all([source.details(own), source.ads(own, window.from, window.to)])
    const facts: PlaceFacts = { ads: ads.rows, readDays: ads.readDays, ...NO_SHOP }
    const days = daysOf(window.from, window.to)
    return own.map((p): AdsPlace => {
      const d = details.get(p.id)
      return {
        ...p, name: adsPlaceName(p.channel, p.market),
        access: d?.access ?? 'read', whyReadOnly: d ? d.whyReadOnly : null,
        lastReadAt: d?.lastReadAt?.toISOString() ?? null, readThrough: d?.readThrough ?? null,
        ...placeNumbers(p, facts, days),
      }
    })
  }))
  const places = found.flat()
  const main = [...places].sort((a, b) => (b.numbers.cost[0]?.spendCents ?? 0) - (a.numbers.cost[0]?.spendCents ?? 0))[0]?.numbers.cost[0]?.currency
  const spend = (p: AdsPlace) => (opts.orderByCost === false ? 0 : p.numbers.cost.find((c) => c.currency === main)?.spendCents ?? -1)
  places.sort((a, b) => Number(b.hasAds) - Number(a.hasAds) || spend(b) - spend(a) || a.name.localeCompare(b.name))
  const channels = new Set(places.map((p) => p.channel))
  return { window, places, channels: ADS_PLACE_SOURCES.map((s) => s.card).filter((c) => channels.has(c.channel)) }
}

/** The chosen places of a question, checked. Every read of the advertising pages that takes a choice asks here. */
export async function chosenPlaces(q: ChoiceQuery): Promise<{ every: PlaceRow[]; places: PlaceRow[]; unknown: string[]; noMarket: string[] }> {
  // A channel nobody knows (an old address, a channel that is gone): it has no places, and the answer names it.
  const known = new Set(ADS_PLACE_SOURCES.map((s) => s.card.channel))
  const strange = q.at?.length ? [] : [...new Set((q.channels ?? []).filter((c) => !known.has(c.toUpperCase())).map((c) => c.toLowerCase()))]
  const every = await everyPlace()
  const choice = choosePlaces(every, q)
  return { every, ...choice, unknown: [...choice.unknown, ...strange] }
}

export async function adsPlacesSummary(q: WindowQuery & ChoiceQuery & { split?: AdsPlaceSplit }, opts: { orderByCost?: boolean } = {}): Promise<AdsPlacesSummary> {
  const w = windowOf(q)
  const { every, ...choice } = await chosenPlaces(q)
  // One read covers the window and the days before it: they stand next to each other.
  const [from, to] = [w.comparison?.previousFrom ?? w.window.from, w.window.to]
  const read = await Promise.all(sourcesOf(choice.places).map(async ({ source, own }) => {
    const [ads, shop] = await Promise.all([source.ads(own, from, to), source.shop?.(own, from, to)])
    return { channel: source.card.channel, ads, shop }
  }))
  const facts: PlaceFacts = {
    ads: read.flatMap((r) => r.ads.rows),
    readDays: new Map(read.flatMap((r) => [...r.ads.readDays])),
    shop: read.flatMap((r) => r.shop?.rows ?? []),
    shopKnown: new Map(read.flatMap((r) => [...(r.shop?.known ?? [])])),
    profit: read.flatMap((r) => r.shop?.profit ?? []),
    profitChannels: new Set(read.filter((r) => r.shop?.feesKnown).map((r) => r.channel)),
  }
  return summarize({ ...w, ...choice, every, cards: ADS_PLACE_SOURCES.map((s) => s.card), split: q.split ?? 'none', facts, orderByCost: opts.orderByCost })
}
