import type { FactoryClient } from '@nexus/factory-db'
import { BUSINESS_TIME_ZONE, businessDate, type BusinessDate } from '@nexus/factory-domain/core/time'
import type { CommandTx } from './command'
import { readableZone } from './zones'

/**
 * "Today" of a group. A company in Lahore begins its day four hours before one in Italy, so a list over several companies has no one day:
 * an order is late on the clock of ITS company, work on the clock of the PLANT it is made at (`sitesToday`). `of` says the day of a row; `onItsDay` turns a filter that asks for a day into one that asks each
 * company for its own. Where every company has the same day (most groups, and every group at noon) the filter is the plain one, as it always was.
 */
export interface GroupToday {
  /** The day at this company (or plant). One the reader does not see, or none: Italy's. */
  readonly of: (id: string | null | undefined) => BusinessDate
  /** Each day there is now, with its companies (or plants). */
  readonly groups: readonly { readonly day: BusinessDate; readonly ids: readonly string[] }[]
  /** Each clock there is, with the day it shows and its companies (or plants). */
  readonly clocks: readonly { readonly zone: string; readonly day: BusinessDate; readonly ids: readonly string[] }[]
  /** The column of a row that names it. */
  readonly by: 'companyId' | 'siteId'
}

/** The one day a list is said to be of: the asked company's; without one, the day all of them have, else Italy's. */
export const dayToSay = (today: GroupToday, id?: string | null): BusinessDate => (id ? today.of(id) : today.groups.length === 1 ? today.groups[0]!.day : today.of(null))

/** The last day it is anywhere in the group: a read "up to today" leaves out nothing that happened. */
export const lastDayOf = (today: GroupToday): BusinessDate => today.groups.at(-1)?.day ?? today.of(null)

/** From the companies (or plants) as they are read (pure). */
export function todayOfCompanies(rows: readonly { readonly id: string; readonly timezone: string }[], now: Date, by: GroupToday['by'] = 'companyId'): GroupToday {
  const places = rows.map((row) => ({ id: row.id, timezone: readableZone(row.timezone) }))
  const days = new Map(places.map((place) => [place.id, businessDate(now, place.timezone)]))
  const byDay = new Map<BusinessDate, string[]>()
  const byZone = new Map<string, string[]>()
  for (const place of places) byZone.set(place.timezone, [...(byZone.get(place.timezone) ?? []), place.id])
  for (const [id, day] of days) byDay.set(day, [...(byDay.get(day) ?? []), id])
  return {
    of: (id) => (id ? days.get(id) : undefined) ?? businessDate(now, BUSINESS_TIME_ZONE),
    groups: [...byDay].sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, ids]) => ({ day, ids })),
    clocks: [...byZone].map(([zone, ids]) => ({ zone, day: businessDate(now, zone), ids })),
    by,
  }
}

export const groupToday = async (db: Pick<FactoryClient | CommandTx, 'company'>, now: Date): Promise<GroupToday> =>
  todayOfCompanies(await db.company.findMany({ select: { id: true, timezone: true } }), now)

/** The same by plant: for work, which is late on the clock of the plant it is made at. */
export const sitesToday = async (db: Pick<FactoryClient | CommandTx, 'site'>, now: Date): Promise<GroupToday> =>
  todayOfCompanies(await db.site.findMany({ select: { id: true, timezone: true } }), now, 'siteId')

/** One day for every company: a letter of a day (the morning's digest) speaks of that day. */
export const oneDay = (day: BusinessDate): GroupToday => ({ of: () => day, groups: [{ day, ids: [] }], clocks: [{ zone: BUSINESS_TIME_ZONE, day, ids: [] }], by: 'companyId' })

/** A filter of rows that name their company (or plant) and asks for a day: for each its own. */
export function onItsDay<Where extends object>(today: GroupToday, where: (day: BusinessDate) => Where): Where {
  if (today.groups.length <= 1) return where(today.groups[0]?.day ?? today.of(null))
  return { OR: today.groups.map(({ day, ids }) => ({ AND: [{ [today.by]: { in: [...ids] } }, where(day)] })) } as unknown as Where
}

/** The same for rows that name their company through another one (a line through its order): `of` says how. */
export function onTheirDay<Where extends object>(today: GroupToday, of: (ids: string[]) => Where, where: (day: BusinessDate) => Where): Where {
  if (today.groups.length <= 1) return where(today.groups[0]?.day ?? today.of(null))
  return { OR: today.groups.map(({ day, ids }) => ({ AND: [of([...ids]), where(day)] })) } as unknown as Where
}

/** The same for a filter on a MOMENT that asks for a day (sent on, opened on, closed this month): the day begins and ends on that company's clock. */
export function onItsClock<Where extends object>(today: GroupToday, where: (day: BusinessDate, zone: string) => Where): Where {
  if (today.clocks.length <= 1) return where(today.clocks[0]?.day ?? today.of(null), today.clocks[0]?.zone ?? BUSINESS_TIME_ZONE)
  return { OR: today.clocks.map(({ day, zone, ids }) => ({ AND: [{ [today.by]: { in: [...ids] } }, where(day, zone)] })) } as unknown as Where
}

/** The same for rows worked out in code: a test that asks for a day, made once for each day there is. */
export function testOnItsDay<Row>(today: GroupToday, testOf: (day: BusinessDate) => (row: Row) => boolean, idOf: (row: Row) => string): (row: Row) => boolean {
  const tests = new Map<BusinessDate, (row: Row) => boolean>()
  return (row) => {
    const day = today.of(idOf(row))
    if (!tests.has(day)) tests.set(day, testOf(day))
    return tests.get(day)!(row)
  }
}
