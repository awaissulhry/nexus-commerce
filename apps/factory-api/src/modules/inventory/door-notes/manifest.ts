import { defineManifest } from '../../../core/manifest'

/**
 * "Written at the door": who receives (inventory.receive at the plant: the office, or the warehouse's phone for its own plant) writes and
 * reads the notes, and takes their own back while nobody used it. "Not ours" is for who decides on goods without an order
 * (inventory.unplanned.decide). Taking the goods in is the window's own route (inventory/deliveries). Every write is one command.
 */
export const manifest = defineManifest({
  'POST /inventory/door-notes': { audiences: ['office', 'floor'], permission: 'inventory.receive', scope: 'record' },
  'GET /inventory/door-notes': { audiences: ['office', 'floor'], permission: 'inventory.receive', scope: 'record' },
  'GET /inventory/door-notes/:noteId': { audiences: ['office', 'floor'], permission: 'inventory.receive', scope: 'record' },
  'POST /inventory/door-notes/:noteId/close': { audiences: ['office'], permission: 'inventory.unplanned.decide', scope: 'record' },
  'POST /inventory/door-notes/:noteId/photos': { audiences: ['office', 'floor'], permission: 'inventory.receive', scope: 'record' },
  'POST /inventory/door-notes/:noteId/photos/:fileId/complete': { audiences: ['office', 'floor'], permission: 'inventory.receive', scope: 'record' },
  'POST /inventory/door-notes/:noteId/back': { audiences: ['office', 'floor'], permission: 'inventory.receive', scope: 'record' },
})
