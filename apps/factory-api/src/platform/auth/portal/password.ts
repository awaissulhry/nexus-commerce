import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { isLocked, lockUntil, UNLOCKED } from '@nexus/factory-domain/auth/lockout/lockout'
import { hashPassword } from '@nexus/factory-domain/auth/password/password'
import { portalAccessProblem, type PortalAccessProblem } from '@nexus/factory-domain/auth/portal/access'
import { portalStepUpUntil } from '@nexus/factory-domain/auth/portal/session'
import { mintPortalToken, portalTokenHash } from '@nexus/factory-domain/auth/portal/token'
import { said, saidAlways, DomainError, ForbiddenError, InvalidStateError } from '@nexus/factory-domain/core/errors'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { clientAddressOf } from '../../../core/client-address'
import type { OfficeContext } from '../../../core/context'
import { verifyPassword } from '../../../core/prove'
import type { ProofInput } from '../../abuse/guard'
import { portalSignInRefused } from '../../audit/security-events/sign-in'
import { assertCsrf, csrfCookieOf, newCsrfToken } from '../sessions/cookies'
import { sessionPlaceOf } from '../sessions/place'
import { portalSessionOf, type PortalSession } from './authenticator'
import { KNOWN_TTL_MS, knownBrowserOf } from './known-browser'
import { mayHavePassword, NO_PASSWORD_HERE, passwordContext, refuseWeakPassword, setPasswordInCommand } from './password-set'
import { evenAnswer, portalOf, type PortalServices } from './service'
import { emailOf, refusal, signedInAnswer, subjectOf, targetOf, type SignedInAnswer, type StartBody } from './sign-in'
import { createPortalSession, partnerById, partyOf, portalOn, TRIES_ENDED } from './store'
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
 *               That lock is for strangers. A browser the person was in with before (known-browser.ts) has a count of its own, 5 wrong
 *               tries in an hour, and the lock others made does not stop it; past its 5, or past 20 since the last right one, it is as any
 *               other browser. So nobody who only knows an address can keep its person out, and nobody who holds a lost device tries for ever.
 *   confirm     POST /portal/step-up/password: "Confirm it's you" with the password instead of a code. Its count is the session's own
 *               (5 wrong ones in an hour): it neither reads nor feeds the lock of the sign-in. Ten in a row end the session: the person
 *               gets a mail and reads it in their Account page, and the office person who looks after them hears it by the bell.
 *   change      POST /portal/me/password {password}: a new one, after "Confirm it's you"; every other session ends.
 *
 * The password itself is in no row, audit row, event, receipt, answer or log; its scrypt hash only on the person's row, which the
 * partner role cannot read. The database refuses a hash on any person but a customer's (…_portal_password_guards).
 */

export const WRONG_PASSWORD = saidAlways('The e-mail or the password is wrong. After 5 wrong tries the login waits for a minute or longer.', 'L’e-mail o la password non è giusta. Dopo 5 tentativi sbagliati si aspetta un minuto o di più.')

/** The own count of a known browser, and of a session's "Confirm it's you": this many wrong ones in this time. */
export const OWN_TRIES = Object.freeze({ most: 5, windowMs: 60 * 60_000 })
/** So many wrong ones since the last right one, and a known browser is a stranger's; so many in an open session, and the session is over. */
export const KNOWN_RUN = 20
export const CONFIRM_RUN = 10

/** The lock fell while a right password was checked: everything rolls back, and it answers as a wrong one, with its wait. */
class LockedMeanwhile extends Error {}

/** Counts a stranger's wrong password on the person and locks them from the fifth on, in a command of its own (the request itself fails). */
async function countWrong(p: PortalServices, context: OfficeContext, companyId: string): Promise<void> {
  await p.auth.command(context, { name: 'portal.passwordFailed', input: null }, async ({ tx, now, audit }) => {
    const { failedAttempts, partyId } = await tx.user.update({ where: { id: context.actorId }, data: { failedAttempts: { increment: 1 } }, select: { failedAttempts: true, partyId: true } })
    const until = lockUntil(failedAttempts, now)
    if (until) await tx.user.update({ where: { id: context.actorId }, data: { lockedUntil: until }, select: { id: true } })
    audit({ recordType: 'User', recordId: context.actorId, companyId, after: { partyId, failedAttempts, lockedUntil: until ? toUtcIso(until) : null } })
    return null
  })
}

/** Keeps a wrong password of the person's own browser in the audit log; the lock of the sign-in is not touched. */
async function noteOwnWrong(p: PortalServices, context: OfficeContext, facts: { readonly companyId: string; readonly partyId: string; readonly tries: number }): Promise<void> {
  await p.auth.command(context, { name: 'portal.passwordFailed', input: null }, async ({ audit }) => {
    audit({ recordType: 'User', recordId: context.actorId, companyId: facts.companyId, after: { partyId: facts.partyId, failedAttempts: facts.tries, lockedUntil: null, own: true } })
    return null
  })
}

