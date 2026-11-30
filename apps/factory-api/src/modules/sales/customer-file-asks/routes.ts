import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { ordersReader } from '../orders/access'
import { officeAnswerAskContract, officeAsksOfRecordContract, portalAcceptAskContract, portalAskAgainContract, portalAskOnOrderContract, portalAskOnRequestContract, portalAsksOfOrderContract, portalAsksOfRequestContract, portalWithdrawAskContract } from './contract'
import { manifest } from './manifest'
import { answerCustomerAsk, customerAsksOf } from './office'
import { acceptAsk, askAgain, askOnOrder, askOnRequest, asksOfOrder, asksOfRequest, withdrawAsk } from './portal'

/**
 * owr-s2-2 P10 — "Ask the factory for a file…": the customer asks on one of its orders (portal), the office answers with a file of the
 * order shared with the customer ("Upload for this ask"). Loaded by its folder (core/autoload.ts: a module part one level under
 * modules/sales). The shapes: ./contract.ts.
 */
export default defineRoutes('sales.customer-file-asks', manifest, async (app) => {
  app.get('/portal/sales-orders/:orderId/file-asks', { schema: portalAsksOfOrderContract }, async (request) => asksOfOrder(app, request, request.params.orderId))
  app.post('/portal/sales-orders/:orderId/file-asks', { schema: portalAskOnOrderContract }, async (request, reply) => reply.code(201).send(await askOnOrder(app, request, request.params.orderId, request.body, idempotencyKeyFrom(request))))
  app.get('/portal/order-requests/:requestId/file-asks', { schema: portalAsksOfRequestContract }, async (request) => asksOfRequest(app, request, request.params.requestId))
  app.post('/portal/order-requests/:requestId/file-asks', { schema: portalAskOnRequestContract }, async (request, reply) => reply.code(201).send(await askOnRequest(app, request, request.params.requestId, request.body, idempotencyKeyFrom(request))))
  app.post('/portal/file-asks/:askId/withdraw', { schema: portalWithdrawAskContract }, async (request) => withdrawAsk(app, request, request.params.askId, request.body, idempotencyKeyFrom(request)))
  // owr-s2-9b: "Accept" / "Ask again…" on the file that came (prototype files.js:28).
  app.post('/portal/file-asks/:askId/accept', { schema: portalAcceptAskContract }, async (request) => acceptAsk(app, request, request.params.askId, request.body, idempotencyKeyFrom(request)))
  app.post('/portal/file-asks/:askId/ask-again', { schema: portalAskAgainContract }, async (request, reply) => reply.code(201).send(await askAgain(app, request, request.params.askId, request.body, idempotencyKeyFrom(request))))
  app.get('/sales/customer-file-asks', { schema: officeAsksOfRecordContract }, async (request) => customerAsksOf(ordersReader(request), request.query))
  app.post('/sales/customer-file-asks/:askId/answer', { schema: officeAnswerAskContract }, async (request) => answerCustomerAsk(request, request.params.askId, request.body, idempotencyKeyFrom(request)))
})
