/**
 * owr-s5-42 (full list row 6, the Owner's yes of 2026-12-02; design P/core.js:451: the department window is ONE tap per department, P
 * has no stations) — which station a floor session takes when its department is picked, pure. apps/factory-api applies it
 * (modules/production/baskets/session.ts, POST /floor/session/department):
 *
 *   the department's stations   the ACTIVE stations of the device's site whose work centre has the department's kind (the rule of
 *                               owb-fl1, unchanged)
 *   a hand pick                 the station the worker picked in the window's second step wins when it is one of them; any other
 *                               (another department's, another site's, an archived one) is refused
 *   the only one                ONE station of the department at the site: taken (one tap, as before)
 *   the team's line             else THE rule (stationFor): the ONE station of the department on the line the worker works on now
 *                               (lineOfWorker: a running loan's line, else their team's); none or several on that line, no team, no
 *                               line → none taken
 *   choose                      several and none taken: their names once (the window's second step "Which one?")
 *   none                        the department has no station at the site: none taken (the phone says so in words)
 *
 *   where work is written       a tablet stands at one station; a person at it who picked another department works there now, so what
 *                               they do is written at the station that pick took (workStationId). The tablet itself is on the record
 *                               too (deviceId): both facts stay
 *
 * Why a station at all: a phone's help call goes to its station's light (calls/station.ts refuses NO_STATION without one), so the rule
 * never guesses — never a station of another site, never one of another line. Nothing here names or measures a person.
 */

/** A station of the device's site as the department pick reads it. */
export interface SiteStation {
  readonly id: string
  readonly name: string
  readonly siteId: string
  /** The line it sits on; null: it stands alone on the site. */
  readonly lineId: string | null
  /** Its work centre's kind (the work it does); null: not known. */
  readonly kind: string | null
  readonly active: boolean
}

/** The department as the pick needs it: the kind of work its stations do. */
export interface PickedDepartment {
  readonly workCentreKind: string
}

/** Where the worker stands: the device's site and the line they work on now (null: none known). */
export interface WorkerPlace {
  readonly siteId: string
  readonly lineId: string | null
}

/** Why the session took its station: picked by hand · the department's only one at the site · the one on the team's line. */
export const STATION_TAKEN_BY = ['HAND', 'ONLY', 'TEAM_LINE'] as const
export type StationTakenBy = (typeof STATION_TAKEN_BY)[number]

export type StationPick<S extends SiteStation> =
  | { readonly kind: 'TAKEN'; readonly station: S; readonly by: StationTakenBy }
  | { readonly kind: 'CHOOSE'; readonly stations: readonly S[] }
  | { readonly kind: 'NONE' }
  /** A hand pick that is not one of the department's stations at the site (refused). */
  | { readonly kind: 'NOT_ITS_STATION' }

/** The department's stations at the site: active, on that site, of the department's kind — in the order given. */
export function stationsOfDepartment<S extends SiteStation>(department: PickedDepartment, siteId: string, stations: readonly S[]): S[] {
  return stations.filter((station) => station.active && station.siteId === siteId && station.kind === department.workCentreKind)
}

/**
 * THE rule: the ONE station of the department on the worker's line at the device's site; null when there is none or several on that
 * line, or no line is known (no team, a team with no line).
 */
export function stationFor<S extends SiteStation>(department: PickedDepartment, place: WorkerPlace, stations: readonly S[]): S | null {
  if (place.lineId === null) return null
  const onLine = stationsOfDepartment(department, place.siteId, stations).filter((station) => station.lineId === place.lineId)
  return onLine.length === 1 ? (onLine[0] ?? null) : null
}

/**
 * The line the worker works on now: a running loan's line (loans of a person never overlap: one at most), else the line of their live
 * team at the site. Null: no loan and no team, a team with no line (a team of the site), or two live rows naming two lines (a move day).
 */
export function lineOfWorker(now: { readonly loanLineIds: readonly string[]; readonly teamLineIds: readonly (string | null)[] }): string | null {
  const loans = [...new Set(now.loanLineIds)]
  if (loans.length > 0) return loans.length === 1 ? (loans[0] ?? null) : null
  const lines = [...new Set(now.teamLineIds)]
  return lines.length === 1 ? (lines[0] ?? null) : null
}

/** The station a department pick takes (see the head): a hand pick, the only one, the one on the team's line — or choose, or none. */
export function pickStation<S extends SiteStation>(department: PickedDepartment, place: WorkerPlace, stations: readonly S[], handStationId?: string): StationPick<S> {
  const own = stationsOfDepartment(department, place.siteId, stations)
  if (handStationId !== undefined) {
    const hand = own.find((station) => station.id === handStationId)
    return hand ? { kind: 'TAKEN', station: hand, by: 'HAND' } : { kind: 'NOT_ITS_STATION' }
  }
  const only = own.length === 1 ? own[0] : undefined
  if (only) return { kind: 'TAKEN', station: only, by: 'ONLY' }
  if (own.length === 0) return { kind: 'NONE' }
  const onLine = stationFor(department, place, own)
  return onLine ? { kind: 'TAKEN', station: onLine, by: 'TEAM_LINE' } : { kind: 'CHOOSE', stations: own }
}

/** The tablet's own station, and the one its open session took with a department pick. */
export interface WorkPlaces {
  readonly own: { readonly id: string; readonly kind: string | null } | null
  readonly picked: { readonly id: string; readonly kind: string | null; readonly active: boolean } | null
}

/**
 * The station that work done on this device is written at: the picked department's when the tablet's own station does another kind of
 * work, else the tablet's own. A device that stands at no station stays without one: a person's own phone never records for a station.
 */
export function workStationId({ own, picked }: WorkPlaces): string | null {
  if (!own) return null
  return picked?.active === true && picked.kind !== null && picked.kind !== own.kind ? picked.id : own.id
}
