import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { inWords, DomainError } from '@nexus/factory-domain/core/errors' // owr-s2-1 O16
import { isUuid } from '@nexus/factory-domain/core/ids'
import type { Grant } from '@nexus/factory-domain/core/permissions'
import { ORDERS_VIEW, ORDERS_VIEW_OWN } from '@nexus/factory-domain/sales/orders/permissions'
import type { CommandTx } from '../../../core/command'
import type { OfficeContext } from '../../../core/context'
import { mayOn, type OrderScope } from './access'

/**
 * owb-of1a (order workflow, plan.md § 5 D R20 "the designer sees only his orders"; the base's `orders.view.own`): the ONE rule of
 * "this person is on this order". S1's thread wall (platform/threads) and S3's Confirm import this file, so it imports only Prisma
 * types, factory-domain and ./access.ts — never a platform or threads file (no import loop).
 *
 * A person is ON an order when they follow it: a RecordFollower row of theirs on the SalesOrder OR on its PortalOrderRequest, any
 * reason, muted too — both ways: a request's follow counts for the order made from it, an order's follow for the request it came from.
 * A row the person made for themselves is no key either: only a row somebody else made (or the system) was given to them.
 * The customer's Factory designer slot (PortalSettings.factoryDesignerId, …BackupId) is NO key (the designer's wall): it says who gets
 * the graphics first; the office gives an order (orders/designer.ts), and only that puts a person on it. A draft the customer did not send
 * is nobody's of ours until then.
 * One thing is not both ways: a CONVERSATION. Who is put on an order later is not put into the talk about the sent order it was made from: that
 * chat is only for whoever was on the sent order itself (`itself`, `followedRequestIds`; asked by platform/threads/order-wall).
 * `maySeeOrder` = orders.view over the order's scope (today's rule), OR orders.view.own over the scope AND on the order.
 */

type Client = FactoryClient | CommandTx

/** The record types of the follow rows that put a person on an order (the threads' own names). */
export const ORDER_RECORD = 'SalesOrder'
export const REQUEST_RECORD = 'PortalOrderRequest'

/** Follow rows that were given to the person: made by somebody else, or by the system. */
const givenTo = (userId: string) => ({ OR: [{ createdById: null }, { createdById: { not: userId } }] }) satisfies Prisma.RecordFollowerWhereInput

const unique = (values: readonly (string | null | undefined)[]): string[] => [...new Set(values.filter((value): value is string => isUuid(value)))]

/** Is the person on this order (or on this Draft/Sent request)? Either id may be given; both name the same pair. */
export async function isOnOrder(client: Client, input: { tenantId: string; userId: string; salesOrderId?: string | null; requestId?: string | null; /** Given to the named record itself: its pair is no way in. */ itself?: boolean }): Promise<boolean> {
  const { tenantId, userId } = input
  if (!isUuid(userId)) return false
  const salesOrderId = isUuid(input.salesOrderId) ? input.salesOrderId : null
  const requestId = isUuid(input.requestId) ? input.requestId : null
  if (!salesOrderId && !requestId) return false
  if (input.itself) {
    const named = [...(salesOrderId ? [{ recordType: ORDER_RECORD, recordId: salesOrderId }] : []), ...(requestId ? [{ recordType: REQUEST_RECORD, recordId: requestId }] : [])]
    return (await client.recordFollower.findFirst({ where: { tenantId, userId, AND: givenTo(userId), OR: named }, select: { id: true } })) !== null
  }
  // The pair: the order's requests and the request's order (one read).
  const requests = await client.portalOrderRequest.findMany({
    where: { tenantId, OR: [...(requestId ? [{ id: requestId }] : []), ...(salesOrderId ? [{ salesOrderId }] : [])] },
    select: { id: true, salesOrderId: true },
  })
  const orderIds = unique([salesOrderId, ...requests.map((request) => request.salesOrderId)])
  const requestIds = unique(requests.map((request) => request.id))
  if (orderIds.length === 0 && requestIds.length === 0) return false
  const followed = await client.recordFollower.findFirst({
    where: {
      tenantId,
      userId,
      AND: givenTo(userId),
      OR: [...(orderIds.length > 0 ? [{ recordType: ORDER_RECORD, recordId: { in: orderIds } }] : []), ...(requestIds.length > 0 ? [{ recordType: REQUEST_RECORD, recordId: { in: requestIds } }] : [])],
    },
    select: { id: true },
  })
  return followed !== null
}

/** `followedRequestIds`: of the requests, those that were given to the person themselves (a conversation asks these). */
export interface OwnOrders {
  readonly salesOrderIds: string[]
  readonly requestIds: string[]
  readonly followedRequestIds: string[]
}

