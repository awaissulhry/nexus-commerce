import { madeByOf, selfInvoiceNeeds } from '../invoicing/self-invoices/needs'
import { formatNumber, parseNumber } from '@nexus/factory-domain/numbering/format'
import type { Prisma } from '@nexus/factory-db'
import {
  checksFor,
  entriesBalanceCheck,
  intrastatCheck,
  mappingCompleteCheck,
  paymentsPlacedCheck,
  periodEndedCheck,
  placementsCheck,
  atTaxOfficeCheck,
  missingNumbers,
  numbersWholeCheck,
  rejectedCheck,
  supplierInvoicesLookedAtCheck,
  selfInvoicesMadeCheck,
  shipmentsInvoicedCheck,
  stockValuedCheck,
  totalsCheck,
  workOrdersClosedCheck,
  yearEndCheck,
  type CheckResult,
  type TotalsFacts,
} from '@nexus/factory-domain/accounting/checks'
import { intrastatDocuments, intrastatRowOf, isEuSale, type IntrastatLineFacts, type IntrastatRow } from '@nexus/factory-domain/accounting/intrastat'
import {
  buyerOfBillTo,
  paymentDocument,
  purchasesJournalDocument,
  refundDocument,
  salesJournalDocument,
  vatEntriesOf,
  viesPrefix,
  type DocumentRows,
  type PaymentFacts,
  type RefundFacts,
  type SalesInvoiceFacts,
  type SupplierInvoiceFacts,
} from '@nexus/factory-domain/accounting/journals'
import type { ExportDocument } from '@nexus/factory-domain/accounting/manifest'
import type { AccountingPackage } from '@nexus/factory-domain/accounting/packages'
import type { Period } from '@nexus/factory-domain/accounting/periods'
import { apartFromTotal, yearEndDocuments, type MoneyBackLot, type ValuationRowFacts, type YearEndCountFacts } from '@nexus/factory-domain/accounting/year-end'
import { costRegisterDocument } from '@nexus/factory-domain/accounting/journals/cost-of-sales'
import { purchasesRegisterDocument, salesRegisterDocument, registersOf, type OwnDocument } from '@nexus/factory-domain/accounting/vat-registers/registers'
import { businessDate, businessDayStart, toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { notInvoiced } from '@nexus/factory-domain/invoicing/from-shipment/shipped'
import { endOfDay, stockAsOf } from '../costing/valuation/as-of'
import { valueStockAsOf } from '../costing/valuation/valuation'
import { invoicedOf, readDdts, shippedOf } from '../invoicing/from-shipment/store'
import { sentElsewhere, taxOfficeOf } from '../invoicing/tax-office'
import { storedSourceOf } from '../invoicing/terms'
import { NOTES_TO_BILL } from '../shipping/warehouse-parts/store'
import { bookZone, dateOf, dayOf, type CompanyRow, type Reader } from './store'
// B-W2b-408: the accountant's bridge (the journals switch and entries, cost of goods sold and variances, VAT registers).
import { readBridgeFacts, type BridgeFacts } from './journals/facts'
import { entryDocumentsOf, journalEntriesOf, unbalancedOf, unmappedKeysOf } from './journals/entries'
import { companyZone } from '../../core/zones'
import { STILL_WITHOUT_VALUE } from '../inventory/ledger/waits'

/**
 * What a company's month holds for its accounting export (B-W2a-39), read in one place so the preview, the export and
 * the export's own re-check inside its command read the same: the invoices issued in the month (the sales journal, the
 * Intrastat rows and three checks), the payments received and the refunds paid (the payments and two checks), the
 * supplier invoices received (the purchases journal), the DDTs of the month's shipments (every shipment invoiced), and
 * at the year end the signed-off year-end inventories and the stock valuation at the end of the day (the year-end pack,
 * B-W2a-15 and B-W2a-29's valueStockAsOf). Row-level security keeps the tenant; the company is the caller's to read
 * (companyFor). The year-end valuation is the company's whole stock (every site), as the accountant gets it.
 */

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const ISSUED_TYPES = ['TD01', 'TD02', 'TD04', 'TD24'] as const

export interface PeriodFacts {
  readonly period: Period
  readonly sales: readonly SalesInvoiceFacts[]
  readonly totals: readonly TotalsFacts[]
  readonly rejected: readonly { readonly id: string; readonly number: string | null }[]
  /** Issued ones the tax office does not have, and no word says that they went another way. */
  readonly unsent: readonly { readonly id: string; readonly number: string | null }[]
  /** Numbers of our invoices nobody used, seen before an invoice of the month. */
  readonly missingNumbers: readonly { readonly number: string; readonly nextInvoiceId: string }[]
  /** Supplier invoices nobody said yes or no to (with the purchases journal only). */
  readonly waiting: readonly { readonly id: string; readonly number: string }[]
  /** Our own documents (TD16 to TD19) of the bills received in the month, issued: for the VAT registers. */
  readonly own: readonly OwnDocument[]
  /** Bills of the month from abroad whose Italian document is not made, or not at the tax office; none while the accountant makes them. */
  readonly selfInvoicesMissing: readonly { readonly supplierInvoiceId: string; readonly number: string }[]
  readonly openDdts: readonly { readonly ddtId: string; readonly number: string }[]
  readonly payments: readonly PaymentFacts[]
  readonly refunds: readonly RefundFacts[]
  readonly purchases: readonly SupplierInvoiceFacts[] | null
  readonly intrastat: readonly IntrastatRow[] | null
  readonly yearEnd: YearEndFacts | null
  /** B-W2b-408: the journals switch, the entries' lines and mapping, the cost of goods sold and variances. */
  readonly bridge: BridgeFacts
}

export interface YearEndFacts {
  readonly day: BusinessDate
  readonly counts: readonly YearEndCountFacts[]
  readonly valuation: readonly ValuationRowFacts[]
  readonly unvaluedMoves: number
  readonly sitesWithStock: readonly { readonly siteId: string; readonly code: string }[]
  readonly words: string
}

const inPeriod = (period: Period) => ({ gte: dateOf(period.start), lte: dateOf(period.end) })

/**
 * The months the VAT of these invoices belongs to: when their goods left (the delivery notes they bill), or when the money of a deposit came.
 * The invoice's own day says nothing of it: goods of December are invoiced until 15 January.
 */
async function vatMonthsOf(db: Reader, timeZone: string, invoices: readonly { readonly id: string; readonly docType: string; readonly issueDate: Date | null; readonly paymentTerms: unknown }[]): Promise<Map<string, string[]>> {
  const months = new Map<string, Set<string>>()
  const add = (id: string, day: BusinessDate) => void months.set(id, (months.get(id) ?? new Set()).add(day.slice(0, 7)))
  const goods = invoices.filter((invoice) => invoice.docType === 'TD01' || invoice.docType === 'TD24').map((invoice) => invoice.id)
  if (goods.length > 0) {
    const lines = await db.invoiceLine.findMany({ where: { invoiceId: { in: goods }, ddtId: { not: null } }, select: { invoiceId: true, ddtId: true }, distinct: ['invoiceId', 'ddtId'] })
    const ddts = new Map((await db.ddt.findMany({ where: { id: { in: [...new Set(lines.map((line) => line.ddtId!))] } }, select: { id: true, documentDate: true } })).map((ddt) => [ddt.id, dayOf(ddt.documentDate)]))
    for (const line of lines) if (ddts.has(line.ddtId!)) add(line.invoiceId, ddts.get(line.ddtId!)!)
  }
  // Goods that left without a delivery note: the day their shipment left, when all that left by the invoice's day left in one month. Goods that
  // left only after it were invoiced before they went: that VAT is the invoice's own month's (DPR 633/1972 art. 6 c.4).
  const bare = goods.filter((id) => !months.has(id))
  if (bare.length > 0) {
    const lines = await db.invoiceLine.findMany({ where: { invoiceId: { in: bare }, kind: 'GOODS', salesOrderLineId: { not: null } }, select: { invoiceId: true, salesOrderLineId: true } })
    const left = await db.shipmentLine.findMany({ where: { salesOrderLineId: { in: [...new Set(lines.map((line) => line.salesOrderLineId!))] }, shipment: { shippedAt: { not: null }, ddts: { none: {} } } }, select: { salesOrderLineId: true, shipment: { select: { shippedAt: true } } } })
    // An order line that another issued invoice bills too: which of its goods this one means is not known.
    const shared = new Set((await db.invoiceLine.findMany({ where: { salesOrderLineId: { in: [...new Set(lines.map((line) => line.salesOrderLineId!))] }, kind: 'GOODS', invoice: { status: { notIn: ['DRAFT', 'REJECTED'] }, docType: { in: ['TD01', 'TD24'] } } }, select: { invoiceId: true, salesOrderLineId: true }, distinct: ['invoiceId', 'salesOrderLineId'] })).map((line) => line.salesOrderLineId!).filter((line, index, all) => all.indexOf(line) !== index))
    for (const id of bare) {
      if (lines.some((line) => line.invoiceId === id && shared.has(line.salesOrderLineId!))) continue
      const mine = new Set(lines.filter((line) => line.invoiceId === id).map((line) => line.salesOrderLineId))
      const issued = dayOf(invoices.find((invoice) => invoice.id === id)!.issueDate!)
      const days = left.filter((row) => mine.has(row.salesOrderLineId)).map((row) => businessDate(row.shipment.shippedAt!, timeZone))
      const before = new Set(days.filter((day) => day <= issued).map((day) => day.slice(0, 7)))
      if (before.size === 1) add(id, `${[...before][0]!}-01`)
      else if (before.size === 0 && days.length > 0) add(id, issued)
    }
  }
  for (const invoice of invoices) {
    const source = invoice.docType === 'TD02' ? storedSourceOf(invoice.paymentTerms) : null
    if (source?.kind === 'ADVANCE') add(invoice.id, source.paidOn)
  }
  return new Map([...months].map(([id, found]) => [id, [...found].sort()]))
}

/** Everything the packages asked for need of the month (the base journals and checks always). B-W2b-408: `options.entries`
 * reads the journal entries' facts whatever the company's switch (the integrity checks). */
export async function readPeriodFacts(db: Reader, company: CompanyRow, period: Period, packages: readonly AccountingPackage[], options: { readonly entries?: boolean } = {}): Promise<PeriodFacts> {
  const wanted = new Set(packages)
  const invoices = await db.invoice.findMany({
    where: { companyId: company.id, issueDate: inPeriod(period), status: { not: 'DRAFT' }, docType: { in: [...ISSUED_TYPES] } },
    select: {
      id: true,
      number: true,
      version: true,
      docType: true,
      status: true,
      issueDate: true,
      currency: true,
      netTotal: true,
      vatTotal: true,
      grossTotal: true,
      stampDutyAmount: true,
      vatSummary: true,
      paymentTerms: true,
      billTo: true,
      buyerPartyId: true,
      buyer: { select: { code: true, incoterm: true } },
      creditOf: { select: { number: true } },
    },
    orderBy: [{ issueDate: 'asc' }, { number: 'asc' }],
  })
  const issued = invoices.filter((invoice) => invoice.status !== 'REJECTED')
  const vatMonths = await vatMonthsOf(db, company.timezone, issued)
  const sales: SalesInvoiceFacts[] = issued.map((invoice) => ({
    id: invoice.id,
    number: invoice.number ?? '',
    version: invoice.version,
    docType: invoice.docType,
    issueDate: dayOf(invoice.issueDate!),
    currency: invoice.currency,
    netTotal: invoice.netTotal,
    vatTotal: invoice.vatTotal,
    grossTotal: invoice.grossTotal,
    stampDutyAmount: invoice.stampDutyAmount,
    summary: vatEntriesOf(invoice.vatSummary),
    buyerCode: invoice.buyer.code,
    buyer: buyerOfBillTo(invoice.billTo),
    creditOfNumber: invoice.creditOf?.number ?? null,
    vatMonths: vatMonths.get(invoice.id) ?? [],
  }))
  const totals: TotalsFacts[] = issued.map((invoice) => ({ id: invoice.id, number: invoice.number ?? '', netTotal: invoice.netTotal, vatTotal: invoice.vatTotal, grossTotal: invoice.grossTotal, stampDutyAmount: invoice.stampDutyAmount, vatSummary: invoice.vatSummary }))
  const rejected = invoices.filter((invoice) => invoice.status === 'REJECTED').map((invoice) => ({ id: invoice.id, number: invoice.number }))
  const italian = (await taxOfficeOf(db, company.id)) !== null
  const here = italian ? invoices.filter((invoice) => invoice.status === 'ISSUED') : []
  const elsewhere = await sentElsewhere(db, here.map((invoice) => invoice.id))
  const unsent = here.filter((invoice) => !elsewhere.has(invoice.id)).map((invoice) => ({ id: invoice.id, number: invoice.number }))

  const holes = await missingNumbersOf(db, company.id, period)

  // Every shipment invoiced: the DDTs of the month's shipped goods that an issued invoice does not wholly bill.
  const ddts = await readDdts(db, { companyId: company.id, documentDate: inPeriod(period), cancellations: { none: {} }, ...NOTES_TO_BILL }, 5000)
  const open = notInvoiced(await shippedOf(db, ddts), await invoicedOf(db, ddts.map((ddt) => ddt.id))).filter((row) => row.notInvoiced.gt(0))
  const openDdts = ddts.filter((ddt) => open.some((row) => row.ddtId === ddt.id)).map((ddt) => ({ ddtId: ddt.id, number: ddt.number }))

  const paymentRows = await db.payment.findMany({
    where: { companyId: company.id, receivedOn: inPeriod(period), status: 'RECEIVED' },
    select: {
      id: true,
      version: true,
      receivedOn: true,
      externalRef: true,
      method: true,
      currency: true,
      amount: true,
      party: { select: { code: true, legalName: true } },
      allocations: { select: { amount: true, invoiceId: true, depositRequestId: true, invoice: { select: { number: true } }, depositRequest: { select: { oldNumber: true } } } },
      refunds: { where: { status: { in: ['DUE', 'PAID'] } }, select: { amount: true } },
    },
    orderBy: [{ receivedOn: 'asc' }, { externalRef: 'asc' }],
  })
  const payments: PaymentFacts[] = paymentRows.map((payment) => {
    const perInvoice = new Map<string, { number: string; net: number }>()
    const perDeposit = new Map<string, number>()
    for (const allocation of payment.allocations) {
      if (allocation.invoiceId) {
        const entry = perInvoice.get(allocation.invoiceId) ?? { number: allocation.invoice?.number ?? allocation.invoiceId, net: 0 }
        entry.net += allocation.amount
        perInvoice.set(allocation.invoiceId, entry)
      } else if (allocation.depositRequest?.oldNumber) {
        // An invoice of the program before this one: its VAT was accounted for there. Never called a deposit, whose VAT is due when it is paid.
        const entry = perInvoice.get(allocation.depositRequestId!) ?? { number: `${allocation.depositRequest.oldNumber} (before the first day)`, net: 0 }
        entry.net += allocation.amount
        perInvoice.set(allocation.depositRequestId!, entry)
      } else if (allocation.depositRequestId) {
        perDeposit.set(allocation.depositRequestId, (perDeposit.get(allocation.depositRequestId) ?? 0) + allocation.amount)
      }
    }
    return {
      id: payment.id,
      version: payment.version,
      receivedOn: dayOf(payment.receivedOn),
      reference: payment.externalRef,
      method: payment.method,
      currency: payment.currency,
      amount: payment.amount,
      placed: payment.allocations.reduce((sum, allocation) => sum + allocation.amount, 0),
      refunded: payment.refunds.reduce((sum, refund) => sum + refund.amount, 0),
      paysInvoices: [...perInvoice.values()].filter((entry) => entry.net > 0).map((entry) => entry.number).sort(),
      paysDeposits: [...perDeposit.values()].filter((net) => net > 0).length,
      customerCode: payment.party.code,
      customerName: payment.party.legalName,
    }
  })
  const refundRows = await db.refund.findMany({
    where: { companyId: company.id, status: 'PAID', paidOn: inPeriod(period) },
    select: { id: true, version: true, paidOn: true, externalRef: true, method: true, currency: true, amount: true, party: { select: { code: true, legalName: true } }, creditNote: { select: { number: true } }, payment: { select: { externalRef: true } } },
    orderBy: [{ paidOn: 'asc' }, { id: 'asc' }],
  })
  const refunds: RefundFacts[] = refundRows.map((refund) => ({
    id: refund.id,
    version: refund.version,
    paidOn: dayOf(refund.paidOn!),
    reference: refund.externalRef,
    method: refund.method,
    currency: refund.currency,
    amount: refund.amount,
    of: refund.creditNote?.number ?? refund.payment?.externalRef ?? null,
    customerCode: refund.party.code,
    customerName: refund.party.legalName,
  }))

  // B-W2b-408: the VAT registers' purchases register reads the month's supplier invoices too. Never what was open before the first day here
  // (payments/from-before): its own books had it, and its VAT, already.
  const purchases = wanted.has('PURCHASES_JOURNAL') || wanted.has('VAT_REGISTERS') ? await readPurchases(db, company, period) : null
  const waiting = wanted.has('PURCHASES_JOURNAL')
    ? await db.supplierInvoice.findMany({ where: { companyId: company.id, receivedOn: inPeriod(period), status: 'RECEIVED', fromBefore: false }, select: { id: true, number: true }, orderBy: [{ receivedOn: 'asc' }, { number: 'asc' }] })
    : []
  const own = wanted.has('VAT_REGISTERS') || wanted.has('PURCHASES_JOURNAL') ? await readOwnDocuments(db, company, period) : []
  const asksSelf = (wanted.has('PURCHASES_JOURNAL') || wanted.has('VAT_REGISTERS')) && (await madeByOf(db, [company.id])).get(company.id) !== 'ACCOUNTANT'
  const selfInvoicesMissing = asksSelf ? await selfInvoiceNeeds(db, { companyId: company.id, receivedOn: inPeriod(period) }) : []
  const intrastat = wanted.has('INTRASTAT') ? await readIntrastat(db, issued) : null
  const yearEnd = wanted.has('YEAR_END_STOCK') ? await readYearEnd(db, company, period) : null
  const bridge = await readBridgeFacts(db, company, period, packages, {
    invoiceIds: sales.map((invoice) => invoice.id),
    supplierInvoiceIds: (purchases ?? []).map((invoice) => invoice.id),
    partyCodes: [...payments.map((row) => row.customerCode), ...refunds.map((row) => row.customerCode), ...(purchases ?? []).map((row) => row.supplierCode)],
  }, options)
  return { period, sales, totals, rejected, unsent, missingNumbers: holes, waiting, own, selfInvoicesMissing, openDdts, payments, refunds, purchases, intrastat, yearEnd, bridge }
}

/** The numbers missing in each series of our invoices, credit notes and deposit invoices: read off the papers themselves, not off the counter. */
async function missingNumbersOf(db: Reader, companyId: string, period: Period): Promise<{ number: string; nextInvoiceId: string }[]> {
  const seen = await db.invoice.findMany({ where: { companyId, number: { not: null }, issueDate: inPeriod(period) }, distinct: ['numberSeriesId'], select: { numberSeriesId: true } })
  const series = await db.numberSeries.findMany({ where: { id: { in: seen.flatMap((row) => (row.numberSeriesId ? [row.numberSeriesId] : [])) } }, select: { id: true, pattern: true, scopeKey: true, startValue: true }, orderBy: { id: 'asc' } })
  const holes: { number: string; nextInvoiceId: string }[] = []
  for (const run of series) {
    const papers = await db.invoice.findMany({ where: { companyId, numberSeriesId: run.id, number: { not: null }, issueDate: { lte: new Date(`${period.end}T00:00:00.000Z`) } }, select: { id: true, number: true, issueDate: true } })
    const year = /^\d{4}$/.test(run.scopeKey) ? Number(run.scopeKey) : null
    const used = papers.flatMap((paper) => {
      const value = parseNumber(run.pattern, paper.number!, year)
      return value === null ? [] : [{ value, invoiceId: paper.id, day: dayOf(paper.issueDate!) }]
    })
    // One that cannot be read as a number of its series would look like a hole: then nothing is said of the series.
    if (used.length < papers.length) continue
    for (const hole of missingNumbers({ startValue: run.startValue, used }, period)) holes.push({ number: formatNumber(run.pattern, { value: hole.value, year }), nextInvoiceId: hole.next })
  }
  return holes
}

/** TD16 to TD19 of the bills received in the month: the VAT is of that month, also when the document is issued in the next one. */
async function readOwnDocuments(db: Reader, company: CompanyRow, period: Period): Promise<OwnDocument[]> {
  const rows = await db.selfInvoice.findMany({
    where: { companyId: company.id, status: 'ISSUED', supplierInvoice: { receivedOn: inPeriod(period), status: { not: 'VOIDED' } }, invoice: { status: { notIn: ['DRAFT', 'REJECTED'] } } },
    select: { supplierInvoiceId: true, invoice: { select: { id: true, number: true, version: true, docType: true, issueDate: true, currency: true, netTotal: true, vatTotal: true, grossTotal: true, stampDutyAmount: true, vatSummary: true, billTo: true, buyer: { select: { code: true } } } } },
    orderBy: [{ supplierInvoice: { receivedOn: 'asc' } }, { id: 'asc' }],
  })
  return rows.flatMap(({ supplierInvoiceId, invoice }) =>
    invoice
      ? [{ supplierInvoiceId, document: { id: invoice.id, number: invoice.number ?? '', version: invoice.version, docType: invoice.docType, issueDate: dayOf(invoice.issueDate!), currency: invoice.currency, netTotal: invoice.netTotal, vatTotal: invoice.vatTotal, grossTotal: invoice.grossTotal, stampDutyAmount: invoice.stampDutyAmount, summary: vatEntriesOf(invoice.vatSummary), buyerCode: invoice.buyer.code, buyer: buyerOfBillTo(invoice.billTo), creditOfNumber: null, vatMonths: [period.month] } }]
      : [],
  )
}

/** The month as the two VAT registers hold it. */
export const registersOfMonth = (facts: Pick<PeriodFacts, 'sales' | 'purchases' | 'own'>) => registersOf(facts.sales, facts.purchases ?? [], facts.own)

async function readPurchases(db: Reader, company: CompanyRow, period: Period): Promise<SupplierInvoiceFacts[]> {
  const rows = await db.supplierInvoice.findMany({
    where: { companyId: company.id, receivedOn: inPeriod(period), status: { not: 'VOIDED' }, fromBefore: false },
    select: {
      id: true,
      number: true,
      version: true,
      kind: true,
      docType: true,
      source: true,
      issueDate: true,
      receivedOn: true,
      currency: true,
      netTotal: true,
      vatTotal: true,
      grossTotal: true,
      withholdingAmount: true,
      stampDutyAmount: true,
      vatSummary: true,
      sdiIdentifier: true,
      party: { select: { code: true, legalName: true, taxIdentities: { select: { country: true, vatNumber: true, validFrom: true }, orderBy: { validFrom: 'desc' } } } },
    },
    orderBy: [{ receivedOn: 'asc' }, { number: 'asc' }],
  })
  return rows.map((row) => {
    const issueDay = dayOf(row.issueDate)
    const identity = row.party.taxIdentities.find((entry) => dayOf(entry.validFrom) <= issueDay) ?? row.party.taxIdentities.at(-1) ?? null
    const vat = identity?.vatNumber ?? null
    return {
      id: row.id,
      number: row.number,
      version: row.version,
      kind: row.kind,
      docType: row.docType,
      source: row.source,
      issueDate: issueDay,
      receivedOn: dayOf(row.receivedOn),
      currency: row.currency,
      netTotal: row.netTotal,
      vatTotal: row.vatTotal,
      grossTotal: row.grossTotal,
      withholdingAmount: row.withholdingAmount,
      stampDutyAmount: row.stampDutyAmount,
      summary: vatEntriesOf(row.vatSummary),
      supplierCode: row.party.code,
      supplierName: row.party.legalName,
      supplierVatId: vat === null ? null : /^[A-Z]{2}/.test(vat) ? vat : `${viesPrefix(identity!.country)}${vat}`,
      sdiIdentifier: row.sdiIdentifier,
    }
  })
}

type IssuedInvoice = { readonly id: string; readonly number: string | null; readonly version: number; readonly docType: string; readonly issueDate: Date | null; readonly currency: string; readonly billTo: Prisma.JsonValue; readonly buyerPartyId: string; readonly buyer: { readonly code: string; readonly incoterm: string | null } }

const countryOf = (value: Prisma.JsonValue | null, path: readonly string[]): string | null => {
  let at: unknown = value
  for (const key of path) at = at !== null && typeof at === 'object' && !Array.isArray(at) ? (at as Record<string, unknown>)[key] : undefined
  return typeof at === 'string' && /^[A-Z]{2}$/.test(at) ? at : null
}

/** The month's EU sales of goods, line by line, with what the Intrastat file needs of each. */
async function readIntrastat(db: Reader, issued: readonly IssuedInvoice[]): Promise<IntrastatRow[]> {
  const candidates = issued.filter((invoice) => ['TD01', 'TD24', 'TD04'].includes(invoice.docType))
  if (candidates.length === 0) return []
  const lines = await db.invoiceLine.findMany({
    where: { invoiceId: { in: candidates.map((invoice) => invoice.id) }, kind: 'GOODS' },
    select: { id: true, invoiceId: true, seq: true, kind: true, quantity: true, netAmount: true, description: true, salesOrderLineId: true, ddtId: true },
    orderBy: [{ invoiceId: 'asc' }, { seq: 'asc' }],
  })
  const ddtIds = [...new Set(lines.map((line) => line.ddtId).filter((value): value is string => value !== null))]
  const ddts = new Map((ddtIds.length > 0 ? await db.ddt.findMany({ where: { id: { in: ddtIds } }, select: { id: true, recipient: true, destination: true, transportMode: true, shipmentId: true } }) : []).map((row) => [row.id, row]))
  // B-W2b-22 (Z9:01's Intrastat part): the mode of transport the DDT froze at its issue, else its shipment's (B-W2b-19).
  const shipmentIds = [...new Set([...ddts.values()].filter((ddt) => ddt.transportMode === null && ddt.shipmentId !== null).map((ddt) => ddt.shipmentId!))]
  const shipmentModes = new Map((shipmentIds.length > 0 ? await db.shipment.findMany({ where: { id: { in: shipmentIds } }, select: { id: true, transportMode: true } }) : []).map((row) => [row.id, row.transportMode]))
  const orderLineIds = [...new Set(lines.map((line) => line.salesOrderLineId).filter((value): value is string => value !== null))]
  const orderLines = new Map((orderLineIds.length > 0 ? await db.salesOrderLine.findMany({ where: { id: { in: orderLineIds } }, select: { id: true, styleId: true } }) : []).map((row) => [row.id, row.styleId]))
  const styleIds = [...new Set(orderLines.values())]
  const styles = new Map((styleIds.length > 0 ? await db.style.findMany({ where: { id: { in: styleIds } }, select: { id: true, code: true, hsCode: true, originCountry: true, netMassKg: true } }) : []).map((row) => [row.id, row]))
  const byId = new Map(candidates.map((invoice) => [invoice.id, invoice]))
  const rows: IntrastatRow[] = []
  for (const line of lines) {
    const invoice = byId.get(line.invoiceId)!
    const buyer = buyerOfBillTo(invoice.billTo)
    const ddt = line.ddtId ? ddts.get(line.ddtId) : undefined
    const ddtCountry = ddt ? (countryOf(ddt.destination, ['country']) ?? countryOf(ddt.recipient, ['address', 'country'])) : null
    const destination = ddtCountry ? { country: ddtCountry, source: 'DDT' as const } : { country: buyer.country, source: 'BILL_TO' as const }
    const styleId = line.salesOrderLineId ? orderLines.get(line.salesOrderLineId) : undefined
    const style = styleId ? styles.get(styleId) : undefined
    const facts: IntrastatLineFacts = {
      invoice: { id: invoice.id, number: invoice.number ?? '', version: invoice.version, docType: invoice.docType, issueDate: dayOf(invoice.issueDate!), currency: invoice.currency },
      line: { id: line.id, seq: line.seq, kind: line.kind, quantity: line.quantity.toFixed(4), netAmount: line.netAmount, description: line.description },
      buyer: { ...buyer, partyId: invoice.buyerPartyId, code: invoice.buyer.code, incoterm: invoice.buyer.incoterm },
      destination,
      style: style ? { id: style.id, code: style.code, hsCode: style.hsCode, originCountry: style.originCountry, netMassKg: style.netMassKg === null ? null : style.netMassKg.toFixed(3) } : null,
      transportMode: ddt ? (ddt.transportMode ?? (ddt.shipmentId ? (shipmentModes.get(ddt.shipmentId) ?? null) : null)) : null,
    }
    if (isEuSale(facts)) rows.push(intrastatRowOf(facts))
  }
  return rows
}

/** The year-end inventories of the company for the year-end day and its stock valued at the end of that day. */
/**
 * The lots on hold on that day (not released, blocked or refused) with goods the supplier gave the money back for by this day: a credit note with a yes that
 * settles their claim. What went back to the supplier is no stock of ours, and a lot somebody released is good again: neither is here.
 */
async function moneyBackLots(db: Reader, companyId: string, day: BusinessDate, zone: string): Promise<MoneyBackLot[]> {
  const claims = await db.supplierClaim.findMany({
    where: { companyId, remedy: 'CREDIT', status: 'CLOSED', creditNotes: { some: { kind: 'CREDIT_NOTE', status: { in: ['APPROVED', 'PAID'] }, issueDate: { lte: dateOf(day) } } } },
    select: { number: true, lines: { where: { moveId: null }, select: { lotId: true, baseQuantity: true, hide: { select: { lotId: true } } } } },
    orderBy: { number: 'asc' },
  })
  const by = new Map<string, { quantity: Prisma.Decimal; claims: Set<string> }>()
  for (const claim of claims) {
    for (const line of claim.lines) {
      const lotId = line.lotId ?? line.hide?.lotId
      if (!lotId) continue
      const entry = by.get(lotId)
      if (entry) entry.quantity = entry.quantity.plus(line.baseQuantity)
      else by.set(lotId, { quantity: line.baseQuantity, claims: new Set() })
      by.get(lotId)!.claims.add(claim.number)
    }
  }
  if (by.size === 0) return []
  // As it stood when the year ended: what somebody decided of a lot after that day says how it stood before.
  const lots = await db.lot.findMany({ where: { id: { in: [...by.keys()] } }, select: { id: true, qualityStatus: true }, orderBy: { id: 'asc' } })
  const later = new Map<string, unknown>()
  for (const row of await db.auditLog.findMany({ where: { recordType: 'Lot', recordId: { in: [...by.keys()] }, at: { gt: endOfDay(day, zone) } }, orderBy: [{ at: 'asc' }, { id: 'asc' }], select: { recordId: true, before: true } })) {
    const before = (row.before as { qualityStatus?: unknown } | null)?.qualityStatus
    if (typeof before === 'string' && !later.has(row.recordId)) later.set(row.recordId, before)
  }
  const onHold = lots.filter((lot) => (later.get(lot.id) ?? lot.qualityStatus) !== 'RELEASED')
  return onHold.map((lot) => ({ lotId: lot.id, quantity: by.get(lot.id)!.quantity.toFixed(4), claims: [...by.get(lot.id)!.claims] }))
}

async function readYearEnd(db: Reader, company: CompanyRow, period: Period): Promise<YearEndFacts> {
  const day = period.end
  const counts = await db.stockCount.findMany({
    where: { companyId: company.id, kind: 'YEAR_END', inventoryDate: dateOf(day) },
    select: { id: true, number: true, version: true, siteId: true, status: true, signedOffAt: true, valuedListFileId: true, site: { select: { code: true } } },
    orderBy: { number: 'asc' },
  })
  const sheets = counts.length > 0 ? await db.storedFile.findMany({ where: { recordType: 'StockCount', recordId: { in: counts.map((count) => count.id) }, contentType: XLSX, status: 'AVAILABLE' }, select: { id: true, recordId: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] }) : []
  const valuation = await valueStockAsOf(db, { siteIds: null, companyId: company.id }, await stockAsOf(db, day))
  const back = await moneyBackLots(db, company.id, day, bookZone(company))
  const rows: ValuationRowFacts[] = apartFromTotal(valuation.rows.map((row) => ({
    lotId: row.lot?.id ?? null,
    category: row.category,
    siteCode: row.site.code,
    itemCode: row.item?.code ?? null,
    itemName: row.item?.name ?? null,
    colourCode: row.colour?.code ?? null,
    lotCode: row.lot?.code ?? null,
    workOrderNumber: row.workOrder?.number ?? null,
    quantity: row.quantity,
    uom: row.uom,
    hides: row.hides,
    value: row.value as number,
    currency: row.currency,
    valued: row.valued,
    dependsOnMethod: row.dependsOnMethod,
  })), back)
  const withStock = new Map<string, string>()
  for (const row of valuation.rows) if (row.category !== 'WIP' && row.quantity !== null && !/^-?0(\.0+)?$/.test(row.quantity)) withStock.set(row.site.id, row.site.code)
  return {
    day,
    counts: counts.map((count) => ({
      id: count.id,
      number: count.number,
      version: count.version,
      siteId: count.siteId,
      siteCode: count.site.code,
      status: count.status,
      signedOffAt: count.signedOffAt ? toUtcIso(count.signedOffAt) : null,
      pdfFileId: count.valuedListFileId,
      sheetFileId: sheets.find((sheet) => sheet.recordId === count.id)?.id ?? null,
    })),
    valuation: rows,
    unvaluedMoves: valuation.unvaluedMoves,
    sitesWithStock: [...withStock.entries()].map(([siteId, code]) => ({ siteId, code })).sort((a, b) => a.code.localeCompare(b.code)),
    words: valuation.words,
  }
}

/** The documents per package, with their file rows. */
export interface PackageDocuments {
  readonly documents: readonly ExportDocument[]
  /** The journals' rows per document (DOCUMENTS packages). */
  readonly journals: ReadonlyMap<AccountingPackage, readonly DocumentRows[]>
  /** B-W2b-408: the entries with mapped accounts per journal package (journals on), each document of its package. */
  readonly entries: ReadonlyMap<AccountingPackage, readonly DocumentRows[]>
}

export function documentsOf(facts: PeriodFacts, company: CompanyRow, packages: readonly AccountingPackage[]): PackageDocuments {
  const wanted = new Set(packages)
  const journals = new Map<AccountingPackage, DocumentRows[]>()
  if (wanted.has('SALES_JOURNAL')) journals.set('SALES_JOURNAL', facts.sales.map(salesJournalDocument))
  if (wanted.has('PURCHASES_JOURNAL') && facts.purchases) journals.set('PURCHASES_JOURNAL', facts.purchases.map(purchasesJournalDocument))
  if (wanted.has('PAYMENTS')) journals.set('PAYMENTS', [...facts.payments.map(paymentDocument), ...facts.refunds.map(refundDocument)])
  // B-W2b-408: the cost of goods sold and variances register (a DOCUMENTS package: its entries are posted).
  if (wanted.has('COST_OF_SALES')) journals.set('COST_OF_SALES', (facts.bridge.costFigures ?? []).map(costRegisterDocument))
  const documents: ExportDocument[] = [...journals.values()].flatMap((rows) => rows.map((row) => row.document))
  if (wanted.has('VAT_REGISTERS')) {
    const month = registersOfMonth(facts)
    documents.push(...month.sales.map((invoice) => salesRegisterDocument(invoice).document), ...month.purchases.map((invoice) => purchasesRegisterDocument(invoice).document))
  }
  if (wanted.has('INTRASTAT') && facts.intrastat) documents.push(...intrastatDocuments(facts.intrastat, new Map(facts.sales.map((invoice) => [invoice.id, invoice.version]))))
  if (wanted.has('YEAR_END_STOCK') && facts.yearEnd) documents.push(...yearEndDocuments({ companyId: company.id, yearEndDay: facts.yearEnd.day, counts: facts.yearEnd.counts, valuation: facts.yearEnd.valuation }))
  return { documents, journals, entries: entryDocumentsOf(journalEntriesOf(facts, packages), facts) }
}

/** The named checks of an export of these packages, as the month stands. */
export function checksOf(facts: PeriodFacts, packages: readonly AccountingPackage[], today: BusinessDate): CheckResult[] {
  const all: Record<string, () => CheckResult> = {
    PERIOD_ENDED: () => periodEndedCheck(facts.period, today),
    SHIPMENTS_INVOICED: () => shipmentsInvoicedCheck(facts.openDdts),
    NO_INVOICE_REJECTED: () => rejectedCheck(facts.rejected),
    INVOICES_AT_TAX_OFFICE: () => atTaxOfficeCheck(facts.unsent),
    INVOICE_NUMBERS_WHOLE: () => numbersWholeCheck(facts.missingNumbers),
    SUPPLIER_INVOICES_LOOKED_AT: () => supplierInvoicesLookedAtCheck(facts.waiting),
    SELF_INVOICES_MADE: () => selfInvoicesMadeCheck(facts.selfInvoicesMissing),
    PAYMENTS_PLACED: () => paymentsPlacedCheck(facts.payments),
    PLACEMENTS_WITHIN_PAYMENTS: () => placementsCheck(facts.payments),
    TOTALS_EQUAL_ROWS: () => totalsCheck(facts.totals),
    INTRASTAT_COMPLETE: () => intrastatCheck(facts.intrastat ?? []),
    YEAR_END_SIGNED_OFF: () => yearEndCheck({ counts: facts.yearEnd?.counts ?? [], sitesWithStock: facts.yearEnd?.sitesWithStock ?? [] }),
    STOCK_VALUED: () => stockValuedCheck(facts.yearEnd?.unvaluedMoves ?? 0),
    // B-W2b-408
    WORK_ORDERS_CLOSED: () => workOrdersClosedCheck(facts.bridge.openWorkOrders ?? []),
    MAPPING_COMPLETE: () => mappingCompleteCheck(unmappedKeysOf(journalEntriesOf(facts, packages), facts)),
    ENTRIES_BALANCE: () => entriesBalanceCheck(unbalancedOf(journalEntriesOf(facts, packages))),
  }
  return checksFor(packages, facts.bridge.journalsOn).map((code) => all[code]!())
}

/** Stock moves dated in the month that change stock and have no value yet (a hard lock waits for them). */
export async function unvaluedMovesIn(db: Reader, companyId: string, period: Period): Promise<number> {
  const zone = await companyZone(db, companyId)
  const from = businessDayStart(period.start, zone)
  const to = endOfDay(period.end, zone)
  return db.stockMove.count({
    where: {
      companyId,
      occurredAt: { gte: from, lte: to },
      AND: [STILL_WITHOUT_VALUE],
      // W2b-5 (B-W2b-281): customer-owned stock (Lot.ownerPartyId) is never valued (the database refuses it): its moves wait
      // for no value.
      NOT: { lot: { ownerPartyId: { not: null } } },
      OR: [
        { fromLocationId: null, NOT: { toLocationId: null } },
        { toLocationId: null, NOT: { fromLocationId: null } },
      ],
    },
  })
}
