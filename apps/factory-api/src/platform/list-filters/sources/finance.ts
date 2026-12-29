import { ACCOUNTING_VIEW } from '@nexus/factory-domain/accounting/permissions'
import { PRICE_LISTS_VIEW } from '@nexus/factory-domain/sales/pricelists/permissions'
import { COSTING_VIEW } from '@nexus/factory-domain/costing/permissions'
import { INVENTORY_STOCK_VIEW } from '@nexus/factory-domain/inventory/permissions'
import { INVOICES_VIEW } from '@nexus/factory-domain/invoicing/permissions'
import { PAYABLES_VIEW } from '@nexus/factory-domain/payables/permissions'
import { PAYMENTS_VIEW } from '@nexus/factory-domain/payments/permissions'
import { RECEIVABLES_VIEW } from '@nexus/factory-domain/receivables/permissions'
import { SALES_CREDIT_VIEW } from '@nexus/factory-domain/sales/credit/permissions'
import { PAYMENTS_BANK_VIEW } from '@nexus/factory-domain/payments/bank/permissions'
import { ACCOUNTING_EXPORT_FILTERS, AGREED_PRICE_FILTERS, BANK_LINE_FILTERS, COST_LEDGER_FILTERS, CREDIT_LIMIT_FILTERS, INVOICE_FILTERS, NOT_PLACED_FILTERS, ORDER_MARGIN_FILTERS, PAYABLE_FILTERS, PAYMENT_FILTERS, PPV_FILTERS, PRICED_ORDER_FILTERS, RECEIVABLES_FILTERS, REFUND_FILTERS, REMINDER_FILTERS, SELF_INVOICE_FILTERS, STANDARD_COST_FILTERS, STOCK_VALUE_FILTERS, STOP_FILTERS, WORK_ORDER_COST_FILTERS, WORK_ORDER_VARIANCE_FILTERS } from '@nexus/factory-domain/views/filters/lists/finance'
import { exportWall } from '../../../modules/accounting/exports'
import { officeOf as accountingDoor } from '../../../modules/accounting/store'
import { agreedCustomerWall } from '../../../modules/pricing/office-agreed'
import { PRICED_LINE, pricedOrderWall, pricedRequestWall, pricesDoor } from '../../../modules/pricing/prices'
import { costedWall, ledgerWall } from '../../../modules/costing/actual/reads'
import { marginWall } from '../../../modules/costing/margins/margins'
import { ppvWall } from '../../../modules/costing/ppv/reads'
import { standardWall } from '../../../modules/costing/standards/standards'
import { valuationDoor, valuedSites } from '../../../modules/costing/valuation/valuation'
import { varianceWall } from '../../../modules/costing/variances/reads'
import { invoiceWall } from '../../../modules/invoicing/invoices'
import { selfInvoiceWall } from '../../../modules/invoicing/self-invoices/self-invoices'
import { officeContextOf as invoicesDoor } from '../../../modules/invoicing/store'
import { officeOf as payablesDoor, payableWall } from '../../../modules/payables/store'
import { bankDoor, bankWall } from '../../../modules/payments/bank/store'
import { unplacedPayments } from '../../../modules/payments/matching/unapplied'
import { paymentWall } from '../../../modules/payments/payments'
import { refundWall } from '../../../modules/payments/refunds'
import { officeContextOf as paymentsDoor } from '../../../modules/payments/store'
import { owingParties } from '../../../modules/receivables/ageing'
import { reminderWall } from '../../../modules/receivables/reminders'
import { stopWall } from '../../../modules/receivables/stops/stops'
import { officeContextOf as receivablesDoor } from '../../../modules/receivables/store'
import { officeOf as costingDoor } from '../../../modules/product/changes/store'
import { officeOf as creditDoor } from '../../../modules/sales/credit/access'
import { limitParties } from '../../../modules/sales/credit/limits'
import { choicesOf, filterSource, lotChoices, materialChoices, namedCodes, orderChoices, partyChoices, rowChoices, siteChoices, styleChoices, workOrderChoices, type ChoicesRead, type FilterSource } from '../source'
import { groupToday, lastDayOf } from '../../../core/today'
import { serverClock } from '../../../core/time'

/** The payments with that bank reference, newest first (the value is the payment's id). */
const referenceChoices: ChoicesRead = ({ db, actor }, ask) =>
  choicesOf(
    ask,
    ({ search, ids }, take) =>
      db.payment.findMany({ where: { AND: [paymentWall(actor), ids ? { id: { in: [...ids] } } : {}, search ? { externalRef: { contains: search, mode: 'insensitive' } } : {}] }, orderBy: { id: 'desc' }, take, select: { id: true, externalRef: true } }),
    (row) => row.externalRef,
  )

