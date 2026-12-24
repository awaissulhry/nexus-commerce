import type { FastifyRequest } from 'fastify'
import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { serverClock } from '../../../core/time'
import { attachmentDisposition } from '../../../platform/files/rules'
import { requireFloorStepUp } from '../../../platform/auth/floor/step-up'
import { requireStepUp } from '../../../platform/auth/office/account'
import { officeAuthOf } from '../../../platform/auth/sessions/office-auth'
import { onlyForNamedPeople } from '../../quality/final/named-answer'
import { labelsPdfContract, withoutFibresContract, elsewhereContract, elsewhereUndoContract, lookedContract, lookedUndoContract, notGoodContract, labelsOwedContract, labelsViewContract, printLabelsContract, printOwedContract, reprintCellContract, reprintSerialContract, scanContract, voidSerialContract, workOrderSerialsContract } from './contract'
import { garmentLabelsPdf } from './garment-pdf'
import { printWithoutFibres } from './without-fibres'
import { printLabels, reprintCellLabels, reprintSerial, voidSerial } from './labels'
import { manifest } from './manifest'
import { printNotGood, printOwed, readLabelsOwed, sayElsewhere, sayLookedAt, takeBackElsewhere, takeBackLookedAt } from './owed'
import { labelsOfWorkOrder, scanForLabels, workOrderSerials } from './views'

/**
 * Batch or serial at the final operation and the garment labels behind the certificate gate (B-W1-44; MES-076,
 * PRD-348, QHS-051, PRD-331; A2 SCR-096, SCR-072): a work order's labels at the final operation, a scanned code, the
 * floor's "print the labels" (a size, or all), the reprint of a BATCH cell's labels or of a serial's label with a reason,
 * the void of a MADE serial, and for the office a work order's serials and label log. Every write is one command
 * (./labels.ts); a repeated Idempotency-Key answers 200 from its receipt and queues the same jobs.
 */
export default defineRoutes('production.serials', manifest, async (app) => {
  // The labels still to print stand on the packing bench's page: the same rule as its box.
  onlyForNamedPeople(app, '/production/serials/owed')
  // A release's own signature: the PIN on the floor, the app's code in the office.
  const sign = (request: FastifyRequest) => () => (request.factoryContext?.audience === 'floor' ? requireFloorStepUp(officeAuthOf(app), request) : requireStepUp(officeAuthOf(app), request))

  app.get('/production/serials/owed', { schema: labelsOwedContract }, async (request) => readLabelsOwed(request, request.query, serverClock.now()))

  app.post('/production/serials/owed/print', { schema: printOwedContract }, async (request) => printOwed(request, request.body, idempotencyKeyFrom(request)))

  app.post('/production/serials/owed/elsewhere', { schema: elsewhereContract }, async (request, reply) => reply.code(201).send(await sayElsewhere(request, request.body, { sign: sign(request), idempotencyKey: idempotencyKeyFrom(request) })))

  app.post('/production/serials/owed/elsewhere/:noteId/undo', { schema: elsewhereUndoContract }, async (request) => takeBackElsewhere(request, request.params.noteId, idempotencyKeyFrom(request)))

  app.post('/production/serials/owed/looked', { schema: lookedContract }, async (request) => sayLookedAt(request, request.body, idempotencyKeyFrom(request)))

  app.post('/production/serials/owed/not-good', { schema: notGoodContract }, async (request) => printNotGood(request, request.body, idempotencyKeyFrom(request)))

  app.post('/production/serials/owed/looked/undo', { schema: lookedUndoContract }, async (request) => takeBackLookedAt(request, request.body, idempotencyKeyFrom(request)))

  app.get('/production/serials/work-orders/:workOrderId', { schema: labelsViewContract }, async (request) => labelsOfWorkOrder(request, request.params.workOrderId, request.query))

  app.post('/production/serials/labels/pdf', { schema: labelsPdfContract }, async (request, reply) => {
    const { pdf, fileName } = await garmentLabelsPdf(request, request.body.entryIds, idempotencyKeyFrom(request))
    return reply.type('application/pdf').header('content-disposition', attachmentDisposition(fileName)).header('cache-control', 'no-store').send(pdf)
  })

  app.post('/production/serials/work-orders/:workOrderId/without-fibres', { schema: withoutFibresContract }, async (request) => printWithoutFibres(request, request.params.workOrderId, request.body, idempotencyKeyFrom(request)))

  app.get('/production/serials/scan', { schema: scanContract }, async (request) => scanForLabels(request, request.query.code))

  app.post('/production/serials/work-orders/:workOrderId/labels', { schema: printLabelsContract }, async (request, reply) => {
    const result = await printLabels(request, request.params.workOrderId, request.body, idempotencyKeyFrom(request))
    return reply.code(result.replayed ? 200 : 201).send(result)
  })

  app.post('/production/serials/work-orders/:workOrderId/reprint', { schema: reprintCellContract }, async (request, reply) => {
    const result = await reprintCellLabels(request, request.params.workOrderId, request.body, idempotencyKeyFrom(request))
    return reply.code(result.replayed ? 200 : 201).send(result)
  })

  app.post('/production/serials/:serialId/reprint', { schema: reprintSerialContract }, async (request, reply) => {
    const result = await reprintSerial(request, request.params.serialId, request.body, idempotencyKeyFrom(request))
    return reply.code(result.replayed ? 200 : 201).send(result)
  })

  app.post('/production/serials/:serialId/void', { schema: voidSerialContract }, async (request, reply) => {
    const result = await voidSerial(request, request.params.serialId, request.body, idempotencyKeyFrom(request))
    return reply.code(result.replayed ? 200 : 201).send(result)
  })

  app.get('/production/serials/work-orders/:workOrderId/serials', { schema: workOrderSerialsContract }, async (request) => workOrderSerials(request, request.params.workOrderId))
})
