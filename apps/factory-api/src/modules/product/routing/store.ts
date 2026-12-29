import type { FactoryClient } from '@nexus/factory-db'
import { saidOf, inWords, ConflictError, DomainError, ForbiddenError, InvalidStateError, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, type Actor, type Permission } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { RoutingView, StepView, StyleRouteView } from '@nexus/factory-domain/product/routing/contracts'
import { MINUTES_ROUND, routingMinutes } from '@nexus/factory-domain/product/routing/minutes'
import { sameMinutes } from '@nexus/factory-domain/product/routing/operations'
import { PRODUCT_ROUTING_VIEW } from '@nexus/factory-domain/product/routing/permissions'
import { editRefusal, finalStepOf, routeProblems, routingIssues, type StepData, type StepFields } from '@nexus/factory-domain/product/routing/rules'
import { departmentOfKind, OUTSIDE } from '@nexus/factory-domain/production/departments/kinds' // owb-pd2 2.2
import type { Subcontract } from '@nexus/factory-domain/product/routing/subcontract'
import { asMoney, markMoney } from '@nexus/factory-domain/money/marked'
import type { CommandCaller, CommandTools, CommandTx } from '../../../core/command'
import { actorOf, type RequestContext } from '../../../core/context'
import { ApiError } from '../../../core/errors'
import { bumpRevision, findRevision, lockStyleRow, revisionViewOf, STYLE_COLUMNS, type BomStyleRow, type LockedStyle, type RevisionRow } from '../bom/store'
import { contextOf, mayWrite } from '../materials/store'
import { readDepartments, readOperations, readSteps, readSubcontracts, readWorkshops, type OperationFacts, type RoutingDepartment, type StepRecord } from './read'
import { requireEditRule } from '../lifecycle/edit-rule'
import { styleScope } from '../styles/store' // B-PR-10
import { routeViewsOf } from '../routes/store' // owb-pd2 2.3: the revision's model and customer routes

/**
 * The routing's rows (factory-db `RoutingOperation`) and what they name (`Style`, `StyleRevision`, `Operation`): the
 * columns every read names (no relation selects: inside a transaction Prisma would send them at once on its one
 * connection), how they become the domain's steps and the routing view, who may see and write a style's routing, and
 * the locks its writes take.
 *
 * Lock order (the BOM's, B-W1-13): the style row first (`lockStyleRow`, FOR UPDATE), then the revision row by
 * compare-and-set of its version (`lockDraft`; the …_product_guards part trigger then takes it FOR SHARE, which this
 * transaction already holds), then the library operations a step names (FOR SHARE, in id order), then the steps. A
 * revision's BOM and routing are one versioned record: a BOM write and a routing write on one revision wait for each
 * other on the style row and the second fails on the version (409), never a deadlock. A library write locks only its
 * operation row, so it never waits for a style.
 *
 * A draft's steps are removed with DELETE: the runtime role holds it on RoutingOperation (ownership/product.json), and
 * the …_product_guards trigger allows it only while the revision is DRAFT. A step's place is unique per revision, so a
 * reorder parks the moving steps at their negative place first, then sets the new one.
 */

export { contextOf }
export { OPERATION_REF_COLUMNS, readOperations, readSteps, readSubcontracts, STEP_COLUMNS, type OperationFacts, type StepRecord } from './read'
// owb-pd2: the departments as the routing reads them (a leaf: modules/product/bom reads them too).
export { keptDepartmentId, readDepartments, usableDepartmentIds, type RoutingDepartment } from './read'

// ---- who may see and write ----------------------------------------------------------------------------------------------

/** The style as the caller may see its routing; another company's (outside the caller's grants) or another tenant's is not found. */
export async function readStyleFor(caller: CommandCaller, styleId: string): Promise<BomStyleRow> {
  const context = contextOf(caller)
  if (!isUuid(styleId)) throw new NotFoundError('Style not found.', 'Il modello non si trova.')
  const row = await caller.withClient((client) => client.style.findUnique({ where: { id: styleId }, select: STYLE_COLUMNS }))
  if (!row || !can(actorOf(context), PRODUCT_ROUTING_VIEW, styleScope(row))) throw new NotFoundError('Style not found.', 'Il modello non si trova.') // B-PR-10: its brand too
  return row
}

