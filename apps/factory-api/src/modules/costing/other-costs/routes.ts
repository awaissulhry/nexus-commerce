import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { createOtherCostContract, listOtherCostsContract, removeOtherCostContract, updateOtherCostContract } from './contract'
import { manifest } from './manifest'
import { addOtherCost, changeOtherCost, listOtherCosts, removeOtherCost } from './other-costs'

/**
 * owb-pd-lm7s (S4 look match; design cost.js otherOf, walk 101): a style's other costs of one piece per company — read, added,
 * changed, taken out; each answer the whole list. The live components count them (../sheet-components/store loadComponentFacts).
 */
export default defineRoutes('costing.otherCosts', manifest, async (app) => {
  app.get('/costing/styles/:styleId/other-costs', { schema: listOtherCostsContract }, async (request) => listOtherCosts(request, request.params.styleId, request.query))
  app.post('/costing/styles/:styleId/other-costs', { schema: createOtherCostContract }, async (request, reply) => reply.code(201).send(await addOtherCost(request, request.params.styleId, request.body, idempotencyKeyFrom(request))))
  app.patch('/costing/styles/:styleId/other-costs/:costId', { schema: updateOtherCostContract }, async (request) => changeOtherCost(request, request.params.styleId, request.params.costId, request.body, idempotencyKeyFrom(request)))
  app.delete('/costing/styles/:styleId/other-costs/:costId', { schema: removeOtherCostContract }, async (request) => removeOtherCost(request, request.params.styleId, request.params.costId, request.query.version, idempotencyKeyFrom(request)))
})
