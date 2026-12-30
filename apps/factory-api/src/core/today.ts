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
  /** The clock of this company (or plant): the day of a moment of a row of it. */
  readonly zone: (id: string | null | undefined) => string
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
  const zones = new Map(places.map((place) => [place.id, place.timezone]))
  const byDay = new Map<BusinessDate, string[]>()
  const byZone = new Map<string, string[]>()
  for (const place of places) byZone.set(place.timezone, [...(byZone.get(place.timezone) ?? []), place.id])
  for (const [id, day] of days) byDay.set(day, [...(byDay.get(day) ?? []), id])
  return {
    of: (id) => (id ? days.get(id) : undefined) ?? businessDate(now, BUSINESS_TIME_ZONE),
    zone: (id) => (id ? zones.get(id) : undefined) ?? BUSINESS_TIME_ZONE,
    groups: [...byDay].sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, ids]) => ({ day, ids })),
    clocks: [...byZone].map(([zone, ids]) => ({ zone, day: businessDate(now, zone), ids })),
    by,
  }
}

export const groupToday = async (db: Pick<FactoryClient | CommandTx, 'company'>, now: Date): Promise<GroupToday> =>
  todayOfCompanies(await db.company.findMany({ select: { id: true, timezone: true } }), now)

/** The day of a record that may belong to one company or to all of them (a customer, a price list): its company's, else the one all of them share. */
export const ownDay = async (db: Pick<FactoryClient | CommandTx, 'company'>, companyId: string | null | undefined, now: Date): Promise<BusinessDate> =>
  dayToSay(await groupToday(db, now), companyId)

/** The same day with the clock it is read on: for the moments of that record too. */
export async function ownClock(db: Pick<FactoryClient | CommandTx, 'company'>, companyId: string | null | undefined, now: Date): Promise<{ readonly day: BusinessDate; readonly zone: string }> {
  const today = await groupToday(db, now)
  return { day: dayToSay(today, companyId), zone: zoneToSay(today, companyId) }
}

/**
 * The clock the day of `dayToSay` is read on, never another one: its company's; else, where all have the same day, one that shows it (Italy's, if it is
 * among them); else Italy's.
 */
export function zoneToSay(today: GroupToday, id?: string | null): string {
  if (id) return today.zone(id)
  if (today.groups.length !== 1) return today.zone(null)
  return (today.clocks.find((clock) => clock.zone === BUSINESS_TIME_ZONE) ?? today.clocks[0]!).zone
}

/** The same by plant: for work, which is late on the clock of the plant it is made at. */
export const sitesToday = async (db: Pick<FactoryClient | CommandTx, 'site'>, now: Date): Promise<GroupToday> =>
  todayOfCompanies(await db.site.findMany({ select: { id: true, timezone: true } }), now, 'siteId')

/** One day for every company: a letter of a day (the morning's digest) speaks of that day. */
export const oneDay = (day: BusinessDate): GroupToday => ({ of: () => day, zone: () => BUSINESS_TIME_ZONE, groups: [{ day, ids: [] }], clocks: [{ zone: BUSINESS_TIME_ZONE, day, ids: [] }], by: 'companyId' })

/** A filter of rows that name their company (or plant) and asks for a day: for each its own. */
export function onItsDay<Where extends object>(today: GroupToday, where: (day: BusinessDate) => Where, /** Rows of no company too (the column may be empty). */ orNone = false): Where {
  if (today.groups.length <= 1) return where(today.groups[0]?.day ?? today.of(null))
  const own = today.groups.map(({ day, ids }) => ({ AND: [{ [today.by]: { in: [...ids] } }, where(day)] }))
  return { OR: [...own, ...(orNone ? [{ AND: [{ [today.by]: null }, where(today.of(null))] }] : [])] } as unknown as Where
}

/** The same for rows that name their company through another one (a line through its order): `of` says how. */
export function onTheirDay<Where extends object>(today: GroupToday, of: (ids: string[]) => Where, where: (day: BusinessDate) => Where, /** How a row says that it is of no company (it may be). */ ofNone?: Where): Where {
  if (today.groups.length <= 1) return where(today.groups[0]?.day ?? today.of(null))
  const own = today.groups.map(({ day, ids }) => ({ AND: [of([...ids]), where(day)] }))
  return { OR: [...own, ...(ofNone ? [{ AND: [ofNone, where(today.of(null))] }] : [])] } as unknown as Where
}

/** The same for a filter on a MOMENT that asks for a day (sent on, opened on, closed this month): the day begins and ends on that company's clock. */
export function onItsClock<Where extends object>(today: GroupToday, where: (day: BusinessDate, zone: string) => Where, /** Rows of no company too (the column may be empty): on Italy's clock. */ orNone = false): Where {
  if (today.clocks.length <= 1) return where(today.clocks[0]?.day ?? today.of(null), today.clocks[0]?.zone ?? BUSINESS_TIME_ZONE)
  const own = today.clocks.map(({ day, zone, ids }) => ({ AND: [{ [today.by]: { in: [...ids] } }, where(day, zone)] }))
  return { OR: [...own, ...(orNone ? [{ AND: [{ [today.by]: null }, where(today.of(null), today.zone(null))] }] : [])] } as unknown as Where
}

/** The same for a moment of rows that name their company through another one: `of` says how. */
export function onTheirClock<Where extends object>(today: GroupToday, of: (ids: string[]) => Where, where: (day: BusinessDate, zone: string) => Where, /** How a row says that it is of no company (it may be): on Italy's clock. */ ofNone?: Where): Where {
  if (today.clocks.length <= 1) return where(today.clocks[0]?.day ?? today.of(null), today.clocks[0]?.zone ?? BUSINESS_TIME_ZONE)
  const own = today.clocks.map(({ day, zone, ids }) => ({ AND: [of([...ids]), where(day, zone)] }))
  return { OR: [...own, ...(ofNone ? [{ AND: [ofNone, where(today.of(null), today.zone(null))] }] : [])] } as unknown as Where
}

/** The same for rows worked out in code: a test that asks for a day, made once for each day there is. */
export function testOnItsDay<Row>(today: GroupToday, testOf: (day: BusinessDate) => (row: Row) => boolean, /** Its company (or plant); none: the day all of them share. */ idOf: (row: Row) => string | null): (row: Row) => boolean {
  const tests = new Map<BusinessDate, (row: Row) => boolean>()
  return (row) => {
    const day = dayToSay(today, idOf(row))
    if (!tests.has(day)) tests.set(day, testOf(day))
    return tests.get(day)!(row)
  }
}
