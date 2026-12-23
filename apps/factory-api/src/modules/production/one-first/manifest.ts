import { defineManifest } from '../../../core/manifest'

/**
 * "Make one first". Starting the piece, taking it back and making the rest: production.print.start (who prints and starts an order). The
 * customer's answer: orders.manage (who speaks for the customer). Reading: workorders.view. Every order and piece is found inside the
 * reader's companies and customers (`record`): another customer's answers as an unknown one. Office only.
 */
export const manifest = defineManifest({
  'GET /production/orders/:orderId/one-first': { audiences: ['office'], permission: 'workorders.view', scope: 'record' },
  'POST /production/orders/:orderId/one-first': { audiences: ['office'], permission: 'production.print.start', scope: 'record' },
  'POST /production/orders/:orderId/make-the-rest': { audiences: ['office'], permission: 'production.print.start', scope: 'record' },
  'POST /production/one-first/:pieceId/answer': { audiences: ['office'], permission: 'orders.manage', scope: 'record' },
  'POST /production/one-first/:pieceId/undo': { audiences: ['office'], permission: 'production.print.start', scope: 'record' },
})
