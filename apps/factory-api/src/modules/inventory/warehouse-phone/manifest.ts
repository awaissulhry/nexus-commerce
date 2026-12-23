import { defineManifest } from '../../../core/manifest'

/**
 * The warehouse on a person's own phone, floor only, at the device's own site. The home says what waits for the warehouse now; each part
 * asks the right of its act in the handler (give inventory.issue, a delivery inventory.receive, put away inventory.transfer, boxes
 * shipping.pack, a count inventory.counts.scan) and is null for who lacks it. No answer holds a price, a cost or the name of a customer.
 * Of a pallet between our plants it says two things, "It came" and "It left" (a right of its own, ./transfers); it never makes its paper.
 * A delivery is taken in with the receipt's own work and goes back by who took it in, a moment later, while nothing of it was used.
 * Every other act is the one that stood already: ../issue, ../bin-moves, ../stock-now, ../counts-depth, modules/shipping/packing-phone.
 */
export const manifest = defineManifest({
  'GET /inventory/warehouse-phone': { audiences: ['floor'], permission: 'floor.work', scope: 'site' },
  'GET /floor/session/warehouse': { audiences: ['floor'], permission: 'floor.work', scope: 'site' },
  'POST /floor/session/warehouse': { audiences: ['floor'], permission: 'floor.work', scope: 'site' },
  'GET /inventory/warehouse-phone/deliveries/:orderId': { audiences: ['floor'], permission: 'inventory.receive', scope: 'record' },
  'POST /inventory/warehouse-phone/deliveries/:orderId': { audiences: ['floor'], permission: 'inventory.receive', scope: 'record' },
  'POST /inventory/warehouse-phone/hides/:hideId/hole': { audiences: ['floor'], permission: 'inventory.transfer', scope: 'record' },
  'POST /inventory/warehouse-phone/hides/:hideId/hole/back': { audiences: ['floor'], permission: 'inventory.transfer', scope: 'record' },
  'POST /inventory/warehouse-phone/hides/:hideId/photos': { audiences: ['floor'], permission: 'inventory.transfer', scope: 'record' },
  'POST /inventory/warehouse-phone/hides/:hideId/photos/:fileId/complete': { audiences: ['floor'], permission: 'inventory.transfer', scope: 'record' },
  'GET /inventory/warehouse-phone/customer-goods/:orderId': { audiences: ['floor'], permission: 'inventory.receive', scope: 'record' },
  'POST /inventory/warehouse-phone/customer-goods/:orderId': { audiences: ['floor'], permission: 'inventory.receive', scope: 'record' },
  'GET /inventory/warehouse-phone/transfers/:transferId': { audiences: ['floor'], permission: 'inventory.transfers.hand', scope: 'record' },
  'POST /inventory/warehouse-phone/transfers/:transferId/left': { audiences: ['floor'], permission: 'inventory.transfers.hand', scope: 'record' },
  'POST /inventory/warehouse-phone/transfers/:transferId/left/back': { audiences: ['floor'], permission: 'inventory.transfers.hand', scope: 'record' },
  'POST /inventory/warehouse-phone/transfers/:transferId/came': { audiences: ['floor'], permission: 'inventory.transfers.hand', scope: 'record' },
  'POST /inventory/warehouse-phone/transfers/:transferId/came/back': { audiences: ['floor'], permission: 'inventory.transfers.hand', scope: 'record' },
  'GET /inventory/warehouse-phone/returns': { audiences: ['floor'], permission: 'sales.returns.receive', scope: 'site' },
  'POST /inventory/warehouse-phone/returns/:returnId/here': { audiences: ['floor'], permission: 'sales.returns.receive', scope: 'record' },
  'POST /inventory/warehouse-phone/returns/:returnId/here/back': { audiences: ['floor'], permission: 'sales.returns.receive', scope: 'record' },
  'POST /inventory/warehouse-phone/deliveries/received/:receiptId/back': { audiences: ['floor'], permission: 'inventory.receive', scope: 'record' },
})
