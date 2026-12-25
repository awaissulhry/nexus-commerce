import { depositMoneyPlaces, ownInvoicesDue, stillToInvoiceOf, type DepositMoneyPlace, type GoodsInvoiced, type WaitingDepositMoney } from '@nexus/factory-domain/invoicing/deposit'
import type { CarryInvoice } from '@nexus/factory-domain/payments/deposit-carry'
import { openOnInvoice } from '@nexus/factory-domain/payments/payments'
import type { CommandTx } from '../../core/command'
import { serverClock } from '../../core/time'
import { companiesAbroad } from '../invoicing/abroad'
import { depositInvoicesOf } from '../invoicing/from-shipment/store'
import { noDepositInvoiceNow } from '../invoicing/order-vat/facts'
import { underpaymentWrittenOff } from './write-offs/sums'
// An order's shipments through their lines.
import { shipmentsOfOrderWhere } from '../shipping/shipments/orders-of'
import { companyDay } from '../../core/zones'

/** When the order's first goods left (any shipment made for it or carrying its garments), or null. */
export async function goodsLeftAt(db: CommandTx, orderId: string | null): Promise<{ readonly at: Date; readonly on: string } | null> {
  if (!orderId) return null
  const first = await db.shipment.findFirst({ where: { ...shipmentsOfOrderWhere(orderId), shippedAt: { not: null } }, orderBy: { shippedAt: 'asc' }, select: { shippedAt: true, companyId: true } })
  return first?.shippedAt ? { at: first.shippedAt, on: await companyDay(db, first.companyId, first.shippedAt) } : null
}

const ofOrder = (orderId: string) => ({ OR: [{ salesOrderId: orderId }, { lines: { some: { salesOrderLine: { orderId } } } }] })

/** The order's issued TD01 / TD24 (named on the invoice or on one of its lines), oldest first, with what each is open for. */
export async function orderInvoicesOpen(db: CommandTx, input: { readonly companyId: string; readonly partyId: string; readonly orderId: string }): Promise<(CarryInvoice & { readonly number: string })[]> {
  const invoices = await db.invoice.findMany({
    where: { companyId: input.companyId, buyerPartyId: input.partyId, docType: { in: ['TD01', 'TD24'] }, status: { notIn: ['DRAFT', 'REJECTED'] }, ...ofOrder(input.orderId) },
    select: { id: true, number: true, currency: true, grossTotal: true, issueDate: true },
    orderBy: [{ issueDate: 'asc' }, { number: 'asc' }],
  })
  const out: (CarryInvoice & { number: string })[] = []
  for (const invoice of invoices) {
    const credited = (await db.invoice.aggregate({ where: { creditOfId: invoice.id, docType: 'TD04', status: { not: 'DRAFT' } }, _sum: { grossTotal: true } }))._sum.grossTotal ?? 0
    const allocated = (await db.paymentAllocation.aggregate({ where: { invoiceId: invoice.id }, _sum: { amount: true } }))._sum.amount ?? 0
    out.push({ id: invoice.id, number: invoice.number ?? '(no number)', currency: invoice.currency, open: openOnInvoice(invoice.grossTotal, credited, allocated + (await underpaymentWrittenOff(db, invoice.id))) })
  }
  return out
}

/** Of these credit notes, those that say the invoice was wrong: only then its goods are to be invoiced again (not after a return or a lower price). */
async function creditedForAnError(db: CommandTx, creditIds: readonly string[]): Promise<ReadonlySet<string>> {
  if (creditIds.length === 0) return new Set()
  const rows = await db.auditLog.findMany({ where: { recordType: 'Invoice', recordId: { in: [...creditIds] }, after: { path: ['reason'], equals: 'BILLING_ERROR' } }, select: { recordId: true, after: true } })
  // One for an amount corrects a price: its pieces stay invoiced.
  return new Set(rows.flatMap((row) => ((row.after as { mode?: string } | null)?.mode === 'AMOUNT' ? [] : [row.recordId!])))
}

/** What the invoices of these orders' deposits say that no invoice of the goods took off yet, VAT included. `all`: a draft that takes it off counts too. */
export async function depositInvoicesLeft(db: CommandTx, orderIds: readonly string[], deductions: 'issued' | 'all'): Promise<number> {
  if (orderIds.length === 0) return 0
  return (await depositInvoicesOf(db, { orderIds }, { deductions, except: null })).reduce((sum, deposit) => sum + Math.max(0, deposit.grossTotal - deposit.creditedGross - (deposit.netTotal > 0 ? Math.round((deposit.deductedNet * deposit.grossTotal) / deposit.netTotal) : 0)), 0)
}

