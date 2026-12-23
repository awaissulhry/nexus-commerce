import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { budgetKeyOf } from '../../../core/rate-limit'
import { doorLimits } from '../sessions/door'
import { AUTH_RATE_LIMITS, type AuthRateLimit } from '../sessions/office-auth'
import { changeLocale, firstVisit, me, refresh, terms } from './account'
import { askForLink } from './ask'
import {
  askContract,
  changePasswordContract,
  codeContract,
  companyContract,
  endOthersContract,
  firstVisitContract,
  linkContract,
  linkPreviewContract,
  localeContract,
  meContract,
  passwordContract,
  passwordLinkPreviewContract,
  passwordLinkSetContract,
  profileContract,
  refreshContract,
  sessionsContract,
  signOutContract,
  startContract,
  stepUpContract,
  stepUpPasswordContract,
  stepUpStartContract,
  termsContract,
  welcomeAcceptContract,
  welcomePreviewContract,
} from './contract'
import { manifest } from './manifest'
import { changeOwnPassword, signInWithPassword, stepUpByPassword } from './password'
import { previewPasswordLink, setPasswordByLink } from './password-link'
import { changeProfile, companyData, endOtherSessions, listSessions } from './self'
import { continueLink, previewLink, signInWithCode, signOut, startSignIn } from './sign-in'
import { startStepUp, stepUp } from './step-up'
import { acceptWelcome, previewWelcome } from './welcome'

/**
 * Portal sign-in (B-W2b-159; PLT-050, PLT-066; design portal.signin; A1 §3.10):
 *
 * POST /portal/signin/start          {tenant, company?, email}: one e-mail with a 6-digit code and a link (the same answer
 *                                    for every address)
 * POST /portal/signin/code           {tenant, company?, email, code}: the code → the portal session cookie
 * POST /portal/signin/link/preview   {token}: what the link landing shows; does NOT use the link (scanner-safe)
 * POST /portal/signin/link           {token}: Continue, the one press that uses the link → the portal session cookie
 * POST /portal/invitation/preview    {token}: what the first visit's page shows; does NOT use the invitation's link
 * POST /portal/invitation/accept     {token, terms}: Start, the one press that uses it → the portal session cookie
 * POST /portal/signin/password       {tenant, company?, email, password}: a customer's person, by their own password
 * POST /portal/signin/ask            "Ask for a new link" (the same answer for every address)
 * POST /portal/password/preview      {token}: a link for a new password the office gave by hand; does NOT use it
 * POST /portal/password/set          {token, password}: the one press that uses it → the portal session cookie
 * POST /portal/sign-out              ends the portal cookie's session
 * GET  /portal/me                    the person, organisation, company, session, terms, permissions
 * POST /portal/sessions/refresh      "Stay signed in" (the idle end moves now)
 * POST /portal/me/locale             the person's own language (B-W2b-173, the portal's person menu)
 * GET  /portal/terms                 the portal terms in force, in the person's language
 * POST /portal/first-visit           name, language and the acknowledgement of the portal terms (once per version)
 * POST /portal/step-up/start         a step-up code by e-mail
 * POST /portal/step-up               the step-up code → 5 minutes for the sensitive partner acts
 * POST /portal/step-up/password      the own password instead of a code
 * POST /portal/me/password           the person's own new password (after a step-up)
 * POST /portal/me/profile            B-W2b-196 (the Account page): the person's own name and language, one command
 * GET  /portal/sessions              B-W2b-196: the person's own live portal sessions (Sign-in and sessions, SAL-066)
 * POST /portal/sessions/end-others   B-W2b-196: signs out every other session of the person
 * GET  /portal/company               B-W2b-196: what the factory holds for invoicing the organisation (read-only)
 *
 * Public routes: the abuse guard (platform/abuse: per address and network, a proof-of-work challenge after suspicious
 * traffic) and, on top, the limits of office sign-in: one e-mail from one network, and the network (sessions/door.ts).
 */
