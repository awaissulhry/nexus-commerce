import { defineRoutes } from '../../../core/manifest'
import { rulesContract } from './contract'
import { manifest } from './manifest'
import { rulesOf } from './read'

/** Every rule of a company in one read (./read, ./sources). Each is changed on its own page, with that page's own command. */
export default defineRoutes('admin-rules', manifest, async (app) => {
  app.get('/admin/rules', { schema: rulesContract }, async (request) => rulesOf(request, request.query))
})
