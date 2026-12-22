import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { confirmWaiting, lookAtWaiting } from './again'
import { takeConfirmBack } from './back'
import { confirmWaitingContract, lookContract, lookWaitingContract, refusalBackContract, takeBackConfirmContract, takeBackEndContract, takeBackRefusalContract, takeBacksContract } from './contract'
import { refusalBackOf, takeCancelBack, takeCloseBack, takeRefusalBack } from './end-back'
import { lookAtConfirm } from './look'
import { manifest } from './manifest'
import { takeBacksOf } from './take-backs'

/** The Confirm window's look (./look.ts), its way back (./back.ts), the second yes (./again.ts), the way back of a cancel, a close and a no (./end-back.ts) and "Take back…" of an order (./take-backs.ts). */
export default defineRoutes('sales.confirm', manifest, async (app) => {
  app.post('/sales/order-requests/:requestId/confirm/look', { schema: lookContract }, async (request) => lookAtConfirm(request, request.params.requestId, request.body))
  app.get('/sales/orders/:orderId/confirm/look', { schema: lookWaitingContract }, async (request) => lookAtWaiting(request, request.params.orderId))
  app.post('/sales/orders/:orderId/confirm', { schema: confirmWaitingContract }, async (request) => confirmWaiting(request, request.params.orderId, request.body, idempotencyKeyFrom(request)))
  app.post('/sales/orders/:orderId/confirm/take-back', { schema: takeBackConfirmContract }, async (request) => takeConfirmBack(request, request.params.orderId, request.body, idempotencyKeyFrom(request)))
  app.post('/sales/orders/:orderId/cancel/take-back', { schema: takeBackEndContract }, async (request) => takeCancelBack(request, request.params.orderId, request.body, idempotencyKeyFrom(request)))
  app.post('/sales/orders/:orderId/close/take-back', { schema: takeBackEndContract }, async (request) => takeCloseBack(request, request.params.orderId, request.body, idempotencyKeyFrom(request)))
  app.get('/sales/order-requests/:requestId/refuse/take-back', { schema: refusalBackContract }, async (request) => refusalBackOf(request, request.params.requestId))
  app.post('/sales/order-requests/:requestId/refuse/take-back', { schema: takeBackRefusalContract }, async (request) => takeRefusalBack(request, request.params.requestId, request.body, idempotencyKeyFrom(request)))
  app.get('/sales/orders/:orderId/take-backs', { schema: takeBacksContract }, async (request) => takeBacksOf(request, request.params.orderId))
})
