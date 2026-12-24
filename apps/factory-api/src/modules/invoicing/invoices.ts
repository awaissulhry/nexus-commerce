import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { businessDate, toUtcIso } from '@nexus/factory-domain/core/time'
import type { InvoiceDocType, InvoiceStatus } from '@nexus/factory-domain/invoicing/invoices'
import { INVOICES_VIEW } from '@nexus/factory-domain/invoicing/permissions'
import { asMoney } from '@nexus/factory-domain/money/marked'
import type { CommandCaller } from '../../core/command'
import { actorOf } from '../../core/context'
import { paymentTermsOf } from './facts'
// B-W2b-401 (FIN-095): self-invoices hold purchase amounts: listed only for a person who sees costs.
import { SELF_INVOICE_DOC_TYPES } from '@nexus/factory-domain/invoicing/self-invoices/self-invoices'
import { underpaymentsWrittenOff } from '../payments/write-offs/sums'
import { balanceOf, filesPending, invoiceDetail, officeContextOf, officeInvoice, type InvoiceDetail } from './store'
// N33: the filter bar above the list.
import { INVOICE_FILTERS, invoiceDueOf, invoicePaymentOf } from '@nexus/factory-domain/views/filters/lists/finance'
import { dayPasses, type Ask } from '@nexus/factory-domain/views/filters/spec'
import { partyNameOf } from '@nexus/factory-domain/threads/chat/conversations'
import { addDays, DAYS_WITHOUT_TERMS } from '@nexus/factory-domain/receivables/ledger'
import { serverClock } from '../../core/time'
import { asksOf, choiceOf, dayWhere, filterWhere, numberRange } from '../../platform/list-filters/where'
import { groupToday, onItsDay, type GroupToday } from '../../core/today'

/**
 * Reading invoices (A2 SCR-080 "All invoices", SCR-081 the record): the invoices, deposit invoices and credit notes the
 * caller may see (its companies and customers, scopeWhere), newest first, with the list's filters (type, status,
 * customer, company, the issue date's period). Amounts only with money.price (the contract marks them). Each row also
 * answers what is paid, credited and still open on it and its due date (the screens' payment column: unpaid, part
 * paid, paid, overdue), the invoice it credits and its order. N33: the filter bar narrows the list; what is paid and the due date have
 * no column, so they are worked out for every invoice the other filters leave, before the page is cut.
 */

export async function getInvoice(caller: CommandCaller, invoiceId: string): Promise<{ invoice: InvoiceDetail }> {
  const invoice = await officeInvoice(caller, invoiceId)
  return { invoice: await caller.withClient((client) => invoiceDetail(client, invoice)) }
}

export interface ListInvoicesQuery {
  readonly docType?: InvoiceDocType | undefined
  readonly status?: InvoiceStatus | undefined
  readonly companyId?: string | undefined
  readonly partyId?: string | undefined
  readonly depositRequestId?: string | undefined
  readonly from?: string | undefined
  readonly to?: string | undefined
  /** N33: the filter bar's term (factory-domain views/filters, INVOICE_FILTERS). */
  readonly f?: string | undefined
  readonly cursor?: string | undefined
  readonly limit: number
}

const day = (value: string): Date => new Date(`${value}T00:00:00.000Z`)

/** B-W2b-401: the self-invoices (purchase amounts) only where the caller sees costs; every other type as before. */
const costsSeen = (costs: Prisma.InvoiceWhereInput): Prisma.InvoiceWhereInput =>
  Object.keys(costs).length === 0 ? {} : { OR: [{ docType: { notIn: [...SELF_INVOICE_DOC_TYPES] } }, costs] }

