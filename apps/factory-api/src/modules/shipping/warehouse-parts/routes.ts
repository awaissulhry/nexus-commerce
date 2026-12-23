import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { attachmentDisposition } from '../../../platform/files/rules'
import { processFiles } from '../../../platform/files/service'
import { partArrived, sendPart, setPartNumber, takePartBack } from './acts'
import { partArrivedContract, partBackContract, partCustomsInvoiceContract, partNumberContract, partPapersContract, partPostalFormContract, partsContract, sendPartContract } from './contract'
import { manifest } from './manifest'
import { partCustomsPaper, partPapers } from './papers'
import { partsOf } from './read'

/** One piece out of our warehouse (./acts.ts). */
export default defineRoutes('shipping.warehouseParts', manifest, async (app) => {
  app.get('/shipping/shipments/:shipmentId/warehouse-parts', { schema: partsContract }, async (request) => partsOf(request, request.params.shipmentId))

  app.post('/shipping/shipments/:shipmentId/warehouse-parts', { schema: sendPartContract }, async (request, reply) =>
    reply.code(201).send(await sendPart(processFiles(), request, request.params.shipmentId, request.body, idempotencyKeyFrom(request), (error) => request.log.error({ err: error }, 'shipping: the note of pieces from our warehouse was not printed'))),
  )

  app.post('/shipping/warehouse-parts/:partId/take-back', { schema: partBackContract }, async (request) => takePartBack(request, request.params.partId, request.body, idempotencyKeyFrom(request)))

  app.post('/shipping/warehouse-parts/:partId/arrived', { schema: partArrivedContract }, async (request) => partArrived(request, request.params.partId, request.body, idempotencyKeyFrom(request)))

  app.put('/shipping/warehouse-parts/:partId/tracking', { schema: partNumberContract }, async (request) => setPartNumber(request, request.params.partId, request.body, idempotencyKeyFrom(request)))

  app.post('/shipping/warehouse-parts/:partId/customs-invoice', { schema: partCustomsInvoiceContract }, async (request, reply) => {
    const { status, document } = await partCustomsPaper(processFiles(), request, request.params.partId, 'INVOICE', idempotencyKeyFrom(request))
    return reply.code(status).send({ document })
  })

  app.post('/shipping/warehouse-parts/:partId/postal-form', { schema: partPostalFormContract }, async (request, reply) => {
    const { status, document } = await partCustomsPaper(processFiles(), request, request.params.partId, 'POSTAL', idempotencyKeyFrom(request))
    return reply.code(status).send({ document })
  })

  app.post('/shipping/warehouse-parts/:partId/papers', { schema: partPapersContract }, async (request, reply) => {
    const { pdf, fileName } = await partPapers(processFiles(), request, request.params.partId)
    return reply.type('application/pdf').header('content-disposition', attachmentDisposition(fileName)).header('cache-control', 'no-store').send(pdf)
  })
})
