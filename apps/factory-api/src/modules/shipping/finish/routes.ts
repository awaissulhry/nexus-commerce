import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { systemCallerOf } from '../../../platform/files/files'
import { attachmentDisposition } from '../../../platform/files/rules'
import { processFiles } from '../../../platform/files/service'
import { processCarrier } from '../labels/carrier'
import { onlyForNamedPeople } from '../../quality/final/named-answer'
import { finishContract, finishNewContract, labelFileContract, labelFileDoneContract, lookContract, lookNewContract, papersContract, takeBackContract } from './contract'
import { finishBox, finishNew, takeBack } from './finish'
import { look, lookNew } from './look'
import { manifest } from './manifest'
import { addLabelFile, labelFileCame, papersPdf } from './papers'

/**
 * The end of the packing: what the window "Pack…" shows, the ONE press (boxes, weights, who brings it, packed, the delivery note, the box
 * labels), its way back until the goods leave, and the papers as one PDF.
 */
export default defineRoutes('shipping.finish', manifest, async (app) => {
  onlyForNamedPeople(app)
  app.get('/shipping/packing/:shipmentId/finish', { schema: lookContract }, async (request) => look(request, request.params.shipmentId))

  app.post('/shipping/finish/look', { schema: lookNewContract }, async (request) => lookNew(request, request.body))

  app.post('/shipping/packing/:shipmentId/finish', { schema: finishContract }, async (request) =>
    finishBox({ files: processFiles(), onError: (error) => request.log.error({ err: error }, 'the note is made; its PDF was not stored') }, { caller: request, system: systemCallerOf(request) }, request.params.shipmentId, request.body, idempotencyKeyFrom(request)),
  )

  app.post('/shipping/finish', { schema: finishNewContract }, async (request, reply) =>
    reply.code(201).send(await finishNew({ files: processFiles(), onError: (error) => request.log.error({ err: error }, 'the note is made; its PDF was not stored') }, { caller: request, system: systemCallerOf(request) }, request.body, idempotencyKeyFrom(request))),
  )

  app.post('/shipping/packing/:shipmentId/take-back', { schema: takeBackContract }, async (request) => takeBack(processCarrier, request, request.params.shipmentId, request.body, idempotencyKeyFrom(request)))

  app.post('/shipping/packing/:shipmentId/papers', { schema: papersContract }, async (request, reply) => {
    const { pdf, fileName } = await papersPdf(processFiles(), { caller: request, system: systemCallerOf(request) }, [request.params.shipmentId, ...(request.body.and ?? [])], { labels: request.body.labels === false ? false : request.body.labelsOf }, idempotencyKeyFrom(request))
    return reply.type('application/pdf').header('content-disposition', attachmentDisposition(fileName)).header('cache-control', 'no-store').send(pdf)
  })

  app.post('/shipping/packing/:shipmentId/label-file', { schema: labelFileContract }, async (request, reply) => reply.code(201).send(await addLabelFile(processFiles(), request, request.params.shipmentId, request.body, idempotencyKeyFrom(request))))

  app.post('/shipping/packing/:shipmentId/label-file/:fileId/complete', { schema: labelFileDoneContract }, async (request) => labelFileCame(processFiles(), request, request.params.shipmentId, request.params.fileId, idempotencyKeyFrom(request)))
})
