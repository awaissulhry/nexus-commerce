import { Decimal } from 'decimal.js'
import type { ItemPlanningPatch, ItemPlanningValues } from './items'

/**
 * "YOU WANT 20 ALWAYS": one number on a material at a site, over the item planning rules (./items). With fewer than that left (stock that
 * may be used, plus what is on order, less what is kept for orders) the app asks to buy, up to a second number that the first one fills in.
 *
 *   it is the rule MIN_MAX   the number is its minimum, "up to" its maximum. What the orders need is worked out beside it, as ever
 *   a REORDER_POINT rule     somebody set one by hand (order a lot when the stock falls to a point): the number is that point, and changing it
 *                            keeps the lot
 *   no number                the material is bought for the orders only
 *
 * Quantities are texts in the material's base unit. Pure.
 */
export interface Always {
  readonly always: string
  /** Buy up to this many; null: by lots (a rule somebody set by hand). */
  readonly upTo: string | null
}

const DECIMAL = /^\d{1,14}(\.\d{1,4})?$/
const plain = (value: Decimal): string => value.toFixed(4).replace(/\.?0+$/, '')

/** The number of a rule; null: there is none. */
export function alwaysOf(values: Pick<ItemPlanningValues, 'method' | 'reorderPoint' | 'minStock' | 'maxStock'> | null): Always | null {
  if (values?.method === 'MIN_MAX' && values.minStock !== null) return { always: plain(new Decimal(values.minStock)), upTo: values.maxStock === null ? null : plain(new Decimal(values.maxStock)) }
  if (values?.method === 'REORDER_POINT' && values.reorderPoint !== null) return { always: plain(new Decimal(values.reorderPoint)), upTo: null }
  return null
}

/** "Up to", filled in from the number: twice as many. */
export const usualUpTo = (always: string): string => (DECIMAL.test(always.trim()) ? plain(new Decimal(always.trim()).times(2)) : '')

/** What is wrong with the two numbers; null: nothing. */
export function alwaysProblem(input: { readonly always: string; readonly upTo: string | null }): 'NUMBER' | 'UP_TO' | null {
  if (!DECIMAL.test(input.always.trim()) || new Decimal(input.always.trim()).lte(0)) return 'NUMBER'
  if (input.upTo === null) return null
  return DECIMAL.test(input.upTo.trim()) && new Decimal(input.upTo.trim()).gt(input.always.trim()) ? null : 'UP_TO'
}

/** The change of the rule: a number (and up to how many), or null for none. */
export function alwaysPatch(current: Pick<ItemPlanningValues, 'method'> | null, next: { readonly always: string; readonly upTo: string | null } | null): ItemPlanningPatch {
  if (next === null) return { method: 'ORDERS' }
  const always = plain(new Decimal(next.always.trim()))
  if (current?.method === 'REORDER_POINT' && next.upTo === null) return { reorderPoint: always }
  return { method: 'MIN_MAX', minStock: always, maxStock: plain(new Decimal((next.upTo ?? usualUpTo(always)).trim())) }
}
