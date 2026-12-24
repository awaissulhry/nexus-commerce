/**
 * THE one definition of sales in Nexus. Insights, Today, the daily brief and Claude's tools all read it.
 *
 * WHICH ORDERS COUNT: every order that is not cancelled and not in the recycle bin, on the day the buyer ordered, in the
 * time zone of the business. Not paid yet, not sent yet, sent back or refunded: it still is a sale. Money that goes back
 * is a refund, on the day it was paid back (refunds.ts). FBA and our own shipping count the same.
 *
 * WHAT A SALE IS WORTH: what the buyer paid for the whole order, with shipping and after discounts (`Order.totalPrice`),
 * else the sum of its lines. "Sales" is that amount WITHOUT VAT. The amount is shared over the lines by their value, to
 * the cent, so the rows of every table add up to its total.
 *
 * WHAT IS SHOWN APART, NEVER ADDED: an order without a price yet (Amazon holds it back for a while), and an order in a
 * currency without any stored rate. Both count as orders and pieces, and are named with their number.
 */
import { areaOf, isEu, vatPercentOn, type VatRates } from './vat.js'

export interface OrderInput {
  orderId: string
  orderNo: string
  channel: string
  /** As stored: IT, DE, UK, or EBAY-GLOBAL / GLOBAL / null where the channel names no country. */
  marketplace: string | null
  status: string
  currency: string
  day: string
  hour: number
  totalCents: number
  sentByAmazon: boolean
  company: boolean
  vatId: string | null
  country: string | null
  postalCode: string | null
  city: string | null
  /** The VAT of this order in the channel's own money record, with the price it belongs to. */
  channelVat: { vatCents: number; netCents: number } | null
  lines: Array<{ lineId: string | null; sku: string; productId: string | null; pieces: number; priceCents: number; typedVatPercent: number | null }>
}

/** Where the VAT of a sale goes. */
export type VatPlace = 'HOME' | 'EU' | 'COMPANY' | 'UK' | 'OUTSIDE' | 'NO_COUNTRY'
/** Who said the VAT rate. ESTIMATE: nobody did; the usual rate of the country stands in until a person sets it. */
export type VatFrom = 'CHANNEL' | 'LINE' | 'SET' | 'MARKET' | 'COMPANY' | 'OUTSIDE' | 'ESTIMATE'

export interface SaleLine {
  source: 'ORDER' | 'DAY_TOTAL'
  orderId: string
  orderNo: string
  lineId: string | null
  day: string
  /** 0 to 23; -1 for a day total, which has no hour. */
  hour: number
  channel: string
  /** IT, DE, UK …: the marketplace, or the buyer's country where the channel names none. OTHER when neither is known. */
  market: string
  country: string | null
  area: string | null
  sentByAmazon: boolean
  status: string
  sku: string
  productId: string | null
  pieces: number
  currency: string
  /** What the buyer paid, in the order's own currency. null: no price yet. */
  paidCents: number | null
  /** Without VAT, in the order's own currency. */
  netCents: number | null
  /** The same in euro. null: no price yet, or no rate for the currency. */
  paidEur: number | null
  netEur: number | null
  /** VAT share of what was paid: 22 % VAT = 0.1803. */
  vatShare: number
  vatPercent: number | null
  vatPlace: VatPlace
  vatFrom: VatFrom
  /** Orders behind a day total; an order's own lines are counted by their order id. */
  orders: number
  /** Why the line is in no sum. */
  apart: 'NO_PRICE' | 'NO_RATE' | null
}

/** Share whole cents by weight, to the last cent: the parts always add up to the total. */
export function share(total: number, weights: readonly number[]): number[] {
  if (!weights.length) return []
  const sum = weights.reduce((a, b) => a + b, 0)
  const by = sum > 0 ? weights : weights.map(() => 1)
  const all = sum > 0 ? sum : weights.length
  const exact = by.map((w) => (total * w) / all)
  const parts = exact.map(Math.floor)
  let left = total - parts.reduce((a, b) => a + b, 0)
  for (const [i] of exact.map((x, i) => [i, x - Math.floor(x)] as const).sort((a, b) => b[1] - a[1] || a[0] - b[0])) {
    if (left <= 0) break
    parts[i] += 1
    left -= 1
  }
  return parts
}

/**
 * The value of each line. `OrderItem.price` is the price of one piece, but eBay's lines hold the price of the whole line
 * (its lineItemCost is already times the quantity). The reading that fits the order's total is the right one.
 */
export function lineValues(channel: string, totalCents: number, lines: ReadonlyArray<{ pieces: number; priceCents: number }>): number[] {
  const each = lines.map((l) => l.priceCents * l.pieces)
  const whole = lines.map((l) => l.priceCents)
  const sum = (v: number[]) => v.reduce((a, b) => a + b, 0)
  if (totalCents <= 0) return channel === 'EBAY' ? whole : each
  return Math.abs(sum(whole) - totalCents) < Math.abs(sum(each) - totalCents) ? whole : each
}

export const marketOf = (marketplace: string | null, country: string | null): string => {
  const code = (marketplace ?? '').toUpperCase()
  if (/^[A-Z]{2}$/.test(code)) return code === 'GB' ? 'UK' : code
  return country ?? 'OTHER'
}

export interface SalesContext {
  rates: VatRates
  home: string
  /** Units of the currency that one euro buys on that day; null = no rate is stored. */
  perEuro: (currency: string, day: string) => number | null
  /** True when Amazon's records of this business hold the VAT apart: then "VAT 0" in a record means 0, not "not said". */
  channelSplitsVat: boolean
}

