import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { isLocked, lockUntil, UNLOCKED } from '@nexus/factory-domain/auth/lockout/lockout'
import { hashPassword, verifyPassword } from '@nexus/factory-domain/auth/password/password'
import { portalAccessProblem, type PortalAccessProblem } from '@nexus/factory-domain/auth/portal/access'
import { portalStepUpUntil } from '@nexus/factory-domain/auth/portal/session'
import { mintPortalToken, portalTokenHash } from '@nexus/factory-domain/auth/portal/token'
import { DomainError, ForbiddenError, InvalidStateError } from '@nexus/factory-domain/core/errors'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { clientAddressOf } from '../../../core/client-address'
import type { OfficeContext } from '../../../core/context'
import type { ProofInput } from '../../abuse/guard'
import { portalSignInRefused } from '../../audit/security-events/sign-in'
import { assertCsrf, csrfCookieOf, newCsrfToken } from '../sessions/cookies'
import { sessionPlaceOf } from '../sessions/place'
import { portalSessionOf } from './authenticator'
import { mayHavePassword, NO_PASSWORD_HERE, refuseWeakPassword, setPasswordInCommand } from './password-set'
import { answerFloor, portalOf, type PortalServices } from './service'
import { emailOf, refusal, signedInAnswer, subjectOf, targetOf, type SignedInAnswer, type StartBody } from './sign-in'
import { createPortalSession, partnerById, partyOf, portalOn } from './store'
import { requirePortalStepUp } from './step-up'
import { portalTermsInForce } from './terms'

/**
 * A customer's person and their own password, beside the code by e-mail (which stays for who likes it):
 *
 *   sign in     POST /portal/signin/password {tenant, company?, email, password, keep?}. One answer, after the same scrypt work and the
 *               same wait, for an unknown address, a person without a password (every supplier, workshop and adviser), a wrong
 *               password and a locked person. Five wrong ones in a row lock the person for a minute, then two, four … up to an hour
 *               (auth/lockout, as in the Office); while locked the right one opens nothing and nothing says so. Only a right
 *               password hears why the door is closed (auth/portal/access.ts).
 *   confirm     POST /portal/step-up/password: "Confirm it's you" with the password instead of a code; the same lock.
 *   change      POST /portal/me/password {password}: a new one, after "Confirm it's you"; every other session ends.
 *
 * The password itself is in no row, audit row, event, receipt, answer or log; its scrypt hash only on the person's row, which the
 * partner role cannot read. The database refuses a hash on any person but a customer's (…_portal_password_guards).
 */

export const WRONG_PASSWORD = 'The e-mail or the password is wrong. After 5 wrong tries the login waits for a minute or longer.'
/** Counts a wrong password on the person and locks them from the fifth on, in a command of its own (the request itself fails). */
async function countWrong(p: PortalServices, context: OfficeContext, action: 'portal.passwordFailed' | 'portal.passwordCheckFailed', companyId: string): Promise<void> {
  await p.auth.command(context, { name: action, input: null }, async ({ tx, now, audit }) => {
    const { failedAttempts, partyId } = await tx.user.update({ where: { id: context.actorId }, data: { failedAttempts: { increment: 1 } }, select: { failedAttempts: true, partyId: true } })
    const until = lockUntil(failedAttempts, now)
    if (until) await tx.user.update({ where: { id: context.actorId }, data: { lockedUntil: until }, select: { id: true } })
    audit({ recordType: 'User', recordId: context.actorId, companyId, after: { partyId, failedAttempts, lockedUntil: until ? toUtcIso(until) : null } })
    return null
  })
}

const SECRET_SELECT = { passwordHash: true, lockedUntil: true } as const
const passwordError = (path: string, message: string) => new DomainError('unauthenticated', message, [{ path, message }])

export interface PasswordBody extends StartBody {
  readonly password: string
  readonly keep?: boolean | undefined
  readonly proof?: ProofInput | undefined
}

