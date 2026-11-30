import { defineManifest } from '../../core/manifest'

/**
 * Your customers — the brand's own book (owr- S3, owr-s3-1; plan.md D10, D11 line 5; R3 § 3A; routes and shapes: LF2/plan/S3-book-contract.md).
 * Partner sessions only, inside their party (row-level security; the book's tables grant nothing to the office, the floor or the
 * platform). Reading needs portal.brandCustomers.view, keeping it portal.brandCustomers.manage (the customer Buyer, Finance and
 * Designer; the Admin follows); money also needs the price grain of the role (the handlers and the grain filter). Every route but the
 * agreement's two waits for the brand's logged acceptance of the processing agreement (./access.ts openBook: 409
 * refusal/BOOK_NOT_ACCEPTED). The one office route reads only the delivery copy the brand put on an order ("Deliver directly"), with
 * orders.view over that order.
 */
const view = { audiences: ['partner'], permission: 'portal.brandCustomers.view', scope: 'party' } as const
const manage = { audiences: ['partner'], permission: 'portal.brandCustomers.manage', scope: 'party' } as const

export const manifest = defineManifest({
  // ---- § 1 the processing agreement (art. 28): the gate of the book
  'GET /portal/brand-book/agreement': view,
  'POST /portal/brand-book/agreement': manage,
  // ---- § 2–3 the book (both grids) and one customer
  'GET /portal/brand-book': view,
  'GET /portal/brand-book/customers/:id': view,
  'GET /portal/brand-book/for-order': view,
  // ---- § 4 customers, contacts, addresses, links
  'POST /portal/brand-book/customers': manage,
  'PATCH /portal/brand-book/customers/:id': manage,
  'POST /portal/brand-book/customers/kind': manage,
  'POST /portal/brand-book/customers/:id/contacts': manage,
  'PATCH /portal/brand-book/contacts/:contactId': manage,
  'DELETE /portal/brand-book/contacts/:contactId': manage,
  'POST /portal/brand-book/customers/:id/addresses': manage,
  'PATCH /portal/brand-book/addresses/:addressId': manage,
  'DELETE /portal/brand-book/addresses/:addressId': manage,
  'POST /portal/brand-book/customers/:id/links': manage,
  'PATCH /portal/brand-book/links/:linkId': manage,
  'DELETE /portal/brand-book/links/:linkId': manage,
  // ---- § 5 orders and money (the price grain: the handlers)
  'POST /portal/brand-book/customers/:id/orders': manage,
  'PATCH /portal/brand-book/customer-orders/:linkId': manage,
  'POST /portal/brand-book/customer-orders/:linkId/deliver-to': manage,
  'POST /portal/brand-book/customers/:id/payments': manage,
  'PATCH /portal/brand-book/payments/:paymentId': manage,
  'POST /portal/brand-book/payments/:paymentId/take-out': manage,
  // ---- § 6 archive, delete, export, erase
  'POST /portal/brand-book/customers/delete': manage,
  'POST /portal/brand-book/customers/:id/back': manage,
  'GET /portal/brand-book/export': manage,
  'POST /portal/brand-book/customers/:id/erase': manage,
  // ---- § 8 the office: "Deliver directly to …" of one order (orders.view over the order: the handler)
  'GET /sales/orders/:orderId/deliver-to': { audiences: ['office'], permission: 'orders.view', scope: 'record' },
})
