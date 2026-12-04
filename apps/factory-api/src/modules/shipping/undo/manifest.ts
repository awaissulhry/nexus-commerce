import { defineManifest } from '../../../core/manifest'

/**
 * owr-ov-dundo (BLOCKS D44, D47): the office's undos of a shipment's moves, each with its own right (the warehouse's template), a
 * reason and the shipment checked with can() (`record`). The floor never undoes.
 */
export const manifest = defineManifest({
  // owr-b-69: the doors before the press (shipping.view; each door offered only with its right)
  'GET /shipping/shipments/:shipmentId/undo': { audiences: ['office'], permission: 'shipping.view', scope: 'record' },
  'POST /shipping/shipments/:shipmentId/undo-shipped': { audiences: ['office'], permission: 'shipping.ship.undo', scope: 'record' },
  'POST /shipping/shipments/:shipmentId/undo-delivered': { audiences: ['office'], permission: 'shipping.delivery.undo', scope: 'record' },
})
