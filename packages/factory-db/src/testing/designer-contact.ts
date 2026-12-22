import { seed as seedAuth } from '../../seed/auth'
import { seedUuid, type SeedContext } from '../seeding'

/**
 * The contact of a factory designer with a customer (the guards of …_designer_contact_guards): a row of each new table for the tests. No CLI
 * seed writes them. The generated isolation test (isolation.pg.vitest.test.ts) writes them with this fixture in each tenant. Per tenant of
 * seed/_core.ts and seed/portal-sales.ts (run before it: P1's orders):
 *
 *   DesignerContact   the seed's office member may write to P1, for all its orders, no end, open, by the owner — the first row, the plain one a
 *                     generated copy may repeat (the isolation test's adjustCopy moves a copy to a person with no open contact).
 *   DesignerPass      the member's words for P1 on its order SEED-SO-0001, waiting for the office.
 *
 * Written as the app does, in the office scope. Idempotent: each row is inserted once. Every name is made up.
 */

const AT = new Date('2026-12-22T09:00:00.000Z')

export interface DesignerContactFixture {
  readonly tenantId: string
  readonly partyId: string
  readonly orderId: string
  readonly designerId: string
  readonly ownerId: string
  readonly ids: { readonly contact: string; readonly pass: string }
}

export async function seedDesignerContact(context: SeedContext): Promise<DesignerContactFixture> {
  const { db, namespace } = context
  const people = await seedAuth(context)
  const base = (key: string): string => seedUuid(namespace, key)
  const first = (key: string): string => `00000000${base(`designer-contact:${key}`).slice(8)}`
  const tenantId = base('tenant')
  const partyId = base('party:P1')
  const ids = { contact: first('P1:member:all'), pass: first('P1:member:so1') }
  const orderId = await db.withScope({ audience: 'office', tenantId, actorId: people.ownerId }, async (client) => {
    const order = await client.salesOrder.findFirstOrThrow({ where: { partyId, number: 'SEED-SO-0001' }, select: { id: true } })
    await client.designerContact.createMany({
      data: [{ id: ids.contact, partyId, userId: people.memberId, step: 'WRITE', until: 'NO_END', actId: base('designer-contact:act'), createdById: people.ownerId, createdAt: AT, updatedAt: AT }],
      skipDuplicates: true,
    })
    await client.designerPass.createMany({
      data: [{ id: ids.pass, partyId, userId: people.memberId, recordType: 'SalesOrder', recordId: order.id, kind: 'MESSAGE', state: 'WAITS', bodyText: 'Seed: is the logo on the chest 18 or 22 cm wide?', createdById: people.memberId, createdAt: AT, updatedAt: AT }],
      skipDuplicates: true,
    })
    return order.id
  })
  return { tenantId, partyId, orderId, designerId: people.memberId, ownerId: people.ownerId, ids }
}
