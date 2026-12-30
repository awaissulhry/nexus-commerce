import { z } from 'zod'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { takeBackDoorOut } from '@nexus/factory-domain/core/take-back'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import type { ConfirmBody } from './api'

const both = z.object({ en: z.string(), it: z.string() })

/**
 * The look at a Confirm: what the server would ask of this very body, before the press (it writes nothing), and the way back of a confirm and
 * of the start of the work. The same window serves an order that waits for our yes again (its lines stand: none is asked).
 */
const lookSchema = z.object({
  usualDay: z.object({ day: z.string(), days: z.number().int(), orders: z.number().int(), of: z.enum(['CUSTOMER', 'FACTORY']) }).nullable(),
  sizes: z.array(z.object({ lineId: z.string(), seq: z.number().int(), words: z.string(), sizes: z.array(z.string()) })),
  /** A product wants a choice before it is made (its lining): how many, and from what. */
  choices: z.array(z.object({ lineId: z.string(), seq: z.number().int(), groupId: z.string(), group: both, atLeast: z.number().int(), values: z.array(z.object({ id: z.string(), name: both })) })).optional(),
  questions: z.array(z.object({ code: z.string(), words: z.string(), said: z.object({ en: z.string(), it: z.string() }).optional(), answer: z.enum(['TICK', 'WORDS', 'STOP']), /** STOP: who may decide it. */ who: z.array(z.string()).optional() })),
  notes: z.array(z.object({ code: z.enum(['PRICE_LATER', 'YES_WHEN_PRICED', 'WAITS_CREDIT', 'WAITS_YES', 'WAITS_MEASURES', 'BECOMES_MEASURED']), who: z.array(z.string()), seqs: z.array(z.number()).optional() })),
  /** The delivery addresses the customer added that the yes to the order is the yes to, each at the version it is read. */
  newAddresses: z.array(z.object({ id: z.string(), version: z.number().int(), words: z.string() })).default([]),
  /** The lines that do not go where the order goes: where, in full, as the order takes it. */
  lineAddresses: z.array(z.object({ seq: z.number().int(), words: z.string() })).default([]),
  /** What each line costs and where that comes from; the amounts are absent for who sees no prices; null: the order cannot be made yet. */
  prices: z
    .object({
      currency: z.string(),
      lines: z.array(z.object({ seq: z.number().int(), from: z.enum(['AGREED', 'OFFER', 'LIST', 'HAND', 'COLOUR', 'NONE']), price: z.string().nullable().optional(), pieces: z.number().int(), seen: z.boolean() })),
      depositAmount: z.number().int().nullable().optional(),
    })
    .nullable()
    .optional(),
  held: z.string().nullable(),
  heldIt: z.string().nullable().optional(),
  /** A private customer: the VAT (percent) they pay on top of each price here. */
  vatOnTop: z.string().nullable().optional(),
  /** Every stop at once, and what would stop the Print later, each with the record where it is solved. */
  ahead: z.array(z.object({ code: z.enum(['HELD', 'INVOICE_ADDRESS', 'OTHER', 'CERTIFICATE', 'PROTECTION', 'LEATHER']), stops: z.enum(['CONFIRM', 'PRINT', 'NOTHING']), words: z.string(), leather: z.object({ ordered: z.string(), listed: z.string() }).optional(), on: z.object({ type: z.enum(['Party', 'Style']), id: z.string(), label: z.string() }).nullable() })),
})
export type Ahead = ConfirmLook['ahead'][number]
export type ConfirmLook = z.infer<typeof lookSchema> & { /** The look did not come: nothing was checked. */ readonly unread?: true }
export type SizeAsked = ConfirmLook['sizes'][number]
export type ChoiceAsked = NonNullable<ConfirmLook['choices']>[number]
export type Question = ConfirmLook['questions'][number]

export const lookAtConfirm = (api: ApiClient, requestId: string, body: ConfirmBody, signal?: AbortSignal): Promise<ConfirmLook> =>
  api.request('POST', `/sales/order-requests/${encodeURIComponent(requestId)}/confirm/look`, { body, schema: lookSchema, signal })

