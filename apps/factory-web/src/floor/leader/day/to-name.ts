import type { BasketTeam, LeaderDayRead } from '../../basket/api'
import { basketNameOf } from '../../basket/model'

/**
 * Nobody of Quality is named today for a restricted order: the team leader names somebody, one press for its checks on the line, at the end and the release
 * after it. It is the ordinary give of today, of the order's quality step, so nobody loses a basket; only its list is another one: who does these checks and is
 * signed in now, whose ever team they are in (the server says who).
 */
export type ToName = LeaderDayRead['toName'][number]

/** What a row is called: its basket, or the work order's number while nothing is cut. */
export const nameOfRow = (row: Pick<ToName, 'code' | 'uncut'>): string => (row.uncut ? row.code : basketNameOf(row.code))

/** How many rows stand on the first page; the others follow once these are named. */
export const TO_NAME_SHOWN = 2

/** The team as the give window reads it, with these people in the place of the leader's own. What each has now is not known here, so the window says nothing of it (GiveWindow `naming`). */
export const teamToName = (team: BasketTeam, row: ToName): BasketTeam => ({
  ...team,
  people: row.people.map(({ key, name }) => ({ key, name, holds: null, elsewhere: false, working: [], given: [], signedIn: true, signedInAt: null })),
})
