import type { FactoryClient } from '@nexus/factory-db'
import { sessionGrants } from '@nexus/factory-domain/auth/roles/roles'
import type { Actor, Permission } from '@nexus/factory-domain/core/permissions'
import type { CommandTx } from '../../core/command'
import { heldRolesOf } from './roles/access'

/**
 * Who of the office may do a thing on a record, by name: "Otto Owner sets it". A page that cannot do the next step itself says who can, and
 * the card goes to them. The active office people by their live roles (two-factor taken as proved: they prove it when they act), asked with
 * the same can() the act asks. Read in the tenant's scope; it says a name and nothing of a role or a right.
 */
export interface PersonWhoMay {
  readonly id: string
  readonly name: string
}

/** Who keeps the roles may do everything: they do not count as "somebody else does it". What nobody but them can do stays where it is seen. */
export const KEEPS_ROLES: Permission = 'roles.assign'

/** The most office people one read looks through (a tenant has a handful). */
const PEOPLE_MAX = 500

export async function officePeopleWho(client: FactoryClient | CommandTx, tenantId: string, may: (actor: Actor) => boolean, now: Date): Promise<PersonWhoMay[]> {
  const asked = await officePeopleWhoEach(client, tenantId, { it: may }, now)
  return asked.it
}

/** The same for several things in one read of the people and their roles. */
export async function officePeopleWhoEach<Key extends string>(client: FactoryClient | CommandTx, tenantId: string, asks: Readonly<Record<Key, (actor: Actor) => boolean>>, now: Date): Promise<Record<Key, PersonWhoMay[]>> {
  const users = await client.user.findMany({ where: { status: 'ACTIVE', audience: 'OFFICE' }, orderBy: [{ displayName: 'asc' }, { id: 'asc' }], take: PEOPLE_MAX, select: { id: true, displayName: true } })
  const held = await heldRolesOf(client, users.map((user) => user.id), now)
  const keys = Object.keys(asks) as Key[]
  const out = Object.fromEntries(keys.map((key) => [key, [] as PersonWhoMay[]])) as Record<Key, PersonWhoMay[]>
  for (const user of users) {
    const actor: Actor = { audience: 'office', tenantId, userId: user.id, grants: sessionGrants({ requireMfa: false }, held.get(user.id) ?? [], true) }
    for (const key of keys) if (asks[key](actor)) out[key].push({ id: user.id, name: user.displayName })
  }
  return out
}
