import { isDepositWait } from './my-queue'
import type { PriceWaiting } from '../../../sales/orders/price/api'
import type { TodayItem } from '../model'
import type { PrintNeedRow } from '../print-needs/api'
import type { ToInvoiceRow } from '../to-invoice/api'
import { ASKED_AGAIN, NEED_TONE, WAITS_FOR_OTHERS, type Need } from './model'

/**
 * "Needs you": ONE row for one order. Several lists tell what waits on the same order (its next act, its price, what it lacks before the print,
 * a question somebody asked about it, each basket with a problem): the row shows its next step, and says how many more points wait on it. They
 * open in place, so nothing is lost and nothing is read twice; the number of the card is the number of rows. Pure.
 */
export type Point =
  /** `urgent`: the same thing waits too long by the queue's own clock (a sent order that nobody confirms). */
  | { readonly of: 'need'; readonly key: string; readonly order: string | null; readonly need: Need; readonly urgent?: true }
  | { readonly of: 'price'; readonly key: string; readonly order: string | null; readonly price: PriceWaiting }
  | { readonly of: 'lack'; readonly key: string; readonly order: string | null; readonly lack: PrintNeedRow }
  /** Goods of it left and nobody made their invoice. */
  | { readonly of: 'invoice'; readonly key: string; readonly order: string | null; readonly invoice: ToInvoiceRow }
  | { readonly of: 'item'; readonly key: string; readonly order: string | null; readonly item: TodayItem }

export interface OrderRow {
  readonly key: string
  readonly first: Point
  /** What comes after it, once the first point is solved: the print of the orders it holds back; none while something else stops that print too. */
  readonly then: readonly Need[]
  /** The same of a point behind the button, by its key: the print stands after the LAST thing that stops it. */
  readonly thenOf: ReadonlyMap<string, readonly Need[]>
  /** A price to set, beside the next act: its button stands in the row, so it stays one press. */
  readonly price: PriceWaiting | null
  readonly more: readonly Point[]
  /** How many of `more` are red: the button says it in words. */
  readonly urgent: number
}

/** The orders the reader's sheet names, by their number: a row that only says the number still finds its order. */
export type OrderNumbers = ReadonlyMap<string, string>
export function numbersOf(rows: readonly { readonly kind: string; readonly id: string; readonly number: string | null }[]): OrderNumbers {
  const known = new Map<string, string>()
  const twice = new Set<string>()
  for (const { kind, id, number } of rows) {
    if (!number) continue
    // A number is unique inside one company only: one that two companies use finds no order.
    if (known.has(number)) twice.add(number)
    known.set(number, orderKey(kind === 'ORDER' ? 'ORDER' : 'REQUEST', id))
  }
  for (const number of twice) known.delete(number)
  return known
}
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

const NONE: ReadonlySet<string | null> = new Set()
/** The customer asked something of the order: it is answered before anything else is done with it. */
const ASKED = 'ORDER_CHANGE_REQUEST'

/**
 * Every point in the order the lists stand on Today. A sent order that is confirmed here is not asked a second time as "waits for your decision":
 * the Confirm takes over how urgent it is; so does an order that changed after its yes was asked, whose row says who must do what. Where a person was hurt (`first`) stands before every order. A wish of the customer that the reader has in their queue is not said a second time as what stops the print.
 */
