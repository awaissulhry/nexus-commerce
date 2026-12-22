import { BUSINESS_TIME_ZONE, businessDate } from '@nexus/factory-domain/core/time'
import { officeIsQuiet } from '@nexus/factory-domain/production/calls/ring'
import type { CommandCaller } from '../../../core/command'
import { workingTimeFor } from '../../calendars/service'

/** Is the phone of an office person of this company left alone now? A company that keeps no calendar works every day. */
export type OfficeQuiet = (caller: CommandCaller, companyId: string | null, now: Date) => Promise<boolean>

/**
 * The quiet hours of the office's phones: night (the hours of factory-domain calls/ring, by the company's own clock) and the days its
 * calendar does not work. What is not pushed waits in the bell. When the calendar cannot be read only the hours count: a notice too many
 * costs less than one that nobody got.
 */
export const officeQuietNow: OfficeQuiet = async (caller, companyId, now) =>
  caller.withClient(async (db) => {
    const company = companyId ? await db.company.findUnique({ where: { id: companyId }, select: { timezone: true } }) : null
    const timeZone = company?.timezone || BUSINESS_TIME_ZONE
    if (!companyId || (await db.workCalendar.count({ where: { scope: 'COMPANY', companyId, status: 'ACTIVE' } })) === 0) return officeIsQuiet(now, timeZone, true)
    const today = businessDate(now, timeZone)
    const works = await workingTimeFor(db, { scope: 'COMPANY', id: companyId }, today, today).then((time) => time.workingDays > 0).catch(() => true)
    return officeIsQuiet(now, timeZone, works)
  })
