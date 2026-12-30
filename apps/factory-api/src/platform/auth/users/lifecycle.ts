import type { FastifyRequest } from 'fastify'
import type { UserStatus } from '@nexus/factory-db'
import { ForbiddenError, InvalidStateError } from '@nexus/factory-domain/core/errors'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { actorOf, requireContext, type OfficeContext } from '../../../core/context'
import { requireStepUp } from '../office/account'
import { PARTNER_NO_PASSWORD, PARTNER_STATUS_ELSEWHERE } from '../office/password-reset'
import type { OfficeAuth } from '../sessions/office-auth'
import { assertOwnerActsOnOwner, endAllAssignments, liveAssignmentsOf } from '../roles/assignments'
import { endSessions } from '../sessions/session-store'
import { handBackInCommand } from '../../portal/tasks/people'
import type { UserChangeBody } from './contract'
import { adminFacts, userStatus } from './status'
import { assertEveryCustomer } from '../every-customer'
import { unreachedAmong, type Unreached } from '../../notifications/unreached'
import { holds, type Permission } from '@nexus/factory-domain/core/permissions'

/**
 * The user list and the lifecycle commands (features PLT-015, PLT-016, PLT-070). Each change is ONE command with its
 * audit row: the edit-conflict guard (the version the caller read), the status machine (factory-domain
 * auth/users/status.ts, with the last-administrator guard), and what the change means for access, in the same
 * transaction:
 *
 *   suspend                 every session ends at once; the account keeps its password, two-factor and roles
 *   reactivate              the person can sign in again
 *   deactivate              every session ends, open invitations and reset links stop, the password and two-factor
 *                           are cleared and every role assignment ends; the row stays, so history keeps naming the
 *                           person (PLT-016)
 *   require-password-reset  every session ends; the next sign-in answers with a reset token (PLT-070)
 *
 * User changes need a step-up (A1 §3.10), and nobody suspends, deactivates or resets their own account here. B-W2b-GF1 (G011): a
 * partner person is changed only through the partner routes (platform/auth/partners: seats counted once, the portal's admin rule):
 * these routes answer 409 in words for one.
 */

export type UserChange = 'suspend' | 'reactivate' | 'deactivate' | 'require-password-reset'
/** fix-pr-8: each change's permission, as the manifest names it. */
const CHANGE_PERMISSION: Readonly<Record<UserChange, Permission>> = { suspend: 'users.suspend', reactivate: 'users.reactivate', deactivate: 'users.deactivate', 'require-password-reset': 'users.resetPassword' }

const TARGET: Readonly<Record<Exclude<UserChange, 'require-password-reset'>, UserStatus>> = {
  suspend: 'SUSPENDED',
  reactivate: 'ACTIVE',
  deactivate: 'DEACTIVATED',
}

const unreachedView = (row: Unreached | undefined) => ({
  noMail: row?.address ? { why: row.address.why, since: toUtcIso(row.address.since) } : null,
  newsMissed: row?.news ? { since: toUtcIso(row.news.since), company: row.news.company } : null,
})

export async function listUsers(auth: OfficeAuth, request: FastifyRequest) {
  assertEveryCustomer(request, 'users.view') // fix-pr-8
  const now = auth.clock.now()
  // Whom no mail reaches is for who looks after the sign-ins, as on Today; not for everybody who may read the list.
  const tells = holds(actorOf(requireContext(request)), 'users.deactivate')
  const { rows, roles, unreached } = await request.withClient(async (client) => {
    const rows = await client.user.findMany({
      orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
      take: 1000,
      select: {
        id: true,
        email: true,
        askedEmail: true, // the brand wall: a person asked for at an address somebody else holds is listed by that address
        displayName: true,
        locale: true,
        status: true,
        totpConfirmedAt: true,
        lastSignInAt: true,
        version: true,
        // B-W2b-180: who the person signs in as, and a partner's organisation and end of access (Admin › Users "Partners").
        audience: true,
        partyId: true,
        partnerKind: true,
        accessUntil: true,
        invitations: { where: { acceptedAt: null, revokedAt: null }, orderBy: { expiresAt: 'desc' }, take: 1, select: { expiresAt: true } },
      },
    })
    return { rows, roles: await liveAssignmentsOf(client, rows.map((row) => row.id), now), unreached: tells ? await unreachedAmong(client, rows.filter((row) => row.status !== 'DEACTIVATED'), now) : new Map<string, Unreached>() }
  })
  return {
    users: rows.map(({ totpConfirmedAt, lastSignInAt, invitations, accessUntil, askedEmail, ...user }) => ({
      ...user,
      email: askedEmail ?? user.email,
      accessUntil: accessUntil ? toUtcIso(accessUntil) : null,
      roles: (roles.get(user.id) ?? []).map(({ id, roleId, roleKey, roleName, allCompanies, companyIds, siteIds, partyIds, validTo }) => ({
        assignmentId: id,
        roleId,
        roleKey,
        roleName,
        allCompanies,
        companyIds,
        siteIds,
        partyIds,
        validTo,
      })),
      mfaEnabled: totpConfirmedAt !== null,
      ...unreachedView(unreached.get(user.id)),
      lastSignInAt: lastSignInAt ? toUtcIso(lastSignInAt) : null,
      invitationExpiresAt: user.status === 'INVITED' && invitations[0] ? toUtcIso(invitations[0].expiresAt) : null,
    })),
  }
}

