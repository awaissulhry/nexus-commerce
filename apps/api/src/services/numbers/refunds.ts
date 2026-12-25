/**
 * THE one definition of refunds: money that really went back to a buyer, on the day it went back, without VAT.
 *
 * WHICH REFUNDS COUNT
 *   - a refund of Nexus that the channel paid (`Refund.channelStatus` POSTED). Asked, failed or "to be paid" is no refund.
 *   - a refund in the channel's own money records (Amazon pays FBA buyers itself). One record and one paid refund of the
 *     same order are the same money, matched one to one, the oldest first; the amount a person decided counts then, because
 *     Amazon's record holds the price without its VAT and without the shipping.
 *   - an old return marked REFUNDED from before Nexus kept refund rows.
 * Not counted: store credit and exchanges (no money goes back), and refunds of cancelled orders (their sale is not counted).
 *
 * A refund that is known without its amount is never 0: it is counted in `unknown`.
 */
import prisma from '../../db.js'
import { PIECE_SELECT, piecesOfMoney } from '../returns/rest-of-refund.js'
import { share, type SaleLine } from './definition.js'
import { dayOf } from './period.js'
import { readOrders, type Reading, type Span } from './sales.js'

export interface RefundLine {
  refundId: string
  orderId: string | null
  orderNo: string
  returnId: string | null
  day: string
  channel: string
  market: string
  country: string | null
  area: string | null
  sentByAmazon: boolean
  sku: string
  productId: string | null
  reason: string | null
  currency: string
  /** Paid back, in its own currency. */
  paidCents: number
  netCents: number
  paidEur: number | null
  netEur: number | null
  /** Channel fees that came back with it (less what the channel took for the refund). 0 when the record does not say. */
  feeBackEur: number
  vatPercent: number | null
  vatPlace: SaleLine['vatPlace']
  apart: 'NO_RATE' | null
}
export interface RefundReading {
  lines: RefundLine[]
  /** Paid back for sure, but the amount is not known. */
  unknown: Array<{ orderId: string | null; returnId: string; channel: string; day: string }>
}

interface Paid {
  id: string
  orderId: string | null
  returnId: string | null
  at: Date
  cents: number
  /** The amount holds no VAT (a channel record that keeps it apart). */
  withoutVat: boolean
  /** Shipping that went back beside the price of a record, with its VAT. */
  shippingCents: number
  /** Fees Amazon gave back for it, less the one it took; null = the record does not say. */
  feeBackCents: number | null
  currency: string
  channel: string
  reason: string | null
  items: Array<{ sku: string; productId: string | null; orderItemId: string | null; pieces: number; cents: number | null }>
}

interface RecordRow { id: string; orderId: string; at: Date; cents: number; currency: string; channel: string; shippingCents: number; feeBackCents: number | null; vatCents: number | null; orderSplits: boolean }

/** One record and one paid refund of an order are the same money. Pure; both lists are sorted by time. */
export function matchRecords<R extends { id: string; orderId: string }, P extends { orderId: string | null }>(records: readonly R[], paid: readonly P[]): { free: R[]; matched: Map<P, R> } {
  const free = [...records]
  const matched = new Map<P, R>()
  for (const refund of paid) {
    const i = free.findIndex((r) => r.orderId === refund.orderId)
    if (i >= 0) matched.set(refund, free.splice(i, 1)[0])
  }
  return { free, matched }
}

const perLine = (value: unknown, id: string): number | null => {
  const cents = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>)[id] : null
  return typeof cents === 'number' && cents >= 0 ? cents : null
}

