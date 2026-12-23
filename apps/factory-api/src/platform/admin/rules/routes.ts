import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { requireStepUp } from '../../auth/office/account'
import { officeAuthOf } from '../../auth/sessions/office-auth'
import { backToUsual } from './back'
import { backContract, rulesContract } from './contract'
import { manifest } from './manifest'
import { rulesOf } from './read'

/** Every rule of a company in one read (./read, ./sources). Each is changed on its own page; here one goes back to the usual answer (./back). */
export default defineRoutes('admin-rules', manifest, async (app) => {
  app.get('/admin/rules', { schema: rulesContract }, async (request) => rulesOf(request, request.query))
  app.post('/admin/rules/back', { schema: backContract }, async (request) => ({ rule: await backToUsual(request, request.body, { stepUp: () => requireStepUp(officeAuthOf(app), request), key: idempotencyKeyFrom(request) }) }))
})