export function pointsOf(lists: { readonly invoices?: readonly ToInvoiceRow[]; readonly prices: readonly PriceWaiting[]; readonly lacks: readonly PrintNeedRow[]; readonly needs: readonly Need[]; readonly needKey: (need: Need) => string; readonly items: readonly TodayItem[]; readonly first?: ReadonlySet<string>; readonly numbers: OrderNumbers }): Point[] {
  const confirmed = new Set(lists.needs.filter((need) => need.kind === 'confirm').map(orderOfNeed))
  const late = new Set(lists.items.filter((item) => item.kind === 'PORTAL_ORDER_REQUEST' && item.severity === 'HIGH').map((item) => orderOfItem(item, lists.numbers)))
  const again = new Set(lists.needs.filter((need) => ASKED_AGAIN.has(need.kind)).map(orderOfNeed))
  const saidAgain = (item: TodayItem): boolean => (item.kind === 'YES_AGAIN' || item.words.sentence.key === CHANGED_SINCE) && again.has(orderOfItem(item, lists.numbers))
  const mineAgain = new Set(lists.items.filter((item) => item.kind === 'YES_AGAIN' && saidAgain(item)).map((item) => orderOfItem(item, lists.numbers)))
  const asked = lists.items.filter((item) => item.kind === ASKED)
  // The goods to invoice, each by its order: the queue's own words for the same goods are not said a second time.
  const invoices = lists.invoices ?? []
  // A batch of wishes is one row of the queue, on its oldest order.
  const inQueue = (lack: PrintNeedRow): boolean => lack.kind === 'CUSTOMER_ASKS' && asked.some((item) => item.key.includes(lack.on.id) || (item.key.includes(':batch:') && orderOfItem(item, lists.numbers) === orderOfLack(lack)))
  const hurt = (item: TodayItem): boolean => lists.first?.has(item.key) === true
  return [
    ...lists.items.filter(hurt).map((item): Point => ({ of: 'item', key: item.key, order: null, item })),
    ...lists.prices.map((price): Point => ({ of: 'price', key: `price:${price.kind}:${price.recordId}`, order: orderKey(price.kind === 'ORDER' ? 'ORDER' : 'REQUEST', price.recordId), price })),
    ...lists.lacks.filter((lack) => !inQueue(lack)).map((lack): Point => ({ of: 'lack', key: `lack:${lack.kind}:${lack.on.id}${lack.maySolve ? '' : ':told'}`, order: orderOfLack(lack), lack })),
    ...lists.needs.map((need): Point => ({ of: 'need', key: lists.needKey(need), order: orderOfNeed(need), need, ...((need.kind === 'confirm' ? late : ASKED_AGAIN.has(need.kind) ? mineAgain : NONE).has(orderOfNeed(need)) ? { urgent: true as const } : {}) })),
    ...invoices.map((invoice): Point => ({ of: 'invoice', key: `to-invoice:${invoice.orderId}`, order: orderKey('ORDER', invoice.orderId), invoice })),
    ...lists.items.flatMap((item): Point[] => {
      if (hurt(item) || saidAgain(item)) return []
      // A paid deposit whose invoice waits is no goods, and what it needs stands at the customer: a row of its own, never folded into the order's.
      if (isDepositWait(item)) return [{ of: 'item', key: item.key, order: null, item }]
      if (item.kind === 'INVOICE_TO_ISSUE' && invoices.length > 0) return []
      const order = orderOfItem(item, lists.numbers)
      return item.kind === 'PORTAL_ORDER_REQUEST' && confirmed.has(order) ? [] : [{ of: 'item', key: item.key, order, item }]
    }),
  ]
}

/** The point is red by itself: a basket with a problem, goods that left without a price, an approval that is late, what stops a print. */
export function isUrgent(point: Point): boolean {
  if (point.of === 'item') return point.item.severity === 'HIGH'
  if (point.of === 'price') return point.price.left || point.price.state === 'TOO_HIGH'
  if (point.of === 'lack') return point.lack.stopsPrint
  if (point.of === 'invoice') return false
  return point.urgent === true || NEED_TONE[point.need.kind] === 'red'
}

/** The reader can do something about it: a missing thing their role adds, not a yes, an answer or a paper that somebody else gives. What no role solves waits for nobody: it stands with theirs. */
export function isMine(point: Point): boolean {
  if (point.of === 'lack') return point.lack.maySolve || point.lack.solvedBy.length === 0
  // Another person's yes that must be asked again, and the reader may not take the request back: nothing for them to press.
  if (point.of === 'need') return !WAITS_FOR_OTHERS.has(point.need.kind) && !(point.need.kind === 'yesAgain' && point.need.row?.waitsFor?.changed?.takeBack === false)
  return point.of !== 'item' || point.item.words.sentence.key !== CHANGED_SINCE
}
/** It changed after the yes was asked: only who asked can ask again. */
const CHANGED_SINCE = 'APPROVAL_TASK.CHANGED'

/** A row with nothing in it that the reader can do. */
export const isForOthers = (row: Pick<OrderRow, 'first' | 'more' | 'price'>): boolean => row.price === null && ![row.first, ...row.more].some(isMine)

/** Rows with something red in them: a line that hides rows says it. */
export const urgentRows = (rows: readonly Pick<OrderRow, 'first' | 'urgent'>[]): number => rows.filter((row) => isUrgent(row.first) || row.urgent > 0).length

