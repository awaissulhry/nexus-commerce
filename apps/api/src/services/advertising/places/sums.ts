/**
 * The sum rules of the advertising pages (@nexus/shared/ads-places says them in words). Pure: rows in, answer out.
 *
 * The one rule behind all others: a day of a place counts only when it was READ. A read day without a row is a real zero;
 * a day nobody read adds nothing and is said so.
 */
import {
  ADS_PROFIT_MIN_KNOWN_PCT, adsMarketName,
  type AdsChange, type AdsChannelCard, type AdsChannelPart, type AdsCompare, type AdsCost, type AdsNumbers, type AdsPart, type AdsPlaceSplit,
  type AdsPlace, type AdsPlacesDay, type AdsPlacesShop, type AdsPlacesSummary, type AdsRead, type AdsShopGap,
} from '@nexus/shared/ads-places'
import { goalTogether, moneyTogether, onePct, taxPair, type AdSalesCount, type SoldPart } from '../../ads-core/left-for-ads.js'
import { currencyExponent, microsToMinor } from '../../marketing/meta-ads/money.js'

/** A place as the sums need it. */
export interface PlaceRow {
  id: string
  channel: string
  market: string | null
  currency: string | null
  hasAds: boolean
}

/** What one place's ads did on one day in one currency. Orders can have decimals (Google shares them out). */
export interface DayFact {
  place: string
  date: string
  currency: string
  costMicros: bigint
  clicks: number
  views: number
  orders: number
  salesCents: number
}

/** All sales of a shop on one day. `place` null: the channel's, but Nexus does not know in which market. */
export interface ShopFact { channel: string; place: string | null; date: string; currency: string; grossRevenueCents: number }

/** What the sales with a known product cost left on one day, before ads. */
export interface ProfitFact {
  place: string; date: string; profitBeforeAdsCents: number; knownSalesCents: number; estimatedSalesCents: number
  /** The sales tax inside `knownSalesCents`, still counted in `profitBeforeAdsCents`; null when the rate is not known. */
  taxCents?: number | null
  /** The switch: the profit is said without that tax. */
  taxOut?: boolean
  /** The press showed this market, so the limit counts without the tax too. */
  limitOut?: boolean
  /** What the shop's ad sales count there; null: not proven. */
  counts?: AdSalesCount
}

export interface PlaceFacts {
  ads: DayFact[]
  /** The days whose ads numbers were read, by place. A day with a row counts as read without standing here. */
  readDays: ReadonlyMap<string, ReadonlySet<string>>
  shop: ShopFact[]
  /** The days whose shop sales are known, by channel or place id: from the first sale Nexus holds. */
  shopKnown: ReadonlyMap<string, { from: string; through: string }>
  profit: ProfitFact[]
  /** Channels whose fees are known for each sale, so that a profit can be said. */
  profitChannels: ReadonlySet<string>
}

export interface SummaryWindow {
  window: AdsPlacesSummary['window']
  comparison: AdsPlacesSummary['comparison']
}

const DAY_MS = 86_400_000
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10)
export function daysOf(from: string, to: string): string[] {
  const out: string[] = []
  for (let day = from; day <= to; day = addDays(day, 1)) out.push(day)
  return out
}

/**
 * Nexus keeps reported sales, orders and profit as the amount × 100 in every currency; a page gets the smallest unit there is
 * (EUR cents, whole yen), as the ads cost has it. Without this a market in yen looks 100 times better than it is.
 */
export const hundredthsToMinor = (hundredths: number, currency: string): number => Math.round(hundredths * 10 ** (currencyExponent(currency) - 2))

const round2 = (n: number) => Math.round(n * 100) / 100
/** Percent points; null over a zero. */
const share = (part: number, whole: number): number | null => (whole > 0 ? round2((part / whole) * 100) : null)
const change = (now: number, before: number): number | null => (before > 0 ? round2(((now - before) / before) * 100) : null)

// ── Adding ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A running sum of read days. Money stays in micros per currency until it is shown, so parts and wholes round alike. */
class Sum {
  read = 0
  clicks = 0
  views = 0
  orders = 0
  readonly cost = new Map<string, bigint>()
  readonly sales = new Map<string, number>()
  /** The currencies of the places read: they name the money when nothing was spent. */
  private readonly quiet = new Set<string>()

