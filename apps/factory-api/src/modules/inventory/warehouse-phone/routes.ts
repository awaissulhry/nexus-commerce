import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { homeContract, placeContract, placeReadContract } from './contract'
import { warehouseHome } from './home'
import { manifest } from './manifest'
import { isAtWarehouse, standAtWarehouse } from './place'

/** The warehouse on a phone: what waits (./home), and "I am at the warehouse" (./place). */
export default defineRoutes('inventory.warehousePhone', manifest, async (app) => {
  app.get('/inventory/warehouse-phone', { schema: homeContract }, async (request) => warehouseHome(request))
  app.get('/floor/session/warehouse', { schema: placeReadContract }, async (request) => ({ atWarehouse: await isAtWarehouse(request) }))
  app.post('/floor/session/warehouse', { schema: placeContract, placeReadContract }, async (request) => standAtWarehouse(request, idempotencyKeyFrom(request)))
})
