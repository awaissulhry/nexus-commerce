import { dayOf as calendarDayOf } from '@nexus/factory-domain/calendars/working-time'
import { localInstant, plusDays } from '@nexus/factory-domain/calendars/dates'
import { BUSINESS_TIME_ZONE, businessDate, businessDayStart, type BusinessDate } from '@nexus/factory-domain/core/time'
import { LEADER_DAY, shiftOf, type LeaderShift } from '@nexus/factory-domain/production/baskets/leader-day'
import type { CommandCaller } from '../../../core/command'
import type { FloorContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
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
 *   start   from when on something is of this work day: midnight, or the first arrivals of a shift that began before it
 */
export interface WorkDay {
  readonly today: BusinessDate
  readonly day: BusinessDate
  readonly start: Date
  readonly shift: LeaderShift | null
}

/** The first hour and the last one of a day without a shift in the calendar. */
const PLAIN_DAY = Object.freeze({ from: 8 * 60, to: 18 * 60 })

export interface WorkDayInput {
  readonly siteId: string
  readonly lineId: string | null
  readonly timezone: string | null
  readonly leaderId: string
  readonly now: Date
}

async function shiftsOf(db: Reader, input: WorkDayInput, today: BusinessDate): Promise<LeaderShift[]> {
  const owner = input.lineId ? ({ scope: 'LINE', id: input.lineId } as const) : ({ scope: 'SITE', id: input.siteId } as const)
  const days = [plusDays(today, -1), today, plusDays(today, 1)]
  const calendar = (await workingCalendarsFor(db, [owner], { from: days[0]!, to: days[2]! })).get(ownerKey(owner))?.calendar
  const shifts = calendar ? days.flatMap((day) => calendarDayOf(calendar, day).shifts.map(({ start, end }) => ({ start, end }))) : []
  const zone = input.timezone ?? BUSINESS_TIME_ZONE
  const plain = { start: localInstant(today, PLAIN_DAY.from, zone), end: localInstant(today, PLAIN_DAY.to, zone) }
  return shifts.some((shift) => shift.start < plain.end && plain.start < shift.end) ? shifts : [...shifts, plain]
}

/** When the leader came: the session that began before midnight and still runs (a night shift), else their first sign-in of today. */
async function cameAtOf(db: Reader, input: WorkDayInput, dayStart: Date): Promise<Date | null> {
  const session = await db.floorSession.findFirst({
    where: { siteId: input.siteId, workerId: input.leaderId, OR: [{ startedAt: { gte: dayStart } }, { endedAt: null, endsAt: { gt: input.now } }] },
    orderBy: [{ startedAt: 'asc' }, { id: 'asc' }],
    select: { startedAt: true },
  })
  return session?.startedAt ?? null
}

export async function workDayOf(db: Reader, input: WorkDayInput): Promise<WorkDay> {
  const zone = input.timezone ?? undefined
  const today = businessDate(input.now, zone)
  const midnight = businessDayStart(today, zone)
  const shift = shiftOf(await shiftsOf(db, input, today), await cameAtOf(db, input, midnight), input.now)
  if (!shift || shift.start >= midnight) return { today, day: today, start: midnight, shift }
  return { today, day: businessDate(shift.start, zone), start: new Date(shift.start.getTime() - LEADER_DAY.earlyMs), shift }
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

/** The day before, while its night shift still runs; null: the work day is today's. */
export async function nightBefore(caller: CommandCaller, context: FloorContext): Promise<BusinessDate | null> {
  const { today, day } = await workDayNow(caller, context, serverClock.now())
  return day < today ? day : null
}
