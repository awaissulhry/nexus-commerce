import type { BusinessDate } from '../../core/time'
import { Dec } from '../../tax/decimal'

/**
 * What an order says about its material before it is printed: ONE answer for every place that says it (the order's page, the print window). The
 * print's checks know THAT something is short, a second read knows WHICH and how much, and a product may have no list at all: said side by side
 * they contradict each other.
 *
 *   SHORT     these materials are short, by name (`count` of them)
 *   SOME      something is short; which is not read (yet)
 *   NO_LIST   no product of the order has a list of materials: nobody can say what is short, so never "nothing is missing"
 *   null      nothing to say here (also when the product's own point says that its list is missing)
 */
export type MaterialSaid = { readonly kind: 'SHORT'; readonly count: number } | { readonly kind: 'SOME' } | { readonly kind: 'NO_LIST' } | null

/**
 * Who solves the missing material: Quality, once all that is short lies here and only its check is missing; else the warehouse, as before.
 * One rule for the order's page and the print window.
 */
export const materialSolverOf = (missing: readonly { readonly missing: string; readonly waits: string }[]): 'QUALITY' | 'WAREHOUSE' =>
  missing.length > 0 && missing.every(onlyItsCheck) ? 'QUALITY' : 'WAREHOUSE'
/** All that is short of this material is here and waits for its check: nothing of it is to order or to wait for. */
export const onlyItsCheck = (row: { readonly missing: string; readonly waits: string }): boolean => new Dec(row.waits).gt(0) && new Dec(row.waits).gte(row.missing)

/**
 * The day the rest of a material is here; null: something of it is not ordered. What waits for its check came already, so the plan (which does not
 * count it) has no day for the whole; `open`: a part is still to buy, or stands on an order that did not go. A draft is not on its way.
 */
export function restComesOn(row: { readonly comesOn: BusinessDate | null; readonly arrivals: readonly { readonly day: BusinessDate | null; readonly draft: boolean }[] }, waiting: { readonly waits: string; readonly open: boolean }): BusinessDate | null {
  if (!new Dec(waiting.waits).gt(0)) return row.comesOn
  const days = row.arrivals.filter((arrival) => !arrival.draft).map((arrival) => arrival.day)
  return waiting.open || days.length === 0 || days.includes(null) ? null : (days as BusinessDate[]).sort().at(-1)!
}

/** The checks that say it of a product themselves: it has no list, or its list does not cover the order. */
const LIST_POINTS: readonly string[] = ['NO_LINES', 'BOM', 'BOM_GAP']

export function materialSaidOf(facts: { readonly codes: readonly string[]; /** Materials short by name; null: not read. */ readonly missing: number | null; /** false: no product has a list. */ readonly planned: boolean | null }): MaterialSaid {
  if ((facts.missing ?? 0) > 0) return { kind: 'SHORT', count: facts.missing! }
  if (facts.codes.includes('MATERIAL')) return { kind: 'SOME' }
  return facts.planned === false && !facts.codes.some((code) => LIST_POINTS.includes(code)) ? { kind: 'NO_LIST' } : null
}
