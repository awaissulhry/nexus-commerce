import { defineManifest } from '../../../core/manifest'

/**
 * Packing on the phone (and the tablet at the packing table): the boxes to pack at the device's own site, one box with all it needs, one
 * press that closes it and prints its label, the way back, the courier's number and a photo. A write needs an Idempotency-Key.
 * Floor only, with shipping.pack; the office packs through ../packing and ../cartons. Handlers find only the shipments of the device's
 * site (`record`) and answer a customer CODE, pieces, sizes, a day and a courier: never a name, an address, an order or a price.
 */
const pack = { audiences: ['floor'], permission: 'shipping.pack', scope: 'record' } as const

export const manifest = defineManifest({
  'GET /floor/packing': pack,
  'GET /floor/packing/:shipmentId': pack,
  'POST /floor/packing/:shipmentId/boxes/:boxId/close': pack,
  'POST /floor/packing/:shipmentId/boxes/:boxId/open-again': pack,
  'PUT /floor/packing/:shipmentId/courier-number': pack,
  'POST /floor/packing/:shipmentId/photos': pack,
  'POST /floor/packing/:shipmentId/photos/:fileId/complete': pack,
  'DELETE /floor/packing/:shipmentId/photos/:fileId': pack,
})