  addDay(place: PlaceRow, rows: readonly DayFact[]): void {
    this.read++
    if (place.currency) this.quiet.add(place.currency)
    for (const r of rows) {
      this.clicks += r.clicks
      this.views += r.views
      this.orders += r.orders
      this.cost.set(r.currency, (this.cost.get(r.currency) ?? 0n) + r.costMicros)
      this.sales.set(r.currency, (this.sales.get(r.currency) ?? 0) + r.salesCents)
    }
  }

  spendCents(currency: string): number { return microsToMinor(this.cost.get(currency) ?? 0n, currencyExponent(currency)) }

  costs(): AdsCost[] {
    const seen = this.cost.size ? [...this.cost.keys()] : [...this.quiet]
    return seen.map((currency) => ({ currency, spendCents: this.spendCents(currency) })).sort((a, b) => b.spendCents - a.spendCents || a.currency.localeCompare(b.currency))
  }

  numbers(): AdsNumbers {
    if (!this.read) return { cost: [], clicks: null, views: null, orders: null }
    return { cost: this.costs(), clicks: this.clicks, views: this.views, orders: round2(this.orders) }
  }
}

/** The rows and read days of the chosen places, ready to look up. */
class Facts {
  private readonly byDay = new Map<string, DayFact[]>()
  constructor(private readonly facts: PlaceFacts) {
    for (const r of facts.ads) {
      const key = `${r.place}|${r.date}`
      const at = this.byDay.get(key)
      if (at) at.push(r)
      else this.byDay.set(key, [r])
    }
  }
  rows(place: string, day: string): readonly DayFact[] { return this.byDay.get(`${place}|${day}`) ?? [] }
  /** Without ads there is nothing to read: such a place really spent nothing. */
  wasRead(place: PlaceRow, day: string): boolean {
    return !place.hasAds || this.byDay.has(`${place.id}|${day}`) || (this.facts.readDays.get(place.id)?.has(day) ?? false)
  }
  shopKnown(place: PlaceRow, day: string): boolean {
    const known = this.facts.shopKnown.get(place.id) ?? this.facts.shopKnown.get(place.channel)
    return !!known && day >= known.from && day <= known.through
  }
}

function sumOver(places: readonly PlaceRow[], days: readonly string[], facts: Facts): Sum {
  const sum = new Sum()
  for (const p of places) for (const day of days) if (facts.wasRead(p, day)) sum.addDay(p, facts.rows(p.id, day))
  return sum
}

/** The finished days against the days before, only where both sides of a pair were read. */
function pairs(places: readonly PlaceRow[], w: SummaryWindow, facts: Facts) {
  const c = w.comparison
  if (!c) return null
  const now = new Sum()
  const before = new Sum()
  const leftOut: string[] = []
  const days = daysOf(c.from, c.to)
  for (const p of places) {
    let compared = 0
    for (const day of days) {
      const then = addDays(day, -c.days)
      if (!facts.wasRead(p, day) || !facts.wasRead(p, then)) continue
      now.addDay(p, facts.rows(p.id, day))
      before.addDay(p, facts.rows(p.id, then))
      compared++
    }
    if (!compared) leftOut.push(p.id)
  }
  return { now, before, leftOut, of: places.length * days.length }
}

function compareOf(places: readonly PlaceRow[], w: SummaryWindow, facts: Facts): AdsCompare | null {
  const p = pairs(places, w, facts)
  if (!p) return null
  const measure = (now: number, before: number): AdsChange | null => (p.now.read ? { now: round2(now), before: round2(before), pct: change(now, before) } : null)
  const currencies = [...new Set([...p.now.costs(), ...p.before.costs()].map((c) => c.currency))]
  return {
    read: { days: p.now.read, of: p.of },
    leftOut: p.leftOut,
    cost: currencies.map((currency) => {
      const [now, before] = [p.now.spendCents(currency), p.before.spendCents(currency)]
      return { currency, spendCents: now, previousSpendCents: before, spendChangePct: change(now, before) }
    }),
    clicks: measure(p.now.clicks, p.before.clicks),
    views: measure(p.now.views, p.before.views),
    orders: measure(p.now.orders, p.before.orders),
  }
}

