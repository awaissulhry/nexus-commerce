/**
 * Reads the orders of some days and turns them into sale lines (definition.ts). One query for any number of products.
 *
 * A day that Nexus did not read the orders of comes from the channel's own day totals (`DailySalesAggregate`), so that a
 * comparison with last year works. Such a line knows pieces and money per SKU, but no order, no hour and no cost.
 *
 * WHICH DAYS, for each channel and market alone (`dayTotals`):
 *   - a day whose orders came in as they were bought (Nexus saw one within two days) is read: the orders alone count. So is a
 *     day between two of these that lie at most two weeks away, and the newest two weeks after one
 *   - any other day has its day total, less every single order that Nexus holds of it, cancelled ones too: an old order that
 *     comes in late stands beside the rest of its day, and a cancelled piece of the total is not sold
 * Until 25 December 2026 the totals ended at the FIRST order of the market: one late old order took months away.
 */
import { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { shipToOf, type ShipToSource } from '../orders/ship-to.js'
import { marketOf, saleLines, vatOf, type OrderInput, type SaleLine, type SalesContext } from './definition.js'
import { businessPlace, startOf, type BusinessPlace } from './period.js'
import { readVatRates } from './vat.js'

export interface Span { from: Date; to: Date }

/**
 * LEFT, AND PAID BACK WHOLE LATER. The webhook of our own shop calls such an order CANCELLED, and stock, holds and the list "cancelled
 * here, sent there" hang on that word, so it stays. For the numbers it is a sale on its day and a refund on the day of the money
 * (refunds.ts): until 27 December 2026 it took its sum out of a month that was over. An order that the shop says is cancelled
 * (`cancelled_at`), and one that was paid back before it left, is no sale.
 *
 * What proves that it left: its shipped or delivered time, the shop's word "fulfilled" or "partial", or a parcel that was picked up.
 * The same rule twice, in SQL (`o` is the order) and in the words of Prisma; sent-and-paid-back.vitest.test.ts holds them together.
 */
const PICKED_UP = ['SHIPPED', 'IN_TRANSIT', 'DELIVERED', 'RETURNED'] as const
const FULFILLED = ['fulfilled', 'partial'] as const
export const SENT_AND_PAID_BACK = Prisma.sql`(o.channel = 'SHOPIFY' AND o.status = 'CANCELLED' AND o."shopifyMetadata"->>'financial_status' = 'refunded' AND COALESCE(o."shopifyMetadata"->>'cancelled_at', '') = ''
  AND (o."shippedAt" IS NOT NULL OR o."deliveredAt" IS NOT NULL OR o."shopifyMetadata"->>'fulfillment_status' IN (${Prisma.join([...FULFILLED])})
       OR EXISTS (SELECT 1 FROM "Shipment" gone WHERE gone."orderId" = o.id AND gone."deletedAt" IS NULL AND gone.status::text IN (${Prisma.join([...PICKED_UP])}))))`
const shopSays = (word: string, equals: Prisma.InputJsonValue | Prisma.NullTypes.DbNull | Prisma.NullTypes.JsonNull): Prisma.OrderWhereInput => ({ shopifyMetadata: { path: [word], equals } })
export const SENT_AND_PAID_BACK_WHERE = {
  channel: 'SHOPIFY', status: 'CANCELLED',
  AND: [
    shopSays('financial_status', 'refunded'),
    // Not there, or there and empty.
    { OR: [shopSays('cancelled_at', Prisma.DbNull), shopSays('cancelled_at', Prisma.JsonNull), shopSays('cancelled_at', '')] },
    { OR: [{ shippedAt: { not: null } }, { deliveredAt: { not: null } }, ...FULFILLED.map((word) => shopSays('fulfillment_status', word)), { shipments: { some: { deletedAt: null, status: { in: [...PICKED_UP] } } } }] },
  ],
} satisfies Prisma.OrderWhereInput

/** Not cancelled, or cancelled in name only. */
const SOLD = Prisma.sql`(o.status <> 'CANCELLED' OR ${SENT_AND_PAID_BACK})`
/** The same for a read with Prisma. It holds an OR: a caller with an OR of its own puts one of them in AND. */
export const SOLD_WHERE = { OR: [{ status: { not: 'CANCELLED' } }, SENT_AND_PAID_BACK_WHERE] } satisfies Prisma.OrderWhereInput
/** Every raw read of orders uses this filter; the comment in definition.ts says why. `o` is the order. */
export const COUNTS = Prisma.sql`o."deletedAt" IS NULL AND ${SOLD} AND o."replacesReturnId" IS NULL`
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
/** What a discount code of our own shop took off this one line (orders/line-money.ts reads the same): a code for one product makes that product cheaper, not the whole order. */
const SHOP_DISCOUNT = Prisma.sql`(SELECT ROUND(SUM((d->>'amount')::numeric) * 100)::float8 FROM jsonb_path_query(o."shopifyMetadata", '$.line_items[*]') l, jsonb_path_query(l, '$.discount_allocations[*]') d
  WHERE l->>'id' = i."externalLineItemId" AND d->>'amount' ~ ${AMOUNT})`

async function orderRows(where: Prisma.Sql, timeZone: string): Promise<OrderInput[]> {
  const local = Prisma.sql`(COALESCE(o."purchaseDate", o."createdAt") AT TIME ZONE 'UTC' AT TIME ZONE ${timeZone})`
  const rows = await prisma.$queryRaw<Row[]>`
    SELECT o.id AS "orderId", o."channelOrderId" AS "orderNo", o.channel::text AS channel, o.marketplace, CASE WHEN ${SENT_AND_PAID_BACK} THEN 'REFUNDED' ELSE o.status::text END AS status,
           COALESCE(o."currencyCode", 'EUR') AS currency, to_char(${local}, 'YYYY-MM-DD') AS day, EXTRACT(HOUR FROM ${local})::int AS hour,
           ROUND(o."totalPrice" * 100)::float8 AS total, o."fulfillmentMethod" AS method, o."fiscalKind" AS kind, o."partitaIva" AS "vatId",
           o."shippingAddress", o."shippingAddressOverride", vat."vatCents", vat."netCents",
           i.id AS "lineId", i.sku, i."productId", i.quantity AS pieces, ROUND(i.price * 100)::float8 AS price, i."itVatRatePct"::float8 AS "typedVat",
           CASE WHEN o.channel = 'AMAZON' AND i."amazonMetadata"->'ItemPrice'->>'Amount' ~ ${AMOUNT} THEN ROUND((i."amazonMetadata"->'ItemPrice'->>'Amount')::numeric * 100)::float8 END AS "lineCents",
           CASE WHEN o.channel = 'AMAZON' AND i."amazonMetadata"->'PromotionDiscount'->>'Amount' ~ ${AMOUNT} THEN ROUND((i."amazonMetadata"->'PromotionDiscount'->>'Amount')::numeric * 100)::float8
                WHEN o.channel = 'EBAY' AND i."ebayMetadata"->>'discountAmount' ~ ${AMOUNT} THEN ROUND((i."ebayMetadata"->>'discountAmount')::numeric * 100)::float8
                WHEN o.channel = 'SHOPIFY' THEN ${SHOP_DISCOUNT} END AS discount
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

export type Reading = SalesContext & { place: BusinessPlace; /** Currency → the day of its first stored rate. An older order takes that one: `perEuro` has nothing better, so the page must say it. */ firstRateDay?: ReadonlyMap<string, string> }

/** What every read needs: the place of the business, the VAT rates and the currency rates. */
export async function readingContext(): Promise<Reading> {
  const [place, rates, fx, split] = await Promise.all([
    businessPlace(), readVatRates(), readRates(),
    prisma.$queryRaw<Array<{ yes: boolean }>>`SELECT EXISTS (SELECT 1 FROM "FinancialTransaction" WHERE "transactionType" = 'Order' AND jsonb_typeof("amazonMetadata"->'tax') = 'number' AND ("amazonMetadata"->>'tax')::numeric > 0) AS yes`,
  ])
  const firstRateDay = new Map<string, string>()
  for (const r of fx.rows) if (!firstRateDay.has(r.currency)) firstRateDay.set(r.currency, r.day)
  return { place, home: place.country, rates, perEuro: fx.perEuro, firstRateDay, channelSplitsVat: !!split[0]?.yes }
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

/** Days around an order that was read as it came: between two of them nothing is missing. */
const READ_AROUND = 14
interface DayTotalRow { channel: string; marketplace: string; day: string; sku: string; productId: string | null; pieces: number; paid: number; orders: number; currency: string | null
  /** What Nexus holds of this SKU on this day, and of all SKUs of the total and of the orders. */
  heldPieces: number; heldOrders: number; dayPieces: number; heldDayPieces: number }

/** What is left of a day total beside the single orders of its day. Pure. */
export function lessHeld<R extends Pick<DayTotalRow, 'pieces' | 'paid' | 'orders' | 'heldPieces' | 'heldOrders' | 'dayPieces' | 'heldDayPieces'>>(row: R): R | null {
  if (row.heldDayPieces > 0 && row.heldDayPieces >= row.dayPieces) return null
  if (!row.heldPieces) return row
  const pieces = row.pieces - row.heldPieces
  return pieces <= 0 ? null : { ...row, pieces, paid: Math.round((row.paid * pieces) / row.pieces), orders: Math.max(1, row.orders - row.heldOrders) }
}

async function dayTotals(span: Span, ctx: Reading, channels: readonly string[]): Promise<SaleLine[]> {
  const zone = ctx.place.timeZone
  const localDay = (at: Prisma.Sql) => Prisma.sql`(${at} AT TIME ZONE 'UTC' AT TIME ZONE ${zone})::date`
  const wide = { from: new Date(span.from.getTime() - (READ_AROUND + 2) * 86_400_000), to: new Date(span.to.getTime() + (READ_AROUND + 2) * 86_400_000) }
  const found = await prisma.$queryRaw<DayTotalRow[]>`
    WITH held AS MATERIALIZED (
      SELECT o.id, o.channel::text AS channel, COALESCE(o.marketplace, 'GLOBAL') AS marketplace, ${localDay(Prisma.sql`COALESCE(o."purchaseDate", o."createdAt")`)} AS day,
             -- The parcel of a swap says nothing about a day, but its piece is in the sum of the day: it is taken off like every held piece.
             o."replacesReturnId" IS NULL AND o."createdAt" <= COALESCE(o."purchaseDate", o."createdAt") + interval '2 days' AND ${SOLD} AND o."deletedAt" IS NULL AS "asItCame"
        FROM "Order" o WHERE ${orderedIn(wide)} ${channelIn(channels)}
    ), read_days AS (SELECT DISTINCT channel, marketplace, day FROM held WHERE "asItCame"),
    pieces AS (
      SELECT h.channel, h.marketplace, h.day, i.sku, SUM(i.quantity)::int AS pieces, COUNT(DISTINCT h.id)::int AS orders FROM held h JOIN "OrderItem" i ON i."orderId" = h.id GROUP BY 1, 2, 3, 4
    )
    SELECT d.channel, d.marketplace, to_char(d.day, 'YYYY-MM-DD') AS day, d.sku, p.id AS "productId", d."unitsSold" AS pieces,
           ROUND(d."grossRevenue" * 100)::float8 AS paid, d."ordersCount" AS orders, m.currency,
           COALESCE(own.pieces, 0) AS "heldPieces", COALESCE(own.orders, 0) AS "heldOrders", (SUM(d."unitsSold") OVER (PARTITION BY d.channel, d.marketplace, d.day))::int AS "dayPieces",
           COALESCE((SELECT SUM(x.pieces) FROM pieces x WHERE x.channel = d.channel AND x.marketplace = d.marketplace AND x.day = d.day), 0)::int AS "heldDayPieces"
      FROM "DailySalesAggregate" d
      LEFT JOIN pieces own ON own.channel = d.channel AND own.marketplace = d.marketplace AND own.day = d.day AND own.sku = d.sku
      LEFT JOIN "Product" p ON p.sku = d.sku AND p."deletedAt" IS NULL
      LEFT JOIN "Marketplace" m ON m.channel = d.channel AND m.code = d.marketplace
     WHERE d.day >= ${localDay(Prisma.sql`${span.from}::timestamp`)} AND d.day < ${localDay(Prisma.sql`${span.to}::timestamp`)}
       AND (d."unitsSold" > 0 OR d."grossRevenue" > 0)
       AND NOT EXISTS (
         SELECT 1 FROM read_days r WHERE r.channel = d.channel AND r.marketplace = d.marketplace AND r.day >= d.day - ${READ_AROUND}::int AND r.day <= d.day
            AND (r.day = d.day OR d.day > ${localDay(Prisma.sql`${new Date()}::timestamp`)} - ${READ_AROUND}::int
                 OR EXISTS (SELECT 1 FROM read_days n WHERE n.channel = d.channel AND n.marketplace = d.marketplace AND n.day > d.day AND n.day <= d.day + ${READ_AROUND}::int)))
       ${channels.length ? Prisma.sql`AND d.channel IN (${Prisma.join([...channels])})` : Prisma.empty}`
  const rows = found.flatMap((r) => lessHeld(r) ?? [])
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
