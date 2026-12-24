import type { Prisma } from '@nexus/factory-db'
import { OWN_MAILBOX_REPLY_DOMAIN } from '@nexus/factory-domain/email/mailbox'
import { companyDomainOf, knownSender, replyTokensOf, type SortFacts, type Verdicts } from '@nexus/factory-domain/email-in/rules'
import type { CommandTx } from '../../core/command'
import { orderMadeOf, resolveRecord } from '../threads/records'
import { complaintOfMail } from './matchers/complaint'

/**
 * What the sorting needs to know about one received mail (plan A1 §3.7 "Matching"; COL-020, COL-022, COL-023), read in
 * its tenant inside the sorting command (row-level security: a reply token or a Message-ID of another tenant finds
 * nothing). factory-domain's `sortMail` decides from these facts:
 *   - the thread (and whether its company was put away: then it waits in Mail to sort, never where nobody looks): a recipient `r-<token>@<reply domain>` (the tenant's identities' reply domains), else In-Reply-To and
 *     References against the Message-IDs of the mail we SENT (OUTBOUND messages: `<outboundId@identity domain>`);
 *   - whether the thread knows the sender: an ACTIVE contact of its party, a recipient of its mail, or an address at a
 *     contact's company domain;
 *   - without a thread: the one party the sender is a contact of, and that party's own thread (record type `Party`,
 *     its resolver in threads/records.ts; a party it cannot resolve leaves the mail in triage with the party);
 *   - whether its Message-ID is already a thread message (our own mail come back, or the same mail again).
 * Plus the suggestion kept on the row for a person: the sender's party and contact, else the one party a contact's
 * company domain points at.
 */

/** The party record type whose thread a known sender's mail joins (the parties module's thread resolver). */
export const PARTY_RECORD = 'Party'

export const MAIL_FACTS = {
  id: true,
  status: true,
  companyId: true,
  envelopeTo: true,
  to: true,
  cc: true,
  fromAddress: true,
  emailMessageId: true,
  inReplyTo: true,
  referenceIds: true,
  spfVerdict: true,
  dkimVerdict: true,
  dmarcVerdict: true,
  spamVerdict: true,
  virusVerdict: true,
} as const satisfies Prisma.InboundEmailSelect
export type MailFacts = Prisma.InboundEmailGetPayload<{ select: typeof MAIL_FACTS }>

export const verdictsOf = (row: MailFacts): Verdicts => ({ spf: row.spfVerdict, dkim: row.dkimVerdict, dmarc: row.dmarcVerdict, spam: row.spamVerdict, virus: row.virusVerdict })

const THREAD = { id: true, status: true, partyId: true, recordType: true, recordId: true, company: { select: { status: true } } } as const satisfies Prisma.ThreadSelect
/** The thread as the sorting reads it: `putAway` when its company is not in use any more. */
const factsOfThread = ({ id, status, partyId, company }: Prisma.ThreadGetPayload<{ select: typeof THREAD }>) => ({ id, status, partyId, putAway: company?.status === 'ARCHIVED' })

export interface Suggestion {
  readonly senderPartyId: string | null
  readonly senderContactId: string | null
}

const isPutAway = async (tx: CommandTx, companyId: string | null): Promise<boolean> => companyId !== null && (await tx.company.findUnique({ where: { id: companyId }, select: { status: true } }))?.status === 'ARCHIVED'

/**
 * The thread as the mail is judged by it: the one it will be written into. The talk about a sent order that is an order now is over, so a mail that answers
 * it is the order's: open or closed as the order's thread is (no thread yet: a new one, open).
 */
async function judgedBy(tx: CommandTx, thread: Prisma.ThreadGetPayload<{ select: typeof THREAD }>) {
  const made = await orderMadeOf(tx, { type: thread.recordType, id: thread.recordId })
  if (!made) return factsOfThread(thread)
  const now = await tx.thread.findFirst({ where: { recordType: made.type, recordId: made.id }, select: THREAD })
  return factsOfThread(now ?? { ...thread, status: 'OPEN' })
}

/** The thread the mail names: by reply token first, then by the newest of our own mails it answers. `names`: that thread, where it is judged by another. */
async function namedThread(tx: CommandTx, row: MailFacts): Promise<{ readonly thread: NonNullable<SortFacts['thread']>; readonly names: string } | null> {
  const domains = (await tx.emailIdentity.findMany({ where: { replyDomain: { not: OWN_MAILBOX_REPLY_DOMAIN } }, select: { replyDomain: true }, distinct: ['replyDomain'] })).map((identity) => identity.replyDomain)
  for (const token of replyTokensOf([...row.envelopeTo, ...row.to, ...row.cc], domains)) {
    const thread = await tx.thread.findFirst({ where: { replyToken: token }, select: THREAD })
    if (thread) return { thread: { ...(await judgedBy(tx, thread)), by: 'TOKEN' }, names: thread.id }
  }
  const answered = [...new Set([...(row.inReplyTo ? [row.inReplyTo] : []), ...[...row.referenceIds].reverse()])]
  if (answered.length === 0) return null
  const ours = await tx.message.findMany({ where: { emailMessageId: { in: answered }, direction: 'OUTBOUND' }, select: { threadId: true, emailMessageId: true } })
  for (const messageId of answered) {
    const found = ours.find((message) => message.emailMessageId === messageId)
    if (!found) continue
    const thread = await tx.thread.findUnique({ where: { id: found.threadId }, select: THREAD })
    if (thread) return { thread: { ...(await judgedBy(tx, thread)), by: 'HEADERS' }, names: thread.id }
  }
  return null
}

