import type { AttentionCandidate } from '@nexus/factory-domain/insights/attention'
import { floorAskWords } from '@nexus/factory-domain/insights/words'
import { PRODUCTION_CALLS_ANSWER } from '@nexus/factory-domain/production/calls/permissions'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import { asksWaiting, waitsForPerson } from '../../production/calls/asks-waiting'
import { seenOrdersWhere } from '../../sales/orders/access'
import { ownOrdersOf } from '../../sales/orders/on-the-order'
import { officeContextOf } from '../viewer'
import { capped, SOURCE_LIMIT, type Source } from './common'

/**
 * A worker's question to the designer (production/calls/asks-waiting.ts): a row for the designers on the order, and while none is on it for the
 * office people who may put one on it — the ones its bell rang for. Only on an order the reader sees; the row names the basket and what it is,
 * never the worker. Answered or given away it is gone. Oldest first.
 */
export const floorAsks: Source = async ({ caller, viewer }) => {
  const context = officeContextOf(caller)
  return caller.withClient(async (db) => {
    const { rows, complete } = capped(await asksWaiting(db, { take: SOURCE_LIMIT + 1, now: viewer.now }), SOURCE_LIMIT)
    if (rows.length === 0) return { kind: 'FLOOR_ASK', candidates: [], complete }
    const seen = seenOrdersWhere(context, await ownOrdersOf(db, context))
    const orders = await db.salesOrder.findMany({ where: { AND: [seen, { id: { in: [...new Set(rows.map((row) => row.orderId))] }, status: { notIn: ['CLOSED', 'CANCELLED'] } }] }, select: { id: true, number: true, companyId: true, partyId: true } })
    const orderOf = new Map(orders.map((order) => [order.id, order]))
    const candidates: AttentionCandidate[] = rows.flatMap((ask) => {
      const order = orderOf.get(ask.orderId)
      if (!order || !waitsForPerson({ id: viewer.personId, actor: viewer.actor }, ask, order)) return []
      return [
        {
          kind: 'FLOOR_ASK' as const,
          state: ask.designers.length > 0 ? 'DESIGNER' : 'OFFICE',
          severity: 'MEDIUM' as const,
          record: { type: 'SalesOrder', id: order.id, label: order.number },
          scope: { companyId: order.companyId, siteId: null, partyId: order.partyId },
          ...floorAskWords({ code: ask.code, said: ask.said, number: order.number, about: ask.about }),
          due: null,
          since: ask.since,
          act: [ask.designers.length > 0 ? PRODUCTION_CALLS_ANSWER : ORDERS_MANAGE],
          // One row for each question: an order may have several.
          subKey: ask.callId,
        },
      ]
    })
    return { kind: 'FLOOR_ASK', candidates, complete }
  })
}
