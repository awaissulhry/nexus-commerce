import { isSelfInvoiceDocType } from '@nexus/factory-domain/invoicing/self-invoices/self-invoices'
import type { FactoryClient } from '@nexus/factory-db'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { CommandTx } from '../../../core/command'
import { targetFacts } from '../../payments/online/store'
import { readInvoice } from '../store'
import { depositMoneyOf, invoiceContacts } from './mail'
import { companyZone, lastMomentOf } from '../../../core/zones'

/**
 * One paper is one piece of news for its customer. An invoice or a credit note that is issued can reach the same person three ways: its own mail
 * with the PDF, the portal's news of it, the invoice's conversation. What the portal's news must know so that it says it once, and rightly.
 */

type Db = FactoryClient | CommandTx
type News = { readonly messageKey: 'portal.invoice.issued' | 'portal.credit_note.issued'; readonly params: Record<string, string | number | boolean | null> }

/** What the news of an issued paper says; null: no paper of ours to a customer. */
export async function newsOfIssued(db: Db, invoiceId: string): Promise<(News & { readonly companyId: string; readonly partyId: string }) | null> {
  const invoice = await readInvoice(db, invoiceId)
  if (!invoice || invoice.status === 'DRAFT' || isSelfInvoiceDocType(invoice.docType)) return null
  const place = { companyId: invoice.companyId, partyId: invoice.buyerPartyId }
  if (invoice.docType === 'TD04') {
    const credited = invoice.creditOfId ? await db.invoice.findUnique({ where: { id: invoice.creditOfId }, select: { number: true } }) : null
    const lines = await db.invoiceLine.findMany({ where: { invoiceId, returnLineId: { not: null } }, select: { returnLine: { select: { rma: { select: { customerSeq: true } } } } } })
    const returns = [...new Set(lines.flatMap((line) => line.returnLine?.rma.customerSeq ?? []))]
    // A credit note for several returns names none of them: its page does.
    return { ...place, messageKey: 'portal.credit_note.issued', params: { ofInvoice: credited?.number ?? null, forReturn: returns.length === 1 ? returns[0]! : null } }
  }
  const facts = await targetFacts(db, 'INVOICE', invoiceId)
  // The deposit they paid goes onto it in a moment: it is not asked again.
  const left = facts ? facts.open - (await depositMoneyOf(db, invoice)).before : 0
  const toPay = facts !== null && (invoice.docType === 'TD01' || invoice.docType === 'TD24') && left > 0
  return { ...place, messageKey: 'portal.invoice.issued', params: toPay ? { toPay, toPayBy: facts.dueDate ? toUtcIso(lastMomentOf(facts.dueDate, await companyZone(db, invoice.companyId))) : null } : {} }
}

/** The address the paper's own mail goes to, when it was asked with the press that issued it ("Invoice and send"); null: no mail of its own, or it did not go. */
export async function ownMailGoesTo(db: Db, invoiceId: string): Promise<string | null> {
  const press = await db.moneyPress.findFirst({ where: { recordId: invoiceId, kind: 'INVOICE_SEND', status: { in: ['WAITING', 'ACTED', 'DONE'] } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { companyId: true, partyId: true, asked: true, outcome: true } })
  const asked = (press?.asked ?? {}) as { readonly mail?: unknown; readonly contactId?: unknown }
  const mail = ((press?.outcome ?? {}) as { readonly mail?: { readonly state?: unknown; readonly emailId?: unknown } }).mail
  if (!press || asked.mail !== true || mail?.state === 'NOT_SENT') return null
  if (typeof mail?.emailId === 'string' && (await db.emailOutbound.count({ where: { id: mail.emailId, status: { in: ['FAILED', 'WITHDRAWN', 'BOUNCED'] } } })) > 0) return null
  if (typeof asked.contactId !== 'string') return (await invoiceContacts(db, { companyId: press.companyId, partyId: press.partyId }))[0]?.email ?? null
  const contact = await db.partyContact.findUnique({ where: { id: asked.contactId }, select: { partyId: true, email: true } })
  return contact?.partyId === press.partyId ? (contact.email?.trim().toLowerCase() ?? null) : null
}

/** This message is only the paper's own mail (./mail.ts mailInvoice, nothing typed beside it): the news of the paper says it already. */
export async function isPapersOwnMail(db: Db, invoiceId: string, messageId: string): Promise<boolean> {
  const mail = await db.emailOutbound.findFirst({ where: { messageId }, select: { id: true } })
  if (!mail) return false
  const sent = await db.auditLog.findFirst({ where: { action: 'invoices.mail', recordType: 'Invoice', recordId: invoiceId, after: { path: ['outboundId'], equals: mail.id } }, select: { after: true } })
  return sent !== null && (sent.after as { readonly withWords?: unknown } | null)?.withWords !== true
}
