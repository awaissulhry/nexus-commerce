import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { agreePriceContract, priceStateContract, pricesWaitingContract, priceViewContract, setPriceContract, shipmentPriceContract, takeAgreedBackContract, takePriceBackContract } from './contract'
import { manifest } from './manifest'
import { readPrice, readPriceState, readPricesWaiting, readShipmentPrice } from './read'
import { agreePrice, setOrderPrice, takeAgreedBack, takePriceBack } from './write'

/** The price of one order: where it stands (./read), set and asked of the customer, taken back (./write); what the customer reads: ./ask. */
export default defineRoutes('sales.orderPrice', manifest, async (app) => {
  app.get('/sales/order-price/waiting', { schema: pricesWaitingContract }, async (request) => readPricesWaiting(request))
  app.get('/sales/order-price/shipment/:shipmentId', { schema: shipmentPriceContract }, async (request) => readShipmentPrice(request, request.params.shipmentId))
  app.get('/sales/order-price/:kind/:recordId/state', { schema: priceStateContract }, async (request) => readPriceState(request, request.params.kind, request.params.recordId))
  app.get('/sales/order-price/:kind/:recordId', { schema: priceViewContract }, async (request) => readPrice(request, request.params.kind, request.params.recordId))
  app.put('/sales/order-price/:kind/:recordId', { schema: setPriceContract }, async (request) => setOrderPrice(request, request.params.kind, request.params.recordId, request.body, idempotencyKeyFrom(request)))
  app.post('/sales/order-price/:kind/:recordId/take-back', { schema: takePriceBackContract }, async (request) => takePriceBack(request, request.params.kind, request.params.recordId, request.body, idempotencyKeyFrom(request)))
  app.post('/sales/order-price/:kind/:recordId/agreed', { schema: agreePriceContract }, async (request) => agreePrice(request, request.params.kind, request.params.recordId, request.body, idempotencyKeyFrom(request)))
  app.post('/sales/order-price/:kind/:recordId/agreed/take-back', { schema: takeAgreedBackContract }, async (request) => takeAgreedBack(request, request.params.kind, request.params.recordId, request.body, idempotencyKeyFrom(request)))
})
