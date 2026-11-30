import { idempotencyKeyFrom } from '../../core/command'
import { defineRoutes } from '../../core/manifest'
import { attachmentDisposition } from '../../platform/files/rules'
import { acceptAgreement, readAgreement } from './agreement'
import {
  acceptAgreementContract,
  addAddressContract,
  addContactContract,
  addLinkContract,
  addPaymentContract,
  agreementContract,
  backContract,
  bookContract,
  bulkDeleteContract,
  bulkKindContract,
  createContract,
  customerContract,
  deliverToContract,
  eraseContract,
  exportContract,
  forOrderContract,
  linkOrderContract,
  officeDeliverToContract,
  patchAddressContract,
  patchContactContract,
  patchContract,
  patchLinkContract,
  patchPaymentContract,
  removeAddressContract,
  removeContactContract,
  removeLinkContract,
  saleAmountContract,
  takeOutPaymentContract,
} from './contract'
import { bringBack, createCustomer, customerForOrder, deleteMany, eraseCustomer, patchCustomer, readBook, readOneCustomer, setKindOfMany } from './customers'
import { exportBook } from './export'
import { manifest } from './manifest'
import { deliverDirectly, linkOrder, officeDeliverTo, setSaleAmount } from './orders'
import { addPart, patchPart, removePart } from './parts'
import { addPayment, changePayment, takeOutPayment } from './payments'

/**
 * Your customers — the brand's own book (owr- S3, owr-s3-1; LF2/plan/S3-book-contract.md): the agreement gate, the book and one
 * customer, the customers and their parts, the orders linked to them with "You sell it for" and "Deliver directly", the payments, the
 * export and the erase; and the office's one read of it (the delivery copy of an order). Loaded by its folder (core/autoload.ts).
 */
export default defineRoutes('brand-book', manifest, async (app) => {
  // ---- § 1 the processing agreement (art. 28)
  app.get('/portal/brand-book/agreement', { schema: agreementContract }, async (request) => readAgreement(app, request))
  app.post('/portal/brand-book/agreement', { schema: acceptAgreementContract }, async (request, reply) => reply.code(201).send(await acceptAgreement(app, request, request.body, idempotencyKeyFrom(request))))

  // ---- § 2–3 the book and one customer
  app.get('/portal/brand-book', { schema: bookContract }, async (request) => readBook(app, request, request.query))
  app.get('/portal/brand-book/customers/:id', { schema: customerContract }, async (request) => readOneCustomer(app, request, request.params.id))
  app.get('/portal/brand-book/for-order', { schema: forOrderContract }, async (request) => customerForOrder(app, request, request.query))

  // ---- § 4 customers, contacts, addresses, links
  app.post('/portal/brand-book/customers', { schema: createContract }, async (request, reply) => reply.code(201).send(await createCustomer(app, request, request.body)))
  app.patch('/portal/brand-book/customers/:id', { schema: patchContract }, async (request) => patchCustomer(app, request, request.params.id, request.body))
  app.post('/portal/brand-book/customers/kind', { schema: bulkKindContract }, async (request) => setKindOfMany(app, request, request.body))
  app.post('/portal/brand-book/customers/:id/contacts', { schema: addContactContract }, async (request, reply) => reply.code(201).send(await addPart(app, request, 'contact', request.params.id, request.body)))
  app.patch('/portal/brand-book/contacts/:contactId', { schema: patchContactContract }, async (request) => patchPart(app, request, 'contact', request.params.contactId, request.body))
  app.delete('/portal/brand-book/contacts/:contactId', { schema: removeContactContract }, async (request) => removePart(app, request, 'contact', request.params.contactId, request.query.version))
  app.post('/portal/brand-book/customers/:id/addresses', { schema: addAddressContract }, async (request, reply) => reply.code(201).send(await addPart(app, request, 'address', request.params.id, request.body)))
  app.patch('/portal/brand-book/addresses/:addressId', { schema: patchAddressContract }, async (request) => patchPart(app, request, 'address', request.params.addressId, request.body))
  app.delete('/portal/brand-book/addresses/:addressId', { schema: removeAddressContract }, async (request) => removePart(app, request, 'address', request.params.addressId, request.query.version))
  app.post('/portal/brand-book/customers/:id/links', { schema: addLinkContract }, async (request, reply) => reply.code(201).send(await addPart(app, request, 'link', request.params.id, request.body)))
  app.patch('/portal/brand-book/links/:linkId', { schema: patchLinkContract }, async (request) => patchPart(app, request, 'link', request.params.linkId, request.body))
  app.delete('/portal/brand-book/links/:linkId', { schema: removeLinkContract }, async (request) => removePart(app, request, 'link', request.params.linkId, request.query.version))

  // ---- § 5 orders and money
  app.post('/portal/brand-book/customers/:id/orders', { schema: linkOrderContract }, async (request) => linkOrder(app, request, request.params.id, request.body, idempotencyKeyFrom(request)))
  app.patch('/portal/brand-book/customer-orders/:linkId', { schema: saleAmountContract }, async (request) => setSaleAmount(app, request, request.params.linkId, request.body))
  app.post('/portal/brand-book/customer-orders/:linkId/deliver-to', { schema: deliverToContract }, async (request) => deliverDirectly(app, request, request.params.linkId, request.body, idempotencyKeyFrom(request)))
  app.post('/portal/brand-book/customers/:id/payments', { schema: addPaymentContract }, async (request, reply) => reply.code(201).send(await addPayment(app, request, request.params.id, request.body)))
  app.patch('/portal/brand-book/payments/:paymentId', { schema: patchPaymentContract }, async (request) => changePayment(app, request, request.params.paymentId, request.body))
  app.post('/portal/brand-book/payments/:paymentId/take-out', { schema: takeOutPaymentContract }, async (request) => takeOutPayment(app, request, request.params.paymentId, request.body))

  // ---- § 6 archive, delete, export, erase
  app.post('/portal/brand-book/customers/delete', { schema: bulkDeleteContract }, async (request) => deleteMany(app, request, request.body))
  app.post('/portal/brand-book/customers/:id/back', { schema: backContract }, async (request) => bringBack(app, request, request.params.id, request.body))
  app.get('/portal/brand-book/export', { schema: exportContract }, async (request, reply) => {
    const file = await exportBook(app, request, request.query)
    return reply.type(file.contentType).header('content-disposition', attachmentDisposition(file.fileName)).header('cache-control', 'no-store').send(Buffer.from(file.bytes))
  })
  app.post('/portal/brand-book/customers/:id/erase', { schema: eraseContract }, async (request) => eraseCustomer(app, request, request.params.id, request.body))

  // ---- § 8 the office
  app.get('/sales/orders/:orderId/deliver-to', { schema: officeDeliverToContract }, async (request) => officeDeliverTo(request, request.params.orderId))
})
