import { seed as seedPortalAuth } from '../../seed/portal-auth'
import { seedUuid, type SeedContext } from '../seeding'

/**
 * N22 of the Owner round 2026-12-17 ("designers do not see private things"; the guards of …_brand_privacy_guards): a row of the new
 * table for the tests. No CLI seed writes it. The generated isolation test (isolation.pg.vitest.test.ts) writes it with this fixture
 * in each tenant. Per tenant of seed/_core.ts:
 *
 *   DesignerShare   P1 shares its prices with the designers, always (no record), open at version 1, shared by P1's portal buyer
 *                   (seed/portal-auth.ts) — the first row, the plain one a generated copy may repeat (the isolation test's
 *                   adjustCopy moves a copy to a thing with no open share: one open share per brand, thing and record).
 *
 * Written as the app does: in P1's partner scope as its buyer (the office only reads a share; the floor has no grant). Idempotent:
 * the row is inserted once (skipped when it exists). Runs the portal seed it needs of the same namespace first.
 */

const AT = new Date('2026-12-17T10:00:00.000Z')

export interface DesignerShareFixture {
  readonly tenantId: string
  readonly partyId: string
  readonly buyerId: string
  readonly ids: { readonly prices: string }
}

export async function seedDesignerShare(context: SeedContext): Promise<DesignerShareFixture> {
  const { db, namespace } = context
  const portal = await seedPortalAuth(context)
  const base = (key: string): string => seedUuid(namespace, key)
  const id = (key: string): string => seedUuid(namespace, `designer-share:${key}`)
  const firstId = (key: string): string => `00000000${id(key).slice(8)}`
  const made: DesignerShareFixture = {
    tenantId: base('tenant'),
    partyId: base('party:P1'),
    buyerId: portal.userIds.p1Buyer,
    ids: { prices: firstId('P1:price:always') },
  }
  const partner = { audience: 'partner', tenantId: made.tenantId, actorId: made.buyerId, partyId: made.partyId } as const
  await db.withScope(partner, (client) =>
    client.designerShare.createMany({
      data: [{ id: made.ids.prices, partyId: made.partyId, what: 'PRICE', createdById: made.buyerId, createdAt: AT, updatedAt: AT }],
      skipDuplicates: true,
    }),
  )
  return made
}
