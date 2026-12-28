/**
 * An order that a person must look at first ("The buyer wants size M, not S", "The buyer pressed Cancel on eBay"), for Claude's tools that
 * work on orders and parcels. The rule itself is `askFirst` in orders/order-facts.ts, the one that the pages of Orders and Outbound use.
 *
 * What a preview says, each with the number of the order and the reason in words, and only when there is one:
 *   askFirst      the change goes on with this order. A person always decides such a request (person-locks.ts `askedOrders`), and a
 *                 reason that comes after the approval refuses the run (stale-preview.ts).
 *   leftOut       a tool for many left this order out. The request can name it in `takeAlong`; then it is in askFirst.
 *   aboutOrders   the change stops the parcel or does not touch it (a hold, a note): the reason is said, and nothing waits because of it.
 */
import { z } from 'zod'
import prisma from '../../../db.js'
import { askField, asksOf } from '../../fulfillment/ask-first.js'
import { hasPrintedLabel, standsStill, WAIT_SELECT } from '../../fulfillment/order-wait.js'
import { askedWords, type AskedOrder } from '../person-locks.js'

/** The field that takes along what the preview left out: ids of the same list as the request's own. */
export const takeAlongArg = (list: string, max: number) => z.array(z.string().trim().min(1).max(64)).min(1).max(max).optional()
  .describe(`those of ${list} that the preview left out (leftOut, with the reason: the buyer wants another size or a cancel, or must be looked at) and that the person wants to take along. Only when the person said so after they read the reason; a person then always decides the request`)

/** For the description of a tool for many. */
export const ASK_FIRST_WORDS = 'An order that a person must look at first (the buyer wants another size or a cancel, the buyer must be checked, …) is left out and named with its reason; takeAlong takes it along, and a person then always decides.'

interface Order { id: string; channelOrderId: string }
export interface Asks {
  /** Must this order stay out of a request for many? Yes when it has a reason and the request did not name it in `takeAlong`. */
  staysOut(order: Order, named: boolean): boolean
  /** The change goes on with this order. */
  goesOn(order: Order): void
  /** The change stops this order, or does not touch its parcel. */
  about(order: Order): void
  /** The fields for the preview; empty when no order has a reason. */
  fields(): { askFirst?: AskedOrder[]; leftOut?: AskedOrder[]; aboutOrders?: AskedOrder[] }
  /** What was left out, for a request with nothing left to do: "902-…: The buyer wants size M, not S. …"; null = nothing was. */
  refusal(): string | null
}

/** One read of the reasons for all orders of a request. `also`: a reason of the caller's own (order id → words), where the order has none. */
export async function readAsks(orders: ReadonlyArray<Order | null | undefined>, also: ReadonlyMap<string, string> = new Map()): Promise<Asks> {
  const asks = new Map([...also, ...(await asksOf(orders.map((order) => order?.id)))])
  const said = { askFirst: [] as AskedOrder[], leftOut: [] as AskedOrder[], aboutOrders: [] as AskedOrder[] }
  const say = (where: keyof typeof said, order: Order): boolean => {
    const why = asks.get(order.id)
    if (why && !said[where].some((one) => one.orderId === order.id)) said[where].push({ orderId: order.id, order: order.channelOrderId, why })
    return !!why
  }
  return {
    staysOut: (order, named) => say(named ? 'askFirst' : 'leftOut', order) && !named,
    goesOn: (order) => { say('askFirst', order) },
    about: (order) => { say('aboutOrders', order) },
    fields: () => ({
      ...(said.askFirst.length ? { askFirst: said.askFirst } : {}), ...(said.leftOut.length ? { leftOut: said.leftOut } : {}), ...(said.aboutOrders.length ? { aboutOrders: said.aboutOrders } : {}),
    }),
    refusal: () => (said.leftOut.length ? `A person must look first: ${askedWords(said.leftOut)}. Tell the person the reason; name the order in takeAlong only when they say so.` : null),
  }
}

/** Why `takeAlong` cannot be read, or null: it names only what the request itself names. */
export function strayTakeAlong(takeAlong: readonly string[] | undefined, list: readonly string[], name: string): string | null {
  const stray = (takeAlong ?? []).filter((id) => !list.includes(id))
  return stray.length ? `takeAlong names only ids of ${name}: ${stray.slice(0, 5).join(', ')}.` : null
}

const OPEN = ['PENDING', 'PROCESSING', 'ON_HOLD', 'PARTIALLY_SHIPPED']
/**
 * For the read of ONE order, before anything is asked: what stops its parcel now (`waits`; until null = no end time, a person or the channel
 * ends it), and why a person must look first (`askFirst`). Empty = nothing does, or the order is over.
 */
export async function waitsOfOrder(orderId: string | null | undefined): Promise<{ waits?: { kind: string; until: string | null; reason: string }; askFirst?: string }> {
  const order = orderId ? await prisma.order.findUnique({
    where: { id: orderId },
    select: { status: true, ...WAIT_SELECT, shipments: { where: { deletedAt: null, status: { not: 'CANCELLED' } }, select: { status: true, labelUrl: true, sendcloudParcelId: true, labelPrintedAt: true } } },
  }) : null
  if (!order || !OPEN.includes(order.status)) return {}
  const still = standsStill(order, new Date(), { printed: order.shipments.length > 0 && order.shipments.every(hasPrintedLabel) })
  return { ...(still ? { waits: { kind: still.kind, until: still.until?.toISOString() ?? null, reason: still.reason } } : {}), ...askField(await asksOf([orderId]), orderId) }
}
