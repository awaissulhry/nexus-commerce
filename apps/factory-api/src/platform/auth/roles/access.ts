import type { FactoryClient, Prisma } from '@nexus/factory-db'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { isGrain } from '@nexus/factory-domain/auth/grains/grains'
import { OWNER_TEMPLATE } from '@nexus/factory-domain/auth/roles/custom'
import { ADMIN_PERMISSION, type HeldRole } from '@nexus/factory-domain/auth/roles/roles'
import type { CommandTx } from '../../../core/command'

/**
 * What a person holds now: their live office role assignments with each role's content (plan A1 §2.3, §3.11). The
 * office authenticator reads it on every request (sessions/grants.ts turns it into the session's grants), sign-in
 * reads it for "is two-factor required", and the administrator guard counts administrators with it.
 */

/** A live assignment as read: started, not past validTo, not ended. */
export const liveAssignment = (now: Date): Prisma.RoleAssignmentWhereInput => ({
  endedAt: null,
  validFrom: { lte: now },
  OR: [{ validTo: null }, { validTo: { gt: now } }],
})

const HELD_SELECT = {
  id: true,
  roleId: true,
  allCompanies: true,
  companyIds: true,
  siteIds: true,
  partyIds: true,
  // B-W2b-24: when the assignment was given and since when its role asks for two-factor (sessions/grants.ts grace).
  createdAt: true,
  role: { select: { key: true, system: true, requireMfa: true, requireMfaSince: true, permissions: true, grains: true } },
} as const

export interface HeldAssignment extends HeldRole {
  readonly assignmentId: string
  readonly roleId: string
  readonly roleKey: string
  readonly system: boolean
  /** B-W2b-24: when the assignment was given. */
  readonly givenAt: Date
  /** B-W2b-24: since when the role asks for two-factor (Role.requireMfaSince; null: not asking, or asking from before W2b). */
  readonly requireMfaSince: Date | null
}

/** The person's live office assignments with their roles, oldest first. */
export async function heldRoles(client: FactoryClient | CommandTx, userId: string, now: Date): Promise<HeldAssignment[]> {
  const rows = await client.roleAssignment.findMany({
    where: { userId, ...liveAssignment(now), role: { audience: 'OFFICE' } },
    orderBy: [{ validFrom: 'asc' }, { id: 'asc' }],
    select: HELD_SELECT,
  })
  return rows.map(heldAssignmentOf)
}

/**
 * gh-s4 (speed sweep S2): heldRoles for many people in ONE read — each person's list as heldRoles gives it (the same filter and
 * order: oldest first; a person with none gets an empty list). The thread's people list asked once per office person (24 reads).
 */
export async function heldRolesOf(client: FactoryClient | CommandTx, userIds: readonly string[], now: Date): Promise<Map<string, HeldAssignment[]>> {
  const held = new Map<string, HeldAssignment[]>(userIds.map((userId) => [userId, []]))
  if (userIds.length === 0) return held
  const rows = await client.roleAssignment.findMany({
    where: { userId: { in: [...userIds] }, ...liveAssignment(now), role: { audience: 'OFFICE' } },
    orderBy: [{ validFrom: 'asc' }, { id: 'asc' }],
    select: { ...HELD_SELECT, userId: true },
  })
  for (const row of rows) held.get(row.userId)?.push(heldAssignmentOf(row))
  return held
}

/** The same with the assignments still to start: what a login will open, not only what it opens today. */
export async function heldRolesToCome(client: FactoryClient | CommandTx, userIds: readonly string[], now: Date): Promise<Map<string, HeldAssignment[]>> {
  const held = new Map<string, HeldAssignment[]>(userIds.map((userId) => [userId, []]))
  if (userIds.length === 0) return held
  const rows = await client.roleAssignment.findMany({
    where: { userId: { in: [...userIds] }, endedAt: null, OR: [{ validTo: null }, { validTo: { gt: now } }], role: { audience: 'OFFICE' } },
    orderBy: [{ validFrom: 'asc' }, { id: 'asc' }],
    select: { ...HELD_SELECT, userId: true },
  })
  for (const row of rows) held.get(row.userId)?.push(heldAssignmentOf(row))
  return held
}

/** Of these people, those an office role was taken from since a moment, or edited: everybody else holds at least what they held then. */
export async function rolesTakenSince(client: FactoryClient | CommandTx, userIds: readonly string[], since: Date, now: Date): Promise<ReadonlySet<string>> {
  if (userIds.length === 0) return new Set()
  const edited = await client.auditLog.findMany({ where: { recordType: 'Role', at: { gt: since } }, distinct: ['recordId'], select: { recordId: true } })
  const rows = await client.roleAssignment.findMany({
    where: { userId: { in: [...new Set(userIds)] }, role: { audience: 'OFFICE' }, OR: [{ endedAt: { gt: since } }, { validTo: { gt: since, lte: now } }, { endedAt: null, roleId: { in: edited.map((row) => row.recordId) } }] },
    distinct: ['userId'],
    select: { userId: true },
  })
  return new Set(rows.map((row) => row.userId))
}