export async function readRevisionFor(caller: CommandCaller, styleId: string, revisionId: string): Promise<{ style: BomStyleRow; revision: RevisionRow }> {
  const style = await readStyleFor(caller, styleId)
  return { style, revision: await caller.withClient((client) => findRevision(client, styleId, revisionId)) }
}

export function assertMayWrite(context: RequestContext, permission: Permission, companyId: string | null): void {
  if (!mayWrite(actorOf(context), permission, companyId)) {
    throw new ForbiddenError(companyId === null ? 'The routing of a style for every company is changed only by a role over every company.' : undefined, companyId === null ? 'Il ciclo di un modello di tutte le società lo cambia solo chi lavora per tutte.' : undefined)
  }
}

// ---- reads --------------------------------------------------------------------------------------------------------------

/** Everything the routing view shows, read with one client. */
export interface LoadedRouting {
  readonly style: BomStyleRow
  readonly revision: RevisionRow
  readonly steps: readonly StepRecord[]
  readonly operations: ReadonlyMap<string, OperationFacts>
  readonly sizeLabels: ReadonlyMap<string, string | null>
  /** W2a: the subcontracted steps' details, by step id, and the workshops they name. */
  readonly subcontracts: ReadonlyMap<string, Subcontract>
  readonly workshops: ReadonlyMap<string, { readonly id: string; readonly code: string; readonly name: string }>
  /** owb-pd2 2.2: the tenant's departments (closed ones too: an old step may name one). */
  readonly departments: readonly RoutingDepartment[]
  /** owb-pd2 2.3: the revision's model and customer routes the reader may see. */
  readonly routes: readonly StyleRouteView[]
}

/** owb-pd2 2.2: a step's department — its own, else its kind's (an old released routing); null: outside, or none of that number. */
export function departmentOfStep<Department extends Pick<RoutingDepartment, 'id' | 'number'>>(step: Pick<StepFields, 'departmentId' | 'workCentreKind'>, departments: readonly Department[]): Department | null {
  if (step.departmentId) return departments.find((department) => department.id === step.departmentId) ?? null
  const number = departmentOfKind(step.workCentreKind)
  return number === OUTSIDE ? null : (departments.find((department) => department.number === number) ?? null)
}

/** `actor` (owb-pd2 2.3): the reader, whose brand reach filters the customer routes; null or left out: every route (a writer's answer). */
export async function loadRouting(client: FactoryClient | CommandTx, style: BomStyleRow, revision: RevisionRow, actor: Actor | null = null): Promise<LoadedRouting> {
  const steps = await readSteps(client, revision.id)
  const operations = await readOperations(client, steps.map((step) => step.operationId))
  const sizes = await client.size.findMany({ where: { scaleId: style.sizeScaleId, code: { in: style.sizes } }, select: { code: true, label: true } })
  const subcontracts = await readSubcontracts(client, revision.id)
  const workshops = await readWorkshops(client, subcontracts.values())
  const departments = await readDepartments(client)
  const routes = await routeViewsOf(client, revision.id, departments, actor)
  return { style, revision, steps, operations, sizeLabels: new Map(sizes.map((size) => [size.code, size.label])), subcontracts, workshops, departments, routes }
}

// ---- the view -----------------------------------------------------------------------------------------------------------

