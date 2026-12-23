import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { officeAllBoxesContract, officeBoxByCodeContract, officeBoxContract, officeBoxesContract, portalAllBoxesContract, portalBoxByCodeContract, portalBoxContract } from './contract'
import { manifest } from './manifest'
import { officeBoxByCode, officeBoxes, officeReceive, officeUndo } from './office'
import { portalBoxByCode, portalReceive, portalScanned, portalUndo } from './portal'

/** Boxes received one by one, by the office and by the brand they are for (./receive.ts holds the acts). */
export default defineRoutes('shipping.boxReceipt', manifest, async (app) => {
  app.get('/shipping/boxes/by-code', { schema: officeBoxByCodeContract }, async (request) => officeBoxByCode(request, request.query))

  app.get('/shipping/shipments/:shipmentId/boxes', { schema: officeBoxesContract }, async (request) => officeBoxes(request, request.params.shipmentId))

  app.post('/shipping/shipments/:shipmentId/boxes/received', { schema: officeAllBoxesContract }, async (request) => officeReceive(request, request.params.shipmentId, null, idempotencyKeyFrom(request)))

  app.post('/shipping/shipments/:shipmentId/boxes/:parcelId/received', { schema: officeBoxContract }, async (request) => officeReceive(request, request.params.shipmentId, request.params.parcelId, idempotencyKeyFrom(request)))

  app.post('/shipping/shipments/:shipmentId/boxes/:parcelId/received/undo', { schema: officeBoxContract }, async (request) => officeUndo(request, request.params.shipmentId, request.params.parcelId, idempotencyKeyFrom(request)))

  app.get('/portal/boxes/by-code', { schema: portalBoxByCodeContract }, async (request) => portalBoxByCode(app, request, request.query.code))

  app.post('/portal/shipments/:shipmentId/boxes/received', { schema: portalAllBoxesContract }, async (request) => portalReceive(app, request, request.params.shipmentId, null, idempotencyKeyFrom(request)))

  app.post('/portal/shipments/:shipmentId/boxes/:parcelId/received', { schema: portalBoxContract }, async (request) => portalReceive(app, request, request.params.shipmentId, request.params.parcelId, idempotencyKeyFrom(request)))

  app.post('/portal/shipments/:shipmentId/boxes/:parcelId/scanned', { schema: portalBoxContract }, async (request) => portalScanned(app, request, request.params.shipmentId, request.params.parcelId, idempotencyKeyFrom(request)))

  app.post('/portal/shipments/:shipmentId/boxes/:parcelId/received/undo', { schema: portalBoxContract }, async (request) => portalUndo(app, request, request.params.shipmentId, request.params.parcelId, idempotencyKeyFrom(request)))
})
