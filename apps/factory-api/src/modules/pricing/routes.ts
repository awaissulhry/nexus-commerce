import { idempotencyKeyFrom } from '../../core/command'
import { defineRoutes } from '../../core/manifest'
import { readPriceAsks } from './asks'
import {
  acceptAsksContract,
  addRowContract,
  addStepContract,
  askContract,
  askRowContract,
  askStepContract,
  backContract,
  officeAgreedContract,
  officeLinePriceContract,
  officeNotEqualContract,
  officePricesContract,
  ownPriceContract,
  percentContract,
  portalAgreedContract,
  portalNotEqualContract,
  portalPricesContract,
  priceAsksContract,
  setCellContract,
  setStepContract,
  stepOutContract,
  takeBackCellContract,
  takeFactoryContract,
  undoAsksContract,
  yesContract,
  yesUndoContract,
  askBackContract,
} from './contract'
import { manifest } from './manifest'
import { acceptAgreedAsks, addAgreedRow, addAgreedStep, changeAgreedByPercent, readOfficeAgreed, setAgreedCell, setAgreedStep, takeBackAgreedCell, undoAcceptedAsks, takeAgreedStepOut } from './office-agreed'
import { askPrices, askRow, askStep, readPortalAgreed, sayYes, takeAskBack, undoYes } from './portal-agreed'
import { readOfficeNotEqual, readOfficePrices, readPortalNotEqual, readPortalPrices } from './prices'
import { backToAgreedPrice, setOfficeLinePrice, setOwnPrice, takeFactoryPrices } from './prices-writes'

/**
 * The agreed prices (owr-s4-1, owr-s4-2; loaded by its folder, core/autoload.ts): ./asks.ts — one customer's open price asks;
 * ./office-agreed.ts — Finance › Agreed prices; ./portal-agreed.ts — the portal's Orders › Agreed prices; ./prices.ts — the two Prices
 * reads and the ONE "not equal" count; ./prices-writes.ts — the Prices sheet's writes.
 */
export default defineRoutes('pricing', manifest, async (app) => {
  app.get('/pricing/agreed/asks', { schema: priceAsksContract }, async (request) => readPriceAsks(request, request.query))

  // ---- owr-s4-2 step 2.1: the office -----------------------------------------------------------------------------------------
  app.get('/pricing/agreed', { schema: officeAgreedContract }, async (request) => readOfficeAgreed(request, request.query))
  app.put('/pricing/agreed/cells', { schema: setCellContract }, async (request) => setAgreedCell(request, request.body, idempotencyKeyFrom(request)))
  app.post('/pricing/agreed/cells/take-back', { schema: takeBackCellContract }, async (request) => takeBackAgreedCell(request, request.body, idempotencyKeyFrom(request)))
  app.post('/pricing/agreed/asks/undo', { schema: undoAsksContract }, async (request) => undoAcceptedAsks(request, request.body, idempotencyKeyFrom(request)))
  app.post('/pricing/agreed/steps', { schema: addStepContract }, async (request) => addAgreedStep(request, request.body, idempotencyKeyFrom(request)))
  app.put('/pricing/agreed/steps/:stepId', { schema: setStepContract }, async (request) => setAgreedStep(request, request.params.stepId, request.body, idempotencyKeyFrom(request)))
  app.delete('/pricing/agreed/steps/:stepId', { schema: stepOutContract }, async (request) => takeAgreedStepOut(request, request.params.stepId, request.query, idempotencyKeyFrom(request)))
  app.post('/pricing/agreed/rows', { schema: addRowContract }, async (request) => addAgreedRow(request, request.body))
  app.post('/pricing/agreed/percent', { schema: percentContract }, async (request) => changeAgreedByPercent(request, request.body, idempotencyKeyFrom(request)))
  app.post('/pricing/agreed/asks/accept', { schema: acceptAsksContract }, async (request) => acceptAgreedAsks(request, request.body, idempotencyKeyFrom(request)))

  // ---- owr-s4-2 step 2.2: the portal -----------------------------------------------------------------------------------------
  app.get('/portal/pricing/agreed', { schema: portalAgreedContract }, async (request) => readPortalAgreed(app, request, request.query))
  app.post('/portal/pricing/agreed/yes', { schema: yesContract }, async (request) => sayYes(app, request, request.body, idempotencyKeyFrom(request)))
  app.post('/portal/pricing/agreed/yes/undo', { schema: yesUndoContract }, async (request) => undoYes(app, request, request.body, idempotencyKeyFrom(request)))
  app.post('/portal/pricing/agreed/asks/take-back', { schema: askBackContract }, async (request) => takeAskBack(app, request, request.body, idempotencyKeyFrom(request)))
  app.post('/portal/pricing/agreed/asks', { schema: askContract }, async (request) => askPrices(app, request, request.body, idempotencyKeyFrom(request)))
  app.post('/portal/pricing/agreed/rows', { schema: askRowContract }, async (request) => askRow(app, request, request.body, idempotencyKeyFrom(request)))
  app.post('/portal/pricing/agreed/steps', { schema: askStepContract }, async (request) => askStep(app, request, request.body, idempotencyKeyFrom(request)))

  // ---- owr-s4-2 steps 2.3–2.4: Prices ----------------------------------------------------------------------------------------
  app.get('/pricing/prices', { schema: officePricesContract }, async (request) => readOfficePrices(request, request.query))
  app.get('/pricing/prices/not-equal', { schema: officeNotEqualContract }, async (request) => readOfficeNotEqual(request, request.query))
  app.put('/pricing/prices/lines/:lineId', { schema: officeLinePriceContract }, async (request) => setOfficeLinePrice(request, request.params.lineId, request.body, idempotencyKeyFrom(request)))
  app.post('/pricing/prices/lines/:lineId/back', { schema: backContract }, async (request) => backToAgreedPrice(request, request.params.lineId, request.body, idempotencyKeyFrom(request)))
  app.get('/portal/pricing/prices', { schema: portalPricesContract }, async (request) => readPortalPrices(app, request, request.query))
  app.get('/portal/pricing/prices/not-equal', { schema: portalNotEqualContract }, async (request) => readPortalNotEqual(app, request))
  app.post('/portal/pricing/prices/take-factory', { schema: takeFactoryContract }, async (request) => takeFactoryPrices(app, request, request.body))
  app.put('/portal/pricing/prices/own', { schema: ownPriceContract }, async (request) => setOwnPrice(app, request, request.body, idempotencyKeyFrom(request)))
})
