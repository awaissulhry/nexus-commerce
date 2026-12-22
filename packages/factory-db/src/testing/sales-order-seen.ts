import { seedHappened } from '../seed-calendar'
import { seedUuid, type SeedContext } from '../seeding'

/**
 * N15 "Not read" (owner round 2026-12-17, Session 3 PR 2; …_sales_order_seen_guards): rows of the new table OrderSeen that no CLI seed
 * writes, for the tests. The generated isolation test (isolation.pg.vitest.test.ts) writes them with this fixture in each tenant, as
 * testing/sales-order-step-set.ts does for its wave. Per tenant of seed/_core.ts, on P1's records:
 *
 *   office   the office member's mark on SEED-SO-0001 (the first row): the row a customer's session must never reach (portal false).
 *   portal   P1's buyer's mark on the same order.
 *   unread   P1's buyer's mark on P1's first request, marked not read by hand after it was opened.
 *
 * Idempotent: each row is written once (skipped when it exists). Needs the sales, the portal sales and the portal identity seeds
 * (seed/sales.ts, seed/portal-sales.ts, seed/portal-auth.ts) of the same namespace first.
 */

// A seen mark HAPPENED: as written, never moved into the future (the guard refuses a seen time in the future; seedAt moved it on).
const T = { opened: seedHappened('2026-11-21T16:00:00.000Z'), marked: seedHappened('2026-11-21T16:30:00.000Z') } as const

export interface OrderSeenFixture {
  readonly tenantId: string
  readonly partyId: string
  readonly orderId: string
  readonly requestId: string
  readonly ids: { readonly office: string; readonly portal: string; readonly unread: string }
}

export async function seedSalesOrderSeen({ db, namespace }: SeedContext): Promise<OrderSeenFixture> {
  const tenantId = seedUuid(namespace, 'tenant')
  const actorId = seedUuid(namespace, 'actor')
  // The office member of seed/auth.ts and P1's buyer of seed/portal-auth.ts.
  const memberId = seedUuid(namespace, 'user:member')
  const buyerId = seedUuid(namespace, 'portal:user:P1:buyer')
  const id = (key: string): string => seedUuid(namespace, `order-seen:${key}`)
  const ids = { office: `00000000${id('office').slice(8)}`, portal: id('portal'), unread: id('unread') } as const
  return db.withScope({ audience: 'office', tenantId, actorId }, (client) =>
    client.$transaction(async (tx) => {
      const order = await tx.salesOrder.findFirst({ where: { number: 'SEED-SO-0001' }, select: { id: true, companyId: true, partyId: true } })
      if (!order) throw new Error('order-seen fixture: needs SEED-SO-0001 (seed/sales.ts) of the same namespace')
      const request = await tx.portalOrderRequest.findFirst({ where: { companyId: order.companyId, partyId: order.partyId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true } })
      if (!request) throw new Error('order-seen fixture: needs a request of P1 (seed/portal-sales.ts) of the same namespace')
      const record = { companyId: order.companyId, partyId: order.partyId }
      const rows = [
        { id: ids.office, ...record, personId: memberId, portal: false, salesOrderId: order.id, seenAt: T.opened },
        { id: ids.portal, ...record, personId: buyerId, portal: true, salesOrderId: order.id, seenAt: T.opened },
        { id: ids.unread, ...record, personId: buyerId, portal: true, requestId: request.id, seenAt: T.opened, markedUnreadAt: T.marked },
      ]
      for (const row of rows) {
        if (await tx.orderSeen.findUnique({ where: { id: row.id }, select: { id: true } })) continue
        await tx.orderSeen.create({ data: row, select: { id: true } })
      }
      return { tenantId, partyId: order.partyId, orderId: order.id, requestId: request.id, ids }
    }),
  )
}
