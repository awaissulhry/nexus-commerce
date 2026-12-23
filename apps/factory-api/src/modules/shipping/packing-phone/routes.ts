import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { ApiError } from '../../../core/errors'
import { systemCallerOf } from '../../../platform/files/files'
import { processFiles } from '../../../platform/files/service'
import { onlyForNamedPeople } from '../../quality/final/named-answer'
import { closeBox, openBoxAgain } from './close'
import { announceBoxPhotoContract, closeBoxContract, completeBoxPhotoContract, courierNumberContract, openAgainContract, phoneBoxContract, phoneHomeContract, takeBackBoxPhotoContract } from './contract'
import { scanCourierNumber } from './courier'
import { manifest } from './manifest'
import { announceBoxPhoto, completeBoxPhoto, takeBackBoxPhoto } from './photo'
import { phoneBox, phoneHome } from './read'

/** A press of the phone carries its own key: over a bad network it is sent again and does nothing twice. */
function keyOf(request: Parameters<typeof idempotencyKeyFrom>[0]): string {
  const key = idempotencyKeyFrom(request)
  if (!key) throw new ApiError('validation_failed', 'A write from the floor needs an Idempotency-Key.')
  return key
}

/** Packing on the phone (./manifest.ts says who; ./close.ts what one press does). */
export default defineRoutes('shipping.packingPhone', manifest, async (app) => {
  onlyForNamedPeople(app)
  app.get('/floor/packing', { schema: phoneHomeContract }, async (request) => phoneHome(request, request.query))

  app.get('/floor/packing/:shipmentId', { schema: phoneBoxContract }, async (request) => phoneBox({ caller: request, system: systemCallerOf(request) }, request.params.shipmentId))

  app.post('/floor/packing/:shipmentId/boxes/:boxId/close', { schema: closeBoxContract }, async (request) =>
    closeBox({ files: processFiles() }, { caller: request, system: systemCallerOf(request) }, request.params.shipmentId, request.params.boxId, request.body, keyOf(request)),
  )

  app.post('/floor/packing/:shipmentId/boxes/:boxId/open-again', { schema: openAgainContract }, async (request) =>
    openBoxAgain({ caller: request, system: systemCallerOf(request) }, request.params.shipmentId, request.params.boxId, keyOf(request)),
  )

  app.put('/floor/packing/:shipmentId/courier-number', { schema: courierNumberContract }, async (request) =>
    scanCourierNumber({ caller: request, system: systemCallerOf(request) }, request.params.shipmentId, request.body.code, keyOf(request)),
  )

  app.post('/floor/packing/:shipmentId/photos', { schema: announceBoxPhotoContract }, async (request, reply) => reply.code(201).send(await announceBoxPhoto(request, request.params.shipmentId, request.body, idempotencyKeyFrom(request))))

  app.delete('/floor/packing/:shipmentId/photos/:fileId', { schema: takeBackBoxPhotoContract }, async (request) => takeBackBoxPhoto(request, request.params.shipmentId, request.params.fileId, keyOf(request)))

  app.post('/floor/packing/:shipmentId/photos/:fileId/complete', { schema: completeBoxPhotoContract }, async (request) => completeBoxPhoto(request, request.params.shipmentId, request.params.fileId, idempotencyKeyFrom(request)))
})