/** The routing of one revision (SCR-043): its steps, minutes, final operation and what the release check will say. */
export function routingViewOf(loaded: LoadedRouting): RoutingView {
  const { style, revision, steps, operations } = loaded
  const draft = revision.status === 'DRAFT'
  const check = draft ? routingIssues(steps, operations) : { blockers: [], warnings: [] }
  const final = finalStepOf(steps)
  const stepViews: StepView[] = steps.map((step) => {
    const operation = operations.get(step.operationId)
    if (!operation) throw new ApiError('internal_error', `Routing step operation ${step.operationId} was not read.`)
    const subcontract = loaded.subcontracts.get(step.id)
    return {
      id: step.id,
      seq: step.seq,
      operation: {
        id: operation.id,
        code: operation.code,
        name: operation.name,
        status: operation.status,
        machineType: operation.machineType,
        skill: operation.skill,
        standardMinutes: operation.standardMinutes,
      },
      code: step.code,
      name: step.name,
      nameI18n: step.nameI18n,
      workCentreKind: step.workCentreKind,
      standardMinutes: step.standardMinutes,
      differsFromLibrary: !sameMinutes(step.standardMinutes, operation.standardMinutes),
      scanRequired: step.scanRequired,
      final: final?.id === step.id,
      instructions: step.instructions,
      parallelGroup: step.parallelGroup ?? null,
      subcontract: subcontract
        ? {
            supplier: loaded.workshops.get(subcontract.supplierId) ?? { id: subcontract.supplierId, code: '', name: '' },
            pricePerPiece: asMoney('cost', subcontract.pricePerPiece),
            transitDays: subcontract.transitDays,
          }
        : null,
      version: step.version,
      createdAt: toUtcIso(step.createdAt),
      updatedAt: toUtcIso(step.updatedAt),
      department: ((department) => (department ? { id: department.id, number: department.number } : null))(departmentOfStep(step, loaded.departments)), // owb-pd2 2.2
    }
  })
  const minutes = routingMinutes(steps, style.sizes, MINUTES_ROUND)
  return {
    revision: revisionViewOf(revision),
    style: { id: style.id, code: style.code, name: style.name, companyId: style.companyId, status: style.status },
    sizes: style.sizes.map((code) => ({ code, label: loaded.sizeLabels.get(code) ?? code })),
    steps: stepViews,
    minutes: { ...minutes, byKind: minutes.byKind.map((entry) => ({ ...entry })), bySize: minutes.bySize.map((entry) => ({ ...entry })), subcontracted: loaded.subcontracts.size },
    finalStepId: final?.id ?? null,
    issues: check.blockers.map((issue) => ({ ...issue })),
    warnings: check.warnings.map((issue) => ({ ...issue })),
    editable: draft && style.status !== 'ARCHIVED',
    // owb-pd2 2.2: the route rules on the steps as they are (a step outside has no department: neither Packing nor Quality).
    rules: ((rules) => ({ errors: [...rules.errors], warnings: [...rules.warnings] }))(routeProblems(steps.map((step) => ({ departmentId: departmentOfStep(step, loaded.departments)?.id ?? '' })), loaded.departments)),
    routes: loaded.routes.map((route) => ({ ...route })), // owb-pd2 2.3
  }
}

/** The routing as the command left it (its answer). */
export async function routingViewInTx(tx: CommandTx, styleId: string, revisionId: string, actor: Actor | null = null): Promise<RoutingView> {
  const style = await tx.style.findUnique({ where: { id: styleId }, select: STYLE_COLUMNS })
  if (!style) throw new NotFoundError('Style not found.', 'Il modello non si trova.')
  return routingViewOf(await loadRouting(tx, style, await findRevision(tx, styleId, revisionId), actor))
}

// ---- locks and versions -------------------------------------------------------------------------------------------------

export interface LockedDraft {
  readonly style: LockedStyle
  readonly revisionId: string
  readonly revision: number
  /** The revision's version after this write. */
  readonly version: number
}

/**
 * The first step of every change to a draft's routing: the style row locked, the revision checked (a DRAFT of this
 * style, the style not archived: a clear 409 before the database's own refusal) and its version compared and set.
 */
export async function lockDraft(tools: CommandTools, styleId: string, revisionId: string, expectedVersion: number): Promise<LockedDraft> {
  const { tx, now } = tools
  const style = await lockStyleRow(tx, styleId)
  const row = await findRevision(tx, styleId, revisionId)
  const refusal = editRefusal(row, style.status)
  if (refusal) throw new InvalidStateError(refusal)
  // B-W2b-221: a write to a draft under the edit rule of the style's lifecycle state.
  await requireEditRule(tx, styleId, 'DRAFT')
  const version = await bumpRevision(tx, revisionId, expectedVersion, now)
  return { style, revisionId, revision: row.revision, version }
}

/** The library operations' rows FOR SHARE, in id order: none is archived or changed under a write that copies it. */
export async function lockOperations(tx: CommandTx, operationIds: readonly string[]): Promise<void> {
  const ids = [...new Set(operationIds)].filter(isUuid).sort()
  if (ids.length === 0) return
  await tx.$queryRaw`SELECT "id" FROM "Operation" WHERE "id" = ANY(${ids}::uuid[]) ORDER BY "id" FOR SHARE`
}

