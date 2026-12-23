import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { officeAuthOf } from '../sessions/office-auth'
import { listUsersContract, newPhoneContract, openAgainContract, signInLinkContract, userChangeContract } from './contract'
import { changeUser, listUsers } from './lifecycle'
import { manifest } from './manifest'
import { openAgain } from './open-again'
import { makeNewPhone, makeSignInLink } from './sign-in-link'

/**
 * GET  /auth/users                                   the tenant's users, with status, two-factor and open invitation
 * POST /auth/users/:userId/suspend                   sessions end at once
 * POST /auth/users/:userId/reactivate
 * POST /auth/users/:userId/deactivate                credentials cleared, the row kept for history
 * POST /auth/users/:userId/require-password-reset    sessions end; the next sign-in asks for a new password
 * POST /auth/users/:userId/sign-in-link              owr-b-95: a new single-use link (72 h) — by mail, or once in the
 *                                                    answer when no mail can go (the Owner's 12-05 A, sign-in-link.ts)
 * POST /auth/users/:userId/new-phone                 the phone with the code app is lost: it and the password stop, a new
 *                                                    link, the roles stay (sign-in-link.ts)
 * POST /auth/users/:userId/open-again                a closed login, invited again with the roles of its last day (open-again.ts)
 */
export default defineRoutes('auth-users', manifest, async (app) => {
  // Paths stay literal, one call each (scripts/factory/check-route-manifest.mjs reads them).
  const auth = () => officeAuthOf(app)
  app.get('/auth/users', { schema: listUsersContract }, (request) => listUsers(auth(), request))
  app.post('/auth/users/:userId/suspend', { schema: userChangeContract }, (request) =>
    changeUser(auth(), request, request.params.userId, request.body, 'suspend'),
  )
  app.post('/auth/users/:userId/reactivate', { schema: userChangeContract }, (request) =>
    changeUser(auth(), request, request.params.userId, request.body, 'reactivate'),
  )
  app.post('/auth/users/:userId/deactivate', { schema: userChangeContract }, (request) =>
    changeUser(auth(), request, request.params.userId, request.body, 'deactivate'),
  )
  app.post('/auth/users/:userId/require-password-reset', { schema: userChangeContract }, (request) =>
    changeUser(auth(), request, request.params.userId, request.body, 'require-password-reset'),
  )
  app.post('/auth/users/:userId/sign-in-link', { schema: signInLinkContract }, (request) =>
    makeSignInLink(auth(), request, request.params.userId, idempotencyKeyFrom(request)),
  )
  app.post('/auth/users/:userId/new-phone', { schema: newPhoneContract }, (request) => makeNewPhone(auth(), request, request.params.userId, idempotencyKeyFrom(request)))
  app.post('/auth/users/:userId/open-again', { schema: openAgainContract }, (request) => openAgain(auth(), request, request.params.userId, idempotencyKeyFrom(request)))
})
