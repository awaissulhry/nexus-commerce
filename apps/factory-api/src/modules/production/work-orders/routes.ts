import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { compareWithMaster } from './compare'
import { cancelContract, cellsContract, compareContract, completeContract, countsContract, createContract, getContract, listContract, moveContract, openLinesContract, releaseCheckContract, releaseContract, updateContract } from './contract'
import { manifest } from './manifest'
import { moveWorkOrder, workOrderCancelCheck } from './moves'
import { cancelCheckContract } from './contract' // B-OP-024
import { releaseCheck, releaseWorkOrder } from './release'
import { countWorkOrders, createWorkOrder, getWorkOrder, listWorkOrders, openLines, setCells, updateWorkOrder } from './work-orders'
import { createRepairWorkOrder, repairOptions, setRepairSteps } from './repairs'
import { createRepairContract, repairOptionsContract, repairStepsContract } from './contract'
import { listReadinessContract } from './release/contract'
import { listReadiness } from './release/readiness'
// B-W2b-51: split a work order (MES-010) and its travellers (MES-014).
import { splitContract, splitPreviewContract, travellerContract, travellersContract } from './contract'
import { previewSplit, splitWorkOrder } from './split'
import { inlineDisposition, travellerPdf, travellersPdf } from './traveller'
// B-W2b-411: the work order close.
import { closeContract, closeWorkOrder } from './close'
// F-PR-02: the customer filter's options.
import { productionCustomers, productionCustomersContract } from './customers'
// B-SA-040: "Lower to the order".
import { lowerContract } from './contract'
import { lowerToOrder } from './lower'
// B-SA-074: the small pictures of a page of work orders in one read (the one helper of the office's picture part).
import { workOrderPicturesReadContract } from './contract'
import { recordPictures } from '../../product/images/small-pictures'

/**
 * Work orders from sales order lines with a frozen specification (B-W1-38; MES-001, MES-002, MES-005, MES-007,
 * MES-305; A2 SCR-069, SCR-070): the list and record, a DRAFT and its cells and details, the release check and the
 * release, start / complete / close / cancel, and the frozen spec against today's master. B-W2b-368: a made-to-measure
 * unit is its own MADE_TO_MEASURE work order (./mtm-cells). B-W2b-51: the rush flag (create, PATCH, list), split a
 * DRAFT (preview and split), the travellers (PDF with a QR); the bulk release is the list frame's (platform/views/bulk).
 */
