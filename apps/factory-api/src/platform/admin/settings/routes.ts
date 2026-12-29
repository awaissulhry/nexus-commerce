import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { outsideFilesContract, settingsFactsContract } from './contract'
import { manifest } from './manifest'
import { setOutsideFiles } from './outside-files'
import { readSettingsFacts } from './read'

/** Settings: GET /admin/settings (the facts of its cards, each part only for who may read it); PUT …/outside-files, the Owner's yes to files from outside. */
export default defineRoutes('admin-settings', manifest, async (app) => {
  app.get('/admin/settings', { schema: settingsFactsContract }, async (request) => readSettingsFacts(request))
  app.put('/admin/settings/outside-files', { schema: outsideFilesContract }, async (request) => setOutsideFiles(request, request.body.allowed, idempotencyKeyFrom(request)))
})
