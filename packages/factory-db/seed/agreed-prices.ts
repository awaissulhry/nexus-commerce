import { AgreedPriceAskState, AgreedPriceState, MasterStatus, OptionGroupKind, OptionGroupTakes } from '../src/generated/prisma/enums'
import { seedYear } from '../src/seed-calendar'
import { seedUuid, type SeedContext } from '../src/seeding'
import { seed as seedPortalAuth } from './portal-auth'
import { seed as seedProduction } from './production'

/**
 * owr-b-1 (lane owr- "the order workflow, the rest", BASE wave 1; agreed-prices.prisma): the agreed prices of the demo customer P1
 * (SEED-C1 of seed/parties.ts, company A "SCA") for NEXT year, per tenant of seed/_core.ts. Demo data only, never a migration.
 *
 *   leather      a tenant-wide option group "Leather" (SEED-OG-LEATHER, SINGLE, 0 or 1 pick, takes MATERIAL) with two values,
 *                Cowhide (COW) and Kangaroo (KANGAROO), offered by P1's two private-label jackets SEED-JKT-01 (seed/product.ts)
 *                and SEED-JKT-02 (seed/production.ts): the leather an agreed price is for (R3 decision 2 a). No pick is required,
 *                so every seeded order line stays as it is.
 *   steps        P1's quantity steps of next year: from 1, 51 and 101 pieces ("1-50 · 51-100 · 101+").
 *   prices       SEED-JKT-01 in Cowhide: 420.00 (1-50) and 400.00 (51-100) AGREED by P1's portal buyer, 380.00 (101+) an OFFER
 *                that waits for the yes; SEED-JKT-02 in Cowhide: 360.00 and 345.00 AGREED; its 101+ cell has no price yet.
 *   ask          P1's buyer asks a price for SEED-JKT-02 in Cowhide from 101 pieces, wishing 330.00 (OPEN).
 *
 * Written as the app does: the leather, the steps and the prices in the tenant's office scope (the Seed Owner offers), the ask
 * in P1's partner scope (its buyer). The generated isolation tests (src/isolation.pg.vitest.test.ts) copy the FIRST row of each
 * table by id, so the first step, the first (AGREED) price and the OPEN ask get ids that start with eight zeros; the rows in
 * tables other seeds also fill (the option group, its values, the style offers) get ids that start with eight f's. Idempotent:
 * every row is inserted once (skipped when it exists). Every name and amount is made up.
 */

/** Fixed instants of the story (history: they never move). */
const T = {
  library: new Date('2026-11-09T08:00:00.000Z'),
  offered: new Date('2026-11-10T09:00:00.000Z'),
  agreed: new Date('2026-11-11T10:00:00.000Z'),
  asked: new Date('2026-11-12T11:00:00.000Z'),
} as const

export interface AgreedPricesSeed {
  readonly tenantId: string
  readonly companyId: string
  readonly partyId: string
  /** P1's portal buyer (a PARTNER user) and the Seed Owner (an OFFICE user). */
  readonly buyerId: string
  readonly ownerId: string
  readonly year: number
  readonly styles: { readonly jkt01: string; readonly jkt02: string }
  readonly leather: { readonly groupId: string; readonly cow: string; readonly kangaroo: string }
  readonly steps: { readonly from1: string; readonly from51: string; readonly from101: string }
  readonly prices: {
    readonly jkt01From1: string
    readonly jkt01From51: string
    /** The OFFER. */
    readonly jkt01From101: string
    readonly jkt02From1: string
    readonly jkt02From51: string
  }
  readonly askId: string
}