/**
 * B-TH-033 (WALL-G14, W22): the addresses at the sender's company domain that belong to ANOTHER party — its contacts (any
 * state: a domain once shared stays shared) and its portal people. One is enough: the domain is not the thread's party's
 * alone, so it makes nobody known (`knownSender`).
 */
async function elsewhereAtDomain(tx: CommandTx, sender: string, partyId: string): Promise<string[]> {
  const domain = companyDomainOf(sender)
  if (domain === null) return []
  const at = { endsWith: `@${domain}`, mode: 'insensitive' as const }
  const contact = await tx.partyContact.findFirst({ where: { email: at, partyId: { not: partyId } }, select: { email: true } })
  if (contact?.email) return [contact.email]
  const person = await tx.user.findFirst({ where: { email: at, audience: 'PARTNER', partyId: { not: partyId } }, select: { email: true } })
  return person ? [person.email] : []
}

/**
 * The facts of one mail, and the suggestion for a person. B-W2b-17: `record` is the record whose thread a known sender's
 * mail joins when that is not the party's own (a complaint its subject names, ./matchers/complaint.ts); null: the party's.
 */
export async function sortFactsOf(tx: CommandTx, row: MailFacts & { readonly subject?: string | null }): Promise<{ facts: SortFacts; suggestion: Suggestion; record: { readonly type: string; readonly id: string } | null }> {
  const sender = row.fromAddress
  const duplicate = row.emailMessageId !== null && (await tx.message.findFirst({ where: { emailMessageId: row.emailMessageId }, select: { id: true } })) !== null
  const named = await namedThread(tx, row)
  const thread = named?.thread ?? null
  const senderContacts = sender ? await tx.partyContact.findMany({ where: { email: sender, status: 'ACTIVE' }, select: { id: true, partyId: true }, orderBy: { id: 'asc' } }) : []

  let senderKnown: SortFacts['senderKnown'] = null
  let senderParty: SortFacts['senderParty'] = null
  let suggestion: Suggestion = { senderPartyId: null, senderContactId: null }
  let record: { readonly type: string; readonly id: string } | null = null
  if (named && thread) {
    const contact = senderContacts.find((entry) => entry.partyId === thread.partyId)
    if (contact) suggestion = { senderPartyId: contact.partyId, senderContactId: contact.id }
    if (thread.partyId !== null && sender !== null) {
      const contacts = (await tx.partyContact.findMany({ where: { partyId: thread.partyId, status: 'ACTIVE', email: { not: null } }, select: { email: true } })).map((entry) => entry.email!)
      // B-W2b-168 (COL-060: one thread whichever way the partner answers): the party's portal people answer our mail too.
      contacts.push(...(await tx.user.findMany({ where: { audience: 'PARTNER', partyId: thread.partyId, status: 'ACTIVE' }, select: { email: true } })).map((person) => person.email))
      // Who got a mail of the talk before the order takes part in it still, now that it goes on in the order's conversation.
      const recipient = await tx.emailOutbound.findFirst({ where: { threadId: { in: [thread.id, named.names] }, OR: [{ to: { has: sender } }, { cc: { has: sender } }] }, select: { id: true } })
      senderKnown = knownSender(sender, { contacts, participants: recipient ? [sender] : [], elsewhere: await elsewhereAtDomain(tx, sender, thread.partyId) })
    }
  } else {
    const parties = [...new Set(senderContacts.map((entry) => entry.partyId))]
    if (parties.length === 1) {
      const partyId = parties[0]!
      suggestion = { senderPartyId: partyId, senderContactId: senderContacts.find((entry) => entry.partyId === partyId)!.id }
      const existing = await tx.thread.findFirst({ where: { recordType: PARTY_RECORD, recordId: partyId }, select: THREAD })
      const resolved = existing ? null : await resolveRecord(tx, PARTY_RECORD, partyId)
      const resolvable = existing !== null || resolved !== null
      const putAway = existing ? factsOfThread(existing).putAway : await isPutAway(tx, resolved?.companyId ?? null)
      senderParty = { partyId, thread: resolvable ? { id: existing?.id ?? null, status: existing?.status ?? 'OPEN', putAway } : null }
      // B-W2b-17: an open complaint of this customer that the subject names takes the mail instead of the party's thread.
      const complaint = await complaintOfMail(tx, { subject: row.subject ?? null, partyId })
      if (complaint) {
        record = complaint.record
        senderParty = { partyId, thread: { id: complaint.thread?.id ?? null, status: complaint.thread?.status ?? 'OPEN', putAway: await isPutAway(tx, (await resolveRecord(tx, complaint.record.type, complaint.record.id))?.companyId ?? null) } }
      }
    }
  }
  if (suggestion.senderPartyId === null && sender !== null && senderContacts.length === 0) {
    // Nobody with this address: the one party whose contacts share its company domain is suggested.
    const domain = companyDomainOf(sender)
    if (domain !== null) {
      const parties = await tx.partyContact.findMany({ where: { email: { endsWith: `@${domain}` }, status: 'ACTIVE' }, select: { partyId: true }, distinct: ['partyId'], take: 2 })
      if (parties.length === 1) suggestion = { senderPartyId: parties[0]!.partyId, senderContactId: null }
    }
  }
  return { facts: { verdicts: verdictsOf(row), duplicate, thread, senderKnown, senderParty }, suggestion, record }
}
