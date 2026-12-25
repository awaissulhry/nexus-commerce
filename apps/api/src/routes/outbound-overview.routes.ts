/**
 * Outbound v2 visual pass (B1) — the count reads behind the pipeline strip, the menu badges and the today bar. Under
 * /api/fulfillment/outbound, so outbound.manage guards both (lib/auth/permissions-manifest.ts). The reads live in
 * services/fulfillment/outbound-overview.service.ts (this file holds no database call).
 *
 *   GET /fulfillment/outbound/pipeline   OutboundPipeline (counts per strip node + late, tabs, reasons, tracking)
 *   GET /fulfillment/outbound/today      OutboundToday (the Rome day: done, due, per hour, labels)
 *   POST /fulfillment/outbound/today/close   the day is closed: one line in the history, by whom and when
 *
 * The two reads answer `Cache-Control: private, max-age=15`; the web refreshes them on the Outbound SSE.
 */
import type { FastifyInstance, FastifyReply } from 'fastify'
import { requestUserId } from '../lib/auth/request-permission.js'
import { closeOutboundDay, outboundPipeline, outboundToday } from '../services/fulfillment/outbound-overview.service.js'

const CACHE = 'private, max-age=15'

function fail(fastify: FastifyInstance, reply: FastifyReply, label: string, error: any) {
  fastify.log.error({ err: error }, `[outbound/${label}] failed`)
  return reply.code(500).send({ error: error?.message ?? String(error) })
}

export default async function outboundOverviewRoutes(fastify: FastifyInstance) {
  fastify.get('/fulfillment/outbound/pipeline', async (_request, reply) => {
    try {
      const answer = await outboundPipeline()
      reply.header('Cache-Control', CACHE)
      return answer
    } catch (error) {
      return fail(fastify, reply, 'pipeline', error)
    }
  })

  fastify.get('/fulfillment/outbound/today', async (_request, reply) => {
    try {
      const answer = await outboundToday()
      reply.header('Cache-Control', CACHE)
      return answer
    } catch (error) {
      return fail(fastify, reply, 'today', error)
    }
  })

  fastify.post('/fulfillment/outbound/today/close', async (request, reply) => {
    const userId = requestUserId(request)
    try {
      return { closed: await closeOutboundDay(userId) }
    } catch (error) {
      return fail(fastify, reply, 'today/close', error)
    }
  })
}
