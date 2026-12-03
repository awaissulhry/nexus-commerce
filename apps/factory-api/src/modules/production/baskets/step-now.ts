import { SCAN_KINDS, standingScans, type ScanFact } from '@nexus/factory-domain/production/scans/rules'
import type { DepartmentLook } from '@nexus/factory-domain/production/baskets/steps'
import { SCAN_COLUMNS, type Reader } from '../scans/store'
import { routeAndPlace } from './read'
import { departmentLooks, operationsOf, readEdits, readMoves, stepDepartmentsOf } from './store'

/**
 * owr-s5-f1 (FLOOR finish audit row 2; P office.js:86 the desk card's sub line "B-0405 · … · Patch & print · …", `STG(b.stage).short`):
 * the department each basket stands at NOW — the same place the floor's home draws (./home.ts: its route with the floor's route
 * edits, its standing scans, its hand moves; ./read.ts routeAndPlace) and that step's department (./store.ts stepDepartmentsOf).
 * null: Ready to ship, or a step with no department. Read as the caller (the office reads the scans, moves and route edits).
 */
export async function stepNowOf(db: Reader, bundles: readonly { readonly id: string; readonly workOrderId: string }[]): Promise<Map<string, DepartmentLook | null>> {
  const out = new Map<string, DepartmentLook | null>()
  if (bundles.length === 0) return out
  const bundleIds = [...new Set(bundles.map((bundle) => bundle.id))]
  const workOrderIds = [...new Set(bundles.map((bundle) => bundle.workOrderId))]
  const departments = await departmentLooks(db)
  const operations = await operationsOf(db, workOrderIds)
  const stepDepartment = await stepDepartmentsOf(db, workOrderIds, [...operations.values()].flat(), departments)
  const scans = (await db.operationScan.findMany({ where: { bundleId: { in: bundleIds }, kind: { in: [...SCAN_KINDS] } }, select: SCAN_COLUMNS, orderBy: [{ serverTime: 'asc' }, { id: 'asc' }] })) as unknown as ScanFact[]
  const scansOf = new Map<string, ScanFact[]>()
  for (const scan of scans) scansOf.set(scan.bundleId, [...(scansOf.get(scan.bundleId) ?? []), scan])
  const moves = await readMoves(db, bundleIds)
  const edits = await readEdits(db, bundleIds)
  for (const bundle of bundles) {
    const { place } = routeAndPlace(operations.get(bundle.workOrderId) ?? [], standingScans(scansOf.get(bundle.id) ?? []), bundle.id, moves.get(bundle.id) ?? [], edits.get(bundle.id) ?? [])
    out.set(bundle.id, place.operationId ? (stepDepartment.get(place.operationId) ?? null) : null)
  }
  return out
}
