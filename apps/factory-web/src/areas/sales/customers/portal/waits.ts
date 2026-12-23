import { z } from 'zod'
import type { ApiClient } from '../../../../lib/api/client'
import type { ReadPictures } from '../../../../lib/record-picture/cache'

/**
 * owr-s2-19 step 1 (O9; prototype rec.js:252 "Asks that wait for the customer", `waitingOf(o).filter((w) => w.side === 'them')`) — the
 * customer's Portal settings card on owr-s2-9c's read (#2353, `apps/factory-api/src/modules/sales/orders/customer-waits-contract.ts`):
 *
 *   GET /sales/customers/:partyId/customer-waits → { partyId, orders: [{ orderId, number, things: [{ kind, words { en, it } }] }] }
 *
 * THE WALL is the server's: the customer first (404 "Customer not found." outside the reader's reach), then ITS open orders only, as the
 * orders list scopes them (a designer reads her own). Words only: never an amount, a price, a worker or an office note. The web draws
 * what it gets for THIS party: one row per order (its picture, its number, "n things", the things in words), a row opens the order's
 * Changes tab (the design's `go office|order|<id>|changes`). The design's "n new prices wait for the customer to accept" (money) and
 * "a line waits for a mockup or the sizes" are not in the read (owr-s2-9c notes): not drawn.
 */

export const CUSTOMER_WAIT_KINDS = ['DESIGN', 'ACCEPT', 'LABEL', 'FILE', 'FILE_CHECK', 'DEPOSIT', 'REST'] as const
export type CustomerWaitKind = (typeof CUSTOMER_WAIT_KINDS)[number]

const thingSchema = z.object({ kind: z.enum(CUSTOMER_WAIT_KINDS), words: z.object({ en: z.string(), it: z.string() }) })
const orderSchema = z.object({ orderId: z.string(), number: z.string(), things: z.array(thingSchema) })
export const customerWaitsSchema = z.object({ partyId: z.string(), /** false: this person does not hear whether a payment is open. */ moneyTold: z.boolean().optional(), /** What the customer finds: a list, only its own products (there was never a list), or nothing. */ offer: z.enum(['LISTED', 'OWN', 'EVERYONE', 'NOTHING']).default('LISTED'), orders: z.array(orderSchema) })

export type CustomerWaitOrder = z.infer<typeof orderSchema>
export type CustomerWaits = z.infer<typeof customerWaitsSchema>

/** The read itself (the office's API client). */
export function readCustomerWaits(api: ApiClient, partyId: string, signal?: AbortSignal): Promise<CustomerWaits> {
  return api.get(`/sales/customers/${encodeURIComponent(partyId)}/customer-waits`, { schema: customerWaitsSchema, signal })
}

/** The card's state: the orders (null while read), a problem (a key of portal-access), the pictures' batch read (null: placeholders). */
export interface WaitsModel {
  readonly orders: readonly CustomerWaitOrder[] | null
  readonly problem: string | null
  /** false: an empty list says that nothing waits but, perhaps, a payment. */
  readonly moneyTold?: boolean | undefined
  readonly pictures: ReadPictures | null
  /** What the customer finds in its portal; `priceListsHref`: the page of the price lists, for who may open it. */
  readonly offer?: CustomerWaits['offer']
  readonly priceListsHref?: string | null
}

/** Only this party's answer is drawn (an answer for another party is never shown: the brand wall, also on a late answer). */
export function ordersOfParty(answer: CustomerWaits, partyId: string): readonly CustomerWaitOrder[] {
  return answer.partyId === partyId ? answer.orders.filter((order) => order.things.length > 0) : []
}

/** The card's count (the design's `n`): every thing that waits, over all the orders; null: nothing (the head shows no count). */
export function waitsCountOf(orders: readonly CustomerWaitOrder[]): number | null {
  const count = orders.reduce((sum, order) => sum + order.things.length, 0)
  return count > 0 ? count : null
}

/** A row's things in the reader's words, " · " between them (the design's `<small>`). */
export function thingWordsOf(order: Pick<CustomerWaitOrder, 'things'>, locale: 'en' | 'it'): string {
  return order.things.map((thing) => thing.words[locale]).join(' · ')
}

/** Where a row leads: the office order page on its Changes tab ("Waiting on the customer" lives there). */
export function waitsHrefOf(prefix: string, orderId: string): string {
  return `${prefix}/sales/orders/${encodeURIComponent(orderId)}?tab=changes`
}