export async function changeUser(auth: OfficeAuth, request: FastifyRequest, userId: string, body: UserChangeBody, change: UserChange) {
  const context = requireContext(request) as OfficeContext
  assertEveryCustomer(request, CHANGE_PERMISSION[change]) // fix-pr-8
  requireStepUp(auth, request)
  if (userId === context.actorId) throw new ForbiddenError('You cannot change the access of your own account here; ask another administrator.', 'Qui non puoi cambiare il tuo accesso: chiedi a un altro amministratore.')

  if (change === 'require-password-reset') {
    const { result } = await auth.command(
      context,
      { name: 'users.resetPassword', input: body, record: { type: 'User', id: userId, expectedVersion: body.version } },
      async ({ tx, now, audit, record }) => {
        await assertOwnerActsOnOwner(tx, userId, context.actorId, now, 'userId') // gh-b-1
        const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { status: true, audience: true } })
        // B-W2b-159: a partner person has no password (the portal's e-mail code, Owner answer C3).
        if (user.audience !== 'OFFICE') throw new InvalidStateError(PARTNER_NO_PASSWORD)
        if (user.status !== 'ACTIVE' && user.status !== 'SUSPENDED') throw new InvalidStateError(`A ${user.status.toLowerCase()} user has no password to reset.`, 'Questa persona non ha una password da reimpostare.')
        await tx.user.update({ where: { id: userId }, data: { mustChangePassword: true } })
        await tx.passwordReset.updateMany({ where: { userId, usedAt: null }, data: { usedAt: now } })
        const sessionsEnded = await endSessions(tx, { userId, now, reason: 'PASSWORD_CHANGED' })
        audit({ recordType: 'User', recordId: userId, before: { mustChangePassword: false }, after: { mustChangePassword: true, sessionsEnded }, ...(body.reason ? { reason: body.reason } : {}) })
        return { id: userId, status: user.status, version: record!.version, sessionsEnded }
      },
    )
    return result
  }

  const to = TARGET[change]
  const { result } = await auth.command(
    context,
    {
      name: change === 'suspend' ? 'users.suspend' : change === 'reactivate' ? 'users.reactivate' : 'users.deactivate',
      input: body,
      record: { type: 'User', id: userId, expectedVersion: body.version, transition: { machine: userStatus, to, facts: adminFacts(userId, auth.clock.now()) } },
    },
    async (tools) => {
      const { tx, now, audit, record } = tools
      await assertOwnerActsOnOwner(tx, userId, context.actorId, now, 'userId') // gh-b-1
      const { audience } = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { audience: true } })
      if (audience !== 'OFFICE') throw new InvalidStateError(PARTNER_STATUS_ELSEWHERE)
      let sessionsEnded = 0
      let assignmentsEnded = 0
      let tasksHandedBack = 0
      if (to === 'SUSPENDED' || to === 'DEACTIVATED') sessionsEnded = await endSessions(tx, { userId, now, reason: to })
      if (to === 'DEACTIVATED') {
        await tx.user.update({
          where: { id: userId },
          data: {
            passwordHash: null,
            mustChangePassword: false,
            totpSecretEnc: null,
            totpPendingSecretEnc: null,
            totpConfirmedAt: null,
            totpLastStep: null,
            recoveryCodeHashes: { set: [] },
            failedAttempts: 0,
            lockedUntil: null,
          },
        })
        await tx.invitation.updateMany({ where: { userId, acceptedAt: null, revokedAt: null }, data: { revokedAt: now } })
        await tx.passwordReset.updateMany({ where: { userId, usedAt: null }, data: { usedAt: now } })
        assignmentsEnded = await endAllAssignments(tx, userId, { now, endedById: context.actorId })
        // B-W2b-F14: a partner person's open requests handed to them go back to everyone of the party.
        tasksHandedBack = await handBackInCommand(tools, userId)
      }
      audit({
        recordType: 'User',
        recordId: userId,
        before: { status: record!.from },
        after: { status: record!.to, sessionsEnded, ...(to === 'DEACTIVATED' ? { assignmentsEnded, tasksHandedBack } : {}) },
        ...(body.reason ? { reason: body.reason } : {}),
      })
      return { id: userId, status: to, version: record!.version, sessionsEnded }
    },
  )
  return result
}
