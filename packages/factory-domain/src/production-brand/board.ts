import type { BrandStage } from './stages'
import { BRAND_STAGES } from './stages'
import { shares, type ProductionShareLevel } from './levels'

/**
 * N20 (owner round 2026-12-17, session 6): My production as a board, for the customer — where the pieces of ITS OWN orders are. Pure.
 *
 *   from + Progress on   the factory's fixed departments (`always`: a lane each, with a card or without), any other department that holds
 *                        pieces of its orders now where its own routes put it, then Ready to ship; a card = one order in one department
 *                        with its pieces there (one order may be in three lanes)
 *   at Status            the five plain stages (always all five); a card = one order in its stage, without a count
 *
 * The wall: everything here is made from the customer's own orders and baskets, which the caller read. The fixed departments are the
 * same six for every customer, so an empty lane of theirs tells nothing; any OTHER lane exists only because a card is in it, so no
 * department that only another customer uses is ever named. The result holds no basket, code, place
 * in a queue or time: an order's id, a lane's key and pieces. `departmentId` is for the caller to find the department's look: it never
 * leaves the API.
 */

/** One of the customer's orders in production, in the order its own list shows them (urgent first). */
export interface BoardOrder {
  readonly id: string
  readonly stage: BrandStage | null
  /** Pieces on its goods lines. */
  readonly pieces: number
  /** Pieces that left already (a partly shipped order): they are no longer in Ready to ship. */
  readonly shipped: number
}

/** One basket of these orders: the department it is at, or ready to ship; `route`: its departments in order. */
export interface BoardBasket {
  readonly orderId: string
  readonly departmentId: string | null
  readonly ready: boolean
  readonly route: readonly string[]
  readonly pieces: number
}

/** What the factory knows of a basket, for the customer. */
export interface BasketStand {
  /** Every step is behind it. */
  readonly ready: boolean
  /** Its check is signed and the release still waits. */
  readonly waitsRelease: boolean
  /** Quality signed every check of its route; null: its route has none. */
  readonly qualityDone: boolean | null
  readonly departmentId: string | null
  readonly route: readonly string[]
  /** It went back once: the farthest it ever was; `released`: quality had let it go. Null: it never went back. */
  readonly farthest: { readonly ready: boolean; readonly departmentId: string | null; readonly released: boolean } | null
}

/**
 * Where a basket stands for the customer: THE one answer of its board, its order's page, its list and its links. Its picture never walks
 * back: a basket that goes back to be mended stays at the farthest place it reached until it is there again (the office and the floor see
 * where it is). "Ready to send" is what quality let go; one that only went past its last step (moved by hand, a check that waits) stands in
 * the last department of its way. Work that is stopped stands where it stood.
 */
export function placeForCustomer(basket: BasketStand): { readonly ready: boolean; readonly departmentId: string | null } {
  const at = basket.farthest ?? basket
  if (!at.ready) return { ready: false, departmentId: at.departmentId }
  if (basket.farthest?.released || (!basket.waitsRelease && basket.qualityDone !== false && basket.ready)) return { ready: true, departmentId: null }
  return { ready: false, departmentId: basket.route.at(-1) ?? null }
}

/** The most pieces that were let go at one time: a release taken back takes nothing off what was there before (`quantity` below 0). */
export function mostAtOnce(changes: readonly { readonly at: number; readonly quantity: number }[]): number {
  let now = 0
  let most = 0
  for (const change of [...changes].sort((a, b) => a.at - b.at || b.quantity - a.quantity)) {
    now += change.quantity
    most = Math.max(most, now)
  }
  return most
}

export interface BoardCard {
  readonly orderId: string
  /** Its pieces in this lane; null: the level shares no count. */
  readonly pieces: number | null
}

export interface BoardLane {
  /** `d1` … `dn` in the board's order, `READY`, or a stage's code: never a department's number or id. */
  readonly key: string
  readonly stage: BrandStage | null
  readonly departmentId: string | null
  readonly cards: readonly BoardCard[]
}

