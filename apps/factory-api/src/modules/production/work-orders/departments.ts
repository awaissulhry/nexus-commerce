import { OPEN_STATUSES, type WorkOrderStatus } from '@nexus/factory-domain/production/work-orders/machine'
import { departmentOfStep } from '@nexus/factory-domain/production/baskets/steps'
import { basketFacts, departmentsOf } from '../baskets/board-store'
import { readOperationsOf } from '../scans/store'
import type { Reader } from './store'

/**
 * N33 — in which departments a work order's work is now (the filter bar's Department; several at once when its baskets stand in
 * several), the same rule as the orders sheet's department bar (sales/portal-orders/departments):
 *   with baskets: every department where one of its baskets stands (basketFacts);
 *   released, with no basket: the first department of its route (a step is reported done only on a basket);
 *   a draft or a finished one: none.
 */

/** Baskets read at once (basketFacts reads at most BASKETS_MAX 600 and would leave the rest out). */
const CHUNK = 500

export interface WorkAt {
  readonly id: string
  readonly companyId: string
  readonly status: WorkOrderStatus
}

export async function workDepartmentsOf(db: Reader, rows: readonly WorkAt[], now: Date): Promise<Map<string, ReadonlySet<string>>> {
  const live = rows.filter((row) => row.status !== 'DRAFT' && OPEN_STATUSES.includes(row.status))
  const at = new Map<string, Set<string>>()
  if (live.length === 0) return at
  const baskets = await db.bundle.findMany({ where: { workOrderId: { in: live.map((row) => row.id) }, status: 'ACTIVE' }, orderBy: { id: 'asc' }, select: { id: true, workOrderId: true } })
  for (let from = 0; from < baskets.length; from += CHUNK) {
    const { facts } = await basketFacts(db, { id: { in: baskets.slice(from, from + CHUNK).map((basket) => basket.id) } }, now)
    for (const basket of facts) if (basket.department) at.set(basket.workOrderId, (at.get(basket.workOrderId) ?? new Set()).add(basket.department.id))
  }

  const printed = new Set(baskets.map((basket) => basket.workOrderId))
  const bare = live.filter((row) => !printed.has(row.id))
  if (bare.length === 0) return at
  const [departments, operationsOf] = [await departmentsOf(db, bare.map((row) => row.companyId)), await readOperationsOf(db, bare.map((row) => row.id))]
  const steps = [...operationsOf.values()].flat()
  const named = new Map(
    (steps.length === 0 ? [] : await db.workOrderOperation.findMany({ where: { id: { in: steps.map((step) => step.id) } }, select: { id: true, routingOperation: { select: { departmentId: true } }, libraryOperation: { select: { departmentId: true } } } })).map((row) => [row.id, row]),
  )
  for (const row of bare) {
    for (const step of operationsOf.get(row.id) ?? []) {
      const facts = named.get(step.id)
      const department = departmentOfStep({ routingDepartmentId: facts?.routingOperation?.departmentId ?? null, operationDepartmentId: facts?.libraryOperation?.departmentId ?? null, workCentreKind: step.workCentreKind }, departments)
      if (!department) continue
      at.set(row.id, new Set([department.id]))
      break
    }
  }
  return at
}
