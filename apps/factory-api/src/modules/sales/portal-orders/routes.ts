import { defineRoutes } from '../../../core/manifest'
import { orderLineLayoutContract } from '../portal-ordering/contract' // s2-grid (D4)
import { setPortalOrderLineLayout } from '../orders/line-layout' // s2-grid (D4)
import { appClock } from '../../../platform/portal/tasks/clock'
import { listContract, progressContract, recordContract, shipmentsContract } from './contract'
import { manifest } from './manifest'
import { listOrders, orderRecord } from './orders'
import { orderProgressView } from './progress'
import { orderShipments } from './shipments'
// B-TH-061: the customer's own sheet and its "Download all".
import { sheetContract, sheetDownloadContract } from './contract'
import { orderSheet, orderSheetFile } from './sheet'
import { markManyContract, markOrderContract, markRequestContract } from '../orders/seen-contract' // N15
import { portalMark, portalMarkOne } from '../orders/seen' // N15
import { attachmentDisposition } from '../../../platform/files/rules'
// B-SA-037: the order's files shared with the customer.
import { portalOrderFiles, portalOrderFilesContract } from './files'
// B-CP-019: the customer's own price check and its line prices.
import { idempotencyKeyFrom } from '../../../core/command'
import { portalPriceCheckContract, portalSaveBrandPricesContract } from '../brand-prices/contract'
import { readPortalPriceCheck, savePortalBrandPrices } from '../brand-prices/portal'
// pg-s2 S2.1: the small pictures of the customer's own orders (a read POST).
import { picturesContract } from './contract'
import { orderPictures } from './pictures'
// owb- (order workflow, b3.1 + b3.2): the order log (the customer's face) and the order's picture.
import { orderPictureContract, portalOrderLogContract, portalRequestLogContract, requestPictureContract } from '../orders/log-contract'
import { setPortalOrderPicture, setRequestPicture } from '../orders/picture-set'
import { portalWriter } from '../portal-ordering/writer'
import { portalOrderLog, portalRequestLog } from './log'
// owb- po2.2 (order workflow): the customer's Money tab and "I paid".
import { moneyContract, paymentNoticeContract } from './contract'
import { orderMoney, sendPaymentNotice } from './money'
// owb- po2.4 (order workflow): factory people for your brand.
import { factoryPeopleContract } from './contract'
import { factoryPeople } from './factory-people'
// owb-po-lms1 (LOOK MATCH, the Files tab): "Download all" and "Add a file…" on the order.
import { processFiles } from '../../../platform/files/service'
import { announceOrderFile, announceOrderFileContract, completeOrderFile, completeOrderFileContract, portalOrderFilesZip, portalOrderFilesZipContract } from './order-files-write'
import { portalRequestFilesZip, portalRequestFilesZipContract } from './request-files-zip' // owr-portal-fb (H8)
import { askDesignerHelp, orderDesignerHelpContract, requestDesignerHelpContract } from './designer-help' // owr-s1-p2 (FINISH PORTAL H9)

/**
 * Customer orders in the portal (B-W2b-175; SAL-075 status in customer words, SAL-076 production progress per customer
 * switch, SAL-080 shipments and tracking, SAL-081 open lines and backorders; design portal.customer.orders, the screens
 * are B-W2b-191's and Home's B-W2b-187's). Home's counts are ./home.ts (platform/portal/home/sources).
 */
