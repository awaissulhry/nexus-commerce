import { idempotencyKeyFrom } from '../../../core/command'
import { orderLineLayoutContract } from '../portal-ordering/contract' // s2-grid (D4)
import { setOrderLineLayout } from './line-layout' // s2-grid (D4)
import { defineRoutes } from '../../../core/manifest'
import { requireStepUp } from '../../../platform/auth/office/account'
import { officeAuthOf } from '../../../platform/auth/sessions/office-auth'
import { copyOrderAsQuoteContract } from '../quotes/contract'
import { copyOrderAsQuote } from '../quotes/duplicate'
import { applyAmendment, listAmendments, previewAmendment } from './amend'
import { closeLines, previewCloseLines, reopenLines } from './close-lines'
import { boardContract, closeContract,
  openAgainContract, customersContract, getOrderContract, listOrdersContract, makeOrderContract, promiseContract, readyContract, summaryContract } from './contract'
import {
  applyAmendmentContract,
  cancelCheckContract,
  cancelContract,
  closeLinesContract,
  closeLinesPreviewContract, // B-OP-013
  createManualContract,
  listAmendmentsContract,
  nextOrderNumberContract,
  previewAmendmentContract,
  previewManualContract,
  reopenLinesContract,
  scheduleContract,
  stepRequestContract,
  waiveDepositRequestContract,
  waiveStepContract,
  moneyPlanContract, // B-OM-011
  moneyPlanPreviewContract, // B-OM-011
} from './daily-contract'
import { cancelCheck } from './impact'
import { manifest } from './manifest'
// owb- (order workflow, b3.1 + b3.2): the ONE order log and the order's picture.
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import { officeDraftWriter } from '../portal-ordering/writer'
import { officeOrderLogContract, officeRequestLogContract, orderPictureContract, requestPictureContract } from './log-contract'
import { officeOrderLog, officeRequestLog } from './log'
import { setOrderPicture, setRequestPicture } from './picture-set'
import { createManualOrder, nextOrderNumber, previewManualOrder } from './manual'
import { cancelOrder, changePromise, closeOrder, openAgain, markReady, officeOrder } from './moves'
import { getOrder, listOrders, makeOrder, orderBoard } from './orders'
import { getSchedule, requestStep, waiveDeposit } from './schedule'
import { applyMoneyPlan, previewMoneyPlan } from './money-plan' // B-OM-011
// B-W2b-398 (LOG-067): each shipment's arrival and proof, the order's delivery and the terms that run from it.
import { deliveriesContract, getDeliveries } from './delivered'
// B-TH-019: the Customer switcher's numbers.
import { orderCustomers } from './customers'
// B-CL-001 / B-CL-003 (customers list): the route, and — on import — the work reader the parties list asks for.
import { customersWork } from './customer-work'
import { customersWorkContract } from './contract'
// B-TH-058: the overall view's honest totals.
import { orderSummary } from './summary'
// B-TH-077: what points at the order (its complaints and returns, planning's open re-promises, the gates' refusals).
import { orderLinks, recordLinksContract } from './record-links'
// B-SA-031 / B-SA-032: one order's production as the office reads it, and its dates alone.
import { orderMilestonesContract, orderProductionContract } from './production-contract'
import { orderMilestones, orderProduction } from './production-read'
// B-SA-036: every file of the order, and the walled opening of one.
import { orderFiles, orderFilesContract } from './order-files'
// B-SA-056: who was told about one change of the order.
import { toldContract, whoWasTold } from './told'
import { toldChanges, toldChangesContract } from './told' // F-SA-244
import { openOrderFile, openOrderFileContract } from './order-files-open'
// B-OP-050: the cards' previews in one call.
import { orderFilePreviews, orderFilePreviewsContract } from './order-files-previews'
// B-OP-025: Done on one of the order's production tasks, by the task's own right.
import { doneStillToDoTask, stillToDoTaskDoneContract } from './still-to-do'
// B-SA-011: the small pictures of a page of orders in one read.
import { orderPicturesReadContract } from './contract'
import { recordPictures } from '../../product/images/small-pictures'
// owb-of1a (plan.md § 5 D R20): the reads the designer uses (manifest.ts ORDER_READ, signed-in) refuse a caller with neither
// orders.view nor orders.view.own here, as their manifest did before; each handler checks the order itself (access.ts assertSees).
import { ordersReader } from './access'
// owb-of1: the sheet, the band, Restrict, the notices, Download all, Give to the designer.
import { orderSheetContract, beforeWorkContract, remindContract, requestBandContract } from './sheet-contract'
import { orderSheet } from './sheet'
import { markManyContract, markOrderContract, markRequestContract } from './seen-contract' // N15
import { officeMark, officeMarkOne } from './seen' // N15
import { requestBand } from './band'
import { beforeWork, remind } from './before-work'
import { restrictOrder, restrictOrderContract } from './restrict'
// N16 (owner round 2026-12-17, Session 3 PR 3): the step by hand — one order, many, and their Undo.
import { setOrderStep, setOrderSteps, setStepContract, setStepManyContract, undoOrderStep, undoStepContract, undoStepGroup, undoStepGroupContract } from './step-set'
import { answerNoticeContract, answerPaymentNotice, orderPaymentNotices, paymentNoticesContract } from './notices'
import { orderFilesZip, orderFilesZipContract } from './files-zip'
import { designerPeople, designerPeopleContract, giveToDesigner, giveToDesignerContract } from './designer'
// owr-s2-9 (the walk gaps): G2 Ask <customer> to accept; G1 the order's floor asks and Ask the customer.
import { addChargeContract, askAcceptanceContract, askCustomerContract, answerFloorAskContract, customerAnswerContract, floorAsksContract } from './walk-gaps-contract' // owr-s2-9b: + addChargeContract
import { addCharge } from './add-charge' // owr-s2-9b G3
import { askAgainStep } from './ask-again'
import { askMailerOf } from './ask-revised'
import { appClock } from '../../../platform/portal/tasks/clock'
import { askAcceptance } from './ask-acceptance'
import { answerFloorAsk } from './floor-ask-answer'
import { askCustomer, customerAnswer, orderFloorAsks } from './floor-asks'
// owr-s2-9c (O9): what waits on one customer, per open order.
import { customerWaitsContract } from './customer-waits-contract'
import { customerWaits } from './customer-waits'
// owr-s2-32 (C-O10c): what one customer's orders are worth — in work and delivered (the customer's Money tab).
import { customerWorthContract } from './customer-worth-contract'
import { customerWorth } from './customer-worth'
// owr-s2-1 O5b: Today's "Last changes" — the newest order-log lines across the orders the reader sees.
import { latestChangesContract } from './log-contract'
import { latestChanges } from './latest-log'

