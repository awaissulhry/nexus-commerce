import { pricedRatioOf, unitCostPerBase, type Brought } from '../../inventory/receipts/rules'
import { decimalOf, type ItemUnits, type Uom } from '../../product/units/units'
import { baseQuantityOf } from '../orders'

/**
 * A PRICE THAT COMES AFTER THE GOODS. Goods are in stock and nobody knows yet what they cost: they came without an order, or on an order that went
 * "price as agreed" (its line holds 0). Until the price is written they are counted and not valued: "no cost yet", never 0 and never
 * the usual cost of the material, which nobody paid. Then:
 *
 *   NO_ORDER   the price writes the order afterwards: a real purchase order of what is here, received at once, nobody is told. So the supplier's
 *              invoice finds it like every other one, and there is no second place where a purchase price stands
 *   NO_PRICE   the order is there: its line takes the price, once
 *
 * Some goods never get a price, for no invoice comes for them: a present or a sample (GIFT), worth 0; and new goods for bad ones that were paid already
 * (REPLACEMENT): they answer a claim, and are worth what the bad ones were, for the money is spent once. "Free" is not "as agreed": nobody waits for it.
 *
 * Both wait the seconds of the Undo. A written price stays: what the invoice asks more or less is the invoice's difference. Pure.
 */

export const PRICE_AFTER_WHY = ['NO_ORDER', 'NO_PRICE'] as const
export type PriceAfterWhy = (typeof PRICE_AFTER_WHY)[number]

/** How an order goes that is written for goods that are here: nothing leaves the app, and nobody placed it by phone either. */
export const GOODS_ARE_HERE = 'HERE'
/** Kept on the order's row of the send, as the reason of "sent outside the app" and of every stop a delivery that is here has overtaken. */
export const GOODS_ARE_HERE_REASON = 'The goods are here already: the order was written afterwards.'

/** An order line's price is known: 0 is how "price as agreed" is kept, so it is no price. */
export const priceIsKnown = (unitPrice: { toString(): string } | null | undefined): boolean => unitPrice !== null && unitPrice !== undefined && decimalOf(unitPrice.toString()).gt(0)

/** Why no invoice comes for the goods of an order line. */
export const NO_INVOICE = ['GIFT', 'REPLACEMENT'] as const
export type NoInvoice = (typeof NO_INVOICE)[number]

type Text = { toString(): string }
export interface PricedLine {
  readonly uom: Uom
  readonly unitPrice: Text
  readonly quantity: Text
  readonly baseQuantity: Text
  readonly noInvoice: NoInvoice | null
  readonly worthPerBase: Text | null
}

/** Nothing about the price of this line is still to come: it has one, or no invoice comes for it. */
export const priceIsSaid = (line: Pick<PricedLine, 'unitPrice' | 'noInvoice'>): boolean => line.noInvoice !== null || priceIsKnown(line.unitPrice)

/** What a base unit of the line's goods is worth in the stock, as this delivery `brought` them (null: as they were ordered), in the material's currency; null: not known, or its price is in another currency. */
export function worthPerBaseOf(line: PricedLine, orderCurrency: string, itemCurrency: string, brought: Brought | null): string | null {
  if (line.noInvoice !== null) return line.worthPerBase === null ? null : line.worthPerBase.toString()
  if (orderCurrency !== itemCurrency || !priceIsKnown(line.unitPrice) || !decimalOf(line.baseQuantity.toString()).gt(0)) return null
  return unitCostPerBase({ unitPrice: line.unitPrice.toString(), ...pricedRatioOf(line, brought) })
}

// ---- new goods for bad ones ------------------------------------------------------------------------------------------------------------------

/** One material (and colour) of a claim that asks for new goods: what it asked for, and what came for it until now. */
export interface ClaimedGoods {
  readonly quantity: string
  /** Counted hide by hide: how many; 0: not hides. */
  readonly hides: number
  readonly replaced: string
  readonly replacedHides: number
  /** What a base unit of the bad goods was worth when it was claimed; null: nobody knows. */
  readonly worthPerBase: string | null
}

/** A delivery is seldom of the very same quantity: this much more still answers the claim. */
const MORE = '1.1'
/** And this much of it is all of it. */
const ENOUGH = '0.98'

