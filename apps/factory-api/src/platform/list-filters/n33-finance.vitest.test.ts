import { describe, expect, it } from 'vitest'
import type { ListFilterSpec } from '@nexus/factory-domain/views/filters/spec'
import { ACCOUNTING_EXPORT_FILTERS, AGREED_PRICE_FILTERS, BANK_LINE_FILTERS, COST_LEDGER_FILTERS, CREDIT_LIMIT_FILTERS, INVOICE_FILTERS, NOT_PLACED_FILTERS, ORDER_MARGIN_FILTERS, PAYABLE_FILTERS, PAYMENT_FILTERS, PPV_FILTERS, PRICED_ORDER_FILTERS, RECEIVABLES_FILTERS, REFUND_FILTERS, REMINDER_FILTERS, SDI_INBOX_FILTERS, SELF_INVOICE_FILTERS, STANDARD_COST_FILTERS, STOCK_VALUE_FILTERS, STOP_FILTERS, WORK_ORDER_COST_FILTERS, WORK_ORDER_VARIANCE_FILTERS } from '@nexus/factory-domain/views/filters/lists/finance'
import type { CommandCaller } from '../../core/command'
import { listExports } from '../../modules/accounting/exports'
import { ledger, workOrderCosts } from '../../modules/costing/actual/reads'
import { orderMargins } from '../../modules/costing/margins/margins'
import { ppvList } from '../../modules/costing/ppv/reads'
import { listStandards } from '../../modules/costing/standards/standards'
import { stockValuation } from '../../modules/costing/valuation/valuation'
import { listVariances } from '../../modules/costing/variances/reads'
import { listInvoices } from '../../modules/invoicing/invoices'
import { listSelfInvoices } from '../../modules/invoicing/self-invoices/self-invoices'
import { listInbox } from '../../modules/payables/inbox'
import { invoiceCounts as payableCounts, listInvoices as listPayables } from '../../modules/payables/invoices'
import { listLines } from '../../modules/payments/bank/reads'
import { unappliedQueue } from '../../modules/payments/matching/unapplied'
import { listPayments } from '../../modules/payments/payments'
import { listRefunds } from '../../modules/payments/refunds'
import { ageing } from '../../modules/receivables/ageing'
import { listReminders, reminderCounts } from '../../modules/receivables/reminders'
import { listStops } from '../../modules/receivables/stops/stops'
import { readOfficeAgreed } from '../../modules/pricing/office-agreed'
import { readOfficePrices } from '../../modules/pricing/prices'
import { listLimits } from '../../modules/sales/credit/limits'
import { askOnlyCaller, askOnlyClient, everyAsk } from './testing/ask-only'

/**
 * N33 — every way the bars of the finance lists can ask is a question the database knows, on the page and on its tiles (no database
 * here: what they find is the *.pg tests'). An unknown field is refused, never dropped; an amount needs the right its column uses.
 */

const { client } = askOnlyClient()
const companyId = '0190f0e2-6666-7000-8000-000000000001'
type Ask = (caller: CommandCaller, f: string) => Promise<unknown>

const LISTS: readonly [ListFilterSpec, right: string, Ask, ...Ask[]][] = [
  [INVOICE_FILTERS, 'invoices.view', (caller, f) => listInvoices(caller, { f, limit: 10 } as never)],
  [PAYMENT_FILTERS, 'payments.view', (caller, f) => listPayments(caller, { f, limit: 10 } as never)],
  [REFUND_FILTERS, 'payments.view', (caller, f) => listRefunds(caller, { f, limit: 10 } as never)],
  [NOT_PLACED_FILTERS, 'payments.view', (caller, f) => unappliedQueue(caller, { companyId, f, limit: 10 })],
  [RECEIVABLES_FILTERS, 'receivables.view', (caller, f) => ageing(caller, { f, limit: 10 } as never)],
  [REMINDER_FILTERS, 'receivables.view', (caller, f) => listReminders(caller, { f, view: 'all', limit: 10 } as never), (caller, f) => reminderCounts(caller, { f })],
  [CREDIT_LIMIT_FILTERS, 'sales.credit.view', (caller, f) => listLimits(caller, { f, limit: 10 } as never)],
  [STOP_FILTERS, 'receivables.view', (caller, f) => listStops(caller, { f, state: 'ALL', limit: 10 } as never)],
  [PAYABLE_FILTERS, 'payables.view', (caller, f) => listPayables(caller, { f, limit: 10 } as never), (caller, f) => payableCounts(caller, { f })],
  [SDI_INBOX_FILTERS, 'payables.view', (caller, f) => listInbox(caller, { f, limit: 10 } as never)],
  [SELF_INVOICE_FILTERS, 'invoices.view', (caller, f) => listSelfInvoices(caller, { companyId, f })],
  [BANK_LINE_FILTERS, 'payments.bank.view', (caller, f) => listLines(caller, { companyId, f, limit: 10 })] /* its tiles: bank.pg (the client here answers no aggregate) */,
  [WORK_ORDER_COST_FILTERS, 'costing.view', (caller, f) => workOrderCosts(caller, { f, limit: 10 })],
  [STANDARD_COST_FILTERS, 'costing.view', (caller, f) => listStandards(caller, { f, on: '2026-12-31', limit: 10 } as never)],
  [COST_LEDGER_FILTERS, 'costing.view', (caller, f) => ledger(caller, { f, limit: 10 })],
  [PPV_FILTERS, 'costing.view', (caller, f) => ppvList(caller, { f })],
  [WORK_ORDER_VARIANCE_FILTERS, 'costing.view', (caller, f) => listVariances(caller, { f, live: true, limit: 10 })],
  [ORDER_MARGIN_FILTERS, 'costing.view', (caller, f) => orderMargins(caller, { f, limit: 10 })],
  [STOCK_VALUE_FILTERS, 'inventory.stock.view', (caller, f) => stockValuation(caller, { f })],
  [ACCOUNTING_EXPORT_FILTERS, 'accounting.view', (caller, f) => listExports(caller, { f, limit: 10 })],
  [PRICED_ORDER_FILTERS, 'pricelists.view', (caller, f) => readOfficePrices(caller as never, { f })],
  [AGREED_PRICE_FILTERS, 'pricelists.view', (caller, f) => readOfficeAgreed(caller, { f })],
]

describe('N33 — the finance lists', () => {
  for (const [spec, right, ...asks] of LISTS) {
    it(`${spec.list} answers every field and refuses an unknown one`, async () => {
      const caller = askOnlyCaller(client, [right, 'money.price', 'money.cost', 'money.margin'] as never)
      const blind = askOnlyCaller(client, [right] as never)
      for (const ask of asks) {
        for (const f of everyAsk(spec)) {
          await expect(ask(caller, f), f).resolves.toBeDefined()
          const guarded = spec.fields.find((field) => f.split(/[:<>]/)[0] === field.key && field.needs)
          if (guarded) await expect(ask(blind, f), `${f} without its right`).rejects.toThrow(/not available to you|people who see prices/)
        }
        await expect(ask(caller, 'notAField:X')).rejects.toThrow(/does not know one of these filters/)
      }
    })
  }
})
