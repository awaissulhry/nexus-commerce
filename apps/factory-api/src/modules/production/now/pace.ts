import { businessDate, businessDayStart } from '@nexus/factory-domain/core/time'
import { PACE_LOOK_BACK_DAYS, pacesOf, type Pace } from '@nexus/factory-domain/production/now/pace'
import type { BoardDepartment } from '../baskets/board-store'
import { departmentLooks, operationsOf, stepDepartmentsOf } from '../baskets/store'
import type { Reader } from '../scans/store'

/**
 * How many baskets each department finished on the last working days, from the floor's own reports (factory-domain production/now/pace: the
 * rule). A report that was undone or corrected away does not count; today does not count (it is not over). Grouped by the database: one row
 * for each step and day. A figure of a department, never of a person.
 */
const DAY_MS = 24 * 60 * 60_000

export async function departmentPaces(db: Reader, sites: readonly { readonly id: string; readonly timezone: string | null }[], departments: readonly BoardDepartment[], now: Date): Promise<Map<string, Pace>> {
  const finished: { siteId: string; operationId: string; workOrderId: string; day: string; baskets: number }[] = []
  for (const site of sites) {
    const zone = site.timezone ?? undefined
    const until = businessDayStart(businessDate(now, zone), zone)
    const from = new Date(until.getTime() - PACE_LOOK_BACK_DAYS * DAY_MS)
    const rows = await db.$queryRaw<{ operationId: string; workOrderId: string; day: string; baskets: bigint }[]>`
      SELECT s."workOrderOperationId"::text AS "operationId", s."workOrderId"::text AS "workOrderId",
             to_char(s."serverTime" AT TIME ZONE ${zone ?? 'Europe/Rome'}, 'YYYY-MM-DD') AS day, count(DISTINCT s."bundleId") AS baskets
        FROM "OperationScan" s
       WHERE s."siteId" = ${site.id}::uuid AND s."kind"::text IN ('REPORT', 'CORRECTION')
         AND s."serverTime" >= ${from} AND s."serverTime" < ${until}
         AND NOT EXISTS (SELECT 1 FROM "OperationScan" v WHERE v."correctsId" = s."id")
       GROUP BY 1, 2, 3`
    finished.push(...rows.map((row) => ({ siteId: site.id, operationId: row.operationId, workOrderId: row.workOrderId, day: row.day, baskets: Number(row.baskets) })))
  }
  if (finished.length === 0) return new Map()
  const workOrderIds = [...new Set(finished.map((row) => row.workOrderId))]
  const operations = await operationsOf(db, workOrderIds)
  const looks = await stepDepartmentsOf(db, workOrderIds, [...operations.values()].flat(), await departmentLooks(db))
  // A basket that passed two steps of one department on one day is still one finished basket there only if both were its last: the count is
  // of the department's LAST step of the work order's route, so no basket counts twice.
  const lastOf = new Map<string, string>()
  for (const [workOrderId, steps] of operations) {
    for (const step of [...steps].sort((a, b) => a.seq - b.seq)) {
      const departmentId = looks.get(step.id)?.id
      if (departmentId && step.scanRequired) lastOf.set(`${workOrderId}|${departmentId}`, step.id)
    }
  }
  const known = new Set(departments.map((department) => department.id))
  return pacesOf(
    finished.flatMap((row) => {
      const departmentId = looks.get(row.operationId)?.id
      if (!departmentId || !known.has(departmentId)) return []
      // The day still counts as a working day of the site (0 finished baskets here).
      return [{ siteId: row.siteId, departmentId, day: row.day, baskets: lastOf.get(`${row.workOrderId}|${departmentId}`) === row.operationId ? row.baskets : 0 }]
    }),
  )
}
