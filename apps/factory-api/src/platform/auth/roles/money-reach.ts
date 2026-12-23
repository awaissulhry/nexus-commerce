import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { isGrain, type Grain } from '@nexus/factory-domain/auth/grains/grains'
import { MONEY_REACHES_FURTHER, moneyReachesFurther, moneyReachIssues, reachesOf, type MoneyReach, type NamedRole, type RoleInTime } from '@nexus/factory-domain/auth/roles/money-reach'
import { DomainError } from '@nexus/factory-domain/core/errors'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import type { CommandTx } from '../../../core/command'

/**
 * Nobody is given two roles that together show more money than either was given for (factory-domain auth/roles/money-reach says why). Asked on
 * every way a role comes to a person: given (assignments.ts giveRoles: a role on a person’s page, an invitation; a login opened again) and
 * changed under the people who hold it (roles.ts editRole). Taking away is never refused (a role that ends, a right that goes): what stays is
 * then named in All settings › Needs attention, as are the people who held two such roles before this was asked.
 */
interface HeldInTime extends RoleInTime {
  readonly named: NamedRole
}
interface PersonsRoles {
  readonly name: string
  readonly held: HeldInTime[]
}

const SELECT = {
  id: true,
  userId: true,
  allCompanies: true,
  companyIds: true,
  siteIds: true,
  partyIds: true,
  validFrom: true,
  validTo: true,
  user: { select: { displayName: true } },
  role: { select: { key: true, name: true, requireMfa: true, permissions: true, grains: true } },
} as const satisfies Prisma.RoleAssignmentSelect

/** The office roles these people hold now and from a day already set. */
async function rolesInTime(client: FactoryClient | CommandTx, where: Prisma.RoleAssignmentWhereInput, now: Date): Promise<Map<string, PersonsRoles>> {
  const rows = await client.roleAssignment.findMany({
    where: { AND: [where, { endedAt: null, OR: [{ validTo: null }, { validTo: { gt: now } }], role: { audience: 'OFFICE' }, user: { audience: 'OFFICE' } }] },
    orderBy: [{ validFrom: 'asc' }, { id: 'asc' }],
    select: SELECT,
  })
  const people = new Map<string, PersonsRoles>()
  for (const row of rows) {
    const person = people.get(row.userId) ?? { name: row.user.displayName, held: [] }
    person.held.push({
      id: row.id,
      named: { key: row.role.key, name: row.role.name },
      role: { requireMfa: row.role.requireMfa, permissions: row.role.permissions as Permission[], grains: row.role.grains.filter(isGrain) },
      scope: { allCompanies: row.allCompanies, companyIds: row.companyIds, siteIds: row.siteIds, partyIds: row.partyIds },
      validFrom: row.validFrom,
      validTo: row.validTo,
    })
    people.set(row.userId, person)
  }
  return people
}

async function companiesOfSites(client: FactoryClient | CommandTx, held: readonly RoleInTime[]): Promise<Map<string, string>> {
  const ids = [...new Set(held.flatMap((one) => one.scope.siteIds))]
  if (ids.length === 0) return new Map()
  return new Map((await client.site.findMany({ where: { id: { in: ids } }, select: { id: true, companyId: true } })).map((site) => [site.id, site.companyId]))
}

