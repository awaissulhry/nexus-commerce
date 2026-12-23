import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { INVENTORY_TRANSFER } from '@nexus/factory-domain/inventory/permissions'
import { announceHidePhotoContract, completeHidePhotoContract } from '../../production/cutting/contract'
import { announceHidePhoto, completeHidePhoto } from '../../production/cutting/photos'
import { customerGoodsContract, holeBackContract, holeContract, takeCustomerGoodsInContract, deliveryBackContract, deliveryContract, homeContract, placeContract, placeReadContract, takeInContract, transferContract, leftContract, cameContract, transferBackContract, returnsContract, goodsHereContract, goodsNotHereContract } from './contract'
import { customerGoodsAtDoor, takeCustomerGoodsIn } from './customer-goods'
import { deliveryAtDoor, takeDeliveryBack, takeIn } from './delivery'
import { holeBack, sayHole } from './hole'
import { goodsAreHere, goodsAreNotHere, returnsComing } from '../../sales/returns/arrival'
import { siteToday, warehouseHome } from './home'
import { itDidNotCome, itDidNotLeave, sayItCame, sayItLeft, transferAtDoor } from './transfers'
import { manifest } from './manifest'
import { warehousePlace, standAtWarehouse } from './place'

/** The warehouse on a phone: what waits (./home), a delivery at the door (./delivery), and "I am at the warehouse" (./place). */
export default defineRoutes('inventory.warehousePhone', manifest, async (app) => {
  app.get('/inventory/warehouse-phone', { schema: homeContract }, async (request) => warehouseHome(request))
  app.get('/floor/session/warehouse', { schema: placeReadContract }, async (request) => warehousePlace(request))
  app.post('/floor/session/warehouse', { schema: placeContract }, async (request) => standAtWarehouse(request, idempotencyKeyFrom(request)))
  app.get('/inventory/warehouse-phone/deliveries/:orderId', { schema: deliveryContract }, async (request) => deliveryAtDoor(request, request.params.orderId))
  app.post('/inventory/warehouse-phone/deliveries/:orderId', { schema: takeInContract }, async (request, reply) => reply.code(201).send(await takeIn(request, request.params.orderId, request.body, idempotencyKeyFrom(request))))
  app.post('/inventory/warehouse-phone/hides/:hideId/hole', { schema: holeContract }, async (request) => sayHole(request, request.params.hideId, idempotencyKeyFrom(request)))
  app.post('/inventory/warehouse-phone/hides/:hideId/hole/back', { schema: holeBackContract }, async (request) => holeBack(request, request.params.hideId, idempotencyKeyFrom(request)))
  app.post('/inventory/warehouse-phone/hides/:hideId/photos', { schema: announceHidePhotoContract }, async (request, reply) => reply.code(201).send(await announceHidePhoto(request, request.params.hideId, request.body, idempotencyKeyFrom(request), INVENTORY_TRANSFER)))
  app.post('/inventory/warehouse-phone/hides/:hideId/photos/:fileId/complete', { schema: completeHidePhotoContract }, async (request) => completeHidePhoto(request, request.params.hideId, request.params.fileId, idempotencyKeyFrom(request), INVENTORY_TRANSFER))
  app.get('/inventory/warehouse-phone/customer-goods/:orderId', { schema: customerGoodsContract }, async (request) => customerGoodsAtDoor(request, request.params.orderId))
  app.post('/inventory/warehouse-phone/customer-goods/:orderId', { schema: takeCustomerGoodsInContract }, async (request, reply) => reply.code(201).send(await takeCustomerGoodsIn(request, request.params.orderId, request.body, idempotencyKeyFrom(request))))
  app.get('/inventory/warehouse-phone/transfers/:transferId', { schema: transferContract }, async (request) => transferAtDoor(request, request.params.transferId))
  app.post('/inventory/warehouse-phone/transfers/:transferId/left', { schema: leftContract }, async (request) => sayItLeft(request, request.params.transferId, request.body, idempotencyKeyFrom(request)))
  app.post('/inventory/warehouse-phone/transfers/:transferId/left/back', { schema: transferBackContract }, async (request) => itDidNotLeave(request, request.params.transferId, idempotencyKeyFrom(request)))
  app.post('/inventory/warehouse-phone/transfers/:transferId/came', { schema: cameContract }, async (request) => sayItCame(request, request.params.transferId, request.body, idempotencyKeyFrom(request)))
  app.post('/inventory/warehouse-phone/transfers/:transferId/came/back', { schema: transferBackContract }, async (request) => itDidNotCome(request, request.params.transferId, idempotencyKeyFrom(request)))
  app.get('/inventory/warehouse-phone/returns', { schema: returnsContract }, async (request) => returnsComing(request, await siteToday(request), request.query.code))
  app.post('/inventory/warehouse-phone/returns/:returnId/here', { schema: goodsHereContract }, async (request, reply) => reply.code(201).send(await goodsAreHere(request, request.params.returnId, request.body, idempotencyKeyFrom(request))))
  app.post('/inventory/warehouse-phone/returns/:returnId/here/back', { schema: goodsNotHereContract }, async (request) => goodsAreNotHere(request, request.params.returnId, request.body, idempotencyKeyFrom(request)))
  app.post('/inventory/warehouse-phone/deliveries/received/:receiptId/back', { schema: deliveryBackContract }, async (request) => takeDeliveryBack(request, request.params.receiptId, idempotencyKeyFrom(request)))
})
