import type { Order, OrderLine } from '../api'

/** One day an order is promised for, and what comes on it. */
export interface PromiseDay {
  /** null: no day is promised for these. */
  readonly day: string | null
  readonly pieces: number
}

type Promised = { readonly promiseDate: string | null; readonly lines: readonly Pick<OrderLine, 'id' | 'kind' | 'takenOut' | 'quantity' | 'promiseDate'>[] }

/** The lines a day is promised for: goods that are still on the order. */
export const promisedLines = <Line extends Promised['lines'][number]>(order: { readonly lines: readonly Line[] }): Line[] => order.lines.filter((line) => line.kind !== 'FEE' && line.takenOut !== true)

/** The day of a line that comes on another day than its order; null: it comes with the order. */
export const ownDayOf = (order: Pick<Order, 'promiseDate'>, line: Pick<OrderLine, 'promiseDate'>): string | null => (line.promiseDate !== null && line.promiseDate !== order.promiseDate ? line.promiseDate : null)

/** The deliveries as promised, the first one first: one day for the whole order, or each day with its pieces (what has no day stands last). */
export function promiseDaysOf(order: Promised): PromiseDay[] {
  const pieces = new Map<string | null, number>()
  for (const line of promisedLines(order)) {
    const day = line.promiseDate ?? order.promiseDate
    pieces.set(day, (pieces.get(day) ?? 0) + line.quantity)
  }
  return [...pieces].map(([day, count]) => ({ day, pieces: count })).sort((a, b) => (a.day === b.day ? 0 : a.day === null ? 1 : b.day === null ? -1 : a.day < b.day ? -1 : 1))
}

/** The lines ticked when the window opens: the one it was opened on, else those that come with the order (a line with its own day keeps it). */
export const tickedAtFirst = (order: Promised, asked: readonly string[] | null): string[] =>
  asked && asked.length > 0 ? [...asked] : promisedLines(order).filter((line) => ownDayOf(order, line) === null).map((line) => line.id)

/** Whether the ticked lines are "the order": all that come with it, so its own day moves and theirs with it. */
export function isWholeOrder(order: Promised, ticked: readonly string[]): boolean {
  const lines = promisedLines(order)
  const withIt = lines.filter((line) => line.promiseDate === null)
  return withIt.length > 0 && ticked.length === withIt.length && withIt.every((line) => ticked.includes(line.id))
}

/** Every ticked line has this day already: nothing changes. */
export const sameDayFor = (order: Promised, ticked: readonly string[], day: string): boolean => {
  const lines = promisedLines(order).filter((line) => ticked.includes(line.id))
  return lines.length > 0 && lines.every((line) => (line.promiseDate ?? order.promiseDate) === day)
}
