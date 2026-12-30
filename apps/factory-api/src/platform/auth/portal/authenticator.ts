import type { FastifyRequest } from 'fastify'
import type { FactoryClient, FactoryDatabase } from '@nexus/factory-db'
import { partnerGrants, portalAccessProblem } from '@nexus/factory-domain/auth/portal/access'
import { isKept, PORTAL_SESSION, portalIdleExpiryAt, portalLengthsOf } from '@nexus/factory-domain/auth/portal/session'
import { isLiveAt, liveUntil, sessionLengthsMs } from '@nexus/factory-domain/auth/sessions/lengths'
import { matchesPortalToken, parsePortalToken, portalTokenHash, type PortalToken } from '@nexus/factory-domain/auth/portal/token'
import { ForbiddenError, UnauthenticatedError } from '@nexus/factory-domain/core/errors'
import { withContextClient, type Authenticator, type RequestContext, type SessionContext } from '../../../core/context'
import type { RouteManifestEntry } from '../../../core/manifest'
import type { Clock } from '../../../core/time'
import { isFloorRequest } from '../floor/authenticator'
import { assertCsrf, isUnsafeMethod, sessionCookieOf } from '../sessions/cookies'
import { securityRulesIn } from '../sessions/rules'
import { portalCookieOf, renewPortalCookie } from './cookies'
// B-W2b-162: an office preview reads what the party's people could read (no write, no money).
import { previewGrants } from '../partners/preview-grants'
import { companyById, partnerById, partnerRoles, partyOf, portalOn, termsState, type PortalCompany, type TermsState } from './store'
import { admitted, wasRight } from '../token-gate'

/**
 * The partner authenticator (B-W2b-159; A1 §3.2 step 1, §3.10; design portal.frame). For a request to a partner route
 * that carries the `__Host-factory_portal` cookie (sessions/office-auth.ts chains it, `withPortalSessions`):
 *
 *   1. the token names the tenant, the party and the person (auth/portal/token.ts); the session is read by the token's
 *      hash in THAT party's partner scope (factory_partner_runtime, the party's row-level-security wall): a cookie that
 *      names another party or tenant finds nothing; the stored hash is compared in constant time;
 *   2. it must be a live PARTNER session of that party and person: not revoked, before its idle end (30 minutes) and its
 *      absolute end (12 hours; a customer's kept session: 30 days for both);
 *   3. in the tenant's office scope: the person is still a partner person of that party who may use the portal now —
 *      ACTIVE, before their end of access, the organisation neither blocked nor archived, its portal switched on, the
 *      company's portal terms in force (auth/portal/access.ts); an office preview (B-W2b-162's rows: previewOfPartyId)
 *      instead needs its office person ACTIVE; and the tenant ACTIVE (platform scope);
 *   4. an unsafe method passes the CSRF double submit; an office preview is read-only (403), but for the idle refresh and the
 *      read POSTs (PREVIEW_UNSAFE_ALLOWED);
 *   5. the idle end slides forward (at most once a minute, never past the absolute end; office scope: the partner role
 *      only reads Session): bookkeeping, not audited;
 *   6. the context: audience partner, the tenant, the person, the party, and the grants of the person's live PARTNER
 *      roles over the session's company and party, price at most — none until the person acknowledged the portal terms
 *      in force (the first visit); an office preview holds the reads its party's people could do, no money (B-W2b-162).
 * Anything else: no session (401). The person's status, organisation and portal are read on every request, so a
 * suspension, a block, an end of access or the portal switched off stops a session at its next request.
 */

