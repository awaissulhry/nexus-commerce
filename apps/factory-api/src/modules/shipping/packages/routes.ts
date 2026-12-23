import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { processFiles } from '../../../platform/files/service'
import { onlyForNamedPeople } from '../../quality/final/named-answer'
import {
  floorListContract,
  floorPieceContract,
  floorProposeContract,
  floorSwapContract,
  floorUndoContract,
  leaveBoxContract,
  officeActContract,
  officeAskContract,
  officeChangeContract,
  officeListContract,
  officeNoContract,
  officeOneContract,
  officePiecesContract,
  officeStopContract,
  officeTakeBackContract,
  officeUndoContract,
  productsWithoutKindContract,
  officeYesContract,
  openBoxContract,
  portalActContract,
  portalAnswerContract,
  portalAskContract,
  portalChangeContract,
  portalLabelContract,
  portalLabelDoneContract,
  portalPackageContract,
  portalPackagesContract,
  portalPiecesContract,
  portalPriceContract,
  portalStopContract,
  portalUndoContract,
  rulesContract,
  saveRuleContract,
  whoPacksContract,
} from './contract'
import { floorPackages, pieceInHand, propose, swap, undo as undoAtBench } from './floor'
import { manifest } from './manifest'
import { getPackage, keepAgreed, listPackages, makeForCustomer, officePieces, reopen, sayNo, sayYes, sendChange, settleStop, takeBack, undo } from './office'
import { leaveBox, openBox, whoPacks } from './packer'
import { portalAnswer, portalAsk, portalChange, portalLabel, portalLabelDone, portalPackage, portalPackages, portalPieces, portalPrice, portalStop, portalTakeBack, portalUndo } from './portal'
import { getPackageRules, productsWithoutKind, savePackageRule } from './rule-settings'

