/**
 * Outbound T13 — POST /api/fulfillment/outbound/ship-by/backfill { dryRun = true, since?, channel?, limit? }.
 * Under /api/fulfillment/outbound, so outbound.manage guards it (lib/auth/permissions-manifest.ts). A signed-in user
 * is required (403 without one) for the dry run too; the real run's audit rows name them. The Owner runs it, dry run
 * first. Not a command route: a repeated real run changes nothing (idempotent by construction), so it needs no
 * Idempotency-Key. The work lives in services/fulfillment/ship-by-backfill.service.ts.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { requestUserId } from '../lib/auth/request-permission.js'
import { parseShipByBackfillInput, runShipByBackfill, type ShipByBackfillReads } from '../services/fulfillment/ship-by-backfill.service.js'

export default async function shipByBackfillRoutes(fastify: FastifyInstance, opts: { reads?: ShipByBackfillReads } = {}) {
  fastify.post('/fulfillment/outbound/ship-by/backfill', async (request: FastifyRequest, reply) => {
    try {
      const actor = requestUserId(request)
      return await runShipByBackfill(parseShipByBackfillInput(request.body), actor, opts.reads)
    } catch (error: any) {
      const status = typeof error?.statusCode === 'number' && error.statusCode >= 400 && error.statusCode < 500 ? error.statusCode : 500
      if (status === 500) fastify.log.error({ err: error }, '[outbound/ship-by/backfill] failed')
      return reply.code(status).send({ error: error?.message ?? String(error), ...(error?.code ? { code: error.code } : {}) })
    }
  })
}
