/**
 * The rest of a refund (25 December 2026). A return was paid in part, and the shop pays the rest later on Shopify. Two locks allow one
 * paid refund for a return (Refund_oneActivePerReturn, Refund_oneOpenPerReturn), and that is right: the day of a payment and its credit
 * note belong to that payment. So the rest gets a row of its own that is no second return:
 *
 *   status REJECTED, closed, WITHOUT pieces, `channelData.restOf` = the return it belongs to, and its own POSTED refund.
 *
 * The money counts on its own day (numbers/refunds.ts); the pieces, the reasons and the return rate never see it. Whoever counts
 * returns without looking at the status uses `REAL_RETURN`. Whoever shares its money out over products takes the pieces of the
 * return it belongs to (`piecesOfMoney`): with two VAT rates in one order the VAT would be wrong otherwise.
 */
import { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { moneyOf } from './return-facts.js'

type Db = Pick<Prisma.TransactionClient, 'return'>

/** Every return, but not the rows that hold only the rest of a refund. */
export const REAL_RETURN = { NOT: { status: 'REJECTED', items: { none: {} } } } satisfies Prisma.ReturnWhereInput
/** The same in SQL; `r` is the alias of "Return" in the query (a word of the code, never a value from outside). */
export const realReturnSql = (r = 'r'): Prisma.Sql => { const R = Prisma.raw(r); return Prisma.sql`NOT (${R}.status::text = 'REJECTED' AND NOT EXISTS (SELECT 1 FROM "ReturnItem" ri WHERE ri."returnId" = ${R}.id))` }

/** The return whose rest this row holds; null = it is a return of its own. */
export function restOfId(row: { channelData?: unknown }): string | null {
  const id = (row.channelData as { restOf?: unknown } | null | undefined)?.restOf
  return typeof id === 'string' && id ? id : null
}

export interface RestPaid { returnId: string; amountCents: number; currencyCode: string; at: Date; channel: string }
/** What was paid later on the channel for these returns, the oldest first. One query. */
export async function restOf(returnIds: readonly string[], db: Db = prisma): Promise<Map<string, RestPaid[]>> {
  const out = new Map<string, RestPaid[]>()
  if (!returnIds.length) return out
  const rows = await db.return.findMany({
    where: { status: 'REJECTED', items: { none: {} }, order: { returns: { some: { id: { in: [...returnIds] } } } } },
    select: { id: true, channel: true, channelData: true, refunds: { where: { channelStatus: 'POSTED' }, select: { amountCents: true, currencyCode: true, channelPostedAt: true, createdAt: true } } },
  })
  for (const row of rows) {
    const first = restOfId(row)
    if (!first || !returnIds.includes(first)) continue
    out.set(first, [...(out.get(first) ?? []), ...row.refunds.map((f) => ({ returnId: row.id, amountCents: f.amountCents, currencyCode: f.currencyCode, at: f.channelPostedAt ?? f.createdAt, channel: row.channel }))])
  }
  for (const list of out.values()) list.sort((a, b) => a.at.getTime() - b.at.getTime())
  return out
}

export const PIECE_SELECT = { id: true, sku: true, productId: true, orderItemId: true, quantity: true } as const
export type MoneyPiece = Prisma.ReturnItemGetPayload<{ select: typeof PIECE_SELECT }>
/**
 * The pieces that the money of a return is for: its own, or for the rest of a refund those of the return it belongs to. Ask once for
 * all rows, with the client of your transaction, then use the answer for each row.
 */
export async function piecesOfMoney(rows: ReadonlyArray<{ channelData?: unknown }>, db: Db = prisma): Promise<(row: { channelData?: unknown; items: MoneyPiece[] }) => MoneyPiece[]> {
  const wanted = [...new Set(rows.flatMap((r) => restOfId(r) ?? []))]
  const firsts = wanted.length ? await db.return.findMany({ where: { id: { in: wanted } }, select: { id: true, items: { select: PIECE_SELECT } } }) : []
  const itemsOf = new Map(firsts.map((r) => [r.id, r.items]))
  return (row) => itemsOf.get(restOfId(row) ?? '') ?? row.items
}

/**
 * The return that got a part of its money already and that a new payment of the channel is for, or null: then the payment brings a
 * return of its own, as before. `lines` = the pieces the channel names; none = it paid only an amount.
 *   - pieces named: only when no other piece of them can still come back;
 *   - only an amount: only when one return of the order is paid. Two paid ones: the one that was paid last.
 */
export async function partlyPaidReturn(orderId: string, lines: ReadonlyArray<{ sku: string; quantity: number }>, db: Prisma.TransactionClient | typeof prisma = prisma): Promise<{ id: string; rmaNumber: string | null; marketplace: string | null } | null> {
  const order = await db.order.findUnique({
    where: { id: orderId },
    select: {
      items: { select: { sku: true, orderedSku: true, quantity: true } },
      returns: { where: { status: { not: 'REJECTED' } }, select: { id: true, rmaNumber: true, marketplace: true, status: true, refundStatus: true, isFbaReturn: true, refundedAt: true, closedAt: true, refunds: { select: { channelStatus: true } }, swaps: { select: { state: true } }, items: { select: { sku: true, quantity: true } } } },
    },
  })
  if (!order) return null
  for (const sku of new Set(lines.map((l) => l.sku))) {
    const asked = lines.filter((l) => l.sku === sku).reduce((n, l) => n + l.quantity, 0)
    const sold = order.items.filter((i) => i.sku === sku || i.orderedSku === sku).reduce((n, i) => n + i.quantity, 0)
    const back = order.returns.flatMap((r) => r.items).filter((i) => i.sku === sku).reduce((n, i) => n + i.quantity, 0)
    if (sold - back >= asked) return null
  }
  const paid = order.returns.filter((r) => moneyOf(r) === 'paid' && lines.every((l) => r.items.some((i) => i.sku === l.sku)))
  return paid.sort((a, b) => (b.refundedAt?.getTime() ?? 0) - (a.refundedAt?.getTime() ?? 0))[0] ?? null
}

/** Writes the rest of a refund, once for each payment of the channel. */
export async function writeRestOfRefund(first: { id: string; rmaNumber: string | null; marketplace: string | null }, paid: { orderId: string; channel: string; channelRefundId: string; amountCents: number; currencyCode: string; at: Date; how: string; note: string | null }): Promise<{ id: string; made: boolean; refundId: string | null }> {
  return prisma.$transaction(async (tx) => {
    // The order's row, as every writer of a refund takes it: the same message twice at once writes one row.
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${paid.orderId} FOR UPDATE`
    const twin = await tx.return.findFirst({ where: { channel: paid.channel, channelReturnId: paid.channelRefundId }, select: { id: true } })
    if (twin) return { id: twin.id, made: false, refundId: null }
    const words = `The rest of the money for ${first.rmaNumber ?? 'a return of this order'}.`
    const row = await tx.return.create({
      data: {
        orderId: paid.orderId, channel: paid.channel, marketplace: first.marketplace, channelReturnId: paid.channelRefundId, channelRefundId: paid.channelRefundId, status: 'REJECTED', refundStatus: 'REFUNDED', refundCents: paid.amountCents, currencyCode: paid.currencyCode,
        requestedAt: paid.at, refundedAt: paid.at, channelRefundedAt: paid.at, closedAt: paid.at, closedWhy: words, channelData: { restOf: first.id }, notes: paid.note,
        refunds: { create: [{ amountCents: paid.amountCents, currencyCode: paid.currencyCode, channel: paid.channel, channelRefundId: paid.channelRefundId, channelStatus: 'POSTED', channelPostedAt: paid.at, confirmedHow: paid.how, confirmedAt: new Date(), notes: words }] },
      },
      select: { id: true, refunds: { select: { id: true } } },
    })
    const after = { refundId: row.refunds[0].id, amountCents: paid.amountCents, currencyCode: paid.currencyCode, channelRefundId: paid.channelRefundId, how: paid.how }
    await tx.auditLog.create({ data: { userId: null, entityType: 'Return', entityId: first.id, action: 'refund-rest', after: { ...after, restRow: row.id } } })
    await tx.auditLog.create({ data: { userId: null, entityType: 'Return', entityId: row.id, action: 'create', after: { ...after, restOf: first.id } } })
    return { id: row.id, made: true, refundId: row.refunds[0].id }
  }, { maxWait: 10_000, timeout: 30_000 })
}
