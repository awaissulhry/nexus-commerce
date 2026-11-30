import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { readLeathersContract, setLeathersContract } from './contract'
import { readLeathers, setLeathers } from './leathers'
import { manifest } from './manifest'

/**
 * owr-s4-5a (S4 step 1 = C9): a product's leathers — read them, and set them all at once (ONE command; an Idempotency-Key makes a
 * repeat answer from its receipt; the style's version is checked and bumped).
 */
export default defineRoutes('product.leathers', manifest, async (app) => {
  app.get('/product/styles/:styleId/leathers', { schema: readLeathersContract }, async (request) => readLeathers(request, request.params.styleId))
  app.put('/product/styles/:styleId/leathers', { schema: setLeathersContract }, async (request) => setLeathers(request, request.params.styleId, request.body, idempotencyKeyFrom(request)))
})
