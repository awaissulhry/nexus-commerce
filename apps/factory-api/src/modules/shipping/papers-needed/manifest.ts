import { defineManifest } from '../../../core/manifest'

/** The papers a shipment needs and "Ask …" (./contract.ts): office only; the shipment or the order is checked with can(). */
export const manifest = defineManifest({
  'GET /shipping/shipments/:shipmentId/papers-needed': { audiences: ['office'], permission: 'shipping.view', scope: 'record' },
  'POST /shipping/papers-needed/ask': { audiences: ['office'], permission: 'shipping.view', scope: 'record' },
})
