import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { takeBackDelivery } from './back'
import { cameIn } from './came'
import { backContract, cameContract, countsContract, listContract, windowContract, withoutOrderContract, withoutOrderWindowContract } from './contract'
import { listDeliveries, stockTabCounts } from './list'
import { manifest } from './manifest'
import { deliveryWindow } from './window'
import { takeInWithoutOrder, withoutOrderWindow } from './without-order'

/** Deliveries: what comes and what came, "It came…" in one press, its way back, goods without an order (see each file). */
export default defineRoutes('inventory.deliveries', manifest, async (app) => {
  app.get('/inventory/deliveries', { schema: listContract }, async (request) => listDeliveries(request, request.query))
  app.get('/inventory/deliveries/counts', { schema: countsContract }, async (request) => stockTabCounts(request, request.query))
  app.get('/inventory/deliveries/window', { schema: windowContract }, async (request) => deliveryWindow(request, request.query))
  app.post('/inventory/deliveries', { schema: cameContract }, async (request, reply) => reply.code(201).send(await cameIn(request, request.body, idempotencyKeyFrom(request))))
  app.post('/inventory/deliveries/:receiptId/back', { schema: backContract }, async (request) => takeBackDelivery(request, request.params.receiptId, request.body, idempotencyKeyFrom(request)))
  app.get('/inventory/deliveries/without-order', { schema: withoutOrderWindowContract }, async (request) => withoutOrderWindow(request, request.query))
  app.post('/inventory/deliveries/without-order', { schema: withoutOrderContract }, async (request, reply) => reply.code(201).send(await takeInWithoutOrder(request, request.body, idempotencyKeyFrom(request))))
})
