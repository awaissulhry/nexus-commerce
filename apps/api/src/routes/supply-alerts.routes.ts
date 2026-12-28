/**
 * FBA v3 FB-6 — supply (low-stock) alert settings, per-person SKU snoozes and the delivery log. Nothing here sends
 * an alert (FB-7 does). Boards: design/fba-v3/X15AlertSettings, X14AlertsBell, X17AlertsDeskStates.
 *
 *   GET    /api/settings/notifications/supply-alerts              → { settings, source, seededAt, updatedAt, updatedBy, webhook, people, bouncesHeard, phonePush }
 *   PUT    /api/settings/notifications/supply-alerts              (Idempotency-Key) only the fields sent → the same shape
 *   GET    /api/settings/notifications/supply-alerts/deliveries   ?status=&channel=&kind=&limit=&cursor= → { deliveries, nextCursor }
 *   POST   /api/settings/notifications/supply-alerts/test         (Idempotency-Key) FB-7 "Send a test" (X15 / X17): one signed
 *                                                                 test POST to the alerts' webhook → { delivery } (kind TEST)
 *   GET    /api/notifications/supply/snoozes                      → { snoozes } (mine)
 *   PUT    /api/notifications/supply/snoozes/:productId           (Idempotency-Key) { for: 1d | 3d | level-change | mute } → { snooze }
 *   DELETE /api/notifications/supply/snoozes/:productId           (Idempotency-Key) → { ok, removed } (Undo / unmute)
 *
 * Permissions (permissions-manifest): settings read / settings.notifications.edit for the settings and the log ("Only
 * the Owner and admins change these settings", X17); a snooze is the person's own (dashboard, like the bell) and always
 * the session user's, never a user the body names. The work is in services/supply/supply-alert-settings.service.ts and
 * (sending) services/supply/supply-alert-sender.service.ts.
 */
import { randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { requestUserId, sessionActor } from '../lib/auth/request-permission.js'
import {
  SupplyAlertError,
  listDeliveries,
  listMySnoozes,
  readSupplyAlertSettings,
  saveSupplyAlertSettings,
  snoozeSku,
  unsnoozeSku,
  withPeople,
} from '../services/supply/supply-alert-settings.service.js'
import { sendSupplyAlertTest } from '../services/supply/supply-alert-sender.service.js'

async function answer<T>(reply: FastifyReply, work: () => Promise<T>) {
  try {
    return reply.send(await work())
  } catch (error) {
    if (error instanceof SupplyAlertError) return reply.code(error.status).send({ ok: false, code: error.code, error: error.message })
    const status = (error as { statusCode?: unknown })?.statusCode
    if (status === 403) return reply.code(403).send({ ok: false, code: 'FORBIDDEN', error: (error as Error).message })
    // Never log a request body: only the route and the message.
    reply.request.log.error({ route: reply.request.routeOptions.url, message: error instanceof Error ? error.message : String(error) }, '[supply-alerts] failed')
    return reply.code(500).send({ ok: false, code: 'FAILED', error: error instanceof Error ? error.message.slice(0, 400) : String(error) })
  }
}

const productIdOf = (request: FastifyRequest) => (request.params as { productId: string }).productId

export default async function supplyAlertsRoutes(app: FastifyInstance) {
  app.get('/settings/notifications/supply-alerts', async (_request, reply) => answer(reply, async () => withPeople(await readSupplyAlertSettings())))
  app.put('/settings/notifications/supply-alerts', async (request, reply) =>
    answer(reply, async () => withPeople(await saveSupplyAlertSettings(request.body ?? {}, sessionActor(request) ?? null))))
  app.get('/settings/notifications/supply-alerts/deliveries', async (request, reply) =>
    answer(reply, () => listDeliveries((request.query ?? {}) as Record<string, unknown>)))
  // One test per press: the Idempotency-Key names the press (the delivery's dedupe), so a resend replays it.
  app.post('/settings/notifications/supply-alerts/test', async (request, reply) => {
    const key = request.headers['idempotency-key']
    const pressId = typeof key === 'string' && key.trim() ? key.trim().slice(0, 200) : randomUUID()
    return answer(reply, () => sendSupplyAlertTest(pressId))
  })

  app.get('/notifications/supply/snoozes', async (request, reply) => answer(reply, () => listMySnoozes(requestUserId(request))))
  app.put('/notifications/supply/snoozes/:productId', async (request, reply) =>
    answer(reply, () => snoozeSku(requestUserId(request), productIdOf(request), request.body ?? {})))
  app.delete('/notifications/supply/snoozes/:productId', async (request, reply) =>
    answer(reply, () => unsnoozeSku(requestUserId(request), productIdOf(request))))
}