export async function signInWithPassword(app: FastifyInstance, request: FastifyRequest, reply: FastifyReply, body: PasswordBody): Promise<SignedInAnswer> {
  const p = portalOf(app)
  assertCsrf(request)
  const email = emailOf(body.email)
  const subject = subjectOf(body.tenant, email)
  await p.guard.check(request, reply, 'portal.signin.password', { subject, proof: body.proof })
  const now = p.auth.clock.now()
  const target = await targetOf(p, body.tenant, body.company, email, now)
  const known = target && mayHavePassword(target.person) && target.person.status !== 'INVITED' ? target : null
  const secret = known ? await p.auth.inTenant(known.tenantId, known.person.id, (client) => client.user.findUnique({ where: { id: known.person.id }, select: SECRET_SELECT })) : null

  /** The wait starts after the scrypt work, so the rows a known person's wrong try writes are inside it. */
  const wrong = async (checkedAt: number): Promise<never> => {
    await p.guard.failed(request, 'portal.signin.password')
    await answerFloor(checkedAt, p.answerFloorMs)
    throw passwordError('password', WRONG_PASSWORD)
  }
  if (!known || !secret?.passwordHash || isLocked(secret, now)) {
    await verifyPassword(body.password, null)
    const checkedAt = Date.now()
    portalSignInRefused(p.auth, request, body.tenant, target ? { id: target.person.id, partyId: target.person.partyId } : null, !target ? 'UNKNOWN_ACCOUNT' : secret?.passwordHash ? 'LOCKED' : 'NO_PASSWORD')
    return wrong(checkedAt)
  }
  const passwordHash = secret.passwordHash
  const { tenantId, company, person } = known
  const context = p.auth.contextFor(request, tenantId, person.id)
  const check = await verifyPassword(body.password, passwordHash)
  if (!check.ok) {
    const checkedAt = Date.now()
    await countWrong(p, context, 'portal.passwordFailed', company.id)
    return wrong(checkedAt)
  }
  const rehash = check.needsRehash ? { passwordHash: await hashPassword(body.password) } : {}

  const token = mintPortalToken('session', { tenantId, scopeId: person.partyId, userId: person.id })
  const csrfToken = csrfCookieOf(request) ?? newCsrfToken()
  const sessionHash = portalTokenHash(token.value)
  const { result } = await p.auth.command(context, { name: 'portal.signIn', input: { companyId: company.id, method: 'PASSWORD' } }, async ({ tx, now: at, audit, emit }) => {
    const current = await partnerById(tx, person.id)
    const party = current ? await partyOf(tx, current.partyId) : null
    const problem: PortalAccessProblem | null =
      !current || !party
        ? 'PAUSED'
        : portalAccessProblem({ user: current, party, portalOn: await portalOn(tx, party.id), termsInForce: (await portalTermsInForce(tx, company.id)) !== null }, at)
    if (problem) {
      audit({ action: 'portal.signInCodeChecked', recordType: 'User', recordId: person.id, companyId: company.id, after: { method: 'PASSWORD', refused: problem } })
      return { problem, session: null }
    }
    // Still this password, not locked by a wrong try meanwhile.
    const { count } = await tx.user.updateMany({
      where: { id: person.id, status: 'ACTIVE', passwordHash, OR: [{ lockedUntil: null }, { lockedUntil: { lte: at } }] },
      data: { ...UNLOCKED, ...rehash, lastSignInAt: at },
    })
    if (count !== 1) throw passwordError('password', WRONG_PASSWORD)
    const session = await createPortalSession(tx, { tenantId, userId: person.id, partyId: person.partyId, companyId: company.id, tokenHash: sessionHash, now: at, ipHash: p.auth.secrets.ipHash(clientAddressOf(request)), userAgent: request.headers['user-agent'], place: sessionPlaceOf(request), keep: body.keep === true })
    audit({ action: 'portal.signIn', recordType: 'Session', recordId: session.id, companyId: company.id, after: { userId: person.id, partyId: person.partyId, method: 'PASSWORD', kept: session.kept, invitationAccepted: false } })
    emit({ type: 'partner_user.signed_in', subject: person.id, companyId: company.id, payload: { userId: person.id, partyId: person.partyId, firstSignIn: false } })
    return { problem: null, session }
  })
  if (result.problem || !result.session) throw await refusal(p, known, result.problem ?? 'PAUSED')
  return signedInAnswer(p, reply, known, token.value, csrfToken, result.session)
}

