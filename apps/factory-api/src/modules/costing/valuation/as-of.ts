import type { Reader } from '../actual/store'
import { businessDayRange, type BusinessDate } from '@nexus/factory-domain/core/time'
import { groupToday } from '../../../core/today'

/** The last instant of a day on a clock: every move up to its end. */
export const endOfDay = (day: BusinessDate, zone: string): Date => new Date(businessDayRange(day, zone).end.getTime() - 1)

/** The end of a day at every company: the day ends in Lahore four hours before it ends in Italy. */
export interface StockAsOf {
  readonly day: BusinessDate
  readonly endOf: (companyId: string | null | undefined) => Date
  /** Each end there is, with its companies. */
  readonly ends: readonly { readonly at: Date; readonly ids: readonly string[] }[]
}

export async function stockAsOf(db: Reader, day: BusinessDate): Promise<StockAsOf> {
  const { clocks, zone } = await groupToday(db, new Date())
  return { day, endOf: (companyId) => endOfDay(day, zone(companyId)), ends: clocks.map((clock) => ({ at: endOfDay(day, clock.zone), ids: clock.ids })) }
}

/** Rows of a moment up to the end of the day at their company. */
export const upTo = <Where extends object>(asOf: StockAsOf | null, where: (at: Date) => Where): Where =>
  asOf === null ? ({} as Where) : asOf.ends.length <= 1 ? where(asOf.ends[0]?.at ?? asOf.endOf(null)) : ({ OR: asOf.ends.map(({ at, ids }) => ({ AND: [{ companyId: { in: [...ids] } }, where(at)] })) } as unknown as Where)

/** One moment for every company: a report that has its own end of the day. */
export const asAtMoment = (day: BusinessDate, at: Date): StockAsOf => ({ day, endOf: () => at, ends: [{ at, ids: [] }] })
