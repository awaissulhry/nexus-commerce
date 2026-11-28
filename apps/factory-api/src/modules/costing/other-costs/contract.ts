import { defineContract } from '@nexus/factory-domain/core/contracts'
import {
  createOtherCostBody,
  otherCostParams,
  otherCostsParams,
  otherCostsQuery,
  otherCostsView,
  removeOtherCostQuery,
  updateOtherCostBody,
} from '@nexus/factory-domain/costing/other-costs/contracts'

/** owb-pd-lm7s: the Cost tab's other costs of one piece (factory-domain costing/other-costs). Every answer is the whole list. */
export const listOtherCostsContract = defineContract({ params: otherCostsParams, querystring: otherCostsQuery, response: { 200: otherCostsView } })
export const createOtherCostContract = defineContract({ params: otherCostsParams, body: createOtherCostBody, response: { 201: otherCostsView } })
export const updateOtherCostContract = defineContract({ params: otherCostParams, body: updateOtherCostBody, response: { 200: otherCostsView } })
export const removeOtherCostContract = defineContract({ params: otherCostParams, querystring: removeOtherCostQuery, response: { 200: otherCostsView } })
