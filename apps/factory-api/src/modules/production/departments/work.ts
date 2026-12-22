import type { DepartmentWorkBody } from '@nexus/factory-domain/production/departments/contracts'
import { departmentOfKind } from '@nexus/factory-domain/production/departments/kinds'
import { WORK_GIVES } from '@nexus/factory-domain/production/departments/ready'
import { workRefusal, type WorkFacts } from '@nexus/factory-domain/production/departments/rules'
import { OPEN_STATUSES } from '@nexus/factory-domain/production/work-orders/machine'
import type { WorkCentreKind } from '@nexus/factory-domain/product/routing/operations'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { bumpRevision, lockStyleRow } from '../../product/bom/store'
import { basketFacts, LIVE_WORK } from '../baskets/board-store'
import type { DepartmentView } from './contract'
import { ensureWorkCentres, lockDepartments, refused } from './make'
import { assertMayManage, defaultOperationOf, officeContextOf, readForKeeping, viewInTx } from './manage'
import { DEPARTMENT_COLUMNS, departmentViewOf } from './read'

/**
 * POST /production/departments/:id/work — "What happens here?" of a department that is there already (one added before the question
 * was asked stands on ASSEMBLY, so its quality check is no quality step and a route cannot end in it).
 *
 * Who reads the kind: the route rules (the last step is a PACKING department, a check is an INSPECTION one), a phone picking its
 * department (the stations of that kind), and every COPY: the default library operation, each route step made from it (frozen with its
 * released revision), each work order's step and its work centre, a labour rate kept for the department. So it changes only while no
 * copy of the old kind is in force (factory-domain workRefusal: the first thing in the way, by name). What is still a draft follows:
 *
 *   the department        its kind; the floor's screens when the new work has them (they never go away again: the database's guard)
 *   its default operation its kind (`operation.updated`)
 *   draft routes          the steps in it, each draft at its next version (an open route window saves against a stale one and reloads)
 *   work centres          one of the new kind at every plant that has none
 *
 * Told twice, the second changes nothing.
 */

/** Names in a refusal: the first ones, then how many more. */
const NAMES_MAX = 5
const namesOf = (names: readonly string[]): string => {
  const all = [...new Set(names)]
  return all.length <= NAMES_MAX ? all.join(', ') : `${all.slice(0, NAMES_MAX).join(', ')} +${all.length - NAMES_MAX}`
}
/** "B-0431": a basket's number for the eye, from its code's running part. */
const basketNo = (code: string): string => (code.split('-').length >= 3 ? `B-${code.split('-')[2]}` : code)
/** Baskets read at once (basketFacts reads at most 600). */
const CHUNK = 500

interface InTheWay {
  readonly facts: Pick<WorkFacts, 'basketsHere' | 'openWorkOrders' | 'releasedRoutes' | 'rates' | 'routesEndHere'>
  readonly names: string
}

