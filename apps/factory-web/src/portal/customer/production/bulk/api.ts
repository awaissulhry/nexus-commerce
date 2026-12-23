import { z } from 'zod'
import { BULK_ASK_KINDS as ASK_KINDS, WITHDRAW_OUTCOMES } from '@nexus/factory-domain/production-brand/bulk'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'

/**
 * F-PR-23a — the calls of the bulk bar on My production beside the urgency marks (production/api.ts: POST /portal/production/urgency,
 * PUT …/urgent-order, POST …/urgency/undo), each answer checked against the API's contracts (modules/production/brand-portal):
 *
 *   POST /portal/production/asks/:batchId/withdraw   Undo of what a Mark urgent asked of us ("Urgent – asked", B-PR-46a): each
 *                                                     request of the batch that still waits is withdrawn; the others are left
 *                                                     with why. Another customer's batch or none: 404 (never named)
 *   POST /portal/production/files/zip                 Download files of N (B-PR-46b): one zip of what we shared on those orders
 *                                                     (their confirmations only for a role that sees prices), or 409 in words at
 *                                                     `problem/<CODE>`
 *
 * Every write carries an Idempotency-Key. Only the customer's own orders are ever named in an answer: an id that is not its own is
 * only counted (`notFound`).
 */

const words = z.object({ it: z.string(), en: z.string() })

export const withdrawAnswerSchema = z.object({
  batchId: z.string(),
  results: z.array(
    z.object({
      requestId: z.string(),
      orderId: z.string(),
      /** The office's own number: never drawn; null from the API (owr-s3-11, plan § 5 walls). */
      number: z.string().nullable(),
      customerRef: z.string().nullable(),
      kind: z.string(),
      /** Withdrawn now. */
      done: z.boolean(),
      outcome: z.enum(WITHDRAW_OUTCOMES),
      words,
    }),
  ),
  replayed: z.boolean(),
})
export type WithdrawAnswer = z.infer<typeof withdrawAnswerSchema>

/** Undo of an asked batch: what still waits for our answer is withdrawn. */
export const withdrawAskBatch = (api: ApiClient, batchId: string, idempotencyKey: string = newIdempotencyKey()): Promise<WithdrawAnswer> =>
  api.post(`/portal/production/asks/${encodeURIComponent(batchId)}/withdraw`, { body: {}, schema: withdrawAnswerSchema, idempotencyKey })

/** Download files of N: the zip's bytes (a read: no key; each file zipped is logged as a download). */
export const downloadFilesZip = (api: ApiClient, orderIds: readonly string[]): Promise<Uint8Array> =>
  api.bytes('/portal/production/files/zip', { method: 'POST', body: { orderIds } })

// ---- F-PR-23b: Ask N ----------------------------------------------------------------------------
//
//   POST /portal/production/asks                      Ask N (B-PR-46a): one request per order, one kind, one batch; each answered
//                                                     by us; nothing asked 409 at `body/orderIds/<i>/<code>`; Undo = …/withdraw above
export { BULK_ASK_KINDS, BULK_REASON_MAX, type BulkAskKind } from '@nexus/factory-domain/production-brand/bulk'

export const askManyAnswerSchema = z.object({
  batchId: z.string(),
  kind: z.enum(ASK_KINDS),
  results: z.array(
    z.object({
      orderId: z.string(),
      /** The office's own number: never drawn; null from the API (owr-s3-11). */
      number: z.string().nullable(),
      customerRef: z.string().nullable(),
      done: z.boolean(),
      requestId: z.string().nullable(),
      /** Why not, as a code (WAITING, NOT_OPEN, PAUSED, NOT_PAUSED, READY, NOT_ASKABLE …); null: asked, or no code. */
      code: z.string().nullable(),
      words,
    }),
  ),
  notFound: z.number(),
  replayed: z.boolean(),
})
export type AskManyAnswer = z.infer<typeof askManyAnswerSchema>

/** Ask N: one kind for every order (a pause says why; a cancel names one of the reasons offered). */
export const askMany = (
  api: ApiClient,
  body: { orderIds: readonly string[]; kind: (typeof ASK_KINDS)[number]; reasonCode?: string; reason?: string },
  idempotencyKey: string = newIdempotencyKey(),
): Promise<AskManyAnswer> => api.post('/portal/production/asks', { body, schema: askManyAnswerSchema, idempotencyKey })
// ---- end F-PR-23b