/** A row that only holds what can wait ("When you can"): it stands behind its own line, counted. */
export const canWait = (row: Pick<OrderRow, 'first' | 'more' | 'price' | 'then'>): boolean => row.price === null && row.then.length === 0 && [row.first, ...row.more].every((point) => point.of === 'item' && point.item.severity === 'LOW')

/**
 * The rows as they are read: where a person was hurt, then the red ones whatever order they belong to, then those that hide something red, then
 * the rest, each as the lists stand; what can wait is apart, and so is what only somebody else can do: it is true, but it is not theirs to solve.
 * `first`: the keys of the rows about a hurt person.
 */
export function inReadingOrder(rows: readonly OrderRow[], first: ReadonlySet<string> = new Set()): { readonly now: readonly OrderRow[]; readonly later: readonly OrderRow[]; readonly others: readonly OrderRow[] } {
  const place = (row: OrderRow): number => (first.has(row.first.key) ? 0 : isUrgent(row.first) ? 1 : row.urgent > 0 ? 2 : 3)
  // Where a person was hurt is never put apart.
  const apart = rows.filter((row) => !first.has(row.first.key))
  const others = apart.filter(isForOthers)
  const later = apart.filter((row) => !isForOthers(row) && canWait(row))
  const now = rows.filter((row) => !others.includes(row) && !later.includes(row))
  return { now: [0, 1, 2, 3].flatMap((at) => now.filter((row) => place(row) === at)), later, others }
}

/** What is done before anything else of an order: the customer's answer, then what stops its print, then what is red, then its next act. */
const RANK: readonly ((point: Point) => boolean)[] = [
  (point) => (point.of === 'item' && point.item.kind === ASKED) || (point.of === 'lack' && point.lack.kind === 'CUSTOMER_ASKS'),
  (point) => point.of === 'lack' && point.lack.stopsPrint,
  isUrgent,
  (point) => point.of === 'need' || point.of === 'invoice',
  () => true,
]
const rankOf = (point: Point): number => RANK.findIndex((test) => test(point))

/**
 * One row for each order, where its first point stood. It shows what is to be done NOW (`RANK`): a wish of the customer or a thing that stops the
 * order's print stands first, with the print after it (`then`); then what is red; with nothing in the way its next act (Confirm, Print …). What
 * stays behind the button is counted, and what of it is red is said in words. A thing that stops the print of several orders is one row with the
 * print of each after it. What stops a print the server says (`stopsPrint`), never this page.
 */
export function onePerOrder(points: readonly Point[]): OrderRow[] {
  const stops = points.filter((point) => rankOf(point) < 2)
  const holds = (stop: Point, order: string | null): boolean => (stop.of === 'lack' ? stop.lack.orders.some((one) => orderKey('ORDER', one.id) === order) : stop.order === order)
  const held = points.filter((point) => point.of === 'need' && point.need.kind === 'print' && stops.some((stop) => holds(stop, point.order)))
  const rows = new Map<string, Point[]>()
  for (const point of points) {
    if (held.includes(point)) continue
    const at = point.order ?? point.key
    rows.set(at, [...(rows.get(at) ?? []), point])
  }
  // The print of an order comes after the last thing that stops it, as the reader meets them: by rank, then as the lists stand.
  const last = new Map(held.map((print) => [print, stops.filter((stop) => holds(stop, print.order)).reduce((best, stop) => (rankOf(stop) >= rankOf(best) ? stop : best))] as const))
  const after = (stop: Point): Need[] => held.flatMap((print) => (last.get(print) === stop && print.of === 'need' ? [print.need] : []))
  return [...rows].map(([key, own]) => {
    // What the reader can do stands first; what only somebody else can do is said behind it.
    const mine = own.filter(isMine)
    const first = (mine.length > 0 ? mine : own).reduce((best, point) => (rankOf(point) < rankOf(best) ? point : best))
    const price = first.of === 'price' ? undefined : own.find((point) => point.of === 'price' && !isUrgent(point))
    const more = own.filter((point) => point !== first && point !== price).sort((a, b) => rankOf(a) - rankOf(b))
    return {
      key,
      first,
      then: after(first),
      thenOf: new Map(more.flatMap((point) => (after(point).length > 0 ? [[point.key, after(point)] as const] : []))),
      price: price?.of === 'price' ? price.price : null,
      more,
      urgent: more.filter(isUrgent).length,
    }
  })
}
