/**
 * THE one definition of profit, and the one place that adds things up.
 *
 *   profit = sales − refunds − channel fees − shipping − return labels − ads − product cost
 *
 * Everything in euro and without VAT. Sales and their costs stand on the day of the order; a refund on the day it was paid;
 * an ad on its own day; goods that came back into stock give their cost back on the day they went back.
 *
 * NOT KNOWN IS NEVER 0. A size without a cost has no profit. In a total it is left out as a whole (its sales, refunds, fees,
 * shipping and ads) and that amount is its own line, `notCounted`, so the lines still add up:
 *   sales − refunds − fees − shipping − returnLabels − ads − goods − notCounted = profit
 *   The paid label of a cancelled order stands in `shipping` (cancelled-labels.ts); the order itself counts nowhere.
 * The margin is the profit over the sales that are counted in it.
 *
 * `tally` adds up any grouping of the same book, so two tables of one page, and two pages, can never disagree.
 */
import { readAds, type AdsReading } from './ads.js'
import { frozenCostsOf, orderCosts, readCostBook, readGoodsBack, readReturnLabels, type GoodsBack, type How, type LineCosts } from './costs.js'
import type { SaleLine } from './definition.js'
import { dayOf, daysBetween, startOf, type Period, type Range } from './period.js'
import { cancelledLabelCosts, type CancelledLabelCost } from './cancelled-labels.js'
import { readProducts, type ProductInfo } from './products.js'
import { readRefunds, type RefundLine, type RefundReading } from './refunds.js'
import { readOrders, readSales, readingContext, type Reading } from './sales.js'

export interface NumbersFilter { channels: readonly string[]; markets: readonly string[]; brands?: readonly string[] }
export const NO_FILTER: NumbersFilter = { channels: [], markets: [] }

export interface Book {
  range: Range
  lines: SaleLine[]
  /** The costs of `lines`, same place. Empty when the book was read without money parts. */
  costs: LineCosts[]
  refunds: RefundLine[]
  unknownRefunds: RefundReading['unknown']
  back: GoodsBack[]
  /** Labels of the way back that we pay, and the parcels of swaps (costs.ts readReturnLabels), in euro. */
  /** Paid labels of cancelled orders: they count as shipping, on the day the label was made. */
  cancelledLabels?: CancelledLabelCost[]
  returnLabels?: Array<{ day: string; channel: string; market: string; country: string | null; sku: string; productId: string | null; eur: number; how: 'REAL' | 'ESTIMATE' }>
  ads: AdsReading
  products: Map<string, ProductInfo>
  withCosts: boolean
}

const NO_ADS: AdsReading = { lines: [], byProduct: [], amazonThrough: null, missingDays: [], leftOut: [], failed: [] }

/** How much of the range's last day counts: 1, or the part of the day until `to` for a day that is not over. */
function lastDayShare(range: Range, now: Date, timeZone: string): number {
  const start = startOf(range.lastDay, timeZone).getTime()
  const end = Math.min(range.to.getTime(), now.getTime())
  return Math.max(0, Math.min(1, (end - start) / 86_400_000))
}

