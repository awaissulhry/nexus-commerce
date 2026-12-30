import { createHash } from 'node:crypto'
import type { FactoryClient } from '@nexus/factory-db'
import { can, holds } from '@nexus/factory-domain/core/permissions'
import { PAYABLES_MANAGE } from '@nexus/factory-domain/payables/permissions'
import { FILES_UPLOAD, THREADS_POST, THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { ConflictError, DomainError, ForbiddenError, inWords, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { companyDomainOf, type InboundAttachment, type SkipReason } from '@nexus/factory-domain/email-in/rules'
import { normalizeAddress } from '@nexus/factory-domain/email/rules'
import { withoutQuotedSums } from '@nexus/factory-domain/email-in/quoted'
import { forwardedOf, forwardedTextOf, plainSubject } from '@nexus/factory-domain/mail-depth/rules'
import { BROUGHT_MAIL_MAX_BYTES, BROUGHT_MAIL_WORDS, broughtBodyOf, broughtTimeProblem, isCut, type BroughtMailAsk, type BroughtMailRefusal } from '@nexus/factory-domain/threads/brought-mail'
import { cleanBody } from '@nexus/factory-domain/threads/rules'
import { answeredBefore, command, type CommandCaller, type CommandTx } from '../../core/command'
import { actorOf, type OfficeContext } from '../../core/context'
import { serverClock } from '../../core/time'
import { keepParts, recordFiles, storeAccountFor, type StoredPart } from '../email-in/files'
import { parseRawMail, type ParsedMail } from '../email-in/parse'
import { mailsWithSums } from '../email-in/sort'
import { mailboxOf } from '../email-out/mailbox/account'
import { otherCustomers } from '../email-out/mis-send/check'
import { strictestWord } from '../files/known-content'
import { processFiles, type FilesRuntime } from '../files/service'
import { assertTellsCustomer } from './designer-wall'
import { orderWallHolds } from './order-wall'
import { mayOnThread, mayShare, notShareableRefusal, wallScopeOf, writePlaceOf, type WallScope } from './records'
import { replyRefusal } from './replies'
import { contextOf, ensureThread, officeRecord, writeMessage, type RecordRef } from './threads'

/**
 * "They wrote a mail…" (factory-domain threads/brought-mail.ts has the rules in words): what a customer or a supplier wrote to a mailbox that the app
 * does not read, put into the record's conversation by a person. The app opens nothing in that mailbox: the person pastes the words or drops the file.
 *
 *   POST /threads/<type>/<id>/mails/read   the dropped file, only read: who wrote it, when, its words and files, and why one of them cannot be kept. Nothing
 *                                          is kept, nobody is asked for the scanner
 *   POST /threads/<type>/<id>/mails/file   the same file, put in
 *   POST /threads/<type>/<id>/mails/invoices   the e-invoices in it, for the window of Finance that reads them in
 *   POST /threads/<type>/<id>/mails        pasted words, with who wrote them and when
 *
 * Who may: whoever may answer the customer here (threads.post, the order's wall, the designer's wall), and add files where it has some. Then:
 *   whose      its writer is an active contact of THIS conversation's party. The address of another party's contact, or of its own mail domain: refused, and
 *              nobody is told whose it is. Our own mail is refused; one that somebody forwarded to us is the mail inside it.
 *   the wall   words that name another customer, and a file that lies here for somebody else, ask first ("It is the right mail"; the history keeps who said
 *              it); a file that is another customer's own is never taken
 *   files      as those of a received mail: the kinds and sizes files take, the virus scanner before the store, then files of the record shared with its party
 *   the message INBOUND, by the contact, at the time of the mail, with `broughtById`. It goes the way of every received mail (the bell, "waits for us", the
 *              follow-ups) and is never a yes: no approval, price or confirmation reads a mail. Undo: deleted for everyone by whoever put it in (chat/deletions)
 */

const sha256 = (of: string | Buffer): string => createHash('sha256').update(of).digest('hex')

const issueOf = (code: BroughtMailRefusal) => ({ path: `refusal/${code}`, message: BROUGHT_MAIL_WORDS[code].en, words: BROUGHT_MAIL_WORDS[code] })
/** Said in both languages; more than one only for what asks a person. */
const refusal = (code: BroughtMailRefusal, ...more: BroughtMailRefusal[]): DomainError => new DomainError('conflict', BROUGHT_MAIL_WORDS[code].en, [code, ...more].map(issueOf), BROUGHT_MAIL_WORDS[code])

interface Place {
  readonly context: OfficeContext
  readonly record: RecordRef
  readonly scope: WallScope & { readonly partyId: string; readonly companyId: string | null }
}

/** Every gate of an answer to the customer, before anything is read of the mail. */
async function openPlace(caller: CommandCaller, asked: RecordRef): Promise<Place> {
  const context = contextOf(caller)
  if (context.audience !== 'office') throw new ForbiddenError()
  const actor = actorOf(context)
  const { record, thread, scope, on } = await caller.withClient(async (client) => {
    const record = (await writePlaceOf(client, asked)) ?? asked
    const read = await officeRecord(client, record)
    return { record, ...read, on: await orderWallHolds(client, context, record, read.scope) }
  })
  if (!mayOnThread(actor, THREADS_READ, record.type, scope) || !on) throw new NotFoundError('Record not found.')
  if (!mayOnThread(actor, THREADS_POST, record.type, scope)) throw new ForbiddenError()
  if (!mayShare(record.type)) throw notShareableRefusal()
  assertTellsCustomer(context, record.type, scope)
  if (!scope.partyId) throw replyRefusal('NO_PARTY')
  if (thread && thread.status !== 'OPEN') throw replyRefusal('CLOSED')
  return { context: context as OfficeContext, record, scope: { ...scope, partyId: scope.partyId, companyId: scope.companyId ?? null } }
}

interface ReadMail {
  readonly from: { readonly address: string; readonly name: string | null }
  /** The contact of this party who wrote it; null: nobody we know, so the person says who. */
  readonly contactId: string | null
  readonly at: Date | null
  readonly subject: string | null
  /** Without the sums that only our own mail named (withoutOurSums). */
  readonly text: string
  readonly mailId: string | null
  readonly parts: ParsedMail['parts']
}

/** Is it an address of ours: somebody of the office, or the mailbox the factory sends from? */
async function isOurs(client: FactoryClient, address: string): Promise<boolean> {
  if (normalizeAddress((await mailboxOf(client))?.settings.address ?? '') === address) return true
  return (await client.user.count({ where: { audience: 'OFFICE', email: { equals: address, mode: 'insensitive' } } })) > 0
}

/** The contact of this party with that address; null: nobody knows it. Another party's, or from another party's own mail domain: refused. */
async function writerOf(client: FactoryClient, address: string, partyId: string): Promise<string | null> {
  const live = { status: 'ACTIVE' as const, party: { status: { not: 'ARCHIVED' as const } } }
  const known = await client.partyContact.findMany({ where: { email: address, ...live }, select: { id: true, partyId: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  const own = known.find((contact) => contact.partyId === partyId)
  if (own) return own.id
  if (known.length > 0) throw refusal('OTHER_PARTY')
  const domain = companyDomainOf(address)
  if (domain === null) return null
  const near = await client.partyContact.findMany({ where: { email: { endsWith: `@${domain}` }, ...live }, select: { partyId: true }, distinct: ['partyId'] })
  if (near.length > 0 && !near.some((contact) => contact.partyId === partyId)) throw refusal('OTHER_PARTY')
  return null
}

/**
 * Their words as the conversation may hold them: what is quoted of a mail of ours whose message in the chat names no sums (a payment notice) says none here
 * either, for people without the price right read the chat (email-in/sort joinThread does the same with a mail that is received).
 */
const withoutOurSums = async (client: FactoryClient, place: Place, text: string, answers: { readonly inReplyTo: string | null; readonly referenceIds: readonly string[] }): Promise<string> =>
  withoutQuotedSums(text, await mailsWithSums(client, { partyId: place.scope.partyId, recordType: place.record.type }, answers))

/** An Outlook file begins so (a compound file); it is no mail that can be read here. */
const OUTLOOK = Buffer.from([0xd0, 0xcf, 0x11, 0xe0])

async function readRaw(caller: CommandCaller, place: Place, raw: Buffer): Promise<ReadMail> {
  if (raw.length > BROUGHT_MAIL_MAX_BYTES) throw refusal('TOO_BIG')
  if (raw.subarray(0, 4).equals(OUTLOOK)) throw refusal('OUTLOOK_FILE')
  const parsed = await parseRawMail(raw).catch(() => null)
  if (!parsed?.from.address) throw refusal('NOT_A_MAIL')
  return caller.withClient(async (client) => {
    let from = { address: normalizeAddress(parsed.from.address!), name: parsed.from.name }
    let text = parsed.text
    if (await isOurs(client, from.address)) {
      const inside = forwardedOf(parsed.text)
      if (!inside || (await isOurs(client, inside.address))) throw refusal('OURS')
      from = { address: inside.address, name: inside.name }
      text = forwardedTextOf(parsed.text, inside.start)
    }
    // A mail from a machine whose clock is ahead says no time that can be believed: then the person says when.
    const at = parsed.sentAt && broughtTimeProblem(parsed.sentAt, serverClock.now()) !== 'FUTURE' ? parsed.sentAt : null
    return { from, contactId: await writerOf(client, from.address, place.scope.partyId), at, subject: parsed.subject, text: await withoutOurSums(client, place, text, parsed), mailId: parsed.emailMessageId, parts: parsed.parts }
  })
}

export interface LeftOut {
  readonly name: string
  readonly reason: SkipReason
}
const leftOutOf = (parts: readonly InboundAttachment[]): LeftOut[] => parts.flatMap((part) => (part.kept || part.reason === 'inline' ? [] : [{ name: part.name, reason: part.reason }]))

const namesOf = (parts: ParsedMail['parts']): string[] => parts.flatMap((entry) => (entry.kept ? [entry.part.name] : []))
const contentsOf = (parts: ParsedMail['parts']): string[] => [...new Set(parts.flatMap((entry) => (entry.kept ? [entry.part.sha256] : [])))]

/** An Italian e-invoice as it is saved or sent (.xml, or signed .p7m): no file of a chat, and Finance reads it in from its file (modules/payables/from-file). */
const isInvoice = (part: { readonly name: string; readonly contentType: string }): boolean => /\.(xml|p7m)$/i.test(part.name) || /^(application|text)\/xml$|pkcs7-mime$/i.test(part.contentType)
const invoicesOf = (parts: ParsedMail['parts']) => parts.flatMap((entry) => (!entry.kept && isInvoice(entry.part) && entry.body.length > 0 ? [{ name: entry.part.name, body: entry.body }] : []))
/** At the record's company; a conversation of every company (a supplier's own) offers it to who may anywhere: Finance's window asks again, for the company it reads into. */
const readsInvoices = (place: Place): boolean => (place.scope.companyId !== null ? can(actorOf(place.context), PAYABLES_MANAGE, { companyId: place.scope.companyId }) : holds(actorOf(place.context), PAYABLES_MANAGE))

export interface MailLook {
  readonly from: { readonly address: string; readonly name: string | null }
  readonly contactId: string | null
  readonly at: string | null
  /** Its words as they stand in the chat. */
  readonly body: string
  /** It is longer than a message may be: its end is left out. */
  readonly cut: boolean
  /** `key`: how the person says which of them shows prices. */
  readonly files: { readonly key: string; readonly name: string; readonly sizeBytes: number }[]
  readonly leftOut: LeftOut[]
  /** The e-invoices it brings, for who may read them in (../../modules/payables/from-file); they are among `leftOut` too. */
  readonly invoices: string[]
  /** What the person has to look at before it goes in ("It is the right mail"). */
  readonly asks: BroughtMailAsk[]
}

/** POST …/mails/read: the dropped file as it would stand here. */
export async function lookAtMail(caller: CommandCaller, asked: RecordRef, raw: Buffer): Promise<MailLook> {
  const place = await openPlace(caller, asked)
  const mail = await readRaw(caller, place, raw)
  const { contactId, at, mailId } = mail
  const body = broughtBodyOf(mail)
  const problem = at && broughtTimeProblem(at, serverClock.now())
  if (problem) throw refusal(problem)
  const invoices = readsInvoices(place) ? invoicesOf(mail.parts).map((one) => one.name) : []
  // One that brings an e-invoice and nothing else has nothing for the chat; Finance reads it in all the same.
  if (body === '' && invoices.length === 0 && !mail.parts.some((entry) => entry.kept)) throw refusal('EMPTY')
  const asks = contactId ? (await caller.withClient((client) => askAgainst(client, place, { contactId, at, body, mailId, contents: contentsOf(mail.parts), names: namesOf(mail.parts) }))).asks : []
  return {
    asks: [...asks],
    invoices,
    from: mail.from,
    contactId: mail.contactId,
    at: mail.at ? toUtcIso(mail.at) : null,
    body,
    cut: isCut(mail),
    files: mail.parts.flatMap((entry) => (entry.kept ? [{ key: entry.part.sha256, name: entry.part.name, sizeBytes: entry.part.body.length }] : [])),
    leftOut: leftOutOf(mail.parts.map((entry) => (entry.kept ? { ...entry.part, kept: true as const, sizeBytes: entry.part.body.length, storeAccountId: '', storageKey: '', fileId: null } : { ...entry.part, kept: false as const }))),
  }
}

/** Its subject without "Re:" and "Fwd:", and its words alone: an order's draft takes them into its own fields. */
const saidOf = (mail: Pick<ReadMail, 'subject' | 'text'>): PutIn['said'] => ({ subject: plainSubject(mail.subject) || null, text: cleanBody(mail.text) })

/** POST …/mails/invoices: the e-invoices of a dropped mail as files, for the window that reads them in. Nothing is kept, and the mail is not put in by it. */
export async function invoicesOfMail(caller: CommandCaller, asked: RecordRef, raw: Buffer): Promise<{ files: { readonly name: string; readonly content: string }[] }> {
  const place = await openPlace(caller, asked)
  if (!readsInvoices(place)) throw new ForbiddenError()
  return { files: invoicesOf((await readRaw(caller, place, raw)).parts).map((one) => ({ name: one.name, content: one.body.toString('base64') })) }
}

export interface PutIn {
  readonly contactId: string
  readonly at: Date
  readonly body: string
  /** "It is the right mail": its words name another customer, and the person looked. */
  readonly sure: boolean
  /** Its files that show prices, by their content: only who sees prices opens them. */
  readonly priced: readonly string[]
  readonly mailId: string | null
  readonly hash: string
  /** The address the mail came from, as it says; null: the words were pasted. */
  readonly from: string | null
  /** Its subject and words, for the page it was put in from. */
  readonly said: { readonly subject: string | null; readonly text: string }
}

interface Asked {
  readonly contactId: string
  readonly at: Date | null
  readonly body: string
  readonly mailId: string | null
  /** The content of each file of it that can be kept (SHA-256). */
  readonly contents: readonly string[]
  /** The names of those files: they are read by the customer too. */
  readonly names: readonly string[]
}

/**
 * What stands against it now: refused, or what only asks a person (answered here, `asks`). Asked when the mail is only looked at, before its files go to the
 * store, and again inside the write.
 */
async function askAgainst(tx: CommandTx | FactoryClient, place: Place, mail: Asked): Promise<{ readonly name: string; readonly asks: readonly BroughtMailAsk[] }> {
  const { partyId, companyId } = place.scope
  const contact = await tx.partyContact.findFirst({ where: { id: mail.contactId, partyId, status: 'ACTIVE' }, select: { name: true } })
  if (!contact) throw refusal('NOT_THIS_CONTACT')
  const ways = [...(mail.at ? [{ broughtById: { not: null }, at: mail.at, bodyText: mail.body, authorId: mail.contactId }] : []), ...(mail.mailId ? [{ emailMessageId: mail.mailId }] : [])]
  const same = ways.length === 0 ? [] : await tx.message.findMany({ where: { thread: { recordType: place.record.type, recordId: place.record.id }, direction: 'INBOUND', channel: 'EMAIL', OR: ways }, select: { id: true } })
  // One that was taken away again may come back.
  const gone = same.length === 0 ? 0 : await tx.messageErasure.count({ where: { messageId: { in: same.map((row) => row.id) } } })
  if (same.length > gone) throw refusal('ALREADY_HERE')
  const files = mail.contents.map((sha256) => ({ id: newId(), sha256, companyId }))
  const word = files.length === 0 ? 'GOES' : await strictestWord(tx, actorOf(place.context), files, { partyId, writerId: place.context.actorId, theyWrote: true })
  if (word === 'STAYS') throw refusal('OTHER_FILE')
  const named = (await otherCustomers(tx, [mail.body, ...mail.names].join('\n'), partyId, companyId)).length > 0
  return { name: contact.name, asks: [...(named ? ['NAMES_OTHER_CUSTOMER' as const] : []), ...(word === 'ASK' ? ['SAME_FILE' as const] : [])] }
}

/** The same, for who puts it in: what only asks holds it until the person said "It is the right mail". */
async function goesIn(tx: CommandTx | FactoryClient, place: Place, mail: Asked, sure: boolean): Promise<{ readonly name: string; readonly asks: readonly BroughtMailAsk[] }> {
  const answer = await askAgainst(tx, place, mail)
  const [first, ...more] = answer.asks
  if (first && !sure) throw refusal(first, ...more)
  return answer
}

export interface PutInAnswer {
  readonly threadId: string
  readonly messageId: string
  readonly leftOut: LeftOut[]
  readonly subject: string | null
  readonly text: string
}

const COMMAND = 'threads.putMailIn'

async function putIn(caller: CommandCaller, place: Place, input: PutIn, mailParts: ParsedMail['parts'], files: FilesRuntime, idempotencyKey?: string): Promise<PutInAnswer> {
  const { context, record, scope } = place
  // This very press was answered before: the same answer again, and nothing goes to the store twice.
  const again = await answeredBefore(caller, COMMAND, idempotencyKey)
  const actor = actorOf(context)
  const problem = broughtTimeProblem(input.at, serverClock.now())
  if (problem) throw refusal(problem)
  const wanted = mailParts.filter((entry) => entry.kept)
  if (input.priced.some((key) => !wanted.some((entry) => entry.kept && entry.part.sha256 === key))) throw new ValidationError('One of the ticked files is not in this mail.', [{ path: 'querystring/priced', ...inWords('One of the ticked files is not in this mail.', 'Uno dei file spuntati non è in questa mail.') }], 'Uno dei file spuntati non è in questa mail.')
  if (input.body === '' && wanted.length === 0) throw refusal('EMPTY')
  if (wanted.length > 0 && !mayOnThread(actor, FILES_UPLOAD, record.type, scope)) throw new ForbiddenError()
  const asked: Asked = { contactId: input.contactId, at: input.at, body: input.body, mailId: input.mailId, contents: contentsOf(mailParts), names: namesOf(mailParts) }
  if (!again) await caller.withClient((client) => goesIn(client, place, asked, input.sure))
  const storeAccountId = again || wanted.length === 0 ? null : await caller.withClient((client) => storeAccountFor(client, scope.companyId))
  const parts = again ? [] : await keepParts(files, caller, { tenantId: context.tenantId, companyId: scope.companyId, storeAccountId }, mailParts)
  const kept = parts.filter((part): part is StoredPart => part.kept)
  const body = input.body !== '' ? input.body : '—'
  if (!again && input.body === '' && kept.length === 0) throw refusal('EMPTY')
  const { result } = await command(
    caller,
    { name: COMMAND, idempotencyKey, input: { recordType: record.type, recordId: record.id, contactId: input.contactId, at: toUtcIso(input.at), mail: input.hash, sure: input.sure, priced: [...input.priced].sort() } },
    async (tools) => {
      const { thread } = await ensureThread(tools, record, context.actorId)
      const wall = await wallScopeOf(tools.tx, thread)
      if (!mayOnThread(actor, THREADS_READ, record.type, wall)) throw new NotFoundError('Record not found.')
      if (!mayOnThread(actor, THREADS_POST, record.type, wall)) throw new ForbiddenError()
      if (thread.partyId === null) throw replyRefusal('NO_PARTY')
      // The record went to another customer meanwhile: what was read above was about the first one.
      if (thread.partyId !== scope.partyId) throw new ConflictError('This record is of another customer now: read it again.', 'Questo record è ora di un altro cliente: rileggilo.')
      if (thread.status !== 'OPEN') throw replyRefusal('CLOSED')
      // Two presses at once put the same mail in once.
      await tools.tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.brought-mail', ${thread.id}::uuid), 0))`
      const { name, asks } = await goesIn(tools.tx, place, asked, input.sure)
      const fileIds = [...new Set(await recordFiles(tools, { recordType: thread.recordType, recordId: thread.recordId, companyId: thread.companyId, partyId: thread.partyId }, kept, new Set(input.priced)))]
      const message = await writeMessage(tools, thread, {
        direction: 'INBOUND',
        channel: 'EMAIL',
        author: { kind: 'PARTY', id: input.contactId, name },
        bodyText: body,
        attachments: fileIds,
        at: input.at,
        broughtById: context.actorId,
        alreadyTold: [context.actorId],
      })
      // Where it came from stands with the contact it was put down to: an address nobody knew, or pasted words, can be looked at later (and go with the contact
      // when they ask to be forgotten: `email` is a personal column of a contact; the mail's own number can hold a part of an address, so only its sum stands here).
      tools.audit({ action: 'threads.mailPutIn', recordType: 'PartyContact', recordId: input.contactId, companyId: thread.companyId, after: { messageId: message.id, email: input.from, pasted: input.from === null, mailId: input.mailId === null ? null : sha256(input.mailId), content: input.hash } })
      // "It is the right mail": the history keeps who said it, and about what.
      if (asks.length > 0) tools.audit({ action: 'threads.rightMail', recordType: 'Message', recordId: message.id, companyId: thread.companyId, siteId: thread.siteId, after: { asks: [...asks] } })
      return { threadId: thread.id, messageId: message.id, leftOut: leftOutOf(parts) }
    },
  )
  // The words are read anew with every press and never lie in the receipt: taken out again, they are nowhere for a month.
  return { ...result, ...input.said }
}

/** POST …/mails: pasted words. */
export async function putWordsIn(caller: CommandCaller, asked: RecordRef, input: { readonly text: string; readonly contactId: string; readonly at: string; readonly sure?: boolean | undefined }, idempotencyKey?: string): Promise<PutInAnswer> {
  const place = await openPlace(caller, asked)
  const text = cleanBody(await caller.withClient((client) => withoutOurSums(client, place, input.text, { inReplyTo: null, referenceIds: [] })))
  const body = broughtBodyOf({ text })
  return putIn(caller, place, { contactId: input.contactId, at: new Date(input.at), body, sure: input.sure === true, priced: [], mailId: null, from: null, said: { subject: null, text }, hash: sha256(body) }, [], processFiles(), idempotencyKey)
}

/** POST …/mails/file: the dropped file. `contactId` only where nobody knows the address; `at` only where the mail does not say its time. */
export async function putMailIn(caller: CommandCaller, asked: RecordRef, raw: Buffer, input: { readonly contactId?: string | undefined; readonly at?: string | undefined; readonly sure?: boolean | undefined; readonly priced?: readonly string[] | undefined }, idempotencyKey?: string, files: FilesRuntime = processFiles()): Promise<PutInAnswer> {
  const place = await openPlace(caller, asked)
  const mail = await readRaw(caller, place, raw)
  const contactId = mail.contactId ?? input.contactId
  if (!contactId) throw refusal('NO_CONTACT')
  const at = mail.at ?? (input.at ? new Date(input.at) : serverClock.now())
  return putIn(caller, place, { contactId, at, body: broughtBodyOf(mail), sure: input.sure === true, priced: input.priced ?? [], mailId: mail.mailId, from: mail.from.address, said: saidOf(mail), hash: sha256(raw) }, mail.parts, files, idempotencyKey)
}
