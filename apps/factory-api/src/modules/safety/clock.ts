import type { FactoryClient } from '@nexus/factory-db'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import type { CommandTx } from '../../core/command'
import { dayToSay, lastDayOf, todayOfCompanies, type GroupToday } from '../../core/today'

/**
 * The day of a thing of safety: that of its plant; of its company where it is of no plant (an appointment for the whole company, a register of all). An
 * appointment ends, a measure is late, a course runs out and a session was held on the day it is where the people are.
 */
export interface SafetyClock {
  readonly sites: GroupToday
  readonly companies: GroupToday
}
export interface Place {
  readonly companyId?: string | null | undefined
  readonly siteId?: string | null | undefined
}
type Db = Pick<FactoryClient | CommandTx, 'company' | 'site'>

export const safetyClock = async (db: Db, now: Date): Promise<SafetyClock> => ({
  sites: todayOfCompanies(await db.site.findMany({ select: { id: true, timezone: true } }), now, 'siteId'),
  companies: todayOfCompanies(await db.company.findMany({ select: { id: true, timezone: true } }), now),
})

/** The day of a row, and the day a list is said to be of (the plant or the company that was asked for). */
export const dayAt = (clock: SafetyClock, place: Place): BusinessDate => (place.siteId ? clock.sites.of(place.siteId) : place.companyId ? clock.companies.of(place.companyId) : dayToSay(clock.sites))
/** The clock of a row: the day of a moment of it. */
export const zoneAt = (clock: SafetyClock, place: Place): string => (place.siteId ? clock.sites.zone(place.siteId) : clock.companies.zone(place.companyId))
/** Inside a command on one thing. */
export const placeDay = async (db: Db, place: Place, now: Date): Promise<BusinessDate> => dayAt(await safetyClock(db, now), place)
/** The last day it is anywhere: a read that is told apart row by row afterwards leaves out nothing. */
export const lastDay = (clock: SafetyClock): BusinessDate => [lastDayOf(clock.sites), lastDayOf(clock.companies)].sort().at(-1)!
/** The first one: a read of what is still in force keeps what is so anywhere. */
export const firstDay = (clock: SafetyClock): BusinessDate => [clock.sites.groups[0]?.day ?? clock.sites.of(null), clock.companies.groups[0]?.day ?? clock.companies.of(null)].sort()[0]!

/** A filter of rows that name their plant, or only their company: each asked for its own day. */
export function onPlacesDay<Where extends object>(clock: SafetyClock, where: (day: BusinessDate) => Where): Where {
  const days = new Set([...clock.sites.groups, ...clock.companies.groups].map((group) => group.day))
  if (days.size <= 1) return where([...days][0] ?? clock.sites.of(null))
  return {
    OR: [
      ...clock.sites.groups.map(({ day, ids }) => ({ AND: [{ siteId: { in: [...ids] } }, where(day)] })),
      ...clock.companies.groups.map(({ day, ids }) => ({ AND: [{ siteId: null, companyId: { in: [...ids] } }, where(day)] })),
    ],
  } as unknown as Where
}

/** People (rows that name a plant) by the day it is there: one part where all have the same, as most of the day. */
export function byDay<Row extends { readonly siteId: string }>(sites: GroupToday, rows: readonly Row[]): { readonly today: BusinessDate; readonly rows: Row[] }[] {
  const parts = new Map<BusinessDate, Row[]>()
  for (const row of rows) {
    const day = sites.of(row.siteId)
    const part = parts.get(day)
    if (part) part.push(row)
    else parts.set(day, [row])
  }
  return [...parts].sort(([a], [b]) => (a < b ? -1 : 1)).map(([today, own]) => ({ today, rows: own }))
}
