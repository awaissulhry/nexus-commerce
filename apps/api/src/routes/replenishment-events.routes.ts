/**
 * ISR v2 RP-4a — the Replenishment events editor (board R13). CUSTOM retail events only; events from Pricing,
 * promotions and ads answer 409 EVENT_READ_ONLY with the hint "Open in Pricing".
 *
 *   GET    /api/fulfillment/replenishment/events            every event (?includeInactive=true adds switched-off ones)
 *   POST   /api/fulfillment/replenishment/events            create a CUSTOM event (COMMAND_SCOPES: one per press)
 *   PATCH  /api/fulfillment/replenishment/events/:id        change it; needs expectedUpdatedAt (409 STALE_EVENT)
 *   DELETE /api/fulfillment/replenishment/events/:id        remove it (?expectedUpdatedAt= optional)
 *
 * Permissions: replenishment view / run (permissions-manifest `/api/fulfillment/replenishment`). Who did it comes from
 * the session, never the body. The route parses and maps errors; the work is in
 * services/replenishment/retail-events.service.ts.
 */
import type { FastifyInstance, FastifyReply } from 'fastify'
import { sessionActor } from '../lib/auth/request-permission.js'
import {
  RetailEventEditError,
  createRetailEvent,
  deleteRetailEvent,
  listRetailEvents,
  updateRetailEvent,
} from '../services/replenishment/retail-events.service.js'

function sendError(reply: FastifyReply, err: unknown, log: { error: (o: object, m: string) => void }, where: string) {
  if (err instanceof RetailEventEditError) {
    return reply.code(err.status).send({ error: err.message, code: err.code, ...err.extra })
  }
  log.error({ err }, `[replenishment/events] ${where} failed`)
  return reply.code(500).send({ error: err instanceof Error ? err.message.slice(0, 400) : String(err) })
}

export default async function replenishmentEventsRoutes(fastify: FastifyInstance) {
  fastify.get('/fulfillment/replenishment/events', async (request, reply) => {
    const q = (request.query ?? {}) as { includeInactive?: string }
    try {
      return await listRetailEvents({ includeInactive: q.includeInactive === 'true' })
    } catch (err) {
      return sendError(reply, err, fastify.log, 'list')
    }
  })

  fastify.post('/fulfillment/replenishment/events', async (request, reply) => {
    try {
      return reply.code(201).send(await createRetailEvent(request.body ?? {}, sessionActor(request)))
    } catch (err) {
      return sendError(reply, err, fastify.log, 'create')
    }
  })

  fastify.patch<{ Params: { id: string } }>('/fulfillment/replenishment/events/:id', async (request, reply) => {
    try {
      return await updateRetailEvent(request.params.id, request.body ?? {}, sessionActor(request))
    } catch (err) {
      return sendError(reply, err, fastify.log, 'update')
    }
  })

  fastify.delete<{ Params: { id: string }; Querystring: { expectedUpdatedAt?: string } }>(
    '/fulfillment/replenishment/events/:id',
    async (request, reply) => {
      try {
        // A JSON answer (not 204) so a resend with the same Idempotency-Key replays it instead of answering 404.
        return await deleteRetailEvent(request.params.id, request.query?.expectedUpdatedAt, sessionActor(request))
      } catch (err) {
        return sendError(reply, err, fastify.log, 'delete')
      }
    },
  )
}
