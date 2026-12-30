import { z } from 'zod'
import type { ApiClient } from '../../../lib/api/client'
import { floorRead, seg } from '../../tasks/shared/task-api'

/** What a basket is cut from. `why`: the app names no lot, and says what a person of the warehouse must say. No price. */
export const CUT_WHY = ['NONE_HERE', 'SHORT', 'ON_HOLD', 'SEVERAL_LOTS', 'SHADES', 'IN_ROLLS', 'FOR_OTHERS'] as const
const line = z.object({
  itemId: z.string(),
  itemColourId: z.string().nullable(),
  name: z.string(),
  colour: z.string().nullable(),
  uom: z.string(),
  quantity: z.string(),
  /** Cut in its place, by name. */
  instead: z.array(z.string()),
  given: z.boolean(),
  hides: z.number(),
  lots: z.array(z.string()),
  hideCodes: z.array(z.string()),
  places: z.array(z.string()),
  why: z.enum(CUT_WHY).nullable(),
})
export type CutFromLine = z.infer<typeof line>

export const readCutFrom = (api: ApiClient, bundleId: string) =>
  floorRead(api, `/production/baskets/${seg(bundleId)}/cut-from`, { schema: z.object({ bundleId: z.string(), code: z.string(), materials: z.array(line) }) })
