import { dayOf as calendarDayOf } from '@nexus/factory-domain/calendars/working-time'
import { localInstant, plusDays } from '@nexus/factory-domain/calendars/dates'
import { BUSINESS_TIME_ZONE, businessDate, businessDayStart, type BusinessDate } from '@nexus/factory-domain/core/time'
import { LEADER_DAY, shiftOf, type LeaderShift } from '@nexus/factory-domain/production/baskets/leader-day'
import { shiftLabelAt } from '@nexus/factory-domain/production/dispatch/handover'
import type { CommandCaller } from '../../../core/command'
import type { FloorContext } from '../../../core/context'
import { ownerKey, workingCalendarsFor } from '../../../platform/calendars/service'
import { systemView } from '../scans/access'
import type { Reader } from '../scans/store'

/**
 * The work day of a team leader: the day their shift BEGAN. A night shift is one day: at midnight nobody goes "missing", what was given stays
 * given, and a press that waited on the phone over midnight is of its day.
 *
 *   shift   the shift the leader is in: the team's line's calendar, else the site's; a day whose calendar names no shift counts from 8:00 to
 *           18:00 at the site. null: none near
 *   day     the site's day at the shift's start (never later than today)
 *   running the start of the shift that runs by the clock, whoever is asked; of two that overlap the one that began last. null: none runs
 *   label   the shift's name ("Morning"), as a handover note names it: of the writer's OWN shift, also some minutes after its end
 *   start   from when on something is of this work day: midnight, or the first arrivals of a shift that began before it
 */
export interface WorkDay {
  readonly today: BusinessDate
  readonly day: BusinessDate
  readonly start: Date
  readonly shift: LeaderShift | null
  readonly running: Date | null
  readonly label: string
}

/** The first hour and the last one of a day without a shift in the calendar. */
const PLAIN_DAY = Object.freeze({ from: 8 * 60, to: 18 * 60 })
/** A night shift began at most this long before midnight. */
const NIGHT_MS = 12 * 3_600_000
/** The most sign-ins of one day that are looked at. */
const SIGN_INS = 50

export interface WorkDayInput {
  readonly siteId: string
  readonly lineId: string | null
  readonly timezone: string | null
  readonly leaderId: string
  readonly now: Date
}

async function shiftsOf(db: Reader, input: WorkDayInput, today: BusinessDate): Promise<{ readonly shifts: LeaderShift[]; readonly labelOf: (day: BusinessDate, at: Date) => string }> {
  const owner = input.lineId ? ({ scope: 'LINE', id: input.lineId } as const) : ({ scope: 'SITE', id: input.siteId } as const)
  const days = [plusDays(today, -1), today, plusDays(today, 1)]
  const calendar = (await workingCalendarsFor(db, [owner], { from: days[0]!, to: days[2]! })).get(ownerKey(owner))?.calendar
  const shifts = calendar ? days.flatMap((day) => calendarDayOf(calendar, day).shifts.map(({ start, end }) => ({ start, end }))) : []
  const zone = input.timezone ?? BUSINESS_TIME_ZONE
  const plain = { start: localInstant(today, PLAIN_DAY.from, zone), end: localInstant(today, PLAIN_DAY.to, zone) }
  // A day without a shift in the calendar is "Day", also beside a night shift.
  const labelOf = (day: BusinessDate, at: Date) => {
    const ofDay = calendar ? calendarDayOf(calendar, day).shifts : []
    return shiftLabelAt(ofDay.some((shift) => shift.start.getTime() === at.getTime()) ? ofDay : [], at)
  }
  return { shifts: shifts.some((shift) => shift.start < plain.end && plain.start < shift.end) ? shifts : [...shifts, plain], labelOf }
}

/** Every sign-in of the leader's day: today's, and the ones before midnight that ran past it (a night shift, signed out or not). */
async function signInsOf(db: Reader, input: WorkDayInput, dayStart: Date): Promise<readonly Date[]> {
  const sessions = await db.floorSession.findMany({
    where: { siteId: input.siteId, workerId: input.leaderId, startedAt: { lte: input.now }, OR: [{ startedAt: { gte: dayStart } }, { endedAt: null, endsAt: { gt: input.now } }, { startedAt: { gte: new Date(dayStart.getTime() - NIGHT_MS) }, endedAt: { gt: dayStart } }] },
    orderBy: [{ startedAt: 'asc' }, { id: 'asc' }],
    select: { startedAt: true },
    take: SIGN_INS,
  })
  return sessions.map((session) => session.startedAt)
}

export async function workDayOf(db: Reader, input: WorkDayInput): Promise<WorkDay> {
  const zone = input.timezone ?? undefined
  const today = businessDate(input.now, zone)
  const midnight = businessDayStart(today, zone)
  const { shifts, labelOf } = await shiftsOf(db, input, today)
  const shift = shiftOf(shifts, await signInsOf(db, input, midnight), input.now)
  const day = shift && shift.start < midnight ? businessDate(shift.start, zone) : today
  const running = shifts.filter(({ start, end }) => start <= input.now && input.now < end).reduce<Date | null>((last, { start }) => (last && last > start ? last : start), null)
  return { today, day, start: shift && day < today ? new Date(shift.start.getTime() - LEADER_DAY.earlyMs) : midnight, shift, running, label: labelOf(day, shift?.start ?? input.now) }
}

/** The work day of the leader signed in on this device. */
export async function workDayNow(caller: CommandCaller, context: FloorContext, now: Date): Promise<WorkDay> {
  return systemView(caller).withClient(async (db: Reader) => {
    const site = await db.site.findUnique({ where: { id: context.siteId }, select: { timezone: true } })
    const day = new Date(`${businessDate(now, site?.timezone)}T00:00:00.000Z`)
    const worker = await db.worker.findUnique({ where: { id: context.actorId }, select: { employeeId: true } })
    const lead = worker?.employeeId ? await db.teamMember.findFirst({ where: { employeeId: worker.employeeId, siteId: context.siteId, isLead: true, since: { lte: day }, OR: [{ until: null }, { until: { gte: day } }], team: { status: 'ACTIVE' } }, orderBy: [{ since: 'desc' }, { id: 'asc' }], select: { team: { select: { lineId: true } } } }) : null
    return workDayOf(db, { siteId: context.siteId, lineId: lead?.team.lineId ?? null, timezone: site?.timezone ?? null, leaderId: context.actorId, now })
  })
}