/** Reads everything of some days once. `costs: false` reads only sales and refunds (Today, a person without the right for money). */
export async function readBook(range: Range, filter: NumbersFilter, opts: { ctx?: Reading; costs?: boolean; now?: Date } = {}): Promise<Book> {
  const ctx = opts.ctx ?? (await readingContext())
  const now = opts.now ?? new Date()
  const costs = opts.costs !== false
  const brands = filter.brands ?? []
  const [allLines, refundRead, costBook, backRows, labelRows, cancelledRows, ads] = await Promise.all([
    readSales(range, ctx, filter.channels),
    readRefunds(range, ctx, filter.channels),
    costs ? readCostBook(range, ctx) : null,
    costs ? readGoodsBack(range) : [],
    costs ? readReturnLabels(range) : [],
    costs ? cancelledLabelCosts(range, ctx) : [],
    costs ? readAds({ firstDay: range.firstDay, lastDay: range.lastDay, lastDayShare: lastDayShare(range, now, ctx.place.timeZone) }, ctx, filter, now) : NO_ADS,
  ])
  const backOrders = [...new Set([...backRows, ...labelRows].map((b) => b.orderId).filter((id): id is string => !!id))]
  const [products, ordersOfBack, frozenOfBack] = await Promise.all([
    readProducts([...allLines, ...refundRead.lines, ...backRows, ...labelRows, ...cancelledRows, ...ads.byProduct].map((x) => x.productId).filter((id): id is string => !!id)),
    readOrders(backOrders, ctx),
    frozenCostsOf([...new Set(backRows.flatMap((b) => b.leftWith ?? []))]),
  ])
  const orderOf = new Map(ordersOfBack.map((l) => [l.orderId, l]))
  const back = backRows.map((b): GoodsBack => {
    const order = b.orderId ? orderOf.get(b.orderId) : undefined
    const one = frozenOfBack.get(`${b.leftWith}|${b.productId}`) ?? products.get(b.productId)?.costCents ?? null
    return { returnId: b.returnId, day: dayOf(b.at, ctx.place.timeZone), channel: b.channel, market: order?.market ?? 'OTHER', country: order?.country ?? null, sku: b.sku, productId: b.productId, pieces: b.pieces, costEur: one === null ? null : Math.round(one * b.pieces) }
  })

  const returnLabels = labelRows.flatMap((l) => {
    const order = l.orderId ? orderOf.get(l.orderId) : undefined
    const day = dayOf(l.at, ctx.place.timeZone), perEuro = ctx.perEuro(l.currency, day)
    return perEuro ? [{ day, channel: l.channel, market: order?.market ?? 'OTHER', country: order?.country ?? null, sku: l.sku, productId: l.productId, eur: Math.round(l.cents / perEuro), how: l.how }] : []
  })

  const inMarket = (x: { market: string }) => !filter.markets.length || filter.markets.includes(x.market)
  const inBrand = (x: { productId: string | null }) => !brands.length || (!!x.productId && brands.includes(products.get(x.productId)?.brand ?? ''))
  const inFilter = (x: { market: string; productId: string | null }) => inMarket(x) && inBrand(x)

  // Fees and labels belong to the whole order: they are shared over its lines before a brand is picked out.
  const byOrder = new Map<string, SaleLine[]>()
  for (const l of allLines) { const key = l.orderId || `${l.channel}|${l.market}|${l.day}|${l.sku}`; const own = byOrder.get(key); if (own) own.push(l); else byOrder.set(key, [l]) }
  const lines: SaleLine[] = []
  const lineCosts: LineCosts[] = []
  for (const own of byOrder.values()) {
    const cost = costBook ? orderCosts(own, own[0].market, costBook, products, ctx.perEuro) : null
    own.forEach((l, i) => { if (inFilter(l)) { lines.push(l); if (cost) lineCosts.push(cost[i]) } })
  }
  return {
    range, lines, costs: lineCosts, refunds: refundRead.lines.filter(inFilter), unknownRefunds: refundRead.unknown,
    back: back.filter((b) => inFilter(b) && (!filter.channels.length || filter.channels.includes(b.channel))),
    cancelledLabels: cancelledRows.filter((l) => inFilter(l) && (!filter.channels.length || filter.channels.includes(l.channel))),
    returnLabels: returnLabels.filter((l) => inFilter(l) && (!filter.channels.length || filter.channels.includes(l.channel))),
    // The cost of an ad without a product cannot be given to a brand.
    ads: brands.length ? { ...ads, lines: [], byProduct: ads.byProduct.filter((p) => inBrand(p)) } : ads,
    products, withCosts: costs,
  }
}

/** The period and the days it is compared with, read side by side. */
export async function readPair(period: Period, filter: NumbersFilter, opts: { costs?: boolean; now?: Date } = {}): Promise<{ ctx: Reading; current: Book; before: Book | null }> {
  const ctx = await readingContext()
  const [current, before] = await Promise.all([readBook(period, filter, { ...opts, ctx }), period.compare ? readBook(period.compare, filter, { ...opts, ctx }) : null])
  return { ctx, current, before }
}