export default defineRoutes('portal-sales-orders', manifest, async (app) => {
  app.get('/portal/sales-orders', { schema: listContract }, async (request) => listOrders(app, request, request.query, appClock(app).now()))

  // ---- B-TH-061
  app.get('/portal/sales-orders/sheet', { schema: sheetContract }, async (request) => orderSheet(app, request, request.query, appClock(app).now()))
  app.get('/portal/sales-orders/sheet/download', { schema: sheetDownloadContract }, async (request, reply) => {
    const file = await orderSheetFile(app, request, request.query, appClock(app).now())
    return reply.type(file.contentType).header('content-disposition', attachmentDisposition(file.fileName)).header('cache-control', 'no-store').send(Buffer.from(file.bytes))
  })
  // ---- end B-TH-061

  // pg-s2 S2.1 (portal grid D4, Z12): the small pictures of the customer's own orders among the ids (another's: absent).
  // owb- po1.1: + the party's Draft and Sent orders (`requestIds`).
  app.post('/portal/sales-orders/pictures', { schema: picturesContract }, async (request) => orderPictures(app, request, request.body, appClock(app).now()))

  // ---- N15 (owner round 2026-12-17, Session 3 PR 2): not read — the person's own marks, of many rows and of one
  app.post('/portal/sales-orders/seen-many', { schema: markManyContract }, async (request) => portalMark(app, request, request.body.ids, 'SEEN'))
  app.post('/portal/sales-orders/unread-many', { schema: markManyContract }, async (request) => portalMark(app, request, request.body.ids, 'UNREAD'))
  app.post('/portal/sales-orders/:orderId/seen', { schema: markOrderContract }, async (request) => portalMarkOne(app, request, request.params.orderId, 'SEEN', 'Order'))
  app.post('/portal/sales-orders/:orderId/unread', { schema: markOrderContract }, async (request) => portalMarkOne(app, request, request.params.orderId, 'UNREAD', 'Order'))
  app.post('/portal/order-requests/:requestId/seen', { schema: markRequestContract }, async (request) => portalMarkOne(app, request, request.params.requestId, 'SEEN', 'Order request'))
  app.post('/portal/order-requests/:requestId/unread', { schema: markRequestContract }, async (request) => portalMarkOne(app, request, request.params.requestId, 'UNREAD', 'Order request'))
  // ---- end N15

  app.get('/portal/sales-orders/:orderId', { schema: recordContract }, async (request) => orderRecord(app, request, request.params.orderId, appClock(app).now()))

  app.get('/portal/sales-orders/:orderId/progress', { schema: progressContract }, async (request) => orderProgressView(app, request, request.params.orderId, appClock(app).now()))

  app.get('/portal/sales-orders/:orderId/shipments', { schema: shipmentsContract }, async (request) => orderShipments(app, request, request.params.orderId, appClock(app).now()))

  // B-SA-037 (Sales page plan N9, P14): the order's Documents tab, grouped as the office's Files tab.
  app.get('/portal/sales-orders/:orderId/files', { schema: portalOrderFilesContract }, async (request) => portalOrderFiles(app, request, request.params.orderId, appClock(app).now(), request.query)) // s3-files: + ?removed=true
  // owb-po-lms1: ONE zip of what the Files tab lists; a file added on the order or one of its lines (two steps, as a draft's).
  app.post('/portal/sales-orders/:orderId/files/zip', { schema: portalOrderFilesZipContract }, async (request, reply) => portalOrderFilesZip(app, request, reply, request.params.orderId, appClock(app).now(), idempotencyKeyFrom(request)))
  app.post('/portal/sales-orders/:orderId/files', { schema: announceOrderFileContract }, async (request, reply) => reply.code(201).send(await announceOrderFile(processFiles(), app, request, request.params.orderId, request.body, idempotencyKeyFrom(request))))
  app.post('/portal/sales-orders/:orderId/files/:fileId/complete', { schema: completeOrderFileContract }, async (request) => completeOrderFile(processFiles(), app, request, request.params.orderId, request.params.fileId, idempotencyKeyFrom(request)))

  // ---- B-CP-019 (customer page plan C3, D2, D3): the customer's price check, and its own line prices (one command).
  app.get('/portal/sales-orders/:orderId/price-check', { schema: portalPriceCheckContract }, async (request) => readPortalPriceCheck(app, request, request.params.orderId))
  app.put('/portal/sales-orders/:orderId/brand-prices', { schema: portalSaveBrandPricesContract }, async (request) => savePortalBrandPrices(app, request, request.params.orderId, request.body, idempotencyKeyFrom(request)))
  // ---- end B-CP-019

  // ---- owb- (order workflow, b3.1 + b3.2): the order log in the customer's face, and the order's picture (both records).
  app.get('/portal/sales-orders/:orderId/log', { schema: portalOrderLogContract }, async (request) => portalOrderLog(app, request, request.params.orderId, request.query))
  app.get('/portal/order-requests/:requestId/log', { schema: portalRequestLogContract }, async (request) => portalRequestLog(app, request, request.params.requestId, request.query))
  // owr-portal-fb (H8; P/files.js:39): "Download all" on a Draft / Sent order — ONE zip of what its Files tab lists.
  app.post('/portal/order-requests/:requestId/files/zip', { schema: portalRequestFilesZipContract }, async (request, reply) => portalRequestFilesZip(app, request, reply, request.params.requestId, idempotencyKeyFrom(request)))
  app.post('/portal/order-requests/:requestId/picture', { schema: requestPictureContract }, async (request) => setRequestPicture(portalWriter(app, request), request.params.requestId, request.body, idempotencyKeyFrom(request)))
  app.post('/portal/sales-orders/:orderId/picture', { schema: orderPictureContract }, async (request) => setPortalOrderPicture(app, request, request.params.orderId, request.body, idempotencyKeyFrom(request)))
  app.put('/portal/sales-orders/:orderId/line-layout', { schema: orderLineLayoutContract }, async (request) => setPortalOrderLineLayout(app, request, request.params.orderId, request.body, idempotencyKeyFrom(request))) // s2-grid (D4)
  // ---- end owb-

  // ---- owb- po2.2: the Money tab (price grain) and "I paid: tell the factory…" (a notice).
  app.get('/portal/sales-orders/:orderId/money', { schema: moneyContract }, async (request) => orderMoney(app, request, request.params.orderId, appClock(app).now()))
  // owr-s1-p2 (FINISH PORTAL H9): "Ask the factory designer" on an order or a Draft / Sent order.
  app.post('/portal/sales-orders/:orderId/designer-help', { schema: orderDesignerHelpContract }, async (request) => askDesignerHelp(app, request, { type: 'SalesOrder', id: request.params.orderId }, idempotencyKeyFrom(request)))
  app.post('/portal/order-requests/:requestId/designer-help', { schema: requestDesignerHelpContract }, async (request) => askDesignerHelp(app, request, { type: 'PortalOrderRequest', id: request.params.requestId }, idempotencyKeyFrom(request)))
  app.post('/portal/sales-orders/:orderId/payment-notices', { schema: paymentNoticeContract }, async (request) => sendPaymentNotice(app, request, request.params.orderId, request.body, idempotencyKeyFrom(request)))
  // ---- owb- po2.4: the office people the factory gave this customer.
  app.get('/portal/factory-people', { schema: factoryPeopleContract }, async (request) => factoryPeople(app, request))
})
