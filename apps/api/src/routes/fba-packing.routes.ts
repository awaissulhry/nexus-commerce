/**
 * FBA v3 FB-15 — the packing station (boards design/fba-v3/F52 Pack & weigh, F52 phone, F53, F57). Zero database calls
 * (check-route-prisma-ratchet): parse, call services/fba-inbound/packing.service.ts, map a thrown FbaPackingError to
 * `{ ok: false, code, error, ...details }`.
 *
 *   GET   /api/fba/inbound/plans/:planId/boxes                → 200 FbaPackingView · 404
 *   POST  /api/fba/inbound/plans/:planId/boxes   (Idempotency-Key) { boxNumber?, packingGroupId?, lengthCm?, widthCm?,
 *         heightCm? } → 201 FbaPackedBoxView · 400 REFUSED · 404 · 409 CONFLICT (that number is taken) / WRONG_STATE
 *   PATCH /api/fba/inbound/plans/:planId/boxes/:boxId   (Idempotency-Key) { version, scan?, contents?, lengthCm?, widthCm?,
 *         heightCm?, weight?, photoProofId?, packingGroupId?, close?, reopen?, takeOver? } → 200 FbaPackedBoxView
 *         · 400 REFUSED / WRONG_BOX ("Not in box 9: … belongs in boxes 1–4") · 404 · 409 CONFLICT (version) / LOCKED
 *         (someone else packs it) / WRONG_STATE (closed)
 *   POST  /api/fba/inbound/plans/:planId/boxes/:boxId/accept   (Idempotency-Key) { version, kind, words } → 200
 *         FbaPackingDifference (one difference from the plan accepted by the signed-in person) · 400 · 403 · 404
 *         · 409 CONFLICT (the box or the plan changed) / WRONG_STATE (open, or placement confirmed)
 *   POST  /api/fba/inbound/plans/:planId/packing/send   (Idempotency-Key) { accept?: string[], manual?: boolean }
 *         → 200 FbaPackingSendAnswer (status SENT | HELD — HELD = Amazon writes off, nothing sent) · 404
 *         · 409 NOT_READY { mustFix } / NOT_ACCEPTED { differences } / EXCEPTION { exceptions } / WRONG_STATE · 403 · 502 AMAZON_REFUSED
 *   GET   /api/fba/inbound/plans/:planId/packing/preview    → 200 FbaPackingPreviewAnswer (a read; nothing is sent) · 404
 *
 * Permission: under `/api/fba/inbound` → `inbound.manage` read and write (permissions-manifest.ts, no change). Who = the
 * session user, never a body field.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { FbaAutoActor } from '../services/fba-automation/common.js'
import {
  FbaPackingError, acceptDifference, changeBox, listBoxes, openBox, packingPreview, sendPacking,
  type FbaBoxChangeBody, type FbaBoxOpenBody, type FbaDifferenceAcceptBody, type FbaPackingSendBody,
} from '../services/fba-inbound/packing.service.js'

function actorOf(request: FastifyRequest): FbaAutoActor {
  const user = request.authUser
  return { actor: user?.email ?? user?.id ?? 'fba-packing', userId: user?.id ?? null }
}

async function answer<T>(reply: FastifyReply, work: () => Promise<T>, status = 200) {
  try {
    return reply.code(status).send(await work())
  } catch (error) {
    if (error instanceof FbaPackingError) return reply.code(error.httpStatus).send({ ok: false, code: error.code, error: error.message, ...error.details })
    reply.request.log.error({ route: reply.request.routeOptions.url, message: error instanceof Error ? error.message : String(error) }, '[fba-packing] failed')
    return reply.code(500).send({ ok: false, code: 'FAILED', error: error instanceof Error ? error.message.slice(0, 400) : String(error) })
  }
}

const bodyOf = <T>(request: FastifyRequest): T => ((request.body && typeof request.body === 'object' ? request.body : {}) as T)

export default async function fbaPackingRoutes(app: FastifyInstance) {
  app.get('/fba/inbound/plans/:planId/boxes', async (request, reply) => {
    const { planId } = request.params as { planId: string }
    return answer(reply, () => listBoxes(planId))
  })

  app.post('/fba/inbound/plans/:planId/boxes', async (request, reply) => {
    const { planId } = request.params as { planId: string }
    return answer(reply, () => openBox(planId, bodyOf<FbaBoxOpenBody>(request), actorOf(request)), 201)
  })

  app.patch('/fba/inbound/plans/:planId/boxes/:boxId', async (request, reply) => {
    const { planId, boxId } = request.params as { planId: string; boxId: string }
    return answer(reply, () => changeBox(planId, boxId, bodyOf<FbaBoxChangeBody>(request), actorOf(request)))
  })

  app.post('/fba/inbound/plans/:planId/boxes/:boxId/accept', async (request, reply) => {
    const { planId, boxId } = request.params as { planId: string; boxId: string }
    return answer(reply, () => acceptDifference(planId, boxId, bodyOf<FbaDifferenceAcceptBody>(request), actorOf(request)))
  })

  app.post('/fba/inbound/plans/:planId/packing/send', async (request, reply) => {
    const { planId } = request.params as { planId: string }
    return answer(reply, () => sendPacking(planId, bodyOf<FbaPackingSendBody>(request), actorOf(request)))
  })

  app.get('/fba/inbound/plans/:planId/packing/preview', async (request, reply) => {
    const { planId } = request.params as { planId: string }
    return answer(reply, () => packingPreview(planId))
  })
}
