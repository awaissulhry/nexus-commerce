import { defineRoutes } from '../../../core/manifest'
import { costLogContract } from './contract'
import { costLog } from './cost-log'
import { manifest } from './manifest'

/** owr-s5-f5 (PRODUCTS row 11; prototype cost.js:84 + :88): the last five changes of a price or a rate of a style (./cost-log). */
export default defineRoutes('costing.costLog', manifest, async (app) => {
  app.get('/costing/styles/:styleId/cost-log', { schema: costLogContract }, async (request) => costLog(request, request.params.styleId))
})
