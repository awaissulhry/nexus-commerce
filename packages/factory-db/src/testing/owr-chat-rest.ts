import { seed as seedOwrChatRestCli, type OwrChatRestSeed } from '../../seed/owr-chat-rest'
import { seedDepartmentId } from '../../seed/product'
import { seedUuid, type SeedContext } from '../seeding'

/**
 * owr-b-1 (lane owr-, BASE schema wave 1, DB-A a.6; the guards of …_owr_chat_rest_guards): the rows of the new tables that the CLI
 * seed (seed/owr-chat-rest.ts, which this runs first) does not write, for the tests. The generated isolation test
 * (isolation.pg.vitest.test.ts) writes them with this fixture in each tenant, as testing/team-day.ts does for its wave. Per tenant
 * of seed/_core.ts:
 *
 *   OrderPortalPerson    P1's portal buyer on SEED-SO-0001, added by the buyer (the first row).
 *   MessageErasure       P1's buyer deleted for everyone P1's reply on the quote thread (INBOUND, author PARTY: its own party's
 *                        message; the first row).
 *   MessageHide          P1's buyer hid the owner's message sent to P1 (the first row; partyId P1) and the owner hid the office's
 *                        internal note on the quote (no party).
 *   FloorSuggestion      two ideas told at A1 without a name (the floor's insert: no worker, no employee, no device) …
 *   FloorSuggestionSeen  … the first marked seen by the owner (the first row); the second left unseen.
 *   OrderStructure       company A's "Seed own route" structure, its route OWN …
 *   OrderStructureStep   … with two steps: 7 Design (30 minutes) and 8 Molding (4), the first row the first step.
 *
 * Written as the app does: the floor's suggestions in A1's floor scope, the rest in the tenant's office scope (the office writes
 * rows of any person of the tenant). The first rows start with eight zeros, the plain ones a generated copy may repeat (the copy's
 * adjustments are in isolation.pg.vitest.test.ts). Idempotent: every row inserted once (skipped when it exists). Needs the
 * portal-frame seed of the same namespace only where a test copies an erasure (the second P1 message the copy goes to).
 */

const AT = new Date('2026-11-14T10:00:00.000Z')
const later = (minutes: number): Date => new Date(AT.getTime() + minutes * 60_000)

export interface OwrChatRestFixture extends OwrChatRestSeed {
  readonly companyId: string
  /** Plant A1. */
  readonly siteId: string
  readonly ownerId: string
  readonly buyerId: string
  readonly viewerId: string
  readonly salesOrderId: string
  readonly quoteThreadId: string
  readonly messages: { readonly sentToP1: string; readonly replyOfP1: string; readonly officeNote: string }
  readonly ids: {
    readonly orderPerson: string
    readonly erasure: string
    readonly buyerHide: string
    readonly ownerHide: string
    readonly suggestions: readonly [string, string]
    readonly seen: string
    readonly structure: string
    readonly steps: readonly [string, string]
  }
}

export async function seedOwrChatRest(context: SeedContext): Promise<OwrChatRestFixture> {
  const { db, namespace } = context
  const cli = await seedOwrChatRestCli(context)
  const base = (key: string): string => seedUuid(namespace, key)
  const id = (key: string): string => seedUuid(namespace, `owr-fixture:${key}`)
  const firstId = (key: string): string => `00000000${id(key).slice(8)}`
  const made: OwrChatRestFixture = {
    ...cli,
    companyId: base('company:A'),
    siteId: base('site:A1'),
    ownerId: base('actor'),
    buyerId: base('portal:user:P1:buyer'),
    viewerId: base('portal:user:P1:viewer'),
    salesOrderId: base('sales:SO1'),
    quoteThreadId: base('threads:quote:Q1'),
    messages: { sentToP1: base('threads:message:quote-out'), replyOfP1: base('threads:message:quote-in'), officeNote: base('threads:message:quote-note') },
    ids: {
      orderPerson: firstId('order-person:SO1:buyer'),
      erasure: firstId('erasure:quote-in'),
      buyerHide: firstId('hide:quote-out:buyer'),
      ownerHide: id('hide:quote-note:owner'),
      suggestions: [firstId('suggestion:A1:1'), id('suggestion:A1:2')],
      seen: firstId('seen:A1:1'),
      structure: id('structure:own-route'),
      steps: [firstId('structure:own-route:step:1'), id('structure:own-route:step:2')],
    },
  }
  const office = { audience: 'office', tenantId: made.tenantId, actorId: made.ownerId } as const
  const floor = { audience: 'floor', tenantId: made.tenantId, actorId: base('worker:A1:lead'), siteId: made.siteId } as const

  // The floor tells the office two ideas without a name (insert only: the floor reads none back).
  await db.withScope(floor, (client) =>
    client.floorSuggestion.createMany({
      data: [
        { id: made.ids.suggestions[0], companyId: made.companyId, siteId: made.siteId, kind: 'IDEA', words: 'Seed idea: a second hook by the cutting table.', clientEventId: `owr-seed-suggestion-1-${namespace}`, createdAt: AT },
        { id: made.ids.suggestions[1], companyId: made.companyId, siteId: made.siteId, kind: 'IDEA', words: 'Seed idea: a lamp over the sewing line.', clientEventId: `owr-seed-suggestion-2-${namespace}`, createdAt: later(5) },
      ],
      skipDuplicates: true,
    }),
  )

  await db.withScope(office, async (client) => {
    await client.orderPortalPerson.createMany({
      data: [{ id: made.ids.orderPerson, recordType: 'SalesOrder', recordId: made.salesOrderId, partyId: made.partyId, userId: made.buyerId, addedById: made.buyerId, addedAt: AT }],
      skipDuplicates: true,
    })
    await client.messageErasure.createMany({
      data: [{ id: made.ids.erasure, threadId: made.quoteThreadId, messageId: made.messages.replyOfP1, partyId: made.partyId, byId: made.buyerId, at: later(10) }],
      skipDuplicates: true,
    })
    await client.messageHide.createMany({
      data: [
        { id: made.ids.buyerHide, threadId: made.quoteThreadId, messageId: made.messages.sentToP1, userId: made.buyerId, partyId: made.partyId, at: later(11) },
        { id: made.ids.ownerHide, threadId: made.quoteThreadId, messageId: made.messages.officeNote, userId: made.ownerId, at: later(12) },
      ],
      skipDuplicates: true,
    })
    await client.floorSuggestionSeen.createMany({
      data: [{ id: made.ids.seen, siteId: made.siteId, suggestionId: made.ids.suggestions[0], seenById: made.ownerId, seenAt: later(20) }],
      skipDuplicates: true,
    })
    await client.orderStructure.createMany({
      data: [{ id: made.ids.structure, companyId: made.companyId, name: 'Seed own route', routeKind: 'OWN', createdAt: AT, updatedAt: AT, createdById: made.ownerId }],
      skipDuplicates: true,
    })
    await client.orderStructureStep.createMany({
      data: [
        { id: made.ids.steps[0], companyId: made.companyId, structureId: made.ids.structure, seq: 1, departmentId: seedDepartmentId(namespace, 7), minutes: '30.000', createdAt: AT, updatedAt: AT, createdById: made.ownerId },
        { id: made.ids.steps[1], companyId: made.companyId, structureId: made.ids.structure, seq: 2, departmentId: seedDepartmentId(namespace, 8), minutes: '4.000', createdAt: AT, updatedAt: AT, createdById: made.ownerId },
      ],
      skipDuplicates: true,
    })
  })
  return made
}
