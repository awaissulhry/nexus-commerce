import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { askFor } from './ask'
import { askContract, papersNeededContract } from './contract'
import { manifest } from './manifest'
import { papersOf } from './read'

/** The papers a shipment needs, and asking for one (./contract.ts). */
export default defineRoutes('shipping.papersNeeded', manifest, async (app) => {
  app.get('/shipping/shipments/:shipmentId/papers-needed', { schema: papersNeededContract }, async (request) => papersOf(request, request.params.shipmentId))
  app.post('/shipping/papers-needed/ask', { schema: askContract }, async (request, reply) => {
    const { made, ...answer } = await askFor(request, request.body, idempotencyKeyFrom(request))
    return reply.code(made ? 201 : 200).send(answer)
  })
})