/** The company's own bank accounts, the ones in use first. */
const bankAccountChoices: ChoicesRead = ({ db, actor, companyId }, ask) =>
  choicesOf(
    ask,
    ({ search, ids }, take) =>
      db.bankAccount.findMany({ where: { AND: [bankWall(actor), companyId ? { companyId } : {}, ids ? { id: { in: [...ids] } } : {}, search ? { OR: [{ bankName: { contains: search, mode: 'insensitive' } }, { iban: { contains: search, mode: 'insensitive' } }] } : {}] }, orderBy: [{ active: 'desc' }, { id: 'asc' }], take, select: { id: true, bankName: true, holder: true, iban: true } }),
    (row) => `${row.bankName ?? row.holder} · ${row.iban.slice(-4)}`,
  )

/** The names the bank wrote on the lines, each once (the value is the oldest line with that name). */
const payerChoices: ChoicesRead = ({ db, actor, companyId }, ask) =>
  choicesOf(
    ask,
    ({ search, ids }, take) =>
      db.bankLine.findMany({ where: { AND: [bankWall(actor), companyId ? { companyId } : {}, { counterpartyName: { not: null } }, ids ? { id: { in: [...ids] } } : {}, search ? { counterpartyName: { contains: search, mode: 'insensitive' } } : {}] }, distinct: ['counterpartyName'], orderBy: [{ counterpartyName: 'asc' }, { id: 'asc' }], take, select: { id: true, counterpartyName: true } }),
    (row) => row.counterpartyName ?? '',
  )

/**
 * N33 — the choices of the filter bars of the finance pages, each through the list's own door and wall. "Shipped, not invoiced" and
 * the Ri.Ba. that came back unpaid are read whole by their page, so they say their own choices (no source here).
 */
