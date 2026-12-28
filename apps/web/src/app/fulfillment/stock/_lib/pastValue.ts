/**
 * What the stock of a past day was worth, for both pages that show such a day (Movements › As of a date, Valuation › As of a date). The
 * server gives the cost of one piece on that day and how sure it is; the page multiplies and says for how many pieces it is not sure.
 */
import { moneyWords } from '../../_lib/money'

/** `DAY`: known for that day. `TODAY`: nobody noted it, so today's cost. */
export interface PastCost { unitCostCents: number; how: 'DAY' | 'TODAY' }
/** undefined = the person may not see costs; null = no cost is known. */
export type PastCostOf = PastCost | null | undefined

export const pastCents = (units: number, cost: PastCostOf): number | null => (cost ? units * cost.unitCostCents : null)

export interface PastValue { cents: number; units: number; atToday: number; without: number }

export function pastValue(rows: ReadonlyArray<{ units: number; cost: PastCostOf }>): PastValue {
  const out: PastValue = { cents: 0, units: 0, atToday: 0, without: 0 }
  for (const r of rows) {
    out.units += r.units
    if (!r.cost) out.without += r.units
    else { out.cents += r.units * r.cost.unitCostCents; if (r.cost.how === 'TODAY') out.atToday += r.units }
  }
  return out
}

const n = (v: number) => v.toLocaleString('en-GB')
const pieces = (v: number) => `${n(v)} ${v === 1 ? 'piece' : 'pieces'}`

/** "€1,234.00"; "Not known" when no piece of the day has a cost (never €0.00). */
export const pastValueWords = (v: PastValue): string => (v.units > 0 && v.without === v.units ? 'Not known' : moneyWords(v.cents / 100))

/** What stands under the sheet: how the number was made, and what is missing in it. */
export function pastValueNote(v: PastValue, dayLabel: string): string {
  if (v.units === 0) return `No piece was on a shelf at the end of ${dayLabel}.`
  if (v.without === v.units) return 'No cost is known for these products. Type the cost in the product sheet.'
  const parts = [`Value on ${dayLabel}: pieces × the cost of one piece on that day, without VAT.`]
  if (v.atToday) parts.push(`For ${pieces(v.atToday)} of ${n(v.units)} nobody noted the cost of that day: they count at today’s cost.`)
  if (v.without) parts.push(`${pieces(v.without)} ${v.without === 1 ? 'has' : 'have'} no cost: counted, and not in the value.`)
  if (!v.atToday && !v.without) parts.push('The cost of that day is known for every piece.')
  return parts.join(' ')
}

/** The three columns of the file: the cost of one piece, where it is from, the value. */
export const pastValueFile = <R,>(day: string, units: (r: R) => number, cost: (r: R) => PastCostOf): Array<{ header: string; value: (r: R) => string | number }> => [
  { header: `Cost of one piece on ${day} (EUR)`, value: (r) => { const c = cost(r); return c ? (c.unitCostCents / 100).toFixed(2) : '' } },
  { header: 'Cost of', value: (r) => { const c = cost(r); return c ? (c.how === 'DAY' ? 'that day' : 'today') : 'not known' } },
  { header: `Value at the end of ${day} (EUR)`, value: (r) => { const cents = pastCents(units(r), cost(r)); return cents === null ? '' : (cents / 100).toFixed(2) } },
]
