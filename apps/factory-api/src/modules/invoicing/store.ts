import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { ForbiddenError, NotFoundError, UnauthenticatedError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, type Permission } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { draftDeadline } from '@nexus/factory-domain/invoicing/from-shipment/deadlines'
import { isAbroadSeller } from '@nexus/factory-domain/invoicing/document'
import type { VatSummaryEntry } from '@nexus/factory-domain/invoicing/invoices'
import { INVOICES_VIEW } from '@nexus/factory-domain/invoicing/permissions'
import { asMoney } from '@nexus/factory-domain/money/marked'
import type { CommandCaller, CommandTx } from '../../core/command'
import { actorOf, type OfficeContext } from '../../core/context'
import { serverClock } from '../../core/time'
import { sellerAbroadOf } from './abroad'
// B-W2b-401 (FIN-095): a self-invoice holds a purchase's amounts (cost) and asks the supplier for no payment.
import { isSelfInvoiceDocType } from '@nexus/factory-domain/invoicing/self-invoices/self-invoices'
import { underpaymentWrittenOff } from '../payments/write-offs/sums'
import { partyRef } from '../payments/store'
import { companyDay } from '../../core/zones'

/**
 * The invoicing module's reads (factory-db money.prisma Invoice, InvoiceLine): the columns every read names, the views
 * its answers share (money marked with the price grain: the API drops it for staff without money.price), and who may
 * see and act on an invoice: office only, can() on its company AND its buyer (a role limited to some customers reaches
 * only theirs). A reader takes a command's transaction or a scoped client: row-level security decides what it finds.
 */

export type Reader = FactoryClient | CommandTx

export function officeContextOf(caller: CommandCaller): OfficeContext {
  const context = caller.factoryContext
  if (!context) throw new UnauthenticatedError()
  if (context.audience !== 'office') throw new ForbiddenError()
  return context
}

/** The scope of an invoice (or of what it is about): its company and buyer. */
export interface InvoiceScope {
  readonly companyId: string
  readonly partyId: string
}

export const mayOn = (context: OfficeContext, permission: Permission, scope: InvoiceScope): boolean => can(actorOf(context), permission, { companyId: scope.companyId, partyId: scope.partyId })

/** The caller may see the record (`see`, else 404) and do `permission` on it (else 403). */
export function assertMay(context: OfficeContext, see: Permission, permission: Permission, scope: InvoiceScope | null, what = 'Invoice'): asserts scope is InvoiceScope {
  if (!scope || !mayOn(context, see, scope)) throw new NotFoundError(`${what} not found.`)
  if (!mayOn(context, permission, scope)) throw new ForbiddenError()
}

export const INVOICE_COLUMNS = {
  id: true,
  companyId: true,
  buyerPartyId: true,
  partyId: true,
  docType: true,
  status: true,
  numberSeriesId: true,
  number: true,
  year: true,
  issueDate: true,
  issuedAt: true,
  issuedById: true,
  currency: true,
  priceBasis: true,
  seller: true,
  billTo: true,
  netTotal: true,
  vatTotal: true,
  grossTotal: true,
  vatSummary: true,
  stampDutyAmount: true,
  paymentTerms: true,
  causale: true,
  documentRefs: true,
  salesOrderId: true,
  depositRequestId: true,
  creditOfId: true,
  xmlFileId: true,
  pdfFileId: true,
  internalNote: true,
  version: true,
  createdAt: true,
  updatedAt: true,
  createdById: true,
} as const satisfies Prisma.InvoiceSelect
export type InvoiceRow = Prisma.InvoiceGetPayload<{ select: typeof INVOICE_COLUMNS }>

export const LINE_COLUMNS = {
  id: true,
  invoiceId: true,
  seq: true,
  kind: true,
  description: true,
  itemCode: true,
  quantity: true,
  uom: true,
  unitPrice: true,
  discountPct: true,
  netAmount: true,
  grossAmount: true,
  vatRatePct: true,
  vatNature: true,
  vatLegalRef: true,
  salesOrderLineId: true,
  size: true,
  ddtId: true,
  depositInvoiceId: true,
  // B-W2a-54 (wave 7/7): what a charge bills; the schedule step a line bills.
  chargeKind: true,
  milestoneId: true,
  // B-W2a-61: a credit note's line crediting a customer return's line.
  returnLineId: true,
} as const satisfies Prisma.InvoiceLineSelect
export type LineRow = Prisma.InvoiceLineGetPayload<{ select: typeof LINE_COLUMNS }>

