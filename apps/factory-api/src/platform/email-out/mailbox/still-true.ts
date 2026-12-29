import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { recipientRule } from '@nexus/factory-domain/email/recipient-party'
import { askedAlready, claimNow } from '@nexus/factory-domain/receivables/reminders'
import { ASK_AGAIN_AFTER_MS, knownAddressesOf, writtenForOf, type NotTrueAnyMore, type WrittenFor } from '@nexus/factory-domain/email/mailbox'
import { normalizeAddress } from '@nexus/factory-domain/email/rules'
import type { CommandTx } from '../../../core/command'
import { knownReminderOf, openInvoices, readReminder, reminderMailsOf, remindersOf, settingsFor } from '../../../modules/receivables/store'
import { addressOwnership } from '../mis-send/check'
import { placesOf } from './came-back'
import { companyDay } from '../../../core/zones'

/**
 * Is what this mail says still true? With the factory's own mailbox a mail can wait up to three days, and one that did not go can be
 * sent again weeks later. What was right when it was written may be wrong by then, so it is asked again at the last moment: before a
 * mail older than ten minutes leaves (outbound.ts, in the claim), and before "Send again" (delivery/again.ts).
 *
 *   CONTACT_GONE     the person is no active contact (nor portal person) of this customer any more, and was one
 *   ADDRESS_CHANGED  the person is still there, with another address now (a typing mistake put right): never to the old one; a person sees
 *                    both and sends it to the new one (movedOf)
 *   OTHER_CUSTOMER   the address belongs to somebody else's contact now, and nobody allowed exactly that when it was written
 *   NOT_DUE          a payment reminder: paid, partly paid or called off meanwhile
 *   OLD_PAPER        a newer version of the attached paper was made after the mail was written, or the order it confirms was changed
 *   SENT_ANEW        somebody sent the same again (the same paper or the same words) to every person of this mail: it would arrive twice
 *   RECORD_OVER      the order or the purchase order was cancelled after the mail was written
 *
 * Reads only. The answer is a code; the mail then did not go and says it, and a person writes a new one.
 */

type Db = FactoryClient | CommandTx | Prisma.TransactionClient

export interface WrittenMail {
  readonly id: string
  readonly to: readonly string[]
  readonly cc: readonly string[]
  readonly bcc: readonly string[]
  readonly threadId: string | null
  readonly messageId: string | null
  readonly recordType: string | null
  readonly recordId: string | null
  readonly queuedAt: Date
}

/** Is this mail so old that it must be asked? One that leaves within minutes was checked when it was written. */
export const isOldMail = (mail: Pick<WrittenMail, 'queuedAt'>, now: Date): boolean => now.getTime() - mail.queuedAt.getTime() > ASK_AGAIN_AFTER_MS

export async function notTrueAnyMore(db: Db, mail: WrittenMail, now: Date): Promise<NotTrueAnyMore | null> {
  return (await peopleOf(db, mail)) ?? (await recordOf(db, mail, now)) ?? (await paperOf(db, mail)) ?? ((await sentAnew(db, mail)) ? 'SENT_ANEW' : null)
}

