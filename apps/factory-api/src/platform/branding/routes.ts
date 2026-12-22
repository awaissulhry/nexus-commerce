import { PUBLIC_BRANDING_MAX_AGE_SECONDS } from '@nexus/factory-domain/branding/rules'
import { idempotencyKeyFrom } from '../../core/command'
import { defineRoutes } from '../../core/manifest'
import { DEFAULT_REQUEST_LIMITS } from '../../core/rate-limit'
import { requireStepUp } from '../auth/office/account'
import { AUTH_RATE_LIMITS, officeAuthOf } from '../auth/sessions/office-auth'
import { announceLogo, completeLogo, getBranding, linkBranding, publicBranding, publicLogo, saveBranding } from './branding'
import { announceLogoContract, completeLogoContract, getBrandingContract, linkBrandingContract, portalSignInHeadContract, publicBrandingContract, publicLogoContract, putBrandingContract } from './contract'
import { manifest } from './manifest'
import { portalSignInHead } from './portal-head'

/**
 * Company branding (B-W2b-161; PLT-228, SAL-064; see branding.ts): the office's read and save, the logo's upload, the
 * public read and picture for the portal's sign-in page and the link pages, and a link session's sender.
 */

/** A logo on a portal or link page: up to this many a minute per address (a page draws a logo for light and one for dark). */
const LOGO_RATE = { max: 120, timeWindow: 60_000 } as const
/** A stored file never changes and the address names it: the picture may be kept for good. */
const LOGO_CACHE = 'public, max-age=31536000, immutable'

/**
 * PR-15 (the video copy's api.log, 2026-12-20: 429 after 31 reads in a minute from one address): the public branding read keeps a
 * limit of its own, the budget of a request without a session (300 a minute per address, core/rate-limit.ts), instead of linkUse's
 * 30, which is made for one-off link tokens tried from one address. It names a company by its id (not guessable), answers what any
 * sign-in page shows and costs a few small reads; a customer's office behind one address reads it together. The address ceiling
 * still counts every request. /link/branding and the sign-in head keep linkUse.
 */
export const PUBLIC_BRANDING_RATE = Object.freeze({ max: DEFAULT_REQUEST_LIMITS.anonymousMax, timeWindow: DEFAULT_REQUEST_LIMITS.timeWindowMs })
/** It changes rarely and is the same for everyone: anyone may keep it a short while (a saved change shows within it). */
export const PUBLIC_BRANDING_CACHE = `public, max-age=${PUBLIC_BRANDING_MAX_AGE_SECONDS}`

export default defineRoutes('branding', manifest, async (app) => {
  const linkUse = app.officeAuth?.rateLimits.linkUse ?? AUTH_RATE_LIMITS.linkUse
  const limited = { rateLimit: { max: linkUse.max, timeWindow: linkUse.timeWindowMs } }

  app.get('/branding', { schema: getBrandingContract }, async (request) => getBranding(request, request.query))
  app.put('/branding/:companyId', { schema: putBrandingContract }, async (request) =>
    saveBranding(request, request.params.companyId, request.body, () => requireStepUp(officeAuthOf(app), request), idempotencyKeyFrom(request)),
  )
  app.post('/branding/:companyId/logo', { schema: announceLogoContract }, async (request, reply) => reply.code(201).send(await announceLogo(request, request.params.companyId, request.body, idempotencyKeyFrom(request))))
  app.post('/branding/:companyId/logo/:fileId/complete', { schema: completeLogoContract }, async (request) => completeLogo(request, request.params.companyId, request.params.fileId, idempotencyKeyFrom(request)))

  app.get('/branding/public/:companyId', { schema: publicBrandingContract, config: { rateLimit: PUBLIC_BRANDING_RATE } }, async (request, reply) => {
    const answer = await publicBranding(request, request.params.companyId)
    void reply.header('cache-control', PUBLIC_BRANDING_CACHE)
    return answer
  })
  app.get('/branding/public/:companyId/logo/:fileId', { schema: publicLogoContract, config: { rateLimit: LOGO_RATE } }, async (request, reply) => {
    const logo = await publicLogo(request, request.params.companyId, request.params.fileId)
    return reply.type(logo.contentType).header('cache-control', LOGO_CACHE).header('x-content-type-options', 'nosniff').header('content-disposition', 'inline').send(logo.bytes)
  })

  app.get('/link/branding', { schema: linkBrandingContract, config: limited }, async (request) => linkBranding(request))

  // B-W2b-164: the portal sign-in page's head, by its address or the mailed link's company (linkUse's limit).
  app.get('/branding/portal-sign-in', { schema: portalSignInHeadContract, config: limited }, async (request) => portalSignInHead(request, request.query))
})
