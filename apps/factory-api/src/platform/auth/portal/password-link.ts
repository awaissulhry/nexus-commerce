import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { hashPassword } from '@nexus/factory-domain/auth/password/password'
import type { PortalAccessProblem } from '@nexus/factory-domain/auth/portal/access'
import { mayKeepSignedIn } from '@nexus/factory-domain/auth/portal/session'
import { matchesPortalToken, mintPortalToken, parsePortalToken, portalTokenHash, type PortalToken } from '@nexus/factory-domain/auth/portal/token'
import { sessionLengthsMs } from '@nexus/factory-domain/auth/sessions/lengths'
import { DomainError } from '@nexus/factory-domain/core/errors'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { FactoryClient } from '@nexus/factory-db'
import { clientAddressOf } from '../../../core/client-address'
import type { CommandTx } from '../../../core/command'
import type { ProofInput } from '../../abuse/guard'
import { assertCsrf, csrfCookieOf, newCsrfToken } from '../sessions/cookies'
import { sessionPlaceOf } from '../sessions/place'
import { securityRulesIn } from '../sessions/rules'
import { mayHavePassword, passwordContext, refuseWeakPassword, setPasswordInCommand } from './password-set'
import { portalOf, type PortalServices } from './service'
import { refusal, signedInAnswer, type SignedInAnswer, type Target } from './sign-in'
import { companyById, createPortalSession, partnerById, partyOf, partyOfCompany } from './store'
import { DoorClosed, linkDead, problemNow } from './welcome'
import { admitted } from '../token-gate'

/**
 * A new password by a link the office gave by hand (partners/password-link.ts), for a customer's person who was here before and cannot
 * get a code because no mail can go. The same page and the same rules as the first visit's link: `/p/welcome#token=pr1.…`,
 *
 *   preview   POST /portal/password/preview {token}: whose login it is and who made the link, WITHOUT using it;
 *   set       POST /portal/password/set {token, password, keep?}: ONE command — may the person come in (a no rolls back, the link stays),
 *             the link used once, the new password, every session ended, a new one here.
 * The link never opens the account as it stands: it always asks for a NEW password, so the old one stops working and the person sees in
 * their Account page who helped. A used, stopped or ended link: one 404. The token is stored as its SHA-256 only.
 */

export interface PasswordLinkBody {
  readonly token: string
  readonly proof?: ProofInput | undefined
}

export interface SetPasswordBody extends PasswordLinkBody {
  readonly password: string
  readonly keep?: boolean | undefined
}

interface Found {
  readonly token: PortalToken
  readonly target: Target
  readonly resetId: string
  readonly expiresAt: Date
}

async function linkOf(p: PortalServices, token: PortalToken, now: Date): Promise<Omit<Found, 'token'> | null> {
  const tenant = await p.auth.inPlatform((client) => client.tenant.findUnique({ where: { id: token.tenantId }, select: { status: true } }))
  if (tenant?.status !== 'ACTIVE') return null
  return p.auth.inTenant(token.tenantId, token.userId, async (client) => {
    const row = await client.passwordReset.findUnique({ where: { tokenHash: portalTokenHash(token.value) }, select: { id: true, userId: true, tokenHash: true, kind: true, usedAt: true, expiresAt: true } })
    if (!row || row.kind !== 'REQUIRED' || row.userId !== token.userId || !matchesPortalToken(token, row.tokenHash) || row.usedAt !== null || row.expiresAt.getTime() <= now.getTime()) return null
    const person = await partnerById(client, token.userId)
    const company = await companyById(client, token.scopeId)
    const party = person ? await partyOf(client, person.partyId) : null
    if (!person || !mayHavePassword(person) || person.status === 'DEACTIVATED' || person.status === 'INVITED' || !company || !party || !partyOfCompany(party, company.id)) return null
    return { target: { tenantId: token.tenantId, company, person, party }, resetId: row.id, expiresAt: row.expiresAt }
  })
}

async function foundOrDead(p: PortalServices, request: FastifyRequest, reply: FastifyReply, body: PasswordLinkBody): Promise<Found> {
  const token = admitted(request, parsePortalToken('reset', body.token), 'portal')
  await p.guard.check(request, reply, 'portal.invitation', { subject: token ? portalTokenHash(token.value) : 'malformed', proof: body.proof })
  const found = token ? await linkOf(p, token, p.auth.clock.now()) : null
  if (!found || !token) {
    await p.guard.failed(request, 'portal.invitation')
    throw linkDead()
  }
  return { ...found, token }
}

/** How long the Account page keeps saying that a link from the factory set a password. */
const HELPED_FOR_MS = 90 * 24 * 60 * 60_000

/**
 * The last password a link of the factory set, in these 90 days: who gave the link and when it was used. Read from the audit log of the
 * use itself, so a link that was only stopped is never taken for it, and the person's own later change does not wipe it out.
 */
