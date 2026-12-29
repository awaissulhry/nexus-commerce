import { priceRefusalWords } from '@nexus/factory-domain/pricing/write-words'
import { lineSumOf } from '@nexus/factory-domain/sales/order-price/rules'
import { Dec } from '@nexus/factory-domain/tax/decimal'
import { isApiError } from '../../../../lib/api/errors'
import { isShapeSentence } from '../../../../lib/api/shape-sentence'
import { changedSince } from '../../../../lib/prices-sheet/model'
import { parsePrice } from '../../../../lib/typed-price'
import type { PriceBody, PriceLine, PriceView } from './api'

/** "Set the price", pure: the typed prices, the sum, what still holds the press, and what is sent. */

/** Who sets prices: the right to take orders, with the price right (the server asks both over the order's customer). */
export const setsPrices = (permissions: readonly string[]): boolean => permissions.includes('orders.manage') && permissions.includes('money.price')

/** What the fields hold, by line; a line nobody typed keeps the price it has. */
export type TypedPrices = Readonly<Record<string, string>>

/** A price as its field shows it: no zeros nobody typed ("620", "58,50" as typed). */
export const shownPrice = (price: string | null): string => (price === null ? '' : new Dec(price).toFixed(new Dec(price).decimalPlaces() === 0 ? 0 : Math.max(2, new Dec(price).decimalPlaces())))
export const fieldOf = (line: PriceLine, typed: TypedPrices): string => typed[line.lineId] ?? shownPrice(line.price)
/** The line's price as it stands in the window; null: none, or not a number. */
export const priceIn = (line: PriceLine, typed: TypedPrices): string | null => (typed[line.lineId] === undefined ? line.price : parsePrice(typed[line.lineId]!))

/** The most one piece can cost, as the server keeps a price: six digits before the comma. */
export const PRICE_MOST = '999999.99'
/** The price typed in this line is more than a price can be: said at its field, before the press. */
export const overMost = (line: PriceLine, typed: TypedPrices): boolean => {
  const price = priceIn(line, typed)
  return typed[line.lineId] !== undefined && price !== null && new Dec(price).greaterThan(PRICE_MOST)
}
/** Why this one field cannot be sent, said under it as it is typed: no price at all, or one too high. */
export const fieldProblem = (line: PriceLine, typed: TypedPrices): 'held.wrong' | 'held.most' | null => {
  const text = (typed[line.lineId] ?? '').trim()
  if (text !== '' && parsePrice(text) === null) return 'held.wrong'
  return overMost(line, typed) ? 'held.most' : null
}

/** The line's total as the invoice counts it: each size at its own price, until another price is typed for the whole line. */
export const lineTotal = (line: PriceLine, typed: TypedPrices): number | null => {
  const price = priceIn(line, typed)
  return price === null ? null : new Dec(lineSumOf({ price, pieces: line.pieces, bySize: changed(line, typed) ? null : line.bySize })).toNumber()
}
/** The sum of all lines; null while one has no price. */
export function sumOf(view: PriceView, typed: TypedPrices): number | null {
  let sum = new Dec(0)
  for (const line of view.lines) {
    const total = lineTotal(line, typed)
    if (total === null) return null
    sum = sum.plus(total)
  }
  return sum.toNumber()
}

/** A line gets a price of 0 now: why is asked, for it is invoiced at 0. */
export const goesFree = (view: PriceView, typed: TypedPrices): boolean => view.lines.some((line) => changed(line, typed) && new Dec(priceIn(line, typed)!).isZero())
/** The least letters a reason has (the server asks the same). */
export const REASON_MIN = 3

const changed = (line: PriceLine, typed: TypedPrices): boolean => {
  const price = priceIn(line, typed)
  return price !== null && (line.price === null || !new Dec(price).equals(line.price))
}