export const FINANCE_FILTERS: readonly FilterSource[] = [
  filterSource(INVOICE_FILTERS, invoicesDoor, INVOICES_VIEW, {
    customer: partyChoices((actor) => ({ invoices: { some: invoiceWall(actor) } }), 'shown'),
    order: orderChoices((actor) => ({ OR: [{ invoices: { some: invoiceWall(actor) } }, { lines: { some: { invoiceLines: { some: { invoice: { is: invoiceWall(actor) } } } } } }] })),
  }),
  filterSource(PAYMENT_FILTERS, paymentsDoor, PAYMENTS_VIEW, {
    customer: partyChoices((actor) => ({ payments: { some: paymentWall(actor) } }), 'shown'),
    reference: referenceChoices,
  }),
  // The refunds ever recorded ("To make now" is read whole: its page says its own choices).
  filterSource(REFUND_FILTERS, paymentsDoor, PAYMENTS_VIEW, { customer: partyChoices((actor) => ({ refunds: { some: refundWall(actor) } }), 'shown') }),
  filterSource(NOT_PLACED_FILTERS, paymentsDoor, PAYMENTS_VIEW, {
    customer: async (caller, ask) => {
      const ids = [...new Set((await unplacedPayments(caller.db, caller.actor, {})).map((row) => row.partyId))]
      return partyChoices(() => ({ id: { in: ids } }), 'shown')(caller, ask)
    },
  }),
  filterSource(RECEIVABLES_FILTERS, receivablesDoor, RECEIVABLES_VIEW, {
    customer: rowChoices(async ({ db, actor }) => (await owingParties(db, actor)).map((party) => ({ value: party.id, label: party.name }))),
    country: namedCodes('region', async ({ db, actor }) => (await owingParties(db, actor)).flatMap((party) => (party.country ? [party.country] : []))),
  }),
  filterSource(REMINDER_FILTERS, receivablesDoor, RECEIVABLES_VIEW, { customer: partyChoices((actor) => ({ paymentReminders: { some: reminderWall(actor) } }), 'shown') }),
  filterSource(CREDIT_LIMIT_FILTERS, creditDoor, SALES_CREDIT_VIEW, { customer: rowChoices(async ({ db, actor }) => (await limitParties(db, actor)).map((party) => ({ value: party.id, label: party.legalName }))) }),
  filterSource(STOP_FILTERS, receivablesDoor, RECEIVABLES_VIEW, {
    customer: async (caller, ask) => {
      const ids = (await caller.db.reminderStop.findMany({ where: stopWall(caller.actor), distinct: ['partyId'], select: { partyId: true } })).map((row) => row.partyId)
      return partyChoices(() => ({ id: { in: ids } }), 'shown')(caller, ask)
    },
  }),
  filterSource(BANK_LINE_FILTERS, bankDoor, PAYMENTS_BANK_VIEW, { account: bankAccountChoices, payer: payerChoices }),
  filterSource(PAYABLE_FILTERS, payablesDoor, PAYABLES_VIEW, { supplier: partyChoices((actor) => ({ supplierInvoices: { some: payableWall(actor) } }), 'shown') }),
  filterSource(SELF_INVOICE_FILTERS, invoicesDoor, INVOICES_VIEW, {
    supplier: async (caller, ask) => {
      const ids = (await caller.db.selfInvoice.findMany({ where: selfInvoiceWall(caller.actor), distinct: ['partyId'], select: { partyId: true } })).map((row) => row.partyId)
      return partyChoices(() => ({ id: { in: ids } }), 'shown')(caller, ask)
    },
  }),
  filterSource(WORK_ORDER_COST_FILTERS, costingDoor, COSTING_VIEW, {
    customer: partyChoices((actor) => ({ workOrders: { some: costedWall(actor) } })),
    product: styleChoices((actor) => ({ workOrders: { some: costedWall(actor) } })),
  }),
  filterSource(STANDARD_COST_FILTERS, costingDoor, COSTING_VIEW, { item: materialChoices((actor) => ({ standardCosts: { some: { AND: [standardWall(actor), { status: 'FROZEN' }] } } })) }),
  filterSource(COST_LEDGER_FILTERS, costingDoor, COSTING_VIEW, {
    workOrder: workOrderChoices((actor) => ({ costEntries: { some: ledgerWall(actor) } })),
    customer: partyChoices((actor) => ({ workOrders: { some: { costEntries: { some: ledgerWall(actor) } } } })),
    item: materialChoices((actor) => ({ costEntries: { some: ledgerWall(actor) } })),
  }),
  filterSource(PPV_FILTERS, costingDoor, COSTING_VIEW, {
    supplier: partyChoices((actor) => ({ purchasePriceVariances: { some: ppvWall(actor) } }), 'shown'),
    material: materialChoices((actor) => ({ purchasePriceVariances: { some: ppvWall(actor) } })),
  }),
  filterSource(WORK_ORDER_VARIANCE_FILTERS, costingDoor, COSTING_VIEW, {
    workOrder: workOrderChoices((actor) => ({ closes: { some: { variances: { some: varianceWall(actor) } } } })),
    site: siteChoices((actor) => ({ workOrders: { some: { closes: { some: { variances: { some: varianceWall(actor) } } } } } })),
    material: materialChoices((actor) => ({ workOrderVariances: { some: varianceWall(actor) } })),
  }),
  filterSource(ORDER_MARGIN_FILTERS, costingDoor, COSTING_VIEW, {
    customer: partyChoices((actor) => ({ salesOrders: { some: marginWall(actor) } })),
    product: styleChoices((actor) => ({ salesOrderLines: { some: { order: { is: marginWall(actor) } } } })),
  }),
  filterSource(STOCK_VALUE_FILTERS, valuationDoor, INVENTORY_STOCK_VIEW, {
    site: siteChoices((actor) => ({ AND: [valuedSites(actor), { stockMoves: { some: {} } }] })),
    item: materialChoices((actor) => ({ stockMoves: { some: { site: { is: valuedSites(actor) } } } })),
    lot: lotChoices((actor) => ({ moves: { some: { site: { is: valuedSites(actor) } } } })),
  }),
  // The account mapping is read whole by its page (its choices are fixed words): no source.
  filterSource(ACCOUNTING_EXPORT_FILTERS, accountingDoor, ACCOUNTING_VIEW, {
    year: rowChoices(async ({ db, actor, companyId }) => {
      const months = await db.accountingExport.findMany({ where: { AND: [exportWall(actor), companyId ? { companyId } : {}] }, distinct: ['periodStart'], orderBy: { periodStart: 'desc' }, select: { periodStart: true } })
      return months.map((row) => String(row.periodStart.getUTCFullYear())).map((year) => ({ value: year, label: year }))
    }),
  }),
  filterSource(PRICED_ORDER_FILTERS, pricesDoor, PRICE_LISTS_VIEW, {
    customer: partyChoices((actor) => ({ OR: [{ portalOrderRequests: { some: pricedRequestWall(actor) } }, { salesOrders: { some: pricedOrderWall(actor) } }] }), 'shown'),
    order: orderChoices(pricedOrderWall),
    product: styleChoices((actor) => ({ OR: [{ portalRequestLines: { some: { removedAt: null, request: { is: pricedRequestWall(actor) } } } }, { salesOrderLines: { some: { ...PRICED_LINE, order: { is: pricedOrderWall(actor) } } } }] })),
  }),
  filterSource(AGREED_PRICE_FILTERS, pricesDoor, PRICE_LISTS_VIEW, {
    customer: partyChoices(agreedCustomerWall, 'shown'),
    year: rowChoices(async ({ db, actor }) => {
      const held = await db.agreedPriceStep.findMany({ where: { party: { is: agreedCustomerWall(actor) } }, distinct: ['year'], orderBy: { year: 'desc' }, select: { year: true } })
      return [...held.map((row) => row.year), Number(lastDayOf(await groupToday(db, serverClock.now())).slice(0, 4))].map((year) => ({ value: String(year), label: String(year) }))
    }),
    product: styleChoices((actor) => ({ OR: [{ agreedPrices: { some: { party: { is: agreedCustomerWall(actor) } } } }, { agreedPriceAsks: { some: { state: 'OPEN', party: { is: agreedCustomerWall(actor) } } } }] })),
  }),
]
