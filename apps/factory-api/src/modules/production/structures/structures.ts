import type { Prisma } from '@nexus/factory-db'
import { ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { anyOf, can, holds, scopeWhere } from '@nexus/factory-domain/core/permissions'
import { PRODUCTION_STRUCTURES_MANAGE, PRODUCTION_STRUCTURES_RULES } from '@nexus/factory-domain/production/structures/permissions'
import { STRUCTURE_REFUSALS } from '@nexus/factory-domain/production/structures/rules'
import { command, type CommandCaller, type CommandTx } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { refuse } from '../../people/employees/access'
import { officeContextOf } from '../../sales/orders/access'
import { companyOf, openOrdersOf, readsAt, roleWordsFor, rulesOfCompany, structureRows, structuresByIds, structuresWhere, type FitsNow, type StructureRecord } from './facts'
import { replanInCommand } from './replan'
// owr-s3-4 step 4 (R6 B6): the structure's own route ("1 · The route").
import { structureRoutes, type StructureRoute, type StructureRouteKind } from './route'

/**
 * Order structures (owb-ss6 step 6.2; build/briefs/owb-ss6.md § Shape; design § 5zj C planModal): a named way to handle an order —
 * its steps "as the product says" (v1), its teams (open teams of its company; the first is in charge when it gives them), its
 * office people (active office users). Kept by the production manager (production.structures.manage), read by holders of .manage
 * or .rules; closed and opened again, never deleted. One audit row per change (recordType OrderStructure) and one
 * production.order_structure_changed (gh-b-27: the live hint the office menu's Order structures number reads again on). A change, a
 * close or an opening again re-plans the teams a rule gave to the company's confirmed orders that are not printed (./replan.ts).
 *
 *   GET   /production/order-structures                 the screen's company's structures (open first) with the open orders that
 *                                                      follow each now (owb-ss-lm4b), may.manage
 *   GET   /production/order-structures/people          the office people a structure may name (the window's picker; fix list
 *                                                      item 9: under production.structures.manage, not /tasks/assignees)
 *   POST  /production/order-structures                 a new one (the screen's company, else its first team's)
 *   PATCH /production/order-structures/:structureId    name, teams, people, note (an open one only)
 *   POST  /production/order-structures/:structureId/close | reopen
 *
 * Refusals are 409s in words with `refusal/<CODE>` (STRUCTURE_REFUSALS): NAME_TAKEN, TEAM_NOT_OPEN, PERSON_NOT_OFFICE,
 * STRUCTURE_CLOSED, STRUCTURE_ALREADY_CLOSED, STRUCTURE_ALREADY_OPEN. The guards (OrderStructure_guard) are the last word.
 */

const RECORD = 'OrderStructure'
const NOT_FOUND = 'Order structure not found.'
const NOT_KEEPER = 'You may read the order structures but not change them: the production manager keeps them.'

/** A blank note is none. */
const noteOf = (note: string | null | undefined): string | null => (note === undefined || note === null || note.trim() === '' ? null : note.trim())

// ---- owr-s3-4 step 4 (R6 B6; design rules.js "1 · The route"): where a structure's steps come from -------------------------------

/** "1 · The route" as the body says it: As the product says · a ready-made route · Its own route (Build the route…). */
export type StructureRouteInput =
  | { readonly kind: 'PRODUCT' }
  | { readonly kind: 'TEMPLATE'; readonly templateId: string }
  | { readonly kind: 'OWN'; readonly steps: readonly { readonly departmentId: string; readonly minutes?: string | null | undefined }[] }

/** The words of a route refusal (409 with `refusal/<CODE>`). */
const ROUTE_WORDS = Object.freeze({
  ROUTE_TEMPLATE: 'Pick an open ready-made route of this company or of the whole factory.',
  ROUTE_DEPARTMENT: 'Each step names an open department of this company or of the whole factory.',
  ROUTE_EMPTY: 'Its own route has one step at least: add a department, or choose "As the product says".',
})

/** A structure's route as the rows show it (none read: "As the product says"). */
const routeView = (route: StructureRoute | undefined) => ({
  kind: (route?.kind ?? 'PRODUCT') as StructureRouteKind,
  // W2's shape (shared-asks 02:32 b): the ready-made route named, or null.
  template: route?.templateId ? { id: route.templateId, name: route.templateName ?? '', closed: route.templateClosed } : null,
  steps: (route?.steps ?? []).map((step) => ({ seq: step.seq, departmentId: step.departmentId, minutes: step.minutes })),
})

/** The audit's words of a route: its kind, its ready-made route, its steps (department and minutes). */
const auditedRoute = (route: StructureRoute | StructureRouteInput | undefined) =>
  route === undefined
    ? { kind: 'PRODUCT' }
    : 'templateName' in route
      ? { kind: route.kind, templateId: route.templateId, steps: route.kind === 'OWN' ? route.steps.map((step) => ({ departmentId: step.departmentId, minutes: step.minutes })) : [] }
      : { kind: route.kind, templateId: route.kind === 'TEMPLATE' ? route.templateId : null, steps: route.kind === 'OWN' ? route.steps.map((step) => ({ departmentId: step.departmentId, minutes: step.minutes ?? null })) : [] }

/**
 * Inside the structure's command: its route as the body says it. The steps are rewritten with the route (removed, then the new
 * ones written in order, 1, 2, 3…); a ready-made route is an OPEN one of the structure's company or of the whole factory; each own
 * step an OPEN department of the company or of the whole factory (the guards OrderStructure_route_check, OrderStructureStep_check
 * say it too). The lines that kept the structure at their print keep their snapshot (./keep.ts): nothing printed moves.
 */
async function writeRoute(tx: CommandTx, structure: { readonly id: string; readonly companyId: string }, route: StructureRouteInput, actorId: string, now: Date): Promise<void> {
  if (route.kind === 'TEMPLATE') {
    const template = await tx.routeTemplate.findUnique({ where: { id: route.templateId }, select: { companyId: true, status: true } })
    if (!template || template.status !== 'OPEN' || (template.companyId !== null && template.companyId !== structure.companyId)) refuse('ROUTE_TEMPLATE', ROUTE_WORDS.ROUTE_TEMPLATE, 'route/templateId')
  }
  if (route.kind === 'OWN') {
    if (route.steps.length === 0) refuse('ROUTE_EMPTY', ROUTE_WORDS.ROUTE_EMPTY, 'route/steps')
    const wanted = [...new Set(route.steps.map((step) => step.departmentId))]
    const open = await tx.department.findMany({ where: { id: { in: wanted }, status: 'ACTIVE', OR: [{ companyId: null }, { companyId: structure.companyId }] }, select: { id: true } })
    if (open.length !== wanted.length) refuse('ROUTE_DEPARTMENT', ROUTE_WORDS.ROUTE_DEPARTMENT, 'route/steps')
  }
  await tx.orderStructureStep.deleteMany({ where: { structureId: structure.id } })
  await tx.orderStructure.update({ where: { id: structure.id }, data: { routeKind: route.kind, routeTemplateId: route.kind === 'TEMPLATE' ? route.templateId : null, updatedAt: now }, select: { id: true } })
  if (route.kind === 'OWN') {
    await tx.orderStructureStep.createMany({
      data: route.steps.map((step, index) => ({ id: newId(), companyId: structure.companyId, structureId: structure.id, seq: index + 1, departmentId: step.departmentId, minutes: step.minutes ?? null, createdAt: now, updatedAt: now, createdById: actorId })),
    })
  }
}

/** The rows with their route ("1 · The route"). */
async function rowsWithRoutes(client: Parameters<typeof structureRows>[0], structures: readonly StructureRecord[]) {
  const rows = await structureRows(client, structures)
  const routeById = await structureRoutes(client, structures.map((structure) => structure.id))
  return rows.map((row) => ({ ...row, route: routeView(routeById.get(row.id)) }))
}
// ---- end owr-s3-4 ----------------------------------------------------------------------------------------------------------

/** One structure the caller reads (else 404) and keeps (else 403). */
async function keptStructure(caller: CommandCaller, context: OfficeContext, structureId: string): Promise<StructureRecord> {
  const structure = (await caller.withClient((client) => structuresByIds(client, [structureId]))).get(structureId)
  if (!structure || !readsAt(context, structure)) throw new NotFoundError(NOT_FOUND)
  if (!can(actorOf(context), PRODUCTION_STRUCTURES_MANAGE, { companyId: structure.companyId })) throw new ForbiddenError(NOT_KEEPER)
  return structure
}

/** One structure's change at a time per company (the open names are compared, then written). */
const lockCompany = (tx: CommandTx, companyId: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`factory.order-structures|${companyId}`}::text, 0))`

/**
 * What is wrong with a structure's name, teams and people (refused in words, first problem first): the name free among the
 * company's open structures; each team of the company and open (one already named may since have closed); each person an
 * office user, active (one already named may since have left).
 */
async function checkStructure(tx: CommandTx, companyId: string, next: { readonly name: string; readonly teamIds: readonly string[]; readonly peopleUserIds: readonly string[] }, before: StructureRecord | null): Promise<void> {
  const taken = await tx.orderStructure.findFirst({ where: { companyId, closedAt: null, name: { equals: next.name, mode: 'insensitive' }, ...(before ? { NOT: { id: before.id } } : {}) }, select: { id: true } })
  if (taken) refuse('NAME_TAKEN', STRUCTURE_REFUSALS.NAME_TAKEN, 'name')
  const teams = next.teamIds.length === 0 ? [] : await tx.team.findMany({ where: { id: { in: [...next.teamIds] } }, select: { id: true, companyId: true, status: true } })
  for (const teamId of next.teamIds) {
    const team = teams.find((row) => row.id === teamId)
    if (!team || team.companyId !== companyId || (team.status !== 'ACTIVE' && !(before?.teamIds ?? []).includes(teamId))) refuse('TEAM_NOT_OPEN', STRUCTURE_REFUSALS.TEAM_NOT_OPEN, 'teamIds')
  }
  const people = next.peopleUserIds.length === 0 ? [] : await tx.user.findMany({ where: { id: { in: [...next.peopleUserIds] } }, select: { id: true, status: true, audience: true } })
  for (const userId of next.peopleUserIds) {
    const person = people.find((row) => row.id === userId)
    if (!person || person.audience !== 'OFFICE' || (person.status !== 'ACTIVE' && !(before?.peopleUserIds ?? []).includes(userId))) refuse('PERSON_NOT_OFFICE', STRUCTURE_REFUSALS.PERSON_NOT_OFFICE, 'peopleUserIds')
  }
}

/** The row of one structure, read in the command's transaction. */
async function rowOf(tx: CommandTx, structureId: string) {
  const structure = (await structuresByIds(tx, [structureId])).get(structureId)!
  return (await rowsWithRoutes(tx, [structure]))[0]! // owr-s3-4: with its route
}

const audited = (structure: Pick<StructureRecord, 'name' | 'teamIds' | 'peopleUserIds' | 'note'>) => ({ name: structure.name, teamIds: [...structure.teamIds], peopleUserIds: [...structure.peopleUserIds], note: structure.note })

/** GET /production/order-structures. */
export async function listStructures(caller: CommandCaller) {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  if (!holds(actor, PRODUCTION_STRUCTURES_MANAGE) && !holds(actor, PRODUCTION_STRUCTURES_RULES)) throw new ForbiddenError()
  return caller.withClient(async (client) => {
    const columns = { company: 'companyId' } as const
    const scope = anyOf([scopeWhere(actor, PRODUCTION_STRUCTURES_MANAGE, columns), scopeWhere(actor, PRODUCTION_STRUCTURES_RULES, columns)]) as Prisma.OrderStructureWhereInput
    const where: Prisma.OrderStructureWhereInput = context.companyId ? { AND: [scope, { companyId: context.companyId }] } : scope
    const structures = await structuresWhere(client, where)
    const ordered = [...structures.filter((structure) => !structure.closed), ...structures.filter((structure) => structure.closed)]
    // owb-ss-lm4b (prototype planUse): the open orders that follow each structure now, read per company over the orders the caller sees.
    const following = new Map<string, FitsNow>()
    for (const companyId of [...new Set(ordered.filter((structure) => !structure.closed).map((structure) => structure.companyId))]) {
      const open = await openOrdersOf(client, companyId, await rulesOfCompany(client, companyId), (order) => readsAt(context, order))
      for (const [structureId, entry] of open.byStructure) following.set(structureId, entry)
    }
    return {
      structures: (await rowsWithRoutes(client, ordered)).map((row) => ({ ...row, openOrders: following.get(row.id) ?? { count: 0, orders: [] } })), // owr-s3-4: with its route
      may: { manage: context.companyId ? can(actor, PRODUCTION_STRUCTURES_MANAGE, { companyId: context.companyId }) : holds(actor, PRODUCTION_STRUCTURES_MANAGE) },
    }
  })
}

/** The most people GET /production/order-structures/people reads (by name). */
export const STRUCTURE_PEOPLE_MAX = 500

/**
 * GET /production/order-structures/people: the people a structure may name — exactly what checkStructure accepts, ACTIVE office
 * users — by name, for the one who keeps the structures (production.structures.manage over the screen's company, else anywhere).
 * Names and each one's role word (owb-ss-lm4c: the names of the office roles they hold) — never a personal field.
 */
export async function structurePeople(caller: CommandCaller) {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  if (context.companyId ? !can(actor, PRODUCTION_STRUCTURES_MANAGE, { companyId: context.companyId }) : !holds(actor, PRODUCTION_STRUCTURES_MANAGE)) throw new ForbiddenError(NOT_KEEPER)
  return caller.withClient(async (client) => {
    const users = await client.user.findMany({ where: { status: 'ACTIVE', audience: 'OFFICE' }, orderBy: [{ displayName: 'asc' }, { id: 'asc' }], take: STRUCTURE_PEOPLE_MAX, select: { id: true, displayName: true } })
    const roles = await roleWordsFor(client, users.map((user) => user.id))
    return { people: users.map((user) => ({ id: user.id, name: user.displayName, role: roles.get(user.id) ?? '' })), complete: users.length < STRUCTURE_PEOPLE_MAX }
  })
}

/** POST /production/order-structures. */
export async function createStructure(caller: CommandCaller, body: { readonly name: string; readonly teamIds: readonly string[]; readonly peopleUserIds: readonly string[]; readonly note?: string | undefined; /* owr-s3-4 */ readonly route?: StructureRouteInput | undefined }, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const teamIds = [...new Set(body.teamIds)]
  const peopleUserIds = [...new Set(body.peopleUserIds)]
  const companyId = await caller.withClient(async (client) => {
    const firstId = teamIds[0]
    const firstTeam = firstId ? await client.team.findUnique({ where: { id: firstId }, select: { companyId: true } }) : null
    return companyOf(client, context, [PRODUCTION_STRUCTURES_MANAGE], firstTeam?.companyId ?? null)
  })
  if (!can(actorOf(context), PRODUCTION_STRUCTURES_MANAGE, { companyId })) throw new ForbiddenError(NOT_KEEPER)
  return command(caller, { name: 'production.createOrderStructure', idempotencyKey, input: body }, async (tools) => {
    const { tx, now } = tools
    await lockCompany(tx, companyId)
    const next = { name: body.name, teamIds, peopleUserIds, note: noteOf(body.note) }
    await checkStructure(tx, companyId, next, null)
    const id = newId()
    await tx.orderStructure.create({ data: { id, companyId, name: next.name, teamIds, peopleUserIds, note: next.note, createdAt: now, updatedAt: now, createdById: context.actorId }, select: { id: true } })
    // owr-s3-4 (B6): born "As the product says" (the column's default); another route as the body says.
    if (body.route && body.route.kind !== 'PRODUCT') await writeRoute(tx, { id, companyId }, body.route, context.actorId, now)
    tools.audit({ action: 'production.createOrderStructure', recordType: RECORD, recordId: id, companyId, after: { ...audited(next), route: auditedRoute(body.route) } })
    // gh-b-27: the live hint (the office menu's Order structures number reads again on it).
    tools.emit({ type: 'production.order_structure_changed', subject: id, companyId, payload: { structureId: id, ruleId: null, partyIds: [], change: 'CREATED' } })
    return rowOf(tx, id)
  })
}

/** PATCH /production/order-structures/:structureId. */
export async function updateStructure(
  caller: CommandCaller,
  structureId: string,
  body: { readonly version: number; readonly name?: string | undefined; readonly teamIds?: readonly string[] | undefined; readonly peopleUserIds?: readonly string[] | undefined; readonly note?: string | null | undefined; /* owr-s3-4 */ readonly route?: StructureRouteInput | undefined },
  idempotencyKey?: string,
) {
  const context = officeContextOf(caller)
  const seen = await keptStructure(caller, context, structureId)
  const { result } = await command(caller, { name: 'production.updateOrderStructure', idempotencyKey, input: { structureId, ...body }, record: { type: 'OrderStructure', id: structureId, expectedVersion: body.version } }, async (tools) => {
    const { tx, now } = tools
    await lockCompany(tx, seen.companyId)
    const before = (await structuresByIds(tx, [structureId])).get(structureId)!
    if (before.closed) refuse('STRUCTURE_CLOSED', STRUCTURE_REFUSALS.STRUCTURE_CLOSED)
    const next = {
      name: body.name ?? before.name,
      teamIds: body.teamIds ? [...new Set(body.teamIds)] : [...before.teamIds],
      peopleUserIds: body.peopleUserIds ? [...new Set(body.peopleUserIds)] : [...before.peopleUserIds],
      note: body.note === undefined ? before.note : noteOf(body.note),
    }
    await checkStructure(tx, before.companyId, next, before)
    await tx.orderStructure.update({ where: { id: structureId }, data: { name: next.name, teamIds: next.teamIds, peopleUserIds: next.peopleUserIds, note: next.note, updatedAt: now }, select: { id: true } })
    // owr-s3-4 (B6): "1 · The route" — written with its steps when the body names it.
    const routeBefore = body.route ? (await structureRoutes(tx, [structureId])).get(structureId) : undefined
    if (body.route) await writeRoute(tx, { id: structureId, companyId: before.companyId }, body.route, context.actorId, now)
    tools.audit({
      action: 'production.updateOrderStructure',
      recordType: RECORD,
      recordId: structureId,
      companyId: before.companyId,
      before: { ...audited(before), ...(body.route ? { route: auditedRoute(routeBefore) } : {}) },
      after: { ...audited(next), ...(body.route ? { route: auditedRoute(body.route) } : {}) },
    })
    // gh-b-27: the live hint (the office menu's Order structures number reads again on it).
    tools.emit({ type: 'production.order_structure_changed', subject: structureId, companyId: before.companyId, payload: { structureId, ruleId: null, partyIds: [], change: 'CHANGED' } })
    await replanInCommand(tools, { companyId: before.companyId }, context.actorId, 'production.updateOrderStructure')
    return rowOf(tx, structureId)
  })
  return result
}

/** POST /production/order-structures/:structureId/close and …/reopen: closed (no new rule or order by hand names it) or open again. */
export async function closeStructure(caller: CommandCaller, structureId: string, open: boolean, body: { readonly version?: number | undefined } | undefined, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const seen = await keptStructure(caller, context, structureId)
  const name = open ? 'production.reopenOrderStructure' : 'production.closeOrderStructure'
  const expected = body?.version
  const { result } = await command(caller, { name, idempotencyKey, input: { structureId, open, version: expected ?? null }, record: { type: 'OrderStructure', id: structureId, ...(expected !== undefined ? { expectedVersion: expected } : {}) } }, async (tools) => {
    const { tx, now } = tools
    await lockCompany(tx, seen.companyId)
    const before = (await structuresByIds(tx, [structureId])).get(structureId)!
    if (open && !before.closed) refuse('STRUCTURE_ALREADY_OPEN', STRUCTURE_REFUSALS.STRUCTURE_ALREADY_OPEN)
    if (!open && before.closed) refuse('STRUCTURE_ALREADY_CLOSED', STRUCTURE_REFUSALS.STRUCTURE_ALREADY_CLOSED)
    // Opened again: its name must still be free among the open structures.
    if (open) {
      const taken = await tx.orderStructure.findFirst({ where: { companyId: before.companyId, closedAt: null, name: { equals: before.name, mode: 'insensitive' }, NOT: { id: structureId } }, select: { id: true } })
      if (taken) refuse('NAME_TAKEN', STRUCTURE_REFUSALS.NAME_TAKEN, 'name')
    }
    await tx.orderStructure.update({ where: { id: structureId }, data: open ? { closedAt: null, closedById: null, updatedAt: now } : { closedAt: now, closedById: context.actorId, updatedAt: now }, select: { id: true } })
    tools.audit({ action: name, recordType: RECORD, recordId: structureId, companyId: before.companyId, before: { closed: before.closed }, after: { closed: !open } })
    // gh-b-27: the live hint (a rule of a closed structure is not used: the menu's Order structures number reads again on it).
    tools.emit({ type: 'production.order_structure_changed', subject: structureId, companyId: before.companyId, payload: { structureId, ruleId: null, partyIds: [], change: open ? 'OPENED' : 'CLOSED' } })
    await replanInCommand(tools, { companyId: before.companyId }, context.actorId, name)
    return rowOf(tx, structureId)
  })
  return result
}
