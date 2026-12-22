import { defineManifest } from '../../../core/manifest'

/** The box label's values typed on a shipment (box labels, 2026-12-22): the office only, shipping.manage over the shipment (`record`). */
export const manifest = defineManifest({
  'GET /shipping/shipments/:shipmentId/mark-values': { audiences: ['office'], permission: 'shipping.manage', scope: 'record' },
  'PUT /shipping/shipments/:shipmentId/mark-values': { audiences: ['office'], permission: 'shipping.manage', scope: 'record' },
})
