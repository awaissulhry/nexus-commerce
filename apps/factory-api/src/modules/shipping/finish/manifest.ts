import { defineManifest } from '../../../core/manifest'

/**
 * The end of the packing: one press for the office and a floor device at its own site (shipping.pack), and its way back. The handlers ask
 * the other rights: the note is the office's (shipping.ddt.issue | cancel), who brings it and "it leaves" shipping.manage, a new shipment
 * shipping.plan or shipping.manage.
 */
export const manifest = defineManifest({
  'GET /shipping/packing/:shipmentId/finish': { audiences: ['office'], permission: 'shipping.pack', scope: 'record' },
  'POST /shipping/packing/:shipmentId/finish': { audiences: ['office', 'floor'], permission: 'shipping.pack', scope: 'record' },
  'POST /shipping/packing/:shipmentId/take-back': { audiences: ['office', 'floor'], permission: 'shipping.pack', scope: 'record' },
  'POST /shipping/packing/:shipmentId/papers': { audiences: ['office'], permission: 'shipping.pack', scope: 'record' },
  'POST /shipping/packing/:shipmentId/label-file': { audiences: ['office'], permission: 'shipping.pack', scope: 'record' },
  'POST /shipping/packing/:shipmentId/label-file/:fileId/complete': { audiences: ['office'], permission: 'shipping.pack', scope: 'record' },
  'POST /shipping/finish': { audiences: ['office'], permission: 'shipping.pack', scope: 'record' },
  'POST /shipping/finish/look': { audiences: ['office'], permission: 'shipping.pack', scope: 'record' },
})
