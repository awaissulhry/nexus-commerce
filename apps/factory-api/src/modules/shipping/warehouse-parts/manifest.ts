import { defineManifest } from '../../../core/manifest'

/**
 * One piece out of our warehouse: office only, no new right. Reading asks shipping.view; sending, taking back and the tracking number
 * shipping.manage (as "Send on"); their customs papers shipping.customs.manage and the price grain, as those of a shipment; the delivery note made or annulled in the same press shipping.ddt.issue | cancel, asked in ./acts.ts.
 */
export const manifest = defineManifest({
  'GET /shipping/shipments/:shipmentId/warehouse-parts': { audiences: ['office'], permission: 'shipping.view', scope: 'record' },
  'POST /shipping/shipments/:shipmentId/warehouse-parts': { audiences: ['office'], permission: 'shipping.manage', scope: 'record' },
  'POST /shipping/warehouse-parts/:partId/take-back': { audiences: ['office'], permission: 'shipping.manage', scope: 'record' },
  'POST /shipping/warehouse-parts/:partId/arrived': { audiences: ['office'], permission: 'shipping.manage', scope: 'record' },
  'PUT /shipping/warehouse-parts/:partId/tracking': { audiences: ['office'], permission: 'shipping.manage', scope: 'record' },
  'POST /shipping/warehouse-parts/:partId/customs-invoice': { audiences: ['office'], permission: 'shipping.customs.manage', scope: 'record' },
  'POST /shipping/warehouse-parts/:partId/postal-form': { audiences: ['office'], permission: 'shipping.customs.manage', scope: 'record' },
  'POST /shipping/warehouse-parts/:partId/papers': { audiences: ['office'], permission: 'shipping.view', scope: 'record' },
})
