import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { askSales, askTeam, markFirst, reopenCall } from './acts'
import { askSalesContract, askTeamContract, firstContract, nowContract, reopenContract, teamsNowContract } from './contract'
import { manifest } from './manifest'
import { productionNow } from './now'
import { teamsNow } from './teams'

/** Production › Now: two reads (./now.ts, ./teams.ts) and four acts of the office (./acts.ts). Every other act of the page is its own module's command. */
export default defineRoutes('production.now', manifest, async (app) => {
  app.get('/production/now', { schema: nowContract }, async (request) => productionNow(request, request.query))
  app.get('/production/now/teams', { schema: teamsNowContract }, async (request) => teamsNow(request, request.query.siteId))
  app.post('/production/now/first', { schema: firstContract }, async (request) => markFirst(request, request.body, idempotencyKeyFrom(request)))
  app.post('/production/now/calls/:callId/reopen', { schema: reopenContract }, async (request) => reopenCall(request, request.params.callId, request.body, idempotencyKeyFrom(request)))
  app.post('/production/now/ask-team', { schema: askTeamContract }, async (request, reply) => reply.code(201).send(await askTeam(request, request.body, idempotencyKeyFrom(request))))
  app.post('/production/now/orders/:orderId/ask-sales', { schema: askSalesContract }, async (request, reply) => reply.code(201).send(await askSales(request, request.params.orderId, request.body, idempotencyKeyFrom(request))))
})
