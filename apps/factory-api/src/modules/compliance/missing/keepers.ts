import { sessionGrants } from '@nexus/factory-domain/auth/roles/roles'
import { can, type Permission } from '@nexus/factory-domain/core/permissions'
import type { CommandCaller } from '../../../core/command'
import { heldRolesOf } from '../../../platform/auth/roles/access'
import { MAX_PEOPLE } from '../../../platform/notifications/fan-out'
import { asTenantSystem } from '../../production/serials/facts'

export interface Keeper {
  readonly id: string
  readonly name: string
  readonly locale: string
}

/**
 * The office people whose role adds a paper, over the product's company (read with the tenant's system view, after the caller's own wall
 * over the product). An office person is named: they are asked to do something. One read of the people for the whole answer.
 */
export async function keepersReader(caller: CommandCaller, tenantId: string, now: Date): Promise<(permission: Permission, companyId: string | null) => Keeper[]> {
  const { users, roles } = await asTenantSystem(caller).withClient(async (db) => {
    const active = await db.user.findMany({ where: { status: 'ACTIVE' }, orderBy: [{ displayName: 'asc' }, { id: 'asc' }], take: MAX_PEOPLE, select: { id: true, displayName: true, locale: true } })
    return { users: active, roles: await heldRolesOf(db, active.map((user) => user.id), now) }
  })
  const known = new Map<string, Keeper[]>()
  return (permission, companyId) => {
    const key = `${permission}|${companyId ?? ''}`
    if (!known.has(key)) {
      known.set(
        key,
        users
          .filter((user) => can({ audience: 'office', tenantId, userId: user.id, grants: sessionGrants({ requireMfa: false }, roles.get(user.id) ?? [], true) }, permission, companyId ? { companyId } : {}))
          .map((user) => ({ id: user.id, name: user.displayName, locale: user.locale })),
      )
    }
    return known.get(key)!
  }
}
