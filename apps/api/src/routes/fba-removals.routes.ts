/**
 * Outbound › Removals: what Amazon has, read only. Nexus never asks Amazon to take pieces out: no route here does, and none may.
 * Zero database calls (check-route-prisma-ratchet): parse, call services/fba-removal/*, map its errors.
 *
 *   GET  /api/fulfillment/fba/removals?view=open|done&q=&type=RETURN|DISPOSE&arrive=1&page=&pageSize=  → RemovalsAnswer
 *   POST /api/fulfillment/fba/removals/parcels/:id/expect   (Idempotency-Key) → 200 { shipmentId, made }: a DRAFT arrival in
 *        Inbound for one parcel that comes back (no stock moves; somebody receives it there) · 404 · 409
 *
 * Permission: under `/api/fulfillment/fba/` → `inbound.manage` for both (permissions-manifest.ts, no change), as New inbound has.
 */
import type { FastifyInstance } from 'fastify'
import { FIELDS } from '@nexus/shared/permissions'
import { sessionActor } from '../lib/auth/request-permission.js'
import { seesPart } from '../lib/auth/sees-money.js'
import { InboundCreateError } from '../services/supply/inbound-create.js'
import { RemovalArrivalError, expectParcel } from '../services/fba-removal/arrival.service.js'
import { readRemovals, removalsQuery } from '../services/fba-removal/read.service.js'

export default async function fbaRemovalsRoutes(app: FastifyInstance) {
  app.get('/fulfillment/fba/removals', async (request) =>
    readRemovals(removalsQuery((request.query ?? {}) as Record<string, unknown>), seesPart(request, FIELDS.financialsFeesView)))

  app.post('/fulfillment/fba/removals/parcels/:id/expect', async (request, reply) => {
    try {
      return await expectParcel((request.params as { id: string }).id, sessionActor(request))
    } catch (error) {
      if (error instanceof RemovalArrivalError || error instanceof InboundCreateError) return reply.code(error.status).send({ error: error.message, code: error.code })
      throw error
    }
  })
}