/** What carries the department's present kind, with the names of the first kind of thing found (the order of workRefusal). */
async function inTheWay(tx: CommandTx, row: { readonly id: string; readonly number: number; readonly workCentreKind: string }, kind: WorkCentreKind, now: Date): Promise<InTheWay> {
  const none = { basketsHere: 0, openWorkOrders: 0, releasedRoutes: 0, rates: 0, routesEndHere: 0 }
  // A step that names no department is its kind's department's (an old step): the work orders that may stand here, then each basket's own place.
  const isKindsOwn = departmentOfKind(row.workCentreKind as WorkCentreKind) === row.number
  const stepHere = {
    OR: [{ routingOperation: { is: { departmentId: row.id } } }, { libraryOperation: { is: { departmentId: row.id } } }, ...(isKindsOwn ? [{ workCentre: { is: { kind: row.workCentreKind as WorkCentreKind } } }] : [])],
  }
  const baskets = await tx.bundle.findMany({ where: { status: 'ACTIVE', workOrder: { status: { in: [...LIVE_WORK] }, operations: { some: stepHere } } }, orderBy: { id: 'asc' }, select: { id: true } })
  const here: string[] = []
  for (let from = 0; from < baskets.length; from += CHUNK) {
    const { facts } = await basketFacts(tx, { id: { in: baskets.slice(from, from + CHUNK).map((basket) => basket.id) } }, now)
    here.push(...facts.filter((basket) => basket.department?.id === row.id).map((basket) => basketNo(basket.code)))
  }
  if (here.length > 0) return { facts: { ...none, basketsHere: here.length }, names: namesOf(here) }

  const orders = await tx.workOrder.findMany({
    where: { status: { in: [...OPEN_STATUSES] }, operations: { some: { ...stepHere, workCentre: { is: { kind: { not: kind } } } } } },
    orderBy: { number: 'asc' },
    select: { number: true },
  })
  if (orders.length > 0) return { facts: { ...none, openWorkOrders: orders.length }, names: namesOf(orders.map((order) => order.number)) }

  const steps = await tx.routingOperation.findMany({
    where: { departmentId: row.id, workCentreKind: { not: kind }, revision: { is: { status: 'RELEASED', style: { is: { status: { not: 'ARCHIVED' } } } } } },
    orderBy: { styleId: 'asc' },
    select: { styleId: true },
  })
  if (steps.length > 0) {
    const styles = await tx.style.findMany({ where: { id: { in: [...new Set(steps.map((step) => step.styleId))] } }, orderBy: { code: 'asc' }, select: { code: true } })
    return { facts: { ...none, releasedRoutes: styles.length }, names: namesOf(styles.map((style) => style.code)) }
  }

  const rates = await tx.labourRate.count({ where: { departmentId: row.id, status: 'ACTIVE', workCentreKind: { not: kind } } })
  if (rates > 0) return { facts: { ...none, rates }, names: '' }

  if (kind !== 'PACKING' && row.workCentreKind === 'PACKING') {
    const last = { orderBy: { seq: 'desc' }, take: 1, select: { departmentId: true } } as const
    const some = { steps: { some: { departmentId: row.id } } }
    const templates = await tx.routeTemplate.findMany({ where: { status: 'OPEN', ...some }, orderBy: { name: 'asc' }, select: { name: true, steps: last } })
    const customers = await tx.styleRoute.findMany({ where: some, orderBy: { name: 'asc' }, select: { name: true, steps: last } })
    const structures = await tx.orderStructure.findMany({ where: { closedAt: null, ...some }, orderBy: { name: 'asc' }, select: { name: true, steps: last } })
    const ending = [...templates, ...customers, ...structures].filter((route) => route.steps[0]?.departmentId === row.id)
    if (ending.length > 0) return { facts: { ...none, routesEndHere: ending.length }, names: namesOf(ending.map((route) => route.name)) }
  }
  return { facts: none, names: '' }
}

