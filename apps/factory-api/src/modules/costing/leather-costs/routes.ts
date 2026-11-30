import { defineRoutes } from '../../../core/manifest'
import { leatherCostsContract } from './contract'
import { manifest } from './manifest'
import { leatherCosts } from './read'

/**
 * owr-s4-5a (S4 step 1.3): per leather of a product, the cost of one piece now and the standard the orders count with (the kept
 * total for the main leather; another leather's worked out from it). Read with costing.view and the cost grain.
 */
export default defineRoutes('costing.leatherCosts', manifest, async (app) => {
  app.get('/costing/styles/:styleId/leather-costs', { schema: leatherCostsContract }, async (request) => leatherCosts(request, request.params.styleId, request.query))
})