function partOf(key: string, label: string, places: readonly PlaceRow[], w: SummaryWindow, facts: Facts, days: readonly string[]): AdsPart & { sum: Sum } {
  const sum = sumOver(places, days, facts)
  return {
    key, label,
    places: places.map((p) => p.id),
    read: { days: sum.read, of: places.length * days.length },
    numbers: sum.numbers(),
    compare: compareOf(places, w, facts),
    sum,
  }
}
const shown = ({ sum: _sum, ...part }: AdsPart & { sum: Sum }): AdsPart => part

// ── The parts ────────────────────────────────────────────────────────────────────────────────────────────────────────

export const NO_MARKET = 'none'
const partKey = (split: AdsPlaceSplit, p: PlaceRow) => (split === 'channel' ? p.channel : p.market ?? NO_MARKET)

function groupBy(places: readonly PlaceRow[], key: (p: PlaceRow) => string): Map<string, PlaceRow[]> {
  const out = new Map<string, PlaceRow[]>()
  for (const p of places) out.set(key(p), [...(out.get(key(p)) ?? []), p])
  return out
}

/** The largest ads cost first, in the currency most is paid in; a part in another currency comes after. */
function byCost<T extends { label: string; numbers: AdsNumbers }>(main: string | undefined): (a: T, b: T) => number {
  const spend = (x: T) => x.numbers.cost.find((c) => c.currency === main)?.spendCents ?? -1
  return (a, b) => spend(b) - spend(a) || a.label.localeCompare(b.label)
}

function channelPart(card: AdsChannelCard, places: readonly PlaceRow[], w: SummaryWindow, facts: Facts, days: readonly string[]): AdsChannelPart {
  const part = partOf(card.channel, card.label, places, w, facts, days)
  const compared = pairs(places, w, facts)
  const sales = part.numbers.cost.map(({ currency, spendCents }) => {
    const salesCents = part.sum.sales.get(currency) ?? 0
    const known = compared && compared.now.read > 0
    const before = known ? compared.before.sales.get(currency) ?? 0 : null
    return {
      currency, salesCents, acos: share(spendCents, salesCents),
      previousSalesCents: before,
      salesChangePct: known ? change(compared.now.sales.get(currency) ?? 0, before!) : null,
    }
  })
  return { ...shown(part), ...card, sales }
}

// ── The shops: ads cost out of all sales, and what is left ───────────────────────────────────────────────────────────

interface ShopDay { sales: Map<string, number>; spend: Map<string, bigint> }
const addCents = (map: Map<string, number>, currency: string, cents: number) => map.set(currency, (map.get(currency) ?? 0) + cents)
const addMicros = (map: Map<string, bigint>, currency: string, micros: bigint) => map.set(currency, (map.get(currency) ?? 0n) + micros)

