/**
 * Stock W2-1 — a person's holds, with the non-sellable reasons (plan docs/fulfillment-redesign/stock/plan.md §4):
 *
 *   POST /api/stock/holds                  { productId, locationId, quantity, reason, note? }
 *        reason: MANUAL_HOLD | PROMOTION | QUARANTINE | DAMAGED | QC_HOLD. QUARANTINE / DAMAGED / QC_HOLD keep the units
 *        on hand, take them out of available and off the listings in the same transaction; own warehouses only.
 *        201 { ok, reservation } · 400 MISSING_FIELDS / BAD_QUANTITY / BAD_REASON · 409 INSUFFICIENT_AVAILABLE
 *        { need, have } · 409 PROTECTED_LOCATION (Amazon FBA, Shopify) · 409 NOT_OWN_WAREHOUSE · 409 pooled_product.
 *   POST /api/stock/holds/:id/release      { quantity?, note? } — all of the hold, or N of a person's hold (the rest
 *        stays held as a new hold). 200 { ok, released, remaining, releasedUnits } · 400 BAD_QUANTITY · 404 NOT_FOUND ·
 *        409 ALREADY_SETTLED / NOT_PARTLY_RELEASABLE / pool_hold.
 *   POST /api/stock/holds/:id/write-off    { quantity?, note? } — N (default all) units of a non-sellable hold leave as a
 *        WRITE_OFF (COGS booked, cost layers consumed); the rest stays held. 200 { ok, writtenOff, remaining,
 *        writtenOffUnits, movementIds } · 400 BAD_QUANTITY · 404 NOT_FOUND · 409 ALREADY_SETTLED / NOT_NON_SELLABLE /
 *        PROTECTED_LOCATION.
 *
 * Permission: `/api/stock` writes → `inventory.adjust` (permissions-manifest.ts). Every POST honours an Idempotency-Key
 * (COMMAND_SCOPES): a resent write-off must not write off twice. The route parses and maps; stock/stock-hold.service.ts
 * locks, writes and re-advertises. Zero database calls here (check-route-prisma-ratchet).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { HoldRefusal, isPersonHoldReason, placeHold, PERSON_HOLD_REASONS, PooledHoldRefusal, releaseHoldUnits, writeOffHold } from '../services/stock/stock-hold.service.js'
import { InsufficientStockError, ProtectedLocationError } from '../services/stock-movement.service.js'
import { StockLevelMissingError } from '../services/stock-level.service.js'

function actorOf(req: FastifyRequest): string {
  return req.authUser?.email ?? req.authUser?.id ?? 'stock-holds'
}

const text = (raw: unknown): string | undefined => (typeof raw === 'string' && raw.trim() ? raw.trim().slice(0, 500) : undefined)
/** A whole number above 0, or null; `undefined` when not sent (= all of the hold). */
function quantityOf(raw: unknown): number | null | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined
  const n = typeof raw === 'string' ? Number(raw.trim()) : raw
  return Number.isInteger(n) && (n as number) > 0 ? (n as number) : null
}

function answerError(request: FastifyRequest, reply: FastifyReply, error: unknown, what: string) {
  if (error instanceof HoldRefusal) return reply.code(error.status).send({ ok: false, code: error.code, error: error.message })
  if (error instanceof ProtectedLocationError) return reply.code(409).send({ ok: false, code: error.code, error: error.message })
  if (error instanceof PooledHoldRefusal) return reply.code(409).send({ ok: false, code: error.code, error: error.message })
  if (error instanceof InsufficientStockError) {
    return reply.code(409).send({ ok: false, code: 'INSUFFICIENT_AVAILABLE', error: `Only ${error.have} units are available to hold; ${error.need} asked.`, need: error.need, have: error.have })
  }
  if (error instanceof StockLevelMissingError) return reply.code(409).send({ ok: false, code: 'NO_STOCK_LEVEL', error: 'This product has no stock at this location.' })
  request.log.error({ err: error }, `[stock/holds] ${what} failed`)
  return reply.code(500).send({ ok: false, code: 'FAILED', error: error instanceof Error ? error.message.slice(0, 400) : String(error) })
}

export default async function stockHoldsRoutes(app: FastifyInstance) {
  app.post('/stock/holds', async (request, reply) => {
    const b = (request.body ?? {}) as Record<string, unknown>
    const productId = text(b.productId)
    const locationId = text(b.locationId)
    if (!productId || !locationId) return reply.code(400).send({ ok: false, code: 'MISSING_FIELDS', error: 'productId and locationId are required' })
    const quantity = quantityOf(b.quantity)
    if (!quantity) return reply.code(400).send({ ok: false, code: 'BAD_QUANTITY', error: 'quantity must be a whole number above 0' })
    if (!isPersonHoldReason(String(b.reason ?? ''))) {
      return reply.code(400).send({ ok: false, code: 'BAD_REASON', error: `reason must be one of ${PERSON_HOLD_REASONS.join(', ')}` })
    }
    try {
      const reservation = await placeHold({ productId, locationId, quantity, reason: b.reason as (typeof PERSON_HOLD_REASONS)[number], note: text(b.note), actor: actorOf(request) })
      return reply.code(201).send({ ok: true, reservation })
    } catch (error) {
      return answerError(request, reply, error, 'hold')
    }
  })

  app.post('/stock/holds/:id/release', async (request, reply) => {
    const { id } = request.params as { id: string }
    const b = (request.body ?? {}) as Record<string, unknown>
    const asked = quantityOf(b.quantity)
    if (asked === null) return reply.code(400).send({ ok: false, code: 'BAD_QUANTITY', error: 'quantity must be a whole number above 0' })
    try {
      // No quantity: the whole hold, as it stands under the lock.
      const out = await releaseHoldUnits(id, { quantity: asked, actor: actorOf(request), note: text(b.note) })
      return { ok: true, ...out }
    } catch (error) {
      return answerError(request, reply, error, 'release')
    }
  })

  app.post('/stock/holds/:id/write-off', async (request, reply) => {
    const { id } = request.params as { id: string }
    const b = (request.body ?? {}) as Record<string, unknown>
    const asked = quantityOf(b.quantity)
    if (asked === null) return reply.code(400).send({ ok: false, code: 'BAD_QUANTITY', error: 'quantity must be a whole number above 0' })
    try {
      const out = await writeOffHold(id, { quantity: asked, actor: actorOf(request), note: text(b.note) })
      return { ok: true, ...out }
    } catch (error) {
      return answerError(request, reply, error, 'write-off')
    }
  })
}
