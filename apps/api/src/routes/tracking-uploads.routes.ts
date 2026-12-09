/**
 * Outbound T10 — Tracking to channels (the screen's API). Under /api/fulfillment/outbound, so outbound.manage guards
 * every route (lib/auth/permissions-manifest.ts). The reads and writes live in
 * services/fulfillment/tracking-upload-read.service.ts.
 *
 *   GET  /fulfillment/outbound/tracking-uploads                 upload rows, filters, paging, counts per status + missing
 *   GET  /fulfillment/outbound/tracking-uploads/missing         shipments that left with tracking and no upload row
 *   POST /fulfillment/outbound/tracking-uploads/retry           { ids ≤ 200 } → { requeued, skipped:[{id, reason}] }
 *   POST /fulfillment/outbound/tracking-uploads/send-missing    { shipmentIds ≤ 200 } → { queued, results:[…] }
 *
 * The two POSTs only queue: the paced tracking-pushback job sends (hard rule 4). Both need a signed-in user (403
 * without one; the audit names them) and honour an Idempotency-Key (lib/command-idempotency.ts).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { requestUserId } from '../lib/auth/request-permission.js'
import {
  idsFrom,
  listMissingTrackingUploads,
  listTrackingUploads,
  retryTrackingUploads,
  sendMissingTrackingUploads,
} from '../services/fulfillment/tracking-upload-read.service.js'

function fail(fastify: FastifyInstance, reply: FastifyReply, label: string, error: any) {
  const status = typeof error?.statusCode === 'number' && error.statusCode >= 400 && error.statusCode < 500 ? error.statusCode : 500
  if (status === 500) fastify.log.error({ err: error }, `[outbound/tracking-uploads/${label}] failed`)
  return reply.code(status).send({ error: error?.message ?? String(error), ...(error?.code ? { code: error.code } : {}) })
}

export default async function trackingUploadsRoutes(fastify: FastifyInstance) {
  fastify.get('/fulfillment/outbound/tracking-uploads', async (request: FastifyRequest, reply) => {
    try {
      return await listTrackingUploads((request.query ?? {}) as Record<string, unknown>)
    } catch (error) {
      return fail(fastify, reply, 'list', error)
    }
  })

  fastify.get('/fulfillment/outbound/tracking-uploads/missing', async (request: FastifyRequest, reply) => {
    try {
      return await listMissingTrackingUploads((request.query ?? {}) as Record<string, unknown>)
    } catch (error) {
      return fail(fastify, reply, 'missing', error)
    }
  })

  fastify.post('/fulfillment/outbound/tracking-uploads/retry', async (request: FastifyRequest, reply) => {
    try {
      const actor = requestUserId(request)
      return await retryTrackingUploads(idsFrom(request.body, 'ids'), actor)
    } catch (error) {
      return fail(fastify, reply, 'retry', error)
    }
  })

  fastify.post('/fulfillment/outbound/tracking-uploads/send-missing', async (request: FastifyRequest, reply) => {
    try {
      const actor = requestUserId(request)
      return await sendMissingTrackingUploads(idsFrom(request.body, 'shipmentIds'), actor)
    } catch (error) {
      return fail(fastify, reply, 'send-missing', error)
    }
  })
}
