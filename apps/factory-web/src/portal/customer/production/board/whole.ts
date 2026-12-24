import type { OrderLife } from '@nexus/factory-domain/sales/order-life'
import { IN_WORK } from '../../orders/sheet/in-work'
import type { ProductionBoard, ProductionRow } from '../api'

/**
 * The board "Where it is" holds exactly the orders the tab "In work" counts, so their numbers are one number. The factory's answer knows only
 * the orders it confirmed and follows; an order that was sent and not confirmed yet is counted by the tab and would stand nowhere.
 *
 *   sent      sent, not confirmed: a lane of its own, first (none: no lane)
 *   the rest  in work and not in the answer: with the orders not started yet
 *   not here  in the answer, but the tab does not count it (the most of it left, it is there): its own tab has it
 */

/** An order as the page's tabs count it. */
export interface CountedOrder {
  readonly id: string
  readonly life: OrderLife
  /** Its name in the reader's language ("Your order 14"). */
  readonly name: string
  readonly pieces: number
  /** The day it was sent or ordered; null: not known. */
  readonly day: string | null
  readonly href: string | null
  /** The factory answers it with a quote; ASKS: this person's yes or no is waited for. Left out: it only reads the order. */
  readonly quote?: 'ASKS' | 'STANDS' | null
  readonly picture: { readonly source: 'customerOrder' | 'customerRequest'; readonly id: string } | null
}

export interface WholeBoard {
  readonly board: ProductionBoard
  /** The ids of the lane "Sent". */
  readonly sent: ReadonlySet<string>
  /** The orders the factory's answer does not have, by id: where they open, their picture, their day. */
  readonly others: ReadonlyMap<string, CountedOrder>
}

/** `all`: the page has read every order (of its search); else one it does not know stays as the factory says it. */
export function wholeBoard(board: ProductionBoard, orders: readonly CountedOrder[], all = true): WholeBoard {
  const lifeOf = new Map(orders.map((order) => [order.id, order.life]))
  const items = board.items.filter((row) => (lifeOf.has(row.id) ? IN_WORK.includes(lifeOf.get(row.id)!) : !all))
  const known = new Set(board.items.map((row) => row.id))
  const missing = orders.filter((order) => IN_WORK.includes(order.life) && !known.has(order.id))
  return {
    board: { ...board, items: [...missing.map(rowOf), ...items], unplaced: [...missing.map((order) => order.id), ...board.unplaced] },
    sent: new Set(missing.filter((order) => order.life === 'SENT').map((order) => order.id)),
    others: new Map(missing.map((order) => [order.id, order])),
  }
}

/** Nothing of the factory's is said of an order it does not follow yet. */
const rowOf = (order: CountedOrder): ProductionRow => ({
  id: order.id,
  customerRef: null,
  number: null,
  yourNumber: { seq: 0, words: { it: order.name, en: order.name } },
  orderedOn: order.day ?? '',
  styles: [],
  pieces: order.pieces,
  promiseDate: null,
  originalPromiseDate: null,
  promiseMoved: false,
  stage: null,
  health: null,
  waiting: { code: 'US', words: { it: '', en: '' }, since: null },
  marks: { onHold: false, paused: false, partlyShipped: false, changePending: false, words: [] },
  urgency: null,
  next: null,
  count: null,
})