interface Vat { share: number; percent: number | null; place: VatPlace; from: VatFrom }
const shareOf = (percent: number) => percent / (100 + percent)

/** The VAT of one line: the channel's own record, else the rate typed on the line, else the rate of the country and day. */
export function vatOf(order: Pick<OrderInput, 'day' | 'company' | 'vatId' | 'channelVat'> & { country: string | null; area: string | null }, typedPercent: number | null, ctx: Pick<SalesContext, 'rates' | 'home' | 'channelSplitsVat'>): Vat {
  const { country, area } = order
  const euCompany = order.company && !!order.vatId && !!country && country !== ctx.home
  const place: VatPlace = !country ? 'NO_COUNTRY' : area ? 'OUTSIDE' : country === ctx.home ? 'HOME' : country === 'UK' ? 'UK' : isEu(country) ? (euCompany ? 'COMPANY' : 'EU') : 'OUTSIDE'
  const rate = country ? vatPercentOn(ctx.rates, country, area, order.day) : null
  const said = order.channelVat
  if (said && (said.vatCents > 0 || ctx.channelSplitsVat) && said.netCents > 0) {
    const percent = Math.round((said.vatCents / said.netCents) * 1000) / 10
    // The record is rounded to cents: 21.98 % is the country's 22 %.
    const near = [typedPercent, rate?.percent, rate?.usualPercent].find((p): p is number => p != null && Math.abs(p - percent) < 0.3)
    return { share: said.vatCents / (said.vatCents + said.netCents), percent: near ?? percent, place: said.vatCents === 0 && order.company && place === 'EU' ? 'COMPANY' : place, from: 'CHANNEL' }
  }
  // The rate typed on a line is an Italian one: it says nothing about a parcel to another country.
  if (typedPercent != null && country === 'IT' && !area) return { share: shareOf(typedPercent), percent: typedPercent, place, from: 'LINE' }
  if (place === 'COMPANY') return { share: 0, percent: 0, place, from: 'COMPANY' }
  if (rate?.percent != null) return { share: shareOf(rate.percent), percent: rate.percent, place, from: rate.from! }
  // No country at all: the rate at home stands in, the stored one or the usual one. Never 0.
  const home = vatPercentOn(ctx.rates, ctx.home, null, order.day)
  const usual = rate?.usualPercent ?? home.percent ?? home.usualPercent ?? 0
  return { share: shareOf(usual), percent: null, place, from: 'ESTIMATE' }
}

/** The lines of one order that counts. The caller leaves cancelled and deleted orders out. */
export function saleLines(order: OrderInput, ctx: SalesContext): SaleLine[] {
  const code = (order.marketplace ?? '').toUpperCase()
  // Amazon can keep the address back: then the market says the country.
  const country = order.country ?? (/^[A-Z]{2}$/.test(code) ? (code === 'GB' ? 'UK' : code) : null)
  const area = areaOf(country, order.postalCode, order.city)
  const lines = order.lines.length ? order.lines : [{ lineId: null, sku: '', productId: null, pieces: 0, priceCents: 0, typedVatPercent: null }]
  const values = lineValues(order.channel, order.totalCents, lines)
  const priced = order.totalCents > 0 || (lines.every((l) => l.priceCents > 0) && order.lines.length > 0)
  const paid = priced ? share(order.totalCents > 0 ? order.totalCents : values.reduce((a, b) => a + b, 0), values) : null
  const perEuro = order.currency === 'EUR' ? 1 : ctx.perEuro(order.currency, order.day)
  const vats = lines.map((line) => vatOf({ ...order, country, area }, line.typedVatPercent, ctx))
  // The VAT is worked out and rounded once for the order (per rate), as on its invoice, and then shared over the lines.
  const parts = (of: (paidCents: number, vatShare: number) => number): number[] => {
    const out = lines.map(() => 0)
    for (const rate of new Set(vats.map((v) => v.share))) {
      const own = lines.map((_, i) => i).filter((i) => vats[i].share === rate)
      const weights = own.map((i) => paid![i])
      share(Math.round(of(weights.reduce((a, b) => a + b, 0), rate)), weights).forEach((cents, n) => { out[own[n]] = cents })
    }
    return out
  }
  const net = paid && parts((cents, vatShare) => cents * (1 - vatShare))
  const paidEur = paid && perEuro ? parts((cents) => cents / perEuro) : null
  const netEur = paid && perEuro ? parts((cents, vatShare) => (cents * (1 - vatShare)) / perEuro) : null
  return lines.map((line, i): SaleLine => ({
    source: 'ORDER', orderId: order.orderId, orderNo: order.orderNo, lineId: line.lineId, day: order.day, hour: order.hour,
    channel: order.channel, market: marketOf(order.marketplace, country), country, area, sentByAmazon: order.sentByAmazon, status: order.status,
    sku: line.sku, productId: line.productId, pieces: line.pieces, currency: order.currency,
    paidCents: paid ? paid[i] : null, netCents: net ? net[i] : null, paidEur: paidEur ? paidEur[i] : null, netEur: netEur ? netEur[i] : null,
    vatShare: vats[i].share, vatPercent: vats[i].percent, vatPlace: vats[i].place, vatFrom: vats[i].from, orders: 0,
    apart: !paid ? 'NO_PRICE' : !perEuro ? 'NO_RATE' : null,
  }))
}
