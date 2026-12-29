import { ACCOUNT_OUT_OF_REACH, isAdminAssignment, isLive, moneyNotHeld, ONLY_OWNER_GIVES_PRICES, ONLY_OWNER_SEES_MONEY, OWNER_ONLY, priceGiverProblems, scopeProblems, seesPrices, uncoveredScope } from '@nexus/factory-domain/auth/roles/roles'
import { OWNER_TEMPLATE } from '@nexus/factory-domain/auth/roles/custom'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { inWords, DomainError, InvalidStateError, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../../core/command'
import { activeAdmins, heldRoles, heldRolesToCome, liveAssignment } from './access'
import type { AssignmentInput, AssignmentView } from './contract'
import { assertMoneyStaysWhereGiven, lockPeople } from './money-reach'

/**
 * Giving and ending role assignments (features PLT-030, PLT-032), inside a command's transaction: the roles routes
 * and invitations use the same functions. An assignment names an office role of the tenant (row-level security hides
 * other tenants' roles; the foreign key includes tenantId) and a valid scope: every company or a list of the tenant's
 * active companies, sites of those companies, any parties. The assigner gives roles only within their own roles.assign
 * scope (factory-domain uncoveredScope): a wider assignment is a 403, and so is ending one whose scope that scope does
 * not wholly reach. It is never deleted: ending it sets endedAt. B-CP-011 (the money wall, Owner O3): a role that sees prices
 * (the price grain: Finance, a custom price role) is given only by a holder of the Owner role (`assertOwnerGivesPrices`), on
 * every path that gives one (an assignment, an invitation's roles, the guest Accountant's portal); ending stays free.
 */

export const ASSIGNMENT_SELECT = {
  id: true,
  userId: true,
  roleId: true,
  allCompanies: true,
  companyIds: true,
  siteIds: true,
  partyIds: true,
  validFrom: true,
  validTo: true,
  endedAt: true,
  version: true,
  role: { select: { key: true, name: true, permissions: true } },
} as const

type AssignmentRow = {
  id: string
  userId: string
  roleId: string
  allCompanies: boolean
  companyIds: string[]
  siteIds: string[]
  partyIds: string[]
  validFrom: Date
  validTo: Date | null
  endedAt: Date | null
  version: number
  role: { key: string; name: string; permissions: string[] }
}

export function assignmentViewOf(row: AssignmentRow, now: Date): AssignmentView {
  return {
    id: row.id,
    userId: row.userId,
    roleId: row.roleId,
    roleKey: row.role.key,
    roleName: row.role.name,
    allCompanies: row.allCompanies,
    companyIds: row.companyIds,
    siteIds: row.siteIds,
    partyIds: row.partyIds,
    validFrom: toUtcIso(row.validFrom),
    validTo: row.validTo ? toUtcIso(row.validTo) : null,
    endedAt: row.endedAt ? toUtcIso(row.endedAt) : null,
    live: isLive(row, now),
    version: row.version,
  }
}

/** What an audit row records of an assignment. */
export const assignmentAudit = (view: AssignmentView) => ({
  userId: view.userId,
  role: view.roleKey,
  allCompanies: view.allCompanies,
  companyIds: view.companyIds,
  siteIds: view.siteIds,
  partyIds: view.partyIds,
  validFrom: view.validFrom,
  validTo: view.validTo,
})

const at = (prefix: string, issues: readonly Issue[]): Issue[] => issues.map((issue) => ({ ...issue, path: `${prefix}${issue.path}` }))

interface Giving {
  readonly userId: string
  readonly now: Date
  readonly grantedById: string
  readonly assignerGrants: readonly Grant[]
}

/**
 * Gives a person these roles: the ONE way an office role comes to somebody (a role on their page, an invitation, a login opened again). Each is
 * checked by itself (createAssignment); then all the roles they hold are asked together whether money would show further than it was given
 * (./money-reach.ts). `path` prefixes the issue paths of each (`roles/0/`).
 */
export async function giveRoles(tx: CommandTx, inputs: readonly AssignmentInput[], options: Giving & { readonly path?: (index: number) => string }): Promise<AssignmentView[]> {
  const pathOf = options.path ?? (() => '')
  // A role that somebody edits at this moment is read as it is afterwards; then the person's roles stand still.
  await tx.$queryRaw`SELECT "id" FROM "Role" WHERE "id" = ANY(${inputs.map((input) => input.roleId).filter(isUuid)}::uuid[]) ORDER BY "id" FOR SHARE`
  await lockPeople(tx, [options.userId])
  const views: AssignmentView[] = []
  for (const [index, input] of inputs.entries()) views.push(await createAssignment(tx, input, { ...options, path: pathOf(index) }))
  const indexOf = new Map(views.map((view, index) => [view.id, index]))
  await assertMoneyStaysWhereGiven(tx, [options.userId], new Set(indexOf.keys()), options.now, (id) => `${pathOf(indexOf.get(id) ?? 0)}roleId`)
  return views
}

/**
 * Creates one assignment after checking the role, the scope (400) and that the assigner's own roles.assign grants
 * reach all of it (403). `path` prefixes the issue paths (`roles/0/`).
 */
async function createAssignment(
  tx: CommandTx,
  input: AssignmentInput,
  options: Giving & { readonly path?: string },
): Promise<AssignmentView> {
  const path = options.path ?? ''
  const scope = { allCompanies: input.allCompanies, companyIds: input.companyIds, siteIds: input.siteIds, partyIds: input.partyIds }
  const problems = at(path, scopeProblems(scope))
  const role = await tx.role.findUnique({ where: { id: input.roleId }, select: { key: true, system: true, audience: true, grains: true } })
  if (!role) problems.push({ path: `${path}roleId`, ...inWords('No role of the tenant has this id.', 'Questo ruolo non c’è.') })
  // B-W2b-162: a partner role goes to a partner's people from its Portal access (platform/auth/partners), never here.
  else if (role.audience === 'PARTNER') problems.push({ path: `${path}roleId`, ...inWords("A portal role is given to a customer's or supplier's people in its Portal access, not to office people.", 'Un ruolo del portale si dà alle persone di un cliente o di un fornitore, in Accesso al portale, non a quelle dell’ufficio.') })
  else if (role.audience !== 'OFFICE') problems.push({ path: `${path}roleId`, ...inWords('A floor role is given to floor workers (Floor → Workers), not to people.', 'Un ruolo di reparto si dà a chi lavora in reparto (Reparto → Operatori), non a quelle dell’ufficio.') })
  else if (role.system && !templateOf(role.key)) problems.push({ path: `${path}roleId`, ...inWords('This system role was retired; it gives nothing.', 'Questo ruolo di sistema non si usa più: non dà niente.') })
  if (!scope.allCompanies && scope.companyIds.length > 0) {
    const found = await tx.company.count({ where: { id: { in: [...scope.companyIds] }, status: 'ACTIVE' } })
    if (found !== new Set(scope.companyIds).size) problems.push({ path: `${path}companyIds`, ...inWords('Every company must be an active company of the tenant.', 'Ogni società deve essere una nostra società attiva.') })
  }
  const siteCompanies = await siteCompaniesOf(tx, scope.siteIds)
  if (scope.siteIds.length > 0) {
    const outside = [...siteCompanies.values()].some((companyId) => !scope.allCompanies && !scope.companyIds.includes(companyId))
    if (siteCompanies.size !== new Set(scope.siteIds).size || outside) problems.push({ path: `${path}siteIds`, ...inWords('Every site must be a site of the companies reached.', 'Ogni stabilimento deve essere di una delle società scelte.') })
  }
  const validFrom = input.validFrom ? new Date(input.validFrom) : options.now
  const validTo = input.validTo ? new Date(input.validTo) : null
  if (validTo && validTo.getTime() <= validFrom.getTime()) problems.push({ path: `${path}validTo`, ...inWords('The end must come after the start.', 'La fine viene dopo l’inizio.') })
  if (problems.length > 0) throw new ValidationError('The role assignment is not valid.', problems, 'Questo ruolo così non si può dare.')
  const wider = at(path, uncoveredScope(options.assignerGrants, scope, siteCompanies))
  if (wider.length > 0) throw new DomainError('forbidden', 'You can give roles only where your own right to give roles reaches.', wider, { en: 'You can give roles only where your own right to give roles reaches.', it: 'Puoi dare ruoli solo dove arriva il tuo permesso di darli.' })
  // B-CP-011: a role that sees prices only from the Owner (403 `<path>roleId/onlyOwnerGivesPrices`).
  await assertOwnerGivesPrices(tx, role!.grains, options.grantedById, options.now, `${path}roleId`)

  const row = await tx.roleAssignment.create({
    data: { id: newId(), userId: options.userId, roleId: input.roleId, ...scope, companyIds: [...scope.companyIds], siteIds: [...scope.siteIds], partyIds: [...scope.partyIds], validFrom, validTo, grantedById: options.grantedById, createdAt: options.now },
    select: ASSIGNMENT_SELECT,
  })
  return assignmentViewOf(row, options.now)
}

// ── B-CP-011 (customer page lane, the money wall; Owner O3): only the Owner gives prices ─────────────────────────────────
/** The person holds the Owner role now (a live assignment of the ready-made `owner` role). */
export async function holdsOwnerRole(client: FactoryClient | CommandTx, userId: string, now: Date): Promise<boolean> {
  return (await heldRoles(client, userId, now)).some((held) => held.system && held.roleKey === OWNER_TEMPLATE)
}

/**
 * Refuses (403, `<path>/onlyOwnerGivesPrices`, "Only the Owner gives a role that sees prices.") giving a role with these
 * grains when it holds the price grain and the giver does not hold the Owner role. Lowering and ending never ask this.
 */
export async function assertOwnerGivesPrices(tx: CommandTx, grains: readonly string[], giverId: string, now: Date, path: string): Promise<void> {
  if (!seesPrices(grains)) return
  const problems = priceGiverProblems(grains, await holdsOwnerRole(tx, giverId, now), path)
  if (problems.length > 0) throw new DomainError('forbidden', ONLY_OWNER_GIVES_PRICES.message, problems)
}
// ── end B-CP-011 ──

/** gh-b-1: refuses (403, `<path>/ownerOnly`) a change to the access of a person who holds the Owner role, by an actor who does not. */
export async function assertOwnerActsOnOwner(tx: CommandTx, targetUserId: string, actorId: string, now: Date, path: string): Promise<void> {
  if (!(await holdsOwnerRole(tx, targetUserId, now))) return
  if (await holdsOwnerRole(tx, actorId, now)) return
  throw new DomainError('forbidden', OWNER_ONLY.message, [{ path: `${path}/${OWNER_ONLY.code}`, message: OWNER_ONLY.message }])
}

/**
 * Refuses (403, `<path>/accountOutOfReach`) making a link into the account of a person who holds a role, now or from a day already set, over
 * a place this right of the presser does not reach: an administrator of one company never comes into the account of a person of another.
 * The whole of every role must be inside; a person who holds no role yet shows nothing.
 */
export async function assertReachesTheirRoles(tx: CommandTx, personId: string, grants: readonly Grant[], right: Permission, now: Date, path: string): Promise<void> {
  const person = (await heldRolesToCome(tx, [personId], now)).get(personId) ?? []
  const siteCompanies = await siteCompaniesOf(tx, person.flatMap((held) => held.scope.siteIds))
  if (person.every((held) => uncoveredScope(grants, held.scope, siteCompanies, right).length === 0)) return
  throw new DomainError('forbidden', ACCOUNT_OUT_OF_REACH.message, [{ path: `${path}/${ACCOUNT_OUT_OF_REACH.code}`, message: ACCOUNT_OUT_OF_REACH.message }])
}

/**
 * Refuses (403, `<path>/onlyOwnerSeesMoney`) opening a login for a person whose roles see money the presser does not see over the same
 * places, now or from a day already set, unless the presser is the Owner. A login that is opened again without its password and its code
 * app can be entered by who opened it: it must never show more money than that person sees already.
 */
export async function assertSeesTheirMoney(tx: CommandTx, personId: string, actorId: string, now: Date, path: string): Promise<void> {
  const person = (await heldRolesToCome(tx, [personId], now)).get(personId) ?? []
  if (person.every((held) => held.role.grains.length === 0)) return
  if (await holdsOwnerRole(tx, actorId, now)) return
  const missing = moneyNotHeld(await heldRoles(tx, actorId, now), person, await siteCompaniesOf(tx, person.flatMap((held) => held.scope.siteIds)))
  if (missing.length > 0) throw new DomainError('forbidden', ONLY_OWNER_SEES_MONEY.message, [{ path: `${path}/${ONLY_OWNER_SEES_MONEY.code}`, message: ONLY_OWNER_SEES_MONEY.message }])
}

/**
 * Ends the person's assignments that are live or still to start (a deactivation, a revoked or a new invitation), and
 * returns how many. No administrator check: the user-status machine guards the moves that remove one.
 */
export async function endAllAssignments(tx: CommandTx, userId: string, at: { now: Date; endedById: string }): Promise<number> {
  const { count } = await tx.roleAssignment.updateMany({
    where: { userId, endedAt: null, OR: [{ validTo: null }, { validTo: { gt: at.now } }] },
    data: { endedAt: at.now, endedById: at.endedById, version: { increment: 1 } },
  })
  return count
}

/** The company of each of these sites of the tenant (a site of another tenant is not found). */
export async function siteCompaniesOf(tx: CommandTx, siteIds: readonly string[]): Promise<Map<string, string>> {
  if (siteIds.length === 0) return new Map()
  const sites = await tx.site.findMany({ where: { id: { in: [...siteIds] } }, select: { id: true, companyId: true } })
  return new Map(sites.map((site) => [site.id, site.companyId]))
}

/** Refuses to end an assignment whose whole scope the ender's own roles.assign grants do not reach (403). */
export async function assertWithinAssignerScope(tx: CommandTx, row: AssignmentRow, assignerGrants: readonly Grant[]): Promise<void> {
  const scope = { allCompanies: row.allCompanies, companyIds: row.companyIds, siteIds: row.siteIds, partyIds: row.partyIds }
  const wider = uncoveredScope(assignerGrants, scope, await siteCompaniesOf(tx, row.siteIds))
  if (wider.length > 0) throw new DomainError('forbidden', 'You can end roles only where your own right to give roles reaches.', wider, { en: 'You can end roles only where your own right to give roles reaches.', it: 'Puoi togliere ruoli solo dove arriva il tuo permesso di darli.' })
}

/** Refuses to end the last administrator's administrator assignment (the tenant would have nobody to fix access). */
export async function assertKeepsAnAdmin(tx: CommandTx, row: AssignmentRow & { user: { status: string } }, now: Date): Promise<void> {
  if (row.user.status !== 'ACTIVE' || !isLive(row, now) || !isAdminAssignment({ permissions: row.role.permissions as never }, row)) return
  if ((await activeAdmins(tx, now, { assignmentId: row.id })).size === 0) {
    throw new InvalidStateError('This is the last administrator of the tenant: give an administrator role to someone else first.', 'È l’ultimo amministratore: prima da’ un ruolo di amministratore a qualcun altro.')
  }
}

/** The person's assignments, newest first (live and ended). */
export async function listAssignments(tx: CommandTx, userId: string, now: Date): Promise<AssignmentView[]> {
  const rows = await tx.roleAssignment.findMany({ where: { userId }, orderBy: [{ validFrom: 'desc' }, { id: 'desc' }], take: 200, select: ASSIGNMENT_SELECT })
  return rows.map((row) => assignmentViewOf(row, now))
}

/** The live assignments of each user (the user list). */
export async function liveAssignmentsOf(tx: CommandTx, userIds: readonly string[], now: Date): Promise<Map<string, AssignmentView[]>> {
  const rows = await tx.roleAssignment.findMany({ where: { userId: { in: [...userIds] }, ...liveAssignment(now) }, orderBy: [{ validFrom: 'asc' }, { id: 'asc' }], select: ASSIGNMENT_SELECT })
  const byUser = new Map<string, AssignmentView[]>()
  for (const row of rows) byUser.set(row.userId, [...(byUser.get(row.userId) ?? []), assignmentViewOf(row, now)])
  return byUser
}

/** The assignment, or a 404 (row-level security hides another tenant's). */
export async function findAssignment(tx: CommandTx, assignmentId: string) {
  const row = await tx.roleAssignment.findUnique({ where: { id: assignmentId }, select: { ...ASSIGNMENT_SELECT, user: { select: { status: true } } } })
  if (!row) throw new NotFoundError('Role assignment not found.')
  return row
}
