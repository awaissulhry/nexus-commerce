import { defineRoutes } from '../../../core/manifest'
import { chainBehalfContract, chainContract, chainReportContract, chainReportForContract, chainsContract, chainTakeBackContract } from './contract'
import { chainBehalfOf, chainOf, chains, reportOnChain, reportOnChainFor } from './chains'
import { manifest } from './manifest'
import { onlyForNamedPeople } from '../../quality/final/named-answer'
import { takeBackOnChainFor } from './take-back'

/** Chains (owb- order workflow, S5 fl4 step 3): the lines, one line's WIP per size × step, and "+12" (./chains.ts); owb-fl-lm16: the office's count on someone's behalf. */
export default defineRoutes('production.chains', manifest, async (app) => {
  // Need to know: a line's page is open to everybody who is signed in.
  onlyForNamedPeople(app, '/production/chains')
  app.get('/production/chains', { schema: chainsContract }, async (request) => chains(request))

  app.get('/production/chains/:lineId', { schema: chainContract }, async (request) => chainOf(request, request.params.lineId, request.query))

  app.post('/production/chains/report', { schema: chainReportContract }, async (request, reply) => {
    const answer = await reportOnChain(request, request.body)
    return reply.code(answer.replayed ? 200 : 201).send(answer)
  })

  app.get('/production/chains/:lineId/on-behalf', { schema: chainBehalfContract }, async (request) => chainBehalfOf(request, request.params.lineId))

  app.post('/production/chains/report-on-behalf', { schema: chainReportForContract }, async (request, reply) => {
    const answer = await reportOnChainFor(request, request.body)
    return reply.code(answer.replayed ? 200 : 201).send(answer)
  })

  // owr-s5-2 step 4: "−12", the office's own count taken back right after it.
  app.post('/production/chains/take-back-on-behalf', { schema: chainTakeBackContract }, async (request, reply) => {
    const answer = await takeBackOnChainFor(request, request.body)
    return reply.code(answer.replayed ? 200 : 201).send(answer)
  })
})
