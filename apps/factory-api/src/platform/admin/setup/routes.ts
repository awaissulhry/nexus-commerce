import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { fillContract, readSetupContract } from './contract'
import { fillIn } from './fill'
import { manifest } from './manifest'
import { readSetup } from './read'

/** "Get the factory ready": GET /admin/setup (what is there and what is missing), POST /admin/setup/fill ("Fill in the usual things"). */
export default defineRoutes('admin-setup', manifest, async (app) => {
  app.get('/admin/setup', { schema: readSetupContract }, async (request) => readSetup(request))
  app.post('/admin/setup/fill', { schema: fillContract }, async (request) => fillIn(request, request.body, idempotencyKeyFrom(request)))
})
