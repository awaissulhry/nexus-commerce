import { daysFrom, plusDays } from '../../calendars/dates'
import type { BusinessDate } from '../../core/time'

/**
 * The factory's usual day for a new order: how many days it promised on its last orders, counted from the day each was confirmed. The app has
 * no such number set anywhere, so it is READ from what the factory really promised, and the window says from how many orders. The customer's
 * own orders speak first when there are enough of them; too few orders in all: no usual day, and the person picks one. Pure.
 */
export const USUAL_DAY = Object.freeze({ least: 3, most: 20 })

export interface PromisedOrder {
  readonly partyId: string
  /** The day it was confirmed (its order day). */
  readonly orderedOn: BusinessDate
  /** The first day promised for it. */
  readonly promised: BusinessDate
}

export interface UsualDay {
  readonly day: BusinessDate
  readonly days: number
  /** From how many orders. */
  readonly orders: number
  /** Whose orders: this customer's, or all of the factory's. */
  readonly of: 'CUSTOMER' | 'FACTORY'
}

const middleOf = (days: readonly number[]): number => {
  const sorted = [...days].sort((a, b) => a - b)
  const half = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[half]! : Math.round((sorted[half - 1]! + sorted[half]!) / 2)
}

/** `orders` newest first (each with a promised day; one promised before it was confirmed is no measure). */
export function usualDayOf(orders: readonly PromisedOrder[], input: { readonly partyId: string; readonly today: BusinessDate }): UsualDay | null {
  const measured = orders.map((order) => ({ partyId: order.partyId, days: daysFrom(order.orderedOn, order.promised) })).filter((order) => order.days >= 0)
  const own = measured.filter((order) => order.partyId === input.partyId)
  const of = own.length >= USUAL_DAY.least ? 'CUSTOMER' : 'FACTORY'
  const used = (of === 'CUSTOMER' ? own : measured).slice(0, USUAL_DAY.most)
  if (used.length < USUAL_DAY.least) return null
  const days = middleOf(used.map((order) => order.days))
  return { day: plusDays(input.today, days), days, orders: used.length, of }
}