/**
 * A wrong password in an open session. The tenth in a row (counted in the audit log, since the session's last right one, however many
 * hours apart) ends the session. True: it ended.
 */
async function confirmWrong(p: PortalServices, context: OfficeContext, session: PortalSession, heldUntil: string | null): Promise<boolean> {
  const { result } = await p.auth.command(context, { name: 'portal.passwordCheckFailed', input: null }, async ({ tx, now, audit, emit }) => {
    await tx.$queryRaw`SELECT 1 FROM "Session" WHERE "id" = ${session.id}::uuid FOR UPDATE`
    const before = await tx.auditLog.count({ where: { recordType: 'User', recordId: session.userId, action: 'portal.passwordCheckFailed', at: { gte: session.stepUpAt ?? session.createdAt }, after: { path: ['sessionId'], equals: session.id } } })
    const about = { recordType: 'User', recordId: session.userId, companyId: session.company.id } as const
    audit({ ...about, after: { partyId: session.partyId, sessionId: session.id, failedAttempts: before + 1, lockedUntil: heldUntil, own: true } })
    if (before + 1 < CONFIRM_RUN) return { ended: false }
    const { count } = await tx.session.updateMany({ where: { id: session.id, revokedAt: null }, data: { revokedAt: now } })
    if (count === 1) {
      audit({ ...about, action: TRIES_ENDED, after: { sessionId: session.id, wrong: before + 1 } })
      emit({ type: 'partner_user.tries_ended', subject: session.userId, companyId: session.company.id, payload: { userId: session.userId, partyId: session.partyId } })
    }
    return { ended: count === 1 }
  })
  return result.ended
}

/** Tells the person by e-mail, when mail can go (the bell of the office and their Account page say it anyway). */
function mailTriesEnded(p: PortalServices, request: FastifyRequest, session: PortalSession): void {
  p.auth.afterAnswer(async () => {
    if (!(await p.auth.mailReady(session.tenantId))) return
    try {
      await p.mailer.deliver({ kind: 'tries_ended', tenantId: session.tenantId, companyId: session.company.id, userId: session.userId, to: session.person.email, tries: CONFIRM_RUN })
    } catch (error) {
      request.log.error({ err: error }, 'the mail about wrong passwords could not be handed to the mailer')
    }
  }, request.log)
}

const SECRET_SELECT = { passwordHash: true, lockedUntil: true } as const
const passwordError = (path: string, message: string) => new DomainError('unauthenticated', message, [{ path, message }])

export interface PasswordBody extends StartBody {
  readonly password: string
  readonly keep?: boolean | undefined
  readonly proof?: ProofInput | undefined
}

export async function signInWithPassword(app: FastifyInstance, request: FastifyRequest, reply: FastifyReply, body: PasswordBody): Promise<SignedInAnswer> {
  const startedAt = Date.now()
  const p = portalOf(app)
  assertCsrf(request)
  const email = emailOf(body.email)
  const subject = subjectOf(body.tenant, email)
  const now = p.auth.clock.now()
  const mark = knownBrowserOf(p.knownKey, request, email, now)
  // The limit of an address is the strangers' too: a known browser knocks under its own name.
  await p.guard.check(request, reply, 'portal.signin.password', { subject: mark ? `known|${mark.device}` : subject, proof: body.proof })
  const target = await targetOf(p, body.tenant, body.company, email, now)
  const known = target && mayHavePassword(target.person) && target.person.status !== 'INVITED' ? target : null
  const secret = known ? await p.auth.inTenant(known.tenantId, known.person.id, (client) => client.user.findUnique({ where: { id: known.person.id }, select: SECRET_SELECT })) : null

  const wrong = async (): Promise<never> => {
    await p.guard.failed(request, 'portal.signin.password')
    await evenAnswer(startedAt, p.answerFloorMs)
    throw passwordError('password', WRONG_PASSWORD)
  }
  // Counted before the check, so parallel tries see each other; a right one forgets the count.
  const theirs = known && mark && mark.tenantId === known.tenantId && mark.userId === known.person.id ? mark.device : null
  const tries = theirs ? (await p.guard.hit('portal.signin.password', 'known', theirs, OWN_TRIES.windowMs)).count : 0
  const run = theirs ? (await p.guard.hit('portal.signin.password', 'known-run', theirs, KNOWN_TTL_MS)).count : 0
  const own = theirs !== null && tries <= OWN_TRIES.most && run <= KNOWN_RUN
  if (!known || !secret?.passwordHash || (!own && isLocked(secret, now))) {
    await verifyPassword(body.password, null)
    portalSignInRefused(p.auth, request, body.tenant, target ? { id: target.person.id, partyId: target.person.partyId } : null, !target ? 'UNKNOWN_ACCOUNT' : secret?.passwordHash ? 'LOCKED' : 'NO_PASSWORD')
    return wrong()
  }
  const passwordHash = secret.passwordHash
  const { tenantId, company, person } = known
  const context = p.auth.contextFor(request, tenantId, person.id)
  const check = await verifyPassword(body.password, passwordHash)
  if (!check.ok) {
    await (own ? noteOwnWrong(p, context, { companyId: company.id, partyId: person.partyId, tries }) : countWrong(p, context, company.id))
    return wrong()
  }
  if (theirs) for (const count of ['known', 'known-run']) await p.guard.forget('portal.signin.password', count, theirs)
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
    // Still this password; from a browser nobody knows, not locked by a wrong try meanwhile.
    const { count } = await tx.user.updateMany({
      where: { id: person.id, status: 'ACTIVE', passwordHash, ...(own ? {} : { OR: [{ lockedUntil: null }, { lockedUntil: { lte: at } }] }) },
      data: { ...UNLOCKED, ...rehash, lastSignInAt: at },
    })
    if (count !== 1) throw new LockedMeanwhile()
    const session = await createPortalSession(tx, { tenantId, userId: person.id, partyId: person.partyId, companyId: company.id, tokenHash: sessionHash, now: at, ipHash: p.auth.secrets.ipHash(clientAddressOf(request)), userAgent: request.headers['user-agent'], place: sessionPlaceOf(request), keep: body.keep === true })
    audit({ action: 'portal.signIn', recordType: 'Session', recordId: session.id, companyId: company.id, after: { userId: person.id, partyId: person.partyId, method: 'PASSWORD', kept: session.kept, invitationAccepted: false } })
    emit({ type: 'partner_user.signed_in', subject: person.id, companyId: company.id, payload: { userId: person.id, partyId: person.partyId, firstSignIn: false } })
    return { problem: null, session }
  }).catch((error: unknown) => {
    if (error instanceof LockedMeanwhile) return wrong()
    throw error
  })
  if (result.problem || !result.session) throw await refusal(p, known, result.problem ?? 'PAUSED')
  return signedInAnswer(p, reply, known, token.value, csrfToken, result.session)
}