/** One part of the profit: how much, and how sure. */
export interface Part { eur: number; real: number; estimate: number }
export interface Totals {
  /** What buyers paid, with VAT. */
  paid: number
  vat: number
  /** Sales without VAT: "Sales" everywhere. */
  sales: number
  orders: number
  pieces: number
  refunds: number
  refundedOrders: number
  fees: Part
  shipping: Part
  /** Never mixed into shipping: it belongs to returns, not to sales. */
  returnLabels: Part
  ads: Part
  goods: Part
  /** What the sizes without a cost brought, before their cost: in no profit. */
  notCounted: number
  /** Sales of those sizes. */
  notCountedSales: number
  notCountedPieces: number
  /** null: nothing in here has a known cost, or a known rate for its money. */
  profit: number | null
  /** Percent of the counted sales; null without them. */
  margin: number | null
  /** Shown apart, in no sum. */
  apart: { noPrice: number; noRate: Array<{ currency: string; orders: number; paidCents: number }> }
}

class Cell {
  paid = 0; sales = 0; pieces = 0; refunds = 0; dayOrders = 0
  notCounted = 0; notCountedSales = 0; notCountedPieces = 0
  counted = false; uncounted = false
  fees: Part = { eur: 0, real: 0, estimate: 0 }
  shipping: Part = { eur: 0, real: 0, estimate: 0 }
  returnLabels: Part = { eur: 0, real: 0, estimate: 0 }
  ads: Part = { eur: 0, real: 0, estimate: 0 }
  goods: Part = { eur: 0, real: 0, estimate: 0 }
  orders = new Set<string>()
  refunded = new Set<string>()
  noPrice = new Set<string>()
  noRate = new Map<string, { orders: Set<string>; paidCents: number }>()
}
const put = (part: Part, eur: number, how: How | null) => { part.eur += eur; if (how === 'REAL') part.real += eur; else part.estimate += eur }

/** What a grouping can look at. Ads of a product have no day and no hour; an ad line without a product has neither SKU nor product. */
export interface Fact {
  kind: 'SALE' | 'REFUND' | 'BACK' | 'AD'
  day: string | null
  hour: number | null
  channel: string | null
  market: string | null
  country: string | null
  sku: string
  productId: string | null
  sentByAmazon: boolean | null
  line?: SaleLine
}

export const skuKey = (x: { productId: string | null; sku: string }) => x.productId ?? `sku:${x.sku}`

/** SKUs that sold in the book without a known cost: they are in no profit. */
export function withoutCost(book: Book): Set<string> {
  const out = new Set<string>()
  if (book.withCosts) book.lines.forEach((l, i) => { if (!l.apart && l.pieces > 0 && book.costs[i].goodsHow === 'NOT_KNOWN') out.add(skuKey(l)) })
  return out
}

/** The key of ads (Google, Meta, brand ads) that belong to no row of the grouping. */
export const NO_ROW = '~ads'

/**
 * Adds up the book in groups. `keyOf` gives the group of a fact, or null to leave it out. `ads`: "products" gives the ads of
 * a product to it and the rest to NO_ROW; "days" gives every ad to its day.
 */
