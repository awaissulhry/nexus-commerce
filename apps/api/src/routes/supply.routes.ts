/**
 * FBA v3 FB-3 — one supply status for every page (boards X01–X03, X19).
 *
 *   GET /api/fulfillment/supply                      every judged SKU: ?level=OUT,CRITICAL&where=OWN|FBA|BOTH&q=&ids=a,b
 *                                                    &page=&pageSize=(≤200)&sort=level|cover|sku; counts per level
 *                                                    &parentIds=a,b (≤200): + families[] (each parent's worst size,
 *                                                    its sizes per level); &idsOnly=1: { ids (≤5,000), total, capped,
 *                                                    counts } with no row bodies (FB-3b)
 *   GET /api/fulfillment/supply/badges               { countsByPage, outByPage }: the menu numbers, from the stored levels
 *   GET /api/fulfillment/supply/:productId           one SKU (404 NOT_FOUND / NOT_JUDGED)
 *   GET /api/fulfillment/supply/:productId/story     the supply story: ?range=30|90|365&cursor= (50 a page), ahead,
 *                                                    warnings[] naming a source that could not be read
 *
 * Read only. Permission: replenishment.view (permissions-manifest `/api/fulfillment/supply`). Cost amounts
 * (`amountCents`) only with financials.costs.view. Kill switch NEXUS_DISABLE_SUPPLY_STATUS=1 → 503 SUPPLY_STATUS_OFF.
 * Zero database calls here (check-route-prisma-ratchet): services/supply/supply-status.service.ts and
 * supply-story.service.ts do the work.
 */
import type { FastifyInstance, FastifyReply } from 'fastify'
import { FIELDS } from '@nexus/shared/permissions'
import { financialFilterHookWith } from '../lib/auth/field-filter.js'
import {
  SUPPLY_DISABLED_WORDS, SupplyStatusError, getSupplyStatus, listSupplyStatuses, supplyBadgeCounts, supplyStatusDisabled, type SupplyListQuery,
} from '../services/supply/supply-status.service.js'
import { getSupplyStory } from '../services/supply/supply-story.service.js'

function sendError(reply: FastifyReply, err: unknown, log: { error: (o: object, m: string) => void }, where: string) {
  if (err instanceof SupplyStatusError) return reply.code(err.status).send({ error: err.message, code: err.code })
  log.error({ err }, `[fulfillment/supply] ${where} failed`)
  return reply.code(500).send({ error: err instanceof Error ? err.message.slice(0, 400) : String(err) })
}

export default async function supplyRoutes(fastify: FastifyInstance) {
  // The story's money key is not in the shared registry: strip it here without the cost right.
  fastify.addHook('preSerialization', financialFilterHookWith({ amountCents: FIELDS.financialsCostsView }))
  fastify.addHook('onRequest', async (_request, reply) => {
    if (supplyStatusDisabled()) return reply.code(503).send({ error: SUPPLY_DISABLED_WORDS, code: 'SUPPLY_STATUS_OFF' })
  })

  fastify.get<{ Querystring: SupplyListQuery }>('/fulfillment/supply', async (request, reply) => {
    try {
      return await listSupplyStatuses(request.query ?? {})
    } catch (err) {
      return sendError(reply, err, fastify.log, 'list')
    }
  })

  fastify.get('/fulfillment/supply/badges', async (_request, reply) => {
    try {
      return await supplyBadgeCounts()
    } catch (err) {
      return sendError(reply, err, fastify.log, 'badges')
    }
  })

  fastify.get<{ Params: { productId: string } }>('/fulfillment/supply/:productId', async (request, reply) => {
    try {
      return await getSupplyStatus(request.params.productId)
    } catch (err) {
      return sendError(reply, err, fastify.log, 'one')
    }
  })

  fastify.get<{ Params: { productId: string }; Querystring: { range?: string; cursor?: string } }>(
    '/fulfillment/supply/:productId/story',
    async (request, reply) => {
      try {
        return await getSupplyStory(request.params.productId, { range: request.query?.range ?? null, cursor: request.query?.cursor ?? null })
      } catch (err) {
        return sendError(reply, err, fastify.log, 'story')
      }
    },
  )
}