export type Replaces =
  /** They answer the claim, at this worth. */
  | { readonly fits: true; readonly owed: string; readonly worthPerBase: string }
  /** The claim waits for goods like these, but not for these: more came than it asks, or nobody knows what the bad ones were worth. */
  | { readonly fits: false; readonly owed: string; readonly why: 'MORE' | 'NO_WORTH' }

/**
 * Whether goods that came answer a claim, and what they are worth then; null: it waits for none any more. All of its new goods together are never worth
 * more than the bad ones were: when a little more came than is owed, the same money lies in more goods.
 */
export function replaces(claimed: ClaimedGoods, came: { readonly quantity: string; readonly hides: number }): Replaces | null {
  if (allReplaced(claimed)) return null
  const owed = decimalOf(claimed.quantity).minus(decimalOf(claimed.replaced))
  if (!owed.gt(0)) return null
  const quantity = decimalOf(came.quantity)
  const said = owed.toFixed(4)
  const few = claimed.hides > 0 && came.hides > 0 ? came.hides <= claimed.hides - claimed.replacedHides : false
  if (!few && quantity.gt(owed.times(MORE))) return { fits: false, owed: said, why: 'MORE' }
  if (claimed.worthPerBase === null || !decimalOf(claimed.worthPerBase).gt(0)) return { fits: false, owed: said, why: 'NO_WORTH' }
  const worth = quantity.gt(owed) ? decimalOf(claimed.worthPerBase).times(owed).dividedBy(quantity) : decimalOf(claimed.worthPerBase)
  return { fits: true, owed: said, worthPerBase: worth.toFixed(6) }
}

/** The supplier sent all of it: as many hides, or (nearly) as much. */
export const allReplaced = (claimed: Pick<ClaimedGoods, 'quantity' | 'hides' | 'replaced' | 'replacedHides'>): boolean =>
  (claimed.hides > 0 && claimed.replacedHides >= claimed.hides) || decimalOf(claimed.replaced).gte(decimalOf(claimed.quantity).times(ENOUGH))

/**
 * A credit note for the claim, after new goods came: it pays back what was not replaced, or the bad goods too, and then the new ones are paid after all.
 * `rest`: what of the claim nothing came for, in minor units.
 */
export const paysReplacedGoods = (creditMinor: number, restMinor: number): boolean => creditMinor > Math.round(restMinor * 1.05) + 1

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
  /** Two colours of one leather have the same names: the invoice's line says which one. */
  readonly colour?: string | null
  readonly quantity: string
}

const tidy = (value: string): string => value.toLowerCase().replace(/\s+/g, ' ').trim()
/** As a word by itself: "nerofumo" does not say "nero". */
const saysWord = (text: string, word: string): boolean => new RegExp(`(?<![\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'u').test(text)

/**
 * Which line of the invoice is which thing, by the thing's id: the invoice names the thing by our code or name, or by the supplier's own number, and no
 * other line of it does, and no other thing is named by that line; of two colours of the same thing it is the one the line names. One line and one thing left, of the same quantity, are each other. Anything less
 * sure is left to a person.
 */
export function pairedLines(invoiced: readonly InvoicedLine[], goods: readonly GoodsLine[]): ReadonlyMap<string, string> {
  const named = (line: InvoicedLine, thing: GoodsLine): boolean => {
    const text = tidy(`${line.itemCode ?? ''} ${line.description}`)
    return thing.names.some((name) => name !== null && tidy(name).length >= 3 && text.includes(tidy(name)))
  }
  const meant = new Map(
    invoiced.map((line) => {
      const all = goods.filter((thing) => named(line, thing))
      const text = tidy(line.description)
      const coloured = all.filter((thing) => thing.colour && saysWord(text, tidy(thing.colour)))
      return [line.id, all.length > 1 && coloured.length === 1 ? coloured : all] as const
    }),
  )
  const pairs = new Map<string, string>()
  for (const thing of goods) {
    const lines = invoiced.filter((line) => meant.get(line.id)!.includes(thing))
    if (lines.length === 1 && meant.get(lines[0]!.id)!.length === 1) pairs.set(thing.id, lines[0]!.id)
  }
  const thing = goods.filter((entry) => !pairs.has(entry.id))
  const line = invoiced.filter((entry) => ![...pairs.values()].includes(entry.id))
  if (thing.length === 1 && line.length === 1 && line[0]!.quantity !== null && decimalOf(line[0]!.quantity).eq(decimalOf(thing[0]!.quantity))) pairs.set(thing[0]!.id, line[0]!.id)
  return pairs
}
