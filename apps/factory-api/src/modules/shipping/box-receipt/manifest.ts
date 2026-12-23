import { defineManifest } from '../../../core/manifest'

/**
 * Boxes received one by one. Office: reading with shipping.view, the acts with shipping.manage (as a delivery typed by hand and "It
 * arrived at the warehouse"), each shipment checked with can() (`record`). Partner: reading with portal.salesOrders.view, the acts with
 * portal.boxes.receive over the session's party (`party`); the handler finds only the party's own shipments of the portal's company.
 * Never the floor: its scan reads a carton with GET /shipping/cartons/scan.
 */
export const manifest = defineManifest({
  'GET /shipping/boxes/by-code': { audiences: ['office'], permission: 'shipping.view', scope: 'record' },
  'GET /shipping/shipments/:shipmentId/boxes': { audiences: ['office'], permission: 'shipping.view', scope: 'record' },
  'POST /shipping/shipments/:shipmentId/boxes/received': { audiences: ['office'], permission: 'shipping.manage', scope: 'record' },
  'POST /shipping/shipments/:shipmentId/boxes/:parcelId/received': { audiences: ['office'], permission: 'shipping.manage', scope: 'record' },
  'POST /shipping/shipments/:shipmentId/boxes/:parcelId/received/undo': { audiences: ['office'], permission: 'shipping.manage', scope: 'record' },
  'GET /portal/boxes/by-code': { audiences: ['partner'], permission: 'portal.salesOrders.view', scope: 'party' },
  'POST /portal/shipments/:shipmentId/boxes/received': { audiences: ['partner'], permission: 'portal.boxes.receive', scope: 'party' },
  'POST /portal/shipments/:shipmentId/boxes/:parcelId/received': { audiences: ['partner'], permission: 'portal.boxes.receive', scope: 'party' },
  'POST /portal/shipments/:shipmentId/boxes/:parcelId/scanned': { audiences: ['partner'], permission: 'portal.boxes.receive', scope: 'party' },
  'POST /portal/shipments/:shipmentId/boxes/:parcelId/received/undo': { audiences: ['partner'], permission: 'portal.boxes.receive', scope: 'party' },
})