/** The invoice's header, or null (missing, or out of the caller's tenant). */
// ── B-SA-004 (Sales page plan P17'): the customer an invoice's live events name (the office's live wall) ──────────────────────
/** The invoice's buyer, read on the server (null: no such invoice), for the `partyId` of its invoice.* events. */
export async function invoiceLiveParty(db: Reader, invoiceId: string): Promise<string | null> {
  return (await db.invoice.findUnique({ where: { id: invoiceId }, select: { buyerPartyId: true } }))?.buyerPartyId ?? null
}
// ── end B-SA-004 ──

export async function readInvoice(db: Reader, invoiceId: string): Promise<InvoiceRow | null> {
  if (!isUuid(invoiceId)) return null
  return db.invoice.findUnique({ where: { id: invoiceId }, select: INVOICE_COLUMNS })
}

export const readLines = (db: Reader, invoiceId: string): Promise<LineRow[]> => db.invoiceLine.findMany({ where: { invoiceId }, select: LINE_COLUMNS, orderBy: { seq: 'asc' } })

/** The invoice the office may see (else 404) and act on with `permission` (else 403). */
export async function officeInvoice(caller: CommandCaller, invoiceId: string, permission: Permission = INVOICES_VIEW): Promise<InvoiceRow> {
  const context = officeContextOf(caller)
  const invoice = await caller.withClient((client) => readInvoice(client, invoiceId))
  assertMay(context, INVOICES_VIEW, permission, invoice ? { companyId: invoice.companyId, partyId: invoice.buyerPartyId } : null)
  // B-W2b-401: a self-invoice's amounts are a purchase's: only for a person who sees costs (money.cost).
  if (isSelfInvoiceDocType(invoice!.docType) && !mayOn(context, 'money.cost', { companyId: invoice!.companyId, partyId: invoice!.buyerPartyId })) throw new NotFoundError('Invoice not found.')
  return invoice!
}

const day = (value: Date | null): string | null => (value ? value.toISOString().slice(0, 10) : null)
const at = (value: Date | null): string | null => (value ? toUtcIso(value) : null)
const decimal = (value: Prisma.Decimal | null, places: number): string | null => (value === null ? null : value.toFixed(places))

export const lineView = (line: LineRow) => ({
  id: line.id,
  seq: line.seq,
  kind: line.kind,
  description: line.description,
  itemCode: line.itemCode,
  quantity: line.quantity.toFixed(4),
  uom: line.uom,
  unitPrice: asMoney('price', line.unitPrice.toFixed(6)),
  discountPct: decimal(line.discountPct, 4),
  netAmount: asMoney('price', line.netAmount),
  grossAmount: asMoney('price', line.grossAmount),
  vatRatePct: line.vatRatePct.toFixed(2),
  vatNature: line.vatNature,
  vatLegalRef: line.vatLegalRef,
  salesOrderLineId: line.salesOrderLineId,
  size: line.size,
  ddtId: line.ddtId,
  depositInvoiceId: line.depositInvoiceId,
  chargeKind: line.chargeKind,
  milestoneId: line.milestoneId,
  returnLineId: line.returnLineId,
})

/** An issued invoice whose XML or PDF is not stored yet (the worker makes them, or POST …/files). */
export const filesPending = (invoice: Pick<InvoiceRow, 'status' | 'xmlFileId' | 'pdfFileId' | 'seller'>): boolean =>
  invoice.status !== 'DRAFT' && ((invoice.xmlFileId === null && !isAbroadSeller(invoice.seller)) || invoice.pdfFileId === null)

/** The header as JSON (dates as strings), money marked. */
export function headerView(invoice: InvoiceRow) {
  return {
    id: invoice.id,
    version: invoice.version,
    companyId: invoice.companyId,
    buyerPartyId: invoice.buyerPartyId,
    docType: invoice.docType,
    status: invoice.status,
    numberSeriesId: invoice.numberSeriesId,
    number: invoice.number,
    year: invoice.year,
    issueDate: day(invoice.issueDate),
    issuedAt: at(invoice.issuedAt),
    issuedById: invoice.issuedById,
    currency: invoice.currency,
    priceBasis: invoice.priceBasis,
    seller: (invoice.seller ?? null) as Record<string, unknown> | null,
    billTo: invoice.billTo as Record<string, unknown>,
    netTotal: asMoney('price', invoice.netTotal),
    vatTotal: asMoney('price', invoice.vatTotal),
    grossTotal: asMoney('price', invoice.grossTotal),
    vatSummary: asMoney('price', invoice.vatSummary as unknown as VatSummaryEntry[]),
    stampDutyAmount: asMoney('price', invoice.stampDutyAmount),
    paymentTerms: asMoney('price', (invoice.paymentTerms ?? null) as Record<string, unknown> | null),
    causale: invoice.causale,
    documentRefs: (invoice.documentRefs ?? null) as unknown[] | null,
    salesOrderId: invoice.salesOrderId,
    depositRequestId: invoice.depositRequestId,
    creditOfId: invoice.creditOfId,
    xmlFileId: invoice.xmlFileId,
    pdfFileId: invoice.pdfFileId,
    filesPending: filesPending(invoice),
    internalNote: invoice.internalNote,
    createdAt: toUtcIso(invoice.createdAt),
    updatedAt: toUtcIso(invoice.updatedAt),
  }
}

