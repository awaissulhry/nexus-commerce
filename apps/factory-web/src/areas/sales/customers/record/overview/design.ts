import { waitsForMe } from '../../../../home/approvals/requests/model'
import type { OrderRow } from '../../../orders/api'
import type { CustomerWaitOrder } from '../../portal/waits'
import type { Read, WorkReads } from '../use-customer-work'

/**
 * owr-s2-39b step 6 (look round 7 C-O10b; the S2 lead's decision: BUILD the customer Overview's card bodies as the design draws them, on the
 * reads that exist; prototype rec.js:211-220 custBody overview) — the design cards' rules, pure. Each card says only what a read carried for
 * THIS customer (every read is walled by the API: never a filter over other customers in the browser); a part whose read failed or is
 * off counts nothing (it is left out, never "0"); still read: the card says it reads.
 *
 *   Asks & changes   ONE row per order where something waits (rec.js:215 `reqs`): on us (the customer's requests that wait on us,
 *                    the conversation whose reply waits on us), on the customer (the customer-waits read: the order's own "Waiting on
 *                    the customer"; a request we countered), still to do (the open tasks on the order) — and "your turn" when a request
 *                    waits for THIS reader's answer or a reply waits. A row opens the order's Changes tab.
 *                    owr-s2-41 step 6 (ONE count rule, the lead's yes; honest UI): the card says WHO each order waits on, never HOW MANY
 *                    things — the order page's Changes badge counts its production read (requests placed REQUEST + its yes + Still to
 *                    do, record/overview/model.ts changesBadgeOf) and these reads are other facts (a deposit, a label, a reply, an open
 *                    task), so a number here could differ from the badge for one order. The ONE number is the order's Changes badge,
 *                    one press away (the row). The counts stay inside (which sides wait, and the rows' order), never drawn.
 *   Next dates       the next promised dates of the customer's orders in work, the nearest first, four at most (rec.js:196 `next`).
 *   Customer facts   Code · Country · Customer since (the year) · Delivery (the commercial terms' Incoterm), rec.js:219.
 */

/** One order's row of Asks & changes. */
export interface AskRow {
  readonly orderId: string
  readonly number: string
  readonly onUs: number
  readonly onCustomer: number
  readonly still: number
  /** One of them is this reader's turn (a request it answers, a reply that waits on us). */
  readonly mine: boolean
}
export interface AsksCard {
  /** Every part still read: the card reads (no row, no "Nothing waits" before the reads are in). */
  readonly reading: boolean
  readonly rows: readonly AskRow[]
  readonly mine: boolean
}

const valueOf = <T,>(read: Read<T> | null | undefined): T | null => (read && read.status === 'ready' ? read.value : null)

/** The rows, by order: "your turn" first, then the most things, then the number. Orders with nothing waiting are not rows. */
export function asksCardOf(reads: Pick<WorkReads, 'requests' | 'replies' | 'tasks'>, waits: Read<readonly CustomerWaitOrder[]> | null): AsksCard {
  const parts = [reads.requests, reads.replies, reads.tasks, waits]
  const reading = parts.some((part) => part !== null && part.status === 'reading')
  const rows = new Map<string, { number: string; onUs: number; onCustomer: number; still: number; mine: boolean }>()
  const row = (orderId: string, number: string) => {
    let found = rows.get(orderId)
    if (!found) rows.set(orderId, (found = { number, onUs: 0, onCustomer: 0, still: 0, mine: false }))
    return found
  }
  for (const request of valueOf(reads.requests)?.items ?? []) {
    const at = row(request.orderId, request.orderNumber)
    if (request.waitingOn === 'CUSTOMER') at.onCustomer += 1
    else {
      at.onUs += 1
      if (waitsForMe(request)) at.mine = true
    }
  }
  for (const reply of valueOf(reads.replies)?.rows ?? []) {
    if (reply.recordType !== 'SalesOrder') continue
    const at = row(reply.recordId, reply.label)
    at.onUs += 1
    at.mine = true
  }
  for (const order of valueOf(waits) ?? []) row(order.orderId, order.number).onCustomer += order.things.length
  for (const task of valueOf(reads.tasks)?.items ?? []) if (task.record?.type === 'SalesOrder') row(task.record.id, task.record.label).still += 1
  const list: AskRow[] = [...rows.entries()].map(([orderId, at]) => ({ orderId, ...at })).filter((at) => at.onUs + at.onCustomer + at.still > 0)
  list.sort((a, b) => Number(b.mine) - Number(a.mine) || b.onUs + b.onCustomer + b.still - (a.onUs + a.onCustomer + a.still) || a.number.localeCompare(b.number))
  return { reading: reading && list.length === 0, rows: list, mine: list.some((at) => at.mine) }
}

/**
 * owr-s2-41 step 6: the sides a row waits on, in the design's order ("on us · on <customer> · still to do") — words only, never a count
 * (the ONE number is the order's Changes badge).
 */
export type AskSide = 'onUs' | 'onCustomer' | 'still'
export const sidesOf = (row: Pick<AskRow, 'onUs' | 'onCustomer' | 'still'>): AskSide[] => (['onUs', 'onCustomer', 'still'] as const).filter((side) => row[side] > 0)

/** One row of Next dates. */
export interface DateRow {
  readonly id: string
  readonly number: string
  readonly promise: string
  readonly subject: string | null
  readonly lines: number
  readonly late: boolean
  readonly held: boolean
  readonly order: Pick<OrderRow, 'id' | 'number' | 'picture' | 'styleCount'>
}

/** Not in work any more: no promised date of these is "next". */
const ENDED: ReadonlySet<string> = new Set(['DELIVERED', 'CLOSED', 'CANCELLED', 'SHIPPED'])
/** The design's four (rec.js:196 `.slice(0, 4)`). */
export const NEXT_DATES = 4

/** The nearest promised dates of the orders in work (each order once), four at most; an order with no promise is not a date. */
export function nextDatesOf(orders: readonly OrderRow[] | null): readonly DateRow[] | null {
  if (orders === null) return null
  return orders
    .filter((order) => order.promiseDate !== null && !ENDED.has(order.status))
    .sort((a, b) => a.promiseDate!.localeCompare(b.promiseDate!) || a.number.localeCompare(b.number))
    .slice(0, NEXT_DATES)
    .map((order) => ({ id: order.id, number: order.number, promise: order.promiseDate!, subject: order.subject ?? null, lines: order.lineCount, late: (order.daysLate ?? 0) > 0, held: order.production?.held === true, order: { id: order.id, number: order.number, picture: order.picture, styleCount: order.styleCount } }))
}

/** "Customer since <year>" — the year the customer was made (Europe/Rome's calendar is the year's for every instant but New Year's night). */
export const sinceYearOf = (createdAt: string): string => createdAt.slice(0, 4)
