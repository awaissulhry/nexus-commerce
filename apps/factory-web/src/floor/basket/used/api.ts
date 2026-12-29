import { z } from 'zod'
import type { ApiClient } from '../../../lib/api/client'
import { floorRead, floorWrite, seg } from '../../tasks/shared/task-api'

/** "All used?" of a basket that was just cut: what is asked, the answer, and its one way back. No answer holds a price. */
const material = { itemId: z.string(), itemColourId: z.string().nullable(), name: z.string(), colour: z.string().nullable(), uom: z.string(), quantity: z.string(), hides: z.number() }
const asked = z.object({ ...material })
export type UsedMaterial = z.infer<typeof asked>
const askSchema = z.object({ bundleId: z.string(), code: z.string(), asks: z.array(asked) })
const saidSchema = z.object({ actId: z.string().nullable(), given: z.array(asked), before: z.boolean() })
export type UsedSaid = z.infer<typeof saidSchema>

/** One number for one material; what is not named is as planned. */
export interface UsedNumber {
  readonly itemId: string
  readonly itemColourId: string | null
  readonly quantity: string
}

export const readUsed = (api: ApiClient, bundleId: string) => floorRead(api, `/production/baskets/${seg(bundleId)}/used`, { schema: askSchema })
export const sayUsed = (api: ApiClient, bundleId: string, numbers: readonly UsedNumber[] | null, idempotencyKey: string) =>
  floorWrite(api, 'POST', `/production/baskets/${seg(bundleId)}/used`, { body: numbers ? { materials: numbers } : {}, schema: saidSchema, idempotencyKey })
export const unsayUsed = (api: ApiClient, actId: string, idempotencyKey: string) =>
  floorWrite(api, 'POST', `/inventory/now/acts/${seg(actId)}/back`, { body: {}, schema: z.object({ actId: z.string() }), idempotencyKey })
