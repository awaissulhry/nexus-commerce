import { seed as seedAuth } from '../../seed/auth'
import { seed as seedPortalAuth } from '../../seed/portal-auth'
import { seedUuid, type SeedContext } from '../seeding'

/**
 * Rows of the chat's two new tables, that no CLI seed writes: the generated isolation test (isolation.pg.vitest.test.ts) writes them in each
 * tenant. On the thread of the quote SEED Q1 with P1 (seed/threads.ts of the same namespace, before it):
 *
 *   ChatWait    an office person's message to P1 that still waits (the first row, a plain one a copy may repeat), and one of P1's buyer from
 *               the portal, for the factory
 *   MessageOk   the office person's OK under the customer's answer, and the buyer's under the message sent to them
 *
 * That only its writer reads a message that waits is the APP's rule (platform/threads/chat/waiting.pg.vitest.test.ts), not this wall's: the
 * office role reads its whole tenant. Idempotent. Every word is made up.
 */

const AT = new Date('2026-12-22T09:00:00.000Z')
const GOES = new Date('2026-12-22T09:00:10.000Z')

export async function seedChatWaitsOks(context: SeedContext): Promise<void> {
  const { db, namespace } = context
  const office = await seedAuth(context)
  const portal = await seedPortalAuth(context)
  const base = (key: string): string => seedUuid(namespace, key)
  const first = (key: string): string => `00000000${base(`chat-waits-oks:${key}`).slice(8)}`
  const late = (key: string): string => `ffffffff${base(`chat-waits-oks:${key}`).slice(8)}`
  const [companyId, partyId, buyerId] = [base('company:A'), base('party:P1'), portal.userIds.p1Buyer]
  const chat = { companyId, partyId, recordType: 'Quote', recordId: base('quote:Q1'), goesAt: GOES, createdAt: AT, updatedAt: AT }
  const threadId = base('threads:quote:Q1')
  await db.withScope({ audience: 'office', tenantId: base('tenant'), actorId: office.ownerId }, (client) =>
    client.$transaction(async (tx) => {
      await tx.chatWait.createMany({
        data: [
          { id: first('wait:office'), ...chat, authorId: office.ownerId, bodyText: 'Seed: the samples leave on Friday.' },
          { id: late('wait:portal'), ...chat, authorId: buyerId, fromPortal: true, portalCompanyId: companyId, bodyText: 'Seed: may the lining be blue?' },
        ],
        skipDuplicates: true,
      })
      await tx.messageOk.createMany({
        data: [
          { id: first('ok:office'), threadId, messageId: base('threads:message:quote-in'), byKind: 'USER', byId: office.ownerId, at: AT },
          { id: late('ok:portal'), threadId, messageId: base('threads:message:quote-out'), partyId, byKind: 'PARTY', byId: buyerId, at: AT },
        ],
        skipDuplicates: true,
      })
    }),
  )
}
