import type { FastifyRequest } from 'fastify'
import type { FactoryClient } from '@nexus/factory-db'
import { GRAIN_DESCRIPTIONS, GRAINS, isGrain, type Grain } from '@nexus/factory-domain/auth/grains/grains'
import { FACTORY_PERMISSIONS } from '@nexus/factory-domain/auth/permissions/catalogue'
import {
  ADMIN_PERMISSION,
  contentChange,
  customKey,
  customKeyProblems,
  normalizeContent,
  roleProblems,
  templateAdds,
  widens,
} from '@nexus/factory-domain/auth/roles/roles'
import { beyondMaker, CUSTOM_ROLE_REFUSALS, customContentRefusals, OWNER_TEMPLATE } from '@nexus/factory-domain/auth/roles/custom'
import { ROLE_REFUSAL_ISSUES } from '@nexus/factory-domain/auth/roles/refusals'
import type { RoleContent } from '@nexus/factory-domain/auth/roles/templates'
import { ROLE_TEMPLATES, templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { inWords, ConflictError, DomainError, ForbiddenError, InvalidStateError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { TWO_FACTOR_REFUSALS, twoFactorRefusal, type TwoFactorRefusal } from '@nexus/factory-domain/ops/two-factor'
import type { CommandTx } from '../../../core/command'
import { requireContext, type OfficeContext } from '../../../core/context'
import { weigh } from '../../admin/security/two-factor'
import { requireStepUp } from '../office/account'
import type { OfficeAuth } from '../sessions/office-auth'
import { activeAdmins, heldRoles, liveAssignment } from './access'
import { assertMoneyStaysWhereGiven, lockPeople, stillShows } from './money-reach'
import { assertKeepsAnAdmin, assertOwnerActsOnOwner, assertOwnerGivesPrices, assertWithinAssignerScope, assignmentAudit, assignmentViewOf, ASSIGNMENT_SELECT, giveRoles, findAssignment, listAssignments } from './assignments'
import type { AssignBody, CreateRoleBody, EditRoleBody, EndAssignmentBody } from './contract'
import { syncRolesInCommand } from './sync'
import { isOutdated, systemRoleChanges } from './system-roles'
import { assertEveryCustomer, readsPeopleWithRoles } from '../every-customer'

/**
 * Roles and assignments (plan A1 §3.11; features PLT-029, PLT-030, PLT-032). Every change is ONE command with its
 * audit rows, needs a step-up (A1 §3.10: user and role changes; B-W2b-404: a custom role's edit only when it raises
 * rights or changes the two-factor rule), and:
 *   - a system role is never edited (copy it into a custom role); a custom role's edit says what it adds and removes;
 *   - a person gives and ends roles only within their own roles.assign scope (companies, sites, parties);
 *   - nobody gives themselves a role, ends their own, or edits a role they hold (separation of duties): another
 *     administrator does it;
 *   - the tenant keeps an administrator (a person with roles.assign over every company): the last one's assignment is
 *     not ended, and roles.assign is not taken away from the role that makes the last one;
 *   - B-W2b-404 (PLT-031): a custom role never holds more than the person who makes it (an edit adds only what the
 *     editor holds), never the owner's every() (the owner role is not copied), and is archived, never deleted
 *     (roles/custom: archive, restore, the review of a change);
 *   - B-CP-011 (the money wall, Owner O3): a role that sees prices is made (a custom role with the price grain), widened
 *     (an edit adding it: its holders would see prices) and given (assignments.ts) only by the Owner: 403
 *     `body/grains/price/onlyOwnerGivesPrices` or `roleId/onlyOwnerGivesPrices`; every such role asks for two-factor.
 */

const officeContextOf = (request: FastifyRequest): OfficeContext => requireContext(request) as OfficeContext
const isUniqueViolation = (error: unknown): boolean => (error as { code?: unknown } | null)?.code === 'P2002'

export const ROLE_SELECT = {
  id: true,
  key: true,
  name: true,
  description: true,
  system: true,
  basedOn: true,
  requireMfa: true,
  requireMfaSince: true,
  permissions: true,
  grains: true,
  version: true,
  audience: true,
  archivedAt: true,
} as const

type RoleRow = { id: string; key: string; name: string; description: string | null; system: boolean; basedOn: string | null; requireMfa: boolean; requireMfaSince: Date | null; permissions: string[]; grains: string[]; version: number; audience: 'OFFICE' | 'FLOOR'; archivedAt: Date | null }

/**
 * W2b (B-W2b-152): RoleAudience has PARTNER too. These routes keep office and floor roles; a partner role (given to
 * partner users, bound to their party) is the portal's (B-W2b-162), so here it is not found.
 */
function staffRole<T extends { audience: string }>(row: T | null): (T & { audience: 'OFFICE' | 'FLOOR' }) | null {
  return row !== null && (row.audience === 'OFFICE' || row.audience === 'FLOOR') ? (row as T & { audience: 'OFFICE' | 'FLOOR' }) : null
}

const mutable = (adds: { readonly permissionsAdded: readonly string[]; readonly grainsAdded: readonly Grain[] }) => ({
  permissionsAdded: [...adds.permissionsAdded],
  grainsAdded: [...adds.grainsAdded],
})

function roleViewOf(row: RoleRow, holders: number) {
  const grains = row.grains.filter(isGrain)
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    description: row.description,
    system: row.system,
    basedOn: row.basedOn,
    audience: row.audience === 'FLOOR' ? ('floor' as const) : ('office' as const),
    requireMfa: row.requireMfa,
    requireMfaSince: row.requireMfaSince ? toUtcIso(row.requireMfaSince) : null,
    permissions: row.permissions,
    grains,
    version: row.version,
    archivedAt: row.archivedAt ? toUtcIso(row.archivedAt) : null,
    holders,
    outdated: row.system && isOutdated(row),
    templateAdds: row.system ? { permissionsAdded: [], grainsAdded: [] } : mutable(templateAdds({ basedOn: row.basedOn, permissions: row.permissions as Permission[], grains })),
  }
}

export async function roleWithHolders(client: FactoryClient | CommandTx, roleId: string, now: Date) {
  const row = staffRole(await client.role.findUnique({ where: { id: roleId }, select: { ...ROLE_SELECT, _count: { select: { assignments: { where: liveAssignment(now) } } } } }))
  if (!row) throw new NotFoundError('Role not found.')
  return roleViewOf(row, row._count.assignments)
}

/**
 * B-W2b-404: a template the caller may copy into a custom role (New role): an office one, not the owner's, and nothing in
 * it the caller does not hold.
 */
function copyable(template: (typeof ROLE_TEMPLATES)[number], grants: OfficeContext['grants']): boolean {
  if (template.audience !== 'office' || template.key === OWNER_TEMPLATE) return false
  const beyond = beyondMaker(template, grants)
  return beyond.permissions.length === 0 && beyond.grains.length === 0
}

export function listTemplates(request: FastifyRequest) {
  const context = officeContextOf(request)
  return {
    templates: ROLE_TEMPLATES.map((template) => ({
      key: template.key,
      audience: template.audience,
      name: template.name,
      description: template.description,
      requireMfa: template.requireMfa,
      permissions: [...template.permissions],
      grains: [...template.grains],
      copyable: copyable(template, context.grants),
    })),
    permissions: FACTORY_PERMISSIONS.assignable.map(({ name, area, description, risk }) => ({ name, area, description, risk })),
    grains: GRAINS.map((grain) => ({ grain, description: GRAIN_DESCRIPTIONS[grain] })),
  }
}

export async function listRoles(auth: OfficeAuth, request: FastifyRequest) {
  const now = auth.clock.now()
  const rows = await request.withClient((client) =>
    client.role.findMany({
      where: { audience: { in: ['OFFICE', 'FLOOR'] } },
      orderBy: [{ system: 'desc' }, { name: 'asc' }, { id: 'asc' }],
      take: 500,
      select: { ...ROLE_SELECT, _count: { select: { assignments: { where: liveAssignment(now) } } } },
    }),
  )
  return { roles: rows.flatMap((found) => {
    const row = staffRole(found)
    return row ? [roleViewOf(row, row._count.assignments)] : []
  }) }
}

/** The content a create or an edit asks for, checked (400 with the paths of the problems). */
function checkedContent(content: { name: string; requireMfa: boolean; permissions: readonly string[]; grains: readonly string[] }) {
  const issues = roleProblems({ ...content, permissions: content.permissions as Permission[], grains: content.grains as Grain[] })
  if (issues.length > 0) throw new ValidationError('The role is not valid.', issues, 'Il ruolo non va bene.')
  return normalizeContent({ ...content, permissions: [...content.permissions] as Permission[], grains: content.grains.filter(isGrain) })
}

export async function createRole(auth: OfficeAuth, request: FastifyRequest, body: CreateRoleBody) {
  const context = officeContextOf(request)
  requireStepUp(auth, request)
  const keyIssues = customKeyProblems(body.key)
  if (keyIssues.length > 0) throw new ValidationError('The key is not valid.', keyIssues, 'Il codice del ruolo non va bene.')
  const source = body.basedOn === undefined ? undefined : templateOf(body.basedOn)
  if (body.basedOn !== undefined && !source) throw new ValidationError('No template has this key.', [{ path: 'basedOn', ...inWords('Expected a template key.', 'Scegli un modello dall’elenco.') }], 'Nessun modello ha questo codice.')
  if (source && source.audience !== 'office') throw new ValidationError('Custom roles are office roles; a floor template cannot be copied.', [{ path: 'basedOn', ...inWords('Expected an office template.', 'Scegli un modello dell’ufficio.') }], 'I ruoli personalizzati sono dell’ufficio: un modello di reparto non si copia.')
  if (source?.key === OWNER_TEMPLATE) throw new ValidationError(CUSTOM_ROLE_REFUSALS.ownerCopy, [{ path: 'body/basedOn/ownerCopy', message: CUSTOM_ROLE_REFUSALS.ownerCopy }])
  const content = checkedContent({
    name: body.name,
    requireMfa: body.requireMfa ?? source?.requireMfa ?? false,
    permissions: body.permissions ?? source?.permissions ?? [],
    grains: body.grains ?? source?.grains ?? [],
  })
  assertWithinMaker(null, content, context)
  const id = newId()
  const key = customKey(body.key)
  try {
    const { result } = await auth.command(context, { name: 'roles.create', input: body }, async ({ tx, now, audit }) => {
      // B-CP-011: a role that sees prices is made only by the Owner.
      await assertOwnerGivesPrices(tx, content.grains, context.actorId, now, 'body/grains/price')
      await tx.role.create({
        data: { id, key, name: content.name, description: body.description ?? null, basedOn: source?.key ?? null, requireMfa: content.requireMfa, requireMfaSince: content.requireMfa ? now : null, permissions: content.permissions, grains: content.grains, createdAt: now, createdById: context.actorId },
      })
      audit({ recordType: 'Role', recordId: id, after: { key, name: content.name, basedOn: source?.key ?? null, requireMfa: content.requireMfa, permissions: content.permissions, grains: content.grains } })
      return roleWithHolders(tx, id, now)
    })
    return result
  } catch (error) {
    if (isUniqueViolation(error)) throw new ConflictError('A role with this key exists already.', 'C’è già un ruolo con questo codice.')
    throw error
  }
}

/**
 * B-W2b-24 (B-W2a-36 note): PATCH /auth/roles applies the two-factor rules of Security & health to a requireMfa change —
 * a role that sees prices, costs or margins after the edit keeps asking (its content; prices since B-CP-011), and the change never leaves the tenant
 * with no administrator able to work (the lock-out rule, weighed on the committed state as the Security command does).
 * Holding the role is refused before (nobody edits a role they hold). 409 with `body/requireMfa/<code>` (the codes of
 * factory-domain ops/two-factor: the web says its own words).
 */
async function assertTwoFactorChange(tx: CommandTx, before: RoleRow, after: { readonly requireMfa: boolean; readonly grains: readonly Grain[] }, actorId: string, now: Date): Promise<void> {
  const codes: TwoFactorRefusal[] = []
  const own = twoFactorRefusal({ id: before.id, key: before.key, system: before.system, audience: before.audience === 'FLOOR' ? 'floor' : 'office', requireMfa: before.requireMfa, grains: [...after.grains] }, after.requireMfa)
  if (own) codes.push(own)
  const weighed = await weigh(tx, { changes: [{ roleId: before.id, version: before.version, requireMfa: after.requireMfa }] }, actorId, now)
  if (weighed.refusals.some((refusal) => refusal.code === 'lockOut')) codes.push('lockOut')
  if (codes.length > 0) {
    throw new DomainError('conflict', TWO_FACTOR_REFUSALS[codes[0]!], codes.map((code) => ({ path: `body/requireMfa/${code}`, message: TWO_FACTOR_REFUSALS[code] })))
  }
}

/**
 * B-W2b-404 (PLT-031): a custom role never holds more than its maker (an edit: what it adds), never the owner's every().
 * 403 for what the person does not hold (`body/permissions/<permission>/beyondYou`), 400 for the owner's every().
 */
function assertWithinMaker(before: Pick<RoleContent, 'permissions' | 'grains'> | null, after: Pick<RoleContent, 'permissions' | 'grains'>, context: OfficeContext): void {
  const refusals = customContentRefusals(before, after, context.grants)
  if (refusals.length === 0) return
  if (refusals.some((issue) => issue.path.endsWith('/beyondYou'))) throw new DomainError('forbidden', CUSTOM_ROLE_REFUSALS.beyondYou, refusals)
  throw new ValidationError(CUSTOM_ROLE_REFUSALS.ownerEvery, refusals)
}

/**
 * B-W2b-404 (design admin.roles "Raising rights asks for a fresh code"): saving a custom role asks for a fresh code when it
 * gives something the role did not (a permission, a grain, two-factor no longer asked) or changes its two-factor rule at all
 * (B-W2a-36: both ways, as Security & health asks); a lower or equal role is saved without one.
 */
export const asksFreshCode = (before: Pick<RoleContent, 'permissions' | 'grains' | 'requireMfa'>, after: Pick<RoleContent, 'permissions' | 'grains' | 'requireMfa'>): boolean =>
  widens(before, after) || before.requireMfa !== after.requireMfa

export async function editRole(auth: OfficeAuth, request: FastifyRequest, roleId: string, body: EditRoleBody) {
  const context = officeContextOf(request)
  const { result } = await auth.command(
    context,
    { name: 'roles.edit', input: body, record: { type: 'Role', id: roleId, expectedVersion: body.version } },
    async ({ tx, now, audit, emit }) => {
      const before = staffRole(await tx.role.findUnique({ where: { id: roleId }, select: ROLE_SELECT }))
      if (!before) throw new NotFoundError('Role not found.')
      if (before.system) throw new InvalidStateError('A system role follows its template and cannot be edited; copy it into a custom role.', 'Un ruolo di sistema segue il suo modello e non si cambia: copialo in un ruolo personalizzato.')
      // No floor role is made by hand, so none gains a right to sign here: who starts to sign gets a new PIN (floor/workers.ts setWorkerRoles).
      if (before.audience === 'FLOOR') throw new InvalidStateError('A floor role follows its template and cannot be edited.', 'Un ruolo di reparto segue il suo modello e non si cambia.')
      // B-W2b-404: in words before anything else (the database refuses it too: 409 roles/ROLE_ARCHIVED).
      if (before.archivedAt !== null) throw new DomainError('conflict', CUSTOM_ROLE_REFUSALS.archived, [{ path: ROLE_REFUSAL_ISSUES.archived, message: CUSTOM_ROLE_REFUSALS.archived }])
      const held = await heldRoles(tx, context.actorId, now)
      if (held.some((entry) => entry.roleId === roleId)) throw new ForbiddenError('You hold this role: ask another administrator to edit it.', 'Questo ruolo è il tuo: chiedi a un altro amministratore di cambiarlo.')
      const after = checkedContent({
        name: body.name ?? before.name,
        requireMfa: body.requireMfa ?? before.requireMfa,
        permissions: body.permissions ?? before.permissions,
        grains: body.grains ?? before.grains,
      })
      const description = body.description === undefined ? before.description : body.description
      const beforeContent = { permissions: before.permissions as Permission[], grains: before.grains.filter(isGrain), requireMfa: before.requireMfa }
      assertWithinMaker(beforeContent, after, context)
      // B-CP-011: adding the price grain gives prices to every holder: only the Owner (removing it stays free).
      if (!beforeContent.grains.includes('price')) await assertOwnerGivesPrices(tx, after.grains, context.actorId, now, 'body/grains/price')
      if (asksFreshCode(beforeContent, after)) requireStepUp(auth, request)
      if (before.permissions.includes(ADMIN_PERMISSION) && !after.permissions.includes(ADMIN_PERMISSION)) {
        const others = await activeAdmins(tx, now, { roleId })
        const through = await activeAdmins(tx, now)
        if (through.size > 0 && others.size === 0) throw new InvalidStateError('This role makes the last administrators of the tenant; it keeps the right to give roles.', 'Con questo ruolo lavorano gli ultimi amministratori: tiene il permesso di dare ruoli.')
      }
      const mfaChanged = after.requireMfa !== before.requireMfa
      if (mfaChanged) await assertTwoFactorChange(tx, before, after, context.actorId, now)
      await tx.role.update({
        where: { id: roleId },
        data: {
          name: after.name,
          description,
          requireMfa: after.requireMfa,
          // B-W2b-24: the command's time, so the audit row and the column say the same (the database keeps it otherwise).
          ...(mfaChanged ? { requireMfaSince: after.requireMfa ? now : null } : {}),
          permissions: after.permissions,
          grains: after.grains,
        },
      })
      // It shows more now, or lets its holders read more: nobody of them may see money further than it was given.
      if (widens(beforeContent, after)) {
        const holding = await tx.roleAssignment.findMany({ where: { roleId, endedAt: null, OR: [{ validTo: null }, { validTo: { gt: now } }] }, select: { id: true, userId: true } })
        const people = [...new Set(holding.map((row) => row.userId))]
        await lockPeople(tx, people)
        await assertMoneyStaysWhereGiven(tx, people, new Set(holding.map((row) => row.id)), now, () => 'body', { named: readsPeopleWithRoles(request) })
      }
      if (mfaChanged) emit({ type: 'security.two_factor_changed', subject: roleId, payload: { roleId, requireMfa: after.requireMfa } })
      const change = contentChange({ permissions: before.permissions as Permission[], grains: before.grains.filter(isGrain) }, after)
      audit({
        recordType: 'Role',
        recordId: roleId,
        before: { name: before.name, description: before.description, requireMfa: before.requireMfa, permissions: before.permissions, grains: before.grains },
        after: { name: after.name, description, requireMfa: after.requireMfa, permissions: after.permissions, grains: after.grains, ...change },
        ...(body.reason ? { reason: body.reason } : {}),
      })
      // It shows less money now: whoever sees it all the same, through two others of their roles, is said.
      const lost = change.grainsRemoved
      const holders = lost.length === 0 ? [] : await tx.roleAssignment.findMany({ where: { roleId, endedAt: null, OR: [{ validTo: null }, { validTo: { gt: now } }] }, distinct: ['userId'], select: { userId: true } })
      return { ...(await roleWithHolders(tx, roleId, now)), stillShows: await stillShows(tx, holders.map((row) => row.userId), now, readsPeopleWithRoles(request), lost) }
    },
  )
  return result
}

export async function syncTemplates(auth: OfficeAuth, request: FastifyRequest) {
  const context = officeContextOf(request)
  requireStepUp(auth, request)
  const pending = await request.withClient((client) => systemRoleChanges(client))
  if (pending.length === 0) return { created: 0, updated: 0 }
  const { result } = await auth.command(context, { name: 'roles.syncTemplates', input: null }, syncRolesInCommand)
  return result
}

export async function userAssignments(auth: OfficeAuth, request: FastifyRequest, userId: string) {
  assertEveryCustomer(request, 'roles.view') // fix-pr-8
  const assignments = await request.withClient(async (client) => {
    const user = await client.user.findUnique({ where: { id: userId }, select: { id: true } })
    if (!user) throw new NotFoundError('User not found.')
    return listAssignments(client, userId, auth.clock.now())
  })
  return { assignments }
}

export async function assignRole(auth: OfficeAuth, request: FastifyRequest, userId: string, body: AssignBody) {
  const context = officeContextOf(request)
  assertEveryCustomer(request, 'roles.assign') // fix-pr-8
  requireStepUp(auth, request)
  if (userId === context.actorId) throw new ForbiddenError('You cannot give yourself a role: ask another administrator.', 'Non puoi dare un ruolo a te: chiedi a un altro amministratore.')
  const { reason, ...input } = body
  const { result } = await auth.command(context, { name: 'roles.assign', input: body }, async ({ tx, now, audit }) => {
    const user = await tx.user.findUnique({ where: { id: userId }, select: { status: true } })
    if (!user) throw new NotFoundError('User not found.')
    if (user.status === 'DEACTIVATED') throw new InvalidStateError('A deactivated user holds no roles; invite them again.', 'Un utente disattivato non ha ruoli: invitalo di nuovo.')
    const view = (await giveRoles(tx, [input], { userId, now, grantedById: context.actorId, assignerGrants: context.grants }))[0]!
    audit({ recordType: 'RoleAssignment', recordId: view.id, after: assignmentAudit(view), ...(reason ? { reason } : {}) })
    return view
  })
  return result
}

export async function endAssignment(auth: OfficeAuth, request: FastifyRequest, assignmentId: string, body: EndAssignmentBody) {
  const context = officeContextOf(request)
  requireStepUp(auth, request)
  const { result } = await auth.command(
    context,
    { name: 'roles.unassign', input: body, record: { type: 'RoleAssignment', id: assignmentId, expectedVersion: body.version } },
    async ({ tx, now, audit }) => {
      const row = await findAssignment(tx, assignmentId)
      if (row.userId === context.actorId) throw new ForbiddenError('You cannot end your own role: ask another administrator.', 'Non puoi toglierti un ruolo: chiedi a un altro amministratore.')
      if (row.endedAt !== null) throw new InvalidStateError('This role assignment has ended already.', 'Questo ruolo è già finito.')
      await assertWithinAssignerScope(tx, row, context.grants)
      if (row.role.key === OWNER_TEMPLATE) await assertOwnerActsOnOwner(tx, row.userId, context.actorId, now, 'assignmentId') // gh-b-1
      await assertKeepsAnAdmin(tx, row, now)
      const ended = await tx.roleAssignment.update({ where: { id: assignmentId }, data: { endedAt: now, endedById: context.actorId }, select: ASSIGNMENT_SELECT })
      const view = assignmentViewOf(ended, now)
      audit({ recordType: 'RoleAssignment', recordId: assignmentId, before: assignmentAudit(assignmentViewOf(row, now)), after: { endedAt: view.endedAt }, ...(body.reason ? { reason: body.reason } : {}) })
      return { ...view, stillShows: await stillShows(tx, [row.userId], now, readsPeopleWithRoles(request)) }
    },
  )
  return result
}