/**
 * Sales orders from the accepted quote (B-W1-25; SAL-200, SAL-203, SAL-204, SAL-206, SAL-214; A2 SCR-038, SCR-039): the
 * list, the board's counts by state and its tiles, the record (lines and size grids with per-size progress, dates, the
 * record chain, the settlement), the order of an accepted version when the acceptance could not make it, and the moves a
 * person makes: a new promise date, ready by hand, cancel, close. The order itself is made at acceptance
 * (quotes/after-acceptance); production, shipments and the settlement move it through the worker's handlers
 * (./handlers).
 *
 * B-W2a-30 (orders every day; SAL-202, SAL-155, SAL-209, SAL-210, SAL-211, SAL-216, SAL-217): an order typed by the
 * office (./manual: the next number, a priced preview, Confirm order), its amendments (./amend: preview, apply, the
 * Changes tab), close and reopen lines (./close-lines), the cancel's impact check (./impact; the cancel itself is
 * moves.ts), the payment schedule (./schedule) and the order copied as a new quote (quotes/duplicate).
 */
export default defineRoutes('sales.orders', manifest, async (app) => {
  // ---- owb-of1 (registered before /sales/orders/:orderId): the ONE orders sheet and the band of a Draft or Sent order
  app.get('/sales/orders/sheet', { schema: orderSheetContract }, async (request) => orderSheet(ordersReader(request), request.query))
  app.get('/sales/orders/requests/:requestId/band', { schema: requestBandContract }, async (request) => requestBand(ordersReader(request), request.params.requestId))
  app.get('/sales/orders/requests/:requestId/before-work', { schema: beforeWorkContract }, async (request) => beforeWork(ordersReader(request), request.params.requestId))
  app.post('/sales/orders/remind', { schema: remindContract }, async (request) => remind(request, request.body, idempotencyKeyFrom(request)))
  app.post('/sales/orders/designer', { schema: giveToDesignerContract }, async (request) => giveToDesigner(request, request.body, idempotencyKeyFrom(request)))
  // owr-s2-24 (look W-14c): who "Give to the designer" lists — the designers only.
  app.get('/sales/orders/designer/people', { schema: designerPeopleContract }, async (request) => designerPeople(request, officeAuthOf(app).clock.now()))
  // ---- end owb-of1
  // ---- N15 (owner round 2026-12-17, Session 3 PR 2): not read — the person's own marks, of many rows (before /:orderId) and of one
  app.post('/sales/orders/seen-many', { schema: markManyContract }, async (request) => officeMark(ordersReader(request), request.body.ids, 'SEEN'))
  app.post('/sales/orders/unread-many', { schema: markManyContract }, async (request) => officeMark(ordersReader(request), request.body.ids, 'UNREAD'))
  app.post('/sales/orders/:orderId/seen', { schema: markOrderContract }, async (request) => officeMarkOne(ordersReader(request), request.params.orderId, 'SEEN', 'Sales order'))
  app.post('/sales/orders/:orderId/unread', { schema: markOrderContract }, async (request) => officeMarkOne(ordersReader(request), request.params.orderId, 'UNREAD', 'Sales order'))
  app.post('/sales/order-requests/:requestId/seen', { schema: markRequestContract }, async (request) => officeMarkOne(ordersReader(request), request.params.requestId, 'SEEN', 'Order request'))
  app.post('/sales/order-requests/:requestId/unread', { schema: markRequestContract }, async (request) => officeMarkOne(ordersReader(request), request.params.requestId, 'UNREAD', 'Order request'))
  // ---- end N15
  // owr-s2-1 O5b (registered before /sales/orders/:orderId): the newest order-log lines across the orders the reader sees.
  app.get('/sales/orders/latest-changes', { schema: latestChangesContract }, async (request) => latestChanges(ordersReader(request), request.query))

  app.get('/sales/orders', { schema: listOrdersContract }, async (request) => listOrders(ordersReader(request), request.query))

  app.get('/sales/orders/board', { schema: boardContract }, async (request) => orderBoard(ordersReader(request), request.query))

  // B-TH-019: the Customer switcher's numbers (registered before /sales/orders/:orderId).
  app.get('/sales/orders/customers', { schema: customersContract }, async (request) => orderCustomers(ordersReader(request), request.query))

  // B-CL-003: where each customer's work stands, for a page of the customers list (before /sales/orders/:orderId).
  app.get('/sales/orders/customers/work', { schema: customersWorkContract }, async (request) => customersWork(request, request.query))

  // B-TH-058: the overall view's totals per customer and for the whole view, each with the filter of its rows (before /:orderId).
  app.get('/sales/orders/summary', { schema: summaryContract }, async (request) => orderSummary(ordersReader(request), request.query))

  // B-SA-011: the small pictures of a page of orders (the ids the reader may not see are left out; before /:orderId).
  app.post('/sales/orders/pictures', { schema: orderPicturesReadContract }, async (request) => recordPictures(ordersReader(request), 'order', request.body.orderIds))

  app.get('/sales/orders/:orderId', { schema: getOrderContract }, async (request) => getOrder(ordersReader(request), request.params.orderId))

  // owr-s2-9 G2 (walks 44, 50): "Ask <customer> to accept" a change saved without the tick.
  app.post('/sales/orders/:orderId/ask-acceptance', { schema: askAcceptanceContract }, async (request) => askAcceptance(request, request.params.orderId, request.body, idempotencyKeyFrom(request)))
  // owr-s2-9b G3 (walk 42): "Add a charge" — a charge line through the ONE amendment path (orders.manage + the price grain).
  app.post('/sales/orders/:orderId/charges', { schema: addChargeContract }, async (request) => addCharge(request, request.params.orderId, request.body, idempotencyKeyFrom(request), appClock(app), askMailerOf(app, request)))
  // owr-s2-9 G1 (walk 88): the order's floor asks, "Ask the customer", "Give the answer to the floor".
  app.get('/sales/orders/:orderId/floor-asks', { schema: floorAsksContract }, async (request) => orderFloorAsks(ordersReader(request), request.params.orderId))
  app.get('/sales/customers/:partyId/customer-waits', { schema: customerWaitsContract }, async (request) => customerWaits(ordersReader(request), request.params.partyId)) // owr-s2-9c
  app.get('/sales/customers/:partyId/order-worth', { schema: customerWorthContract }, async (request) => customerWorth(ordersReader(request), request.params.partyId, request.query)) // owr-s2-32
  app.post('/sales/orders/:orderId/floor-asks/:callId/ask-customer', { schema: askCustomerContract }, async (request) => askCustomer(ordersReader(request), request.params.orderId, request.params.callId, idempotencyKeyFrom(request)))
  app.post('/sales/orders/:orderId/floor-asks/:callId/customer-answer', { schema: customerAnswerContract }, async (request) => customerAnswer(ordersReader(request), request.params.orderId, request.params.callId, request.body, idempotencyKeyFrom(request)))
  // A worker's question answered from the order's chat: on the basket that was asked for, with its pictures.
  app.post('/sales/orders/:orderId/floor-asks/:callId/answer', { schema: answerFloorAskContract }, async (request) => answerFloorAsk(ordersReader(request), request.params.orderId, request.params.callId, request.body, idempotencyKeyFrom(request)))

  app.post('/sales/orders', { schema: makeOrderContract }, async (request, reply) => {
    const answer = await makeOrder(request, request.body, idempotencyKeyFrom(request))
    return reply.code(answer.created ? 201 : 200).send(answer)
  })

  app.put('/sales/orders/:orderId/promise', { schema: promiseContract }, async (request) => changePromise(request, request.params.orderId, request.body, idempotencyKeyFrom(request)))

  app.post('/sales/orders/:orderId/ready', { schema: readyContract }, async (request) => markReady(request, request.params.orderId, request.body, idempotencyKeyFrom(request)))

  app.post('/sales/orders/:orderId/cancel', { schema: cancelContract }, async (request) => cancelOrder(request, request.params.orderId, request.body, idempotencyKeyFrom(request)))

  app.post('/sales/orders/:orderId/open-again', { schema: openAgainContract }, async (request) => openAgain(request, request.params.orderId, request.body, idempotencyKeyFrom(request)))
  app.post('/sales/orders/:orderId/close', { schema: closeContract }, async (request) => closeOrder(request, request.params.orderId, request.body, idempotencyKeyFrom(request)))

  // B-W2a-30: orders every day.
  app.get('/sales/order-numbers/next', { schema: nextOrderNumberContract }, async (request) => nextOrderNumber(request, request.query.companyId))

  app.post('/sales/orders/manual/preview', { schema: previewManualContract }, async (request) => previewManualOrder(request, request.body))

  app.post('/sales/orders/manual', { schema: createManualContract }, async (request, reply) => reply.code(201).send(await createManualOrder(request, request.body, idempotencyKeyFrom(request))))

  app.get('/sales/orders/:orderId/amendments', { schema: listAmendmentsContract }, async (request) => listAmendments(ordersReader(request), request.params.orderId, request.query))

  app.post('/sales/orders/:orderId/amendments/preview', { schema: previewAmendmentContract }, async (request) => previewAmendment(request, request.params.orderId, request.body))

  app.post('/sales/orders/:orderId/amendments', { schema: applyAmendmentContract }, async (request, reply) => reply.code(201).send(await applyAmendment(request, request.params.orderId, request.body, idempotencyKeyFrom(request), { asks: (context, order) => askAgainStep(request, context, order, 'WINDOW') })))

  app.post('/sales/orders/:orderId/close-lines', { schema: closeLinesContract }, async (request) => closeLines(request, request.params.orderId, request.body, idempotencyKeyFrom(request)))

  // B-OP-013 (order page plan N2): the close's preview (nothing written).
  app.post('/sales/orders/:orderId/close-lines/preview', { schema: closeLinesPreviewContract }, async (request) => previewCloseLines(request, request.params.orderId, request.body))

  app.post('/sales/orders/:orderId/reopen-lines', { schema: reopenLinesContract }, async (request) => reopenLines(request, request.params.orderId, request.body, idempotencyKeyFrom(request)))

  app.get('/sales/orders/:orderId/cancel-check', { schema: cancelCheckContract }, async (request) => cancelCheck(request, request.params.orderId))

  app.get('/sales/orders/:orderId/schedule', { schema: scheduleContract }, async (request) => getSchedule(request, request.params.orderId))

  // B-W2a-F2: the office opens a before-shipping step (its deposit request).
  app.post('/sales/orders/:orderId/schedule/:milestoneId/request', { schema: stepRequestContract }, async (request, reply) =>
    reply.code(201).send(await requestStep(request, request.params.orderId, request.params.milestoneId, request.body, idempotencyKeyFrom(request))),
  )

  // B-W2b-16: the owner waives a deposit or a step before shipping (the step-up after the route's other checks).
  app.post('/sales/orders/:orderId/schedule/:milestoneId/waive', { schema: waiveStepContract }, async (request) =>
    waiveDeposit(request, request.params.orderId, { milestoneId: request.params.milestoneId }, request.body, () => requireStepUp(officeAuthOf(app), request), idempotencyKeyFrom(request)),
  )
  app.post('/sales/orders/:orderId/deposit-requests/:requestId/waive', { schema: waiveDepositRequestContract }, async (request) =>
    waiveDeposit(request, request.params.orderId, { requestId: request.params.requestId }, request.body, () => requireStepUp(officeAuthOf(app), request), idempotencyKeyFrom(request)),
  )
  // B-OM-011 … 016 (order money tab): one hand act on the money plan (a fresh code for new terms and a short deposit beyond the
  // tolerance, asked by the handler), and its preview.
  app.post('/sales/orders/:orderId/money-plan', { schema: moneyPlanContract }, async (request) =>
    applyMoneyPlan(request, request.params.orderId, request.body, () => requireStepUp(officeAuthOf(app), request), idempotencyKeyFrom(request)),
  )
  app.post('/sales/orders/:orderId/money-plan/preview', { schema: moneyPlanPreviewContract }, async (request) => previewMoneyPlan(request, request.params.orderId, request.body))

  app.post('/sales/orders/:orderId/copy-as-quote', { schema: copyOrderAsQuoteContract }, async (request, reply) => {
    const order = await officeOrder(request, request.params.orderId)
    return reply.code(201).send(await copyOrderAsQuote(request, order, request.body, idempotencyKeyFrom(request)))
  })

  // B-W2b-398 (LOG-067)
  app.get('/sales/orders/:orderId/deliveries', { schema: deliveriesContract }, async (request) => getDeliveries(ordersReader(request), request.params.orderId))

  // B-SA-013: the Picture cell's one-row read went; the page's pictures are POST /sales/orders/pictures (B-SA-011).

  // B-TH-077: what points at the order, for its record (W27: only its own customer's).
  app.get('/sales/orders/:orderId/links', { schema: recordLinksContract }, async (request) => orderLinks(ordersReader(request), request.params.orderId))

  // B-SA-031 / B-SA-032 (Sales page plan P2, P16): the order page's production read (parts by right) and its milestones.
  app.get('/sales/orders/:orderId/production', { schema: orderProductionContract }, async (request) => orderProduction(ordersReader(request), request.params.orderId, request.query))
  app.get('/sales/orders/:orderId/milestones', { schema: orderMilestonesContract }, async (request) => orderMilestones(ordersReader(request), request.params.orderId))

  // B-SA-036 (Sales page plan N9, P14): the order's files by source group, and the walled opening of one.
  app.get('/sales/orders/:orderId/files', { schema: orderFilesContract }, async (request) => orderFiles(ordersReader(request), request.params.orderId, request.query)) // s3-files: + ?removed=true
  app.post('/sales/orders/:orderId/files/:fileId/open', { schema: openOrderFileContract }, async (request) => openOrderFile(ordersReader(request), request.params.orderId, request.params.fileId, request.body, idempotencyKeyFrom(request)))
  // B-OP-050 (order page plan N7, R-14): the small previews and PDF links of the cards in view (≤ 24 ids, ≤ 8 addresses a call).
  app.post('/sales/orders/:orderId/files/previews', { schema: orderFilePreviewsContract }, async (request) => orderFilePreviews(ordersReader(request), request.params.orderId, request.body))
  // B-OP-025 (order page plan N1; review R-12): Done on a production task from the order's Still to do.
  app.post('/sales/orders/:orderId/still-to-do/tasks/:taskId/done', { schema: stillToDoTaskDoneContract }, async (request) => doneStillToDoTask(request, request.params.orderId, request.params.taskId, request.body, idempotencyKeyFrom(request)))

  // B-SA-056 (Sales page plan P8, R2, R8): who was told about one change (never who read it).
  app.get('/sales/orders/:orderId/told', { schema: toldContract }, async (request) => whoWasTold(ordersReader(request), request.params.orderId, request.query))
  // F-SA-244: the told lines of all the order's changes (the order page's one read).
  app.get('/sales/orders/:orderId/told/changes', { schema: toldChangesContract }, async (request) => toldChanges(ordersReader(request), request.params.orderId))

  // ---- owb- (order workflow, b3.1 + b3.2): the ONE order log, and the order's picture (office)
  app.get('/sales/orders/:orderId/log', { schema: officeOrderLogContract }, async (request) => officeOrderLog(ordersReader(request), request.params.orderId, request.query))
  app.get('/sales/order-requests/:requestId/log', { schema: officeRequestLogContract }, async (request) => officeRequestLog(ordersReader(request), request.params.requestId, request.query))
  app.post('/sales/orders/:orderId/picture', { schema: orderPictureContract }, async (request) => setOrderPicture(request, request.params.orderId, request.body, idempotencyKeyFrom(request)))
  app.put('/sales/orders/:orderId/line-layout', { schema: orderLineLayoutContract }, async (request) => setOrderLineLayout(request, request.params.orderId, request.body, idempotencyKeyFrom(request))) // s2-grid (D4)
  app.post('/sales/order-requests/:requestId/picture', { schema: requestPictureContract }, async (request) => {
    const { writer } = await officeDraftWriter(app, request, request.params.requestId, ORDERS_MANAGE)
    return setRequestPicture(writer, request.params.requestId, request.body, idempotencyKeyFrom(request))
  })
  // ---- end owb-

  // ---- owb-of1: Restrict on the floor, the customer's "I paid" notices, Download all
  app.post('/sales/orders/:orderId/restrict', { schema: restrictOrderContract }, async (request) => restrictOrder(request, request.params.orderId, request.body, idempotencyKeyFrom(request)))
  app.get('/sales/orders/:orderId/payment-notices', { schema: paymentNoticesContract }, async (request) => orderPaymentNotices(request, request.params.orderId))
  app.post('/sales/orders/:orderId/payment-notices/:noticeId/answer', { schema: answerNoticeContract }, async (request) => answerPaymentNotice(request, request.params.orderId, request.params.noticeId, request.body, idempotencyKeyFrom(request)))
  app.post('/sales/orders/:orderId/files/zip', { schema: orderFilesZipContract }, async (request, reply) => orderFilesZip(ordersReader(request), reply, request.params.orderId, idempotencyKeyFrom(request)))
  // ---- end owb-of1

  // ---- N16 (owner round 2026-12-17, Session 3 PR 3; D1, D4): the step shown, set by hand (orders.step), and its Undo
  app.post('/sales/orders/:orderId/step', { schema: setStepContract }, async (request) => setOrderStep(request, request.params.orderId, request.body, idempotencyKeyFrom(request)))
  app.post('/sales/orders/:orderId/step/undo', { schema: undoStepContract }, async (request) => undoOrderStep(request, request.params.orderId, request.body, idempotencyKeyFrom(request)))
  app.post('/sales/orders/step-many', { schema: setStepManyContract }, async (request) => setOrderSteps(request, request.body, idempotencyKeyFrom(request)))
  app.post('/sales/orders/step-many/:groupId/undo', { schema: undoStepGroupContract }, async (request) => undoStepGroup(request, request.params.groupId, idempotencyKeyFrom(request)))
  // ---- end N16
})
