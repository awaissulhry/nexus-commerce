import { z } from 'zod'
import type { ApiClient } from '../../../lib/api/client'
import { floorRead, floorWrite, seg } from '../../tasks/shared/task-api'

/** "All used?" of a basket that was just cut: what is asked, the answer, and its one way back. No answer holds a price. */
const name = { itemId: z.string(), itemColourId: z.string().nullable(), name: z.string(), colour: z.string().nullable(), uom: z.string() }
const hide = z.object({ hideId: z.string(), code: z.string(), quantity: z.string(), lot: z.string().nullable(), place: z.string().nullable() })
export type UsedHide = z.infer<typeof hide>
/** `planned`: by the plan, for this basket. `quantity`: what leaves the stock with a yes; a hide goes whole. */
const asked = z.object({ ...name, planned: z.string(), quantity: z.string(), /** Kept hide by hide: the hides a yes takes (none: the person says which), and what one may choose from. */ byHide: z.boolean(), hideIds: z.array(z.string()), hides: z.array(hide) })
export type UsedMaterial = z.infer<typeof asked>
const went = z.object({ ...name, quantity: z.string(), hides: z.number(), hideCodes: z.array(z.string()), short: z.string() })
export type UsedGone = z.infer<typeof went>
const left = z.object({ ...name })
export type UsedLeft = z.infer<typeof left>
const askSchema = z.object({ bundleId: z.string(), code: z.string(), asks: z.array(asked), /** Somebody answered for this basket, and the answer stands. */ answered: z.boolean() })
const saidSchema = z.object({ actId: z.string().nullable(), given: z.array(went), leftOut: z.array(left), before: z.boolean() })
export type UsedSaid = z.infer<typeof saidSchema>

/** One answer for one material: how much, or which hides. What is not named is as planned. */
export interface UsedNumber {
  readonly itemId: string
  readonly itemColourId: string | null
  readonly quantity?: string
  readonly hideIds?: readonly string[]
}

export const readUsed = (api: ApiClient, bundleId: string) => floorRead(api, `/production/baskets/${seg(bundleId)}/used`, { schema: askSchema })
export const sayUsed = (api: ApiClient, bundleId: string, numbers: readonly UsedNumber[] | null, sure: boolean, idempotencyKey: string) =>
  floorWrite(api, 'POST', `/production/baskets/${seg(bundleId)}/used`, { body: numbers ? { materials: numbers, ...(sure ? { sure } : {}) } : {}, schema: saidSchema, idempotencyKey })
export const unsayUsed = (api: ApiClient, actId: string, idempotencyKey: string) =>
  floorWrite(api, 'POST', `/inventory/now/acts/${seg(actId)}/back`, { body: {}, schema: z.object({ actId: z.string() }), idempotencyKey })
