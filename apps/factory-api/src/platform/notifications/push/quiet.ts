import type { Prisma } from '@nexus/factory-db'
import { BUSINESS_TIME_ZONE, businessDate } from '@nexus/factory-domain/core/time'
import { localInstant } from '@nexus/factory-domain/calendars/dates'
import { officeHoursOf, officeIsQuiet } from '@nexus/factory-domain/production/calls/phone-ring'
import type { CommandCaller } from '../../../core/command'
import { EDITED, MADE_BY_ITSELF } from '../../calendars/calendars'
import { workingTimeFor } from '../../calendars/service'

/** Is the phone of an office person of this company left alone now? A company that keeps no calendar works every day. */
export type OfficeQuiet = (caller: CommandCaller, companyId: string | null, now: Date) => Promise<boolean>

const weekIsNobodys = async (db: Pick<Prisma.TransactionClient, 'auditLog'>, calendarId: string): Promise<boolean> => {
  const about = { recordType: 'WorkCalendar', recordId: calendarId }
  return (await db.auditLog.count({ where: { ...about, action: MADE_BY_ITSELF } })) > 0 && (await db.auditLog.count({ where: { ...about, action: EDITED } })) === 0
}

/**
 * The quiet hours of the office's phones: outside the hours the company keeps for the day in its calendar (none kept: the hours of
 * factory-domain calls/phone-ring, by its own clock), and the days it does not work. What is not pushed waits in the bell. When the calendar cannot
 * be read only the hours count: a notice too many costs less than one that nobody got.
 */
export const officeQuietNow: OfficeQuiet = async (caller, companyId, now) =>
  caller.withClient(async (db) => {
    const company = companyId ? await db.company.findUnique({ where: { id: companyId }, select: { timezone: true } }) : null
    const timeZone = company?.timezone || BUSINESS_TIME_ZONE
    const calendar = companyId ? await db.workCalendar.findFirst({ where: { scope: 'COMPANY', companyId, status: 'ACTIVE' }, select: { id: true } }) : null
    if (!companyId || !calendar) return officeIsQuiet(now, timeZone, true)
    const today = businessDate(now, timeZone)
    const day = await workingTimeFor(db, { scope: 'COMPANY', id: companyId }, today, today).then((time) => time.days[0] ?? null).catch(() => null)
    // A calendar the app made to hold the holidays: its Monday to Friday is nobody's choice, only its dated days are closed.
    if (day && !day.working && day.reason === 'DAY_OFF' && (await weekIsNobodys(db, calendar.id))) return officeIsQuiet(now, timeZone, true)
    // The default pattern is nobody's own: the company never typed its hours.
    const hours = day && day.working && day.pattern?.source !== 'DEFAULT' ? officeHoursOf(day.shifts, localInstant(today, 24 * 60, timeZone)) : null
    return officeIsQuiet(now, timeZone, day === null || day.working, hours)
  })
