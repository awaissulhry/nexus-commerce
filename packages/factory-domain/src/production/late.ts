import { daysFrom } from '../calendars/dates'
import type { BusinessDate } from '../core/time'

/**
 * "Late", the ONE rule for work in the factory: the Baskets board, the Teams page, Production › Overview (and the Work orders list
 * behind it) and Today all ask it. They may still say different things of one order, because each asks it of its own piece of work (see
 * "finished"): a team whose baskets all stand at Ready to ship is done, while the order is late until it has left. The Sales pages do not
 * ask it yet: they know only the promised day, not the floor's word. Pure.
 *
 *   DAY_OVER     the promised day is over and the goods are not finished; `days` = how many days it is over
 *   FLOOR_SAYS   the day is not over yet, but the floor said "will be late" and the office has not answered; `days` = what the floor says
 *
 * The day that is over is a fact, so it goes before what the floor expects. Each page says which of the two it is.
 *
 *   the promised day   what the customer was promised for the order; work without a promised order (a sample, stock) has its own due
 *                      day only. So a new promise moves every page at once, also when a work order still carries the old day.
 *   finished           a basket: every step is done (it stands at Ready to ship); a work order: completed; an order: it has left
 */
export const LATE_WHYS = ['DAY_OVER', 'FLOOR_SAYS'] as const
export type LateWhy = (typeof LATE_WHYS)[number]

export interface Late {
  readonly why: LateWhy
  readonly days: number
}

export interface LateFacts {
  readonly finished: boolean
  readonly promised: BusinessDate | null
  readonly today: BusinessDate
  /** The days of the floor's "will be late" that nobody answered; null: none stands. */
  readonly floorDays: number | null
}

export function lateOf({ finished, promised, today, floorDays }: LateFacts): Late | null {
  if (finished) return null
  if (promised !== null && promised < today) return { why: 'DAY_OVER', days: daysFrom(promised, today) }
  return floorDays !== null && floorDays > 0 ? { why: 'FLOOR_SAYS', days: floorDays } : null
}

/** The promised day of a piece of work: the earliest promise of the orders it is for, else its own due day. */
export function promisedDayOf(orders: readonly (BusinessDate | null | undefined)[], own: BusinessDate | null): BusinessDate | null {
  const promises = orders.filter((day): day is BusinessDate => typeof day === 'string').sort()
  return promises[0] ?? own
}

/** The most days of several warnings of the floor; null: none stands. */
export const mostFloorDays = (days: readonly number[]): number | null => (days.length === 0 ? null : Math.max(...days))
