import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../lib/api/client'
import { listInvoices, listPayments } from './_shared/api'
import { listExports } from './accounting/api'
import { readAgreed } from './agreed-prices/api'
import { getStatement, lineCounts, listLines } from './bank/api'
import { getLedger, getStandards, getWorkOrderCosts } from './costing/api'
import { getPpv } from './costing/ppv/api'
import { getVariances } from './costing/variances/api'
import { getMargins } from './margins/api'
import { getCounts, listInvoices as listPayables } from './payables/api'
import { listInbox } from './payables/inbox/api'
import { listSelfInvoices } from './payables/self-invoices/api'
import { listRefunds } from './payments/refunds/api'
import { unapplied } from './payments/write-off/api'
import { readOfficePrices } from './prices-by-customer/api'
import { getAgeing, getReminderCounts, listReminders } from './receivables/api'
import { getCreditLimits } from './receivables/credit/api'
import { listStops } from './receivables/reminder-stops/api'
import { getValuation } from './reports/api'

/** N33 — a bar that the read forgets shows every row under a filter: each finance list, its counts too, sends the bar's term. */

const f = 'customer:0190f0e2-6666-7000-8000-000000000001'
const companyId = 'company-1'
const READS: readonly [string, (api: ApiClient) => Promise<unknown>][] = [
  ['/invoicing/invoices', (api) => listInvoices(api, { f })],
  ['/payments', (api) => listPayments(api, { f })],
  ['/payments/refunds', (api) => listRefunds(api, { f })],
  ['/payments/unapplied', (api) => unapplied(api, { companyId, f })],
  ['/receivables/ageing', (api) => getAgeing(api, { companyId, f })],
  ['/receivables/reminders', (api) => listReminders(api, { f })],
  ['/receivables/reminders/counts', (api) => getReminderCounts(api, companyId, undefined, f)],
  ['/sales/credit/limits', (api) => getCreditLimits(api, { companyId, view: 'ALL', q: null, f })],
  ['/receivables/stops', (api) => listStops(api, { f })],
  ['/payables/invoices', (api) => listPayables(api, { companyId, f })],
  ['/payables/invoices/counts', (api) => getCounts(api, { companyId, f })],
  ['/payables/sdi/inbox', (api) => listInbox(api, { companyId, status: null, f })],
  ['/invoicing/self-invoices', (api) => listSelfInvoices(api, { companyId, status: null, f })],
  ['/payments/bank/lines', (api) => listLines(api, { companyId, view: 'SURE', f })],
  ['/payments/bank/lines/counts', (api) => lineCounts(api, companyId, f)],
  ['/payments/bank/statements/s1', (api) => getStatement(api, 's1', f)],
  ['/costing/work-orders', (api) => getWorkOrderCosts(api, { companyId, f })],
  ['/costing/ledger', (api) => getLedger(api, { companyId, f })],
  ['/costing/standards', (api) => getStandards(api, { companyId, f })],
  ['/costing/ppv', (api) => getPpv(api, { companyId, from: '2026-12-01', to: '2026-12-31', f })],
  ['/costing/variances', (api) => getVariances(api, { companyId, from: '2026-12-01', to: '2026-12-31', f })],
  ['/costing/margins', (api) => getMargins(api, { companyId, f })],
  ['/costing/valuation', (api) => getValuation(api, { companyId, f })],
  ['/accounting/exports', (api) => listExports(api, { companyId, f })],
  ['/pricing/prices', (api) => readOfficePrices(api, { tab: 'all', q: '', f })],
  ['/pricing/agreed', (api) => readAgreed(api, { f })],
]

describe('N33 — the finance lists send the filter bar', () => {
  for (const [path, read] of READS) {
    it(`${path}`, async () => {
      const asked: { path: string; query: Record<string, unknown> }[] = []
      const api = {
        get: async (to: string, options?: { query?: Record<string, unknown> }) => {
          asked.push({ path: to, query: options?.query ?? {} })
          return {}
        },
      } as unknown as ApiClient
      await read(api)
      expect(asked).toHaveLength(1)
      expect(asked[0]!.path).toBe(path)
      expect(asked[0]!.query.f).toBe(f)
    })
  }
})