/**
 * What an invoice still asks or owes (B-W1-51; A2 SCR-081 "Payments": the balance): its gross (after the deposits it
 * deducts) less its issued credit notes less what is paid on it. A TD02 is paid through its deposit request: a credit
 * note on it is money to give back. A credit note asks nothing. B-W2a-61: what PAID refunds of its credit notes gave
 * back (`refunded`) is no longer paid on it. A small difference written off on it (the bank kept it) is asked no more, and is
 * never money to give back.
 */
export function balanceOf(invoice: Pick<InvoiceRow, 'docType' | 'status' | 'grossTotal'>, paid: number, credited: number, refunded = 0, writtenOff = 0): { open: number; refundDue: number } {
  // B-W2b-401: a self-invoice (TD16-TD19) is the company's own VAT document of a purchase: nothing is paid on it.
  if (invoice.status === 'DRAFT' || invoice.docType === 'TD04' || isSelfInvoiceDocType(invoice.docType)) return { open: 0, refundDue: 0 }
  if (invoice.docType === 'TD02') return { open: 0, refundDue: Math.max(0, credited - refunded) }
  const rest = invoice.grossTotal - credited - (paid - refunded)
  return { open: Math.max(0, rest - writtenOff), refundDue: Math.max(0, -rest) }
}

/**
 * A DRAFT TD01/TD24 of shipped goods: its legal deadline (B-W2a-54, FIN-065; the record's countdown), from the DDTs its
 * lines name. Null for an issued invoice, another type, or a draft without a DDT.
 */
async function draftDeadlineOf(db: Reader, invoice: Pick<InvoiceRow, 'status' | 'docType' | 'companyId'>, lines: readonly LineRow[]) {
  if (invoice.status !== 'DRAFT' || (invoice.docType !== 'TD01' && invoice.docType !== 'TD24')) return null
  const ids = [...new Set(lines.flatMap((line) => (line.ddtId ? [line.ddtId] : [])))]
  // The last day to invoice is Italian law: a company outside Italy has none here.
  if (ids.length === 0 || (await sellerAbroadOf(db, invoice.companyId))) return null
  const ddts = await db.ddt.findMany({ where: { id: { in: ids } }, select: { number: true, documentDate: true } })
  return draftDeadline(invoice.docType, ddts.map((ddt) => ({ number: ddt.number, date: ddt.documentDate.toISOString().slice(0, 10) })), await companyDay(db, invoice.companyId, serverClock.now()))
}

/** The invoice record: header, buyer's name, lines, what is paid and credited on it and its balance. */
export async function invoiceDetail(db: Reader, invoice: InvoiceRow) {
  const lines = await readLines(db, invoice.id)
  const party = await db.party.findUnique({ where: { id: invoice.buyerPartyId }, select: { code: true, legalName: true, tradeName: true } })
  const paid = (await db.paymentAllocation.aggregate({ where: { invoiceId: invoice.id }, _sum: { amount: true } }))._sum.amount ?? 0
  const credited = (await db.invoice.aggregate({ where: { creditOfId: invoice.id, docType: 'TD04', status: { not: 'DRAFT' } }, _sum: { grossTotal: true } }))._sum.grossTotal ?? 0
  // B-W2a-61: the refunds paid on its credit notes (receivables.prisma Refund, PAID).
  const refunded = (await db.refund.aggregate({ where: { status: 'PAID', creditNote: { creditOfId: invoice.id } }, _sum: { amount: true } }))._sum.amount ?? 0
  const writtenOff = await underpaymentWrittenOff(db, invoice.id)
  const balance = balanceOf(invoice, paid, credited, refunded, writtenOff)
  return {
    ...headerView(invoice),
    party: partyRef(party),
    lines: lines.map(lineView),
    paidAmount: asMoney('price', paid),
    creditedAmount: asMoney('price', credited),
    writtenOffAmount: asMoney('price', writtenOff),
    openAmount: asMoney('price', balance.open),
    refundDueAmount: asMoney('price', balance.refundDue),
    deadline: await draftDeadlineOf(db, invoice, lines),
  }
}

export type InvoiceDetail = Awaited<ReturnType<typeof invoiceDetail>>