// ---- N33: the filter bar ----------------------------------------------------------------------------------------------------
/** The invoices this person's list holds: their companies and customers; a self-invoice only where they see costs (the choices of the bar are read through it too). */
export const invoiceWall = (actor: Actor): Prisma.InvoiceWhereInput => ({
  AND: [
    scopeWhere(actor, INVOICES_VIEW, { company: 'companyId', party: 'buyerPartyId' }) as Prisma.InvoiceWhereInput,
    // B-W2b-401: a self-invoice's amounts are a purchase's (money.cost).
    costsSeen(scopeWhere(actor, 'money.cost', { company: 'companyId', party: 'buyerPartyId' }) as Prisma.InvoiceWhereInput),
  ],
})

/** The fields of the bar the invoice has as columns. What is paid and the due day are worked out (`moneyTest`). */
const barWhere = (asks: ReadonlyMap<string, Ask>, today: GroupToday): Prisma.InvoiceWhereInput =>
  filterWhere<typeof INVOICE_FILTERS, Prisma.InvoiceWhereInput>(INVOICE_FILTERS, asks, {
    customer: ({ values }) => ({ buyerPartyId: { in: [...values] } }),
    order: ({ values }) => ({ OR: [{ salesOrderId: { in: [...values] } }, { lines: { some: { salesOrderLine: { is: { orderId: { in: [...values] } } } } } }] }),
    type: ({ values }) => ({ docType: { in: [...values] as InvoiceDocType[] } }),
    status: ({ values }) => ({ status: { in: [...values] as InvoiceStatus[] } }),
    payment: null,
    due: null,
    issued: (ask) => onItsDay(today, (day) => dayWhere<Prisma.InvoiceWhereInput>(ask, { today: day, column: (issueDate) => (issueDate ? { issueDate } : { id: { in: [] } }) })),
    gross: (ask) => ({ grossTotal: numberRange(ask) }),
  })

type InvoiceFacts = { readonly companyId: string; readonly docType: string; readonly status: string; readonly paid: number; readonly open: number; readonly due: string | null }
/** The test of the two fields worked out in code, or null when the bar asks neither. */
function moneyTest(asks: ReadonlyMap<string, Ask>, days: GroupToday): ((facts: InvoiceFacts) => boolean) | null {
  const states = choiceOf(asks, 'payment')
  const due = asks.get('due')
  if (!states && due?.kind !== 'day') return null
  return (facts) => {
    const today = days.of(facts.companyId)
    const state = invoicePaymentOf(facts, today)
    return (!states || (state !== null && states.includes(state))) && (due?.kind !== 'day' || dayPasses(due, invoiceDueOf(facts), today, facts.open > 0))
  }
}
/** How many invoices are worked out at a time, until the page is full or none is left. */
const BATCH = 500
// ---- end N33

const LIST_COLUMNS = {
  id: true,
  docType: true,
  status: true,
  number: true,
  issueDate: true,
  companyId: true,
  buyerPartyId: true,
  currency: true,
  netTotal: true,
  vatTotal: true,
  grossTotal: true,
  depositRequestId: true,
  seller: true,
  xmlFileId: true,
  pdfFileId: true,
  paymentTerms: true,
  creditOfId: true,
  salesOrderId: true,
  salesOrder: { select: { number: true } }, // F-CM-S8: the order's number (its row says "of SEED-SO-0002")
  version: true,
  createdAt: true,
  buyer: { select: { legalName: true, tradeName: true } },
} as const satisfies Prisma.InvoiceSelect

