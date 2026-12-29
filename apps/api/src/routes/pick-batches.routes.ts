/**
 * Outbound B1 — pick batches (waves), API only; the screen comes with B2. Plan:
 * docs/fulfillment-redesign/outbound/notes/P4-removals-batches-plan.md §B4.
 *
 *   GET   /api/fulfillment/pick-batches            ?status=OPEN,PICKING &warehouseId= &assignedTo=<userId> &cursor= &limit= (≤ 200)
 *         → { ok, rows: [batch], counts: { OPEN, PICKING, PICKED, CANCELLED }, nextCursor } (newest first)
 *   POST  /api/fulfillment/pick-batches            { warehouseId, shipmentIds (≤ 500), mode?: 'PILE' | 'ORDER',
 *         assignedToUserId?, notes? } → 201 { ok, batch } · 409 NOT_ELIGIBLE { refused: [{ shipmentId, reason, why }] }
 *   GET   /api/fulfillment/pick-batches/pickers    → { ok, pickers: [{ userId, name }] (by name, ≤ 500), total } — the active
 *         members of this business, the people a batch can be given to (the same rule as assignedToUserId)
 *   GET   /api/fulfillment/pick-batches/:id        → { ok, batch, pile: [{ productId, sku, productName, quantity, location,
 *         shipmentIds }], orders: [the pick list's shipment rows, each with held + heldReason] }
 *   PATCH /api/fulfillment/pick-batches/:id        { version, assignedToUserId? (null = nobody), mode?, notes?,
 *         status?: 'PICKING' } → { ok, batch }
 *   POST  /api/fulfillment/pick-batches/:id/picked { version } → { ok, batch, picked, pickedShipmentIds, skipped:
 *         [{ shipmentId, status, reason }] } — pickedBy = the signed-in user (403 without one); no stock change.
 *   POST  /api/fulfillment/pick-batches/:id/remove { shipmentIds, version? } → { ok, batch }
 *   POST  /api/fulfillment/pick-batches/:id/cancel { version } → { ok, batch, freed }
 *
 * batch = { id, code, warehouseId, warehouse: { id, code, name }, status, mode, assignedToUserId, assignedToName,
 *           createdById, startedAt, pickedAt, cancelledAt, notes, version, createdAt, updatedAt, shipments, units }.
 *
 * Errors: 400 BAD_INPUT / NO_SHIPMENTS / TOO_MANY_SHIPMENTS / UNKNOWN_WAREHOUSE / UNKNOWN_PICKER · 403 (no signed-in user)
 * · 404 NOT_FOUND · 409 NOT_ELIGIBLE / STALE_VERSION { version, status } / WRONG_STATUS { status } / NOT_IN_BATCH.
 *
 * Permission: `/api/fulfillment` (permissions-manifest.ts: reads inventory.view, writes inventory.adjust). Every POST
 * honours an Idempotency-Key (COMMAND_SCOPES). The route parses and maps; services/fulfillment/pick-batch.service.ts
 * locks and writes. Zero database calls here (check-route-prisma-ratchet).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { requestUserId } from '../lib/auth/request-permission.js'
import {
  cancelPickBatch,
  createPickBatch,
  getPickBatch,
  listPickBatches,
  listPickers,
  markPickBatchPicked,
  PickBatchRefusal,
  removeFromPickBatch,
  updatePickBatch,
} from '../services/fulfillment/pick-batch.service.js'

const text = (raw: unknown): string | undefined => (typeof raw === 'string' && raw.trim() ? raw.trim().slice(0, 200) : undefined)

function answerError(request: FastifyRequest, reply: FastifyReply, error: unknown, what: string) {
  if (error instanceof PickBatchRefusal) return reply.code(error.status).send({ ok: false, code: error.code, error: error.message, ...(error.details ?? {}) })
  const status = (error as { statusCode?: number })?.statusCode
  if (status === 403) return reply.code(403).send({ ok: false, code: 'FORBIDDEN', error: (error as Error).message })
  request.log.error({ err: error }, `[fulfillment/pick-batches] ${what} failed`)
  return reply.code(500).send({ ok: false, code: 'FAILED', error: error instanceof Error ? error.message.slice(0, 400) : String(error) })
}

export default async function pickBatchesRoutes(app: FastifyInstance) {
  app.get('/fulfillment/pick-batches', async (request, reply) => {
    const q = (request.query ?? {}) as Record<string, string | undefined>
    const status = (q.status ?? '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean)
    const limit = q.limit === undefined ? undefined : Number(q.limit)
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) return reply.code(400).send({ ok: false, code: 'BAD_INPUT', error: 'limit must be a whole number above 0' })
    try {
      return { ok: true, ...(await listPickBatches({ status, warehouseId: text(q.warehouseId), assignedTo: text(q.assignedTo), cursor: text(q.cursor), limit })) }
    } catch (error) {
      return answerError(request, reply, error, 'list')
    }
  })

  app.get('/fulfillment/pick-batches/pickers', async (request, reply) => {
    try {
      return { ok: true, ...(await listPickers()) }
    } catch (error) {
      return answerError(request, reply, error, 'pickers')
    }
  })

  app.get('/fulfillment/pick-batches/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    try {
      return { ok: true, ...(await getPickBatch(id)) }
    } catch (error) {
      return answerError(request, reply, error, 'read')
    }
  })

  app.post('/fulfillment/pick-batches', async (request, reply) => {
    const b = (request.body ?? {}) as Record<string, unknown>
    try {
      const actor = requestUserId(request)
      const batch = await createPickBatch({ warehouseId: b.warehouseId, shipmentIds: b.shipmentIds, mode: b.mode, assignedToUserId: b.assignedToUserId, notes: b.notes, actor })
      return reply.code(201).send({ ok: true, batch })
    } catch (error) {
      return answerError(request, reply, error, 'create')
    }
  })

  app.patch('/fulfillment/pick-batches/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    const b = (request.body ?? {}) as Record<string, unknown>
    try {
      requestUserId(request)
      return { ok: true, batch: await updatePickBatch(id, { version: b.version, assignedToUserId: b.assignedToUserId, mode: b.mode, notes: b.notes, status: b.status }) }
    } catch (error) {
      return answerError(request, reply, error, 'update')
    }
  })

  // T3 — pickedBy is the signed-in user (403 without one); a picker named in the body is ignored. `along`: the shipments whose order a
  // person must look at first, and that they take along; left out, those stay unpicked and the answer says why (skipped, ASK_FIRST).
  app.post('/fulfillment/pick-batches/:id/picked', async (request, reply) => {
    const { id } = request.params as { id: string }
    const b = (request.body ?? {}) as Record<string, unknown>
    try {
      const actorUserId = requestUserId(request)
      return { ok: true, ...(await markPickBatchPicked(id, { version: b.version, actorUserId, along: b.along })) }
    } catch (error) {
      return answerError(request, reply, error, 'picked')
    }
  })

  app.post('/fulfillment/pick-batches/:id/remove', async (request, reply) => {
    const { id } = request.params as { id: string }
    const b = (request.body ?? {}) as Record<string, unknown>
    try {
      requestUserId(request)
      return { ok: true, batch: await removeFromPickBatch(id, { version: b.version, shipmentIds: b.shipmentIds }) }
    } catch (error) {
      return answerError(request, reply, error, 'remove')
    }
  })

  app.post('/fulfillment/pick-batches/:id/cancel', async (request, reply) => {
    const { id } = request.params as { id: string }
    const b = (request.body ?? {}) as Record<string, unknown>
    try {
      requestUserId(request)
      return { ok: true, ...(await cancelPickBatch(id, { version: b.version })) }
    } catch (error) {
      return answerError(request, reply, error, 'cancel')
    }
  })
}
