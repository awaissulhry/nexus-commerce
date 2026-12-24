/**
 * Reads the orders of some days and turns them into sale lines (definition.ts). One query for any number of products.
 *
 * Days from before the first order Nexus holds of a channel and market come from the channel's own day totals
 * (`DailySalesAggregate`), so that a comparison with last year works. Such a line knows pieces and money per SKU, but no
 * order, no hour and no cost.
 */
import { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { shipToOf, type ShipToSource } from '../orders/ship-to.js'
import { marketOf, saleLines, vatOf, type OrderInput, type SaleLine, type SalesContext } from './definition.js'
import { businessPlace, startOf, type BusinessPlace } from './period.js'
import { readVatRates } from './vat.js'

export interface Span { from: Date; to: Date }

/** Every raw read of orders uses this filter; the comment in definition.ts says why. `o` is the order. */
export const COUNTS = Prisma.sql`o."deletedAt" IS NULL AND o.status <> 'CANCELLED' AND o."replacesReturnId" IS NULL`
/** The day the buyer ordered; the read day only for old rows without one. */
export const orderedIn = (span: Span) => Prisma.sql`((o."purchaseDate" >= ${span.from} AND o."purchaseDate" < ${span.to}) OR (o."purchaseDate" IS NULL AND o."createdAt" >= ${span.from} AND o."createdAt" < ${span.to}))`

/** The address fields keep the names of the columns, so the row itself is what `shipToOf` reads. */
interface Row extends Pick<ShipToSource, 'shippingAddress' | 'shippingAddressOverride'> {
  orderId: string; orderNo: string; channel: string; marketplace: string | null; status: string; currency: string; day: string; hour: number
  total: number; method: string | null; kind: string | null; vatId: string | null; vatCents: number | null; netCents: number | null
  lineId: string | null; sku: string | null; productId: string | null; pieces: number | null; price: number | null; typedVat: number | null; lineCents: number | null; discount: number | null
}

/** An amount as a channel writes it. */
const AMOUNT = '^[0-9]+([.][0-9]+)?$'

async function orderRows(where: Prisma.Sql, timeZone: string): Promise<OrderInput[]> {
  const local = Prisma.sql`(COALESCE(o."purchaseDate", o."createdAt") AT TIME ZONE 'UTC' AT TIME ZONE ${timeZone})`
  const rows = await prisma.$queryRaw<Row[]>`
    SELECT o.id AS "orderId", o."channelOrderId" AS "orderNo", o.channel::text AS channel, o.marketplace, o.status::text AS status,
           COALESCE(o."currencyCode", 'EUR') AS currency, to_char(${local}, 'YYYY-MM-DD') AS day, EXTRACT(HOUR FROM ${local})::int AS hour,
           ROUND(o."totalPrice" * 100)::float8 AS total, o."fulfillmentMethod" AS method, o."fiscalKind" AS kind, o."partitaIva" AS "vatId",
           o."shippingAddress", o."shippingAddressOverride", vat."vatCents", vat."netCents",
           i.id AS "lineId", i.sku, i."productId", i.quantity AS pieces, ROUND(i.price * 100)::float8 AS price, i."itVatRatePct"::float8 AS "typedVat",
           CASE WHEN o.channel = 'AMAZON' AND i."amazonMetadata"->'ItemPrice'->>'Amount' ~ ${AMOUNT} THEN ROUND((i."amazonMetadata"->'ItemPrice'->>'Amount')::numeric * 100)::float8 END AS "lineCents",
           CASE WHEN o.channel = 'AMAZON' AND i."amazonMetadata"->'PromotionDiscount'->>'Amount' ~ ${AMOUNT} THEN ROUND((i."amazonMetadata"->'PromotionDiscount'->>'Amount')::numeric * 100)::float8
                WHEN o.channel = 'EBAY' AND i."ebayMetadata"->>'discountAmount' ~ ${AMOUNT} THEN ROUND((i."ebayMetadata"->>'discountAmount')::numeric * 100)::float8 END AS discount
      FROM "Order" o
      LEFT JOIN "OrderItem" i ON i."orderId" = o.id
      LEFT JOIN LATERAL (
        SELECT ROUND(SUM((f."amazonMetadata"->>'tax')::numeric) * 100)::float8 AS "vatCents", ROUND(SUM((f."amazonMetadata"->>'principal')::numeric) * 100)::float8 AS "netCents"
          FROM "FinancialTransaction" f
         WHERE f."orderId" = o.id AND f."transactionType" = 'Order' AND o.channel = 'AMAZON'
           AND jsonb_typeof(f."amazonMetadata"->'tax') = 'number' AND jsonb_typeof(f."amazonMetadata"->'principal') = 'number'
      ) vat ON true
     WHERE ${where}
     ORDER BY COALESCE(o."purchaseDate", o."createdAt"), o.id, i.id`
  const orders = new Map<string, OrderInput>()
  for (const r of rows) {
    let order = orders.get(r.orderId)
    if (!order) {
      const to = shipToOf(r)
      const country = to.countryCode === 'GB' ? 'UK' : to.countryCode
      orders.set(r.orderId, (order = {
        orderId: r.orderId, orderNo: r.orderNo, channel: r.channel, marketplace: r.marketplace, status: r.status, currency: r.currency, day: r.day, hour: r.hour,
        totalCents: Number(r.total ?? 0), sentByAmazon: r.method === 'FBA' || r.method === 'AFN', company: r.kind === 'B2B', vatId: r.vatId,
        country, postalCode: to.postalCode, city: to.city,
        channelVat: r.vatCents === null || r.netCents === null ? null : { vatCents: Number(r.vatCents), netCents: Number(r.netCents) }, lines: [],
      }))
    }
    if (r.lineId) order.lines.push({ lineId: r.lineId, sku: r.sku ?? '', productId: r.productId, pieces: r.pieces ?? 0, priceCents: Number(r.price ?? 0), typedVatPercent: r.typedVat, channelCents: r.lineCents, discountCents: r.discount })
  }
  return [...orders.values()]
}

/**
 * Units one euro buys, per currency and day, from the stored rates: the rate of the day, else the last one before it, else
 * the first one after it (orders older than the first stored rate). null: no rate of this currency was ever stored.
 * A rate a person typed wins over the automatic one of the same day.
 */
export async function readRates(): Promise<{ perEuro: SalesContext['perEuro']; rows: Array<{ currency: string; day: string; rate: number }> }> {
  const stored = await prisma.fxRate.findMany({ where: { fromCurrency: 'EUR' }, orderBy: [{ asOf: 'asc' }, { source: 'asc' }], select: { toCurrency: true, asOf: true, rate: true } })
  const by = new Map<string, Array<{ day: string; rate: number }>>()
  for (const row of stored) {
    const rate = Number(row.rate)
    if (!(rate > 0)) continue
    const list = by.get(row.toCurrency) ?? []
    by.set(row.toCurrency, list)
    const day = row.asOf.toISOString().slice(0, 10)
    // Same day twice: "manual" sorts after "frankfurter", so the typed one stays.
    if (list.at(-1)?.day === day) list.pop()
    list.push({ day, rate })
  }
  return {
    rows: [...by].flatMap(([currency, list]) => list.map((r) => ({ currency, ...r }))),
    perEuro(currency, day) {
      if (currency === 'EUR') return 1
      const list = by.get(currency)
      if (!list?.length) return null
      let low = 0
      let high = list.length - 1
      if (list[0].day > day) return list[0].rate
      while (low < high) {
        const mid = (low + high + 1) >> 1
        if (list[mid].day <= day) low = mid
        else high = mid - 1
      }
      return list[low].rate
    },
  }
}

export type Reading = SalesContext & { place: BusinessPlace }

/** What every read needs: the place of the business, the VAT rates and the currency rates. */
export async function readingContext(): Promise<Reading> {
  const [place, rates, fx, split] = await Promise.all([
    businessPlace(), readVatRates(), readRates(),
    prisma.$queryRaw<Array<{ yes: boolean }>>`SELECT EXISTS (SELECT 1 FROM "FinancialTransaction" WHERE "transactionType" = 'Order' AND jsonb_typeof("amazonMetadata"->'tax') = 'number' AND ("amazonMetadata"->>'tax')::numeric > 0) AS yes`,
  ])
  return { place, home: place.country, rates, perEuro: fx.perEuro, channelSplitsVat: !!split[0]?.yes }
}

const channelIn = (channels: readonly string[]) => (channels.length ? Prisma.sql`AND o.channel::text IN (${Prisma.join([...channels])})` : Prisma.empty)

export async function readSales(span: Span, ctx: Reading, channels: readonly string[] = []): Promise<SaleLine[]> {
  const [orders, totals] = await Promise.all([
    orderRows(Prisma.sql`${COUNTS} AND ${orderedIn(span)} ${channelIn(channels)}`, ctx.place.timeZone),
    dayTotals(span, ctx, channels),
  ])
  return [...totals, ...orders.flatMap((order) => saleLines(order, ctx))]
}

/** The lines of chosen orders, cancelled ones too: the caller decides (a refund needs to know that its order was cancelled). */
export async function readOrders(ids: readonly string[], ctx: Reading): Promise<SaleLine[]> {
  if (!ids.length) return []
  return (await orderRows(Prisma.sql`o.id IN (${Prisma.join([...ids])})`, ctx.place.timeZone)).flatMap((order) => saleLines(order, ctx))
}

async function dayTotals(span: Span, ctx: Reading, channels: readonly string[]): Promise<SaleLine[]> {
  const zone = ctx.place.timeZone
  const rows = await prisma.$queryRaw<Array<{ channel: string; marketplace: string; day: string; sku: string; productId: string | null; pieces: number; paid: number; orders: number; currency: string | null }>>`
    WITH first_order AS (
      SELECT o.channel::text AS channel, COALESCE(o.marketplace, 'GLOBAL') AS marketplace,
             (MIN(COALESCE(o."purchaseDate", o."createdAt")) AT TIME ZONE 'UTC' AT TIME ZONE ${zone})::date AS day
        FROM "Order" o GROUP BY 1, 2
    )
    SELECT d.channel, d.marketplace, to_char(d.day, 'YYYY-MM-DD') AS day, d.sku, p.id AS "productId", d."unitsSold" AS pieces,
           ROUND(d."grossRevenue" * 100)::float8 AS paid, d."ordersCount" AS orders, m.currency
      FROM "DailySalesAggregate" d
      LEFT JOIN first_order f ON f.channel = d.channel AND f.marketplace = d.marketplace
      LEFT JOIN "Product" p ON p.sku = d.sku AND p."deletedAt" IS NULL
      LEFT JOIN "Marketplace" m ON m.channel = d.channel AND m.code = d.marketplace
     WHERE d.day >= (${span.from}::timestamp AT TIME ZONE 'UTC' AT TIME ZONE ${zone})::date AND d.day < (${span.to}::timestamp AT TIME ZONE 'UTC' AT TIME ZONE ${zone})::date
       AND (f.day IS NULL OR d.day < f.day) AND (d."unitsSold" > 0 OR d."grossRevenue" > 0)
       ${channels.length ? Prisma.sql`AND d.channel IN (${Prisma.join([...channels])})` : Prisma.empty}`
  return rows.map((r): SaleLine => {
    const country = /^[A-Z]{2}$/.test(r.marketplace) ? r.marketplace : null
    const vat = vatOf({ day: r.day, company: false, vatId: null, channelVat: null, country, area: null }, null, ctx)
    const currency = r.currency ?? 'EUR'
    const perEuro = ctx.perEuro(currency, r.day)
    const vatCents = Math.round(r.paid * vat.share)
    const paidEur = perEuro ? Math.round(r.paid / perEuro) : null
    return {
      source: 'DAY_TOTAL', orderId: '', orderNo: '', lineId: null, day: r.day, hour: -1, channel: r.channel, market: marketOf(r.marketplace, null), country, area: null,
      sentByAmazon: false, status: 'DAY_TOTAL', sku: r.sku, productId: r.productId, pieces: r.pieces, currency, paidCents: r.paid, netCents: r.paid - vatCents,
      paidEur, netEur: paidEur === null ? null : paidEur - Math.round(vatCents / perEuro!), vatShare: vat.share, vatPercent: vat.percent, vatPlace: vat.place, vatFrom: vat.from,
      orders: r.orders, apart: perEuro ? null : 'NO_RATE',
    }
  })
}

/** The first moment of a day of the business, for readers that hold a day only. */
export const momentOf = (day: string, ctx: Reading) => startOf(day, ctx.place.timeZone)
