import { z } from 'zod'
import type { NotGoodFault } from '@nexus/factory-domain/inventory/deliveries/came'
import type { ApiClient } from '../../../lib/api/client'
import { isApiError, issuePath } from '../../../lib/api/errors'
import { undoFromNow } from '../api'
import { floorRead, floorWrite, seg, taskProblemOf, type TaskOutcome, type TaskProblem } from '../../tasks/shared/task-api'

/** A delivery at the door (apps/factory-api modules/inventory/warehouse-phone/delivery): the order's open things, one press, and the way back. */

const line = z.object({ id: z.string(), name: z.string(), colour: z.string().nullable(), tracking: z.string(), uom: z.string(), ordered: z.string(), open: z.string(), hides: z.number().nullable(), waits: z.boolean() })
export type DeliveryLine = z.infer<typeof line>
const page = z.object({ order: z.object({ id: z.string(), number: z.string(), version: z.number(), supplier: z.string(), due: z.string().nullable() }), closed: z.boolean(), lines: z.array(line) })
/** `customer`: what a customer gives for its own order. Its name is not in it. */
export type DeliveryPage = z.infer<typeof page> & { readonly customer?: boolean; readonly forOffice?: readonly string[] }
export const readDelivery = (api: ApiClient, orderId: string): Promise<TaskOutcome<DeliveryPage>> => floorRead(api, `/inventory/warehouse-phone/deliveries/${seg(orderId)}`, { schema: page })

export interface TakeInBody {
  readonly version: number
  readonly lines: readonly { readonly purchaseOrderLineId: string; readonly came?: string; readonly sum?: { readonly area: string; readonly hides: number }; readonly notGood?: { readonly fault: NotGoodFault; readonly quantity: string } }[]
}
const part = z.object({ name: z.string(), quantity: z.string(), uom: z.string() })
const taken = z.object({ receiptId: z.string(), number: z.string(), things: z.number(), atDoor: z.number(), waiting: z.object({ things: z.number(), place: z.string() }).nullable(), onHold: z.array(part.extend({ place: z.string() })), placed: z.array(z.object({ name: z.string(), quantity: z.string(), uom: z.string(), place: z.string() })).optional(), toMark: z.array(z.object({ name: z.string(), code: z.string(), place: z.string().nullable() })).optional(), missing: z.array(part), faultsWritten: z.boolean(), labels: z.number().nullable(), undoSeconds: z.number() }).transform(undoFromNow)
export type TakenIn = z.infer<typeof taken>
/** `key`: the same until the office answered: sent again over a bad network it is one delivery. */
export const takeIn = (api: ApiClient, orderId: string, body: TakeInBody, key: string): Promise<TaskOutcome<TakenIn>> => floorWrite(api, 'POST', `/inventory/warehouse-phone/deliveries/${seg(orderId)}`, { body, schema: taken, idempotencyKey: key })

const customerPage = z.object({ order: z.object({ id: z.string(), number: z.string(), version: z.number() }), closed: z.boolean(), forOffice: z.array(z.string()), lines: z.array(z.object({ id: z.string(), name: z.string(), colour: z.string().nullable(), uom: z.string(), ordered: z.string(), open: z.string() })) })
export async function readCustomerGoods(api: ApiClient, orderId: string): Promise<TaskOutcome<DeliveryPage>> {
  const answer = await floorRead(api, `/inventory/warehouse-phone/customer-goods/${seg(orderId)}`, { schema: customerPage })
  if (!answer.ok) return answer
  const { order, closed, forOffice, lines } = answer.value
  return { ok: true, value: { customer: true, forOffice, order: { ...order, supplier: '', due: null }, closed, lines: lines.map((entry) => ({ ...entry, tracking: 'LOT', hides: null, waits: false })) } }
}
export const takeCustomerGoods = (api: ApiClient, orderId: string, body: TakeInBody, key: string): Promise<TaskOutcome<TakenIn>> =>
  floorWrite(api, 'POST', `/inventory/warehouse-phone/customer-goods/${seg(orderId)}`, { body: { version: body.version, lines: body.lines.map((entry) => ({ id: entry.purchaseOrderLineId, came: entry.came ?? '0' })) }, schema: taken, idempotencyKey: key })
/** `things`: what was moved or used already, by name; nothing went back then. */
export type BackOutcome = { readonly ok: true; readonly supplierKnows: string | null } | { readonly ok: false; readonly problem: TaskProblem; readonly things: string | null }
export async function takeInBack(api: ApiClient, receiptId: string, key: string): Promise<BackOutcome> {
  try {
    await api.get('/auth/csrf')
    const answer = await api.request('POST', `/inventory/warehouse-phone/deliveries/received/${seg(receiptId)}/back`, { body: {}, schema: z.object({ receiptId: z.string(), number: z.string(), supplierKnows: z.string().nullable().optional() }), idempotencyKey: key })
    return { ok: true, supplierKnows: answer.supplierKnows ?? null }
  } catch (error) {
    const things = isApiError(error) ? (error.issues.find((issue) => issuePath(issue) === 'facts/things' || issuePath(issue) === 'facts.things')?.message ?? null) : null
    return { ok: false, problem: taskProblemOf(error), things }
  }
}
