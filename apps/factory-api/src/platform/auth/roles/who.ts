import type { FactoryClient } from '@nexus/factory-db'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import type { CommandTx } from '../../../core/command'
import { liveAssignment } from './access'

export interface NamedPerson {
  readonly id: string
  readonly name: string
}

/**
 * Who may do a thing at a company, by name: the active office people with a live role that holds the right and reaches the company. For
 * "Otto must do it" where the reader may not do it themself; it gives no right and answers names only. `alsoHolds`: only who holds that right too
 * (to open the page the thing is done on).
 */
export async function whoMay(db: FactoryClient | CommandTx, rights: readonly Permission[], companyId: string, now: Date, alsoHolds?: Permission): Promise<ReadonlyMap<Permission, readonly NamedPerson[]>> {
  if (rights.length === 0) return new Map()
  const rows = await db.roleAssignment.findMany({
    where: {
      // A role held for some customers or some sites only does not do a thing of the whole company.
      AND: [liveAssignment(now), { OR: [{ allCompanies: true }, { companyIds: { has: companyId } }] }, { partyIds: { isEmpty: true }, siteIds: { isEmpty: true } }],
      role: { audience: 'OFFICE', permissions: { hasSome: [...rights] } },
      user: { status: 'ACTIVE', audience: 'OFFICE' },
    },
    take: 500,
    select: { user: { select: { id: true, displayName: true } }, role: { select: { permissions: true } } },
  })
  const also = alsoHolds === undefined ? null : new Set((await whoMay(db, [alsoHolds], companyId, now)).get(alsoHolds)!.map((person) => person.id))
  const byName = (a: NamedPerson, b: NamedPerson) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)
  return new Map(
    rights.map((right) => {
      const people = new Map(rows.filter((row) => row.role.permissions.includes(right) && (also === null || also.has(row.user.id))).map((row) => [row.user.id, { id: row.user.id, name: row.user.displayName }]))
      return [right, [...people.values()].sort(byName)] as const
    }),
  )
}

export interface NamedRole {
  readonly key: string
  readonly name: string
}

/**
 * The roles that do a thing at a company, for "Compliance adds it" where the reader may not: each live role with the right that an active office
 * person holds there. Who keeps the roles may do everything and is named only when no other role can. None: nobody can yet, and that is said.
 */
export async function rolesThatMay(db: FactoryClient | CommandTx, asked: readonly { readonly right: Permission; readonly companyId: string }[], now: Date): Promise<(right: Permission, companyId: string) => NamedRole[]> {
  const rights = [...new Set(asked.map((one) => one.right))]
  const rows =
    rights.length === 0
      ? []
      : await db.roleAssignment.findMany({
          where: { AND: [liveAssignment(now), { partyIds: { isEmpty: true }, siteIds: { isEmpty: true } }], role: { audience: 'OFFICE', permissions: { hasSome: rights } }, user: { status: 'ACTIVE', audience: 'OFFICE' } },
          take: 500,
          select: { allCompanies: true, companyIds: true, role: { select: { key: true, name: true, permissions: true } } },
        })
  return (right, companyId) => {
    const held = rows.filter((row) => row.role.permissions.includes(right) && (row.allCompanies || row.companyIds.includes(companyId))).map((row) => row.role)
    const others = held.filter((role) => !role.permissions.includes('roles.assign'))
    return [...new Map((others.length > 0 ? others : held).map((role) => [role.key, { key: role.key, name: role.name }])).values()].sort((a, b) => a.name.localeCompare(b.name))
  }
}