export async function helpedChange(client: FactoryClient | CommandTx, userId: string, now: Date): Promise<{ readonly by: string; readonly at: string } | null> {
  const links = await client.passwordReset.findMany({ where: { userId, kind: 'REQUIRED', usedAt: { gte: new Date(now.getTime() - HELPED_FOR_MS) } }, select: { id: true }, orderBy: [{ usedAt: 'desc' }, { id: 'desc' }], take: 50 })
  if (links.length === 0) return null
  const used = await client.auditLog.findFirst({ where: { recordType: 'PasswordReset', recordId: { in: links.map((link) => link.id) }, action: 'portal.setPasswordByLink' }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { recordId: true, at: true } })
  const by = used ? await helperOf(client, used.recordId) : null
  return used && by ? { by, at: toUtcIso(used.at) } : null
}

/** The office person who gave a password link by hand (its audit row says who), or null. */
export async function helperOf(client: FactoryClient | CommandTx, resetId: string): Promise<string | null> {
  const row = await client.auditLog.findFirst({ where: { recordType: 'PasswordReset', recordId: resetId, action: 'partners.passwordLink' }, select: { actorId: true } })
  const person = row?.actorId ? await client.user.findUnique({ where: { id: row.actorId }, select: { displayName: true } }) : null
  return person?.displayName ?? null
}

export async function previewPasswordLink(app: FastifyInstance, request: FastifyRequest, reply: FastifyReply, body: PasswordLinkBody) {
  const p = portalOf(app)
  const { target, resetId, expiresAt } = await foundOrDead(p, request, reply, body)
  const { company, person, party } = target
  const facts = await p.auth.inTenant(target.tenantId, person.id, async (client) => ({
    problem: await problemNow(client, target, p.auth.clock.now()),
    madeBy: await helperOf(client, resetId),
    mayKeep: mayKeepSignedIn(sessionLengthsMs((await securityRulesIn(client, target.tenantId)).rules).portal),
  }))
  return {
    company: { id: company.id, code: company.code, name: company.name },
    organisation: party.name,
    person: { displayName: person.displayName, email: person.email, locale: person.locale === 'en' ? ('en' as const) : ('it' as const) },
    expiresAt: toUtcIso(expiresAt),
    ...facts,
  }
}

export async function setPasswordByLink(app: FastifyInstance, request: FastifyRequest, reply: FastifyReply, body: SetPasswordBody): Promise<SignedInAnswer> {
  const p = portalOf(app)
  assertCsrf(request)
  const { target, resetId } = await foundOrDead(p, request, reply, body)
  const { tenantId, company, person } = target
  refuseWeakPassword(body.password, passwordContext(person, target.party, company))
  const passwordHash = await hashPassword(body.password)
  const session = mintPortalToken('session', { tenantId, scopeId: person.partyId, userId: person.id })
  const csrfToken = csrfCookieOf(request) ?? newCsrfToken()
  const sessionHash = portalTokenHash(session.value)
  const { result } = await p.auth
    .command(p.auth.contextFor(request, tenantId, person.id), { name: 'portal.setPasswordByLink', input: { resetId, companyId: company.id } }, async (tools) => {
      const { tx, now, audit, emit } = tools
      const problem: PortalAccessProblem | null = await problemNow(tx, target, now)
      if (problem) throw new DoorClosed(problem)
      const { count } = await tx.passwordReset.updateMany({ where: { id: resetId, usedAt: null, expiresAt: { gt: now } }, data: { usedAt: now } })
      if (count !== 1) throw linkDead()
      audit({ recordType: 'PasswordReset', recordId: resetId, companyId: company.id, after: { usedAt: toUtcIso(now) } })
      await setPasswordInCommand(tools, { userId: person.id, companyId: company.id, passwordHash, by: 'LINK' })
      await tx.user.update({ where: { id: person.id }, data: { lastSignInAt: now }, select: { id: true } })
      const stored = await createPortalSession(tx, { tenantId, userId: person.id, partyId: person.partyId, companyId: company.id, tokenHash: sessionHash, now, ipHash: p.auth.secrets.ipHash(clientAddressOf(request)), userAgent: request.headers['user-agent'], place: sessionPlaceOf(request), keep: body.keep === true })
      audit({ action: 'portal.signIn', recordType: 'Session', recordId: stored.id, companyId: company.id, after: { userId: person.id, partyId: person.partyId, method: 'PASSWORD_LINK', kept: stored.kept, invitationAccepted: false } })
      emit({ type: 'partner_user.signed_in', subject: person.id, companyId: company.id, payload: { userId: person.id, partyId: person.partyId, firstSignIn: false } })
      return stored
    })
    .catch(async (error: unknown) => {
      if (error instanceof DoorClosed) throw await refusal(p, target, error.problem)
      if (error instanceof DomainError && error.code === 'forbidden') throw linkDead()
      throw error
    })
  return signedInAnswer(p, reply, target, session.value, csrfToken, result, true)
}
