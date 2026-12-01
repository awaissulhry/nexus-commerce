import type { Prisma } from '../src/generated/prisma/client'
import { seedUuid, type SeedContext } from '../src/seeding'

/**
 * owr-b-36 (lane owr- "the order workflow, the rest", BASE; the lead's decision in LF2 log.md 2026-12-01 09:37): the people of the
 * order the design shows with people, so its order band shows their faces instead of "Add people". Per tenant of seed/_core.ts.
 *
 * The ONE people list of an order is S1's people read (apps/factory-api platform/threads/chat/people.ts): the office people who follow
 * the order or its request (RecordFollower rows naming no party) and its open portal people (OrderPortalPerson rows not ended). The
 * design's People row is `membersOf(o)` (prototype js/core.js:486; js/rec.js:74, js/chat.js:38): "SEED-SO-0107 · Race suits 2027",
 * Confirmed, "4 people" = Bianca Brand (buyer) and Dario Designer (the customer's designer) of Seed Racing, Sam Sales and Dina
 * Designer of the office (js/core.js:279). Its seeded twin is SEED-SO-0001 (the sales seed's order of P1, Confirmed; LF2 look/S2.md
 * S2-12). Made-up people the seeds already have, written as the app writes them (people-write.ts addInCommand):
 *
 *   OrderPortalPerson  P1's portal buyer ("Seed Portal Buyer", ACTIVE) on SEED-SO-0001, open, added by the owner — Bianca.
 *   RecordFollower     the member ("Seed Member", the seed's Sales at company A) follows SEED-SO-0001, reason ADDED by the owner
 *                      (threads followers.ts followInCommand; no party: an office person) — Sam.
 *
 * Left out, no person of the seed stands for them: Dario — P1's other portal person is the INVITED viewer, and the app adds only
 * ACTIVE portal people (the pick list, chat/groups.ts pickListIds); Dina — the seed has no office designer. On the portal the member
 * is "The factory" (the owner gave nobody to P1: no PartyOfficePerson row here). No quiet line, no audit row and no event: the seeds
 * write the rows of a state, as seed/owr-chat-rest.ts writes its group members.
 *
 * A file of its own, never seed/owr-chat-rest.ts: the test fixture src/testing/owr-chat-rest.ts runs that CLI seed and then puts the
 * same buyer on SEED-SO-0001 itself (one open row per order and person: OrderPortalPerson_one_open), so its world stays as it is.
 *
 * It ADDS NOTHING ELSE TO A WORLD (the lead, 2026-12-01): it runs no other seed. Its name sorts LAST (`zz-`), so in the CLI (seed/*.ts in
 * name order) and in every test world that runs all the seeds (e.g. apps/factory-api platform/search/partner/testing/world.ts) the
 * order, the owner, the buyer and the member are there already; it writes its two rows ONLY when all four exist in the tenant, and
 * writes nothing otherwise. Idempotent: createMany … skipDuplicates; on a used database a row the app made already (the same person on
 * the order) is kept and the seed's is skipped.
 */

/** After the order was made (seed/sales.ts T.ordered, 2026-10-30 08:00), before SEED_DAY: the seed never depends on the clock. */
const AT = new Date('2026-10-30T08:10:00.000Z')

export interface OwrOrderPeopleSeed {
  readonly tenantId: string
  readonly salesOrderId: string
  readonly portalPersonIds: readonly string[]
  readonly followerIds: readonly string[]
}

export async function seed(context: SeedContext): Promise<OwrOrderPeopleSeed> {
  const { db, namespace } = context
  const id = (key: string): string => seedUuid(namespace, key)
  // the ids the other seeds give (seed/_core.ts tenant + actor, seed/auth.ts user:member, seed/portal-auth.ts portal:user:P1:buyer,
  // seed/sales.ts sales:SO1, party:P1) — read, never made here
  const tenantId = id('tenant')
  const ownerId = id('actor')
  const memberId = id('user:member')
  const buyerId = id('portal:user:P1:buyer')
  const orderId = id('sales:SO1')
  const p1 = id('party:P1')
  const made: OwrOrderPeopleSeed = { tenantId, salesOrderId: orderId, portalPersonIds: [id('owr:order-people:SO1:buyer')], followerIds: [id('owr:order-people:SO1:member')] }
  const none: OwrOrderPeopleSeed = { ...made, portalPersonIds: [], followerIds: [] }

  const tenant = await db.withScope({ audience: 'platform' }, (client) => client.tenant.findUnique({ where: { id: tenantId }, select: { id: true } })).catch(() => null)
  if (!tenant) return none
  return db.withScope({ audience: 'office', tenantId, actorId: ownerId }, async (client) => {
    const [order, users] = await Promise.all([
      client.salesOrder.findUnique({ where: { id: orderId }, select: { id: true } }),
      client.user.findMany({ where: { id: { in: [ownerId, memberId, buyerId] } }, select: { id: true } }),
    ])
    if (!order || users.length !== 3) return none
    const portalPeople: Prisma.OrderPortalPersonCreateManyInput[] = [
      { id: made.portalPersonIds[0] as string, recordType: 'SalesOrder', recordId: orderId, partyId: p1, userId: buyerId, addedById: ownerId, addedAt: AT },
    ]
    const followers: Prisma.RecordFollowerCreateManyInput[] = [
      { id: made.followerIds[0] as string, recordType: 'SalesOrder', recordId: orderId, userId: memberId, reason: 'ADDED', createdAt: AT, updatedAt: AT, createdById: ownerId },
    ]
    await client.recordFollower.createMany({ data: followers, skipDuplicates: true })
    await client.orderPortalPerson.createMany({ data: portalPeople, skipDuplicates: true })
    return made
  })
}
