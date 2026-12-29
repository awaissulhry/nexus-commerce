/**
 * RP-5a (S7) — `GET /api/fulfillment/replenishment/health`: one status read for the 11 replenishment jobs (gate env
 * flag as the scheduler sees it, scheduled, next run, last run, last error). Read only; switching a job on or off is
 * done in the scheduler's environment, never here. Permission: the `/api/fulfillment/replenishment` prefix rule
 * (replenishment view for this GET). Logic: services/replenishment/replenishment-health.service.ts.
 *
 *   GET …/forecast-methods                        the method of each kind of SKU, its pin and how far it was off
 *   PUT …/forecast-methods/:kind { to, from }     pin a method, or take the pin away (to: null); needs "Run replenishment"
 *   GET …/forecast-methods/test?kind=&method=     one method against the one of now on the last 30 days; saves nothing
 *   Logic: services/replenishment/forecast-methods.service.ts.
 */
import type { FastifyInstance, FastifyReply } from 'fastify'
import { sessionActor } from '../lib/auth/request-permission.js'
import { ForecastMethodError, pinMethod, readForecastMethods, testMethod } from '../services/replenishment/forecast-methods.service.js'
import { readReplenishmentHealth } from '../services/replenishment/replenishment-health.service.js'

async function methods(reply: FastifyReply, work: () => Promise<unknown>) {
  try { return await work() } catch (err) {
    if (err instanceof ForecastMethodError) return reply.code(err.statusCode).send({ code: err.code, error: err.message })
    return reply.code(500).send({ code: 'forecast_methods_failed', error: err instanceof Error ? err.message.slice(0, 400) : 'The forecast methods could not be read.' })
  }
}

export default async function replenishmentHealthRoutes(app: FastifyInstance) {
  app.get('/fulfillment/replenishment/forecast-methods', async (_req, reply) => methods(reply, readForecastMethods))
  app.get<{ Querystring: { kind?: string; method?: string } }>('/fulfillment/replenishment/forecast-methods/test', async (request, reply) => methods(reply, () => testMethod(request.query.kind, request.query.method)))
  app.put<{ Params: { kind: string } }>('/fulfillment/replenishment/forecast-methods/:kind', async (request, reply) =>
    methods(reply, () => pinMethod(request.params.kind, { to: null, from: null, ...((request.body ?? {}) as object) } as { to: unknown; from: unknown }, sessionActor(request) ?? null)))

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
