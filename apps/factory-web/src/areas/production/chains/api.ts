import { z } from 'zod'
import { ORDER_LIFE } from '@nexus/factory-domain/sales/order-life'
import type { ApiClient } from '../../../lib/api/client'
import { departmentSchema } from '../baskets/api'

/**
 * owb-fl9 step 3 — the office's Chains (contract common § 3 "fl4", server B): the chains (a `Line` with its work orders) and one chain's
 * lots × steps, with the slowest step. This web's own zod: what the page draws is required, the rest optional.
 *
 *   GET /production/chains                   → { lines: [{ id, code, name, workOrders }] }
 *   GET /production/chains/:lineId?operationId= → { line, order, steps: [{ operationId, name, department, waiting, done, slowest }],
 *                                                lots: [{ workOrderSizeId, model, size, quantity, bundleSize, perStep: [{ operationId, done,
 *                                                waiting }] }] } (owb-fl-lm11: `order`, `quantity`, `bundleSize`)
 *   owb-fl-lm14 (look row 30): `pictures` (the head card's models) and each lot's `picture` — the server's owb-fl-lm8 fields (the office
 *   reads the order's chosen picture); one with no address yet (`src` null) is no picture.
 */

/** owb-fl-lm14 (P/lines.js chainHead `orderPics(o, 84)`, chainMatrix `pic(…, 34)`): an order's picture as the office may see it. */
const chainPicture = z.object({ fileId: z.string(), src: z.string().nullable() })
const pictureOrNull = z.preprocess((value) => (value && typeof value === 'object' && (value as { src?: unknown }).src == null ? null : value), z.object({ fileId: z.string(), src: z.string() }).nullable())
export type ChainPicture = { readonly fileId: string; readonly src: string }

export const linesSchema = z.object({ lines: z.array(z.object({ id: z.string(), code: z.string(), name: z.string(), workOrders: z.number().optional() })) })
export type ChainLine = z.infer<typeof linesSchema>['lines'][number]

export const chainSchema = z.object({
  line: z.object({ id: z.string(), code: z.string().optional(), name: z.string() }),
  /**
   * owb-fl-lm11 (look row 30; P/lines.js chainHead): the ONE order every lot belongs to — its office number, its customer's CODE, its
   * subject and its life word; null: none or several (the head says the line's name); absent: an older answer. owb-fl-lm13 (look row
   * 30): `customerName` — the customer's NAME, for the office only and only for a customer the reader reaches (null otherwise).
   */
  order: z
    .object({ salesOrderId: z.string(), number: z.string(), customerCode: z.string().nullable(), customerName: z.string().nullable().optional(), subject: z.string().nullable(), life: z.enum(ORDER_LIFE) })
    .nullable()
    .optional(),
  /** owb-fl-lm14: the pictures of the line's orders (distinct, at most a few), as the office may see them; absent: an older answer. */
  pictures: z
    .array(chainPicture)
    .transform((list) => list.flatMap((picture): ChainPicture[] => (picture.src ? [{ fileId: picture.fileId, src: picture.src }] : [])))
    .optional(),
  steps: z.array(z.object({ operationId: z.string(), name: z.string(), department: departmentSchema.nullable().optional(), waiting: z.number(), done: z.number(), slowest: z.boolean() })),
  lots: z.array(
    z.object({
      workOrderSizeId: z.string(),
      model: z.string(),
      size: z.string(),
      /** The lot's pieces (when the server gives them: "done of all"). */
      quantity: z.number().optional(),
      /** One bundle's pieces (the "+12"), when the server gives it; owb-fl-lm11: null when the lot has no bundle yet. */
      bundleSize: z.number().nullable().optional(),
      perStep: z.array(z.object({ operationId: z.string(), done: z.number(), waiting: z.number() })),
      /** owb-fl-lm14: the lot's picture (its order's); null: none. */
      picture: pictureOrNull.optional(),
    }),
  ),
})
export type Chain = z.infer<typeof chainSchema>
export type ChainLot = Chain['lots'][number]
export type ChainStep = Chain['steps'][number]

export const readLines = (api: ApiClient, signal?: AbortSignal) => api.get('/production/chains', { schema: linesSchema, signal })

export const readChain = (api: ApiClient, lineId: string, operationId?: string | null, signal?: AbortSignal) =>
  api.get(`/production/chains/${encodeURIComponent(lineId)}`, { query: { operationId: operationId ?? undefined }, schema: chainSchema, signal })
