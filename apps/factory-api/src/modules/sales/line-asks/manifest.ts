import { defineManifest, SIGNED_IN } from '../../../core/manifest'

/**
 * s2-lines-tabs (session 2 PR 3): the new lines a customer asks for after Confirm. The customer reads them with its orders
 * (portal.salesOrders.view: the Designer too, no price in the answer) and asks with portal.salesOrders.ask (Buyer, Production, Admin;
 * D9: never the Designer), inside its party (row-level security; another customer's order is "Order not found."); a file also needs
 * portal.upload (the handler, as on a draft). The office reads them with the order and answers with orders.manage over its company and
 * customer (`record`: the handler; the manifest asks for a signed-in person, as the order's own reads the factory's designer uses do).
 */
export const manifest = defineManifest({
  'GET /portal/sales-orders/:orderId/line-asks': { audiences: ['partner'], permission: 'portal.salesOrders.view', scope: 'party' },
  'PUT /portal/sales-orders/:orderId/line-asks/rows': { audiences: ['partner'], permission: 'portal.salesOrders.ask', scope: 'party' },
  'POST /portal/sales-orders/:orderId/line-asks/:askId/withdraw': { audiences: ['partner'], permission: 'portal.salesOrders.ask', scope: 'party' },
  'POST /portal/sales-orders/:orderId/line-asks/:askId/again': { audiences: ['partner'], permission: 'portal.salesOrders.ask', scope: 'party' },
  'POST /portal/sales-orders/:orderId/line-asks/:askId/files': { audiences: ['partner'], permission: 'portal.salesOrders.ask', scope: 'party' },
  'POST /portal/sales-orders/:orderId/line-asks/:askId/files/:fileId/complete': { audiences: ['partner'], permission: 'portal.salesOrders.ask', scope: 'party' },
  'GET /sales/orders/:orderId/line-asks': { audiences: ['office'], permission: SIGNED_IN, scope: 'record' },
  'POST /sales/orders/:orderId/line-asks/confirm': { audiences: ['office'], permission: 'orders.manage', scope: 'record' },
  'POST /sales/orders/:orderId/line-asks/:askId/refuse': { audiences: ['office'], permission: 'orders.manage', scope: 'record' },
})