/** The signed-in person's own password again, checked against their row: a 401 in words; the tenth wrong one in a row ends the session. */
async function proveOwnPassword(p: PortalServices, request: FastifyRequest, password: string): Promise<void> {
  const session = portalSessionOf(request)
  const secret = await p.auth.inTenant(session.tenantId, session.userId, (client) => client.user.findUnique({ where: { id: session.userId }, select: SECRET_SELECT }))
  if (!secret?.passwordHash) throw new InvalidStateError(NO_PASSWORD_HERE)
  const { count, resetInMs } = await p.guard.hit('portal.stepup.password', 'session', session.id, OWN_TRIES.windowMs)
  const heldUntil = toUtcIso(new Date(p.auth.clock.now().getTime() + resetInMs))
  if (count > OWN_TRIES.most) throw passwordError('password/LOCKED', said(`Too many wrong tries. Try again after ${heldUntil}.`, 'Troppi tentativi sbagliati. Riprovate più tardi.'))
  if (!(await verifyPassword(password, secret.passwordHash)).ok) {
    const ended = await confirmWrong(p, p.auth.contextFor(request, session.tenantId, session.userId), session, count === OWN_TRIES.most ? heldUntil : null)
    await p.guard.failed(request, 'portal.stepup.password')
    if (ended) {
      mailTriesEnded(p, request, session)
      throw passwordError('password/ENDED', said('Too many wrong passwords: this device is signed out. Sign in again.', 'Troppe password sbagliate: su questo dispositivo siete usciti. Entrate di nuovo.'))
    }
    throw passwordError('password', said('That password is wrong.', 'Questa password è sbagliata.'))
  }
  await p.guard.forget('portal.stepup.password', 'session', session.id)
}

export async function stepUpByPassword(app: FastifyInstance, request: FastifyRequest, reply: FastifyReply, body: { readonly password: string }) {
  const p = portalOf(app)
  const session = portalSessionOf(request)
  await p.guard.check(request, reply, 'portal.stepup.password', { subject: session.userId })
  if (session.preview) throw new ForbiddenError('This is a preview of the portal: it is read-only.', 'Questa è solo un’anteprima del portale: qui non si cambia niente.')
  await proveOwnPassword(p, request, body.password)
  const { result } = await p.auth.command(p.auth.contextFor(request, session.tenantId, session.userId), { name: 'portal.stepUp', input: { sessionId: session.id } }, async ({ tx, now, audit }) => {
    const { count } = await tx.session.updateMany({ where: { id: session.id, revokedAt: null }, data: { stepUpAt: now } })
    if (count !== 1) throw new ForbiddenError('This session has ended: sign in again.', 'Questo accesso è finito: accedete di nuovo.')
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
  refuseWeakPassword(body.password, passwordContext(session.person, session.party, session.company))
  const passwordHash = await hashPassword(body.password)
  const { result } = await p.auth.command(p.auth.contextFor(request, session.tenantId, session.userId), { name: 'portal.changePassword', input: { sessionId: session.id } }, (tools) =>
    setPasswordInCommand(tools, { userId: session.userId, companyId: session.company.id, passwordHash, by: 'OWN', keepSessionId: session.id }),
  )
  return { changed: true as const, sessionsEnded: result.sessionsEnded }
}
