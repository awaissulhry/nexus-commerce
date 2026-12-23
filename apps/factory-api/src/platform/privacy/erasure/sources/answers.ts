import type { Prisma } from '@nexus/factory-db'
import { kept, ROWS, section, type PersonFacts, type PersonSource, type Reader } from './type'

/**
 * What a person of a customer or a supplier answered, in the portal or through a link (GDPR arts. 15, 17):
 *
 *   ApprovalRequest      the answers they signed: listed, and KEPT (ANSWER_PROOF): the answer and its proof belong to the paper it decided
 *   LinkEvidence         what they did with the links sent to them: listed, and KEPT (ANSWER_PROOF)
 *   ApprovalAnswerHold   the answers that waited some seconds in the portal: listed. An ended one has no name, no words and no proof any more (the
 *                        database's rule), so nothing of it is left to erase; one that waits this second is KEPT, and ends by itself
 *
 * The person is the contact (the links made for them or sent to their address, and the portal sign-ins of that address at their company), or the
 * account itself (kind USER).
 */

const NOBODY: { readonly users: readonly string[]; readonly links: Prisma.OneOffLinkWhereInput | null } = { users: [], links: null }

async function idsOf(db: Reader, person: PersonFacts): Promise<typeof NOBODY> {
  if (person.kind === 'USER') return { users: person.userId ? [person.userId] : [], links: null }
  if (person.kind !== 'CONTACT') return NOBODY
  const { partyId, email } = person
  const sameAddress = email ? ({ equals: email, mode: 'insensitive' } as const) : null
  const users = partyId && sameAddress ? await db.user.findMany({ where: { audience: 'PARTNER', partyId, email: sameAddress }, select: { id: true } }) : []
  return { users: users.map((row) => row.id), links: { OR: [{ contactId: person.recordId }, ...(partyId && sameAddress ? [{ partyId, email: sameAddress }] : [])] } }
}

const signedBy = (who: typeof NOBODY): Prisma.ApprovalRequestWhereInput => ({
  answeredAt: { not: null },
  OR: [{ answeredByUserId: { in: [...who.users] } }, ...(who.links ? [{ answeredViaLink: who.links }] : [])],
})

export const signedAnswers: PersonSource = {
  key: 'signedAnswers',
  kinds: ['CONTACT', 'USER'],
  async collect(db, person) {
    const who = await idsOf(db, person)
    const take = ROWS + 1
    const [signed, waited, done] = await Promise.all([
      db.approvalRequest.findMany({
        where: signedBy(who),
        select: { id: true, kind: true, question: true, status: true, answer: true, typedName: true, answeredAt: true, answerIpHash: true, answerUserAgent: true },
        orderBy: [{ answeredAt: 'asc' }, { id: 'asc' }],
        take,
      }),
      db.approvalAnswerHold.findMany({
        where: { heldById: { in: [...who.users] } },
        select: { id: true, requestId: true, decision: true, answer: true, signedAs: true, state: true, createdAt: true, endedAt: true, ipHash: true, userAgent: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take,
      }),
      who.links
        ? db.linkEvidence.findMany({
            where: { link: who.links },
            select: { id: true, action: true, at: true, typedName: true, ipHash: true, userAgent: true, link: { select: { purpose: true } } },
            orderBy: [{ at: 'asc' }, { id: 'asc' }],
            take,
          })
        : [],
    ])
    return {
      sections: [
        section('answersSigned', 'Answers the person signed (approvals)', signed.map(({ answerIpHash, answerUserAgent, ...row }) => ({ ...row, addressHash: answerIpHash, browser: answerUserAgent }))),
        section('answersThatWaited', 'Answers given in the portal that could still be taken back', waited.map(({ ipHash, userAgent, ...row }) => ({ ...row, addressHash: ipHash, browser: userAgent }))),
        section('linksUsed', 'What was done with the links sent to the person', done.map(({ ipHash, userAgent, link, ...row }) => ({ ...row, link: link.purpose, addressHash: ipHash, browser: userAgent }))),
      ],
      fileRecords: [],
    }
  },
  async plan(db, person) {
    const who = await idsOf(db, person)
    const [signed, waited, done] = await Promise.all([
      db.approvalRequest.findMany({ where: signedBy(who), select: { id: true, answer: true, typedName: true, answerIpHash: true, answerUserAgent: true }, orderBy: [{ answeredAt: 'asc' }, { id: 'asc' }] }),
      db.approvalAnswerHold.findMany({ where: { heldById: { in: [...who.users] }, state: 'WAITING' }, select: { id: true, answer: true, signedAs: true, ipHash: true, userAgent: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
      who.links
        ? db.linkEvidence.findMany({
            where: { link: who.links, OR: [{ typedName: { not: null } }, { ipHash: { not: null } }, { userAgent: { not: null } }] },
            select: { id: true, typedName: true, ipHash: true, userAgent: true },
            orderBy: [{ at: 'asc' }, { id: 'asc' }],
          })
        : [],
    ])
    const filled = (row: Readonly<Record<string, unknown>>, columns: readonly string[]): string[] => columns.filter((column) => row[column] !== null)
    return [
      ...signed.map((row) => kept('ApprovalRequest', row.id, 'ANSWER_PROOF', filled(row, ['typedName', 'answer', 'answerIpHash', 'answerUserAgent']))),
      ...done.map((row) => kept('LinkEvidence', row.id, 'ANSWER_PROOF', filled(row, ['typedName', 'ipHash', 'userAgent']))),
      // It becomes the answer, or is taken back, within seconds: until then nothing of it changes.
      ...waited.map((row) => kept('ApprovalAnswerHold', row.id, 'ANSWER_PROOF', filled(row, ['answer', 'signedAs', 'ipHash', 'userAgent']))),
    ]
  },
}