/** What the portal routes need to know about the request's portal session, beyond the context. */
export interface PortalSession {
  readonly id: string
  readonly tenantId: string
  readonly userId: string
  readonly partyId: string
  readonly company: PortalCompany
  readonly createdAt: Date
  readonly idleExpiresAt: Date
  readonly absoluteExpiresAt: Date
  /** B-W2b-404 (PLT-068): the tenant's portal idle time now (SecuritySettings; 30 minutes at most); a kept session's 30 days. */
  readonly idleMs: number
  /** "Keep me signed in" on this device. */
  readonly kept: boolean
  readonly stepUpAt: Date | null
  /** An office person previewing the party's portal (read-only; B-W2b-162). */
  readonly preview: boolean
  readonly person: {
    readonly email: string
    readonly displayName: string
    readonly locale: string
    readonly partnerKind: string | null
    readonly accessUntil: Date | null
    /** When their password was set; null: none (they sign in with a code or a link). */
    readonly passwordChangedAt: Date | null
  }
  readonly party: { readonly id: string; readonly name: string }
  /** The company's portal terms in force and whether the person acknowledged them; null: none in force (preview: null). */
  readonly terms: TermsState | null
}

const sessions = new WeakMap<FastifyRequest, PortalSession>()

/** The portal session the authenticator found for this request (routes with the partner audience). */
export function portalSessionOf(request: FastifyRequest): PortalSession {
  const session = sessions.get(request)
  if (!session) throw new UnauthenticatedError()
  return session
}

/**
 * The routes a preview may still call with an unsafe method: the idle refresh (bookkeeping) and the read POSTs (PR-27). A read
 * POST writes no record and no audit row (its presigns leave only the gateway's call-ledger row, as a GET's picture does) and
 * reads in the session's party scope only: the small pictures of the party's own orders, of its own returns, and of the chats
 * it may read. Anything that writes, or opens a file with an audit row (download, open, zip), stays refused.
 */
const PREVIEW_UNSAFE_ALLOWED = new Set(['/portal/sessions/refresh', '/portal/sales-orders/pictures', '/portal/returns/pictures', '/portal/chat/thumbnails'])

const SESSION_SELECT = {
  id: true,
  userId: true,
  tokenHash: true,
  companyId: true,
  createdAt: true,
  lastSeenAt: true,
  idleExpiresAt: true,
  absoluteExpiresAt: true,
  stepUpAt: true,
  revokedAt: true,
  audience: true,
  partyId: true,
  previewOfPartyId: true,
  previewById: true,
} as const

