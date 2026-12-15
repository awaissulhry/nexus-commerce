/**
 * FBA v3 FB-19 — receiving reconcile + the claim draft of an FBA shipment (boards design/fba-v3/F57 Receiving, F59 states,
 * Inbound I20). Amazon has no claim API: a person files the claim in Seller Central and types the case id back. Nothing
 * here calls Amazon or writes an FBA quantity. Zero database calls (check-route-prisma-ratchet): parse, call
 * services/fba-inbound/claims.service.ts, map a thrown FbaClaimError to `{ ok: false, code, error }`.
 *
 *   GET   /api/fba/inbound/shipments/:id/reconcile → 200 FbaShipmentReconcile (sent / received / difference per SKU, the
 *         boxes that held it, Amazon receiving closed?, the claim if any) · 404
 *   GET   /api/fba/inbound/shipments/:id/claim     → 200 FbaClaimView · 404 (no claim yet)
 *   POST  /api/fba/inbound/shipments/:id/claim     (Idempotency-Key) { version? } → 201 { claim, created: true } · 200
 *         { claim, created: false } (refreshed) · 409 NOT_SHIPPED / NO_GAP / WRONG_STATE (filed: frozen) / CONFLICT · 400
 *   GET   /api/fba/inbound/claims/:id              → 200 FbaClaimView · 404
 *   PATCH /api/fba/inbound/claims/:id              (Idempotency-Key) { version, reason?, note?, amazonText?, expectedCents?,
 *         deadlineAt? } → 200 FbaClaimView · 409 CONFLICT "Changed by someone else" · 409 WRONG_STATE · 400
 *   POST  /api/fba/inbound/claims/:id/file         (Idempotency-Key) { version, caseId } → 200 { claim, warnings } · 403
 *         (no signed-in person) · 409 · 400
 *   POST  /api/fba/inbound/claims/:id/resolve      (Idempotency-Key) { version, outcome: RESOLVED | REJECTED,
 *         reimbursedCents?, resolution? } → 200 FbaClaimView · 403 · 409 · 400
 *
 * `:id` of the shipment routes = FBAShipment.id (as POST …/shipments/:id/shipped). Permission: under `/api/fba/inbound` →
 * `inbound.manage` read and write (permissions-manifest.ts, no change), like every FBA send route. Who = the session
 * user, never a body field.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { sessionActor } from '../lib/auth/request-permission.js'
import type { FbaAutoActor } from '../services/fba-automation/common.js'
import {
  FbaClaimError, changeClaim, draftClaim, fileClaim, readClaim, readShipmentClaim, reconcileShipment, resolveClaim,
} from '../services/fba-inbound/claims.service.js'

function actorOf(request: FastifyRequest): FbaAutoActor {
  const userId = sessionActor(request) ?? null
  return { actor: request.authUser?.email ?? userId ?? 'fba-claims', userId }
}

async function answer<T>(reply: FastifyReply, work: () => Promise<T>, status: (value: T) => number = () => 200) {
  try {
    const value = await work()
    return reply.code(status(value)).send(value)
  } catch (error) {
    if (error instanceof FbaClaimError) return reply.code(error.httpStatus).send({ ok: false, code: error.code, error: error.message })
    reply.request.log.error({ route: reply.request.routeOptions.url, message: error instanceof Error ? error.message : String(error) }, '[fba-claims] failed')
    return reply.code(500).send({ ok: false, code: 'FAILED', error: error instanceof Error ? error.message.slice(0, 400) : String(error) })
  }
}

const bodyOf = (request: FastifyRequest): Record<string, unknown> =>
  (request.body && typeof request.body === 'object' ? request.body : {}) as Record<string, unknown>
const idOf = (request: FastifyRequest): string => (request.params as { id: string }).id

export default async function fbaClaimsRoutes(app: FastifyInstance) {
  app.get('/fba/inbound/shipments/:id/reconcile', async (request, reply) => answer(reply, () => reconcileShipment(idOf(request))))

  app.get('/fba/inbound/shipments/:id/claim', async (request, reply) => answer(reply, () => readShipmentClaim(idOf(request))))

  app.post('/fba/inbound/shipments/:id/claim', async (request, reply) =>
    answer(reply, () => draftClaim(idOf(request), bodyOf(request), actorOf(request)), (made) => (made.created ? 201 : 200)))

  app.get('/fba/inbound/claims/:id', async (request, reply) => answer(reply, () => readClaim(idOf(request))))

  app.patch('/fba/inbound/claims/:id', async (request, reply) => answer(reply, () => changeClaim(idOf(request), bodyOf(request), actorOf(request))))

  app.post('/fba/inbound/claims/:id/file', async (request, reply) => answer(reply, () => fileClaim(idOf(request), bodyOf(request), actorOf(request))))

  app.post('/fba/inbound/claims/:id/resolve', async (request, reply) => answer(reply, () => resolveClaim(idOf(request), bodyOf(request), actorOf(request))))
}