/**
 * The invoices a person took this deposit's money off again, one step back: it does not go onto them by itself any more. (Their reversal gave
 * the money back to the deposit; a payment taken back as a whole gives nothing back and is not remembered.)
 */
export async function notOntoOf(db: CommandTx, depositRequestId: string): Promise<ReadonlySet<string>> {
  const rows = await db.paymentAllocation.findMany({ where: { depositRequestId, amount: { gt: 0 }, carriedFrom: { invoiceId: { not: null } } }, select: { carriedFrom: { select: { invoiceId: true } } } })
  return new Set(rows.map((row) => row.carriedFrom!.invoiceId!))
}

/**
 * How far an order's goods are invoiced; null while no invoice of them has its number. One the tax office refused counts as made (it goes
 * again with the same sums), and takes no money until then. `notOnto`: invoices this money does not go onto.
 */
export async function goodsInvoicedOf(db: CommandTx, order: { readonly orderId: string | null; readonly companyId: string; readonly partyId: string }, notOnto: ReadonlySet<string> = new Set()): Promise<GoodsInvoiced | null> {
  if (!order.orderId) return null
  const orderId = order.orderId
  const invoices = await db.invoice.findMany({
    where: { companyId: order.companyId, buyerPartyId: order.partyId, docType: { in: ['TD01', 'TD24'] }, status: { not: 'DRAFT' }, ...ofOrder(orderId) },
    select: { id: true, status: true, salesOrderId: true, grossTotal: true, lines: { where: { kind: { in: ['GOODS', 'SERVICE'] } }, select: { kind: true, quantity: true, netAmount: true, salesOrderLineId: true } }, credits: { where: { docType: 'TD04', status: { not: 'DRAFT' } }, select: { id: true, grossTotal: true } } },
  })
  if (invoices.length === 0) return null
  const wrong = await creditedForAnError(db, invoices.flatMap((invoice) => invoice.credits.map((credit) => credit.id)))
  const own = await db.salesOrder.findUniqueOrThrow({ where: { id: orderId }, select: { netAmount: true, grossAmount: true, lines: { select: { id: true, kind: true, quantity: true, closedShortQuantity: true, feeCreditedAt: true, netAmount: true } } } })
  const billed = new Map<string, number>()
  let byHand = 0
  for (const invoice of invoices) {
    const credited = invoice.credits.filter((credit) => wrong.has(credit.id)).reduce((sum, credit) => sum + credit.grossTotal, 0)
    const stands = invoice.grossTotal > 0 ? Math.max(0, 1 - credited / invoice.grossTotal) : 1
    for (const line of invoice.lines) {
      const of = line.salesOrderLineId === null ? undefined : own.lines.find((entry) => entry.id === line.salesOrderLineId)
      // A fee is billed by the service line that names it, once; goods by theirs.
      if (of && (line.kind === 'GOODS' || of.kind === 'FEE')) billed.set(of.id, (billed.get(of.id) ?? 0) + line.quantity.toNumber() * stands)
      else if (line.salesOrderLineId === null && line.kind === 'GOODS' && invoice.salesOrderId === orderId) byHand += line.netAmount * stands
    }
  }
  const left = stillToInvoiceOf(
    own,
    own.lines.map((line) => ({ quantity: line.quantity, closedShort: line.closedShortQuantity ?? 0, feeCredited: line.kind === 'FEE' && line.feeCreditedAt !== null, netAmount: line.netAmount, billed: billed.get(line.id) ?? 0 })),
    byHand,
  )
  // Deposits that have their own invoice and are on no goods' invoice yet come off what is left first.
  const waiting = await depositInvoicesLeft(db, [orderId], 'issued')
  return { open: (await orderInvoicesOpen(db, { companyId: order.companyId, partyId: order.partyId, orderId })).filter((invoice) => !notOnto.has(invoice.id)).map((invoice) => invoice.open), stillToInvoice: Math.max(0, left - waiting), left, refused: invoices.some((invoice) => invoice.status === 'REJECTED') }
}

/** Whether every piece of an order that will be sent is gone (fees are never sent). */
export async function allGoodsLeft(db: CommandTx, orderId: string): Promise<boolean> {
  const lines = await db.salesOrderLine.findMany({ where: { orderId, kind: { not: 'FEE' } }, select: { id: true, quantity: true, closedShortQuantity: true } })
  const sent = await db.shipmentLine.groupBy({ by: ['salesOrderLineId'], where: { salesOrderLineId: { in: lines.map((line) => line.id) }, shipment: { status: { in: ['SHIPPED', 'DELIVERED'] } } }, _sum: { quantity: true } })
  return lines.every((line) => (sent.find((row) => row.salesOrderLineId === line.id)?._sum.quantity ?? 0) >= line.quantity - (line.closedShortQuantity ?? 0))
}

