import { plusDays } from '@nexus/factory-domain/calendars/dates'
import { dayOf as calendarDayOf } from '@nexus/factory-domain/calendars/working-time'
import { businessDate, businessDayStart, type BusinessDate } from '@nexus/factory-domain/core/time'
import { rowOpens } from '@nexus/factory-domain/production/dispatch/hand'
import { isPastDay } from '@nexus/factory-domain/production/dispatch/rules'
import type { CommandCaller } from '../../../core/command'
import { workingCalendarsFor } from '../../../platform/calendars/service'
import { systemView } from '../scans/access'
import { siteTimeZone, type Reader } from '../scans/store'
import { ASSIGNMENT_SELECT, dayColumn, type AssignmentRow } from './store'

/**
 * S5 N25 (owner round 2026-12-17; session-5 plan.md § 2 N25 "a give opens a Restricted basket only while the give is open, not on later
 * days"; research-parts/1-leader-phone.md § 4 "Restricted orders", G1): a give is TODAY's. A DispatchAssignment row is a day's plan of
 * work (`workDate`); a row of another day hands nothing and opens nothing. Every "given to this person" fact reads these (the basket
 * read, the worker's home, the design page, the take over's need to know, the help take, the team read); the history (BasketTrack)
 * keeps every give of every day.
 *
 * A night shift is ONE day (`giveDays`): until its end the gives of the day it began are still today's, for the person who works on them and for
 * the leader who gives them, takes them back or undoes them. At midnight no basket gets lost.
 *
 *   giveDays      the days whose gives stand now: today, and before it the day a shift began that still runs (asked in the tenant's system
 *                 view: the floor role reads no calendar)
 *   todayAt       the site's business day now
 *   givesToday    the site's rows of today, or of `giveDays` (one person's, when named), the oldest first
 *   givenToday    one basket OPEN for one person today (need to know; factory-domain dispatch/hand rowOpens): a row of today naming it, or a whole-step row of today of its work order at
 *                 the step it stands at (when the caller knows that step; else only a row naming it)
 *   givenSince    since when each basket is with the person it is given to today, and which worker gave it (the team read's "Given by
 *                 ‹name› 10:02"): the history's newest hand over to them today (BasketTrack; read in the office role's view)
 */

export async function todayAt(db: Reader, siteId: string, now: Date): Promise<BusinessDate> {
  return businessDate(now, await siteTimeZone(db, siteId))
}

/** How long after midnight a night shift can still run: later, no calendar is asked. */
const NIGHT_ENDS_MS = 12 * 3_600_000

/** When the last shift of a day ends at a site, asked of the calendars at most once a minute: every home, basket and chat read asks it at night. */
const nights = new Map<string, { readonly askedAt: number; readonly ends: number }>()
const ASK_AGAIN_MS = 60_000
/** For the tests, which change a calendar under a running server. */
export const forgetNights = (): void => nights.clear()

async function nightEnds(db: Reader, siteId: string, day: BusinessDate, now: Date): Promise<number> {
  const key = `${siteId}|${day}`
  const kept = nights.get(key)
  if (kept && Math.abs(now.getTime() - kept.askedAt) < ASK_AGAIN_MS) return kept.ends
  const lines = await db.line.findMany({ where: { siteId, status: 'ACTIVE' }, select: { id: true } })
  const calendars = await workingCalendarsFor(db, [{ scope: 'SITE', id: siteId }, ...lines.map((line) => ({ scope: 'LINE' as const, id: line.id }))], { from: day, to: day })
  const ends = Math.max(0, ...[...calendars.values()].flatMap(({ calendar }) => (calendar ? calendarDayOf(calendar, day).shifts.map((shift) => shift.end.getTime()) : [])))
  // One line for each site: yesterday's goes when today's is asked.
  for (const old of nights.keys()) if (old.startsWith(`${siteId}|`)) nights.delete(old)
  nights.set(key, { askedAt: now.getTime(), ends })
  return ends
}

/** The days of `giveDays`, with a reader that may read the calendars (the office's, or the system view). */
export async function giveDaysOf(db: Reader, siteId: string, now: Date): Promise<readonly BusinessDate[]> {
  const zone = await siteTimeZone(db, siteId)
  const today = businessDate(now, zone)
  const midnight = businessDayStart(today, zone)
  if (now.getTime() - midnight.getTime() > NIGHT_ENDS_MS) return [today]
  const before = plusDays(today, -1)
  return (await nightEnds(db, siteId, before, now)) > now.getTime() ? [before, today] : [today]
}

export const giveDays = (caller: CommandCaller, siteId: string, now: Date): Promise<readonly BusinessDate[]> => systemView(caller).withClient((db: Reader) => giveDaysOf(db, siteId, now))

/** Whether a give's day is over: it stays as it was. */
export const giveIsOver = (day: BusinessDate, days: readonly BusinessDate[]): boolean => isPastDay(day, days[0]!)

export function givesToday(db: Reader, siteId: string, day: BusinessDate | readonly BusinessDate[], workerId?: string): Promise<AssignmentRow[]> {
  const days = typeof day === 'string' ? [day] : day
  return db.dispatchAssignment.findMany({
    where: { siteId, workDate: { in: days.map((one) => dayColumn(one)) }, ...(workerId ? { workerId } : { workerId: { not: null } }) },
    select: ASSIGNMENT_SELECT,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
}

export async function givenToday(db: Reader, input: { readonly siteId: string; readonly workerId: string; readonly bundleId: string; readonly workOrderId: string; readonly operationId?: string | null | undefined; readonly days: readonly BusinessDate[] }): Promise<boolean> {
  const rows = await db.dispatchAssignment.findMany({ where: { siteId: input.siteId, workerId: input.workerId, workDate: { in: input.days.map((one) => dayColumn(one)) }, workOrderId: input.workOrderId }, select: { id: true, workerId: true, workOrderId: true, bundleIds: true, workOrderOperationId: true } })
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
