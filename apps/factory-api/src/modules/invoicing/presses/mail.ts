import { isSelfInvoiceDocType } from '@nexus/factory-domain/invoicing/self-invoices/self-invoices'
import type { FastifyRequest } from 'fastify'
import { inWords, DomainError, ForbiddenError, InvalidStateError, isDomainError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { businessDate, toUtcIso } from '@nexus/factory-domain/core/time'
import { EMAIL_SEND } from '@nexus/factory-domain/auth/permissions/catalogue'
import { heldGrains } from '@nexus/factory-domain/auth/grains/grains'
import { partsStillAsked } from '@nexus/factory-domain/invoicing/document'
import { invoiceMail, MAIL_NOT_SENT, type MailNotSent } from '@nexus/factory-domain/invoicing/presses/rules'
import type { DepositStays } from '@nexus/factory-domain/documents/model'
import { customerOrderRefOf } from '@nexus/factory-domain/sales/customer-numbers'
import { INVOICES_VIEW } from '@nexus/factory-domain/invoicing/permissions'
import { paperLanguageOf } from '@nexus/factory-domain/documents/model'
import { linkTerms } from '@nexus/factory-domain/links/purposes'
import { linkTokenHash, mintLinkToken } from '@nexus/factory-domain/links/token'
import { keptPaperOf, paidBeforeKept } from '../paper-kept'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { officeAuthOf } from '../../../platform/auth/sessions/office-auth'
import { companyMailReady, NO_SENDER_ISSUE, sendEmail, suppressedAmong } from '../../../platform/email-out/outbound'
import { shareWithParty } from '../sdi/copy'
import { depositInvoicesLeft } from '../../payments/deposit-waiting'
import { paidBeforeOn } from '../../payments/paid-before'
import { underpaymentWrittenOff } from '../../payments/write-offs/sums'
import { mayOn, officeContextOf, officeInvoice, readInvoice, readLines, balanceOf, type InvoiceRow, type Reader } from '../store'
import { whoMayReadPrices } from '../../../platform/portal/tasks/price-sight'

/**
 * The invoice's way to the customer: the mail with its PDF (from "Invoice and send", or pressed again on the invoice), and a link to the
 * paper for WhatsApp or by hand. The mail is on the invoice's own thread, from the person who pressed; the PDF is shared with the
 * customer in the same command, so who may send the invoice needs no right to share files. When no mail can go the reason is a code
 * (MAIL_NOT_SENT), never a mail that fails later without a word.
 */

export class MailNotSentError extends DomainError {
  constructor(readonly why: MailNotSent) {
    super('invalid_state', MAIL_NOT_SENT[why], [{ path: `mail/${why}`, message: MAIL_NOT_SENT[why] }])
  }
}

export interface MailContact {
  readonly id: string
  readonly name: string
  readonly email: string
}

/** Who an invoice goes to: the customer's people for invoices, else those for orders, with an address, by name. */
export async function invoiceContacts(db: Reader, { companyId, partyId }: { readonly companyId: string; readonly partyId: string }): Promise<MailContact[]> {
  for (const role of ['INVOICES', 'ORDERS'] as const) {
    const rows = await db.partyContact.findMany({ where: { partyId, status: 'ACTIVE', roles: { has: role }, email: { not: null } }, select: { id: true, name: true, email: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }] })
    const found = rows.flatMap((row) => (row.email?.trim() ? [{ id: row.id, name: row.name, email: row.email.trim().toLowerCase() }] : []))
    // An invoice is all sums: a login without prices never gets one by itself.
    const may = await whoMayReadPrices(db, { companyId, partyId }, found)
    if (may.length > 0) return may
  }
  return []
}

type Addressed = Pick<InvoiceRow, 'companyId' | 'buyerPartyId' | 'docType'>
/** Who this paper goes to. A document we write to ourselves about a supplier's bill (TD16 to TD19) goes to nobody: its party is that supplier. */
export const paperContacts = async (db: Reader, invoice: Addressed): Promise<MailContact[]> => (isSelfInvoiceDocType(invoice.docType) ? [] : invoiceContacts(db, { companyId: invoice.companyId, partyId: invoice.buyerPartyId }))

