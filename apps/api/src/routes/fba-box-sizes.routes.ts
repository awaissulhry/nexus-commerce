/**
 * FBA v3 FW-29 — the business's own box sizes (board F51 Cartons, the Box select). Zero database calls: parse, call
 * services/fba-inbound/box-sizes.service.ts, map a thrown BoxSizeError to `{ ok: false, code, error }`.
 *
 *   GET    /api/fba/box-sizes        → 200 { sizes: BoxSizeView[] } (by name)
 *   POST   /api/fba/box-sizes        (Idempotency-Key) { name, lengthCm, widthCm, heightCm, emptyKg, maxKg } → 201 BoxSizeView
 *                                     · 400 REFUSED · 409 NAME_TAKEN
 *   PUT    /api/fba/box-sizes/:id    (Idempotency-Key) { version, …the same } → 200 BoxSizeView · 400 · 404 · 409 CONFLICT / NAME_TAKEN
 *   DELETE /api/fba/box-sizes/:id    (Idempotency-Key) → 200 { ok, id } · 404
 *
 * Permission: `inventory.view` to read, `inventory.adjust` to write, as the case packs (permissions-manifest.ts).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { FbaAutoActor } from '../services/fba-automation/common.js'
import { BoxSizeError, createBoxSize, deleteBoxSize, listBoxSizes, updateBoxSize } from '../services/fba-inbound/box-sizes.service.js'

const actorOf = (request: FastifyRequest): FbaAutoActor => ({ actor: request.authUser?.email ?? request.authUser?.id ?? 'fba-box-sizes', userId: request.authUser?.id ?? null })
const bodyOf = (request: FastifyRequest) => (request.body && typeof request.body === 'object' && !Array.isArray(request.body) ? request.body : {}) as Record<string, unknown>
const idOf = (request: FastifyRequest) => (request.params as { id: string }).id

async function answer<T>(reply: FastifyReply, work: () => Promise<T>, status = 200) {
  try {
    return reply.code(status).send(await work())
  } catch (error) {
    if (error instanceof BoxSizeError) return reply.code(error.httpStatus).send({ ok: false, code: error.code, error: error.message })
    reply.request.log.error({ route: reply.request.routeOptions.url, message: error instanceof Error ? error.message : String(error) }, '[fba-box-sizes] failed')
    return reply.code(500).send({ ok: false, code: 'FAILED', error: error instanceof Error ? error.message.slice(0, 400) : String(error) })
  }
}

export default async function fbaBoxSizesRoutes(app: FastifyInstance) {
  app.get('/fba/box-sizes', async (_request, reply) => answer(reply, () => listBoxSizes()))
  app.post('/fba/box-sizes', async (request, reply) => answer(reply, () => createBoxSize(bodyOf(request), actorOf(request)), 201))
  app.put('/fba/box-sizes/:id', async (request, reply) => answer(reply, () => updateBoxSize(idOf(request), bodyOf(request), actorOf(request))))
  app.delete('/fba/box-sizes/:id', async (request, reply) => answer(reply, () => deleteBoxSize(idOf(request), actorOf(request))))
}
