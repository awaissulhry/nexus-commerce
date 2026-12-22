import { seedUuid, type SeedContext } from '../seeding'

/**
 * Packages a customer asks for (packages.prisma; the guards of …_packages_guards): rows of the new tables for the tests. No CLI seed
 * writes them; the generated isolation test (isolation.pg.vitest.test.ts) writes them with this fixture in each tenant. Per tenant of
 * seed/_core.ts, on P1's SEED-SO-0002 (its BLK line):
 *
 *   Package            P1's Package 1, to a typed address: sent, changed by the office, the change taken back: ASKED again
 *   PackageLine        one BLK 52, not answered now
 *   PackageLineOffer   "without it", offered with the change and closed when it was taken back
 *   PackageStep        its three steps (the second is the first row by id: a copy of the first step would start a package twice)
 *   PackageRule        P1's own rule: two couriers, the factory pays
 *
 * Written as the app does, in the office scope by the seed's actor. The first row of each table (an id that starts with eight zeros) is
 * the plain one a generated copy may repeat (the isolation test's adjustCopy moves the rule to a customer without one). Every word is made
 * up. Idempotent: rows are inserted once (skipped when they exist). Needs the production seed of the same namespace first.
 */

const at = (minute: number): Date => new Date(Date.UTC(2026, 11, 1, 9, minute))

export interface PackagesFixture {
  readonly tenantId: string
  readonly companyId: string
  readonly partyId: string
  readonly ids: { readonly pack: string; readonly line: string; readonly offer: string; readonly rule: string; readonly steps: readonly [string, string, string] }
}

export async function seedPackages(context: SeedContext): Promise<PackagesFixture> {
  const { db, namespace } = context
  const base = (key: string): string => seedUuid(namespace, key)
  const id = (key: string): string => seedUuid(namespace, `packages:${key}`)
  const firstId = (key: string): string => `00000000${id(key).slice(8)}`
  const lateId = (key: string): string => `ffffffff${id(key).slice(8)}`
  const made: PackagesFixture = {
    tenantId: base('tenant'),
    companyId: base('company:A'),
    partyId: base('party:P1'),
    ids: { pack: firstId('pack:1'), line: firstId('line:1'), offer: firstId('offer:1'), rule: firstId('rule:P1'), steps: [lateId('step:1'), firstId('step:2'), lateId('step:3')] },
  }
  const { ids, partyId } = made
  const actor = base('actor')
  const salesOrderLineId = base('production:sales-order:SO-0002:10')
  const to = { from: 'TYPED', name: 'Seed Shop', lines: '1 Seed Street', postcode: '10001', city: 'Seedtown', country: 'IT', phone: null }
  const picture = (state: 'ASKED' | 'CHANGED') => ({
    header: { state, to, courier: 'FACTORY_PICKS', courierName: null, labelFileId: null, payer: 'FACTORY', wantedOn: null, leavesOn: null, whenNotReady: 'ASK', word: null, answerWord: null, refusalCode: null, refusalWords: null },
    lines: [
      {
        id: ids.line,
        place: 'FACTORY',
        warehouseShipmentId: null,
        salesOrderLineId,
        size: '52',
        quantity: 1,
        ...(state === 'CHANGED' ? { answer: 'WAIT_UNTIL', keeps: 0, instead: null, waitUntil: '2026-12-09', readyOn: '2026-12-09', answeredBy: 'OFFICE', offers: [{ id: ids.offer, answer: 'LEFT_OUT', instead: null, waitUntil: null }] } : { answer: null, keeps: null, instead: null, waitUntil: null, readyOn: null, answeredBy: null, offers: [] }),
      },
    ],
  })
  await db.withScope({ audience: 'office', tenantId: made.tenantId, actorId: actor }, (client) =>
    client.$transaction(async (tx) => {
      if (!(await tx.salesOrderLine.findUnique({ where: { id: salesOrderLineId }, select: { id: true } }))) throw new Error('packages fixture: needs SEED-SO-0002 (seed/production.ts) of the same namespace')
      await tx.package.createMany({
        data: [
          {
            id: ids.pack,
            companyId: made.companyId,
            partyId,
            state: 'ASKED',
            madeBy: 'CUSTOMER',
            askedAt: at(0),
            toFrom: 'TYPED',
            toName: to.name,
            toLines: to.lines,
            toPostcode: to.postcode,
            toCity: to.city,
            toCountry: to.country,
            courier: 'FACTORY_PICKS',
            payer: 'FACTORY',
            createdAt: at(0),
            updatedAt: at(20),
          },
        ],
        skipDuplicates: true,
      })
      await tx.packageLine.createMany({ data: [{ id: ids.line, partyId, packageId: ids.pack, seq: 1, place: 'FACTORY', salesOrderLineId, size: '52', quantity: 1, createdAt: at(0), updatedAt: at(20) }], skipDuplicates: true })
      await tx.packageLineOffer.createMany({ data: [{ id: ids.offer, partyId, packageId: ids.pack, lineId: ids.line, seq: 1, answer: 'LEFT_OUT', closedAt: at(20), createdAt: at(10) }], skipDuplicates: true })
      await tx.packageStep.createMany({
        data: [
          { id: ids.steps[0], partyId, packageId: ids.pack, seq: 1, kind: 'ASKED', side: 'CUSTOMER', toState: 'ASKED', picture: picture('ASKED'), at: at(0) },
          { id: ids.steps[1], partyId, packageId: ids.pack, seq: 2, kind: 'CHANGED', side: 'OFFICE', fromState: 'ASKED', toState: 'CHANGED', byUserId: actor, picture: picture('CHANGED'), at: at(10) },
          { id: ids.steps[2], partyId, packageId: ids.pack, seq: 3, kind: 'TAKEN_BACK', side: 'OFFICE', fromState: 'CHANGED', toState: 'ASKED', byUserId: actor, picture: picture('ASKED'), at: at(20) },
        ],
        skipDuplicates: true,
      })
      await tx.packageRule.createMany({ data: [{ id: ids.rule, companyId: made.companyId, partyId, couriers: ['Seed Express', 'Seed Post'], payer: 'FACTORY', createdAt: at(0), updatedAt: at(0), createdById: actor }], skipDuplicates: true })
    }),
  )
  return made
}
