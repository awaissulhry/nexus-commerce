import { defineRoutes } from '../../../core/manifest'
import { papersToAddContract } from './contract'
import { manifest } from './manifest'
import { papersToAdd } from './read'

/** The signed papers that are missing, for "Add the paper…" on the page that stopped for them. Read only: the upload is product/compliance's. */
export default defineRoutes('compliance.add-paper', manifest, async (app) => {
  app.get('/compliance/papers-to-add', { schema: papersToAddContract }, async (request) => papersToAdd(request, request.query))
})
