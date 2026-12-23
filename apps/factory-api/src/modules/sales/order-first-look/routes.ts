import { defineRoutes } from '../../../core/manifest'
import { firstLookContract } from './contract'
import { firstLook } from './first-look'
import { manifest } from './manifest'

export default defineRoutes('sales.order-first-look', manifest, async (app) => {
  app.get('/sales/orders/:orderId/first-look', { schema: firstLookContract }, async (request) => firstLook(request, request.params.orderId))
})