export default defineRoutes('auth-portal', manifest, async (app) => {
  const limits = app.officeAuth?.rateLimits ?? AUTH_RATE_LIMITS
  const limit = (rate: AuthRateLimit) => ({ rateLimit: { max: rate.max, timeWindow: rate.timeWindowMs } })
  // The codes of a signed-in person count for the PERSON, whatever cookie they bring: asked once the access check has read the session.
  const own = (rate: AuthRateLimit) => ({ rateLimit: { max: rate.max, timeWindow: rate.timeWindowMs, hook: 'preHandler' as const, keyGenerator: budgetKeyOf } })

  app.post('/portal/signin/start', { schema: startContract, ...doorLimits(app, 'portal start', limits.signIn) }, (request, reply) => startSignIn(app, request, reply, request.body))
  app.post('/portal/signin/code', { schema: codeContract, ...doorLimits(app, 'portal code', limits.signIn) }, (request, reply) => signInWithCode(app, request, reply, request.body))
  app.post('/portal/signin/link/preview', { schema: linkPreviewContract, config: limit(limits.tokenUse) }, (request, reply) => previewLink(app, request, reply, request.body))
  app.post('/portal/signin/link', { schema: linkContract, config: limit(limits.tokenUse) }, (request, reply) => continueLink(app, request, reply, request.body))
  app.post('/portal/invitation/preview', { schema: welcomePreviewContract, config: limit(limits.tokenUse) }, (request, reply) => previewWelcome(app, request, reply, request.body))
  app.post('/portal/invitation/accept', { schema: welcomeAcceptContract, config: limit(limits.tokenUse) }, (request, reply) => acceptWelcome(app, request, reply, request.body))
  app.post('/portal/signin/password', { schema: passwordContract, ...doorLimits(app, 'portal password', limits.signIn) }, (request, reply) => signInWithPassword(app, request, reply, request.body))
  app.post('/portal/signin/ask', { schema: askContract, ...doorLimits(app, 'portal ask', limits.signIn) }, (request, reply) => askForLink(app, request, reply, request.body))
  app.post('/portal/password/preview', { schema: passwordLinkPreviewContract, config: limit(limits.tokenUse) }, (request, reply) => previewPasswordLink(app, request, reply, request.body))
  app.post('/portal/password/set', { schema: passwordLinkSetContract, config: limit(limits.tokenUse) }, (request, reply) => setPasswordByLink(app, request, reply, request.body))
  app.post('/portal/sign-out', { schema: signOutContract }, (request, reply) => signOut(app, request, reply))

  app.get('/portal/me', { schema: meContract }, async (request) => me(app, request))
  app.post('/portal/sessions/refresh', { schema: refreshContract }, (request) => refresh(app, request))
  app.post('/portal/me/locale', { schema: localeContract }, (request) => changeLocale(app, request, request.body, idempotencyKeyFrom(request)))
  app.get('/portal/terms', { schema: termsContract }, (request) => terms(app, request, request.query))
  app.post('/portal/first-visit', { schema: firstVisitContract }, (request) => firstVisit(app, request, request.body, idempotencyKeyFrom(request)))
  app.post('/portal/step-up/start', { schema: stepUpStartContract, config: own(limits.codes) }, (request, reply) => startStepUp(app, request, reply))
  app.post('/portal/step-up', { schema: stepUpContract, config: own(limits.codes) }, (request, reply) => stepUp(app, request, reply, request.body))
  app.post('/portal/step-up/password', { schema: stepUpPasswordContract, config: own(limits.codes) }, (request, reply) => stepUpByPassword(app, request, reply, request.body))
  app.post('/portal/me/password', { schema: changePasswordContract, config: own(limits.codes) }, (request) => changeOwnPassword(app, request, request.body))
  // B-W2b-196: the Account page (self.ts).
  app.post('/portal/me/profile', { schema: profileContract }, (request) => changeProfile(app, request, request.body, idempotencyKeyFrom(request)))
  app.get('/portal/sessions', { schema: sessionsContract }, (request) => listSessions(app, request))
  app.post('/portal/sessions/end-others', { schema: endOthersContract }, (request) => endOtherSessions(app, request, idempotencyKeyFrom(request)))
  app.get('/portal/company', { schema: companyContract }, (request) => companyData(app, request))
})
