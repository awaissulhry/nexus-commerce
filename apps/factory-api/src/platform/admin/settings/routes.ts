import { defineRoutes } from '../../../core/manifest'
import { settingsFactsContract } from './contract'
import { manifest } from './manifest'
import { readSettingsFacts } from './read'

/** Settings: GET /admin/settings (the facts of its cards, each part only for who may read it). */
export default defineRoutes('admin-settings', manifest, async (app) => {
  app.get('/admin/settings', { schema: settingsFactsContract }, async (request) => readSettingsFacts(request))
})
