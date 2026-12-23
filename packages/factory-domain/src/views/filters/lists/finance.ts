import { MAPPING_KINDS } from '../../../accounting/mapping/keys'
import { ACCOUNTING_PACKAGES, EXPORT_STATUSES } from '../../../accounting/packages'
import { COST_ENTRY_KINDS } from '../../../costing/ledger/entries'
import { BRIDGE_REASONS, COSTED_WORK_ORDER_STATUSES } from '../../../costing/ledger/variance'
import { PPV_AT } from '../../../costing/ppv/rules'
import { STANDARD_COST_SOURCES } from '../../../costing/standards/rules'
import { VALUATION_CATEGORIES, VALUED_STATES } from '../../../costing/valuation/rules'
import { VARIANCE_CATEGORIES } from '../../../costing/variances/split'
import { INVOICE_DOC_TYPES, INVOICE_STATUSES } from '../../../invoicing/invoices'
import { SELF_INVOICE_KINDS, SELF_INVOICE_STATUSES } from '../../../invoicing/self-invoices/self-invoices'
import { MATCH_STATUSES } from '../../../payables/match'
import { INVOICE_KINDS as SUPPLIER_INVOICE_KINDS, INVOICE_SOURCES, INVOICE_STATUSES as SUPPLIER_INVOICE_STATUSES, SDI_INBOX_PROBLEMS, SDI_INBOX_STATUSES, type Tile } from '../../../payables/rules'
import { PAYMENT_METHODS, PAYMENT_STATUSES } from '../../../payments/payments'
import { REFUND_SOURCES, REFUND_STATUSES } from '../../../payments/refunds'
import { MAX_LADDER_STEPS, REMINDER_ACTIONS } from '../../../receivables/ladder'
import { AGEING_BUCKETS, type AgeingBucket } from '../../../receivables/ledger'
import { REMINDER_STATUSES } from '../../../receivables/reminders'
import { STOP_REASONS } from '../../../receivables/stops/stops'
import { PRICED_LIVES } from '../../../pricing/lives'
import { SALES_ORDER_STATUSES } from '../../../sales/orders/orders'
import { DEADLINE, DEADLINE_ALWAYS, listFilters, PAST, readTerm, withAsk, type RowValues } from '../spec'

/**
 * N33 — the filter bars of the finance pages. Money first: a field that asks an amount, or says whether something is paid, needs the
 * right its COLUMN uses (`money.price`, `money.cost`, `money.margin`); without it the bar has no such field and the API refuses its term.
 * A list that is read whole keeps its row values here too (`…_VALUES`): the screen, the read and the Export file run the same test.
 */

// ---- invoices ---------------------------------------------------------------------------------------------------------------

/** What an invoice that asks for money says in the Payment column. Overdue stands before the two others: past its due day, with something open. */
export const INVOICE_PAYMENTS = ['UNPAID', 'PART_PAID', 'PAID', 'OVERDUE'] as const
export type InvoicePayment = (typeof INVOICE_PAYMENTS)[number]

interface InvoiceMoney {
  readonly docType: string
  readonly status: string
  readonly paid: number
  readonly open: number
  /** The first due day of its payment terms. */
  readonly due: string | null
}
/** The Payment column's word; null: nothing is collected on it (a draft, a deposit invoice, a credit note). */
export function invoicePaymentOf({ docType, status, paid, open, due }: InvoiceMoney, today: string): InvoicePayment | null {
  if (status === 'DRAFT' || docType === 'TD02' || docType === 'TD04') return null
  if (open <= 0) return 'PAID'
  if (due && due < today) return 'OVERDUE'
  return paid > 0 ? 'PART_PAID' : 'UNPAID'
}
/** The Due column's day: only an invoice and a deferred invoice have one. */
export const invoiceDueOf = ({ docType, due }: Pick<InvoiceMoney, 'docType' | 'due'>): string | null => (docType === 'TD01' || docType === 'TD24' ? due : null)

/**
 * Finance › Invoices, every invoice. `due` late: the due day is past and something is still to pay — that says who has not paid, so the
 * field needs the price right, as the Payment column does. `order`: the order it bills, or an order whose goods are on one of its lines.
 * A draft has no issue day.
 */
