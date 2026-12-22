import { seed as seedPortalAuth } from '../../seed/portal-auth'
import { seed as seedSales } from '../../seed/sales'
import { seedUuid, type SeedContext } from '../seeding'

/**
 * s2-lines-tabs (session 2 of the Owner round 2026-12-17, PR 3, schema wave "order line ask"): a row of the wave's new table, for the
 * tests. The wave changes no CLI seed, so the generated isolation test (isolation.pg.vitest.test.ts) writes it with this fixture (as
 * testing/returns-grid.ts does for its wave). Per tenant of seed/_core.ts: one new line P1 asks for on its first order of company A whose
 * lines may change (ASKED, in its own words, no grid row key: the first row a generated copy may repeat, as an order takes any number).
 * Written once (skipped when it exists), by P1's portal buyer as the portal does: only the customer inserts an ask, the office reads and
 * answers it. Every word is made up. Runs the sales and portal sign-in seeds of the same namespace first (idempotent).
 */
const ASKED_AT = new Date('2026-12-16T09:00:00.000Z')

export interface LineAskFixture {
  readonly tenantId: string
  readonly companyId: string
  readonly partyId: string
  readonly orderId: string
  readonly askId: string
}

export async function seedLineAsks(context: SeedContext): Promise<LineAskFixture> {
  const { db, namespace } = context
  await seedSales(context)
  const buyerId = (await seedPortalAuth(context)).userIds.p1Buyer
  const id = (key: string): string => seedUuid(namespace, key)
  const tenantId = id('tenant')
  const companyId = id('company:A')
  const partyId = id('party:P1')
  const askId = `00000000${id('line-asks:one').slice(8)}`
  const office = { audience: 'office', tenantId, actorId: id('actor') } as const
  const asBuyer = { audience: 'partner', tenantId, actorId: buyerId, partyId } as const
  const { order, made } = await db.withScope(office, async (client) => ({
    order: await client.salesOrder.findFirstOrThrow({ where: { companyId, partyId, status: { in: ['CONFIRMED', 'IN_PRODUCTION', 'READY'] } }, select: { id: true }, orderBy: { number: 'asc' } }),
    made: await client.orderLineAsk.findUnique({ where: { id: askId }, select: { orderId: true } }),
  }))
  if (!made) {
    await db.withScope(asBuyer, (client) =>
      client.orderLineAsk.create({
        data: { id: askId, companyId, partyId, orderId: order.id, status: 'ASKED', kind: 'DESCRIBED', description: 'Seed: a suit for the new rider', size: '52', quantity: 1, note: 'Seed: the logo on the hump', createdById: buyerId, createdAt: ASKED_AT, updatedAt: ASKED_AT },
        select: { id: true },
      }),
    )
  }
  return { tenantId, companyId, partyId, orderId: made?.orderId ?? order.id, askId }
}
