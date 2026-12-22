import { businessDate } from '@nexus/factory-domain/core/time'
import { fitsPerson, proposeShares } from '@nexus/factory-domain/production/now/waiting'
import { formatTime } from '../../../lib/i18n/format'
import type { Locale } from '../../../lib/i18n/locales'
import type { ShareGiveBody, StoppedBasket } from '../../../lib/team-hand/give-many'
import type { PersonNow, TeamsNow, Waiting } from './now-api'

/** Production › Teams, who has what now: without React or the network. What waits stands in the server's order (late first); nothing is sorted here. */

export const TEAMS_NOW_NS = 'teams-now'

/** 18/12 */
export const dayWords = (date: string): string => `${date.slice(8, 10)}/${date.slice(5, 7)}`

/** The time of today, else the day: both read in the factory's zone, never the browser's. */
export function whenWords(at: string, now: string, locale: Locale): string {
  const day = businessDate(new Date(at))
  return day === businessDate(new Date(now)) ? formatTime(at, { locale }) : dayWords(day)
}

/** A person of a team's column as the page draws them: what they have now; null: nothing is known of them (no names here, or no account). */
export const personOf = (now: TeamsNow | null, employeeId: string): PersonNow | null => (now?.named ? (now.people.find((person) => person.employeeId === employeeId) ?? null) : null)

/** The people with nothing in hand, by name. */
export const freePeople = (now: TeamsNow | null): PersonNow[] => (now?.named ? now.people.filter((person) => person.free).sort((a, b) => a.name.localeCompare(b.name)) : [])

/**
 * The baskets a person may be handed: the ones of their departments first (their own team's or nobody's before another team's), and the rest
 * of the site behind "Show all".
 */
export function waitingFor(now: TeamsNow, person: Pick<PersonNow, 'departmentIds' | 'teamIds'>): { readonly here: readonly Waiting[]; readonly rest: readonly Waiting[] } {
  const inDepartment = now.waiting.filter((basket) => basket.departmentId !== null && person.departmentIds.includes(basket.departmentId))
  const own = inDepartment.filter((basket) => fitsPerson(basket, person))
  const others = inDepartment.filter((basket) => !own.includes(basket))
  return { here: [...own, ...others], rest: now.waiting.filter((basket) => !inDepartment.includes(basket)) }
}

// ---- Share out -------------------------------------------------------------------------------------------------------------------------

export interface ShareRow {
  readonly person: PersonNow
  /** The basket they get; null: none in this press. */
  readonly bundleId: string | null
  /** Why the last press stopped at this row; null: nothing. */
  readonly stopped: StoppedBasket | null
}

/** The window's rows when it opens: every free person, with the app's proposal. */
export function shareRowsOf(now: TeamsNow): ShareRow[] {
  const people = freePeople(now)
  const proposal = proposeShares(people, now.waiting)
  return people.map((person) => ({ person, bundleId: proposal.get(person.workerId) ?? null, stopped: null }))
}

/** Another basket (or none) for one row; a basket another row had goes there no more. */
export const withBasket = (rows: readonly ShareRow[], workerId: string, bundleId: string | null): ShareRow[] =>
  rows.map((row) => (row.person.workerId === workerId ? { ...row, bundleId, stopped: null } : bundleId !== null && row.bundleId === bundleId ? { ...row, bundleId: null, stopped: null } : row))

/** The rows after the page read again, or after a press was stopped: what is gone is taken off, and why stands at its row. */
export const withStopped = (rows: readonly ShareRow[], stopped: readonly StoppedBasket[]): ShareRow[] => rows.map((row) => ({ ...row, stopped: stopped.find((one) => one.bundleId === row.bundleId) ?? null }))

export const givesOf = (rows: readonly ShareRow[]): ShareGiveBody[] => rows.flatMap((row) => (row.bundleId ? [{ workerId: row.person.workerId, bundleIds: [row.bundleId] }] : []))

/** The baskets a row may choose: the ones that fit the person, and the one it has. */
export const choicesOf = (now: TeamsNow, row: ShareRow): Waiting[] => {
  const { here, rest } = waitingFor(now, row.person)
  return [...here, ...rest.filter((basket) => basket.bundleId === row.bundleId)]
}
