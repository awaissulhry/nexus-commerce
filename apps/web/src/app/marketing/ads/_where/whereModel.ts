/**
 * "Where am I looking?" — one choice of channels, markets or single places for every advertising page. Pure: the address,
 * the picks, what a choice means for the places a business has, its words and its money. The hook and the bar only draw
 * what this file says (`whereModel.vitest.test.ts`).
 *
 *   address   ?chs=amazon,ebay&mks=IT,DE   channels and markets; `all` or none of the two = every one
 *             ?at=amazon-IT,ebay-DE        single places; then the two lists do not count
 *             &side=ch | mk                parts side by side, by channel or by market
 *   order     channels, markets and places stand as the API lists them (largest ads cost first), never by a list of our own
 *   money     one total for each currency. Two currencies are never added, and no rate is used.
 */
import { listOf, sideBySide } from '../_parts/words'
import { adsMarketName, adsPlaceId, isAdsMarketCode, parseAdsPlaceId, type AdsPlaceSplit } from '@nexus/shared/ads-places'
import { channelLabel } from '@nexus/shared/channel-label'
import { formatMoney } from '../_shell/adsMarkets'
import type { AdsChannel, AdsPlace } from './places'

export type WhereSplit = AdsPlaceSplit

export interface WhereChoice {
  /** Channels in small letters ("amazon"); null = every channel. */
  channels: readonly string[] | null
  /** Markets ("IT"); null = every market. */
  markets: readonly string[] | null
  /** Single places ("amazon-IT"). Not null: the two lists do not count. */
  places: readonly string[] | null
  split: WhereSplit
}

/** The first time a person comes: Amazon and eBay, every market. */
export const WHERE_START: WhereChoice = { channels: ['amazon', 'ebay'], markets: null, places: null, split: 'none' }
/** Everything: what "Clear" gives. */
export const WHERE_ALL: WhereChoice = { channels: null, markets: null, places: null, split: 'none' }

// ── the address ─────────────────────────────────────────────────────────────────────────────────────────────────────

export const WHERE_PARAMS = ['at', 'chs', 'mks', 'side'] as const
const MAX = 200
const SIDE: Readonly<Record<string, WhereSplit>> = { ch: 'channel', mk: 'market' }

/** A comma list → its parts, each read by `of` (null: it is none), once each. */
function list(raw: string | null, of: (part: string) => string | null): string[] {
  const out: string[] = []
  for (const part of (raw ?? '').split(',')) {
    const v = of(part.trim())
    if (v && !out.includes(v)) out.push(v)
    if (out.length >= MAX) break
  }
  return out
}
const isAll = (raw: string | null) => (raw ?? '').trim().toLowerCase() === 'all'
const channelsOf = (raw: string | null) => list(raw, (v) => (/^[a-z][a-z0-9]*$/i.test(v) ? v.toLowerCase() : null))
const marketsOf = (raw: string | null) => list(raw, (v) => (isAdsMarketCode(v.toUpperCase()) ? v.toUpperCase() : null))
const placesOf = (raw: string | null) => list(raw, (v) => { const p = parseAdsPlaceId(v); return p && adsPlaceId(p.channel, p.market) })

/** The choice an address holds, or null when it says nothing about it (then the remembered choice counts). */
export function whereFromAddress(params: URLSearchParams): WhereChoice | null {
  if (!WHERE_PARAMS.some((k) => params.has(k))) return null
  const split = SIDE[params.get('side') ?? ''] ?? 'none'
  const at = placesOf(params.get('at'))
  if (at.length) return { channels: null, markets: null, places: at, split }
  const chs = channelsOf(params.get('chs')), mks = marketsOf(params.get('mks'))
  return {
    channels: isAll(params.get('chs')) ? null : chs.length ? chs : WHERE_START.channels,
    markets: isAll(params.get('mks')) || !mks.length ? null : mks,
    places: null,
    split,
  }
}

/** The query with this choice in it; everything else in it stays. No '?'. */
export function withWhere(query: string | URLSearchParams, choice: WhereChoice): string {
  const next = new URLSearchParams(query)
  for (const k of WHERE_PARAMS) next.delete(k)
  const set: Array<[string, string]> = choice.places
    ? [['at', choice.places.join(',')]]
    : [['chs', choice.channels?.join(',') ?? 'all'], ...(choice.markets ? [['mks', choice.markets.join(',')] as [string, string]] : [])]
  if (choice.split !== 'none') set.push(['side', choice.split === 'channel' ? 'ch' : 'mk'])
  // Commas stay commas, so a copied address can be read.
  const mine = set.map(([k, v]) => `${k}=${encodeURIComponent(v).replace(/%2C/g, ',')}`).join('&')
  const rest = next.toString()
  return rest ? `${rest}&${mine}` : mine
}

