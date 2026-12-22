import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { askAboutProduct } from './ask'
import { askContract, fillContract, likeContract, offerContract } from './contract'
import { fillFrom } from './fill'
import { makeLike } from './make'
import { manifest } from './manifest'
import { newProductOffer } from './offer'

/** A new product: what its window shows (./offer.ts), a copy that goes into use (./make.ts), a customer's design filled (./fill.ts), a card for who may do the rest (./ask.ts). */
export default defineRoutes('product.new-product', manifest, async (app) => {
  app.get('/product/new-product', { schema: offerContract }, async (request) => newProductOffer(request, request.query))
  app.post('/product/new-product', { schema: likeContract }, async (request, reply) => reply.code(201).send(await makeLike(request, request.body, idempotencyKeyFrom(request))))
  app.post('/product/new-product/:styleId/fill', { schema: fillContract }, async (request) => fillFrom(request, request.params.styleId, request.body, idempotencyKeyFrom(request)))
  app.post('/product/new-product/:styleId/ask', { schema: askContract }, async (request, reply) => reply.code(201).send(await askAboutProduct(request, request.params.styleId, request.body, idempotencyKeyFrom(request))))
})
