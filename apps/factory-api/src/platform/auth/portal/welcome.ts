import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { portalAccessProblem, type PortalAccessProblem } from '@nexus/factory-domain/auth/portal/access'
import { hashPassword } from '@nexus/factory-domain/auth/password/password'
import { mayKeepSignedIn } from '@nexus/factory-domain/auth/portal/session'
import { sessionLengthsMs } from '@nexus/factory-domain/auth/sessions/lengths'
import { matchesPortalToken, mintPortalToken, parsePortalToken, portalTokenHash, type PortalToken } from '@nexus/factory-domain/auth/portal/token'
import { saidAlways, DomainError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { FactoryClient } from '@nexus/factory-db'
import { StaleVersionError, type CommandTx } from '../../../core/command'
import { clientAddressOf } from '../../../core/client-address'
import type { ProofInput } from '../../abuse/guard'
import { noticeTextFor } from '../../privacy/read'
import { assertCsrf, csrfCookieOf, newCsrfToken } from '../sessions/cookies'
import { sessionPlaceOf } from '../sessions/place'
import { securityRulesIn } from '../sessions/rules'
import { userStatus } from '../users/status'
import { acceptInvitationInCommand, acknowledgeTermsInCommand, termsAsShown, type TermsShown } from './accept'
import { mayHavePassword, passwordContext, refuseWeakPassword, setPasswordInCommand } from './password-set'
import { portalOf, type PortalServices } from './service'
import { refusal, signedInAnswer, type SignedInAnswer, type Target } from './sign-in'
import { companyById, createPortalSession, partnerById, partyOf, partyOfCompany, portalOn } from './store'
import { portalTermsInForce } from './terms'
import { admitted } from '../token-gate'

/**
 * The first visit by the invitation's OWN link (`/p/welcome#token=pi1.…`): the office gives it by hand (WhatsApp, a phone) or the
 * invitation's mail carries it. It is the invitation itself (Invitation.tokenHash), so it lives as long as the invitation (7 days),
 * stops with it, and is for one person.
 *
 *   preview   POST /portal/invitation/preview {token, locale?}: what the page shows — whose portal, for whom, the portal terms to
 *             read — WITHOUT using the link: a chat app or a mail filter that opens the address never burns it (the token stands in
 *             the address's fragment, which reaches no server; only the page's own script sends it, in a body);
 *   accept    POST /portal/invitation/accept {token, terms, password?, keep?}: Start, the one press that uses it. A customer's person
 *             chooses their password with it. ONE command: may the person come in
 *             now (auth/portal/access.ts)? — a no rolls everything back, so the link still works once the office put it right; the
 *             invitation accepted once (compare-and-set), the person ACTIVE with the roles it names, the yes to the terms shown, the
 *             session.
 * An unknown, used, stopped, replaced or ended link answers the same 404. Every call passes the abuse guard; accept the CSRF double
 * submit too. The token is in no row, audit row, event, receipt, answer or log: only its SHA-256 is stored.
 */

export const WELCOME_LINK_DEAD = saidAlways('This link does not work any more.', 'Questo link non funziona più.')
export const linkDead = () => new NotFoundError(WELCOME_LINK_DEAD)

export interface WelcomeBody {
  readonly token: string
  readonly locale?: 'it' | 'en' | undefined
  readonly proof?: ProofInput | undefined
}

export interface AcceptBody extends WelcomeBody {
  readonly terms: TermsShown
  /** A customer's person chooses their password here (needed from them); of anybody else it is not read. */
  readonly password?: string | undefined
  readonly keep?: boolean | undefined
}

interface Found {
  readonly target: Target
  readonly invitationId: string
  readonly expiresAt: Date
}

/** The open invitation a link names, with its person, party and company; else null (one answer for every dead link). */
async function invitationOf(p: PortalServices, token: PortalToken, now: Date): Promise<Found | null> {
  const tenant = await p.auth.inPlatform((client) => client.tenant.findUnique({ where: { id: token.tenantId }, select: { status: true } }))
  if (tenant?.status !== 'ACTIVE') return null
  return p.auth.inTenant(token.tenantId, token.userId, async (client) => {
    const row = await client.invitation.findUnique({
      where: { tokenHash: portalTokenHash(token.value) },
      select: { id: true, userId: true, partyId: true, audience: true, tokenHash: true, acceptedAt: true, revokedAt: true, expiresAt: true },
    })
    if (!row || row.audience !== 'PARTNER' || row.userId !== token.userId || !matchesPortalToken(token, row.tokenHash)) return null
    if (row.acceptedAt !== null || row.revokedAt !== null || row.expiresAt.getTime() <= now.getTime()) return null
    const person = await partnerById(client, token.userId)
    const company = await companyById(client, token.scopeId)
    const party = person ? await partyOf(client, person.partyId) : null
    if (!person || person.status !== 'INVITED' || person.partyId !== row.partyId || !company || !party || !partyOfCompany(party, company.id)) return null
    return { target: { tenantId: token.tenantId, company, person, party }, invitationId: row.id, expiresAt: row.expiresAt }
  })
}

/** Why the person may not come in now, read as the door reads it (the invitation itself is open). */
export async function problemNow(client: FactoryClient | CommandTx, target: Pick<Target, 'company' | 'person'>, now: Date): Promise<PortalAccessProblem | null> {
  const person = await partnerById(client, target.person.id)
  const party = person ? await partyOf(client, person.partyId) : null
  if (!person || !party || person.partyId !== target.person.partyId) return 'PAUSED'
  return portalAccessProblem(
    { user: person, party, portalOn: await portalOn(client, party.id), termsInForce: (await portalTermsInForce(client, target.company.id)) !== null, invitationOpen: true },
    now,
  )
}

async function foundOrDead(p: PortalServices, request: FastifyRequest, reply: FastifyReply, body: WelcomeBody): Promise<Found & { readonly token: PortalToken }> {
  const token = admitted(request, parsePortalToken('invite', body.token), 'portal')
  await p.guard.check(request, reply, 'portal.invitation', { subject: token ? portalTokenHash(token.value) : 'malformed', proof: body.proof })
  const found = token ? await invitationOf(p, token, p.auth.clock.now()) : null
  if (!found || !token) {
    await p.guard.failed(request, 'portal.invitation')
    throw linkDead()
  }
  return { ...found, token }
}

export async function previewWelcome(app: FastifyInstance, request: FastifyRequest, reply: FastifyReply, body: WelcomeBody) {
  const p = portalOf(app)
  const { target, expiresAt } = await foundOrDead(p, request, reply, body)
  const { company, person, party } = target
  const facts = await p.auth.inTenant(target.tenantId, person.id, async (client) => {
    const inForce = await portalTermsInForce(client, company.id)
    const shown = inForce ? (await noticeTextFor(client, inForce.id, body.locale ?? person.locale)).text : null
    const mayKeep = mayHavePassword(person) && mayKeepSignedIn(sessionLengthsMs((await securityRulesIn(client, target.tenantId)).rules).portal)
    return { mayKeep, problem: await problemNow(client, target, p.auth.clock.now()), terms: inForce && shown ? { noticeId: inForce.id, label: inForce.label, locale: shown.locale, body: shown.body, sha256: shown.sha256 } : null }
  })
  return {
    company: { id: company.id, code: company.code, name: company.name },
    organisation: party.name,
    person: { displayName: person.displayName, email: person.email, locale: person.locale === 'en' ? ('en' as const) : ('it' as const) },
    expiresAt: toUtcIso(expiresAt),
    /** The person chooses a password here (a customer's people); else they sign in with a code by e-mail. */
    password: mayHavePassword(person),
    mayKeep: facts.mayKeep,
    terms: facts.terms,
    problem: facts.problem ?? (facts.terms ? null : ('TERMS_NOT_PUBLISHED' as const)),
  }
}

/** The door says no: everything the command wrote rolls back, the link stays live. */
export class DoorClosed extends Error {
  constructor(readonly problem: PortalAccessProblem) {
    super(`The person may not come in: ${problem}.`)
  }
}

export async function acceptWelcome(app: FastifyInstance, request: FastifyRequest, reply: FastifyReply, body: AcceptBody): Promise<SignedInAnswer> {
  const p = portalOf(app)
  assertCsrf(request)
  const { target, invitationId, token } = await foundOrDead(p, request, reply, body)
  const { tenantId, company, person } = target
  const chooses = mayHavePassword(person)
  if (chooses) refuseWeakPassword(body.password, passwordContext(person, target.party, company))
  const passwordHash = chooses ? await hashPassword(body.password!) : null
  const session = mintPortalToken('session', { tenantId, scopeId: person.partyId, userId: person.id })
  const csrfToken = csrfCookieOf(request) ?? newCsrfToken()
  const sessionHash = portalTokenHash(session.value)
  const { result } = await p.auth
    .command(
      p.auth.contextFor(request, tenantId, person.id),
      { name: 'portal.acceptInvitation', input: { invitationId, companyId: company.id }, record: { type: 'User', id: person.id, transition: { machine: userStatus, to: 'ACTIVE' as const } } },
      async (tools) => {
        const { tx, now, audit, emit } = tools
        const problem = await problemNow(tx, target, now)
        if (problem) throw new DoorClosed(problem)
        const notice = await termsAsShown(tx, company.id, body.terms)
        const accepted = await acceptInvitationInCommand(tools, { userId: person.id, partyId: person.partyId, companyId: company.id, invitationId })
        if (passwordHash !== null) await setPasswordInCommand(tools, { userId: person.id, companyId: company.id, passwordHash, by: 'FIRST_VISIT' })
        await tx.user.update({ where: { id: person.id }, data: { lastSignInAt: now, ...(body.locale ? { locale: body.locale } : {}) }, select: { id: true } })
        const stored = await createPortalSession(tx, { tenantId, userId: person.id, partyId: person.partyId, companyId: company.id, tokenHash: sessionHash, now, ipHash: p.auth.secrets.ipHash(clientAddressOf(request)), userAgent: request.headers['user-agent'], place: sessionPlaceOf(request), keep: body.keep === true })
        await acknowledgeTermsInCommand(tools, notice, { companyId: company.id, userId: person.id, partyId: person.partyId, sessionId: stored.id, shown: body.terms })
        audit({ action: 'portal.signIn', recordType: 'Session', recordId: stored.id, companyId: company.id, after: { userId: person.id, partyId: person.partyId, method: 'INVITATION', kept: stored.kept, invitationAccepted: true, invitationId: accepted.invitationId } })
        emit({ type: 'partner_user.signed_in', subject: person.id, companyId: company.id, payload: { userId: person.id, partyId: person.partyId, firstSignIn: true } })
        return stored
      },
    )
    .catch(async (error: unknown) => {
      if (error instanceof DoorClosed) throw await refusal(p, target, error.problem)
      // Pressed twice, or stopped at this moment: the person is no longer INVITED, or the invitation no longer open.
      if (error instanceof DomainError && (error.code === 'invalid_state' || error.code === 'forbidden')) throw linkDead()
      // Both presses in the same moment: the other one changed the person first. Dead only if the link is used now; else the person was changed
      // by the office, the link still works and another press goes on.
      if (error instanceof StaleVersionError && (await invitationOf(p, token, p.auth.clock.now())) === null) throw linkDead()
      throw error
    })
  return signedInAnswer(p, reply, target, session.value, csrfToken, result, chooses)
}
