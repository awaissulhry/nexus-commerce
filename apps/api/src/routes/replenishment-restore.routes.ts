/**
 * ISR v2 R — `POST /api/fulfillment/replenishment/recommendations/restore` { recommendationIds }: bring dismissed
 * suggestions back (Undo after Dismiss, Bring back in the dismissed list). Permission: the `/api/fulfillment/replenishment`
 * prefix rule (replenishment run for a write, as Dismiss). Logic: services/replenishment-recommendation.service.ts.
 */
import type { FastifyInstance } from 'fastify'
import { restoreRecommendations } from '../services/replenishment-recommendation.service.js'

const MAX = 1000

export default async function replenishmentRestoreRoutes(app: FastifyInstance) {
  app.post('/fulfillment/replenishment/recommendations/restore', async (req, reply) => {
    const ids = (req.body as { recommendationIds?: unknown } | null)?.recommendationIds
    if (!Array.isArray(ids) || ids.length === 0 || !ids.every((id) => typeof id === 'string' && id)) {
      return reply.code(400).send({ error: 'recommendationIds must be a non-empty array' })
    }
    if (ids.length > MAX) return reply.code(400).send({ error: `Maximum ${MAX} suggestions per restore call` })
    try {
      return await restoreRecommendations(ids as string[])
    } catch (err) {
      req.log.error({ err }, '[replenishment/recommendations/restore] failed')
      return reply.code(500).send({ error: err instanceof Error ? err.message : String(err) })
    }
  })
}
