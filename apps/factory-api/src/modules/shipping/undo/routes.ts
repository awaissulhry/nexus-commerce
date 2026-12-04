import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { undoDeliveredContract, undoShippedContract } from './contract'
import { manifest } from './manifest'
import { undoDelivered, undoShipped } from './undo'

/**
 * owr-ov-dundo (BLOCKS D44, D47): "Undo shipped…" (SHIPPED back to PACKED, the same day) and "Undo delivered / returned…" (back
 * to SHIPPED), with a reason on the override kit (undo.ts).
 */
export default defineRoutes('shipping.undo', manifest, async (app) => {
  app.post('/shipping/shipments/:shipmentId/undo-shipped', { schema: undoShippedContract }, async (request) => undoShipped(request, request.params.shipmentId, request.body, idempotencyKeyFrom(request)))
  app.post('/shipping/shipments/:shipmentId/undo-delivered', { schema: undoDeliveredContract }, async (request) => undoDelivered(request, request.params.shipmentId, request.body, idempotencyKeyFrom(request)))
})