/** An operation a step of this style may be made from: of the style's company, or of every company. */
export const fitsStyle = (operation: Pick<OperationFacts, 'companyId'>, styleCompanyId: string | null): boolean => operation.companyId === null || operation.companyId === styleCompanyId

/**
 * A subcontracted step's workshop (W2a, PRD-120): a party with the SUBCONTRACTOR role, not blocked or archived, of the
 * style's company or of every company. Answers the problems, paths under `at`.
 */
export async function workshopProblems(tx: CommandTx, supplierId: string, styleCompanyId: string | null, at = 'body/subcontract/supplierId'): Promise<Issue[]> {
  const party = await tx.party.findUnique({ where: { id: supplierId }, select: { code: true, roles: true, status: true, companyId: true } })
  if (!party) return [{ path: at, ...inWords('No such workshop.', 'Questo laboratorio non c’è.') }]
  if (!party.roles.includes('SUBCONTRACTOR')) return [{ path: at, ...inWords(`${party.code} is not a workshop: give the party the SUBCONTRACTOR role first.`, `${party.code} non è un laboratorio: prima dagli il ruolo di terzista.`) }]
  if (party.status === 'BLOCKED' || party.status === 'ARCHIVED') return [{ path: at, ...inWords(`Workshop ${party.code} is ${party.status.toLowerCase()}.`, `Il laboratorio ${party.code} è ${party.status === 'BLOCKED' ? 'bloccato' : party.status === 'ARCHIVED' ? 'archiviato' : 'non attivo'}.`) }]
  if (party.companyId !== null && party.companyId !== styleCompanyId) return [{ path: at, ...inWords(`Workshop ${party.code} belongs to another company than the style's.`, `Il laboratorio ${party.code} è di un’altra società rispetto al modello.`) }]
  return []
}

/**
 * B-W2b-88: the BOM lines of the draft that name these steps (BomLine.routingSeq): a step a line uses is not removed (the
 * key refuses it, onDelete Restrict), so the command says which lines first, in a 409 with each line's path.
 */
export async function assertNoLinesUse(tx: CommandTx, revisionId: string, steps: readonly Pick<StepRecord, 'seq' | 'code'>[]): Promise<void> {
  if (steps.length === 0) return
  const lines = await tx.bomLine.findMany({ where: { revisionId, routingSeq: { in: steps.map((step) => step.seq) } }, select: { id: true, seq: true, routingSeq: true }, orderBy: { seq: 'asc' } })
  if (lines.length === 0) return
  const named = [...new Set(lines.map((line) => line.routingSeq!))].map((seq) => `${seq} (${steps.find((step) => step.seq === seq)?.code ?? ''})`)
  throw new DomainError(
    'conflict',
    `${lines.length} BOM line(s) say step ${named.join(', ')} uses them (lines ${lines.map((line) => line.seq).join(', ')}): tie them to another step or to none in the BOM first.`,
    lines.map((line) => ({ path: `bom/lines/${line.id}/routingSeq`, ...inWords(`BOM line ${line.seq} is used at step ${line.routingSeq}.`, `La riga di distinta ${line.seq} si usa alla fase ${line.routingSeq}.`) })), { en: `${lines.length} BOM line(s) say step ${named.join(', ')} uses them (lines ${lines.map((line) => line.seq).join(', ')}): tie them to another step or to none in the BOM first.`, it: `${lines.length} righe di distinta si usano alla fase ${named.join(', ')} (righe ${lines.map((line) => line.seq).join(', ')}): prima legale a un’altra fase, o a nessuna, nella distinta.` },
  )
}

/**
 * A draft revision's steps are named by work order operations only by mistake (a work order is released with a RELEASED
 * revision); while one does, its steps keep their places: a clear 409 before the reference's refusal.
 */
export async function assertNoWorkOrders(tx: CommandTx, revisionId: string): Promise<void> {
  const used = await tx.workOrderOperation.count({ where: { styleRevisionId: revisionId } })
  if (used > 0) throw new ConflictError(`Work orders name ${used} operation(s) of this draft's routing: its steps keep their places.`, `Alcuni ordini di lavoro usano già ${used} operazioni del ciclo di questa bozza: le sue fasi restano al loro posto.`)
}