async function peopleOf(db: Db, mail: WrittenMail): Promise<NotTrueAnyMore | null> {
  const partyId = mail.threadId ? ((await db.thread.findUnique({ where: { id: mail.threadId }, select: { partyId: true } }))?.partyId ?? null) : null
  if (partyId === null) return null
  const addresses = [...new Set([...mail.to, ...mail.cc, ...mail.bcc].map(normalizeAddress))]
  // A colleague in copy who left the factory reads our customers' mail no more.
  const colleagues = await db.user.findMany({ where: { email: { in: addresses }, audience: 'OFFICE' }, select: { status: true } })
  if (colleagues.some((colleague) => colleague.status === 'DEACTIVATED')) return 'CONTACT_GONE'
  const [contacts, users, ownership] = await Promise.all([
    db.partyContact.findMany({ where: { email: { in: addresses }, partyId }, select: { email: true, status: true } }),
    db.user.findMany({ where: { email: { in: addresses }, partyId, audience: 'PARTNER' }, select: { email: true, status: true } }),
    addressOwnership(db as CommandTx, addresses),
  ])
  const rows = [...contacts.map((row) => ({ email: row.email, active: row.status === 'ACTIVE' })), ...users.map((row) => ({ email: row.email, active: row.status !== 'DEACTIVATED' }))]
  if (addresses.some((address) => rows.some((row) => row.email === address) && !rows.some((row) => row.email === address && row.active))) return 'CONTACT_GONE'
  const written = await writtenDown(db, mail.id)
  const now = await addressesNow(db, partyId, written.writtenFor)
  if (now.some((person) => !person.active)) return 'CONTACT_GONE'
  if (movedAmong(mail, now).length > 0) return 'ADDRESS_CHANGED'
  const { outside, hiddenOutside } = recipientRule({ recordParty: partyId, to: mail.to, cc: mail.cc, bcc: mail.bcc, ownership })
  const others = [...outside, ...hiddenOutside]
  return others.some((other) => !other.parties.every((party) => written.outside.has(`${normalizeAddress(other.address)}|${party}`))) ? 'OTHER_CUSTOMER' : null
}

/** What the mail's first audit row kept when it was written: whom it was for, and the addresses of somebody else a person let through. */
async function writtenDown(db: Db, mailId: string): Promise<{ readonly writtenFor: readonly WrittenFor[]; readonly outside: ReadonlySet<string> }> {
  const first = await db.auditLog.findFirst({ where: { recordType: 'EmailOutbound', recordId: mailId }, orderBy: [{ at: 'asc' }, { id: 'asc' }], select: { after: true } })
  const after = first?.after as { writtenFor?: unknown; sentOutside?: unknown } | null | undefined
  return { writtenFor: writtenForOf(after?.writtenFor), outside: knownAddressesOf(after?.sentOutside) }
}

/** Whom a mail is written for: the customer's contacts and portal people at its addresses, and where each address stands. Kept when it is made. */
export async function writtenForIn(db: Db, partyId: string | null, mail: Pick<WrittenMail, 'to' | 'cc' | 'bcc'>): Promise<readonly WrittenFor[]> {
  const places = placesOf(mail)
  if (partyId === null || places.length === 0) return []
  const email = { in: [...new Set(places.map((place) => place.address))] }
  const [contacts, users] = [
    await db.partyContact.findMany({ where: { partyId, status: 'ACTIVE', email }, select: { id: true, email: true }, orderBy: { id: 'asc' } }),
    await db.user.findMany({ where: { partyId, audience: 'PARTNER', status: { not: 'DEACTIVATED' }, email }, select: { id: true, email: true }, orderBy: { id: 'asc' } }),
  ]
  const at = (kind: WrittenFor['kind'], people: readonly { id: string; email: string | null }[]) => people.flatMap((person) => places.filter((place) => place.address === normalizeAddress(person.email ?? '')).map((place) => ({ kind, id: person.id, at: place.at })))
  // A contact who also signs in has both: the contact stands for them.
  const known = at('CONTACT', contacts)
  return [...known, ...at('USER', users).filter((user) => !known.some((contact) => contact.at === user.at))]
}

interface PersonNow {
  readonly at: string
  readonly active: boolean
  readonly address: string | null
}

