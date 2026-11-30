import { defineManifest } from '../../core/manifest'

/**
 * Your customers — the brand's own book (owr- S3, owr-s3-1; plan.md D10, D11 line 5; R3 § 3A). Partner sessions only, inside their
 * party (row-level security; the book's tables grant nothing to the office, the floor or the platform). Reading needs
 * portal.brandCustomers.view, keeping it portal.brandCustomers.manage (the customer Buyer, Finance and Designer; the Admin follows);
 * money also needs the price grain of the role (the handlers and the grain filter). Every route but the agreement's two waits for the
 * brand's logged acceptance of the processing agreement (./access.ts openBook). The one office route reads only the delivery copy the
 * brand put on an order ("Deliver directly"), with orders.view over that order.
 */
const view = { audiences: ['partner'], permission: 'portal.brandCustomers.view', scope: 'party' } as const
const manage = { audiences: ['partner'], permission: 'portal.brandCustomers.manage', scope: 'party' } as const

export const manifest = defineManifest({
  // ---- the processing agreement (art. 28): the gate of the book
  'GET /portal/brand-book/agreement': view,
  'POST /portal/brand-book/agreement': manage,
  // ---- Your customers
  'GET /portal/brand-customers': view,
  'POST /portal/brand-customers': manage,
  'POST /portal/brand-customers/kind': manage,
  'POST /portal/brand-customers/delete': manage,
  'GET /portal/brand-customers/export': manage,
  'GET /portal/brand-customers/for-order': view,
  'GET /portal/brand-customers/orders/linkable': view,
  'GET /portal/brand-customers/:customerId': view,
  'PATCH /portal/brand-customers/:customerId': manage,
  'DELETE /portal/brand-customers/:customerId': manage,
  'POST /portal/brand-customers/:customerId/back': manage,
  'POST /portal/brand-customers/:customerId/erase': manage,
  // ---- People & addresses
  'POST /portal/brand-customers/:customerId/contacts': manage,
  'PATCH /portal/brand-customers/:customerId/contacts/:contactId': manage,
  'DELETE /portal/brand-customers/:customerId/contacts/:contactId': manage,
  'POST /portal/brand-customers/:customerId/addresses': manage,
  'PATCH /portal/brand-customers/:customerId/addresses/:addressId': manage,
  'DELETE /portal/brand-customers/:customerId/addresses/:addressId': manage,
  'POST /portal/brand-customers/:customerId/links': manage,
  'PATCH /portal/brand-customers/:customerId/links/:linkId': manage,
  'DELETE /portal/brand-customers/:customerId/links/:linkId': manage,
  // ---- its orders, "You sell it for", "Deliver directly"
  'POST /portal/brand-customers/:customerId/orders': manage,
  'PATCH /portal/brand-customers/:customerId/orders/:linkId': manage,
  'PUT /portal/brand-customers/:customerId/orders/:linkId/deliver-directly': manage,
  // ---- Payments (the price grain: the handlers)
  'GET /portal/brand-customers/payments': view,
  'POST /portal/brand-customers/:customerId/payments': manage,
  'PATCH /portal/brand-customers/:customerId/payments/:paymentId': manage,
  'POST /portal/brand-customers/:customerId/payments/:paymentId/take-out': manage,
  // ---- the office: "Deliver directly to …" of one order (orders.view over the order: the handler)
  'GET /sales/orders/:orderId/deliver-to': { audiences: ['office'], permission: 'orders.view', scope: 'record' },
})