function shopOf(places: readonly PlaceRow[], every: readonly PlaceRow[], cards: ReadonlyMap<string, AdsChannelCard>, data: PlaceFacts, facts: Facts, w: SummaryWindow, days: readonly string[]) {
  const leftOut: AdsPlacesShop['leftOut'] = []
  const shopRows = new Map<string, ShopFact[]>()
  const noMarket = new Map<string, ShopFact[]>()
  for (const r of data.shop) {
    const [map, key] = r.place ? [shopRows, `${r.place}|${r.date}`] : [noMarket, r.date]
    map.set(key, [...(map.get(key) ?? []), r])
  }
  const counts = (p: PlaceRow, day: string) => facts.shopKnown(p, day) && facts.wasRead(p, day)

  // Which places have a shop whose sales are known, in the currency their ads are paid in.
  const inShop: PlaceRow[] = []
  for (const p of places) {
    const why = ((): AdsShopGap | null => {
      if (!cards.get(p.channel)?.hasOwnShop) return 'no_own_shop'
      if (!days.some((day) => facts.wasRead(p, day))) return 'ads_not_read'
      if (!days.some((day) => counts(p, day))) return 'no_sales_read'
      const sold = new Set(days.flatMap((day) => (shopRows.get(`${p.id}|${day}`) ?? []).map((r) => r.currency)))
      const paid = days.flatMap((day) => facts.rows(p.id, day)).filter((r) => r.costMicros > 0n)
      return sold.size && paid.some((r) => !sold.has(r.currency)) ? 'other_currency' : null
    })()
    if (why) leftOut.push({ place: p.id, why })
    else inShop.push(p)
  }

  // Sales no market is known for belong to the sum only when the whole channel is chosen.
  const whole = new Set([...new Set(inShop.map((p) => p.channel))].filter((channel) => every.filter((p) => p.channel === channel).every((p) => inShop.some((q) => q.id === p.id))))
  const add = (over: readonly string[], counts: (p: PlaceRow, day: string) => boolean) => {
    const byDay = new Map<string, ShopDay>()
    let read = 0
    for (const day of over) {
      const at: ShopDay = { sales: new Map(), spend: new Map() }
      const channels = new Set<string>()
      for (const p of inShop) {
        if (!counts(p, day)) continue
        read++
        channels.add(p.channel)
        const sales = shopRows.get(`${p.id}|${day}`) ?? []
        if (!sales.length && p.currency) addCents(at.sales, p.currency, 0)
        for (const r of sales) addCents(at.sales, r.currency, r.grossRevenueCents)
        for (const r of facts.rows(p.id, day)) addMicros(at.spend, r.currency, r.costMicros)
      }
      for (const r of noMarket.get(day) ?? []) if (whole.has(r.channel) && channels.has(r.channel)) addCents(at.sales, r.currency, r.grossRevenueCents)
      if (channels.size) byDay.set(day, at)
    }
    const total: ShopDay = { sales: new Map(), spend: new Map() }
    for (const at of byDay.values()) {
      for (const [c, v] of at.sales) addCents(total.sales, c, v)
      for (const [c, v] of at.spend) addMicros(total.spend, c, v)
    }
    return { byDay, read, total }
  }
  const cents = (spend: Map<string, bigint>, currency: string) => microsToMinor(spend.get(currency) ?? 0n, currencyExponent(currency))
  const currenciesOf = (...totals: ShopDay[]) => [...new Set(totals.flatMap((t) => [...t.sales.keys(), ...t.spend.keys()]))]
  const one = (t: ShopDay, currency: string) => {
    const grossRevenueCents = t.sales.get(currency) ?? 0
    const spendCents = cents(t.spend, currency)
    return { currency, grossRevenueCents, spendCents, tacos: share(spendCents, grossRevenueCents) }
  }
  const largest = (a: { currency: string; grossRevenueCents: number }, b: typeof a) => b.grossRevenueCents - a.grossRevenueCents || a.currency.localeCompare(b.currency)
  const now = add(days, counts)
  const sums = currenciesOf(now.total).map((currency) => one(now.total, currency)).sort(largest)
  const byPlace = inShop.flatMap((p) => {
    const at: ShopDay = { sales: new Map(), spend: new Map() }
    for (const day of days) {
      if (!counts(p, day)) continue
      for (const r of shopRows.get(`${p.id}|${day}`) ?? []) addCents(at.sales, r.currency, r.grossRevenueCents)
      for (const r of facts.rows(p.id, day)) addMicros(at.spend, r.currency, r.costMicros)
    }
    return currenciesOf(at).map((currency) => ({ place: p.id, ...one(at, currency) }))
  }).sort(largest)

  // Against the days before: like the ads, only days known on both sides.
  const c = w.comparison
  const compare = c && (() => {
    const over = daysOf(c.from, c.to)
    const [is, was] = [
      add(over, (p, day) => counts(p, day) && counts(p, addDays(day, -c.days))),
      add(daysOf(c.previousFrom, c.previousTo), (p, day) => counts(p, day) && counts(p, addDays(day, c.days))),
    ]
    return {
      read: { days: is.read, of: places.length * over.length },
      sums: currenciesOf(is.total, was.total).map((currency) => {
        const [a, b] = [one(is.total, currency), one(was.total, currency)]
        return {
          currency, grossRevenueCents: a.grossRevenueCents, previousGrossRevenueCents: b.grossRevenueCents,
          revenueChangePct: change(a.grossRevenueCents, b.grossRevenueCents), tacos: a.tacos, previousTacos: b.tacos,
        }
      }).sort(largest),
    }
  })()

  const lost = new Map<string, AdsPlacesShop['withoutMarket'][number]>()
  const chosen = new Set(places.map((p) => p.channel))
  for (const r of days.flatMap((day) => noMarket.get(day) ?? [])) {
    if (!chosen.has(r.channel)) continue
    const at = lost.get(`${r.channel}|${r.currency}`) ?? { channel: r.channel, currency: r.currency, grossRevenueCents: 0, counted: whole.has(r.channel) }
    at.grossRevenueCents += r.grossRevenueCents
    lost.set(`${r.channel}|${r.currency}`, at)
  }

  // Profit: the same places and days, only where fees and product cost are known.
  const profitGaps: AdsPlacesShop['profit']['leftOut'] = [...leftOut]
  const profitPlaces: PlaceRow[] = []
  const byCurrency = new Map<string, { before: number; known: number; estimated: number; sales: number; spend: bigint; money: Array<{ leftCents: number; taxCents: number | null; on: boolean }>; parts: SoldPart[] }>()
  const profitRows = new Map(data.profit.map((r) => [`${r.place}|${r.date}`, r]))
  for (const p of inShop) {
    const counted = days.filter((day) => counts(p, day))
    const rows = counted.map((day) => profitRows.get(`${p.id}|${day}`)).filter((r): r is ProfitFact => !!r)
    const sales = counted.flatMap((day) => shopRows.get(`${p.id}|${day}`) ?? [])
    const currency = sales[0]?.currency ?? p.currency
    if (!data.profitChannels.has(p.channel)) { profitGaps.push({ place: p.id, why: 'fees_not_known' }); continue }
    if (!currency || !rows.some((r) => r.knownSalesCents > 0)) { profitGaps.push({ place: p.id, why: 'cost_not_known' }); continue }
    profitPlaces.push(p)
    const at = byCurrency.get(currency) ?? { before: 0, known: 0, estimated: 0, sales: 0, spend: 0n, money: [], parts: [] }
    for (const r of rows) {
      at.before += r.profitBeforeAdsCents; at.known += r.knownSalesCents; at.estimated += r.estimatedSalesCents
      at.money.push({ leftCents: r.profitBeforeAdsCents, taxCents: r.taxCents ?? null, on: r.taxOut === true })
    }
    // Each market has its own tax, and its own answer to what Amazon counts there.
    const all = (of: (r: ProfitFact) => number) => rows.reduce((n, r) => n + of(r), 0), part: SoldPart = { id: p.id, grossCents: all((r) => r.knownSalesCents), leftCents: all((r) => r.profitBeforeAdsCents), taxCents: rows.some((r) => r.taxCents == null) ? null : all((r) => r.taxCents!), counts: rows[0]?.counts ?? null, on: rows.every((r) => r.limitOut === true), shopOn: rows.every((r) => r.taxOut === true) }
    at.parts.push(part)
    for (const r of sales) at.sales += r.grossRevenueCents
    for (const day of counted) for (const r of facts.rows(p.id, day)) if (r.currency === currency) at.spend += r.costMicros
    byCurrency.set(currency, at)
  }
  // The tax still counts as ours in at least one of the sums.
  let taxStillIn = !byCurrency.size
  const profitSums = [...byCurrency].map(([currency, x]) => {
    const spendCents = microsToMinor(x.spend, currencyExponent(currency))
    // The known sales are counted without postage, all sales with it: never more than the whole.
    const known = Math.min(100, share(x.known, Math.max(x.sales, x.known)) ?? 0)
    const left = moneyTogether(x.money), said = known >= ADS_PROFIT_MIN_KNOWN_PCT
    const tax = said ? taxPair(left, (n) => Math.round(n) - spendCents) : undefined
    if (left.held) taxStillIn = true
    const { limit: leaves, losing } = said ? goalTogether(x.parts) : { limit: null, losing: [] }, leavesTax = taxPair(leaves, onePct)
    return {
      currency,
      shopSalesCents: Math.max(x.sales, x.known),
      knownSalesCents: x.known,
      profitBeforeAdsCents: Math.round(left.inForce),
      spendCents,
      profitAfterAdsCents: said ? Math.round(left.inForce) - spendCents : null,
      ...(tax ? { profitAfterAdsTax: tax } : {}),
      leavesPct: leaves ? onePct(leaves.inForce) : null,
      ...(leavesTax ? { leavesTax } : {}),
      ...(losing.length ? { losing } : {}),
      costKnownPct: known,
      costEstimatedPct: Math.min(known, share(x.estimated, Math.max(x.sales, x.known)) ?? 0),
    }
  }).sort((a, b) => b.spendCents - a.spendCents || a.currency.localeCompare(b.currency))

  const shop: AdsPlacesShop = {
    places: inShop.map((p) => p.id),
    leftOut,
    read: { days: now.read, of: places.length * days.length },
    sums,
    byPlace,
    compare,
    withoutMarket: [...lost.values()].sort((a, b) => b.grossRevenueCents - a.grossRevenueCents),
    profit: { places: profitPlaces.map((p) => p.id), leftOut: profitGaps, sums: profitSums, notTakenOff: [...(taxStillIn ? ['vat' as const] : []), 'returns'] },
  }
  return { shop, byDay: now.byDay }
}