/** The signed-in person's own password again, checked against their row: a 401 in words, never a session's end. */
async function proveOwnPassword(p: PortalServices, request: FastifyRequest, password: string): Promise<void> {
  const session = portalSessionOf(request)
  const secret = await p.auth.inTenant(session.tenantId, session.userId, (client) => client.user.findUnique({ where: { id: session.userId }, select: SECRET_SELECT }))
  if (!secret?.passwordHash) throw new InvalidStateError(NO_PASSWORD_HERE)
  const now = p.auth.clock.now()
  if (isLocked(secret, now)) {
    await verifyPassword(password, null)
    throw passwordError('password/LOCKED', `Too many wrong tries. Try again after ${toUtcIso(secret.lockedUntil!)}.`)
  }
  if (!(await verifyPassword(password, secret.passwordHash)).ok) {
    await countWrong(p, p.auth.contextFor(request, session.tenantId, session.userId), 'portal.passwordCheckFailed', session.company.id)
    await p.guard.failed(request, 'portal.stepup.password')
    throw passwordError('password', 'That password is wrong.')
  }
}

export async function stepUpByPassword(app: FastifyInstance, request: FastifyRequest, reply: FastifyReply, body: { readonly password: string }) {
  const p = portalOf(app)
  const session = portalSessionOf(request)
  await p.guard.check(request, reply, 'portal.stepup.password', { subject: session.userId })
  if (session.preview) throw new ForbiddenError('This is a preview of the portal: it is read-only.')
  await proveOwnPassword(p, request, body.password)
  const { result } = await p.auth.command(p.auth.contextFor(request, session.tenantId, session.userId), { name: 'portal.stepUp', input: { sessionId: session.id } }, async ({ tx, now, audit }) => {
    const { count } = await tx.session.updateMany({ where: { id: session.id, revokedAt: null }, data: { stepUpAt: now } })
    if (count !== 1) throw new ForbiddenError('This session has ended: sign in again.')
    await tx.user.update({ where: { id: session.userId }, data: { ...UNLOCKED }, select: { id: true } })
    audit({ recordType: 'Session', recordId: session.id, companyId: session.company.id, after: { stepUpAt: toUtcIso(now), method: 'PASSWORD' } })
    return { at: toUtcIso(now) }
  })
  const at = new Date(result.at)
  return { stepUpUntil: toUtcIso(portalStepUpUntil(at, at)!) }
}

export async function changeOwnPassword(app: FastifyInstance, request: FastifyRequest, body: { readonly password: string }) {
  const p = portalOf(app)
  const session = portalSessionOf(request)
  if (session.preview || !mayHavePassword(session.person)) throw new ForbiddenError(NO_PASSWORD_HERE)
  requirePortalStepUp(app, request)
  refuseWeakPassword(body.password, { email: session.person.email, displayName: session.person.displayName })
  const passwordHash = await hashPassword(body.password)
  const { result } = await p.auth.command(p.auth.contextFor(request, session.tenantId, session.userId), { name: 'portal.changePassword', input: { sessionId: session.id } }, (tools) =>
    setPasswordInCommand(tools, { userId: session.userId, companyId: session.company.id, passwordHash, by: 'OWN', keepSessionId: session.id }),
  )
  return { changed: true as const, sessionsEnded: result.sessionsEnded }
}
