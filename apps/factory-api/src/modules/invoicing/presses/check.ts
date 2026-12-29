import { issueStops } from '@nexus/factory-domain/invoicing/checks'
import { invoiceCopyOf } from '@nexus/factory-domain/invoicing/document'
import { paperLanguageOf } from '@nexus/factory-domain/documents/model'
import { INVOICES_MANAGE } from '@nexus/factory-domain/invoicing/permissions'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { command, type CommandCaller } from '../../../core/command'
import { importVatOf } from '../abroad'
import { issuedInvoiceOf } from '../invoice-files'
import { draftChecks } from '../issue'
import { lookAtIssue } from '../paper-facts'
import { officeContextOf, readLines } from '../store'
import { saysNoAccount } from '../facts'
import { depositsUnsentOf, goesThere, taxOfficeOf } from '../tax-office'
import { draftOfGoods, goodsPlan, type GoodsInput } from './ask'
import { invoiceContacts, mailHindrance, depositMoneyOf } from './mail'

/**
 * POST /invoicing/presses/check (invoices.manage): the invoice these goods would make, looked at before the press: its sums, its number, the
 * paper as the customer will see it, what is not right yet, who gets the mail. It is made by the very code of the press and taken away again
 * with the transaction, so what is shown is what comes; nothing is written.
 */
class Looked<T> extends Error {
  constructor(readonly seen: T) {
    super('looked at, not kept')
  }
}

export async function checkInvoice(caller: CommandCaller, goods: GoodsInput) {
  const context = officeContextOf(caller)
  const known = await goodsPlan(caller, goods, 'body', INVOICES_MANAGE)
  const look = async (tools: Parameters<typeof draftOfGoods>[0]) => {
    const { tx } = tools
    const invoice = await draftOfGoods(tools, goods, known)
    const checks = await draftChecks(tx, invoice)
    const party = await tx.party.findUniqueOrThrow({ where: { id: invoice.buyerPartyId }, select: { legalName: true, tradeName: true } })
    const lines = await readLines(tx, invoice.id)
    const lineIds = [...new Set(lines.flatMap((line) => (line.salesOrderLineId ? [line.salesOrderLineId] : [])))]
    // Issued by this very look: the deposit's invoices that go first.
    const first = await tx.invoice.findMany({ where: { id: { in: lines.flatMap((line) => (line.depositInvoiceId ? [line.depositInvoiceId] : [])) }, issuedAt: tools.now }, select: { number: true, grossTotal: true }, orderBy: { number: 'asc' } })
    const orderIds = [...new Set([...(invoice.salesOrderId ? [invoice.salesOrderId] : []), ...(await tx.salesOrderLine.findMany({ where: { id: { in: lineIds } }, select: { orderId: true } })).map((line) => line.orderId)])]
    const orders = await tx.salesOrder.findMany({ where: { id: { in: orderIds } }, select: { id: true, number: true }, orderBy: { number: 'asc' } })
    const contacts = await invoiceContacts(tx, { companyId: invoice.companyId, partyId: invoice.buyerPartyId })
    const money = await depositMoneyOf(tx, invoice)
    const taxOffice = await taxOfficeOf(tx, invoice.companyId)
    const deposits = goesThere(taxOffice) ? await depositsUnsentOf(tx, invoice.id) : []
    const paper = (invoice.billTo as { address?: unknown } | null)?.address ? await issuedInvoiceOf(tx, invoice.id, { draftAs: { number: checks.numberPreview ?? '—', issueDate: checks.issueDate } }) : null
    const language = paper ? paperLanguageOf(paper.language) : 'it'
    const due = (invoice.paymentTerms as { installments?: readonly { dueDate?: string }[] } | null)?.installments?.find((entry) => typeof entry.dueDate === 'string')?.dueDate ?? null
    return {
      companyId: invoice.companyId,
      party: { id: invoice.buyerPartyId, name: party.tradeName?.trim() || party.legalName },
      docType: invoice.docType,
      currency: invoice.currency,
      netTotal: asMoney('price', invoice.netTotal),
      vatTotal: asMoney('price', invoice.vatTotal),
      grossTotal: asMoney('price', invoice.grossTotal),
      issueDate: checks.issueDate,
      dueDate: due,
      numberPreview: checks.numberPreview,
      paidBefore: asMoney('price', money.before),
      depositKept: asMoney('price', money.kept),
      depositStays: money.stays,
      depositsFirst: first.map((row) => ({ number: row.number!, gross: asMoney('price', row.grossTotal) })),
      orders,
      problems: checks.problems.map((problem) => ({ code: problem.code, path: problem.path, message: problem.message })),
      ready: issueStops(checks.problems).stops.length === 0,
      mail: { contacts, problem: await mailHindrance(tx, context, invoice, contacts) },
      taxOffice,
      noAccount: await saysNoAccount(tx, invoice),
      depositsUnsent: deposits.flatMap((deposit) => (deposit.refused ? [] : [deposit.number])),
      depositsRefused: deposits.flatMap((deposit) => (deposit.refused ? [deposit.number] : [])),
      importVatIn: await importVatOf(tx, lines, (invoice.billTo as { address?: { country?: string } } | null)?.address?.country ?? null),
      paper: asMoney('price', paper ? { document: JSON.parse(JSON.stringify(invoiceCopyOf(paper.issued, language))) as Record<string, unknown>, language, lookId: await lookAtIssue(tx, invoice) } : null),
    }
  }
  try {
    await command(caller, { name: 'invoices.lookBeforeSend', input: goods }, async (tools) => {
      throw new Looked(await look(tools))
    })
  } catch (error) {
    if (error instanceof Looked) return error.seen as Awaited<ReturnType<typeof look>>
    throw error
  }
  throw new Error('invoices.lookBeforeSend: nothing was looked at')
}
