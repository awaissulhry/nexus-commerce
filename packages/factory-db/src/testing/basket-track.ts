import { seed as seedCore } from '../../seed/_core'
import { seedUuid, type SeedContext } from '../seeding'

/**
 * Session 5 of the Owner round 2026-12-17 (N26, "who had which basket"; the guards of …_baskets_track_guards): a row of the new
 * table for the tests. No CLI seed writes it. The generated isolation test (isolation.pg.vitest.test.ts) writes it with this fixture
 * in each tenant, as testing/floor-baskets.ts does for its wave. Per tenant of seed/_core.ts, at plant A1 of company A, on
 * SEED-WO-0001 and its bundle 1 (seed/production.ts):
 *
 *   BasketTrack   A1's team lead gives bundle 1 at cutting to A1's operator on the cutting tablet (GIVEN; the first row, the plain one
 *                 a generated copy may repeat: the table has no unique key but its id).
 *
 * Written as the app does: in the floor scope of A1 signed in as the lead (the floor inserts at its own site and never reads a row
 * back, so it is written without RETURNING), filed under the work order's company and customer (read in the office scope: the
 * guard checks them). Made-up words and times. Idempotent: the row is inserted once (skipped when it exists). Needs the people and
 * production seeds of the same namespace first.
 */

/** A fixed instant of the day the wave was built (history: it never moves). */
const AT = new Date('2026-12-17T09:30:00.000Z')

export interface BasketTrackFixture {
  readonly tenantId: string
  readonly companyId: string
  /** Plant A1. */
  readonly siteId: string
  /** SEED-WO-0001 (A1), its bundle 1 and its cutting step. */
  readonly workOrderId: string
  readonly bundleId: string
  readonly operationId: string
  /** A1's team lead (who gives), A1's operator (to whom) and the cutting tablet. */
  readonly leadId: string
  readonly operatorId: string
  readonly deviceId: string
  readonly ids: { readonly given: string }
}

export async function seedBasketTrack(context: SeedContext): Promise<BasketTrackFixture> {
  const { db, namespace } = context
  const core = await seedCore(context)
  const base = (key: string): string => seedUuid(namespace, key)
  const id = (key: string): string => seedUuid(namespace, `basket-track:${key}`)
  const firstId = (key: string): string => `00000000${id(key).slice(8)}`
  const made: BasketTrackFixture = {
    tenantId: core.tenantId,
    companyId: base('company:A'),
    siteId: base('site:A1'),
    workOrderId: base('production:work-order:WO-0001'),
    bundleId: base('production:bundle:WO-0001:1'),
    operationId: base('production:WO-0001:operation:10'),
    leadId: base('worker:A1:lead'),
    operatorId: base('worker:A1:operator'),
    deviceId: base('device:A1:cutting'),
    ids: { given: firstId('given:WO-0001:1') },
  }
  const office = { audience: 'office', tenantId: made.tenantId, actorId: core.actorId } as const
  const work = await db.withScope(office, (client) => client.workOrder.findUnique({ where: { id: made.workOrderId }, select: { companyId: true, partyId: true } }))
  const floor = { audience: 'floor', tenantId: made.tenantId, actorId: made.leadId, siteId: made.siteId } as const
  await db.withScope(floor, async (client) => {
    const lead = await client.worker.findUnique({ where: { id: made.leadId }, select: { employeeId: true } })
    const operator = await client.worker.findUnique({ where: { id: made.operatorId }, select: { employeeId: true } })
    if (!work || !lead || !operator) throw new Error("basket-track fixture: needs SEED-WO-0001 (seed/production.ts) and A1's team lead and operator (seed/people.ts) of the same namespace")
    // Insert only: createMany writes no RETURNING (the floor reads no history back).
    await client.basketTrack.createMany({
      data: [
        {
          id: made.ids.given,
          companyId: work.companyId,
          siteId: made.siteId,
          partyId: work.partyId,
          workOrderId: made.workOrderId,
          bundleId: made.bundleId,
          act: 'GIVEN',
          operationId: made.operationId,
          workerId: made.operatorId,
          employeeId: operator.employeeId,
          byWorkerId: made.leadId,
          byEmployeeId: lead.employeeId,
          deviceId: made.deviceId,
          sourceType: 'DispatchAssignment',
          sourceId: id('assignment:WO-0001:1'),
          groupId: id('tap:WO-0001:1'),
          at: AT,
          deviceTime: AT,
        },
      ],
      skipDuplicates: true,
    })
  })
  return made
}