export default defineRoutes('production.work-orders', manifest, async (app) => {
  app.get('/production/work-orders', { schema: listContract }, async (request) => listWorkOrders(request, request.query))

  app.get('/production/work-orders/counts', { schema: countsContract }, async (request) => countWorkOrders(request, request.query))

  app.get('/production/work-orders/open-lines', { schema: openLinesContract }, async (request) => openLines(request, request.query.salesOrderId))

  // B-W2a-46 (MES-004; design wo-grid "Readiness (W2a word)"): the plan's readiness word of the list's work orders.
  app.get('/production/work-orders/readiness', { schema: listReadinessContract }, async (request) => listReadiness(request, request.query))

  // B-SA-074 (sales page plan N7, N8, R9): the small pictures of a page of work orders (an id the reader does not reach is left out).
  app.post('/production/work-orders/pictures', { schema: workOrderPicturesReadContract }, async (request) => recordPictures(request, 'workorder', request.body.workOrderIds))

  app.get('/production/work-orders/:workOrderId', { schema: getContract }, async (request) => getWorkOrder(request, request.params.workOrderId))

  app.get('/production/work-orders/:workOrderId/release-check', { schema: releaseCheckContract }, async (request) => releaseCheck(request, request.params.workOrderId))

  app.get('/production/work-orders/:workOrderId/spec/compare', { schema: compareContract }, async (request) => compareWithMaster(request, request.params.workOrderId))

  app.post('/production/work-orders', { schema: createContract }, async (request, reply) => reply.code(201).send(await createWorkOrder(request, request.body, idempotencyKeyFrom(request))))

  app.patch('/production/work-orders/:workOrderId', { schema: updateContract }, async (request) => updateWorkOrder(request, request.params.workOrderId, request.body, idempotencyKeyFrom(request)))

  app.put('/production/work-orders/:workOrderId/cells', { schema: cellsContract }, async (request) => setCells(request, request.params.workOrderId, request.body, idempotencyKeyFrom(request)))

  app.post('/production/work-orders/:workOrderId/release', { schema: releaseContract }, async (request) => releaseWorkOrder(request, request.params.workOrderId, request.body, idempotencyKeyFrom(request)))

  app.post('/production/work-orders/:workOrderId/start', { schema: moveContract }, async (request) => moveWorkOrder(request, request.params.workOrderId, 'IN_PROGRESS', request.body, idempotencyKeyFrom(request)))

  app.post('/production/work-orders/:workOrderId/complete', { schema: completeContract /* owr-ov-b2 (B32) */ }, async (request) => moveWorkOrder(request, request.params.workOrderId, 'COMPLETED', request.body, idempotencyKeyFrom(request)))

  // B-W2b-411 (MES-012, FIN-034): the close with planned vs actual, a reason beyond the tolerance, and the cost close.
  app.post('/production/work-orders/:workOrderId/close', { schema: closeContract }, async (request) => closeWorkOrder(request, request.params.workOrderId, request.body, idempotencyKeyFrom(request)))

  app.post('/production/work-orders/:workOrderId/cancel', { schema: cancelContract }, async (request) => moveWorkOrder(request, request.params.workOrderId, 'CANCELLED', request.body, idempotencyKeyFrom(request)))
  // B-OP-024: what a cancel would meet (read only).
  app.get('/production/work-orders/:workOrderId/cancel-check', { schema: cancelCheckContract }, async (request) => workOrderCancelCheck(request, request.params.workOrderId))

  // B-W2a-12 (MES-019): a repair work order from a repair order, its steps, and what the dialog needs.
  app.get('/production/work-orders/repair-options', { schema: repairOptionsContract }, async (request) => repairOptions(request, request.query.repairOrderId))

  app.post('/production/work-orders/repairs', { schema: createRepairContract }, async (request, reply) => reply.code(201).send(await createRepairWorkOrder(request, request.body, idempotencyKeyFrom(request))))

  app.put('/production/work-orders/:workOrderId/repair-steps', { schema: repairStepsContract }, async (request) => setRepairSteps(request, request.params.workOrderId, request.body, idempotencyKeyFrom(request)))

  // B-W2b-51 (MES-010): split a DRAFT in two — what each side keeps and gets, then the split.
  app.post('/production/work-orders/:workOrderId/split/preview', { schema: splitPreviewContract }, async (request) => previewSplit(request, request.params.workOrderId, request.body))

  app.post('/production/work-orders/:workOrderId/split', { schema: splitContract }, async (request, reply) => reply.code(201).send(await splitWorkOrder(request, request.params.workOrderId, request.body, idempotencyKeyFrom(request))))

  // B-W2b-51 (MES-014): the traveller PDF with its QR code, of one work order or of several.
  app.get('/production/work-orders/travellers', { schema: travellersContract }, async (request, reply) => {
    const { pdf, fileName } = await travellersPdf(request, request.query.ids, request.query.language)
    return reply.type('application/pdf').header('content-disposition', inlineDisposition(fileName)).header('cache-control', 'no-store').send(pdf)
  })

  app.get('/production/work-orders/:workOrderId/traveller', { schema: travellerContract }, async (request, reply) => {
    const { pdf, fileName } = await travellerPdf(request, request.params.workOrderId, request.query.language)
    return reply.type('application/pdf').header('content-disposition', inlineDisposition(fileName)).header('cache-control', 'no-store').send(pdf)
  })

  // B-SA-040 (sales page plan, R1): a RELEASED or IN_PROGRESS work order's cells down to max(already cut, the figure asked).
  app.post('/production/work-orders/:workOrderId/lower-to-order', { schema: lowerContract }, async (request) => lowerToOrder(request, request.params.workOrderId, request.body, idempotencyKeyFrom(request)))

  // F-PR-02 (06-tree A.0): the customers in the reader's scope for one production page (its permission, the brand wall).
  app.get('/production/customers', { schema: productionCustomersContract }, async (request) => productionCustomers(request, request.query))
})
