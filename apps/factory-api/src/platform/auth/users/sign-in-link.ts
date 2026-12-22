import type { FastifyRequest } from 'fastify'
import { ForbiddenError, InvalidStateError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { requireContext, type OfficeContext } from '../../../core/context'
import { INVITATION_TTL_MS } from '../invitations/invitations'
import { requireFreshStepUp, requireStepUp } from '../office/account'
import { createPasswordReset, PARTNER_NO_PASSWORD } from '../office/password-reset'
import type { OfficeAuth } from '../sessions/office-auth'
import { mintToken, tokenHash } from '../sessions/secrets'
import { assertEveryCustomer } from '../every-customer'
import { assertOwnerActsOnOwner } from '../roles/assignments'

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
 */

export const SIGN_IN_LINK_TTL_MS = INVITATION_TTL_MS

export async function makeSignInLink(auth: OfficeAuth, request: FastifyRequest, userId: string, idempotencyKey?: string) {
  const context = requireContext(request) as OfficeContext
  assertEveryCustomer(request, 'users.resetPassword')
  requireStepUp(auth, request)
  if (userId === context.actorId) throw new ForbiddenError('Not for your own account: change your password in your own settings.')
  const target = await request.withClient((client) => client.user.findUnique({ where: { id: userId }, select: { email: true, status: true, audience: true } }))
  if (!target) throw new NotFoundError('User not found.')
  if (target.audience !== 'OFFICE') throw new InvalidStateError(PARTNER_NO_PASSWORD)
  if (target.status !== 'ACTIVE') {
    throw new InvalidStateError(target.status === 'INVITED' ? 'This person has not joined yet: invite them again.' : `A ${target.status.toLowerCase()} person cannot sign in: no sign-in link.`)
  }

  const byHand = !(await auth.mailReady(context.tenantId, target.email))
  // By hand: a fresh code even where the company switched the step-up off (the Owner's 12-05 A).
  if (byHand) requireFreshStepUp(auth, request)
  // Minted outside the command: only its hash goes in; the command's result (a receipt stores it) never holds it.
  const token = mintToken(context.tenantId, userId)
  const outcome = await auth.command(context, { name: 'users.signInLink', idempotencyKey, input: { userId } }, async ({ tx, now, audit }) => {
    await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${userId}::uuid FOR UPDATE`
    await assertOwnerActsOnOwner(tx, userId, context.actorId, now, 'userId') // gh-b-1
    const current = await tx.user.findUnique({ where: { id: userId }, select: { status: true } })
    if (current?.status !== 'ACTIVE') throw new InvalidStateError('This person cannot sign in now: no sign-in link.')
    const stopped = await tx.passwordReset.updateMany({ where: { userId, usedAt: null }, data: { usedAt: now } })
    const created = await createPasswordReset(tx, { userId, tokenHash: tokenHash(token.value), kind: 'REQUESTED', now, ttlMs: SIGN_IN_LINK_TTL_MS })
    audit({ recordType: 'PasswordReset', recordId: created.id, after: { userId, kind: 'REQUESTED', expiresAt: created.expiresAt, byAdministrator: true, linkGivenByHand: byHand, earlierLinksStopped: stopped.count } })
    return { userId, expiresAt: created.expiresAt }
  })
  const { expiresAt } = outcome.result
  if (outcome.replayed) return { userId, expiresAt, delivery: byHand ? ('link_given' as const) : ('already_sent' as const) }
  const link = auth.link('/reset-password', token.value)
  if (byHand) return { userId, expiresAt, delivery: 'link' as const, link }
  const handed = await auth.deliver({ kind: 'password_reset', tenantId: context.tenantId, userId, to: target.email, link, expiresAt: new Date(expiresAt), sentById: context.actorId }, request.log)
  return { userId, expiresAt, delivery: handed ? ('sent' as const) : ('not_sent' as const) }
}
