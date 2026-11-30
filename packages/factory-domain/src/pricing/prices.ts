import { Dec, type Decimal } from '../tax/decimal'
import { priceText } from './agreed'

/**
 * owr-s4-2 step 2.3 — THE PRICES COMPARE, pure: the customer's own price beside the factory's, per line, per order and over the whole
 * sheet (prototype core.js `moneyOf`, sheet.js `PRICE_FILTERS` and the KPIs, l. 41 and 232-234). ONE compare for both doors' Prices
 * reads (apps/factory-api modules/pricing/prices.ts) and for the "not equal" count of the menus (`notEqualCount`: BASE's Finance ›
 * Prices badge and the portal's Prices count call it; nobody counts twice). Every sum is a Decimal; amounts leave as decimal strings
 * (never a JavaScript number on money: 0.10 + 0.20 is 0.30).
 *
 *   a line      equal: both prices there and the same amount; not equal: both there and different; null: one is missing ("not
 *               priced yet"). diff = own − factory, per piece (the ≠ chip, "yours is higher" when above 0).
 *   an order    pieces; own and factory totals (price × pieces over the lines that have that price; null when no line has one);
 *               compared (both prices), unequal, open (the rest) and diff = Σ (own − factory) × pieces over the compared lines.
 *   the tabs    all · neq (an unequal line) · open (a line not priced yet) · eq (compared lines, none unequal, none open).
 *   the KPIs    lines not equal · lines not priced yet · lines equal · the customer's own total · the official (factory) total.
 */

export type PriceEqual = 'EQUAL' | 'NOT_EQUAL'
export type PricesTab = 'all' | 'neq' | 'open' | 'eq'
export const PRICES_TABS: readonly PricesTab[] = Object.freeze(['all', 'neq', 'open', 'eq'])

/** One line as the compare reads it: its pieces, the customer's own unit price and the factory's (decimal strings or null). */
export interface CompareLine {
  readonly pieces: number
  readonly own: string | null
  readonly factory: string | null
}

const dec = (value: string): Decimal => new Dec(value)
const text = (value: Decimal): string => priceText(value)

/** A line's compare: equal or not (null when a price is missing), the difference per piece, and both line totals. */
export function compareLine(line: CompareLine): { readonly equal: PriceEqual | null; readonly diff: string | null; readonly ownTotal: string | null; readonly factoryTotal: string | null } {
  const ownTotal = line.own === null ? null : text(dec(line.own).times(line.pieces))
  const factoryTotal = line.factory === null ? null : text(dec(line.factory).times(line.pieces))
  if (line.own === null || line.factory === null) return { equal: null, diff: null, ownTotal, factoryTotal }
  const diff = dec(line.own).minus(dec(line.factory))
  return { equal: diff.isZero() ? 'EQUAL' : 'NOT_EQUAL', diff: text(diff), ownTotal, factoryTotal }
}

export interface OrderTotals {
  readonly pieces: number
  readonly own: string | null
  readonly factory: string | null
  readonly compared: number
  readonly unequal: number
  readonly open: number
  readonly diff: string
}

/** An order's totals (see the module's head). */
export function orderTotals(lines: readonly CompareLine[]): OrderTotals {
  let own: Decimal | null = null
  let factory: Decimal | null = null
  let diff: Decimal = new Dec(0)
  let compared = 0
  let unequal = 0
  for (const line of lines) {
    if (line.own !== null) own = (own ?? new Dec(0)).plus(dec(line.own).times(line.pieces))
    if (line.factory !== null) factory = (factory ?? new Dec(0)).plus(dec(line.factory).times(line.pieces))
    if (line.own !== null && line.factory !== null) {
      compared++
      const each = dec(line.own).minus(dec(line.factory))
      if (!each.isZero()) unequal++
      diff = diff.plus(each.times(line.pieces))
    }
  }
  return {
    pieces: lines.reduce((total, line) => total + line.pieces, 0),
    own: own === null ? null : text(own),
    factory: factory === null ? null : text(factory),
    compared,
    unequal,
    open: lines.length - compared,
    diff: text(diff),
  }
}

/** Is the order in this tab (prototype PRICE_FILTERS). */
export function inTab(totals: Pick<OrderTotals, 'compared' | 'unequal' | 'open'>, tab: PricesTab): boolean {
  switch (tab) {
    case 'all':
      return true
    case 'neq':
      return totals.unequal > 0
    case 'open':
      return totals.open > 0
    case 'eq':
      return totals.compared > 0 && totals.unequal === 0 && totals.open === 0
  }
}

/** How many orders each tab holds. */
export function tabCounts(orders: readonly Pick<OrderTotals, 'compared' | 'unequal' | 'open'>[]): Record<PricesTab, number> {
  return { all: orders.length, neq: orders.filter((order) => inTab(order, 'neq')).length, open: orders.filter((order) => inTab(order, 'open')).length, eq: orders.filter((order) => inTab(order, 'eq')).length }
}

/** The sheet's KPIs over every order (prototype sheet.js 232-234): lines, and the two totals as decimal strings. */
export function priceKpis(orders: readonly OrderTotals[]): { readonly notEqual: number; readonly notPriced: number; readonly equal: number; readonly ownTotal: string; readonly officialTotal: string } {
  let own: Decimal = new Dec(0)
  let official: Decimal = new Dec(0)
  for (const order of orders) {
    if (order.own !== null) own = own.plus(dec(order.own))
    if (order.factory !== null) official = official.plus(dec(order.factory))
  }
  return {
    notEqual: orders.reduce((total, order) => total + order.unequal, 0),
    notPriced: orders.reduce((total, order) => total + order.open, 0),
    equal: orders.reduce((total, order) => total + order.compared - order.unequal, 0),
    ownTotal: text(own),
    officialTotal: text(official),
  }
}

/** The lines whose own price is not the factory's (the red count): the same compare as the reads. */
export const unequalLines = (lines: readonly CompareLine[]): number => lines.filter((line) => compareLine(line).equal === 'NOT_EQUAL').length

/** A search text matches an order (its number, subject, customer, or a line's product or material), case and accents aside. */
export function matchesSearch(q: string | null | undefined, words: readonly (string | null | undefined)[]): boolean {
  const needle = fold(q ?? '')
  if (needle === '') return true
  return words.some((word) => word !== null && word !== undefined && fold(word).includes(needle))
}

const fold = (value: string): string =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
