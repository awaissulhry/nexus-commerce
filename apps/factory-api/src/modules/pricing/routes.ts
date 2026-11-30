import { defineRoutes } from '../../core/manifest'
import { readPriceAsks } from './asks'
import { priceAsksContract } from './contract'
import { manifest } from './manifest'

/** The agreed prices (owr-s4-1; loaded by its folder, core/autoload.ts): ./asks.ts — one customer's open price asks. */
export default defineRoutes('pricing', manifest, async (app) => {
  app.get('/pricing/agreed/asks', { schema: priceAsksContract }, async (request) => readPriceAsks(request, request.query))
})
