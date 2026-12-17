import { seedAt } from '../seed-calendar'
import { seedUuid, type SeedContext } from '../seeding'

/**
 * N16 "Step by hand" (owner round 2026-12-17, Session 3 PR 3; …_sales_order_step_set_guards): rows of the new table
 * SalesOrderStepSet that no CLI seed writes, for the tests. The generated isolation test (isolation.pg.vitest.test.ts) writes them
 * with this fixture in each tenant, as testing/hold-pass.ts does for its wave. Per tenant of seed/_core.ts, on SEED-SO-0001 (P1's,
 * open; seed/sales.ts), by the office:
 *
 *   shown    moved by hand to Delivered, shown to the customer, then undone (the first row).
 *   hidden   moved by hand to Shipped, NOT shown to the customer, then undone: the row the partner's value filter must hide.
 *
 * Both are ended, so the order keeps showing its facts and no other test meets a standing hand step (one may stand per order). A
 * copied row starts standing: the isolation test's adjustCopy clears its end. Every word is made up. Idempotent: each row is written
 * once (skipped when it exists). Needs the sales seed of the same namespace first.
 */

const T = {
  shownSet: seedAt('2026-11-21T15:00:00.000Z'),
  shownEnded: seedAt('2026-11-21T15:10:00.000Z'),
  hiddenSet: seedAt('2026-11-21T15:20:00.000Z'),
  hiddenEnded: seedAt('2026-11-21T15:30:00.000Z'),
} as const

export interface StepSetFixture {
  readonly tenantId: string
  /** SEED-SO-0001 and its customer (P1). */
  readonly orderId: string
  readonly partyId: string
  readonly ids: { readonly shown: string; readonly hidden: string }
}

export async function seedSalesOrderStepSet({ db, namespace }: SeedContext): Promise<StepSetFixture> {
  const tenantId = seedUuid(namespace, 'tenant')
  const actorId = seedUuid(namespace, 'actor')
  const id = (key: string): string => seedUuid(namespace, `step-set:${key}`)
  const ids = { shown: `00000000${id('shown').slice(8)}`, hidden: `ffffffff${id('hidden').slice(8)}` } as const
  return db.withScope({ audience: 'office', tenantId, actorId }, (client) =>
    client.$transaction(async (tx) => {
      const order = await tx.salesOrder.findFirst({ where: { number: 'SEED-SO-0001' }, select: { id: true, companyId: true, partyId: true, status: true } })
      if (!order) throw new Error('step-set fixture: needs SEED-SO-0001 (seed/sales.ts) of the same namespace')
      const rows = [
        { id: ids.shown, step: 'DELIVERED', showCustomer: true, reason: 'Seed: the rider collected it at the counter.', setAt: T.shownSet, endedAt: T.shownEnded },
        { id: ids.hidden, step: 'SHIPPED', showCustomer: false, reason: 'Seed: the courier has it, the customer is told later.', setAt: T.hiddenSet, endedAt: T.hiddenEnded },
      ] as const
      for (const { endedAt, ...row } of rows) {
        if (await tx.salesOrderStepSet.findUnique({ where: { id: row.id }, select: { id: true } })) continue
        // As the app does: the row starts standing, then its end is set once.
        await tx.salesOrderStepSet.create({ data: { ...row, companyId: order.companyId, partyId: order.partyId, orderId: order.id, factStatusAtSet: order.status, setById: actorId }, select: { id: true } })
        await tx.salesOrderStepSet.update({ where: { id: row.id }, data: { endedAt, endedHow: 'UNDONE', endedById: actorId }, select: { id: true } })
      }
      return { tenantId, orderId: order.id, partyId: order.partyId, ids }
    }),
  )
}