export const INVOICE_FILTERS = listFilters({
  list: 'finance.invoices.2',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'order', kind: 'choice' },
    { key: 'type', kind: 'choice', values: INVOICE_DOC_TYPES },
    { key: 'status', kind: 'choice', values: INVOICE_STATUSES },
    { key: 'payment', kind: 'choice', values: INVOICE_PAYMENTS, needs: ['money.price'] },
    { key: 'due', kind: 'day', words: DEADLINE, needs: ['money.price'] },
    { key: 'issued', kind: 'day', words: PAST },
    { key: 'gross', kind: 'amount', needs: ['money.price'] },
  ],
})

/** The two types of invoice that bill shipped goods: at once (TD01), or once a month (TD24). */
export const SHIPPED_INVOICE_TYPES = ['TD01', 'TD24'] as const

/**
 * Finance › Invoices, "Shipped, not invoiced": the goods that left and no invoice bills yet (with their DDT, or without one). `due`: the
 * last legal day to invoice them; every row is still open, so a day that has passed is late.
 */
export const SHIPPED_FILTERS = listFilters({
  list: 'finance.invoices',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'order', kind: 'choice' },
    { key: 'type', kind: 'choice', values: SHIPPED_INVOICE_TYPES },
    { key: 'due', kind: 'day', words: DEADLINE_ALWAYS },
    { key: 'shipped', kind: 'day', words: PAST },
  ],
})

export interface ShippedFacts {
  readonly partyId: string
  readonly orders: readonly { readonly id: string }[]
  /** The day of its DDT, or the day it left. */
  readonly shippedOn: string
  /** Null: goods of a company outside Italy, which have no last day. */
  readonly deadline: { readonly docType: string; readonly dueBy: string } | null
}
export const SHIPPED_VALUES: RowValues<typeof SHIPPED_FILTERS, ShippedFacts> = {
  customer: (row) => row.partyId,
  order: (row) => row.orders.map((order) => order.id),
  type: (row) => row.deadline?.docType ?? null,
  due: (row) => row.deadline?.dueBy ?? null,
  shipped: (row) => row.shippedOn,
}

// ---- payments ---------------------------------------------------------------------------------------------------------------

/** Finance › Payments, the money received. `reference`: the payment with that bank reference (typing finds it). */
export const PAYMENT_FILTERS = listFilters({
  list: 'finance.payments',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'received', kind: 'day', words: PAST },
    { key: 'reference', kind: 'choice' },
    { key: 'method', kind: 'choice', values: PAYMENT_METHODS },
    { key: 'status', kind: 'choice', values: PAYMENT_STATUSES },
    { key: 'amount', kind: 'amount', needs: ['money.price'] },
  ],
})

/**
 * Finance › Payments, the refunds. `state`: a refund's own state, in every refund ever recorded; "To make now" (the list's first rows)
 * holds the refunds that are due and the credit notes with money left to refund, which have no refund and so no state yet.
 * `due` late: the day has passed and the refund is still to make. `settles`: what the money goes back for.
 */
export const REFUND_FILTERS = listFilters({
  list: 'finance.payments.refunds',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'state', kind: 'choice', values: REFUND_STATUSES },
    { key: 'settles', kind: 'choice', values: REFUND_SOURCES },
    { key: 'due', kind: 'day', words: DEADLINE },
    { key: 'paidOn', kind: 'day', words: PAST },
    { key: 'amount', kind: 'amount', needs: ['money.price'] },
  ],
})
export interface RefundFacts {
  readonly partyId: string
  /** null: a credit note with money left to refund, no refund yet. */
  readonly state: string | null
  readonly source: string
  readonly dueDate: string | null
  readonly paidOn: string | null
  readonly amount: number | null | undefined
}
/** "To make now" is read whole: the page filters it with the same words. */
export const REFUND_VALUES: RowValues<typeof REFUND_FILTERS, RefundFacts> = {
  customer: (row) => row.partyId,
  state: (row) => row.state,
  settles: (row) => row.source,
  due: (row) => ({ day: row.dueDate, open: row.state === 'DUE' }),
  paidOn: (row) => row.paidOn,
  amount: (row) => row.amount,
}

