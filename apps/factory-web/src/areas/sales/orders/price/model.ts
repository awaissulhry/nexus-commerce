import { Dec } from '@nexus/factory-domain/tax/decimal'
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

export const lineTotal = (line: PriceLine, typed: TypedPrices): number | null => {
  const price = priceIn(line, typed)
  return price === null ? null : new Dec(price).times(line.pieces).toNumber()
}
/** The sum of all lines; null while one has no price. */
export function sumOf(view: PriceView, typed: TypedPrices): number | null {
  let sum = new Dec(0)
  for (const line of view.lines) {
    const price = priceIn(line, typed)
    if (price === null) return null
    sum = sum.plus(new Dec(price).times(line.pieces))
  }
  return sum.toNumber()
}

const changed = (line: PriceLine, typed: TypedPrices): boolean => {
  const price = priceIn(line, typed)
  return price !== null && (line.price === null || !new Dec(price).equals(line.price))
}

/** The lines whose new price can be kept as the agreed one of the year: its product and its material are known. */
export const keepable = (view: PriceView, typed: TypedPrices): readonly { readonly lineId: string; readonly price: string }[] =>
  view.lines.flatMap((line) => (line.keepable && changed(line, typed) ? [{ lineId: line.lineId, price: priceIn(line, typed)! }] : []))

/** The tick starts on when somebody of the customer can answer, and the prices are not theirs already. */
export const askStartsOn = (view: PriceView): boolean => view.heard && view.state.state !== 'AGREED' && view.state.state !== 'YES'

export interface Held {
  readonly key: string
  readonly count?: number
}
/** Why the press waits; null: it goes. */
export function heldOf(view: PriceView | null, typed: TypedPrices, ask: boolean, busy: boolean): Held | null {
  if (busy) return { key: 'held.busy' }
  if (!view) return { key: 'held.reading' }
  if (!view.open) return { key: 'held.closed' }
  if (view.lines.some((line) => (typed[line.lineId] ?? '').trim() !== '' && parsePrice(typed[line.lineId]!) === null)) return { key: 'held.wrong' }
  const missing = view.lines.filter((line) => priceIn(line, typed) === null).length
  if (missing > 0) return { key: 'held.missing', count: missing }
  if (!ask && !view.lines.some((line) => changed(line, typed))) return { key: 'held.same' }
  return null
}

export const bodyOf = (view: PriceView, typed: TypedPrices, ask: boolean): PriceBody => ({
  lines: view.lines.map((line) => ({ lineId: line.lineId, version: line.version, price: priceIn(line, typed)! })),
  ask,
})

/** A line no price was known for gets one on a confirmed order: said before the press, because that price stays. */
export const priceStays = (view: PriceView): boolean => view.kind === 'ORDER' && view.lines.some((line) => line.price === null)
