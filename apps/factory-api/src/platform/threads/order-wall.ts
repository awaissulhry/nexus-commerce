import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../core/command'
import { actorOf, type OfficeContext, type RequestContext } from '../../core/context'
import type { Actor, Permission } from '@nexus/factory-domain/core/permissions'
import { ORDERS_VIEW, ORDERS_VIEW_OWN } from '@nexus/factory-domain/sales/orders/permissions'
import { mayOn } from '../../modules/sales/orders/access'
import { maySeeOrder, ORDER_RECORD, ownOrdersOf, REQUEST_RECORD, seesOnlyWhileOn, seesOwnOrdersOnly } from '../../modules/sales/orders/on-the-order'
import { mayOnThread, type WallScope } from './records'
import type { RecordRef } from './threads'

/**
 * The designer wall on an order's thread (owb- order workflow, S1 po2.4; plan.md § 5 D, R20 "the designer sees only his orders"; lead
 * 88's ask 2026-11-28 07:27): the thread of a SalesOrder — and of its Draft or Sent order, a PortalOrderRequest — is read in the office
 * only with orders.view over the order's scope, OR orders.view.own while the person is on the order. The ONE rule is S2's
 * (modules/sales/orders/on-the-order.ts `maySeeOrder`: a RecordFollower row on the order or its request, the customer's Factory
 * designer slot) — imported, never copied. Beside threads.read (mayOnThread), never instead of it. Any other record, a portal, a link
 * or the floor: as before. Out of reach = not found (the caller says it), absent from a list.
 * owb-po-f2a (lead 88, end run 2's money wall M07): f1b's narrowing (the wall for own-orders-only readers alone) is undone — it
 * pinned the wrong truth. A reader with neither orders.view nor orders.view.own (an Administrator, a quality inspector …) never
 * reads, lists, counts or writes on an order's thread: who cannot read the order cannot read its thread.
 */

export const ORDER_THREAD_TYPES: ReadonlySet<string> = new Set([ORDER_RECORD, REQUEST_RECORD])

/**
 * Whether the office reader may read this order's thread beside threads.read (true for every other record and reader). The talk about a sent order is
 * only for who was put on that sent order: who is put on the order made from it later never reads what was said before.
 */
export async function orderWallHolds(client: FactoryClient | CommandTx, context: RequestContext, record: RecordRef, scope: WallScope): Promise<boolean> {
  if (context.audience !== 'office' || !ORDER_THREAD_TYPES.has(record.type)) return true
  if (!scope.companyId || !scope.partyId) return false
  return seesPair(client, context as OfficeContext, record, { companyId: scope.companyId, partyId: scope.partyId }, record.type === REQUEST_RECORD)
}

const seesPair = (client: FactoryClient | CommandTx, context: OfficeContext, record: RecordRef, scope: { readonly companyId: string; readonly partyId: string }, itself: boolean): Promise<boolean> =>
  maySeeOrder(client, context, { scope, salesOrderId: record.type === ORDER_RECORD ? record.id : null, requestId: record.type === REQUEST_RECORD ? record.id : null, itself })

/**
 * The wall for what is no conversation (a file, a task, a reminder, a reply's placeholders): only a person who reads orders while on them —
 * a factory designer — is asked whether they are on this one; everybody else keeps the rights of that thing. True for every other record.
 */
export async function ownOrderHolds(client: FactoryClient | CommandTx, context: RequestContext, record: RecordRef, scope: WallScope): Promise<boolean> {
  if (context.audience !== 'office' || !ORDER_THREAD_TYPES.has(record.type) || !seesOwnOrdersOnly(context.grants)) return true
  if (!scope.companyId || !scope.partyId) return false
  return !seesOnlyWhileOn(context as OfficeContext, { companyId: scope.companyId, partyId: scope.partyId }) || seesPair(client, context as OfficeContext, record, { companyId: scope.companyId, partyId: scope.partyId }, false)
}