/**
 * The markets a link takes along that names only channels (`?chs=ebay`): those chosen for these channels, so "eBay" on a page
 * about Germany leads to eBay Germany. None when it names its markets itself, or when these channels are not in the choice.
 */
function marketsAlong(link: URLSearchParams, choice: WhereChoice): string[] {
  const channels = channelsOf(link.get('chs'))
  if (!channels.length || isAll(link.get('chs')) || link.has('mks') || link.has('at')) return []
  if (choice.places) return list(choice.places.filter((p) => channels.includes(p.split('-')[0]!)).map((p) => p.split('-')[1] ?? '').join(','), (v) => v || null)
  return choice.markets && channels.every((c) => !choice.channels || choice.channels.includes(c)) ? [...choice.markets] : []
}
/** A link to another page of the platform that takes the choice along. A link that says its own "where" keeps it; one that names only channels keeps the chosen markets too (`mks=all`: every market on purpose). */
export function hrefWithWhere(href: string, choice: WhereChoice): string {
  const hashAt = href.indexOf('#')
  const hash = hashAt < 0 ? '' : href.slice(hashAt)
  const [path = '', query = ''] = (hashAt < 0 ? href : href.slice(0, hashAt)).split('?')
  const own = new URLSearchParams(query)
  if (whereFromAddress(own)) { const markets = marketsAlong(own, choice); return markets.length ? `${path}?${query}&mks=${markets.join(',')}${hash}` : href }
  return `${path}?${withWhere(query, choice)}${hash}`
}

/** The same choice as the API takes it (`/api/advertising/places/summary` and the reads that follow it). */
export function whereQuery(choice: WhereChoice): Record<string, string> {
  return {
    ...(choice.places ? { at: choice.places.join(',') } : {
      ...(choice.channels ? { channels: choice.channels.join(',') } : {}),
      ...(choice.markets ? { markets: choice.markets.join(',') } : {}),
    }),
    ...(choice.split === 'none' ? {} : { split: choice.split }),
  }
}

// ── picks ───────────────────────────────────────────────────────────────────────────────────────────────────────────

const sameList = (a: readonly string[] | null, b: readonly string[] | null) => a === b || (!!a && !!b && a.length === b.length && a.every((x) => b.includes(x)))
/** The same places, whatever the order; the split is how they are drawn, not where. */
export const samePick = (a: WhereChoice, b: WhereChoice): boolean =>
  sameList(a.places, b.places) && (a.places !== null || (sameList(a.channels, b.channels) && sameList(a.markets, b.markets)))
export const sameWhere = (a: WhereChoice, b: WhereChoice): boolean => a.split === b.split && samePick(a, b)

/** A list after ticks: none or every one of them is "all" (null), else the ticked ones in the list's order. */
export function pickOf(ticked: readonly string[], every: readonly string[]): string[] | null {
  const kept = every.filter((x) => ticked.includes(x))
  return kept.length === 0 || kept.length === every.length ? null : kept
}

/** What is remembered or saved, read back: anything that is not a choice gives null. */
export function parseStoredWhere(value: unknown): WhereChoice | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Record<string, unknown>
  const part = (x: unknown, read: (raw: string) => string[]): string[] | null | undefined =>
    x === null ? null : Array.isArray(x) && x.every((y) => typeof y === 'string') ? (read(x.join(',')).length ? read(x.join(',')) : undefined) : undefined
  const channels = part(v.channels, channelsOf), markets = part(v.markets, marketsOf), places = part(v.places ?? null, placesOf)
  if (channels === undefined || markets === undefined || places === undefined) return null
  return { channels, markets, places, split: v.split === 'channel' || v.split === 'market' ? v.split : 'none' }
}

// ── what a choice means for this business ───────────────────────────────────────────────────────────────────────────