export function portalAuthenticator(core: { readonly database: FactoryDatabase; readonly clock: Clock }): Authenticator {
  return async (request): Promise<SessionContext | null> => {
    const token: PortalToken | null = admitted(request, parsePortalToken('session', portalCookieOf(request)), 'portal')
    if (!token) return null
    const now = core.clock.now()
    const partner = { audience: 'partner', tenantId: token.tenantId, actorId: token.userId, partyId: token.scopeId } as const
    const row = await core.database.withScope(partner, (client) => client.session.findUnique({ where: { tokenHash: tokenHashOf(token) }, select: SESSION_SELECT }))
    if (
      !row ||
      !matchesPortalToken(token, row.tokenHash) ||
      row.audience !== 'PARTNER' ||
      row.partyId !== token.scopeId ||
      row.userId !== token.userId ||
      row.companyId === null ||
      row.revokedAt !== null ||
      row.idleExpiresAt.getTime() <= now.getTime() ||
      row.absoluteExpiresAt.getTime() <= now.getTime()
    ) {
      return null
    }
    const companyId = row.companyId
    const preview = row.previewOfPartyId !== null
    const tenant = await core.database.withScope({ audience: 'platform' }, (client) => client.tenant.findUnique({ where: { id: token.tenantId }, select: { status: true } }))
    if (tenant?.status !== 'ACTIVE') return null

    const office = { audience: 'office', tenantId: token.tenantId, actorId: token.userId } as const
    const found = await core.database.withScope(office, async (client) => {
      // B-W2b-404 (PLT-068): the tenant's portal lengths now; a shorter one ends an open session at its next request.
      // A kept session ("keep me signed in") has 30 days of its own while the tenant did not shorten its portal sessions.
      const lengths = portalLengthsOf(row, sessionLengthsMs((await securityRulesIn(client, token.tenantId)).rules).portal)
      const ends = liveUntil(row, lengths)
      if (!isLiveAt(ends, now)) return null
      const company = await companyById(client, companyId)
      const party = await partyOf(client, token.scopeId)
      if (!company || !party) return null
      if (preview) {
        const viewer = await client.user.findUnique({ where: { id: token.userId }, select: { email: true, displayName: true, locale: true, status: true, audience: true } })
        if (!viewer || viewer.audience !== 'OFFICE' || viewer.status !== 'ACTIVE' || row.previewById !== token.userId) return null
        return { company, party, person: { ...viewer, partnerKind: null, accessUntil: null, passwordChangedAt: null }, terms: null, roles: [], previewGrants: await previewGrants(client, { tenantId: token.tenantId, companyId, partyId: party.id }, { userId: token.userId, now }), ends, lengths }
      }
      const person = await partnerById(client, token.userId)
      if (!person || person.partyId !== token.scopeId) return null
      const terms = await termsState(client, companyId, person.id)
      const problem = portalAccessProblem({ user: person, party, portalOn: await portalOn(client, party.id), termsInForce: terms !== null }, now)
      if (problem !== null) return null
      return { company, party, person, terms, roles: await partnerRoles(client, person.id, now), previewGrants: [], ends, lengths }
    })
    if (!found) return null
    wasRight(request, token, 'portal', (reply) => renewPortalCookie(reply, token.value, found.ends.absoluteExpiresAt.getTime() - now.getTime()))

    if (isUnsafeMethod(request.method)) {
      assertCsrf(request)
      if (preview && !PREVIEW_UNSAFE_ALLOWED.has(request.routeOptions.url ?? '')) throw new ForbiddenError('This is a preview of the portal: it is read-only.', 'Questa è solo un’anteprima del portale: qui non si cambia niente.')
    }

    let idleExpiresAt = found.ends.idleExpiresAt
    if (now.getTime() - row.lastSeenAt.getTime() >= PORTAL_SESSION.slideEveryMs) {
      idleExpiresAt = portalIdleExpiryAt(now, found.ends.absoluteExpiresAt, found.lengths.idleMs)
      await core.database.withScope(office, (client) => client.session.updateMany({ where: { id: row.id, revokedAt: null }, data: { lastSeenAt: now, idleExpiresAt } }))
    }

    sessions.set(request, {
      id: row.id,
      tenantId: token.tenantId,
      userId: token.userId,
      partyId: token.scopeId,
      company: found.company,
      createdAt: row.createdAt,
      idleExpiresAt,
      absoluteExpiresAt: found.ends.absoluteExpiresAt,
      idleMs: found.lengths.idleMs,
      kept: isKept(row),
      stepUpAt: row.stepUpAt,
      preview,
      person: {
        email: found.person.email,
        displayName: found.person.displayName,
        locale: found.person.locale,
        partnerKind: found.person.partnerKind,
        accessUntil: found.person.accessUntil,
        passwordChangedAt: found.person.passwordChangedAt,
      },
      party: { id: found.party.id, name: found.party.name },
      terms: found.terms,
    })
    return {
      audience: 'partner',
      tenantId: token.tenantId,
      actorId: token.userId,
      partyId: token.scopeId,
      grants: preview ? found.previewGrants : partnerGrants(found.roles, { companyId, partyId: token.scopeId }, { termsAcknowledged: found.terms?.acknowledged === true, preview }),
    }
  }
}

const tokenHashOf = (token: PortalToken): string => portalTokenHash(token.value)

/**
 * A portal person's own act that the server finishes for them a moment later, when their page may be closed (threads/chat/waiting.ts: a message in its ten
 * seconds): the request it would have been, for the services that ask one — the same person, party, company and language, with their roles and every access
 * rule of the portal as they are NOW. Null: they may not use this portal any more, so nothing is done in their name. Never a session: no cookie, no
 * token, no route is reached with it.
 */