export const prefixed = (issues: readonly Issue[], at = 'body'): Issue[] => issues.map((issue) => ({ path: `${at}/${issue.path}`, ...saidOf(issue) }))
export const invalid = (issues: readonly Issue[], what = 'routing step'): ValidationError => new ValidationError(`The ${what} is not valid.`, issues, 'Così non si può salvare: controlla ciò che hai scritto.')
export const isUniqueViolation = (error: unknown): boolean => (error as { code?: unknown } | null)?.code === 'P2002'

// ---- writes -------------------------------------------------------------------------------------------------------------

/** A step's fields as the audit row keeps them. */
export function auditedStep(step: StepFields): Record<string, unknown> {
  return {
    seq: step.seq,
    operationId: step.operationId,
    code: step.code,
    name: step.name,
    nameI18n: step.nameI18n,
    workCentreKind: step.workCentreKind,
    standardMinutes: step.standardMinutes,
    scanRequired: step.scanRequired,
    instructions: step.instructions,
    parallelGroup: step.parallelGroup ?? null,
    departmentId: step.departmentId ?? null, // owb-pd2
  }
}

/** A step's subcontract details as the audit row keeps them (the fee marked with its grain). */
export function auditedSubcontract(subcontract: Subcontract | null): Record<string, unknown> | null {
  return subcontract === null ? null : { supplierId: subcontract.supplierId, pricePerPiece: markMoney('cost', subcontract.pricePerPiece), transitDays: subcontract.transitDays }
}

const removed = (count: number, expected: number, what: string): void => {
  // Row-level security without a DELETE policy removes nothing and says nothing: never let that pass as done.
  if (count !== expected) throw new ApiError('internal_error', `The database removed ${count} of ${expected} ${what}.`)
}

/** Inserts new steps of a draft, as planned (a copied step with its source's subcontract details, by the new step's id). */
export async function insertSteps(
  tools: CommandTools,
  target: { readonly styleId: string; readonly revisionId: string },
  steps: readonly StepData[],
  subcontracts: ReadonlyMap<string, Subcontract> = new Map(),
): Promise<void> {
  if (steps.length === 0) return
  const { tx, now } = tools
  const createdById = tools.context.audience === 'office' ? tools.context.actorId : null
  await tx.routingOperation.createMany({
    data: steps.map((step) => ({
      id: step.id,
      styleId: target.styleId,
      revisionId: target.revisionId,
      seq: step.seq,
      operationId: step.operationId,
      code: step.code,
      name: step.name,
      nameI18n: step.nameI18n ?? undefined,
      workCentreKind: step.workCentreKind,
      standardMinutes: step.standardMinutes,
      scanRequired: step.scanRequired,
      instructions: step.instructions,
      parallelGroup: step.parallelGroup ?? null,
      departmentId: step.departmentId ?? null, // owb-pd2: the step's department (copied; the G3 guard checks it is open)
      ...subcontractColumns(subcontracts.get(step.id) ?? null),
      createdAt: now,
      updatedAt: now,
      createdById,
    })),
  })
}

/** The subcontract columns of a step's row (all null: in-house). */
export const subcontractColumns = (subcontract: Subcontract | null) => ({
  supplierId: subcontract?.supplierId ?? null,
  pricePerPiece: subcontract?.pricePerPiece ?? null,
  transitDays: subcontract?.transitDays ?? null,
})

/** Removes steps of a draft. */
export async function deleteSteps(tools: CommandTools, stepIds: readonly string[]): Promise<void> {
  if (stepIds.length === 0) return
  removed((await tools.tx.routingOperation.deleteMany({ where: { id: { in: [...stepIds] } } })).count, stepIds.length, 'routing steps')
}

/** Moves steps to new places: each parked at its negative place first (free: places are above 0), then set. */
export async function moveSteps(tools: CommandTools, moves: readonly { readonly id: string; readonly to: number }[]): Promise<void> {
  if (moves.length === 0) return
  const { tx, now } = tools
  const { count } = await tx.routingOperation.updateMany({ where: { id: { in: moves.map((move) => move.id) } }, data: { seq: { multiply: -1 } } })
  if (count !== moves.length) throw new ApiError('internal_error', `The database parked ${count} of ${moves.length} routing steps.`)
  for (const move of moves) await tx.routingOperation.update({ where: { id: move.id }, data: { seq: move.to, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
}
