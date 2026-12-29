import type { FactoryClient } from '@nexus/factory-db'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import type { CommandTx } from '../../core/command'
import { actorOf, type OfficeContext } from '../../core/context'
import { dayToSay, groupToday, sitesToday, zoneToSay, type GroupToday } from '../../core/today'

/**
 * "Today" of a person's own list: their tasks and their reminders. A task is due on the clock of its plant; one of no plant on its company's; one of
 * nobody's on the clock the PERSON works by: the companies their roles reach, when those have one day, else Italy's.
 */
export interface TaskClock {
  /** The day a task counts on. */
  readonly of: (row: { readonly siteId: string | null; readonly companyId: string | null }) => BusinessDate
  /** A filter that asks for a day: each task on its own. */
  readonly where: <Where extends object>(ask: (day: BusinessDate) => Where) => Where
  /** The person's own day and clock: what the list says it is. */
  readonly own: BusinessDate
  readonly zone: string
}

type Db = Pick<FactoryClient | CommandTx, 'company' | 'site'>

/** The clock a person works by: their companies' when all of those have one day, else Italy's. */
export function ownClock(companies: GroupToday, context: OfficeContext): { readonly day: BusinessDate; readonly zone: string } {
  const grants = actorOf(context).grants
  if (grants.some((grant) => grant.companies === 'all')) return { day: dayToSay(companies), zone: zoneToSay(companies) }
  const mine = [...new Set(grants.flatMap((grant) => (grant.companies === 'all' ? [] : [...grant.companies])))]
  const zones = [...new Set(mine.map((id) => companies.zone(id)))]
  if (zones.length === 1) return { day: companies.of(mine[0]), zone: zones[0]! }
  const days = new Set(mine.map((id) => companies.of(id)))
  return days.size === 1 ? { day: companies.of(mine[0]), zone: companies.zone(mine[0]) } : { day: companies.of(null), zone: companies.zone(null) }
}

/** The clock a person works by, read now. */
export const personClock = async (db: Pick<FactoryClient | CommandTx, 'company'>, context: OfficeContext, now: Date) => ownClock(await groupToday(db, now), context)

export async function taskClock(db: Db, context: OfficeContext, now: Date): Promise<TaskClock> {
  const [sites, companies] = [await sitesToday(db, now), await groupToday(db, now)]
  const own = ownClock(companies, context)
  const days = new Set([own.day, ...sites.groups.map((group) => group.day), ...companies.groups.map((group) => group.day)])
  return {
    own: own.day,
    zone: own.zone,
    of: (row) => (row.siteId ? sites.of(row.siteId) : row.companyId ? companies.of(row.companyId) : own.day),
    where: <Where extends object>(ask: (day: BusinessDate) => Where): Where => {
      if (days.size === 1) return ask(own.day)
      return {
        OR: [
          ...sites.groups.map(({ day, ids }) => ({ AND: [{ siteId: { in: [...ids] } }, ask(day)] })),
          ...companies.groups.map(({ day, ids }) => ({ AND: [{ siteId: null, companyId: { in: [...ids] } }, ask(day)] })),
          { AND: [{ siteId: null, companyId: null }, ask(own.day)] },
        ],
      } as unknown as Where
    },
  }
}

/** The day one task counts on, read now. */
export const taskDay = async (db: Db, context: OfficeContext, row: { readonly siteId: string | null; readonly companyId: string | null }, now: Date): Promise<BusinessDate> => (await taskClock(db, context, now)).of(row)