/** Packages (./manifest.ts says who; ./acts.ts holds every act once, for all three doors). */
export default defineRoutes('shipping.packages', manifest, async (app) => {
  onlyForNamedPeople(app)
  // ---- the office
  app.get('/shipping/packages', { schema: officeListContract }, async (request) => listPackages(request, request.query))
  app.post('/shipping/packages', { schema: officeAskContract }, async (request, reply) => reply.code(201).send(await makeForCustomer(request, request.body, idempotencyKeyFrom(request))))
  app.get('/shipping/packages/pieces', { schema: officePiecesContract }, async (request) => officePieces(request, request.query))
  app.get('/shipping/packages/:packageId', { schema: officeOneContract }, async (request) => getPackage(request, request.params.packageId))
  app.post('/shipping/packages/:packageId/yes', { schema: officeYesContract }, async (request) => sayYes(request, request.params.packageId, request.body, idempotencyKeyFrom(request)))
  app.post('/shipping/packages/:packageId/change', { schema: officeChangeContract }, async (request) => sendChange(request, request.params.packageId, request.body, idempotencyKeyFrom(request)))
  app.post('/shipping/packages/:packageId/no', { schema: officeNoContract }, async (request) => sayNo(request, request.params.packageId, request.body, idempotencyKeyFrom(request)))
  app.post('/shipping/packages/:packageId/take-back', { schema: officeTakeBackContract }, async (request) => takeBack(request, request.params.packageId, request.body, idempotencyKeyFrom(request)))
  app.post('/shipping/packages/:packageId/open-again', { schema: officeActContract }, async (request) => reopen(request, request.params.packageId, request.body, idempotencyKeyFrom(request)))
  app.post('/shipping/packages/:packageId/undo', { schema: officeUndoContract }, async (request) => undo(request, request.params.packageId, request.body, idempotencyKeyFrom(request)))
  app.post('/shipping/packages/:packageId/keep', { schema: officeActContract }, async (request) => keepAgreed(request, request.params.packageId, request.body, idempotencyKeyFrom(request)))
  app.post('/shipping/packages/:packageId/stop', { schema: officeStopContract }, async (request) => settleStop(request, request.params.packageId, request.body, idempotencyKeyFrom(request)))
  app.get('/shipping/package-rules', { schema: rulesContract }, async (request) => getPackageRules(request, request.query))
  app.get('/shipping/package-rules/products-without-kind', { schema: productsWithoutKindContract }, async (request) => productsWithoutKind(request, request.query.companyId))
  app.put('/shipping/package-rules', { schema: saveRuleContract }, async (request) => savePackageRule(request, request.body, idempotencyKeyFrom(request)))

  // ---- who packs a box
  app.get('/shipping/packer/:shipmentId', { schema: whoPacksContract }, async (request) => whoPacks(request, request.params.shipmentId))
  app.post('/shipping/packer/:shipmentId/open', { schema: openBoxContract }, async (request) => openBox(request, request.params.shipmentId, request.body.takeOver, idempotencyKeyFrom(request)))
  app.post('/shipping/packer/:shipmentId/leave', { schema: leaveBoxContract }, async (request) => leaveBox(request, request.params.shipmentId, idempotencyKeyFrom(request)))

  // ---- the customer
  app.get('/portal/packages', { schema: portalPackagesContract }, async (request) => portalPackages(app, request, request.query.tab))
  app.get('/portal/packages/pieces', { schema: portalPiecesContract }, async (request) => portalPieces(app, request, request.query))
  app.get('/portal/packages/:packageId', { schema: portalPackageContract }, async (request) => portalPackage(app, request, request.params.packageId))
  app.post('/portal/packages/price', { schema: portalPriceContract }, async (request) => portalPrice(app, request, request.body))
  app.post('/portal/packages', { schema: portalAskContract }, async (request, reply) => reply.code(201).send(await portalAsk(app, request, request.body, idempotencyKeyFrom(request))))
  app.put('/portal/packages/:packageId', { schema: portalChangeContract }, async (request) => portalChange(app, request, request.params.packageId, request.body, idempotencyKeyFrom(request)))
  app.post('/portal/packages/:packageId/take-back', { schema: portalActContract }, async (request) => portalTakeBack(app, request, request.params.packageId, request.body, idempotencyKeyFrom(request)))
  app.post('/portal/packages/:packageId/answer', { schema: portalAnswerContract }, async (request) => portalAnswer(app, request, request.params.packageId, request.body, idempotencyKeyFrom(request)))
  app.post('/portal/packages/:packageId/undo', { schema: portalUndoContract }, async (request) => portalUndo(app, request, request.params.packageId, request.body, idempotencyKeyFrom(request)))
  app.post('/portal/packages/:packageId/stop', { schema: portalStopContract }, async (request) => portalStop(app, request, request.params.packageId, request.body, idempotencyKeyFrom(request)))
  app.post('/portal/packages/:packageId/label', { schema: portalLabelContract }, async (request, reply) => reply.code(201).send(await portalLabel(processFiles(), app, request, request.params.packageId, request.body, idempotencyKeyFrom(request))))
  app.post('/portal/packages/:packageId/label/:fileId/complete', { schema: portalLabelDoneContract }, async (request) => portalLabelDone(processFiles(), app, request, request.params.packageId, request.params.fileId, idempotencyKeyFrom(request)))

  // ---- the packing bench
  app.get('/floor/packages', { schema: floorListContract }, async (request) => floorPackages(request))
  app.get('/floor/packages/:packageId/piece', { schema: floorPieceContract }, async (request) => pieceInHand(request, request.params.packageId, request.query.code))
  app.post('/floor/packages/:packageId/swap', { schema: floorSwapContract }, async (request) => swap(request, request.params.packageId, request.body, idempotencyKeyFrom(request)))
  app.post('/floor/packages/:packageId/propose', { schema: floorProposeContract }, async (request) => propose(request, request.params.packageId, request.body, idempotencyKeyFrom(request)))
  app.post('/floor/packages/:packageId/undo', { schema: floorUndoContract }, async (request) => undoAtBench(request, request.params.packageId, request.body, idempotencyKeyFrom(request)))
})
