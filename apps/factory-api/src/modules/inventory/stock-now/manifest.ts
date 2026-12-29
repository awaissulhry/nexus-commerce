import { defineManifest } from '../../../core/manifest'

/**
 * The page Stock (modules/inventory/stock-now): where everything lies, "Give to an order…", "Move…", "Count…", the history and the way back of
 * every act. The reads are the office's (inventory.stock.view, a person who reaches every customer; none of them says a price). Giving, moving
 * and taking one's own act back also serve a floor device at its own site. "Take back" asks inventory.reverse in the handler, or the act's own
 * right from the person who did it a moment ago.
 */
export const manifest = defineManifest({
  'GET /inventory/now': { audiences: ['office'], permission: 'inventory.stock.view', scope: 'record' },
  'GET /inventory/now/item': { audiences: ['office'], permission: 'inventory.stock.view', scope: 'record' },
  'GET /inventory/now/places': { audiences: ['office'], permission: 'inventory.stock.view', scope: 'record' },
  'GET /inventory/now/history': { audiences: ['office'], permission: 'inventory.stock.view', scope: 'record' },
  'GET /inventory/now/which': { audiences: ['office'], permission: 'inventory.stock.view', scope: 'record' },
  'POST /inventory/now/give': { audiences: ['office', 'floor'], permission: 'inventory.issue', scope: 'record' },
  'POST /inventory/now/work/:workOrderId/give-all': { audiences: ['office'], permission: 'inventory.issue', scope: 'record' },
  'POST /inventory/now/move': { audiences: ['office', 'floor'], permission: 'inventory.transfer', scope: 'record' },
  'GET /inventory/now/count': { audiences: ['office'], permission: 'inventory.counts.manage', scope: 'record' },
  'POST /inventory/now/count': { audiences: ['office'], permission: 'inventory.counts.manage', scope: 'record' },
  'POST /inventory/now/acts/:moveId/back': { audiences: ['office', 'floor'], permission: 'signed-in', scope: 'record' },
})