/** Why no mail with this invoice could go now; null: it could. */
export async function mailHindrance(db: Reader, context: OfficeContext, invoice: Addressed, contacts: readonly MailContact[]): Promise<MailNotSent | null> {
  if (isSelfInvoiceDocType(invoice.docType)) return 'OUR_OWN'
  if (!mayOn(context, EMAIL_SEND, { companyId: invoice.companyId, partyId: invoice.buyerPartyId }) || !heldGrains(actorOf(context)).has('price')) return 'NO_RIGHT'
  if (!(await companyMailReady(db, invoice.companyId))) return 'NO_MAILBOX'
  const at = { companyId: invoice.companyId, partyId: invoice.buyerPartyId }
  if ((await whoMayReadPrices(db, at, contacts)).length > 0) return null
  // Somebody has an address, but their login shows no prices: the way out is another one.
  return contacts.length > 0 || (await db.partyContact.count({ where: { partyId: at.partyId, status: 'ACTIVE', roles: { hasSome: ['INVOICES', 'ORDERS'] }, email: { not: null } } })) > 0 ? 'NO_PRICES' : 'NO_CONTACT'
}

const ordersOf = async (db: Reader, invoice: InvoiceRow): Promise<string[]> => {
  const lineIds = [...new Set((await readLines(db, invoice.id)).flatMap((line) => (line.salesOrderLineId ? [line.salesOrderLineId] : [])))]
  const lines = lineIds.length > 0 ? await db.salesOrderLine.findMany({ where: { id: { in: lineIds } }, select: { orderId: true } }) : []
  return [...new Set([...(invoice.salesOrderId ? [invoice.salesOrderId] : []), ...lines.map((row) => row.orderId)])]
}

const customerOrders = async (db: Reader, invoice: InvoiceRow): Promise<string[]> => {
  const orderIds = await ordersOf(db, invoice)
  if (orderIds.length === 0) return []
  // As the customer calls them: its PO, else its own count ("#12"); never the office's number.
  return (await db.salesOrder.findMany({ where: { id: { in: orderIds } }, select: { customerSeq: true, customerRef: true }, orderBy: { number: 'asc' } })).flatMap((row) => customerOrderRefOf(row) ?? [])
}

/** What they paid before on deposits: `before` goes onto this invoice and is on none yet, `kept` stays for the next invoice of these goods, or is more than the orders ask when none comes (`stays`). */
export async function depositMoneyOf(db: Reader, invoice: InvoiceRow): Promise<{ readonly before: number; readonly kept: number; readonly stays: DepositStays }> {
  if (invoice.docType !== 'TD01' && invoice.docType !== 'TD24') return { before: 0, kept: 0, stays: 'NEXT' }
  const orderIds = await ordersOf(db, invoice)
  const { paid, stays } = await paidBeforeOn(db, invoice, orderIds)
  const sumOf = (takenOff: boolean) => paid.reduce((sum, row) => sum + (row.takenOff === takenOff ? row.amount : 0), 0)
  const kept = sumOf(false) + (await depositInvoicesLeft(db, orderIds, invoice.status === 'DRAFT' ? 'all' : 'issued'))
  return { before: sumOf(true), kept, stays: kept > 0 ? await stays() : 'NEXT' }
}

/** The money the mail says: what is on the invoice, what they paid before that goes onto it, what is left of both, and what credit notes took off, and what stays for the next one. */
export async function moneyOfMail(db: Reader, invoice: InvoiceRow): Promise<{ readonly open: number; readonly paid: number; readonly before: number; readonly kept: number; readonly stays: DepositStays; readonly credited: number }> {
  const paid = (await db.paymentAllocation.aggregate({ where: { invoiceId: invoice.id }, _sum: { amount: true } }))._sum.amount ?? 0
  const credited = (await db.invoice.aggregate({ where: { creditOfId: invoice.id, docType: 'TD04', status: { not: 'DRAFT' } }, _sum: { grossTotal: true } }))._sum.grossTotal ?? 0
  return { open: balanceOf(invoice, paid, credited, 0, await underpaymentWrittenOff(db, invoice.id)).open, paid, credited, ...(await depositMoneyOf(db, invoice)) }
}

export interface MailInput {
  readonly contactId?: string | null | undefined
  readonly message?: string | null | undefined
}

