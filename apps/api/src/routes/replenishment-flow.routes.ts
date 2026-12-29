/**
 * ISR v2 RE-1 — `GET /api/fulfillment/replenishment/flow`: the buying-flow counts (strip + menu badges, board R00) in
 * one read. Read only. Permission: the `/api/fulfillment/replenishment` prefix rule (replenishment view for a GET).
 * Logic: services/replenishment/flow-counts.service.ts.
 *
 * `GET …/new-skus`: which SKUs are new (the "New SKUs" preset of Suggestions). Logic: new-skus.service.ts.
 * `GET …/sales-jumps`: which SKUs sell much faster than before ("Signals" on Insights). Logic: sales-jumps.service.ts.
 * `GET …/sales-falls` and `GET …/steadiness`: which sell much slower, and how steady each one sells (XYZ). Logic: sales-pattern.service.ts.
 */
import type { FastifyInstance } from 'fastify'
import { readReplenishmentFlow } from '../services/replenishment/flow-counts.service.js'
import { readNewSkus } from '../services/replenishment/new-skus.service.js'
import { readSalesJumps } from '../services/replenishment/sales-jumps.service.js'
import { readSalesFalls, readSteadiness } from '../services/replenishment/sales-pattern.service.js'

export default async function replenishmentFlowRoutes(app: FastifyInstance) {
  app.get('/fulfillment/replenishment/flow', async (_req, reply) => {
    try {
      return reply.header('Cache-Control', 'no-store').send(await readReplenishmentFlow())
    } catch (err) {
      return reply.code(500).send({
        code: 'replenishment_flow_failed',
        error: err instanceof Error ? err.message.slice(0, 400) : 'The buying-flow counts could not be read.',
      })
    }
  })

  app.get('/fulfillment/replenishment/new-skus', async (_req, reply) => {
    try {
      return await readNewSkus()
    } catch (err) {
      return reply.code(500).send({
        code: 'replenishment_new_skus_failed',
        error: err instanceof Error ? err.message.slice(0, 400) : 'The new SKUs could not be read.',
      })
    }
  })

  app.get('/fulfillment/replenishment/sales-jumps', async (_req, reply) => {
    try {
      return await readSalesJumps()
    } catch (err) {
      return reply.code(500).send({
        code: 'replenishment_sales_jumps_failed',
        error: err instanceof Error ? err.message.slice(0, 400) : 'The sales jumps could not be read.',
      })
    }
  })

  app.get('/fulfillment/replenishment/sales-falls', async (_req, reply) => {
    try {
      return await readSalesFalls()
    } catch (err) {
      return reply.code(500).send({ code: 'replenishment_sales_falls_failed', error: err instanceof Error ? err.message.slice(0, 400) : 'The falls in sales could not be read.' })
    }
  })

  app.get('/fulfillment/replenishment/steadiness', async (_req, reply) => {
    try {
      return await readSteadiness()
    } catch (err) {
      return reply.code(500).send({ code: 'replenishment_steadiness_failed', error: err instanceof Error ? err.message.slice(0, 400) : 'How steady the SKUs sell could not be read.' })
    }
  })
}