/** Each invoice with what is paid, credited and still open on it, and its first due day. */
async function withMoney(client: FactoryClient, rows: readonly Prisma.InvoiceGetPayload<{ select: typeof LIST_COLUMNS }>[]) {
  const ids = rows.map((row) => row.id)
  const [paid, credited] =
    ids.length === 0
      ? [new Map<string, number>(), new Map<string, number>()]
      : [
          new Map((await client.paymentAllocation.groupBy({ by: ['invoiceId'], where: { invoiceId: { in: ids } }, _sum: { amount: true } })).map((entry) => [entry.invoiceId!, entry._sum.amount ?? 0])),
          new Map((await client.invoice.groupBy({ by: ['creditOfId'], where: { creditOfId: { in: ids }, docType: 'TD04', status: { not: 'DRAFT' } }, _sum: { grossTotal: true } })).map((entry) => [entry.creditOfId!, entry._sum.grossTotal ?? 0])),
        ]
  const writtenOff = await underpaymentsWrittenOff(client, ids)
  return rows.map((row) => {
    const paidAmount = paid.get(row.id) ?? 0
    const creditedAmount = credited.get(row.id) ?? 0
    return {
      row,
      paidAmount,
      creditedAmount,
      openAmount: balanceOf(row, paidAmount, creditedAmount, 0, writtenOff.get(row.id) ?? 0).open,
      due: paymentTermsOf(row.paymentTerms)?.installments.find((installment) => typeof installment.dueDate === 'string')?.dueDate ?? null,
    }
  })
}

export async function listInvoices(caller: CommandCaller, query: ListInvoicesQuery) {
  const actor = actorOf(officeContextOf(caller))
  const today = await caller.withClient((client) => groupToday(client, serverClock.now()))
  const asks = asksOf(actor, INVOICE_FILTERS, query.f) // N33
  const passes = moneyTest(asks, today) // N33
  const where: Prisma.InvoiceWhereInput = {
    AND: [
      invoiceWall(actor),
      barWhere(asks, today), // N33
      query.docType ? { docType: query.docType } : {},
      query.status ? { status: query.status } : {},
      query.companyId ? { companyId: query.companyId } : {},
      query.partyId ? { buyerPartyId: query.partyId } : {},
      query.depositRequestId ? { depositRequestId: query.depositRequestId } : {},
      query.from ? { issueDate: { gte: day(query.from) } } : {},
      query.to ? { issueDate: { lte: day(query.to) } } : {},
    ],
  }
  const found = await caller.withClient(async (client) => {
    const out: Awaited<ReturnType<typeof withMoney>> = []
    const take = passes ? BATCH : query.limit + 1
    for (let cursor = query.cursor; ; ) {
      const rows = await client.invoice.findMany({ where: { AND: [where, cursor ? { id: { lt: cursor } } : {}] }, orderBy: { id: 'desc' }, take, select: LIST_COLUMNS })
      const views = await withMoney(client, rows)
      out.push(...(passes ? views.filter(({ row, paidAmount, openAmount, due }) => passes({ companyId: row.companyId, docType: row.docType, status: row.status, paid: paidAmount, open: openAmount, due: due ?? (row.issueDate ? addDays(businessDate(row.issueDate, 'UTC'), DAYS_WITHOUT_TERMS) : null) })) : views))
      if (!passes || rows.length < take || out.length > query.limit) return out
      cursor = rows[rows.length - 1]!.id
    }
  })
  const page = found.slice(0, query.limit)
  return {
    invoices: page.map(({ row, paidAmount, creditedAmount, openAmount, due }) => ({
      id: row.id,
      docType: row.docType,
      status: row.status,
      number: row.number,
      issueDate: row.issueDate ? row.issueDate.toISOString().slice(0, 10) : null,
      companyId: row.companyId,
      buyerPartyId: row.buyerPartyId,
      partyName: partyNameOf(row.buyer),
      currency: row.currency,
      netTotal: asMoney('price', row.netTotal),
      vatTotal: asMoney('price', row.vatTotal),
      grossTotal: asMoney('price', row.grossTotal),
      depositRequestId: row.depositRequestId,
      creditOfId: row.creditOfId,
      salesOrderId: row.salesOrderId,
      orderNumber: row.salesOrder?.number ?? null, // F-CM-S8
      filesPending: filesPending(row),
      paidAmount: asMoney('price', paidAmount),
      creditedAmount: asMoney('price', creditedAmount),
      openAmount: asMoney('price', openAmount),
      dueDate: due,
      version: row.version,
      createdAt: toUtcIso(row.createdAt),
    })),
    nextCursor: found.length > query.limit ? page[page.length - 1]!.row.id : null,
  }
}