async function addressesNow(db: Db, partyId: string, writtenFor: readonly WrittenFor[]): Promise<readonly PersonNow[]> {
  const ids = (kind: WrittenFor['kind']) => writtenFor.filter((row) => row.kind === kind).map((row) => row.id)
  const contacts = ids('CONTACT').length === 0 ? [] : await db.partyContact.findMany({ where: { id: { in: ids('CONTACT') } }, select: { id: true, partyId: true, email: true, status: true } })
  const users = ids('USER').length === 0 ? [] : await db.user.findMany({ where: { id: { in: ids('USER') } }, select: { id: true, partyId: true, email: true, status: true } })
  const people = [...contacts.map((row) => ({ ...row, on: row.status === 'ACTIVE' })), ...users.map((row) => ({ ...row, on: row.status !== 'DEACTIVATED' }))]
  return writtenFor.map((row) => {
    const person = people.find((entry) => entry.id === row.id)
    return { at: row.at, active: person !== undefined && person.on && person.partyId === partyId && !!person.email, address: person?.email ? normalizeAddress(person.email) : null }
  })
}

/** An address of the mail whose person has another one now. */
export interface MovedAddress {
  readonly at: string
  readonly from: string
  readonly to: string
}

const movedAmong = (mail: Pick<WrittenMail, 'to' | 'cc' | 'bcc'>, now: readonly PersonNow[]): MovedAddress[] =>
  placesOf(mail).flatMap(({ at, address }) => {
    const person = now.find((entry) => entry.at === at)
    return person?.active && person.address && person.address !== address ? [{ at, from: address, to: person.address }] : []
  })

/** The addresses of a mail that did not go whose people have others now: shown to who sends it again, never used without their word. */
export async function movedOf(db: Db, mail: Pick<WrittenMail, 'id' | 'to' | 'cc' | 'bcc' | 'threadId'>): Promise<readonly MovedAddress[]> {
  const partyId = mail.threadId ? ((await db.thread.findUnique({ where: { id: mail.threadId }, select: { partyId: true } }))?.partyId ?? null) : null
  return partyId === null ? [] : movedAmong(mail, await addressesNow(db, partyId, (await writtenDown(db, mail.id)).writtenFor))
}

/** The same mail with those addresses put in their places. */
export function withMoved<Mail extends Pick<WrittenMail, 'to' | 'cc' | 'bcc'>>(mail: Mail, moved: readonly MovedAddress[]): Mail {
  const place = (field: 'to' | 'cc' | 'bcc') => mail[field].map((address, index) => moved.find((entry) => entry.at === `${field}/${index}`)?.to ?? address)
  return { ...mail, to: place('to'), cc: place('cc'), bcc: place('bcc') }
}

async function recordOf(db: Db, mail: WrittenMail, now: Date): Promise<NotTrueAnyMore | null> {
  const { recordId, recordType } = mail
  if (!recordId) return null
  if (recordType === 'PaymentReminder') return reminderOver(db, recordId, now)
  const over =
    recordType === 'SalesOrder'
      ? await db.salesOrder.findUnique({ where: { id: recordId }, select: { status: true, closedAt: true } }).then((order) => order && { status: order.status, cancelledAt: order.closedAt })
      : recordType === 'PurchaseOrder'
        ? await db.purchaseOrder.findUnique({ where: { id: recordId }, select: { status: true, cancelledAt: true } })
        : null
  return over?.status === 'CANCELLED' && over.cancelledAt !== null && over.cancelledAt > mail.queuedAt ? 'RECORD_OVER' : null
}

/** Does the customer still owe exactly what this reminder asks for, and did no other mail of the same step reach them (or waits to go)? */
async function reminderOver(db: Db, reminderId: string, now: Date): Promise<NotTrueAnyMore | null> {
  const row = await readReminder(db as CommandTx, reminderId)
  if (!row || row.status === 'CANCELLED' || row.status === 'SKIPPED') return 'NOT_DUE'
  const settings = await settingsFor(db as CommandTx, row.companyId)
  const open = new Map((await openInvoices(db as CommandTx, { invoiceIds: row.invoiceIds, asOf: await companyDay(db as CommandTx, row.companyId, now) })).map((invoice) => [invoice.id, invoice]))
  if (claimNow(knownReminderOf(row), open, settings.ladder) !== row.amountDue) return 'NOT_DUE'
  const others = (await remindersOf(db as CommandTx, row, row.invoiceIds)).filter((other) => other.id !== row.id)
  const mails = await reminderMailsOf(db as CommandTx, others)
  return askedAlready(knownReminderOf(row), others.map((other) => knownReminderOf(other, mails.get(other.id))), open, settings.ladder) ? 'SENT_ANEW' : null
}