export interface WhereNow {
  /** The chosen places that have ads. */
  places: AdsPlace[]
  /** Their channels and markets, in the API's order. A chosen channel without ads in the chosen markets is not here. */
  channels: string[]
  markets: string[]
  /** Every place with ads is chosen. */
  everything: boolean
  /** Chosen channels that have no ads in the chosen markets. */
  noAds: string[]
  /** Channels left out because their numbers do not say a market, while markets were chosen. */
  noMarket: string[]
  /** What the address names and this business does not have (an old link): place ids, channels, markets. */
  unknown: string[]
}

const once = (xs: readonly string[]) => [...new Set(xs)]
export const channelsIn = (places: readonly AdsPlace[]): string[] => once(places.map((p) => p.channel.toLowerCase()))
export const marketsIn = (places: readonly AdsPlace[]): string[] => once(places.flatMap((p) => (p.market ? [p.market] : [])))

/** The start names Amazon and eBay; a business with ads on neither of them starts with all it has. */
const startIsLost = (choice: WhereChoice, all: readonly AdsPlace[]): boolean => {
  const channels = channelsIn(all.filter((p) => p.hasAds))
  return samePick(choice, WHERE_START) && channels.length > 0 && !channels.some((c) => choice.channels!.includes(c))
}

/**
 * The choice as this business reads it: a list that names every channel (or market) with ads is "all", and the first
 * choice (Amazon and eBay) is "all" for a business that has neither.
 */
export function plainWhere(choice: WhereChoice, all: readonly AdsPlace[]): WhereChoice {
  if (choice.places) return choice
  const live = all.filter((p) => p.hasAds)
  const channels = channelsIn(live), markets = marketsIn(live)
  const covers = (picked: readonly string[] | null, every: readonly string[]) => !!picked && every.length > 0 && every.every((x) => picked.includes(x))
  return {
    ...choice,
    channels: startIsLost(choice, all) || covers(choice.channels, channels) ? null : choice.channels,
    markets: covers(choice.markets, markets) ? null : choice.markets,
  }
}

/**
 * The choice for the API once the places are read. It stays letter for letter what was asked, so a page never reads its
 * numbers twice, but for two choices that would ask for something else than the bar shows: the start of a business that
 * has neither of its channels (it means all), and an old link that names a channel this business does not have beside
 * others (the API refuses a channel it does not know).
 */
export function queryFor(asked: WhereChoice, all: readonly AdsPlace[]): Record<string, string> {
  if (asked.places || !asked.channels || !all.length) return whereQuery(asked)
  if (samePick(asked, WHERE_START)) return whereQuery(startIsLost(asked, all) ? { ...asked, channels: null } : asked)
  const known = channelsIn(all), channels = asked.channels.filter((c) => known.includes(c))
  return whereQuery(channels.length ? { ...asked, channels } : asked)
}

export function resolveWhere(asked: WhereChoice, all: readonly AdsPlace[]): WhereNow {
  const choice = plainWhere(asked, all)
  const live = all.filter((p) => p.hasAds)
  const inChannels = (p: AdsPlace) => !choice.channels || choice.channels.includes(p.channel.toLowerCase())
  const places = choice.places
    ? live.filter((p) => choice.places!.includes(p.id))
    : live.filter((p) => inChannels(p) && (!choice.markets || (p.market !== null && choice.markets.includes(p.market))))
  const channels = channelsIn(places)
  const known = { channels: channelsIn(all), markets: marketsIn(all) }
  const noMarket = choice.places || !choice.markets ? [] : once(live.filter((p) => inChannels(p) && p.market === null).map((p) => p.channel.toLowerCase()))
  return {
    places,
    channels,
    markets: marketsIn(places),
    everything: places.length === live.length,
    noAds: choice.places || !choice.channels ? [] : choice.channels.filter((c) => known.channels.includes(c) && !channels.includes(c) && !noMarket.includes(c)),
    noMarket,
    unknown: choice.places
      ? choice.places.filter((id) => !live.some((p) => p.id === id))
      // Amazon and eBay are only the start; a business without one of them did not ask for it.
      : samePick(asked, WHERE_START) ? [] : [
        ...(asked.channels ?? []).filter((c) => !known.channels.includes(c)),
        ...(asked.markets ?? []).filter((m) => !known.markets.includes(m)),
      ],
  }
}

/** Does the choice name this channel alone? Known without the list of places. */
export const onlyThis = (choice: WhereChoice, channel: string): boolean => (choice.places ? choice.places.length > 0 && choice.places.every((p) => p.split('-')[0] === channel) : choice.channels?.length === 1 && choice.channels[0] === channel)

