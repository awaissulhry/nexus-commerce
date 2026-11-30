import { defineRoutes } from '../../../core/manifest'
import { productHistoryContract } from './contract'
import { productHistory } from './history'
import { manifest } from './manifest'

/**
 * owr-s4-14b item 14 (SP-22 / SP-23; design prod.js:114-131 `prodHist`, `prodHistSec`): the product's "What changed" — the Tech
 * pack's history read (techpack/documents historyOf) without "since", plus the product's asks and, for the owner, its costs.
 */
export default defineRoutes('product.history', manifest, async (app) => {
  app.get('/product/styles/:styleId/history', { schema: productHistoryContract }, async (request) => productHistory(request, request.params.styleId))
})
