import { presetDeadline, type InvoiceDeadline } from '@nexus/factory-domain/invoicing/from-shipment/deadlines'
import { companiesAbroad } from '../abroad'
import type { Reader } from '../store'
import { presetsOf, type DdtRow } from './store'
import { type GroupToday } from '../../../core/today'

/**
 * Invoice deadline timers (B-W2a-54; FIN-065 "Deadline timers"; DPR 633/1972 art. 21 c.4): each shipped, not invoiced
 * DDT's own last day to invoice it, by its customer's preset (Party.invoiceTiming, B-W2a-19): a monthly customer's DDT
 * the 15th of the next month (TD24), a per-shipment customer's its 12 days (TD01), then the 15th once they passed
 * (factory-domain from-shipment/deadlines presetDeadline). The one place the date is read: the shipped-not-invoiced list,
 * the deferred invoices due, and the date timers of B-W2a-33's INVOICE_DEADLINE rule (platform/alerts/evaluators.ts) count
 * down to it. A company outside Italy has none: the days are Italian law.
 */
export async function ddtDeadlines(db: Reader, ddts: readonly Pick<DdtRow, 'id' | 'number' | 'date' | 'partyId' | 'companyId'>[], today: GroupToday): Promise<Map<string, InvoiceDeadline>> {
  const presets = await presetsOf(db, ddts.map((ddt) => ddt.partyId))
  const abroad = await companiesAbroad(db, ddts.map((ddt) => ddt.companyId))
  return new Map(ddts.filter((ddt) => !abroad.has(ddt.companyId)).map((ddt) => [ddt.id, presetDeadline(ddt, presets.get(ddt.partyId)?.preset ?? 'TD01', today.of(ddt.companyId))]))
}
