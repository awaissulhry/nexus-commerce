import { cache } from 'react'
import { cookies, headers } from 'next/headers'
import type { PublicBranding } from '@nexus/factory-domain/branding/contracts'
import { PUBLIC_BRANDING_MAX_AGE_SECONDS } from '@nexus/factory-domain/branding/rules'
import { readFactoryApiUrl } from '../../lib/api-url'
import { readPublicBranding } from '../../lib/api/branding'
import { CSRF_COOKIE, createApiClient, type ApiClient } from '../../lib/api/client'
import { forwardedForOf } from '../../lib/api/forwarded'
import { isApiError } from '../../lib/api/errors'
import { fetchPortalMe, fetchTerms, type PortalMe, type PortalTerms } from './api'
import { brandingKeeper } from './branding-keeper'

/**
 * The portal's session loader for its server layout (B-W2b-173): `GET /portal/me` with the request's PORTAL cookie and the
 * CSRF cookie — and no other cookie: an office person's session never travels with a portal read, and a portal read never
 * opens an office route (the API's authenticator keeps them apart too). Once per request (React `cache`). The company's
 * branding is the frame's own read (loadPortalBranding, PR-15).
 */

/** The API's portal session cookie (apps/factory-api platform/auth/portal/cookies.ts). */
export const PORTAL_COOKIE = '__Host-factory_portal'

async function portalServerApi(): Promise<ApiClient> {
  const jar = await cookies()
  const cookie = [PORTAL_COOKIE, CSRF_COOKIE]
    .flatMap((name) => {
      const value = jar.get(name)?.value
      return value === undefined ? [] : [`${name}=${value}`]
    })
    .join('; ')
  // B-W2b-F57: the browser's address, not this web's (lib/api/forwarded.ts).
  return createApiClient({ baseUrl: readFactoryApiUrl(process.env.FACTORY_API_URL), cookie: cookie === '' ? null : cookie, forwardedFor: forwardedForOf(await headers()) })
}

export type PortalLoad =
  | { kind: 'signed_in'; me: PortalMe }
  /** No portal session, or it ended: sign in first (B-W2b-164's page), then back here. */
  | { kind: 'signed_out' }
  /** The API did not answer as it should. */
  | { kind: 'unavailable'; code: string; requestId: string | null }

export const loadPortalSession = cache(async (): Promise<PortalLoad> => {
  const api = await portalServerApi()
  let me: PortalMe
  try {
    me = await fetchPortalMe(api)
  } catch (error) {
    if (isApiError(error)) {
      if (error.kind === 'signed_out' || error.kind === 'forbidden') return { kind: 'signed_out' }
      return { kind: 'unavailable', code: error.code, requestId: error.requestId }
    }
    throw error
  }
  return { kind: 'signed_in', me }
})

/** PR-15: the companies' branding, one read each for everyone this web serves (branding-keeper.ts). */
const brandings = brandingKeeper({ maxAgeMs: PUBLIC_BRANDING_MAX_AGE_SECONDS * 1000 })

/**
 * The company's branding for the frame (B-W2b-161), asked by the frame (the layout) alone, never by a page's tab title: Next
 * renders those for every portal link it prefetches (PR-15). Kept a minute for everyone (branding-keeper.ts); a public read, so
 * it carries no cookie, only the browser's address. null: the frame draws the company's name in text and the standard colours.
 */
export async function loadPortalBranding(companyId: string): Promise<PublicBranding | null> {
  return brandings.get(companyId, async () => {
    const api = createApiClient({ baseUrl: readFactoryApiUrl(process.env.FACTORY_API_URL), forwardedFor: forwardedForOf(await headers()) })
    return readPublicBranding(api, companyId)
  })
}

/** The portal terms in force in a language (the foot's "Portal terms", opened in a new tab). */
export async function loadPortalTerms(locale: string): Promise<PortalTerms | null> {
  try {
    return await fetchTerms(await portalServerApi(), locale)
  } catch (error) {
    if (isApiError(error)) return null
    throw error
  }
}
