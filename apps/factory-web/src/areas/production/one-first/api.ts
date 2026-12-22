import { z } from 'zod'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { FIRST_PIECE_STATES, type FirstAnswer, type OldPiece } from '@nexus/factory-domain/production/one-first/rules'
import type { ApiClient } from '../../../lib/api/client'

/** "Make one first" (production/one-first on the server): one piece of an order, the customer's answer, and the rest in one press. No money. */

const words = z.object({ en: z.string(), it: z.string() })
const openLine = z.object({
  salesOrderLineId: z.string(),
  label: z.string(),
  sizes: z.array(z.object({ size: z.string(), open: z.number() })),
  /** The pieces still to make that a first piece of it speaks for: of its product in its colour, all lines. */
  speaksFor: z.number(),
})
const pieceShape = z
    .object({
      id: z.string(),
      version: z.number(),
      state: z.enum(FIRST_PIECE_STATES),
      step: z.enum(['MAKING', 'WAITS', 'YES', 'CHANGE']).nullable(),
      salesOrderLineId: z.string(),
      label: z.string(),
      size: z.string(),
      workOrder: z.object({ id: z.string(), number: z.string() }),
      basket: z.object({ bundleId: z.string(), name: z.string() }).nullable(),
      note: z.string().nullable(),
      other: words.nullable(),
      ask: words.nullable(),
      lost: z.boolean(),
      another: z.object({ may: z.boolean(), counts: z.enum(['WITH_CUSTOMER', 'WORK_OVER']).nullable(), lines: z.array(openLine) }),
      startedAt: z.string(),
      answeredAt: z.string().nullable(),
      mayTakeBack: z.boolean(),
    })
export const oneFirstSchema = z.object({
  order: z.object({ id: z.string(), number: z.string(), version: z.number() }),
  /** The one that needs a person first; null: none is made first. */
  piece: pieceShape.nullable(),
  /** All of them: one of each product in each colour. */
  pieces: z.array(pieceShape),
  /** The lines without one: what one can be picked from. */
  lines: z.array(openLine),
  refusal: words.nullable(),
  may: z.object({ start: z.boolean(), answer: z.boolean() }),
})
export type OneFirst = z.infer<typeof oneFirstSchema>
export type OnePiece = OneFirst['pieces'][number]

const startedSchema = z.object({ piece: z.object({ id: z.string(), version: z.number() }), workOrder: z.object({ id: z.string(), number: z.string() }), basket: z.object({ bundleId: z.string(), name: z.string() }).nullable(), version: z.number() })
export type OneFirstStarted = z.infer<typeof startedSchema>
const pieceSchema = z.object({ piece: z.object({ id: z.string(), version: z.number(), state: z.enum(FIRST_PIECE_STATES) }) })
const restSchema = z.object({ printId: z.string(), orderId: z.string(), workOrders: z.array(z.object({ id: z.string(), number: z.string() })), baskets: z.number(), version: z.number() })
export type RestStarted = z.infer<typeof restSchema>

const seg = encodeURIComponent
const passed = (override: OverrideInput | null) => (override ? { override } : {})
export const readOneFirst = (api: ApiClient, orderId: string, signal?: AbortSignal): Promise<OneFirst> => api.get(`/production/orders/${seg(orderId)}/one-first`, { schema: oneFirstSchema, signal })
export const makeOneFirst = (api: ApiClient, orderId: string, body: { readonly salesOrderLineId: string; readonly size: string; readonly version: number; readonly another?: { readonly pieceId: string; readonly old: OldPiece } | undefined }, override: OverrideInput | null, idempotencyKey: string): Promise<OneFirstStarted> =>
  api.post(`/production/orders/${seg(orderId)}/one-first`, { body: { ...body, ...passed(override) }, schema: startedSchema, idempotencyKey })
export const answerFirst = (api: ApiClient, piece: { readonly id: string; readonly version: number }, answer: FirstAnswer, note: string | null, idempotencyKey: string, changed?: boolean) =>
  api.post(`/production/one-first/${seg(piece.id)}/answer`, { body: { version: piece.version, answer, ...(note ? { note } : {}), ...(changed === undefined ? {} : { changed }) }, schema: pieceSchema, idempotencyKey })
export const takeBackFirst = (api: ApiClient, pieceId: string, idempotencyKey: string) => api.post(`/production/one-first/${seg(pieceId)}/undo`, { body: {}, schema: pieceSchema, idempotencyKey })
/** `withoutYes`: also what still waits for the customer's yes; the server then asks why. */
export const makeTheRest = (api: ApiClient, orderId: string, withoutYes: boolean, override: OverrideInput | null, idempotencyKey: string): Promise<RestStarted> => api.post(`/production/orders/${seg(orderId)}/make-the-rest`, { body: { ...(withoutYes ? { withoutYes } : {}), ...passed(override) }, schema: restSchema, idempotencyKey })
