import type { FactoryClient } from '@nexus/factory-db'
import { BUSINESS_TIME_ZONE, businessDayRange, type BusinessDate } from '@nexus/factory-domain/core/time'
import type { CommandTx } from './command'

/** The clock of a company: for its papers, its mails and its money (an office or the system reads it; a partner reads no company). */
export const companyZone = async (db: Pick<FactoryClient | CommandTx, 'company'>, companyId: string | null | undefined): Promise<string> =>
  (companyId ? await db.company.findUnique({ where: { id: companyId }, select: { timezone: true } }) : null)?.timezone || BUSINESS_TIME_ZONE

/** The clock of a site: for its work. */
export const siteZone = async (db: Pick<FactoryClient | CommandTx, 'site'>, siteId: string | null | undefined): Promise<string> =>
  (siteId ? await db.site.findUnique({ where: { id: siteId }, select: { timezone: true } }) : null)?.timezone || BUSINESS_TIME_ZONE

/**
 * The last moment of a calendar day on a clock (its last millisecond): what is asked for that day is late the next one. The clock is the company's
 * that asks, never left out: the pages and the notices say the day of this moment on that clock, and the paper has to say the same.
 */
export const lastMomentOf = (day: BusinessDate, timeZone: string): Date => new Date(businessDayRange(day, timeZone).end.getTime() - 1)
