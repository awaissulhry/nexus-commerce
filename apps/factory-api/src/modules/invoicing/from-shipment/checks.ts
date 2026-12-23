// B-OP-033 (order page N5): the paper DDTs an invoice cites.
import { citedDdts } from '@nexus/factory-domain/invoicing/fatturapa/build'
import { freightProblems } from '@nexus/factory-domain/invoicing/charges/charges'
import type { IssueProblem } from '@nexus/factory-domain/invoicing/checks'
import { creditProblems } from '@nexus/factory-domain/invoicing/credit-note/credit-note'
import { deductionProblems, planDeductions } from '@nexus/factory-domain/invoicing/from-shipment/deductions'
import { ddtInvoiceProblems, type DdtFacts } from '@nexus/factory-domain/invoicing/from-shipment/shipped'
import { amountText, treatmentOf } from '@nexus/factory-domain/invoicing/invoices'
import { outsideVatArea, shipToAddress } from '@nexus/factory-domain/tax/special-territories'
import { treatmentKey } from '@nexus/factory-domain/tax/vat-treatment'
import { depositPlacesOf, waitingDepositsOf } from '../../payments/deposit-waiting'
import { serverClock } from '../../../core/time'
import { orderVatOf } from '../order-vat/facts'
import type { InvoiceRow, LineRow, Reader } from '../store'
import { storedSourceOf, termsOfOrders } from '../terms'
import { creditedInvoiceOf, depositInvoicesOf, freightBilledOf, freightOf, invoicedOf, readDdts, shippedOf } from './store'
import { returnCreditIssueProblems } from '../credit-note/checks'
// B-W2b-401: the invoice a debit note adds to, the supplier's invoice a self-invoice integrates (DatiFattureCollegate).
import { depthRelatedOf } from '../self-invoices/hooks'

/**
 * The checks of B-W1-51 that the issue adds to the invoice core's (facts.ts reviewIssue: the "Before you issue" panel,
 * the issue's pre-check and its check again under the locks, and a rejected invoice's resend), each problem in words:
 *
 *   DDT_*            the DDTs the lines name: not cancelled, their goods shipped, never billed beyond what they carried
 *                    less what OTHER issued invoices bill (TD01, TD24; shipped/ddtInvoiceProblems);
 *   DEDUCTION_*      the deposit invoices deducted: issued TD02s of the company, not rejected, never deducted beyond their
 *                    net less their credit notes (from-shipment/deductions);
 *   DEPOSIT_NOT_OFF  a warning: a deposit of the orders of its goods could still come off this invoice and does not (a draft made
 *                    before the deposit was paid, or its deduction removed), or money of it still waits for its own invoice;
 *   VAT_DIFFERS      a warning: Italian VAT although the order says VAT 0 (the customer's number is not proven now);
 *   VAT_ZERO_HOME    a warning: goods delivered in Italy on lines with VAT 0;
 *   DEPOSIT_TWICE    a TD02 of money that belongs on the goods' invoice (a warning);
 *   TERMS_DIFFER, PRICE_ZERO  warnings: its orders have different payment terms; goods at a price of zero;
 *   CREDIT_*         a TD04: its reason, the invoice it credits (issued, not rejected, not a credit note) and what is still
 *                    creditable (credit-note).
 *   CHARGE_FREIGHT_* B-W2a-54: a FREIGHT charge naming a DDT — billed once per shipment (no other issued invoice bills
 *                    it), at the figure the shipment holds now (charges/freightProblems; B-W2b-GB02: a GROSS invoice's
 *                    line too, with the line's VAT).
 * And the references the FatturaPA pre-check needs to build the file as it will be issued: the DDTs (number and date,
 * each line's DDT when there are several) and the credited invoice.
 */

export interface IssueReferences {
  readonly ddts: { readonly number: string; readonly date: string }[]
  /** Line id → its DDT's number. */
  readonly ddtNumbers: ReadonlyMap<string, string>
  readonly credits: { readonly number: string; readonly issueDate: string } | null
  /** Deposit invoice id → its number and date. */
  readonly deposits: ReadonlyMap<string, { readonly number: string; readonly issueDate: string }>
}