/** The mail with the invoice's PDF, queued in ONE command; a MailNotSentError says why none can go. */
export async function mailInvoice(caller: CommandCaller, invoiceId: string, input: MailInput, idempotencyKey?: string): Promise<{ emailId: string; to: string[] }> {
  const context = officeContextOf(caller)
  const invoice = await officeInvoice(caller, invoiceId)
  if (invoice.status === 'DRAFT') throw new InvalidStateError('It is a draft: it goes to the customer once it has its number.', 'È una bozza: va al cliente quando ha il suo numero.')
  const facts = await caller.withClient(async (db) => {
    const all = await paperContacts(db, invoice)
    const named = input.contactId ? await db.partyContact.findUnique({ where: { id: input.contactId }, select: { id: true, partyId: true, name: true, email: true, status: true } }) : null
    if (input.contactId && (!named || named.partyId !== invoice.buyerPartyId || named.status !== 'ACTIVE' || !named.email?.trim())) throw new ValidationError('This person is no contact of the customer with an e-mail address.', [{ path: 'body/contactId', ...inWords('Pick a person of the customer.', 'Scegli una persona del cliente.') }], 'Questa persona non è del cliente, o non ha un indirizzo e-mail.')
    const to = named ? { id: named.id, name: named.name, email: named.email!.trim().toLowerCase() } : (all[0] ?? null)
    const hindrance = await mailHindrance(db, context, invoice, to ? [to] : [])
    const company = await db.company.findUniqueOrThrow({ where: { id: invoice.companyId }, select: { legalName: true, tradeName: true } })
    const own = await db.invoice.findUniqueOrThrow({ where: { id: invoice.id }, select: { language: true, paperKept: true, buyer: { select: { language: true } } } })
    const user = await db.user.findUniqueOrThrow({ where: { id: context.actorId }, select: { displayName: true, email: true } })
    const kept = keptPaperOf(own.paperKept)
    return { paidBefore: kept ? paidBeforeKept(kept) : [], to, hindrance, company, language: own.language ?? own.buyer.language, user, orders: await customerOrders(db, invoice), ...(await moneyOfMail(db, invoice)) }
  })
  if (facts.hindrance) throw new MailNotSentError(facts.hindrance)
  if (invoice.pdfFileId === null) throw new MailNotSentError('NO_PAPER')
  const to = facts.to!
  const language = paperLanguageOf(facts.language)
  // As the paper says it: a part that is paid is not asked.
  const parts = (invoice.paymentTerms as { installments?: readonly { amount: number; dueDate?: string }[] } | null)?.installments ?? []
  const payBy = partsStillAsked(parts, invoice.grossTotal - Math.max(0, facts.open - facts.before))
  const text = invoiceMail({ language, creditNote: invoice.docType === 'TD04', number: invoice.number!, issueDate: businessDate(invoice.issueDate!, 'UTC'), total: invoice.grossTotal, currency: invoice.currency, payBy, open: facts.open, paid: facts.paid, before: facts.before, credited: facts.credited, kept: facts.kept, stays: facts.stays, paidBefore: facts.paidBefore, orders: facts.orders, contactName: to.name, companyName: facts.company.tradeName?.trim() || facts.company.legalName, message: input.message ?? null, senderName: facts.user.displayName })
  try {
    const { result } = await command(caller, { name: 'invoices.mail', idempotencyKey, input: { invoiceId, contactId: to.id, message: input.message ?? null } }, async (tools) => {
      if ((await suppressedAmong(tools.tx, [to.email])).size > 0) throw new MailNotSentError('BOUNCED')
      const current = (await readInvoice(tools.tx, invoice.id))!
      await shareWithParty(tools, current.pdfFileId!, invoice.buyerPartyId)
      const sent = await sendEmail(tools, { record: { type: 'Invoice', id: invoice.id }, sender: { userId: context.actorId, name: facts.user.displayName, email: facts.user.email }, to: [to.email], showsPrices: true, subject: text.subject, body: text.body, attachments: [current.pdfFileId!], locale: language })
      tools.audit({ action: 'invoices.mail', recordType: 'Invoice', recordId: invoice.id, companyId: invoice.companyId, after: { outboundId: sent.outbound.id, contactId: to.id, ...(input.message?.trim() ? { withWords: true } : {}) } })
      return { emailId: sent.outbound.id, to: [to.email] }
    })
    return result
  } catch (error) {
    if (error instanceof MailNotSentError || !isDomainError(error)) throw error
    if (error.issues?.some((issue) => issue.path === NO_SENDER_ISSUE)) throw new MailNotSentError('NO_MAILBOX')
    throw error
  }
}

