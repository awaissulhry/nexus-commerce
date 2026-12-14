/**
 * RP-5a (S7) — `GET /api/fulfillment/replenishment/health`: one status read for the 11 replenishment jobs (gate env
 * flag as the scheduler sees it, scheduled, next run, last run, last error). Read only; switching a job on or off is
 * done in the scheduler's environment, never here. Permission: the `/api/fulfillment/replenishment` prefix rule
 * (replenishment view for this GET). Logic: services/replenishment/replenishment-health.service.ts.
 */
import type { FastifyInstance } from 'fastify'
import { readReplenishmentHealth } from '../services/replenishment/replenishment-health.service.js'

export default async function replenishmentHealthRoutes(app: FastifyInstance) {
  app.get('/fulfillment/replenishment/health', async (_req, reply) => {
    try {
      return reply.header('Cache-Control', 'no-store').send(await readReplenishmentHealth())
    } catch (err) {
      return reply.code(500).send({
        code: 'replenishment_health_failed',
        error: err instanceof Error ? err.message.slice(0, 400) : 'The job status could not be read.',
      })
    }
  })
}