export async function issueReferences(db: Reader, invoice: InvoiceRow, lines: readonly LineRow[]): Promise<IssueReferences> {
  const ddtIds = [...new Set(lines.flatMap((line) => (line.ddtId ? [line.ddtId] : [])))]
  const ddts = ddtIds.length > 0 ? await readDdts(db, { id: { in: ddtIds } }) : []
  const ddtNumbers = new Map(lines.flatMap((line) => {
    const ddt = ddts.find((entry) => entry.id === line.ddtId)
    return ddt ? [[line.id, ddt.number] as const] : []
  }))
  const credited = invoice.creditOfId ? await db.invoice.findUnique({ where: { id: invoice.creditOfId }, select: { number: true, issueDate: true } }) : null
  const depositIds = [...new Set(lines.flatMap((line) => (line.depositInvoiceId ? [line.depositInvoiceId] : [])))]
  const deposits = depositIds.length > 0 ? await db.invoice.findMany({ where: { id: { in: depositIds } }, select: { id: true, number: true, issueDate: true } }) : []
  return {
    // B-OP-033 (order page N5): beside its lines' Nexus DDTs, the paper DDTs it cites (goods recorded as made elsewhere).
    ddts: citedDdts(ddts.map((ddt) => ({ number: ddt.number, date: ddt.date })), invoice.documentRefs),
    ddtNumbers,
    credits: credited && credited.number && credited.issueDate ? { number: credited.number, issueDate: credited.issueDate.toISOString().slice(0, 10) } : await depthRelatedOf(db, invoice),
    deposits: new Map(deposits.flatMap((row) => (row.number && row.issueDate ? [[row.id, { number: row.number, issueDate: row.issueDate.toISOString().slice(0, 10) }] as const] : []))),
  }
}