/** The roles of these people stand still until the command ends: two of them given by two people at the same moment are asked one after the other. */
export async function lockPeople(tx: CommandTx, userIds: readonly string[]): Promise<void> {
  if (userIds.length > 0) await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ANY(${[...userIds]}::uuid[]) ORDER BY "id" FOR UPDATE`
}

/**
 * Refuses (409, `<path>/moneyReachesFurther`, with the two roles) when these assignments, just written, make one of the people see money further
 * than it was given. `path`: of the assignment that is refused. `under`: a change under many people, so the refusal counts them, and says who the
 * first is when the asker may read it (every-customer.ts readsPeopleWithRoles).
 */
export async function assertMoneyStaysWhereGiven(tx: CommandTx, userIds: readonly string[], changed: ReadonlySet<string>, now: Date, path: (assignmentId: string) => string, under: { readonly named: boolean } | null = null): Promise<void> {
  if (userIds.length === 0) return
  const found = await firstPair(tx, userIds, now, (reaches) => reachesOf(reaches, changed), changed)
  if (!found) return
  const { names, showing, wider, more } = found
  throw new DomainError('conflict', MONEY_REACHES_FURTHER.message, moneyReachIssues(path(changed.has(showing) ? showing : wider), under?.named ? names : { ...names, person: undefined }, under ? more : 0))
}

/** Of these people the first by name with two roles that do not go together, and that pair with every kind of money it shows; `more`: how many others there are. */
async function firstPair(tx: CommandTx, userIds: readonly string[], now: Date, of: (reaches: readonly MoneyReach[]) => readonly MoneyReach[], first: ReadonlySet<string> = new Set()) {
  const people = await rolesInTime(tx, { userId: { in: [...userIds] } }, now)
  const siteCompanies = await companiesOfSites(tx, [...people.values()].flatMap((person) => person.held))
  const found = [...people.values()]
    .map((person) => ({ person, reaches: of(moneyReachesFurther(person.held, siteCompanies, now)) }))
    .filter(({ reaches }) => reaches.length > 0)
    .sort((a, b) => a.person.name.localeCompare(b.person.name))
  const [one] = found
  if (!one) return null
  const { wider, limited } = one.reaches[0]!
  const showing = limited.find((id) => first.has(id)) ?? limited[0]!
  const nameOf = (id: string) => one.person.held.find((role) => role.id === id)!.named
  const grains = one.reaches.filter((reach) => reach.wider === wider && reach.limited.includes(showing)).map((reach) => reach.grain)
  return { names: { grains, limited: nameOf(showing), wider: nameOf(wider), person: one.person.name }, showing, wider, more: found.length - 1 }
}

/** What a role or a right that was taken away leaves: who still sees which money, and because of which two roles. null: nobody. */
export interface StillShows {
  readonly grains: Grain[]
  readonly limited: NamedRole
  readonly wider: NamedRole
  /** null: the asker may not read people with their roles; one person it is all the same. */
  readonly person: string | null
  readonly more: number
}

/** Asked after something was taken away from these people; `named`: the asker may read who it is; `grains`: only this money (what a role lost), else all of it. */
export async function stillShows(tx: CommandTx, userIds: readonly string[], now: Date, named: boolean, grains: readonly Grain[] | null = null): Promise<StillShows | null> {
  if (userIds.length === 0 || grains?.length === 0) return null
  const found = await firstPair(tx, userIds, now, (reaches) => (grains === null ? reaches : reaches.filter((reach) => grains.includes(reach.grain))))
  return found && { ...found.names, person: named ? found.names.person : null, more: found.more }
}

interface OldRole {
  readonly id: string
  readonly allCompanies: boolean
  readonly companyIds: readonly string[]
  readonly siteIds: readonly string[]
  readonly partyIds: readonly string[]
  readonly validTo: Date | null
  readonly role: { readonly requireMfa: boolean; readonly permissions: readonly string[]; readonly grains: readonly string[] }
}

/** Of roles that are given together from now on: the money roles that would show further than they were given beside the others. Without them none does. */
export async function moneyRolesTooMany(client: FactoryClient, rows: readonly OldRole[], now: Date): Promise<ReadonlySet<string>> {
  const held = rows.map((row): RoleInTime => ({
    id: row.id,
    role: { requireMfa: row.role.requireMfa, permissions: row.role.permissions as Permission[], grains: row.role.grains.filter(isGrain) },
    scope: { allCompanies: row.allCompanies, companyIds: row.companyIds, siteIds: row.siteIds, partyIds: row.partyIds },
    validFrom: now,
    validTo: row.validTo,
  }))
  const siteCompanies = await companiesOfSites(client, held)
  const left = new Set<string>()
  for (;;) {
    const [reach] = moneyReachesFurther(held.filter((one) => !left.has(one.id)), siteCompanies, now)
    if (!reach) return left
    for (const id of reach.limited) left.add(id)
  }
}

/** The people who hold two such roles today or from a day already set, by name (All settings › Needs attention). */
export async function peopleWithMoneyFurther(client: FactoryClient, now: Date): Promise<{ readonly userId: string; readonly name: string }[]> {
  // Only who holds a money right that is limited, and something beside it.
  const limited = await client.roleAssignment.findMany({
    where: {
      endedAt: null,
      OR: [{ validTo: null }, { validTo: { gt: now } }],
      role: { audience: 'OFFICE', NOT: { grains: { isEmpty: true } } },
      AND: [{ OR: [{ allCompanies: false }, { NOT: { siteIds: { isEmpty: true } } }, { NOT: { partyIds: { isEmpty: true } } }] }],
      user: { status: { not: 'DEACTIVATED' }, audience: 'OFFICE' },
    },
    distinct: ['userId'],
    select: { userId: true },
  })
  if (limited.length === 0) return []
  const people = await rolesInTime(client, { userId: { in: limited.map((row) => row.userId) } }, now)
  const siteCompanies = await companiesOfSites(client, [...people.values()].flatMap((person) => person.held))
  return [...people]
    .filter(([, person]) => moneyReachesFurther(person.held, siteCompanies, now).length > 0)
    .map(([userId, person]) => ({ userId, name: person.name }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.userId.localeCompare(b.userId))
}