const filesOf = async (db: Db, messageId: string | null): Promise<{ readonly files: readonly string[]; readonly words: string | null }> => {
  const message = messageId ? await db.message.findUnique({ where: { id: messageId }, select: { attachmentFileIds: true, bodyText: true } }) : null
  return { files: message?.attachmentFileIds ?? [], words: message?.bodyText ?? null }
}

/**
 * Did somebody send the same again: does EVERY person of this mail stand in later mails of this record (gone, or waiting to go) with the same
 * paper or the same words? One who stands in none of them would get nothing at all, so then this mail still goes.
 */
export async function sentAnew(db: Db, mail: WrittenMail): Promise<boolean> {
  if (!mail.recordType || !mail.recordId) return false
  const later = await db.emailOutbound.findMany({
    where: { recordType: mail.recordType, recordId: mail.recordId, id: { not: mail.id }, queuedAt: { gt: mail.queuedAt }, status: { in: ['QUEUED', 'SENDING', 'SENT', 'DELIVERED'] }, messageId: { not: null } },
    orderBy: { queuedAt: 'desc' },
    take: 50,
    select: { messageId: true, textWithSums: true, to: true, cc: true, bcc: true },
  })
  if (later.length === 0) return false
  const own = await db.emailOutbound.findUnique({ where: { id: mail.id }, select: { textWithSums: true } })
  const { files, words: inTheChat } = await filesOf(db, mail.messageId)
  // Two mails may say the same in the conversation and name other sums.
  const words = own?.textWithSums ?? inTheChat
  const papers = new Set(files.length === 0 ? [] : (await db.generatedDocument.findMany({ where: { fileId: { in: [...files] } }, select: { fileId: true } })).map((paper) => paper.fileId))
  const missing = new Set([...mail.to, ...mail.cc, ...mail.bcc].map(normalizeAddress))
  for (const other of later) {
    const theirs = await filesOf(db, other.messageId)
    if (!theirs.files.some((file) => papers.has(file)) && (words === null || (other.textWithSums ?? theirs.words) !== words)) continue
    for (const address of [...other.to, ...other.cc, ...other.bcc]) missing.delete(normalizeAddress(address))
    if (missing.size === 0) return true
  }
  return false
}

/** Read when asked only: the confirmation's own module sends mail itself. */
const confirmationStands = async (db: Db, orderId: string, fileId: string): Promise<boolean> => (await import('../../../modules/sales/orders-depth/confirmation')).confirmationStands(db, orderId, fileId)

async function paperOf(db: Db, mail: WrittenMail): Promise<NotTrueAnyMore | null> {
  const { files } = await filesOf(db, mail.messageId)
  if (files.length === 0) return null
  const papers = await db.generatedDocument.findMany({ where: { fileId: { in: [...files] } }, select: { fileId: true, recordType: true, recordId: true, kind: true, version: true } })
  for (const paper of papers) {
    if (await db.generatedDocument.findFirst({ where: { recordType: paper.recordType, recordId: paper.recordId, kind: paper.kind, version: { gt: paper.version }, createdAt: { gt: mail.queuedAt } }, select: { id: true } })) return 'OLD_PAPER'
    // A confirmation whose order was changed since, with no newer paper made yet: it would confirm what is no longer agreed.
    if (paper.kind === 'ORDER_CONFIRMATION' && !(await confirmationStands(db, paper.recordId, paper.fileId))) return 'OLD_PAPER'
  }
  return null
}
