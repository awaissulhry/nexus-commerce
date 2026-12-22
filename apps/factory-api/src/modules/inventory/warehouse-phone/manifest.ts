import { defineManifest } from '../../../core/manifest'

/**
 * The warehouse on a person's own phone, floor only, at the device's own site. The home says what waits for the warehouse now; each part
 * asks the right of its act in the handler (give inventory.issue, a delivery inventory.receive, put away inventory.transfer, boxes
 * shipping.pack, a count inventory.counts.scan) and is null for who lacks it. No answer holds a price, a cost or the name of a customer.
 * Every act is the one that stood already: ../issue, ../bin-moves, ../stock-now, ../counts-depth, modules/shipping/packing-phone.
 */
export const manifest = defineManifest({
  'GET /inventory/warehouse-phone': { audiences: ['floor'], permission: 'floor.work', scope: 'site' },
  'GET /floor/session/warehouse': { audiences: ['floor'], permission: 'floor.work', scope: 'site' },
  'POST /floor/session/warehouse': { audiences: ['floor'], permission: 'floor.work', scope: 'site' },
})