/** Finance › Payments, the money not placed on an invoice. `notPlaced`: what is left to place; `writeOff`: that is within the company's tolerance. */
export const NOT_PLACED_FILTERS = listFilters({
  list: 'finance.payments.not-placed',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'received', kind: 'day', words: PAST },
    { key: 'writeOff', kind: 'choice', values: ['yes', 'no'] },
    { key: 'notPlaced', kind: 'amount', needs: ['money.price'] },
  ],
})
export interface NotPlacedFacts {
  readonly partyId: string
  readonly receivedOn: string
  readonly unplaced: number
  /** The leftover is within the company's write-off tolerance. */
  readonly within: boolean
}
export const NOT_PLACED_VALUES: RowValues<typeof NOT_PLACED_FILTERS, NotPlacedFacts> = {
  customer: (row) => row.partyId,
  received: (row) => row.receivedOn,
  writeOff: (row) => (row.within ? 'yes' : 'no'),
  notPlaced: (row) => row.unplaced,
}

/** Finance › Payments, the Ri.Ba. instalments that came back unpaid (read whole). `back`: the day the bank sent it back. */
export const RIBA_UNPAID_FILTERS = listFilters({
  list: 'finance.payments.riba-unpaid',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'back', kind: 'day', words: PAST },
    { key: 'due', kind: 'day', words: PAST },
    { key: 'amount', kind: 'amount', needs: ['money.price'] },
  ],
})
export interface RibaUnpaidFacts {
  readonly customer: { readonly id: string }
  readonly settledOn: string
  readonly dueDate: string
  readonly amount?: number | undefined
}
export const RIBA_UNPAID_VALUES: RowValues<typeof RIBA_UNPAID_FILTERS, RibaUnpaidFacts> = {
  customer: (row) => row.customer.id,
  back: (row) => row.settledOn,
  due: (row) => row.dueDate,
  amount: (row) => row.amount,
}

// ---- receivables ------------------------------------------------------------------------------------------------------------

/**
 * Finance › Receivables, what each customer owes. Every row is worked out before it is filtered, so each field is the column's own
 * figure. `ageing`: some money of that age is open; `overdue`: some money is past its due day; `oldest`: the oldest open due day (late:
 * before the day the page counts on). Whether money is late, and how old it is, every reader of the page sees; its amount needs the price.
 */
export const RECEIVABLES_FILTERS = listFilters({
  list: 'finance.receivables',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'ageing', kind: 'choice', values: AGEING_BUCKETS },
    { key: 'overdue', kind: 'choice', values: ['yes', 'no'] },
    { key: 'oldest', kind: 'day', words: DEADLINE },
    { key: 'country', kind: 'choice', codes: true },
    { key: 'owed', kind: 'amount', needs: ['money.price'] },
    { key: 'creditUsed', kind: 'number', needs: ['money.price'] },
  ],
})
export interface OwedFacts {
  readonly partyId: string
  readonly country: string | null
  readonly open: number
  readonly overdue: number
  readonly buckets: Readonly<Record<AgeingBucket, number>>
  readonly oldestDueDate: string | null
  /** The share of the credit limit used, in whole percent (null: no limit). */
  readonly creditUsed: number | null
}
export const RECEIVABLES_VALUES: RowValues<typeof RECEIVABLES_FILTERS, OwedFacts> = {
  customer: (row) => row.partyId,
  ageing: (row) => AGEING_BUCKETS.filter((bucket) => row.buckets[bucket] > 0),
  overdue: (row) => (row.overdue > 0 ? 'yes' : 'no'),
  oldest: (row) => row.oldestDueDate,
  country: (row) => row.country,
  owed: (row) => row.open,
  creditUsed: (row) => row.creditUsed,
}

/** Finance › Receivables, the payment reminders. `due`: the oldest due day it asks for (late: while the reminder still waits). `level`: the ladder's step. */
export const REMINDER_FILTERS = listFilters({
  list: 'finance.receivables.2',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'level', kind: 'choice', values: Array.from({ length: MAX_LADDER_STEPS }, (_, index) => String(index + 1)) },
    { key: 'sentBy', kind: 'choice', values: REMINDER_ACTIONS },
    { key: 'state', kind: 'choice', values: REMINDER_STATUSES },
    { key: 'due', kind: 'day', words: DEADLINE_ALWAYS },
    { key: 'amount', kind: 'amount', needs: ['money.price'] },
  ],
})