/** The lines whose new price can be kept as the agreed one of the year: its product and its material are known. */
export const keepable = (view: PriceView, typed: TypedPrices): readonly { readonly lineId: string; readonly price: string }[] =>
  view.lines.flatMap((line) => (line.keepable && changed(line, typed) ? [{ lineId: line.lineId, price: priceIn(line, typed)! }] : []))

/** The tick starts on when somebody of the customer can answer, and the prices are not theirs already. */
export const askStartsOn = (view: PriceView): boolean => view.open && view.heard && view.state.state !== 'AGREED' && view.state.state !== 'YES'

export interface Held {
  readonly key: string
  readonly count?: number
}
/** Why the press waits; null: it goes. */
export function heldOf(view: PriceView | null, typed: TypedPrices, ask: boolean, busy: boolean, why = ''): Held | null {
  if (busy) return { key: 'held.busy' }
  if (!view) return { key: 'held.reading' }
  if (!view.open) return { key: 'held.closed' }
  if (view.lines.some((line) => (typed[line.lineId] ?? '').trim() !== '' && parsePrice(typed[line.lineId]!) === null)) return { key: 'held.wrong' }
  if (view.lines.some((line) => overMost(line, typed))) return { key: 'held.most' }
  const missing = view.lines.filter((line) => priceIn(line, typed) === null).length
  if (missing > 0) return { key: 'held.missing', count: missing }
  if (!ask && !view.lines.some((line) => changed(line, typed))) return { key: 'held.same' }
  // Our second person said no to this very price: the customer is not asked about it.
  if (ask && view.state.second === 'NO' && !view.lines.some((line) => changed(line, typed))) return { key: 'held.saidNo' }
  if (goesFree(view, typed) && why.trim().length < REASON_MIN) return { key: 'held.free' }
  return null
}

export const bodyOf = (view: PriceView, typed: TypedPrices, ask: boolean, why = ''): PriceBody => ({
  lines: view.lines.map((line) => ({ lineId: line.lineId, version: line.version, price: priceIn(line, typed)! })),
  ask,
  ...(goesFree(view, typed) ? { freeReason: why.trim() } : {}),
})

/** A line no price was known for gets one on a confirmed order: said before the press, because that price stays. */
export const priceStays = (view: PriceView): boolean => view.kind === 'ORDER' && view.lines.some((line) => line.price === null)

/** The part "They said yes elsewhere": while the invoice waits for the customer and the prices on the page are the ones that stand. */
export const mayAgree = (view: PriceView, typed: TypedPrices): boolean => view.invoiceWaits !== null && !['TO_FOLLOW', 'YES_WAITS', 'YES_NO'].includes(view.invoiceWaits) && !view.lines.some((line) => (typed[line.lineId] ?? '').trim() !== '' && changedOrWrong(line, typed))
const changedOrWrong = (line: PriceLine, typed: TypedPrices): boolean => priceIn(line, typed) === null || changed(line, typed)

/** The goods left already: a price that stands is fixed, only a line without one takes its first. */
export const someFixed = (view: PriceView): boolean => view.open && view.lines.some((line) => !line.open)

/** Why it did not go: a key of the window's words, or the server's own reason in the reader's language. */
export interface Problem {
  readonly key?: string
  readonly words?: string
}
export function problemOf(error: unknown, locale: string): Problem {
  if (!isApiError(error)) return { key: 'problem.failed' }
  if (changedSince(error)) return { key: 'problem.changed' }
  if (error.kind === 'forbidden') return { key: 'problem.forbidden' }
  if (error.issues[0]?.raw || isShapeSentence(error.issues[0]?.message ?? error.message)) return { key: 'problem.shape' }
  if (error.kind === 'conflict' || error.kind === 'invalid') return { words: error.issues[0]?.words?.[locale === 'it' ? 'it' : 'en'] ?? priceRefusalWords(error.issues[0]?.message ?? error.message, locale) }
  return { key: 'problem.failed' }
}
