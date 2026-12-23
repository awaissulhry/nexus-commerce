import { createHash } from 'node:crypto'
import { cache } from 'react'
import { cookies, headers } from 'next/headers'
import type { PublicBranding } from '@nexus/factory-domain/branding/contracts'
import { PUBLIC_BRANDING_MAX_AGE_SECONDS } from '@nexus/factory-domain/branding/rules'
import { readFactoryApiUrl } from '../../lib/api-url'
import { readPublicBranding } from '../../lib/api/branding'
import { CSRF_COOKIE, createApiClient, type ApiClient } from '../../lib/api/client'
import { forwardedForOf } from '../../lib/api/forwarded'
import { isApiError } from '../../lib/api/errors'
import type { Locale } from '../../lib/i18n/locales'
import { fetchPortalMe, fetchTerms, type PortalMe, type PortalTerms } from './api'
import { brandingKeeper } from './branding-keeper'
import { kindsOf, localeOfPerson } from './model'
import type { PortalKind } from './nav/portal-nav'
import { titleKeeper } from './title-keeper'

/**
 * The portal's session loader for its server layout (B-W2b-173): `GET /portal/me` with the request's PORTAL cookie and the
 * CSRF cookie — and no other cookie: an office person's session never travels with a portal read, and a portal read never
 * opens an office route (the API's authenticator keeps them apart too). Once per request (React `cache`). The company's
 * branding is the frame's own read (loadPortalBranding, PR-15).
 */

/** The API's portal session cookie (apps/factory-api platform/auth/portal/cookies.ts). */
export const PORTAL_COOKIE = '__Host-factory_portal'

/** The portal's own server client (the PORTAL cookie and the CSRF cookie only): also the box page's read (app/box). */
export async function portalServerApi(): Promise<ApiClient> {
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

/** What a portal page's tab title needs of the person (page-title.ts): their language and the kinds they read as. */
export interface PortalTitleFacts {
  readonly locale: Locale
  readonly kinds: readonly PortalKind[]
  readonly permissions: readonly string[]
}

/**
 * PR-21: how long a tab title may use a session read (title-keeper.ts). A session the office ends shows the person's page names in
 * a title for at most this long; the frame refuses it in its next real render, whenever that is.
 */
export const TITLE_FACTS_MAX_AGE_MS = 5_000
const titleFacts = titleKeeper<PortalTitleFacts>({ maxAgeMs: TITLE_FACTS_MAX_AGE_MS })

/** The title keeper's key: a SHA-256 hash of the portal session cookie, never the cookie. No cookie: no session, no key. */
async function titleKeyOf(): Promise<string | null> {
  const session = (await cookies()).get(PORTAL_COOKIE)?.value
  return session ? createHash('sha256').update(session).digest('base64url') : null
}

const titleFactsOf = (me: PortalMe): PortalTitleFacts => ({ locale: localeOfPerson(me.user.locale), kinds: kindsOf(me), permissions: me.permissions })

/** The session, read in every real render of the frame and of a page that asks (once per request: React `cache`). */
export const loadPortalSession = cache(async (): Promise<PortalLoad> => {
  const api = await portalServerApi()
  const key = await titleKeyOf()
  let me: PortalMe
  try {
    me = await fetchPortalMe(api)
  } catch (error) {
    if (isApiError(error)) {
      if (error.kind === 'signed_out' || error.kind === 'forbidden') {
        // PR-21: the titles stop with the session.
        if (key !== null) titleFacts.drop(key)
        return { kind: 'signed_out' }
      }
      return { kind: 'unavailable', code: error.code, requestId: error.requestId }
    }
    throw error
  }
  // PR-21: a real render's fresh read also names the links Next prefetches next.
  if (key !== null) titleFacts.put(key, titleFactsOf(me))
  return { kind: 'signed_in', me }
})

/**
 * PR-21: the facts of a portal page's tab title (page-title.ts), never a session check. Next renders a page's title for every portal
 * link in view when it prefetches it (PR-15): kept for this session up to TITLE_FACTS_MAX_AGE_MS (title-keeper.ts), else this
 * request's own session read. No portal cookie: nobody is signed in, nothing to read. null: nobody signed in (the request's
 * language), or the API did not answer as it should.
 */
export const loadPortalTitleFacts = cache(async (): Promise<PortalTitleFacts | null> => {
  const key = await titleKeyOf()
  if (key === null) return null
  return titleFacts.get(key, async () => {
    const load = await loadPortalSession()
    return load.kind === 'signed_in' ? titleFactsOf(load.me) : null
  })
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