export async function portalPersonNow(database: FactoryDatabase, who: { readonly tenantId: string; readonly userId: string; readonly partyId: string; readonly companyId: string }, now: Date, requestId: string): Promise<FastifyRequest | null> {
  const office = { audience: 'office', tenantId: who.tenantId, actorId: who.userId } as const
  const found = await database.withScope(office, async (client) => {
    const company = await companyById(client, who.companyId)
    const party = await partyOf(client, who.partyId)
    const person = await partnerById(client, who.userId)
    if (!company || !party || !person || person.partyId !== who.partyId) return null
    const terms = await termsState(client, who.companyId, person.id)
    if (portalAccessProblem({ user: person, party, portalOn: await portalOn(client, party.id), termsInForce: terms !== null }, now) !== null) return null
    return { company, party, person, terms, roles: await partnerRoles(client, person.id, now) }
  })
  if (!found) return null
  const context: SessionContext & { readonly requestId: string } = {
    audience: 'partner',
    tenantId: who.tenantId,
    actorId: who.userId,
    partyId: who.partyId,
    grants: partnerGrants(found.roles, { companyId: who.companyId, partyId: who.partyId }, { termsAcknowledged: found.terms?.acknowledged === true, preview: false }),
    requestId,
  }
  const request = {
    id: requestId,
    factoryContext: context,
    // As the app's own (core/app.ts): in the scope of the context it carries, so a view of it (the tenant's system) reads in its own.
    withClient<T>(this: { readonly factoryContext: RequestContext }, work: (client: FactoryClient) => Promise<T>): Promise<T> {
      return withContextClient(database, this.factoryContext, work)
    },
    server: { officeAuth: { inTenant: <T>(tenantId: string, actorId: string, work: (client: FactoryClient) => Promise<T>) => database.withScope({ audience: 'office', tenantId, actorId }, work) } },
  } as unknown as FastifyRequest
  sessions.set(request, {
    id: requestId,
    tenantId: who.tenantId,
    userId: who.userId,
    partyId: who.partyId,
    company: found.company,
    createdAt: now,
    idleExpiresAt: now,
    absoluteExpiresAt: now,
    idleMs: 0,
    kept: false,
    stepUpAt: null,
    preview: false,
    person: { email: found.person.email, displayName: found.person.displayName, locale: found.person.locale, partnerKind: found.person.partnerKind, accessUntil: found.person.accessUntil, passwordChangedAt: found.person.passwordChangedAt },
    party: { id: found.party.id, name: found.party.name },
    terms: found.terms,
  })
  return request
}

/**
 * The request goes to the portal authenticator: a route of partner sessions only (no office or floor audience) reads
 * the portal cookie or nothing; a route shared with office or floor sessions (files, threads) reads it only when it is
 * the request's one session cookie, so an office browser and a floor tablet keep their own sessions there.
 */
export function portalRequest(request: FastifyRequest): boolean {
  const entry = (request.routeOptions?.config as { manifest?: RouteManifestEntry } | undefined)?.manifest
  if (!entry || entry.audiences === 'public') return false
  const audiences = entry.audiences as readonly string[]
  if (!audiences.includes('partner')) return false
  if (!audiences.includes('office') && !audiences.includes('floor')) return true
  return portalCookieOf(request) !== null && sessionCookieOf(request) === null && !isFloorRequest(request)
}

/**
 * The app's authenticator with portal sessions (sessions/office-auth.ts): a request to a partner route is a portal
 * session or nothing (no office fallback: an office cookie never opens a partner route, a portal cookie never an office
 * route); any other request goes to `next` (the floor and office cookies).
 */
export function withPortalSessions(portal: Authenticator, next: Authenticator): Authenticator {
  return (request) => (portalRequest(request) ? portal(request) : next(request))
}