/**
 * Every order and request the person is on, for a list: filter `id in salesOrderIds` (or `requestIds`) IN SQL, before paging.
 * Both ways (a followed request brings its order, a followed order its requests).
 */
export async function ordersUserIsOn(client: Client, input: { tenantId: string; userId: string }): Promise<OwnOrders> {
  const { tenantId, userId } = input
  if (!isUuid(userId)) return { salesOrderIds: [], requestIds: [], followedRequestIds: [] }
  const follows = await client.recordFollower.findMany({ where: { tenantId, userId, ...givenTo(userId), recordType: { in: [ORDER_RECORD, REQUEST_RECORD] } }, select: { recordType: true, recordId: true } })
  const followedOrders = unique(follows.filter((row) => row.recordType === ORDER_RECORD).map((row) => row.recordId))
  const followedRequests = unique(follows.filter((row) => row.recordType === REQUEST_RECORD).map((row) => row.recordId))
  const requestWhere: Prisma.PortalOrderRequestWhereInput[] = [
    ...(followedRequests.length > 0 ? [{ id: { in: followedRequests } }] : []),
    ...(followedOrders.length > 0 ? [{ salesOrderId: { in: followedOrders } }] : []),
  ]
  const requests = requestWhere.length > 0 ? await client.portalOrderRequest.findMany({ where: { tenantId, OR: requestWhere }, select: { id: true, salesOrderId: true } }) : []
  return {
    salesOrderIds: unique([...followedOrders, ...requests.map((request) => request.salesOrderId)]),
    requestIds: unique(requests.map((request) => request.id)),
    followedRequestIds: followedRequests,
  }
}

/** May the office person see this order (or this Draft/Sent request): orders.view over its scope, OR orders.view.own AND on it. */
export async function maySeeOrder(client: Client, context: OfficeContext, input: { scope: OrderScope; salesOrderId?: string | null; requestId?: string | null; itself?: boolean }): Promise<boolean> {
  if (mayOn(context, ORDERS_VIEW, input.scope)) return true
  if (!mayOn(context, ORDERS_VIEW_OWN, input.scope)) return false
  return isOnOrder(client, { tenantId: context.tenantId, userId: context.actorId, salesOrderId: input.salesOrderId ?? null, requestId: input.requestId ?? null, itself: input.itself ?? false })
}

/**
 * Some of the person's grants hold orders.view.own WITHOUT orders.view (the Factory designer): only then does a list read the
 * orders the person is on (an Owner or Read-only holds both in one grant — their orders.view already reaches every such row).
 */
export function seesOwnOrdersOnly(grants: readonly Grant[]): boolean {
  return grants.some((grant) => grant.permissions.includes(ORDERS_VIEW_OWN) && !grant.permissions.includes(ORDERS_VIEW))
}

/** The ids a list adds for orders.view.own (null: the caller holds no such grant, the list is orders.view's alone). */
export async function ownOrdersOf(client: Client, context: OfficeContext): Promise<OwnOrders | null> {
  if (!seesOwnOrdersOnly(context.grants)) return null
  return ordersUserIsOn(client, { tenantId: context.tenantId, userId: context.actorId })
}

// ── owr-s2-1 O16 (plan.md § 3 D11 "designer told 'This order is with sales'"; R5 O16, Decision D4 a) ───────────────────────────────
/**
 * The ONE distinct answer of the order PAGE reads (GET /sales/orders/:orderId, GET /sales/orders/requests/:requestId/band) for a
 * caller who holds orders.view.own over the order's company and customer, NOT orders.view, and is not on it: 403 `forbidden` with
 * ONE issue at `NOT_ON_ORDER_ISSUE` — it tells only that the order exists (she is factory staff): no number, no customer, no field
 * of it. The web maps it to "This order is with sales.". Every other caller and every other read keep their answer (404 for an order
 * out of reach).
 */
export const NOT_ON_ORDER_ISSUE = 'order/notOnIt'
export const ORDER_WITH_SALES = Object.freeze({ en: 'This order is with sales.', it: 'Questo ordine è seguito dalle vendite.' })

export class NotOnOrderError extends DomainError {
  override name = 'NotOnOrderError'
  constructor() {
    super('forbidden', ORDER_WITH_SALES.en, [{ path: NOT_ON_ORDER_ISSUE, ...inWords(ORDER_WITH_SALES.en, ORDER_WITH_SALES.it) }])
  }
}

/** The caller reads orders of this scope only while on them (orders.view.own over it, no orders.view): who gets NotOnOrderError. */
export function seesOnlyWhileOn(context: OfficeContext, scope: OrderScope): boolean {
  return !mayOn(context, ORDERS_VIEW, scope) && mayOn(context, ORDERS_VIEW_OWN, scope)
}
// ── end owr-s2-1 O16
