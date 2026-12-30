import { saidAlways } from '../../core/errors'
import { decimalOf } from '../../product/units/units'
import type { ReceivedDocument } from '../fatturapa'

/**
 * The same supplier, number and day are not the same invoice yet: a file is a text that anybody can change. Whether the one that is here says what this
 * one says: what it is, its currency, every sum of it and the account it asks to be paid on. Pure.
 */

/** The one that is here. `fromXml`: it was read from the supplier's file; one that somebody typed knows its sums, and no account. */
export interface InvoiceHere {
  readonly fromXml: boolean
  readonly kind: string
  readonly currency: string
  readonly netTotal: number
  readonly vatTotal: number
  readonly grossTotal: number
  readonly withholdingAmount: number | null
  readonly vatSummary: unknown
  readonly paymentTerms: unknown
}
/** What it says otherwise: another sum (or kind, or currency), or the same sums on another account. */
export const SAYS_OTHER = ['OTHER_SUM', 'OTHER_ACCOUNT'] as const
export type SaysOther = (typeof SAYS_OTHER)[number]

type Said = Pick<ReceivedDocument, 'kind' | 'currency' | 'netTotal' | 'vatTotal' | 'grossTotal' | 'withholdingAmount' | 'vatSummary' | 'paymentTerms'>
const rowsOf = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter((row): row is Record<string, unknown> => typeof row === 'object' && row !== null) : [])
const vatOf = (summary: unknown): string => rowsOf(summary).map((row) => [typeof row.rate === 'string' ? decimalOf(row.rate).toFixed(4) : '', row.nature ?? '', row.taxable, row.vat].join('/')).sort().join(' ')
const accountsOf = (terms: unknown): string => {
  const rows = typeof terms === 'object' && terms !== null ? rowsOf((terms as { readonly installments?: unknown }).installments) : []
  return [...new Set(rows.flatMap((row) => (typeof row.iban === 'string' && row.iban.trim() !== '' ? [row.iban.replace(/\s/g, '').toUpperCase()] : [])))].sort().join(' ')
}

/** null: it says the same. */
export function saysOther(here: InvoiceHere, now: Said): SaysOther | null {
  if (here.kind !== now.kind || here.currency !== now.currency || here.netTotal !== now.netTotal || here.vatTotal !== now.vatTotal || here.grossTotal !== now.grossTotal) return 'OTHER_SUM'
  if (!here.fromXml) return null
  if ((here.withholdingAmount ?? 0) !== (now.withholdingAmount ?? 0) || vatOf(here.vatSummary) !== vatOf(now.vatSummary)) return 'OTHER_SUM'
  return accountsOf(here.paymentTerms) === accountsOf(now.paymentTerms) ? null : 'OTHER_ACCOUNT'
}

/** Why nobody says yes to one that the tax office contradicts, and nobody pays it: with both ways out. */
export const TAX_OFFICE_OTHER = saidAlways("The tax office says something else than the file this invoice came from, and the tax office's one counts: cancel this one, and get the new ones again. Is this one right all the same? Then dismiss the tax office's one in the inbox, with a reason.", 'Questa fattura viene da un file, e l’Agenzia delle Entrate dice altro. Vale quella dell’Agenzia: annulla questa, poi prendi quelle nuove. È giusta questa? Allora togli quella dell’Agenzia dalle fatture in arrivo, con un motivo.')

/** Two files of one press, or a file beside itself. */
export const asHere = (document: Said): InvoiceHere => ({ fromXml: true, kind: document.kind, currency: document.currency, netTotal: document.netTotal, vatTotal: document.vatTotal, grossTotal: document.grossTotal, withholdingAmount: document.withholdingAmount, vatSummary: document.vatSummary, paymentTerms: document.paymentTerms })
