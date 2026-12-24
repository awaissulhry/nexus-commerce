/**
 * Phase 3: eBay Listing Gap + Bulk Schedule API
 *
 * GET  /api/ebay/phase3/gap?marketplace=IT         — gap analysis
 * GET  /api/ebay/phase3/progress?marketplace=IT    — schedule progress
 * POST /api/ebay/phase3/plan                       — the look: what can be sent, what the others lack
 * POST /api/ebay/phase3/schedule                   — plan the send of named products that can be sent
 * DELETE /api/ebay/phase3/schedule                 — cancel pending schedules
 */

import type { FastifyInstance } from 'fastify'
import {
  getEbayListingGap,
  planEbayListings,
  scheduleBulkEbayListings,
  getPhase3Progress,
} from '../services/ebay-listing-gap.service.js'
import { logger } from '../utils/logger.js'

export default async function ebayPhase3Routes(fastify: FastifyInstance) {
  // Gap analysis
  fastify.get('/ebay/phase3/gap', async (req, reply) => {
    const { marketplace = 'IT', includeTest } = req.query as Record<string, string>
    try {
      const result = await getEbayListingGap(marketplace, { includeTest: includeTest === '1' })
      return reply.send(result)
    } catch (err) {
      logger.error('[phase3/gap] failed', { error: err instanceof Error ? err.message : String(err) })
      return reply.code(500).send({ error: err instanceof Error ? err.message : String(err) })
    }
  })

  // Progress
  fastify.get('/ebay/phase3/progress', async (req, reply) => {
    const { marketplace = 'IT' } = req.query as Record<string, string>
    try {
      return reply.send(await getPhase3Progress(marketplace))
    } catch (err) {
      return reply.code(500).send({ error: err instanceof Error ? err.message : String(err) })
    }
  })

  // The look before planning: changes nothing. Without productIds: every product of the gap.
  fastify.post<{ Body: { marketplace?: string; productIds?: string[] } | null }>('/ebay/phase3/plan', async (req, reply) => {
    const body = req.body ?? {}
    try {
      return reply.send(await planEbayListings({ marketplace: body.marketplace ?? 'IT', ...(Array.isArray(body.productIds) ? { productIds: body.productIds } : {}) }))
    } catch (err) {
      logger.error('[phase3/plan] failed', { error: err instanceof Error ? err.message : String(err) })
      return reply.code(500).send({ error: err instanceof Error ? err.message : String(err) })
    }
  })

  // Bulk schedule — the operator saw the plan and names the products. There is no "all" without names: what a person says
  // yes to is what they were shown.
  fastify.post<{
    Body: {
      marketplace?: string
      productIds?: string[]
      dailyLimit?: number
      startDate?: string
    }
  }>('/ebay/phase3/schedule', async (req, reply) => {
    const body = req.body ?? {}
    const dailyLimit = Math.max(1, Math.min(body.dailyLimit ?? 50, 200)) // hard cap at 200/day
    const startDate = body.startDate ? new Date(body.startDate) : undefined
    if (startDate && !Number.isFinite(startDate.getTime())) return reply.code(400).send({ error: 'The start day is not a date.' })
    if (!Array.isArray(body.productIds) || body.productIds.length === 0) {
      return reply.code(400).send({ error: 'Name the products to plan. Reload the page and look at the plan first.' })
    }
    try {
      const result = await scheduleBulkEbayListings({ marketplace: body.marketplace ?? 'IT', productIds: body.productIds, dailyLimit, startDate })
      return reply.send({ ok: true, ...result })
    } catch (err) {
      logger.error('[phase3/schedule] failed', { error: err instanceof Error ? err.message : String(err) })
      return reply.code(500).send({ error: err instanceof Error ? err.message : String(err) })
    }
  })

  // Cancel all pending schedules for a marketplace
  fastify.delete('/ebay/phase3/schedule', async (req, reply) => {
    const { marketplace = 'IT' } = req.query as Record<string, string>
    try {
      const db = (await import('../db.js')).default
      const updated = await db.scheduledWizardPublish.updateMany({
        where: {
          status: 'PENDING',
          scheduledFor: { gt: new Date() },
          wizard: { channels: { path: ['$[*].marketplace'], array_contains: marketplace } },
        },
        data: { status: 'CANCELLED', cancelledAt: new Date() },
      })
      return reply.send({ ok: true, cancelled: updated.count })
    } catch (err) {
      return reply.code(500).send({ error: err instanceof Error ? err.message : String(err) })
    }
  })
}
