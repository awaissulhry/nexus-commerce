import { z } from 'zod'
import { LEFT_OUT } from '@nexus/factory-domain/inventory/stock-now/for-work'
import type { ApiClient } from '../../../../lib/api/client'

/** "Give all to this work": one press, what went, and what is left for a person with why. No answer holds a price. */
const name = { itemId: z.string(), itemColourId: z.string().nullable(), name: z.string(), colour: z.string().nullable(), uom: z.string() }
const answerSchema = z.object({
  actId: z.string().nullable(),
  given: z.array(z.object({ ...name, quantity: z.string(), hides: z.number(), hideCodes: z.array(z.string()), lots: z.array(z.string()), places: z.array(z.string()) })),
  leftOut: z.array(z.object({ ...name, why: z.enum([...LEFT_OUT, 'BY_HAND']), needs: z.string(), here: z.string() })),
  nothing: z.boolean(),
})
export type GaveAll = z.infer<typeof answerSchema>
export type GivenLine = GaveAll['given'][number]
export type LeftOutLine = GaveAll['leftOut'][number]

export const giveAll = (api: ApiClient, workOrderId: string, idempotencyKey: string): Promise<GaveAll> =>
  api.post(`/inventory/now/work/${encodeURIComponent(workOrderId)}/give-all`, { body: {}, schema: answerSchema, idempotencyKey })
