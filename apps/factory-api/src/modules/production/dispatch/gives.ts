import { businessDate, type BusinessDate } from '@nexus/factory-domain/core/time'
import { rowOpens } from '@nexus/factory-domain/production/dispatch/hand'
import { siteTimeZone, type Reader } from '../scans/store'
import { ASSIGNMENT_SELECT, dayColumn, type AssignmentRow } from './store'

/**
 * S5 N25 (owner round 2026-12-17; session-5 plan.md § 2 N25 "a give opens a Restricted basket only while the give is open, not on later
 * days"; research-parts/1-leader-phone.md § 4 "Restricted orders", G1): a give is TODAY's. A DispatchAssignment row is a day's plan of
 * work (`workDate`); a row of another day hands nothing and opens nothing. Every "given to this person" fact reads these (the basket
 * read, the worker's home, the design page, the take over's need to know, the help take, the team read); the history (BasketTrack)
 * keeps every give of every day.
 *
 *   todayAt       the site's business day now
 *   givesToday    the site's rows of today (one person's, when named)
 *   givenToday    one basket OPEN for one person today (need to know; factory-domain dispatch/hand rowOpens): a row of today naming it, or a whole-step row of today of its work order at
 *                 the step it stands at (when the caller knows that step; else only a row naming it)
 */

export async function todayAt(db: Reader, siteId: string, now: Date): Promise<BusinessDate> {
  return businessDate(now, await siteTimeZone(db, siteId))
}

export function givesToday(db: Reader, siteId: string, day: BusinessDate, workerId?: string): Promise<AssignmentRow[]> {
  return db.dispatchAssignment.findMany({
    where: { siteId, workDate: dayColumn(day), ...(workerId ? { workerId } : { workerId: { not: null } }) },
    select: ASSIGNMENT_SELECT,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
}

export async function givenToday(db: Reader, input: { readonly siteId: string; readonly workerId: string; readonly bundleId: string; readonly workOrderId: string; readonly operationId?: string | null | undefined; readonly now: Date }): Promise<boolean> {
  const day = await todayAt(db, input.siteId, input.now)
  const rows = await db.dispatchAssignment.findMany({ where: { siteId: input.siteId, workerId: input.workerId, workDate: dayColumn(day), workOrderId: input.workOrderId }, select: { id: true, workerId: true, workOrderId: true, bundleIds: true, workOrderOperationId: true } })
  return rows.some((row) => rowOpens(row, { bundleId: input.bundleId, workOrderId: input.workOrderId, operationId: input.operationId ?? null }))
}