/** The B-W1-51 problems of an invoice about to be issued (or resent), read now in `db`. */
export async function shippedAndMoneyProblems(db: Reader, invoice: InvoiceRow, lines: readonly LineRow[]): Promise<IssueProblem[]> {
  const problems: IssueProblem[] = []
  if (invoice.docType === 'TD01' || invoice.docType === 'TD24') {
    const ddtIds = [...new Set(lines.flatMap((line) => (line.ddtId ? [line.ddtId] : [])))]
    const ddtRows = ddtIds.length > 0 ? await readDdts(db, { id: { in: ddtIds } }) : []
    if (ddtIds.length > 0) {
      const ddts = ddtRows
      const facts = new Map<string, DdtFacts>(ddts.map((ddt) => [ddt.id, { id: ddt.id, number: ddt.number, cancelled: ddt.cancelled, shipmentStatus: ddt.shipmentStatus }]))
      const others = (await invoicedOf(db, ddtIds, invoice.id)).filter((line) => !line.draft)
      problems.push(
        ...ddtInvoiceProblems(
          lines.map((line) => ({ seq: line.seq, kind: line.kind, ddtId: line.ddtId, salesOrderLineId: line.salesOrderLineId, size: line.size, quantity: line.quantity.toFixed(4) })),
          facts,
          await shippedOf(db, ddts),
          others,
        ),
      )
    }
    problems.push(...vatZeroAtHome(lines, ddtRows))
    // B-W2b-GB02 (G147): with the line's amount with VAT and its rate (a GROSS invoice's freight is compared too).
    const freight = lines.flatMap((line, index) => (line.kind === 'CHARGE' && line.chargeKind === 'FREIGHT' && line.ddtId ? [{ index, ddtId: line.ddtId, netAmount: line.netAmount, grossAmount: line.grossAmount, vatRatePct: line.vatRatePct.toFixed(2) }] : []))
    if (freight.length > 0) {
      const freightDdts = [...new Set(freight.map((line) => line.ddtId))]
      const rows = await readDdts(db, { id: { in: freightDdts } })
      const others = (await freightBilledOf(db, freightDdts, invoice.id)).filter((row) => !row.draft)
      problems.push(...freightProblems(freight, new Map(rows.map((row) => [row.id, freightOf(row)])), others, invoice.priceBasis, invoice.currency))
    }
    const deducted = lines.flatMap((line, index) => (line.kind === 'DEPOSIT_DEDUCTION' && line.depositInvoiceId ? [{ index, depositInvoiceId: line.depositInvoiceId, netAmount: line.netAmount }] : []))
    if (deducted.length > 0) {
      const deposits = await depositInvoicesOf(db, { ids: deducted.map((line) => line.depositInvoiceId) }, { deductions: 'issued', except: invoice.id })
      problems.push(...deductionProblems(invoice.companyId, deducted, new Map(deposits.map((deposit) => [deposit.id, deposit])), invoice.currency))
    }
    problems.push(...(await depositNotOff(db, invoice, lines)))
    problems.push(...(await termsDiffer(db, invoice, lines)))
    const free = lines.filter((line) => line.kind === 'GOODS' && line.netAmount === 0)
    if (free.length > 0) problems.push({ code: 'PRICE_ZERO', path: `lines/${lines.indexOf(free[0]!)}/unitPrice`, message: `${free.length === 1 ? `Line ${free[0]!.seq} (${free[0]!.description.slice(0, 80)}) is` : `${free.length} lines are`} invoiced at 0.00: a gift, or a price nobody typed?` })
  }
  problems.push(...(await vatDiffers(db, invoice, lines)))
  if (invoice.docType === 'TD02' && invoice.depositRequestId) {
    const places = await depositPlacesOf(db, invoice.depositRequestId)
    const own = places.reduce((sum, place) => sum + (place.goes === 'OWN_INVOICE' ? place.amount : 0), 0)
    if (own < invoice.grossTotal && places.some((place) => place.goes !== 'OWN_INVOICE')) problems.push({ code: 'DEPOSIT_TWICE', path: 'depositRequest', message: "The goods left or were invoiced before this money: their invoice asks for the whole price, and this one would ask for the same money again. Delete this draft: the money goes onto the goods' invoice." })
  }
  if (invoice.docType === 'TD04') {
    const credited = invoice.creditOfId ? await creditedInvoiceOf(db, invoice.creditOfId, invoice.id) : null
    problems.push(...creditProblems({ causale: invoice.causale, netTotal: invoice.netTotal, grossTotal: invoice.grossTotal }, credited))
    // B-W2a-61 (FIN-070): the customer return lines it credits.
    problems.push(...(await returnCreditIssueProblems(db, invoice, lines)))
  }
  return problems
}

/** Italian VAT on an invoice of goods (or of their deposit) whose order says VAT 0: nobody said that to the customer (domain invoicing/order-vat). */
async function vatDiffers(db: Reader, invoice: InvoiceRow, lines: readonly LineRow[]): Promise<IssueProblem[]> {
  if (invoice.docType !== 'TD01' && invoice.docType !== 'TD24' && invoice.docType !== 'TD02') return []
  if (!lines.some((line) => line.kind === 'GOODS' && line.vatNature === null && line.netAmount > 0)) return []
  const orderIds = invoice.docType === 'TD02' ? (invoice.salesOrderId ? [invoice.salesOrderId] : []) : await ordersOfGoods(db, lines)
  for (const orderId of orderIds) {
    const vat = await orderVatOf(db, orderId, serverClock.now())
    if (vat?.words) return [{ code: 'VAT_DIFFERS', path: 'party/taxIdentity', message: vat.words.en }]
  }
  return []
}

/** Goods for another country or a business of the EU have VAT 0 when they leave Italy: these were delivered in it. (Livigno and the like are outside the EU's VAT.) */
function vatZeroAtHome(lines: readonly LineRow[], ddts: Awaited<ReturnType<typeof readDdts>>): IssueProblem[] {
  const zero = new Set(lines.flatMap((line) => (line.kind === 'GOODS' && line.ddtId && (line.vatNature === 'N3.1' || line.vatNature === 'N3.2') ? [line.ddtId] : [])))
  const home = ddts.filter((ddt) => {
    const to = shipToAddress(ddt.shipTo)
    return zero.has(ddt.id) && to.country?.trim().toUpperCase() === 'IT' && !outsideVatArea(to)
  })
  if (home.length === 0) return []
  return [{ code: 'VAT_ZERO_HOME', path: 'lines', message: `The goods of ${home.map((ddt) => ddt.number).join(', ')} were delivered in Italy, and this invoice has VAT 0 on them: ask the adviser, or say why it is right.` }]
}