export function tally(book: Book, keyOf: (fact: Fact) => string | null, ads: 'products' | 'days' = 'products'): Map<string, Totals> {
  const cells = new Map<string, Cell>()
  const cell = (key: string) => { let c = cells.get(key); if (!c) cells.set(key, (c = new Cell())); return c }
  const noCost = withoutCost(book)
  const at = (fact: Fact) => { const key = keyOf(fact); return key === null ? null : cell(key) }

  book.lines.forEach((l, i) => {
    const c = at({ kind: 'SALE', day: l.day, hour: l.hour, channel: l.channel, market: l.market, country: l.country, sku: l.sku, productId: l.productId, sentByAmazon: l.sentByAmazon, line: l })
    if (!c) return
    if (l.orderId) c.orders.add(l.orderId); else c.dayOrders += l.orders
    c.pieces += l.pieces
    if (l.apart === 'NO_PRICE') { c.noPrice.add(l.orderId); return }
    if (l.apart === 'NO_RATE') {
      const left = c.noRate.get(l.currency) ?? { orders: new Set<string>(), paidCents: 0 }
      left.orders.add(l.orderId || `${l.day}${l.sku}`); left.paidCents += l.paidCents ?? 0
      c.noRate.set(l.currency, left)
      return
    }
    c.paid += l.paidEur!; c.sales += l.netEur!
    if (!book.withCosts) return
    const cost = book.costs[i]
    put(c.fees, cost.feesEur, cost.feesHow); put(c.shipping, cost.shippingEur, cost.shippingHow === null ? 'REAL' : cost.shippingHow)
    if (noCost.has(skuKey(l))) { c.uncounted = true; c.notCounted += l.netEur! - cost.feesEur - cost.shippingEur; c.notCountedSales += l.netEur!; c.notCountedPieces += l.pieces }
    else { c.counted = true; put(c.goods, cost.goodsEur ?? 0, cost.goodsHow) }
  })
  for (const r of book.refunds) {
    const c = at({ kind: 'REFUND', day: r.day, hour: null, channel: r.channel, market: r.market, country: r.country, sku: r.sku, productId: r.productId, sentByAmazon: r.sentByAmazon })
    if (!c || r.netEur === null) continue
    c.refunds += r.netEur
    c.refunded.add(r.orderId ?? r.refundId)
    const feeBack = book.withCosts ? r.feeBackEur : 0
    if (feeBack) put(c.fees, -feeBack, 'REAL')
    if (noCost.has(skuKey(r))) { c.uncounted = true; c.notCounted -= r.netEur - feeBack } else c.counted = true
  }
  for (const b of book.back) {
    const c = at({ kind: 'BACK', day: b.day, hour: null, channel: b.channel, market: b.market, country: b.country, sku: b.sku, productId: b.productId, sentByAmazon: null })
    if (!c || b.costEur === null || noCost.has(skuKey(b))) continue
    c.counted = true
    put(c.goods, -b.costEur, 'REAL')
  }
  for (const l of book.cancelledLabels ?? []) {
    if (l.eur === null) continue
    const c = at({ kind: 'BACK', day: l.day, hour: null, channel: l.channel, market: l.market, country: l.country, sku: l.sku, productId: l.productId, sentByAmazon: false })
    if (!c) continue
    put(c.shipping, l.eur, l.how)
    if (noCost.has(skuKey(l))) { c.uncounted = true; c.notCounted -= l.eur } else c.counted = true
  }
  for (const l of book.returnLabels ?? []) {
    const c = at({ kind: 'BACK', day: l.day, hour: null, channel: l.channel, market: l.market, country: l.country, sku: l.sku, productId: l.productId, sentByAmazon: null })
    if (!c) continue
    put(c.returnLabels, l.eur, l.how)
    if (noCost.has(skuKey(l))) { c.uncounted = true; c.notCounted -= l.eur } else c.counted = true
  }
  if (book.withCosts) addAds(book, noCost, at, ads)
  return new Map([...cells].map(([key, c]) => [key, totalsOf(c, book.withCosts)]))
}

