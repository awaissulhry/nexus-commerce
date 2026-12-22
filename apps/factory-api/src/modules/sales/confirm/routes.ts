import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { confirmWaiting, lookAtWaiting } from './again'
import { takeConfirmBack } from './back'
import { confirmWaitingContract, lookContract, lookWaitingContract, takeBackConfirmContract, takeBacksContract } from './contract'
import { lookAtConfirm } from './look'
import { manifest } from './manifest'
import { takeBacksOf } from './take-backs'

/** The Confirm window's look (./look.ts), its way back (./back.ts), the second yes (./again.ts) and "Take back…" of an order (./take-backs.ts). */
export default defineRoutes('sales.confirm', manifest, async (app) => {
  app.post('/sales/order-requests/:requestId/confirm/look', { schema: lookContract }, async (request) => lookAtConfirm(request, request.params.requestId, request.body))
  app.get('/sales/orders/:orderId/confirm/look', { schema: lookWaitingContract }, async (request) => lookAtWaiting(request, request.params.orderId))
  app.post('/sales/orders/:orderId/confirm', { schema: confirmWaitingContract }, async (request) => confirmWaiting(request, request.params.orderId, request.body, idempotencyKeyFrom(request)))
  app.post('/sales/orders/:orderId/confirm/take-back', { schema: takeBackConfirmContract }, async (request) => takeConfirmBack(request, request.params.orderId, request.body, idempotencyKeyFrom(request)))
  app.get('/sales/orders/:orderId/take-backs', { schema: takeBacksContract }, async (request) => takeBacksOf(request, request.params.orderId))
})
