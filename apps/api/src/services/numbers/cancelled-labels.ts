/**
 * Labels that we paid for orders that are cancelled. Such an order is no sale and brought nothing, but its label stays paid when the
 * carrier did not take it back, or when the parcel went out all the same. ONE rule for the money card of an order (`paidLabelOf`) and
 * for Profit, where it counts as shipping on the day the label was made (`cancelledLabelCosts`, numbers.ts).
 *
 * A label counts when it was really bought: the parcel is not cancelled, or it is and says "the label is still paid"
 * (fulfillment/label-still-paid.ts). A voided label, a parcel without a label, a made-up one (the carrier switch is off) and one in
 * the recycle bin cost nothing. `open`: the carrier gave no answer yet, so the money can still come back; it counts ONCE, as not
 * sure, and when a person settles it the parcel loses its price and leaves these numbers (shipment.service.ts LABEL_GONE). The parcel
 * of a swap is no cancelled sale: its label belongs to the return (costs.ts readReturnLabels). An order that left and was paid back
 * whole later is a sale (sales.ts SENT_AND_PAID_BACK): its label is the shipping of that sale (costs.ts), and never stands here too.
 */
import { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { LABEL_STILL_PAID, NOBODY_KNOWS_YET } from '../fulfillment/label-still-paid.js'
import { voidUnconfirmedIds } from '../fulfillment/void-unconfirmed.js'
import { share } from './definition.js'
import { dayOf } from './period.js'
import { readingContext, SENT_AND_PAID_BACK, type Reading, type Span } from './sales.js'
import { marketOfOrder } from './sizes.js'

export interface CancelledLabel { shipmentId: string; orderId: string; at: Date; /** In its own money; null = nobody knows the price. */ cents: number | null; currency: string; quoted: boolean; open: boolean }

const LABEL_DAY = Prisma.sql`COALESCE(s."labelPrintedAt", s."shippedAt", s."createdAt")`

export async function readCancelledLabels(which: { orderIds: readonly string[] } | { span: Span }): Promise<CancelledLabel[]> {
  const these = 'span' in which ? Prisma.sql`${LABEL_DAY} >= ${which.span.from} AND ${LABEL_DAY} < ${which.span.to}` : Prisma.sql`o.id = ANY(${[...which.orderIds]}::text[])`
  const rows = await prisma.$queryRaw<Array<Omit<CancelledLabel, 'open'> & { reason: string | null; carrierCode: string | null; sendcloudParcelId: string | null; carrierShipmentId: string | null }>>`
    SELECT s.id AS "shipmentId", o.id AS "orderId", ${LABEL_DAY} AS at, NULLIF(GREATEST(COALESCE(s."costCents", 0), 0), 0)::float8 AS cents, COALESCE(s."currencyCode", 'EUR') AS currency, COALESCE(s."costSource", '') = 'SENDCLOUD_ESTIMATE' AS quoted,
           s."heldReason" AS reason, s."carrierCode"::text AS "carrierCode", s."sendcloudParcelId", s."carrierShipmentId"
      FROM "Shipment" s JOIN "Order" o ON o.id = s."orderId"
     WHERE o.status = 'CANCELLED' AND ${SENT_AND_PAID_BACK} IS NOT TRUE AND o."deletedAt" IS NULL AND o."replacesReturnId" IS NULL AND s."deletedAt" IS NULL
       AND ((s.status::text <> 'CANCELLED' AND s."cancelledAt" IS NULL) OR (s.status::text = 'CANCELLED' AND s."heldReason" LIKE ${`${LABEL_STILL_PAID}%`}))
       AND (s."labelUrl" IS NOT NULL OR s."sendcloudParcelId" IS NOT NULL OR s."carrierShipmentId" IS NOT NULL OR s."shippedAt" IS NOT NULL)
       AND COALESCE(s."trackingNumber", '') !~ '^MOCK[0-9]'
       AND ${these}
     ORDER BY 3, 1`
  if (!rows.length) return []
  // A later press on "Void label" that got no clear answer stands in the history only.
  const unsure = await voidUnconfirmedIds(prisma as never, rows.map((r) => ({ id: r.shipmentId, carrierCode: r.carrierCode, sendcloudParcelId: r.sendcloudParcelId, carrierShipmentId: r.carrierShipmentId })))
  return rows.map(({ reason, carrierCode: _c, sendcloudParcelId: _s, carrierShipmentId: _i, ...r }) => ({ ...r, open: !!reason?.includes(NOBODY_KNOWS_YET) || unsure.has(r.shipmentId) }))
}

const eurosOf = (r: CancelledLabel, ctx: Reading): number | null => { const perEuro = ctx.perEuro(r.currency, dayOf(r.at, ctx.place.timeZone)); return r.cents === null || !perEuro ? null : Math.round(r.cents / perEuro) }

/** For one cancelled order: how many labels stay paid, what they cost in euro cents, and how many the carrier has not answered. null = none. `cents` null = one of them has no known price. */
export async function paidLabelOf(orderId: string): Promise<{ labels: number; cents: number | null; open: number } | null> {
  const rows = await readCancelledLabels({ orderIds: [orderId] })
  if (!rows.length) return null
  const ctx = await readingContext()
  return { labels: rows.length, cents: rows.map((r) => eurosOf(r, ctx)).reduce<number | null>((sum, e) => (sum === null || e === null ? null : sum + e), 0), open: rows.filter((r) => r.open).length }
}

/** A piece of such a label for Profit: on its day, with the channel, the market and the product of its order. `eur` null = no price or no rate: in no sum, and said. */
export interface CancelledLabelCost { shipmentId: string; day: string; channel: string; market: string; country: string | null; sku: string; productId: string | null; eur: number | null; how: 'REAL' | 'ESTIMATE'; open: boolean }
export async function cancelledLabelCosts(span: Span, ctx: Reading): Promise<CancelledLabelCost[]> {
  const rows = await readCancelledLabels({ span })
  if (!rows.length) return []
  const orders = new Map((await prisma.order.findMany({
    where: { id: { in: [...new Set(rows.map((r) => r.orderId))] } },
    select: { id: true, channel: true, marketplace: true, shippingAddress: true, shippingAddressOverride: true, items: { select: { sku: true, productId: true, quantity: true }, orderBy: { id: 'asc' } } },
  })).map((o) => [o.id, o]))
  return rows.flatMap((r) => {
    const o = orders.get(r.orderId)
    if (!o) return []
    const items = o.items.length ? o.items : [{ sku: '', productId: null, quantity: 1 }], eur = eurosOf(r, ctx), market = marketOfOrder(o)
    const line = { shipmentId: r.shipmentId, day: dayOf(r.at, ctx.place.timeZone), channel: o.channel as string, market, country: market === 'OTHER' ? null : market === 'UK' ? 'GB' : market, how: r.quoted || r.open ? 'ESTIMATE' as const : 'REAL' as const, open: r.open }
    if (eur === null) return [{ ...line, sku: items[0].sku, productId: items[0].productId, eur }]
    const parts = share(eur, items.map((i) => i.quantity))
    return items.map((i, n) => ({ ...line, sku: i.sku, productId: i.productId, eur: parts[n] })).filter((l) => l.eur !== 0)
  })
}
