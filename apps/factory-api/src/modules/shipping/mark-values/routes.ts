import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { getMarkValuesContract, saveMarkValuesContract } from './contract'
import { manifest } from './manifest'
import { getMarkValues, saveMarkValues } from './mark-values'

/** The values the office types on a shipment for its box label (box labels, 2026-12-22). */
export default defineRoutes('shipping.mark-values', manifest, async (app) => {
  app.get('/shipping/shipments/:shipmentId/mark-values', { schema: getMarkValuesContract }, async (request) => getMarkValues(request, request.params.shipmentId))

  app.put('/shipping/shipments/:shipmentId/mark-values', { schema: saveMarkValuesContract }, async (request) =>
    saveMarkValues(request, request.params.shipmentId, request.body, idempotencyKeyFrom(request)),
  )
})
