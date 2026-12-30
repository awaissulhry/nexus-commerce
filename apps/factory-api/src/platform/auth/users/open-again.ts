import type { FastifyRequest } from 'fastify'
import { InvalidStateError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { FactoryClient } from '@nexus/factory-db'
import { invite } from '../invitations/invitations'
import { PARTNER_STATUS_ELSEWHERE } from '../office/password-reset'
import type { AssignmentInput } from '../roles/contract'
import type { OfficeAuth } from '../sessions/office-auth'
import { assertEveryCustomer } from '../every-customer'
import { moneyRolesTooMany } from '../roles/money-reach'

/**
 * POST /auth/users/:userId/open-again: a closed office login opens again, with the roles it had on the day it was closed.
 *
 * Closing (users/lifecycle.ts deactivate) clears the password and the code app and ends every role; the row stays. Opening again IS the
 * invitation of that same row (invitations.ts: status INVITED, one mailed link or one shown once), so there is one way in and one set
 * of checks: users.invite with a fresh code, roles.assign for the roles, never more than the person who presses may give themselves, a
 * role that sees prices from the Owner only.
 *
 * Which roles: exactly those that ended in the SAME command as the closing (its audit row and the assignments carry one time). A role
 * somebody took away earlier stays away. A role that ran out meanwhile, or that no longer exists, is not given back; nor is a money role that
 * would show further than it was given beside another of theirs (roles/money-reach.ts): the login opens without it. The answer says how many
 * came back and names the ones that did not.
 */

const CLOSED = 'users.deactivate'

interface OldRoles {
  readonly roles: AssignmentInput[]
  readonly left: string[]
}

async function rolesAtClosing(client: FactoryClient, userId: string, now: Date): Promise<OldRoles> {
  const closing = await client.auditLog.findFirst({ where: { recordType: 'User', recordId: userId, action: CLOSED }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { at: true } })
  if (!closing) return { roles: [], left: [] }
  const rows = await client.roleAssignment.findMany({
    where: { userId, endedAt: closing.at },
    orderBy: [{ validFrom: 'asc' }, { id: 'asc' }],
    select: { id: true, roleId: true, allCompanies: true, companyIds: true, siteIds: true, partyIds: true, validTo: true, role: { select: { name: true, archivedAt: true, requireMfa: true, permissions: true, grains: true } } },
  })
  const roles: AssignmentInput[] = []
  const left: string[] = []
  const gone = (row: (typeof rows)[number]) => row.role.archivedAt !== null || (row.validTo !== null && row.validTo.getTime() <= now.getTime())
  const further = await moneyRolesTooMany(client, rows.filter((row) => !gone(row)), now)
  for (const row of rows) {
    if (gone(row) || further.has(row.id)) {
      left.push(row.role.name)
      continue
    }
    roles.push({ roleId: row.roleId, allCompanies: row.allCompanies, companyIds: row.companyIds, siteIds: row.siteIds, partyIds: row.partyIds, ...(row.validTo ? { validTo: toUtcIso(row.validTo) } : {}) })
  }
  return { roles, left }
}

export async function openAgain(auth: OfficeAuth, request: FastifyRequest, userId: string, idempotencyKey?: string) {
  assertEveryCustomer(request, 'users.invite')
  const { user, old } = await request.withClient(async (client) => ({
    user: await client.user.findUnique({ where: { id: userId }, select: { email: true, displayName: true, locale: true, status: true, audience: true } }),
    old: await rolesAtClosing(client, userId, auth.clock.now()),
  }))
  if (!user) throw new NotFoundError('User not found.')
  if (user.audience !== 'OFFICE') throw new InvalidStateError(PARTNER_STATUS_ELSEWHERE)
  // Only a closed login: on an invited person this would end the roles of the open invitation.
  if (user.status !== 'DEACTIVATED') throw new InvalidStateError(user.status === 'INVITED' ? 'This person is invited already: send the invitation again.' : 'This login is not closed.', user.status === 'INVITED' ? 'Questa persona è già invitata: mandale di nuovo l’invito.' : 'Questo accesso non è chiuso.')
  const answer = await invite(auth, request, { email: user.email, displayName: user.displayName, locale: user.locale, roles: old.roles }, idempotencyKey)
  return { ...answer, rolesBack: old.roles.length, rolesLeft: old.left }
}
