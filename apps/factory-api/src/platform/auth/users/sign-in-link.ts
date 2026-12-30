import type { FastifyRequest } from 'fastify'
import { ConflictError, ForbiddenError, InvalidStateError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { requireContext, type OfficeContext } from '../../../core/context'
import { INVITATION_TTL_MS } from '../invitations/invitations'
import { requireFreshStepUp, requireStepUp } from '../office/account'
import { createPasswordReset, PARTNER_NO_PASSWORD } from '../office/password-reset'
import type { OfficeAuth } from '../sessions/office-auth'
import { mintToken, tokenHash } from '../sessions/secrets'
import { endSessions } from '../sessions/session-store'
import { assertEveryCustomer } from '../every-customer'
import { tellPinOf } from '../floor/workers'
import { assertOwnerActsOnOwner, assertReachesTheirRoles, assertSeesTheirMoney } from '../roles/assignments'

/**
 * owr-b-95 (no-stops S10, the Owner's answer A of 2026-12-05; sessions/mail.ts says the rule): Admin › Users › a person ›
 * "New sign-in link…" — for an ACTIVE office person who forgot the password, when "Forgot password" (mail only) cannot
 * help. users.resetPassword after a fresh two-factor code; never one's own account (Change password is for that).
 *
 * One command under the person's row lock: their earlier open links stop, and a new single-use link (a REQUESTED reset,
 * 72 hours) is made; the audit names the link's row and whether it went by hand, never the link. Then:
 *   - mail can go → the link goes by mail only (`sent`, or `not_sent` when the mailer refused it);
 *   - no mail can go → the link is in THIS answer, once (`link`), for the administrator to give by hand.
 * A repeat of the same Idempotency-Key never shows a link again (`link_given` / `already_sent`): the token was never
 * stored. Using the link sets a new password and ends every session of the person (office/password-reset.ts confirm);
 * two-factor stays.
 *
 * "New phone" (makeNewPhone, POST /auth/users/:userId/new-phone) is the same link for a person who lost the phone with the code app:
 * in the same command the old phone and the old password stop, the unused recovery codes too, and every session ends. The roles stay
 * as they are. With the link the person sets a new password; a role that asks for two-factor gives nothing until the new phone is
 * connected on that sign-in (sessions/grants.ts, as for a new person). It takes a second factor away from an account, so it always
 * asks for a fresh code, whatever the company switched off, and never works on one's own account.
 *
 * Every link, of both kinds: only where the presser's own users.resetPassword reaches the whole of every role of the person, now or from a day
 * already set (roles/assignments.ts assertReachesTheirRoles). The right itself is asked in any grant (the route's scope is the tenant): without
 * this an administrator of one company could hold a link into the account of a person of another.
 *
 * After it nothing but the link guards the account, so the link is never enough by itself:
 *   - who presses could go in with a link in their hand: so only who sees all the money the person sees, now or from a day already set, or
 *     the Owner (roles/assignments.ts assertSeesTheirMoney). The same for a link by hand to somebody who has no code app;
 *   - who reads the person's mailbox gets the link: so a mailed one asks a six-digit code too, shown ONCE to who pressed, to be told by
 *     voice. It is no part of the mail; five wrong ones end the link (office/password-reset.ts). The same for every mailed link to a person
 *     without an authenticator while mail leaves from the factory's own mailbox: its "Sent" folder keeps the link.
 * Until the person has set the new password the account waits: every further "New sign-in link…" is such a link too, and the public
 * "Forgot password" sends nothing (it would be the way round the code).
 */

export const SIGN_IN_LINK_TTL_MS = INVITATION_TTL_MS

/** Neither a password nor a second factor: what a new phone leaves of the old ones. */
export const NO_FACTORS = {
  passwordHash: null,
  mustChangePassword: false,
  totpSecretEnc: null,
  totpPendingSecretEnc: null,
  totpConfirmedAt: null,
  totpLastStep: null,
  recoveryCodeHashes: { set: [] as string[] },
  failedAttempts: 0,
  lockedUntil: null,
}

export const makeSignInLink = (auth: OfficeAuth, request: FastifyRequest, userId: string, idempotencyKey?: string) => makeLink(auth, request, userId, false, idempotencyKey)
export const makeNewPhone = (auth: OfficeAuth, request: FastifyRequest, userId: string, idempotencyKey?: string) => makeLink(auth, request, userId, true, idempotencyKey)

async function makeLink(auth: OfficeAuth, request: FastifyRequest, userId: string, newPhone: boolean, idempotencyKey?: string) {
  const context = requireContext(request) as OfficeContext
  assertEveryCustomer(request, 'users.resetPassword')
  requireStepUp(auth, request)
  if (userId === context.actorId) throw new ForbiddenError('Not for your own account: change your password or your phone in your own settings.', 'Non per il tuo accesso: cambia la password o il telefono nelle tue impostazioni.')
  const target = await request.withClient((client) => client.user.findUnique({ where: { id: userId }, select: { email: true, status: true, audience: true, passwordHash: true, totpConfirmedAt: true } }))
  if (!target) throw new NotFoundError('User not found.')
  if (target.audience !== 'OFFICE') throw new InvalidStateError(PARTNER_NO_PASSWORD)
  if (target.status !== 'ACTIVE') {
    throw new InvalidStateError(target.status === 'INVITED' ? 'This person has not joined yet: invite them again.' : `A ${target.status.toLowerCase()} person cannot sign in: no sign-in link.`, target.status === 'INVITED' ? 'Questa persona non è ancora entrata: invitala di nuovo.' : 'Questa persona non può entrare: niente link di accesso.')
  }

  const byHand = !(await auth.mailReady(context.tenantId, target.email))
  // A person who waits for the new phone still has neither a password nor a code app: any link of theirs is as open as the first.
  const open = newPhone || target.passwordHash === null
  // Minted outside the command: only its hash goes in; the command's result (a receipt stores it) never holds it.
  const token = mintToken('office-reset', context.tenantId, userId)
  const copy = !byHand && (await auth.mailLeavesCopy(context.tenantId))
  const asksCode = !byHand && (open || (copy && target.totpConfirmedAt === null))
  // By hand, a new phone, or a code on the screen: a fresh code even where the company switched the step-up off (the Owner's 12-05 A).
  if (byHand || newPhone || asksCode) requireFreshStepUp(auth, request)
  const told = asksCode ? await tellPinOf(auth)({}) : null
  const outcome = await auth.command(context, { name: newPhone ? 'users.newPhone' : 'users.signInLink', idempotencyKey, input: { userId } }, async ({ tx, now, audit }) => {
    await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${userId}::uuid FOR UPDATE`
    await assertOwnerActsOnOwner(tx, userId, context.actorId, now, 'userId') // gh-b-1
    await assertReachesTheirRoles(tx, userId, context.grants, 'users.resetPassword', now, 'userId')
    const current = await tx.user.findUnique({ where: { id: userId }, select: { status: true, passwordHash: true, totpConfirmedAt: true } })
    if (current?.status !== 'ACTIVE') throw new InvalidStateError('This person cannot sign in now: no sign-in link.', 'Questa persona adesso non può entrare: niente link di accesso.')
    if (!open && current.passwordHash === null) throw new ConflictError('Somebody gave this person a new phone a moment ago: press again.', 'Qualcuno ha appena dato un telefono nuovo a questa persona: premi di nuovo.')
    if (copy && !told && current.totpConfirmedAt === null) throw new ConflictError('This person has no authenticator any more: press again.', 'Questa persona non ha più l’app di autenticazione: premi di nuovo.')
    if (open || told || (byHand && current.totpConfirmedAt === null)) await assertSeesTheirMoney(tx, userId, context.actorId, now, 'userId')
    const stopped = await tx.passwordReset.updateMany({ where: { userId, usedAt: null }, data: { usedAt: now } })
    const created = await createPasswordReset(tx, { userId, tokenHash: tokenHash(token.value), kind: 'REQUESTED', now, ttlMs: SIGN_IN_LINK_TTL_MS, codeHash: told?.hash ?? null })
    if (newPhone) {
      const had = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { totpConfirmedAt: true } })
      await tx.user.update({ where: { id: userId }, data: { ...NO_FACTORS, version: { increment: 1 } }, select: { id: true } })
      const sessionsEnded = await endSessions(tx, { userId, now, reason: 'PASSWORD_CHANGED' })
      audit({ recordType: 'User', recordId: userId, before: { totp: had.totpConfirmedAt === null ? 'off' : 'on' }, after: { totp: 'off', password: 'none', rolesKept: true, sessionsEnded } })
    }
    audit({ recordType: 'PasswordReset', recordId: created.id, after: { userId, kind: 'REQUESTED', expiresAt: created.expiresAt, byAdministrator: true, linkGivenByHand: byHand, asksCode: told !== null, earlierLinksStopped: stopped.count } })
    return { userId, expiresAt: created.expiresAt, asksCode: told !== null }
  })
  const { expiresAt } = outcome.result
  // The code was in the first answer only: lost, another link is made.
  if (outcome.replayed) return byHand ? { userId, expiresAt, delivery: 'link_given' as const } : { userId, expiresAt, delivery: 'already_sent' as const, ...(outcome.result.asksCode ? { codeGone: true as const } : {}) }
  // The page asks the code beside the new password when the link says so (the code itself is never in it).
  const link = `${auth.link('/reset-password', token.value)}${told ? '&code=1' : ''}`
  if (byHand) return { userId, expiresAt, delivery: 'link' as const, link }
  const handed = await auth.deliver({ kind: 'password_reset', tenantId: context.tenantId, userId, to: target.email, link, expiresAt: new Date(expiresAt), sentById: context.actorId }, request.log)
  return { userId, expiresAt, delivery: handed ? ('sent' as const) : ('not_sent' as const), ...(handed && told ? { code: told.pin } : {}) }
}
