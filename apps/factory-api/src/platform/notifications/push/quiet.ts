import { BUSINESS_TIME_ZONE, businessDate } from '@nexus/factory-domain/core/time'
import { localInstant } from '@nexus/factory-domain/calendars/dates'
import { officeHoursOf, officeIsQuiet } from '@nexus/factory-domain/production/calls/phone-ring'
import type { CommandCaller } from '../../../core/command'
import { workingTimeFor } from '../../calendars/service'

/** Is the phone of an office person of this company left alone now? A company that keeps no calendar works every day. */
export type OfficeQuiet = (caller: CommandCaller, companyId: string | null, now: Date) => Promise<boolean>

/**
 * The quiet hours of the office's phones: outside the hours the company keeps for the day in its calendar (none kept: the hours of
 * factory-domain calls/phone-ring, by its own clock), and the days it does not work. What is not pushed waits in the bell. When the calendar cannot
 * be read only the hours count: a notice too many costs less than one that nobody got.
 */
export const officeQuietNow: OfficeQuiet = async (caller, companyId, now) =>
  caller.withClient(async (db) => {
    const company = companyId ? await db.company.findUnique({ where: { id: companyId }, select: { timezone: true } }) : null
    const timeZone = company?.timezone || BUSINESS_TIME_ZONE
    if (!companyId || (await db.workCalendar.count({ where: { scope: 'COMPANY', companyId, status: 'ACTIVE' } })) === 0) return officeIsQuiet(now, timeZone, true)
    const today = businessDate(now, timeZone)
    const day = await workingTimeFor(db, { scope: 'COMPANY', id: companyId }, today, today).then((time) => time.days[0] ?? null).catch(() => null)
    // The default pattern is nobody's own: the company never typed its hours.
    const hours = day && day.working && day.pattern?.source !== 'DEFAULT' ? officeHoursOf(day.shifts, localInstant(today, 24 * 60, timeZone)) : null
    return officeIsQuiet(now, timeZone, day === null || day.working, hours)
  })
