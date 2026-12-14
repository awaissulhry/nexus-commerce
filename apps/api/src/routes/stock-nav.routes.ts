/**
 * ISR v2 SK-2b — `GET /api/stock/nav-counts`: the Stock menu's badges in one read (services/stock/stock-nav-counts.service.ts).
 * Permission: `/api/stock` reads → `inventory.view` (permissions-manifest.ts). Zero database calls here
 * (check-route-prisma-ratchet).
 */
import type { FastifyInstance } from 'fastify'
import { readStockNavCounts } from '../services/stock/stock-nav-counts.service.js'

export default async function stockNavRoutes(app: FastifyInstance) {
  app.get('/stock/nav-counts', async (request, reply) => {
    try {
      return await readStockNavCounts()
    } catch (error) {
      request.log.error({ err: error }, '[stock/nav-counts] failed')
      return reply.code(500).send({ error: error instanceof Error ? error.message : String(error) })
    }
  })
}
