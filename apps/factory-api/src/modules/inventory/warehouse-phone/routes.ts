import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { deliveryBackContract, deliveryContract, homeContract, placeContract, placeReadContract, takeInContract } from './contract'
import { deliveryAtDoor, takeDeliveryBack, takeIn } from './delivery'
import { warehouseHome } from './home'
import { manifest } from './manifest'
import { isAtWarehouse, standAtWarehouse } from './place'

/** The warehouse on a phone: what waits (./home), a delivery at the door (./delivery), and "I am at the warehouse" (./place). */
export default defineRoutes('inventory.warehousePhone', manifest, async (app) => {
  app.get('/inventory/warehouse-phone', { schema: homeContract }, async (request) => warehouseHome(request))
  app.get('/floor/session/warehouse', { schema: placeReadContract }, async (request) => ({ atWarehouse: await isAtWarehouse(request) }))
  app.post('/floor/session/warehouse', { schema: placeContract, placeReadContract }, async (request) => standAtWarehouse(request, idempotencyKeyFrom(request)))
  app.get('/inventory/warehouse-phone/deliveries/:orderId', { schema: deliveryContract }, async (request) => deliveryAtDoor(request, request.params.orderId))
  app.post('/inventory/warehouse-phone/deliveries/:orderId', { schema: takeInContract }, async (request, reply) => reply.code(201).send(await takeIn(request, request.params.orderId, request.body, idempotencyKeyFrom(request))))
  app.post('/inventory/warehouse-phone/deliveries/received/:receiptId/back', { schema: deliveryBackContract }, async (request) => takeDeliveryBack(request, request.params.receiptId, idempotencyKeyFrom(request)))
})
