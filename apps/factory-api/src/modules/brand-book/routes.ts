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
  bulkDeleteContract,
  bulkKindContract,
  createContract,
  deleteContract,
  deliverDirectlyContract,
  eraseContract,
  exportContract,
  forOrderContract,
  linkableContract,
  linkOrderContract,
  listContract,
  officeDeliverToContract,
  patchAddressContract,
  patchContactContract,
  patchContract,
  patchLinkContract,
  patchPaymentContract,
  paymentsContract,
  recordContract,
  removeAddressContract,
  removeContactContract,
  removeLinkContract,
  saleAmountContract,
  takeOutPaymentContract,
  versionContract,
} from './contract'
import { bringBack, createCustomer, customerForOrder, deleteCustomer, deleteMany, eraseCustomer, listCustomers, patchCustomer, readOneCustomer, setKindOfMany } from './customers'
import { exportBook } from './export'
import { manifest } from './manifest'
import { deliverDirectly, linkableOrders, linkOrder, officeDeliverTo, setSaleAmount } from './orders'
import { addPart, patchPart, removePart } from './parts'
import { addPayment, changePayment, paymentsGrid, takeOutPayment } from './payments'

/**
 * Your customers — the brand's own book (owr- S3, owr-s3-1): the agreement gate, the customers and their parts, the orders linked to
 * them with "You sell it for" and "Deliver directly", the payments, the export and the erase; and the office's one read of it (the
 * delivery copy of an order). Loaded by its folder (core/autoload.ts). Each handler file's head says its rules.
 */
export default defineRoutes('brand-book', manifest, async (app) => {
  // ---- the processing agreement (art. 28)
  app.get('/portal/brand-book/agreement', { schema: agreementContract }, async (request) => readAgreement(app, request))
  app.post('/portal/brand-book/agreement', { schema: acceptAgreementContract }, async (request) => acceptAgreement(app, request, request.body, idempotencyKeyFrom(request)))

  // ---- Your customers
  app.get('/portal/brand-customers', { schema: listContract }, async (request) => listCustomers(app, request, request.query))
  app.post('/portal/brand-customers', { schema: createContract }, async (request, reply) => reply.code(201).send(await createCustomer(app, request, request.body)))
  app.post('/portal/brand-customers/kind', { schema: bulkKindContract }, async (request) => setKindOfMany(app, request, request.body))
  app.post('/portal/brand-customers/delete', { schema: bulkDeleteContract }, async (request) => deleteMany(app, request, request.body))
  app.get('/portal/brand-customers/export', { schema: exportContract }, async (request, reply) => {
    const file = await exportBook(app, request, request.query)
    return reply.type(file.contentType).header('content-disposition', attachmentDisposition(file.fileName)).header('cache-control', 'no-store').send(Buffer.from(file.bytes))
  })
  app.get('/portal/brand-customers/for-order', { schema: forOrderContract }, async (request) => customerForOrder(app, request, request.query))
  app.get('/portal/brand-customers/orders/linkable', { schema: linkableContract }, async (request) => linkableOrders(app, request))
  app.get('/portal/brand-customers/:customerId', { schema: recordContract }, async (request) => readOneCustomer(app, request, request.params.customerId))
  app.patch('/portal/brand-customers/:customerId', { schema: patchContract }, async (request) => patchCustomer(app, request, request.params.customerId, request.body))
  app.delete('/portal/brand-customers/:customerId', { schema: deleteContract }, async (request) => deleteCustomer(app, request, request.params.customerId, request.query.version))
  app.post('/portal/brand-customers/:customerId/back', { schema: versionContract }, async (request) => bringBack(app, request, request.params.customerId, request.body))
  app.post('/portal/brand-customers/:customerId/erase', { schema: eraseContract }, async (request) => eraseCustomer(app, request, request.params.customerId, request.body))

  // ---- People & addresses
  app.post('/portal/brand-customers/:customerId/contacts', { schema: addContactContract }, async (request, reply) => reply.code(201).send(await addPart(app, request, 'contact', request.params.customerId, request.body)))
  app.patch('/portal/brand-customers/:customerId/contacts/:contactId', { schema: patchContactContract }, async (request) => patchPart(app, request, 'contact', request.params.customerId, request.params.contactId, request.body))
  app.delete('/portal/brand-customers/:customerId/contacts/:contactId', { schema: removeContactContract }, async (request) => removePart(app, request, 'contact', request.params.customerId, request.params.contactId, request.query.version))
  app.post('/portal/brand-customers/:customerId/addresses', { schema: addAddressContract }, async (request, reply) => reply.code(201).send(await addPart(app, request, 'address', request.params.customerId, request.body)))
  app.patch('/portal/brand-customers/:customerId/addresses/:addressId', { schema: patchAddressContract }, async (request) => patchPart(app, request, 'address', request.params.customerId, request.params.addressId, request.body))
  app.delete('/portal/brand-customers/:customerId/addresses/:addressId', { schema: removeAddressContract }, async (request) => removePart(app, request, 'address', request.params.customerId, request.params.addressId, request.query.version))
  app.post('/portal/brand-customers/:customerId/links', { schema: addLinkContract }, async (request, reply) => reply.code(201).send(await addPart(app, request, 'link', request.params.customerId, request.body)))
  app.patch('/portal/brand-customers/:customerId/links/:linkId', { schema: patchLinkContract }, async (request) => patchPart(app, request, 'link', request.params.customerId, request.params.linkId, request.body))
  app.delete('/portal/brand-customers/:customerId/links/:linkId', { schema: removeLinkContract }, async (request) => removePart(app, request, 'link', request.params.customerId, request.params.linkId, request.query.version))

  // ---- its orders
  app.post('/portal/brand-customers/:customerId/orders', { schema: linkOrderContract }, async (request) => linkOrder(app, request, request.params.customerId, request.body, idempotencyKeyFrom(request)))
  app.patch('/portal/brand-customers/:customerId/orders/:linkId', { schema: saleAmountContract }, async (request) => setSaleAmount(app, request, request.params.customerId, request.params.linkId, request.body))
  app.put('/portal/brand-customers/:customerId/orders/:linkId/deliver-directly', { schema: deliverDirectlyContract }, async (request) => deliverDirectly(app, request, request.params.customerId, request.params.linkId, request.body, idempotencyKeyFrom(request)))

  // ---- Payments
  app.get('/portal/brand-customers/payments', { schema: paymentsContract }, async (request) => paymentsGrid(app, request, request.query))
  app.post('/portal/brand-customers/:customerId/payments', { schema: addPaymentContract }, async (request, reply) => reply.code(201).send(await addPayment(app, request, request.params.customerId, request.body)))
  app.patch('/portal/brand-customers/:customerId/payments/:paymentId', { schema: patchPaymentContract }, async (request) => changePayment(app, request, request.params.customerId, request.params.paymentId, request.body))
  app.post('/portal/brand-customers/:customerId/payments/:paymentId/take-out', { schema: takeOutPaymentContract }, async (request) => takeOutPayment(app, request, request.params.customerId, request.params.paymentId, request.body))

  // ---- the office
  app.get('/sales/orders/:orderId/deliver-to', { schema: officeDeliverToContract }, async (request) => officeDeliverTo(request, request.params.orderId))
})