/** What can wait for a customer's credit. */
export const CREDIT_WAITS = ['ORDERS', 'RELEASES', 'SHIPMENTS'] as const
/** Finance › Receivables, the credit limits (worked out, then filtered). `held`: what waits for credit now; `over`: the limit is passed. */
export const CREDIT_LIMIT_FILTERS = listFilters({
  list: 'finance.receivables.credit',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'held', kind: 'choice', values: CREDIT_WAITS },
    { key: 'over', kind: 'choice', values: ['yes', 'no'] },
    { key: 'creditUsed', kind: 'number', needs: ['money.price'] },
    { key: 'available', kind: 'amount', needs: ['money.price'] },
  ],
})
export interface CreditLimitFacts {
  readonly partyId: string
  readonly held: { readonly orders: number; readonly releases: number; readonly shipments: number }
  readonly over: boolean
  readonly usedPct: number | null
  readonly available: number | null
}
export const CREDIT_LIMIT_VALUES: RowValues<typeof CREDIT_LIMIT_FILTERS, CreditLimitFacts> = {
  customer: (row) => row.partyId,
  held: ({ held }) => [held.orders > 0 ? 'ORDERS' : null, held.releases > 0 ? 'RELEASES' : null, held.shipments > 0 ? 'SHIPMENTS' : null],
  over: (row) => (row.over ? 'yes' : 'no'),
  creditUsed: (row) => row.usedPct,
  available: (row) => row.available,
}

/** The states of a reminder stop: in force, lifted by a person, or over (its last day passed). */
export const STOP_FILTER_STATES = ['holding', 'lifted', 'over'] as const
/** Finance › Receivables, the reminder stops. `until`: the last day it holds (no date: until somebody lifts it); a day that passed is a state, not "late". */
export const STOP_FILTERS = listFilters({
  list: 'finance.receivables.stops',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'reason', kind: 'choice', values: STOP_REASONS },
    { key: 'state', kind: 'choice', values: STOP_FILTER_STATES },
    { key: 'until', kind: 'day', words: ['today', 'this-week', 'next-week', 'next-30-days', 'none'] },
  ],
})

// ---- payables ---------------------------------------------------------------------------------------------------------------

/**
 * Finance › Payables, the invoices of suppliers and workshops. What a supplier charges is a cost: the amount needs the cost right, as its
 * column does; the days and the states every reader of the page sees. `due` late: the day is past and the invoice is not paid or voided.
 */
export const PAYABLE_FILTERS = listFilters({
  list: 'finance.payables',
  fields: [
    { key: 'supplier', kind: 'choice' },
    { key: 'status', kind: 'choice', values: SUPPLIER_INVOICE_STATUSES },
    { key: 'match', kind: 'choice', values: MATCH_STATUSES },
    { key: 'due', kind: 'day', words: DEADLINE },
    { key: 'issued', kind: 'day', words: PAST },
    { key: 'source', kind: 'choice', values: INVOICE_SOURCES },
    { key: 'kind', kind: 'choice', values: SUPPLIER_INVOICE_KINDS },
    { key: 'gross', kind: 'amount', needs: ['money.cost'] },
  ],
})

/** What each "To handle" tile shows by itself: a pick of the bar outside it can never stand beside it. */
const PAYABLE_TILE_SHOWS: Readonly<Record<Tile, Readonly<Partial<Record<'status' | 'match' | 'source', readonly string[]>>>>> = {
  NEW_FROM_SDI: { status: ['RECEIVED'], match: ['PENDING'], source: ['SDI'] },
  DIFFERENCES: { status: ['RECEIVED'] },
  TO_APPROVE: { status: ['RECEIVED'], match: ['MATCHED', 'NO_PO', 'DIFFERENCES'] },
  DUE_THIS_WEEK: { status: ['RECEIVED', 'APPROVED', 'DISPUTED'] },
}
/** The bar as it stands beside a tile: the fields that would leave the tile no row are out. The tile's number is counted under it, and a click on the tile sets it. */
export function payableTileTerm(tile: Tile, term: string): string {
  const { asks } = readTerm(PAYABLE_FILTERS, term, () => true)
  return Object.entries(PAYABLE_TILE_SHOWS[tile]).reduce((left, [key, shown]) => {
    const ask = asks.get(key)
    return ask?.kind === 'choice' && !ask.values.some((value) => shown.includes(value)) ? withAsk(left, key, null) : left
  }, term)
}

/** Finance › Payables, the SDI inbox: the deliveries the pickup could not record. `reason`: why it waits (or waited). */
export const SDI_INBOX_FILTERS = listFilters({
  list: 'finance.payables.inbox',
  fields: [
    { key: 'state', kind: 'choice', values: SDI_INBOX_STATUSES },
    { key: 'reason', kind: 'choice', values: SDI_INBOX_PROBLEMS },
    { key: 'received', kind: 'day', words: PAST },
  ],
})

