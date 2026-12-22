import { seed as seedLinksDepth } from '../../seed/links-depth'
import { seed as seedPortalAuth } from '../../seed/portal-auth'
import { seedUuid, type SeedContext } from '../seeding'

/**
 * An answer of a customer that waits some seconds (…_portal_answer_holds_guards, …_portal_answer_ends_guards), for the tests. No CLI seed writes
 * it: the worker would give it. The generated isolation test writes it in each tenant with this fixture. Per tenant of seed/_core.ts:
 *
 *   ApprovalAnswerHold   P1's buyer says yes to the fit sample (seed/links-depth.ts), WAITING — the plain row a generated copy may repeat (the
 *                        isolation test's adjustCopy moves a copy to the other open request made here: one waiting answer per request)
 *   ApprovalRequest      a second open sample request of P1, with no answer
 *
 * Written as the app does: in the tenant's own scope, as the person. Idempotent.
 */
export interface AnswerHoldFixture {
  readonly tenantId: string
  readonly partyId: string
  readonly holdId: string
  readonly freeRequestId: string
}

export async function seedAnswerHold(context: SeedContext): Promise<AnswerHoldFixture> {
  const { db, namespace } = context
  const portal = await seedPortalAuth(context)
  const links = await seedLinksDepth(context)
  const id = (key: string): string => seedUuid(namespace, `answer-hold:${key}`)
  const made: AnswerHoldFixture = { tenantId: seedUuid(namespace, 'tenant'), partyId: seedUuid(namespace, 'party:P1'), holdId: `00000000${id('sample').slice(8)}`, freeRequestId: id('request:free') }
  await db.withScope({ audience: 'office', tenantId: made.tenantId, actorId: portal.userIds.p1Buyer }, async (client) => {
    const asked = await client.approvalRequest.findUniqueOrThrow({ where: { id: links.approvals.sample } })
    const { id: _id, answeredAt: _answeredAt, ...same } = asked
    await client.approvalRequest.createMany({ data: [{ ...same, id: made.freeRequestId, question: 'Approve the second fit sample.' } as never], skipDuplicates: true })
    const now = new Date()
    await client.approvalAnswerHold.createMany({
      data: [{ id: made.holdId, companyId: asked.companyId, partyId: made.partyId, requestId: asked.id, decision: 'APPROVED', heldById: portal.userIds.p1Buyer, signedAs: 'Seed Buyer', requestVersion: asked.version, finalAt: new Date(now.getTime() + 30_000), createdAt: now, updatedAt: now }],
      skipDuplicates: true,
    })
  })
  return made
}
