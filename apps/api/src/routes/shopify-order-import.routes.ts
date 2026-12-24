/**
 * Shopify order import, per Shopify account (services/shopify/order-import-start.service.ts):
 *
 * - `GET  /api/shopify/order-import/:accountId` — read only: whether the server switch is on and the account's start
 *   date (null when order import was never started for it).
 * - `POST /api/shopify/order-import/:accountId/start` — records the start date the first time (kept on every later
 *   call) and registers the order webhooks. Orders Shopify created before the start date are never imported.
 *   `{ earlier: ISO }` = the start date the shop had here before it was disconnected, as the look showed it.
 * - `GET  /api/shopify/order-import/:accountId/look` — read only: what the button of Channels shows before it is pressed.
 *
 * Both need NEXUS_ENABLE_SHOPIFY_ORDER_INGEST=1 to do anything beyond reading (the POST is refused with 409 while it is
 * off). RBAC: settings.integrations.manage, the people who manage channel connections.
 */
import type { FastifyInstance } from 'fastify'
import { auditLogService } from '../services/audit-log.service.js'
import { orderReading } from '../services/shopify/order-reading.js'
import { shopifyOrderImportStatus, startShopifyOrderImport } from '../services/shopify/order-import-start.service.js'

function failure(err: unknown, fallback: string) {
  const known = err as { code?: unknown; statusCode?: unknown }
  const isKnown = typeof known.statusCode === 'number' && typeof known.code === 'string'
  return {
    statusCode: isKnown ? (known.statusCode as number) : 500,
    body: { ok: false, code: isKnown ? known.code : fallback, error: err instanceof Error ? err.message.slice(0, 400) : 'Shopify order import failed.' },
  }
}

export default async function shopifyOrderImportRoutes(app: FastifyInstance) {
  app.get<{ Params: { accountId: string } }>('/shopify/order-import/:accountId', async (req, reply) => {
    try {
      return reply.send({ ok: true, status: await shopifyOrderImportStatus(req.params.accountId) })
    } catch (err) {
      const { statusCode, body } = failure(err, 'SHOPIFY_ORDER_IMPORT_STATUS_FAILED')
      return reply.code(statusCode).send(body)
    }
  })

  app.get<{ Params: { accountId: string } }>('/shopify/order-import/:accountId/look', async (req, reply) => {
    const look = await orderReading(req.params.accountId)
    return look ?? reply.code(404).send({ error: 'This Shopify shop is not connected here any more. Reload the page.' })
  })

  app.post<{ Params: { accountId: string }; Body: { earlier?: unknown } | null }>('/shopify/order-import/:accountId/start', async (req, reply) => {
    try {
      const { accountId } = req.params, given = req.body?.earlier
      const earlier = typeof given === 'string' ? given : undefined
      if (given !== undefined && earlier === undefined) return reply.code(400).send({ ok: false, code: 'BAD_EARLIER', error: 'The earlier start date is not a date.' })
      const start = await startShopifyOrderImport(accountId, req.authUser?.id ?? null, earlier)
      if (start.newlyStarted) void auditLogService.write({ userId: req.authUser?.id ?? null, ip: req.ip ?? null, entityType: 'ChannelConnection', entityId: accountId, action: 'order-import-start', before: { ordersReadFrom: null }, after: { ordersReadFrom: start.since } })
      return reply.send({ ok: true, start })
    } catch (err) {
      const { statusCode, body } = failure(err, 'SHOPIFY_ORDER_IMPORT_START_FAILED')
      return reply.code(statusCode).send(body)
    }
  })
}