/** Finance › Payables, the self-invoices for purchases from abroad. `due` late: the legal day is past and it is still to send. */
export const SELF_INVOICE_FILTERS = listFilters({
  list: 'finance.payables.self-invoices',
  fields: [
    { key: 'supplier', kind: 'choice' },
    { key: 'kind', kind: 'choice', values: SELF_INVOICE_KINDS },
    { key: 'status', kind: 'choice', values: SELF_INVOICE_STATUSES },
    { key: 'due', kind: 'day', words: DEADLINE_ALWAYS },
  ],
})

// ---- the bank ---------------------------------------------------------------------------------------------------------------

export const BANK_LINE_STATES = ['TO_MATCH', 'MATCHED', 'ASIDE'] as const
export const BANK_DIRECTIONS = ['IN', 'OUT'] as const
/**
 * Finance › Bank, the bank's lines. `payer`: who paid us or whom we paid, as the bank writes the name (a line with that name stands for
 * it). `amount`: the size of the line, money in and money out alike; the direction is its own field. No customer: a line has one only
 * once it is matched.
 */
export const BANK_LINE_FILTERS = listFilters({
  list: 'finance.bank.lines',
  fields: [
    { key: 'state', kind: 'choice', values: BANK_LINE_STATES },
    { key: 'account', kind: 'choice' },
    { key: 'direction', kind: 'choice', values: BANK_DIRECTIONS },
    { key: 'booked', kind: 'day', words: PAST },
    { key: 'payer', kind: 'choice' },
    { key: 'amount', kind: 'amount', needs: ['money.price'] },
  ],
})

// ---- costing ----------------------------------------------------------------------------------------------------------------

/**
 * Finance › Costing, the work orders against their standard. `over`: more than 5 % over it. `reason`: the biggest reason of the
 * difference, as the row says it. `closed`: the day of the close that stands. The site and the month stay above the page: they rule
 * the figures and the cost ledger too.
 */
export const WORK_ORDER_COST_FILTERS = listFilters({
  list: 'finance.costing.work-orders',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'product', kind: 'choice' },
    { key: 'status', kind: 'choice', values: COSTED_WORK_ORDER_STATUSES },
    { key: 'over', kind: 'choice', values: ['yes', 'no'] },
    { key: 'reason', kind: 'choice', values: BRIDGE_REASONS },
    { key: 'closed', kind: 'day', words: PAST },
  ],
})

/** The frozen standards in force on the period's last day (every row is frozen: no status). `validFrom`: since when it holds. */
export const STANDARD_COST_ITEMS = ['FINISHED', 'MATERIAL'] as const
export const STANDARD_COST_FILTERS = listFilters({
  list: 'finance.costing.standards',
  fields: [
    { key: 'item', kind: 'choice' },
    { key: 'kind', kind: 'choice', values: STANDARD_COST_ITEMS },
    { key: 'source', kind: 'choice', values: STANDARD_COST_SOURCES },
    { key: 'validFrom', kind: 'day', words: PAST },
  ],
})

/** The cost ledger of the period: what was posted, for which work order. */
export const COST_LEDGER_FILTERS = listFilters({
  list: 'finance.costing.ledger',
  fields: [
    { key: 'kind', kind: 'choice', values: COST_ENTRY_KINDS },
    { key: 'workOrder', kind: 'choice' },
    { key: 'customer', kind: 'choice' },
    { key: 'item', kind: 'choice' },
    { key: 'date', kind: 'day', words: PAST },
  ],
})

/** Purchase price against standard, taken at the goods receipt or at the supplier's invoice. */
export const PPV_FILTERS = listFilters({
  list: 'finance.costing.ppv',
  fields: [
    { key: 'supplier', kind: 'choice' },
    { key: 'material', kind: 'choice' },
    { key: 'document', kind: 'choice', values: PPV_AT },
    { key: 'date', kind: 'day', words: PAST },
  ],
})

/** The variance lines of the period's closes, across work orders. */
export const WORK_ORDER_VARIANCE_FILTERS = listFilters({
  list: 'finance.costing.variances',
  fields: [
    { key: 'category', kind: 'choice', values: VARIANCE_CATEGORIES },
    { key: 'workOrder', kind: 'choice' },
    { key: 'site', kind: 'choice' },
    { key: 'material', kind: 'choice' },
    { key: 'closed', kind: 'day', words: PAST },
  ],
})