// ── The answer ───────────────────────────────────────────────────────────────────────────────────────────────────────

export interface SummaryInput extends SummaryWindow {
  /** The chosen places. */
  places: PlaceRow[]
  /** Every place of the business. */
  every: PlaceRow[]
  cards: AdsChannelCard[]
  split: AdsPlaceSplit
  unknown: string[]
  noMarket: string[]
  facts: PlaceFacts
  /** Largest cost first; false: by name (a person who may not see the cost must not read it from the order). */
  orderByCost?: boolean
}

export function summarize(input: SummaryInput): AdsPlacesSummary {
  const { places, split, window, comparison } = input
  const facts = new Facts(input.facts)
  const cards = new Map(input.cards.map((c) => [c.channel, c]))
  const days = daysOf(window.from, window.to)
  const total = shown(partOf('', 'All chosen places', places, input, facts, days))
  const order = input.orderByCost === false ? <T extends { label: string }>(a: T, b: T) => a.label.localeCompare(b.label) : byCost(total.numbers.cost[0]?.currency)

  const channels = [...groupBy(places, (p) => p.channel)]
    .map(([channel, own]) => channelPart(cards.get(channel)!, own, input, facts, days))
    .sort(order)
  const groups = split === 'none' ? new Map<string, PlaceRow[]>() : groupBy(places, (p) => partKey(split, p))
  const parts = [...groups]
    .map(([key, own]) => shown(partOf(key, split === 'channel' ? cards.get(key)!.label : key === NO_MARKET ? 'No market' : adsMarketName(key), own, input, facts, days)))
    .sort(order)

  const { shop, byDay } = shopOf(places, input.every, cards, input.facts, facts, input, days)
  const byChannel = groupBy(places, (p) => p.channel)
  const day = (date: string): AdsPlacesDay => {
    const sum = sumOver(places, [date], facts)
    const read: AdsRead = { days: sum.read, of: places.length }
    const sold = byDay.get(date)
    return {
      date, read, numbers: sum.numbers(),
      parts: Object.fromEntries(parts.map((p) => [p.key, sumOver(groups.get(p.key)!, [date], facts).numbers()])),
      sales: channels.flatMap((c) => {
        const own = sumOver(byChannel.get(c.channel)!, [date], facts)
        return own.costs().map(({ currency, spendCents }) => {
          const salesCents = own.sales.get(currency) ?? 0
          return { channel: c.channel, currency, salesCents, acos: share(spendCents, salesCents) }
        })
      }),
      shop: sold ? [...sold.sales].map(([currency, grossRevenueCents]) => ({ currency, grossRevenueCents })) : null,
    }
  }
  return {
    window, comparison,
    choice: { places: places.map((p) => p.id), split, unknown: input.unknown, noMarket: input.noMarket },
    total, parts, channels, shop,
    days: days.map(day),
  }
}

/** One place's own numbers, for the list of places. */
export function placeNumbers(place: PlaceRow, facts: PlaceFacts, days: readonly string[]): { numbers: AdsNumbers; read: AdsRead; sales: AdsPlace['sales'] } {
  const sum = sumOver([place], days, new Facts(facts))
  const numbers = sum.numbers()
  const spent = new Map(numbers.cost.map((c) => [c.currency, c.spendCents]))
  return {
    numbers, read: { days: sum.read, of: days.length },
    sales: sum.read ? [...sum.sales].map(([currency, salesCents]) => ({ currency, salesCents, acos: share(spent.get(currency) ?? 0, salesCents) })) : [],
  }
}