const REQUEST = { id: true, orderId: true, companyId: true, partyId: true, currency: true, fiscalDocument: true, fiscalRule: true } as const

/**
 * What the deposit's own invoices say of the money that is still there: one that was credited BECAUSE its money went back says nothing of the
 * money that came after. (Credited while its money stayed: a person's business, it counts.)
 */
async function invoicedOnceOf(db: CommandTx, depositRequestId: string, rows: readonly { readonly id: string; readonly amount: number; readonly reversalOfId: string | null }[]): Promise<number> {
  const own = await db.invoice.findMany({ where: { depositRequestId, docType: 'TD02', status: { not: 'DRAFT' } }, select: { grossTotal: true, credits: { where: { docType: 'TD04', status: { not: 'DRAFT' } }, select: { grossTotal: true } } } })
  const once = own.reduce((sum, invoice) => sum + invoice.grossTotal, 0)
  const credited = own.reduce((sum, invoice) => sum + invoice.credits.reduce((notes, note) => notes + note.grossTotal, 0), 0)
  if (credited === 0) return once
  const reversals = rows.filter((row) => row.reversalOfId !== null)
  const moved = new Set((await db.paymentAllocation.findMany({ where: { carriedFromId: { in: reversals.map((row) => row.id) } }, select: { carriedFromId: true } })).map((row) => row.carriedFromId))
  const back = reversals.filter((row) => !moved.has(row.id)).reduce((sum, row) => sum - row.amount, 0)
  return once - Math.min(credited, back)
}

/** Where the money of one deposit goes that is on no invoice of its own yet. Read only. */
export async function depositPlacesOf(db: CommandTx, depositRequestId: string): Promise<DepositMoneyPlace[]> {
  const request = await db.depositRequest.findUnique({ where: { id: depositRequestId }, select: REQUEST })
  if (!request || request.fiscalDocument !== 'TD02') return []
  const rows = await db.paymentAllocation.findMany({ where: { depositRequestId }, select: { id: true, paymentId: true, amount: true, reversalOfId: true, payment: { select: { receivedOn: true, createdAt: true } } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  const reversed = new Set(rows.flatMap((row) => (row.reversalOfId ? [row.reversalOfId] : [])))
  const live = rows.filter((row) => row.amount > 0 && !reversed.has(row.id))
  if (live.length === 0) return []
  return depositMoneyPlaces({
    fiscalDocument: request.fiscalDocument,
    fiscalRule: request.fiscalRule,
    payments: live.map((row) => ({ paymentId: row.paymentId, allocationId: row.id, paidOn: row.payment.receivedOn.toISOString().slice(0, 10), writtenAt: row.payment.createdAt, amount: row.amount })),
    invoicedOnce: await invoicedOnceOf(db, depositRequestId, rows),
    goodsLeftAt: await goodsLeftAt(db, request.orderId),
    goods: await goodsInvoicedOf(db, request, await notOntoOf(db, depositRequestId)),
    noneNow: await noDepositInvoiceNow(db, request, serverClock.now()),
  })
}

/** A deposit request whose money waits for its own invoice. */
export interface WaitingDeposit {
  readonly depositRequestId: string
  readonly orderId: string
  readonly companyId: string
  readonly partyId: string
  readonly currency: string
  readonly money: readonly WaitingDepositMoney[]
  /** A person drafts its invoice: theirs goes. */
  readonly drafted: boolean
}

/** The money of these orders' deposits that has no invoice of its own yet and one is due for it. Read only. */
export async function waitingDepositsOf(db: CommandTx, orderIds: readonly string[]): Promise<WaitingDeposit[]> {
  if (orderIds.length === 0) return []
  const requests = await db.depositRequest.findMany({ where: { orderId: { in: [...orderIds] }, fiscalDocument: 'TD02', status: { in: ['OPEN', 'PAID'] } }, select: REQUEST, orderBy: { id: 'asc' } })
  // A company outside Italy makes no deposit invoice, whatever its request said when it was asked: nothing waits for one.
  const abroad = await companiesAbroad(db, requests.map((request) => request.companyId))
  const waiting: WaitingDeposit[] = []
  for (const request of requests) {
    if (abroad.has(request.companyId)) continue
    const money = ownInvoicesDue(await depositPlacesOf(db, request.id))
    if (money.length === 0) continue
    waiting.push({
      depositRequestId: request.id,
      orderId: request.orderId!,
      companyId: request.companyId,
      partyId: request.partyId,
      currency: request.currency,
      money,
      drafted: (await db.invoice.count({ where: { depositRequestId: request.id, docType: 'TD02', status: 'DRAFT' } })) > 0,
    })
  }
  return waiting
}
