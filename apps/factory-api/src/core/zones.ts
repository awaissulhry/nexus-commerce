import type { FactoryClient } from '@nexus/factory-db'
import { BUSINESS_TIME_ZONE, businessDate, businessDayRange, type BusinessDate } from '@nexus/factory-domain/core/time'
import { isTimeZone } from '@nexus/factory-domain/calendars/dates'
import type { CommandTx } from './command'

/** A clock as it is kept. None, or one nobody can read, counts as Italy's, as in the database: one bad row must not stop a list over all companies. */
export const readableZone = (timezone: string | null | undefined): string => (timezone && isTimeZone(timezone) ? timezone : BUSINESS_TIME_ZONE)

/** The clock of a company: for its papers, its mails and its money (an office or the system reads it; a partner reads no company). */
export const companyZone = async (db: Pick<FactoryClient | CommandTx, 'company'>, companyId: string | null | undefined): Promise<string> =>
  readableZone((companyId ? await db.company.findUnique({ where: { id: companyId }, select: { timezone: true } }) : null)?.timezone)

/** The clocks of every company, read once: for rows of several. */
export async function companyZones(db: Pick<FactoryClient | CommandTx, 'company'>): Promise<(companyId: string | null | undefined) => string> {
  const zones = new Map((await db.company.findMany({ select: { id: true, timezone: true } })).map((row) => [row.id, row.timezone]))
  return (companyId) => readableZone(companyId ? zones.get(companyId) : null)
}

/**
 * The day of a moment at a company (now: its today): what its papers are dated, numbered and due by. One clock for all of them: a later number of a
 * series never carries an earlier date.
 */
export const companyDay = async (db: Pick<FactoryClient | CommandTx, 'company'>, companyId: string | null | undefined, at: Date): Promise<BusinessDate> =>
  businessDate(at, await companyZone(db, companyId))

/**
 * The day a party's tax number is asked on. Its first day is written in Italy: at a company further west a number saved this evening begins "tomorrow",
 * and a paper of today needs it. `today` is the company's.
 */
export function taxDay(today: BusinessDate, now: Date): BusinessDate {
  const italy = businessDate(now, BUSINESS_TIME_ZONE)
  return italy > today ? italy : today
}

/** The clock of a site: for its work. */
export const siteZone = async (db: Pick<FactoryClient | CommandTx, 'site'>, siteId: string | null | undefined): Promise<string> =>
  readableZone((siteId ? await db.site.findUnique({ where: { id: siteId }, select: { timezone: true } }) : null)?.timezone)

/** The day of a moment at a plant (now: its today): what its people work, are trained and are paid by. */
export const siteDay = async (db: Pick<FactoryClient | CommandTx, 'site'>, siteId: string | null | undefined, at: Date): Promise<BusinessDate> => businessDate(at, await siteZone(db, siteId))

/**
 * The last moment of a calendar day on a clock (its last millisecond): what is asked for that day is late the next one. The clock is the company's
 * that asks, never left out: the pages and the notices say the day of this moment on that clock, and the paper has to say the same.
 */
export const lastMomentOf = (day: BusinessDate, timeZone: string): Date => new Date(businessDayRange(day, timeZone).end.getTime() - 1)
