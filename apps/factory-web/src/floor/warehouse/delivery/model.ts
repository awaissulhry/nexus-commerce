import { NOT_GOOD_FAULTS, type NotGoodFault } from '@nexus/factory-domain/inventory/deliveries/came'
import { digitsOf } from '../model'
import type { DeliveryLine, DeliveryPage, TakeInBody } from './api'

/**
 * A delivery at the door, the rules without a screen: the numbers of the order stand there, the person changes only what is different, and one
 * press takes it in. Pure.
 */

export { NOT_GOOD_FAULTS, type NotGoodFault }

export interface CameLine {
  /** How many came: hides for leather, else in the order's own unit; null: the order does not say how many hides. */
  readonly count: number | null
  readonly bad: { readonly fault: NotGoodFault; readonly quantity: number } | null
  /** Leather of which the order names no number of hides: the area of all that came, as the supplier's paper says it. */
  readonly area?: number | null
}
export type Came = Readonly<Record<string, CameLine>>

const round = (value: number): number => Math.round(value * 10_000) / 10_000
/** What stands on a thing before anybody touched it: what is still open of the order. */
export const openCount = (line: DeliveryLine): number | null => (line.tracking === 'HIDE' ? line.hides : round(Number(line.open)))
export const asOrdered = (page: DeliveryPage): Came => Object.fromEntries(page.lines.map((line) => [line.id, { count: openCount(line), bad: null }]))

/** The unit a person counts a thing in: leather comes in hides. */
export const unitOf = (line: DeliveryLine): string => (line.tracking === 'HIDE' ? 'HIDE' : line.uom)
export const decimalsOf = (line: DeliveryLine): number => digitsOf(unitOf(line))

export const setCount = (came: Came, line: DeliveryLine, count: number | null): Came => {
  const now = came[line.id] ?? { count: null, bad: null }
  const next = count === null ? null : Math.max(0, round(count))
  // Not more can be bad than came.
  const bad = now.bad && next !== null && next > 0 ? { ...now.bad, quantity: Math.min(now.bad.quantity, next) } : null
  return { ...came, [line.id]: { ...now, count: next, bad } }
}
/** The order does not say how many hides, so no share of its area can be told: the paper's own area is asked. */
export const asksArea = (line: DeliveryLine): boolean => line.tracking === 'HIDE' && !(line.hides && line.hides > 0)
export const setArea = (came: Came, line: DeliveryLine, area: number | null): Came => ({ ...came, [line.id]: { ...(came[line.id] ?? { count: null, bad: null }), area: area === null ? null : Math.max(0, round(area)) } })
/** − and + go to the next whole number. */
export const stepCount = (count: number | null, by: 1 | -1): number => (count === null ? (by === 1 ? 1 : 0) : Math.max(0, by === 1 ? Math.floor(count + 1) : Math.ceil(count - 1)))
export const setBad = (came: Came, line: DeliveryLine, bad: CameLine['bad']): Came => {
  const count = came[line.id]?.count ?? null
  return { ...came, [line.id]: { ...came[line.id], count, bad: bad && count !== null && count > 0 && bad.quantity > 0 ? { fault: bad.fault, quantity: Math.min(round(bad.quantity), count) } : null } }
}

export type CameState =
  | { readonly kind: 'all' }
  /** Something is different: the button says it takes in what stands there. */
  | { readonly kind: 'different' }
  /** Why it cannot go yet. */
  | { readonly kind: 'held'; readonly why: 'hides' | 'area' | 'nothing' }

export function cameState(page: DeliveryPage, came: Came): CameState {
  const lines = page.lines.map((line) => ({ line, now: came[line.id] ?? { count: null, bad: null } }))
  if (lines.some(({ now }) => now.count === null)) return { kind: 'held', why: 'hides' }
  if (lines.every(({ now }) => now.count === 0)) return { kind: 'held', why: 'nothing' }
  if (lines.some(({ line, now }) => asksArea(line) && (now.count ?? 0) > 0 && !((now.area ?? 0) > 0))) return { kind: 'held', why: 'area' }
  const same = lines.every(({ line, now }) => now.bad === null && !asksArea(line) && now.count === openCount(line))
  return { kind: same ? 'all' : 'different' }
}

/** More than was ordered, thing by thing: what the door may not take in by itself. */
export const overOf = (page: DeliveryPage, came: Came): { readonly line: DeliveryLine; readonly over: number }[] =>
  page.lines.flatMap((line) => {
    const { count, area } = came[line.id] ?? { count: null, area: null }
    if (asksArea(line)) return (area ?? 0) > Number(line.open) ? [{ line, over: round((area ?? 0) - Number(line.open)) }] : []
    const over = round((count ?? 0) - (openCount(line) ?? 0))
    return over > 0 ? [{ line, over }] : []
  })
/** The same numbers, and of what came over only what was ordered. */
export const onlyOrdered = (page: DeliveryPage, came: Came): Came => overOf(page, came).reduce((now, { line }) => (asksArea(line) ? setArea(now, line, Number(line.open)) : setCount(now, line, openCount(line))), came)

/**
 * What goes to the office. Leather: the area the order speaks of, in the share of the hides that came, or the area on the supplier's paper
 * where the order names no number of hides; nobody measured it at the door.
 */
export function takeInBody(page: DeliveryPage, came: Came): TakeInBody {
  return {
    version: page.order.version,
    lines: page.lines.map((line) => {
      const { count, bad, area: paper } = came[line.id] ?? { count: null, bad: null, area: null }
      const many = count ?? 0
      if (line.tracking === 'HIDE') {
        if (many === 0) return { purchaseOrderLineId: line.id, came: '0' }
        const area = asksArea(line) ? (paper ?? 0) : (Number(line.open) * many) / line.hides!
        return { purchaseOrderLineId: line.id, sum: { area: area.toFixed(4), hides: Math.round(many) } }
      }
      return { purchaseOrderLineId: line.id, came: many.toFixed(4), ...(bad ? { notGood: { fault: bad.fault, quantity: bad.quantity.toFixed(4) } } : {}) }
    }),
  }
}

/** Leather is told hide by hide in the office, by its tag: at the door no hide is named bad. */
export const mayBeBad = (line: DeliveryLine): boolean => line.tracking !== 'HIDE'

/**
 * The ready answers beside the keypad, each one press: so many less than expected, or half of it. One or two less are one or two presses of
 * "−" already, so they are not here; nor what leaves nothing, or is not a whole one.
 */
export function readyCounts(line: DeliveryLine): readonly { readonly less: number | 'half'; readonly count: number }[] {
  const expected = openCount(line)
  if (expected === null) return []
  const less = ([3, 5, 10] as const).filter((by) => by < expected).map((by) => ({ less: by, count: round(expected - by) }))
  const half = expected / 2
  return half > 0 && (decimalsOf(line) > 0 || Number.isInteger(half)) && !less.some((entry) => entry.count === half) ? [...less, { less: 'half' as const, count: round(half) }] : less
}