const order = (id: string) => `/sales/orders/${encodeURIComponent(id)}`
const waitingSchema = lookSchema.extend({ version: z.number().int(), promiseDate: z.string().nullable() })
export type WaitingLook = z.infer<typeof waitingSchema>
export const lookAtWaiting = (api: ApiClient, orderId: string, signal?: AbortSignal): Promise<WaitingLook> => api.get(`${order(orderId)}/confirm/look`, { schema: waitingSchema, signal })

const waitingAnswer = z.object({ orderId: z.string(), number: z.string(), confirmed: z.boolean(), waitsFor: z.enum(['CREDIT', 'YES', 'MEASUREMENTS']).nullable(), told: z.boolean() })
export type WaitingAnswer = z.infer<typeof waitingAnswer>
export const confirmWaiting = (api: ApiClient, orderId: string, body: { version: number; promiseDate?: string | null; override?: OverrideInput }, idempotencyKey: string = newIdempotencyKey()): Promise<WaitingAnswer> =>
  api.post(`${order(orderId)}/confirm`, { body, schema: waitingAnswer, idempotencyKey })

const backAnswer = z.object({ orderId: z.string(), number: z.string(), printTakenBack: z.boolean(), mailed: z.boolean().nullable() })
export type ConfirmBackAnswer = z.infer<typeof backAnswer>
export const takeConfirmBack = (api: ApiClient, orderId: string, body: { reason?: string }, idempotencyKey: string): Promise<ConfirmBackAnswer> =>
  api.post(`${order(orderId)}/confirm/take-back`, { body, schema: backAnswer, idempotencyKey })

const printBack = z.object({ orderId: z.string(), workOrders: z.number().int(), baskets: z.number().int() })
export const takePrintBack = (api: ApiClient, orderId: string, body: { reason?: string; printId?: string }, idempotencyKey: string): Promise<z.infer<typeof printBack>> =>
  api.post(`/production/orders/${encodeURIComponent(orderId)}/print-start/take-back`, { body, schema: printBack, idempotencyKey })

const endBack = z.object({ orderId: z.string(), number: z.string(), status: z.string() })
/** A cancel, or a close, taken back: the order has the step it had. */
export const takeEndBack = (api: ApiClient, orderId: string, end: 'cancel' | 'close', body: { reason?: string }, idempotencyKey: string): Promise<z.infer<typeof endBack>> =>
  api.post(`${order(orderId)}/${end}/take-back`, { body, schema: endBack, idempotencyKey })

const refusal = (requestId: string) => `/sales/order-requests/${encodeURIComponent(requestId)}/refuse/take-back`
const refusalSchema = z.object({ requestId: z.string(), version: z.number().int(), refused: z.object({ at: z.string(), by: z.string().nullable(), told: z.boolean(), door: takeBackDoorOut() }).nullable() })
export type RefusalBack = z.infer<typeof refusalSchema>
/** The no to an order the customer sent: who said it, and its way back. */
export const readRefusalBack = (api: ApiClient, requestId: string, signal?: AbortSignal): Promise<RefusalBack> => api.get(refusal(requestId), { schema: refusalSchema, signal })
export const takeRefusalBack = (api: ApiClient, requestId: string, body: { reason?: string }, idempotencyKey: string) =>
  api.post(refusal(requestId), { body, schema: z.object({ requestId: z.string(), version: z.number().int(), told: z.boolean() }), idempotencyKey })

const takeBacksSchema = z.object({
  orderId: z.string(),
  number: z.string(),
  version: z.number().int(),
  acts: z.array(z.object({ kind: z.enum(['PROMISE', 'PRIORITY', 'PRINT', 'CONFIRM', 'CANCEL', 'CLOSE']), at: z.string(), by: z.string().nullable(), from: z.string().nullable(), to: z.string().nullable(), told: z.boolean(), print: z.object({ id: z.string(), of: z.array(z.string()) }).nullable().default(null), door: takeBackDoorOut() })),
  confirm: z.object({ paperSent: z.array(z.string()), depositAsked: z.boolean(), teamsStay: z.boolean(), draftWorkOrders: z.array(z.string()) }),
  asksEnded: z.number().int().default(0),
})
export type TakeBacks = z.infer<typeof takeBacksSchema>
export type TakeBackAct = TakeBacks['acts'][number]
export const readTakeBacks = (api: ApiClient, orderId: string, signal?: AbortSignal): Promise<TakeBacks> => api.get(`${order(orderId)}/take-backs`, { schema: takeBacksSchema, signal })
