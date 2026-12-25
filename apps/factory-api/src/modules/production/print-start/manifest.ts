import { defineManifest } from '../../../core/manifest'

/**
 * "Print and start the work" (owb- order workflow, S3 ss2; settle L3): production.print.start (Sales; the Owner by every(); never the
 * floor, never a partner, the designer only by the per-person offer). The handler checks the order with can() over its company and
 * customer (`record`): another customer's order answers as an unknown one.
 */
export const manifest = defineManifest({
  // Today's cards: the handler answers what the reader's own rights solve (certificates, releases, buying) and what stops the print of the orders
  // they may start, each over their reach of that right.
  'GET /production/print-start/needs': { audiences: ['office'], permission: 'home.view', scope: 'record' },
  'GET /production/orders/:orderId/print-start': { audiences: ['office'], permission: 'production.print.start', scope: 'record' },
  'GET /production/orders/:orderId/print-start/materials': { audiences: ['office'], permission: 'production.print.start', scope: 'record' },
  // The people who place the scan code: production.print.start OR the designer on the order (the handler; ../prints/manifest).
  'GET /production/orders/:orderId/drawing-pages': { audiences: ['office'], permission: 'signed-in', scope: 'record' },
  'PUT /production/orders/:orderId/drawing-pages': { audiences: ['office'], permission: 'signed-in', scope: 'record' },
  'POST /production/orders/:orderId/print-drawing': { audiences: ['office'], permission: 'production.print.start', scope: 'record' },
  'POST /production/orders/:orderId/print-start/take-back': { audiences: ['office'], permission: 'production.print.start', scope: 'record' },
  'POST /production/orders/:orderId/print-and-start': { audiences: ['office'], permission: 'production.print.start', scope: 'record' },
})
