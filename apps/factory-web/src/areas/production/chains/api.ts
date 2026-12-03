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
 *   owb-fl-lm16 (look row 30; P/lines.js chainSelBar): the office counts at a cell on someone's behalf —
 *     GET  /production/chains/:lineId/on-behalf   → { subject, who: [{ id, name }] } (403: the reader may not count here: no tap)
 *     POST /production/chains/report-on-behalf    { lineId, operationId, workOrderSizeId, workerId? | stationId?, all?, clientEventId }
 *                                                  → { reports: [{ scan, bundle }], pieces, replayed, stopped }
 *   owr-s5-2 step 4 (R6 D1; P/lines.js chainSelBar "−12"): the office person takes back their OWN last count, right after it —
 *     POST /production/chains/take-back-on-behalf { lineId, scanId, clientEventId } → { scan, undoes, replayed }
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
  // owr-s5-f2 (FLOOR finish audit row 5): + nameI18n — the step's own names by locale (absent: an older answer, none).
  steps: z.array(z.object({ operationId: z.string(), name: z.string(), nameI18n: z.record(z.string(), z.string()).optional().default({}).catch({}), department: departmentSchema.nullable().optional(), waiting: z.number(), done: z.number(), slowest: z.boolean() })),
  lots: z.array(
    z.object({
      workOrderSizeId: z.string(),
      model: z.string(),
      /** owr-s5-20 step 11b (look W-8 (2b)): the model's name ("Hoodie"); null or absent (a server before it): the item label `model`. */
      modelName: z.string().nullable().optional(),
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

// ---- owb-fl-lm16 (look row 30; P/lines.js chainSelBar): the office counts at a cell on someone's behalf ---------------------------------

/** Who a count may name: the site's people who may be named (a WORKER site), the chain's stations (a STATION site). */
export const behalfSchema = z.object({ subject: z.enum(['WORKER', 'STATION']), who: z.array(z.object({ id: z.string(), name: z.string() })) })
export type ChainBehalf = z.infer<typeof behalfSchema>

/** What a count answered: the bundles counted (a resend: those counted first), their pieces, and why "All done" stopped (null: it did not). */
export const countSchema = z.object({
  reports: z.array(z.object({ scan: z.object({ id: z.string() }).nullable(), bundle: z.object({ id: z.string(), code: z.string(), quantity: z.number() }) })),
  pieces: z.number(),
  replayed: z.boolean(),
  stopped: z.object({ code: z.string(), message: z.string(), fix: z.string() }).nullable(),
})
export type ChainCounted = z.infer<typeof countSchema>

export interface CountBody {
  readonly lineId: string
  readonly operationId: string
  readonly workOrderSizeId: string
  readonly workerId?: string
  readonly stationId?: string
  readonly all?: true
  /** One send's own id (a resend counts nothing again). */
  readonly clientEventId: string
}

export const readBehalf = (api: ApiClient, lineId: string, signal?: AbortSignal) => api.get(`/production/chains/${encodeURIComponent(lineId)}/on-behalf`, { schema: behalfSchema, signal })

/** "+12 (a bundle)" or "All done" for the person or station picked: one send, its own idempotency key. */
export const countOnBehalf = (api: ApiClient, body: CountBody) => api.post('/production/chains/report-on-behalf', { body, schema: countSchema, idempotencyKey: body.clientEventId })

// ---- owr-s5-2 step 4 (R6 D1; look S5 row 30; P/lines.js chainSelBar "−12") -------------------------------------------------------

/** What a take-back answered: the UNDO row, the count it takes back. */
export const takenBackSchema = z.object({ scan: z.object({ id: z.string() }), undoes: z.string(), replayed: z.boolean() })
export type ChainTakenBack = z.infer<typeof takenBackSchema>

export interface TakeBackBody {
  readonly lineId: string
  /** The count's scan (the count's answer). */
  readonly scanId: string
  /** One send's own id (a resend takes back nothing again). */
  readonly clientEventId: string
}

/** "−12": the office person's own last count taken back, one send with its own idempotency key. */
export const takeBackCount = (api: ApiClient, body: TakeBackBody) => api.post('/production/chains/take-back-on-behalf', { body, schema: takenBackSchema, idempotencyKey: body.clientEventId })
