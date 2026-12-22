import { defineRoutes } from '../../core/manifest'
import { readFilterChoices } from './choices'
import { filterChoicesContract, portalChoicesContract } from './contract'
import { manifest } from './manifest'
import { readPortalChoices } from './portal'

/** N33 — GET /list-filters/:list/:field?q=&picked=  the choices of one field of a list's filter bar (./sources, one per list). */
export default defineRoutes('list-filters', manifest, async (app) => {
  app.get('/list-filters/:list/:field', { schema: filterChoicesContract }, async (request) => readFilterChoices(request, request.params.list, request.params.field, request.query))
  // The customer's portal: this party's own rows only (./portal.ts).
  app.get('/portal/list-filters/:list/:field', { schema: portalChoicesContract }, async (request) => readPortalChoices(app, request, request.params.list, request.params.field, request.query))
})