/** `orderIds`: the refunds of these orders only (Orders). */
export async function readRefunds(span: Span, ctx: Reading, channels: readonly string[] = [], orderIds?: readonly string[]): Promise<RefundReading> {
  const itemSelect = { select: PIECE_SELECT } as const
  // An order's records and refunds are read whole, also those outside the days: they are matched per order.
  const touched = orderIds ? orderIds.map((orderId) => ({ orderId })) : await prisma.$queryRaw<Array<{ orderId: string }>>`
    SELECT DISTINCT "orderId" FROM "FinancialTransaction" WHERE "transactionType" = 'Refund' AND "transactionDate" >= ${span.from} AND "transactionDate" < ${span.to}
    UNION SELECT r."orderId" FROM "Refund" f JOIN "Return" r ON r.id = f."returnId"
     WHERE f."channelStatus" = 'POSTED' AND COALESCE(f."channelPostedAt", f."confirmedAt", f."createdAt") >= ${span.from} AND COALESCE(f."channelPostedAt", f."confirmedAt", f."createdAt") < ${span.to} AND r."orderId" IS NOT NULL`
  const ids = touched.map((t) => t.orderId)
  const [records, rows, old] = await Promise.all([
    ids.length ? prisma.$queryRaw<RecordRow[]>`
      SELECT f.id, f."orderId", f."transactionDate" AS at, ROUND(ABS(f.amount) * 100)::float8 AS cents, f."currencyCode" AS currency, o.channel::text AS channel,
             COALESCE((f."amazonMetadata"->>'shipping')::numeric * 100, 0)::float8 AS "shippingCents",
             CASE WHEN jsonb_typeof(f."amazonMetadata"->'feeBack') = 'number' THEN ROUND(((f."amazonMetadata"->>'feeBack')::numeric - COALESCE((f."amazonMetadata"->>'feeTaken')::numeric, 0)) * 100)::float8 END AS "feeBackCents",
             CASE WHEN jsonb_typeof(f."amazonMetadata"->'tax') = 'number' THEN ROUND(ABS((f."amazonMetadata"->>'tax')::numeric) * 100)::float8 END AS "vatCents",
             EXISTS (SELECT 1 FROM "FinancialTransaction" s WHERE s."orderId" = f."orderId" AND s."transactionType" = 'Order'
                       AND jsonb_typeof(s."amazonMetadata"->'tax') = 'number' AND (s."amazonMetadata"->>'tax')::numeric > 0) AS "orderSplits"
        FROM "FinancialTransaction" f JOIN "Order" o ON o.id = f."orderId"
       WHERE f."transactionType" = 'Refund' AND f."orderId" = ANY(${ids}::text[]) AND f.amount <> 0
       ORDER BY f."transactionDate", f.id` : Promise.resolve([]),
    prisma.refund.findMany({
      where: { channelStatus: 'POSTED', kind: 'CASH', OR: [{ return: { orderId: { in: ids } } }, ...(orderIds ? [] : [{ return: { orderId: null }, OR: [{ channelPostedAt: { gte: span.from, lt: span.to } }, { channelPostedAt: null, createdAt: { gte: span.from, lt: span.to } }] }])] },
      select: { id: true, amountCents: true, currencyCode: true, perLineAmounts: true, channelPostedAt: true, confirmedAt: true, createdAt: true, reason: true, returnId: true, return: { select: { orderId: true, channel: true, reason: true, channelData: true, items: itemSelect } } },
    }),
    // Marked refunded, and no refund row and no record says how much was paid.
    prisma.return.findMany({
      where: { ...(orderIds ? { orderId: { in: [...orderIds] } } : {}), refundStatus: 'REFUNDED', refunds: { none: { channelStatus: 'POSTED' } }, OR: [{ refundedAt: { gte: span.from, lt: span.to } }, { refundedAt: null, channelRefundedAt: { gte: span.from, lt: span.to } }, { refundedAt: null, channelRefundedAt: null, updatedAt: { gte: span.from, lt: span.to } }] },
      select: { id: true, orderId: true, channel: true, reason: true, refundCents: true, currencyCode: true, refundedAt: true, channelRefundedAt: true, updatedAt: true, items: itemSelect, order: { select: { financialTransactions: { where: { transactionType: 'Refund' }, select: { id: true }, take: 1 } } } },
    }),
  ])

  // The rest of a refund has no pieces of its own: it is for those of the return it belongs to (returns/rest-of-refund.ts).
  const piecesFor = await piecesOfMoney(rows.map((f) => f.return))
  const paid: Paid[] = rows.map((f): Paid => ({
    id: f.id, orderId: f.return.orderId, returnId: f.returnId, at: f.channelPostedAt ?? f.confirmedAt ?? f.createdAt, cents: f.amountCents, withoutVat: false, shippingCents: 0, feeBackCents: null, currency: f.currencyCode, channel: f.return.channel,
    reason: f.return.reason ?? f.reason, items: piecesFor(f.return).map((i) => ({ sku: i.sku, productId: i.productId, orderItemId: i.orderItemId, pieces: i.quantity, cents: perLine(f.perLineAmounts, i.id) })),
  })).sort((a, b) => a.at.getTime() - b.at.getTime() || a.id.localeCompare(b.id))
  const { free, matched } = matchRecords(records, paid)
  for (const [refund, record] of matched) refund.feeBackCents = record.feeBackCents
  for (const r of free) {
    // Amazon keeps the VAT apart when it does so for the order itself; else its price holds it.
    const own = r.vatCents !== null && r.vatCents > 0
    paid.push({ id: r.id, orderId: r.orderId, returnId: null, at: r.at, cents: r.cents, withoutVat: r.channel === 'AMAZON' && (own || r.orderSplits), shippingCents: r.shippingCents, feeBackCents: r.feeBackCents, currency: r.currency, channel: r.channel, reason: null, items: [] })
  }
  const unknown: RefundReading['unknown'] = []
  for (const r of old) {
    if (r.order?.financialTransactions.length) continue
    const at = r.refundedAt ?? r.channelRefundedAt ?? r.updatedAt
    if (r.refundCents === null || r.refundCents <= 0) unknown.push({ orderId: r.orderId, returnId: r.id, channel: r.channel, day: dayOf(at, ctx.place.timeZone) })
    else paid.push({ id: r.id, orderId: r.orderId, returnId: r.id, at, cents: r.refundCents, withoutVat: false, shippingCents: 0, feeBackCents: null, currency: r.currencyCode, channel: r.channel, reason: r.reason, items: r.items.map((i) => ({ sku: i.sku, productId: i.productId, orderItemId: i.orderItemId, pieces: i.quantity, cents: null })) })
  }

  const inDays = paid.filter((p) => p.at >= span.from && p.at < span.to && (!channels.length || channels.includes(p.channel)))
  const wanted = [...new Set([...inDays, ...unknown].map((p) => p.orderId).filter((id): id is string => !!id))]
  const [orders, cancelled] = await Promise.all([
    readOrders(wanted, ctx),
    wanted.length ? prisma.order.findMany({ where: { id: { in: wanted }, OR: [{ status: 'CANCELLED' }, { deletedAt: { not: null } }] }, select: { id: true } }) : Promise.resolve([]),
  ])
  const notCounted = new Set(cancelled.map((o) => o.id))
  const linesOf = new Map<string, SaleLine[]>()
  for (const line of orders) linesOf.set(line.orderId, [...(linesOf.get(line.orderId) ?? []), line])
  return {
    lines: inDays.filter((p) => !p.orderId || !notCounted.has(p.orderId)).flatMap((p) => refundLines(p, p.orderId ? linesOf.get(p.orderId) ?? [] : [], ctx)),
    unknown: unknown.filter((u) => (!u.orderId || !notCounted.has(u.orderId)) && (!channels.length || channels.includes(u.channel))),
  }
}

