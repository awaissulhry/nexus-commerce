import { defineManifest, SIGNED_IN } from '../../../core/manifest'

/**
 * owr-s2-2 P10: the customer's asks to the factory for a file (CustomerFileAsk). The portal: partner sessions inside their party (row-level
 * security), on the portal's company — reading takes who reads the record (orders: portal.salesOrders.view; a Draft/Sent order:
 * portal.orderDrafts.edit, like its own read), asking and cancelling take portal.upload (the handler checks it over the order and the
 * party, and refuses an office preview). The office: the list is the orders' read rule (orders.view, or orders.view.own while on the
 * order: a manifest names ONE permission, so it says signed-in and the handler refuses a caller with neither, then checks the order
 * with ../orders/access.ts assertSees); the answer is files.upload over the order (checked again per record by the handler).
 */
export const manifest = defineManifest({
  'GET /portal/sales-orders/:orderId/file-asks': { audiences: ['partner'], permission: 'portal.salesOrders.view', scope: 'party' },
  'POST /portal/sales-orders/:orderId/file-asks': { audiences: ['partner'], permission: 'portal.upload', scope: 'party' },
  'GET /portal/order-requests/:requestId/file-asks': { audiences: ['partner'], permission: 'portal.orderDrafts.edit', scope: 'party' },
  'POST /portal/order-requests/:requestId/file-asks': { audiences: ['partner'], permission: 'portal.upload', scope: 'party' },
  'POST /portal/file-asks/:askId/withdraw': { audiences: ['partner'], permission: 'portal.upload', scope: 'party' },
  // owr-s2-9b: the customer's answer to the file that came ("Accept" / "Ask again…"): the same person who asks (portal.upload).
  'POST /portal/file-asks/:askId/accept': { audiences: ['partner'], permission: 'portal.upload', scope: 'party' },
  'POST /portal/file-asks/:askId/ask-again': { audiences: ['partner'], permission: 'portal.upload', scope: 'party' },
  'GET /sales/customer-file-asks': { audiences: ['office'], permission: SIGNED_IN, scope: 'record' },
  'POST /sales/customer-file-asks/:askId/answer': { audiences: ['office'], permission: 'files.upload', scope: 'record' },
})
