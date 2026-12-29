/**
 * How long an order must stay in Nexus. No path that deletes an order for good may take one before its day. Two rules, the later
 * day counts:
 *   - every order: 7 years after the sale (the minimum of Settings › Data and privacy); a business may keep it longer, never shorter;
 *   - an order with an invoice or a credit note: 11 years after its last paper. The law wants ten years from the last entry in the
 *     books (Codice civile, art. 2220); the eleventh covers the rest of that year.
 * The database holds the papers too: it refuses to delete an order that still has an invoice, or a refund that still has a credit
 * note (migration 20261225b). So orders go for good only through `deleteOrdersForGood`.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'

export const ORDER_KEEP_MIN_DAYS = 2555
export const PAPER_KEEP_YEARS = 11
const DAY_MS = 24 * 3600_000

type Db = Pick<Prisma.TransactionClient, 'fiscalInvoice' | 'creditNote'>
/** `lastPaper`: the day of its last invoice or credit note, null when it has none. `withLastPaper` reads it. */
export interface KeptOrder { purchaseDate?: Date | null; createdAt: Date; lastPaper: Date | null }
/** The day an order may go, and whether a paper holds it. */
export interface KeepDay { until: Date; paper: boolean }

/** The days this business keeps an order: its own setting, never under the minimum. */
export async function orderKeepDays(db: Pick<typeof prisma, 'dataRetentionPolicy'> = prisma): Promise<number> {
  const row = await db.dataRetentionPolicy.findFirst({ select: { policies: true } })
  const own = Number((row?.policies as Record<string, unknown> | null)?.orders)
  return Number.isFinite(own) && own > ORDER_KEEP_MIN_DAYS ? own : ORDER_KEEP_MIN_DAYS
}

/** The same orders with the day of their last paper: their own invoice, and every credit note of it or of a return of theirs. */
export async function withLastPaper<T extends { id: string }>(orders: readonly T[], db: Db = prisma): Promise<Array<T & { lastPaper: Date | null }>> {
  const ids = orders.map((order) => order.id), last = new Map<string, Date>()
  const seen = (orderId: string | null | undefined, at: Date) => { if (orderId && !(last.get(orderId)! >= at)) last.set(orderId, at) }
  if (ids.length) {
    for (const one of await db.fiscalInvoice.findMany({ where: { orderId: { in: ids } }, select: { orderId: true, issuedAt: true } })) seen(one.orderId, one.issuedAt)
    const notes = await db.creditNote.findMany({
      where: { OR: [{ originalInvoice: { orderId: { in: ids } } }, { refund: { return: { orderId: { in: ids } } } }] },
      select: { issuedAt: true, originalInvoice: { select: { orderId: true } }, refund: { select: { return: { select: { orderId: true } } } } },
    })
    for (const one of notes) { seen(one.originalInvoice?.orderId, one.issuedAt); seen(one.refund.return?.orderId, one.issuedAt) }
  }
  return orders.map((order) => ({ ...order, lastPaper: last.get(order.id) ?? null }))
}

/** Counted from the sale, or from the day Nexus took the order when the sale has no date; and from its last paper. */
export function orderKeepUntil(order: KeptOrder, keepDays: number): KeepDay {
  const sale = new Date((order.purchaseDate ?? order.createdAt).getTime() + keepDays * DAY_MS)
  if (!order.lastPaper) return { until: sale, paper: false }
  const paper = new Date(order.lastPaper)
  paper.setUTCFullYear(paper.getUTCFullYear() + PAPER_KEEP_YEARS)
  return paper > sale ? { until: paper, paper: true } : { until: sale, paper: false }
}

/** Orders split into those that may go for good now and those that must stay, with their day. */
export function splitByKeep<T extends KeptOrder>(orders: readonly T[], keepDays: number, now = Date.now()): { goes: T[]; stays: Array<KeepDay & { order: T }> } {
  const goes: T[] = []
  const stays: Array<KeepDay & { order: T }> = []
  for (const order of orders) {
    const day = orderKeepUntil(order, keepDays)
    if (day.until.getTime() <= now) goes.push(order)
    else stays.push({ order, ...day })
  }
  return { goes, stays }
}

/**
 * Deletes these orders of the trash for good, with their old invoices. Inside a transaction: when one of them left the trash or got a
 * paper a moment ago, nothing goes. Credit notes stay by themselves: they hang on the refund, not on the order.
 */
export async function deleteOrdersForGood(tx: Prisma.TransactionClient, ids: readonly string[], now = new Date()): Promise<number> {
  const old = new Date(now)
  old.setUTCFullYear(old.getUTCFullYear() - PAPER_KEEP_YEARS)
  await tx.fiscalInvoice.deleteMany({ where: { orderId: { in: [...ids] }, issuedAt: { lte: old } } })
  const gone = await tx.order.deleteMany({ where: { id: { in: [...ids] }, deletedAt: { not: null }, fiscalInvoice: { is: null } } })
  if (gone.count !== new Set(ids).size) throw new Error('One of these orders changed a moment ago, so none was deleted. Look again.')
  return gone.count
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const day = (date: Date): string => `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`
export const mustStaySentence = ({ until, paper }: KeepDay): string => paper
  ? `An order with an invoice or a credit note must stay ${PAPER_KEEP_YEARS} years after the last one. This one stays until ${day(until)}.`
  : `Orders must stay at least 7 years. This one stays until ${day(until)}.`
