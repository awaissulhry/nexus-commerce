import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { openCompanyAgain, putCompanyAway } from './away'
import { companyStartContract, newCompanyContract, newCompanyFactsContract, openAgainContract, putAwayContract } from './contract'
import { makeCompany, newCompanyFacts } from './make'
import { manifest } from './manifest'
import { companyStartOf } from './read'

/** A company from one window: what the app works out, the press, what is still missing, and the way back (./make, ./read, ./away). */
export default defineRoutes('admin-new-company', manifest, async (app) => {
  app.get('/org/new-company', { schema: newCompanyFactsContract }, async (request) => newCompanyFacts(request))
  app.post('/org/new-company', { schema: newCompanyContract }, async (request, reply) => reply.code(201).send(await makeCompany(request, request.body, idempotencyKeyFrom(request))))
  app.get('/org/companies/:companyId/start', { schema: companyStartContract }, async (request) => companyStartOf(request, request.params.companyId))
  app.post('/org/companies/:companyId/put-away', { schema: putAwayContract }, async (request) => putCompanyAway(request, request.params.companyId, request.body, idempotencyKeyFrom(request)))
  app.post('/org/companies/:companyId/open-again', { schema: openAgainContract }, async (request) => openCompanyAgain(request, request.params.companyId, request.body, idempotencyKeyFrom(request)))
})
