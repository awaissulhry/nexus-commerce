/**
 * Returns — a swap stands, and money goes back on the ORDER while nobody says for what. Money of the return itself stops a swap (swap.ts).
 * A sum can be the price of the old size, and then the buyer would get both; it can be the shipping, and then the new size must go. Nexus
 * does not guess: the kept piece waits until a person says "send it" (swapGoesOn) or "stop the swap".
 *
 *   Shopify   an amount without a product, or for pieces that stand in more than one return. It is noted on the open returns of the order
 *             (`refund-sum` in the log of the return): Shopify tells it once, and there is no other row for it
 *   eBay      a refund on the order and not on its return: the money list of eBay (FinancialTransaction, read once a night) shows it, and
 *             no refund in Nexus does
 *
 * The yes of a person counts for the sum they saw (`swap-goes-on` in the log). When more goes back, Nexus asks again.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../../db.js'
import { ACTIVE_REFUND_STATUSES, namelessCents, recordCents } from '../../refunds/refundable.js'
import { MONEY_JOB, moneyWhere } from '../return-facts.js'
import { cash } from './steps.js'

type Db = Prisma.TransactionClient | typeof prisma
const DAY = 86_400_000
const SUM = 'refund-sum'
export const GOES_ON = 'swap-goes-on'

export interface SwapAsk { cents: number; currency: string; /** The day of the last payment. */ at: Date }
/** "€20.00 went back on this order". */
export const wentBack = (ask: Pick<SwapAsk, 'cents' | 'currency'>): string => `${cash(ask)} went back on this order`
export const waitsWords = (size: string, ask: Pick<SwapAsk, 'cents' | 'currency'>): string => `Size ${size} waits: ${wentBack(ask)}. Say in the return if it still goes out.`

/**
 * A payment of Shopify that names no return: written once on each open return of the order it can be for. `skus`: the pieces Shopify names;
 * none = it paid only an amount. It is a note, no refund: the credit note and the numbers of the day never see it.
 */
export async function noteNamelessSum(orderId: string, paid: { refundId: string; skus: readonly string[]; amountCents: number; currencyCode: string; at: Date }): Promise<void> {
  if (!(paid.amountCents > 0)) return
  const open = await prisma.return.findMany({ where: { AND: [{ orderId }, moneyWhere(...MONEY_JOB, 'swapped')] }, select: { id: true, items: { select: { sku: true } } } })
  for (const { id } of open.filter((r) => !paid.skus.length || r.items.some((i) => paid.skus.includes(i.sku)))) {
    await prisma.$transaction(async (tx) => {
      // The row of the return, as the parcel of a swap takes it: the sum is there before the parcel is made, or after it.
      await tx.$queryRaw`SELECT id FROM "Return" WHERE id = ${id} FOR UPDATE`
      if (await tx.auditLog.count({ where: { entityType: 'Return', entityId: id, action: SUM, after: { path: ['refundId'], equals: paid.refundId } } })) return
      await tx.auditLog.create({ data: { userId: null, entityType: 'Return', entityId: id, action: SUM, after: { refundId: paid.refundId, amountCents: paid.amountCents, currencyCode: paid.currencyCode, paidAt: paid.at.toISOString() } } })
    })
  }
}

export interface NotedSum { returnId: string; refundId: string; cents: number; currency: string; at: Date }
/** The payments that were noted on these returns. */
export async function notedSums(returnIds: readonly string[], db: Db = prisma): Promise<NotedSum[]> {
  if (!returnIds.length) return []
  const rows = await db.auditLog.findMany({ where: { entityType: 'Return', entityId: { in: [...returnIds] }, action: SUM }, orderBy: { createdAt: 'asc' }, select: { entityId: true, after: true } })
  return rows.map(({ entityId, after }) => { const a = after as { refundId: string; amountCents: number; currencyCode: string; paidAt: string }; return { returnId: entityId, refundId: a.refundId, cents: a.amountCents, currency: a.currencyCode, at: new Date(a.paidAt) } })
}

/** The kept swaps of these returns that wait for the word of a person, and the sum that they wait for. */
export async function swapAsks(returnIds: readonly string[], db: Db = prisma): Promise<Map<string, SwapAsk>> {
  const out = new Map<string, SwapAsk>()
  if (!returnIds.length) return out
  const rows = await db.return.findMany({ where: { id: { in: [...returnIds] }, closedAt: null, swaps: { some: { state: 'KEPT' } } }, select: { id: true, requestedAt: true, createdAt: true, order: { select: { id: true, currencyCode: true } }, swaps: { where: { state: 'KEPT' }, select: { id: true } } } })
  const ids = rows.map((r) => r.id), orderIds = [...new Set(rows.flatMap((r) => r.order?.id ?? []))]
  if (!orderIds.length) return out
  const [noted, records, own, yes] = await Promise.all([
    notedSums(ids, db),
    db.financialTransaction.findMany({ where: { orderId: { in: orderIds }, transactionType: { in: ['Order', 'Refund'] } }, select: { orderId: true, transactionType: true, currencyCode: true, transactionDate: true, amount: true, amazonMetadata: true } }),
    db.refund.findMany({ where: { return: { orderId: { in: orderIds } }, channelStatus: { in: [...ACTIVE_REFUND_STATUSES] } }, select: { amountCents: true, channelPostedAt: true, createdAt: true, return: { select: { orderId: true } } } }),
    db.auditLog.findMany({ where: { entityType: 'Return', entityId: { in: ids }, action: GOES_ON }, select: { after: true } }),
  ])
  for (const { id, order, requestedAt, createdAt, swaps: [swap] } of rows) {
    if (!order) continue
    const currency = order.currencyCode ?? 'EUR'
    // One day of slack, as the desk counts it (facts.ts, paidThereCents).
    const from = new Date((requestedAt ?? createdAt).getTime() - DAY)
    const list = records.filter((r) => r.orderId === order.id && r.currencyCode === currency)
    const sales = list.filter((r) => r.transactionType === 'Order')
    const seen = list.filter((r) => r.transactionType === 'Refund').map((r) => ({ at: r.transactionDate, cents: recordCents(r, sales) }))
    const mine = own.filter((r) => r.return.orderId === order.id).map((r) => ({ at: r.channelPostedAt ?? r.createdAt, cents: r.amountCents }))
    const sums = noted.filter((s) => s.returnId === id && s.currency === currency)
    const cents = namelessCents(seen, mine, from) + sums.reduce((n, s) => n + s.cents, 0)
    const said = yes.map((y) => y.after as { swapId?: string; amountCents?: number } | null).filter((a) => a?.swapId === swap.id).reduce((n, a) => Math.max(n, a!.amountCents ?? 0), 0)
    if (cents <= said) continue
    const days = [...seen.filter((r) => r.at >= from), ...sums].map((r) => r.at.getTime())
    out.set(id, { cents, currency, at: new Date(Math.max(...days)) })
  }
  return out
}
