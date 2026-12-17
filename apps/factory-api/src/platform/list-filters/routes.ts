import { defineRoutes } from '../../core/manifest'
import { readFilterChoices } from './choices'
import { filterChoicesContract } from './contract'
import { manifest } from './manifest'

/** N33 — GET /list-filters/:list/:field?q=&picked=  the choices of one field of a list's filter bar (./sources, one per list). */
export default defineRoutes('list-filters', manifest, async (app) => {
  app.get('/list-filters/:list/:field', { schema: filterChoicesContract }, async (request) => readFilterChoices(request, request.params.list, request.params.field, request.query))
})
