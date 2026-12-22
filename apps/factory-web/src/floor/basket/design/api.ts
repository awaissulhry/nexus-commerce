import { z } from 'zod'
import { browserAddress } from '../../../lib/api/browser-address' // owr-s5-23 step 6: a stored file's address as the browser opens it
import type { ApiClient } from '../../../lib/api/client'
import { floorRead, seg, type TaskOutcome } from '../../tasks/shared/task-api'
import { basketPictureSchema } from '../api'

/**
 * owr-s5-20 step 7 (look W-82 (3) c) — the design sheet's read, on S5's server (`A/modules/production/baskets/design.ts`):
 *
 *   GET /production/baskets/:code/design    the design it is made from (a PDF whole, or a photo in its full size; of its own line, else of the
 *                                           order, else of the product), whether it is made to one person's measures, the product's name and
 *                                           what the basket is, the product's Front and Back pictures (a short link of a
 *                                           file shared with the floor of its site; null: none), the measurements of its size (cm, the
 *                                           approved spec's points in order; none: empty), the details (product, material, size,
 *                                           pieces — owr-s5-20 step 16: the ORDER LINE's quantity, null with none). 404 another site's or customer's basket; 403 a restricted order (need to know)
 * This web's own zod: only what the sheet draws; nothing here carries a price, a customer or a person.
 */

/** owr-s5-23 step 6: Front / Back `src` as the browser opens it (`browserAddress`: the local store's API path through this app's `/api`). */
const picture = z.object({ fileId: z.string(), src: z.string().transform(browserAddress), expiresAt: z.string().nullable().catch(null) })

export const basketDesignSchema = z.object({
  bundleId: z.string(),
  code: z.string(),
  product: z.string().nullable().catch(null),
  label: z.string().nullable().catch(null),
  design: basketPictureSchema.nullable().catch(null),
  front: picture.nullable().catch(null),
  back: picture.nullable().catch(null),
  measurements: z.array(z.object({ code: z.string(), name: z.string(), nameI18n: z.record(z.string(), z.string()).catch({}), cm: z.string() })).catch([]),
  /** Made to measure: no table (the measurements are on the paper). */
  toMeasure: z.object({ paper: z.boolean() }).nullable().optional(),
  details: z.object({ product: z.string().nullable().catch(null), material: z.string().nullable().catch(null), size: z.string().nullable().catch(null), pieces: z.number().int().nullable().catch(null) }),
})

export type BasketDesign = z.infer<typeof basketDesignSchema>
export type DesignPicture = NonNullable<BasketDesign['front']>

/** The basket's design sheet (its card code, or its id). */
export const readBasketDesign = (api: ApiClient, code: string): Promise<TaskOutcome<BasketDesign>> => floorRead(api, `/production/baskets/${seg(code)}/design`, { schema: basketDesignSchema })
