import type { FastifyReply, FastifyRequest } from 'fastify'
import { clientNetworkOf } from '../../../core/client-address'
import { ApiError } from '../../../core/errors'
import { defineRoutes } from '../../../core/manifest'
import { budgetKeyOf } from '../../../core/rate-limit'
import { AUTH_RATE_LIMITS, officeAuthOf, SIGN_IN_PEOPLE_OF_A_NETWORK, type AuthRateLimit } from '../sessions/office-auth'
import { normalizeEmail } from '../users/email'
import { changePassword, confirmTotp, confirmTotpReplace, disableTotp, me, renewRecoveryCodes, setLocale, setStartPage, startTotpReplace, startTotpSetup } from './account'
import {
  localeContract,
  meContract,
  passwordChangeContract,
  resetContract,
  resetRequestContract,
  signInContract,
  signOutContract,
  startPageContract,
  stepUpContract,
  recoveryCodesContract,
  totpConfirmContract,
  totpDisableContract,
  totpSetupContract,
} from './contract'
import { manifest } from './manifest'
import { confirmPasswordReset, requestPasswordReset } from './password-reset'
import { signIn, signOut } from './sign-in'
import { proveStepUp } from './step-up-policy'

/**
 * POST /auth/office/sign-in                 email + password (+ code) → session cookies; totp_required; or a forced reset
 * POST /auth/office/sign-out                ends the cookie's session, clears the cookies
 * POST /auth/office/password/reset-request  a reset link by email (the same answer for every address)
 * POST /auth/office/password/reset          token + new password; every session ends
 * GET  /auth/office/me                      the person, tenant, company (and the companies they may open), session,
 *                                           two-factor state and permissions
 * POST /auth/office/step-up                 a fresh TOTP code opens risky actions for 5 minutes (each try recorded, each
 *                                           code once, repeated wrong codes lock step-up: step-up-policy.ts)
 * POST /auth/office/totp/setup|confirm|disable  two-factor on this account (recovery codes shown once at confirm)
 * POST /auth/office/password                the signed-in person's new password (the current one first); other sessions end
 * POST /auth/office/locale                  the signed-in person's interface language
 * POST /auth/office/start-page              the page they begin with (null: Today)
 *
 * The routes that take a secret have their own, lower rate limit per client network (sessions/office-auth.ts); signing in counts one
 * e-mail from one network, and the network as a whole has a higher number, so that everybody of an office can come in at the same hour.
 */
export default defineRoutes('auth-office', manifest, async (app) => {
  const limits = app.officeAuth?.rateLimits ?? AUTH_RATE_LIMITS
  const limit = (rate: AuthRateLimit) => ({ rateLimit: { max: rate.max, timeWindow: rate.timeWindowMs } })
  // The codes of a signed-in person count for the PERSON, whatever cookie they bring: asked once the access check has read the session.
  const own = (rate: AuthRateLimit) => ({ rateLimit: { max: rate.max, timeWindow: rate.timeWindowMs, hook: 'preHandler' as const, keyGenerator: budgetKeyOf } })

  // Two numbers for signing in: the network as a whole (`config`, before the body is read), and one e-mail from that network. The key is
  // an HMAC: no address and no e-mail is ever a key.
  const triesOfOne = app.createRateLimit({
    max: limits.signIn.max,
    timeWindow: limits.signIn.timeWindowMs,
    keyGenerator: (request: FastifyRequest) =>
      `sign-in-of-one:${officeAuthOf(app).secrets.recoveryCodeHash(`office sign-in | ${clientNetworkOf(request)} | ${normalizeEmail((request.body as { email: string }).email)}`)}`,
  })
  const oneAtATime = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const tries = await triesOfOne(request)
    if (tries.isAllowed || !tries.isExceeded) return
    void reply.header('retry-after', tries.ttlInSeconds)
    throw new ApiError('rate_limited')
  }
  app.post(
    '/auth/office/sign-in',
    { schema: signInContract, config: limit({ ...limits.signIn, max: limits.signIn.max * SIGN_IN_PEOPLE_OF_A_NETWORK }), preHandler: oneAtATime },
    (request, reply) => signIn(officeAuthOf(app), request, reply, request.body),
  )
  app.post('/auth/office/sign-out', { schema: signOutContract }, (request, reply) => signOut(officeAuthOf(app), request, reply))
  app.post('/auth/office/password/reset-request', { schema: resetRequestContract, config: limit(limits.resetRequest) }, async (request) =>
    requestPasswordReset(officeAuthOf(app), request, request.body),
  )
  app.post('/auth/office/password/reset', { schema: resetContract, config: limit(limits.tokenUse) }, (request) =>
    confirmPasswordReset(officeAuthOf(app), request, request.body),
  )

  app.get('/auth/office/me', { schema: meContract }, (request) => me(officeAuthOf(app), request))
  app.post('/auth/office/step-up', { schema: stepUpContract, config: own(limits.codes) }, (request) => proveStepUp(officeAuthOf(app), request, request.body.code))
  app.post('/auth/office/totp/setup', { schema: totpSetupContract }, (request) => startTotpSetup(officeAuthOf(app), request))
  app.post('/auth/office/totp/confirm', { schema: totpConfirmContract, config: own(limits.codes) }, (request) =>
    confirmTotp(officeAuthOf(app), request, request.body.code),
  )
  app.post('/auth/office/totp/disable', { schema: totpDisableContract, config: own(limits.codes) }, (request) =>
    disableTotp(officeAuthOf(app), request, request.body.password),
  )
  // gh-b-5: Replace authenticator (a fresh code, then the new app's first code) and New recovery codes (a fresh code).
  app.post('/auth/office/totp/replace', { schema: totpSetupContract }, (request) => startTotpReplace(officeAuthOf(app), request))
  app.post('/auth/office/totp/replace/confirm', { schema: totpConfirmContract, config: own(limits.codes) }, (request) =>
    confirmTotpReplace(officeAuthOf(app), request, request.body.code),
  )
  app.post('/auth/office/recovery-codes', { schema: recoveryCodesContract, config: own(limits.codes) }, (request) => renewRecoveryCodes(officeAuthOf(app), request))
  app.post('/auth/office/password', { schema: passwordChangeContract, config: own(limits.codes) }, (request) =>
    changePassword(officeAuthOf(app), request, request.body),
  )
  app.post('/auth/office/locale', { schema: localeContract }, (request) => setLocale(officeAuthOf(app), request, request.body.locale))
  app.post('/auth/office/start-page', { schema: startPageContract }, (request) => setStartPage(officeAuthOf(app), request, request.body.page))
})
