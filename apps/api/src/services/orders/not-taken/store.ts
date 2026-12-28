/**
 * Orders that a channel sent and Nexus could not take in (OrderNotTaken). An order is never lost without a word:
 *
 *   noteNotTaken     a reader could not write an order: one row per order, however often it is read, and ONE notice for the owners.
 *                    Call it OUTSIDE the failed write (that one is rolled back). It throws when even the row cannot be written:
 *                    a reader that goes on by a cursor must stop then, or the order is behind it for ever.
 *   settleNotTaken   the order is in: its row closes by itself.
 *   doneByHand       a person did it on the channel and says so; `undoByHand` takes it back.
 *   openNotTaken     what stands in Orders › Needs you.
 *
 * Nexus asks the channel again by itself while a row is open: again.ts. A reader that fails as a whole (an ended sign-in, no
 * answer) is another thing: Channels says that.
 *
 * A write that failed because the database was busy is written down and tried again, but nobody is told before it has waited half an
 * hour: until then it stands in no list.
 */
import { orderOnChannel } from '@nexus/shared/channel-links'
import type { NotTakenRow } from '@nexus/shared/orders'
import type { Prisma } from '@prisma/client'
import prisma from '../../../db.js'
import { workspaceIdForQuery } from '../../../lib/workspace-context.js'
import { raiseChannelAlertInTx } from '../../cx/channel-alerts.service.js'
import { channelLabel } from '../../pim/matrix-cells.js'

export type ShopChannel = 'AMAZON' | 'EBAY' | 'SHOPIFY' | 'ETSY'
/** Why, in words for people. Never an answer of the channel and never the text of an error: both can carry a buyer's data. */
export interface Reason { code: string; words: string; /** Nothing is wrong with the order: the next try can work. */ busy?: boolean }

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
/** An order that only met a busy database, or a channel without an answer, is told when it has waited this long. */
const QUIET = 30 * MINUTE
/** The pause before Nexus asks again: as long as the order has been waiting, from 2 minutes up to a day. */
export const pauseAfter = (firstAt: Date, now: Date): Date => new Date(now.getTime() + Math.min(DAY, Math.max(2 * MINUTE, now.getTime() - firstAt.getTime())))

const BUSY_CODES = new Set(['P2034', 'P2028', 'P2024', 'P1001', 'P1002', 'P1008', 'P1017'])
/** The database was busy or away for a moment: the same write can work the next time. */
export function isBusy(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code
  if (typeof code === 'string' && BUSY_CODES.has(code)) return true
  const text = error instanceof Error ? error.message : String(error)
  return /\b(40001|40P01|55P03|57014|53300|57P01|57P03)\b/.test(text) || /deadlock detected|could not serialize|lock timeout|canceling statement due to|too many (clients|connections)|connection (terminated|refused|reset)|ECONNREFUSED|ECONNRESET/i.test(text)
}

/** The reason of an error that the writer of an order threw. An error that brings its own words for people says them (`notTaken`). */
export function reasonOf(error: unknown): Reason {
  const own = (error as { notTaken?: Reason } | null)?.notTaken
  if (own?.code && own.words) return own
  if (isBusy(error)) return { code: 'BUSY', words: 'The database was busy. Nexus tries again by itself.', busy: true }
  const name = error instanceof Error ? error.name : ''
  const code = (error as { code?: unknown } | null)?.code
  if (name === 'PrismaClientValidationError') return { code: 'BAD_VALUE', words: 'A value in this order is not one that Nexus can store.' }
  if (typeof code === 'string' && /^(P\d{4}|\d{2}[0-9A-Z]{3})$/.test(code)) return { code, words: `Nexus could not write this order (code ${code}).` }
  return { code: 'NOT_WRITTEN', words: 'Nexus could not write this order.' }
}

export interface NotTakenInput {
  channel: ShopChannel
  connectionId: string | null
  /** The channel's number; null = it sent none. */
  channelOrderId: string | null
  reason: Reason
  /** Shopify: the stored message to run again. */
  eventId?: string | null
}
const keyOf = (input: Pick<NotTakenInput, 'channel' | 'channelOrderId' | 'connectionId'>) => ({ channel: input.channel, channelOrderId: (input.channelOrderId || `unknown:${input.connectionId ?? ''}`).slice(0, 120) })
/** The channel sent an order without a number: there is nothing to ask it for. */
export const hasNumber = (channelOrderId: string): boolean => !channelOrderId.startsWith('unknown:')

