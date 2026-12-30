import { SELF_INVOICE_DOC_TYPES } from '@nexus/factory-domain/invoicing/self-invoices/self-invoices'
import type { Prisma } from '@nexus/factory-db'
import { ForbiddenError } from '@nexus/factory-domain/core/errors'
import { can, holds, scopeWhere, type Actor, type Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate, toUtcIso } from '@nexus/factory-domain/core/time'
import { EMAIL_SEND } from '@nexus/factory-domain/auth/permissions/catalogue'
import { INVOICES_VIEW } from '@nexus/factory-domain/invoicing/permissions'
import { seesPrices } from '@nexus/factory-domain/files/priced'
import { PURCHASING_SEND } from '@nexus/factory-domain/purchasing/permissions'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import { QUOTES_SEND } from '@nexus/factory-domain/sales/quotes/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { ApiError } from '../../../core/errors'
import { invoiceContacts } from '../../../modules/invoicing/presses/mail'
import { orderWall } from '../../../modules/purchasing/orders'
import { suppressedAmong } from '../outbound'
import type { WaitedView } from './contract'

/**
 * What was made while no mail could go (GET /integrations/mailbox/waited): a list a person looks at, and then sends in one press,
 * each by its own existing command. Nothing here ever goes by itself.
 *
 *   people    everybody whose invitation is still open and was never mailed (its link was given by hand, or not at all): the office's
 *             (users.invite) and the customers' and suppliers' (partners.invite over the party). Sending makes a NEW link, so one
 *             given by hand stops: the list says it. An invitation that ended is only counted: it is made again on its own page.
 *   papers    order confirmations made and never sent, of orders still open (orders.manage, and who sees prices); quotes marked sent
 *             with no mail, whose offer still stands (quotes.send, and who sees prices); purchase orders marked sent with no mail, whose
 *             supplier has not answered (purchasing.send). They may have been given by hand, so the page never ticks them by itself; a
 *             quote or a purchase order goes with a NEW link. Invoices (email.send, and who sees prices): the ones whose mail was asked for and
 *             did not go, and the ones with a number from before the first mail that ever left from their company. One a person chose to
 *             send no mail with, while mail worked, is not here.
 *   blocked   no mail goes to that address: it stands in the list with its reason, and is not sent.
 */

type Client = Prisma.TransactionClient
const INVITATION_MAILS = { startsWith: 'auth.', contains: 'invitation' } as const
const OPEN_ORDERS = ['CONFIRMED', 'IN_PRODUCTION', 'READY'] as const
const PAPERS_SINCE_MS = 60 * 24 * 3_600_000
const MOST = 200

export async function whatWaited(caller: CommandCaller, now: Date): Promise<WaitedView> {
  const context = caller.factoryContext
  if (!context) throw new ApiError('unauthenticated')
  if (context.audience !== 'office') throw new ForbiddenError()
  const actor = actorOf(context)
  return caller.withClient(async (client) => {
    const { people, ended } = await peopleOf(client, actor, now)
    const papers = await papersOf(client, actor, now)
    const blocked = await suppressedAmong(client, [...people.map((person) => person.email.toLowerCase()), ...papers.flatMap((paper) => (paper.to ? [paper.to.toLowerCase()] : []))])
    const isBlocked = (address: string | null) => address !== null && blocked.has(address.toLowerCase())
    return { people: people.map((person) => ({ ...person, blocked: isBlocked(person.email) })), ended, papers: papers.map((paper) => ({ ...paper, blocked: isBlocked(paper.to) })) }
  })
}

