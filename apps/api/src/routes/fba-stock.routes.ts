/**
 * Stock › Amazon FBA: what Amazon holds, read again on a press, and two reads of what Amazon itself writes. No route here sends a
 * quantity to Amazon, and none may. Zero database calls (check-route-prisma-ratchet).
 *
 *   GET  /api/stock/fba-read      how the read every 15 minutes stands, and when a person may ask again
 *   POST /api/stock/fba-read      "Ask Amazon now" → 202 { started: true } · 409 no account, or a read runs · 429 asked < 15 min ago
 *   GET  /api/stock/fba-compare?state=missing|counting|more|book&q=&page=&pageSize=   the SKUs that Amazon counts differently
 *   GET  /api/stock/fba-centres   where the pieces lie at Amazon, how long, and which of them cannot be sold
 *
 * Permission: under `/api/stock` → `inventory.view`, the press `inventory.adjust` (permissions-manifest.ts, no change), as the
 * press of the old page (POST /api/stock/sync).
 */
import type { FastifyInstance } from 'fastify'
import { askAmazonNow, readFbaReadNow } from '../services/fba-read-now.service.js'
import { readCentres } from '../services/fba-ledger/centres.service.js'
import { compareQuery, readCompare } from '../services/fba-ledger/compare.service.js'

export default async function fbaStockRoutes(app: FastifyInstance) {
  app.get('/stock/fba-read', async () => readFbaReadNow())

  app.post('/stock/fba-read', async (_request, reply) => {
    const answer = await askAmazonNow()
    return reply.code(answer.started ? 202 : 'code' in answer && answer.code === 'too_soon' ? 429 : 409).send(answer)
  })

  app.get('/stock/fba-compare', async (request) => readCompare(compareQuery((request.query ?? {}) as Record<string, unknown>)))

  app.get('/stock/fba-centres', async () => readCentres())
}
