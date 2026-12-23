import type { BasketTeam, LeaderDayRead } from '../../basket/api'

/**
 * A basket of a restricted order stands at its final check, and nobody of Quality may open it: the team leader names somebody. It is the ordinary give of
 * today; only its list is another one: who checks and releases and is signed in now, whose ever team they are in (the server says who).
 */
export type ToName = LeaderDayRead['toName'][number]

/** How many rows stand on the first page; the others follow once these are named. */
export const TO_NAME_SHOWN = 2

/** The team as the give window reads it, with these people in the place of the leader's own. What each has now is not known here, so the window says nothing of it (GiveWindow `namesOnly`). */
export const teamToName = (team: BasketTeam, row: ToName): BasketTeam => ({
  ...team,
  people: row.people.map(({ key, name }) => ({ key, name, holds: null, elsewhere: false, working: [], given: [], signedIn: true, signedInAt: null })),
})
