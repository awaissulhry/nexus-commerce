import type { FastifyRequest } from 'fastify'
import { inWords, InvalidStateError, said, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { compose } from '@nexus/factory-domain/email/compose'
import { privacyNoticeUrl } from '@nexus/factory-domain/email/footer'
import { fromLine, messageIdFor, replyAddress, threadingOf } from '@nexus/factory-domain/email/headers'
import { buildMime } from '@nexus/factory-domain/email/mime'
import { localeOf } from '@nexus/factory-domain/email/rules'
import { linkState } from '@nexus/factory-domain/links/purposes'
import { lastTakenBack } from '../notices/taken-back'
import { linkTokenHash, matchesLinkHash, mintLinkToken, parseLinkToken } from '@nexus/factory-domain/links/token'
import { documentTitle, hasRightOne, linkDocuments, linkRecipients, LINK_EXPIRY_DAYS, LINK_MAX_USES, RENEW_COALESCE_MS, renewalRefusal, type ContactFacts } from '@nexus/factory-domain/shipping/documents/documents'
import { countsNoMore, documentsLinkMail } from '@nexus/factory-domain/shipping/documents/mail'
import type { DOCUMENT_LINK_REASONS } from '@nexus/factory-domain/shipping/events'
import { cleanBody } from '@nexus/factory-domain/threads/rules'
import type { CommandCaller, CommandTools, CommandTx } from '../../../core/command'
import { SYSTEM_ACTOR_ID, type RequestContext } from '../../../core/context'
import { companyLegalOf } from '../../../platform/documents/documents'
import { deliverOutbound, sendingIdentity, type ClaimedOutbound } from '../../../platform/email-out/outbound'
import type { EmailRuntime } from '../../../platform/email-out/service'
import { LINK_HEADER } from '../../../platform/links/authenticator'
import { systemContext } from '../../../platform/outbox/system'
import { ensureThread, writeMessage } from '../../../platform/threads/threads'
import { tenantOf } from '../cells'
import { readShipment, type ShipmentHeader } from '../store'
import { attachStateProblem } from './attach'
import { closeByHandTask } from './by-hand'
import { annulledNotesOf, contactsOf, documentsClock, documentsCommand, lockShipmentDocuments, readDocuments, replacedPapersOf } from './read'
// B-OP-042 (order page N6, lines-derived): the orders a shipment carries.
import { orderRefsOfShipment, orderWordsOf } from '../shipments/orders-of'
import { admitted } from '../../../platform/auth/token-gate'
import { liveDdts } from '../../sales/portal-orders/store'
import { doorWords } from '@nexus/factory-domain/email/doors'

/**
 * The shipment's documents link (B-W1-49; SAL-099, LOG-020; A2 SCR-101 "Download a document", links.frame "Ask for a new
 * link"): a one-off DOCUMENT_VIEW link of the Shipment, one per address, mailed on the shipment's thread.
 *
 *   send      the addresses: the office's choice of the party's contacts, else its ACTIVE ORDERS and QUALITY contacts
 *             with an address (never a suppressed one). A token per address is minted OUTSIDE the command (only its
 *             hash goes in), then ONE command: the shipment's documents lock, the links (the purpose's longest life:
 *             365 days, 100 counted opens), per address the thread message (OUTBOUND EMAIL, its text WITHOUT the link)
 *             and the EmailOutbound row (QUEUED, no body), their audit rows, the event shipment.documents_link_sent.
 *             No email.queued: the worker never sends this mail from its stored text. After the commit each mail is
 *             composed in memory WITH its link and sent at once (email-out deliverOutbound, as a sign-in mail), never
 *             retried by a job: a failed one is FAILED and the office sends again. The token is in the sent mail only:
 *             never in an answer, a command's result (receipts keep results), an audit row, an event or a log.
 *             The office's send replaces the address's older live link (revoked); the automatic send when the goods
 *             leave sends once per address (a repeated event finds the link and sends nothing).
 *             Who is told that the goods left by the mail of the parcel's page (its orders contacts) has this link in that
 *             same mail (papersInTheirMail): one mail for one parcel; the others get the papers' own mail.
 *   renew     "Ask for a new link" (public; the token in x-factory-link): ONE answer, at once, whatever the token; the
 *             work runs after the answer (officeAuth afterAnswer), so neither content nor time tells anything. A new
 *             link goes only to the address the old one was sent to, only while it is an ACTIVE contact of the party,
 *             only for an expired or used-up link of a shipment (never a withdrawn one), not twice in ten minutes.
 */

export type DocumentLinkReason = (typeof DOCUMENT_LINK_REASONS)[number]

/** Every address got its link already (or asked again too soon): the command writes nothing. */
class NothingToSend extends Error {
  constructor(readonly skipped: SendResult['skipped']) {
    super('nothing to send')
  }
}

/** Nobody can receive the link: the party has no such contact (or every address is suppressed). */
export class NoRecipientsError extends InvalidStateError {
  override name = 'NoRecipientsError'
}

export interface Sender {
  readonly userId: string
  readonly name: string
  readonly email: string | null
}

export type Recipients = { readonly kind: 'default' } | { readonly kind: 'contacts'; readonly contactIds: readonly string[] } | { readonly kind: 'address'; readonly email: string }

export interface SendRequest {
  readonly email: EmailRuntime
  /** The writer: an office session or the tenant's system. */
  readonly caller: CommandCaller
  /** The tenant's system, which claims and sends the mail (as the worker would). */
  readonly delivery: CommandCaller
  readonly shipment: ShipmentHeader
  readonly reason: DocumentLinkReason
  readonly to: Recipients
  readonly expiresInDays?: number | undefined
  /** The office user who sends; null for the system. */
  readonly sender: Sender | null
  readonly idempotencyKey?: string | undefined
  readonly causationId?: string | undefined
  /** The link a new one replaces (asked again). */
  readonly renewalOf?: string | undefined
}

export interface SentLink {
  readonly linkId: string
  /** Null: given by hand to a customer with no address. */
  readonly email: string | null
  readonly expiresAt: string
  readonly maxUses: number
  /** Null: no mail carries it (by-hand.ts). */
  readonly outboundId: string | null
  readonly delivery: string
  /** By hand only, and only in the answer to the press that made it. */
  readonly url: string | null
}

export interface SendResult {
  readonly links: readonly SentLink[]
  readonly skipped: readonly { readonly email: string; readonly reason: 'SUPPRESSED' | 'ALREADY_SENT' | 'ASKED_RECENTLY' }[]
}

const normal = (email: string): string => email.trim().toLowerCase()
const DAY_MS = 24 * 60 * 60 * 1000

/** The addresses asked for, checked against the party's contacts (never an address typed for the party). */
export function addressesOf(to: Recipients, contacts: readonly ContactFacts[]): string[] {
  if (to.kind === 'address') return [normal(to.email)]
  if (to.kind === 'default') return linkRecipients(contacts).map((contact) => normal(contact.email!))
  const issues: Issue[] = []
  const addresses: string[] = []
  to.contactIds.forEach((contactId, index) => {
    const contact = contacts.find((entry) => entry.id === contactId)
    if (!contact) issues.push({ path: `body/contactIds/${index}`, ...inWords('Not a contact of the shipment\'s customer.', 'Non è un contatto del cliente di questa spedizione.') })
    else if (contact.status !== 'ACTIVE') issues.push({ path: `body/contactIds/${index}`, ...inWords(`${contact.name} is not an active contact.`, `${contact.name} non è un contatto attivo.`) })
    else if (!contact.email) issues.push({ path: `body/contactIds/${index}`, ...inWords(`${contact.name} has no e-mail address.`, `${contact.name} non ha un indirizzo e-mail.`) })
    else addresses.push(normal(contact.email))
  })
  if (issues.length > 0) throw new ValidationError('The link cannot go to these contacts.', issues, 'Il link non può andare a questi contatti.')
  return [...new Set(addresses)]
}

export const linkUrl = (email: Pick<EmailRuntime, 'webOrigin'>, token: string): string => `${email.webOrigin}/l#token=${encodeURIComponent(token)}`

/** The papers a link of this shipment shows now, by title, in the language asked: one that counts no more stays on their page, marked, and is said the same way. */
export async function papersListed(client: Parameters<typeof readDocuments>[0], shipment: ShipmentHeader): Promise<{ readonly language: string | null; readonly titlesIn: (locale: 'it' | 'en') => string[] }> {
  const read = await readDocuments(client, shipment)
  const listed = linkDocuments(read.facts.shared, read.documents.documents, await annulledNotesOf(client, shipment.id), await replacedPapersOf(client, shipment.id))
  return {
    language: read.order?.language ?? null,
    titlesIn: (locale) =>
      listed.map((entry) => {
        const title = entry.kind === 'OTHER' ? entry.title : documentTitle({ kind: entry.kind, number: entry.number, style: entry.style ? { id: '', ...entry.style } : null, language: entry.language }, locale)
        return countsNoMore(title, entry, locale, hasRightOne(listed, entry))
      }),
  }
}

type LinkTools = Pick<CommandTools, 'tx' | 'now' | 'audit' | 'emit'>

/** The papers' links of these addresses, and one given by hand (it names no address). */
const linksOf = (tx: CommandTx, shipmentId: string, addresses: readonly string[]) =>
  tx.oneOffLink.findMany({
    where: { recordType: 'Shipment', recordId: shipmentId, purpose: 'DOCUMENT_VIEW', OR: [{ email: { in: [...addresses] } }, { email: null }] },
    select: { id: true, email: true, createdAt: true, revokedAt: true, expiresAt: true, uses: true, maxUses: true },
  })

/** It told this leaving already: not withdrawn, and made after the last leaving that was taken back. */
const tellsLeaving = (link: { readonly revokedAt: Date | null; readonly createdAt: Date }, takenBackAt: Date | null): boolean => link.revokedAt === null && (takenBackAt === null || link.createdAt.getTime() > takenBackAt.getTime())

async function endLinks(tools: LinkTools, shipment: ShipmentHeader, links: readonly { readonly id: string; readonly email: string | null }[], actorId: string): Promise<void> {
  for (const link of links) {
    await tools.tx.oneOffLink.updateMany({ where: { id: link.id, revokedAt: null }, data: { revokedAt: tools.now, revokedById: actorId } })
    tools.audit({ action: 'links.revoke', recordType: 'OneOffLink', recordId: link.id, companyId: shipment.companyId, after: { revokedAt: toUtcIso(tools.now) }, reason: link.email === null ? 'Given by hand while nobody had an address; the papers go by mail now.' : 'Replaced by a new link to the same address.' })
  }
}

async function addDocumentLink(tools: LinkTools, shipment: ShipmentHeader, link: { readonly id: string; readonly token: string; readonly address: string; readonly expiresAt: Date; readonly reason: DocumentLinkReason; readonly renewalOf: string | null; readonly actorId: string }): Promise<void> {
  await tools.tx.oneOffLink.createMany({
    data: [
      {
        id: link.id,
        companyId: shipment.companyId,
        partyId: shipment.partyId,
        purpose: 'DOCUMENT_VIEW',
        recordType: 'Shipment',
        recordId: shipment.id,
        tokenHash: linkTokenHash(link.token),
        email: link.address,
        note: link.reason === 'SHIPPED' ? 'Sent when the goods left.' : link.reason === 'ASKED_AGAIN' ? 'The party asked for a new link.' : null,
        expiresAt: link.expiresAt,
        maxUses: LINK_MAX_USES,
        createdAt: tools.now,
        updatedAt: tools.now,
        createdById: link.actorId,
      },
    ],
  })
  tools.audit({
    action: 'links.create',
    recordType: 'OneOffLink',
    recordId: link.id,
    companyId: shipment.companyId,
    after: { purpose: 'DOCUMENT_VIEW', recordType: 'Shipment', recordId: shipment.id, partyId: shipment.partyId, email: link.address, expiresAt: toUtcIso(link.expiresAt), maxUses: LINK_MAX_USES, reason: link.reason, renewalOf: link.renewalOf },
  })
}

const emitLinksSent = (tools: LinkTools, shipment: ShipmentHeader, links: number, reason: DocumentLinkReason): void =>
  tools.emit({
    type: 'shipment.documents_link_sent',
    subject: shipment.id,
    companyId: shipment.companyId,
    siteId: shipment.siteId,
    payload: { shipmentId: shipment.id, number: shipment.number, links, reason, partyId: shipment.partyId /* B-SA-004 */ },
  })

/**
 * The papers' links that ride in another mail to the same people, the one that says that the goods left (../tracking-link/make): made in ITS command,
 * exactly as this file's own send makes them. Who has the link of this leaving already gets no second one. Which addresses got one.
 */
export async function papersInTheirMail(tools: LinkTools, tenantId: string, shipment: ShipmentHeader, minted: ReadonlyMap<string, { readonly id: string; readonly token: string }>): Promise<{ readonly to: readonly string[]; readonly expiresAt: Date }> {
  const expiresAt = new Date(tools.now.getTime() + LINK_EXPIRY_DAYS * DAY_MS)
  if (minted.size === 0 || attachStateProblem(shipment.status)) return { to: [], expiresAt }
  await lockShipmentDocuments(tools.tx, tenantId, shipment.id)
  const existing = await linksOf(tools.tx, shipment.id, [...minted.keys()])
  const takenBackAt = await lastTakenBack(tools.tx, shipment.id)
  const to = [...minted.keys()].filter((address) => !existing.some((link) => link.email === address && tellsLeaving(link, takenBackAt)))
  if (to.length === 0) return { to, expiresAt }
  await endLinks(tools, shipment, existing.filter((link) => link.email === null && linkState(link, tools.now) === 'LIVE'), SYSTEM_ACTOR_ID)
  for (const address of to) await addDocumentLink(tools, shipment, { ...minted.get(address)!, address, expiresAt, reason: 'SHIPPED', renewalOf: null, actorId: SYSTEM_ACTOR_ID })
  emitLinksSent(tools, shipment, to.length, 'SHIPPED')
  return { to, expiresAt }
}

/** Sends the shipment's documents link to each address (see the file's comment). */
export async function sendDocumentLinks(request: SendRequest): Promise<SendResult> {
  const { caller, shipment, email } = request
  const context = caller.factoryContext!
  const tenantId = tenantOf(context)
  const problem = attachStateProblem(shipment.status)
  if (problem) throw new InvalidStateError(problem)

  const facts = await caller.withClient(async (client) => {
    const contacts = await contactsOf(client, shipment.partyId)
    const addresses = addressesOf(request.to, contacts)
    const suppressed = addresses.length > 0 ? await client.suppression.findMany({ where: { address: { in: addresses }, liftedAt: null }, select: { address: true } }) : []
    const papers = await papersListed(client, shipment)
    // B-OP-042 (order page N6): the mail names every order it carries (all the customer's own), the first first.
    const orders = await orderRefsOfShipment(client, shipment)
    return { addresses, suppressed: new Set(suppressed.map((row) => row.address)), papers, orders, deliveryNote: (await liveDdts(client, [shipment.id])).get(shipment.id)?.number ?? null }
  })
  const addresses = facts.addresses.filter((address) => !facts.suppressed.has(address))
  const skipped: { email: string; reason: 'SUPPRESSED' | 'ALREADY_SENT' | 'ASKED_RECENTLY' }[] = facts.addresses.filter((address) => facts.suppressed.has(address)).map((address) => ({ email: address, reason: 'SUPPRESSED' as const }))
  if (addresses.length === 0) {
    throw new NoRecipientsError(
      facts.addresses.length === 0
        ? said('Nobody of the customer can receive the link: give the party an active orders or quality contact with an e-mail address, then send it.', 'Nessuno del cliente può ricevere il link: aggiungi un contatto attivo per ordini o qualità con un indirizzo e-mail, poi mandalo.')
        : said('Every address of the customer\'s contacts is suppressed (it bounced or complained): correct it, then send the link.', 'Tutti gli indirizzi dei contatti del cliente sono bloccati, perché le e-mail tornano indietro: correggili, poi manda il link.'),
    )
  }

  // The documents the link shows now, for the mail's list (the copies already on the shipment).
  const locale = localeOf(facts.papers.language)
  const titles = facts.papers.titlesIn(locale)
  const days = request.expiresInDays ?? LINK_EXPIRY_DAYS
  // Minted here, outside the command: only their hashes enter the transaction.
  const minted = new Map(addresses.map((address) => {
    const linkId = newId()
    return [address, { linkId, outboundId: newId(), token: mintLinkToken({ tenantId, partyId: shipment.partyId, linkId }).value }] as const
  }))
  const mailFor = (expiresAt: Date, url: string | null) =>
    documentsLinkMail({ locale, deliveryNote: facts.deliveryNote, customerRef: orderWordsOf(facts.orders), titles, expiresAt, renewal: request.reason === 'ASKED_AGAIN' }, url)

  let outcome: { readonly result: SendResult; readonly replayed: boolean }
  try {
    outcome = await documentsCommand(
      caller,
      {
        name: 'shipping.sendDocumentLink',
        idempotencyKey: request.idempotencyKey,
        input: { shipmentId: shipment.id, reason: request.reason, to: request.to, expiresInDays: days, renewalOf: request.renewalOf ?? null },
        ...(request.causationId ? { causationId: request.causationId } : {}),
      },
      async (tools) => {
        const { tx, now } = tools
        await lockShipmentDocuments(tx, tenantId, shipment.id)
        const current = await readShipment(tx, shipment.id)
        if (!current) throw new InvalidStateError('The shipment is gone.', 'La spedizione non c’è più.')
        const stateProblem = attachStateProblem(current.status)
        if (stateProblem) throw new InvalidStateError(stateProblem)
        const actorId = context.audience === 'office' ? context.actorId : SYSTEM_ACTOR_ID
        const existing = await linksOf(tx, current.id, addresses)
        // A link that told a leaving which was taken back: the next leaving is news again, and its papers may be new ones.
        const takenBackAt = request.reason === 'SHIPPED' ? await lastTakenBack(tx, current.id) : null
        const skippedNow: typeof skipped = []
        const sending: string[] = []
        for (const address of addresses) {
          const own = existing.filter((link) => link.email === address)
          if (request.reason === 'SHIPPED' && own.some((link) => tellsLeaving(link, takenBackAt))) skippedNow.push({ email: address, reason: 'ALREADY_SENT' })
          else if (request.reason === 'ASKED_AGAIN' && own.some((link) => link.createdAt.getTime() > now.getTime() - RENEW_COALESCE_MS)) skippedNow.push({ email: address, reason: 'ASKED_RECENTLY' })
          else sending.push(address)
        }
        if (sending.length === 0) throw new NothingToSend(skippedNow)

        // The office's new link replaces the address's older live one: one live link per address and shipment. One given by hand while nobody had an
        // address (it names none) ends too: from now on the papers go by mail.
        const ends = (email: string | null) => email === null || (request.reason === 'OFFICE' && sending.includes(email))
        if (sending.length > 0) {
          await endLinks(tools, current, existing.filter((entry) => ends(entry.email) && linkState(entry, now) === 'LIVE'), actorId)
        }

        // Goods that left while no mail could go had made a task of it: it is done with this sending.
        if (request.reason === 'OFFICE') await closeByHandTask(tools, current, context.audience === 'office' ? context.actorId : null)
        const identity = await sendingIdentity(tx, current.companyId, null, 'CONVERSATION')
        const { thread } = await ensureThread(tools, { type: 'Shipment', id: current.id }, context.audience === 'office' ? context.actorId : null)
        const earlier = await tx.message.findMany({ where: { threadId: thread.id, emailMessageId: { not: null } }, orderBy: [{ at: 'asc' }, { id: 'asc' }], select: { emailMessageId: true } })
        const threading = threadingOf(earlier.map((row) => row.emailMessageId as string))
        const from = fromLine(identity, request.sender ? { name: request.sender.name, email: request.sender.email } : null)
        const expiresAt = new Date(now.getTime() + days * DAY_MS)
        const author = request.sender ? { kind: 'USER' as const, id: request.sender.userId, name: request.sender.name } : { kind: 'SYSTEM' as const, id: null, name: identity.displayName }
        const links: SentLink[] = []
        for (const address of sending) {
          const { linkId, outboundId, token } = minted.get(address)!
          await addDocumentLink(tools, current, { id: linkId, token, address, expiresAt, reason: request.reason, renewalOf: request.renewalOf ?? null, actorId })
          const mail = mailFor(expiresAt, null)
          const emailMessageId = messageIdFor(outboundId, identity.domain)
          const message = await writeMessage(tools, thread, { direction: 'OUTBOUND', channel: 'EMAIL', author, bodyText: cleanBody(mail.body), emailMessageId })
          await tx.emailOutbound.create({
            data: {
              id: outboundId,
              companyId: identity.companyId,
              identityId: identity.id,
              threadId: thread.id,
              messageId: message.id,
              recordType: 'Shipment',
              recordId: current.id,
              templateKey: 'thread.message',
              locale,
              fromAddress: from.address,
              fromName: from.name,
              to: [address],
              subject: mail.subject,
              emailMessageId,
              inReplyTo: threading.inReplyTo,
              referenceIds: threading.references,
              status: 'QUEUED',
              queuedAt: now,
              createdAt: now,
              updatedAt: now,
              createdById: request.sender?.userId ?? null,
            },
            select: { id: true },
          })
          tools.audit({
            recordType: 'EmailOutbound',
            recordId: outboundId,
            companyId: identity.companyId,
            siteId: thread.siteId,
            after: { threadId: thread.id, messageId: message.id, identityId: identity.id, templateKey: 'thread.message', recipients: 1, attachments: 0, status: 'QUEUED', linkId },
          })
          links.push({ linkId, email: address, expiresAt: toUtcIso(expiresAt), maxUses: LINK_MAX_USES, outboundId, delivery: 'QUEUED', url: null })
        }
        emitLinksSent(tools, current, links.length, request.reason)
        return { links, skipped: skippedNow }
      },
    )
  } catch (error) {
    if (error instanceof NothingToSend) return { links: [], skipped: [...skipped, ...error.skipped] }
    throw error
  }
  const { result, replayed } = outcome

  if (replayed) {
    // A repeat: its mails were sent (or failed) the first time; say where each is now.
    const statuses = await caller.withClient((client) => client.emailOutbound.findMany({ where: { id: { in: result.links.flatMap((link) => (link.outboundId ? [link.outboundId] : [])) } }, select: { id: true, status: true } }))
    return { links: result.links.map((link) => ({ ...link, delivery: statuses.find((row) => row.id === link.outboundId)?.status ?? link.delivery })), skipped: [...skipped, ...result.skipped] }
  }

  const tokens = new Map([...minted.values()].map((entry) => [entry.linkId, entry.token]))
  const sent: SentLink[] = []
  for (const link of result.links) {
    if (link.outboundId === null) continue
    const url = linkUrl(email, tokens.get(link.linkId)!)
    const outcome = await deliverOutbound(email, request.delivery, link.outboundId, {
      retry: false,
      clock: documentsClock(),
      ...(request.causationId ? { causationId: request.causationId } : {}),
      build: (row) => linkMailMime(email, request.delivery, row, { body: mailFor(new Date(link.expiresAt), url).body, link: url }, request.sender),
    })
    sent.push({ ...link, delivery: outcome === 'sent' ? 'SENT' : outcome === 'failed' ? 'FAILED' : link.delivery })
  }
  return { links: sent, skipped: [...skipped, ...result.skipped] }
}

/** Whether everybody the papers go to by themselves has their link of this leaving already (and somebody has): no mail and no task is needed for it. */
export async function papersReached(caller: CommandCaller, shipment: ShipmentHeader): Promise<boolean> {
  return caller.withClient(async (client) => {
    const addresses = addressesOf({ kind: 'default' }, await contactsOf(client, shipment.partyId))
    if (addresses.length === 0) return false
    const blocked = new Set((await client.suppression.findMany({ where: { address: { in: addresses }, liftedAt: null }, select: { address: true } })).map((row) => row.address))
    const links = await client.oneOffLink.findMany({ where: { recordType: 'Shipment', recordId: shipment.id, purpose: 'DOCUMENT_VIEW', email: { in: addresses } }, select: { email: true, createdAt: true, revokedAt: true } })
    const takenBackAt = await lastTakenBack(client as unknown as CommandTx, shipment.id)
    const has = (address: string) => links.some((link) => link.email === address && tellsLeaving(link, takenBackAt))
    return addresses.some(has) && addresses.every((address) => has(address) || blocked.has(address))
  })
}

/** The MIME of a link mail: its text WITH the link (in memory only), the sender's signature, the footer, the thread's reply address. */
export async function linkMailMime(email: EmailRuntime, caller: CommandCaller, row: ClaimedOutbound, said: { readonly body: string; readonly link: string; /** Further links of ours in it, each a row of a list. */ readonly ways?: readonly string[]; /** What its button says (email/doors). */ readonly door?: Parameters<typeof doorWords>[0] }, sender: Sender | null): Promise<string> {
  const thread = await caller.withClient((client) => client.thread.findUniqueOrThrow({ where: { id: row.threadId! }, select: { replyToken: true } }))
  const company = await companyLegalOf(caller, row.companyId)
  const mail = compose(
    { template: 'thread.message', body: cleanBody(said.body), link: said.link, ways: said.ways, linkLabel: doorWords(said.door ?? 'paper.shipment_documents', localeOf(row.locale)), senderName: sender?.name ?? null, companyName: row.identity.displayName, attachmentNames: [] },
    { locale: localeOf(row.locale), company, privacyUrl: privacyNoticeUrl(email.webOrigin, row.companyId) },
  )
  return buildMime({
    id: row.id,
    from: { name: row.fromName, address: row.fromAddress },
    to: row.to,
    cc: row.cc,
    replyTo: replyAddress(thread.replyToken, row.identity.replyDomain),
    subject: row.subject,
    messageId: row.emailMessageId,
    inReplyTo: row.inReplyTo,
    references: row.referenceIds,
    date: documentsClock().now(),
    text: mail.text,
    html: mail.html,
    automatic: sender === null,
  })
}

// ---- ask for a new link -----------------------------------------------------------------------------------------------

/** A view of the request in another context (the platform's, a tenant's system): `withClient` follows its context. */
function asContext(request: FastifyRequest, context: RequestContext): FastifyRequest {
  const view = Object.create(request) as FastifyRequest
  view.factoryContext = context
  return view
}

/**
 * The work behind "ask for a new link", after the answer (see the file's comment). Every refusal is silent; the reason is
 * logged by kind only (never the token, the link or the address).
 */
export async function renewDocumentLink(email: EmailRuntime, request: FastifyRequest, header: unknown): Promise<string> {
  const token = admitted(request, parseLinkToken(typeof header === 'string' ? header.trim() : undefined), 'link')
  if (!token) return 'NOT_A_TOKEN'
  const requestId = String(request.id)
  const platform = asContext(request, { audience: 'platform', actorId: SYSTEM_ACTOR_ID, grants: [], requestId })
  const tenant = await platform.withClient((client) => client.tenant.findUnique({ where: { id: token.tenantId }, select: { status: true } }))
  if (tenant?.status !== 'ACTIVE') return 'UNKNOWN'
  const system = asContext(request, systemContext(token.tenantId, requestId))
  const found = await system.withClient(async (client) => {
    const link = await client.oneOffLink.findUnique({
      where: { id: token.linkId },
      select: { id: true, partyId: true, purpose: true, recordType: true, recordId: true, tokenHash: true, email: true, expiresAt: true, maxUses: true, uses: true, revokedAt: true },
    })
    // The token must be this link's (constant-time hash compare) and name its party.
    if (!link || link.partyId !== token.partyId || !matchesLinkHash(token, link.tokenHash)) return null
    const shipment = link.recordType === 'Shipment' ? await readShipment(client, link.recordId) : null
    const contacts = shipment ? await contactsOf(client, shipment.partyId) : []
    const recent = link.email
      ? await client.oneOffLink.count({ where: { recordType: link.recordType, recordId: link.recordId, purpose: 'DOCUMENT_VIEW', email: link.email, createdAt: { gt: new Date(documentsClock().now().getTime() - RENEW_COALESCE_MS) } } })
      : 0
    return { link, shipment, contacts, recent }
  })
  if (!found) return 'UNKNOWN'
  const { link, shipment } = found
  const refusal = renewalRefusal({
    purpose: link.purpose,
    recordType: link.recordType,
    revoked: link.revokedAt !== null,
    email: link.email,
    state: linkState(link, documentsClock().now()),
    shipmentStatus: shipment?.status ?? null,
    contacts: found.contacts,
    askedRecently: found.recent > 0,
  })
  if (refusal) return refusal
  try {
    const sent = await sendDocumentLinks({
      email,
      caller: system,
      delivery: system,
      shipment: shipment!,
      reason: 'ASKED_AGAIN',
      to: { kind: 'address', email: link.email! },
      sender: null,
      renewalOf: link.id,
    })
    return sent.links.length > 0 ? 'SENT' : 'ASKED_RECENTLY'
  } catch (error) {
    if (error instanceof NoRecipientsError) return 'NO_ADDRESS'
    throw error
  }
}

/** The link token a request carries (the renew route reads the header the link pages send). */
export const linkTokenOf = (request: FastifyRequest): unknown => request.headers[LINK_HEADER]