/** The same question for a list: one read of the orders the person is on (none for anybody but a designer), then a pure check per row. */
export async function ownOrdersFilter(client: FactoryClient | CommandTx, context: RequestContext): Promise<(record: RecordRef, scope: WallScope) => boolean> {
  if (context.audience !== 'office' || !seesOwnOrdersOnly(context.grants)) return () => true
  const office = context as OfficeContext
  const wall = orderWallOf(office, await ownOrdersOf(client, office), 'record')
  return (record, scope) => {
    if (!ORDER_THREAD_TYPES.has(record.type)) return true
    if (!scope.companyId || !scope.partyId) return false
    return !seesOnlyWhileOn(office, { companyId: scope.companyId, partyId: scope.partyId }) || wall(record, scope)
  }
}

/**
 * The same wall for a LIST of threads (unread counts, the waiting list): ONE read of the orders the person is on (S2's `ownOrdersOf`:
 * none for a reader without an own-orders-only grant), then a pure check per thread — in the read, before any paging.
 */
export async function orderWallFilter(client: FactoryClient | CommandTx, context: RequestContext): Promise<(record: RecordRef, scope: WallScope) => boolean> {
  if (context.audience !== 'office') return () => true
  return orderWallOf(context as OfficeContext, await ownOrdersOf(client, context as OfficeContext))
}

/** owr-f1-cap: the same wall over the orders the person is on, already read (`ownOrdersOf`): a caller that needs them twice reads them once. */
export function orderWallOf(office: OfficeContext, own: Awaited<ReturnType<typeof ownOrdersOf>>, /** 'record': the thing itself (a file, a task), not its conversation. */ of: 'talk' | 'record' = 'talk'): (record: RecordRef, scope: WallScope) => boolean {
  const mine = new Set([...(own?.salesOrderIds ?? []), ...((of === 'talk' ? own?.followedRequestIds : own?.requestIds) ?? [])])
  return (record, scope) => {
    if (!ORDER_THREAD_TYPES.has(record.type)) return true
    if (!scope.companyId || !scope.partyId) return false
    const at = { companyId: scope.companyId, partyId: scope.partyId }
    return mayOn(office, ORDERS_VIEW, at) || (own !== null && mayOn(office, ORDERS_VIEW_OWN, at) && mine.has(record.id))
  }
}

// ---- the ONE question ------------------------------------------------------------------------------------------------------------------
/**
 * May this person do `permission` on this conversation: the right on its thread (./records mayOnThread) AND, for an order's or its request's,
 * the right to see that order. Every read that shows a word, a subject or an address of a conversation outside platform/threads asks THIS, or
 * `conversationFilter` for a list: asked alone, mayOnThread shows an order's words to whoever reads conversations and sees no orders. The
 * sweep golden-flow/portal/order-words.pg asks every office read of the app.
 */
export async function mayOnConversation(client: FactoryClient | CommandTx, context: RequestContext, permission: Permission, record: RecordRef, scope: WallScope): Promise<boolean> {
  return mayOnThread(actorOf(context), permission, record.type, scope) && orderWallHolds(client, context, record, scope)
}

/** The same question for a list: one read of the orders the person is on, then a pure check per conversation, before any paging. */
export async function conversationFilter(client: FactoryClient | CommandTx, context: RequestContext, permission: Permission): Promise<(record: RecordRef, scope: WallScope) => boolean> {
  const [actor, wall] = [actorOf(context), await orderWallFilter(client, context)]
  return (record, scope) => mayOnThread(actor, permission, record.type, scope) && wall(record, scope)
}

/** An office person as both ask for them where no session is at hand: a notice, or a mail the worker makes for its reader. */
export function officeReaderOf(actor: Actor, personId: string): OfficeContext {
  if (!actor.tenantId) throw new Error('An office reader belongs to a tenant.')
  return { audience: 'office', tenantId: actor.tenantId, actorId: personId, grants: actor.grants, requestId: 'reader', ...(actor.contacts ? { contacts: actor.contacts } : {}) }
}
