import { inWords, type Issue } from '../../core/errors'
import { baseFactor, convertibleUnits, dimensionOf, QUANTITY_SCALE, toBase, type ItemUnits, type Uom } from '../../product/units/units'
import { parseDecimal, type DecimalInput } from '../../tax/decimal'
import { quantityText } from './moves'
import { unitList, unitShort, withUnit } from '../../product/units/words'

/**
 * A move's quantity in its item's base unit (plan A1 §2.1 "Quantities"; SCM-183, SCM-184), pure, with the product
 * module's units (factory-domain product/units):
 *
 *   the base unit itself       the base quantity is the quantity;
 *   a unit of the item's own   HIDE, SIDE, ROLL, CONE, BOX, SET (the ITEM dimension): its size is the item's average
 *   size                       (1 HIDE ≈ 52.5 ft²), never what this hide or roll measures, so the caller gives the base
 *                              quantity (the measured area, the roll's metres);
 *   any other unit the item    a unit of the base unit's fixed dimension (m² for an item counted in ft²: the exact
 *   converts                   ratio) or its purchase or consumption unit (metres of a fabric counted in m²: its
 *                              width): the base quantity is computed, rounded half up to four decimals; one the caller
 *                              gives must be that same quantity;
 *   a unit it cannot convert   refused, naming the units it converts.
 */

export type BaseQuantity = { readonly baseQuantity: string; readonly problem?: undefined } | { readonly baseQuantity?: undefined; readonly problem: Issue }

const ROUND = { scale: QUANTITY_SCALE, rounding: 'HALF_UP' } as const

export function baseQuantityOf(move: { readonly quantity: DecimalInput; readonly uom: Uom; readonly baseQuantity?: DecimalInput | null | undefined }, item: ItemUnits): BaseQuantity {
  const given = move.baseQuantity ?? null
  if (move.uom === item.baseUom) return { baseQuantity: String(given ?? move.quantity) }
  if (dimensionOf(move.uom) === 'ITEM') {
    if (given === null) {
      return { problem: { path: 'baseQuantity', ...inWords(`A ${unitShort(move.uom, 'en', '1')} has its own size: give the quantity in the item's base unit ${unitShort(item.baseUom, 'en')} too (what it measures).`, `1 ${unitShort(move.uom, 'it', '1')} ha una sua misura: scrivi anche la quantità in ${unitShort(item.baseUom, 'it')}, l’unità dell’articolo (quanto misura).`) } }
    }
    return { baseQuantity: String(given) }
  }
  if (baseFactor(move.uom, item) === null) {
    return { problem: { path: 'uom', ...inWords(`This item does not convert ${unitShort(move.uom, 'en')} to its base unit ${unitShort(item.baseUom, 'en')}; use ${unitList(convertibleUnits(item), 'en')}.`, `Questo articolo non converte ${unitShort(move.uom, 'it')} nella sua unità ${unitShort(item.baseUom, 'it')}; usa ${unitList(convertibleUnits(item), 'it')}.`) } }
  }
  const quantity = parseDecimal(move.quantity)
  // A quantity that is not a decimal: the move's own checks say so.
  if (quantity === null) return { baseQuantity: String(given ?? move.quantity) }
  const computed = quantityText(toBase(quantity, move.uom, item, ROUND))
  const sent = given === null ? null : parseDecimal(given)
  if (given !== null && (sent === null || !sent.equals(computed))) {
    return { problem: { path: 'baseQuantity', ...inWords(`${withUnit(quantityText(quantity), move.uom, 'en')} is ${withUnit(computed, item.baseUom, 'en')}; the base quantity sent (${String(given)}) does not match it.`, `${withUnit(quantityText(quantity), move.uom, 'it')} fa ${withUnit(computed, item.baseUom, 'it')}; la quantità di base scritta (${String(given)}) non torna.`) } }
  }
  return { baseQuantity: computed }
}
