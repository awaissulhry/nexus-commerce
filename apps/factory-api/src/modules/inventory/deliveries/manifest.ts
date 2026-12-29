import { defineManifest } from '../../../core/manifest'

/**
 * Deliveries (Stock › Deliveries), office only: what comes and what came (inventory.stock.view over company, site and supplier; the window
 * and the press inventory.receive, "Take back" inventory.reverse). Telling the supplier also needs inventory.discrepancies.manage and
 * .report and purchasing.claims.manage (checked in the handler: a person without them takes the goods in and the bad part goes on hold, but
 * nobody is written to). Goods without an order go straight into stock only by who decides on them (inventory.unplanned.decide), and a supplier
 * or a material is made with them only by who may make one (parties.manage, product.materials.manage; checked in the handler). Every write is one command with an Idempotency-Key.
 */
export const manifest = defineManifest({
  'GET /inventory/deliveries': { audiences: ['office'], permission: 'inventory.stock.view', scope: 'record' },
  'GET /inventory/deliveries/counts': { audiences: ['office'], permission: 'inventory.stock.view', scope: 'record' },
  'GET /inventory/deliveries/window': { audiences: ['office'], permission: 'inventory.receive', scope: 'record' },
  'POST /inventory/deliveries': { audiences: ['office'], permission: 'inventory.receive', scope: 'record' },
  'POST /inventory/deliveries/:receiptId/back': { audiences: ['office'], permission: 'inventory.reverse', scope: 'record' },
  'GET /inventory/deliveries/from-customer': { audiences: ['office'], permission: 'inventory.receive', scope: 'record' },
  'GET /inventory/deliveries/without-order': { audiences: ['office'], permission: 'inventory.receive', scope: 'record' },
  'POST /inventory/deliveries/without-order': { audiences: ['office'], permission: 'inventory.receive', scope: 'record' },
})
