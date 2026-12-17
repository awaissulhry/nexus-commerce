import { defineRoutes } from '../../../core/manifest'
import { historyContract } from './contract'
import { manifest } from './manifest'
import { readHistory } from './read'

/** Production › Who had what (S5 N26): the history of who had which basket (./read.ts). A read: no command. */
export default defineRoutes('production.history', manifest, async (app) => {
  app.get('/production/history', { schema: historyContract }, async (request) => readHistory(request, request.query))
})
