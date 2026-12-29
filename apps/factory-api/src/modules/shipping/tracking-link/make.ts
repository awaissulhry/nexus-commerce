import { DomainError, InvalidStateError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { fromLine, messageIdFor, threadingOf } from '@nexus/factory-domain/email/headers'
import { localeOf, type Locale } from '@nexus/factory-domain/email/rules'
import { linkTokenHash, mintLinkToken } from '@nexus/factory-domain/links/token'
import { NOTICE_TEMPLATE, noticeLocaleOf } from '@nexus/factory-domain/shipping/notices/rules'
import { papersBeside, trackingLinkMail } from '@nexus/factory-domain/shipping/tracking-link/mail'
// B-W2b-422 (PLT-232): the mail's words from the company's e-mail template in use (shipping.tracking_link), else the code's.
import { trackingLinkMailValues } from '@nexus/factory-domain/shipping/tracking-link/mail'
import { cleanBody } from '@nexus/factory-domain/threads/rules'
import { TEMPLATE_LANGUAGES } from '@nexus/factory-domain/templates/language'
import { companyValues, fillMail } from '@nexus/factory-domain/templates/mail'
import { mailTemplateOf } from '../../../platform/templates/active'
import { customerRefOf } from '@nexus/factory-domain/sales/customer-numbers' // th-backend-g step 1
import { expectedDeliveryOf, makeHeld, MAKE_HELD_WORDS, TRACKING_LINK, TRACKING_NOTES, type TrackingVia } from '@nexus/factory-domain/shipping/tracking-link/rules'
import { runCommand, COMMAND_SETTINGS, type CommandCaller, type CommandTools } from '../../../core/command'
import type { Clock } from '../../../core/time'
import { deliverOutbound, sendingIdentity, suppressedAmong } from '../../../platform/email-out/outbound'
import type { EmailRuntime } from '../../../platform/email-out/service'
import { deliverLinkMail } from '../../../platform/links/mail'
import { ensureThread, writeMessage } from '../../../platform/threads/threads'
import { linkMailMime, papersInTheirMail, papersListed } from '../documents/link'
import type { NoticeInside } from '../notices/notices'
import { lastTakenBack } from '../notices/taken-back'
import { TRACKING_MAIL_TEMPLATE } from './template'
import { assertNoPayByLink, LinkRefusedError } from '../../../platform/links/pay'
import { tenantOf } from '../cells'
import { readShipment, type ShipmentHeader } from '../store'
import { liveDdts } from '../../sales/portal-orders/store'
import { orderRefsOfShipment, orderWordsOf } from '../shipments/orders-of'

/**
 * Makes tracking links of a shipment (B-W2b-170; LOG-062; SHIPMENT_TRACK × Shipment): one per address it is mailed to, or
 * one to pass on (its URL in the answer, once). Tokens are minted OUTSIDE the command: only their hashes go in. ONE command
 * (on the caller: the office person, the tenant's system, the portal person in the office scope): the shipment read again
 * (a link only for one packed, on the way or delivered less than 60 days ago: factory-domain makeHeld), the pay rule, a
 * suppressed address skipped, the links (the purpose's longest life; a search's link one day; the note says how it came
 * to be), their audit rows, per mailed address the outbound row (QUEUED, the subject only: no body, no link) and its
 * audit row, and the event shipment.tracking_link_made. After the commit each mail is composed in memory WITH its link and
 * sent at once (platform/links deliverLinkMail; FAKE locally): the token is in the sent mail only, or in this answer once.
 *
 *   SHIPPED   its mail also carries the address's own link to the shipment's papers, made in the same command (../documents/link
 *             papersInTheirMail): one mail says that the goods left, where they are, and where their papers are
 *             once per address: an address that has a link not withdrawn gets nothing (a repeated event sends nothing)
 *   RENEWED   not twice to an address within ten minutes
 *   PORTAL    at most ten live links copied in the portal per shipment
 */

export { TRACKING_MAIL_TEMPLATE }

/** Nothing to make: every address had its link (or asked again too soon). */
class NothingToMake extends Error {
  constructor(readonly skipped: Skipped[]) {
    super('nothing to make')
  }
}

export interface Skipped {
  readonly email: string
  readonly reason: 'SUPPRESSED' | 'ALREADY_SENT' | 'ASKED_RECENTLY'
}

export interface MadeLink {
  readonly id: string
  readonly email: string | null
  readonly expiresAt: string
  readonly delivery: 'QUEUED' | 'SENT' | 'FAILED' | null
}

export interface MakeResult {
  readonly links: readonly MadeLink[]
  readonly skipped: readonly Skipped[]
  /** The link to pass on (when nothing was mailed): in this answer only. */
  readonly url: string | null
  /** Each link's token (made here, never stored): the search answers them to its own visitor. */
  readonly tokens: ReadonlyMap<string, string>
}

export interface Recipient {
  readonly email: string
  readonly contactId: string | null
  readonly language: string | null
}

export interface MakeRequest {
  /** The writer: an office session, the tenant's system, or a portal person in the tenant's office scope. */
  readonly caller: CommandCaller
  /** The tenant's system, which claims and sends the mails. */
  readonly delivery: CommandCaller
  readonly email: EmailRuntime
  readonly clock: Clock
  /** The web's link address for a token (officeAuth.link). */
  readonly linkUrl: (token: string) => string
  readonly shipment: ShipmentHeader
  readonly via: TrackingVia
  /** The addresses it is mailed to; empty: one link to pass on. */
  readonly to: readonly Recipient[]
  readonly language?: Locale | undefined
  readonly sender: { readonly userId: string; readonly name: string; readonly email: string | null } | null
  readonly createdById: string
  readonly idempotencyKey?: string | undefined
  readonly causationId?: string | undefined
  readonly renewalOfId?: string | null | undefined
  /** SHIPPED: the site's shipping notice, which this mail carries when its switch is on (../notices/notices noticeInside); null: it does not. */
  readonly notice?: (tools: Pick<CommandTools, 'tx' | 'emit' | 'audit'>, shipment: ShipmentHeader, recipients: number) => Promise<NoticeInside | null>
}

const DAY_MS = 24 * 60 * 60 * 1000

/** The address it leaves from: a person's own mail, and the one mail of the goods leaving, from the one that hears an answer; other news from the notices' address. */
async function identityFor(tools: Pick<CommandTools, 'tx'>, companyId: string, from: 'PERSON' | 'LEFT' | 'NEWS') {
  if (from === 'PERSON') return sendingIdentity(tools.tx, companyId, null, 'CONVERSATION')
  const [first, second] = from === 'LEFT' ? (['CONVERSATION', 'NOTIFICATION'] as const) : (['NOTIFICATION', 'CONVERSATION'] as const)
  try {
    return await sendingIdentity(tools.tx, companyId, null, first)
  } catch (error) {
    if (error instanceof DomainError) return sendingIdentity(tools.tx, companyId, null, second)
    throw error
  }
}

/** The facts the mail says (read outside the command, in the caller's scope). */
async function mailFactsOf(caller: CommandCaller, shipment: ShipmentHeader, to: readonly Recipient[], via: TrackingVia) {
  return caller.withClient(async (client) => {
    const order = await client.salesOrder.findUnique({ where: { id: shipment.salesOrderId }, select: { customerSeq: true /* th-backend-g step 1: never the office number */, customerRef: true, language: true } })
    const company = await client.company.findUnique({ where: { id: shipment.companyId }, select: { legalName: true, tradeName: true, timezone: true } })
    const party = await client.party.findUnique({ where: { id: shipment.partyId }, select: { language: true } })
    // B-W2b-422: the template in use per language (read once, filled per recipient) and the contacts' names it may say.
    const templates = new Map(await Promise.all(TEMPLATE_LANGUAGES.map(async (language) => [language, await mailTemplateOf(client, caller.factoryContext, { companyId: shipment.companyId, event: 'shipping.tracking_link', language })] as const)))
    const contactIds = to.flatMap((recipient) => (recipient.contactId ? [recipient.contactId] : []))
    const contacts = [...templates.values()].some(Boolean) && contactIds.length > 0 ? await client.partyContact.findMany({ where: { id: { in: contactIds } }, select: { id: true, name: true } }) : []
    const deliveryNote = (await liveDdts(client, [shipment.id])).get(shipment.id)?.number ?? null
    const papers = via === 'SHIPPED' ? await papersListed(client, shipment) : null
    // The mail of the goods leaving names every order they are of, as the customer does; a link to pass on names the first.
    const orders = via === 'SHIPPED' ? orderWordsOf(await orderRefsOfShipment(client, shipment)) : null
    return { order, orders, papers, deliveryNote, company, companyName: company?.tradeName ?? company?.legalName ?? '', partyLanguage: party?.language ?? null, templates, contactNames: new Map(contacts.map((contact) => [contact.id, contact.name])) }
  })
}

export async function makeTrackingLinks(request: MakeRequest): Promise<MakeResult> {
  const { caller, shipment, via } = request
  const context = caller.factoryContext!
  const tenantId = tenantOf(context)
  const facts = await mailFactsOf(caller, shipment, request.to, via)
  const localeFor = (recipient: Recipient | null): Locale =>
    via === 'SHIPPED' ? noticeLocaleOf(recipient?.language, facts.partyLanguage, facts.order?.language) : request.language ?? localeOf(recipient?.language ?? facts.partyLanguage ?? facts.order?.language ?? null)
  const mailOf = (current: ShipmentHeader, recipient: Recipient, url: string | null) => {
    const input = {
      locale: localeFor(recipient),
      companyName: facts.companyName,
      deliveryNote: facts.deliveryNote,
      // th-backend-g step 1 (§0.5): the mail names the customer's own order number ("#12"), never the office's SO-… series (its
      // reference first when it gave one; the delivery note's legal number when the order has no number of its own yet).
      orderNumber: customerRefOf('ORDER', facts.order?.customerSeq ?? null),
      customerRef: facts.orders ?? facts.order?.customerRef ?? null,
      status: current.status,
      carrierName: current.carrierName,
      expectedDeliveryAt: expectedDeliveryOf(current.status, current.expectedDeliveryAt),
      timeZone: facts.company?.timezone,
      renewal: via === 'RENEWED',
    }
    // B-W2b-422: a template in use says it in the company's words (the link filled after the command, as the code's text).
    const template = facts.templates.get(input.locale)
    if (!template) return trackingLinkMail(input, url)
    const contactName = recipient.contactId ? (facts.contactNames.get(recipient.contactId) ?? null) : null
    return fillMail(template, { ...trackingLinkMailValues(input, url), ...(facts.company ? companyValues(facts.company) : {}), 'company.name': facts.companyName, 'contact.name': contactName })
  }

  /** What stood in the notice of each link's mail. */
  const noticed = new Map<string, string>()
  const withPapers = (body: string, locale: Locale, expiresAt: Date, url: string | null): string => `${body}\n\n${papersBeside({ locale, expiresAt, titles: facts.papers?.titlesIn(locale) ?? [] }, url)}`

  const withNotice = (body: string, linkId: string): string => (noticed.get(linkId) ? `${body}\n\n${noticed.get(linkId)}` : body)

  // One token per address, or one to pass on: minted here, only their hashes enter the transaction.
  const targets: Array<Recipient | null> = request.to.length > 0 ? [...request.to] : [null]
  const minted = targets.map((recipient) => {
    const linkId = newId()
    return { recipient, linkId, token: mintLinkToken({ tenantId, partyId: shipment.partyId, linkId }).value }
  })
  // The goods left: each of them gets the papers' own link too, in this same mail.
  const papers = new Map(via === 'SHIPPED' ? request.to.map(({ email }) => {
    const id = newId()
    return [email, { id, token: mintLinkToken({ tenantId, partyId: shipment.partyId, linkId: id }).value }] as const
  }) : [])
  const days = via === 'SEARCH' ? TRACKING_LINK.searchExpiryDays : TRACKING_LINK.expiryDays

  let outcome
  try {
    outcome = await runCommand(
      caller,
      {
        name: 'shipping.trackingLink',
        idempotencyKey: request.idempotencyKey,
        input: { shipmentId: shipment.id, via, /* the event's key stands for them: they may change between two tries */ ...(via === 'SHIPPED' ? {} : { to: request.to.map((recipient) => recipient.email) }), renewalOf: request.renewalOfId ?? null },
        ...(request.causationId ? { causationId: request.causationId } : {}),
      },
      async (tools) => {
        const { tx, now } = tools
        const current = await readShipment(tx, shipment.id)
        if (!current) throw new InvalidStateError('The shipment is gone.', 'La spedizione non c’è più.')
        const held = makeHeld(current, now)
        if (held) throw new InvalidStateError(MAKE_HELD_WORDS[held])
        await assertNoPayByLink(tx, { recordType: 'Shipment', recordId: current.id })

        const addresses = request.to.map((recipient) => recipient.email)
        const suppressed = await suppressedAmong(tx, addresses)
        const skipped: Skipped[] = addresses.filter((address) => suppressed.has(address)).map((address) => ({ email: address, reason: 'SUPPRESSED' as const }))
        const existing = addresses.length > 0 ? await tx.oneOffLink.findMany({ where: { recordType: 'Shipment', recordId: current.id, purpose: 'SHIPMENT_TRACK', email: { in: addresses } }, select: { note: true, email: true, revokedAt: true, createdAt: true } }) : []
        if (via === 'PORTAL') {
          const live = await tx.oneOffLink.count({ where: { recordType: 'Shipment', recordId: current.id, purpose: 'SHIPMENT_TRACK', note: TRACKING_NOTES.PORTAL, revokedAt: null, expiresAt: { gt: now } } })
          if (live >= TRACKING_LINK.portalLinksPerShipment) {
            throw new LinkRefusedError('TOO_MANY', `${TRACKING_LINK.portalLinksPerShipment} tracking links of this shipment were copied already: pass on one of them.`, [], `Di questa spedizione sono già stati copiati ${TRACKING_LINK.portalLinksPerShipment} link di tracking: usatene uno.`)
          }
        }
        const takenBackAt = via === 'SHIPPED' ? await lastTakenBack(tx, current.id) : null
        const making = minted.filter(({ recipient }) => {
          if (!recipient) return true
          if (suppressed.has(recipient.email)) return false
          // Told that it left: a link of that mail. One the office sent while the goods were here told no leaving; one made before the leaving was taken
          // back told one that was none: the next leaving is mailed again.
          const own = existing.filter((link) => link.email === recipient.email && (via !== 'SHIPPED' || (link.note === TRACKING_NOTES.SHIPPED && (takenBackAt === null || link.createdAt.getTime() > takenBackAt.getTime()))))
          if (via === 'SHIPPED' && own.some((link) => link.revokedAt === null)) {
            skipped.push({ email: recipient.email, reason: 'ALREADY_SENT' })
            return false
          }
          if (via === 'RENEWED' && own.some((link) => link.createdAt.getTime() > now.getTime() - TRACKING_LINK.renewCoalesceMs)) {
            skipped.push({ email: recipient.email, reason: 'ASKED_RECENTLY' })
            return false
          }
          return true
        })
        if (making.length === 0) throw new NothingToMake(skipped)

        const expiresAt = new Date(now.getTime() + days * DAY_MS)
        const system = context.audience !== 'office' || request.sender === null
        const identity = making.some(({ recipient }) => recipient !== null) ? await identityFor(tools, current.companyId, !system ? 'PERSON' : via === 'SHIPPED' ? 'LEFT' : 'NEWS') : null
        const from = identity ? fromLine(identity, request.sender ? { name: request.sender.name, email: request.sender.email } : null) : null
        // The mail of the goods leaving stands in the shipment's own conversation, where an answer to it comes in.
        const beside = await papersInTheirMail(tools, tenantId, current, new Map(making.flatMap(({ recipient }) => (recipient && papers.has(recipient.email) ? [[recipient.email, papers.get(recipient.email)!] as const] : []))))
        const thread = via === 'SHIPPED' && identity ? (await ensureThread(tools, { type: 'Shipment', id: current.id }, null)).thread : null
        const threading = thread ? threadingOf((await tx.message.findMany({ where: { threadId: thread.id, emailMessageId: { not: null } }, orderBy: [{ at: 'asc' }, { id: 'asc' }], select: { emailMessageId: true } })).map((row) => row.emailMessageId as string)) : null
        const inside = new Map<Locale, string>()
        const notice = via === 'SHIPPED' && identity && request.notice ? await request.notice(tools, current, making.length) : null
        const links: Array<MadeLink & { readonly outboundId: string | null; readonly locale: Locale | null }> = []
        for (const { recipient, linkId, token } of making) {
          await tx.oneOffLink.createMany({
            data: [
              {
                id: linkId,
                companyId: current.companyId,
                partyId: current.partyId,
                purpose: 'SHIPMENT_TRACK',
                recordType: 'Shipment',
                recordId: current.id,
                tokenHash: linkTokenHash(token),
                email: recipient?.email ?? null,
                contactId: recipient?.contactId ?? null,
                renewalOfId: request.renewalOfId ?? null,
                note: TRACKING_NOTES[via],
                expiresAt,
                maxUses: 1,
                createdAt: now,
                updatedAt: now,
                createdById: request.createdById,
              },
            ],
          })
          tools.audit({
            action: 'links.create',
            recordType: 'OneOffLink',
            recordId: linkId,
            companyId: current.companyId,
            siteId: current.siteId,
            after: { purpose: 'SHIPMENT_TRACK', recordType: 'Shipment', recordId: current.id, partyId: current.partyId, email: recipient?.email ?? null, expiresAt: toUtcIso(expiresAt), maxUses: 1, via, renewalOf: request.renewalOfId ?? null },
          })
          let outboundId: string | null = null
          if (recipient && identity && from) {
            outboundId = newId()
            const locale = localeFor(recipient)
            const mail = mailOf(current, recipient, null)
            if (notice) {
              if (!inside.has(locale)) inside.set(locale, await notice.textIn(locale))
              noticed.set(linkId, inside.get(locale)!)
            }
            const stored = { subject: mail.subject.slice(0, 200), body: withNotice(mail.body, linkId) }
            const emailMessageId = messageIdFor(outboundId, identity.domain)
            const words = beside.to.includes(recipient.email) ? withPapers(stored.body, locale, beside.expiresAt, null) : stored.body
            const message = thread ? await writeMessage(tools, thread, { direction: 'OUTBOUND', channel: 'EMAIL', author: { kind: 'SYSTEM', id: null, name: identity.displayName }, bodyText: cleanBody(words), emailMessageId }) : null
            await tx.emailOutbound.create({
              data: {
                id: outboundId,
                companyId: identity.companyId,
                identityId: identity.id,
                // The goods left: the mail is the shipment's. One that did not go, or came back, makes its task there (email-out/delivery-status/tasks).
                ...(via === 'SHIPPED' ? { recordType: 'Shipment', recordId: current.id } : { recordType: 'OneOffLink', recordId: linkId }),
                templateKey: notice ? NOTICE_TEMPLATE : TRACKING_MAIL_TEMPLATE,
                locale,
                fromAddress: from.address,
                fromName: from.name,
                to: [recipient.email],
                subject: stored.subject,
                emailMessageId,
                ...(thread && message && threading ? { threadId: thread.id, messageId: message.id, inReplyTo: threading.inReplyTo, referenceIds: threading.references } : {}),
                status: 'QUEUED',
                queuedAt: now,
                createdAt: now,
                updatedAt: now,
                createdById: request.sender?.userId ?? null,
              },
              select: { id: true },
            })
            tools.audit({ recordType: 'EmailOutbound', recordId: outboundId, companyId: identity.companyId, after: { templateKey: notice ? NOTICE_TEMPLATE : TRACKING_MAIL_TEMPLATE, linkId, ...(beside.to.includes(recipient.email) ? { papersLinkId: papers.get(recipient.email)!.id } : {}), identityId: identity.id, recipients: 1, attachments: 0, status: 'QUEUED' } })
          }
          links.push({ id: linkId, email: recipient?.email ?? null, expiresAt: toUtcIso(expiresAt), delivery: outboundId ? 'QUEUED' : null, outboundId, locale: recipient ? localeFor(recipient) : null })
        }
        notice?.sent(links.filter((link) => link.outboundId !== null).length)
        tools.emit({
          type: 'shipment.tracking_link_made',
          subject: current.id,
          companyId: current.companyId,
          siteId: current.siteId,
          payload: { shipmentId: current.id, number: current.number, links: links.length, via, mailed: links.filter((link) => link.outboundId !== null).length, partyId: current.partyId /* B-SA-004 */ },
        })
        return { links, skipped, papers: { to: [...beside.to], expiresAt: toUtcIso(beside.expiresAt) }, shipment: { status: current.status, expectedDeliveryAt: current.expectedDeliveryAt ? toUtcIso(current.expectedDeliveryAt) : null } }
      },
      { ...COMMAND_SETTINGS, clock: request.clock },
    )
  } catch (error) {
    if (error instanceof NothingToMake) return { links: [], skipped: error.skipped, url: null, tokens: new Map() }
    throw error
  }
  const { result, replayed } = outcome
  const tokens = new Map(minted.map((entry) => [entry.linkId, entry.token]))

  if (replayed) {
    // A repeat: its mails went (or failed) the first time; the tokens of that first answer are gone.
    const statuses = await caller.withClient((client) => client.emailOutbound.findMany({ where: { id: { in: result.links.flatMap((link) => (link.outboundId ? [link.outboundId] : [])) } }, select: { id: true, status: true, waitingFor: true } }))
    // The worker stopped between the command and the sending: what still lies there can never go, for its links were in that memory only. It did not go,
    // and its task says so.
    if (via === 'SHIPPED')
      for (const row of statuses.filter((entry) => entry.status === 'QUEUED' && entry.waitingFor === null))
        await deliverOutbound(request.email, request.delivery, row.id, { retry: false, clock: request.clock, build: () => Promise.reject(new Error('the links of this mail are gone: the worker stopped before it was sent')) })
    const delivery = (outboundId: string | null) => {
      const status = statuses.find((row) => row.id === outboundId)?.status
      return status === 'SENT' ? ('SENT' as const) : status === 'FAILED' ? ('FAILED' as const) : outboundId ? ('QUEUED' as const) : null
    }
    return { links: result.links.map((link) => ({ id: link.id, email: link.email, expiresAt: link.expiresAt, delivery: delivery(link.outboundId) })), skipped: result.skipped, url: null, tokens: new Map() }
  }

  const sent: MadeLink[] = []
  for (const link of result.links) {
    if (!link.outboundId || !link.email) {
      sent.push({ id: link.id, email: link.email, expiresAt: link.expiresAt, delivery: null })
      continue
    }
    const url = request.linkUrl(tokens.get(link.id)!)
    const recipient = request.to.find((entry) => entry.email === link.email) ?? null
    const current = { ...shipment, status: result.shipment.status, expectedDeliveryAt: result.shipment.expectedDeliveryAt ? new Date(result.shipment.expectedDeliveryAt) : null }
    const said = mailOf(current, recipient ?? { email: link.email, contactId: null, language: link.locale }, url).body
    const paper = result.papers.to.includes(link.email) ? request.linkUrl(papers.get(link.email)!.token) : null
    if (via === 'SHIPPED') {
      const told = withNotice(said, link.id)
      const body = paper ? withPapers(told, link.locale ?? 'it', new Date(result.papers.expiresAt), paper) : told
      const outcome = await deliverOutbound(request.email, request.delivery, link.outboundId, {
        retry: false,
        clock: request.clock,
        build: (row) => linkMailMime(request.email, request.delivery, row, { body, link: url, ways: paper ? [paper] : [], door: 'shipping.tracking_link' }, null),
      })
      sent.push({ id: link.id, email: link.email, expiresAt: link.expiresAt, delivery: outcome === 'sent' ? 'SENT' : outcome === 'failed' ? 'FAILED' : 'QUEUED' })
      continue
    }
    const delivery = await deliverLinkMail(request.email, request.delivery, link.outboundId, { body: said, link: url }, request.sender?.name ?? null, request.clock)
    sent.push({ id: link.id, email: link.email, expiresAt: link.expiresAt, delivery })
  }
  const passOn = result.links.find((link) => link.email === null)
  return { links: sent, skipped: result.skipped, url: passOn ? request.linkUrl(tokens.get(passOn.id)!) : null, tokens }
}
