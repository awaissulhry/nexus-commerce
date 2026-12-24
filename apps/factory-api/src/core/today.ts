import type { FactoryClient } from '@nexus/factory-db'
import { BUSINESS_TIME_ZONE, businessDate, type BusinessDate } from '@nexus/factory-domain/core/time'
import type { CommandTx } from './command'

/**
 * "Today" of a group. A company in Lahore begins its day four hours before one in Italy, so a list over several companies has no one day:
 * an order is late on the clock of ITS company. `of` says the day of a row; `onItsDay` turns a filter that asks for a day into one that asks each
 * company for its own. Where every company has the same day (most groups, and every group at noon) the filter is the plain one, as it always was.
 */
export interface GroupToday {
  /** The day at this company. A company the reader does not see, or none: Italy's. */
  readonly of: (companyId: string | null | undefined) => BusinessDate
  /** Each day there is now, with its companies. */
  readonly groups: readonly { readonly day: BusinessDate; readonly companyIds: readonly string[] }[]
}

/** From the companies as they are read (pure). */
export function todayOfCompanies(companies: readonly { readonly id: string; readonly timezone: string }[], now: Date): GroupToday {
  const days = new Map(companies.map((company) => [company.id, businessDate(now, company.timezone)]))
  const byDay = new Map<BusinessDate, string[]>()
  for (const [id, day] of days) byDay.set(day, [...(byDay.get(day) ?? []), id])
  return {
    of: (companyId) => (companyId ? days.get(companyId) : undefined) ?? businessDate(now, BUSINESS_TIME_ZONE),
    groups: [...byDay].sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, companyIds]) => ({ day, companyIds })),
  }
}

export const groupToday = async (db: Pick<FactoryClient | CommandTx, 'company'>, now: Date): Promise<GroupToday> =>
  todayOfCompanies(await db.company.findMany({ select: { id: true, timezone: true } }), now)

/** One day for every company: a letter of a day (the morning's digest) speaks of that day. */
export const oneDay = (day: BusinessDate): GroupToday => ({ of: () => day, groups: [{ day, companyIds: [] }] })

/** A filter of rows with a `companyId` that asks for a day: for each company its own. */
export function onItsDay<Where extends object>(today: GroupToday, where: (day: BusinessDate) => Where): Where {
  if (today.groups.length <= 1) return where(today.groups[0]?.day ?? today.of(null))
  return { OR: today.groups.map(({ day, companyIds }) => ({ AND: [{ companyId: { in: [...companyIds] } }, where(day)] })) } as unknown as Where
}
