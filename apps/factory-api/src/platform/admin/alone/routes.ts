import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { requireStepUp } from '../../auth/office/account'
import { officeAuthOf } from '../../auth/sessions/office-auth'
import { getAlone, setAlone } from './alone'
import { getAloneContract, setAloneContract } from './contract'
import { manifest } from './manifest'

/** GET, PUT /org/companies/:companyId/alone: a person who is alone may say yes to their own ask (./alone.ts). */
export default defineRoutes('admin-alone', manifest, async (app) => {
  app.get('/org/companies/:companyId/alone', { schema: getAloneContract }, async (request) => getAlone(request, request.params.companyId))
  app.put('/org/companies/:companyId/alone', { schema: setAloneContract }, async (request) =>
    setAlone(request, request.params.companyId, request.body.on, () => requireStepUp(officeAuthOf(app), request), idempotencyKeyFrom(request)),
  )
})
