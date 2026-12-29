import type { FactoryClient } from '@nexus/factory-db'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { actorOf, type OfficeContext } from '../../core/context'
import type { CommandTools, CommandTx } from '../../core/command'
import { lastWordOf } from './bare-yes'
import { notHiddenFor, noTakenOutMail } from './chat/deleted'
import { wordsWhere } from './designer-wall'
import { recordLabelOf } from './labels'
import { openedRecord } from './office-record'
import { orderMadeOf } from './records'
import type { RecordRef } from './threads'
import { tellDone } from './work-state'

/**
 * THE TALK BEFORE THE ORDER. A sent order has its own conversation; the order made from it (by our Confirm, or by the customer's yes to our quote) has
 * another. No message is moved or copied: both pages say where the other one is.
 *
 *   on the order's conversation     `before`   the sent order whose talk came before it: opened to read, only by whoever may open that one. Who was put
 *                                              on the order later (./order-wall.ts) is told nothing of it, and neither is anybody when nothing was said.
 *   on the sent order's own         `now`      the order it is now, with its number and a door for who may open it. Nothing new is written there: what is
 *                                              sent about it goes into the order's conversation (./records.ts writePlaceOf).
 */
type Reader = FactoryClient | CommandTx

export interface TalkBefore {
  readonly type: 'PortalOrderRequest'
  readonly id: string
}

export interface NowOrder {
  readonly type: 'SalesOrder'
  /** Null: this reader may not open it. */
  readonly id: string | null
  /** Its number as this reader knows it (the office's; in the portal the customer's own); null: none, or not theirs to read. */
  readonly number: string | null
}

const requestsOf = (client: Reader, orderId: string) => client.portalOrderRequest.findMany({ where: { salesOrderId: orderId }, select: { id: true }, orderBy: [{ sentAt: 'desc' }, { id: 'desc' }] })
const talkOf = (id: string): TalkBefore => ({ type: 'PortalOrderRequest', id })
const opens = async <T>(open: () => Promise<T>): Promise<T | null> => {
  try {
    return await open()
  } catch (error) {
    if (error instanceof NotFoundError) return null
    throw error
  }
}

/** The office's reader on an order: the talk before it, when they may open it and there is a word in it for them. */
async function beforeForOffice(client: Reader, context: OfficeContext, orderId: string): Promise<TalkBefore | null> {
  for (const { id } of await requestsOf(client, orderId)) {
    const found = await opens(() => openedRecord(client, context, talkOf(id)))
    if (!found?.thread) continue
    const words = wordsWhere(actorOf(context), 'PortalOrderRequest', found.scope)
    if (await client.message.findFirst({ where: { AND: [{ threadId: found.thread.id, eventKey: null }, notHiddenFor(context.actorId), words] }, select: { id: true } })) return talkOf(id)
  }
  return null
}

/** The office's reader on a sent order: the order it is now; null: none yet. */
async function nowForOffice(client: Reader, context: OfficeContext, requestId: string): Promise<NowOrder | null> {
  const order = await orderMadeOf(client, talkOf(requestId))
  if (!order) return null
  const open = await opens(() => openedRecord(client, context, order))
  return open ? { type: 'SalesOrder', id: order.id, number: await recordLabelOf(client, order.type, order.id) } : { type: 'SalesOrder', id: null, number: null }
}

/** What an office page of a conversation says of the other one (nothing on any other record). */
export async function talkFor(client: Reader, context: OfficeContext, record: RecordRef): Promise<{ readonly before?: TalkBefore; readonly now?: NowOrder }> {
  const before = record.type === 'SalesOrder' ? await beforeForOffice(client, context, record.id) : null
  const now = record.type === 'PortalOrderRequest' ? await nowForOffice(client, context, record.id) : null
  return { ...(before ? { before } : {}), ...(now ? { now } : {}) }
}

/** How the portal's reader opens a record of theirs: its number as they know it, or not found. */
export type OpenTheirs = (record: RecordRef) => Promise<{ readonly ourRef: string | null }>

/** What a page of the customer's says of the other conversation. */
export async function talkForPortal(client: FactoryClient, personId: string, record: RecordRef, open: OpenTheirs): Promise<{ readonly before?: TalkBefore; readonly now?: NowOrder }> {
  const before = record.type === 'SalesOrder' ? await beforeForPortal(client, personId, record.id, open) : null
  const now = record.type === 'PortalOrderRequest' ? await nowForPortal(client, record.id, open) : null
  return { ...(before ? { before } : {}), ...(now ? { now } : {}) }
}

/** The customer's person on their order. */
async function beforeForPortal(client: FactoryClient, personId: string, orderId: string, open: OpenTheirs): Promise<TalkBefore | null> {
  for (const { id } of await requestsOf(client, orderId)) {
    if (!(await opens(() => open(talkOf(id))))) continue
    const thread = await client.thread.findFirst({ where: { recordType: 'PortalOrderRequest', recordId: id }, select: { id: true } })
    if (thread && (await client.message.findFirst({ where: { AND: [{ threadId: thread.id, audience: 'PARTNER', eventKey: null }, notHiddenFor(personId), noTakenOutMail] }, select: { id: true } }))) return talkOf(id)
  }
  return null
}

/** The customer's person on their sent order. */
async function nowForPortal(client: FactoryClient, requestId: string, open: OpenTheirs): Promise<NowOrder | null> {
  const order = await orderMadeOf(client, talkOf(requestId))
  if (!order) return null
  const theirs = await opens(() => open(order))
  return theirs ? { type: 'SalesOrder', id: order.id, number: theirs.ourRef } : { type: 'SalesOrder', id: null, number: null }
}

/**
 * One of us wrote to the customer in the order's conversation: that answers what they asked in the talk before it too, and nothing can be answered
 * there any more. So that talk is done, as by a press on Done; only when the writer may open it (who was put on the order later does not know of it).
 * What the app or a press sends by itself (a confirmation, an invoice) answers no question: only a message somebody wrote is told here.
 */
export async function answersTalkBefore(tools: Pick<CommandTools, 'tx' | 'now' | 'audit' | 'emit'>, context: OfficeContext, record: RecordRef): Promise<void> {
  if (record.type !== 'SalesOrder') return
  for (const { id } of await requestsOf(tools.tx, record.id)) {
    const found = await opens(() => openedRecord(tools.tx, context, talkOf(id)))
    if (!found?.thread || found.thread.status !== 'OPEN' || (await lastWordOf(tools.tx, found.thread.id))?.direction !== 'INBOUND') continue
    const { count } = await tools.tx.thread.updateMany({ where: { id: found.thread.id, doneAt: null }, data: { doneAt: tools.now, doneById: context.actorId, version: { increment: 1 }, updatedAt: tools.now } })
    if (count === 0) continue
    tools.audit({ action: 'threads.markDone', recordType: 'Thread', recordId: found.thread.id, companyId: found.thread.companyId, siteId: found.thread.siteId, before: { done: false }, after: { done: true, answeredOn: record.id } })
    tellDone(tools, found.thread, found.scope, true)
  }
}
