import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { processFiles } from '../../../platform/files/service'
import { appClock } from '../../../platform/portal/tasks/clock'
import { ordersReader } from '../orders/access'
import { askMailerOf } from '../orders/ask-revised'
import { announceAskFileContract, askAgainContract, askRowsContract, completeAskFileContract, confirmAsksContract, officeAsksContract, portalAsksContract, refuseAskContract, withdrawAskContract } from './contract'
import { manifest } from './manifest'
import { confirmAsks, officeAsks, refuseAsk } from './office'
import { announceAskFile, askAgain, completeAskFile, portalAsks, saveAskRows, withdrawAsk } from './portal'

/**
 * s2-lines-tabs (session 2 PR 3, the Owner's plan 2026-12-17: O1, N10, D9): the new lines a customer asks for after Confirm (OrderLineAsk).
 * The customer's side is ./portal.ts (rows in one write, withdraw, ask again, files), the office's ./office.ts (read, confirm one or many,
 * refuse one); the pure rules are factory-domain sales/line-asks/rules.
 */
export default defineRoutes('sales.line-asks', manifest, async (app) => {
  app.get('/portal/sales-orders/:orderId/line-asks', { schema: portalAsksContract }, async (request) => portalAsks(app, request, request.params.orderId))
  app.put('/portal/sales-orders/:orderId/line-asks/rows', { schema: askRowsContract }, async (request) => saveAskRows(app, request, request.params.orderId, request.body, idempotencyKeyFrom(request)))
  app.post('/portal/sales-orders/:orderId/line-asks/:askId/withdraw', { schema: withdrawAskContract }, async (request) => withdrawAsk(app, request, request.params.orderId, request.params.askId, request.body.version, idempotencyKeyFrom(request)))
  app.post('/portal/sales-orders/:orderId/line-asks/:askId/again', { schema: askAgainContract }, async (request, reply) => reply.code(201).send(await askAgain(app, request, request.params.orderId, request.params.askId, idempotencyKeyFrom(request))))
  app.post('/portal/sales-orders/:orderId/line-asks/:askId/files', { schema: announceAskFileContract }, async (request, reply) => reply.code(201).send(await announceAskFile(processFiles(), app, request, request.params.orderId, request.params.askId, request.body, idempotencyKeyFrom(request))))
  app.post('/portal/sales-orders/:orderId/line-asks/:askId/files/:fileId/complete', { schema: completeAskFileContract }, async (request) => completeAskFile(processFiles(), app, request, request.params.orderId, request.params.askId, request.params.fileId, idempotencyKeyFrom(request)))

  app.get('/sales/orders/:orderId/line-asks', { schema: officeAsksContract }, async (request) => officeAsks(ordersReader(request), request.params.orderId, appClock(app).now()))
  app.post('/sales/orders/:orderId/line-asks/confirm', { schema: confirmAsksContract }, async (request) => confirmAsks(request, request.params.orderId, request.body, idempotencyKeyFrom(request), appClock(app), askMailerOf(app, request)))
  app.post('/sales/orders/:orderId/line-asks/:askId/refuse', { schema: refuseAskContract }, async (request) => refuseAsk(request, request.params.orderId, request.params.askId, request.body, idempotencyKeyFrom(request), appClock(app)))
})
