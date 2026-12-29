/**
 * The answers of the four tabs of Insights: Overview, Sales, Profit, Tax. Every number comes from one book of the chosen days
 * (services/numbers); this file only chooses the rows and their names. Amounts are whole cents, in euro and without VAT,
 * unless the field says another money.
 */
import { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { WorkspaceCache } from '../../lib/workspace-cache.js'
import { marketOf } from '../numbers/definition.js'
import { channelName, lookAt, shortName } from '../numbers/look-at.js'
import { noRateOf, change, EMPTY_TOTALS, NO_ROW, readBook, readPair, skuKey, tally, total, withoutCost, type Book, type Fact, type NumbersFilter, type Part, type Totals } from '../numbers/numbers.js'
import { addDays, businessPlace, COMPARES, dayOf, daysBetween, daysOf, periodOf, PeriodError, PERIODS, rangeOfDays, type CompareKey, type Period, type PeriodKey } from '../numbers/period.js'
import { compareSizes } from '../reviews/review-fit.js'
import { sharedSku, type ProductInfo } from '../numbers/products.js'
import { orderedIn, readOrders, readRates, SENT_AND_PAID_BACK, type Reading } from '../numbers/sales.js'
import { marketOfOrder, readSizeMap, type SizeRow } from '../numbers/sizes.js'
import { taxPapers, taxRead } from '../numbers/tax.js'
import { countryName, vatPercentOn } from '../numbers/vat.js'
import { oldAmazonMoneyState } from '../amazon-money-again.service.js'
import { paperRule } from '../paper-rule.js'
import { refundsPaidBefore } from '../refunds/paid-before.js'
import { forgetWrongPapers, papersFix, wrongPapers } from './wrong-papers.js'

// ── what is asked ───────────────────────────────────────────────────────────────────────────────────────────────

export interface TabQuery { period?: string; first?: string; last?: string; compare?: string; channel?: string; market?: string; brand?: string; fresh?: string }
export interface Asked { period: Period; filter: NumbersFilter; fresh: boolean }

const list = (value: string | undefined) => (value ?? '').split(',').map((v) => v.trim()).filter(Boolean)

export async function asked(q: TabQuery, now: Date = new Date()): Promise<Asked> {
  const { timeZone } = await businessPlace()
  const [key, compare] = [q.period ?? 'month', q.compare ?? 'before']
  if (!(PERIODS as readonly string[]).includes(key)) throw new PeriodError(`Period: ${PERIODS.join(', ')}.`)
  if (!(COMPARES as readonly string[]).includes(compare)) throw new PeriodError(`Compare with: ${COMPARES.join(', ')}.`)
  return {
    period: periodOf({ key: key as PeriodKey, first: q.first, last: q.last, compare: compare as CompareKey }, timeZone, now),
    filter: { channels: list(q.channel).map((c) => c.toUpperCase()), markets: list(q.market).map((m) => m.toUpperCase()), brands: list(q.brand) }, fresh: q.fresh === '1',
  }
}

type Pair = Awaited<ReturnType<typeof readPair>>
type Held<T> = { at: number; read: Promise<T> }
const pairs = new WorkspaceCache<string, Held<Pair>>(12)
const maps = new WorkspaceCache<string, Held<Awaited<ReturnType<typeof readSizeMap>>>>(4)

/** The parts of one page ask at the same moment: they share a read for some seconds. `fresh` reads again (↻, or after a change). */
function shared<T>(cache: WorkspaceCache<string, Held<T>>, key: string, fresh: boolean, read: () => Promise<T>): Promise<T> {
  const held = cache.get(key)
  if (held && Date.now() - held.at < (fresh ? 1_000 : 15_000)) return held.read
  const next = { at: Date.now(), read: read() }
  cache.set(key, next)
  next.read.catch(() => { if (cache.get(key) === next) cache.delete(key) })
  return next.read
}
/** After a change of a rate or a cost: the next question reads again. */
export function forgetNumbers(): void { pairs.clear(); maps.clear(); gaps.clear(); forgetWrongPapers() }
const pairOf = ({ period, filter, fresh }: Asked, costs: boolean) =>
  shared(pairs, JSON.stringify([period.key, period.firstDay, period.lastDay, period.compare?.key, filter, costs]), fresh, () => readPair(period, filter, { costs }))
const gaps = new WorkspaceCache<string, Held<Book>>(6)
/** The days between the two sides ("same days last month"): a chart without them would jump. They are in no sum. */
async function daysBetweenSides(ask: Asked, costs: boolean, ctx: Reading): Promise<{ days: string[]; book: Book } | null> {
  const { period, filter, fresh } = ask
  if (!period.compare || period.compare.key === 'year') return null
  const [first, last] = [addDays(period.compare.lastDay, 1), addDays(period.firstDay, -1)]
  if (first > last || daysBetween(first, last) > 31) return null
  const book = await shared(gaps, JSON.stringify([first, last, filter, costs]), fresh, () => readBook(rangeOfDays(first, last, period.timeZone), filter, { ctx, costs }))
  return { days: daysOf(first, last), book }
}
const sizesOf = ({ filter, fresh }: Asked) => shared(maps, JSON.stringify([filter.channels, filter.markets]), fresh, () => readSizeMap({ filter }))

const periodView = (p: Period) => ({
  key: p.key, firstDay: p.firstDay, lastDay: p.lastDay, timeZone: p.timeZone, until: p.until?.toISOString() ?? null,
  compare: p.compare && { key: p.compare.key, firstDay: p.compare.firstDay, lastDay: p.compare.lastDay },
})
const marketName = (market: string) => (market === 'OTHER' ? 'Not known' : countryName(market))

/** The chosen channels, markets and brands in words: "eBay, Germany". null = everything. */
export const partOf = ({ channels, markets, brands = [] }: NumbersFilter): string | null => [...channels.map(channelName), ...markets.map(marketName), ...brands].join(', ') || null
/** The same in the name of a file, so that nobody takes a part for the whole: "_only-ebay-germany". */
export const partInName = (filter: NumbersFilter): string => { const part = partOf(filter); return part ? `_only-${part.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}` : '' }

// ── what is in the numbers ──────────────────────────────────────────────────────────────────────────────────────

const howOf = (p: Part) => (p.real === 0 && p.estimate === 0 ? 'NONE' : p.estimate === 0 ? 'REAL' : p.real === 0 ? 'ESTIMATE' : 'PARTLY')

/** Orders in another money from before its first stored rate. They took that first one, which is of a later day. */
function laterRates(book: Pick<Book, 'lines'>, ctx: Reading): Array<{ currency: string; firstDay: string; ids: string[] }> {
  const out = new Map<string, Set<string>>()
  for (const l of book.lines) { const first = ctx.firstRateDay?.get(l.currency); if (first && l.orderId && !l.apart && l.day < first) out.set(l.currency, (out.get(l.currency) ?? new Set<string>()).add(l.orderId)) }
  return [...out].map(([currency, ids]) => ({ currency, firstDay: ctx.firstRateDay!.get(currency)!, ids: [...ids] }))
}

/**
 * The last day of the other side, when it is cut at the hour of now and a channel has only a day total of it: nobody knows how much
 * of that total was sold by this hour, so it is not compared (`dayTotals`). Without a word "today" against a year ago said 0.
 */
async function notCompared({ period, filter }: Asked): Promise<string | null> {
  if (!period.until || !period.compare) return null
  const day = period.compare.lastDay, whole = rangeOfDays(day, day, period.timeZone)
  const rows = await prisma.$queryRaw<Array<{ marketplace: string }>>`
    SELECT DISTINCT d.marketplace FROM "DailySalesAggregate" d
     WHERE d.day = ${day}::date AND (d."unitsSold" > 0 OR d."grossRevenue" > 0) ${filter.channels.length ? Prisma.sql`AND d.channel IN (${Prisma.join([...filter.channels])})` : Prisma.empty}
       AND NOT EXISTS (SELECT 1 FROM "Order" o WHERE o.channel::text = d.channel AND COALESCE(o.marketplace, 'GLOBAL') = d.marketplace AND ${orderedIn(whole)})`
  return rows.some((r) => !filter.markets.length || filter.markets.includes(marketOf(r.marketplace, null))) ? day : null
}

/** Paid labels of cancelled orders that count as shipping: how many, what they cost, how many the carrier has not answered, how many have no known price (in no sum). null = none. */
function cancelledLabelsOf({ cancelledLabels = [] }: Pick<Book, 'cancelledLabels'>) {
  const labels = (of: (l: (typeof cancelledLabels)[number]) => boolean) => new Set(cancelledLabels.filter(of).map((l) => l.shipmentId)).size
  return cancelledLabels.length ? { labels: labels(() => true), eur: cancelledLabels.reduce((n, l) => n + (l.eur ?? 0), 0), open: labels((l) => l.open), notKnown: labels((l) => l.eur === null) } : null
}

async function aboutOf(ask: Asked, book: Book, ctx: Reading, money: boolean) {
  const t = total(book)
  const inChannels = ask.filter.channels.length ? Prisma.sql`AND o.channel::text IN (${Prisma.join([...ask.filter.channels])})` : Prisma.empty
  const [cancelled, notComparedDay, rates] = await Promise.all([
    prisma.$queryRaw<Array<Parameters<typeof marketOfOrder>[0]>>`SELECT o.marketplace, o."shippingAddress", o."shippingAddressOverride" FROM "Order" o WHERE o.status = 'CANCELLED' AND ${SENT_AND_PAID_BACK} IS NOT TRUE AND o."deletedAt" IS NULL AND ${orderedIn(ask.period)} ${inChannels}`,
    notCompared(ask),
    readRates(),
  ])
  const orders = (of: (l: Book['lines'][number], i: number) => boolean) => new Set(book.lines.filter((l, i) => l.orderId && of(l, i)).map((l) => l.orderId)).size
  const currencies = [...new Set(book.lines.map((l) => l.currency))].filter((c) => c !== 'EUR')
  return {
    cancelledOrders: cancelled.filter((o) => !ask.filter.markets.length || ask.filter.markets.includes(marketOfOrder(o))).length,
    notPaidYetOrders: orders((l) => l.status === 'PENDING' || l.status === 'AWAITING_PAYMENT'),
    ordersWithoutPrice: t.apart.noPrice,
    withoutExchangeRate: t.apart.noRate,
    /** Orders whose VAT was worked out with a usual rate, because nobody set the real one. */
    vatEstimateOrders: orders((l) => !l.apart && l.vatFrom === 'ESTIMATE'),
    /** Orders from before the first stored rate of their money: a later rate stands in. */
    laterRates: laterRates(book, ctx).map(({ currency, firstDay, ids }) => ({ currency, firstDay, orders: ids.length })),
    exchangeRates: currencies.map((currency) => ({ currency, perEuro: ctx.perEuro(currency, ask.period.lastDay), day: rates.rows.filter((r) => r.currency === currency && r.day <= ask.period.lastDay).at(-1)?.day ?? null })),
    refundsWithoutAmount: book.unknownRefunds.length,
    /** The last day that comes from the channels' day totals: Nexus holds no orders of it. */
    dayTotalsUntil: book.lines.filter((l) => l.source === 'DAY_TOTAL').map((l) => l.day).sort().at(-1) ?? null,
    notComparedDay,
    ...(money ? {
      parts: { fees: howOf(t.fees), shipping: howOf(t.shipping), ads: howOf(t.ads), goods: howOf(t.goods) },
      ordersWithoutShippingCost: orders((l, i) => !l.apart && book.costs[i].shippingHow === 'NOT_KNOWN'),
      sizesWithoutCost: withoutCost(book).size,
      cancelledLabels: cancelledLabelsOf(book),
      ads: { through: book.ads.amazonThrough, missingDays: book.ads.missingDays, leftOut: book.ads.leftOut, failed: book.ads.failed },
    } : {}),
  }
}

// ── rows ────────────────────────────────────────────────────────────────────────────────────────────────────────

const groupOf = (book: Book, f: Pick<Fact, 'productId' | 'sku'>) => (f.productId ? book.products.get(f.productId)?.groupId ?? f.productId : f.sku ? `sku:${f.sku}` : null)
const productOf = (pair: Pair, id: string): ProductInfo | undefined => pair.current.products.get(id) ?? pair.before?.products.get(id)

export const SALES_GROUPS = ['product', 'size', 'channel', 'market', 'brand', 'type', 'day', 'hour', 'sentby'] as const
export type SalesGroup = (typeof SALES_GROUPS)[number]
const hour2 = (hour: number) => String(hour).padStart(2, '0')

function keyFor(by: SalesGroup, book: Book): (f: Fact) => string | null {
  const product = (f: Fact) => (f.productId ? book.products.get(f.productId) : undefined)
  switch (by) {
    case 'product': return (f) => groupOf(book, f)
    case 'size': return (f) => (f.productId || f.sku ? skuKey(f) : null)
    case 'channel': return (f) => f.channel
    case 'market': return (f) => f.market
    case 'brand': return (f) => product(f)?.brand ?? ''
    case 'type': return (f) => product(f)?.type ?? ''
    case 'day': return (f) => f.day
    // A day total has no hour: it stands in its own row, so the rows still add up.
    case 'hour': return (f) => (f.hour === null || f.hour < 0 ? '' : hour2(f.hour))
    case 'sentby': return (f) => (f.sentByAmazon ? 'AMAZON' : 'US')
  }
}

interface Face { name: string; sub: string | null; sku: string | null; photo: string | null; productId: string | null; groupId: string | null }
const plainFace = (name: string, sku: string | null = null): Face => ({ name, sub: null, sku, photo: null, productId: null, groupId: null })
const bareSku = (key: string) => plainFace(key.replace(/^sku:/, '') || 'No SKU', key.replace(/^sku:/, ''))

function faceOf(by: SalesGroup, key: string, pair: Pair, sizes: ReadonlyMap<string, SizeRow>): Face {
  switch (by) {
    case 'channel': return plainFace(channelName(key))
    case 'market': return plainFace(marketName(key))
    case 'brand': case 'type': case 'hour': return plainFace(key || 'Not known')
    case 'day': return plainFace(key)
    case 'sentby': return plainFace(key === 'AMAZON' ? 'Sent by Amazon' : 'Sent by us')
    case 'size': {
      const p = productOf(pair, key)
      return p ? { name: shortName(p.name, p.colour), sub: p.size, sku: p.sku, photo: p.photo, productId: p.id, groupId: p.groupId } : bareSku(key)
    }
    case 'product': {
      const own = [...pair.current.products.values(), ...(pair.before?.products.values() ?? [])].filter((p) => p.groupId === key)
      const row = sizes.get(key)
      if (!own.length) return bareSku(key)
      return { name: own[0].name, sub: own[0].colour, sku: row?.sku ?? sharedSku([...new Set(own.map((p) => p.sku))]), photo: row?.photo ?? own.find((p) => p.photo)?.photo ?? null, productId: own[0].parentId ?? own[0].id, groupId: key }
    }
  }
}

/** One value for each day; for each week when there are more than 45 days. */
function lineOf(days: readonly string[], of: (day: string) => number): number[] {
  const values = days.map(of)
  return days.length <= 45 ? values : Array.from({ length: Math.ceil(days.length / 7) }, (_, i) => values.slice(i * 7, i * 7 + 7).reduce((a, b) => a + b, 0))
}

// ── the choices on top ──────────────────────────────────────────────────────────────────────────────────────────

/** The channels and markets that sold in the last 13 months: the two lists on top of the page. */
export async function choicesTab(now: Date = new Date()) {
  const rows = await prisma.$queryRaw<Array<{ channel: string; market: string | null; country: string | null; orders: number }>>`
    SELECT o.channel::text AS channel, o.marketplace AS market, UPPER(COALESCE(o."shippingAddress"->>'countryCode', o."shippingAddress"->>'CountryCode', o."shippingAddress"->>'country_code')) AS country, COUNT(*)::int AS orders
      FROM "Order" o WHERE o."deletedAt" IS NULL AND COALESCE(o."purchaseDate", o."createdAt") >= ${new Date(now.getTime() - 400 * 86_400_000)} GROUP BY 1, 2, 3`
  const sums = (of: (r: (typeof rows)[number]) => string) => {
    const out = new Map<string, number>()
    for (const r of rows) out.set(of(r), (out.get(of(r)) ?? 0) + r.orders)
    return [...out].sort((a, b) => b[1] - a[1]).map(([key]) => key)
  }
  return {
    channels: sums((r) => r.channel).map((channel) => ({ channel, name: channelName(channel) })),
    markets: sums((r) => marketOf(r.market, r.country === 'GB' ? 'UK' : r.country)).filter((m) => m !== 'OTHER').map((market) => ({ market, name: marketName(market) })),
  }
}

// ── Overview ────────────────────────────────────────────────────────────────────────────────────────────────────

export async function overviewTab(ask: Asked, money: boolean) {
  const [pair, sizes] = await Promise.all([pairOf(ask, money), sizesOf(ask)])
  const { current, before, ctx } = pair
  const [now, then] = [total(current), before ? total(before) : null]
  const tile = (value: number | null, was: number | null | undefined) => ({ now: value, before: was ?? null, change: change(value, was) })
  const days = tally(current, (f) => f.day, 'days')
  const daysBefore = before ? tally(before, (f) => f.day, 'days') : new Map<string, Totals>()
  const between = await daysBetweenSides(ask, money, ctx)
  const daysBetweenThem = between ? tally(between.book, (f) => f.day, 'days') : new Map<string, Totals>()
  const point = (day: string, part: 'NOW' | 'BEFORE' | 'BETWEEN', t: Totals = EMPTY_TOTALS) => ({ day, part, sales: t.sales, orders: t.orders, pieces: t.pieces, refunds: t.refunds, ...(money ? { ads: t.ads.eur, profit: t === EMPTY_TOTALS ? 0 : t.profit } : {}) })

  const own = new Map<string, Map<string, number>>()
  for (const l of current.lines) {
    if (l.netCents === null) continue
    const m = own.get(l.market) ?? new Map<string, number>()
    own.set(l.market, m)
    m.set(l.currency, (m.get(l.currency) ?? 0) + l.netCents)
  }
  const markets = tally(current, (f) => f.market)
  const marketsBefore = before ? tally(before, (f) => f.market) : new Map<string, Totals>()
  const channels = tally(current, (f) => f.channel)
  const best = tally(current, (f) => groupOf(current, f))
  const bestDays = tally(current, (f) => { const g = groupOf(current, f); return g && f.kind === 'SALE' ? `${g}|${f.day}` : null })
  const bySize = new Map(sizes.rows.map((r) => [r.groupId, r]))
  const periodDays = daysOf(ask.period.firstDay, ask.period.lastDay)

  return {
    period: periodView(ask.period), updatedAt: new Date().toISOString(), money,
    tiles: {
      sales: tile(noRateOf(now) ? null : now.sales, then?.sales), orders: tile(now.orders, then?.orders), pieces: tile(now.pieces, then?.pieces), refunds: tile(now.refunds, then?.refunds),
      ...(money ? { ads: tile(now.ads.eur, then?.ads.eur), profit: tile(now.profit, then?.profit), margin: { now: now.margin, before: then?.margin ?? null, points: now.margin !== null && then?.margin != null ? Math.round((now.margin - then.margin) * 10) / 10 : null } } : {}),
    },
    days: [
      ...(ask.period.compare ? daysOf(ask.period.compare.firstDay, ask.period.compare.lastDay).map((d) => point(d, 'BEFORE', daysBefore.get(d))) : []),
      ...(between?.days ?? []).map((d) => point(d, 'BETWEEN', daysBetweenThem.get(d))),
      ...periodDays.map((d) => point(d, 'NOW', days.get(d))),
    ],
    lookAt: lookAt({ book: current, before, sizes, costs: money }).slice(0, 6),
    markets: [...markets].filter(([, t]) => t.orders || t.sales).map(([market, t]) => {
      const native = [...(own.get(market) ?? [])]
      return {
        market, name: marketName(market), own: native.length === 1 && native[0][0] !== 'EUR' ? { currency: native[0][0], cents: native[0][1] } : null,
        sales: t.sales, noRate: noRateOf(t), change: noRateOf(t) ? null : change(t.sales, marketsBefore.get(market)?.sales), orders: t.orders, ...(money ? { profit: t.profit, margin: t.margin } : {}),
      }
    }).sort((a, b) => b.sales - a.sales),
    best: [...best].filter(([, t]) => t.pieces > 0).sort((a, b) => b[1].sales - a[1].sales).slice(0, 6).map(([key, t]) => ({
      key, ...faceOf('product', key, pair, bySize), pieces: t.pieces, sales: t.sales, noRate: noRateOf(t), ...(money ? { profit: t.profit } : {}), line: lineOf(periodDays, (d) => bestDays.get(`${key}|${d}`)?.sales ?? 0),
    })),
    channels: [...channels].filter(([, t]) => t.sales > 0).map(([channel, t]) => ({ channel, name: channelName(channel), sales: t.sales, share: percent(t.sales, now.sales) })).sort((a, b) => b.sales - a.sales),
    about: await aboutOf(ask, current, ctx, money),
  }
}
const percent = (part: number, of: number) => (of > 0 ? Math.round((part / of) * 1000) / 10 : 0)

// ── Sales ───────────────────────────────────────────────────────────────────────────────────────────────────────

export async function salesTab(ask: Asked, by: SalesGroup) {
  const [pair, sizes] = await Promise.all([pairOf(ask, false), sizesOf(ask)])
  const { current, before, ctx } = pair
  const bySize = new Map(sizes.rows.map((r) => [r.groupId, r]))
  const cells = new Map(sizes.rows.flatMap((r) => r.cells.map((c) => [c.productId, c] as const)))
  const saleKey = (book: Book) => { const key = keyFor(by, book); return (f: Fact) => (f.kind === 'SALE' ? key(f) : null) }
  const key = saleKey(current)
  const rows = tally(current, key)
  const rowsBefore = before ? tally(before, saleKey(before)) : new Map<string, Totals>()
  const days = daysOf(ask.period.firstDay, ask.period.lastDay)
  const inTime = by === 'day' || by === 'hour'
  // A day or an hour without a sale stays in the list.
  for (const k of by === 'day' ? days : by === 'hour' ? Array.from({ length: 24 }, (_, h) => hour2(h)) : []) if (!rows.has(k)) rows.set(k, EMPTY_TOTALS)
  const perDay = inTime ? new Map<string, Totals>() : tally(current, (f) => { const k = key(f); return k === null ? null : `${k}|${f.day}` })
  const stockOf = (k: string) => {
    const own = by === 'product' ? bySize.get(k)?.cells ?? [] : by === 'size' && cells.has(k) ? [cells.get(k)!] : []
    if (!own.length) return { stock: null, stockDays: null, soonGone: [] as string[], sentBackPercent: null }
    const sum = own.reduce((s, c) => ({ sold: s.sold + c.sold, stock: s.stock + c.stock, long: s.long + c.soldLong, back: s.back + c.back }), { sold: 0, stock: 0, long: 0, back: 0 })
    return { stock: sum.stock, stockDays: sum.sold ? Math.floor(sum.stock / (sum.sold / 30)) : null, soonGone: own.filter((c) => c.soonGone).map((c) => c.size ?? c.sku), sentBackPercent: sum.long >= 8 ? percent(sum.back, sum.long) : null }
  }
  const together = by === 'product' ? boughtTogether(current) : new Map<string, Array<{ key: string; orders: number }>>()
  const togetherOf = (k: string) => (together.get(k) ?? []).map((x) => { const face = faceOf('product', x.key, pair, bySize); return { name: shortName(face.name, face.sub), orders: x.orders } })
  const [all, then] = [total(current), before ? total(before) : null]
  const long = [...cells.values()].reduce((s, c) => ({ sold: s.sold + c.soldLong, back: s.back + c.back }), { sold: 0, back: 0 })

  // When people buy: each day of a short period, else the seven days of the week (0 = Monday).
  const short = days.length <= 14
  const hours = tally(current, (f) => (f.kind === 'SALE' && f.hour !== null && f.hour >= 0 ? `${short ? f.day : (new Date(`${f.day}T00:00:00Z`).getUTCDay() + 6) % 7}|${f.hour}` : null))
  const matrix = tally(current, (f) => (f.kind === 'SALE' ? `${f.channel}|${f.market}` : null))

  return {
    period: periodView(ask.period), updatedAt: new Date().toISOString(), by,
    totals: { sales: all.sales, noRate: noRateOf(all), orders: all.orders, pieces: all.pieces, perOrder: perOrder(all), sentBackPercent: long.sold ? percent(long.back, long.sold) : null, change: change(all.sales, then?.sales) },
    rows: [...rows].map(([k, t]) => ({
      key: k, ...faceOf(by, k, pair, bySize), sales: t.sales, noRate: noRateOf(t), change: noRateOf(t) ? null : change(t.sales, rowsBefore.get(k)?.sales), orders: t.orders, pieces: t.pieces, perPiece: t.pieces && t.sales ? Math.round(t.sales / t.pieces) : null,
      share: percent(t.sales, all.sales), ...stockOf(k), together: togetherOf(k), line: inTime ? [] : lineOf(days, (d) => perDay.get(`${k}|${d}`)?.sales ?? 0),
    })).sort((a, b) => (inTime ? a.key.localeCompare(b.key) : b.sales - a.sales || a.name.localeCompare(b.name))),
    notSold: sizes.rows.flatMap((r) => r.cells.filter((c) => c.sold === 0 && c.stock > 0).map((c) => ({ productId: c.productId, groupId: r.groupId, name: shortName(r.name, r.colour), size: c.size, sku: c.sku, photo: r.photo, stock: c.stock, asleep: c.stockEur, soldIn90Days: c.soldLong })))
      .sort((a, b) => (b.asleep ?? -1) - (a.asleep ?? -1)),
    when: { by: short ? 'DAY' : 'WEEKDAY', rows: (short ? days : ['0', '1', '2', '3', '4', '5', '6']).map((row) => ({ key: row, hours: Array.from({ length: 24 }, (_, h) => hours.get(`${row}|${h}`)?.orders ?? 0) })) },
    channels: [...matrix].map(([k, t]) => { const [channel, market] = k.split('|'); return { channel, channelName: channelName(channel), market, marketName: marketName(market), sales: t.sales, orders: t.orders } }),
    about: await aboutOf(ask, current, ctx, false),
  }
}
/** Which products stood in the same order, the three most often. A count only: money of two products belongs to neither. */
function boughtTogether(book: Book): Map<string, Array<{ key: string; orders: number }>> {
  const inOrder = new Map<string, Set<string>>()
  for (const l of book.lines) {
    const group = l.orderId ? groupOf(book, l) : null
    if (group) inOrder.set(l.orderId, (inOrder.get(l.orderId) ?? new Set<string>()).add(group))
  }
  const pairsOf = new Map<string, Map<string, number>>()
  for (const groups of inOrder.values()) for (const a of groups) for (const b of groups) if (a !== b) {
    const row = pairsOf.get(a) ?? new Map<string, number>()
    pairsOf.set(a, row.set(b, (row.get(b) ?? 0) + 1))
  }
  return new Map([...pairsOf].map(([key, row]) => [key, [...row].map(([other, orders]) => ({ key: other, orders })).sort((x, y) => y.orders - x.orders).slice(0, 3)]))
}
/** Orders that stand apart have no money in the sum: they are in no average. */
const perOrder = (t: Totals) => { const n = t.orders - t.apart.noPrice - t.apart.noRate.reduce((s, x) => s + x.orders, 0); return n > 0 ? Math.round(t.sales / n) : null }

/** The map of sizes. */
export async function sizesTab(ask: Asked, money: boolean) {
  const { rows, scales, today } = await sizesOf(ask)
  return { today, soldDays: 30, backDays: 90, scales, rows: rows.map((r) => ({ ...r, cells: r.cells.map(({ stockEur, costKnown, ...c }) => (money ? { ...c, stockEur, costKnown } : c)) })) }
}

/** What a sleeping size cost is money too: without the right for it the list keeps the pieces only. */
export const withoutCosts = <T extends { notSold: Array<{ asleep: number | null }> }>(answer: T): T => ({ ...answer, notSold: answer.notSold.map(({ asleep: _asleep, ...row }) => row) }) as T

// ── Profit ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** Why a product loses money, in few words; null when it does not. */
export function lossWhy(t: Pick<Totals, 'profit' | 'sales' | 'refunds' | 'refundedOrders' | 'orders' | 'ads' | 'goods' | 'fees' | 'shipping' | 'returnLabels'>): string | null {
  if (t.profit === null || t.profit >= 0) return null
  // Nothing sold, and all the same it cost something: the biggest of the three.
  if (!t.sales) return `Loss: only ${([['refunds', t.refunds], ['ads', t.ads.eur], ['labels', t.shipping.eur + t.returnLabels.eur]] as Array<[string, number]>).sort((a, b) => b[1] - a[1])[0][0]} in these days`
  const share = (eur: number) => Math.round((eur / t.sales) * 100)
  if (t.refunds && t.profit + t.refunds >= 0) return `Loss: ${t.refundedOrders} of ${t.orders} back`
  if (t.ads.eur && t.profit + t.ads.eur >= 0) return `Loss: ads take ${share(t.ads.eur)} %`
  const parts: Array<[string, number]> = [['the cost takes', t.goods.eur], ['fees and post take', t.fees.eur + t.shipping.eur + t.returnLabels.eur], ['refunds take', t.refunds], ['ads take', t.ads.eur]]
  const [words, eur] = parts.sort((a, b) => b[1] - a[1])[0]
  return `Loss: ${words} ${share(eur)} %`
}

const profitRow = (t: Totals, known: boolean) => ({
  pieces: t.pieces, orders: t.orders, sales: t.sales, noRate: noRateOf(t), refunds: t.refunds, fees: t.fees.eur, shipping: t.shipping.eur, returnLabels: t.returnLabels.eur, ads: t.ads.eur,
  /** null = not known, never 0. */
  goods: known ? t.goods.eur : null, profit: known ? t.profit : null, margin: known ? t.margin : null, why: known ? lossWhy(t) : null,
})
const NO_CHANNEL = 'Google and Meta ads'

/** Amazon's older days are being read again (amazon-money-again.service.ts), and these numbers hold days it did not reach yet; else null. */
async function stillReadAgain({ period, filter }: Asked) {
  const state = filter.channels.length && !filter.channels.includes('AMAZON') ? null : await oldAmazonMoneyState()
  const waits = (r: { firstDay: string; lastDay: string } | null) => !!state && !!r && r.firstDay < state.doneFrom && r.lastDay >= state.goal
  return state && (waits(period) || waits(period.compare)) ? state : null
}

export async function profitTab(ask: Asked) {
  const [pair, sizes, amazonAgain] = await Promise.all([pairOf(ask, true), sizesOf(ask), stillReadAgain(ask)])
  const { current, before, ctx } = pair
  const [t, then] = [total(current), before ? total(before) : null]
  const noCost = withoutCost(current)
  const channels = tally(current, (f) => f.channel ?? NO_ROW)
  const groups = tally(current, (f) => groupOf(current, f) ?? (f.kind === 'AD' ? NO_ROW : null))
  const bySize = new Map(sizes.rows.map((r) => [r.groupId, r]))
  const channelRow = (key: string) => ({ channel: key === NO_ROW ? null : key, name: key === NO_ROW ? NO_CHANNEL : channelName(key) })
  const byChannel = (of: (x: Totals) => number | Part) => [...channels].map(([key, x]) => { const v = of(x); return { ...channelRow(key), eur: typeof v === 'number' ? v : v.eur, how: typeof v === 'number' ? 'REAL' : howOf(v) } }).filter((x) => x.eur).sort((a, b) => b.eur - a.eur)

  const sizesByGroup = new Map<string, Array<{ key: string; t: Totals }>>()
  for (const [key, x] of tally(current, (f) => (f.productId || f.sku ? skuKey(f) : null))) {
    const group = groupOf(current, { productId: key.startsWith('sku:') ? null : key, sku: key.replace(/^sku:/, '') })!
    sizesByGroup.set(group, [...(sizesByGroup.get(group) ?? []), { key, t: x }])
  }
  const products = [...groups].filter(([key]) => key !== NO_ROW).map(([key, x]) => {
    const own = (sizesByGroup.get(key) ?? []).map(({ key: k, t: y }) => ({ key: k, productId: current.products.get(k)?.id ?? null, size: current.products.get(k)?.size ?? null, sku: current.products.get(k)?.sku ?? k.replace(/^sku:/, ''), ...profitRow(y, !noCost.has(k)) }))
    const without = own.filter((s) => noCost.has(s.key)).length
    return { key, ...faceOf('product', key, pair, bySize), ...profitRow(x, without === 0 || x.profit !== null), sizesWithoutCost: without, notCounted: x.notCounted,
      /** Every size of the product that has no cost, sold or not: "Add cost" sets them all. */
      withoutCostIds: [...new Set([...own.filter((s) => noCost.has(s.key)).map((s) => s.productId), ...(bySize.get(key)?.cells ?? []).filter((c) => !c.costKnown).map((c) => c.productId)])].filter((id): id is string => !!id), sizes: own.sort((a, b) => (a.size && b.size ? compareSizes(a.size, b.size) : a.sku.localeCompare(b.sku))) }
  })
  // The ones that need a person are on top: a loss, then no cost, then by sales.
  const rank = (p: (typeof products)[number]) => (p.profit !== null && p.profit < 0 ? 0 : p.sizesWithoutCost ? 1 : 2)
  products.sort((a, b) => rank(a) - rank(b) || (rank(a) === 0 ? a.profit! - b.profit! : b.sales - a.sales))
  return {
    period: periodView(ask.period), updatedAt: new Date().toISOString(),
    totals: { ...profitRow(t, true), notCounted: t.notCounted, notCountedSales: t.notCountedSales, notCountedPieces: t.notCountedPieces, change: change(t.profit, then?.profit), marginBefore: then?.margin ?? null },
    steps: [
      { key: 'PAID', eur: t.paid, how: 'REAL', channels: byChannel((x) => x.paid) },
      { key: 'VAT', eur: -t.vat, how: current.lines.some((l) => !l.apart && l.vatFrom === 'ESTIMATE') ? 'PARTLY' : 'REAL', channels: byChannel((x) => x.vat) },
      { key: 'SALES', eur: t.sales, how: 'REAL', channels: byChannel((x) => x.sales) },
      { key: 'REFUNDS', eur: -t.refunds, how: current.unknownRefunds.length ? 'PARTLY' : 'REAL', channels: byChannel((x) => x.refunds) },
      { key: 'FEES', eur: -t.fees.eur, how: howOf(t.fees), channels: byChannel((x) => x.fees) },
      { key: 'SHIPPING', eur: -t.shipping.eur, how: howOf(t.shipping), channels: byChannel((x) => x.shipping) },
      ...(t.returnLabels.eur ? [{ key: 'RETURN_LABELS', eur: -t.returnLabels.eur, how: howOf(t.returnLabels), channels: byChannel((x) => x.returnLabels) }] : []),
      { key: 'ADS', eur: -t.ads.eur, how: howOf(t.ads), channels: byChannel((x) => x.ads) },
      { key: 'GOODS', eur: -t.goods.eur, how: howOf(t.goods), channels: byChannel((x) => x.goods) },
      { key: 'NOT_COUNTED', eur: -t.notCounted, how: 'REAL', channels: byChannel((x) => x.notCounted) },
      { key: 'PROFIT', eur: t.profit, how: 'REAL', channels: byChannel((x) => x.profit ?? 0) },
    ],
    channels: [...channels].map(([key, x]) => ({ ...channelRow(key), sales: x.sales, profit: x.profit, margin: x.margin })).sort((a, b) => (b.profit ?? -Infinity) - (a.profit ?? -Infinity)),
    counts: { all: products.length, loss: products.filter((p) => p.profit !== null && p.profit < 0).length, noCost: products.filter((p) => p.sizesWithoutCost).length, under30: products.filter((p) => p.margin !== null && p.margin < 30).length },
    products,
    /** Brand and display ads, and ads of other channels: they belong to no product. */
    adsWithoutProduct: groups.get(NO_ROW)?.ads.eur ?? 0,
    about: await aboutOf(ask, current, ctx, true),
    amazonAgain,
  }
}

// ── Tax ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export const TAX_FILES = ['vat', 'oss', 'invoices', 'credit-notes', 'orders', 'takings', 'wrong-papers', 'paid-before'] as const
export type TaxFile = (typeof TAX_FILES)[number]

/**
 * Everything of the Tax tab. A channel or market that a person chose HERE gives a part, and every answer and file says so
 * (`part`): the VAT return needs the whole. Takings and wrong papers are always of the whole business.
 */
export async function taxTab(ask: Asked) {
  const { current, ctx } = await pairOf({ ...ask, period: { ...ask.period, compare: null } }, false)
  const tax = taxRead(current, ctx)
  const [all, wrong, rule, before, amazonAgain] = await Promise.all([taxPapers(ask.period), wrongPapers(), paperRule(), refundsPaidBefore(ask.period), stillReadAgain({ ...ask, period: { ...ask.period, compare: null } })])
  const part = partOf(ask.filter)
  const has = part ? await ordersInPart(ask.filter, [...all.invoices, ...all.creditNotes, ...before].flatMap((p) => p.orderId ?? []), ctx) : null
  const inPart = <T extends { orderId: string | null }>(rows: T[]) => (has ? rows.filter((r) => r.orderId && has.has(r.orderId)) : rows)
  const papers = { invoices: inPart(all.invoices), creditNotes: inPart(all.creditNotes) }
  const paidBefore = inPart(before).map(({ paidAt, ...r }) => ({ ...r, day: dayOf(paidAt, ask.period.timeZone), channel: channelName(r.channel) }))
  // Papers of any day that say another sum: first of all, whatever period is chosen.
  const alarm = papersFix(wrong)
  const missing = [...new Set(tax.rows.filter((r) => r.vat === null && r.country).map((r) => r.name))]
  const nowhere = tax.rows.filter((r) => !r.country).reduce((n, r) => n + r.orders, 0)
  const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`
  /** What the file of all orders really holds: a day sum has no single order to list. */
  const listed = new Set(current.lines.filter((l) => l.orderId && l.paidCents !== null).map((l) => l.orderId)).size
  const ebayAtHome = current.lines.some((l) => l.channel === 'EBAY' && l.vatPlace === 'HOME')
  const daySums = tax.fix.find((f) => f.kind === 'DAY_SUMS')?.orders ?? 0
  /** Day sums that stand under the country of their market: the buyer can live elsewhere, so a person must check them. */
  const byMarket = (eu: boolean) => current.lines.reduce((n, l) => n + (l.source === 'DAY_TOTAL' && !l.apart && l.country && (!eu || l.vatPlace === 'EU') ? l.orders : 0), 0)
  const [guessed, guessedEu] = [byMarket(false), byMarket(true)]
  const state = (names: string[], guess: number) => (!names.length ? (guess ? `${count(guess, 'order')} to check` : 'Ready') : names.length > 2 ? `${names.length} rates missing` : `${names.join(', ')} missing`)
  const toCheck = papers.invoices.filter((i) => i.state === 'Refused' || i.state === 'Not sent').length
  const paper = (file: TaxFile | null, name: string, what: string, words: string, ready: boolean) => ({ file, name, what, state: words, ready })
  /** A part is never "Ready": the accountant needs all of it. */
  const ofPart = (file: TaxFile, name: string, what: string, words: string, ready: boolean) => paper(file, name, what, part && ready ? `Only ${part}` : words, ready && !part)
  /** Nor is a file with Amazon's money while older days of it are read again: a refund can still come in. */
  const withAmazon = (file: TaxFile, name: string, what: string, words: string, ready: boolean) => ofPart(file, name, what, amazonAgain && ready ? 'Amazon is read again' : words, ready && !amazonAgain)
  const orderOf = new Map<string, { id: string; number: string; day: string; channel: string; country: string | null; paid: number | null; currency: string }>()
  for (const l of current.lines) if (l.orderId) { const o = orderOf.get(l.orderId); orderOf.set(l.orderId, { id: l.orderId, number: l.orderNo, day: l.day, channel: channelName(l.channel), country: l.country, currency: l.currency, paid: l.paidCents === null ? null : (o?.paid ?? 0) + l.paidCents }) }
  const places = new Map(current.lines.filter((l) => l.country && !l.apart).map((l) => [`${l.country}|${l.area ?? ''}`, { country: l.country!, area: l.area }]))
  /** The later rate that stands in for a missing one: the accountant must know it. */
  const later = laterRates(current, ctx).map(({ currency, firstDay, ids }) => ({
    kind: 'LATER_RATE' as const, country: null, area: null, orders: ids.length, paid: 0, usualPercent: null, rates: null, title: `${count(ids.length, 'order')} in ${currency} ${ids.length === 1 ? 'takes' : 'take'} a later rate`,
    detail: `Nexus has no rate of ${currency} before ${firstDay.split('-').reverse().join('/')}: that one stands in. Ask your accountant which rate counts.`, list: ids.slice(0, 200).flatMap((id) => orderOf.get(id) ?? []),
  }))
  return {
    period: { ...periodView(ask.period), over: ask.period.to <= new Date(), dueDay: tax.oss.dueDay }, updatedAt: new Date().toISOString(), part,
    rows: tax.rows, totals: tax.totals, notInVat: tax.notInVat, fix: [...(alarm ? [alarm] : []), ...tax.fix.map(({ orderIds, ...f }) => ({ ...f, list: orderIds.flatMap((id) => orderOf.get(id) ?? []) })), ...later], months: tax.months,
    papers: [
      withAmazon('vat', 'VAT by country and rate', count(tax.rows.length, 'row'), missing.length || !nowhere ? state(missing, guessed) : `${count(nowhere, 'order')} without a country`, !missing.length && !nowhere && !guessed),
      withAmazon('oss', 'OSS table', count(tax.oss.countries, 'country', 'countries'), state(tax.oss.missing, guessedEu), !tax.oss.missing.length && !guessedEu),
      ofPart('invoices', 'Invoices', String(papers.invoices.length), toCheck ? `${toCheck} to check` : 'Ready', !toCheck),
      ofPart('credit-notes', 'Credit notes', String(papers.creditNotes.length), 'Ready', true),
      withAmazon('orders', 'All orders, one line each', count(listed, 'order'), daySums ? `${daySums.toLocaleString('en-GB')} only as day sums` : 'Ready', !daySums),
      // eBay is never in the takings; the window behind this line has its sums, to add by hand.
      paper('takings', 'Takings by day', 'shop, typed in', ebayAtHome ? 'eBay is not inside' : 'Ready', !ebayAtHome),
      ...(paidBefore.length ? [paper('paid-before', 'Paid back before, no number', count(paidBefore.length, 'refund'), 'Your accountant decides', false)] : []),
      paper(null, 'Amazon VAT report', 'Not in Nexus', 'Get it in Seller Central', false),
    ],
    invoices: papers.invoices, creditNotes: papers.creditNotes,
    /** Money that went back before Nexus could prove it, without a credit note number (refunds/paid-before.ts). `amazon` can be without the VAT: never subtract the two. */
    paidBefore,
    /** What new invoices and takings count now (paper-rule.ts), and how many papers of any day say the goods only. */
    newPapers: { on: rule.on, takingsFrom: rule.takingsFrom, goodsOnly: wrong.goodsOnly.length },
    /** Every rate that is used and where it comes from; `otherPercent` = prices and invoices use another one. */
    rates: [...places.values()].map((p) => ({ ...p, name: countryName(p.country), ...vatPercentOn(ctx.rates, p.country, p.area, ask.period.lastDay),
      /** The first day of the rate that a person set here and that counts now; null = nobody set one. */
      fromDay: ctx.rates.set.find((r) => r.country === p.country && r.area === (p.area ?? '') && r.fromDay <= ask.period.lastDay)?.fromDay ?? null })),
    about: await aboutOf(ask, current, ctx, false),
    amazonAgain,
  }
}

/** Which of these orders belong to the chosen part. */
async function ordersInPart(filter: NumbersFilter, ids: string[], ctx: Reading): Promise<Set<string>> {
  const lines = await readOrders([...new Set(ids)], ctx)
  return new Set(lines.filter((l) => (!filter.channels.length || filter.channels.includes(l.channel)) && (!filter.markets.length || filter.markets.includes(l.market))).map((l) => l.orderId))
}

/** The lines behind the tax tab, for its files. */
export const taxBook = async (ask: Asked) => (await pairOf({ ...ask, period: { ...ask.period, compare: null } }, false)).current
