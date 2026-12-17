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
 *   givenSince    since when each basket is with the person it is given to today, and which worker gave it (the team read's "Given by
 *                 ‹name› 10:02"): the history's newest hand over to them today (BasketTrack; read in the office role's view)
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

/** When a basket was given to the person who has it today, and the worker who gave it (null: the office). */
export interface GivenSince {
  readonly at: Date
  readonly byWorkerId: string | null
}

export async function givenSince(db: Reader, input: { readonly siteId: string; readonly dayStart: Date; readonly given: ReadonlyMap<string, Pick<AssignmentRow, 'workerId' | 'workOrderId' | 'workOrderOperationId' | 'bundleIds'>> }): Promise<Map<string, GivenSince>> {
  if (input.given.size === 0) return new Map()
  const workOrderIds = [...new Set([...input.given.values()].flatMap((row) => (row.workOrderId && row.bundleIds.length === 0 ? [row.workOrderId] : [])))]
  const acts = await db.basketTrack.findMany({
    where: { siteId: input.siteId, at: { gte: input.dayStart }, act: { in: ['GIVEN', 'PASSED_ON', 'HELP_TAKEN'] }, OR: [{ bundleId: { in: [...input.given.keys()] } }, { bundleId: null, workOrderId: { in: workOrderIds } }] },
    select: { bundleId: true, workOrderId: true, operationId: true, workerId: true, byWorkerId: true, at: true },
    orderBy: [{ at: 'desc' }, { id: 'desc' }],
  })
  const out = new Map<string, GivenSince>()
  for (const [bundleId, row] of input.given) {
    const act = acts.find((one) => one.workerId === row.workerId && (one.bundleId === bundleId || (one.bundleId === null && row.bundleIds.length === 0 && one.workOrderId === row.workOrderId && one.operationId === row.workOrderOperationId)))
    if (act) out.set(bundleId, { at: act.at, byWorkerId: act.byWorkerId })
  }
  return out
}