async function peopleOf(client: Client, actor: Actor, now: Date): Promise<{ people: Omit<WaitedView['people'][number], 'blocked'>[]; ended: number }> {
  const office = holds(actor, 'users.invite' satisfies Permission)
  const partners = holds(actor, 'partners.invite' satisfies Permission)
  if (!office && !partners) return { people: [], ended: 0 }
  const rows = await client.invitation.findMany({
    where: {
      acceptedAt: null,
      revokedAt: null,
      user: { status: 'INVITED' },
      OR: [...(office ? [{ audience: 'OFFICE' as const }] : []), ...(partners ? [{ audience: 'PARTNER' as const }] : [])],
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: MOST,
    select: { id: true, userId: true, email: true, audience: true, partyId: true, createdAt: true, expiresAt: true, user: { select: { displayName: true } }, party: { select: { legalName: true, tradeName: true, companyId: true } } },
  })
  if (rows.length === 0) return { people: [], ended: 0 }
  const mails = await client.emailOutbound.findMany({ where: { recordType: 'User', recordId: { in: rows.map((row) => row.userId) }, templateKey: INVITATION_MAILS, status: { in: ['SENDING', 'SENT', 'DELIVERED'] } }, select: { recordId: true, queuedAt: true } })
  // The mail of an invitation is written right after it: one of the same person from then on carried its link.
  const mailed = new Set(rows.filter((row) => mails.some((mail) => mail.recordId === row.userId && mail.queuedAt.getTime() >= row.createdAt.getTime() - 60_000)).map((row) => row.id))
  const mine = rows.filter((row) => !mailed.has(row.id) && (row.audience === 'OFFICE' || (row.partyId !== null && can(actor, 'partners.invite' satisfies Permission, { partyId: row.partyId, ...(row.party?.companyId ? { companyId: row.party.companyId } : {}) }))))
  const open = mine.filter((row) => row.expiresAt.getTime() > now.getTime())
  return {
    people: open.map((row) => ({
      invitationId: row.id,
      userId: row.userId,
      kind: row.audience === 'OFFICE' ? 'OFFICE' : 'PORTAL',
      name: row.user.displayName,
      email: row.email,
      party: row.partyId ? { id: row.partyId, name: row.party?.tradeName?.trim() || (row.party?.legalName ?? '') } : null,
      since: toUtcIso(row.createdAt),
      until: toUtcIso(row.expiresAt),
    })),
    ended: mine.length - open.length,
  }
}

type Paper = Omit<WaitedView['papers'][number], 'blocked'>
const nameOf = (party: { readonly tradeName: string | null; readonly legalName: string }): string => party.tradeName?.trim() || party.legalName
const PARTY = { select: { legalName: true, tradeName: true } } as const

/** Of these sent records, the ones no mail left for since they were sent: the ids whose paper reached nobody from here. */
async function neverMailed(client: Client, recordType: string, sent: readonly { readonly id: string; readonly sentAt: Date }[]): Promise<ReadonlySet<string>> {
  const mails = await client.emailOutbound.findMany({ where: { recordType, recordId: { in: sent.map((row) => row.id) }, status: { in: ['QUEUED', 'SENDING', 'SENT', 'DELIVERED'] } }, select: { recordId: true, queuedAt: true } })
  return new Set(sent.filter((row) => !mails.some((mail) => mail.recordId === row.id && mail.queuedAt.getTime() >= row.sentAt.getTime() - 60_000)).map((row) => row.id))
}

async function contactsOf(client: Client, ids: readonly (string | null)[]): Promise<ReadonlyMap<string, string | null>> {
  const contacts = await client.partyContact.findMany({ where: { id: { in: ids.filter((id): id is string => id !== null) }, status: 'ACTIVE', erasedAt: null }, select: { id: true, email: true } })
  return new Map(contacts.map((contact) => [contact.id, contact.email]))
}

/**
 * One source for each kind of paper, in the page's order; each asks its own right and reads only what its own command would send. A new
 * kind is one line here (and in WAITED_PAPERS); the page has its door and its words by kind.
 */
const PAPER_SOURCES: readonly ((client: Client, actor: Actor, now: Date) => Promise<Paper[]>)[] = [quotesOf, confirmationsOf, invoicesOf, purchaseOrdersOf]

async function papersOf(client: Client, actor: Actor, now: Date): Promise<Paper[]> {
  const papers: Paper[] = []
  for (const source of PAPER_SOURCES) papers.push(...(await source(client, actor, now)))
  return papers
}

/** Quotes sent while no mail could go (their link was given by hand), still waiting for their customer: quotes.send, and who sees prices. */
async function quotesOf(client: Client, actor: Actor, now: Date): Promise<Paper[]> {
  if (!holds(actor, QUOTES_SEND) || !seesPrices(actor)) return []
  const quotes = await client.quote.findMany({
    where: { AND: [scopeWhere(actor, QUOTES_SEND, { company: 'companyId', party: 'partyId' }) as Prisma.QuoteWhereInput, { status: 'SENT', versions: { some: { status: 'SENT', sentAt: { gte: new Date(now.getTime() - PAPERS_SINCE_MS) } } } }] },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: MOST,
    select: { id: true, version: true, number: true, contactId: true, currentRevision: true, party: PARTY, versions: { where: { status: 'SENT' }, select: { revision: true, sentAt: true, validUntil: true } } },
  })
  // An offer that ended gets no new link: a new version is made on its own page.
  const today = businessDate(now)
  const open = quotes.flatMap((quote) => {
    const version = quote.versions.find((row) => row.revision === quote.currentRevision)
    return version?.sentAt && version.validUntil && version.validUntil.toISOString().slice(0, 10) >= today ? [{ ...quote, sentAt: version.sentAt }] : []
  })
  if (open.length === 0) return []
  const [waits, contacts] = [await neverMailed(client, 'Quote', open), await contactsOf(client, open.map((quote) => quote.contactId))]
  return open.filter((quote) => waits.has(quote.id)).map((quote) => ({ kind: 'QUOTE', id: quote.id, version: quote.version, number: quote.number, party: nameOf(quote.party), to: quote.contactId ? (contacts.get(quote.contactId) ?? null) : null, since: toUtcIso(quote.sentAt), newLink: true }))
}

/** Purchase orders marked sent with no mail (placed by hand), still waiting for the supplier's word: purchasing.send. */
async function purchaseOrdersOf(client: Client, actor: Actor, now: Date): Promise<Paper[]> {
  if (!holds(actor, PURCHASING_SEND)) return []
  const orders = await client.purchaseOrder.findMany({
    where: { AND: [orderWall(actor), scopeWhere(actor, PURCHASING_SEND, { company: 'companyId', site: 'siteId', party: 'partyId' }) as Prisma.PurchaseOrderWhereInput, { status: 'SENT', sentAt: { gte: new Date(now.getTime() - PAPERS_SINCE_MS) } }] },
    orderBy: [{ sentAt: 'desc' }, { id: 'desc' }],
    take: MOST,
    select: { id: true, version: true, number: true, contactId: true, sentAt: true, party: PARTY },
  })
  const sent = orders.map((order) => ({ ...order, sentAt: order.sentAt! }))
  if (sent.length === 0) return []
  const [waits, contacts] = [await neverMailed(client, 'PurchaseOrder', sent), await contactsOf(client, sent.map((order) => order.contactId))]
  return sent.filter((order) => waits.has(order.id)).map((order) => ({ kind: 'PURCHASE_ORDER', id: order.id, version: order.version, number: order.number, party: nameOf(order.party), to: order.contactId ? (contacts.get(order.contactId) ?? null) : null, since: toUtcIso(order.sentAt), newLink: true }))
}

/** Invoices and credit notes with their number that no mail left with: email.send and invoices.view over the customer, and who sees prices. */
async function invoicesOf(client: Client, actor: Actor, now: Date): Promise<Paper[]> {
  if (!holds(actor, EMAIL_SEND) || !holds(actor, INVOICES_VIEW) || !seesPrices(actor)) return []
  const mine = (permission: Permission) => scopeWhere(actor, permission, { company: 'companyId', party: 'buyerPartyId' }) as Prisma.InvoiceWhereInput
  const rows = await client.invoice.findMany({
    where: { AND: [mine(EMAIL_SEND), mine(INVOICES_VIEW), { status: { notIn: ['DRAFT', 'REJECTED'] }, docType: { notIn: [...SELF_INVOICE_DOC_TYPES] }, number: { not: null }, pdfFileId: { not: null }, issuedAt: { gte: new Date(now.getTime() - PAPERS_SINCE_MS) } }] },
    orderBy: [{ issuedAt: 'desc' }, { id: 'desc' }],
    take: MOST,
    select: { id: true, version: true, number: true, companyId: true, buyerPartyId: true, issuedAt: true, buyer: PARTY },
  })
  if (rows.length === 0) return []
  const invoices = rows.map((row) => ({ ...row, sentAt: row.issuedAt! }))
  const waits = await neverMailed(client, 'Invoice', invoices)
  // What a person asked for when they made it: the newest press speaks. One that still waits goes by itself.
  const presses = await client.moneyPress.findMany({ where: { kind: 'INVOICE_SEND', recordId: { in: [...waits] } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { recordId: true, status: true, asked: true } })
  const began = new Map<string, Date | null>()
  for (const { companyId } of invoices) if (!began.has(companyId)) began.set(companyId, (await client.emailOutbound.findFirst({ where: { companyId, sentAt: { not: null } }, orderBy: { sentAt: 'asc' }, select: { sentAt: true } }))?.sentAt ?? null)
  const people = new Map<string, string | null>()
  const papers: Paper[] = []
  for (const invoice of invoices) {
    if (!waits.has(invoice.id)) continue
    const press = presses.find((row) => row.recordId === invoice.id)
    if (press?.status === 'WAITING' || press?.status === 'ACTED') continue
    const asked = (press?.asked as { readonly mail?: boolean } | undefined)?.mail === true
    const first = began.get(invoice.companyId)
    if (!asked && first && first < invoice.sentAt) continue
    const buyer = `${invoice.companyId}|${invoice.buyerPartyId}`
    if (!people.has(buyer)) people.set(buyer, (await invoiceContacts(client, { companyId: invoice.companyId, partyId: invoice.buyerPartyId }))[0]?.email ?? null)
    papers.push({ kind: 'INVOICE', id: invoice.id, version: invoice.version, number: invoice.number!, party: nameOf(invoice.buyer), to: people.get(buyer) ?? null, since: toUtcIso(invoice.sentAt), newLink: false })
  }
  return papers
}

/** Confirmations made and never sent, of orders still open: orders.manage, and who sees prices. */
async function confirmationsOf(client: Client, actor: Actor, now: Date): Promise<Paper[]> {
  if (!holds(actor, ORDERS_MANAGE) || !seesPrices(actor)) return []
  const orders = await client.salesOrder.findMany({
    where: { AND: [scopeWhere(actor, ORDERS_MANAGE, { company: 'companyId', party: 'partyId' }) as Prisma.SalesOrderWhereInput, { status: { in: [...OPEN_ORDERS] }, confirmationSentAt: null, createdAt: { gte: new Date(now.getTime() - PAPERS_SINCE_MS) } }] },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: MOST,
    select: { id: true, version: true, number: true, partyId: true, party: { select: { legalName: true, tradeName: true, contacts: { where: { status: 'ACTIVE', erasedAt: null, roles: { has: 'ORDERS' }, email: { not: null } }, select: { email: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 1 } } } },
  })
  if (orders.length === 0) return []
  const papers = await client.generatedDocument.findMany({ where: { recordType: 'SalesOrder', kind: 'ORDER_CONFIRMATION', recordId: { in: orders.map((order) => order.id) } }, select: { recordId: true, createdAt: true }, orderBy: { createdAt: 'desc' } })
  return orders.flatMap((order) => {
    const paper = papers.find((entry) => entry.recordId === order.id)
    return paper ? [{ kind: 'CONFIRMATION' as const, id: order.id, version: order.version, number: order.number, party: nameOf(order.party), to: order.party.contacts[0]?.email ?? null, since: toUtcIso(paper.createdAt), newLink: false }] : []
  })
}
