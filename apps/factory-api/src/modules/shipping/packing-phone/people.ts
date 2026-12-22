import { sessionGrants } from '@nexus/factory-domain/auth/roles/roles'
import { can, type Permission } from '@nexus/factory-domain/core/permissions'
import { heldRolesOf } from '../../../platform/auth/roles/access'
import { MAX_PEOPLE } from '../../../platform/notifications/fan-out'
import type { Reader } from '../packages/store'

/**
 * Who in the office does what a packer may not: the delivery note, sending the box, the missing paper. The packer reads one name to go to,
 * and how many more can do it. Among several the one whose work it is comes first: the person with the fewest rights beside it (an owner
 * can do everything, and is asked last). Read with the tenant's system view, after the caller's own check of the shipment.
 */
export interface Holder {
  readonly name: string
  readonly others: number
}
export type WhoHolds = (permission: Permission, record: { readonly companyId: string; readonly siteId: string; readonly partyId: string }) => Holder | null

export async function officePeople(db: Reader, tenantId: string, now: Date): Promise<WhoHolds> {
  const users = await db.user.findMany({ where: { status: 'ACTIVE', audience: 'OFFICE' }, orderBy: [{ displayName: 'asc' }, { id: 'asc' }], take: MAX_PEOPLE, select: { id: true, displayName: true } })
  const roles = await heldRolesOf(db, users.map((user) => user.id), now)
  const people = users.map((user) => {
    const grants = sessionGrants({ requireMfa: false }, roles.get(user.id) ?? [], true)
    return { user, grants, rights: new Set(grants.flatMap((grant) => grant.permissions)).size }
  })
  people.sort((a, b) => a.rights - b.rights)
  return (permission, record) => {
    const holders = people.filter(({ user, grants }) => can({ audience: 'office', tenantId, userId: user.id, grants }, permission, record))
    return holders.length === 0 ? null : { name: holders[0]!.user.displayName, others: holders.length - 1 }
  }
}