/**
 * What a person held at each moment from `since` until `now`, every role with the rights it had then: for a mail that goes later than the notice it tells of (platform/notifications/still-theirs).
 * An assignment is never edited, it ends; a role's rights are edited in place, and the history says what they were (roles.update, the sync of the templates).
 */
export async function rolesOverTime(client: FactoryClient | CommandTx, userId: string, since: Date, now: Date): Promise<(moment: Date) => HeldAssignment[]> {
  const rows = await client.roleAssignment.findMany({
    where: { userId, role: { audience: 'OFFICE' }, validFrom: { lte: now }, OR: [{ endedAt: null }, { endedAt: { gt: since } }] },
    orderBy: [{ validFrom: 'asc' }, { id: 'asc' }],
    select: { ...HELD_SELECT, validFrom: true, validTo: true, endedAt: true },
  })
  const edits =
    rows.length === 0
      ? []
      : await client.auditLog.findMany({ where: { recordType: 'Role', recordId: { in: [...new Set(rows.map((row) => row.roleId))] }, at: { gt: since } }, orderBy: [{ at: 'asc' }, { id: 'asc' }], select: { recordId: true, at: true, before: true } })
  const listOf = (value: unknown): string[] | null => (Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : null)
  const roleAt = (row: (typeof rows)[number], moment: Date): HeldAssignment => {
    const held = heldAssignmentOf(row)
    // The first edit after that moment says what the role was before it.
    const before = edits.find((edit) => edit.recordId === row.roleId && edit.at > moment && listOf((edit.before as Record<string, unknown> | null)?.permissions) !== null)?.before as Record<string, unknown> | undefined
    if (!before) return held
    return { ...held, role: { ...held.role, permissions: listOf(before.permissions) as Permission[], grains: (listOf(before.grains) ?? []).filter(isGrain) } }
  }
  const liveAt = (row: (typeof rows)[number], moment: Date): boolean => row.validFrom <= moment && (row.validTo === null || row.validTo > moment) && (row.endedAt === null || row.endedAt > moment)
  return (moment) => rows.filter((row) => liveAt(row, moment)).map((row) => roleAt(row, moment))
}

function heldAssignmentOf(row: Prisma.RoleAssignmentGetPayload<{ select: typeof HELD_SELECT }>): HeldAssignment {
  return {
    assignmentId: row.id,
    roleId: row.roleId,
    roleKey: row.role.key,
    system: row.role.system,
    givenAt: row.createdAt,
    requireMfaSince: row.role.requireMfaSince,
    role: { requireMfa: row.role.requireMfa, permissions: row.role.permissions as Permission[], grains: row.role.grains.filter(isGrain) },
    scope: { allCompanies: row.allCompanies, companyIds: row.companyIds, siteIds: row.siteIds, partyIds: row.partyIds },
  }
}

/** The Owners who are here now (ACTIVE, the ready-made Owner role in force), read from the roles given; `companyId`: of that company, null: of any. */
export async function activeOwners(client: FactoryClient | CommandTx, now: Date, companyId: string | null = null): Promise<string[]> {
  const rows = await client.roleAssignment.findMany({
    where: { AND: [liveAssignment(now), companyId ? { OR: [{ allCompanies: true }, { companyIds: { has: companyId } }] } : {}], role: { audience: 'OFFICE', system: true, key: OWNER_TEMPLATE }, user: { status: 'ACTIVE' } },
    select: { userId: true },
    orderBy: { id: 'asc' },
  })
  return [...new Set(rows.map((row) => row.userId))]
}

/** What an administrator count leaves out: a user, an assignment, or every assignment of a role. */
export interface AdminExclusion {
  readonly userId?: string
  readonly assignmentId?: string
  readonly roleId?: string
}

/**
 * The tenant's active administrators: ACTIVE people with a live assignment, over every company, of an office role
 * that holds roles.assign (factory-domain ADMIN_PERMISSION). Read inside the command that might remove one, so the
 * guard sees the committed state.
 */
export async function activeAdmins(tx: CommandTx, now: Date, exclude: AdminExclusion = {}): Promise<Set<string>> {
  const rows = await tx.roleAssignment.findMany({
    where: {
      ...liveAssignment(now),
      allCompanies: true,
      user: { status: 'ACTIVE' },
      role: { audience: 'OFFICE', permissions: { has: ADMIN_PERMISSION } },
      ...(exclude.userId ? { userId: { not: exclude.userId } } : {}),
      ...(exclude.assignmentId ? { id: { not: exclude.assignmentId } } : {}),
      ...(exclude.roleId ? { roleId: { not: exclude.roleId } } : {}),
    },
    select: { userId: true },
  })
  return new Set(rows.map((row) => row.userId))
}
