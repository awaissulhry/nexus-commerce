import { z } from 'zod'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import type { HandStep } from '@nexus/factory-domain/sales/orders/step-set'

/**
 * N16 "Step by hand" (owner round 2026-12-17, Session 3): the four routes (api sales/orders/step-set.ts), each with an Idempotency-Key.
 * One order: the order's version guards the press (a stale page is told); the page reads the order again after it. Many: ONE group.
 */
export interface StepBody {
  readonly step: HandStep
  readonly reason: string
  readonly showCustomer: boolean
}

const stay = z.object({ orderId: z.string(), number: z.string(), code: z.string(), message: z.string() })
const moved = z.object({ orderId: z.string(), number: z.string() })
export const stepManySchema = z.object({ groupId: z.string(), moved: z.array(moved), stay: z.array(stay), unseen: z.number() })
export type StepManyAnswer = z.infer<typeof stepManySchema>
export const stepGroupUndoSchema = z.object({ groupId: z.string(), undone: z.array(moved), unseen: z.number() })

const order = (orderId: string) => `/sales/orders/${encodeURIComponent(orderId)}`

/** POST /sales/orders/:orderId/step — the step shown, set by hand (orders.step). */
export const setOrderStep = (api: ApiClient, orderId: string, body: StepBody & { readonly version: number }, idempotencyKey: string = newIdempotencyKey()): Promise<unknown> =>
  api.post(`${order(orderId)}/step`, { body, idempotencyKey })

/** POST /sales/orders/:orderId/step/undo — back to the facts (a move of many: its whole group). */
export const undoOrderStep = (api: ApiClient, orderId: string, body: { readonly version: number }, idempotencyKey: string = newIdempotencyKey()): Promise<unknown> =>
  api.post(`${order(orderId)}/step/undo`, { body, idempotencyKey })

/** POST /sales/orders/step-many — up to 50 orders, one reason, ONE group. */
export const setOrderSteps = (api: ApiClient, body: StepBody & { readonly orderIds: readonly string[] }, idempotencyKey: string = newIdempotencyKey()): Promise<StepManyAnswer> =>
  api.post('/sales/orders/step-many', { body, schema: stepManySchema, idempotencyKey })

/** POST /sales/orders/step-many/:groupId/undo — the group back to its facts, in one go. */
export const undoStepGroup = (api: ApiClient, groupId: string, idempotencyKey: string = newIdempotencyKey()) =>
  api.post(`/sales/orders/step-many/${encodeURIComponent(groupId)}/undo`, { schema: stepGroupUndoSchema, idempotencyKey })