/** The steps of draft routes in the department take its kind; each draft goes to its next version. */
async function draftsFollow(tools: CommandTools, departmentId: string, kind: WorkCentreKind): Promise<void> {
  const { tx, now } = tools
  const drafts = await tx.styleRevision.findMany({
    where: { status: 'DRAFT', style: { is: { status: { not: 'ARCHIVED' } } }, routing: { some: { departmentId, workCentreKind: { not: kind } } } },
    orderBy: [{ styleId: 'asc' }, { id: 'asc' }],
    select: { id: true, styleId: true },
  })
  for (const draft of drafts) {
    const style = await lockStyleRow(tx, draft.styleId)
    const revision = await tx.styleRevision.findUniqueOrThrow({ where: { id: draft.id }, select: { version: true, revision: true, status: true } })
    if (revision.status !== 'DRAFT') continue
    const steps = await tx.routingOperation.findMany({ where: { revisionId: draft.id, departmentId, workCentreKind: { not: kind } }, orderBy: { seq: 'asc' }, select: { id: true, workCentreKind: true } })
    if (steps.length === 0) continue
    const version = await bumpRevision(tx, draft.id, revision.version, now)
    await tx.routingOperation.updateMany({ where: { id: { in: steps.map((step) => step.id) } }, data: { workCentreKind: kind, version: { increment: 1 }, updatedAt: now } })
    for (const step of steps) tools.audit({ recordType: 'RoutingOperation', recordId: step.id, companyId: style.companyId, before: { workCentreKind: step.workCentreKind }, after: { workCentreKind: kind } })
    tools.audit({ recordType: 'StyleRevision', recordId: draft.id, companyId: style.companyId, after: { routing: { departmentWork: departmentId, workCentreKind: kind }, version } })
    tools.emit({ type: 'style.routing_changed', subject: style.id, companyId: style.companyId, payload: { styleId: style.id, code: style.code, revisionId: draft.id, revision: revision.revision, stepIds: steps.map((step) => step.id) } })
  }
}

/** production.departments.work: what happens in the department (its kind of work centre), with the drafts and the work centres that follow. */
export async function sayWork(caller: CommandCaller, departmentId: string, body: DepartmentWorkBody, idempotencyKey?: string): Promise<DepartmentView> {
  const context = officeContextOf(caller)
  const seen = await readForKeeping(caller, departmentId)
  assertMayManage(context, seen.companyId)
  const gives = WORK_GIVES[body.work]
  // Already so: nothing changes (no command, no version bump), as a PATCH with no change.
  if (seen.workCentreKind === gives.workCentreKind && (seen.floorReady || !gives.floorReady)) return departmentViewOf(seen)

  const { result } = await command(
    caller,
    { name: 'production.departments.work', idempotencyKey, input: { departmentId, ...body }, record: { type: 'Department', id: departmentId, expectedVersion: body.version } },
    async (tools) => {
      const { tx, now } = tools
      await lockDepartments(tx)
      const row = await tx.department.findUniqueOrThrow({ where: { id: departmentId }, select: { ...DEPARTMENT_COLUMNS, companyId: true } })
      const kind = gives.workCentreKind
      const way = await inTheWay(tx, row, kind, now)
      const refusal = workRefusal({ number: row.number, name: row.name, status: row.status, workCentreKind: row.workCentreKind, ...way.facts })
      if (refusal) throw refused(refusal, { names: way.names })

      const floorReady = row.floorReady || gives.floorReady
      await tx.department.update({ where: { id: departmentId }, data: { workCentreKind: kind, floorReady, updatedAt: now }, select: { id: true } })
      tools.audit({ recordType: 'Department', recordId: departmentId, companyId: row.companyId, before: { workCentreKind: row.workCentreKind, floorReady: row.floorReady }, after: { workCentreKind: kind, floorReady } })
      tools.emit({ type: 'production.department_changed', subject: departmentId, companyId: row.companyId, payload: { departmentId, number: row.number, change: 'WORK_CHANGED' } })
      // The drafts before the library operation: a route's save locks its style first, then the operations it copies.
      await draftsFollow(tools, departmentId, kind)
      const operation = await defaultOperationOf(tx, departmentId)
      if (operation && operation.workCentreKind !== kind) {
        await tx.operation.update({ where: { id: operation.id }, data: { workCentreKind: kind, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
        tools.audit({ action: 'product.operations.update', recordType: 'Operation', recordId: operation.id, companyId: row.companyId, before: { workCentreKind: operation.workCentreKind }, after: { workCentreKind: kind } })
        tools.emit({ type: 'operation.updated', subject: operation.id, companyId: row.companyId, payload: { operationId: operation.id, code: operation.code, fields: ['workCentreKind'] } })
      }
      await ensureWorkCentres(tools, [kind])
      return viewInTx(tx, departmentId)
    },
  )
  return result
}