export interface BrandBoard {
  readonly lanes: readonly BoardLane[]
  /** The orders in no lane: not started yet, or in work with no basket of their own to show. */
  readonly unplaced: readonly string[]
}

/**
 * The departments of many routes in one order: each route's own order is kept where it can be. A department no route named before goes
 * in front of the next one of its route that is already there ("Design" before "Pattern"), else at the end.
 */
export function laneOrderOf(routes: readonly (readonly string[])[]): string[] {
  const out: string[] = []
  for (const route of routes) {
    route.forEach((id, index) => {
      if (out.includes(id)) return
      const next = route.slice(index + 1).find((later) => out.includes(later))
      if (next === undefined) out.push(id)
      else out.splice(out.indexOf(next), 0, id)
    })
  }
  return out
}

/**
 * The customer's board at its share level (see the file's head). Orders keep their order inside each lane. `always`: the departments drawn
 * with or without a card, in their order, and Ready to ship with them; none given: only the lanes with a card.
 */
export function brandBoardOf(input: { readonly level: ProductionShareLevel; readonly orders: readonly BoardOrder[]; readonly baskets: readonly BoardBasket[]; readonly always?: readonly string[] }): BrandBoard {
  const { level, orders, baskets, always = [] } = input
  if (!shares(level, 'progress')) {
    return {
      lanes: BRAND_STAGES.map((stage) => ({ key: stage, stage, departmentId: null, cards: orders.filter((order) => order.stage === stage).map((order) => ({ orderId: order.id, pieces: null })) })),
      unplaced: orders.filter((order) => order.stage === null).map((order) => order.id),
    }
  }

  const own = new Map<string, BoardBasket[]>(orders.map((order) => [order.id, []]))
  for (const basket of baskets) own.get(basket.orderId)?.push(basket)
  const sum = (rows: readonly BoardBasket[]): number => rows.reduce((total, row) => total + row.pieces, 0)
  // Baskets may carry parts of the same garments (sleeves, bodies): a lane never says more pieces than the order has.
  const cardsOf = (piecesIn: (order: BoardOrder, rows: readonly BoardBasket[]) => number): BoardCard[] =>
    orders.flatMap((order) => {
      const pieces = Math.min(order.pieces, piecesIn(order, own.get(order.id) ?? []))
      return pieces > 0 ? [{ orderId: order.id, pieces }] : []
    })

  const departments = laneOrderOf([always, ...orders.flatMap((order) => (own.get(order.id) ?? []).map((basket) => basket.route))])
  const used = [...departments, ...new Set(orders.flatMap((order) => (own.get(order.id) ?? []).flatMap((basket) => (basket.departmentId !== null && !departments.includes(basket.departmentId) ? [basket.departmentId] : []))))]
  const lanes = used
    .map((departmentId) => ({ departmentId, cards: cardsOf((_, rows) => sum(rows.filter((row) => !row.ready && row.departmentId === departmentId))) }))
    .filter((lane) => lane.cards.length > 0 || always.includes(lane.departmentId))
    .map((lane, index): BoardLane => ({ key: `d${index + 1}`, stage: null, ...lane }))
  // Ready to ship: the ready baskets; an order made without baskets stands here once every piece of it is ready.
  const ready = cardsOf((order, rows) => (rows.length > 0 ? Math.min(order.pieces, sum(rows.filter((row) => row.ready))) : order.stage === 'READY' ? order.pieces : 0) - order.shipped)
  if (ready.length > 0 || always.length > 0) lanes.push({ key: 'READY', stage: 'READY', departmentId: null, cards: ready })
  const placed = new Set(lanes.flatMap((lane) => lane.cards.map((card) => card.orderId)))
  return { lanes, unplaced: orders.filter((order) => !placed.has(order.id)).map((order) => order.id) }
}