// ---- margins ----------------------------------------------------------------------------------------------------------------

/**
 * Finance › Margins, the orders from quote to actual (a cancelled order is no row). `status`: the order's own, as the row says it.
 * `floor`: below the margin floor it is held to (an order whose cost cannot be told is neither). `margin`: the margin % as estimated
 * now. Both say a margin, so they need the margin right, as their columns do.
 */
export const ORDER_MARGIN_STATUSES = SALES_ORDER_STATUSES.filter((status) => status !== 'CANCELLED')
export const ORDER_MARGIN_FILTERS = listFilters({
  list: 'finance.margins',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'product', kind: 'choice' },
    { key: 'status', kind: 'choice', values: ORDER_MARGIN_STATUSES },
    { key: 'ordered', kind: 'day', words: PAST },
    { key: 'floor', kind: 'choice', values: ['yes', 'no'], needs: ['money.margin'] },
    { key: 'margin', kind: 'number', needs: ['money.margin'] },
  ],
})

/**
 * Finance › Finance reports, the stock valued on a day (the day stays above the page). `valued`: whether the stock on hand has a value,
 * as the row says it. A work order's work in progress has no item and no lot: those two fields leave it out.
 */
export const STOCK_VALUE_FILTERS = listFilters({
  list: 'finance.reports',
  fields: [
    { key: 'category', kind: 'choice', values: VALUATION_CATEGORIES },
    { key: 'site', kind: 'choice' },
    { key: 'item', kind: 'choice' },
    { key: 'lot', kind: 'choice' },
    { key: 'valued', kind: 'choice', values: VALUED_STATES },
    { key: 'value', kind: 'amount', needs: ['money.cost'] },
  ],
})

// ---- the accounting exports and the account mapping ---------------------------------------------------------------------------

/** Finance › Accounting, the batches made for the accountant. `year`: of the month it carries; `amends`: it carries only the changes since an earlier batch. */
export const ACCOUNTING_EXPORT_FILTERS = listFilters({
  list: 'finance.accounting.exports',
  fields: [
    { key: 'status', kind: 'choice', values: EXPORT_STATUSES },
    { key: 'year', kind: 'choice', codes: true },
    { key: 'package', kind: 'choice', values: ACCOUNTING_PACKAGES },
    { key: 'exported', kind: 'day', words: PAST },
    { key: 'amends', kind: 'choice', values: ['yes', 'no'] },
  ],
})

/**
 * Finance › Accounting, the account mapping (the page reads it whole). `mapped`: an account is in force today; `validFrom`: since when;
 * `nextFrom`: the day the next account takes its place.
 */
export const ACCOUNT_MAPPING_FILTERS = listFilters({
  list: 'finance.accounting.mapping',
  fields: [
    { key: 'kind', kind: 'choice', values: MAPPING_KINDS },
    { key: 'mapped', kind: 'choice', values: ['yes', 'no'] },
    { key: 'validFrom', kind: 'day', words: PAST },
    { key: 'nextFrom', kind: 'day', words: ['this-week', 'next-week', 'next-30-days', 'none'] },
  ],
})

// ---- the prices ---------------------------------------------------------------------------------------------------------------

/**
 * Finance › Prices by customer: the drafts, the sent orders and the confirmed ones. `order` and `ordered` are a confirmed order's own (a
 * draft or a sent one has neither). `price`: the tabs' own question, so one of them picked is that tab.
 */
export const PRICED_ORDER_FILTERS = listFilters({
  list: 'finance.prices',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'order', kind: 'choice' },
    { key: 'state', kind: 'choice', values: PRICED_LIVES },
    { key: 'price', kind: 'choice', values: ['neq', 'open', 'eq'], needs: ['money.price'] },
    { key: 'ordered', kind: 'day', words: PAST },
    { key: 'product', kind: 'choice' },
  ],
})

/** Finance › Agreed prices, one sheet per customer. No year: the year that holds today. A product keeps its own rows of each sheet. */
export const AGREED_PRICE_FILTERS = listFilters({
  list: 'finance.agreed',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'year', kind: 'choice', codes: true },
    { key: 'product', kind: 'choice' },
  ],
})