/** Is this place in the choice? A market of null is a channel's row for every market. */
export function hasPlace(now: Pick<WhereNow, 'places'>, channel: string, market?: string | null): boolean {
  const c = channel.toLowerCase()
  return now.places.some((p) => p.channel.toLowerCase() === c && (market == null || p.market === market.toUpperCase()))
}

/**
 * The same question while the list of places could not be read: what the choice itself says. Without it every shop would be "not
 * chosen", and a page of eBay would speak of nothing but Google and Meta. Only Amazon and eBay are taken for given; whether the
 * business has another channel nobody knows then.
 */
export function chosenPlace(choice: WhereChoice, channel: string, market?: string | null): boolean {
  const c = channel.toLowerCase(), m = market?.toUpperCase() ?? null
  if (choice.places) return choice.places.some((p) => { const [shop, at] = p.split('-'); return shop === c && (m === null || at?.toUpperCase() === m) })
  return (choice.channels ? choice.channels.includes(c) : c === 'amazon' || c === 'ebay') && (m === null || !choice.markets || choice.markets.includes(m))
}

// ── words ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** "Italy, France and Spain". */
export { listOf as listWords }
/** "Amazon +2": what a closed list says when its names do not fit. */
export const shortList = (xs: readonly string[], most = 1): string => (xs.length <= most ? xs.join(', ') : `${xs.slice(0, 1).join('')} +${xs.length - 1}`)

export const marketName = adsMarketName
/** `ebay` → "eBay", from the channel's own card; the shared names while the cards are not read. */
export const channelName = (channel: string, cards: readonly AdsChannel[]): string =>
  cards.find((c) => c.channel.toLowerCase() === channel.toLowerCase())?.label ?? channelLabel(channel)

/** The choice in words, for a page's sentences: "Amazon and eBay, all markets", "Amazon Italy and eBay Germany". */
export function whereWords(choice: WhereChoice, now: WhereNow, cards: readonly AdsChannel[]): string {
  if (choice.places) return now.places.length ? listOf(now.places.map((p) => p.name)) : 'No place'
  const channels = now.channels.length ? now.channels : choice.channels ?? []
  return `${choice.channels ? listOf(channels.map((c) => channelName(c, cards))) : 'All channels'}, ${choice.markets ? listOf(choice.markets.map(marketName)) : 'all markets'}`
}

/** The closed bar on a phone has room for two words, so it says only what was picked: "Everything", "Amazon +1", "Amazon, Italy", "6 places". */
export function whereShort(choice: WhereChoice, now: WhereNow, cards: readonly AdsChannel[]): string {
  if (choice.places) return now.places.length === 1 ? now.places[0]!.name : `${now.places.length} places`
  if (!choice.channels && !choice.markets) return 'Everything'
  return [choice.channels && shortList(choice.channels.map((c) => channelName(c, cards))), choice.markets && shortList(choice.markets.map(marketName))].filter(Boolean).join(', ')
}

// ── money ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** How many small units make one: 100 for the euro, 1 for the yen. */
function unitsOf(currency: string): number {
  try {
    return 10 ** (new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2)
  } catch {
    return 100
  }
}
export const moneyWords = (currency: string, cents: number): string => formatMoney(cents / unitsOf(currency), currency, 0)

export interface CostSum {
  /** One amount per currency: the euro first, then by name. Never one sum. */
  sums: Array<{ currency: string; spendCents: number }>
  /** Places whose cost was not read. */
  notRead: AdsPlace[]
  /** The person may not see ads money. */
  hidden: boolean
}
export function costOf(places: readonly AdsPlace[]): CostSum {
  const by = new Map<string, number>()
  const notRead: AdsPlace[] = []
  let hidden = false
  for (const p of places) {
    // Without the right to see ads money the API takes the whole list out, or `spendCents` in it: that is hidden, not unread and not zero.
    if (!p.numbers.cost) { hidden = true; continue }
    if (!p.numbers.cost.length) notRead.push(p)
    for (const c of p.numbers.cost) {
      if (c.spendCents !== undefined) by.set(c.currency, (by.get(c.currency) ?? 0) + c.spendCents)
      else hidden = true
    }
  }
  const sums = [...by].map(([currency, spendCents]) => ({ currency, spendCents }))
    .sort((a, b) => Number(b.currency === 'EUR') - Number(a.currency === 'EUR') || a.currency.localeCompare(b.currency))
  return { sums, notRead, hidden }
}
/** "€13,340 + £1,622"; '' when no amount is known. */
export const costWords = (sum: CostSum): string => sideBySide(sum.sums.map((s) => moneyWords(s.currency, s.spendCents)))
/** Beside a list's row: its cost, "No ads" when nothing runs there, "Not read" when its numbers never came. */
export function costNote(places: readonly AdsPlace[]): string {
  const live = places.filter((p) => p.hasAds)
  if (!live.length) return 'No ads'
  const sum = costOf(live)
  return sum.sums.length ? costWords(sum) : sum.hidden ? '' : 'Not read'
}

