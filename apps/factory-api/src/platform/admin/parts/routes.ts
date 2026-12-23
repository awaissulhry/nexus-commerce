import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { choosePartContract, partsContract } from './contract'
import { manifest } from './manifest'
import { choosePart, partsOf } from './parts'

/** The parts of the app a company uses (./parts). */
export default defineRoutes('admin-parts', manifest, async (app) => {
  app.get('/org/companies/:companyId/parts', { schema: partsContract }, async (request) => partsOf(request, request.params.companyId))
  app.put('/org/companies/:companyId/parts/:part', { schema: choosePartContract }, async (request) => choosePart(request, request.params.companyId, request.params.part, request.body, idempotencyKeyFrom(request)))
})
