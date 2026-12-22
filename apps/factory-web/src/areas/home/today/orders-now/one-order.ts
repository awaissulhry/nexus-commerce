import type { PriceWaiting } from '../../../sales/orders/price/api'
import type { TodayItem } from '../model'
import type { PrintNeedRow } from '../print-needs/api'
import type { Need } from './model'

/**
 * "Needs you": ONE row for one order. Several lists tell what waits on the same order (its next act, its price, what it lacks before the print,
 * a question somebody asked about it, each basket with a problem): the row shows its next step, and says how many more points wait on it. They
 * open in place, so nothing is lost and nothing is read twice; the number of the card is the number of rows. Pure.
 */
export type Point =
  | { readonly of: 'need'; readonly key: string; readonly order: string | null; readonly need: Need }
  | { readonly of: 'price'; readonly key: string; readonly order: string | null; readonly price: PriceWaiting }
  | { readonly of: 'lack'; readonly key: string; readonly order: string | null; readonly lack: PrintNeedRow }
  | { readonly of: 'item'; readonly key: string; readonly order: string | null; readonly item: TodayItem }

export interface OrderRow {
  readonly key: string
  readonly first: Point
  /** What comes after it, once the first point is solved: the print of the orders it holds back. */
  readonly then: readonly Need[]
  readonly more: readonly Point[]
}

/** The orders the reader's sheet names, by their number: a row that only says the number still finds its order. */
export type OrderNumbers = ReadonlyMap<string, string>
export const orderKey = (kind: 'ORDER' | 'REQUEST', id: string): string => `${kind}:${id}`

/** The order a row of the queue is about: its record, else the ONE known number it says (an approval of "SO-1 · revision 1"). */
export function orderOfItem(item: Pick<TodayItem, 'record' | 'words'>, numbers: OrderNumbers): string | null {
  if (item.record.type === 'SalesOrder') return orderKey('ORDER', item.record.id)
  if (item.record.type === 'PortalOrderRequest') return orderKey('REQUEST', item.record.id)
  const said = [...item.record.label.split(' · '), ...Object.values(item.words.sentence.params).filter((value): value is string => typeof value === 'string')]
  const found = new Set(said.flatMap((text) => numbers.get(text.trim()) ?? []))
  return found.size === 1 ? [...found][0]! : null
}

/** What waits on one order alone; a thing several orders wait for is a row of its own. */
export const orderOfLack = (row: Pick<PrintNeedRow, 'orders' | 'count'>): string | null => (row.count === 1 && row.orders.length === 1 ? orderKey('ORDER', row.orders[0]!.id) : null)
export const orderOfNeed = (need: Need): string | null => (need.row ? orderKey(need.row.kind === 'ORDER' ? 'ORDER' : 'REQUEST', need.row.id) : need.basket?.salesOrderId ? orderKey('ORDER', need.basket.salesOrderId) : null)

/** Every point in the order the lists stand on Today. A sent order that is confirmed here is not asked a second time as "waits for your decision". */
export function pointsOf(lists: { readonly prices: readonly PriceWaiting[]; readonly lacks: readonly PrintNeedRow[]; readonly needs: readonly Need[]; readonly needKey: (need: Need) => string; readonly items: readonly TodayItem[]; readonly numbers: OrderNumbers }): Point[] {
  const confirmed = new Set(lists.needs.filter((need) => need.kind === 'confirm').map(orderOfNeed))
  return [
    ...lists.prices.map((price): Point => ({ of: 'price', key: `price:${price.kind}:${price.recordId}`, order: orderKey(price.kind === 'ORDER' ? 'ORDER' : 'REQUEST', price.recordId), price })),
    ...lists.lacks.map((lack): Point => ({ of: 'lack', key: `lack:${lack.kind}:${lack.on.id}${lack.maySolve ? '' : ':told'}`, order: orderOfLack(lack), lack })),
    ...lists.needs.map((need): Point => ({ of: 'need', key: lists.needKey(need), order: orderOfNeed(need), need })),
    ...lists.items.flatMap((item): Point[] => {
      const order = orderOfItem(item, lists.numbers)
      return item.kind === 'PORTAL_ORDER_REQUEST' && confirmed.has(order) ? [] : [{ of: 'item', key: item.key, order, item }]
    }),
  ]
}

/**
 * One row for each order, where its first point stood. It shows what can be done NOW: a thing that stops the order's print stands first, with the
 * print after it (`then`); with nothing in the way its next act (Confirm, Print …), else its first point. A thing that stops the print of several
 * orders is one row with the print of each after it. What stops a print the server says (`stopsPrint`), never this page.
 */
export function onePerOrder(points: readonly Point[]): OrderRow[] {
  const stops = points.filter((point) => point.of === 'lack' && point.lack.stopsPrint)
  const heldBy = (point: Point) => stops.filter((stop) => stop.of === 'lack' && stop.lack.orders.some((order) => orderKey('ORDER', order.id) === point.order))
  const held = new Map(points.filter((point) => point.of === 'need' && point.need.kind === 'print' && heldBy(point).length > 0).map((point) => [point, heldBy(point)] as const))
  const rows = new Map<string, Point[]>()
  for (const point of points) {
    if (held.has(point)) continue
    const at = point.order ?? point.key
    rows.set(at, [...(rows.get(at) ?? []), point])
  }
  return [...rows].map(([key, own]) => {
    const first = own.find((point) => stops.includes(point)) ?? own.find((point) => point.of === 'need') ?? own[0]!
    return { key, first, then: [...held].flatMap(([print, by]) => (by.includes(first) && print.of === 'need' ? [print.need] : [])), more: own.filter((point) => point !== first) }
  })
}