/** GET …/mail: who it can go to, why no mail can go, and how it went before. */
export async function mailState(caller: CommandCaller, invoiceId: string) {
  const context = officeContextOf(caller)
  const invoice = await officeInvoice(caller, invoiceId)
  return caller.withClient(async (db) => {
    const contacts = await paperContacts(db, invoice)
    const phone = (await db.partyContact.findFirst({ where: { partyId: invoice.buyerPartyId, status: 'ACTIVE', phone: { not: null } }, select: { phone: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }] }))?.phone ?? null
    const mails = await db.emailOutbound.findMany({ where: { recordType: 'Invoice', recordId: invoice.id }, select: { id: true, queuedAt: true, to: true, status: true, createdById: true }, orderBy: [{ queuedAt: 'desc' }, { id: 'desc' }], take: 20 })
    const people = new Map((await db.user.findMany({ where: { id: { in: mails.flatMap((mail) => (mail.createdById ? [mail.createdById] : [])) } }, select: { id: true, displayName: true } })).map((row) => [row.id, row.displayName]))
    const problem = await mailHindrance(db, context, invoice, contacts)
    return { contacts, problem, phone, sent: mails.map((mail) => ({ id: mail.id, at: toUtcIso(mail.queuedAt), to: mail.to, status: mail.status, by: mail.createdById ? (people.get(mail.createdById) ?? null) : null })), maySend: problem === null && invoice.status !== 'DRAFT' }
  })
}

/**
 * POST …/paper-link: a link that opens the invoice's PDF, shown this once. For who could mail the paper to the same customer (the same
 * right, the price grain): the paper leaves the house either way. Kept like every other link: it ends, it can be taken back.
 */
export async function paperLink(request: FastifyRequest, invoiceId: string, idempotencyKey?: string): Promise<{ url: string; expiresAt: string }> {
  const context = officeContextOf(request)
  const invoice = await officeInvoice(request, invoiceId)
  const scope = { companyId: invoice.companyId, partyId: invoice.buyerPartyId }
  if (!mayOn(context, INVOICES_VIEW, scope) || !mayOn(context, EMAIL_SEND, scope) || !heldGrains(actorOf(context)).has('price')) throw new ForbiddenError()
  if (invoice.status === 'DRAFT') throw new InvalidStateError('It is a draft: there is no paper to show yet.', 'È una bozza: non c’è ancora una carta da mostrare.')
  if (isSelfInvoiceDocType(invoice.docType)) throw new MailNotSentError('OUR_OWN')
  if (invoice.pdfFileId === null) throw new InvalidStateError('The PDF is not made yet: try again in a minute.', 'Il PDF non è ancora pronto: riprova tra un minuto.')
  const linkId = newId()
  const token = mintLinkToken({ tenantId: context.tenantId, partyId: invoice.buyerPartyId, linkId })
  const { result } = await command(request, { name: 'invoices.paperLink', idempotencyKey, input: { invoiceId } }, async (tools) => {
    const { tx, now } = tools
    const current = await readInvoice(tx, invoice.id)
    if (!current?.pdfFileId) throw new NotFoundError('Invoice not found.')
    await shareWithParty(tools, current.pdfFileId, invoice.buyerPartyId)
    const terms = linkTerms('DOCUMENT_VIEW', {}, now)
    await tx.oneOffLink.createMany({ data: [{ id: linkId, companyId: invoice.companyId, partyId: invoice.buyerPartyId, purpose: 'DOCUMENT_VIEW', recordType: 'StoredFile', recordId: current.pdfFileId, tokenHash: linkTokenHash(token.value), email: null, note: `Invoice ${invoice.number}`, expiresAt: terms.expiresAt, maxUses: terms.maxUses, passwordHash: null, contactId: null, createdAt: now, updatedAt: now, createdById: context.actorId }] })
    await tx.linkFile.createMany({ data: [{ id: newId(), partyId: invoice.buyerPartyId, linkId, fileId: current.pdfFileId, position: 1, createdAt: now }] })
    tools.audit({ action: 'links.create', recordType: 'OneOffLink', recordId: linkId, companyId: invoice.companyId, after: { purpose: 'DOCUMENT_VIEW', recordType: 'StoredFile', recordId: current.pdfFileId, invoiceId: invoice.id, expiresAt: toUtcIso(terms.expiresAt) } })
    return { expiresAt: toUtcIso(terms.expiresAt) }
  })
  return { url: officeAuthOf(request.server).link('/l', token.value), expiresAt: result.expiresAt }
}
