/**
 * Publish on a day: a publish that a person reviewed in the publish window goes out at a day and an hour they chose.
 *
 *   GET  /api/publish-plans?productId=     { on, timeZone, today, lastDay, plans, more }                          products.view
 *   POST /api/publish-plans                body { day, time, zone, plan }: one product, `plan` as for /publication-batches,
 *                                          or { day, time, zone, batchId }: many products, the check that waits   → { plans, left }
 *   POST /api/publish-plans/move           body { plans: [{ id, version }], day, time, zone }                      → { done, left }
 *   POST /api/publish-plans/take-back      body { plans: [{ id, version }] }                                       → { done, left }
 *
 * Every POST needs products.publish, as publishing now does, and a signed-in person: the plan goes out in their name. Nothing here
 * talks to a channel; the hour is the job's (jobs/planned-publish.job.ts). No database access here: the services own it.
 */
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify'
import { requestUserId } from '../lib/auth/request-permission.js'
import { listPlans, movePlans, planPublish, takeBackPlans } from '../services/publish-plan/plans.service.js'

const CODES: Record<number, string> = { 400: 'invalid_request', 403: 'forbidden', 404: 'not_found', 409: 'conflict', 422: 'refused' }

/** The refusals of planning and of the publish door carry their status and their words; anything else is ours and says so. */
async function answer(request: FastifyRequest, reply: FastifyReply, work: () => Promise<unknown>, status = 200) {
  reply.header('Cache-Control', 'no-store')
  try { return reply.code(status).send(await work()) } catch (error) {
    const e = error as { statusCode?: unknown; code?: unknown; message?: unknown }
    if (typeof e?.statusCode === 'number' && e.statusCode >= 400 && e.statusCode < 500)
      return reply.code(e.statusCode).send({ error: typeof e.code === 'string' ? e.code : CODES[e.statusCode] ?? 'refused', message: String(e.message ?? '') })
    request.log.error({ err: error }, 'planned publish request failed')
    return reply.code(500).send({ error: 'planned_publish_failed', message: 'This did not work. Look at the plans before you try again.' })
  }
}

const publishPlansRoutes: FastifyPluginAsync = async fastify => {
  fastify.get<{ Querystring: { productId?: string } }>('/publish-plans', (request, reply) => answer(request, reply, () => listPlans({ productId: request.query.productId })))
  fastify.post('/publish-plans', (request, reply) => answer(request, reply, () => planPublish(request.body, requestUserId(request)), 201))
  fastify.post('/publish-plans/move', (request, reply) => answer(request, reply, () => movePlans(request.body, requestUserId(request))))
  fastify.post('/publish-plans/take-back', (request, reply) => answer(request, reply, () => takeBackPlans(request.body, requestUserId(request))))
}

export default publishPlansRoutes
