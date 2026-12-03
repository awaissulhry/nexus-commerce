import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { structureChanges } from './changes'
import {
  closeRuleContract,
  closeStructureContract,
  createRuleContract,
  createStructureContract,
  customerRulesContract,
  endOrderStructureContract,
  listRulesContract,
  listStructuresContract,
  orderRulesContract,
  orderStructureContract,
  putOrderStructureContract,
  structureChangesContract,
  structurePeopleContract,
  updateRuleContract,
  updateStructureContract,
} from './contract'
import { manifest } from './manifest'
// owr-s3-4 step 5 (G5): what a new rule does now.
import { rulePreviewContract } from './contract'
import { previewRule } from './preview'
// owr-s3-fin3 (finish audit row 21; prototype rules.js:130): the routes made on ONE product for ONE customer, read before the rules.
import { customerRoutesContract } from './contract'
import { customerRoutes } from './customer-routes'
import { endOrderStructure, orderStructure, putOrderStructure } from './order'
import { closeRule, createRule, customerRules, listRules, orderRules, updateRule } from './rules'
import { closeStructure, createStructure, listStructures, structurePeople, updateStructure } from './structures'

/** Order structures (./structures.ts), their rules (./rules.ts), their history (./changes.ts) and one order's structure (./order.ts). Each write is one command with an Idempotency-Key. */
export default defineRoutes('production.structures', manifest, async (app) => {
  app.get('/production/order-structures', { schema: listStructuresContract }, async (request) => listStructures(request))
  app.get('/production/order-structures/people', { schema: structurePeopleContract }, async (request) => structurePeople(request))
  app.get('/production/order-structures/changes', { schema: structureChangesContract }, async (request) => structureChanges(request))
  // owr-s3-fin3 (finish audit row 21; prototype rules.js:130): the page's last note — the customer routes read before the rules (reads only).
  app.get('/production/order-structures/customer-routes', { schema: customerRoutesContract }, async (request) => customerRoutes(request))
  app.post('/production/order-structures', { schema: createStructureContract }, async (request, reply) => {
    const { result, replayed } = await createStructure(request, request.body, idempotencyKeyFrom(request))
    return reply.code(replayed ? 200 : 201).send(result)
  })
  app.patch('/production/order-structures/:structureId', { schema: updateStructureContract }, async (request) => updateStructure(request, request.params.structureId, request.body, idempotencyKeyFrom(request)))
  app.post('/production/order-structures/:structureId/close', { schema: closeStructureContract }, async (request) => closeStructure(request, request.params.structureId, false, request.body, idempotencyKeyFrom(request)))
  app.post('/production/order-structures/:structureId/reopen', { schema: closeStructureContract }, async (request) => closeStructure(request, request.params.structureId, true, request.body, idempotencyKeyFrom(request)))

  app.get('/production/structure-rules', { schema: listRulesContract }, async (request) => listRules(request))
  app.post('/production/structure-rules', { schema: createRuleContract }, async (request, reply) => {
    const { result, replayed } = await createRule(request, request.body, idempotencyKeyFrom(request))
    return reply.code(replayed ? 200 : 201).send(result)
  })
  app.patch('/production/structure-rules/:ruleId', { schema: updateRuleContract }, async (request) => updateRule(request, request.params.ruleId, request.body, idempotencyKeyFrom(request)))
  app.put('/production/structure-rules/order', { schema: orderRulesContract }, async (request) => orderRules(request, request.body, idempotencyKeyFrom(request)))
  app.post('/production/structure-rules/:ruleId/close', { schema: closeRuleContract }, async (request) => closeRule(request, request.params.ruleId, false, request.body, idempotencyKeyFrom(request)))
  app.post('/production/structure-rules/:ruleId/reopen', { schema: closeRuleContract }, async (request) => closeRule(request, request.params.ruleId, true, request.body, idempotencyKeyFrom(request)))

  app.get('/production/orders/:orderId/structure', { schema: orderStructureContract }, async (request) => orderStructure(request, request.params.orderId))
  app.put('/production/orders/:orderId/structure', { schema: putOrderStructureContract }, async (request) => putOrderStructure(request, request.params.orderId, request.body, idempotencyKeyFrom(request)))
  app.delete('/production/orders/:orderId/structure', { schema: endOrderStructureContract }, async (request) => endOrderStructure(request, request.params.orderId, idempotencyKeyFrom(request)))

  app.get('/production/customers/:partyId/structure-rules', { schema: customerRulesContract }, async (request) => customerRules(request, request.params.partyId))
  // owr-s3-4 (G5, walk 122): the new-rule window's "what it does now" (reads only).
  app.get('/production/structure-rules/preview', { schema: rulePreviewContract }, async (request) => previewRule(request, request.query))
})