/** Orders of different payment terms on one paper: it falls due by the customer's, unless a person typed how it is paid. */
async function termsDiffer(db: Reader, invoice: InvoiceRow, lines: readonly LineRow[]): Promise<IssueProblem[]> {
  if (storedSourceOf(invoice.paymentTerms)?.kind !== 'TERMS') return []
  const orderIds = await ordersOfGoods(db, lines)
  const terms = await termsOfOrders(db, orderIds)
  const ids = [...new Set(terms.values())]
  if (ids.length < 2) return []
  const names = new Map((await db.paymentTerms.findMany({ where: { id: { in: ids.filter(Boolean) } }, select: { id: true, code: true } })).map((row) => [row.id, row.code]))
  return [{ code: 'TERMS_DIFFER', path: 'payment', message: `Its orders are paid by different terms (${ids.map((id) => names.get(id) ?? 'none').join(', ')}): this invoice falls due by the customer's own. Look at the day.` }]
}

const ordersOfGoods = async (db: Reader, lines: readonly LineRow[]): Promise<string[]> => {
  const orderLineIds = [...new Set(lines.flatMap((line) => (line.kind === 'GOODS' && line.salesOrderLineId ? [line.salesOrderLineId] : [])))]
  return orderLineIds.length === 0 ? [] : [...new Set((await db.salesOrderLine.findMany({ where: { id: { in: orderLineIds } }, select: { orderId: true } })).map((line) => line.orderId))]
}

/** The deposit of its goods that this invoice should take off and does not (see the file's comment). */
async function depositNotOff(db: Reader, invoice: InvoiceRow, lines: readonly LineRow[]): Promise<IssueProblem[]> {
  const orderIds = await ordersOfGoods(db, lines)
  if (orderIds.length === 0) return []
  const again = 'Delete this draft and make it again from the goods: the deposit comes off by itself.'
  const waiting = (await waitingDepositsOf(db, orderIds)).filter((deposit) => deposit.companyId === invoice.companyId)
  if (waiting.length > 0) {
    const amount = waiting.reduce((sum, deposit) => sum + deposit.money.reduce((own, money) => own + money.amount, 0), 0)
    return [{ code: 'DEPOSIT_NOT_OFF', path: 'depositRequest', message: `${amountText(amount, waiting[0]!.currency)} of the deposit is paid and not taken off this invoice: its own invoice is still to come. ${again}` }]
  }
  const own = new Set(lines.flatMap((line) => (line.depositInvoiceId ? [line.depositInvoiceId] : [])))
  const deposits = (await depositInvoicesOf(db, { orderIds }, { deductions: 'all', except: invoice.id })).filter((deposit) => deposit.companyId === invoice.companyId && !own.has(deposit.id))
  if (deposits.length === 0) return []
  // What is left of its goods, per VAT treatment, once the deposits it takes off already are off.
  const goodsNet = new Map<string, number>()
  for (const line of lines) {
    if (line.kind !== 'GOODS' && line.kind !== 'DEPOSIT_DEDUCTION') continue
    const vat = treatmentOf({ vatRatePct: line.vatRatePct.toFixed(2), vatNature: line.vatNature, vatLegalRef: line.vatLegalRef })
    if (vat) goodsNet.set(treatmentKey(vat), (goodsNet.get(treatmentKey(vat)) ?? 0) + line.netAmount)
  }
  const left = planDeductions(deposits, goodsNet, invoice.currency).lines
  if (left.length === 0) return []
  const numbers = [...new Set(left.map((line) => deposits.find((deposit) => deposit.id === line.depositInvoiceId)!.number))].join(', ')
  return [{ code: 'DEPOSIT_NOT_OFF', path: 'depositRequest', message: `Deposit invoice ${numbers} is not taken off this invoice: the customer would be asked for it twice. ${again}` }]
}