export async function seed(context: SeedContext): Promise<AgreedPricesSeed> {
  const { db, namespace } = context
  const portalAuth = await seedPortalAuth(context)
  const production = await seedProduction(context)
  const id = (key: string): string => seedUuid(namespace, `agreed-prices:${key}`)
  const firstId = (key: string): string => `00000000${id(key).slice(8)}`
  const lateId = (key: string): string => `ffffffff${id(key).slice(8)}`
  const tenantId = seedUuid(namespace, 'tenant')
  const ownerId = seedUuid(namespace, 'actor')
  const companyId = seedUuid(namespace, 'company:A')
  const partyId = seedUuid(namespace, 'party:P1')
  const buyerId = portalAuth.userIds.p1Buyer
  const year = seedYear() + 1
  const office = { audience: 'office', tenantId, actorId: ownerId } as const
  const asBuyer = { audience: 'partner', tenantId, actorId: buyerId, partyId } as const

  const leather = { groupId: lateId('option-group:LEATHER'), cow: lateId('option-value:LEATHER:COW'), kangaroo: lateId('option-value:LEATHER:KANGAROO') }
  const steps = { from1: firstId('step:P1:1'), from51: id('step:P1:51'), from101: id('step:P1:101') }
  const prices = {
    jkt01From1: firstId('price:JKT-01:COW:1'),
    jkt01From51: id('price:JKT-01:COW:51'),
    jkt01From101: id('price:JKT-01:COW:101'),
    jkt02From1: id('price:JKT-02:COW:1'),
    jkt02From51: id('price:JKT-02:COW:51'),
  }
  const askId = firstId('ask:JKT-02:COW:101')

  const styles = await db.withScope(office, async (client) => {
    const jkt01 = await client.style.findFirst({ where: { code: 'SEED-JKT-01' }, select: { id: true } })
    if (!jkt01) throw new Error('agreed-prices seed: needs SEED-JKT-01 (seed/product.ts) of the same namespace')
    return { jkt01: jkt01.id, jkt02: production.styleId }
  })

  await db.withScope(office, (client) =>
    client.$transaction(async (tx) => {
      const stamp = { createdAt: T.library, updatedAt: T.library, createdById: ownerId }
      await tx.optionGroup.createMany({
        data: [
          {
            id: leather.groupId,
            code: 'SEED-OG-LEATHER',
            name: 'Leather',
            nameI18n: { it: 'Pelle', en: 'Leather' },
            description: 'The leather the garment is made in; agreed prices are per leather.',
            kind: OptionGroupKind.SINGLE,
            minPicks: 0,
            maxPicks: 1,
            takes: OptionGroupTakes.MATERIAL,
            ...stamp,
          },
        ],
        skipDuplicates: true,
      })
      await tx.optionValue.createMany({
        data: [
          { id: leather.cow, groupId: leather.groupId, code: 'COW', name: 'Cowhide', nameI18n: { it: 'Vacchetta', en: 'Cowhide' }, seq: 1, ...stamp },
          { id: leather.kangaroo, groupId: leather.groupId, code: 'KANGAROO', name: 'Kangaroo', nameI18n: { it: 'Canguro', en: 'Kangaroo' }, seq: 2, ...stamp },
        ],
        skipDuplicates: true,
      })
      await tx.styleOptionGroup.createMany({
        data: [
          { id: lateId('style-option:JKT-01:LEATHER'), styleId: styles.jkt01, groupId: leather.groupId, seq: 90, status: MasterStatus.ACTIVE, ...stamp },
          { id: lateId('style-option:JKT-02:LEATHER'), styleId: styles.jkt02, groupId: leather.groupId, seq: 90, status: MasterStatus.ACTIVE, ...stamp },
        ],
        skipDuplicates: true,
      })
      await tx.agreedPriceStep.createMany({
        data: [
          { id: steps.from1, partyId, year, fromQty: 1, seq: 0, createdAt: T.offered, updatedAt: T.offered, createdById: ownerId },
          { id: steps.from51, partyId, year, fromQty: 51, seq: 1, createdAt: T.offered, updatedAt: T.offered, createdById: ownerId },
          { id: steps.from101, partyId, year, fromQty: 101, seq: 2, createdAt: T.offered, updatedAt: T.offered, createdById: ownerId },
        ],
        skipDuplicates: true,
      })
      const price = (priceId: string, styleId: string, stepId: string, unitPrice: string, agreed: boolean) => ({
        id: priceId,
        companyId,
        partyId,
        year,
        styleId,
        materialValueId: leather.cow,
        stepId,
        unitPrice,
        currency: 'EUR',
        state: agreed ? AgreedPriceState.AGREED : AgreedPriceState.OFFER,
        offeredAt: T.offered,
        offeredById: ownerId,
        agreedAt: agreed ? T.agreed : null,
        agreedById: agreed ? buyerId : null,
        createdAt: T.offered,
        updatedAt: agreed ? T.agreed : T.offered,
      })
      await tx.agreedPrice.createMany({
        data: [
          price(prices.jkt01From1, styles.jkt01, steps.from1, '420.000000', true),
          price(prices.jkt01From51, styles.jkt01, steps.from51, '400.000000', true),
          price(prices.jkt01From101, styles.jkt01, steps.from101, '380.000000', false),
          price(prices.jkt02From1, styles.jkt02, steps.from1, '360.000000', true),
          price(prices.jkt02From51, styles.jkt02, steps.from51, '345.000000', true),
        ],
        skipDuplicates: true,
      })
    }),
  )

  // P1's buyer asks the factory for a price in the grid's empty cell, in the portal.
  await db.withScope(asBuyer, (client) =>
    client.agreedPriceAsk.createMany({
      data: [
        {
          id: askId,
          partyId,
          year,
          styleId: styles.jkt02,
          materialValueId: leather.cow,
          stepId: steps.from101,
          wish: '330.000000',
          note: 'For the team order of next season, about 120 jackets.',
          askedById: buyerId,
          askedAt: T.asked,
          state: AgreedPriceAskState.OPEN,
          createdAt: T.asked,
          updatedAt: T.asked,
        },
      ],
      skipDuplicates: true,
    }),
  )

  return { tenantId, companyId, partyId, buyerId, ownerId, year, styles, leather, steps, prices, askId }
}
