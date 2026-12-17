import { seed as seedReturns } from '../../seed/returns'
import { seedUuid, type SeedContext } from '../seeding'

/**
 * s4 (session 4 of the Owner round 2026-12-17, schema wave "returns grid 1/1", review #1): rows of the wave's new table and
 * columns, for the tests. The wave changes no CLI seed, so the generated isolation test (isolation.pg.vitest.test.ts) writes
 * them with this fixture (as testing/order-money.ts does for its wave). Per tenant of seed/_core.ts, on P1's undecided rows of
 * open RMAs of company A at site A1:
 *
 *   SEED-RMA-0091        P1's portal request (REQUESTED, channel PORTAL) of two FREE rows in P1's own words: 10 "the zip
 *                        pulls off" (wish REPAIR), 20 "a stitch came loose" (wish NOTICE_ONLY, "Only tell us"). Nothing sold
 *                        named: they take back no piece the isolation copy of SEED-RMA-0001's line needs.
 *   ReturnPriceProposal  P1's amount in force on SEED-RMA-0001's line (BRAND, in the invoice's currency: the first row a
 *                        generated copy may repeat; the isolation test moves the copy to a row with no BRAND amount in force:
 *                        SEED-RMA-0091's row 20, as a row holds one in force per side), the factory's amount in force on
 *                        SEED-RMA-0091's row 10 (FACTORY, in the case's currency: it has no SOLD row, so the customer's) and
 *                        P1's accept of it (BRAND, the same amount, acceptsId: "Agreed").
 *
 * Written as the app does, in the office scope (the portal's amounts too: a portal person's write runs in office scope). The
 * first row of the table (an id that starts with eight zeros) is the plain one a generated copy may repeat; the others start
 * with eight f's. Every word and amount is made up; every time is history (before the day the wave was built). Idempotent: rows
 * are inserted once (skipped when they exist). Runs the returns seed of the same namespace first (idempotent).
 */

/** Fixed instants, before the day the wave was built (history: they never move). */
const AT = {
  asked: new Date('2026-12-10T09:00:00.000Z'),
  brand: new Date('2026-12-10T09:05:00.000Z'),
  factory: new Date('2026-12-11T10:00:00.000Z'),
  accepted: new Date('2026-12-11T15:00:00.000Z'),
} as const

export interface ReturnsGridFixture {
  readonly tenantId: string
  readonly companyId: string
  readonly siteId: string
  readonly partyId: string
  /** SEED-RMA-0001 (AUTHORISED) and its SOLD line (an invoice line of FT-2026-00001). */
  readonly soldReturnId: string
  readonly soldLineId: string
  /** SEED-RMA-0091 (REQUESTED, PORTAL) and its two FREE rows. */
  readonly freeReturnId: string
  readonly freeLineIds: { readonly repair: string; readonly noticeOnly: string }
  /** The amounts: P1's on the SOLD line, the factory's on the free row 10 and P1's accept of it. */
  readonly proposalIds: { readonly brand: string; readonly factory: string; readonly accept: string }
  /** The SOLD line's currency (its invoice's) and the free rows' (the customer's). */
  readonly soldCurrency: string
  readonly freeCurrency: string
}

