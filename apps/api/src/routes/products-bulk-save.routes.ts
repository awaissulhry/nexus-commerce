/**
 * POST /api/products/bulk-save — the product sheet's save for one OPERATION (a fill, a paste, an undo).
 *
 *   Body:   { operationId?, startDrafts?, units: [{ key, changes, marketplaceContexts?, expectedVersion? }, …] }
 *           Each unit is exactly one `PATCH /api/products/bulk` body plus the client's `key` for it.
 *           `startDrafts: false` (the bulk page, SAFE-2): a channel change where the product has no listing is refused.
 *   Answer: 200 { operationId, saved, failed, elapsedMs, sends: { queued, held, refused, refusedBy }, units: [{ key, status, body }] }
 *           — `sends` (SAFE-2): what the saved units sent to the channels (`outbound-tally.ts`); `operationId` is the
 *           client's, else one made for the operation, and is stamped on every `BulkOperation` row it wrote.
 *           — whenever the transaction committed, even if some units were refused. A unit's `status`/`body` are what
 *           its own PATCH would have answered. A whole-operation failure (the database unreachable, a race lost three
 *           times) answers 5xx with `nothingSaved: true` — the transaction rolled back, so the client can say "not saved"
 *           rather than "unknown". A 5xx WITHOUT that flag (a proxy, a crash before the handler) proves nothing.
 *
 * One request per operation, so the rate limit counts operations, not cells. RBAC: a POST under `/api/products` maps to
 * `products:edit` (permissions-manifest.ts, the `/api/products` prefix rule). The business profile comes from the same
 * request hook as every other route, so every read and write inside is row-level secured.
 *
 * `Idempotency-Key` (the client sends its `operationId`) is honoured by `command-idempotency.ts`: a resent operation
 * after a lost connection is answered from the stored result, never applied twice.
 *
 * Why it exists and what it guarantees: `services/products/bulk-save.service.ts`.
 */
import type { FastifyPluginAsync } from 'fastify'

import { transactionMustRestart } from '../lib/database-context.js'
import { applyProductBulkSave, BulkSaveError, parseBulkSaveInput } from '../services/products/bulk-save.service.js'
import { permissionCheckerFor } from './studio-matrix.routes.js'

const productsBulkSaveRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.post('/products/bulk-save', {
    // A 2,000-row paste with long descriptions is a few MB; the row route's 5 MB was sized for one row's typing burst.
    bodyLimit: 16 * 1024 * 1024,
    config: { rateLimit: { max: 120, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    let input
    try {
      input = parseBulkSaveInput(request.body)
    } catch (error) {
      if (error instanceof BulkSaveError) return reply.code(error.statusCode).send(error.details)
      throw error
    }
    let result
    try {
      result = await applyProductBulkSave(input, {
        formulaCascade: false,
        userId: (request as { authUser?: { id?: string } }).authUser?.id,
        ip: request.ip,
        logger: request.log,
        can: permissionCheckerFor(request), // S1 (F4, F5) — a price or a cost needs its own permission; also holds the Amazon offer price columns
        readinessAfterResponse: true, // editing speed — a whole family's readiness is rebuilt after the answer (pim/readiness-after-response.ts)
      })
    } catch (error) {
      // Nothing of the operation is stored. Say whether sending it again can work: a lost race or a busy pool can.
      const code = (error as { code?: string }).code
      request.log.error({ err: error, operationId: input.operationId, units: input.units.length }, '[products/bulk-save] operation failed')
      if (transactionMustRestart(error) || code === 'P2028' || code === 'P2024') {
        return reply.code(503).header('retry-after', '2').send({ error: 'The database was busy. Nothing of this change was saved. Try again.', retryable: true, nothingSaved: true })
      }
      return reply.code(500).send({ error: 'Nothing of this change was saved.', detail: error instanceof Error ? error.message : String(error), nothingSaved: true })
    }
    request.log.info({ operationId: result.operationId, units: result.units.length, saved: result.saved, failed: result.failed, elapsedMs: result.elapsedMs },
      '[products/bulk-save] operation saved')
    return result
  })
}

export default productsBulkSaveRoutes