/** One refund over the lines it belongs to: the amounts a person gave per line, else the lines of the return, else the whole order, by value. Pure. */
export function refundLines(p: Paid, order: readonly SaleLine[], ctx: Pick<Reading, 'perEuro' | 'place'>): RefundLine[] {
  const day = dayOf(p.at, ctx.place.timeZone)
  const lineOf = (i: Paid['items'][number]) => order.find((l) => i.orderItemId && l.lineId === i.orderItemId) ?? order.find((l) => l.sku === i.sku) ?? order.find((l) => i.productId && l.productId === i.productId)
  const parts = p.items.length
    ? p.items.map((i) => { const line = lineOf(i); return { line, sku: line?.sku ?? i.sku, productId: line?.productId ?? i.productId, given: i.cents, weight: line?.paidCents ? (line.paidCents / Math.max(1, line.pieces)) * i.pieces : i.pieces } })
    : order.length
      ? order.map((line) => ({ line, sku: line.sku, productId: line.productId, given: null, weight: line.paidCents ?? line.pieces }))
      : [{ line: undefined, sku: '', productId: null, given: null, weight: 1 }]
  const given = parts.every((x) => x.given !== null) && parts.reduce((s, x) => s + x.given!, 0) === p.cents
  const amounts = given ? parts.map((x) => x.given!) : share(p.cents, parts.map((x) => x.weight))
  const weights = parts.map((x) => x.given ?? x.weight)
  const [shipping, feeBack] = [share(p.shippingCents, weights), share(Math.abs(p.feeBackCents ?? 0), weights)]
  const perEuro = ctx.perEuro(p.currency, day)
  return parts.map((x, i): RefundLine => {
    const line = x.line ?? order[0]
    const vatShare = line?.vatShare ?? 0
    const net = (gross: number) => gross - Math.round(gross * vatShare)
    const netCents = (p.withoutVat ? amounts[i] : net(amounts[i])) + net(shipping[i])
    const paidCents = (p.withoutVat ? Math.round(amounts[i] / (1 - vatShare)) : amounts[i]) + shipping[i]
    return {
      refundId: p.id, orderId: p.orderId, orderNo: line?.orderNo ?? '', returnId: p.returnId, day, channel: p.channel, market: line?.market ?? 'OTHER', country: line?.country ?? null, area: line?.area ?? null, sentByAmazon: line?.sentByAmazon ?? false,
      sku: x.sku, productId: x.productId, reason: p.reason, currency: p.currency, paidCents, netCents,
      paidEur: perEuro ? Math.round(paidCents / perEuro) : null, netEur: perEuro ? Math.round(netCents / perEuro) : null,
      feeBackEur: perEuro ? Math.round((feeBack[i] * Math.sign(p.feeBackCents ?? 0)) / perEuro) : 0,
      vatPercent: line?.vatPercent ?? null, vatPlace: line?.vatPlace ?? 'NO_COUNTRY', apart: perEuro ? null : 'NO_RATE',
    }
  }).filter((l) => l.paidCents > 0)
}