export async function seedReturnsGrid(context: SeedContext): Promise<ReturnsGridFixture> {
  const { db, namespace } = context
  const returns = await seedReturns(context)
  const id = (key: string): string => seedUuid(namespace, key)
  const firstId = (key: string): string => `00000000${id(`returns-grid:${key}`).slice(8)}`
  const lateId = (key: string): string => `ffffffff${id(`returns-grid:${key}`).slice(8)}`
  const tenantId = id('tenant')
  const actorId = id('actor')
  const made = {
    tenantId,
    companyId: id('company:A'),
    siteId: id('site:A1'),
    partyId: id('party:P1'),
    soldReturnId: returns.waitingReturnId,
    soldLineId: returns.waitingLineId,
    freeReturnId: lateId('RMA-0091'),
    freeLineIds: { repair: lateId('RMA-0091:10'), noticeOnly: lateId('RMA-0091:20') },
    proposalIds: { brand: firstId('amount:RMA-0001:10:brand'), factory: lateId('amount:RMA-0091:10:factory'), accept: lateId('amount:RMA-0091:10:accept') },
  }
  const office = { audience: 'office', tenantId, actorId } as const
  const select = { id: true } as const

  return db.withScope(office, (client) =>
    client.$transaction(async (tx) => {
      const sold = await tx.returnLine.findUniqueOrThrow({ where: { id: made.soldLineId }, select: { invoiceLine: { select: { invoice: { select: { currency: true } } } } } })
      const soldCurrency = sold.invoiceLine?.invoice.currency ?? 'EUR'
      const { currency: freeCurrency } = await tx.party.findUniqueOrThrow({ where: { id: made.partyId }, select: { currency: true } })

      // --- SEED-RMA-0091: P1's portal request of two free rows ------------------------------------------------------------
      if (!(await tx.returnAuthorisation.findUnique({ where: { id: made.freeReturnId }, select }))) {
        await tx.returnAuthorisation.create({
          data: {
            id: made.freeReturnId,
            companyId: made.companyId,
            siteId: made.siteId,
            partyId: made.partyId,
            number: 'SEED-RMA-0091',
            customerRef: 'SEED-GRID-1',
            status: 'REQUESTED',
            channel: 'PORTAL',
            requestedAt: AT.asked,
            createdAt: AT.asked,
            updatedAt: AT.asked,
          },
          select,
        })
        const row = { siteId: made.siteId, partyId: made.partyId, returnId: made.freeReturnId, kind: 'FREE', quantity: 1, reasonCode: 'DEFECT', createdAt: AT.asked, updatedAt: AT.asked } as const
        await tx.returnLine.createMany({
          data: [
            { ...row, id: made.freeLineIds.repair, seq: 10, description: 'Seed: the zip of a jacket bought at the fair pulls off', outcomeWanted: 'REPAIR' },
            { ...row, id: made.freeLineIds.noticeOnly, seq: 20, description: 'Seed: a stitch came loose on the collar', outcomeWanted: 'NOTICE_ONLY' },
          ],
          skipDuplicates: true,
        })
      }

      // --- the amounts: the factory's first, then the accept that names it (the guard reads it) ----------------------------
      await tx.returnPriceProposal.createMany({
        data: [
          {
            id: made.proposalIds.brand,
            companyId: made.companyId,
            partyId: made.partyId,
            returnId: made.soldReturnId,
            returnLineId: made.soldLineId,
            side: 'BRAND',
            amount: 24_000,
            currency: soldCurrency,
            note: 'Seed: what we paid for the jacket.',
            enteredById: actorId,
            createdAt: AT.brand,
          },
          {
            id: made.proposalIds.factory,
            companyId: made.companyId,
            partyId: made.partyId,
            returnId: made.freeReturnId,
            returnLineId: made.freeLineIds.repair,
            side: 'FACTORY',
            amount: 4_000,
            currency: freeCurrency,
            note: 'Seed: a new zip and the work.',
            enteredById: actorId,
            createdAt: AT.factory,
          },
        ],
        skipDuplicates: true,
      })
      await tx.returnPriceProposal.createMany({
        data: [
          {
            id: made.proposalIds.accept,
            companyId: made.companyId,
            partyId: made.partyId,
            returnId: made.freeReturnId,
            returnLineId: made.freeLineIds.repair,
            side: 'BRAND',
            amount: 4_000,
            currency: freeCurrency,
            note: 'Seed: fine for us.',
            acceptsId: made.proposalIds.factory,
            enteredById: actorId,
            createdAt: AT.accepted,
          },
        ],
        skipDuplicates: true,
      })
      return { ...made, soldCurrency, freeCurrency }
    }),
  )
}
