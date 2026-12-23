import { defineContract } from '@nexus/factory-domain/core/contracts'
import {
  acceptAnswer,
  acceptAsksBody,
  addRowBody,
  addStepBody,
  askAnswer,
  askBody,
  askRowBody,
  askStepBody,
  backBody,
  lineAnswer,
  lineParams,
  notEqualView,
  portalNotEqualView,
  officeAgreedQuery,
  officeAgreedView,
  officeLinePriceBody,
  officeNotEqualQuery,
  officePricesQuery,
  ownPriceBody,
  percentAnswer,
  percentBody,
  portalAgreedQuery,
  portalAgreedView,
  portalPricesQuery,
  priceAsksQuery,
  priceAsksView,
  pricesView,
  setCellBody,
  setStepBody,
  sheetAnswer,
  stepOutQuery,
  stepParams,
  takeBackCellBody,
  takeFactoryBody,
  takenAnswer,
  undoAnswer,
  yesAnswer,
  yesUndoBody,
  askBackBody,
  yesBody,
} from '@nexus/factory-domain/pricing/contracts'

/** owr-s4-1 step 1.4: GET /pricing/agreed/asks (factory-domain pricing/contracts: the shape the web reads too). */
export const priceAsksContract = defineContract({
  querystring: priceAsksQuery,
  response: { 200: priceAsksView },
})

// ---- owr-s4-2: the office's agreed prices --------------------------------------------------------------------------------------
export const officeAgreedContract = defineContract({ querystring: officeAgreedQuery, response: { 200: officeAgreedView } })
export const setCellContract = defineContract({ body: setCellBody, response: { 200: sheetAnswer } })
export const takeBackCellContract = defineContract({ body: takeBackCellBody, response: { 200: sheetAnswer } })
export const undoAsksContract = defineContract({ body: acceptAsksBody, response: { 200: undoAnswer } })
export const addStepContract = defineContract({ body: addStepBody, response: { 200: sheetAnswer } })
export const setStepContract = defineContract({ params: stepParams, body: setStepBody, response: { 200: sheetAnswer } })
export const stepOutContract = defineContract({ params: stepParams, querystring: stepOutQuery, response: { 200: sheetAnswer } })
export const addRowContract = defineContract({ body: addRowBody, response: { 200: sheetAnswer } })
export const percentContract = defineContract({ body: percentBody, response: { 200: percentAnswer } })
export const acceptAsksContract = defineContract({ body: acceptAsksBody, response: { 200: acceptAnswer } })

// ---- owr-s4-2: the portal's agreed prices --------------------------------------------------------------------------------------
export const portalAgreedContract = defineContract({ querystring: portalAgreedQuery, response: { 200: portalAgreedView } })
export const yesContract = defineContract({ body: yesBody, response: { 200: yesAnswer } })
export const yesUndoContract = defineContract({ body: yesUndoBody, response: { 200: sheetAnswer } })
export const askBackContract = defineContract({ body: askBackBody, response: { 200: sheetAnswer } })
export const askContract = defineContract({ body: askBody, response: { 200: askAnswer } })
export const askRowContract = defineContract({ body: askRowBody, response: { 200: sheetAnswer } })
export const askStepContract = defineContract({ body: askStepBody, response: { 200: sheetAnswer } })

// ---- owr-s4-2: the two Prices reads, the ONE "not equal" count, the Prices sheet's writes --------------------------------------
export const officePricesContract = defineContract({ querystring: officePricesQuery, response: { 200: pricesView } })
export const portalPricesContract = defineContract({ querystring: portalPricesQuery, response: { 200: pricesView } })
export const officeNotEqualContract = defineContract({ querystring: officeNotEqualQuery, response: { 200: notEqualView } })
export const portalNotEqualContract = defineContract({ response: { 200: portalNotEqualView } })
export const takeFactoryContract = defineContract({ body: takeFactoryBody, response: { 200: takenAnswer } })
export const ownPriceContract = defineContract({ body: ownPriceBody, response: { 200: lineAnswer } })
export const officeLinePriceContract = defineContract({ params: lineParams, body: officeLinePriceBody, response: { 200: lineAnswer } })
export const backContract = defineContract({ params: lineParams, body: backBody, response: { 200: lineAnswer } })
