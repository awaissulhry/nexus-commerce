import { defineManifest } from '../../../core/manifest'

/**
 * The Confirm of a customer's order in one window, and its way back (office only; each handler checks the order's company and customer).
 * Who confirms takes back: no other right (a close: who may close, the handler checks both).
 */
const manage = { audiences: ['office'], permission: 'orders.manage', scope: 'record' } as const

export const manifest = defineManifest({
  'POST /sales/order-requests/:requestId/confirm/look': manage,
  'GET /sales/orders/:orderId/confirm/look': manage,
  'POST /sales/orders/:orderId/confirm': manage,
  'POST /sales/orders/:orderId/confirm/take-back': manage,
  'POST /sales/orders/:orderId/cancel/take-back': manage,
  'POST /sales/orders/:orderId/close/take-back': { audiences: ['office'], permission: 'orders.view', scope: 'record' },
  'GET /sales/order-requests/:requestId/refuse/take-back': { audiences: ['office'], permission: 'orders.view', scope: 'record' },
  'POST /sales/order-requests/:requestId/refuse/take-back': manage,
  'GET /sales/orders/:orderId/take-backs': { audiences: ['office'], permission: 'orders.view', scope: 'record' },
})
