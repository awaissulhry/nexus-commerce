/**
 * ISR v2 RP-4d — `PATCH /api/fulfillment/replenishment/scenarios/:id`: edit a what-if scenario (board R11) with typed
 * params. The list / create / read / delete / run routes stay in fulfillment.routes.ts (W5.3); this file adds only the
 * edit, under the same prefix and so the same permissions (replenishment view / run). The work is in
 * services/replenishment/scenario-edit.service.ts.
 */
import type { FastifyInstance } from 'fastify'
import { sessionActor } from '../lib/auth/request-permission.js'
import { ScenarioEditError, updateScenario } from '../services/replenishment/scenario-edit.service.js'

export default async function replenishmentScenariosRoutes(fastify: FastifyInstance) {
  fastify.patch<{ Params: { id: string } }>('/fulfillment/replenishment/scenarios/:id', async (request, reply) => {
    try {
      return await updateScenario(request.params.id, request.body ?? {}, sessionActor(request))
    } catch (err) {
      if (err instanceof ScenarioEditError) {
        return reply.code(err.status).send({ error: err.message, code: err.code, ...err.extra })
      }
      fastify.log.error({ err }, '[replenishment/scenarios PATCH] failed')
      return reply.code(500).send({ error: err instanceof Error ? err.message.slice(0, 400) : String(err) })
    }
  })
}
