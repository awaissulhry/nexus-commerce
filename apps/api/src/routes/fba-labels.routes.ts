/**
 * FBA v3 FB-16 — the label run of an FBA send (boards design/fba-v3/F55 Labels, F55 phone, F56). Zero database calls
 * (check-route-prisma-ratchet): parse, call services/fba-inbound/labels.service.ts, map a thrown FbaLabelsError to
 * `{ ok: false, code, error, ...details }`.
 *
 *   GET  /api/fba/inbound/plans/:planId/labels          → 200 FbaLabelsView (the rows in print order, the last run kept;
 *        no Amazon call) · 404
 *   POST /api/fba/inbound/plans/:planId/labels   (Idempotency-Key) { boxIds?, kinds? } → 200 FbaLabelsBuildAnswer (one merged PDF
 *        kept as proof: item labels — known FNSKU here, new SKUs by Amazon's createMarketplaceItemLabels (held while
 *        Amazon writes are off) — box labels, Heavy labels; pallet labels + bill of lading Coming later)
 *        · 400 REFUSED · 404 · 409 WRONG_STATE / NOTHING_TO_PRINT · 502 AMAZON_REFUSED · 503 STORAGE_OFF
 *   GET  /api/fba/inbound/plans/:planId/labels/pdf      → 302 to the last merged PDF kept · 404 NOT_BUILT
 *
 * Permission: under `/api/fba/inbound` → `inbound.manage` read and write (permissions-manifest.ts, no change). Who = the
 * session user, never a body field.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { sessionActor } from '../lib/auth/request-permission.js'
import type { FbaAutoActor } from '../services/fba-automation/common.js'
import { FbaLabelsError, buildLabels, labelsPdfLink, readLabels, type FbaLabelsBuildBody } from '../services/fba-inbound/labels.service.js'

function actorOf(request: FastifyRequest): FbaAutoActor {
  const userId = sessionActor(request) ?? null
  return { actor: request.authUser?.email ?? userId ?? 'fba-labels', userId }
}

function failed(reply: FastifyReply, error: unknown) {
  if (error instanceof FbaLabelsError) return reply.code(error.httpStatus).send({ ok: false, code: error.code, error: error.message, ...error.details })
  reply.request.log.error({ route: reply.request.routeOptions.url, message: error instanceof Error ? error.message : String(error) }, '[fba-labels] failed')
  return reply.code(500).send({ ok: false, code: 'FAILED', error: error instanceof Error ? error.message.slice(0, 400) : String(error) })
}

async function answer<T>(reply: FastifyReply, work: () => Promise<T>) {
  try {
    return reply.code(200).send(await work())
  } catch (error) {
    return failed(reply, error)
  }
}

const bodyOf = <T>(request: FastifyRequest): T => ((request.body && typeof request.body === 'object' ? request.body : {}) as T)

export default async function fbaLabelsRoutes(app: FastifyInstance) {
  app.get('/fba/inbound/plans/:planId/labels', async (request, reply) => {
    const { planId } = request.params as { planId: string }
    return answer(reply, () => readLabels(planId))
  })

  app.post('/fba/inbound/plans/:planId/labels', async (request, reply) => {
    const { planId } = request.params as { planId: string }
    return answer(reply, () => buildLabels(planId, bodyOf<FbaLabelsBuildBody>(request), actorOf(request)))
  })

  app.get('/fba/inbound/plans/:planId/labels/pdf', async (request, reply) => {
    const { planId } = request.params as { planId: string }
    try {
      const { url } = await labelsPdfLink(planId)
      return reply.redirect(url, 302)
    } catch (error) {
      return failed(reply, error)
    }
  })
}