export async function noteNotTaken(input: NotTakenInput, now = new Date()): Promise<void> {
  const key = keyOf(input)
  const reason = { code: input.reason.code.slice(0, 80), words: input.reason.words.slice(0, 500) }
  const known = await prisma.order.count({ where: key as Prisma.OrderWhereInput })
  const fresh = { ...reason, connectionId: input.connectionId, eventId: input.eventId ?? null, partly: known > 0, firstAt: now, lastAt: now, times: 1, nextTryAt: hasNumber(key.channelOrderId) ? pauseAfter(now, now) : null }
  await prisma.$transaction(async (tx) => {
    const made = await tx.orderNotTaken.createMany({ skipDuplicates: true, data: [{ ...key, ...fresh }] })
    if (made.count === 0) {
      const again = await tx.orderNotTaken.updateMany({ where: { ...key, settledAt: null }, data: { ...reason, partly: known > 0, lastAt: now, times: { increment: 1 }, ...(input.connectionId ? { connectionId: input.connectionId } : {}), ...(input.eventId ? { eventId: input.eventId } : {}) } })
      // It was in, and a later change cannot be read: open again, as a new one. What a person did by hand stays theirs.
      if (again.count === 0) await tx.orderNotTaken.updateMany({ where: { ...key, settledHow: 'CAME_IN' }, data: { ...fresh, settledAt: null, settledHow: null, settledBy: null, toldAt: null } })
    }
    const row = await tx.orderNotTaken.findFirst({ where: { ...key, settledAt: null }, select: { id: true, toldAt: true, firstAt: true, partly: true } })
    if (!row || row.toldAt || (input.reason.busy && now.getTime() - row.firstAt.getTime() < QUIET)) return
    // Of two readers at the same moment one gets the row: one notice.
    if ((await tx.orderNotTaken.updateMany({ where: { id: row.id, toldAt: null }, data: { toldAt: now } })).count !== 1) return
    await raiseChannelAlertInTx(tx, {
      kind: 'channel-order-ingest-failed', severity: 'danger', title: titleOf({ ...key, partly: row.partly }), body: `${hasNumber(key.channelOrderId) ? `${channelLabel(input.channel)} order ${key.channelOrderId}: ` : ''}${reason.words} It stands in Orders, Needs you, until it is in.`,
      entityType: 'OrderNotTaken', entityId: row.id, href: '/orders', meta: { channel: input.channel, channelOrderId: key.channelOrderId, errorClass: reason.code },
    }, { workspaceId: workspaceIdForQuery(), actorUserId: null, occurrenceId: `order-not-taken:${row.id}:${row.firstAt.toISOString()}` })
  }, { isolationLevel: 'ReadCommitted', maxWait: 5_000, timeout: 15_000 })
}

export const titleOf = (row: { channel: string; channelOrderId: string; partly: boolean }): string => {
  const name = channelLabel(row.channel)
  if (!hasNumber(row.channelOrderId)) return `${name} sent an order without a number, and Nexus could not read it`
  return row.partly ? `Nexus could not read all of ${name} order ${row.channelOrderId}` : `${name} sent an order that Nexus could not read: ${row.channelOrderId}`
}

/** The numbers that wait, for a reader that takes in many orders: one read per run instead of one write per order. */
export async function openNumbers(channel: ShopChannel): Promise<Set<string>> {
  return new Set((await prisma.orderNotTaken.findMany({ where: { channel, settledAt: null }, select: { channelOrderId: true } })).map((row) => row.channelOrderId))
}
/** The order is in, as the channel has it now. Nothing waits for it: nothing is written. */
export async function settleNotTaken(channel: ShopChannel, channelOrderId: string, now = new Date()): Promise<boolean> {
  return (await prisma.orderNotTaken.updateMany({ where: { channel, channelOrderId, settledAt: null }, data: { settledAt: now, settledHow: 'CAME_IN', nextTryAt: null } })).count > 0
}
/**
 * A message of Shopify was written: the row of that same message closes, and with a message that carries the whole order also the
 * row of an earlier one. A refund or a parcel that could not be written stays open until its own message is in.
 */
