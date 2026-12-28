/**
 * What an order brought, down to the profit: the sums of Insights (services/numbers), for one order at a time. Nothing is
 * added up here by a rule of its own: each order is a small book of its lines, refunds and goods that came back, and
 * `total` of numbers.ts adds it up. Ads belong to no single order and are left out, and the page says so.
 *
 * In euro cents. Only for a person who may see money (viewer.seesMoney): the caller asks, this never runs for others. READ ONLY.
 */
import type { OrderMoney } from '@nexus/shared/orders'
import { frozenCostsOf, orderCosts, readCostBook, readGoodsBack, readReturnLabels, type LineCosts } from '../numbers/costs.js'
import type { SaleLine } from '../numbers/definition.js'
import { total, withoutCost, type Book } from '../numbers/numbers.js'
import { dayOf, rangeOfDays } from '../numbers/period.js'
import { readProducts } from '../numbers/products.js'
import { readRefunds } from '../numbers/refunds.js'
import { readOrders, readingContext } from '../numbers/sales.js'

const NO_ADS = { lines: [], byProduct: [], amazonThrough: null, missingDays: [], leftOut: [], failed: [] }
const groupBy = <T>(rows: readonly T[], key: (row: T) => string | null) => {
  const out = new Map<string, T[]>()
  for (const row of rows) { const k = key(row); if (k) out.set(k, [...(out.get(k) ?? []), row]) }
  return out
}

/** The money of these orders. An order without a price or a rate yet, and a cancelled one, has no entry. */
export async function ordersMoney(ids: readonly string[], now = new Date()): Promise<Map<string, OrderMoney>> {
  if (!ids.length) return new Map()
  const ctx = await readingContext()
  const ever = { from: new Date(0), to: new Date(now.getTime() + 60_000) }
  const [lines, refunds, costs, backRows, labels] = await Promise.all([readOrders(ids, ctx), readRefunds(ever, ctx, [], ids), readCostBook(ever, ctx, ids), readGoodsBack(ever, ids), readReturnLabels(ever, ids)])
  const [products, frozen] = await Promise.all([readProducts([...lines, ...refunds.lines, ...backRows].flatMap((x) => x.productId ?? [])), frozenCostsOf([...new Set(backRows.flatMap((b) => b.leftWith ?? []))])])
  const [linesOf, refundsOf, backOf, labelsOf] = [groupBy(lines, (l) => l.orderId), groupBy(refunds.lines, (r) => r.orderId), groupBy(backRows, (b) => b.orderId), groupBy(labels, (l) => l.orderId)]
  const today = dayOf(now, ctx.place.timeZone)
  const range = rangeOfDays(today, today, ctx.place.timeZone)
  const out = new Map<string, OrderMoney>()
  for (const [orderId, own] of linesOf) {
    if (own[0].status === 'CANCELLED' || own.every((l) => l.apart)) continue
    const lineCosts: LineCosts[] = orderCosts(own, own[0].market, costs, products, ctx.perEuro)
    const book: Book = {
      range, lines: own, costs: lineCosts, refunds: refundsOf.get(orderId) ?? [], unknownRefunds: [], ads: NO_ADS as Book['ads'], products, withCosts: true,
      back: (backOf.get(orderId) ?? []).map((b) => { const one = frozen.get(`${b.leftWith}|${b.productId}`) ?? products.get(b.productId)?.costCents ?? null; return { returnId: b.returnId, day: today, channel: b.channel, market: own[0].market, country: own[0].country, sku: b.sku, productId: b.productId, pieces: b.pieces, costEur: one === null ? null : Math.round(one * b.pieces) } }),
      returnLabels: (labelsOf.get(orderId) ?? []).flatMap((l) => { const perEuro = ctx.perEuro(l.currency, dayOf(l.at, ctx.place.timeZone)); return perEuro ? [{ day: today, channel: l.channel, market: own[0].market, country: own[0].country, sku: l.sku, productId: l.productId, eur: Math.round(l.cents / perEuro), how: l.how }] : [] }),
    }
    out.set(orderId, moneyOf(own, book, refunds.unknown.some((u) => u.orderId === orderId)))
  }
  return out
}

function moneyOf(lines: readonly SaleLine[], book: Book, refundUnknown: boolean): OrderMoney {
  const sum = total(book)
  const noCost = withoutCost(book)
  const paidBack = book.refunds.reduce((s, r) => s + (r.paidEur ?? 0), 0)
  const shippingHow = book.costs[0]?.shippingHow ?? null
  const missing = [...new Set(lines.filter((l) => noCost.has(l.productId ?? `sku:${l.sku}`)).map((l) => l.sku))]
  // One piece without a cost: the profit of the whole order is not known. A sum over the rest would look like a real one.
  const known = missing.length === 0 && shippingHow !== 'NOT_KNOWN' && !refundUnknown && !lines.some((l) => l.apart)
  return {
    paid: sum.paid, vat: sum.vat, vatPercent: lines.every((l) => l.vatPercent === lines[0].vatPercent) ? lines[0].vatPercent : null, sales: sum.sales, refunds: sum.refunds, paidBack, fees: sum.fees.eur, feesSure: sum.fees.estimate === 0, shipping: shippingHow === 'NOT_KNOWN' ? null : sum.shipping.eur, shippingSure: shippingHow === null || shippingHow === 'REAL',
    goods: missing.length ? null : sum.goods.eur, goodsSure: book.costs.every((c) => c.goodsHow === 'REAL'), returnLabels: sum.returnLabels.eur, profit: known ? sum.profit : null, margin: known ? sum.margin : null,
    why: [...(missing.length ? [`Nobody wrote the cost of ${missing.slice(0, 3).join(', ')}`] : []), ...(shippingHow === 'NOT_KNOWN' ? ['No label cost was ever stored'] : []), ...(refundUnknown ? ['Money went back, but nobody noted how much'] : [])],
    byAmazon: lines[0].sentByAmazon,
  }
}
