import { placeAtStation, saidPlaceOf, type PlaceLocale, type SaidPlace } from '@nexus/factory-domain/production/calls/place'
import { CALL_REFUSALS } from '@nexus/factory-domain/production/calls/rules'
import type { CommandTx } from '../../../core/command'
import { refuse } from './access'
import { CALL_COLUMNS, sendersOf, stationOf, type CallRow, type Reader, type StationRow } from './store'

/**
 * Which station carries a call about no basket. Each person in need gets a call of their own:
 *
 *   the sender's own open call of the kind     answers a second tap: the one of the STATION the sender stands at, or (at no station) the
 *                                              one this DEVICE sent for this person. Never the call of somebody else who stands at
 *                                              no station
 *   the sender's station                       carries their call when it is free
 *   the next free station                      carries it when the call of somebody at no station hangs on the sender's station: its words
 *                                              then name the station the sender stands at (factory-domain calls/place)
 *   no station of the site is free             the call cannot go out (the database keeps one open call of a kind per station): said in
 *                                              words, so that the person calls out loud. Never "already sent"
 *
 * The choice is made inside the command, behind one lock per site and kind: two people in the same moment both get through.
 */

export interface Wanted {
  readonly siteId: string
  readonly typeId: string
  readonly deviceId: string
  /** Who is signed in: on a tablet that stands nowhere, the call of the person before is not theirs. */
  readonly workerId: string
  /** The station the sender stands at (or names); null: at none. */
  readonly from: StationRow | null
}

const OPEN = ['SENT', 'SEEN', 'ON_THE_WAY'] as const
const openOfKind = (db: Reader, wanted: Pick<Wanted, 'siteId' | 'typeId'>): Promise<CallRow[]> =>
  db.helpCall.findMany({ where: { siteId: wanted.siteId, typeId: wanted.typeId, bundleId: null, status: { in: [...OPEN] } }, orderBy: [{ sentAt: 'asc' }, { id: 'asc' }], select: CALL_COLUMNS })

/** The sender's own open call among these, or null. */
async function ownOf(db: Reader, open: readonly CallRow[], wanted: Wanted): Promise<CallRow | null> {
  if (wanted.from === null) {
    const nowhere = (call: CallRow) => { const place = saidPlaceOf(call.note); return place !== null && place.station === undefined }
    return open.find((call) => call.deviceId === wanted.deviceId && (call.workerId === null || call.workerId === wanted.workerId) && nowhere(call)) ?? null
  }
  const senderOf = await sendersOf(db, open)
  return open.find((call) => senderOf(call).stationId === wanted.from!.id) ?? null
}

/** The sender's own open call of the kind (a second tap shows it), or null. */
export const ownOpenCall = async (db: Reader, wanted: Wanted): Promise<CallRow | null> => ownOf(db, await openOfKind(db, wanted), wanted)

/**
 * The station that carries the call, and the place its words must say when the sender does not stand there; `own`: their call is open
 * already. `others`: the stations to try after the sender's, in order (./routed-station.ts carryingStations).
 */
export async function carryInCommand(tx: CommandTx, wanted: Wanted, others: readonly string[], locale: PlaceLocale): Promise<{ readonly own: CallRow } | { readonly station: StationRow; readonly place: SaidPlace | null }> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.help-call', ${wanted.siteId}::text, ${wanted.typeId}::text), 0))`
  const open = await openOfKind(tx, wanted)
  const own = await ownOf(tx, open, wanted)
  if (own) return { own }
  const taken = new Set(open.map((call) => call.stationId))
  if (wanted.from && !taken.has(wanted.from.id)) return { station: wanted.from, place: null }
  const free = others.find((id) => !taken.has(id))
  const station = free ? await stationOf(tx, free) : null
  if (!station) refuse(CALL_REFUSALS.ALL_OPEN)
  return { station: station!, place: wanted.from ? placeAtStation(wanted.from, locale) : null }
}
