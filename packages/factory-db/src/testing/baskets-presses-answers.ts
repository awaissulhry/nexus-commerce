import { seed as seedPortalAuth } from '../../seed/portal-auth'
import { seedUuid, type SeedContext } from '../seeding'

/**
 * Rows of four new tables that no CLI seed writes, for the tests: the generated isolation test (isolation.pg.vitest.test.ts) writes them in
 * each tenant, so that each table's wall is proven on rows of both. Written as the app writes them (the guards are on), after the seeds of
 * shipping, receivables, portal-auth and links-depth of the same namespace:
 *
 *   ParcelBasket         one piece of a basket of SEED-WO-0003 lies in the first carton of the draft SEED-SH-0002; its second carton is empty
 *                        (a copied row goes there)
 *   MoneyPress           "Send the reminder" to P1, taken back in time (a copied press waits)
 *   CompanyPart          company A does not show the piece pay
 *   ApprovalAnswerHold   P1's buyer said yes to an open request and took it back; P2's order desk said yes to one of its own (another party of
 *                        the same factory)
 *
 * The first row of each table has an id that starts with eight zeros. Idempotent. Every name and word is made up.
 */

const at = (second: number): Date => new Date(Date.UTC(2026, 11, 22, 9, 0, second))

export interface BasketsPressesAnswersFixture {
  readonly parcelIds: readonly [string, string]
  readonly ids: { readonly basket: string; readonly press: string; readonly part: string; readonly answer: string; readonly answerOfP2: string }
}

export async function seedBasketsPressesAnswers(context: SeedContext): Promise<BasketsPressesAnswersFixture> {
  const { db, namespace } = context
  const people = await seedPortalAuth(context)
  const base = (key: string): string => seedUuid(namespace, key)
  const first = (key: string): string => `00000000${base(`baskets-presses-answers:${key}`).slice(8)}`
  const late = (key: string): string => `ffffffff${base(`baskets-presses-answers:${key}`).slice(8)}`
  const seeded = (key: string): string => `00000000${base(key).slice(8)}`
  const ids = { basket: first('basket'), press: first('press'), part: first('part'), answer: first('answer'), answerOfP2: late('answer:P2') }
  const actorId = base('actor')
  const companyId = base('company:A')
  const [P1, P2] = [base('party:P1'), base('party:P2')]
  const parcelIds = [seeded('shipping:SH-0002:parcel:1'), late('parcel:2')] as const
  await db.withScope({ audience: 'office', tenantId: base('tenant'), actorId }, async (client) => {
    if (await client.moneyPress.findUnique({ where: { id: ids.press }, select: { id: true } })) return
    await client.$transaction(async (tx) => {
      // What lies in a carton.
      const line = await tx.shipmentLine.findUniqueOrThrow({
        where: { id: seeded('shipping:SH-0002:line:BLK-52-JKT-03') },
        select: { siteId: true, partyId: true, shipmentId: true, workOrderId: true, workOrderSizeId: true },
      })
      const bundleId = late('bundle')
      await tx.bundle.create({
        data: { id: bundleId, siteId: line.siteId, workOrderId: line.workOrderId, workOrderSizeId: line.workOrderSizeId, code: 'SEED-BN-CARTON', quantity: 2, createdAt: at(0), updatedAt: at(0), createdById: actorId },
        select: { id: true },
      })
      await tx.parcel.create({ data: { id: parcelIds[1], siteId: line.siteId, partyId: line.partyId, shipmentId: line.shipmentId, seq: 2, createdAt: at(0), updatedAt: at(0), createdById: actorId }, select: { id: true } })
      await tx.parcelBasket.create({ data: { id: ids.basket, ...line, parcelId: parcelIds[0], bundleId, quantity: 1, createdAt: at(0), createdById: actorId }, select: { id: true } })
      // A press that was taken back.
      const reminder = await tx.paymentReminder.findUniqueOrThrow({ where: { id: seeded('receivables:reminder:FT-2026-00001:1') }, select: { id: true, version: true } })
      await tx.moneyPress.create({
        data: { id: ids.press, companyId, partyId: P1, kind: 'REMINDER_SEND', recordId: reminder.id, recordVersion: reminder.version, asked: { channel: 'EMAIL' }, goesAt: at(10), createdAt: at(0), updatedAt: at(0), createdById: actorId },
        select: { id: true },
      })
      await tx.moneyPress.update({ where: { id: ids.press }, data: { status: 'TAKEN_BACK', takenBackAt: at(4), takenBackById: actorId, version: 2, updatedAt: at(4) }, select: { id: true } })
      await tx.companyPart.create({ data: { id: ids.part, companyId, part: 'piecePay', chosen: false, createdAt: at(0), updatedAt: at(0), createdById: actorId }, select: { id: true } })
      // Two answers in the portal, each of its own party's person.
      const asked = (id: string, partyId: string, recordType: string, recordId: string) => ({ id, companyId, partyId, recordType, recordId, kind: 'SAMPLE' as const, question: 'May we go on with this one? (made up)', dueAt: new Date('2027-01-15T17:00:00.000Z'), createdAt: at(0), updatedAt: at(0), createdById: actorId })
      const requests = { p1: late('request:P1'), p2: late('request:P2') }
      const styleId = (await tx.style.findFirstOrThrow({ orderBy: { id: 'asc' }, select: { id: true } })).id
      await tx.approvalRequest.createMany({ data: [asked(requests.p1, P1, 'Style', styleId), asked(requests.p2, P2, 'Style', styleId)] })
      const answer = { companyId, decision: 'APPROVED' as const, requestVersion: 1, finalAt: at(20), createdAt: at(10), updatedAt: at(10) }
      await tx.approvalAnswerHold.create({ data: { id: ids.answer, ...answer, partyId: P1, requestId: requests.p1, heldById: people.userIds.p1Buyer, signedAs: 'Seed Portal Buyer' }, select: { id: true } })
      await tx.approvalAnswerHold.update({ where: { id: ids.answer }, data: { state: 'TAKEN_BACK', endedAt: at(15), endedById: people.userIds.p1Buyer, signedAs: '—', version: 2, updatedAt: at(15) }, select: { id: true } })
      await tx.approvalAnswerHold.create({ data: { id: ids.answerOfP2, ...answer, partyId: P2, requestId: requests.p2, heldById: people.userIds.p2Orders, signedAs: 'Seed Portal Order Desk' }, select: { id: true } })
    })
  })
  return { parcelIds, ids }
}