/** The sentence under the open bar. `days` is the window the costs are of. */
export function whereFoot(now: WhereNow, days: number, cards: readonly AdsChannel[]): { count: string; text: string } {
  const sum = costOf(now.places)
  const names = (cs: readonly string[]) => listOf(cs.map((c) => channelName(c, cards)))
  const said = [
    sum.sums.length ? `ads cost ${costWords(sum)} in ${days} days.` : sum.hidden || !now.places.length ? '' : `the ads cost of the last ${days} days is not read yet.`,
    sum.sums.length && sum.notRead.length ? `Not read: ${listOf(sum.notRead.map((p) => p.name))}.` : '',
    now.noAds.length ? `${names(now.noAds)} ${now.noAds.length === 1 ? 'has' : 'have'} no ads there.` : '',
    now.noMarket.length ? `${names(now.noMarket)} ${now.noMarket.length === 1 ? 'does' : 'do'} not say a market, so ${now.noMarket.length === 1 ? 'it is' : 'they are'} left out.` : '',
    now.unknown.length ? `This link also names ${listOf(now.unknown)}: this business has no ads there.` : '',
  ].filter(Boolean)
  return { count: `${now.places.length} ${now.places.length === 1 ? 'place' : 'places'}`, text: said.join(' ') }
}

// ── regions and quick picks ─────────────────────────────────────────────────────────────────────────────────────────

/** Countries by region, for the headings of a long list. Geography, not a list of our markets; the rest is Europe. */
const REGIONS: ReadonlyArray<readonly [string, string]> = [
  ['America', 'US CA MX BR AR CL CO PE UY PY BO EC VE CR PA GT DO PR'],
  ['Asia', 'JP CN HK TW KR SG MY TH VN PH ID IN PK BD LK'],
  ['Middle East and Africa', 'AE SA QA KW BH OM IL JO LB EG MA TN DZ ZA NG KE'],
  ['Pacific', 'AU NZ'],
]
export const regionOf = (market: string): string => REGIONS.find(([, codes]) => codes.split(' ').includes(market))?.[0] ?? 'Europe'

/** More markets than this, in more than one region: the list has headings (and, in the design system, its search). */
export const GROUPS_FROM = 8
export const hasRegions = (markets: readonly string[]): boolean => markets.length >= GROUPS_FROM && new Set(markets.map(regionOf)).size > 1

export interface WherePick { id: string; label: string; choice: WhereChoice; own?: true }
/** All · Amazon and eBay · Only Amazon · Only eBay · Europe: only what this business has. */
export function quickPicks(all: readonly AdsPlace[], cards: readonly AdsChannel[]): WherePick[] {
  const channels = channelsIn(all.filter((p) => p.hasAds)), markets = marketsIn(all.filter((p) => p.hasAds))
  const start = WHERE_START.channels!.filter((c) => channels.includes(c))
  const pick = (id: string, label: string, over: Partial<WhereChoice>): WherePick => ({ id, label, choice: { ...WHERE_ALL, ...over } })
  const europe = markets.filter((m) => regionOf(m) === 'Europe')
  return [
    pick('all', 'All', {}),
    ...(start.length > 1 && channels.length > start.length ? [pick('start', listOf(start.map((c) => channelName(c, cards))), { channels: start })] : []),
    ...(channels.length > 1 ? start.map((c) => pick(`only-${c}`, `Only ${channelName(c, cards)}`, { channels: [c] })) : []),
    ...(hasRegions(markets) && europe.length > 1 ? [pick('europe', 'Europe', { markets: europe })] : []),
  ]
}
