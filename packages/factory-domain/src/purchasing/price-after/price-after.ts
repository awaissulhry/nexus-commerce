import { decimalOf, type ItemUnits, type Uom } from '../../product/units/units'
import { baseQuantityOf } from '../orders'

/**
 * A PRICE THAT COMES AFTER THE GOODS. Goods are in stock and nobody knows yet what they cost: they came without an order, or on an order that went
 * "price as agreed" (its line holds 0). Until the price is written they are counted and not valued: "no cost yet", never 0. Then:
 *
 *   NO_ORDER   the price writes the order afterwards: a real purchase order of what is here, received at once, nobody is told. So the supplier's
 *              invoice finds it like every other one, and there is no second place where a purchase price stands
 *   NO_PRICE   the order is there: its line takes the price, once
 *
 * Both wait the seconds of the Undo. A written price stays: what the invoice asks more or less is the invoice's difference. Pure.
 */

export const PRICE_AFTER_WHY = ['NO_ORDER', 'NO_PRICE'] as const
export type PriceAfterWhy = (typeof PRICE_AFTER_WHY)[number]

/** How an order goes that is written for goods that are here: nothing leaves the app, and nobody placed it by phone either. */
export const GOODS_ARE_HERE = 'HERE'
/** Kept on the order's row of the send, as the reason of "sent outside the app" and of every stop a delivery that is here has overtaken. */
export const GOODS_ARE_HERE_REASON = 'The goods are here already: the order was written afterwards.'

/** What the ledger says of such goods for now: nothing, or the usual cost of the material until the price is known. */
export const PRICE_AFTER_VALUES = ['NONE', 'USUAL'] as const
export type PriceAfterValue = (typeof PRICE_AFTER_VALUES)[number]

/** An order line's price is known: 0 is how "price as agreed" is kept, so it is no price. */
export const priceIsKnown = (unitPrice: { toString(): string } | null | undefined): boolean => unitPrice !== null && unitPrice !== undefined && decimalOf(unitPrice.toString()).gt(0)

/**
 * The unit the price is asked in: the unit the goods were written down in, when the order's own sum of it gives exactly what came; else the
 * material's base unit (a roll measured on arrival, a hide's own area). The order then asks to the last decimal what is here.
 */
export function pricedAs(line: { readonly quantity: string; readonly uom: Uom; readonly baseQuantity: string }, item: ItemUnits): { readonly quantity: string; readonly uom: Uom } {
  const base = baseQuantityOf(line.quantity, line.uom, item)
  return base !== null && decimalOf(base).eq(decimalOf(line.baseQuantity)) ? { quantity: line.quantity, uom: line.uom } : { quantity: line.baseQuantity, uom: item.baseUom }
}

/** A line of the supplier's invoice, as it is printed. */
export interface InvoicedLine {
  readonly id: string
  readonly itemCode: string | null
  readonly description: string
  readonly quantity: string | null
}
/** A thing that is here, with every name we and the supplier have for it. */
export interface GoodsLine {
  readonly id: string
  readonly names: readonly (string | null)[]
  readonly quantity: string
}

const tidy = (value: string): string => value.toLowerCase().replace(/\s+/g, ' ').trim()

/**
 * Which line of the invoice is which thing, by the thing's id: the invoice names the thing by our code or name, or by the supplier's own number, and no
 * other line of it does, and no other thing is named by that line. One line and one thing left, of the same quantity, are each other. Anything less
 * sure is left to a person.
 */
export function pairedLines(invoiced: readonly InvoicedLine[], goods: readonly GoodsLine[]): ReadonlyMap<string, string> {
  const named = (line: InvoicedLine, thing: GoodsLine): boolean => {
    const text = tidy(`${line.itemCode ?? ''} ${line.description}`)
    return thing.names.some((name) => name !== null && tidy(name).length >= 3 && text.includes(tidy(name)))
  }
  const pairs = new Map<string, string>()
  for (const thing of goods) {
    const lines = invoiced.filter((line) => named(line, thing))
    if (lines.length === 1 && goods.filter((other) => named(lines[0]!, other)).length === 1) pairs.set(thing.id, lines[0]!.id)
  }
  const thing = goods.filter((entry) => !pairs.has(entry.id))
  const line = invoiced.filter((entry) => ![...pairs.values()].includes(entry.id))
  if (thing.length === 1 && line.length === 1 && line[0]!.quantity !== null && decimalOf(line[0]!.quantity).eq(decimalOf(thing[0]!.quantity))) pairs.set(thing[0]!.id, line[0]!.id)
  return pairs
}