export async function settleShopifyMessage(input: { channelOrderId: string; eventId: string | null; wholeOrder: boolean }, now = new Date()): Promise<void> {
  const ways: Prisma.OrderNotTakenWhereInput[] = [...(input.eventId ? [{ eventId: input.eventId }] : []), ...(input.wholeOrder ? [{ NOT: [{ code: { startsWith: 'refunds/' } }, { code: { startsWith: 'fulfillment/' } }] }] : [])]
  if (!input.channelOrderId || !ways.length) return
  await prisma.orderNotTaken.updateMany({ where: { channel: 'SHOPIFY', channelOrderId: input.channelOrderId, settledAt: null, OR: ways }, data: { settledAt: now, settledHow: 'CAME_IN', nextTryAt: null } })
}
/** Orders that came in by another way (a second reader, an import): their rows close. A change that could not be read stays open. */
export async function settleArrived(now = new Date()): Promise<number> {
  const open = await prisma.orderNotTaken.findMany({ where: { settledAt: null, partly: false }, select: { channel: true, channelOrderId: true }, take: 500 })
  let closed = 0
  for (const row of await arrived(open)) if (await settleNotTaken(row.channel as ShopChannel, row.channelOrderId, now)) closed++
  return closed
}
type Named = { channel: string; channelOrderId: string }
/** Which of them stand in Nexus, and their id here. */
async function inNexus(rows: readonly Named[]): Promise<(row: Named) => string | null> {
  const found = rows.length ? await prisma.order.findMany({ where: { channelOrderId: { in: rows.map((r) => r.channelOrderId) } }, select: { id: true, channel: true, channelOrderId: true } }) : []
  const ids = new Map(found.map((o) => [`${o.channel} ${o.channelOrderId}`, o.id]))
  return (row) => ids.get(`${row.channel} ${row.channelOrderId}`) ?? null
}
async function arrived<T extends Named>(rows: readonly T[]): Promise<T[]> {
  const idOf = await inNexus(rows)
  return rows.filter((row) => idOf(row))
}

/** "I did it by hand": the row closes and keeps who said it. false = somebody was faster, or the order came in. */
export async function doneByHand(id: string, actor: string | null, now = new Date()): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const closed = await tx.orderNotTaken.updateMany({ where: { id, settledAt: null }, data: { settledAt: now, settledHow: 'BY_HAND', settledBy: actor, nextTryAt: null } })
    if (closed.count !== 1) return false
    const row = await tx.orderNotTaken.findUniqueOrThrow({ where: { id }, select: { channel: true, channelOrderId: true } })
    await tx.auditLog.create({ data: { userId: actor, entityType: 'OrderNotTaken', entityId: id, action: 'done-by-hand', metadata: { channel: row.channel, channelOrderId: row.channelOrderId } } })
    return true
  })
}

/** Undo of "I did it by hand": the row waits again, and Nexus asks for the order again soon. false = it was not closed by hand. */
export async function undoByHand(id: string, actor: string | null, now = new Date()): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const row = await tx.orderNotTaken.findFirst({ where: { id, settledHow: 'BY_HAND' }, select: { channelOrderId: true } })
    if (!row) return false
    const open = await tx.orderNotTaken.updateMany({ where: { id, settledHow: 'BY_HAND' }, data: { settledAt: null, settledHow: null, settledBy: null, nextTryAt: hasNumber(row.channelOrderId) ? new Date(now.getTime() + 2 * MINUTE) : null } })
    if (open.count !== 1) return false
    await tx.auditLog.create({ data: { userId: actor, entityType: 'OrderNotTaken', entityId: id, action: 'done-by-hand-undo', metadata: { channelOrderId: row.channelOrderId } } })
    return true
  })
}

const SHOWN = { id: true, channel: true, connectionId: true, channelOrderId: true, words: true, partly: true, firstAt: true, times: true, nextTryAt: true, connection: { select: { displayName: true } } } satisfies Prisma.OrderNotTakenSelect
/** How many wait per account (Channels): an account with one never says that all is well. */
export async function notTakenByAccount(): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  for (const row of await openNotTaken({ connectionId: { not: null } })) out.set(row.connectionId!, (out.get(row.connectionId!) ?? 0) + 1)
  return out
}
/** The orders that wait for a person: told, not in yet, the oldest first. */
export async function openNotTaken(where: Prisma.OrderNotTakenWhereInput = {}): Promise<NotTakenRow[]> {
  const rows = await prisma.orderNotTaken.findMany({ where: { AND: [{ settledAt: null, toldAt: { not: null } }, where] }, select: SHOWN, orderBy: [{ firstAt: 'asc' }, { id: 'asc' }], take: 200 })
  const idOf = await inNexus(rows)
  return rows.filter((r) => r.partly || !idOf(r)).map((r) => ({
    id: r.id, channel: r.channel, channelName: channelLabel(r.channel), account: r.connection?.displayName ?? null, connectionId: r.connectionId, number: hasNumber(r.channelOrderId) ? r.channelOrderId : null, title: titleOf(r), orderId: idOf(r), why: r.words,
    since: r.firstAt.toISOString(), times: r.times, nextTryAt: r.nextTryAt?.toISOString() ?? null, link: hasNumber(r.channelOrderId) ? orderOnChannel({ channel: r.channel, marketplace: null, number: r.channelOrderId }) : null,
  }))
}
