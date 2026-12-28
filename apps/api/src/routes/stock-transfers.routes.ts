/**
 * Stock W2-3 — transfer orders between two own warehouses (plan docs/fulfillment-redesign/stock/plan.md §4):
 *
 *   GET   /api/stock/transfer-orders              ?status=READY,IN_TRANSIT &locationId= (either end) &sourceLocationId=
 *         &destinationLocationId= &cursor= &limit= (≤ 200) → { ok, items, nextCursor } (newest first)
 *         &q= (number, reference or a line's SKU contains it; ISR v2 SK-4a)
 *   GET   /api/stock/transfer-orders/by-number/:number → { ok, transfer } · 404 NOT_FOUND (SK-4a: an older number too)
 *   GET   /api/stock/transfer-orders/:id          → { ok, transfer } · 404 NOT_FOUND
 *   POST  /api/stock/transfer-orders              { sourceLocationId, destinationLocationId, lines: [{ productId,
 *         variationId?, quantity }], reference?, notes? } → 201 { ok, transfer } (DRAFT)
 *   PATCH /api/stock/transfer-orders/:id          { version?, lines?, notes?, reference?, sourceLocationId?,
 *         destinationLocationId? } — DRAFT only; `lines` replace all lines.
 *   POST  /api/stock/transfer-orders/:id/ready    { version? } — holds every line at the source.
 *   POST  /api/stock/transfer-orders/:id/ship     { version? } — releases the holds, TRANSFER_OUT at the source.
 *   POST  /api/stock/transfer-orders/:id/receive  { version?, lines: [{ lineId, quantity }] } — TRANSFER_IN at the
 *         destination; PARTLY_RECEIVED or RECEIVED.
 *   GET   /api/stock/transfer-orders/:id/last-receipt → { ok, receipt } — what Undo would do, and why it cannot.
 *   POST  /api/stock/transfer-orders/:id/undo-receipt { version?, movementIds } — the last receipt goes back in transit
 *         (409 USED_SINCE / RECEIPT_CHANGED / NOTHING_RECEIVED / MOVED_AT_ONCE; stock/transfer-receipt-undo.service.ts).
 *   POST  /api/stock/transfer-orders/:id/close    { version?, mode: 'return' | 'lost', note? } — the rest back to the
 *         source, or written off as TRANSIT_LOST (COGS); CLOSED.
 *   POST  /api/stock/transfer-orders/:id/cancel   { version?, note? } — from DRAFT or READY (holds released).
 *   GET   /api/stock/transfer-orders/inbound-cutover → { ok, items } — W2-4: the open Inbound TRANSFER shipments.
 *   POST  /api/stock/transfer-orders/inbound-cutover/:inboundId { sourceLocationId, version? } → 201 { ok, transfer,
 *         inbound, skipped } — closes the inbound row and makes a DRAFT transfer of what is left (409 NOT_A_TRANSFER /
 *         NOT_OPEN / STALE_VERSION / NO_DESTINATION / NOTHING_LEFT; stock/inbound-transfer-cutover.service.ts).
 *
 * Errors: 400 BAD_INPUT / NO_LINES / BAD_QUANTITY / DUPLICATE_LINE / UNKNOWN_PRODUCT / UNKNOWN_LOCATION / SAME_LOCATION /
 * UNKNOWN_LINE / BAD_MODE · 404 NOT_FOUND · 409 STALE_VERSION { version, status } / WRONG_STATUS / NOT_OWN_WAREHOUSE /
 * PROTECTED_LOCATION (Amazon FBA, Shopify) / INSUFFICIENT_AVAILABLE { productId, need, have } / NO_STOCK_LEVEL /
 * MORE_THAN_IN_TRANSIT / NOTHING_IN_TRANSIT.
 *
 * `version` is the transfer's version as last read: a state change on an older one is refused (409 STALE_VERSION).
 * Permission: `/api/stock` (permissions-manifest.ts: reads inventory.view, writes inventory.adjust). Every POST honours
 * an Idempotency-Key (COMMAND_SCOPES). The route parses and maps; stock/stock-transfer.service.ts locks and writes.
 * Zero database calls here (check-route-prisma-ratchet).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import {
  cancelTransfer,
  closeTransfer,
  createTransfer,
  editTransfer,
  getTransfer,
  getTransferByNumber,
  listTransfers,
  readyTransfer,
  receiveTransfer,
  shipTransfer,
  TRANSFER_STATUSES,
  TransferRefusal,
  type TransferStatus,
} from '../services/stock/stock-transfer.service.js'
import { readLastReceipt, undoLastReceipt } from '../services/stock/transfer-receipt-undo.service.js'
import { convertInboundTransfer, CutoverRefusal, listOpenInboundTransfers } from '../services/stock/inbound-transfer-cutover.service.js'
import { InsufficientStockError, ProtectedLocationError } from '../services/stock-movement.service.js'
import { StockLevelMissingError } from '../services/stock-level.service.js'

function actorOf(req: FastifyRequest): string {
  return req.authUser?.email ?? req.authUser?.id ?? 'stock-transfers'
}

const text = (raw: unknown): string | undefined => (typeof raw === 'string' && raw.trim() ? raw.trim().slice(0, 500) : undefined)

function answerError(request: FastifyRequest, reply: FastifyReply, error: unknown, what: string) {
  if (error instanceof CutoverRefusal) return reply.code(error.status).send({ ok: false, code: error.code, error: error.message, ...(error.details ?? {}) })
  if (error instanceof TransferRefusal) return reply.code(error.status).send({ ok: false, code: error.code, error: error.message, ...(error.details ?? {}) })
  if (error instanceof ProtectedLocationError) return reply.code(409).send({ ok: false, code: error.code, error: error.message })
  if (error instanceof InsufficientStockError) {
    return reply.code(409).send({
      ok: false, code: 'INSUFFICIENT_AVAILABLE',
      error: `Only ${error.have} units of a product are available at the source; the transfer needs ${error.need}.`,
      productId: error.productId, need: error.need, have: error.have,
    })
  }
  if (error instanceof StockLevelMissingError) {
    return reply.code(409).send({ ok: false, code: 'NO_STOCK_LEVEL', error: 'A product of this transfer has no stock at the source.', productId: error.productId })
  }
  request.log.error({ err: error }, `[stock/transfer-orders] ${what} failed`)
  return reply.code(500).send({ ok: false, code: 'FAILED', error: error instanceof Error ? error.message.slice(0, 400) : String(error) })
}

export default async function stockTransfersRoutes(app: FastifyInstance) {
  app.get('/stock/transfer-orders', async (request, reply) => {
    const q = (request.query ?? {}) as Record<string, string | undefined>
    const status = (q.status ?? '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean)
    const bad = status.filter((s) => !TRANSFER_STATUSES.includes(s as TransferStatus))
    if (bad.length) return reply.code(400).send({ ok: false, code: 'BAD_INPUT', error: `status must be among ${TRANSFER_STATUSES.join(', ')}` })
    const limit = q.limit === undefined ? undefined : Number(q.limit)
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) return reply.code(400).send({ ok: false, code: 'BAD_INPUT', error: 'limit must be a whole number above 0' })
    try {
      const page = await listTransfers({
        status: status as TransferStatus[], locationId: text(q.locationId), sourceLocationId: text(q.sourceLocationId),
        destinationLocationId: text(q.destinationLocationId), q: text(q.q)?.slice(0, 100), cursor: text(q.cursor), limit,
      })
      return { ok: true, ...page }
    } catch (error) {
      return answerError(request, reply, error, 'list')
    }
  })

  // W2-4 — static paths: matched before `/:id`.
  app.get('/stock/transfer-orders/inbound-cutover', async (request, reply) => {
    try {
      return { ok: true, ...(await listOpenInboundTransfers()) }
    } catch (error) {
      return answerError(request, reply, error, 'inbound cutover list')
    }
  })

  app.post('/stock/transfer-orders/inbound-cutover/:inboundId', async (request, reply) => {
    const { inboundId } = request.params as { inboundId: string }
    const b = (request.body ?? {}) as Record<string, unknown>
    try {
      const done = await convertInboundTransfer(inboundId, { sourceLocationId: b.sourceLocationId, version: b.version, actor: actorOf(request) })
      return reply.code(201).send({ ok: true, ...done })
    } catch (error) {
      return answerError(request, reply, error, 'inbound cutover')
    }
  })

  app.get('/stock/transfer-orders/by-number/:number', async (request, reply) => {
    const { number } = request.params as { number: string }
    try {
      return { ok: true, transfer: await getTransferByNumber(number) }
    } catch (error) {
      return answerError(request, reply, error, 'read by number')
    }
  })

  app.get('/stock/transfer-orders/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    try {
      return { ok: true, transfer: await getTransfer(id) }
    } catch (error) {
      return answerError(request, reply, error, 'read')
    }
  })

  app.post('/stock/transfer-orders', async (request, reply) => {
    const b = (request.body ?? {}) as Record<string, unknown>
    try {
      const transfer = await createTransfer({ ...b, actor: actorOf(request) })
      return reply.code(201).send({ ok: true, transfer })
    } catch (error) {
      return answerError(request, reply, error, 'create')
    }
  })

  app.patch('/stock/transfer-orders/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    const b = (request.body ?? {}) as Record<string, unknown>
    try {
      return { ok: true, transfer: await editTransfer(id, { ...b, actor: actorOf(request) }) }
    } catch (error) {
      return answerError(request, reply, error, 'edit')
    }
  })

  app.post('/stock/transfer-orders/:id/ready', async (request, reply) => {
    const { id } = request.params as { id: string }
    const b = (request.body ?? {}) as Record<string, unknown>
    try {
      return { ok: true, transfer: await readyTransfer(id, { version: b.version, actor: actorOf(request) }) }
    } catch (error) {
      return answerError(request, reply, error, 'ready')
    }
  })

  app.post('/stock/transfer-orders/:id/ship', async (request, reply) => {
    const { id } = request.params as { id: string }
    const b = (request.body ?? {}) as Record<string, unknown>
    try {
      return { ok: true, transfer: await shipTransfer(id, { version: b.version, actor: actorOf(request) }) }
    } catch (error) {
      return answerError(request, reply, error, 'ship')
    }
  })

  app.post('/stock/transfer-orders/:id/receive', async (request, reply) => {
    const { id } = request.params as { id: string }
    const b = (request.body ?? {}) as Record<string, unknown>
    try {
      return { ok: true, transfer: await receiveTransfer(id, { version: b.version, lines: b.lines, actor: actorOf(request) }) }
    } catch (error) {
      return answerError(request, reply, error, 'receive')
    }
  })

  app.get('/stock/transfer-orders/:id/last-receipt', async (request, reply) => {
    const { id } = request.params as { id: string }
    try {
      return { ok: true, receipt: await readLastReceipt(id) }
    } catch (error) {
      return answerError(request, reply, error, 'last receipt')
    }
  })

  app.post('/stock/transfer-orders/:id/undo-receipt', async (request, reply) => {
    const { id } = request.params as { id: string }
    const b = (request.body ?? {}) as Record<string, unknown>
    try {
      return { ok: true, transfer: await undoLastReceipt(id, { version: b.version, movementIds: b.movementIds, actor: actorOf(request), userId: request.authUser?.id ?? null }) }
    } catch (error) {
      return answerError(request, reply, error, 'undo receipt')
    }
  })

  app.post('/stock/transfer-orders/:id/close', async (request, reply) => {
    const { id } = request.params as { id: string }
    const b = (request.body ?? {}) as Record<string, unknown>
    try {
      return { ok: true, transfer: await closeTransfer(id, { version: b.version, mode: b.mode, note: text(b.note), actor: actorOf(request) }) }
    } catch (error) {
      return answerError(request, reply, error, 'close')
    }
  })

  app.post('/stock/transfer-orders/:id/cancel', async (request, reply) => {
    const { id } = request.params as { id: string }
    const b = (request.body ?? {}) as Record<string, unknown>
    try {
      return { ok: true, transfer: await cancelTransfer(id, { version: b.version, note: text(b.note), actor: actorOf(request) }) }
    } catch (error) {
      return answerError(request, reply, error, 'cancel')
    }
  })
}
