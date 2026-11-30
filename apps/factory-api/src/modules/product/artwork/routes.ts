import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { addArtwork, moveArtwork, patchArtwork, readArtwork } from './artwork'
import { addArtworkContract, moveArtworkContract, patchArtworkContract, readArtworkContract } from './contract'
import { manifest } from './manifest'

/**
 * owr-s4-7s step 2 (round 38 "Logos and artwork"): read a product's logo rows; add one (empty, printed); change one; take one
 * out (kept) or put it back. ONE command each, an Idempotency-Key makes a repeat answer from its receipt.
 */
export default defineRoutes('product.artwork', manifest, async (app) => {
  app.get('/product/styles/:styleId/artwork', { schema: readArtworkContract }, async (request) => readArtwork(request, request.params.styleId))
  app.post('/product/styles/:styleId/artwork', { schema: addArtworkContract }, async (request, reply) => reply.code(201).send(await addArtwork(request, request.params.styleId, idempotencyKeyFrom(request))))
  app.patch('/product/styles/:styleId/artwork/:artworkId', { schema: patchArtworkContract }, async (request) => patchArtwork(request, request.params.styleId, request.params.artworkId, request.body, idempotencyKeyFrom(request)))
  app.post('/product/styles/:styleId/artwork/:artworkId/take-out', { schema: moveArtworkContract }, async (request) =>
    moveArtwork(request, request.params.styleId, request.params.artworkId, 'out', request.body.version, idempotencyKeyFrom(request)),
  )
  app.post('/product/styles/:styleId/artwork/:artworkId/put-back', { schema: moveArtworkContract }, async (request) =>
    moveArtwork(request, request.params.styleId, request.params.artworkId, 'back', request.body.version, idempotencyKeyFrom(request)),
  )
})