function addAds(book: Book, noCost: ReadonlySet<string>, at: (fact: Fact) => Cell | null, mode: 'products' | 'days') {
  const ofProducts = book.ads.byProduct
  const uncountedAds = ofProducts.filter((p) => noCost.has(p.productId)).reduce((s, p) => s + p.eur, 0)
  const base = { hour: null, country: null, sku: '', sentByAmazon: null } as const
  if (mode === 'days' && book.ads.lines.length) {
    // The ads of sizes without a cost have no day: they are taken out of the days by the size of each day's Amazon ads.
    const amazon = book.ads.lines.filter((l) => l.source === 'AMAZON').reduce((s, l) => s + l.eur, 0)
    let left = uncountedAds
    const last = book.ads.lines.filter((l) => l.source === 'AMAZON').at(-1)
    for (const l of book.ads.lines) {
      const c = at({ ...base, kind: 'AD', day: l.day, channel: channelOfAd(l.source), market: l.market, productId: null })
      const out = l.source !== 'AMAZON' || !amazon ? 0 : l === last ? left : Math.round((uncountedAds * l.eur) / amazon)
      left -= out
      if (!c) continue
      put(c.ads, l.eur, l.how); c.notCounted -= out; c.counted = true
    }
    return
  }
  for (const p of ofProducts) {
    const c = at({ ...base, kind: 'AD', day: null, channel: 'AMAZON', market: p.market, productId: p.productId, sku: book.products.get(p.productId)?.sku ?? '' })
    if (!c) continue
    put(c.ads, p.eur, 'REAL')
    if (noCost.has(p.productId)) { c.uncounted = true; c.notCounted -= p.eur } else c.counted = true
  }
  // What is left of each market's Amazon ads after its products, and every other source.
  const rest = new Map<string, number>()
  for (const p of ofProducts) rest.set(p.market, (rest.get(p.market) ?? 0) + p.eur)
  for (const l of book.ads.lines) {
    let eur = l.eur
    if (l.source === 'AMAZON' && l.market) { const taken = Math.min(eur, rest.get(l.market) ?? 0); rest.set(l.market, (rest.get(l.market) ?? 0) - taken); eur -= taken }
    if (!eur) continue
    const c = at({ ...base, kind: 'AD', day: null, channel: channelOfAd(l.source), market: l.market, productId: null })
    if (c) { put(c.ads, eur, l.how); c.counted = true }
  }
}
/** Google and Meta ads bring buyers to more than one place: they belong to no channel. */
const channelOfAd = (source: string) => (source === 'AMAZON' || source === 'EBAY' ? source : null)

function totalsOf(c: Cell, withCosts: boolean): Totals {
  // Nothing in here counted, and something in here is not known (no cost, or money without a rate): the profit is not known, never 0.
  const profit = !withCosts || (!c.counted && (c.uncounted || c.noRate.size > 0)) ? null : c.sales - c.refunds - c.fees.eur - c.shipping.eur - c.returnLabels.eur - c.ads.eur - c.goods.eur - c.notCounted
  const base = c.sales - c.notCountedSales
  return {
    paid: c.paid, vat: c.paid - c.sales, sales: c.sales, orders: c.orders.size + c.dayOrders, pieces: c.pieces, refunds: c.refunds, refundedOrders: c.refunded.size,
    fees: c.fees, shipping: c.shipping, returnLabels: c.returnLabels, ads: c.ads, goods: c.goods, notCounted: c.notCounted, notCountedSales: c.notCountedSales, notCountedPieces: c.notCountedPieces,
    profit, margin: profit === null || base <= 0 ? null : Math.round((profit / base) * 1000) / 10,
    apart: { noPrice: c.noPrice.size, noRate: [...c.noRate].map(([currency, x]) => ({ currency, orders: x.orders.size, paidCents: x.paidCents })) },
  }
}

/** "CHF": all of this was sold in money without an exchange rate, so its euros are not known (`sales` is 0 for the sums). Else null. */
export const noRateOf = (t: Pick<Totals, 'sales' | 'apart'>): string | null => (t.sales === 0 && t.apart.noRate.length ? t.apart.noRate.map((x) => x.currency).join(', ') : null)

export const EMPTY_TOTALS: Totals = totalsOf(new Cell(), false)
export const total = (book: Book): Totals => tally(book, () => 'all').get('all') ?? { ...EMPTY_TOTALS, profit: book.withCosts ? 0 : null }

/** Change in percent, one decimal; null when there is nothing to compare with. */
export const change = (now: number | null, before: number | null | undefined): number | null =>
  now === null || before === null || before === undefined || before === 0 ? (now === 0 && before === 0 ? 0 : null) : Math.round(((now - before) / Math.abs(before)) * 1000) / 10

export const spanDays = (range: Range) => daysBetween(range.firstDay, range.lastDay) + 1
