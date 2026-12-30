import { saidAlways } from '../../core/errors'
import { Decimal } from 'decimal.js'
import type { SheetCategory } from '../sheet-components/components'

/**
 * owb-pd-lm7s (S4 look match; design order-workflow-2026-11-25 cost.js otherOf, CX_KINDS, costXAdd): a style's other costs of ONE
 * piece — freight to the port, the share of a CE test, an agent's commission … — per company (factory-db StyleOtherCost). The live
 * components count each as a TYPED line in every size (../sheet-components/components), so Cost now, Keep and price against cost
 * include it. The words are the prototype's.
 */

/** The kinds (the prototype's Freight · Duty · Packaging · Commission · Outside work · Other; factory-db OtherCostCategory). */
export const OTHER_COST_CATEGORIES = ['FREIGHT', 'DUTY', 'PACKAGING', 'COMMISSION', 'SUBCONTRACT', 'OTHER'] as const
export type OtherCostCategory = (typeof OTHER_COST_CATEGORIES)[number]

/** The category of the cost sheet line an other cost goes in as: its own; OTHER with the commissions (a sheet has no OTHER). */
export const SHEET_CATEGORY_OF_OTHER: Readonly<Record<OtherCostCategory, SheetCategory>> = Object.freeze({
  FREIGHT: 'FREIGHT',
  DUTY: 'DUTY',
  PACKAGING: 'PACKAGING',
  COMMISSION: 'COMMISSION',
  SUBCONTRACT: 'SUBCONTRACT',
  OTHER: 'COMMISSION',
})

/**
 * The note of the TYPED line an other cost goes in as. A sheet's write keeps the lines a person typed (source TYPED) and writes the
 * computed ones again; an other cost's line comes back with the live list each time, so a write never keeps an old one beside it
 * (`keptTypedLine`).
 */
export const OTHER_COST_NOTE = "From the product's other costs of one piece."

/** A sheet line a person typed, kept by a write of the components (an other cost's line is written again from the live list). */
export const keptTypedLine = (line: { readonly source: string; readonly note: string | null }): boolean => line.source === 'TYPED' && line.note !== OTHER_COST_NOTE

export const OTHER_COST_NAME_MAX = 80
/** The highest amount of one piece (the prototype: "Type an amount above 0, up to 99999"). */
export const OTHER_COST_AMOUNT_MAX = 99999

export const OTHER_COST_REFUSALS = ['NAME_TAKEN', 'NO_COMPANY', 'NO_COST_GRAIN', 'AMOUNT'] as const
export type OtherCostRefusal = (typeof OTHER_COST_REFUSALS)[number]
export const OTHER_COST_WORDS: Readonly<Record<OtherCostRefusal, string>> = Object.freeze({
  NAME_TAKEN: saidAlways('A cost with this name is in the list already. Type another name.', 'Un costo con questo nome è già nell’elenco. Scrivi un altro nome.'),
  NO_COMPANY: saidAlways('This product is made for every company: open it in the company whose cost it is.', 'Questo prodotto è di tutte le società: aprilo nella società di questo costo.'),
  NO_COST_GRAIN: saidAlways('The other costs need the cost right.', 'Per gli altri costi ti serve il permesso di vedere i costi.'),
  AMOUNT: saidAlways('Type an amount above 0, up to 99999, for example 12.50.', 'Scrivi un importo sopra 0, fino a 99999, per esempio 12.50.'),
})

/** A name as kept: trimmed, one line; null when empty or too long. */
export function otherCostNameOf(typed: string): string | null {
  const name = typed.trim()
  return name.length === 0 || name.length > OTHER_COST_NAME_MAX || /[\r\n\t]/.test(name) ? null : name
}

/** The same name, whatever its letter case (the list keeps each once). */
export const sameOtherCostName = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()

/** An amount of one piece as typed: a decimal above 0 and at most 99999. */
export function otherCostAmountOk(amount: string): boolean {
  if (!/^\d{1,5}(\.\d{1,6})?$/.test(amount)) return false
  // A decimal, never a float (check-no-float): the bounds compared exactly.
  const value = new Decimal(amount)
  return value.gt(0) && value.lte(OTHER_COST_AMOUNT_MAX)
}
