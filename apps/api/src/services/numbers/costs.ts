/**
 * What an order cost us, part by part. Each part says where it comes from. All in euro, without VAT, on the day of the order.
 *
 *   goods     the cost frozen when the goods left (`StockMovement.cogsCents`), whatever way they left (LEFT_REASONS): REAL. Else the
 *             present cost of the product: PRESENT, and said so. Else NOT_KNOWN: never 0. The profit of that line is then "Not known" too.
 *   fees      the channel's own money record of the order: REAL. Else the share this business really paid in the last 90
 *             days (per channel, market and FBA), else the channel's list price: ESTIMATE.
 *   shipping  the label of the parcel: REAL (ESTIMATE when the label shop only quoted it). No label cost yet: the average
 *             label of the last 90 days to that country: ESTIMATE. No label cost was ever stored: NOT_KNOWN, counted and
 *             named, and the profit is too high by it. An FBA parcel is in the fees. A parcel in the recycle bin costs nothing.
 *   return    labels of the way back that WE pay, and the parcel of a swap (`readReturnLabels`). A part of its own, on the day of
 *   labels    the label: it belongs to a return, never to the shipping of a sale.
 *
 * Goods that come back into stock give their cost back, on the day they went back (`readGoodsBack`). The piece that left for a
 * swap is the other way round: a minus, on the day its parcel was made.
 */
import { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { LABEL_STILL_PAID, NOBODY_KNOWS_YET } from '../fulfillment/label-still-paid.js'
import { WE_PAY_THE_LABEL } from '../returns/desk/label-payer.js'
import { labelIsTest, notForStock } from '../returns/return-facts.js'
import { share, type SaleLine } from './definition.js'
import { dayOf } from './period.js'
import type { ProductInfo } from './products.js'
import { COUNTS, orderedIn, SOLD_WHERE, type Reading, type Span } from './sales.js'

export type How = 'REAL' | 'PRESENT' | 'ESTIMATE' | 'NOT_KNOWN'
export interface LineCosts {
  goodsEur: number | null
  goodsHow: How
  feesEur: number
  feesHow: How
  shippingEur: number
  /** null: nothing to ship for us (Amazon sends it). */
  shippingHow: How | null
}

/** List prices of the channels, for a business without any money record yet. */
const LIST_FEES: Record<string, { share: number; perOrderCents: number }> = {
  AMAZON: { share: 0.15, perOrderCents: 0 }, EBAY: { share: 0.12, perOrderCents: 0 }, ETSY: { share: 0.065, perOrderCents: 0 },
  SHOPIFY: { share: 0.029, perOrderCents: 30 }, WOOCOMMERCE: { share: 0.029, perOrderCents: 30 }, MANUAL: { share: 0, perOrderCents: 0 },
}
/**
 * The two ways a sold piece leaves the stock: at once (eBay), or out of the hold of its order when it is shipped (Shopify, Etsy,
 * Amazon by us, an own order). One order can have both for one product: its cost is the sum. pool-demand.ts counts the same two.
 */
const LEFT_REASONS = ['ORDER_PLACED', 'RESERVATION_CONSUMED'] as const
const LEFT = Prisma.raw(LEFT_REASONS.map((reason) => `'${reason}'`).join(', '))
/** Below this many orders a measured share says too little. */
const MIN_ORDERS = 5
const DAY = 86_400_000

const FEES = Prisma.sql`(ABS(f."amazonFee") + ABS(f."fbaFee") + ABS(f."paymentServicesFee") + ABS(f."ebayFee") + ABS(f."paypalFee") + ABS(f."otherFees"))`
/** A parcel that is there: a draft in the recycle bin made the real label price of its order "missing" until 25 December 2026. */
const PARCEL = Prisma.sql`s."cancelledAt" IS NULL AND s."deletedAt" IS NULL AND s.status::text <> 'CANCELLED'`
/** A label that was paid and nobody took back when the shop paid its order back whole: the shipping of that sale (cancelled-labels.ts holds those of orders that are no sale). */
const STILL_PAID = Prisma.sql`(o.status = 'CANCELLED' AND s."deletedAt" IS NULL AND s.status::text = 'CANCELLED' AND s."heldReason" LIKE ${`${LABEL_STILL_PAID}%`})`
/** The day the label of a parcel was made. */
const LABEL_DAY = Prisma.sql`COALESCE(s."labelPrintedAt", s."shippedAt", s."createdAt")`
const FBA = Prisma.sql`COALESCE(o."fulfillmentMethod" IN ('FBA', 'AFN'), false)`
const COUNTRY = Prisma.sql`UPPER(COALESCE(o."shippingAddress"->>'countryCode', o."shippingAddress"->>'CountryCode', o."shippingAddress"->>'country_code', o."shippingAddress"->>'country', o.marketplace, ''))`

export interface CostBook {
  /** Cost of one piece when it left, per order and product. */
  frozen: Map<string, number>
  fees: Map<string, { cents: number; currency: string }>
  labels: Map<string, { eur: number | null; missing: boolean; quoted: boolean }>
  feeShare: (channel: string, marketplace: string, fba: boolean) => { share: number; perOrderCents: number; measured: boolean }
  /** The average label to a country, or to anywhere; null = no label cost was ever stored. */
  usualLabel: (country: string | null) => number | null
}

/** `orderIds`: the costs of these orders only, whenever they were bought (Orders). The usual shares stay those of the 90 days before `span.to`. */
export async function readCostBook(span: Span, ctx: Reading, orderIds?: readonly string[]): Promise<CostBook> {
  const these = orderIds ? Prisma.sql`o.id = ANY(${[...orderIds]}::text[])` : orderedIn(span)
  const last90: Span = { from: new Date(Math.min(span.to.getTime(), Date.now()) - 90 * DAY), to: span.to }
  const [frozen, fees, labels, shares, usual] = await Promise.all([
    prisma.$queryRaw<Array<{ orderId: string; productId: string; pieces: number; cents: number }>>`
      SELECT m."orderId", m."productId", SUM(-m.change)::int AS pieces, SUM(m."cogsCents")::float8 AS cents
        FROM "StockMovement" m JOIN "Order" o ON o.id = m."orderId"
       WHERE m.reason IN (${LEFT}) AND m.change < 0 AND m."cogsCents" > 0 AND ${these}
       GROUP BY 1, 2`,
    prisma.$queryRaw<Array<{ orderId: string; cents: number; currency: string }>>`
      SELECT f."orderId", ROUND(SUM(${FEES}) * 100)::float8 AS cents, MAX(f."currencyCode") AS currency
        FROM "FinancialTransaction" f JOIN "Order" o ON o.id = f."orderId"
       WHERE f."transactionType" = 'Order' AND ${these}
       GROUP BY 1 HAVING SUM(${FEES}) > 0`,
    prisma.$queryRaw<Array<{ orderId: string; day: Date; cents: number | null; currency: string; missing: boolean; quoted: boolean }>>`
      SELECT s."orderId", MIN(COALESCE(s."shippedAt", s."createdAt")) AS day, SUM(s."costCents")::float8 AS cents, COALESCE(MAX(s."currencyCode"), 'EUR') AS currency,
             BOOL_OR(s."costCents" IS NULL) AS missing, BOOL_OR(COALESCE(s."costSource", '') = 'SENDCLOUD_ESTIMATE' OR COALESCE(s."heldReason", '') LIKE ${`${LABEL_STILL_PAID}%${NOBODY_KNOWS_YET}%`}) AS quoted
        FROM "Shipment" s JOIN "Order" o ON o.id = s."orderId"
       WHERE ((${PARCEL}) OR ${STILL_PAID}) AND ${these}
       GROUP BY 1`,
    prisma.$queryRaw<Array<{ channel: string; marketplace: string; fba: boolean; orders: number; fees: number; paid: number }>>`
      SELECT x.channel, x.marketplace, x.fba, COUNT(*)::int AS orders, SUM(x.fees)::float8 AS fees, SUM(x.paid)::float8 AS paid FROM (
        SELECT o.id, o.channel::text AS channel, COALESCE(o.marketplace, 'GLOBAL') AS marketplace, ${FBA} AS fba, o."totalPrice" AS paid, SUM(${FEES}) AS fees
          FROM "FinancialTransaction" f JOIN "Order" o ON o.id = f."orderId"
         WHERE f."transactionType" = 'Order' AND ${COUNTS} AND o."totalPrice" > 0 AND ${orderedIn(last90)}
         GROUP BY o.id HAVING SUM(${FEES}) > 0
      ) x GROUP BY 1, 2, 3`,
    prisma.$queryRaw<Array<{ country: string; parcels: number; cents: number }>>`
      SELECT ${COUNTRY} AS country, COUNT(DISTINCT o.id)::int AS parcels, SUM(s."costCents")::float8 AS cents
        FROM "Shipment" s JOIN "Order" o ON o.id = s."orderId"
       WHERE ${PARCEL} AND s."costCents" > 0 AND COALESCE(s."currencyCode", 'EUR') = 'EUR' AND ${orderedIn(last90)}
       GROUP BY 1`,
  ])

  const sum = new Map<string, { orders: number; fees: number; paid: number }>()
  const add = (key: string, r: { orders: number; fees: number; paid: number }) => {
    const s = sum.get(key) ?? { orders: 0, fees: 0, paid: 0 }
    sum.set(key, { orders: s.orders + r.orders, fees: s.fees + r.fees, paid: s.paid + r.paid })
  }
  for (const r of shares) { add(`${r.channel}|${r.marketplace}|${r.fba}`, r); add(`${r.channel}|*|${r.fba}`, r) }
  const all = usual.reduce((s, r) => ({ parcels: s.parcels + r.parcels, cents: s.cents + r.cents }), { parcels: 0, cents: 0 })
  const byCountry = new Map(usual.filter((r) => r.parcels >= MIN_ORDERS).map((r) => [r.country === 'GB' ? 'UK' : r.country, Math.round(r.cents / r.parcels)]))
  const usualLabel = (country: string | null) => (country ? byCountry.get(country) : undefined) ?? (all.parcels ? Math.round(all.cents / all.parcels) : null)
  return {
    frozen: new Map(frozen.filter((r) => r.pieces > 0).map((r) => [`${r.orderId}|${r.productId}`, r.cents / r.pieces])),
    fees: new Map(fees.map((r) => [r.orderId, { cents: r.cents, currency: r.currency }])),
    labels: new Map(labels.map((r) => {
      const perEuro = ctx.perEuro(r.currency, dayOf(r.day, ctx.place.timeZone))
      return [r.orderId, { eur: r.cents !== null && perEuro ? Math.round(r.cents / perEuro) : null, missing: r.missing || !perEuro, quoted: r.quoted }]
    })),
    feeShare(channel, marketplace, fba) {
      const own = sum.get(`${channel}|${marketplace}|${fba}`)
      const hit = own && own.orders >= MIN_ORDERS ? own : sum.get(`${channel}|*|${fba}`)
      if (hit && hit.orders >= MIN_ORDERS && hit.paid > 0) return { share: hit.fees / hit.paid, perOrderCents: 0, measured: true }
      return { ...(LIST_FEES[channel] ?? { share: 0.1, perOrderCents: 0 }), measured: false }
    },
    usualLabel,
  }
}

/** The costs of the lines of one order, shared by value (fees, shipping). Pure. */
export function orderCosts(lines: readonly SaleLine[], marketplace: string, book: CostBook, products: ReadonlyMap<string, Pick<ProductInfo, 'costCents'>>, perEuro: (currency: string, day: string) => number | null): LineCosts[] {
  const first = lines[0]
  const known = first.source === 'ORDER'
  const weights = lines.map((l) => l.paidCents ?? l.pieces)
  const paidCents = lines.reduce((s, l) => s + (l.paidCents ?? 0), 0)
  const euro = (cents: number, currency: string) => { const rate = perEuro(currency, first.day); return rate ? Math.round(cents / rate) : null }

  const record = known ? book.fees.get(first.orderId) : undefined
  const realFees = record ? euro(record.cents, record.currency) : null
  const guess = book.feeShare(first.channel, marketplace, first.sentByAmazon)
  const fees = share(realFees ?? euro(paidCents * guess.share + guess.perOrderCents * (known ? 1 : first.orders), first.currency) ?? 0, weights)

  const label = known ? book.labels.get(first.orderId) : undefined
  const usual = book.usualLabel(first.country)
  let shipping = 0
  let shippingHow: How | null = null
  if (known && !first.sentByAmazon) {
    if (label && !label.missing) { shipping = label.eur ?? 0; shippingHow = label.quoted ? 'ESTIMATE' : 'REAL' }
    else { shipping = usual ?? 0; shippingHow = usual === null ? 'NOT_KNOWN' : 'ESTIMATE' }
  } else if (!known) shippingHow = 'NOT_KNOWN'
  const ship = share(shipping, weights)

  return lines.map((l, i): LineCosts => {
    const frozen = l.productId ? book.frozen.get(`${l.orderId}|${l.productId}`) : undefined
    const present = l.productId ? products.get(l.productId)?.costCents ?? null : null
    const one = frozen ?? present
    return {
      goodsEur: one === null ? null : Math.round(one * l.pieces), goodsHow: frozen !== undefined ? 'REAL' : present !== null ? 'PRESENT' : 'NOT_KNOWN',
      feesEur: fees[i], feesHow: realFees !== null ? 'REAL' : 'ESTIMATE', shippingEur: ship[i], shippingHow,
    }
  })
}

export interface GoodsBack { returnId: string; day: string; channel: string; market: string; country: string | null; sku: string; productId: string; pieces: number; costEur: number | null }

/**
 * Pieces that went back into stock and can be sold again. Ours: graded and put back (the rule of Returns). Amazon's: it
 * says "SELLABLE" for the piece it took back. `leftWith` = the order the piece left with, where its cost was kept: for the piece of
 * a swap that is the order of its own parcel. Pieces of an order that is no sale give nothing back: their cost was never counted.
 */
export async function readGoodsBack(span: Span, orderIds?: readonly string[]): Promise<Array<{ returnId: string; orderId: string | null; leftWith: string | null; at: Date; channel: string; sku: string; productId: string; pieces: number }>> {
  const rows = await prisma.return.findMany({
    where: { ...(orderIds ? { orderId: { in: [...orderIds] } } : {}), AND: [{ OR: [{ orderId: null }, { order: { deletedAt: null, ...SOLD_WHERE } }] }], OR: [{ isFbaReturn: false, restockedAt: { gte: span.from, lt: span.to } }, { isFbaReturn: true, channelDisposition: 'SELLABLE', receivedAt: { gte: span.from, lt: span.to } }] },
    select: { id: true, orderId: true, channel: true, isFbaReturn: true, restockedAt: true, receivedAt: true, items: { select: { sku: true, productId: true, quantity: true, conditionGrade: true, disposition: true } } },
  })
  const swaps = await prisma.returnSwap.findMany({ where: { sentAt: { gte: span.from, lt: span.to }, ...(orderIds ? { return: { orderId: { in: [...orderIds] } } } : {}) }, select: { returnId: true, sentAt: true, toSku: true, toProductId: true, quantity: true, newOrderId: true, return: { select: { orderId: true, channel: true } } } })
  return [
    ...rows.flatMap((r) => r.items.filter((i) => i.productId && (r.isFbaReturn || notForStock(i) === null))
      .map((i) => ({ returnId: r.id, orderId: r.orderId, leftWith: r.orderId, at: (r.isFbaReturn ? r.receivedAt : r.restockedAt)!, channel: r.channel, sku: i.sku, productId: i.productId!, pieces: i.quantity }))),
    ...swaps.map((s) => ({ returnId: s.returnId, orderId: s.return.orderId, leftWith: s.newOrderId, at: s.sentAt!, channel: s.return.channel, sku: s.toSku, productId: s.toProductId, pieces: -s.quantity })),
  ]
}

/** The cost of one piece when these orders were sent, for goods that come back from older orders. */
export async function frozenCostsOf(orderIds: readonly string[]): Promise<Map<string, number>> {
  if (!orderIds.length) return new Map()
  const rows = await prisma.stockMovement.groupBy({ by: ['orderId', 'productId'], where: { orderId: { in: [...orderIds] }, reason: { in: [...LEFT_REASONS] }, change: { lt: 0 }, cogsCents: { gt: 0 } }, _sum: { change: true, cogsCents: true } })
  return new Map(rows.map((r) => [`${r.orderId}|${r.productId}`, (r._sum.cogsCents ?? 0) / Math.max(1, -(r._sum.change ?? 0))]))
}

export interface ReturnLabel { returnId: string; orderId: string | null; at: Date; channel: string; sku: string; productId: string | null; /** Cents in its own money. */ cents: number; currency: string; how: 'REAL' | 'ESTIMATE' }

/**
 * What returns cost us in labels: the way back, when we pay it, and the parcel with the other size of a swap. Its order is no sale
 * (`COUNTS` leaves it out), so without this its label would be counted nowhere. On the day the label was made, shared over the
 * pieces of the return. Asked by its price: while a label is being bought the return has a date already and no price yet. The row
 * "The rest of the money" of a refund never has a label.
 */
export async function readReturnLabels(span: Span, orderIds?: readonly string[]): Promise<ReturnLabel[]> {
  const ofOrders = orderIds ? { orderId: { in: [...orderIds] } } : {}
  const pieces = { select: { sku: true, productId: true, quantity: true }, orderBy: { id: 'asc' } } as const
  const wide = { gte: span.from, lt: span.to }
  const [back, parcels] = await Promise.all([
    prisma.return.findMany({
      where: {
        ...ofOrders, labelCostCents: { gt: 0 }, AND: [
          WE_PAY_THE_LABEL,
          { OR: [{ returnLabelGeneratedAt: wide }, { returnLabelGeneratedAt: null, authorizedAt: wide }, { returnLabelGeneratedAt: null, authorizedAt: null, createdAt: wide }] },
        ],
      },
      select: { id: true, orderId: true, channel: true, labelCostCents: true, returnLabelIsTest: true, returnTrackingNumber: true, returnLabelGeneratedAt: true, authorizedAt: true, createdAt: true, items: pieces },
    }),
    prisma.$queryRaw<Array<{ returnId: string; at: Date; cents: number; currency: string; quoted: boolean }>>`
      SELECT o."replacesReturnId" AS "returnId", ${LABEL_DAY} AS at, s."costCents"::float8 AS cents, COALESCE(s."currencyCode", 'EUR') AS currency, COALESCE(s."costSource", '') = 'SENDCLOUD_ESTIMATE' AS quoted
        FROM "Shipment" s JOIN "Order" o ON o.id = s."orderId"
       WHERE o."replacesReturnId" IS NOT NULL AND ${PARCEL} AND s."costCents" > 0 AND ${LABEL_DAY} >= ${span.from} AND ${LABEL_DAY} < ${span.to}`,
  ])
  const swapped = parcels.length ? await prisma.return.findMany({ where: { ...ofOrders, id: { in: [...new Set(parcels.map((p) => p.returnId))] } }, select: { id: true, orderId: true, channel: true, items: pieces } }) : []
  const returnOf = new Map(swapped.map((r) => [r.id, r]))
  const over = (ret: { id: string; orderId: string | null; channel: string; items: Array<{ sku: string; productId: string | null; quantity: number }> }, label: Pick<ReturnLabel, 'at' | 'cents' | 'currency' | 'how'>): ReturnLabel[] => {
    const items = ret.items.length ? ret.items : [{ sku: '', productId: null, quantity: 1 }]
    const parts = share(label.cents, items.map((i) => i.quantity))
    return items.map((i, n) => ({ ...label, returnId: ret.id, orderId: ret.orderId, channel: ret.channel, sku: i.sku, productId: i.productId, cents: parts[n] })).filter((l) => l.cents > 0)
  }
  return [
    ...back.filter((r) => !labelIsTest(r)).flatMap((r) => over(r, { at: r.returnLabelGeneratedAt ?? r.authorizedAt ?? r.createdAt, cents: r.labelCostCents!, currency: 'EUR', how: 'REAL' })),
    ...parcels.flatMap((p) => { const ret = returnOf.get(p.returnId); return ret ? over(ret, { at: p.at, cents: p.cents, currency: p.currency, how: p.quoted ? 'ESTIMATE' : 'REAL' }) : [] }),
  ]
}
