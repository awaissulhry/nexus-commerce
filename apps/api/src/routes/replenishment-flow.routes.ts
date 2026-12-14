/**
 * ISR v2 RE-1 — `GET /api/fulfillment/replenishment/flow`: the buying-flow counts (strip + menu badges, board R00) in
 * one read. Read only. Permission: the `/api/fulfillment/replenishment` prefix rule (replenishment view for a GET).
 * Logic: services/replenishment/flow-counts.service.ts.
 */
import type { FastifyInstance } from 'fastify'
import { readReplenishmentFlow } from '../services/replenishment/flow-counts.service.js'

export default async function replenishmentFlowRoutes(app: FastifyInstance) {
  app.get('/fulfillment/replenishment/flow', async (_req, reply) => {
    try {
      return reply.header('Cache-Control', 'no-store').send(await readReplenishmentFlow())
    } catch (err) {
      return reply.code(500).send({
        code: 'replenishment_flow_failed',
        error: err instanceof Error ? err.message.slice(0, 400) : 'The buying-flow counts could not be read.',
      })
    }
  })
}
