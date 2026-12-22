import type { FastifyRequest } from 'fastify'
import { THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { isUuid } from '@nexus/factory-domain/core/ids'
import type { LiveView } from '@nexus/factory-domain/events/envelope'
import { designsSomewhere } from '@nexus/factory-domain/threads/designer/contact'
import type { FactoryClient } from '@nexus/factory-db'
import { maySeeOrder, seesOnlyWhileOn } from '../../modules/sales/orders/on-the-order'
import { actorOf, requireContext, type OfficeContext } from '../../core/context'
import { ORDER_THREAD_TYPES, orderWallHolds } from './order-wall'
import { mayOnThread, resolveRecord } from './records'

/**
 * The designer's wall on the live stream (core/sse.ts). A live message holds ids only, and an id opens nothing by itself; still a factory
 * designer's screen is sent the ids of records they may read, and no other: a message that names a record's conversation passes when they read
 * that conversation, and one that names an order (or a sent order) in any field passes when they are on it. Asked per message, so an order
 * given or taken away counts at once. Nobody else pays for it: undefined for every other reader.
 */
export function liveWallOf(request: FastifyRequest): ((view: LiveView) => Promise<boolean>) | undefined {
  const context = requireContext(request)
  if (context.audience !== 'office' || !designsSomewhere(actorOf(context))) return undefined
  return (view) => request.withClient((client) => reaches(client, context, view))
}

async function reaches(client: FactoryClient, context: OfficeContext, view: LiveView): Promise<boolean> {
  const { recordType, recordId } = view.fields as { readonly recordType?: unknown; readonly recordId?: unknown }
  if (typeof recordType === 'string' && typeof recordId === 'string') {
    const record = { type: recordType, id: recordId }
    const scope = await resolveRecord(client, recordType, recordId)
    if (scope ? !mayOnThread(actorOf(context), THREADS_READ, recordType, scope) || !(await orderWallHolds(client, context, record, scope)) : ORDER_THREAD_TYPES.has(recordType)) return false
  }
  const ids = [...new Set([view.subject, ...Object.values(view.fields).flat()].filter((value): value is string => isUuid(value)))]
  if (ids.length === 0) return true
  const orders = await client.salesOrder.findMany({ where: { id: { in: ids } }, select: { id: true, companyId: true, partyId: true } })
  const requests = await client.portalOrderRequest.findMany({ where: { id: { in: ids } }, select: { id: true, companyId: true, partyId: true } })
  const named = [...orders.map(({ id, ...scope }) => ({ scope, salesOrderId: id, requestId: null })), ...requests.map(({ id, ...scope }) => ({ scope, salesOrderId: null, requestId: id }))]
  for (const order of named) if (seesOnlyWhileOn(context, order.scope) && !(await maySeeOrder(client, context, order))) return false
  return true
}
